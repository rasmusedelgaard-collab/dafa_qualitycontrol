using System.Net;
using System.Net.Http.Json;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>Audit log (T20): filters, paging, before/after, site, CSV export, admin only, append-only.</summary>
public sealed class AuditLogTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    private readonly ApiFactory _factory;

    public AuditLogTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static Task<Paged<AuditEventDto>> AuditAsync(HttpClient client, string query) =>
        OkAsync<Paged<AuditEventDto>>(client.GetAsync("/api/admin/system/audit?" + query));

    [Fact]
    public async Task Only_admins_read_the_audit_log()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync("/api/admin/system/audit")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync("/api/admin/system/audit/options")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync("/api/admin/system/audit/export")).StatusCode);
        var supplier = await _factory.SignInAsync("Katarzyna Zielińska");
        Assert.Equal(HttpStatusCode.Forbidden, (await supplier.GetAsync("/api/admin/system/audit")).StatusCode);
    }

    [Fact]
    public async Task Filters_by_period_user_action_type_reference_and_site_with_before_and_after()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var jonas = await _factory.SignInAsync("Jonas Berg");

        // An inspection at DK, and a change of the DK hourly rate.
        var order = (await jonas.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await jonas.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var inspection = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 200 }));
        var site = (await admin.GetFromJsonAsync<List<SiteDto>>("/api/sites"))!.Single(x => x.Id == SiteDk);
        await OkAsync<SiteDto>(admin.PutAsJsonAsync($"/api/admin/reference/sites/{SiteDk}", new SiteInput { Name = site.Name, LegalEntity = site.LegalEntity, Currency = site.Currency, HourlyRate = site.HourlyRate + 25, IsActive = true }));

        // Reference: the inspection number finds its events, with the site and a link target.
        var byNumber = await AuditAsync(admin, "reference=" + inspection.Number);
        var created = Assert.Single(byNumber.Items, a => a.Action == "Created" && a.EntityId == inspection.Id);
        Assert.Equal("Jonas Berg", created.UserName);
        Assert.Equal(inspection.Number, created.EntityLabel);
        Assert.True(created.EntityExists);
        Assert.Equal(SiteDk, created.SiteId);
        Assert.Equal("DK", created.SiteCode);

        // Entity type, action and site; the before/after of the rate.
        var siteEvents = await AuditAsync(admin, $"entityType=Site&action=Updated&siteId={SiteDk}");
        var rate = Assert.Single(siteEvents.Items);
        var change = Assert.Single(rate.Changes, c => c.Field == "Hourly rate");
        Assert.Equal(site.HourlyRate.ToString("0.####", System.Globalization.CultureInfo.InvariantCulture), change.Before);
        Assert.Equal((site.HourlyRate + 25).ToString("0.####", System.Globalization.CultureInfo.InvariantCulture), change.After);
        Assert.Equal("DK", rate.EntityLabel);

        // User.
        var jonasId = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Users.Single(u => u.Name == "Jonas Berg").Id;
        var mine = await AuditAsync(admin, $"userId={jonasId}&pageSize=200");
        Assert.NotEmpty(mine.Items);
        Assert.All(mine.Items, a => Assert.Equal(jonasId, a.UserId));

        // Period (UTC days, both included).
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd");
        var tomorrow = DateTime.UtcNow.AddDays(1).ToString("yyyy-MM-dd");
        var yesterday = DateTime.UtcNow.AddDays(-1).ToString("yyyy-MM-dd");
        Assert.Equal(0, (await AuditAsync(admin, $"from={tomorrow}")).Total);
        Assert.DoesNotContain((await AuditAsync(admin, $"to={yesterday}&entityId={inspection.Id}")).Items, a => a.EntityId == inspection.Id);
        Assert.Contains((await AuditAsync(admin, $"from={today}&to={today}&entityId={inspection.Id}")).Items, a => a.Action == "Created");

        // Free text, paging and the filter options.
        Assert.Contains((await AuditAsync(admin, "q=signed in")).Items, a => a.Action == "Signed in");
        var all = await AuditAsync(admin, "pageSize=2");
        var second = await AuditAsync(admin, "pageSize=2&page=2");
        Assert.Equal(2, second.Page);
        Assert.Equal(all.Total, second.Total);
        Assert.DoesNotContain(second.Items, a => all.Items.Any(b => b.Id == a.Id));
        var options = await OkAsync<AuditOptionsDto>(admin.GetAsync("/api/admin/system/audit/options"));
        Assert.Contains("Created", options.Actions);
        Assert.Contains("Inspection", options.EntityTypes);
        Assert.Contains(options.Users, u => u.Label == "Jonas Berg");
    }

    [Fact]
    public async Task Export_is_semicolon_csv_with_bom_formula_safe_and_audited()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        await OkAsync<SupplierDto>(admin.PostAsJsonAsync("/api/admin/reference/suppliers", new SupplierInput { Number = "=SUM(1+1)", Name = "Formula Test; Ltd", IsActive = true }));

        var response = await admin.GetAsync("/api/admin/system/audit/export?entityType=Supplier");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/csv", response.Content.Headers.ContentType?.MediaType);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes.Take(3).ToArray());
        var lines = Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3).Split("\r\n", StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal("Time (UTC);User;Site;Entity type;Entity;Entity id;Action;Details;Changes", lines[0]);
        Assert.Contains(lines, l => l.Contains(";\"'=SUM(1+1) Formula Test; Ltd\";"));
        Assert.DoesNotContain(lines.Skip(1), l => l.Contains(";=SUM"));

        var exported = await AuditAsync(admin, "entityType=AuditLog&action=Exported");
        Assert.Contains(exported.Items, a => a.Text.Contains("entity type Supplier"));
    }

    [Fact]
    public async Task Audit_events_cannot_be_changed_or_deleted()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var first = (await AuditAsync(admin, "pageSize=1")).Items.Single();

        // No endpoint changes or removes events.
        Assert.False((await admin.DeleteAsync("/api/admin/system/audit")).IsSuccessStatusCode);
        Assert.False((await admin.DeleteAsync($"/api/admin/system/audit/{first.Id}")).IsSuccessStatusCode);
        Assert.False((await admin.PutAsJsonAsync($"/api/admin/system/audit/{first.Id}", new { text = "changed" })).IsSuccessStatusCode);
        Assert.False((await admin.PostAsJsonAsync("/api/admin/system/audit", new { text = "added" })).IsSuccessStatusCode);

        // The database context refuses it as well.
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
            var row = await db.AuditEvents.FirstAsync(a => a.Id == first.Id);
            row.Text = "changed";
            await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync());
            db.DiscardChanges();
            row = await db.AuditEvents.FirstAsync(a => a.Id == first.Id);
            db.AuditEvents.Remove(row);
            await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync());
        }
        var again = (await AuditAsync(admin, "pageSize=200")).Items;
        Assert.Contains(again, a => a.Id == first.Id && a.Text == first.Text);
    }
}
