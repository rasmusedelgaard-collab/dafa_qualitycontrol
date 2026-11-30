namespace Dafa.Quality.Core.Dtos;

/// <summary>Filters of the quality dashboard. Dates are whole UTC days, both inclusive.</summary>
public sealed class DashboardQuery
{
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public Guid? SiteId { get; set; }
    public Guid? InspectionTypeId { get; set; }
    /// <summary>The inspection's product type.</summary>
    public Guid? ProductTypeId { get; set; }
    /// <summary>
    /// Inspection figures: the inspection's supplier. Defect figures (Pareto, severity, cost of poor
    /// quality): the supplier the defect is attributed to. CAPAs: the CAPA's supplier.
    /// </summary>
    public Guid? SupplierId { get; set; }
    /// <summary>
    /// Round 3, batch B: the customer (customer list id). Complaints: the complaint's customer.
    /// Inspections: the order's customer (same site and name); CAPAs through their inspection;
    /// NCRs through a complaint linked to them.
    /// </summary>
    public Guid? CustomerId { get; set; }
    /// <summary>Round 3, batch B: the exact item number of the inspection, complaint or NCR.</summary>
    public string? ItemNo { get; set; }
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
    /// <summary>Release 4 (P13): scores of the completed inspections whose checklist scores.</summary>
    public ScoreKpiDto Score { get; set; } = new();
    /// <summary>Open inspections now (not limited to the period).</summary>
    public OpenWorkloadDto Open { get; set; } = new();
    public List<TrendPointDto> Trend { get; set; } = new();
    public List<ParetoRowDto> Pareto { get; set; } = new();
    public List<SeverityRowDto> Severity { get; set; } = new();
    public ResultSplitDto Results { get; set; } = new();
    public List<SiteKpiDto> Sites { get; set; } = new();
    public List<InspectorWorkloadDto> Inspectors { get; set; } = new();
    public CapaStatsDto Capas { get; set; } = new();
    /// <summary>Release 4 (P01): re-inspections completed in the period (not in the first-time KPIs).</summary>
    public ReinspectionStatsDto Reinspections { get; set; } = new();
}

public sealed class ReinspectionStatsDto
{
    public int Completed { get; set; }
    /// <summary>Pass or Conditional pass.</summary>
    public int Passed { get; set; }
    public double? PassRate { get; set; }
}

/// <summary>Mean score (percent, one decimal) of the scored inspections in the period and the one before.</summary>
public sealed class ScoreKpiDto
{
    public int Scored { get; set; }
    public double? Average { get; set; }
    public int PreviousScored { get; set; }
    public double? PreviousAverage { get; set; }
}

/// <summary>CAPA counts now (open, overdue, in verification) and closures in the period.</summary>
public sealed class CapaStatsDto
{
    /// <summary>Not closed (open, in progress or in verification).</summary>
    public int Open { get; set; }
    /// <summary>Not closed and the due date has passed.</summary>
    public int Overdue { get; set; }
    public int Verification { get; set; }
    public int ClosedInPeriod { get; set; }
    /// <summary>Mean days from raised to closed, over the CAPAs closed in the period.</summary>
    public double? AvgDaysToClose { get; set; }
}

// ----- Cost of poor quality (T18) -----

/// <summary>
/// Cost of poor quality of a set of defects, in the dashboard currency (the site currency when one
/// site is chosen, else DKK). Labour = hours × the rate fixed on the defect; material = the rest.
/// </summary>
public sealed class CopqSetDto
{
    /// <summary>Number of defect records.</summary>
    public int Defects { get; set; }
    public decimal Quantity { get; set; }
    public decimal Hours { get; set; }
    public decimal Labour { get; set; }
    public decimal Material { get; set; }
    public decimal Total { get; set; }
}

public sealed class CopqRowDto
{
    /// <summary>Site, category, defect type, supplier or product type; null for "none" and "other".</summary>
    public Guid? Id { get; set; }
    /// <summary>Site code, defect type code, supplier number, product type code or disposition.</summary>
    public string? Code { get; set; }
    public TextDto? Name { get; set; }
    /// <summary>The rows after the top 10, summed.</summary>
    public bool IsOther { get; set; }
    public CopqSetDto Copq { get; set; } = new();
    /// <summary>Share of the total by the list's measure (cost, or quantity for TypesByQuantity).</summary>
    public double Percent { get; set; }
    public double CumulativePercent { get; set; }
}

public sealed class CopqPointDto
{
    /// <summary>yyyy-MM (UTC).</summary>
    public string Month { get; set; } = "";
    public CopqSetDto Copq { get; set; } = new();
}

public sealed class CopqDashboardDto
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public DateOnly PreviousFrom { get; set; }
    public DateOnly PreviousTo { get; set; }
    /// <summary>Currency of every amount: the site's when one site is chosen, else DKK.</summary>
    public string Currency { get; set; } = "DKK";
    public CopqSetDto Current { get; set; } = new();
    public CopqSetDto Previous { get; set; } = new();
    /// <summary>Inspections completed in the period (same filters).</summary>
    public int Inspections { get; set; }
    public double? CostPerInspection { get; set; }
    public double? PreviousCostPerInspection { get; set; }
    public List<CopqPointDto> Trend { get; set; } = new();
    public List<CopqRowDto> Sites { get; set; } = new();
    public List<CopqRowDto> Categories { get; set; } = new();
    /// <summary>Defect types ranked by cost (top 10 + other).</summary>
    public List<CopqRowDto> TypesByCost { get; set; } = new();
    /// <summary>Defect types ranked by quantity (top 10 + other).</summary>
    public List<CopqRowDto> TypesByQuantity { get; set; } = new();
    public List<CopqRowDto> Dispositions { get; set; } = new();
    /// <summary>By the supplier the defect is attributed to (top 10 + other; Id null = no supplier).</summary>
    public List<CopqRowDto> Suppliers { get; set; } = new();
    public List<CopqRowDto> ProductTypes { get; set; } = new();
}

// ----- Supplier scorecard (T18) -----

public sealed class SupplierScoreDto
{
    public Guid SupplierId { get; set; }
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>The supplier's completed inspections.</summary>
    public KpiSetDto Kpis { get; set; } = new();
    /// <summary>Defects attributed to the supplier (records), by severity.</summary>
    public int Critical { get; set; }
    public int Major { get; set; }
    public int Minor { get; set; }
    public decimal DefectQuantity { get; set; }
    /// <summary>Cost of poor quality of those defects, in the scorecard currency.</summary>
    public decimal Copq { get; set; }
    public int OpenCapas { get; set; }
    public int OverdueCapas { get; set; }
    /// <summary>Round 3, batch B: NCRs raised in the period against the supplier.</summary>
    public int Ncrs { get; set; }
    /// <summary>Round 3, batch B: complaints received in the period whose cause is attributed to the supplier.</summary>
    public int Complaints { get; set; }
    /// <summary>0–100; null without completed inspections (formula in docs/DECISIONS.md).</summary>
    public double? Score { get; set; }
    /// <summary>A, B, C or D; null without a score.</summary>
    public string? Rating { get; set; }
    /// <summary>Release 4 (P15): the supplier's self-inspections reviewed in the period, shown apart from the score; null when none.</summary>
    public SelfInspectionScoreDto? SelfInspections { get; set; }
}

public sealed class SupplierScorecardDto
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public string Currency { get; set; } = "DKK";
    public List<SupplierScoreDto> Suppliers { get; set; } = new();
}

public sealed class SupplierTrendPointDto
{
    /// <summary>yyyy-MM (UTC).</summary>
    public string Month { get; set; } = "";
    public KpiSetDto Kpis { get; set; } = new();
    public decimal DefectQuantity { get; set; }
    public decimal Copq { get; set; }
}

public sealed class SupplierDetailDto
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public DateOnly PreviousFrom { get; set; }
    public DateOnly PreviousTo { get; set; }
    public string Currency { get; set; } = "DKK";
    public SupplierScoreDto Current { get; set; } = new();
    public KpiSetDto Previous { get; set; } = new();
    public decimal PreviousCopq { get; set; }
    public List<SupplierTrendPointDto> Trend { get; set; } = new();
    /// <summary>The supplier's defects by type (by quantity, top 10 + other).</summary>
    public List<ParetoRowDto> TopDefects { get; set; } = new();
}

// ----- Complaints and NCRs (round 3, batch B) -----

/// <summary>Counts of a register for the period, the period before and now.</summary>
public sealed class RecordKpisDto
{
    /// <summary>Complaints received / NCRs raised in the period.</summary>
    public int Opened { get; set; }
    public int PreviousOpened { get; set; }
    /// <summary>Closed in the period.</summary>
    public int Closed { get; set; }
    public int PreviousClosed { get; set; }
    /// <summary>Not closed now.</summary>
    public int Open { get; set; }
    /// <summary>Complaints: not answered and past the response date. NCRs: open for more than 30 days.</summary>
    public int Overdue { get; set; }
    /// <summary>Mean days from receipt (complaint) or raising (NCR) to closing, for those closed in the period.</summary>
    public double? AvgDaysToClose { get; set; }
    /// <summary>Complaints only: of those answered in the period, the share that was justified (percent).</summary>
    public double? JustifiedRate { get; set; }
}

/// <summary>Open records now with one status, by age (days since receipt or raising).</summary>
public sealed class RecordAgeRowDto
{
    public string Status { get; set; } = "";
    /// <summary>0–30 days.</summary>
    public int Days0To30 { get; set; }
    /// <summary>31–90 days.</summary>
    public int Days31To90 { get; set; }
    /// <summary>More than 90 days.</summary>
    public int Over90 { get; set; }
    public int Total { get; set; }
}

/// <summary>Records of the period by customer, supplier, defect category or defect type.</summary>
public sealed class RecordGroupDto
{
    /// <summary>Customer, supplier, category or defect type; null for "none", "not linked" and "other".</summary>
    public Guid? Id { get; set; }
    /// <summary>Customer number, supplier number or defect type code.</summary>
    public string? Code { get; set; }
    /// <summary>Customer or supplier name (or the typed name of a customer that is not linked).</summary>
    public string? Name { get; set; }
    /// <summary>Category or defect type name in each language.</summary>
    public TextDto? Text { get; set; }
    /// <summary>The rows after the top 10, summed.</summary>
    public bool IsOther { get; set; }
    public int Count { get; set; }
    /// <summary>Of those, not closed now.</summary>
    public int Open { get; set; }
}

public sealed class RecordMonthDto
{
    /// <summary>yyyy-MM (UTC).</summary>
    public string Month { get; set; } = "";
    public int Opened { get; set; }
    public int Closed { get; set; }
}

public sealed class ComplaintAnalyticsDto
{
    public RecordKpisDto Kpis { get; set; } = new();
    public List<RecordAgeRowDto> OpenByStatus { get; set; } = new();
    public List<RecordGroupDto> ByCustomer { get; set; } = new();
    public List<RecordGroupDto> BySupplier { get; set; } = new();
    public List<RecordGroupDto> ByCategory { get; set; } = new();
    public List<RecordMonthDto> Trend { get; set; } = new();
}

public sealed class NcrAnalyticsDto
{
    public RecordKpisDto Kpis { get; set; } = new();
    public List<RecordAgeRowDto> OpenByStatus { get; set; } = new();
    public List<RecordGroupDto> BySupplier { get; set; } = new();
    public List<RecordGroupDto> ByDefectType { get; set; } = new();
    public List<RecordMonthDto> Trend { get; set; } = new();
}

/// <summary>
/// Round 3, batch B: customer complaints and NCRs on the dashboards. Same filters as the quality
/// dashboard; the inspection type filter applies to NCRs raised from an inspection only.
/// </summary>
public sealed class RecordsDashboardDto
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public DateOnly PreviousFrom { get; set; }
    public DateOnly PreviousTo { get; set; }
    public ComplaintAnalyticsDto Complaints { get; set; } = new();
    public NcrAnalyticsDto Ncrs { get; set; } = new();
}

/// <summary>Round 3, batch B: a choice of the item filter (the active items of the item master).</summary>
public sealed class DashboardItemDto
{
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
}
