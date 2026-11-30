using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dashboards;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

/// <summary>Reference cases of the KPI maths; src/web/src/lib/kpi.test.ts checks the same cases.</summary>
public sealed class DashboardMathTests
{
    private static readonly DateTime T0 = new(2026, 11, 2, 8, 0, 0, DateTimeKind.Utc);

    private static KpiInput Row(InspectionResult result, bool returned, double submitted, double completed, bool byPerson, decimal units, decimal defects) =>
        new(result, returned, T0, T0.AddHours(submitted), T0.AddHours(completed), byPerson, units, defects);

    [Fact]
    public void No_data_gives_nulls_not_zero_percent()
    {
        var k = DashboardMath.Compute(Array.Empty<KpiInput>());
        Assert.Equal(0, k.Completed);
        Assert.Null(k.PassRate);
        Assert.Null(k.FirstPassYield);
        Assert.Null(k.DefectsPer100);
        Assert.Null(k.AvgLeadTimeHours);
        Assert.Null(k.AvgApprovalWaitHours);
    }

    [Fact]
    public void Reference_case()
    {
        var k = DashboardMath.Compute(new[]
        {
            Row(InspectionResult.Pass, false, 2, 4, true, 50, 0),
            Row(InspectionResult.ConditionalPass, true, 10, 12, true, 50, 2),
            Row(InspectionResult.Fail, false, 1, 7, true, 50, 1),
            Row(InspectionResult.Pass, false, 3, 3, false, 5, 0)
        });
        Assert.Equal(4, k.Completed);
        Assert.Equal(3, k.Passed);
        Assert.Equal(2, k.FirstPass);
        Assert.Equal(75.0, k.PassRate);
        Assert.Equal(50.0, k.FirstPassYield);
        Assert.Equal(155m, k.UnitsInspected);
        Assert.Equal(3m, k.DefectQuantity);
        Assert.Equal(1.94, k.DefectsPer100);
        Assert.Equal(6.5, k.AvgLeadTimeHours);
        Assert.Equal(3.3, k.AvgApprovalWaitHours);
    }

    [Fact]
    public void Inspections_without_units_are_left_out_of_defects_per_100_and_rates_round_to_one_decimal()
    {
        var k = DashboardMath.Compute(new[]
        {
            Row(InspectionResult.Pass, true, 1, 2, true, 0, 3),
            Row(InspectionResult.Fail, false, 1, 2, true, 0, 0),
            Row(InspectionResult.Pass, false, 1, 2, true, 0, 0)
        });
        Assert.Equal(66.7, k.PassRate);
        Assert.Equal(33.3, k.FirstPassYield);
        Assert.Equal(0m, k.UnitsInspected);
        Assert.Equal(0m, k.DefectQuantity);
        Assert.Null(k.DefectsPer100);
    }
}

/// <summary>Reference cases of the cost of poor quality, CAPA and supplier score maths (same cases in kpi.test.ts).</summary>
public sealed class CopqMathTests
{
    [Fact]
    public void Cost_splits_into_labour_and_material_in_site_currency_and_dkk()
    {
        var rows = new[]
        {
            new CopqInput(2, 1.5m, 400m, 850m, 850m),
            new CopqInput(1, 2m, 120m, 240m, 420m),
            new CopqInput(3, null, 55m, 99.99m, 745.43m),
            new CopqInput(1, 0.5m, 333.33m, 176.67m, 1317.07m)
        };
        var local = DashboardMath.Copq(rows, local: true);
        Assert.Equal(4, local.Defects);
        Assert.Equal(7m, local.Quantity);
        Assert.Equal(4m, local.Hours);
        Assert.Equal(1006.67m, local.Labour);
        Assert.Equal(359.99m, local.Material);
        Assert.Equal(1366.66m, local.Total);
        var dkk = DashboardMath.Copq(rows, local: false);
        Assert.Equal(2262.52m, dkk.Labour);
        Assert.Equal(1069.98m, dkk.Material);
        Assert.Equal(3332.50m, dkk.Total);
    }

    [Fact]
    public void Labour_is_at_most_the_total_and_no_rows_give_zero()
    {
        var (labour, material) = DashboardMath.Split(new CopqInput(1, 2m, 100m, 150m, 150m), local: true);
        Assert.Equal(150m, labour);
        Assert.Equal(0m, material);
        var empty = DashboardMath.Copq(Array.Empty<CopqInput>(), local: false);
        Assert.Equal(0, empty.Defects);
        Assert.Equal(0m, empty.Total);
    }

    [Fact]
    public void Capa_counts_and_days_to_close()
    {
        static DateTime At(int month, int day, int hour = 0) => new(2026, month, day, hour, 0, 0, DateTimeKind.Utc);
        var rows = new[]
        {
            new CapaInput(CapaStatus.Open, new DateOnly(2026, 12, 10), At(11, 20), null),
            new CapaInput(CapaStatus.InProgress, new DateOnly(2026, 11, 20), At(11, 1), null),
            new CapaInput(CapaStatus.Verification, new DateOnly(2026, 11, 29), At(11, 2), null),
            new CapaInput(CapaStatus.Closed, new DateOnly(2026, 11, 15), At(10, 20), At(11, 4, 12)),
            new CapaInput(CapaStatus.Closed, new DateOnly(2026, 11, 1), At(11, 10), At(11, 20)),
            new CapaInput(CapaStatus.Closed, new DateOnly(2026, 10, 1), At(9, 1), At(10, 15))
        };
        var s = DashboardMath.Capas(rows, new DateOnly(2026, 11, 30), At(11, 1), At(12, 1));
        Assert.Equal(3, s.Open);
        Assert.Equal(2, s.Overdue);
        Assert.Equal(1, s.Verification);
        Assert.Equal(2, s.ClosedInPeriod);
        Assert.Equal(12.8, s.AvgDaysToClose);
        Assert.Null(DashboardMath.Capas(Array.Empty<CapaInput>(), new DateOnly(2026, 11, 30), At(11, 1), At(12, 1)).AvgDaysToClose);
    }

    [Theory]
    [InlineData(96.0, 0, 0, 96.0, "A")]
    [InlineData(100.0, 1, 1, 90.0, "A")]
    [InlineData(88.9, 1, 0, 83.9, "B")]
    [InlineData(80.0, 2, 1, 65.0, "C")]
    [InlineData(64.9, 1, 0, 59.9, "D")]
    [InlineData(10.0, 3, 0, 0.0, "D")]
    public void Supplier_score_and_rating(double passRate, int critical, int overdue, double score, string rating)
    {
        var s = DashboardMath.SupplierScore(passRate, critical, overdue);
        Assert.Equal(score, s);
        Assert.Equal(rating, DashboardMath.SupplierRating(s));
    }

    [Fact]
    public void No_inspections_give_no_score()
    {
        Assert.Null(DashboardMath.SupplierScore(null, 2, 1));
        Assert.Null(DashboardMath.SupplierRating(null));
    }
}

public sealed class DashboardTests : IClassFixture<ApiFactory>
{
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private static readonly Guid InLineType = new("1b000000-0000-4000-8000-000000000002");
    private static readonly Guid SitePl = new("5a000000-0000-4000-8000-000000000002");
    private readonly ApiFactory _factory;

    public DashboardTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<InspectionDto> ReadAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    private static async Task<InspectionDto> StartAsync(HttpClient client, Guid typeId, string kind, decimal lot)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>($"/api/orders?kind={kind}&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={typeId}"))!.First();
        return await ReadAsync(await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = typeId, TemplateId = template.Id, OrderId = order.Id, LotSize = lot }));
    }

    private static async Task<InspectionDto> AnswerAsync(HttpClient client, InspectionDto i, string itemId, AnswerInput input) =>
        await ReadAsync(await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{itemId}", input));

    /// <summary>An incoming inspection (lot 500: AQL sample 50) with every item passed.</summary>
    private static async Task<InspectionDto> IncomingAsync(HttpClient client)
    {
        var i = await StartAsync(client, IncomingType, "Purchase", 500);
        Assert.Equal(50, i.SampleSize);
        i = await AnswerAsync(client, i, "coa", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "label", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "packaging", new AnswerInput { Outcome = "Pass" });
        return await AnswerAsync(client, i, "hardness", new AnswerInput { NumberValue = 70 });
    }

    private static async Task<InspectionDto> DefectAsync(HttpClient client, InspectionDto i, Guid typeId, string severity, decimal quantity) =>
        await ReadAsync(await client.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput { DefectTypeId = typeId, Severity = severity, Quantity = quantity, Disposition = "Hold" }));

    private static async Task<InspectionDto> SubmitAsync(HttpClient client, InspectionDto i) =>
        await ReadAsync(await client.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version }));

    private static async Task<InspectionDto> ApproveAsync(HttpClient client, InspectionDto i) =>
        await ReadAsync(await client.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version }));

    private static string Today => DateTime.UtcNow.ToString("yyyy-MM-dd");

    private static string WeekAgo => DateTime.UtcNow.AddDays(-6).ToString("yyyy-MM-dd");

    [Fact]
    public async Task Kpis_are_computed_from_completed_inspections_and_limited_to_the_users_sites()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var lookups = (await mette.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var defectTypes = lookups.DefectCategories.SelectMany(c => c.Types).Where(t => t.IsActive).ToList();
        var typeX = defectTypes[0];
        var typeY = defectTypes[1];

        // A: pass, first time.
        await ApproveAsync(mette, await SubmitAsync(mette, await IncomingAsync(mette)));
        // B: two major defects (within Ac 3): conditional pass, returned once.
        var b = await DefectAsync(mette, await IncomingAsync(mette), typeX.Id, "Major", 2);
        Assert.Equal("ConditionalPass", b.ComputedResult);
        b = await SubmitAsync(mette, b);
        b = await ReadAsync(await mette.PostAsJsonAsync($"/api/inspections/{b.Id}/return", new ReturnInput { Version = b.Version, Comment = "Photo missing." }));
        await ApproveAsync(mette, await SubmitAsync(mette, b));
        // C: one critical defect: fail.
        var c = await DefectAsync(mette, await IncomingAsync(mette), typeY.Id, "Critical", 1);
        Assert.Equal("Fail", c.ComputedResult);
        await ApproveAsync(mette, await SubmitAsync(mette, c));
        // D: in-line (fixed sample 5, no approval step): pass on submit.
        var d = await StartAsync(mette, InLineType, "Production", 100);
        Assert.Equal(5, d.SampleSize);
        d = await AnswerAsync(mette, d, "setup", new AnswerInput { Outcome = "Pass" });
        d = await AnswerAsync(mette, d, "temp", new AnswerInput { NumberValue = 200 });
        Assert.Equal("Approved", (await SubmitAsync(mette, d)).Status);
        // E: still open.
        await IncomingAsync(mette);
        // F: Poland, pass.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        await ApproveAsync(anna, await SubmitAsync(anna, await IncomingAsync(anna)));

        var url = $"/api/dashboards/quality?from={WeekAgo}&to={Today}";
        var dk = (await mette.GetFromJsonAsync<QualityDashboardDto>(url))!;
        Assert.Equal(4, dk.Current.Completed);
        Assert.Equal(75.0, dk.Current.PassRate);
        Assert.Equal(50.0, dk.Current.FirstPassYield);
        Assert.Equal(155m, dk.Current.UnitsInspected);
        Assert.Equal(3m, dk.Current.DefectQuantity);
        Assert.Equal(1.94, dk.Current.DefectsPer100);
        Assert.NotNull(dk.Current.AvgLeadTimeHours);
        Assert.NotNull(dk.Current.AvgApprovalWaitHours);
        Assert.Equal(0, dk.Previous.Completed);
        Assert.Null(dk.Previous.PassRate);
        Assert.Equal(DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-7)), dk.PreviousTo);
        Assert.Equal(DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-13)), dk.PreviousFrom);
        Assert.Equal(1, dk.Open.InProgress);
        Assert.Equal(1, dk.Open.Total);
        Assert.Equal(2, dk.Results.Pass);
        Assert.Equal(1, dk.Results.ConditionalPass);
        Assert.Equal(1, dk.Results.Fail);
        Assert.Equal(1m, dk.Severity.Single(s => s.Severity == "Critical").Quantity);
        Assert.Equal(2m, dk.Severity.Single(s => s.Severity == "Major").Quantity);
        Assert.Equal(0, dk.Severity.Single(s => s.Severity == "Minor").Count);
        Assert.Collection(dk.Pareto,
            r =>
            {
                Assert.Equal(typeX.Id, r.DefectTypeId);
                Assert.Equal(2m, r.Quantity);
                Assert.Equal(66.7, r.CumulativePercent);
            },
            r =>
            {
                Assert.Equal(typeY.Id, r.DefectTypeId);
                Assert.Equal(100.0, r.CumulativePercent);
            });
        Assert.Equal(4, dk.Trend.Single(p => p.Month == DateTime.UtcNow.ToString("yyyy-MM")).Kpis.Completed);
        var site = Assert.Single(dk.Sites);
        Assert.Equal("DK", site.SiteCode);
        Assert.Equal(4, site.Kpis.Completed);
        var me = Assert.Single(dk.Inspectors);
        Assert.Equal("Mette Holm", me.Name);
        Assert.Equal(4, me.Completed);
        Assert.Equal(1, me.InProgress);

        // The admin sees both sites; the type filter narrows to in-line.
        var sara = await _factory.SignInAsync("Sara Dahl");
        var all = (await sara.GetFromJsonAsync<QualityDashboardDto>(url))!;
        Assert.Equal(5, all.Current.Completed);
        Assert.Equal(4, all.Sites.Single(s => s.SiteCode == "DK").Kpis.Completed);
        Assert.Equal(1, all.Sites.Single(s => s.SiteCode == "PL").Kpis.Completed);
        Assert.Equal(0, all.Sites.Single(s => s.SiteCode == "IT").Kpis.Completed);
        Assert.Null(all.Sites.Single(s => s.SiteCode == "IT").Kpis.PassRate);
        var inLine = (await sara.GetFromJsonAsync<QualityDashboardDto>($"{url}&inspectionTypeId={InLineType}"))!;
        Assert.Equal(1, inLine.Current.Completed);
        Assert.Null(inLine.Current.AvgApprovalWaitHours);
        var pl = (await sara.GetFromJsonAsync<QualityDashboardDto>($"{url}&siteId={SitePl}"))!;
        Assert.Equal(1, pl.Current.Completed);
        Assert.Equal("PL", Assert.Single(pl.Sites).SiteCode);

        // A QC manager cannot ask for another site.
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync($"{url}&siteId={SitePl}")).StatusCode);
    }

    [Fact]
    public async Task Only_qc_managers_and_management_see_dashboards()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/dashboards/quality")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/dashboards/quality/export")).StatusCode);
        var henrik = await _factory.SignInAsync("Henrik Vang");
        var d = (await henrik.GetFromJsonAsync<QualityDashboardDto>("/api/dashboards/quality"))!;
        Assert.Equal(4, d.Sites.Count);
        Assert.Equal(89, d.To.DayNumber - d.From.DayNumber);
        Assert.Equal(HttpStatusCode.BadRequest, (await henrik.GetAsync("/api/dashboards/quality?from=2026-05-01&to=2026-04-01")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await henrik.GetAsync("/api/dashboards/quality?from=2023-01-01&to=2026-04-01")).StatusCode);
    }

    [Fact]
    public async Task Export_is_csv_with_the_registers_conventions()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var response = await mette.GetAsync("/api/dashboards/quality/export");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/csv", response.Content.Headers.ContentType?.MediaType);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes.Take(3).ToArray());
        var lines = System.Text.Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3).Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(l => l.TrimEnd('\r')).ToList();
        Assert.Equal("Table;Month or site;Inspections completed;Pass rate (%);First-pass yield (%);Defects per 100 units;Units inspected;Defect quantity;Avg lead time (h);Avg approval wait (h);Open now", lines[0]);
        Assert.Contains(lines, l => l.StartsWith("Month;"));
        Assert.Contains(lines, l => l.StartsWith("Site;DK;"));
        Assert.DoesNotContain(lines, l => l.StartsWith("Site;PL;"));
        Assert.Contains(lines, l => l.StartsWith("Total;"));
    }

    [Fact]
    public async Task Complaints_and_ncrs_are_counted_by_supplier_customer_and_category_within_scope()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var lookups = (await mette.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var supplier = lookups.Suppliers.First(s => s.IsActive);
        var category = lookups.DefectCategories.First(c => c.Types.Any(t => t.IsActive));
        var type = category.Types.First(t => t.IsActive);
        var customer = (await mette.GetFromJsonAsync<List<CustomerRefDto>>("/api/customers/lookup"))!.First();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var c = await FlowSteps.OkAsync<ComplaintDto>(mette.PostAsJsonAsync("/api/complaints", new ComplaintInput
        {
            SiteId = FlowSteps.SiteDk,
            CustomerId = customer.Id,
            ReceivedOn = today,
            ItemNo = "DASH-1",
            ItemName = "Dashboard test item",
            Description = "Counted on the dashboard.",
            SupplierId = supplier.Id,
            DefectTypeId = type.Id
        }));

        var d = (await mette.GetFromJsonAsync<RecordsDashboardDto>($"/api/dashboards/records?supplierId={supplier.Id}&itemNo=DASH-1"))!;
        Assert.Equal(1, d.Complaints.Kpis.Opened);
        Assert.Equal(1, d.Complaints.Kpis.Open);
        Assert.Equal(1, d.Complaints.OpenByStatus.Single(r => r.Status == "Open").Days0To30);
        Assert.Equal(new[] { "Open", "Investigating", "Responded" }, d.Complaints.OpenByStatus.Select(r => r.Status));
        Assert.Equal((supplier.Id, 1, 1), (Assert.Single(d.Complaints.BySupplier).Id, d.Complaints.BySupplier[0].Count, d.Complaints.BySupplier[0].Open));
        Assert.Equal((customer.Id, customer.Number), (Assert.Single(d.Complaints.ByCustomer).Id, d.Complaints.ByCustomer[0].Code));
        Assert.Equal(category.Id, Assert.Single(d.Complaints.ByCategory).Id);
        Assert.Equal(1, d.Complaints.Trend.Sum(m => m.Opened));
        Assert.Equal(new[] { "Open", "InReview", "Decided" }, d.Ncrs.OpenByStatus.Select(r => r.Status));
        Assert.Equal(0, d.Ncrs.Kpis.Opened); // no NCR for this item

        // The scorecard shows the supplier's complaint; drill-down filters of the registers agree.
        var card = (await mette.GetFromJsonAsync<SupplierScorecardDto>("/api/dashboards/suppliers?itemNo=DASH-1"))!;
        Assert.Equal(1, card.Suppliers.Single(s => s.SupplierId == supplier.Id).Complaints);
        var list = (await mette.GetFromJsonAsync<Paged<ComplaintListItemDto>>($"/api/complaints?supplierId={supplier.Id}&defectCategoryId={category.Id}&itemNo=DASH-1&from={today:yyyy-MM-dd}&to={today:yyyy-MM-dd}"))!;
        Assert.Equal(c.Id, Assert.Single(list.Items).Id);

        // Another site's manager does not see it; CSV export; inspectors have no dashboards.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        var pl = (await anna.GetFromJsonAsync<RecordsDashboardDto>("/api/dashboards/records?itemNo=DASH-1"))!;
        Assert.Equal(0, pl.Complaints.Kpis.Opened);
        Assert.Equal(HttpStatusCode.Forbidden, (await anna.GetAsync($"/api/dashboards/records?siteId={FlowSteps.SiteDk}")).StatusCode);
        var csv = await mette.GetStringAsync($"/api/dashboards/records/export?supplierId={supplier.Id}");
        Assert.Contains("Register;Table;Code;Name;Count;Open now;0-30 days;31-90 days;Over 90 days", csv);
        Assert.Contains("Complaints;Supplier;", csv);
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.GetAsync("/api/dashboards/records")).StatusCode);
        var items = (await mette.GetFromJsonAsync<List<DashboardItemDto>>("/api/dashboards/items"))!;
        Assert.NotEmpty(items);
    }
}

/// <summary>The API with Seed:DemoHistory on, as on the test site.</summary>
public sealed class HistoryApiFactory : ApiFactory
{
    protected override void AddSettings(Dictionary<string, string> settings)
    {
        settings["Seed:DemoHistory"] = "true";
    }
}

public sealed class DemoHistoryTests : IClassFixture<HistoryApiFactory>
{
    private readonly HistoryApiFactory _factory;

    public DemoHistoryTests(HistoryApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Demo_history_fills_the_dashboard_and_numbering_continues()
    {
        var sara = await _factory.SignInAsync("Sara Dahl");
        var from = DateTime.UtcNow.AddDays(-200).ToString("yyyy-MM-dd");
        var d = (await sara.GetFromJsonAsync<QualityDashboardDto>($"/api/dashboards/quality?from={from}"))!;
        Assert.InRange(d.Current.Completed, 60, 110);
        Assert.InRange(d.Current.PassRate!.Value, 60, 100);
        Assert.NotEmpty(d.Pareto);
        Assert.True(d.Open.Total > 0);
        Assert.All(d.Sites, s => Assert.True(s.Kpis.Completed > 0));
        var list = (await sara.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?pageSize=100"))!;
        Assert.Equal(list.Items.Count, list.Items.Select(i => i.Number).Distinct().Count());

        // A new inspection takes the next free number.
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var order = (await jonas.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var finalType = new Guid("1b000000-0000-4000-8000-000000000003");
        var template = (await jonas.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={finalType}"))!.First();
        var response = await jonas.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = finalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 100 });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var created = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Equal(1, (await sara.GetFromJsonAsync<Paged<InspectionSummaryDto>>($"/api/inspections?q={created.Number}"))!.Total);

        // Seeded inspections open without errors.
        var first = list.Items.First(i => i.Status == "Approved");
        Assert.Equal(HttpStatusCode.OK, (await sara.GetAsync($"/api/inspections/{first.Id}")).StatusCode);
    }

    [Fact]
    public async Task Demo_batch_h_records_are_there()
    {
        var sara = await _factory.SignInAsync("Sara Dahl");
        var complaints = (await sara.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints"))!;
        Assert.Equal(5, complaints.Total);
        foreach (var c in complaints.Items)
        {
            Assert.Equal(HttpStatusCode.OK, (await sara.GetAsync($"/api/complaints/{c.Id}")).StatusCode);
        }
        // Demo defect photos are shown on their inspections (there is no separate photo gallery).
        var latest = (await sara.GetFromJsonAsync<Paged<DefectListItemDto>>("/api/defects?pageSize=50"))!.Items;
        var defectPhotos = 0;
        foreach (var inspectionId in latest.Select(d => d.InspectionId).Distinct().Take(15))
        {
            defectPhotos += (await sara.GetFromJsonAsync<InspectionDto>($"/api/inspections/{inspectionId}"))!.Photos.Count(p => p.DefectId != null);
        }
        Assert.True(defectPhotos > 0);
        var capas = (await sara.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas"))!;
        var eightD = new List<CapaDto>();
        foreach (var c in capas.Items)
        {
            eightD.Add((await sara.GetFromJsonAsync<CapaDto>($"/api/capas/{c.Id}"))!);
        }
        Assert.Contains(eightD, c => c.EightD && c.Disciplines.Count == 8);
        var self = (await sara.GetFromJsonAsync<Paged<SelfInspectionListItemDto>>("/api/self-inspections"))!;
        Assert.Equal(7, self.Total);
        var katarzyna = await _factory.SignInAsync("Katarzyna Zielińska");
        var mine = (await katarzyna.GetFromJsonAsync<Paged<SelfInspectionListItemDto>>("/api/supplier/self-inspections"))!;
        Assert.Equal(4, mine.Total);
        foreach (var s in mine.Items)
        {
            Assert.Equal(HttpStatusCode.OK, (await katarzyna.GetAsync($"/api/supplier/self-inspections/{s.Id}")).StatusCode);
        }
        // The demo suppliers see the defect photos on the inspections shared with them.
        var tomas = await _factory.SignInAsync("Tomas Petrauskas");
        var theirs = 0;
        foreach (var supplier in new[] { katarzyna, tomas })
        {
            foreach (var shared in (await supplier.GetFromJsonAsync<Paged<SupplierInspectionSummaryDto>>("/api/supplier/inspections?pageSize=100"))!.Items)
            {
                theirs += (await supplier.GetFromJsonAsync<SupplierInspectionDto>($"/api/supplier/inspections/{shared.Id}"))!.Photos.Count(p => p.DefectId != null);
            }
        }
        Assert.True(theirs > 0);
    }
}
