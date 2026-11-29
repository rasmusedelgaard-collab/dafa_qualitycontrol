using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

public sealed class ReferenceTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public ReferenceTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Lookups_contain_seeded_reference_data()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var lookups = await client.GetFromJsonAsync<LookupsDto>("/api/lookups");
        Assert.Equal(4, lookups!.InspectionTypes.Count);
        Assert.Contains(lookups.InspectionTypes, t => t.Code == "Incoming" && t.OrderKind == "Purchase");
        Assert.NotEmpty(lookups.ProductTypes);
        Assert.NotEmpty(lookups.DefectCategories.SelectMany(c => c.Types));
        Assert.Equal("Varemodtagelse", lookups.InspectionTypes.Single(t => t.Code == "Incoming").Name.Da);
        Assert.Single(lookups.Sites);
        Assert.NotEmpty(lookups.Suppliers);
    }

    [Fact]
    public async Task Admin_can_add_product_type_and_codes_are_unique()
    {
        var client = await _factory.SignInAsync("Sara Dahl");
        var input = new ProductTypeInput { Code = "tube", Name = new TextDto { En = "Tubes", Da = "Rør" } };
        var created = await client.PostAsJsonAsync("/api/admin/reference/product-types", input);
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var dto = await created.Content.ReadFromJsonAsync<ProductTypeDto>();
        Assert.Equal("TUBE", dto!.Code);
        var duplicate = await client.PostAsJsonAsync("/api/admin/reference/product-types", input);
        Assert.Equal(HttpStatusCode.BadRequest, duplicate.StatusCode);
    }

    [Fact]
    public async Task Inspector_cannot_change_reference_data()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var response = await client.PostAsJsonAsync("/api/admin/reference/suppliers", new SupplierInput { Number = "X-1", Name = "X" });
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task Admin_updates_site_rate()
    {
        var client = await _factory.SignInAsync("Sara Dahl");
        var lookups = await client.GetFromJsonAsync<LookupsDto>("/api/lookups");
        var dk = lookups!.Sites.Single(s => s.Code == "DK");
        var response = await client.PutAsJsonAsync($"/api/admin/reference/sites/{dk.Id}", new SiteInput { Name = dk.Name, LegalEntity = dk.LegalEntity, Currency = "DKK", HourlyRate = 500m });
        response.EnsureSuccessStatusCode();
        var site = await response.Content.ReadFromJsonAsync<SiteDto>();
        Assert.Equal(500m, site!.HourlyRate);
    }
}
