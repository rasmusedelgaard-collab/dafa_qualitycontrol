using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

public sealed class OrderTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public OrderTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Inspector_sees_demo_orders_of_own_site_only()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var page = await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?pageSize=100");
        Assert.NotEmpty(page!.Items);
        Assert.All(page.Items, o => Assert.Equal("DK", o.SiteCode));
        Assert.Contains(page.Items, o => o.Kind == "Production");
        Assert.Contains(page.Items, o => o.Kind == "Purchase");
    }

    [Fact]
    public async Task Search_filters_by_kind_and_text()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var purchases = await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=100");
        Assert.All(purchases!.Items, o => Assert.Equal("Purchase", o.Kind));
        var first = purchases.Items.First();
        var byText = await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?q=" + Uri.EscapeDataString(first.OrderNo));
        Assert.Equal(first.Id, Assert.Single(byText!.Items).Id);
    }

    [Fact]
    public async Task Scan_lookup_accepts_prefixes_and_respects_site_access()
    {
        var dk = await _factory.SignInAsync("Jonas Berg");
        var order = (await dk.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?pageSize=1"))!.Items.Single();
        var found = await dk.GetFromJsonAsync<List<OrderDto>>("/api/orders/lookup?code=" + Uri.EscapeDataString("ORDER:" + order.OrderNo.ToLowerInvariant()));
        Assert.Equal(order.Id, Assert.Single(found!).Id);

        var pl = await _factory.SignInAsync("Piotr Nowak");
        var hidden = await pl.GetFromJsonAsync<List<OrderDto>>("/api/orders/lookup?code=" + Uri.EscapeDataString(order.OrderNo));
        Assert.Empty(hidden!);
        Assert.Equal(HttpStatusCode.NotFound, (await pl.GetAsync("/api/orders/" + order.Id)).StatusCode);
    }

    [Fact]
    public async Task Admin_syncs_orders_and_sees_status()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var result = await admin.PostAsync("/api/admin/orders/sync", null);
        Assert.Equal(HttpStatusCode.OK, result.StatusCode);
        var dto = await result.Content.ReadFromJsonAsync<OrderSyncResultDto>();
        Assert.Equal(4, dto!.Sites.Count);
        Assert.All(dto.Sites, s => Assert.Equal("Demo", s.Source));
        Assert.All(dto.Sites, s => Assert.True(s.ProductionOrders > 0));
        Assert.Contains("0 new", dto.Summary);

        var inspector = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await inspector.PostAsync("/api/admin/orders/sync", null)).StatusCode);
    }
}
