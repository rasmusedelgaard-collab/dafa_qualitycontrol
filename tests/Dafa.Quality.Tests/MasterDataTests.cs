using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Dafa.Quality.Core.Dtos;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>
/// The API with both master data sources wired to fakes: the ERP SQL source reads a SQLite file
/// (MasterData:Sql:Provider=Sqlite), and Power BI is a stub HTTP handler for Entra and the REST API.
/// </summary>
public sealed class MasterDataApiFactory : ApiFactory
{
    public const string Secret = "test-client-secret-not-real";

    public string ErpPath { get; } = Path.Combine(Path.GetTempPath(), "dafa-quality-tests", "erp-" + Guid.NewGuid().ToString("N") + ".db");
    public PowerBiStub PowerBi { get; } = new();

    public MasterDataApiFactory()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(ErpPath)!);
        Erp("""
            CREATE TABLE erp_items (ItemNo TEXT, ItemName TEXT, ProductTypeCode TEXT, Unit TEXT, Blocked INTEGER);
            CREATE TABLE erp_product_types (Code TEXT, Name TEXT, NameDa TEXT);
            CREATE TABLE erp_suppliers (SupplierNumber TEXT, SupplierName TEXT, Country TEXT, RegistrationNumber TEXT);
            INSERT INTO erp_items VALUES ('10-2041', 'EPDM door seal profile 12x8 mm', 'PROFILE', 'm', 0);
            INSERT INTO erp_items VALUES ('77-0001', 'Silicone tube 6x9 mm', 'PROFILE', 'm', 0);
            INSERT INTO erp_items VALUES ('77-0002', 'Foam strip 10x5 mm', 'tape', 'roll', 0);
            INSERT INTO erp_items VALUES (NULL, 'No number', NULL, NULL, 0);
            CREATE TABLE erp_customers (SiteCode TEXT, CustomerNo TEXT, CustomerName TEXT, Country TEXT, Blocked INTEGER);
            INSERT INTO erp_customers VALUES ('DK', 'D-900', 'Harbour Marine Service ApS', 'Denmark', 0);
            INSERT INTO erp_customers VALUES ('DK', '10001', 'Nordic Ventilation A/S', 'Denmark', 0);
            INSERT INTO erp_customers VALUES ('XX', '1', 'Customer of an unknown site', NULL, 0);
            CREATE TABLE erp_customers_pl (No TEXT, Name TEXT);
            INSERT INTO erp_customers_pl VALUES ('P-1', 'Okna Test Sp. z o.o.');
            """);
    }

    public void Erp(string sql)
    {
        using var connection = new SqliteConnection("Data Source=" + ErpPath + ";Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    protected override void AddSettings(Dictionary<string, string> settings)
    {
        settings["MasterData:Sql:Provider"] = "Sqlite";
        settings["MasterData:Sql:ConnectionString"] = "Data Source=" + ErpPath + ";Pooling=False";
        settings["MasterData:Sql:ItemsQuery"] = "SELECT ItemNo, ItemName, ProductTypeCode, Unit, CASE Blocked WHEN 1 THEN 0 ELSE 1 END AS IsActive FROM erp_items";
        settings["MasterData:Sql:ProductTypesQuery"] = "SELECT Code AS ProductTypeCode, Name, NameDa FROM erp_product_types";
        // Round 3, batch B: a group-wide customer query with SiteCode, and one query for Poland.
        settings["MasterData:Sql:CustomersQuery"] = "SELECT SiteCode, CustomerNo, CustomerName, Country, CASE Blocked WHEN 1 THEN 0 ELSE 1 END AS IsActive FROM erp_customers";
        settings["MasterData:Sql:Sites:PL:CustomersQuery"] = "SELECT No AS CustomerNo, Name AS CustomerName FROM erp_customers_pl";
        settings["MasterData:PowerBi:ClientSecret"] = Secret;
        settings["MasterData:PowerBi:AuthorityUrl"] = "https://login.test";
        settings["MasterData:PowerBi:ApiUrl"] = "https://powerbi.test";
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(services =>
            services.AddHttpClient("PowerBi").ConfigurePrimaryHttpMessageHandler(() => PowerBi));
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        try
        {
            File.Delete(ErpPath);
        }
        catch (IOException)
        {
        }
    }
}

/// <summary>Plays Entra (client credentials) and the Power BI executeQueries endpoint.</summary>
public sealed class PowerBiStub : HttpMessageHandler
{
    public List<string> Requests { get; } = new();
    public string? LastDax { get; private set; }
    public string? LastAuthorization { get; private set; }
    public bool RejectSignIn { get; set; }
    public string RowsJson { get; set; } = "[]";

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
        Requests.Add(request.Method + " " + request.RequestUri);
        if (request.RequestUri!.Host == "login.test")
        {
            if (RejectSignIn || !body.Contains("client_secret=" + MasterDataApiFactory.Secret, StringComparison.Ordinal))
            {
                return Json(HttpStatusCode.Unauthorized, """{"error":"invalid_client","error_description":"AADSTS7000215: Invalid client secret provided."}""");
            }
            return Json(HttpStatusCode.OK, """{"token_type":"Bearer","expires_in":3599,"access_token":"fake-token"}""");
        }
        LastAuthorization = request.Headers.Authorization?.ToString();
        using var json = JsonDocument.Parse(body);
        LastDax = json.RootElement.GetProperty("queries")[0].GetProperty("query").GetString();
        if (LastAuthorization != "Bearer fake-token")
        {
            return Json(HttpStatusCode.Forbidden, """{"error":{"code":"PowerBINotAuthorizedException","message":"Not authorized"}}""");
        }
        var rows = LastDax!.StartsWith("EVALUATE ROW", StringComparison.Ordinal) ? """[{"[Ok]":1}]""" : RowsJson;
        return Json(HttpStatusCode.OK, "{\"results\":[{\"tables\":[{\"rows\":" + rows + "}]}]}");
    }

    private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
}

/// <summary>Release 4 (B3–B7): item master, sync from ERP SQL and Power BI, secrets never shown.</summary>
public sealed class MasterDataTests : IClassFixture<MasterDataApiFactory>
{
    private readonly MasterDataApiFactory _factory;

    public MasterDataTests(MasterDataApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static Task<MasterDataSyncDto> SourcesAsync(HttpClient admin, string items = "None", string productTypes = "None", string suppliers = "None", string customers = "None") =>
        OkAsync<MasterDataSyncDto>(admin.PutAsJsonAsync("/api/admin/master-data/sync", new MasterDataSyncInput { Items = items, ProductTypes = productTypes, Suppliers = suppliers, Customers = customers, ScheduleHours = 0 }));

    [Fact]
    public async Task Customers_sync_per_site_and_link_typed_complaints_by_name()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var overview = await OkAsync<MasterDataSyncDto>(admin.GetAsync("/api/admin/master-data"));
        Assert.True(overview.Sql.CustomersQuery);
        Assert.Equal(new[] { "PL" }, overview.Sql.CustomerSites);

        // A complaint typed as "Harbour Marine Service ApS" before the customer list existed is not linked yet.
        await LegacyComplaints.AddAsync(_factory, FlowSteps.SiteDk, "Harbour Marine Service ApS");
        var before = (await admin.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?linked=false&pageSize=500"))!;
        var legacy = Assert.Single(before.Items, c => c.CustomerName == "Harbour Marine Service ApS");
        Assert.Null(legacy.CustomerId);

        await SourcesAsync(admin, customers: "Sql");
        try
        {
            var status = (await OkAsync<MasterDataSyncDto>(admin.PostAsync("/api/admin/master-data/sync-now?entity=Customers", null))).Status.Single(s => s.Entity == "Customers");
            Assert.True(status.Ok, status.Error);
            Assert.Equal(4, status.Read);
            Assert.Equal(1, status.Skipped); // unknown site
            Assert.Equal(2, status.Added); // D-900 and P-1
            Assert.Equal(1, status.Updated); // the demo customer 10001 is now from the ERP
            Assert.True(status.Deactivated >= 10); // the other demo customers of DK and PL, not of IT or CN
            Assert.True(status.Linked >= 1);

            var linked = (await admin.GetFromJsonAsync<Paged<ComplaintListItemDto>>($"/api/complaints?q={Uri.EscapeDataString("Harbour Marine Service")}"))!;
            var now = Assert.Single(linked.Items, c => c.Id == legacy.Id);
            Assert.Equal("D-900", now.CustomerNo);
            Assert.NotNull(now.CustomerId);
            Assert.Contains(now.Id, (await admin.GetFromJsonAsync<Paged<ComplaintListItemDto>>($"/api/complaints?customerId={now.CustomerId}"))!.Items.Select(c => c.Id));

            // Settings › Customers lists active and inactive customers: the new ERP customer, and the
            // demo customer of the same site that the ERP did not return, now inactive.
            var customers = await OkAsync<Paged<CustomerDto>>(admin.GetAsync("/api/customers?q=okna"));
            Assert.Equal(2, customers.Total);
            var okna = Assert.Single(customers.Items, c => c.IsActive);
            Assert.Equal(("PL", "P-1", "Sql"), (okna.SiteCode, okna.Number, okna.Source));
            var demo = Assert.Single(customers.Items, c => !c.IsActive);
            Assert.Equal(("PL", "Okna Wrocław Sp. z o.o.", "Demo"), (demo.SiteCode, demo.Name, demo.Source));
            Assert.Equal(okna.Id, Assert.Single((await OkAsync<Paged<CustomerDto>>(admin.GetAsync("/api/customers?q=okna&active=true"))).Items).Id);
            var pl = await OkAsync<List<CustomerRefDto>>(admin.GetAsync($"/api/customers/lookup?siteId={FlowSteps.SitePl}"));
            Assert.Equal(new[] { "P-1" }, pl.Select(c => c.Number));
            var it = await OkAsync<List<CustomerRefDto>>(admin.GetAsync($"/api/customers/lookup?siteId={FlowSteps.SiteIt}"));
            Assert.True(it.Count > 3); // untouched: no Italian rows came back

            // Site scope: a Danish inspector sees Danish customers only; suppliers none.
            var jonas = await _factory.SignInAsync("Jonas Berg");
            Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync($"/api/customers/lookup?siteId={FlowSteps.SitePl}")).StatusCode);
            var mine = await OkAsync<List<CustomerRefDto>>(jonas.GetAsync("/api/customers/lookup"));
            Assert.All(mine, c => Assert.Equal(FlowSteps.SiteDk, c.SiteId));

            var audit = await OkAsync<Paged<AuditEventDto>>(admin.GetAsync("/api/admin/system/audit?entityType=MasterData&pageSize=20"));
            Assert.Contains(audit.Items, a => a.Action == "Sync" && a.Text.StartsWith("Customers from ERP SQL: 4 read, 2 new", StringComparison.Ordinal) && a.Text.Contains("linked by name", StringComparison.Ordinal));
        }
        finally
        {
            await SourcesAsync(admin);
        }
    }

    [Fact]
    public async Task Items_list_with_search_and_paging_and_manual_edit_only_without_sync()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        await SourcesAsync(admin);
        var page = await OkAsync<Paged<ItemDto>>(admin.GetAsync("/api/admin/items?q=gasket&pageSize=1"));
        Assert.Equal(3, page.Total); // two die-cut gaskets and the window gasket profile
        Assert.Single(page.Items);
        var created = await OkAsync<ItemDto>(admin.PostAsJsonAsync("/api/admin/items", new ItemInput { Number = "M-1", Name = "Manual item", ProductTypeCode = "tape", Unit = "pcs" }));
        Assert.Equal("TAPE", created.ProductTypeCode);
        Assert.Equal("Manual", created.Source);
        var unknownType = await admin.PostAsJsonAsync("/api/admin/items", new ItemInput { Number = "M-2", Name = "X", ProductTypeCode = "NOPE", Unit = "pcs" });
        Assert.Equal(HttpStatusCode.BadRequest, unknownType.StatusCode);

        var inspector = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await inspector.GetAsync("/api/admin/items")).StatusCode);

        await SourcesAsync(admin, items: "Sql");
        try
        {
            var refused = await admin.PostAsJsonAsync("/api/admin/items", new ItemInput { Number = "M-3", Name = "Y", Unit = "pcs" });
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        }
        finally
        {
            await SourcesAsync(admin);
        }
    }

    [Fact]
    public async Task Sql_sync_upserts_by_key_marks_missing_inactive_and_is_audited()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        await SourcesAsync(admin, items: "Sql", productTypes: "Sql");
        try
        {
            var sync = await OkAsync<MasterDataSyncDto>(admin.PostAsync("/api/admin/master-data/sync-now?entity=Items", null));
            var status = sync.Status.Single(s => s.Entity == "Items");
            Assert.True(status.Ok, status.Error);
            Assert.Equal(4, status.Read);
            Assert.Equal(1, status.Skipped);
            Assert.Equal(2, status.Added);
            Assert.True(status.Deactivated > 5);
            var synced = await OkAsync<Paged<ItemDto>>(admin.GetAsync("/api/admin/items?q=77-000"));
            Assert.All(synced.Items, i => Assert.Equal("Sql", i.Source));
            Assert.Equal("TAPE", synced.Items.Single(i => i.Number == "77-0002").ProductTypeCode);
            var stillThere = await OkAsync<Paged<ItemDto>>(admin.GetAsync("/api/admin/items?q=30-1108"));
            Assert.False(Assert.Single(stillThere.Items).IsActive);

            // Second run: a renamed and a blocked item; nothing new, nothing deleted.
            _factory.Erp("UPDATE erp_items SET ItemName = 'Silicone tube 6x9 mm, red' WHERE ItemNo = '77-0001'; UPDATE erp_items SET Blocked = 1 WHERE ItemNo = '77-0002';");
            status = (await OkAsync<MasterDataSyncDto>(admin.PostAsync("/api/admin/master-data/sync-now?entity=Items", null))).Status.Single(s => s.Entity == "Items");
            Assert.True(status.Ok, status.Error);
            Assert.Equal(0, status.Added);
            Assert.Equal(2, status.Updated);
            var after = await OkAsync<Paged<ItemDto>>(admin.GetAsync("/api/admin/items?q=77-000"));
            Assert.Equal("Silicone tube 6x9 mm, red", after.Items.Single(i => i.Number == "77-0001").Name);
            Assert.False(after.Items.Single(i => i.Number == "77-0002").IsActive);

            // An empty answer changes nothing and is reported as a failure.
            status = (await OkAsync<MasterDataSyncDto>(admin.PostAsync("/api/admin/master-data/sync-now?entity=ProductTypes", null))).Status.Single(s => s.Entity == "ProductTypes");
            Assert.False(status.Ok);
            Assert.Contains("no rows", status.Error);
            var lookups = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
            Assert.All(lookups.ProductTypes, p => Assert.True(p.IsActive));

            var audit = await OkAsync<Paged<AuditEventDto>>(admin.GetAsync("/api/admin/system/audit?entityType=MasterData&pageSize=20"));
            Assert.Contains(audit.Items, a => a.Action == "Sync" && a.Text.StartsWith("Items from ERP SQL: 4 read, 2 new", StringComparison.Ordinal));
            Assert.Contains(audit.Items, a => a.Action == "Sync failed" && a.Text.Contains("Product types", StringComparison.Ordinal));

            // A synced product type cannot be deleted, only set inactive.
            var usage = await OkAsync<UsageDto>(admin.GetAsync($"/api/admin/reference/product-types/{lookups.ProductTypes.First().Id}/usage"));
            Assert.False(usage.CanDelete);
            Assert.Contains("synced", usage.Reason);
        }
        finally
        {
            await SourcesAsync(admin);
        }
    }

    [Fact]
    public async Task Power_bi_sync_reads_suppliers_and_never_returns_the_secret()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var connection = new PowerBiSettingsInput
        {
            TenantId = "contoso.onmicrosoft.com",
            ClientId = "11111111-2222-3333-4444-555555555555",
            WorkspaceId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            DatasetId = "ffffffff-1111-2222-3333-444444444444",
            SuppliersQuery = "Suppliers"
        };
        var bad = await admin.PutAsJsonAsync("/api/admin/master-data/power-bi", new PowerBiSettingsInput { WorkspaceId = "not-a-guid" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var saved = await OkAsync<MasterDataSyncDto>(admin.PutAsJsonAsync("/api/admin/master-data/power-bi", connection));
        Assert.True(saved.PowerBi.ClientSecretConfigured);
        Assert.Equal("MasterData:PowerBi:ClientSecret", saved.PowerBi.ClientSecretSetting);
        var raw = await admin.GetStringAsync("/api/admin/master-data");
        Assert.DoesNotContain(MasterDataApiFactory.Secret, raw);

        var test = await OkAsync<ConnectionTestDto>(admin.PostAsync("/api/admin/master-data/test/power-bi", null));
        Assert.True(test.Ok, test.Message);

        _factory.PowerBi.RowsJson = """
            [
              {"Suppliers[SupplierNumber]":"S-1001","Suppliers[SupplierName]":"Nordic Polymer Supply ApS","Suppliers[Country]":"Denmark","Suppliers[RegistrationNumber]":"DK12345678"},
              {"Suppliers[SupplierNumber]":"S-2001","Suppliers[SupplierName]":"New Supplier GmbH","Suppliers[Country]":null,"Suppliers[RegistrationNumber]":"DE999"}
            ]
            """;
        await SourcesAsync(admin, suppliers: "PowerBi");
        try
        {
            var status = (await OkAsync<MasterDataSyncDto>(admin.PostAsync("/api/admin/master-data/sync-now?entity=Suppliers", null))).Status.Single(s => s.Entity == "Suppliers");
            Assert.True(status.Ok, status.Error);
            Assert.Equal("EVALUATE 'Suppliers'", _factory.PowerBi.LastDax);
            Assert.Equal("Bearer fake-token", _factory.PowerBi.LastAuthorization);
            Assert.Contains(_factory.PowerBi.Requests, r => r.Contains("/v1.0/myorg/groups/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/datasets/ffffffff-1111-2222-3333-444444444444/executeQueries", StringComparison.Ordinal));
            Assert.Equal(1, status.Added);
            Assert.Equal(1, status.Updated);
            Assert.True(status.Deactivated >= 5);

            var suppliers = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Suppliers;
            var nordic = suppliers.Single(s => s.Number == "S-1001");
            Assert.Equal("DK12345678", nordic.RegistrationNumber);
            Assert.Equal("PowerBi", nordic.Source);
            Assert.True(nordic.IsActive);
            Assert.False(suppliers.Single(s => s.Number == "S-1002").IsActive);
            Assert.Equal("New Supplier GmbH", suppliers.Single(s => s.Number == "S-2001").Name);

            // Adding suppliers by hand is closed while they are synced.
            var refused = await admin.PostAsJsonAsync("/api/admin/reference/suppliers", new SupplierInput { Number = "X-9", Name = "Hand made" });
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);

            // Entra refusing the sign-in (another app registration, not cached) shows Entra's reason, never the secret.
            _factory.PowerBi.RejectSignIn = true;
            await OkAsync<MasterDataSyncDto>(admin.PutAsJsonAsync("/api/admin/master-data/power-bi", new PowerBiSettingsInput
            {
                TenantId = connection.TenantId,
                ClientId = "99999999-2222-3333-4444-555555555555",
                WorkspaceId = connection.WorkspaceId,
                DatasetId = connection.DatasetId,
                SuppliersQuery = connection.SuppliersQuery
            }));
            var failed = await OkAsync<ConnectionTestDto>(admin.PostAsync("/api/admin/master-data/test/power-bi", null));
            Assert.False(failed.Ok);
            Assert.Contains("AADSTS7000215", failed.Message);
            Assert.DoesNotContain(MasterDataApiFactory.Secret, failed.Message);
        }
        finally
        {
            _factory.PowerBi.RejectSignIn = false;
            await SourcesAsync(admin);
        }
    }

    [Fact]
    public async Task Sql_connection_test_and_schedule_validation()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var test = await OkAsync<ConnectionTestDto>(admin.PostAsync("/api/admin/master-data/test/sql", null));
        Assert.True(test.Ok, test.Message);
        Assert.Contains("items", test.Message);
        var bad = await admin.PutAsJsonAsync("/api/admin/master-data/sync", new MasterDataSyncInput { Items = "Excel", ScheduleHours = 5 });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var dto = await OkAsync<MasterDataSyncDto>(admin.GetAsync("/api/admin/master-data"));
        Assert.True(dto.Sql.ConnectionConfigured);
        Assert.True(dto.Sql.ItemsQuery);
        Assert.False(dto.Sql.SuppliersQuery);
        var inspector = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await inspector.GetAsync("/api/admin/master-data")).StatusCode);
    }
}
