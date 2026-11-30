using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Dafa.Quality.Core.MasterData;
using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Infrastructure.Providers;

/// <summary>
/// Master data from the ERP database, read only (Release 4). Like the order source
/// (docs/ORDER_SOURCE.md) the connection and the query (or view) per entity are server settings:
/// MasterData:Sql:ConnectionString, ItemsQuery, ProductTypesQuery, SuppliersQuery, CustomersQuery,
/// CommandTimeoutSeconds. MasterData:Sql:Provider is SqlServer (default) or Sqlite (tests and local
/// trials only). Columns are read by name, see docs/RUNBOOK.md.
/// Customers (round 3, batch B) belong to one site's ERP: either one CustomersQuery that returns a
/// SiteCode column, or one query per site in MasterData:Sql:Sites:&lt;site code&gt;:CustomersQuery,
/// optionally with that site's own ConnectionString (default: the master data connection).
/// </summary>
public sealed class SqlMasterDataSource : IMasterDataSource
{
    private readonly IConfiguration _configuration;

    public SqlMasterDataSource(IConfiguration configuration)
    {
        _configuration = configuration;
    }

    public SyncSourceKind Kind => SyncSourceKind.Sql;

    private IConfigurationSection Section => _configuration.GetSection("MasterData:Sql");

    public static string QueryKey(MasterDataEntity entity) => entity + "Query";

    public bool ConnectionConfigured => !string.IsNullOrWhiteSpace(Section["ConnectionString"]);

    public bool QueryConfigured(MasterDataEntity entity) =>
        entity == MasterDataEntity.Customers ? CustomerQueries().Count > 0 : !string.IsNullOrWhiteSpace(Section[QueryKey(entity)]);

    /// <summary>Site codes with their own customer query.</summary>
    public IReadOnlyList<string> CustomerSites => CustomerQueries().Where(q => q.Site is not null).Select(q => q.Site!).ToList();

    /// <summary>The customer queries: the group-wide one (no site) and one per site, each with its connection.</summary>
    private List<(string? Site, string Connection, string Query)> CustomerQueries()
    {
        var list = new List<(string? Site, string Connection, string Query)>();
        var main = Section["ConnectionString"];
        var all = Section[QueryKey(MasterDataEntity.Customers)];
        if (!string.IsNullOrWhiteSpace(main) && !string.IsNullOrWhiteSpace(all))
        {
            list.Add((null, main, all));
        }
        foreach (var site in Section.GetSection("Sites").GetChildren())
        {
            var query = site[QueryKey(MasterDataEntity.Customers)];
            var connection = string.IsNullOrWhiteSpace(site["ConnectionString"]) ? main : site["ConnectionString"];
            if (!string.IsNullOrWhiteSpace(query) && !string.IsNullOrWhiteSpace(connection))
            {
                list.Add((site.Key, connection, query));
            }
        }
        return list;
    }

    public string? NotConfiguredReason(MasterDataEntity entity, MasterDataSettings settings)
    {
        if (entity == MasterDataEntity.Customers)
        {
            return QueryConfigured(entity) ? null
                : "The server has no customer query (MasterData:Sql:CustomersQuery, or MasterData:Sql:Sites:<site code>:CustomersQuery per site).";
        }
        if (!ConnectionConfigured)
        {
            return "The ERP connection is not set up on the server (MasterData:Sql:ConnectionString).";
        }
        return QueryConfigured(entity) ? null : $"The server has no query for this (MasterData:Sql:{QueryKey(entity)}).";
    }

    private DbConnection Open(string? connectionString = null)
    {
        var provider = (Section["Provider"] ?? "SqlServer").Trim();
        connectionString ??= Section["ConnectionString"];
        return string.Equals(provider, "Sqlite", StringComparison.OrdinalIgnoreCase)
            ? new SqliteConnection(connectionString)
            : new SqlConnection(connectionString);
    }

    private int Timeout => int.TryParse(Section["CommandTimeoutSeconds"], out var t) && t > 0 ? t : 120;

    public async Task<IReadOnlyList<MasterDataRow>> FetchAsync(MasterDataEntity entity, MasterDataSettings settings, CancellationToken cancellationToken)
    {
        var reason = NotConfiguredReason(entity, settings);
        if (reason is not null)
        {
            throw new InvalidOperationException(reason);
        }
        var rows = new List<MasterDataRow>();
        if (entity == MasterDataEntity.Customers)
        {
            foreach (var (site, connection, query) in CustomerQueries())
            {
                await ReadAsync(connection, query, site, rows, cancellationToken);
            }
            return rows;
        }
        await ReadAsync(Section["ConnectionString"]!, Section[QueryKey(entity)]!, null, rows, cancellationToken);
        return rows;
    }

    /// <summary>Runs one query and adds its rows; <paramref name="site"/> fills SiteCode when the query has none.</summary>
    private async Task ReadAsync(string connectionString, string query, string? site, List<MasterDataRow> rows, CancellationToken cancellationToken)
    {
        await using var connection = Open(connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = query;
        command.CommandType = CommandType.Text;
        command.CommandTimeout = Timeout;
        await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken);
        var names = Enumerable.Range(0, reader.FieldCount).Select(reader.GetName).ToArray();
        while (await reader.ReadAsync(cancellationToken))
        {
            if (rows.Count > MasterDataSyncService.MaxRows)
            {
                break;
            }
            var values = new object[reader.FieldCount];
            reader.GetValues(values);
            var row = new MasterDataRow();
            for (var i = 0; i < names.Length; i++)
            {
                row.Set(names[i], values[i]);
            }
            if (site is not null && !row.Has("SiteCode"))
            {
                row.Set("SiteCode", site);
            }
            rows.Add(row);
        }
    }

    public async Task<string> TestAsync(MasterDataSettings settings, CancellationToken cancellationToken)
    {
        if (!ConnectionConfigured)
        {
            throw new InvalidOperationException("The ERP connection is not set up on the server (MasterData:Sql:ConnectionString).");
        }
        await using var connection = Open();
        await connection.OpenAsync(cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT 1";
        command.CommandTimeout = 30;
        await command.ExecuteScalarAsync(cancellationToken);
        var queries = Enum.GetValues<MasterDataEntity>().Where(QueryConfigured).Select(MasterDataSyncService.Label).ToList();
        return "Connected to the ERP database." + (queries.Count == 0 ? " No queries are set up yet." : " Queries set up for: " + string.Join(", ", queries).ToLowerInvariant() + ".");
    }
}

/// <summary>
/// Master data from a Power BI dataset (Release 4): the Power BI REST API "Execute Queries" (DAX)
/// with an Entra service principal (client credentials). Tenant, client id, workspace, dataset and
/// the DAX per entity come from Settings › Power BI; the client secret only from server
/// configuration (MasterData:PowerBi:ClientSecret, a Key Vault reference in Azure). The token and
/// API addresses can be changed for tests (MasterData:PowerBi:AuthorityUrl, ApiUrl).
/// </summary>
public sealed class PowerBiMasterDataSource : IMasterDataSource
{
    public const string HttpClientName = "PowerBi";
    public const string Scope = "https://analysis.windows.net/powerbi/api/.default";

    private readonly IHttpClientFactory _http;
    private readonly IConfiguration _configuration;
    private readonly object _lock = new();
    private (string Key, string Token, DateTime Expires)? _token;

    public PowerBiMasterDataSource(IHttpClientFactory http, IConfiguration configuration)
    {
        _http = http;
        _configuration = configuration;
    }

    public SyncSourceKind Kind => SyncSourceKind.PowerBi;

    private string? Secret => _configuration[Core.MasterData.MasterDataService.PowerBiSecretSetting];

    public bool SecretConfigured => !string.IsNullOrWhiteSpace(Secret);

    private string AuthorityUrl => (_configuration["MasterData:PowerBi:AuthorityUrl"] ?? "https://login.microsoftonline.com").TrimEnd('/');

    private string ApiUrl => (_configuration["MasterData:PowerBi:ApiUrl"] ?? "https://api.powerbi.com").TrimEnd('/');

    private static string? ConnectionProblem(PowerBiSettings pb, bool secret)
    {
        var missing = new List<string>();
        if (string.IsNullOrWhiteSpace(pb.TenantId)) missing.Add("tenant");
        if (string.IsNullOrWhiteSpace(pb.ClientId)) missing.Add("client id");
        if (!secret) missing.Add("client secret on the server (" + Core.MasterData.MasterDataService.PowerBiSecretSetting + ")");
        if (string.IsNullOrWhiteSpace(pb.WorkspaceId)) missing.Add("workspace id");
        if (string.IsNullOrWhiteSpace(pb.DatasetId)) missing.Add("dataset id");
        return missing.Count == 0 ? null : "The Power BI connection is missing: " + string.Join(", ", missing) + ".";
    }

    public string? NotConfiguredReason(MasterDataEntity entity, MasterDataSettings settings)
    {
        var problem = ConnectionProblem(settings.PowerBi, SecretConfigured);
        if (problem is not null)
        {
            return problem;
        }
        return string.IsNullOrWhiteSpace(settings.PowerBi.QueryFor(entity)) ? "Settings › Power BI has no query or table for this." : null;
    }

    /// <summary>A DAX query as given, or "EVALUATE 'Table'" for a table name.</summary>
    public static string Dax(string queryOrTable)
    {
        var value = queryOrTable.Trim();
        if (value.StartsWith("EVALUATE", StringComparison.OrdinalIgnoreCase) || value.StartsWith("DEFINE", StringComparison.OrdinalIgnoreCase))
        {
            return value;
        }
        var table = value.Trim('\'');
        return "EVALUATE '" + table.Replace("'", "''", StringComparison.Ordinal) + "'";
    }

    public async Task<IReadOnlyList<MasterDataRow>> FetchAsync(MasterDataEntity entity, MasterDataSettings settings, CancellationToken cancellationToken)
    {
        var reason = NotConfiguredReason(entity, settings);
        if (reason is not null)
        {
            throw new InvalidOperationException(reason);
        }
        return await ExecuteAsync(settings.PowerBi, Dax(settings.PowerBi.QueryFor(entity)), cancellationToken);
    }

    public async Task<string> TestAsync(MasterDataSettings settings, CancellationToken cancellationToken)
    {
        var problem = ConnectionProblem(settings.PowerBi, SecretConfigured);
        if (problem is not null)
        {
            throw new InvalidOperationException(problem);
        }
        await ExecuteAsync(settings.PowerBi, "EVALUATE ROW(\"Ok\", 1)", cancellationToken);
        return "Connected: the service principal could sign in and query the dataset.";
    }

    private async Task<string> TokenAsync(PowerBiSettings pb, CancellationToken cancellationToken)
    {
        var key = pb.TenantId + "|" + pb.ClientId;
        lock (_lock)
        {
            if (_token is { } cached && cached.Key == key && cached.Expires > DateTime.UtcNow.AddMinutes(2))
            {
                return cached.Token;
            }
        }
        var client = _http.CreateClient(HttpClientName);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{AuthorityUrl}/{Uri.EscapeDataString(pb.TenantId.Trim())}/oauth2/v2.0/token")
        {
            Content = new FormUrlEncodedContent(new Dictionary<string, string>
            {
                ["client_id"] = pb.ClientId.Trim(),
                ["client_secret"] = Secret!,
                ["scope"] = Scope,
                ["grant_type"] = "client_credentials"
            })
        };
        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            throw new InvalidOperationException("Sign-in to Entra failed (" + (int)response.StatusCode + "): " + ErrorText(body, "error_description", "error"));
        }
        using var json = JsonDocument.Parse(body);
        var token = json.RootElement.TryGetProperty("access_token", out var t) ? t.GetString() : null;
        if (string.IsNullOrEmpty(token))
        {
            throw new InvalidOperationException("Sign-in to Entra gave no access token.");
        }
        var seconds = json.RootElement.TryGetProperty("expires_in", out var e) && e.ValueKind == JsonValueKind.Number ? e.GetInt32() : 3000;
        lock (_lock)
        {
            _token = (key, token, DateTime.UtcNow.AddSeconds(seconds));
        }
        return token;
    }

    private async Task<IReadOnlyList<MasterDataRow>> ExecuteAsync(PowerBiSettings pb, string dax, CancellationToken cancellationToken)
    {
        var token = await TokenAsync(pb, cancellationToken);
        var client = _http.CreateClient(HttpClientName);
        var url = $"{ApiUrl}/v1.0/myorg/groups/{Uri.EscapeDataString(pb.WorkspaceId.Trim())}/datasets/{Uri.EscapeDataString(pb.DatasetId.Trim())}/executeQueries";
        using var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = JsonContent.Create(new
            {
                queries = new[] { new { query = dax } },
                serializerSettings = new { includeNulls = true }
            })
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            if ((int)response.StatusCode is 401 or 403)
            {
                lock (_lock)
                {
                    _token = null;
                }
            }
            throw new InvalidOperationException("Power BI answered " + (int)response.StatusCode + ": " + ErrorText(body, "message", "code"));
        }
        using var json = JsonDocument.Parse(body);
        var rows = new List<MasterDataRow>();
        if (!json.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array || results.GetArrayLength() == 0)
        {
            return rows;
        }
        var result = results[0];
        if (result.TryGetProperty("error", out var error))
        {
            throw new InvalidOperationException("The DAX query failed: " + ErrorText(error.GetRawText(), "message", "code"));
        }
        if (!result.TryGetProperty("tables", out var tables) || tables.ValueKind != JsonValueKind.Array || tables.GetArrayLength() == 0)
        {
            return rows;
        }
        var table = tables[0];
        if (!table.TryGetProperty("rows", out var data) || data.ValueKind != JsonValueKind.Array)
        {
            return rows;
        }
        foreach (var item in data.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object)
            {
                continue;
            }
            var row = new MasterDataRow();
            foreach (var property in item.EnumerateObject())
            {
                row.Set(property.Name, Value(property.Value));
            }
            rows.Add(row);
        }
        return rows;
    }

    private static object? Value(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => value.GetString(),
        JsonValueKind.Number => value.TryGetInt64(out var l) ? l : value.GetDecimal(),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        JsonValueKind.Null or JsonValueKind.Undefined => null,
        _ => value.GetRawText()
    };

    /// <summary>The error message of an Entra or Power BI error answer (never the request, so never the secret).</summary>
    private static string ErrorText(string body, string messageProperty, string codeProperty)
    {
        try
        {
            using var json = JsonDocument.Parse(body);
            var root = json.RootElement;
            if (root.TryGetProperty("error", out var inner) && inner.ValueKind == JsonValueKind.Object)
            {
                root = inner;
            }
            foreach (var name in new[] { messageProperty, "message", "error_description", codeProperty, "code", "error" })
            {
                if (root.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(p.GetString()))
                {
                    var text = p.GetString()!;
                    return text.Length > 300 ? text.Substring(0, 300) : text;
                }
            }
        }
        catch (JsonException)
        {
        }
        return body.Length == 0 ? "no details" : body.Length > 200 ? body.Substring(0, 200) : body;
    }
}

/// <summary>What the server holds for the sources, for Settings › Data sync (never secret values).</summary>
public sealed class MasterDataSourceInfo : IMasterDataSourceInfo
{
    private readonly SqlMasterDataSource _sql;
    private readonly PowerBiMasterDataSource _powerBi;

    public MasterDataSourceInfo(SqlMasterDataSource sql, PowerBiMasterDataSource powerBi)
    {
        _sql = sql;
        _powerBi = powerBi;
    }

    public bool PowerBiSecretConfigured => _powerBi.SecretConfigured;
    public bool SqlConnectionConfigured => _sql.ConnectionConfigured;
    public bool SqlQueryConfigured(MasterDataEntity entity) => _sql.QueryConfigured(entity);
    public IReadOnlyList<string> SqlCustomerSites => _sql.CustomerSites;
}
