using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>Anonymising a deactivated user (T20): records and audit trail stay, the name and e-mail go.</summary>
public sealed class PersonalDataTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    private readonly ApiFactory _factory;

    public PersonalDataTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    [Fact]
    public async Task Anonymising_replaces_name_and_email_everywhere_and_keeps_the_records()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        const string oldName = "Ingrid Østergård";
        const string newName = "Ingrid Østergaard";
        const string email = "ingrid.ostergaard@dafa.example";
        var user = await OkAsync<AdminUserDto>(admin.PostAsJsonAsync("/api/admin/users", new CreateInternalUserInput { Name = oldName, Email = email, Roles = new List<string> { "Inspector" }, SiteIds = new List<Guid> { SiteDk } }));
        user = await OkAsync<AdminUserDto>(admin.PutAsJsonAsync($"/api/admin/users/{user.Id}", new UpdateUserInput { Name = newName, JobTitle = "Night shift inspector" }));

        // She signs in and starts an inspection.
        var ingrid = await _factory.SignInAsync(newName);
        var order = (await ingrid.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await ingrid.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var inspection = await OkAsync<InspectionDto>(ingrid.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 100 }));

        // Only admins, only deactivated users, never yourself.
        var mette = await _factory.SignInAsync("Mette Holm");
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.PostAsync($"/api/admin/users/{user.Id}/anonymise", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/admin/users/{user.Id}/anonymise", null)).StatusCode);
        var saraId = (await admin.GetFromJsonAsync<MeDto>("/api/me"))!.Id;
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/admin/users/{saraId}/anonymise", null)).StatusCode);

        await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{user.Id}/deactivate", null));
        var done = await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{user.Id}/anonymise", null));
        Assert.True(done.Anonymised);
        Assert.StartsWith("Former user ", done.Name);
        Assert.Equal("", done.Email);
        Assert.Null(done.JobTitle);
        Assert.False(done.IsActive);

        // The inspection stays and shows the pseudonym.
        var kept = await OkAsync<InspectionDto>(admin.GetAsync($"/api/inspections/{inspection.Id}"));
        Assert.Equal(done.Name, kept.InspectorName);

        // The audit trail stays, under the pseudonym; the old names and the address are nowhere.
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
            var hers = await db.AuditEvents.AsNoTracking().Where(a => a.UserId == user.Id).ToListAsync();
            Assert.True(hers.Count >= 2);
            Assert.All(hers, a => Assert.Equal(done.Name, a.UserName));
            var leftovers = await db.AuditEvents.AsNoTracking()
                .Where(a => a.Text.Contains("Østergård") || a.Text.Contains("Østergaard") || a.Text.Contains(email)
                    || a.UserName.Contains("Østerga") || (a.Changes != null && (a.Changes.Contains("Østerga") || a.Changes.Contains(email))))
                .CountAsync();
            Assert.Equal(0, leftovers);
            Assert.False(await db.Outbox.AnyAsync(m => m.To == email));
            Assert.False(await db.Notifications.AnyAsync(n => n.UserId == user.Id));
        }
        var trail = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=User&entityId={user.Id}&pageSize=100"))!;
        Assert.Contains(trail.Items, a => a.Action == "Created");
        Assert.Contains(trail.Items, a => a.Action == "Deactivated" && a.Text.Contains(done.Name));
        var anonymised = Assert.Single(trail.Items, a => a.Action == "Anonymised");
        Assert.Empty(anonymised.Changes);
        Assert.Equal(done.Name, anonymised.EntityLabel);

        // Final: it cannot be reactivated or changed; asking again changes nothing.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/admin/users/{user.Id}/reactivate", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PutAsJsonAsync($"/api/admin/users/{user.Id}", new UpdateUserInput { Name = "Back again" })).StatusCode);
        var again = await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{user.Id}/anonymise", null));
        Assert.Equal(done.Name, again.Name);
        Assert.DoesNotContain((await admin.GetFromJsonAsync<List<DevUserDto>>("/api/dev/users"))!, u => u.Id == user.Id);
    }

    [Fact]
    public async Task A_supplier_user_is_anonymised_the_same_way()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var supplierId = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Suppliers.First(s => s.IsActive).Id;
        var user = await OkAsync<AdminUserDto>(admin.PostAsJsonAsync("/api/admin/users/suppliers", new InviteSupplierUserInput { Name = "Piet Supplierson", Email = "piet@supplier.example", SupplierId = supplierId }));
        await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{user.Id}/deactivate", null));
        var done = await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{user.Id}/anonymise", null));
        Assert.True(done.Anonymised);
        Assert.True(done.IsExternal);
        Assert.Equal(supplierId, done.SupplierId);
        Assert.Equal("None", done.Invitation);
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
        Assert.False(await db.Invitations.AnyAsync(x => x.UserId == user.Id));
        Assert.False(await db.Outbox.AnyAsync(m => m.To == "piet@supplier.example" || m.Body.Contains("Piet Supplierson")));
        Assert.False(await db.AuditEvents.AnyAsync(a => a.Text.Contains("Piet Supplierson") || a.Text.Contains("piet@supplier.example")));
    }
}
