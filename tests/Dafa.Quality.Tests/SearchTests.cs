using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

/// <summary>
/// Release 4: the global search is scoped exactly like the registers (sites for internal users,
/// the own supplier and only shared data for supplier users), plus the theme preference, the
/// required order number on manual entry, page sizes up to 500 and the drill-down filters.
/// </summary>
public sealed class SearchTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private readonly ApiFactory _factory;

    public SearchTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static Task<SearchResultDto> SearchAsync(HttpClient client, string q) => OkAsync<SearchResultDto>(client.GetAsync($"/api/search?q={Uri.EscapeDataString(q)}"));

    private static SearchGroupDto? Group(SearchResultDto result, string kind) => result.Groups.SingleOrDefault(g => g.Kind == kind);

    private static async Task<InspectionDto> StartAsync(HttpClient client, Guid typeId, string kind)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>($"/api/orders?kind={kind}&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={typeId}"))!.First();
        return await OkAsync<InspectionDto>(client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = typeId, TemplateId = template.Id, OrderId = order.Id, LotSize = 100 }));
    }

    [Fact]
    public async Task Internal_users_find_only_their_sites()
    {
        var piotr = await _factory.SignInAsync("Piotr Nowak");
        var polish = await StartAsync(piotr, FinalType, "Production");
        Assert.Equal("PL", polish.SiteCode);

        var own = await SearchAsync(piotr, polish.Number);
        var hit = Assert.Single(Group(own, "inspections")!.Items);
        Assert.Equal(polish.Id, hit.Id);
        Assert.Equal($"/inspections/{polish.Id}", hit.Link);

        // A Danish inspector does not see the Polish inspection, its order or its defects.
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var dk = await SearchAsync(jonas, polish.Number);
        Assert.Null(Group(dk, "inspections"));
        var byOrder = await SearchAsync(jonas, polish.OrderNo);
        Assert.Null(Group(byOrder, "inspections"));
        Assert.Null(Group(byOrder, "orders"));
        Assert.Null(Group(byOrder, "checklists"));

        // The administrator sees every site and the checklists.
        var sara = await _factory.SignInAsync("Sara Dahl");
        var all = await SearchAsync(sara, polish.Number);
        Assert.Contains(Group(all, "inspections")!.Items, x => x.Id == polish.Id);
        var orders = await SearchAsync(sara, polish.OrderNo);
        Assert.NotNull(Group(orders, "orders"));
        var checklist = (await sara.GetFromJsonAsync<List<TemplateSummaryDto>>("/api/templates"))!.First();
        var checklists = await SearchAsync(sara, checklist.Name);
        Assert.Contains(Group(checklists, "checklists")!.Items, x => x.Id == checklist.Id);
        Assert.Null(Group(await SearchAsync(jonas, checklist.Name), "checklists"));

        // Too short: nothing is searched.
        Assert.Empty((await SearchAsync(sara, "Q")).Groups);
    }

    [Fact]
    public async Task Supplier_users_find_only_what_was_shared_with_their_own_supplier()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var lookups = (await jonas.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var i = await StartAsync(jonas, IncomingType, "Purchase");
        var supplierA = i.SupplierId!.Value;
        var supplierB = lookups.Suppliers.First(s => s.Id != supplierA).Id;
        foreach (var item in new[] { "coa", "label", "packaging" })
        {
            i = await OkAsync<InspectionDto>(jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{item}", new AnswerInput { Outcome = "Pass" }));
        }
        i = await OkAsync<InspectionDto>(jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/hardness", new AnswerInput { NumberValue = 70 }));
        i = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput { Description = "Searchable torn edge", Severity = "Minor", Quantity = 1, Disposition = "Rework" }));
        i = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput { Description = "Searchable carrier damage", Severity = "Minor", Quantity = 1, Disposition = "Accept", SupplierId = supplierB }));
        i = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version }));
        var mette = await _factory.SignInAsync("Mette Holm");
        i = await OkAsync<InspectionDto>(mette.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version }));

        var supplierA1 = await SupplierClientAsync(supplierA);
        var supplierB1 = await SupplierClientAsync(supplierB);

        // Not shared yet: nothing, for either supplier.
        Assert.Empty((await SearchAsync(supplierA1, i.Number)).Groups);
        Assert.Empty((await SearchAsync(supplierA1, "Searchable")).Groups);

        i = await OkAsync<InspectionDto>(mette.PostAsJsonAsync($"/api/inspections/{i.Id}/share", new ShareInspectionInput { Version = i.Version, Shared = true }));
        var shared = await SearchAsync(supplierA1, i.Number);
        Assert.Equal(i.Id, Assert.Single(Group(shared, "inspections")!.Items).Id);
        // Never orders, suppliers or checklists.
        Assert.All(shared.Groups, g => Assert.Contains(g.Kind, new[] { "inspections", "capas", "defects" }));
        var defects = Group(await SearchAsync(supplierA1, "Searchable"), "defects")!;
        var defect = Assert.Single(defects.Items);
        Assert.Contains("torn edge", defect.Title);

        // The other supplier sees neither the inspection nor (since it is not shared with them) the defect attributed to them.
        Assert.Empty((await SearchAsync(supplierB1, i.Number)).Groups);
        Assert.Null(Group(await SearchAsync(supplierB1, "Searchable"), "defects"));
    }

    [Fact]
    public async Task Items_and_customers_open_their_orders_and_an_order_shows_its_history()
    {
        // Round 3, batch A: an item number finds the item with all its orders; the order page shows its inspections and defects.
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var inspection = await StartAsync(jonas, FinalType, "Production");
        inspection = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{inspection.Id}/defects", new DefectInput { Description = "Order history edge", Severity = "Minor", Quantity = 1, Disposition = "Rework" }));
        var order = await OkAsync<OrderDto>(jonas.GetAsync($"/api/orders/{inspection.OrderId}"));

        var item = Assert.Single(Group(await SearchAsync(jonas, order.ItemNo), "items")!.Items, x => x.Title == order.ItemNo);
        Assert.Equal($"/orders?item={Uri.EscapeDataString(order.ItemNo)}", item.Link);
        var ofItem = (await jonas.GetFromJsonAsync<Paged<OrderDto>>($"/api/orders?itemNo={Uri.EscapeDataString(order.ItemNo)}&pageSize=500"))!;
        Assert.Equal(item.Orders, ofItem.Total);
        Assert.All(ofItem.Items, o => Assert.Equal(order.ItemNo, o.ItemNo));
        Assert.Contains(ofItem.Items, o => o.Id == order.Id);

        var orderHit = Assert.Single(Group(await SearchAsync(jonas, order.OrderNo), "orders")!.Items, x => x.Id == order.Id);
        Assert.Equal($"/orders/{order.Id}", orderHit.Link);

        // Round 3, batch B: customers come from the customer list: number and name, per site; each
        // opens its orders at that site and links to its complaints.
        var master = Assert.Single((await jonas.GetFromJsonAsync<Paged<CustomerDto>>($"/api/customers?siteId={order.SiteId}&q={Uri.EscapeDataString(order.CustomerName!)}&pageSize=50"))!.Items, c => c.Name == order.CustomerName);
        var customer = Assert.Single(Group(await SearchAsync(jonas, order.CustomerName!), "customers")!.Items, x => x.Id == master.Id);
        Assert.Equal(order.CustomerName, customer.Title);
        Assert.Equal(master.Number, customer.Subtitle);
        Assert.Equal(order.SiteCode, customer.SiteCode);
        Assert.Equal($"/orders?customer={Uri.EscapeDataString(order.CustomerName!)}&site={order.SiteId}", customer.Link);
        Assert.Equal($"/complaints?site={order.SiteId}&customer={master.Id}&status=all", customer.ComplaintsLink);
        var ofCustomer = (await jonas.GetFromJsonAsync<Paged<OrderDto>>($"/api/orders?customer={Uri.EscapeDataString(order.CustomerName!)}&siteId={order.SiteId}&pageSize=500"))!;
        Assert.Equal(customer.Orders, ofCustomer.Total);
        Assert.All(ofCustomer.Items, o => Assert.Equal(order.CustomerName, o.CustomerName));
        var complaints = (await jonas.GetFromJsonAsync<Paged<ComplaintListItemDto>>($"/api/complaints?siteId={order.SiteId}&customerId={master.Id}&pageSize=500"))!;
        Assert.Equal(customer.Complaints, complaints.Total);
        // The customer number finds the customer too.
        Assert.Contains(Group(await SearchAsync(jonas, master.Number), "customers")!.Items, x => x.Id == master.Id);

        var history = await OkAsync<OrderHistoryDto>(jonas.GetAsync($"/api/orders/{order.Id}/history"));
        Assert.Equal(order.Id, history.Order.Id);
        Assert.Contains(history.Inspections, i => i.Id == inspection.Id);
        Assert.All(history.Inspections, i => Assert.Equal(order.OrderNo, i.OrderNo));
        Assert.Contains(history.Defects, d => d.InspectionId == inspection.Id && d.Description == "Order history edge" && d.InspectionNumber == inspection.Number);

        // A Polish inspector cannot open the Danish order, and a supplier user has no order history.
        var piotr = await _factory.SignInAsync("Piotr Nowak");
        Assert.Equal(HttpStatusCode.NotFound, (await piotr.GetAsync($"/api/orders/{order.Id}/history")).StatusCode);
        Assert.DoesNotContain(Group(await SearchAsync(piotr, order.OrderNo), "orders")?.Items ?? new(), x => x.Id == order.Id);
        var supplier = await SupplierClientAsync((await jonas.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Suppliers.First().Id);
        Assert.Equal(HttpStatusCode.Forbidden, (await supplier.GetAsync($"/api/orders/{order.Id}/history")).StatusCode);
    }

    [Fact]
    public async Task The_full_results_view_pages_through_one_kind()
    {
        var sara = await _factory.SignInAsync("Sara Dahl");
        var all = await SearchAsync(sara, "-MO-");
        var orders = Group(all, "orders")!;
        Assert.True(orders.Total > 6, $"{orders.Total} orders");
        Assert.Equal(SearchPerGroup, orders.Items.Count);

        var second = await OkAsync<SearchResultDto>(sara.GetAsync("/api/search?q=-MO-&kind=orders&page=2&pageSize=3"));
        var page2 = Group(second, "orders")!;
        Assert.Equal(2, page2.Page);
        Assert.Equal(3, page2.PageSize);
        Assert.Equal(orders.Total, page2.Total);
        Assert.Equal(3, page2.Items.Count);
        var first = Group(await OkAsync<SearchResultDto>(sara.GetAsync("/api/search?q=-MO-&kind=orders&page=1&pageSize=3")), "orders")!;
        Assert.Empty(first.Items.Select(x => x.Id).Intersect(page2.Items.Select(x => x.Id)));
        // The other groups keep their first few, with their counts for the tabs.
        Assert.All(second.Groups.Where(g => g.Kind != "orders"), g => Assert.True(g.Items.Count <= SearchPerGroup && g.Page == 1, g.Kind));
    }

    private const int SearchPerGroup = 5;

    private async Task<HttpClient> SupplierClientAsync(Guid supplierId)
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var email = $"s{Guid.NewGuid():N}@supplier.example.com";
        await OkAsync<AdminUserDto>(admin.PostAsJsonAsync("/api/admin/users/suppliers", new InviteSupplierUserInput { Name = "Search Supplier", Email = email, SupplierId = supplierId, Language = "en" }));
        var outbox = (await admin.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!;
        var token = Regex.Match(outbox.First(m => m.To == email).Body, @"token=([A-Za-z0-9_-]{43})").Groups[1].Value;
        var client = _factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-Requested-With", "dafa-quality");
        await OkAsync<MeDto>(client.PostAsJsonAsync("/api/dev/invitations/accept", new InvitationTokenInput { Token = token }));
        return client;
    }

    [Fact]
    public async Task Theme_is_stored_per_user()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal("system", (await jonas.GetFromJsonAsync<MeDto>("/api/me"))!.Theme);
        Assert.Equal(HttpStatusCode.NoContent, (await jonas.PutAsJsonAsync("/api/me/theme", new ThemeInput { Theme = "dark" })).StatusCode);
        Assert.Equal("dark", (await jonas.GetFromJsonAsync<MeDto>("/api/me"))!.Theme);
        Assert.Equal(HttpStatusCode.BadRequest, (await jonas.PutAsJsonAsync("/api/me/theme", new ThemeInput { Theme = "purple" })).StatusCode);
        var mette = await _factory.SignInAsync("Mette Holm");
        Assert.Equal("system", (await mette.GetFromJsonAsync<MeDto>("/api/me"))!.Theme);
    }

    [Fact]
    public async Task Manual_entry_needs_the_order_number()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var me = (await jonas.GetFromJsonAsync<MeDto>("/api/me"))!;
        var template = (await jonas.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var without = await jonas.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, SiteId = me.SiteIds.First(), ItemName = "Foam block", LotSize = 10 });
        Assert.Equal(HttpStatusCode.BadRequest, without.StatusCode);
        Assert.Contains("orderNo", await without.Content.ReadAsStringAsync());
        var with = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, SiteId = me.SiteIds.First(), OrderNo = "MAN-1", LotSize = 10 }));
        Assert.Equal("MAN-1", with.OrderNo);
    }

    [Fact]
    public async Task Lists_page_up_to_500_rows_and_filter_like_the_dashboards()
    {
        var sara = await _factory.SignInAsync("Sara Dahl");
        foreach (var url in new[] { "/api/inspections", "/api/defects", "/api/capas", "/api/orders", "/api/admin/system/audit" })
        {
            var page = await sara.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>($"{url}?pageSize=500");
            Assert.True((int)page!["pageSize"]! == 500, url);
            var capped = await sara.GetFromJsonAsync<System.Text.Json.Nodes.JsonObject>($"{url}?pageSize=5000");
            Assert.True((int)capped!["pageSize"]! == 500, url);
        }

        // An inspection still in progress is not "completed" in any period; the drill-down filters accept the new parameters.
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var open = await StartAsync(jonas, FinalType, "Production");
        var today = DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd");
        var completed = (await sara.GetFromJsonAsync<Paged<InspectionSummaryDto>>($"/api/inspections?dateBasis=completed&from={today}&to={today}&pageSize=500"))!;
        Assert.DoesNotContain(completed.Items, x => x.Id == open.Id);
        var started = (await sara.GetFromJsonAsync<Paged<InspectionSummaryDto>>($"/api/inspections?from={today}&to={today}&inspectorId={open.InspectorId}&pageSize=500"))!;
        Assert.Contains(started.Items, x => x.Id == open.Id);
        var otherType = (await sara.GetFromJsonAsync<DefectPageDto>($"/api/defects?inspectionTypeId={IncomingType}&dateBasis=completed&from={today}&to={today}"))!;
        Assert.All(otherType.Items, d => Assert.NotEqual(open.Id, d.InspectionId));
    }
}
