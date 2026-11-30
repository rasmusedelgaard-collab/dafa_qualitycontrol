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

/// <summary>The cost of one defect as the cost of poor quality maths sees it.</summary>
/// <param name="HourlyRate">Site rate fixed on the defect when it was logged (site currency).</param>
/// <param name="CostTotal">Hours × rate + materials in the site currency.</param>
/// <param name="CostDkk">The same in DKK (FX at the time of saving).</param>
public sealed record CopqInput(decimal Quantity, decimal? Hours, decimal HourlyRate, decimal CostTotal, decimal CostDkk);

/// <summary>One CAPA as the dashboard's CAPA counts see it.</summary>
public sealed record CapaInput(CapaStatus Status, DateOnly DueDate, DateTime CreatedAt, DateTime? ClosedAt);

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

    /// <summary>Score points taken off per critical defect and per overdue CAPA.</summary>
    public const double CriticalPenalty = 5;
    public const double OverdueCapaPenalty = 5;

    /// <summary>
    /// Labour and material part of a defect's cost. Labour = hours × the defect's rate (at most the
    /// total), material = the rest. In DKK the total is split in the same proportion.
    /// </summary>
    public static (decimal Labour, decimal Material) Split(CopqInput d, bool local)
    {
        var labour = Math.Max(0, Math.Min(d.CostTotal, Money((d.Hours ?? 0) * d.HourlyRate)));
        if (local)
        {
            return (labour, d.CostTotal - labour);
        }
        if (d.CostTotal <= 0)
        {
            return (0, d.CostDkk);
        }
        var labourDkk = Money(d.CostDkk * labour / d.CostTotal);
        return (labourDkk, d.CostDkk - labourDkk);
    }

    /// <summary>Cost of poor quality of a set of defects, in the site currency (local) or DKK.</summary>
    public static CopqSetDto Copq(IReadOnlyCollection<CopqInput> rows, bool local)
    {
        decimal labour = 0, material = 0;
        foreach (var r in rows)
        {
            var (l, m) = Split(r, local);
            labour += l;
            material += m;
        }
        return new CopqSetDto
        {
            Defects = rows.Count,
            Quantity = rows.Sum(r => r.Quantity),
            Hours = rows.Sum(r => r.Hours ?? 0),
            Labour = Money(labour),
            Material = Money(material),
            Total = Money(labour + material)
        };
    }

    /// <summary>
    /// CAPA counts: not closed, overdue (not closed, due before today), in verification, closed in
    /// [start, end) and the mean days from raised to closed of those (one decimal).
    /// </summary>
    public static CapaStatsDto Capas(IReadOnlyCollection<CapaInput> rows, DateOnly today, DateTime start, DateTime end)
    {
        var closed = rows.Where(r => r.Status == CapaStatus.Closed && r.ClosedAt >= start && r.ClosedAt < end).ToList();
        return new CapaStatsDto
        {
            Open = rows.Count(r => r.Status != CapaStatus.Closed),
            Overdue = rows.Count(r => r.Status != CapaStatus.Closed && r.DueDate < today),
            Verification = rows.Count(r => r.Status == CapaStatus.Verification),
            ClosedInPeriod = closed.Count,
            AvgDaysToClose = closed.Count > 0 ? Round(closed.Average(r => Math.Max(0, (r.ClosedAt!.Value - r.CreatedAt).TotalDays)), 1) : null
        };
    }

    /// <summary>
    /// Supplier score: pass rate − 5 per critical defect − 5 per overdue CAPA, kept within 0–100,
    /// one decimal; null without completed inspections (no pass rate).
    /// </summary>
    public static double? SupplierScore(double? passRate, int criticalDefects, int overdueCapas) =>
        passRate is double p ? Round(Math.Clamp(p - CriticalPenalty * criticalDefects - OverdueCapaPenalty * overdueCapas, 0, 100), 1) : null;

    /// <summary>A from 90, B from 75, C from 60, D below; null without a score.</summary>
    public static string? SupplierRating(double? score) => score switch
    {
        null => null,
        >= 90.0 => "A",
        >= 75.0 => "B",
        >= 60.0 => "C",
        _ => "D"
    };

    /// <summary>Amount with two decimals, half away from zero (as the web app rounds).</summary>
    public static decimal Money(decimal value) => Math.Round(value, 2, MidpointRounding.AwayFromZero);

    /// <summary>part ÷ whole as a percentage with one decimal; null when whole is 0.</summary>
    public static double? Percent(double part, double whole) => whole > 0 ? Round(part / whole * 100, 1) : null;

    public static double Round(double value, int digits) => Math.Round(value, digits, MidpointRounding.AwayFromZero);

    private static double Hours(DateTime from, DateTime to) => Math.Max(0, (to - from).TotalHours);
}
