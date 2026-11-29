namespace Dafa.Quality.Core.Dtos;

/// <summary>Filters of the quality dashboard. Dates are whole UTC days, both inclusive.</summary>
public sealed class DashboardQuery
{
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public Guid? SiteId { get; set; }
    public Guid? InspectionTypeId { get; set; }
}

/// <summary>
/// Headline KPIs of a set of completed inspections (definitions in docs/DECISIONS.md, "Dashboards").
/// Rates are percentages with one decimal; null when there is nothing to divide by.
/// </summary>
public sealed class KpiSetDto
{
    /// <summary>Inspections completed (approved, or submitted for a type without approval).</summary>
    public int Completed { get; set; }
    /// <summary>Completed with final result Pass or Conditional pass.</summary>
    public int Passed { get; set; }
    /// <summary>Completed with final result Pass and never returned.</summary>
    public int FirstPass { get; set; }
    /// <summary>Sample size (lot size without sampling) of the completed inspections that have one.</summary>
    public decimal UnitsInspected { get; set; }
    /// <summary>Defect quantity logged on those inspections.</summary>
    public decimal DefectQuantity { get; set; }
    public double? PassRate { get; set; }
    public double? FirstPassYield { get; set; }
    public double? DefectsPer100 { get; set; }
    /// <summary>Mean hours from start to completion.</summary>
    public double? AvgLeadTimeHours { get; set; }
    /// <summary>Mean hours from the (last) submission to approval, for inspections a QC manager approved.</summary>
    public double? AvgApprovalWaitHours { get; set; }
}

public sealed class OpenWorkloadDto
{
    /// <summary>Draft or in progress.</summary>
    public int InProgress { get; set; }
    public int WaitingApproval { get; set; }
    public int Returned { get; set; }
    public int Total { get; set; }
}

public sealed class TrendPointDto
{
    /// <summary>yyyy-MM (UTC).</summary>
    public string Month { get; set; } = "";
    public KpiSetDto Kpis { get; set; } = new();
}

public sealed class ParetoRowDto
{
    /// <summary>Null for defects without a catalogue type, and for the "other" row.</summary>
    public Guid? DefectTypeId { get; set; }
    public string? Code { get; set; }
    public TextDto? Name { get; set; }
    /// <summary>The types after the top 10, summed.</summary>
    public bool IsOther { get; set; }
    public int Count { get; set; }
    public decimal Quantity { get; set; }
    public double Percent { get; set; }
    public double CumulativePercent { get; set; }
}

public sealed class SeverityRowDto
{
    public string Severity { get; set; } = "";
    public int Count { get; set; }
    public decimal Quantity { get; set; }
}

public sealed class ResultSplitDto
{
    public int Pass { get; set; }
    public int ConditionalPass { get; set; }
    public int Fail { get; set; }
}

public sealed class SiteKpiDto
{
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string SiteName { get; set; } = "";
    public KpiSetDto Kpis { get; set; } = new();
    public OpenWorkloadDto Open { get; set; } = new();
}

public sealed class InspectorWorkloadDto
{
    public Guid UserId { get; set; }
    public string Name { get; set; } = "";
    public int InProgress { get; set; }
    public int WaitingApproval { get; set; }
    public int Returned { get; set; }
    public int Completed { get; set; }
}

public sealed class QualityDashboardDto
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public DateOnly PreviousFrom { get; set; }
    public DateOnly PreviousTo { get; set; }
    public KpiSetDto Current { get; set; } = new();
    public KpiSetDto Previous { get; set; } = new();
    /// <summary>Open inspections now (not limited to the period).</summary>
    public OpenWorkloadDto Open { get; set; } = new();
    public List<TrendPointDto> Trend { get; set; } = new();
    public List<ParetoRowDto> Pareto { get; set; } = new();
    public List<SeverityRowDto> Severity { get; set; } = new();
    public ResultSplitDto Results { get; set; } = new();
    public List<SiteKpiDto> Sites { get; set; } = new();
    public List<InspectorWorkloadDto> Inspectors { get; set; } = new();
}
