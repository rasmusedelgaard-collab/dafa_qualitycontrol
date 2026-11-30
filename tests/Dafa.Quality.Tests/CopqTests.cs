using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

/// <summary>Cost of poor quality, supplier scorecard, product type and supplier filters, CAPA counts and exports (T18).</summary>
public sealed class CopqTests : IClassFixture<ApiFactory>
{
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private static readonly Guid InLineType = new("1b000000-0000-4000-8000-000000000002");
    private static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    private static readonly Guid SitePl = new("5a000000-0000-4000-8000-000000000002");
    private readonly ApiFactory _factory;

    public CopqTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static async Task<InspectionDto> StartAsync(HttpClient client, Guid typeId, string kind, decimal lot)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>($"/api/orders?kind={kind}&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={typeId}"))!.First();
        return await OkAsync<InspectionDto>(client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = typeId, TemplateId = template.Id, OrderId = order.Id, LotSize = lot }));
    }

    private static Task<InspectionDto> AnswerAsync(HttpClient client, InspectionDto i, string itemId, AnswerInput input) =>
        OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{itemId}", input));

    /// <summary>An incoming inspection (lot 500: AQL sample 50) with every item passed.</summary>
    private static async Task<InspectionDto> IncomingAsync(HttpClient client)
    {
        var i = await StartAsync(client, IncomingType, "Purchase", 500);
        i = await AnswerAsync(client, i, "coa", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "label", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "packaging", new AnswerInput { Outcome = "Pass" });
        return await AnswerAsync(client, i, "hardness", new AnswerInput { NumberValue = 70 });
    }

    private static Task<InspectionDto> DefectAsync(HttpClient client, InspectionDto i, DefectInput input) =>
        OkAsync<InspectionDto>(client.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", input));

    private static async Task<InspectionDto> FinishAsync(HttpClient client, InspectionDto i)
    {
        i = await OkAsync<InspectionDto>(client.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version }));
        return i.Status == "Approved" ? i : await OkAsync<InspectionDto>(client.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version }));
    }

    private static string Period => $"from={DateTime.UtcNow.AddDays(-6):yyyy-MM-dd}&to={DateTime.UtcNow:yyyy-MM-dd}";

    private static async Task<List<string>> CsvAsync(HttpClient client, string url)
    {
        var response = await client.GetAsync(url);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/csv", response.Content.Headers.ContentType?.MediaType);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes.Take(3).ToArray());
        return System.Text.Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3).Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(l => l.TrimEnd('\r')).ToList();
    }

    [Fact]
    public async Task Copq_scorecard_filters_and_exports()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var lookups = (await mette.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var defectTypes = lookups.DefectCategories.SelectMany(c => c.Types).Where(t => t.IsActive).ToList();
        var before = (await mette.GetFromJsonAsync<QualityDashboardDto>($"/api/dashboards/quality?{Period}"))!.Capas;

        // Three incoming lots of the same supplier: clean, a major with labour and material, a critical.
        await FinishAsync(mette, await IncomingAsync(mette));
        var b = await DefectAsync(mette, await IncomingAsync(mette), new DefectInput { DefectTypeId = defectTypes[0].Id, Severity = "Major", Quantity = 2, Disposition = "Rework", Hours = 1.5m, MaterialAmount = 100m });
        var supplierId = b.SupplierId ?? throw new InvalidOperationException("The purchase order has no supplier.");
        await FinishAsync(mette, b);
        var c = await DefectAsync(mette, await IncomingAsync(mette), new DefectInput { DefectTypeId = defectTypes[1].Id, Severity = "Critical", Quantity = 1, Disposition = "Reject", Hours = 2m });
        var critical = c.Defects.Single();
        await FinishAsync(mette, c);
        // An in-line check with a minor defect put on the same supplier (a purchased component).
        var d = await StartAsync(mette, InLineType, "Production", 100);
        var productTypeId = d.ProductTypeId ?? throw new InvalidOperationException("The production order has no product type.");
        d = await AnswerAsync(mette, d, "setup", new AnswerInput { Outcome = "Pass" });
        d = await AnswerAsync(mette, d, "temp", new AnswerInput { NumberValue = 200 });
        d = await DefectAsync(mette, d, new DefectInput { DefectTypeId = defectTypes[0].Id, Severity = "Minor", Quantity = 1, Disposition = "Accept", Hours = 0.5m, SupplierId = supplierId });
        await FinishAsync(mette, d);
        // An open CAPA on the critical defect.
        await OkAsync<CapaDto>(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { DefectId = critical.Id }));

        // Cost of poor quality, in DKK: 1.5 h + 2 h + 0.5 h at 450 DKK, plus 100 DKK material.
        var copq = await OkAsync<CopqDashboardDto>(mette.GetAsync($"/api/dashboards/copq?{Period}"));
        Assert.Equal("DKK", copq.Currency);
        Assert.Equal(3, copq.Current.Defects);
        Assert.Equal(4m, copq.Current.Hours);
        Assert.Equal(1800m, copq.Current.Labour);
        Assert.Equal(100m, copq.Current.Material);
        Assert.Equal(1900m, copq.Current.Total);
        Assert.Equal(4, copq.Inspections);
        Assert.Equal(475.0, copq.CostPerInspection);
        Assert.Equal(0m, copq.Previous.Total);
        Assert.Equal(1900m, copq.Trend.Single(p => p.Month == DateTime.UtcNow.ToString("yyyy-MM")).Copq.Total);
        Assert.Equal(1900m, Assert.Single(copq.Sites).Copq.Total);
        Assert.Equal(1900m, Assert.Single(copq.Suppliers).Copq.Total);
        Assert.Equal(100.0, copq.Suppliers[0].CumulativePercent);
        Assert.Equal(new[] { "Reject", "Rework", "Accept" }, copq.Dispositions.Select(r => r.Code).ToArray());
        Assert.Equal(defectTypes[0].Id, copq.TypesByCost[0].Id);
        Assert.Equal(1000m, copq.TypesByCost[0].Copq.Total);
        Assert.Equal(defectTypes[0].Id, copq.TypesByQuantity[0].Id);
        Assert.Equal(3m, copq.TypesByQuantity[0].Copq.Quantity);
        Assert.Equal(75.0, copq.TypesByQuantity[0].Percent);
        Assert.Contains(copq.ProductTypes, r => r.Id == productTypeId && r.Copq.Total == 225m);
        Assert.Contains(copq.ProductTypes, r => r.Id == null && r.Copq.Total == 1675m);
        Assert.NotEmpty(copq.Categories);

        // Supplier scorecard: three inspections (66.7 % pass), one critical, the open CAPA.
        // (Round 3, batch B: a supplier with only a demo NCR or complaint in the period is listed too.)
        var card = await OkAsync<SupplierScorecardDto>(mette.GetAsync($"/api/dashboards/suppliers?{Period}"));
        var s = Assert.Single(card.Suppliers, x => x.Kpis.Completed > 0);
        Assert.Equal(supplierId, s.SupplierId);
        Assert.Equal(3, s.Kpis.Completed);
        Assert.Equal(66.7, s.Kpis.PassRate);
        Assert.Equal(1, s.Critical);
        Assert.Equal(1, s.Major);
        Assert.Equal(1, s.Minor);
        Assert.Equal(1900m, s.Copq);
        Assert.Equal(1, s.OpenCapas);
        Assert.Equal(0, s.OverdueCapas);
        Assert.Equal(61.7, s.Score);
        Assert.Equal("C", s.Rating);

        var detail = await OkAsync<SupplierDetailDto>(mette.GetAsync($"/api/dashboards/suppliers/{supplierId}?{Period}"));
        Assert.Equal(s.Name, detail.Current.Name);
        Assert.Equal(61.7, detail.Current.Score);
        Assert.Equal(2, detail.TopDefects.Count);
        Assert.Equal(3, detail.Trend.Single(p => p.Month == DateTime.UtcNow.ToString("yyyy-MM")).Kpis.Completed);
        Assert.Equal(HttpStatusCode.NotFound, (await mette.GetAsync($"/api/dashboards/suppliers/{Guid.NewGuid()}?{Period}")).StatusCode);

        // Filters: the supplier's inspections (not the in-line check) but every defect put on it.
        var bySupplier = (await mette.GetFromJsonAsync<QualityDashboardDto>($"/api/dashboards/quality?{Period}&supplierId={supplierId}"))!;
        Assert.Equal(3, bySupplier.Current.Completed);
        Assert.Equal(4m, bySupplier.Pareto.Sum(r => r.Quantity));
        Assert.Equal(1, bySupplier.Capas.Open);
        var byProduct = (await mette.GetFromJsonAsync<QualityDashboardDto>($"/api/dashboards/quality?{Period}&productTypeId={productTypeId}"))!;
        Assert.Equal(1, byProduct.Current.Completed);
        Assert.Equal(1m, byProduct.Severity.Single(r => r.Severity == "Minor").Quantity);
        var productCopq = await OkAsync<CopqDashboardDto>(mette.GetAsync($"/api/dashboards/copq?{Period}&productTypeId={productTypeId}"));
        Assert.Equal(225m, productCopq.Current.Total);

        // CAPA counts on the quality dashboard.
        var after = (await mette.GetFromJsonAsync<QualityDashboardDto>($"/api/dashboards/quality?{Period}"))!.Capas;
        Assert.Equal(before.Open + 1, after.Open);
        Assert.Equal(before.Overdue, after.Overdue);

        // Exports.
        var pareto = await CsvAsync(mette, $"/api/dashboards/quality/export?{Period}&table=pareto");
        Assert.Equal("Rank;Code;Defect type;Defects;Quantity;Share (%);Cumulative (%)", pareto[0]);
        Assert.Equal(3, pareto.Count);
        Assert.Equal("Severity;Defects;Quantity", (await CsvAsync(mette, $"/api/dashboards/quality/export?{Period}&table=severity"))[0]);
        Assert.Contains("Fail;1", await CsvAsync(mette, $"/api/dashboards/quality/export?{Period}&table=results"));
        Assert.Equal("Inspector;In progress;Waiting approval;Returned;Completed", (await CsvAsync(mette, $"/api/dashboards/quality/export?{Period}&table=workload"))[0]);
        Assert.Equal(HttpStatusCode.BadRequest, (await mette.GetAsync("/api/dashboards/quality/export?table=nonsense")).StatusCode);
        var copqCsv = await CsvAsync(mette, $"/api/dashboards/copq/export?{Period}");
        Assert.Equal("Table;Code;Name;Defects;Quantity;Hours;Labour;Material;Total;Share (%);Currency", copqCsv[0]);
        Assert.Contains(copqCsv, l => l.StartsWith("Total;;") && l.EndsWith(";3;4;4;1800;100;1900;;DKK"));
        Assert.Contains(copqCsv, l => l.StartsWith("Disposition;Rework;"));
        var cardCsv = await CsvAsync(mette, $"/api/dashboards/suppliers/export?{Period}");
        Assert.StartsWith("Supplier number;Supplier;Inspections completed;Pass rate (%)", cardCsv[0]);
        Assert.Contains(cardCsv, l => l.Contains(";1900;DKK;1;0;", StringComparison.Ordinal) && l.EndsWith(";61.7;C", StringComparison.Ordinal));
        Assert.EndsWith(";Open CAPAs;Overdue CAPAs;NCRs;Complaints;Score;Rating", cardCsv[0]);
    }

    [Fact]
    public async Task One_site_shows_its_own_currency()
    {
        var anna = await _factory.SignInAsync("Anna Kowalska");
        var i = await DefectAsync(anna, await IncomingAsync(anna), new DefectInput { Description = "Torn liner", Severity = "Minor", Quantity = 1, Disposition = "Accept", Hours = 1m });
        Assert.Equal("PLN", i.Defects.Single().Currency);
        await FinishAsync(anna, i);

        var sara = await _factory.SignInAsync("Sara Dahl");
        var pl = await OkAsync<CopqDashboardDto>(sara.GetAsync($"/api/dashboards/copq?{Period}&siteId={SitePl}"));
        Assert.Equal("PLN", pl.Currency);
        Assert.Equal(120m, pl.Current.Total);
        Assert.Equal(120m, pl.Current.Labour);
        var all = await OkAsync<CopqDashboardDto>(sara.GetAsync($"/api/dashboards/copq?{Period}"));
        Assert.Equal("DKK", all.Currency);
        Assert.Equal(208.8m, all.Sites.Single(r => r.Code == "PL").Copq.Total);
        Assert.Equal(4, all.Sites.Count);
        Assert.Equal("PLN", (await OkAsync<SupplierScorecardDto>(sara.GetAsync($"/api/dashboards/suppliers?{Period}&siteId={SitePl}"))).Currency);

        // A QC manager cannot ask for another site; inspectors see no dashboards.
        Assert.Equal(HttpStatusCode.Forbidden, (await anna.GetAsync($"/api/dashboards/copq?siteId={SiteDk}")).StatusCode);
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/dashboards/copq")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/dashboards/suppliers")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/dashboards/suppliers/export")).StatusCode);
    }

    [Fact]
    public async Task A_defect_has_at_most_one_open_capa()
    {
        var piotr = await _factory.SignInAsync("Piotr Nowak");
        var i = await DefectAsync(piotr, await IncomingAsync(piotr), new DefectInput { Description = "Wrong colour", Severity = "Major", Quantity = 1, Disposition = "Hold" });
        var defect = i.Defects.Single();
        var anna = await _factory.SignInAsync("Anna Kowalska");
        var first = await OkAsync<CapaDto>(anna.PostAsJsonAsync("/api/capas", new CreateCapaInput { DefectId = defect.Id }));
        var second = await anna.PostAsJsonAsync("/api/capas", new CreateCapaInput { DefectId = defect.Id });
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
        var body = await second.Content.ReadAsStringAsync();
        Assert.Contains(first.Number, body);
        Assert.Contains("capa-exists", body);
        // A CAPA from the inspection itself (no defect) is still possible.
        var fromInspection = await OkAsync<CapaDto>(anna.PostAsJsonAsync("/api/capas", new CreateCapaInput { InspectionId = i.Id, Title = "Colour checks at the supplier" }));
        Assert.Equal(i.Id, fromInspection.InspectionId);
        Assert.Null(fromInspection.DefectId);
    }
}
