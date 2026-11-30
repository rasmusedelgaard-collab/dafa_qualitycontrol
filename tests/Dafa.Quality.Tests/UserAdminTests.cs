using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using Dafa.Quality.Api.Auth;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Tests;

/// <summary>Settings › Users (T19): roles and sites, supplier users, self-protection, the last admin, audit.</summary>
public sealed class UserAdminTests : IClassFixture<ApiFactory>
{
    private static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    private static readonly Guid SitePl = new("5a000000-0000-4000-8000-000000000002");
    private readonly ApiFactory _factory;

    public UserAdminTests(ApiFactory factory)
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
    public async Task Only_admins_manage_users()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync("/api/admin/users")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.PostAsJsonAsync("/api/admin/users", new CreateInternalUserInput { Name = "X", Email = "x@example.com" })).StatusCode);
        var henrik = await _factory.SignInAsync("Henrik Vang");
        Assert.Equal(HttpStatusCode.Forbidden, (await henrik.GetAsync("/api/admin/users")).StatusCode);
    }

    [Fact]
    public async Task Admin_lists_internal_and_supplier_users()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var users = (await admin.GetFromJsonAsync<List<AdminUserDto>>("/api/admin/users"))!;
        Assert.Contains(users, u => u.Name == "Mette Holm" && !u.IsExternal && u.SiteIds.Contains(SiteDk));
        var supplierUser = Assert.Single(users, u => u.Name == "Katarzyna Zielińska");
        Assert.True(supplierUser.IsExternal);
        Assert.Equal("Vistula Foam sp. z o.o.", supplierUser.SupplierName);
        Assert.Equal(new List<string> { "Supplier" }, supplierUser.Roles);
        Assert.Empty(supplierUser.SiteIds);
    }

    [Fact]
    public async Task Admin_sets_roles_and_sites_and_every_change_is_audited()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var created = await OkAsync<AdminUserDto>(admin.PostAsJsonAsync("/api/admin/users", new CreateInternalUserInput
        {
            Name = "Ole Test", Email = $"ole.{Guid.NewGuid():N}@example.com", Roles = new List<string> { "Inspector" }, SiteIds = new List<Guid> { SiteDk }, Language = "da"
        }));
        Assert.Equal(new List<string> { "Inspector" }, created.Roles);

        // The e-mail is unique.
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync("/api/admin/users", new CreateInternalUserInput { Name = "Twin", Email = created.Email.ToUpperInvariant() })).StatusCode);
        // Internal users cannot be suppliers; unknown roles and sites are refused.
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync($"/api/admin/users/{created.Id}", new UpdateUserInput { Roles = new List<string> { "Supplier" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync($"/api/admin/users/{created.Id}", new UpdateUserInput { Roles = new List<string> { "Wizard" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync($"/api/admin/users/{created.Id}", new UpdateUserInput { SiteIds = new List<Guid> { Guid.NewGuid() } })).StatusCode);

        var updated = await OkAsync<AdminUserDto>(admin.PutAsJsonAsync($"/api/admin/users/{created.Id}", new UpdateUserInput
        {
            Roles = new List<string> { "Inspector", "QcManager" }, SiteIds = new List<Guid> { SiteDk, SitePl }
        }));
        Assert.Contains("QcManager", updated.Roles);
        Assert.Equal(2, updated.SiteIds.Count);

        var deactivated = await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{created.Id}/deactivate", null));
        Assert.False(deactivated.IsActive);
        var reactivated = await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{created.Id}/reactivate", null));
        Assert.True(reactivated.IsActive);

        var audit = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=User&entityId={created.Id}"))!;
        Assert.Contains(audit.Items, a => a.Action == "Created");
        Assert.Contains(audit.Items, a => a.Action == "Changed" && a.Text.Contains("roles") && a.Text.Contains("sites"));
        Assert.Contains(audit.Items, a => a.Action == "Deactivated");
        Assert.Contains(audit.Items, a => a.Action == "Reactivated");
    }

    [Fact]
    public async Task Admin_cannot_remove_own_admin_role_or_deactivate_self_and_the_last_admin_stays()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var me = (await admin.GetFromJsonAsync<MeDto>("/api/me"))!;
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PutAsJsonAsync($"/api/admin/users/{me.Id}", new UpdateUserInput { Roles = new List<string> { "QcManager" } })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/admin/users/{me.Id}/deactivate", null)).StatusCode);

        // Another admin's role can be changed while Sara stays an admin.
        var second = await OkAsync<AdminUserDto>(admin.PostAsJsonAsync("/api/admin/users", new CreateInternalUserInput
        {
            Name = "Second Admin", Email = $"admin2.{Guid.NewGuid():N}@example.com", Roles = new List<string> { "Admin" }
        }));
        await OkAsync<AdminUserDto>(admin.PutAsJsonAsync($"/api/admin/users/{second.Id}", new UpdateUserInput { Roles = new List<string> { "Management" } }));
        // Deactivating the other admin leaves Sara as the one active admin.
        await OkAsync<AdminUserDto>(admin.PutAsJsonAsync($"/api/admin/users/{second.Id}", new UpdateUserInput { Roles = new List<string> { "Admin" } }));
        await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{second.Id}/deactivate", null));
        var users = (await admin.GetFromJsonAsync<List<AdminUserDto>>("/api/admin/users"))!;
        var activeAdmins = users.Where(u => u.IsActive && u.Roles.Contains("Admin")).ToList();
        Assert.Equal(me.Id, Assert.Single(activeAdmins).Id);
    }

    [Fact]
    public async Task Supplier_users_keep_the_supplier_role_only()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var users = (await admin.GetFromJsonAsync<List<AdminUserDto>>("/api/admin/users"))!;
        var supplierUser = users.First(u => u.IsExternal);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync($"/api/admin/users/{supplierUser.Id}", new UpdateUserInput { Roles = new List<string> { "Admin" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync($"/api/admin/users/{supplierUser.Id}", new UpdateUserInput { SiteIds = new List<Guid> { SiteDk } })).StatusCode);
        var renamed = await OkAsync<AdminUserDto>(admin.PutAsJsonAsync($"/api/admin/users/{supplierUser.Id}", new UpdateUserInput { Language = "pl" }));
        Assert.Equal("pl", renamed.Language);
        // A supplier user needs a supplier, and internal users get no invitation.
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/admin/users/suppliers", new InviteSupplierUserInput { Name = "No Supplier", Email = $"n{Guid.NewGuid():N}@example.com" })).StatusCode);
        var mette = users.First(u => u.Name == "Mette Holm");
        Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync($"/api/admin/users/{mette.Id}/invite", null)).StatusCode);
    }

    [Fact]
    public async Task Dev_sign_in_is_audited_including_failures()
    {
        await _factory.SignInAsync("Freja Lund");
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Requested-With", "dafa-quality");
        var refused = await client.PostAsJsonAsync("/api/dev/login", new DevLoginInput { UserId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.NotFound, refused.StatusCode);
        var admin = await _factory.SignInAsync("Sara Dahl");
        var audit = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>("/api/admin/system/audit?entityType=User&pageSize=200"))!;
        Assert.Contains(audit.Items, a => a.Action == "Signed in" && a.UserName == "Freja Lund");
        Assert.Contains(audit.Items, a => a.Action == "Sign-in failed");
    }

    [Fact]
    public void Entra_group_and_app_role_mappings_resolve_to_roles_and_sites()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Auth:Entra:RoleMappings:0:Group"] = "11111111-1111-1111-1111-111111111111",
            ["Auth:Entra:RoleMappings:0:Roles:0"] = "Inspector",
            ["Auth:Entra:RoleMappings:0:Sites:0"] = "DK",
            ["Auth:Entra:RoleMappings:1:Group"] = "22222222-2222-2222-2222-222222222222",
            ["Auth:Entra:RoleMappings:1:Roles"] = "QcManager, Supplier",
            ["Auth:Entra:RoleMappings:1:Sites"] = "PL;it",
            ["Auth:Entra:RoleMappings:2:AppRole"] = "Quality.Admin",
            ["Auth:Entra:RoleMappings:2:Roles:0"] = "Admin",
            ["Auth:Entra:RoleMappings:2:Sites:0"] = "*",
            ["Auth:Entra:RoleMappings:3:Roles:0"] = "Admin"
        }).Build();
        var mappings = EntraRoleMappings.Read(configuration);
        Assert.Equal(3, mappings.Count); // the entry without a group or app role is ignored

        var none = EntraRoleMappings.Resolve(mappings, new[] { "33333333-3333-3333-3333-333333333333" }, Array.Empty<string>());
        Assert.False(none.Matched);

        var two = EntraRoleMappings.Resolve(mappings, new[] { "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222" }, Array.Empty<string>());
        Assert.True(two.Matched);
        Assert.Equal(AppRole.Inspector | AppRole.QcManager, two.Roles); // Supplier is never granted
        Assert.False(two.AllSites);
        Assert.Equal(new[] { "DK", "IT", "PL" }, two.SiteCodes.OrderBy(c => c).ToArray());

        var admin = EntraRoleMappings.Resolve(mappings, Array.Empty<string>(), new[] { "Quality.Admin" });
        Assert.Equal(AppRole.Admin, admin.Roles);
        Assert.True(admin.AllSites);

        var overage = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("_claim_names", "{\"groups\":\"src1\"}") }, "test"));
        Assert.True(EntraRoleMappings.GroupsOverage(overage));
        var normal = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("groups", "11111111-1111-1111-1111-111111111111") }, "test"));
        Assert.False(EntraRoleMappings.GroupsOverage(normal));
        Assert.Single(EntraRoleMappings.Groups(normal));
    }
}

/// <summary>A low sign-in rate limit answers 429 after the limit.</summary>
public sealed class RateLimitFactory : ApiFactory
{
    protected override void AddSettings(Dictionary<string, string> settings)
    {
        settings["Auth:SignInRateLimit"] = "3";
    }
}

public sealed class SignInRateLimitTests : IClassFixture<RateLimitFactory>
{
    private readonly RateLimitFactory _factory;

    public SignInRateLimitTests(RateLimitFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Invitation_checks_are_rate_limited()
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Requested-With", "dafa-quality");
        var codes = new List<HttpStatusCode>();
        for (var n = 0; n < 5; n++)
        {
            codes.Add((await client.PostAsJsonAsync("/api/auth/invitations/check", new InvitationTokenInput { Token = new string('B', 43) })).StatusCode);
        }
        Assert.Equal(HttpStatusCode.OK, codes[0]);
        Assert.Equal(HttpStatusCode.TooManyRequests, codes[4]);
    }
}
