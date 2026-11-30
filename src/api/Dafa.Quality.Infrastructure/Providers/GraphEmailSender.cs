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
/// (POST /users/{sender}/sendMail) as the mailbox Email:Graph:Sender, signed in with the App
/// Service's managed identity. No password or client secret: the identity needs the Graph
/// application permission Mail.Send, limited to that one mailbox with an Exchange Online
/// application access policy (docs/RUNBOOK.md, "E-mail"). Not exercised on the test site.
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
        : this(configuration, httpClientFactory, AzureCredentials.Create(configuration))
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
            throw new InvalidOperationException("Microsoft Graph refused the e-mail: " + (int)response.StatusCode + " " + detail);
        }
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
