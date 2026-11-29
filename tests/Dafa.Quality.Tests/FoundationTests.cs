using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

public sealed class FoundationTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public FoundationTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Health_is_ok()
    {
        var client = _factory.CreateClient();
        var response = await client.GetAsync("/healthz");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Me_requires_sign_in()
    {
        var client = _factory.CreateClient();
        var response = await client.GetAsync("/api/me");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Inspector_sees_only_own_site()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var me = await client.GetFromJsonAsync<MeDto>("/api/me");
        Assert.Contains("Inspector", me!.Roles);
        Assert.False(me.SeesAllSites);
        var sites = await client.GetFromJsonAsync<List<SiteDto>>("/api/sites");
        Assert.Single(sites!);
        Assert.Equal("DK", sites![0].Code);
    }

    [Fact]
    public async Task Admin_sees_all_sites_and_can_read_audit()
    {
        var client = await _factory.SignInAsync("Sara Dahl");
        var sites = await client.GetFromJsonAsync<List<SiteDto>>("/api/sites");
        Assert.Equal(4, sites!.Count);
        var audit = await client.GetAsync("/api/admin/system/audit");
        Assert.Equal(HttpStatusCode.OK, audit.StatusCode);
    }

    [Fact]
    public async Task Non_admin_cannot_read_audit()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var audit = await client.GetAsync("/api/admin/system/audit");
        Assert.Equal(HttpStatusCode.Forbidden, audit.StatusCode);
    }

    [Fact]
    public async Task Post_without_csrf_header_is_rejected()
    {
        var client = _factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/auth/logout", new { });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Language_can_be_changed()
    {
        var client = await _factory.SignInAsync("Piotr Nowak");
        var response = await client.PutAsJsonAsync("/api/me/language", new LanguageInput { Language = "it" });
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        var me = await client.GetFromJsonAsync<MeDto>("/api/me");
        Assert.Equal("it", me!.Language);
    }

    [Fact]
    public void Role_names_round_trip()
    {
        var roles = AppRole.Inspector | AppRole.QcManager;
        Assert.Equal(roles, AppRoleExtensions.FromNames(roles.ToNames()));
    }
}
