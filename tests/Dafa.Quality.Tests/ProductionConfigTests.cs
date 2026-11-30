using System.Net;
using System.Text.Json;
using Azure.Core;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Infrastructure;
using Dafa.Quality.Infrastructure.Data;
using Dafa.Quality.Infrastructure.Providers;
using Dafa.Quality.Infrastructure.Seed;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Dafa.Quality.Tests;

/// <summary>
/// Production configuration (T21) without Azure: the schema start-up never drops data outside the
/// test site, the Azure Blob file store and the Microsoft Graph e-mail sender are chosen and
/// configured from settings, and the readiness endpoint answers.
/// </summary>
public sealed class ProductionConfigTests : IClassFixture<ApiFactory>, IDisposable
{
    private readonly ApiFactory _factory;
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "dafa-quality-tests", "prod-" + Guid.NewGuid().ToString("N"));

    public ProductionConfigTests(ApiFactory factory)
    {
        _factory = factory;
        Directory.CreateDirectory(_dir);
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_dir, true);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }

    private static IConfiguration Config(Dictionary<string, string?> values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    private AppDbContext SqliteDb(string name)
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite("Data Source=" + Path.Combine(_dir, name + ".db") + ";Pooling=False")
            .Options;
        return new AppDbContext(options);
    }

    private static DatabaseInitializer Initializer(AppDbContext db, IConfiguration configuration) =>
        new(db, configuration, NullLogger<DatabaseInitializer>.Instance);

    // ---------------------------------------------------------------- schema start-up

    [Theory]
    [InlineData("Entra")]
    [InlineData("")]
    public void Recreate_is_refused_outside_the_test_site(string mode)
    {
        using var db = SqliteDb("refuse-" + mode);
        var initializer = Initializer(db, Config(new()
        {
            ["Auth:Mode"] = mode,
            ["Database:RecreateOnModelChange"] = "true"
        }));
        var ex = Assert.Throws<InvalidOperationException>(initializer.EnsureSafeConfiguration);
        Assert.Contains("only allowed on the test site", ex.Message);
    }

    [Fact]
    public void Recreate_is_allowed_on_the_test_site()
    {
        using var db = SqliteDb("allow");
        var initializer = Initializer(db, Config(new()
        {
            ["Auth:Mode"] = "Dev",
            ["Database:RecreateOnModelChange"] = "true"
        }));
        initializer.EnsureSafeConfiguration();
        Assert.True(initializer.IsTestSite);
    }

    [Fact]
    public void Recreate_and_migrate_cannot_be_combined()
    {
        using var db = SqliteDb("combine");
        var initializer = Initializer(db, Config(new()
        {
            ["Auth:Mode"] = "Dev",
            ["Database:RecreateOnModelChange"] = "true",
            ["Database:Schema"] = "Migrate"
        }));
        Assert.Throws<InvalidOperationException>(initializer.EnsureSafeConfiguration);
    }

    [Fact]
    public void Unknown_schema_mode_is_refused()
    {
        using var db = SqliteDb("unknown");
        var initializer = Initializer(db, Config(new() { ["Database:Schema"] = "DropEverything" }));
        Assert.Throws<InvalidOperationException>(() => initializer.SchemaMode);
    }

    [Fact]
    public async Task Schema_mismatch_outside_the_test_site_stops_the_start_and_keeps_the_data()
    {
        // A database created by this version, then marked as created by another version.
        await using (var db = SqliteDb("mismatch"))
        {
            await Initializer(db, Config(new() { ["Auth:Mode"] = "Dev" })).InitializeAsync();
            var row = await db.Settings.SingleAsync(s => s.Key == "schema.hash");
            row.Value = "an-older-version";
            await db.SaveChangesAsync();
        }

        await using (var db = SqliteDb("mismatch"))
        {
            // Even with the recreate switch a production start is refused before anything is touched.
            var withRecreate = Initializer(db, Config(new() { ["Auth:Mode"] = "Entra", ["Database:RecreateOnModelChange"] = "true" }));
            await Assert.ThrowsAsync<InvalidOperationException>(() => withRecreate.InitializeAsync());

            var plain = Initializer(db, Config(new() { ["Auth:Mode"] = "Entra" }));
            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => plain.InitializeAsync());
            Assert.Contains("does not match", ex.Message);
        }

        await using (var db = SqliteDb("mismatch"))
        {
            Assert.Equal(4, await db.Sites.CountAsync());
            Assert.Equal("an-older-version", (await db.Settings.SingleAsync(s => s.Key == "schema.hash")).Value);
        }
    }

    /// <summary>
    /// A database as the previous version left it, with the demo data: no customer list, no customer
    /// id or number on complaints (nor their index), no file name on complaint attachments.
    /// </summary>
    private async Task OlderVersionAsync(string name, string? extraSql = null)
    {
        await using var db = SqliteDb(name);
        await Initializer(db, Config(new() { ["Auth:Mode"] = "Dev", ["Seed:DemoData"] = "true" })).InitializeAsync();
        // Data of the old version: complaints (the demo ones need Seed:DemoHistory and a file
        // store, which this initializer has not) and a complaint photo.
        var owner = Guid.NewGuid();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var site = await db.Sites.Select(s => s.Id).FirstAsync();
        foreach (var (number, customer) in new[] { ("CC-2025-00001", "Harbour Marine Ltd."), ("CC-2025-00002", "Typed Customer ApS") })
        {
            var complaint = new Complaint
            {
                Id = Guid.NewGuid(),
                Number = number,
                SiteId = site,
                CustomerName = customer,
                ReceivedOn = today.AddDays(-10),
                Description = "Kept across the upgrade.",
                OwnerId = owner,
                ResponseDue = today.AddDays(4),
                CreatedById = owner
            };
            db.Complaints.Add(complaint);
            db.ComplaintAttachments.Add(new ComplaintAttachment { Id = Guid.NewGuid(), ComplaintId = complaint.Id, FileKey = $"complaints/{complaint.Id}/photo.jpg", Size = 1234, UploadedById = owner });
        }
        await db.SaveChangesAsync();
        await db.Database.ExecuteSqlRawAsync("DROP TABLE \"Customers\"");
        await db.Database.ExecuteSqlRawAsync("DROP INDEX \"IX_Complaints_CustomerId\"");
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Complaints\" DROP COLUMN \"CustomerId\"");
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Complaints\" DROP COLUMN \"CustomerNo\"");
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE \"ComplaintPhotos\" DROP COLUMN \"FileName\"");
        if (extraSql is not null)
        {
            await db.Database.ExecuteSqlRawAsync(extraSql);
        }
        db.Settings.Add(new AppSetting { Id = Guid.NewGuid(), Key = "test.marker", Value = "kept" });
        (await db.Settings.SingleAsync(s => s.Key == "schema.hash")).Value = "an-older-version";
        await db.SaveChangesAsync();
    }

    private static readonly Dictionary<string, string?> TestSite = new() { ["Auth:Mode"] = "Dev", ["Database:RecreateOnModelChange"] = "true" };

    private static async Task<List<string>> ColumnsAsync(AppDbContext db, string table) =>
        await db.Database.SqlQueryRaw<string>($"SELECT name AS \"Value\" FROM pragma_table_info('{table}')").ToListAsync();

    [Fact]
    public async Task Additive_change_on_the_test_site_is_applied_in_place_and_keeps_the_data()
    {
        await OlderVersionAsync("additive");
        List<string> complaintsBefore;
        int attachmentsBefore, ordersBefore;
        await using (var db = SqliteDb("additive"))
        {
            // The old shape: no customer list, no customer id or number, no file name.
            Assert.Empty(await db.Database.SqlQueryRaw<string>("SELECT name AS \"Value\" FROM sqlite_master WHERE type = 'table' AND name = 'Customers'").ToListAsync());
            Assert.DoesNotContain("CustomerId", await ColumnsAsync(db, "Complaints"));
            Assert.DoesNotContain("FileName", await ColumnsAsync(db, "ComplaintPhotos"));
            complaintsBefore = await db.Database.SqlQueryRaw<string>("SELECT \"Number\" || '|' || \"CustomerName\" AS \"Value\" FROM \"Complaints\" ORDER BY \"Number\"").ToListAsync();
            attachmentsBefore = await db.Database.SqlQueryRaw<int>("SELECT COUNT(*) AS \"Value\" FROM \"ComplaintPhotos\"").SingleAsync();
            ordersBefore = await db.Orders.CountAsync();
            Assert.NotEmpty(complaintsBefore);
        }
        string hash;
        await using (var db = SqliteDb("additive"))
        {
            await Initializer(db, Config(TestSite)).InitializeAsync();
            hash = (await db.Settings.SingleAsync(s => s.Key == "schema.hash")).Value;
        }
        await using (var db = SqliteDb("additive"))
        {
            // The data is still there, the new table, columns and index exist, and the fingerprint is current.
            Assert.Equal("kept", (await db.Settings.SingleAsync(s => s.Key == "test.marker")).Value);
            Assert.Equal(4, await db.Sites.CountAsync());
            Assert.Equal(ordersBefore, await db.Orders.CountAsync());
            Assert.Equal(complaintsBefore, await db.Complaints.OrderBy(c => c.Number).Select(c => c.Number + "|" + c.CustomerName).ToListAsync());
            Assert.All(await db.Complaints.ToListAsync(), c => Assert.Null(c.CustomerId));
            Assert.Equal(attachmentsBefore, await db.ComplaintAttachments.CountAsync());
            Assert.Equal(0, await db.Customers.CountAsync());
            Assert.Contains("CustomerId", await ColumnsAsync(db, "Complaints"));
            Assert.Contains("CustomerNo", await ColumnsAsync(db, "Complaints"));
            Assert.Contains("FileName", await ColumnsAsync(db, "ComplaintPhotos"));
            Assert.Empty(await db.ComplaintAttachments.Where(a => a.FileName != "").Select(a => a.FileName).ToListAsync());
            Assert.Single(await db.Database.SqlQueryRaw<string>("SELECT name AS \"Value\" FROM sqlite_master WHERE type = 'index' AND name = 'IX_Complaints_CustomerId'").ToListAsync());
            Assert.NotEqual("an-older-version", hash);
            // A second start finds nothing to do.
            await Initializer(db, Config(TestSite)).InitializeAsync();
            Assert.Equal("kept", (await db.Settings.SingleAsync(s => s.Key == "test.marker")).Value);
        }
    }

    [Fact]
    public async Task Schema_upgrade_is_a_no_op_on_a_fresh_database()
    {
        await using var db = SqliteDb("fresh");
        await Initializer(db, Config(new() { ["Auth:Mode"] = "Dev" })).InitializeAsync();
        const string shapeSql = "SELECT m.name || '.' || p.name AS \"Value\" FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' "
            + "UNION ALL SELECT name AS \"Value\" FROM sqlite_master WHERE type = 'index'";
        var before = (await db.Database.SqlQueryRaw<string>(shapeSql).ToListAsync()).Order().ToList();
        Assert.True(await SchemaUpgrader.TryUpgradeAsync(db, NullLogger.Instance, CancellationToken.None));
        Assert.Equal(before, (await db.Database.SqlQueryRaw<string>(shapeSql).ToListAsync()).Order().ToList());
    }

    [Fact]
    public async Task Non_additive_change_on_the_test_site_still_recreates()
    {
        // A column the model no longer has cannot be reconciled in place.
        await OlderVersionAsync("removed", "ALTER TABLE \"Sites\" ADD COLUMN \"Legacy\" TEXT NULL");
        await using (var db = SqliteDb("removed"))
        {
            await Initializer(db, Config(TestSite)).InitializeAsync();
        }
        await using (var db = SqliteDb("removed"))
        {
            Assert.False(await db.Settings.AnyAsync(s => s.Key == "test.marker"));
            Assert.Equal(4, await db.Sites.CountAsync());
            Assert.Equal(0, await db.Customers.CountAsync());
        }
    }

    [Fact]
    public async Task Migrate_mode_is_refused_with_sqlite()
    {
        await using var db = SqliteDb("migrate-sqlite");
        var initializer = Initializer(db, Config(new() { ["Auth:Mode"] = "Entra", ["Database:Schema"] = "Migrate" }));
        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => initializer.InitializeAsync());
        Assert.Contains("SQL Server", ex.Message);
    }

    [Fact]
    public async Task Migrate_mode_without_migrations_stops_before_connecting()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            // Nothing listens here; the check must fail before any connection is tried.
            .UseSqlServer("Server=tcp:127.0.0.1,1;Database=none;User Id=x;Password=x;Connect Timeout=1;Encrypt=False")
            .Options;
        await using var db = new AppDbContext(options);
        if (db.Database.GetMigrations().Any())
        {
            // Once the initial migration is part of the build this case no longer exists.
            return;
        }
        var initializer = Initializer(db, Config(new() { ["Auth:Mode"] = "Entra", ["Database:Schema"] = "Migrate" }));
        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => initializer.InitializeAsync());
        Assert.Contains("no EF Core migrations", ex.Message);
    }

    // ---------------------------------------------------------------- provider selection

    private ServiceProvider Services(Dictionary<string, string?> values)
    {
        values.TryAdd("Database:Provider", "Sqlite");
        values.TryAdd("ConnectionStrings:Default", "Data Source=" + Path.Combine(_dir, "di.db"));
        var configuration = Config(values);
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(configuration);
        services.AddDafaInfrastructure(configuration, _dir);
        return services.BuildServiceProvider();
    }

    [Fact]
    public void AzureBlob_is_chosen_by_configuration_and_uses_the_service_address()
    {
        using var provider = Services(new()
        {
            ["Files:Provider"] = "AzureBlob",
            ["Files:AzureBlob:ServiceUri"] = "https://stdafaquality.blob.core.windows.net",
            ["Files:AzureBlob:Container"] = "quality"
        });
        var store = Assert.IsType<AzureBlobFileStore>(provider.GetRequiredService<IFileStore>());
        Assert.Equal("AzureBlob", store.Name);
        Assert.Equal("https://stdafaquality.blob.core.windows.net/quality", store.ContainerUri.ToString().TrimEnd('/'));
    }

    [Fact]
    public void AzureBlob_without_an_address_is_refused()
    {
        var ex = Assert.Throws<InvalidOperationException>(() => new AzureBlobFileStore(Config(new()), new FakeCredential()));
        Assert.Contains("ServiceUri", ex.Message);
    }

    [Fact]
    public void AzureBlob_container_defaults_to_quality()
    {
        var store = new AzureBlobFileStore(Config(new() { ["Files:AzureBlob:ServiceUri"] = "https://account.blob.core.windows.net/" }), new FakeCredential());
        Assert.EndsWith("/quality", store.ContainerUri.AbsoluteUri.TrimEnd('/'));
    }

    [Theory]
    [InlineData("inspections/abc", "photo.JPG", "inspections/abc/", ".jpg")]
    [InlineData("../../etc", "x.png", "etc/", ".png")]
    [InlineData("", "signature", "misc/", "")]
    [InlineData("photos", "bad.p%hp", "photos/", "")]
    [InlineData("photos", "long.abcdefghijkl", "photos/", "")]
    public void AzureBlob_keys_are_safe(string folder, string fileName, string prefix, string extension)
    {
        var key = AzureBlobFileStore.MakeKey(folder, fileName);
        Assert.StartsWith(prefix, key);
        Assert.EndsWith(extension, key);
        Assert.DoesNotContain("..", key);
        Assert.Equal(prefix.Length + 32 + extension.Length, key.Length);
    }

    [Fact]
    public void Unknown_providers_are_refused()
    {
        Assert.Throws<InvalidOperationException>(() => Services(new() { ["Files:Provider"] = "Ftp" }));
        Assert.Throws<InvalidOperationException>(() => Services(new() { ["Email:Provider"] = "Carrier pigeon" }));
    }

    [Fact]
    public void Graph_is_chosen_by_configuration()
    {
        using var provider = Services(new()
        {
            ["Email:Provider"] = "Graph",
            ["Email:Graph:Sender"] = "quality@dafa.example"
        });
        var sender = provider.GetRequiredService<IEmailSender>();
        Assert.IsType<GraphEmailSender>(sender);
        Assert.Equal("Graph", sender.Name);
    }

    // ---------------------------------------------------------------- Microsoft Graph e-mail

    [Fact]
    public void Graph_requires_a_sender_mailbox()
    {
        var ex = Assert.Throws<InvalidOperationException>(() =>
            new GraphEmailSender(Config(new()), new FakeHttpClientFactory(new RecordingHandler(HttpStatusCode.Accepted)), new FakeCredential()));
        Assert.Contains("Email:Graph:Sender", ex.Message);
    }

    [Fact]
    public async Task Graph_sends_the_html_version_as_the_sender_mailbox_with_a_token()
    {
        var handler = new RecordingHandler(HttpStatusCode.Accepted);
        var sender = new GraphEmailSender(
            Config(new() { ["Email:Graph:Sender"] = "quality@dafa.example" }),
            new FakeHttpClientFactory(handler),
            new FakeCredential());
        await sender.SendAsync(new OutboxMessage
        {
            Id = Guid.NewGuid(),
            To = "anna@dafa.example; jonas@dafa.example",
            Subject = "Inspection QC-2026-00001 submitted",
            Body = "Text body",
            HtmlBody = "<p>Html body</p>"
        }, CancellationToken.None);

        Assert.NotNull(handler.Request);
        Assert.Equal(HttpMethod.Post, handler.Request!.Method);
        Assert.Matches("^https://graph\\.microsoft\\.com/v1\\.0/users/quality(%40|@)dafa\\.example/sendMail$", handler.Request.RequestUri!.AbsoluteUri);
        Assert.Equal("Bearer", handler.Request.Headers.Authorization!.Scheme);
        Assert.Equal("test-token", handler.Request.Headers.Authorization.Parameter);

        using var json = JsonDocument.Parse(handler.Body!);
        var message = json.RootElement.GetProperty("message");
        Assert.Equal("Inspection QC-2026-00001 submitted", message.GetProperty("subject").GetString());
        Assert.Equal("HTML", message.GetProperty("body").GetProperty("contentType").GetString());
        Assert.Equal("<p>Html body</p>", message.GetProperty("body").GetProperty("content").GetString());
        var to = message.GetProperty("toRecipients").EnumerateArray()
            .Select(r => r.GetProperty("emailAddress").GetProperty("address").GetString()).ToList();
        Assert.Equal(new[] { "anna@dafa.example", "jonas@dafa.example" }, to);
        Assert.False(json.RootElement.GetProperty("saveToSentItems").GetBoolean());
    }

    [Fact]
    public void Graph_payload_falls_back_to_the_text_body()
    {
        var payload = GraphEmailSender.BuildPayload(new OutboxMessage { To = "a@dafa.example", Subject = "S", Body = "Plain" }, true);
        using var json = JsonDocument.Parse(payload);
        var body = json.RootElement.GetProperty("message").GetProperty("body");
        Assert.Equal("Text", body.GetProperty("contentType").GetString());
        Assert.Equal("Plain", body.GetProperty("content").GetString());
        Assert.True(json.RootElement.GetProperty("saveToSentItems").GetBoolean());
    }

    [Fact]
    public async Task Graph_refusal_is_an_error_so_the_outbox_retries()
    {
        var sender = new GraphEmailSender(
            Config(new() { ["Email:Graph:Sender"] = "quality@dafa.example" }),
            new FakeHttpClientFactory(new RecordingHandler(HttpStatusCode.Forbidden, "{\"error\":{\"code\":\"ErrorAccessDenied\"}}")),
            new FakeCredential());
        var ex = await Assert.ThrowsAsync<EmailSendException>(() =>
            sender.SendAsync(new OutboxMessage { To = "a@dafa.example", Subject = "S", Body = "B" }, CancellationToken.None));
        Assert.Contains("403", ex.Message);
        // A refused permission can be fixed by IT, so the outbox keeps retrying it.
        Assert.False(ex.Permanent);
    }

    // ---------------------------------------------------------------- health

    [Fact]
    public async Task Readiness_checks_the_database()
    {
        var client = _factory.CreateClient();
        var response = await client.GetAsync("/healthz/ready");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("Healthy", await response.Content.ReadAsStringAsync());
    }

    private sealed class FakeCredential : TokenCredential
    {
        public override AccessToken GetToken(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new("test-token", DateTimeOffset.UtcNow.AddHours(1));

        public override ValueTask<AccessToken> GetTokenAsync(TokenRequestContext requestContext, CancellationToken cancellationToken) =>
            new(GetToken(requestContext, cancellationToken));
    }

    private sealed class RecordingHandler : HttpMessageHandler
    {
        private readonly HttpStatusCode _status;
        private readonly string _answer;

        public RecordingHandler(HttpStatusCode status, string answer = "")
        {
            _status = status;
            _answer = answer;
        }

        public HttpRequestMessage? Request { get; private set; }
        public string? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Request = request;
            Body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            return new HttpResponseMessage(_status) { Content = new StringContent(_answer) };
        }
    }

    private sealed class FakeHttpClientFactory : IHttpClientFactory
    {
        private readonly HttpMessageHandler _handler;

        public FakeHttpClientFactory(HttpMessageHandler handler)
        {
            _handler = handler;
        }

        public HttpClient CreateClient(string name) => new(_handler, disposeHandler: false);
    }
}
