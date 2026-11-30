using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Azure.Core;
using Azure.Identity;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Infrastructure.Providers;

/// <summary>
/// PRODUCTION option (Email:Provider=Graph): sends each outbox message with Microsoft Graph
/// (POST /users/{sender}/sendMail) as the mailbox Email:Graph:Sender. Release 4 (P03): signed in
/// either as an Entra app registration with client credentials (Email:Graph:TenantId, ClientId and
/// the secret Email:Graph:ClientSecret, kept in Key Vault) or, without them, with the App Service's
/// managed identity. Either needs the Graph application permission Mail.Send, limited to that one
/// mailbox in Exchange Online (docs/RUNBOOK.md, "E-mail"). Graph's 429/503 answers keep their
/// Retry-After for the outbox; a 400 (e.g. an address Graph refuses) is not tried again.
/// </summary>
public sealed class GraphEmailSender : IEmailSender
{
    public const string HttpClientName = "graph-mail";
    private static readonly string[] Scopes = { "https://graph.microsoft.com/.default" };

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly TokenCredential _credential;
    private readonly string _sender;
    private readonly bool _saveToSentItems;
    private readonly Uri _baseUri;

    public GraphEmailSender(IConfiguration configuration, IHttpClientFactory httpClientFactory)
        : this(configuration, httpClientFactory, GraphCredentials.Create(configuration))
    {
    }

    public GraphEmailSender(IConfiguration configuration, IHttpClientFactory httpClientFactory, TokenCredential credential)
    {
        var section = configuration.GetSection("Email:Graph");
        _sender = (section["Sender"] ?? "").Trim();
        if (_sender.Length == 0)
        {
            throw new InvalidOperationException("Email:Provider=Graph requires Email:Graph:Sender (the mailbox the e-mails are sent from).");
        }
        _saveToSentItems = section.GetValue("SaveToSentItems", false);
        var baseUrl = section["BaseUrl"];
        _baseUri = new Uri(string.IsNullOrWhiteSpace(baseUrl) ? "https://graph.microsoft.com/v1.0/" : baseUrl.TrimEnd('/') + "/");
        _httpClientFactory = httpClientFactory;
        _credential = credential;
    }

    public string Name => "Graph";

    public async Task SendAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        var token = await _credential.GetTokenAsync(new TokenRequestContext(Scopes), cancellationToken);
        var client = _httpClientFactory.CreateClient(HttpClientName);
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(_baseUri, "users/" + Uri.EscapeDataString(_sender) + "/sendMail"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        request.Content = new StringContent(BuildPayload(message, _saveToSentItems), Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            var detail = await response.Content.ReadAsStringAsync(cancellationToken);
            if (detail.Length > 300)
            {
                detail = detail.Substring(0, 300);
            }
            var status = (int)response.StatusCode;
            var text = "Microsoft Graph refused the e-mail: " + status + " " + detail;
            TimeSpan? retryAfter = response.Headers.RetryAfter?.Delta;
            if (retryAfter is null && response.Headers.RetryAfter?.Date is DateTimeOffset date)
            {
                retryAfter = date - DateTimeOffset.UtcNow;
            }
            // 400: the message itself is refused (e.g. an invalid recipient); trying again does not help.
            // 401/403/404 are set-up problems (permission, mailbox) and are tried again after the fix.
            throw new EmailSendException(text, permanent: status == 400, retryAfter: retryAfter is { } r && r > TimeSpan.Zero ? r : null);
        }
    }

    /// <summary>What Settings › E-mail shows about this set-up (never the secret).</summary>
    public static EmailSetup Describe(IConfiguration configuration)
    {
        var section = configuration.GetSection("Email:Graph");
        var problems = new List<string>();
        var sender = (section["Sender"] ?? "").Trim();
        if (sender.Length == 0)
        {
            problems.Add("Email:Graph:Sender (the mailbox e-mails are sent from) is not set.");
        }
        var app = GraphCredentials.AppRegistration(configuration, out var appProblem);
        if (appProblem is not null)
        {
            problems.Add(appProblem);
        }
        return new EmailSetup
        {
            Provider = "Graph",
            Sender = sender.Length == 0 ? null : sender,
            Authentication = app is null ? "Managed identity" : "App registration (client secret)",
            TenantId = app?.TenantId,
            ClientId = app?.ClientId,
            SecretConfigured = app is not null,
            SaveToSentItems = section.GetValue("SaveToSentItems", false),
            Problems = problems
        };
    }

    /// <summary>The sendMail body. HTML when the message has an HTML version, else the text body.</summary>
    public static string BuildPayload(OutboxMessage message, bool saveToSentItems)
    {
        var html = !string.IsNullOrWhiteSpace(message.HtmlBody);
        var recipients = message.To
            .Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(address => new { emailAddress = new { address } })
            .ToArray();
        var payload = new
        {
            message = new
            {
                subject = message.Subject,
                body = new { contentType = html ? "HTML" : "Text", content = html ? message.HtmlBody : message.Body },
                toRecipients = recipients
            },
            saveToSentItems
        };
        return JsonSerializer.Serialize(payload);
    }
}

/// <summary>
/// Release 4 (P03): how the Graph sender signs in. With Email:Graph:TenantId, ClientId and
/// ClientSecret it is the app registration (client credentials flow); with none of them the managed
/// identity (<see cref="AzureCredentials"/>). Only some of the three is a configuration error.
/// Email:Graph:AuthorityHost changes the sign-in address (national clouds).
/// </summary>
public static class GraphCredentials
{
    public sealed record App(string TenantId, string ClientId, string Secret);

    /// <summary>The app registration, or null for the managed identity; <paramref name="problem"/> says what is incomplete.</summary>
    public static App? AppRegistration(IConfiguration configuration, out string? problem)
    {
        var section = configuration.GetSection("Email:Graph");
        var tenant = (section["TenantId"] ?? "").Trim();
        var client = (section["ClientId"] ?? "").Trim();
        var secret = section["ClientSecret"] ?? "";
        problem = null;
        var set = new[] { tenant.Length > 0, client.Length > 0, secret.Length > 0 };
        if (set.All(x => !x))
        {
            return null;
        }
        if (set.Any(x => !x))
        {
            var missing = new List<string>();
            if (tenant.Length == 0) missing.Add("Email:Graph:TenantId");
            if (client.Length == 0) missing.Add("Email:Graph:ClientId");
            if (secret.Length == 0) missing.Add("Email:Graph:ClientSecret");
            problem = "The app registration is incomplete: " + string.Join(", ", missing) + " not set.";
            return null;
        }
        return new App(tenant, client, secret);
    }

    public static TokenCredential Create(IConfiguration configuration)
    {
        var app = AppRegistration(configuration, out var problem);
        if (problem is not null)
        {
            throw new InvalidOperationException(problem + " Set all three for an app registration, or none for the managed identity.");
        }
        if (app is null)
        {
            return AzureCredentials.Create(configuration);
        }
        var options = new ClientSecretCredentialOptions();
        var authority = configuration["Email:Graph:AuthorityHost"];
        if (!string.IsNullOrWhiteSpace(authority))
        {
            options.AuthorityHost = new Uri(authority.Trim());
        }
        return new ClientSecretCredential(app.TenantId, app.ClientId, app.Secret, options);
    }
}

/// <summary>
/// The Azure credential for managed-identity access (Blob Storage, Microsoft Graph, Key Vault).
/// Azure:ManagedIdentityClientId selects a user-assigned identity; empty uses the system-assigned
/// identity in Azure and the developer's own sign-in (Azure CLI, Visual Studio) on a workstation.
/// </summary>
public static class AzureCredentials
{
    public static TokenCredential Create(IConfiguration configuration)
    {
        var clientId = configuration["Azure:ManagedIdentityClientId"];
        var options = new DefaultAzureCredentialOptions();
        if (!string.IsNullOrWhiteSpace(clientId))
        {
            options.ManagedIdentityClientId = clientId.Trim();
        }
        return new DefaultAzureCredential(options);
    }
}
