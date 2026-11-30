using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Core.Dtos;

public sealed class InspectionSummaryDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public Guid InspectionTypeId { get; set; }
    public string OrderKind { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string? SupplierName { get; set; }
    public string? CustomerName { get; set; }
    public string TemplateName { get; set; } = "";
    public decimal LotSize { get; set; }
    public int SampleSize { get; set; }
    public Guid InspectorId { get; set; }
    public string InspectorName { get; set; } = "";
    public string Status { get; set; } = "";
    public string Result { get; set; } = "";
    public int DefectCount { get; set; }
    /// <summary>Release 4 (P13): the score in percent, for checklists that score.</summary>
    public decimal? Score { get; set; }
    /// <summary>Release 4 (P01): set on a re-inspection: the original inspection of the lot.</summary>
    public Guid? OriginalInspectionId { get; set; }
    public string? OriginalNumber { get; set; }
    /// <summary>Release 4 (P06): Normal, Tightened or Reduced when switching rules applied.</summary>
    public string? SamplingSeverity { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
}

/// <summary>Release 4 (P13): the weighted score of an inspection.</summary>
public sealed class ScoreDto
{
    /// <summary>Weighted score in percent, one decimal.</summary>
    public decimal Percent { get; set; }
    /// <summary>The checklist's pass mark in percent (null: no pass mark).</summary>
    public decimal? PassPercent { get; set; }
    public bool Passed { get; set; }
    /// <summary>The checklist's result rule: Score or Both.</summary>
    public string Rule { get; set; } = "";
    public List<SectionScoreDto> Sections { get; set; } = new();
}

public sealed class SectionScoreDto
{
    public string SectionId { get; set; } = "";
    public decimal Earned { get; set; }
    public decimal Possible { get; set; }
    public decimal Percent { get; set; }
    public decimal Weight { get; set; }
}

/// <summary>Release 4 (P05): the specification revision whose limits the inspection uses.</summary>
public sealed class InspectionSpecDto
{
    public string ProductTypeCode { get; set; } = "";
    public int Revision { get; set; }
    public DateTime? RevisionDate { get; set; }
    public DateTime CopiedAt { get; set; }
}

public sealed class AnswerDto
{
    public string ItemId { get; set; } = "";
    /// <summary>None, Pass, Fail or NotApplicable.</summary>
    public string Outcome { get; set; } = "None";
    public decimal? NumberValue { get; set; }
    public string? TextValue { get; set; }
    public List<string> Choices { get; set; } = new();
    public string? Comment { get; set; }
    public DateTime AnsweredAt { get; set; }
    public string AnsweredByName { get; set; } = "";
}

public sealed class DefectDto
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public Guid? DefectTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? ItemId { get; set; }
    public string Description { get; set; } = "";
    public string Severity { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Disposition { get; set; } = "";
    public decimal? Hours { get; set; }
    public decimal HourlyRate { get; set; }
    public decimal? MaterialQuantity { get; set; }
    public decimal? MaterialUnitPrice { get; set; }
    public decimal? MaterialAmount { get; set; }
    public string Currency { get; set; } = "";
    public decimal CostTotal { get; set; }
    public decimal CostDkk { get; set; }
    public DateTime CreatedAt { get; set; }
    public string CreatedByName { get; set; } = "";
}

public sealed class PhotoDto
{
    public Guid Id { get; set; }
    public string? ItemId { get; set; }
    public Guid? DefectId { get; set; }
    public string? Caption { get; set; }
    public bool Annotated { get; set; }
    public string? AnnotationsJson { get; set; }
    public DateTime? DeviceTakenAt { get; set; }
    public DateTime UploadedAt { get; set; }
    public string UploadedByName { get; set; } = "";
}

public sealed class SignatureDto
{
    public Guid Id { get; set; }
    public string? ItemId { get; set; }
    public string Name { get; set; } = "";
    public DateTime SignedAt { get; set; }
}

/// <summary>Nonconforming units per severity, against the AQL plan when there is one.</summary>
public sealed class SeverityCountDto
{
    public string Severity { get; set; } = "";
    public decimal Found { get; set; }
    public int? Accept { get; set; }
    public int? Reject { get; set; }
}

public sealed class InspectionPermissionsDto
{
    public bool CanEdit { get; set; }
    public bool CanSubmit { get; set; }
    public bool CanApprove { get; set; }
    public bool CanDelete { get; set; }
    /// <summary>Share the approved result with the supplier, or take it back (R3).</summary>
    public bool CanShare { get; set; }
    /// <summary>Release 4 (P22): give (or refuse, by returning) the second approval.</summary>
    public bool CanSecondApprove { get; set; }
    /// <summary>Release 4 (P01): start a re-inspection after rework or sorting.</summary>
    public bool CanReinspect { get; set; }
}

public sealed class InspectionDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string Currency { get; set; } = "";
    public Guid InspectionTypeId { get; set; }
    public bool RequiresApproval { get; set; }
    public Guid? OrderId { get; set; }
    public string OrderKind { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public Guid? ProductTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string? CustomerName { get; set; }
    public Guid TemplateId { get; set; }
    public string TemplateName { get; set; } = "";
    public int TemplateVersion { get; set; }
    public TemplateContent Content { get; set; } = new();
    public SamplingResultDto Sampling { get; set; } = new();
    public decimal LotSize { get; set; }
    public int SampleSize { get; set; }
    public Guid InspectorId { get; set; }
    public string InspectorName { get; set; } = "";
    public string Status { get; set; } = "";
    public string ComputedResult { get; set; } = "";
    public string Result { get; set; } = "";
    public string? OverrideComment { get; set; }
    public string? Comment { get; set; }
    public string? ReturnComment { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string? ApprovedByName { get; set; }
    /// <summary>When the result was shared with the supplier's users (R3); null while it is not.</summary>
    public DateTime? SharedWithSupplierAt { get; set; }
    public string? SharedWithSupplierByName { get; set; }
    public Guid Version { get; set; }
    public List<AnswerDto> Answers { get; set; } = new();
    public List<DefectDto> Defects { get; set; } = new();
    public List<PhotoDto> Photos { get; set; } = new();
    public List<SignatureDto> Signatures { get; set; } = new();
    public List<SeverityCountDto> Counts { get; set; } = new();
    /// <summary>Release 4 (P13): the score, for checklists that score.</summary>
    public ScoreDto? Score { get; set; }
    /// <summary>Release 4 (P10): items and sections hidden by conditional logic (not required, not counted).</summary>
    public List<string> HiddenItemIds { get; set; } = new();
    public List<string> HiddenSectionIds { get; set; } = new();
    /// <summary>Visible items that need a photo now (always, when failed, or by a rule).</summary>
    public List<string> PhotoRequiredItemIds { get; set; } = new();
    /// <summary>Visible items a rule asks a comment for.</summary>
    public List<string> CommentRequiredItemIds { get; set; } = new();
    /// <summary>Release 4 (P05): the product type specification the limits came from.</summary>
    public InspectionSpecDto? Specification { get; set; }
    /// <summary>Why the inspection cannot be submitted yet (empty when it can).</summary>
    public List<string> Missing { get; set; } = new();
    /// <summary>Release 4 (P01): the original inspection when this is a re-inspection.</summary>
    public LinkedInspectionDto? Original { get; set; }
    /// <summary>Release 4 (P01): re-inspections of this (original) inspection, oldest first.</summary>
    public List<LinkedInspectionDto> Reinspections { get; set; } = new();
    /// <summary>Release 4 (P06): Normal, Tightened or Reduced when the supplier's switching state chose the plan.</summary>
    public string? SamplingSeverity { get; set; }
    /// <summary>Release 4 (P06): the switching state says inspection should be discontinued (five lots rejected on tightened).</summary>
    public bool SamplingDiscontinued { get; set; }
    /// <summary>Release 4 (P22): why a second approval is needed (rule ids), while it waits for it.</summary>
    public List<string> SecondApprovalReasons { get; set; } = new();
    /// <summary>Release 4 (P22): the approval steps that count (first and second), oldest first.</summary>
    public List<ApprovalDto> Approvals { get; set; } = new();
    /// <summary>Release 4: NCRs and concessions linked to the inspection.</summary>
    public List<LinkedRecordDto> Ncrs { get; set; } = new();
    public List<LinkedRecordDto> Concessions { get; set; } = new();
    /// <summary>Release 4 (P15): the accepted supplier self-inspection this incoming inspection used, if any; Status holds the relief.</summary>
    public LinkedRecordDto? SelfInspection { get; set; }
    /// <summary>Release 4 (P18): customer complaints linked to this inspection (internal users only).</summary>
    public List<LinkedRecordDto> Complaints { get; set; } = new();
    /// <summary>Release 4 (D1): the approved instruction revisions that apply, with the inspector's read state.</summary>
    public List<InspectionInstructionDto> Instructions { get; set; } = new();
    public InspectionPermissionsDto Can { get; set; } = new();
}

public sealed class InspectionQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    public Guid? InspectionTypeId { get; set; }
    /// <summary>Comma-separated statuses.</summary>
    public string? Status { get; set; }
    public string? Result { get; set; }
    public bool Mine { get; set; }
    /// <summary>The inspection's supplier.</summary>
    public Guid? SupplierId { get; set; }
    /// <summary>The inspection's product type.</summary>
    public Guid? ProductTypeId { get; set; }
    public Guid? InspectorId { get; set; }
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    /// <summary>
    /// What From/To compare with: empty = when the inspection was started; "completed" = when it was
    /// approved, approved and closed inspections only (the dashboards' period, for their drill-down).
    /// </summary>
    public string? DateBasis { get; set; }
    /// <summary>Release 4 (P01): "only" = re-inspections, "exclude" = original inspections only.</summary>
    public string? Reinspection { get; set; }
    /// <summary>Release 4 (P01): the re-inspections of one original inspection.</summary>
    public Guid? OriginalInspectionId { get; set; }
    /// <summary>Release 4 (P22): inspections waiting for a second approval the user may give.</summary>
    public bool SecondApprovalForMe { get; set; }
    /// <summary>Round 3, batch A: the inspections of one order (linked to it, or typed in with its number at its site).</summary>
    public Guid? OrderId { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
}

/// <summary>Values of <see cref="InspectionQuery.DateBasis"/> and <see cref="DefectQuery.DateBasis"/>.</summary>
public static class DateBases
{
    public const string Completed = "completed";

    public static bool IsCompleted(string? value) => string.Equals(value?.Trim(), Completed, StringComparison.OrdinalIgnoreCase);
}

public sealed class CreateInspectionInput
{
    public Guid InspectionTypeId { get; set; }
    public Guid TemplateId { get; set; }
    /// <summary>The order the inspection is for; null for manual entry.</summary>
    public Guid? OrderId { get; set; }
    /// <summary>Manual entry (no order found): site and the order data typed in.</summary>
    public Guid? SiteId { get; set; }
    public string? OrderNo { get; set; }
    public string? ItemNo { get; set; }
    public string? ItemName { get; set; }
    public Guid? SupplierId { get; set; }
    public string? CustomerName { get; set; }
    /// <summary>Defaults to the order quantity.</summary>
    public decimal? LotSize { get; set; }
}

public sealed class AnswerInput
{
    public string? Outcome { get; set; }
    public decimal? NumberValue { get; set; }
    public string? TextValue { get; set; }
    public List<string>? Choices { get; set; }
    public string? Comment { get; set; }
}

public sealed class InspectionUpdateInput
{
    public Guid Version { get; set; }
    public decimal LotSize { get; set; }
    public string? Comment { get; set; }
}

public sealed class VersionInput
{
    public Guid Version { get; set; }
}

public sealed class ApproveInput
{
    public Guid Version { get; set; }
    /// <summary>Pass, ConditionalPass or Fail; null keeps the computed result.</summary>
    public string? Result { get; set; }
    public string? Comment { get; set; }
}

public sealed class ShareInspectionInput
{
    public Guid Version { get; set; }
    public bool Shared { get; set; }
}

public sealed class ReturnInput
{
    public Guid Version { get; set; }
    public string Comment { get; set; } = "";
}

public sealed class PhotoUploadInput
{
    public string? ItemId { get; set; }
    public Guid? DefectId { get; set; }
    public string? Caption { get; set; }
    public DateTime? DeviceTakenAt { get; set; }
}

public sealed class SignatureInput
{
    public string? ItemId { get; set; }
    public string? Name { get; set; }
    /// <summary>The drawn signature as <c>data:image/png;base64,...</c>.</summary>
    public string? ImageDataUrl { get; set; }
}

// ----- Defects (T10) -----

public sealed class DefectInput
{
    public Guid? DefectTypeId { get; set; }
    public string? ItemId { get; set; }
    public string? Description { get; set; }
    /// <summary>Critical, Major or Minor; empty takes the defect type's or the item's severity.</summary>
    public string? Severity { get; set; }
    public decimal? Quantity { get; set; }
    public string? Disposition { get; set; }
    public decimal? Hours { get; set; }
    public decimal? MaterialQuantity { get; set; }
    public decimal? MaterialUnitPrice { get; set; }
    public decimal? MaterialAmount { get; set; }
    /// <summary>Empty takes the inspection's supplier.</summary>
    public Guid? SupplierId { get; set; }
}

public sealed class DefectQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    public string? Severity { get; set; }
    public string? Disposition { get; set; }
    public Guid? DefectTypeId { get; set; }
    public Guid? DefectCategoryId { get; set; }
    /// <summary>The supplier the defect is attributed to.</summary>
    public Guid? SupplierId { get; set; }
    /// <summary>The type of the defect's inspection.</summary>
    public Guid? InspectionTypeId { get; set; }
    /// <summary>The product type of the defect's inspection.</summary>
    public Guid? ProductTypeId { get; set; }
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    /// <summary>Empty = when the defect was logged; "completed" = when its inspection was approved (approved and closed inspections only).</summary>
    public string? DateBasis { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class DefectListItemDto
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public string InspectionNumber { get; set; } = "";
    public string InspectionStatus { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public Guid? DefectTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string Description { get; set; } = "";
    public string Severity { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Disposition { get; set; } = "";
    public string Currency { get; set; } = "";
    public decimal CostTotal { get; set; }
    public decimal CostDkk { get; set; }
    public int PhotoCount { get; set; }
    public DateTime CreatedAt { get; set; }
    public string CreatedByName { get; set; } = "";
}

public sealed class DefectPageDto
{
    public List<DefectListItemDto> Items { get; set; } = new();
    public int Total { get; set; }
    public int Page { get; set; }
    public int PageSize { get; set; }
    /// <summary>Totals over every matching defect, not only this page.</summary>
    public decimal TotalQuantity { get; set; }
    public decimal TotalCostDkk { get; set; }
}
