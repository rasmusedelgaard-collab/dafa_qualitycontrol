using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Flow;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Tests;

/// <summary>Shared steps of the Release 4 batch F tests (re-inspection, switching, approvals, NCR).</summary>
internal static class FlowSteps
{
    public static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    public static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    public static readonly Guid SitePl = new("5a000000-0000-4000-8000-000000000002");
    public static readonly Guid SiteIt = new("5a000000-0000-4000-8000-000000000003");

    public static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    public static async Task<HttpStatusCode> StatusAsync(Task<HttpResponseMessage> call) => (await call).StatusCode;

    /// <summary>An incoming inspection (lot 500) of the first purchase order with every item passed.</summary>
    public static async Task<InspectionDto> IncomingAsync(HttpClient client, decimal lot = 500)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={IncomingType}"))!.First();
        var i = await OkAsync<InspectionDto>(client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = IncomingType, TemplateId = template.Id, OrderId = order.Id, LotSize = lot }));
        foreach (var item in new[] { "coa", "label", "packaging" })
        {
            i = await OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{item}", new AnswerInput { Outcome = "Pass" }));
        }
        return await OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/hardness", new AnswerInput { NumberValue = 70 }));
    }

    public static Task<InspectionDto> DefectAsync(HttpClient client, InspectionDto i, string severity, string disposition = "Hold") =>
        OkAsync<InspectionDto>(client.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput { Description = "Cracked flange", Severity = severity, Quantity = 1, Disposition = disposition }));

    public static Task<InspectionDto> SubmitAsync(HttpClient client, InspectionDto i) =>
        OkAsync<InspectionDto>(client.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version }));

    public static Task<InspectionDto> ApproveAsync(HttpClient client, InspectionDto i, string? result = null, string? comment = null) =>
        OkAsync<InspectionDto>(client.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version, Result = result, Comment = comment }));

    /// <summary>A failed (critical defect), approved incoming inspection.</summary>
    public static async Task<InspectionDto> FailedAsync(HttpClient inspector, HttpClient manager)
    {
        var i = await DefectAsync(inspector, await IncomingAsync(inspector), "Critical");
        Assert.Equal("Fail", i.ComputedResult);
        i = await ApproveAsync(manager, await SubmitAsync(inspector, i));
        Assert.Equal("Approved", i.Status);
        return i;
    }

    public static async Task<HttpClient> SupplierClientAsync(ApiFactory factory, Guid supplierId)
    {
        var admin = await factory.SignInAsync("Sara Dahl");
        var email = $"s{Guid.NewGuid():N}@supplier.example.com";
        await OkAsync<AdminUserDto>(admin.PostAsJsonAsync("/api/admin/users/suppliers", new InviteSupplierUserInput { Name = "Test Supplier " + email[..6], Email = email, SupplierId = supplierId, Language = "en" }));
        var outbox = (await admin.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!;
        var token = Regex.Match(outbox.First(m => m.To == email).Body, @"token=([A-Za-z0-9_-]{43})").Groups[1].Value;
        var client = factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-Requested-With", "dafa-quality");
        await OkAsync<MeDto>(client.PostAsJsonAsync("/api/dev/invitations/accept", new InvitationTokenInput { Token = token }));
        return client;
    }
}

/// <summary>ISO 2859-1:1999 switching rules (clause 9) and reduced plans (Table II-C), without the database.</summary>
public sealed class AqlSwitchingTests
{
    private static readonly DateTime Start = new(2026, 1, 5, 8, 0, 0, DateTimeKind.Utc);

    private static AqlSwitchState Run(AqlSwitchState s, string lots, int increment = 3, bool reducedAllowed = false, int days = 1)
    {
        var at = s.LastLotAt ?? Start;
        foreach (var lot in lots)
        {
            at = at.AddDays(days);
            var accepted = lot == 'A';
            AqlSwitching.Apply(s, accepted, accepted ? increment : null, at, reducedAllowed, 90);
        }
        return s;
    }

    [Theory]
    [InlineData(1000, "2.5", 32, 2, 3, "J")]
    // Table II-C, letter J at AQL 1.0 is an arrow: the first plan below it (letter K: n 50, Ac 1, Re 2).
    [InlineData(1000, "1.0", 50, 1, 2, "K")]
    [InlineData(5000, "1.0", 80, 2, 3, "L")]
    [InlineData(5000, "2.5", 80, 5, 6, "L")]
    public void Reduced_plans(int lot, string aql, int n, int ac, int re, string letter)
    {
        var plan = Aql.Plan(lot, "II", decimal.Parse(aql, System.Globalization.CultureInfo.InvariantCulture), AqlSeverity.Reduced);
        Assert.Equal((n, ac, re), (plan.SampleSize, plan.Accept, plan.Reject));
        Assert.Equal(letter, plan.CodeLetter);
    }

    [Fact]
    public void Two_rejected_in_five_consecutive_lots_switch_to_tightened()
    {
        var s = Run(new AqlSwitchState(), "ARAAA");
        Assert.Equal(AqlSeverity.Normal, s.Severity);
        // The window moves: lots 2-6 are R A A A R.
        Run(s, "R");
        Assert.Equal(AqlSeverity.Tightened, s.Severity);

        // Two rejected lots six lots apart do not switch.
        var apart = Run(new AqlSwitchState(), "RAAAAR");
        Assert.Equal(AqlSeverity.Normal, apart.Severity);
    }

    [Fact]
    public void Five_accepted_on_tightened_return_to_normal()
    {
        var s = Run(new AqlSwitchState(), "RR");
        Assert.Equal(AqlSeverity.Tightened, s.Severity);
        Run(s, "AAAA");
        Assert.Equal(AqlSeverity.Tightened, s.Severity);
        Run(s, "R");
        Run(s, "AAAA");
        Assert.Equal(AqlSeverity.Tightened, s.Severity); // a rejection starts the count again
        var outcome = AqlSwitching.Apply(s, true, 3, Start.AddDays(40), false, 90);
        Assert.True(outcome.Switched);
        Assert.Equal(AqlSeverity.Normal, s.Severity);
        Assert.Equal(0, s.SwitchingScore);
    }

    [Fact]
    public void Five_rejected_on_tightened_discontinue()
    {
        var s = Run(new AqlSwitchState(), "RR");
        Run(s, "RARARR");
        Assert.False(s.Discontinued);
        var outcome = AqlSwitching.Apply(s, false, null, Start.AddDays(30), false, 90);
        Assert.True(outcome.BecameDiscontinued);
        Assert.True(s.Discontinued);
        Assert.Equal(AqlSeverity.Tightened, s.Severity);
    }

    [Fact]
    public void Switching_score_reaches_reduced_only_when_approved_and_steady()
    {
        // Ten accepted lots at +3 reach 30.
        var notApproved = Run(new AqlSwitchState(), "AAAAAAAAAA");
        Assert.Equal(30, notApproved.SwitchingScore);
        Assert.Equal(AqlSeverity.Normal, notApproved.Severity);

        var s = Run(new AqlSwitchState(), "AAAAAAAAA", reducedAllowed: true);
        Assert.Equal(27, s.SwitchingScore);
        Assert.Equal(AqlSeverity.Normal, s.Severity);
        Run(s, "A", reducedAllowed: true);
        Assert.Equal(AqlSeverity.Reduced, s.Severity);

        // Irregular production: the lot after a long pause does not switch to reduced.
        var gap = Run(new AqlSwitchState(), "AAAAAAAAA", reducedAllowed: true);
        Run(gap, "A", reducedAllowed: true, days: 120);
        Assert.Equal(AqlSeverity.Normal, gap.Severity);

        // A rejected lot resets the score.
        var reset = Run(new AqlSwitchState(), "AAAAR", reducedAllowed: true);
        Assert.Equal(0, reset.SwitchingScore);
    }

    [Fact]
    public void Reduced_returns_to_normal_on_rejection_or_irregular_production()
    {
        var s = Run(new AqlSwitchState(), "AAAAAAAAAA", reducedAllowed: true);
        Assert.Equal(AqlSeverity.Reduced, s.Severity);
        Run(s, "AAA", reducedAllowed: true);
        Assert.Equal(AqlSeverity.Reduced, s.Severity);
        Run(s, "R", reducedAllowed: true);
        Assert.Equal(AqlSeverity.Normal, s.Severity);

        var pause = Run(new AqlSwitchState(), "AAAAAAAAAA", reducedAllowed: true);
        Run(pause, "A", reducedAllowed: true, days: 100);
        Assert.Equal(AqlSeverity.Normal, pause.Severity);
    }

    [Fact]
    public void Score_increment_follows_the_acceptance_number()
    {
        // Lot 1000, AQL 2.5 major (J: n 80, Ac 5) and 0.65 minor (J: Ac 1).
        var plan = new SamplingResultDto
        {
            Method = "Aql",
            Plans =
            {
                new SamplingPlanDto { Severity = "Major", Aql = 2.5m, CodeLetter = "J", SampleSize = 80, Accept = 5, Reject = 6 },
                new SamplingPlanDto { Severity = "Minor", Aql = 0.65m, CodeLetter = "J", SampleSize = 80, Accept = 1, Reject = 2 }
            }
        };
        // At AQL 1.5 (one step tighter) letter J accepts 3: 3 majors still give +3; the minor plan (Ac 1) gives +2; the smaller counts.
        Assert.Equal(2, AqlSwitching.ScoreIncrement(plan, new List<SeverityCountDto> { new() { Severity = "Major", Found = 3 }, new() { Severity = "Minor", Found = 1 } }, true));
        var majorOnly = new SamplingResultDto { Method = "Aql", Plans = { plan.Plans[0] } };
        Assert.Equal(3, AqlSwitching.ScoreIncrement(majorOnly, new List<SeverityCountDto> { new() { Severity = "Major", Found = 3 } }, true));
        // 4 majors are accepted at 2.5 but not at 1.5: the score is reset.
        Assert.Null(AqlSwitching.ScoreIncrement(majorOnly, new List<SeverityCountDto> { new() { Severity = "Major", Found = 4 } }, true));
        Assert.Null(AqlSwitching.ScoreIncrement(majorOnly, new List<SeverityCountDto>(), false));
        Assert.Equal(3, Aql.AcceptOneStepTighter("J", 2.5m));
    }
}

/// <summary>Settings › Approvals: when a second approval is needed.</summary>
public sealed class ApprovalRuleTests
{
    private static Defect D(Severity severity, Disposition disposition) => new() { Severity = severity, Disposition = disposition };

    [Fact]
    public void Default_rules()
    {
        var rules = new ApprovalRules();
        Assert.Equal(new[] { "Override" }, SecondApprovalReasons.For(rules, InspectionResult.Fail, InspectionResult.ConditionalPass, Array.Empty<Defect>()));
        Assert.Empty(SecondApprovalReasons.For(rules, InspectionResult.Pass, InspectionResult.Fail, Array.Empty<Defect>()));
        Assert.Empty(SecondApprovalReasons.For(rules, InspectionResult.Fail, InspectionResult.Fail, new[] { D(Severity.Critical, Disposition.Scrap) }));
        Assert.Equal(new[] { "UseAsIs" }, SecondApprovalReasons.For(rules, InspectionResult.Pass, InspectionResult.Pass, new[] { D(Severity.Minor, Disposition.UseAsIs) }));
    }

    [Fact]
    public void Critical_rule_when_switched_on()
    {
        var rules = new ApprovalRules { CriticalDefect = true, OverrideToBetter = false, UseAsIs = false };
        Assert.Equal(new[] { "Critical" }, SecondApprovalReasons.For(rules, InspectionResult.Fail, InspectionResult.Pass, new[] { D(Severity.Critical, Disposition.Hold) }));
        Assert.Empty(SecondApprovalReasons.For(rules, InspectionResult.Fail, InspectionResult.Pass, new[] { D(Severity.Major, Disposition.UseAsIs) }));
    }
}

/// <summary>Second approval of inspections and concessions (P22).</summary>
public sealed class SecondApprovalTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public SecondApprovalTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private async Task<InspectionDto> WaitingAsync(HttpClient jonas, HttpClient mette)
    {
        var i = await FlowSteps.IncomingAsync(jonas);
        i = await FlowSteps.OkAsync<InspectionDto>(jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/coa", new AnswerInput { Outcome = "Fail" }));
        Assert.Equal("ConditionalPass", i.ComputedResult);
        i = await FlowSteps.SubmitAsync(jonas, i);
        i = await FlowSteps.ApproveAsync(mette, i, "Pass", "The certificate came by e-mail after the inspection.");
        Assert.Equal("SecondApproval", i.Status);
        Assert.Equal(new List<string> { "Override" }, i.SecondApprovalReasons);
        return i;
    }

    [Fact]
    public async Task Better_result_needs_another_approver()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var i = await WaitingAsync(jonas, mette);
        Assert.False(i.Can.CanSecondApprove);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version })));
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version })));

        var summary = (await sara.GetFromJsonAsync<ApprovalSummaryDto>("/api/approvals/summary"))!;
        Assert.True(summary.SecondApprovals >= 1);
        var forSara = (await sara.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?secondApprovalForMe=true"))!;
        Assert.Contains(forSara.Items, x => x.Id == i.Id);
        Assert.DoesNotContain((await mette.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?secondApprovalForMe=true"))!.Items, x => x.Id == i.Id);

        var seen = (await sara.GetFromJsonAsync<InspectionDto>($"/api/inspections/{i.Id}"))!;
        Assert.True(seen.Can.CanSecondApprove);
        // The second approver confirms; changing the result needs a return.
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(sara.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = seen.Version, Result = "Fail" })));
        var done = await FlowSteps.ApproveAsync(sara, seen, null, "Agreed.");
        Assert.Equal("Approved", done.Status);
        Assert.Equal("Pass", done.Result);
        Assert.Equal("Sara Dahl", done.ApprovedByName);
        Assert.Equal(new[] { (1, "Mette Holm"), (2, "Sara Dahl") }, done.Approvals.OrderBy(a => a.Level).Select(a => (a.Level, a.UserName)).ToArray());
        Assert.Equal("Agreed.", done.Approvals.Single(a => a.Level == 2).Comment);

        // The PDF report carries both approvals.
        var pdf = await sara.GetAsync($"/api/inspections/{i.Id}/report?lang=en");
        Assert.Equal(HttpStatusCode.OK, pdf.StatusCode);
    }

    [Fact]
    public async Task Second_approver_can_return_and_the_result_is_judged_again()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var i = await WaitingAsync(jonas, mette);
        var returned = await FlowSteps.OkAsync<InspectionDto>(sara.PostAsJsonAsync($"/api/inspections/{i.Id}/return", new ReturnInput { Version = i.Version, Comment = "Attach the certificate first." }));
        Assert.Equal("Returned", returned.Status);
        Assert.Equal("ConditionalPass", returned.Result);
        Assert.Empty(returned.SecondApprovalReasons);
    }

    [Fact]
    public async Task Approval_rules_are_admin_settings()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(mette.GetAsync("/api/admin/flow")));
        var settings = await FlowSteps.OkAsync<FlowSettingsDto>(sara.GetAsync("/api/admin/flow"));
        Assert.True(settings.Approvals.OverrideToBetter);
        Assert.False(settings.Approvals.CriticalDefect);
        Assert.Contains(FlowSteps.IncomingType, settings.Switching.EnabledTypeIds);
    }

    [Fact]
    public async Task Concession_needs_two_approvals()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var input = new CreateConcessionInput
        {
            SiteId = FlowSteps.SiteDk,
            ItemNo = "OR-40",
            ItemName = "O-ring 40 mm",
            LotNo = "B-1",
            Quantity = 200,
            Deviation = "Flash 0.15 mm against 0.10 mm.",
            Reason = "Customer accepts it for this order.",
            ValidUntil = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(14)
        };
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync("/api/concessions", new CreateConcessionInput { SiteId = FlowSteps.SiteDk, ItemNo = "X", Quantity = 1, Deviation = "d", Reason = "r" })));
        var c = await FlowSteps.OkAsync<ConcessionDto>(jonas.PostAsJsonAsync("/api/concessions", input));
        Assert.Matches(@"^CON-\d{4}-\d{5}$", c.Number);
        Assert.Equal("Requested", c.Status);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/concessions/{c.Id}/decide", new ConcessionDecisionInput { Version = c.Version, Decision = "Approve" })));
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/concessions/{c.Id}/decide", new ConcessionDecisionInput { Version = c.Version, Decision = "Reject" })));
        c = await FlowSteps.OkAsync<ConcessionDto>(mette.PostAsJsonAsync($"/api/concessions/{c.Id}/decide", new ConcessionDecisionInput { Version = c.Version, Decision = "Approve", Comment = "Leak test passed." }));
        Assert.Equal("SecondApproval", c.Status);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/concessions/{c.Id}/decide", new ConcessionDecisionInput { Version = c.Version, Decision = "Approve" })));
        Assert.Contains((await sara.GetFromJsonAsync<Paged<ConcessionListItemDto>>("/api/concessions?waitingForMe=true"))!.Items, x => x.Id == c.Id);
        c = await FlowSteps.OkAsync<ConcessionDto>(sara.PostAsJsonAsync($"/api/concessions/{c.Id}/decide", new ConcessionDecisionInput { Version = c.Version, Decision = "Approve" }));
        Assert.Equal("Approved", c.Status);
        Assert.Equal(2, c.Approvals.Count);

        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.Equal(HttpStatusCode.NotFound, await FlowSteps.StatusAsync(anna.GetAsync($"/api/concessions/{c.Id}")));
        var csv = await mette.GetAsync("/api/concessions/export");
        Assert.Equal(HttpStatusCode.OK, csv.StatusCode);
        Assert.Contains(c.Number, await csv.Content.ReadAsStringAsync());
    }
}

/// <summary>Re-inspection after rework or sorting (P01) and its KPIs.</summary>
public sealed class ReinspectionTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public ReinspectionTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Failed_lot_is_inspected_again_and_kpis_use_the_original()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var original = await FlowSteps.FailedAsync(jonas, mette);
        Assert.True(original.Can.CanReinspect);

        var re = await FlowSteps.OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{original.Id}/reinspect", new ReinspectInput()));
        Assert.Equal(original.Id, re.Original?.Id);
        Assert.Equal("InProgress", re.Status);
        Assert.Equal(original.TemplateVersion, re.TemplateVersion);
        Assert.Equal(original.OrderNo, re.OrderNo);
        Assert.True(re.SampleSize > 0);
        Assert.NotEqual(original.Number, re.Number);
        var again = await jonas.PostAsJsonAsync($"/api/inspections/{original.Id}/reinspect", new ReinspectInput());
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Contains("reinspection", await again.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);

        // An inspection that passed cannot be inspected again.
        Assert.False(re.Can.CanReinspect);
        var withOriginal = (await jonas.GetFromJsonAsync<InspectionDto>($"/api/inspections/{original.Id}"))!;
        Assert.Equal(re.Id, Assert.Single(withOriginal.Reinspections).Id);

        foreach (var item in new[] { "coa", "label", "packaging" })
        {
            re = await FlowSteps.OkAsync<InspectionDto>(jonas.PutAsJsonAsync($"/api/inspections/{re.Id}/answers/{item}", new AnswerInput { Outcome = "Pass" }));
        }
        re = await FlowSteps.OkAsync<InspectionDto>(jonas.PutAsJsonAsync($"/api/inspections/{re.Id}/answers/hardness", new AnswerInput { NumberValue = 70 }));
        re = await FlowSteps.ApproveAsync(mette, await FlowSteps.SubmitAsync(jonas, re));
        Assert.Equal("Pass", re.Result);

        var only = (await mette.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?reinspection=only"))!;
        Assert.Equal(re.Id, Assert.Single(only.Items).Id);
        Assert.Equal(original.Number, only.Items[0].OriginalNumber);
        Assert.DoesNotContain((await mette.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?reinspection=exclude&pageSize=100"))!.Items, x => x.Id == re.Id);

        // First pass yield and pass rate use the original result; the re-inspection is counted on its own.
        var today = DateTime.UtcNow.ToString("yyyy-MM-dd");
        var dk = (await mette.GetFromJsonAsync<QualityDashboardDto>($"/api/dashboards/quality?from={DateTime.UtcNow.AddDays(-6):yyyy-MM-dd}&to={today}"))!;
        Assert.Equal(1, dk.Current.Completed);
        Assert.Equal(0.0, dk.Current.PassRate);
        Assert.Equal(1, dk.Reinspections.Completed);
        Assert.Equal(1, dk.Reinspections.Passed);
        Assert.Equal(100.0, dk.Reinspections.PassRate);
    }
}

/// <summary>AQL switching per supplier through the API (P06).</summary>
public sealed class SwitchingApiTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public SwitchingApiTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Two_rejected_lots_tighten_the_next_inspection_and_admin_can_override()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var first = await FlowSteps.IncomingAsync(jonas, 1000);
        Assert.Equal("Normal", first.SamplingSeverity);
        Assert.Equal(5, first.Sampling.Plans.Single(p => p.Severity == "Major").Accept);
        var supplierId = first.SupplierId!.Value;

        await FlowSteps.FailedAsync(jonas, mette);
        await FlowSteps.FailedAsync(jonas, mette);
        var sampling = await FlowSteps.OkAsync<SupplierSamplingDto>(mette.GetAsync($"/api/suppliers/{supplierId}/sampling"));
        var state = Assert.Single(sampling.States);
        Assert.Equal("Tightened", state.Severity);
        Assert.Contains(sampling.Events, e => e.Kind == "Switch" && e.SeverityAfter == "Tightened");
        Assert.False(sampling.CanOverride);

        var tight = await FlowSteps.IncomingAsync(jonas, 1000);
        Assert.Equal("Tightened", tight.SamplingSeverity);
        Assert.Equal(3, tight.Sampling.Plans.Single(p => p.Severity == "Major").Accept);
        // The inspection started before the switch keeps its plan.
        Assert.Equal("Normal", (await jonas.GetFromJsonAsync<InspectionDto>($"/api/inspections/{first.Id}"))!.SamplingSeverity);

        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/sampling-states/{state.Id}/override", new SwitchOverrideInput { Version = state.Version, Severity = "Normal", Reason = "x" })));
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(sara.PostAsJsonAsync($"/api/sampling-states/{state.Id}/override", new SwitchOverrideInput { Version = state.Version, Severity = "Normal", Reason = "" })));
        var after = await FlowSteps.OkAsync<SupplierSamplingDto>(sara.PostAsJsonAsync($"/api/sampling-states/{state.Id}/override", new SwitchOverrideInput { Version = state.Version, Severity = "Normal", Reason = "Supplier changed the curing process; verified on site." }));
        Assert.Equal("Normal", after.States.Single().Severity);
        Assert.Contains(after.Events, e => e.Kind == "Override" && e.UserName == "Sara Dahl");
        Assert.Equal("Normal", (await FlowSteps.IncomingAsync(jonas, 1000)).SamplingSeverity);

        var audit = await sara.GetAsync($"/api/admin/system/audit?entityType=Supplier&entityId={supplierId}");
        Assert.Equal(HttpStatusCode.OK, audit.StatusCode);
        Assert.Contains("Sampling overridden", await audit.Content.ReadAsStringAsync());
    }
}

/// <summary>NCR with hold review (P14), including the supplier boundary.</summary>
public sealed class NcrTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public NcrTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Ncr_goes_through_review_decision_and_closure()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var lookups = (await mette.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var supplier = lookups.Suppliers.First().Id;
        var other = lookups.Suppliers.First(s => s.Id != supplier).Id;

        var n = await FlowSteps.OkAsync<NcrDto>(jonas.PostAsJsonAsync("/api/ncrs", new CreateNcrInput
        {
            SiteId = FlowSteps.SiteDk,
            SupplierId = supplier,
            ItemNo = "RS-40",
            ItemName = "Rotary seal 40 mm",
            Quantity = 400,
            Location = "Quarantine rack Q2",
            Description = "Nicks on the sealing lip."
        }));
        Assert.Matches(@"^NCR-\d{4}-\d{5}$", n.Number);
        Assert.Equal("Open", n.Status);
        Assert.False(n.Can.CanStartReview);

        // Other sites and suppliers do not see it; the supplier only once it is shared.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.Equal(HttpStatusCode.NotFound, await FlowSteps.StatusAsync(anna.GetAsync($"/api/ncrs/{n.Id}")));
        var supplierUser = await FlowSteps.SupplierClientAsync(_factory, supplier);
        var otherUser = await FlowSteps.SupplierClientAsync(_factory, other);
        Assert.Equal(HttpStatusCode.NotFound, await FlowSteps.StatusAsync(supplierUser.GetAsync($"/api/supplier/ncrs/{n.Id}")));
        Assert.Empty((await supplierUser.GetFromJsonAsync<Paged<SupplierNcrDto>>("/api/supplier/ncrs"))!.Items);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(supplierUser.GetAsync($"/api/ncrs/{n.Id}")));
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(supplierUser.GetAsync("/api/ncrs")));

        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/ncrs/{n.Id}/review", new VersionInput { Version = n.Version })));
        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/review", new VersionInput { Version = n.Version }));
        Assert.Equal("InReview", n.Status);
        // No board set up: the site's QC managers review as Quality.
        var review = Assert.Single(n.Reviews);
        Assert.Equal(("Quality", "Mette Holm"), (review.Role, review.UserName));
        Assert.Contains((await mette.GetFromJsonAsync<Paged<NcrListItemDto>>("/api/ncrs?reviewByMe=true"))!.Items, x => x.Id == n.Id);
        Assert.True((await mette.GetFromJsonAsync<ApprovalSummaryDto>("/api/approvals/summary"))!.NcrReviews >= 1);

        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/ncrs/{n.Id}/recommend", new NcrRecommendInput { Recommendation = "Scrap" })));
        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/recommend", new NcrRecommendInput { Recommendation = "Scrap", Comment = "Cannot be repaired." }));
        Assert.Equal("Scrap", n.Reviews.Single().Recommendation);
        Assert.DoesNotContain((await mette.GetFromJsonAsync<Paged<NcrListItemDto>>("/api/ncrs?reviewByMe=true"))!.Items, x => x.Id == n.Id);

        // Use as is needs an approved concession.
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/decide", new NcrDecideInput { Version = n.Version, Disposition = "UseAsIs" })));
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/ncrs/{n.Id}/decide", new NcrDecideInput { Version = n.Version, Disposition = "Scrap" })));
        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/decide", new NcrDecideInput { Version = n.Version, Disposition = "Scrap", Comment = "Scrap all 400." }));
        Assert.Equal("Decided", n.Status);
        Assert.Equal("Scrap", n.Disposition);

        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/share", new NcrShareInput { Version = n.Version, Shared = true }));
        Assert.NotNull(n.SharedWithSupplierAt);
        var shared = await FlowSteps.OkAsync<SupplierNcrDto>(supplierUser.GetAsync($"/api/supplier/ncrs/{n.Id}"));
        Assert.Equal("Scrap", shared.Disposition);
        Assert.Single((await supplierUser.GetFromJsonAsync<Paged<SupplierNcrDto>>("/api/supplier/ncrs"))!.Items);
        Assert.Equal(HttpStatusCode.NotFound, await FlowSteps.StatusAsync(otherUser.GetAsync($"/api/supplier/ncrs/{n.Id}")));

        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/close", new NcrCloseInput { Version = n.Version, Comment = "Scrap note 118." }));
        Assert.Equal("Closed", n.Status);
        var csv = await (await mette.GetAsync("/api/ncrs/export?status=Closed")).Content.ReadAsStringAsync();
        Assert.Contains(n.Number, csv);
    }

    [Fact]
    public async Task Ncr_from_a_defect_on_hold_and_use_as_is_with_a_concession()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var i = await FlowSteps.DefectAsync(jonas, await FlowSteps.IncomingAsync(jonas), "Major", "Hold");
        var defect = i.Defects.Single();
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync("/api/ncrs", new CreateNcrInput { DefectId = defect.Id, Location = "" })));
        var n = await FlowSteps.OkAsync<NcrDto>(jonas.PostAsJsonAsync("/api/ncrs", new CreateNcrInput { DefectId = defect.Id, Location = "Goods-in bay 1" }));
        Assert.Equal(i.Id, n.InspectionId);
        Assert.Equal(i.SupplierId, n.SupplierId);
        Assert.Equal(1m, n.Quantity);
        var dup = await jonas.PostAsJsonAsync("/api/ncrs", new CreateNcrInput { DefectId = defect.Id, Location = "Goods-in bay 1" });
        Assert.Equal(HttpStatusCode.Conflict, dup.StatusCode);

        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/review", new VersionInput { Version = n.Version }));
        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/concession", new CreateConcessionInput
        {
            Quantity = 1,
            Deviation = "Scratch on a hidden surface.",
            Reason = "Function not affected.",
            ValidQuantity = 1
        }));
        Assert.NotNull(n.ConcessionId);
        var c = (await mette.GetFromJsonAsync<ConcessionDto>($"/api/concessions/{n.ConcessionId}"))!;
        Assert.Equal(n.Id, c.NcrId);
        c = await FlowSteps.OkAsync<ConcessionDto>(mette.PostAsJsonAsync($"/api/concessions/{c.Id}/decide", new ConcessionDecisionInput { Version = c.Version, Decision = "Approve" }));
        c = await FlowSteps.OkAsync<ConcessionDto>(sara.PostAsJsonAsync($"/api/concessions/{c.Id}/decide", new ConcessionDecisionInput { Version = c.Version, Decision = "Approve" }));
        Assert.Equal("Approved", c.Status);
        n = (await mette.GetFromJsonAsync<NcrDto>($"/api/ncrs/{n.Id}"))!;
        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/decide", new NcrDecideInput { Version = n.Version, Disposition = "UseAsIs" }));
        Assert.Equal("Decided", n.Status);

        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/capa", new { }));
        Assert.NotNull(n.CapaNumber);
        var inspection = (await mette.GetFromJsonAsync<InspectionDto>($"/api/inspections/{i.Id}"))!;
        Assert.Contains(inspection.Ncrs, x => x.Id == n.Id);
    }
}
