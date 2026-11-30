namespace Dafa.Quality.Core.Domain;

// Release 4, batch H: 8D reports on CAPAs, customer complaints and supplier self-inspection.
// Same persistence rules as Entities.cs.

public enum DisciplineStatus
{
    NotStarted,
    InProgress,
    Done
}

/// <summary>
/// Release 4 (P07): one discipline of the 8D report of a CAPA (D1 team … D8 congratulate the team),
/// with its owner, due date, status and text. Created for all eight steps when the 8D is switched on.
/// </summary>
public sealed class CapaDiscipline
{
    public Guid Id { get; set; }
    public Guid CapaId { get; set; }
    /// <summary>1 to 8 (D1 … D8).</summary>
    public int Step { get; set; }
    public Guid? OwnerId { get; set; }
    public DateOnly? DueDate { get; set; }
    public DisciplineStatus Status { get; set; } = DisciplineStatus.NotStarted;
    public string? Text { get; set; }
    /// <summary>D1 only: the team members as |id|id|.</summary>
    public string? TeamUserIds { get; set; }
    public DateTime? CompletedAt { get; set; }
    public Guid? CompletedById { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Open → Investigating → Responded → Closed.</summary>
public enum ComplaintStatus
{
    Open,
    Investigating,
    Responded,
    Closed
}

/// <summary>
/// Release 4 (P18): a customer complaint: who complained about what (item, order, lot, defect,
/// severity, photos), who investigates it by when, the answer to the customer (justified or not),
/// and links to inspections, an NCR and a CAPA.
/// </summary>
public sealed class Complaint
{
    public Guid Id { get; set; }
    /// <summary>CC-YYYY-NNNNN.</summary>
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    /// <summary>
    /// Round 3, batch B: the customer of the site's customer list. Null for a complaint logged
    /// before customers were synced that could not be matched by name ("not linked"): its
    /// <see cref="CustomerName"/> is the text typed then.
    /// </summary>
    public Guid? CustomerId { get; set; }
    /// <summary>The ERP customer number, copied from the customer when linked.</summary>
    public string? CustomerNo { get; set; }
    /// <summary>The customer's name (from the customer list when linked, else the legacy text).</summary>
    public string CustomerName { get; set; } = "";
    /// <summary>The customer's own complaint number.</summary>
    public string? CustomerReference { get; set; }
    public DateOnly ReceivedOn { get; set; }
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string LotNo { get; set; } = "";
    public decimal? Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    public Guid? DefectTypeId { get; set; }
    /// <summary>The supplier the cause is attributed to, when known.</summary>
    public Guid? SupplierId { get; set; }
    public string Description { get; set; } = "";
    public Severity Severity { get; set; } = Severity.Major;
    public ComplaintStatus Status { get; set; } = ComplaintStatus.Open;
    /// <summary>Internal responsible for the investigation and the answer.</summary>
    public Guid OwnerId { get; set; }
    /// <summary>When the customer should have the answer.</summary>
    public DateOnly ResponseDue { get; set; }
    /// <summary>Set with the answer: the complaint was justified (true) or not (false).</summary>
    public bool? Justified { get; set; }
    public string? Response { get; set; }
    public DateTime? RespondedAt { get; set; }
    public string? ClosureComment { get; set; }
    public DateTime? ClosedAt { get; set; }
    public Guid? ClosedById { get; set; }
    public Guid? NcrId { get; set; }
    public Guid? CapaId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public Guid Version { get; set; } = Guid.NewGuid();
}

/// <summary>An inspection linked to a complaint (e.g. the final inspection of the complained lot).</summary>
public sealed class ComplaintInspection
{
    public Guid Id { get; set; }
    public Guid ComplaintId { get; set; }
    public Guid InspectionId { get; set; }
    public DateTime LinkedAt { get; set; } = DateTime.UtcNow;
    public Guid LinkedById { get; set; }
}

/// <summary>
/// A file attached to a complaint: a photo, a PDF, an Office document, an e-mail (.eml, .msg) or a
/// text file (round 3, batch B; before that only photos, hence the table name ComplaintPhotos).
/// </summary>
public sealed class ComplaintAttachment
{
    public Guid Id { get; set; }
    public Guid ComplaintId { get; set; }
    public string FileKey { get; set; } = "";
    /// <summary>The name of the uploaded file (empty for photos added before round 3).</summary>
    public string FileName { get; set; } = "";
    public string ContentType { get; set; } = "image/jpeg";
    public long Size { get; set; }
    public string? Caption { get; set; }
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public Guid UploadedById { get; set; }
}

/// <summary>Assigned → InProgress → Submitted → Accepted or Rejected (or back to InProgress); Cancelled by DAFA.</summary>
public enum SelfInspectionStatus
{
    Assigned,
    InProgress,
    Submitted,
    Accepted,
    Rejected,
    Cancelled
}

/// <summary>What an accepted self-inspection does to the incoming inspection of the lot.</summary>
public enum ReliefKind
{
    /// <summary>The incoming inspection runs as usual.</summary>
    None,
    /// <summary>The incoming inspection samples on reduced inspection (ISO 2859-1 reduced plans).</summary>
    Reduced,
    /// <summary>The lot is released on the self-inspection: no incoming inspection is needed.</summary>
    Replace
}

/// <summary>
/// Release 4 (P15): a supplier's own inspection of a lot before shipment, with the checklist DAFA
/// assigned (a copy of a published checklist version), reviewed by DAFA's QC. When accepted, the
/// relief rule in settings decides whether the incoming inspection is reduced or replaced.
/// </summary>
public sealed class SupplierInspection
{
    public Guid Id { get; set; }
    /// <summary>SSI-YYYY-NNNNN.</summary>
    public string Number { get; set; } = "";
    /// <summary>The DAFA site that receives the lot.</summary>
    public Guid SiteId { get; set; }
    public Guid SupplierId { get; set; }
    /// <summary>The (incoming) inspection type the self-inspection stands in for.</summary>
    public Guid InspectionTypeId { get; set; }
    public Guid TemplateId { get; set; }
    public Guid TemplateFamilyId { get; set; }
    public int TemplateVersion { get; set; }
    public string TemplateName { get; set; } = "";
    /// <summary>The checklist content (TemplateContent JSON), copied when assigned.</summary>
    public string TemplateSnapshotJson { get; set; } = "";
    /// <summary>The purchase order.</summary>
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public Guid? ProductTypeId { get; set; }
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    public DateOnly? ShipDate { get; set; }
    /// <summary>When the supplier should have submitted it.</summary>
    public DateOnly DueDate { get; set; }
    /// <summary>DAFA's note to the supplier.</summary>
    public string? Instructions { get; set; }
    public SelfInspectionStatus Status { get; set; } = SelfInspectionStatus.Assigned;
    /// <summary>Computed from the answers: Pass, or Fail when an answer fails.</summary>
    public InspectionResult Result { get; set; } = InspectionResult.None;
    /// <summary>The person at the supplier who inspected (they type it when submitting).</summary>
    public string? PerformedBy { get; set; }
    public string? SupplierComment { get; set; }
    public string? ReturnComment { get; set; }
    public DateTime? StartedAt { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public Guid? SubmittedById { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public Guid? ReviewedById { get; set; }
    public string? ReviewComment { get; set; }
    /// <summary>Decided by the settings rule when accepted.</summary>
    public ReliefKind Relief { get; set; } = ReliefKind.None;
    /// <summary>The incoming inspection of the lot that took the relief.</summary>
    public Guid? UsedByInspectionId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public Guid Version { get; set; } = Guid.NewGuid();
}

public sealed class SupplierInspectionAnswer
{
    public Guid Id { get; set; }
    public Guid SupplierInspectionId { get; set; }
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

public sealed class SupplierInspectionPhoto
{
    public Guid Id { get; set; }
    public Guid SupplierInspectionId { get; set; }
    public string? ItemId { get; set; }
    public string FileKey { get; set; } = "";
    public string ContentType { get; set; } = "image/jpeg";
    public long Size { get; set; }
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public Guid UploadedById { get; set; }
}
