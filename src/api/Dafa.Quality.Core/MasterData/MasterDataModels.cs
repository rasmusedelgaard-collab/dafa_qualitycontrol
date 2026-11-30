using System.Globalization;
using System.Text.Json;

namespace Dafa.Quality.Core.MasterData;

/// <summary>The master data that can be synced (Release 4, B3–B7).</summary>
public enum MasterDataEntity
{
    Items,
    ProductTypes,
    Suppliers,
    /// <summary>Round 3, batch B: customers per site (complaints refer to them).</summary>
    Customers
}

/// <summary>Where an entity is synced from: nowhere (kept by hand), the ERP SQL database or a Power BI dataset.</summary>
public enum SyncSourceKind
{
    None,
    Sql,
    PowerBi
}

/// <summary>Power BI connection (Settings › Power BI). The client secret is never here: it lives in server configuration.</summary>
public sealed class PowerBiSettings
{
    /// <summary>Entra tenant id (GUID) or its primary domain.</summary>
    public string TenantId { get; set; } = "";
    /// <summary>Application (client) id of the service principal.</summary>
    public string ClientId { get; set; } = "";
    /// <summary>Power BI workspace (group) id.</summary>
    public string WorkspaceId { get; set; } = "";
    /// <summary>Power BI dataset (semantic model) id.</summary>
    public string DatasetId { get; set; } = "";
    /// <summary>A DAX query (starting with EVALUATE) or a table name, per entity.</summary>
    public string ItemsQuery { get; set; } = "";
    public string ProductTypesQuery { get; set; } = "";
    public string SuppliersQuery { get; set; } = "";
    /// <summary>Customers of every site; the rows name their site in a SiteCode column.</summary>
    public string CustomersQuery { get; set; } = "";

    public string QueryFor(MasterDataEntity entity) => entity switch
    {
        MasterDataEntity.Items => ItemsQuery,
        MasterDataEntity.ProductTypes => ProductTypesQuery,
        MasterDataEntity.Customers => CustomersQuery,
        _ => SuppliersQuery
    };
}

/// <summary>The sync setup (AppSetting "masterdata.settings").</summary>
public sealed class MasterDataSettings
{
    public SyncSourceKind Items { get; set; } = SyncSourceKind.None;
    public SyncSourceKind ProductTypes { get; set; } = SyncSourceKind.None;
    public SyncSourceKind Suppliers { get; set; } = SyncSourceKind.None;
    public SyncSourceKind Customers { get; set; } = SyncSourceKind.None;
    /// <summary>Hours between automatic syncs; 0 = only when an admin presses "Sync now".</summary>
    public int ScheduleHours { get; set; } = 24;
    public PowerBiSettings PowerBi { get; set; } = new();

    public SyncSourceKind SourceOf(MasterDataEntity entity) => entity switch
    {
        MasterDataEntity.Items => Items,
        MasterDataEntity.ProductTypes => ProductTypes,
        MasterDataEntity.Customers => Customers,
        _ => Suppliers
    };

    public static readonly int[] ScheduleChoices = { 0, 1, 6, 12, 24, 168 };
}

/// <summary>The last run of one entity's sync (AppSetting "masterdata.status").</summary>
public sealed class MasterDataRunStatus
{
    public DateTime? LastRunAt { get; set; }
    public bool Ok { get; set; }
    public SyncSourceKind Source { get; set; }
    public int Read { get; set; }
    public int Added { get; set; }
    public int Updated { get; set; }
    public int Deactivated { get; set; }
    public int Skipped { get; set; }
    /// <summary>Customers: complaints without a customer that this run could link by name.</summary>
    public int Linked { get; set; }
    public string? Error { get; set; }
    public string? TriggeredBy { get; set; }
}

/// <summary>
/// A sync source (ERP SQL or Power BI). Returns plain rows with the column names of the source,
/// without table prefixes; the sync service maps the columns (see docs/RUNBOOK.md, master data sync).
/// </summary>
public interface IMasterDataSource
{
    SyncSourceKind Kind { get; }

    /// <summary>Null when the entity can be read; otherwise why not (shown to admins).</summary>
    string? NotConfiguredReason(MasterDataEntity entity, MasterDataSettings settings);

    Task<IReadOnlyList<MasterDataRow>> FetchAsync(MasterDataEntity entity, MasterDataSettings settings, CancellationToken cancellationToken);

    /// <summary>Connects and runs a trivial query; returns a short message, throws with the reason on failure.</summary>
    Task<string> TestAsync(MasterDataSettings settings, CancellationToken cancellationToken);
}

/// <summary>One row from a source: column name (case-insensitive) → value (string, number, bool, date or null).</summary>
public sealed class MasterDataRow
{
    private readonly Dictionary<string, object?> _values = new(StringComparer.OrdinalIgnoreCase);

    public void Set(string column, object? value)
    {
        _values[NormalizeColumn(column)] = value is DBNull ? null : value;
    }

    public bool Has(params string[] columns) => columns.Any(_values.ContainsKey);

    /// <summary>The first of the columns that is present, trimmed; null when absent or empty.</summary>
    public string? Text(params string[] columns)
    {
        foreach (var c in columns)
        {
            if (_values.TryGetValue(c, out var v))
            {
                var s = v switch
                {
                    null => null,
                    string str => str,
                    JsonElement e => e.ValueKind == JsonValueKind.String ? e.GetString() : e.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined ? null : e.GetRawText(),
                    IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
                    _ => v.ToString()
                };
                return string.IsNullOrWhiteSpace(s) ? null : s.Trim();
            }
        }
        return null;
    }

    /// <summary>Active flag: true when the column is absent or empty; false for false/0/no/inactive/blocked.</summary>
    public bool Active(params string[] columns)
    {
        foreach (var c in columns)
        {
            if (!_values.TryGetValue(c, out var v) || v is null)
            {
                continue;
            }
            switch (v)
            {
                case bool b:
                    return b;
                case JsonElement { ValueKind: JsonValueKind.True }:
                    return true;
                case JsonElement { ValueKind: JsonValueKind.False }:
                    return false;
            }
            var text = Text(c);
            if (text is null)
            {
                return true;
            }
            return text.ToLowerInvariant() switch
            {
                "0" or "false" or "no" or "n" or "inactive" or "blocked" or "closed" => false,
                _ => !(decimal.TryParse(text, NumberStyles.Any, CultureInfo.InvariantCulture, out var d) && d == 0)
            };
        }
        return true;
    }

    /// <summary>"Items[ItemNo]" or "[ItemNo]" (Power BI) → "ItemNo".</summary>
    public static string NormalizeColumn(string column)
    {
        var name = column.Trim();
        var open = name.LastIndexOf('[');
        if (open >= 0 && name.EndsWith(']'))
        {
            name = name.Substring(open + 1, name.Length - open - 2);
        }
        return name.Trim();
    }
}
