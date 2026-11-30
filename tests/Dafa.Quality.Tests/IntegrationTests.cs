using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Azure.Core;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Integration;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Infrastructure.Providers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

// Release 4, batch I: e-mail through Microsoft Graph (P03), the reporting API (P11), AI assistance
// (P24), and complaints and self-inspections in the global search and data retention. No test
// reaches the network: Graph and the AI services are fakes or stub HTTP handlers.

internal static class Http
{
    public static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    public static async Task<InspectionDto> StartFinalAsync(HttpClient client)
    {
        var finalType = new Guid("1b000000-0000-4000-8000-000000000003");
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={finalType}"))!.First();
        return await OkAsync<InspectionDto>(client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = finalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 200 }));
    }
}

/// <summary>A sender that plays Microsoft Graph: it records what it sends, or fails as told.</summary>
public sealed class FakeGraphSender : IEmailSender
{
    public string Name => "Graph";
    public Exception? Fail { get; set; }
    public List<OutboxMessage> Sent { get; } = new();

    public Task SendAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        if (Fail is not null)
        {
            throw Fail;
        }
        lock (Sent)
        {
            Sent.Add(message);
        }
        return Task.CompletedTask;
    }
}

/// <summary>The API with e-mail "through Graph" (a fake sender) set up with an app registration.</summary>
public sealed class GraphMailApiFactory : ApiFactory
{
    public FakeGraphSender Sender { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(services =>
        {
            services.AddSingleton<IEmailSender>(Sender);
            services.AddSingleton(new EmailSetup
            {
                Provider = "Graph",
                Sender = "quality-noreply@dafa.example",
                Authentication = "App registration (client secret)",
                TenantId = "00000000-0000-0000-0000-00000000aaaa",
                ClientId = "00000000-0000-0000-0000-00000000bbbb",
                SecretConfigured = true
            });
        });
    }
}

public sealed class EmailSetupTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public EmailSetupTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Without_configuration_email_stays_in_the_outbox()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var status = await Http.OkAsync<EmailStatusDto>(admin.GetAsync("/api/admin/email"));
        Assert.Equal("Outbox", status.Provider);
        Assert.Equal(OutboxDispatchJob.MaxAttempts, status.MaxAttempts);
        Assert.Equal(new[] { 5, 15, 60, 240 }, status.RetryMinutes);

        var test = await Http.OkAsync<EmailTestResultDto>(admin.PostAsJsonAsync("/api/admin/email/test", new EmailTestInput()));
        Assert.True(test.Queued);
        Assert.False(test.Sent);
        var outbox = (await admin.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!;
        var message = Assert.Single(outbox, m => m.Id == test.OutboxId);
        Assert.Equal("sara.dahl@example.com", message.To);
        Assert.Equal("Waiting", message.Status);

        // Nothing to send again in test mode.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync("/api/admin/email/outbox/retry-failed", null)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/admin/email/test", new EmailTestInput { To = "not an address" })).StatusCode);

        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/admin/email")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.PostAsJsonAsync("/api/admin/email/test", new EmailTestInput())).StatusCode);
    }

    [Fact]
    public void A_failed_attempt_waits_longer_each_time_and_a_refusal_is_final()
    {
        var now = new DateTime(2026, 11, 30, 12, 0, 0, DateTimeKind.Utc);
        var m = new OutboxMessage { Attempts = 1 };
        OutboxDispatchJob.Record(m, new InvalidOperationException("down"), now);
        Assert.Equal(now.AddMinutes(5), m.NextAttemptAt);
        Assert.Equal("Retrying", OutboxDispatchJob.StatusOf(m));
        m.Attempts = 3;
        OutboxDispatchJob.Record(m, new InvalidOperationException("down"), now);
        Assert.Equal(now.AddMinutes(60), m.NextAttemptAt);

        // Graph's Retry-After wins when it is longer.
        m.Attempts = 1;
        OutboxDispatchJob.Record(m, new EmailSendException("429", retryAfter: TimeSpan.FromHours(2)), now);
        Assert.Equal(now.AddHours(2), m.NextAttemptAt);

        // The fifth failure gives up; so does a permanent refusal at once.
        m.Attempts = OutboxDispatchJob.MaxAttempts;
        OutboxDispatchJob.Record(m, new InvalidOperationException("down"), now);
        Assert.Null(m.NextAttemptAt);
        Assert.Equal("Failed", OutboxDispatchJob.StatusOf(m));
        var refused = new OutboxMessage { Attempts = 1 };
        OutboxDispatchJob.Record(refused, new EmailSendException("400 invalid recipient", permanent: true), now);
        Assert.Equal("Failed", OutboxDispatchJob.StatusOf(refused));

        OutboxDispatchJob.Record(refused, null, now);
        Assert.Equal("Sent", OutboxDispatchJob.StatusOf(refused));
        Assert.Null(refused.LastError);
    }

    private static IConfiguration Config(Dictionary<string, string?> values) => new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    [Fact]
    public void Graph_signs_in_with_an_app_registration_or_the_managed_identity()
    {
        var app = Config(new()
        {
            ["Email:Graph:Sender"] = "quality@dafa.example",
            ["Email:Graph:TenantId"] = "tenant-id",
            ["Email:Graph:ClientId"] = "client-id",
            ["Email:Graph:ClientSecret"] = "secret-value-not-real"
        });
        // By name: the test project sees ClientSecretCredential in two Azure assemblies (CS0433).
        Assert.Equal("ClientSecretCredential", GraphCredentials.Create(app).GetType().Name);
        var setup = GraphEmailSender.Describe(app);
        Assert.Equal("App registration (client secret)", setup.Authentication);
        Assert.True(setup.SecretConfigured);
        Assert.Empty(setup.Problems);
        // The secret never leaves the server settings.
        Assert.DoesNotContain("secret-value-not-real", JsonSerializer.Serialize(setup));

        var managed = GraphEmailSender.Describe(Config(new() { ["Email:Graph:Sender"] = "quality@dafa.example" }));
        Assert.Equal("Managed identity", managed.Authentication);
        Assert.Empty(managed.Problems);

        var partial = Config(new() { ["Email:Graph:Sender"] = "quality@dafa.example", ["Email:Graph:ClientId"] = "client-id" });
        Assert.Contains(GraphEmailSender.Describe(partial).Problems, p => p.Contains("Email:Graph:TenantId") && p.Contains("Email:Graph:ClientSecret"));
        Assert.Throws<InvalidOperationException>(() => GraphCredentials.Create(partial));
        Assert.Contains(GraphEmailSender.Describe(Config(new())).Problems, p => p.Contains("Email:Graph:Sender"));
    }

    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests, false, true)]
    [InlineData(HttpStatusCode.BadRequest, true, false)]
    [InlineData(HttpStatusCode.Forbidden, false, false)]
    public async Task Graph_errors_tell_the_outbox_whether_to_try_again(HttpStatusCode status, bool permanent, bool retryAfter)
    {
        var handler = new StubHandler(_ =>
        {
            var response = new HttpResponseMessage(status) { Content = new StringContent("{\"error\":{\"code\":\"x\"}}") };
            if (retryAfter)
            {
                response.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromSeconds(900));
            }
            return response;
        });
        var sender = new GraphEmailSender(Config(new() { ["Email:Graph:Sender"] = "quality@dafa.example" }), new StubHttpFactory(handler), new FakeToken());
        var ex = await Assert.ThrowsAsync<EmailSendException>(() => sender.SendAsync(new OutboxMessage { To = "a@dafa.example", Subject = "S", Body = "B" }, CancellationToken.None));
        Assert.Equal(permanent, ex.Permanent);
        Assert.Equal(retryAfter ? TimeSpan.FromSeconds(900) : null, ex.RetryAfter);
        Assert.Contains(((int)status).ToString(), ex.Message);
    }

    internal sealed class FakeToken : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) => new("test-token", DateTimeOffset.UtcNow.AddHours(1));

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) => new(GetToken(requestContext, cancellationToken));
    }
}

/// <summary>Answers every request with the given function and keeps the requests (and bodies).</summary>
public sealed class StubHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, HttpResponseMessage> _answer;

    public StubHandler(Func<HttpRequestMessage, HttpResponseMessage> answer)
    {
        _answer = answer;
    }

    public List<(HttpRequestMessage Request, string Body)> Requests { get; } = new();

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
        lock (Requests)
        {
            Requests.Add((request, body));
        }
        return _answer(request);
    }
}

public sealed class StubHttpFactory : IHttpClientFactory
{
    private readonly HttpMessageHandler _handler;

    public StubHttpFactory(HttpMessageHandler handler)
    {
        _handler = handler;
    }

    public HttpClient CreateClient(string name) => new(_handler, disposeHandler: false);
}

public sealed class GraphMailTests : IClassFixture<GraphMailApiFactory>
{
    private readonly GraphMailApiFactory _factory;

    public GraphMailTests(GraphMailApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<OutboxMessageDto> MessageAsync(HttpClient admin, Guid id) =>
        (await admin.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!.Single(m => m.Id == id);

    [Fact]
    public async Task Test_email_retry_and_back_off_with_graph()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var status = await Http.OkAsync<EmailStatusDto>(admin.GetAsync("/api/admin/email"));
        Assert.Equal("Graph", status.Provider);
        Assert.Equal("quality-noreply@dafa.example", status.Sender);
        Assert.True(status.SecretConfigured);

        // A test e-mail is sent at once.
        _factory.Sender.Fail = null;
        var ok = await Http.OkAsync<EmailTestResultDto>(admin.PostAsJsonAsync("/api/admin/email/test", new EmailTestInput { To = "it@dafa.example" }));
        Assert.True(ok.Sent);
        Assert.Contains(_factory.Sender.Sent, m => m.Id == ok.OutboxId && m.To == "it@dafa.example");
        Assert.Equal("Sent", (await MessageAsync(admin, ok.OutboxId)).Status);

        // A failed test e-mail says why and is not tried again by itself.
        _factory.Sender.Fail = new EmailSendException("Microsoft Graph refused the e-mail: 403 ErrorAccessDenied");
        var failed = await Http.OkAsync<EmailTestResultDto>(admin.PostAsJsonAsync("/api/admin/email/test", new EmailTestInput { To = "it@dafa.example" }));
        Assert.False(failed.Sent);
        Assert.Contains("403", failed.Message);
        Assert.Equal("Failed", (await MessageAsync(admin, failed.OutboxId)).Status);

        // "Send failed e-mails again" queues it; the job then waits as Graph asks (Retry-After).
        var retried = await Http.OkAsync<EmailRetryResultDto>(admin.PostAsync("/api/admin/email/outbox/retry-failed", null));
        Assert.True(retried.Count >= 1);
        Assert.Equal("Waiting", (await MessageAsync(admin, failed.OutboxId)).Status);
        _factory.Sender.Fail = new EmailSendException("429 throttled", retryAfter: TimeSpan.FromHours(2));
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync("/api/admin/system/jobs/run", null)).StatusCode);
        var waiting = await MessageAsync(admin, failed.OutboxId);
        Assert.Equal("Retrying", waiting.Status);
        Assert.Equal(1, waiting.Attempts);
        Assert.True(waiting.NextAttemptAt > DateTime.UtcNow.AddMinutes(100));

        // Not tried again before then, even when the job runs.
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync("/api/admin/system/jobs/run", null)).StatusCode);
        Assert.Equal(1, (await MessageAsync(admin, failed.OutboxId)).Attempts);

        // One e-mail sent again by hand, then refused for good.
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync($"/api/admin/email/outbox/{failed.OutboxId}/retry", null)).StatusCode);
        _factory.Sender.Fail = new EmailSendException("400 invalid recipient", permanent: true);
        Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync("/api/admin/system/jobs/run", null)).StatusCode);
        var final = await MessageAsync(admin, failed.OutboxId);
        Assert.Equal("Failed", final.Status);
        Assert.Contains("400", final.LastError);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/admin/email/outbox/{ok.OutboxId}/retry", null)).StatusCode);

        var log = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>("/api/admin/system/audit?entityType=System&pageSize=100"))!;
        Assert.Contains(log.Items, a => a.Action == "Test e-mail");
        Assert.Contains(log.Items, a => a.Action == "E-mail retry");
        _factory.Sender.Fail = null;
    }
}

public sealed class ReportingApiTests : IClassFixture<HistoryApiFactory>
{
    private readonly HistoryApiFactory _factory;

    public ReportingApiTests(HistoryApiFactory factory)
    {
        _factory = factory;
    }

    private HttpClient Anonymous() => _factory.CreateClient();

    private static HttpRequestMessage Get(string url, string? key)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (key is not null)
        {
            request.Headers.Add("X-Api-Key", key);
        }
        return request;
    }

    private async Task<JsonDocument> ReadAsync(string url, string key)
    {
        var response = await Anonymous().SendAsync(Get(url, key));
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{url}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Keys_are_for_admins_shown_once_and_stored_as_a_hash()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/admin/reporting")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.PostAsJsonAsync("/api/admin/reporting/keys", new ReportingKeyInput { Name = "Mine" })).StatusCode);

        var admin = await _factory.SignInAsync("Sara Dahl");
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/admin/reporting/keys", new ReportingKeyInput { Name = "" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/admin/reporting/keys", new ReportingKeyInput { Name = "Too long", ExpiresInDays = 5000 })).StatusCode);
        var created = await Http.OkAsync<ReportingKeyCreatedDto>(admin.PostAsJsonAsync("/api/admin/reporting/keys", new ReportingKeyInput { Name = "Hash check", ExpiresInDays = 30 }));
        Assert.StartsWith(created.Key.Prefix + "_", created.Secret);
        Assert.Equal("Active", created.Key.Status);
        Assert.Empty(created.Key.SiteIds);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
        var row = await db.ReportingApiKeys.AsNoTracking().SingleAsync(k => k.Id == created.Key.Id);
        Assert.Equal(ReportingKeyService.Hash(created.Secret), row.KeyHash);
        Assert.NotEqual(created.Secret, row.KeyHash);
        Assert.DoesNotContain(created.Secret, row.Prefix + row.KeyHash + row.Name);

        // The overview never shows the secret again.
        var overview = await admin.GetStringAsync("/api/admin/reporting");
        Assert.DoesNotContain(created.Secret, overview);
        Assert.Contains("supplier-scores", overview);
        var audit = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=ReportingApiKey&entityId={created.Key.Id}"))!;
        Assert.Contains(audit.Items, a => a.Action == "Key created");
    }

    [Fact]
    public async Task The_api_reads_flat_datasets_with_paging_and_a_valid_key_only()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var created = await Http.OkAsync<ReportingKeyCreatedDto>(admin.PostAsJsonAsync("/api/admin/reporting/keys", new ReportingKeyInput { Name = "Power BI (all sites)" }));
        var key = created.Secret;

        // No key, a wrong key, a key that only looks right: 401. A session cookie is not a key.
        Assert.Equal(HttpStatusCode.Unauthorized, (await Anonymous().SendAsync(Get("/api/reporting/v1/complaints", null))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Anonymous().SendAsync(Get("/api/reporting/v1/complaints", "dqr_nothere_abc"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Anonymous().SendAsync(Get("/api/reporting/v1/complaints", key + "x"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await admin.GetAsync("/api/reporting/v1/complaints")).StatusCode);

        // The list of datasets, and every row has exactly the listed columns, in order.
        using var list = await ReadAsync("/api/reporting/v1", key);
        var datasets = list.RootElement.GetProperty("datasets").EnumerateArray().ToList();
        Assert.Equal(ReportingDatasets.All.Select(d => d.Name), datasets.Select(d => d.GetProperty("name").GetString()));
        foreach (var set in ReportingDatasets.All)
        {
            using var page = await ReadAsync($"/api/reporting/v1/{set.Name}?pageSize=5", key);
            Assert.Equal(set.Name, page.RootElement.GetProperty("dataset").GetString());
            foreach (var row in page.RootElement.GetProperty("value").EnumerateArray())
            {
                Assert.Equal(set.Columns.Select(c => c.Name), row.EnumerateObject().Select(p => p.Name));
            }
        }

        // Paging: total, next page, the last page has none.
        using (var first = await ReadAsync("/api/reporting/v1/complaints?pageSize=2", key))
        {
            var total = first.RootElement.GetProperty("total").GetInt32();
            Assert.True(total >= 5);
            Assert.Equal(2, first.RootElement.GetProperty("value").GetArrayLength());
            Assert.Equal(2, first.RootElement.GetProperty("nextPage").GetInt32());
            using var last = await ReadAsync($"/api/reporting/v1/complaints?pageSize=2&page={(total + 1) / 2}", key);
            Assert.Equal(JsonValueKind.Null, last.RootElement.GetProperty("nextPage").ValueKind);
        }

        // Date filter on the dataset's date column (complaints: received on).
        var since = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-10);
        using (var recent = await ReadAsync($"/api/reporting/v1/complaints?from={since:yyyy-MM-dd}", key))
        {
            var rows = recent.RootElement.GetProperty("value").EnumerateArray().ToList();
            Assert.NotEmpty(rows);
            Assert.All(rows, r => Assert.True(DateOnly.Parse(r.GetProperty("receivedOn").GetString()!) >= since));
        }

        // The api_key parameter (Power BI "Web API" credential) and CSV.
        var csv = await Anonymous().GetAsync($"/api/reporting/v1/sites?format=csv&api_key={Uri.EscapeDataString(key)}");
        Assert.Equal(HttpStatusCode.OK, csv.StatusCode);
        Assert.Equal("text/csv", csv.Content.Headers.ContentType!.MediaType);
        var text = Encoding.UTF8.GetString(await csv.Content.ReadAsByteArrayAsync()).TrimStart('﻿');
        Assert.StartsWith("id,code,name,country,currency,isActive", text);
        Assert.Contains(",DK,", text);

        Assert.Equal(HttpStatusCode.NotFound, (await Anonymous().SendAsync(Get("/api/reporting/v1/salaries", key))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Anonymous().SendAsync(Get("/api/reporting/v1/inspections?pageSize=100000", key))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Anonymous().SendAsync(Get("/api/reporting/v1/supplier-scores?from=2020-01-01&to=2026-12-31", key))).StatusCode);

        // The last use is recorded.
        var overview = await Http.OkAsync<ReportingOverviewDto>(admin.GetAsync("/api/admin/reporting"));
        Assert.NotNull(overview.Keys.Single(k => k.Id == created.Key.Id).LastUsedAt);
    }

    [Fact]
    public async Task A_site_key_reads_its_sites_only_and_stops_when_revoked()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var sites = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Sites;
        var dk = sites.Single(s => s.Code == "DK").Id;
        var created = await Http.OkAsync<ReportingKeyCreatedDto>(admin.PostAsJsonAsync("/api/admin/reporting/keys", new ReportingKeyInput { Name = "Denmark only", SiteIds = new List<Guid> { dk } }));
        Assert.Equal(new[] { "DK" }, created.Key.SiteCodes);

        using (var complaints = await ReadAsync("/api/reporting/v1/complaints?pageSize=100", created.Secret))
        {
            var rows = complaints.RootElement.GetProperty("value").EnumerateArray().ToList();
            Assert.NotEmpty(rows);
            Assert.All(rows, r => Assert.Equal("DK", r.GetProperty("siteCode").GetString()));
        }
        using (var siteRows = await ReadAsync("/api/reporting/v1/sites", created.Secret))
        {
            Assert.Equal(new[] { "DK" }, siteRows.RootElement.GetProperty("value").EnumerateArray().Select(r => r.GetProperty("code").GetString()));
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await Anonymous().SendAsync(Get("/api/reporting/v1/complaints?site=PL", created.Secret))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Anonymous().SendAsync(Get("/api/reporting/v1/complaints?site=dk", created.Secret))).StatusCode);

        // An active key cannot be deleted; revoked, it reads nothing and can be removed from the list.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync($"/api/admin/reporting/keys/{created.Key.Id}")).StatusCode);
        var revoked = await Http.OkAsync<ReportingKeyDto>(admin.PostAsync($"/api/admin/reporting/keys/{created.Key.Id}/revoke", null));
        Assert.Equal("Revoked", revoked.Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Anonymous().SendAsync(Get("/api/reporting/v1/complaints", created.Secret))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/admin/reporting/keys/{created.Key.Id}")).StatusCode);
    }
}

/// <summary>The API with the demo AI provider (canned examples, nothing is sent).</summary>
public sealed class DemoAiApiFactory : ApiFactory
{
    protected override void AddSettings(Dictionary<string, string> settings)
    {
        settings["Ai:Provider"] = "Demo";
    }
}

/// <summary>The API with Azure OpenAI pointed at a stub handler.</summary>
public sealed class StubAiApiFactory : ApiFactory
{
    public StubHandler Ai { get; } = new(_ => new HttpResponseMessage(HttpStatusCode.OK)
    {
        Content = new StringContent(JsonSerializer.Serialize(new
        {
            choices = new[]
            {
                new
                {
                    message = new
                    {
                        content = "```json\n{\"suggestions\":[{\"code\":\"SUR-02\",\"severity\":\"Minor\",\"reason\":\"Bubbles are porosity.\"},{\"code\":\"NOPE-99\",\"reason\":\"Not in the catalogue\"},{\"code\":\"SUR-02\",\"reason\":\"Twice\"}]}\n```"
                    }
                }
            }
        }), Encoding.UTF8, "application/json")
    });

    protected override void AddSettings(Dictionary<string, string> settings)
    {
        settings["Ai:Provider"] = "AzureOpenAI";
        settings["Ai:Endpoint"] = "https://ai.test";
        settings["Ai:Deployment"] = "qc-suggestions";
        settings["Ai:ApiKey"] = "test-ai-key-not-real";
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(services => services.AddHttpClient(AiProviders.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => Ai));
    }
}

public sealed class AiOffTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public AiOffTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Without_a_provider_ai_is_hidden_and_cannot_be_switched_on()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var status = await Http.OkAsync<AiStatusDto>(jonas.GetAsync("/api/ai/status"));
        Assert.False(status.Enabled);
        Assert.False(status.DefectSuggestions);
        var i = await Http.StartFinalAsync(jonas);
        Assert.Equal(HttpStatusCode.Conflict, (await jonas.PostAsJsonAsync("/api/ai/defect-suggestions", new DefectSuggestionInput { InspectionId = i.Id, Text = "Bubbles on the surface" })).StatusCode);

        var admin = await _factory.SignInAsync("Sara Dahl");
        var setup = await Http.OkAsync<AiAdminDto>(admin.GetAsync("/api/admin/ai"));
        Assert.Equal("None", setup.Provider);
        Assert.False(setup.Configured);
        Assert.False(setup.Enabled);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PutAsJsonAsync("/api/admin/ai", new AiSettingsInput { Enabled = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/admin/ai")).StatusCode);
    }

    [Fact]
    public void Provider_settings_are_checked_and_the_demo_is_for_the_test_site_only()
    {
        static IConfiguration C(Dictionary<string, string?> v) => new ConfigurationBuilder().AddInMemoryCollection(v).Build();
        Assert.Equal("None", AiProviders.Describe(C(new())).Provider);
        Assert.Throws<InvalidOperationException>(() => AiProviders.Describe(C(new() { ["Ai:Provider"] = "Demo", ["Auth:Mode"] = "Entra" })));
        Assert.True(AiProviders.Describe(C(new() { ["Ai:Provider"] = "Demo", ["Auth:Mode"] = "Dev" })).IsDemo);
        Assert.Throws<InvalidOperationException>(() => AiProviders.Describe(C(new() { ["Ai:Provider"] = "Oracle" })));

        var azure = AiProviders.Describe(C(new() { ["Ai:Provider"] = "AzureOpenAI", ["Ai:Endpoint"] = "https://x.openai.azure.com" }));
        Assert.False(azure.Configured);
        Assert.Contains(azure.Problems, p => p.Contains("Ai:Deployment"));
        Assert.Contains(azure.Problems, p => p.Contains("Ai:ApiKey"));
        var anthropic = AiProviders.Describe(C(new() { ["Ai:Provider"] = "Anthropic", ["Ai:ApiKey"] = "k" }));
        Assert.Contains(anthropic.Problems, p => p.Contains("Ai:Model"));
        Assert.Equal("api.anthropic.com", anthropic.Endpoint);
        var ready = AiProviders.Describe(C(new() { ["Ai:Provider"] = "Anthropic", ["Ai:ApiKey"] = "k", ["Ai:Model"] = "configured-model" }));
        Assert.True(ready.Configured);
        Assert.True(ready.KeyConfigured);
    }

    [Fact]
    public void Answers_are_parsed_defensively()
    {
        var types = new List<DefectType>
        {
            new() { Id = Guid.NewGuid(), Code = "DIM-02", Name = "Wrong length" },
            new() { Id = Guid.NewGuid(), Code = "SUR-04", Name = "Wrong colour" }
        };
        var picked = AiAssistService.ParseDefects("Sure! {\"suggestions\":[{\"code\":\"dim-02\",\"severity\":\"Fatal\",\"reason\":\"short\"},{\"code\":\"X\"},{\"code\":\"SUR-04\",\"severity\":\"minor\"}]}", types);
        Assert.Equal(new[] { "DIM-02", "SUR-04" }, picked.Select(p => p.Type.Code));
        Assert.Null(picked[0].Severity);
        Assert.Equal("Minor", picked[1].Severity);
        Assert.Empty(AiAssistService.ParseDefects("no json here", types));

        var root = AiAssistService.ParseRootCause("```json\n{\"whys\":[\"a\",\"b\",\"c\",\"d\",\"e\",\"f\"],\"rootCause\":\"r\",\"actions\":[{\"kind\":\"preventive\",\"description\":\"p\"},{\"kind\":\"weird\",\"description\":\"c\"},{\"description\":\"\"}]}\n```");
        Assert.Equal(5, root.Whys.Count);
        Assert.Equal("r", root.RootCause);
        Assert.Equal(new[] { "Preventive", "Corrective" }, root.Actions.Select(a => a.Kind));
    }
}

public sealed class AiDemoTests : IClassFixture<DemoAiApiFactory>
{
    private readonly DemoAiApiFactory _factory;

    public AiDemoTests(DemoAiApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Demo_suggestions_are_proposals_and_accepting_one_is_audited()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var jonas = await _factory.SignInAsync("Jonas Berg");
        // Configured, but off until an administrator switches it on.
        Assert.False((await Http.OkAsync<AiStatusDto>(jonas.GetAsync("/api/ai/status"))).Enabled);
        var setup = await Http.OkAsync<AiAdminDto>(admin.PutAsJsonAsync("/api/admin/ai", new AiSettingsInput { Enabled = true, DefectSuggestions = true, RootCauseSuggestions = true }));
        Assert.True(setup.Enabled);
        Assert.True(setup.Demo);
        Assert.True((await Http.OkAsync<AiTestResultDto>(admin.PostAsync("/api/admin/ai/test", null))).Ok);

        var status = await Http.OkAsync<AiStatusDto>(jonas.GetAsync("/api/ai/status"));
        Assert.True(status.Enabled && status.Demo && status.DefectSuggestions && status.RootCauseSuggestions);

        var i = await Http.StartFinalAsync(jonas);
        Assert.Equal(HttpStatusCode.BadRequest, (await jonas.PostAsJsonAsync("/api/ai/defect-suggestions", new DefectSuggestionInput { InspectionId = i.Id, Text = "x" })).StatusCode);
        var suggestion = await Http.OkAsync<DefectSuggestionDto>(jonas.PostAsJsonAsync("/api/ai/defect-suggestions", new DefectSuggestionInput { InspectionId = i.Id, Text = "Small bubbles in the profile, and scratches near the end" }));
        Assert.True(suggestion.Demo);
        Assert.Contains(suggestion.Suggestions, s => s.Code == "SUR-02");
        Assert.All(suggestion.Suggestions, s => Assert.Contains("Demo", s.Reason, StringComparison.OrdinalIgnoreCase));

        // Another site's inspection: refused.
        var piotr = await _factory.SignInAsync("Piotr Nowak");
        Assert.Equal(HttpStatusCode.Forbidden, (await piotr.PostAsJsonAsync("/api/ai/defect-suggestions", new DefectSuggestionInput { InspectionId = i.Id, Text = "Bubbles" })).StatusCode);

        // Nothing is saved by a suggestion; accepting one is recorded on the inspection.
        var before = await Http.OkAsync<InspectionDto>(jonas.GetAsync($"/api/inspections/{i.Id}"));
        Assert.Empty(before.Defects);
        Assert.Equal(HttpStatusCode.NoContent, (await jonas.PostAsJsonAsync("/api/ai/accepted", new AiAcceptInput { Kind = "defectType", EntityType = "Inspection", EntityId = i.Id, Text = "SUR-02 Bubbles or porosity" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await jonas.PostAsJsonAsync("/api/ai/accepted", new AiAcceptInput { Kind = "salary", EntityType = "Inspection", EntityId = i.Id, Text = "x" })).StatusCode);
        var log = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=Inspection&entityId={i.Id}"))!;
        var accepted = Assert.Single(log.Items, a => a.Action == AiAssistService.AcceptedAction);
        Assert.Contains("demo suggestion", accepted.Text);
        Assert.Contains("SUR-02", accepted.Text);
        Assert.Equal("Jonas Berg", accepted.UserName);

        // Root cause (5 whys) on a CAPA: for those who may change the CAPA.
        var mette = await _factory.SignInAsync("Mette Holm");
        var metteId = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Users.Single(u => u.Name == "Mette Holm").Id;
        var capa = await Http.OkAsync<CapaDto>(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { InspectionId = i.Id, Title = "Porosity in profiles", Problem = "Bubbles found in the extruded profile.", OwnerId = metteId, DueDate = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(30) }));
        var rc = await Http.OkAsync<RootCauseSuggestionDto>(mette.PostAsJsonAsync($"/api/ai/capas/{capa.Id}/root-cause", new RootCauseSuggestionInput()));
        Assert.True(rc.Demo);
        Assert.Equal(5, rc.Whys.Count);
        Assert.NotEmpty(rc.RootCause);
        Assert.Equal(new[] { "Containment", "Corrective", "Preventive" }, rc.Actions.Select(a => a.Kind));
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.PostAsJsonAsync($"/api/ai/capas/{capa.Id}/root-cause", new RootCauseSuggestionInput())).StatusCode);

        // Suppliers never reach it.
        var supplier = await _factory.SignInAsync("Katarzyna Zielińska");
        Assert.Equal(HttpStatusCode.Forbidden, (await supplier.GetAsync("/api/ai/status")).StatusCode);

        // Switched off again: hidden at once.
        await Http.OkAsync<AiAdminDto>(admin.PutAsJsonAsync("/api/admin/ai", new AiSettingsInput { Enabled = false }));
        Assert.False((await Http.OkAsync<AiStatusDto>(jonas.GetAsync("/api/ai/status"))).Enabled);
        Assert.Equal(HttpStatusCode.Conflict, (await mette.PostAsJsonAsync($"/api/ai/capas/{capa.Id}/root-cause", new RootCauseSuggestionInput())).StatusCode);
    }
}

public sealed class AiServiceTests : IClassFixture<StubAiApiFactory>
{
    private readonly StubAiApiFactory _factory;

    public AiServiceTests(StubAiApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Azure_openai_gets_only_the_text_it_needs_and_unknown_codes_are_dropped()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var setup = await Http.OkAsync<AiAdminDto>(admin.PutAsJsonAsync("/api/admin/ai", new AiSettingsInput { Enabled = true }));
        Assert.Equal("AzureOpenAI", setup.Provider);
        Assert.Equal("ai.test", setup.Endpoint);
        Assert.Equal("qc-suggestions", setup.Model);
        Assert.True(setup.KeyConfigured);
        Assert.False(setup.Demo);
        Assert.DoesNotContain("test-ai-key-not-real", await admin.GetStringAsync("/api/admin/ai"));

        var jonas = await _factory.SignInAsync("Jonas Berg");
        var i = await Http.StartFinalAsync(jonas);
        var result = await Http.OkAsync<DefectSuggestionDto>(jonas.PostAsJsonAsync("/api/ai/defect-suggestions", new DefectSuggestionInput { InspectionId = i.Id, Text = "Air pockets visible in the cut surface" }));
        var only = Assert.Single(result.Suggestions);
        Assert.Equal("SUR-02", only.Code);
        Assert.Equal("Minor", only.Severity);
        Assert.False(result.Demo);

        var (request, body) = _factory.Ai.Requests.Last();
        Assert.Equal("https://ai.test/openai/deployments/qc-suggestions/chat/completions?api-version=" + AzureOpenAiProvider.DefaultApiVersion, request.RequestUri!.AbsoluteUri);
        Assert.Equal("test-ai-key-not-real", request.Headers.GetValues("api-key").Single());
        Assert.Contains("Air pockets visible in the cut surface", body);
        Assert.Contains("SUR-02 |", body);
        // No personal data: not the inspector's name or e-mail address.
        Assert.DoesNotContain("Jonas", body);
        Assert.DoesNotContain("@example.com", body);
        // Jonas's language is Danish: the reasons are asked for in Danish.
        Assert.Contains("Danish", body);
    }
}

/// <summary>The test site's demo data (complaints, self-inspections) with a clock the test can move.</summary>
public sealed class RecordsApiFactory : ApiFactory
{
    public ShiftedClock Clock { get; } = new();

    protected override void AddSettings(Dictionary<string, string> settings)
    {
        settings["Seed:DemoHistory"] = "true";
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(services => services.AddSingleton<IClock>(Clock));
    }
}

public sealed class SearchRecordsTests : IClassFixture<HistoryApiFactory>
{
    private readonly HistoryApiFactory _factory;

    public SearchRecordsTests(HistoryApiFactory factory)
    {
        _factory = factory;
    }

    private static Task<SearchResultDto> SearchAsync(HttpClient client, string q) => Http.OkAsync<SearchResultDto>(client.GetAsync($"/api/search?q={Uri.EscapeDataString(q)}"));

    [Fact]
    public async Task Complaints_and_self_inspections_are_searched_like_their_registers()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var complaints = (await SearchAsync(mette, "Nordic Ventilation")).Groups.Single(g => g.Kind == "complaints");
        var hit = Assert.Single(complaints.Items);
        Assert.StartsWith("CC-", hit.Title);
        Assert.Equal("DK", hit.SiteCode);
        Assert.Equal($"/complaints/{hit.Id}", hit.Link);
        // A Polish user does not see the Danish complaint.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.DoesNotContain((await SearchAsync(anna, "Nordic Ventilation")).Groups, g => g.Kind == "complaints");

        var admin = await _factory.SignInAsync("Sara Dahl");
        var internalGroup = (await SearchAsync(admin, "SSI-")).Groups.Single(g => g.Kind == "selfInspections");
        Assert.True(internalGroup.Total >= 7);
        // A supplier user finds only the own self-inspections, without DAFA's site, and never complaints.
        var supplier = await _factory.SignInAsync("Katarzyna Zielińska");
        var own = (await SearchAsync(supplier, "SSI-")).Groups.Single(g => g.Kind == "selfInspections");
        Assert.True(own.Total >= 1 && own.Total < internalGroup.Total);
        Assert.All(own.Items, x => Assert.Null(x.SiteCode));
        Assert.All(own.Items, x => Assert.StartsWith("/self-inspections/", x.Link));
        Assert.DoesNotContain((await SearchAsync(supplier, "Nordic")).Groups, g => g.Kind == "complaints");
    }

}

/// <summary>Its own demo database: the run below removes records other tests would look for.</summary>
public sealed class RecordsRetentionTests : IClassFixture<RecordsApiFactory>
{
    private readonly RecordsApiFactory _factory;

    public RecordsRetentionTests(RecordsApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Retention_removes_closed_complaints_and_reviewed_self_inspections()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var closed = (await admin.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?status=Closed"))!.Items;
        var complaint = Assert.Single(closed);
        var rejected = (await admin.GetFromJsonAsync<Paged<SelfInspectionListItemDto>>("/api/self-inspections?status=Rejected"))!.Items;
        Assert.NotEmpty(rejected);
        var open = (await admin.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?status=Open"))!.Items.First();

        var overview = (await admin.GetFromJsonAsync<RetentionOverviewDto>("/api/admin/retention"))!;
        Assert.Equal((10, 10), (overview.Settings.ComplaintYears, overview.Settings.SelfInspectionYears));
        var s = overview.Settings;
        var input = new RetentionInput
        {
            DeletionEnabled = true,
            InspectionYears = s.InspectionYears,
            CapaYears = s.CapaYears,
            NotificationMonths = s.NotificationMonths,
            OutboxDays = s.OutboxDays,
            InvitationDays = s.InvitationDays,
            AuditYears = s.AuditYears,
            ComplaintYears = 60
        };
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync("/api/admin/retention", input)).StatusCode);
        input.ComplaintYears = 10;
        input.SelfInspectionYears = 10;
        try
        {
            _factory.Clock.Offset = TimeSpan.FromDays(365 * 11 + 3);
            overview = await Http.OkAsync<RetentionOverviewDto>(admin.PutAsJsonAsync("/api/admin/retention", input));
            Assert.True(overview.Preview.Next.Complaints >= 1);
            Assert.True(overview.Preview.Next.SelfInspections >= 1);
            var run = await Http.OkAsync<RetentionRunDto>(admin.PostAsync("/api/admin/retention/run", null));
            Assert.True(run.Removed.Complaints >= 1);
            Assert.True(run.Removed.SelfInspections >= 1);
            Assert.Contains("customer complaint", run.Message);

            Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/complaints/{complaint.Id}")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/self-inspections/{rejected[0].Id}")).StatusCode);
            // Not closed: kept.
            Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/complaints/{open.Id}")).StatusCode);
            var stub = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=Complaint&entityId={complaint.Id}"))!;
            Assert.Contains(stub.Items, a => a.Action == "Deleted by retention" && a.Text.Contains(complaint.Number));
        }
        finally
        {
            _factory.Clock.Offset = TimeSpan.Zero;
        }
    }
}
