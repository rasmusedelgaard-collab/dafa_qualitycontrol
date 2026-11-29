using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Dashboards;

/// <summary>One completed inspection as the KPI maths sees it.</summary>
/// <param name="Units">Units inspected: the sample size, or the lot size when there is no sampling.</param>
/// <param name="ApprovedByPerson">A QC manager approved it (false for types without approval).</param>
public sealed record KpiInput(
    InspectionResult Result,
    bool EverReturned,
    DateTime CreatedAt,
    DateTime? SubmittedAt,
    DateTime CompletedAt,
    bool ApprovedByPerson,
    decimal Units,
    decimal DefectQuantity);

/// <summary>
/// The KPI definitions of the quality dashboard as one pure function, mirrored in the web app
/// (src/web/src/lib/kpi.ts) with the same reference cases. See docs/DECISIONS.md, "Dashboards".
/// </summary>
public static class DashboardMath
{
    public static KpiSetDto Compute(IReadOnlyCollection<KpiInput> rows)
    {
        var completed = rows.Count;
        var passed = rows.Count(r => r.Result is InspectionResult.Pass or InspectionResult.ConditionalPass);
        var firstPass = rows.Count(r => r.Result == InspectionResult.Pass && !r.EverReturned);
        var measured = rows.Where(r => r.Units > 0).ToList();
        var units = measured.Sum(r => r.Units);
        var defects = measured.Sum(r => r.DefectQuantity);
        var leadTimes = rows.Select(r => Hours(r.CreatedAt, r.CompletedAt)).ToList();
        var waits = rows.Where(r => r.ApprovedByPerson && r.SubmittedAt.HasValue).Select(r => Hours(r.SubmittedAt!.Value, r.CompletedAt)).ToList();
        return new KpiSetDto
        {
            Completed = completed,
            Passed = passed,
            FirstPass = firstPass,
            UnitsInspected = units,
            DefectQuantity = defects,
            PassRate = Percent(passed, completed),
            FirstPassYield = Percent(firstPass, completed),
            DefectsPer100 = units > 0 ? Round((double)defects / (double)units * 100, 2) : null,
            AvgLeadTimeHours = leadTimes.Count > 0 ? Round(leadTimes.Average(), 1) : null,
            AvgApprovalWaitHours = waits.Count > 0 ? Round(waits.Average(), 1) : null
        };
    }

    /// <summary>part ÷ whole as a percentage with one decimal; null when whole is 0.</summary>
    public static double? Percent(double part, double whole) => whole > 0 ? Round(part / whole * 100, 1) : null;

    public static double Round(double value, int digits) => Math.Round(value, digits, MidpointRounding.AwayFromZero);

    private static double Hours(DateTime from, DateTime to) => Math.Max(0, (to - from).TotalHours);
}
