namespace Dafa.Quality.Core.Dtos;

// Release 4, batch F: re-inspection, AQL switching, second approvals, concessions and NCRs.

// ----- Settings (admins) -----

public sealed class FlowSettingsDto
{
    public SwitchingSettingsDto Switching { get; set; } = new();
    public ApprovalRulesDto Approvals { get; set; } = new();
    public List<NcrBoardDto> Boards { get; set; } = new();
}

public sealed class SwitchingSettingsDto
{
    public List<Guid> EnabledTypeIds { get; set; } = new();
    public List<Guid> ReducedTypeIds { get; set; } = new();
    public int MaxGapDays { get; set; } = 90;
}

public sealed class ApprovalRulesDto
{
    public bool OverrideToBetter { get; set; } = true;
    public bool CriticalDefect { get; set; }
    public bool UseAsIs { get; set; } = true;
    public bool Concession { get; set; } = true;
    /// <summary>Role or Users.</summary>
    public string ApproverMode { get; set; } = "Role";
    /// <summary>QcManager, Management or Admin.</summary>
    public string ApproverRole { get; set; } = "QcManager";
    public List<Guid> ApproverUserIds { get; set; } = new();
}

public sealed class NcrBoardDto
{
    public Guid SiteId { get; set; }
    public List<NcrBoardMemberDto> Members { get; set; } = new();
}

public sealed class NcrBoardMemberDto
{
    /// <summary>Quality, Production or Purchasing.</summary>
    public string Role { get; set; } = "";
    public Guid UserId { get; set; }
}

// ----- Inspections: approvals and re-inspection -----

public sealed class ApprovalDto
{
    /// <summary>1 = first approval, 2 = second approval.</summary>
    public int Level { get; set; }
    /// <summary>Approved, Returned or Rejected.</summary>
    public string Decision { get; set; } = "";
    public string? Result { get; set; }
    public string UserName { get; set; } = "";
    public DateTime At { get; set; }
    public string? Comment { get; set; }
}

/// <summary>An inspection linked to another one (original and re-inspections).</summary>
public sealed class LinkedInspectionDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Status { get; set; } = "";
    public string Result { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
}

/// <summary>An NCR or a concession linked to an inspection (number and status).</summary>
public sealed class LinkedRecordDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Status { get; set; } = "";
    public Guid? DefectId { get; set; }
}

public sealed class ReinspectInput
{
    /// <summary>The lot to re-inspect (e.g. fewer after sorting); null keeps the original lot size.</summary>
    public decimal? LotSize { get; set; }
}

/// <summary>What waits for the signed-in user in Approvals and My work.</summary>
public sealed class ApprovalSummaryDto
{
    /// <summary>Submitted inspections at the user's sites (QC managers and admins).</summary>
    public int Inspections { get; set; }
    /// <summary>Inspections waiting for a second approval the user may give.</summary>
    public int SecondApprovals { get; set; }
    /// <summary>Concessions waiting for the user's first or second approval.</summary>
    public int Concessions { get; set; }
    /// <summary>NCRs in review waiting for the user's recommendation.</summary>
    public int NcrReviews { get; set; }
    /// <summary>Release 4 (D1): document revisions in review the user may approve.</summary>
    public int Documents { get; set; }
    public int Total => Inspections + SecondApprovals + Concessions + Documents;
}

// ----- AQL switching (P06) -----

public sealed class SwitchStateDto
{
    public Guid Id { get; set; }
    public Guid SupplierId { get; set; }
    public string SupplierName { get; set; } = "";
    public Guid? ProductTypeId { get; set; }
    public string? ProductTypeCode { get; set; }
    public Guid InspectionTypeId { get; set; }
    /// <summary>Normal, Tightened or Reduced.</summary>
    public string Severity { get; set; } = "Normal";
    public bool Discontinued { get; set; }
    public int SwitchingScore { get; set; }
    /// <summary>Latest lots on normal inspection, oldest first: A accepted, R not accepted.</summary>
    public string RecentLots { get; set; } = "";
    public int TightenedAccepted { get; set; }
    public int TightenedRejected { get; set; }
    public int LotCount { get; set; }
    public DateTime? LastLotAt { get; set; }
    public Guid Version { get; set; }
}

public sealed class SwitchEventDto
{
    public Guid Id { get; set; }
    public Guid StateId { get; set; }
    public DateTime At { get; set; }
    /// <summary>Lot, Switch or Override.</summary>
    public string Kind { get; set; } = "";
    public Guid? InspectionId { get; set; }
    public string? InspectionNumber { get; set; }
    public bool? Accepted { get; set; }
    public string SeverityBefore { get; set; } = "";
    public string SeverityAfter { get; set; } = "";
    public int ScoreAfter { get; set; }
    public string Text { get; set; } = "";
    public string? UserName { get; set; }
}

public sealed class SupplierSamplingDto
{
    public List<SwitchStateDto> States { get; set; } = new();
    /// <summary>Newest first, at most 200.</summary>
    public List<SwitchEventDto> Events { get; set; } = new();
    /// <summary>Admins may override a state (with a reason).</summary>
    public bool CanOverride { get; set; }
}

public sealed class SwitchOverrideInput
{
    public Guid Version { get; set; }
    /// <summary>Normal, Tightened or Reduced.</summary>
    public string Severity { get; set; } = "";
    public string Reason { get; set; } = "";
}

// ----- Concessions (P22) -----

public sealed class ConcessionQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    /// <summary>Comma-separated statuses.</summary>
    public string? Status { get; set; }
    public Guid? SupplierId { get; set; }
    public Guid? InspectionId { get; set; }
    public Guid? NcrId { get; set; }
    /// <summary>Only those waiting for the user's approval (first or second).</summary>
    public bool WaitingForMe { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class ConcessionListItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string LotNo { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "";
    public string Deviation { get; set; } = "";
    public string? SupplierName { get; set; }
    public string Status { get; set; } = "";
    public DateOnly? ValidUntil { get; set; }
    public bool Expired { get; set; }
    public bool CustomerApprovalNeeded { get; set; }
    public string RequestedByName { get; set; } = "";
    public DateTime CreatedAt { get; set; }
}

public sealed class ConcessionPermissionsDto
{
    public bool CanApprove { get; set; }
    public bool CanSecondApprove { get; set; }
    public bool CanWithdraw { get; set; }
}

public sealed class ConcessionDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public Guid? InspectionId { get; set; }
    public string? InspectionNumber { get; set; }
    public Guid? DefectId { get; set; }
    public string? DefectDescription { get; set; }
    public Guid? NcrId { get; set; }
    public string? NcrNumber { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string LotNo { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "";
    public string Deviation { get; set; } = "";
    public string Reason { get; set; } = "";
    public DateOnly? ValidUntil { get; set; }
    public decimal? ValidQuantity { get; set; }
    public bool Expired { get; set; }
    public bool CustomerApprovalNeeded { get; set; }
    public string? CustomerReference { get; set; }
    public string Status { get; set; } = "";
    public string? DecisionComment { get; set; }
    public string RequestedByName { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime? DecidedAt { get; set; }
    public bool SecondApprovalNeeded { get; set; }
    public List<ApprovalDto> Approvals { get; set; } = new();
    public List<CapaHistoryDto> History { get; set; } = new();
    public Guid Version { get; set; }
    public ConcessionPermissionsDto Can { get; set; } = new();
}

public sealed class CreateConcessionInput
{
    public Guid? InspectionId { get; set; }
    public Guid? DefectId { get; set; }
    public Guid? NcrId { get; set; }
    /// <summary>Without inspection, defect or NCR.</summary>
    public Guid? SiteId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? ItemNo { get; set; }
    public string? ItemName { get; set; }
    public string? LotNo { get; set; }
    public decimal Quantity { get; set; }
    public string? Unit { get; set; }
    public string Deviation { get; set; } = "";
    public string Reason { get; set; } = "";
    public DateOnly? ValidUntil { get; set; }
    public decimal? ValidQuantity { get; set; }
    public bool CustomerApprovalNeeded { get; set; }
    public string? CustomerReference { get; set; }
}

public sealed class ConcessionDecisionInput
{
    public Guid Version { get; set; }
    /// <summary>Approve or Reject.</summary>
    public string Decision { get; set; } = "";
    public string? Comment { get; set; }
}

// ----- NCR (P14) -----

public sealed class NcrQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    /// <summary>Comma-separated statuses.</summary>
    public string? Status { get; set; }
    public Guid? SupplierId { get; set; }
    public Guid? InspectionId { get; set; }
    public Guid? DefectId { get; set; }
    /// <summary>Round 3, batch B: NCRs whose defect has this catalogue type (dashboard drill-down).</summary>
    public Guid? DefectTypeId { get; set; }
    /// <summary>Exact item number (dashboard drill-down).</summary>
    public string? ItemNo { get; set; }
    /// <summary>Raised on or after this day (UTC).</summary>
    public DateOnly? From { get; set; }
    /// <summary>Raised on or before this day (UTC).</summary>
    public DateOnly? To { get; set; }
    public string? Disposition { get; set; }
    /// <summary>Only NCRs in review waiting for the user's recommendation.</summary>
    public bool ReviewByMe { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class NcrListItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "";
    public string Location { get; set; } = "";
    public DateOnly HeldSince { get; set; }
    public int DaysHeld { get; set; }
    public string Description { get; set; } = "";
    public string? SupplierName { get; set; }
    public string Status { get; set; } = "";
    public string? Disposition { get; set; }
    public int Reviewers { get; set; }
    public int Recommendations { get; set; }
    public bool WaitingForMe { get; set; }
    public bool SharedWithSupplier { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class NcrReviewDto
{
    public Guid Id { get; set; }
    public string Role { get; set; } = "";
    public Guid UserId { get; set; }
    public string UserName { get; set; } = "";
    public string? Recommendation { get; set; }
    public string? Comment { get; set; }
    public DateTime? RespondedAt { get; set; }
}

public sealed class NcrPermissionsDto
{
    public bool CanEdit { get; set; }
    public bool CanStartReview { get; set; }
    public bool CanRecommend { get; set; }
    public bool CanDecide { get; set; }
    public bool CanClose { get; set; }
    public bool CanShare { get; set; }
    public bool CanRaiseCapa { get; set; }
    public bool CanRequestConcession { get; set; }
    public bool CanReinspect { get; set; }
}

public sealed class NcrDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public Guid? InspectionId { get; set; }
    public string? InspectionNumber { get; set; }
    public Guid? DefectId { get; set; }
    public string? DefectDescription { get; set; }
    public string? DefectSeverity { get; set; }
    /// <summary>The cost of poor quality of the linked defect (site currency).</summary>
    public decimal? DefectCost { get; set; }
    public string? Currency { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "";
    public string Location { get; set; } = "";
    public DateOnly HeldSince { get; set; }
    public int DaysHeld { get; set; }
    public string Description { get; set; } = "";
    public string Status { get; set; } = "";
    public string? Disposition { get; set; }
    public string? DecisionComment { get; set; }
    public DateTime? DecidedAt { get; set; }
    public string? DecidedByName { get; set; }
    public Guid? ConcessionId { get; set; }
    public string? ConcessionNumber { get; set; }
    public string? ConcessionStatus { get; set; }
    public Guid? CapaId { get; set; }
    public string? CapaNumber { get; set; }
    public Guid? ReinspectionId { get; set; }
    public string? ReinspectionNumber { get; set; }
    public string? ReinspectionStatus { get; set; }
    public string? ReinspectionResult { get; set; }
    public string? ClosureComment { get; set; }
    public DateTime? ClosedAt { get; set; }
    public DateTime? SharedWithSupplierAt { get; set; }
    public string CreatedByName { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public List<NcrReviewDto> Reviews { get; set; } = new();
    public List<CapaHistoryDto> History { get; set; } = new();
    public Guid Version { get; set; }
    public NcrPermissionsDto Can { get; set; } = new();
}

public sealed class CreateNcrInput
{
    /// <summary>A defect on Hold (site, inspection, supplier, item and quantity are taken from it).</summary>
    public Guid? DefectId { get; set; }
    /// <summary>By hand: the site (and optionally inspection and supplier).</summary>
    public Guid? SiteId { get; set; }
    public Guid? InspectionId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? OrderNo { get; set; }
    public string? ItemNo { get; set; }
    public string? ItemName { get; set; }
    public decimal? Quantity { get; set; }
    public string? Unit { get; set; }
    public string Location { get; set; } = "";
    public DateOnly? HeldSince { get; set; }
    public string? Description { get; set; }
}

public sealed class UpdateNcrInput
{
    public Guid Version { get; set; }
    public decimal Quantity { get; set; }
    public string? Unit { get; set; }
    public string Location { get; set; } = "";
    public DateOnly HeldSince { get; set; }
    public string Description { get; set; } = "";
}

public sealed class NcrRecommendInput
{
    /// <summary>UseAsIs, Rework, Scrap, ReturnToSupplier or Sort.</summary>
    public string Recommendation { get; set; } = "";
    public string? Comment { get; set; }
}

public sealed class NcrDecideInput
{
    public Guid Version { get; set; }
    public string Disposition { get; set; } = "";
    public string? Comment { get; set; }
}

public sealed class NcrCloseInput
{
    public Guid Version { get; set; }
    public string? Comment { get; set; }
}

public sealed class NcrShareInput
{
    public Guid Version { get; set; }
    public bool Shared { get; set; }
}

/// <summary>What a supplier user sees of an NCR shared with them.</summary>
public sealed class SupplierNcrDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string SiteCode { get; set; } = "";
    public string? InspectionNumber { get; set; }
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "";
    public DateOnly HeldSince { get; set; }
    public string Description { get; set; } = "";
    public string Status { get; set; } = "";
    public string? Disposition { get; set; }
    public DateTime? DecidedAt { get; set; }
    public DateTime SharedAt { get; set; }
}
