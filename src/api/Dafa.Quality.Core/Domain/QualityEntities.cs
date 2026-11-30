namespace Dafa.Quality.Core.Domain;

// Quality domain (R1). Same persistence rules as Entities.cs. Texts maintained by admins have an
// English value plus optional Danish, Polish and Italian translations (English is the fallback).

public enum Severity
{
    Minor,
    Major,
    Critical
}

public enum OrderKind
{
    None,
    Production,
    Purchase
}

public enum InspectionStatus
{
    Draft,
    InProgress,
    Submitted,
    Returned,
    Approved,
    Closed,
    /// <summary>Release 4 (P22): approved once; a rule asks for a second approval before it is final.</summary>
    SecondApproval
}

public enum InspectionResult
{
    None,
    Pass,
    ConditionalPass,
    Fail
}

public enum Disposition
{
    Accept,
    Rework,
    Hold,
    Reject,
    Scrap,
    ReturnToSupplier,
    /// <summary>Release 4 (P22/P14): use the material although it is outside specification (needs a concession).</summary>
    UseAsIs,
    /// <summary>Release 4 (P14): sort the lot (100 % check) and keep the good parts.</summary>
    Sort
}

public enum TemplateStatus
{
    Draft,
    Published,
    Retired
}

public enum SamplingMethod
{
    None,
    Fixed,
    Percent,
    Hundred,
    Aql
}

/// <summary>What happens to inspections of a type when their retention period has passed (brief §4).</summary>
public enum RetentionAction
{
    /// <summary>Listed in Settings › Data retention; removed when an admin confirms.</summary>
    ReviewThenDelete,
    /// <summary>Removed by the daily retention job.</summary>
    DeleteAutomatically,
    /// <summary>Never removed.</summary>
    Keep
}

public enum AnswerOutcome
{
    None,
    Pass,
    Fail,
    NotApplicable
}

/// <summary>A text in English plus optional translations.</summary>
public interface ITranslated
{
    string Name { get; }
    string? NameDa { get; }
    string? NamePl { get; }
    string? NameIt { get; }
}

/// <summary>Where a master data row came from (Release 4): typed in the app, or synced from the ERP database or Power BI.</summary>
public enum MasterDataSource
{
    Manual,
    Sql,
    PowerBi,
    /// <summary>Round 3, batch B: fictional customers of the test site (Seed:DemoData).</summary>
    Demo
}

public sealed class ProductType : ITranslated
{
    public Guid Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string? NameDa { get; set; }
    public string? NamePl { get; set; }
    public string? NameIt { get; set; }
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
    public MasterDataSource Source { get; set; } = MasterDataSource.Manual;
    public DateTime? SyncedAt { get; set; }
    /// <summary>
    /// Release 4 (P05): the specification (characteristics with limits) as JSON, shape in
    /// MasterData/Specifications. Kept here by hand; a sync never changes it.
    /// </summary>
    public string? SpecificationsJson { get; set; }
    /// <summary>Raised by one on every saved change of the specification (0 = none yet).</summary>
    public int SpecRevision { get; set; }
    public DateTime? SpecUpdatedAt { get; set; }
    public Guid? SpecUpdatedById { get; set; }
}

/// <summary>
/// An item (article) of the item master (Release 4): kept by hand or synced from the ERP database or
/// Power BI, matched on the item number. Orders and inspections keep their own copy of the item
/// number and name, so items are reference data only and are never deleted by a sync.
/// </summary>
public sealed class Item
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>Code of the product type (matches ProductType.Code), as the source delivers it.</summary>
    public string? ProductTypeCode { get; set; }
    public string Unit { get; set; } = "pcs";
    public bool IsActive { get; set; } = true;
    public MasterDataSource Source { get; set; } = MasterDataSource.Manual;
    public DateTime? SyncedAt { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public sealed class InspectionType : ITranslated
{
    public Guid Id { get; set; }
    /// <summary>Incoming, InLine, Final, Outgoing for the four built-in types; free code for others.</summary>
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string? NameDa { get; set; }
    public string? NamePl { get; set; }
    public string? NameIt { get; set; }
    /// <summary>Built-in types cannot be deleted.</summary>
    public bool IsSystem { get; set; }
    /// <summary>Submitted inspections of this type wait for a QC manager's approval.</summary>
    public bool RequiresApproval { get; set; } = true;
    /// <summary>Which kind of order an inspection of this type is started from.</summary>
    public OrderKind OrderKind { get; set; } = OrderKind.Production;
    /// <summary>Years to keep approved/closed inspections of this type; null uses the general setting.</summary>
    public int? RetentionYears { get; set; }
    public RetentionAction RetentionAction { get; set; } = RetentionAction.ReviewThenDelete;
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

public sealed class Supplier
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Email { get; set; }
    public string? Country { get; set; }
    /// <summary>Company registration number (VAT or business register number).</summary>
    public string? RegistrationNumber { get; set; }
    /// <summary>Internal person who escalates quality issues to this supplier.</summary>
    public Guid? ResponsibleUserId { get; set; }
    public bool IsActive { get; set; } = true;
    public MasterDataSource Source { get; set; } = MasterDataSource.Manual;
    public DateTime? SyncedAt { get; set; }
}

/// <summary>
/// Round 3, batch B: a customer from a site's ERP, read only in the app (the ERP is the master).
/// Customer numbers belong to one site's ERP, so a customer is keyed by site and number. Synced by
/// the master data sync (ERP SQL or Power BI); never deleted, set inactive when the source drops it.
/// </summary>
public sealed class Customer
{
    public Guid Id { get; set; }
    public Guid SiteId { get; set; }
    /// <summary>The ERP's customer number (customer id).</summary>
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Country { get; set; }
    public bool IsActive { get; set; } = true;
    public MasterDataSource Source { get; set; } = MasterDataSource.Sql;
    public DateTime? SyncedAt { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public sealed class DefectCategory : ITranslated
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string? NameDa { get; set; }
    public string? NamePl { get; set; }
    public string? NameIt { get; set; }
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class DefectType : ITranslated
{
    public Guid Id { get; set; }
    public Guid CategoryId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string? NameDa { get; set; }
    public string? NamePl { get; set; }
    public string? NameIt { get; set; }
    public Severity DefaultSeverity { get; set; } = Severity.Major;
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

/// <summary>Production or purchase order, read-only copy from the site's order source.</summary>
public sealed class Order
{
    public Guid Id { get; set; }
    public Guid SiteId { get; set; }
    public OrderKind Kind { get; set; } = OrderKind.Production;
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string? ProductTypeCode { get; set; }
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    public string? CustomerName { get; set; }
    public string? SupplierNumber { get; set; }
    public string? SupplierName { get; set; }
    public DateOnly? PlannedStart { get; set; }
    public DateOnly? PlannedEnd { get; set; }
    public string? Status { get; set; }
    public DateTime SyncedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// A checklist template version. The content (sections, items, translations) is one JSON document
/// (<see cref="ContentJson"/>, shape in TemplateContent); published versions never change, and each
/// inspection keeps a copy of the version it used. All versions of one template share FamilyId.
/// </summary>
public sealed class ChecklistTemplate
{
    public Guid Id { get; set; }
    public Guid FamilyId { get; set; }
    public int Version { get; set; } = 1;
    public TemplateStatus Status { get; set; } = TemplateStatus.Draft;
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    /// <summary>Inspection type ids, separated by '|' (|id|id|), so "contains" works in SQL.</summary>
    public string InspectionTypeIds { get; set; } = "|";
    /// <summary>Product type ids as |id|id|; "|" means every product type.</summary>
    public string ProductTypeIds { get; set; } = "|";
    public SamplingMethod Sampling { get; set; } = SamplingMethod.None;
    public int? FixedSampleSize { get; set; }
    public decimal? SamplePercent { get; set; }
    /// <summary>ISO 2859-1 general inspection level: I, II or III.</summary>
    public string AqlLevel { get; set; } = "II";
    public bool AqlTightened { get; set; }
    public decimal? AqlCritical { get; set; }
    public decimal? AqlMajor { get; set; }
    public decimal? AqlMinor { get; set; }
    public string ContentJson { get; set; } = "{\"sections\":[]}";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid? CreatedById { get; set; }
    public DateTime? PublishedAt { get; set; }
    public Guid? PublishedById { get; set; }
}

public sealed class Inspection
{
    public Guid Id { get; set; }
    /// <summary>QC-YYYY-NNNNN, unique.</summary>
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public Guid InspectionTypeId { get; set; }
    public Guid? OrderId { get; set; }
    public OrderKind OrderKind { get; set; }
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public Guid? ProductTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? CustomerName { get; set; }
    public Guid TemplateId { get; set; }
    public Guid TemplateFamilyId { get; set; }
    public int TemplateVersion { get; set; }
    public string TemplateName { get; set; } = "";
    /// <summary>Copy of the template content and sampling used (never changes after creation).</summary>
    public string TemplateSnapshotJson { get; set; } = "";
    public decimal LotSize { get; set; }
    public int SampleSize { get; set; }
    /// <summary>Computed sampling plan (method, code letter, accept/reject per severity) as JSON.</summary>
    public string SamplingPlanJson { get; set; } = "{}";
    public Guid InspectorId { get; set; }
    public InspectionStatus Status { get; set; } = InspectionStatus.InProgress;
    /// <summary>Result computed from answers and defects.</summary>
    public InspectionResult ComputedResult { get; set; } = InspectionResult.None;
    /// <summary>Final result (computed, or overridden by a QC manager with a comment).</summary>
    public InspectionResult Result { get; set; } = InspectionResult.None;
    /// <summary>Release 4 (P13): weighted score in percent, for checklists that score; kept with the result.</summary>
    public decimal? Score { get; set; }
    public string? OverrideComment { get; set; }
    public string? Comment { get; set; }
    public string? ReturnComment { get; set; }
    /// <summary>How often a QC manager returned the inspection (first-pass yield counts only 0).</summary>
    public int ReturnCount { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public Guid? ApprovedById { get; set; }
    public DateTime? ClosedAt { get; set; }
    /// <summary>Released to the supplier (R3): the supplier's users can read the result from then on.</summary>
    public DateTime? SharedWithSupplierAt { get; set; }
    public Guid? SharedWithSupplierById { get; set; }
    /// <summary>
    /// Release 4 (P01): set on a re-inspection after rework or sorting: the first (original)
    /// inspection of the lot. KPIs count the original's result as the first-time result.
    /// </summary>
    public Guid? OriginalInspectionId { get; set; }
    /// <summary>Release 4 (P06): the ISO 2859-1 severity the sample was drawn with when switching rules applied.</summary>
    public AqlSeverity? SamplingSeverity { get; set; }
    /// <summary>Release 4 (P06): the switching state the lot counts in (null: switching did not apply).</summary>
    public Guid? SwitchStateId { get; set; }
    /// <summary>Release 4 (P06): the lot's result has been counted in its switching state.</summary>
    public bool SwitchCounted { get; set; }
    /// <summary>Release 4 (P22): why a second approval is needed (comma-separated rule ids), null when not.</summary>
    public string? SecondApprovalReasons { get; set; }
    /// <summary>Release 4 (P15): the accepted supplier self-inspection of the lot that this (incoming) inspection follows.</summary>
    public Guid? SupplierInspectionId { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>Optimistic concurrency token, replaced on every save.</summary>
    public Guid Version { get; set; } = Guid.NewGuid();
}

public sealed class InspectionAnswer
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    /// <summary>Item id inside the template snapshot.</summary>
    public string ItemId { get; set; } = "";
    public AnswerOutcome Outcome { get; set; } = AnswerOutcome.None;
    public decimal? NumberValue { get; set; }
    public string? TextValue { get; set; }
    /// <summary>Selected option ids as |a|b|.</summary>
    public string? Choices { get; set; }
    public string? Comment { get; set; }
    public DateTime AnsweredAt { get; set; } = DateTime.UtcNow;
    public Guid AnsweredById { get; set; }
}

public sealed class InspectionPhoto
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public string? ItemId { get; set; }
    public Guid? DefectId { get; set; }
    public string FileKey { get; set; } = "";
    public string? AnnotatedFileKey { get; set; }
    public string? AnnotationsJson { get; set; }
    public string ContentType { get; set; } = "image/jpeg";
    public long Size { get; set; }
    public string? Caption { get; set; }
    /// <summary>Time on the device when the photo was taken (as reported by the browser).</summary>
    public DateTime? DeviceTakenAt { get; set; }
    /// <summary>Server time of the upload: the trusted time stamp.</summary>
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public Guid UploadedById { get; set; }
}

public sealed class InspectionSignature
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public string? ItemId { get; set; }
    public Guid UserId { get; set; }
    public string Name { get; set; } = "";
    public string FileKey { get; set; } = "";
    public DateTime SignedAt { get; set; } = DateTime.UtcNow;
}

public sealed class Defect
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public Guid SiteId { get; set; }
    public Guid? DefectTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? ItemId { get; set; }
    public string Description { get; set; } = "";
    public Severity Severity { get; set; } = Severity.Major;
    public decimal Quantity { get; set; } = 1;
    public Disposition Disposition { get; set; } = Disposition.Hold;
    /// <summary>Hours spent because of the defect (rework, sorting, handling).</summary>
    public decimal? Hours { get; set; }
    /// <summary>Site hourly rate at the time of registration (site currency).</summary>
    public decimal HourlyRate { get; set; }
    public decimal? MaterialQuantity { get; set; }
    public decimal? MaterialUnitPrice { get; set; }
    /// <summary>Direct material amount, used when quantity × price is not given.</summary>
    public decimal? MaterialAmount { get; set; }
    public string Currency { get; set; } = "DKK";
    /// <summary>Hours × rate + materials, in the site currency.</summary>
    public decimal CostTotal { get; set; }
    public decimal CostDkk { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Running number per year for inspection numbers.</summary>
public sealed class NumberSequence
{
    public Guid Id { get; set; }
    public string Key { get; set; } = "";
    public int Last { get; set; }
    public Guid Version { get; set; } = Guid.NewGuid();
}
