using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Infrastructure.Providers;

/// <summary>
/// Release 4 (P24): the AI service for suggestions, chosen by Ai:Provider (None, AzureOpenAI,
/// Anthropic or Demo). The key is a server secret (Ai:ApiKey, a Key Vault reference in Azure) and
/// is never stored in the database or shown. Model and deployment names come from the server
/// settings only. The demo provider sends nothing and is refused outside the demo sign-in mode.
/// </summary>
public static class AiProviders
{
    public const string HttpClientName = "ai";

    public static AiSetup Describe(IConfiguration configuration)
    {
        var section = configuration.GetSection("Ai");
        var raw = (section["Provider"] ?? "").Trim();
        var provider = raw.Length == 0 || raw.Equals("None", StringComparison.OrdinalIgnoreCase) ? "None"
            : raw.Equals("AzureOpenAI", StringComparison.OrdinalIgnoreCase) ? "AzureOpenAI"
            : raw.Equals("Anthropic", StringComparison.OrdinalIgnoreCase) ? "Anthropic"
            : raw.Equals("Demo", StringComparison.OrdinalIgnoreCase) ? "Demo"
            : throw new InvalidOperationException("Ai:Provider must be None, AzureOpenAI, Anthropic or Demo (found '" + raw + "').");
        if (provider == "None")
        {
            return new AiSetup { Provider = provider };
        }
        if (provider == "Demo")
        {
            var mode = (configuration["Auth:Mode"] ?? "").Trim();
            if (!mode.Equals("Dev", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Ai:Provider=Demo gives canned example suggestions and is only allowed with Auth:Mode=Dev (the test site).");
            }
            return new AiSetup { Provider = provider, Model = "Demo (canned examples)" };
        }
        var problems = new List<string>();
        var endpoint = (section["Endpoint"] ?? "").Trim();
        string? host = null;
        if (provider == "AzureOpenAI" && endpoint.Length == 0)
        {
            problems.Add("Ai:Endpoint (https://<resource>.openai.azure.com) is not set.");
        }
        else
        {
            var url = endpoint.Length == 0 ? AnthropicProvider.DefaultEndpoint : endpoint;
            if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps)
            {
                host = uri.Host;
            }
            else
            {
                problems.Add("Ai:Endpoint must be an https address.");
            }
        }
        var model = provider == "AzureOpenAI" ? (section["Deployment"] ?? "").Trim() : (section["Model"] ?? "").Trim();
        if (model.Length == 0)
        {
            problems.Add(provider == "AzureOpenAI" ? "Ai:Deployment (the model deployment's name) is not set." : "Ai:Model (the model name to use) is not set.");
        }
        var keySet = !string.IsNullOrWhiteSpace(section["ApiKey"]);
        if (!keySet)
        {
            problems.Add("Ai:ApiKey (a secret, from Key Vault) is not set.");
        }
        return new AiSetup { Provider = provider, Endpoint = host, Model = model.Length == 0 ? null : model, KeyConfigured = keySet, Problems = problems };
    }

    /// <summary>The provider for the set-up; an incomplete set-up gets one that refuses (it is never switched on).</summary>
    public static IAiProvider Create(AiSetup setup, IConfiguration configuration, IHttpClientFactory http) => setup.Provider switch
    {
        "Demo" => new DemoAiProvider(),
        "AzureOpenAI" when setup.Configured => new AzureOpenAiProvider(configuration, http),
        "Anthropic" when setup.Configured => new AnthropicProvider(configuration, http),
        _ => new NoAiProvider()
    };

    internal static async Task<JsonDocument> PostAsync(IHttpClientFactory http, HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var client = http.CreateClient(HttpClientName);
        using var response = await client.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            // The answer may echo the request; only the status and the start of the error are kept.
            var detail = body.Length > 200 ? body.Substring(0, 200) : body;
            throw new InvalidOperationException("The AI service answered " + (int)response.StatusCode + ": " + detail);
        }
        return JsonDocument.Parse(body);
    }
}

/// <summary>No AI service set up: nothing is sent.</summary>
public sealed class NoAiProvider : IAiProvider
{
    public bool IsDemo => false;

    public Task<string> CompleteAsync(string system, string user, int maxTokens, CancellationToken cancellationToken) =>
        throw new InvalidOperationException("No AI service is set up.");
}

/// <summary>Demo builds: the app makes canned examples itself (AiAssistService); this answers the connection test only.</summary>
public sealed class DemoAiProvider : IAiProvider
{
    public bool IsDemo => true;

    public Task<string> CompleteAsync(string system, string user, int maxTokens, CancellationToken cancellationToken) => Task.FromResult("OK");
}

/// <summary>Azure OpenAI chat completions (Ai:Endpoint, Ai:Deployment, Ai:ApiKey, Ai:ApiVersion).</summary>
public sealed class AzureOpenAiProvider : IAiProvider
{
    public const string DefaultApiVersion = "2024-10-21";

    private readonly IHttpClientFactory _http;
    private readonly Uri _uri;
    private readonly string _key;

    public AzureOpenAiProvider(IConfiguration configuration, IHttpClientFactory http)
    {
        var section = configuration.GetSection("Ai");
        var endpoint = (section["Endpoint"] ?? "").Trim().TrimEnd('/');
        var deployment = (section["Deployment"] ?? "").Trim();
        var version = string.IsNullOrWhiteSpace(section["ApiVersion"]) ? DefaultApiVersion : section["ApiVersion"]!.Trim();
        _uri = new Uri($"{endpoint}/openai/deployments/{Uri.EscapeDataString(deployment)}/chat/completions?api-version={Uri.EscapeDataString(version)}");
        _key = section["ApiKey"] ?? "";
        _http = http;
    }

    public bool IsDemo => false;

    public async Task<string> CompleteAsync(string system, string user, int maxTokens, CancellationToken cancellationToken)
    {
        var payload = new
        {
            messages = new object[] { new { role = "system", content = system }, new { role = "user", content = user } },
            max_tokens = maxTokens,
            temperature = 0.2
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, _uri)
        {
            Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
        };
        request.Headers.Add("api-key", _key);
        using var json = await AiProviders.PostAsync(_http, request, cancellationToken);
        var choices = json.RootElement.GetProperty("choices");
        return choices.GetArrayLength() == 0 ? "" : choices[0].GetProperty("message").GetProperty("content").GetString() ?? "";
    }
}

/// <summary>Anthropic Messages API (Ai:Endpoint, default the public API; Ai:Model, Ai:ApiKey).</summary>
public sealed class AnthropicProvider : IAiProvider
{
    public const string DefaultEndpoint = "https://api.anthropic.com";
    public const string ApiVersion = "2023-06-01";

    private readonly IHttpClientFactory _http;
    private readonly Uri _uri;
    private readonly string _key;
    private readonly string _model;

    public AnthropicProvider(IConfiguration configuration, IHttpClientFactory http)
    {
        var section = configuration.GetSection("Ai");
        var endpoint = string.IsNullOrWhiteSpace(section["Endpoint"]) ? DefaultEndpoint : section["Endpoint"]!.Trim().TrimEnd('/');
        _uri = new Uri(endpoint + "/v1/messages");
        _key = section["ApiKey"] ?? "";
        _model = (section["Model"] ?? "").Trim();
        _http = http;
    }

    public bool IsDemo => false;

    public async Task<string> CompleteAsync(string system, string user, int maxTokens, CancellationToken cancellationToken)
    {
        var payload = new
        {
            model = _model,
            max_tokens = maxTokens,
            temperature = 0.2,
            system,
            messages = new object[] { new { role = "user", content = user } }
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, _uri)
        {
            Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json")
        };
        request.Headers.Add("x-api-key", _key);
        request.Headers.Add("anthropic-version", ApiVersion);
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var json = await AiProviders.PostAsync(_http, request, cancellationToken);
        var text = new StringBuilder();
        if (json.RootElement.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array)
        {
            foreach (var part in content.EnumerateArray())
            {
                if (part.TryGetProperty("type", out var type) && type.GetString() == "text" && part.TryGetProperty("text", out var t))
                {
                    text.Append(t.GetString());
                }
            }
        }
        return text.ToString();
    }
}
