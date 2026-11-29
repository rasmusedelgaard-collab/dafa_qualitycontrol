using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;

namespace Dafa.Quality.Tests;

public sealed class DefectTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private readonly ApiFactory _factory;

    public DefectTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<InspectionDto> StartFinalAsync(HttpClient client)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var response = await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 500 });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    [Fact]
    public void Cost_is_hours_times_rate_plus_materials()
    {
        Assert.Equal(290m, DefectService.Cost(2m, 120m, 10m, 5m, 999m));
        Assert.Equal(340m, DefectService.Cost(2m, 120m, null, null, 100m));
        Assert.Equal(0m, DefectService.Cost(null, 120m, null, null, null));
    }

    [Fact]
    public async Task Defect_costs_in_site_currency_and_dkk_and_counts_toward_the_result()
    {
        var client = await _factory.SignInAsync("Piotr Nowak");
        var i = await StartFinalAsync(client);
        Assert.Equal("PL", i.SiteCode);
        var lookups = (await client.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var type = lookups.DefectCategories.SelectMany(c => c.Types).First(t => t.IsActive);

        var empty = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput());
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);

        var response = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput
        {
            DefectTypeId = type.Id,
            Quantity = 3,
            Disposition = "Rework",
            Hours = 2,
            MaterialQuantity = 10,
            MaterialUnitPrice = 5
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        var defect = Assert.Single(i.Defects);
        Assert.Equal(type.DefaultSeverity, defect.Severity);
        Assert.Equal(type.Name.En, defect.Description);
        Assert.Equal("PLN", defect.Currency);
        Assert.Equal(120m, defect.HourlyRate);
        Assert.Equal(290m, defect.CostTotal);
        Assert.Equal(504.6m, defect.CostDkk);
        Assert.Equal(3m, i.Counts.Single(c => c.Severity == type.DefaultSeverity).Found);

        // Change to critical: the inspection fails.
        response = await client.PutAsJsonAsync($"/api/inspections/{i.Id}/defects/{defect.Id}", new DefectInput { DefectTypeId = type.Id, Severity = "Critical", Quantity = 1, Disposition = "Scrap" });
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Equal("Fail", i.ComputedResult);
        Assert.Equal(0m, i.Defects.Single().CostTotal);

        var list = (await client.GetFromJsonAsync<DefectPageDto>("/api/defects?severity=Critical"))!;
        var row = Assert.Single(list.Items, x => x.Id == defect.Id);
        Assert.Equal(i.Number, row.InspectionNumber);
        Assert.Equal("PL", row.SiteCode);

        // Another site cannot see or change it.
        var dk = await _factory.SignInAsync("Jonas Berg");
        Assert.DoesNotContain((await dk.GetFromJsonAsync<DefectPageDto>("/api/defects"))!.Items, x => x.Id == defect.Id);
        Assert.Equal(HttpStatusCode.NotFound, (await dk.DeleteAsync($"/api/inspections/{i.Id}/defects/{defect.Id}")).StatusCode);

        response = await client.DeleteAsync($"/api/inspections/{i.Id}/defects/{defect.Id}");
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Empty(i.Defects);
        Assert.Equal("Pass", i.ComputedResult);
    }
}
