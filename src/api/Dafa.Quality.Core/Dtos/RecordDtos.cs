namespace Dafa.Quality.Core.Dtos;

// Release 4, batch H: customer complaints (P18), supplier self-inspection (P15) and the defect photo
// gallery (P12). Mirrors src/web/src/api/types.ts. Enums travel as strings; dates as yyyy-MM-dd.

// ----- Customer complaints -----

public sealed class ComplaintListItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    /// <summary>Round 3, batch B: the customer of the customer list; null when not linked.</summary>
    public Guid? CustomerId { get; set; }
    /// <summary>The ERP customer number (customer id) when linked.</summary>
    public string? CustomerNo { get; set; }
    public string CustomerName { get; set; } = "";
    public string? CustomerReference { get; set; }
    public DateOnly ReceivedOn { get; set; }
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string LotNo { get; set; } = "";
    public Guid? DefectTypeId { get; set; }
    public string? SupplierName { get; set; }
    /// <summary>Critical, Major or Minor.</summary>
    public string Severity { get; set; } = "";
    /// <summary>Open, Investigating, Responded or Closed.</summary>
    public string Status { get; set; } = "";
    public Guid OwnerId { get; set; }
    public string OwnerName { get; set; } = "";
    public DateOnly ResponseDue { get; set; }
    /// <summary>Not answered yet and the response date has passed.</summary>
    public bool Overdue { get; set; }
    public bool? Justified { get; set; }
    /// <summary>Number of attached files.</summary>
    public int Attachments { get; set; }
    public string Description { get; set; } = "";
    public DateTime CreatedAt { get; set; }
}

/// <summary>A file attached to a complaint (round 3, batch B).</summary>
public sealed class ComplaintAttachmentDto
{
    public Guid Id { get; set; }
    public string FileName { get; set; } = "";
    public string ContentType { get; set; } = "";
    /// <summary>image, pdf, word, excel, powerpoint, email or text.</summary>
    public string Kind { get; set; } = "";
    public long Size { get; set; }
    /// <summary>The browser can show it (JPEG, PNG, WebP, GIF images and PDF).</summary>
    public bool Previewable { get; set; }
    public string? Caption { get; set; }
    public DateTime UploadedAt { get; set; }
    public string UploadedByName { get; set; } = "";
}

public sealed class ComplaintPermissionsDto
{
    public bool CanEdit { get; set; }
    /// <summary>Owner and due date (QC manager of the site or admin).</summary>
    public bool CanAssign { get; set; }
    public bool CanStart { get; set; }
    public bool CanRespond { get; set; }
    public bool CanClose { get; set; }
    /// <summary>Back to investigating from responded or closed (QC manager of the site or admin).</summary>
    public bool CanReopen { get; set; }
    /// <summary>Link inspections, raise or link an NCR and a CAPA, attach files.</summary>
    public bool CanLink { get; set; }
    /// <summary>Remove attached files (the rule of editing the complaint).</summary>
    public bool CanDeleteAttachments { get; set; }
    public bool CanRaiseCapa { get; set; }
}

public sealed class ComplaintDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    /// <summary>Round 3, batch B: the customer of the customer list; null when not linked.</summary>
    public Guid? CustomerId { get; set; }
    /// <summary>The ERP customer number (customer id) when linked.</summary>
    public string? CustomerNo { get; set; }
    public string CustomerName { get; set; } = "";
    public string? CustomerReference { get; set; }
    public DateOnly ReceivedOn { get; set; }
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string LotNo { get; set; } = "";
    public decimal? Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    public Guid? DefectTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string Description { get; set; } = "";
    public string Severity { get; set; } = "";
    public string Status { get; set; } = "";
    public Guid OwnerId { get; set; }
    public string OwnerName { get; set; } = "";
    public DateOnly ResponseDue { get; set; }
    public bool Overdue { get; set; }
    public bool? Justified { get; set; }
    public string? Response { get; set; }
    public DateTime? RespondedAt { get; set; }
    public string? ClosureComment { get; set; }
    public DateTime? ClosedAt { get; set; }
    public string? ClosedByName { get; set; }
    public LinkedRecordDto? Ncr { get; set; }
    public LinkedRecordDto? Capa { get; set; }
    public List<LinkedInspectionDto> Inspections { get; set; } = new();
    public List<ComplaintAttachmentDto> Attachments { get; set; } = new();
    public string CreatedByName { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public List<CapaHistoryDto> History { get; set; } = new();
    public Guid Version { get; set; }
    public ComplaintPermissionsDto Can { get; set; } = new();
}

public sealed class ComplaintQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    /// <summary>One status or several separated by commas.</summary>
    public string? Status { get; set; }
    public string? Severity { get; set; }
    /// <summary>Round 3, batch B: the customer (customer list id).</summary>
    public Guid? CustomerId { get; set; }
    /// <summary>Only complaints whose customer is (true) or is not (false) linked to the customer list.</summary>
    public bool? Linked { get; set; }
    public Guid? SupplierId { get; set; }
    public Guid? DefectTypeId { get; set; }
    /// <summary>Round 3, batch B: complaints whose defect type is in this category (dashboard drill-down).</summary>
    public Guid? DefectCategoryId { get; set; }
    /// <summary>Exact item number (dashboard drill-down).</summary>
    public string? ItemNo { get; set; }
    public Guid? OwnerId { get; set; }
    /// <summary>Complaints the user owns.</summary>
    public bool Mine { get; set; }
    public bool Overdue { get; set; }
    public Guid? InspectionId { get; set; }
    /// <summary>Received on or after.</summary>
    public DateOnly? From { get; set; }
    /// <summary>Received on or before.</summary>
    public DateOnly? To { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class ComplaintInput
{
    /// <summary>Create only.</summary>
    public Guid? SiteId { get; set; }
    /// <summary>Update only.</summary>
    public Guid Version { get; set; }
    /// <summary>
    /// Round 3, batch B: the customer from the site's customer list. Without it, the name is matched
    /// to the list; free text is only accepted for a site that has no customers yet, or when a
    /// complaint that is not linked keeps its old text.
    /// </summary>
    public Guid? CustomerId { get; set; }
    public string? CustomerName { get; set; }
    public string? CustomerReference { get; set; }
    public DateOnly? ReceivedOn { get; set; }
    public string? OrderNo { get; set; }
    public string? ItemNo { get; set; }
    public string? ItemName { get; set; }
    public string? LotNo { get; set; }
    public decimal? Quantity { get; set; }
    public string? Unit { get; set; }
    public Guid? DefectTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? Description { get; set; }
    public string? Severity { get; set; }
    public Guid? OwnerId { get; set; }
    public DateOnly? ResponseDue { get; set; }
    /// <summary>Create only: link this inspection (e.g. opened from an inspection).</summary>
    public Guid? InspectionId { get; set; }
}

public sealed class ComplaintRespondInput
{
    public Guid Version { get; set; }
    public bool? Justified { get; set; }
    public string? Response { get; set; }
}

/// <summary>Link a record by its number (QC-…, NCR-…, CAPA-…) or id.</summary>
public sealed class ComplaintLinkInput
{
    /// <summary>Inspection, Ncr or Capa.</summary>
    public string Kind { get; set; } = "Inspection";
    public string? Number { get; set; }
    public Guid? Id { get; set; }
}

public sealed class ComplaintNcrInput
{
    public decimal? Quantity { get; set; }
    public string? Location { get; set; }
}

// ----- Supplier self-inspection -----

public sealed class SelfInspectionListItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public Guid SupplierId { get; set; }
    public string SupplierName { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    public DateOnly? ShipDate { get; set; }
    public DateOnly DueDate { get; set; }
    /// <summary>Assigned, InProgress, Submitted, Accepted, Rejected or Cancelled.</summary>
    public string Status { get; set; } = "";
    /// <summary>None, Pass or Fail.</summary>
    public string Result { get; set; } = "";
    /// <summary>None, Reduced or Replace (decided when accepted).</summary>
    public string Relief { get; set; } = "";
    public bool Overdue { get; set; }
    public string TemplateName { get; set; } = "";
    public string? UsedByInspectionNumber { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class SelfInspectionAnswerDto
{
    public string ItemId { get; set; } = "";
    public string Outcome { get; set; } = "None";
    public decimal? NumberValue { get; set; }
    public string? TextValue { get; set; }
    public List<string> Choices { get; set; } = new();
    public string? Comment { get; set; }
}

public sealed class SelfInspectionPhotoDto
{
    public Guid Id { get; set; }
    public string? ItemId { get; set; }
    public DateTime UploadedAt { get; set; }
}

public sealed class SelfInspectionPermissionsDto
{
    /// <summary>Supplier: answer, add photos, submit.</summary>
    public bool CanAnswer { get; set; }
    public bool CanSubmit { get; set; }
    /// <summary>DAFA: accept, return for correction or reject a submitted self-inspection.</summary>
    public bool CanReview { get; set; }
    public bool CanCancel { get; set; }
}

public sealed class SelfInspectionDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string SiteName { get; set; } = "";
    public Guid SupplierId { get; set; }
    public string SupplierName { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    public DateOnly? ShipDate { get; set; }
    public DateOnly DueDate { get; set; }
    public bool Overdue { get; set; }
    public string? Instructions { get; set; }
    public Guid TemplateId { get; set; }
    public string TemplateName { get; set; } = "";
    public int TemplateVersion { get; set; }
    public Templates.TemplateContent Content { get; set; } = new();
    public string Status { get; set; } = "";
    public string Result { get; set; } = "";
    public string? PerformedBy { get; set; }
    public string? SupplierComment { get; set; }
    public string? ReturnComment { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ReviewedByName { get; set; }
    public string? ReviewComment { get; set; }
    public string Relief { get; set; } = "None";
    /// <summary>Internal only: the incoming inspection that followed the lot.</summary>
    public LinkedInspectionDto? UsedByInspection { get; set; }
    public List<SelfInspectionAnswerDto> Answers { get; set; } = new();
    public List<SelfInspectionPhotoDto> Photos { get; set; } = new();
    /// <summary>Items hidden by conditional logic.</summary>
    public List<string> HiddenItemIds { get; set; } = new();
    /// <summary>Why it cannot be submitted yet.</summary>
    public List<string> Missing { get; set; } = new();
    /// <summary>Supplier documents (shared with suppliers) that apply to the item.</summary>
    public List<SelfInspectionDocumentDto> Documents { get; set; } = new();
    public string CreatedByName { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    /// <summary>Internal only.</summary>
    public List<CapaHistoryDto> History { get; set; } = new();
    public Guid Version { get; set; }
    public SelfInspectionPermissionsDto Can { get; set; } = new();
}

public sealed class SelfInspectionDocumentDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Revision { get; set; } = "";
}

public sealed class SelfInspectionQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    public Guid? SupplierId { get; set; }
    /// <summary>One status or several separated by commas.</summary>
    public string? Status { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class CreateSelfInspectionInput
{
    public Guid? SiteId { get; set; }
    public Guid? SupplierId { get; set; }
    public Guid? TemplateId { get; set; }
    /// <summary>A purchase order from the order list fills order, item, supplier and quantity.</summary>
    public Guid? OrderId { get; set; }
    public string? OrderNo { get; set; }
    public string? ItemNo { get; set; }
    public string? ItemName { get; set; }
    public decimal? Quantity { get; set; }
    public string? Unit { get; set; }
    public DateOnly? ShipDate { get; set; }
    public DateOnly? DueDate { get; set; }
    public string? Instructions { get; set; }
}

public sealed class SelfInspectionReviewInput
{
    public Guid Version { get; set; }
    /// <summary>Accept, Return or Reject.</summary>
    public string Decision { get; set; } = "Accept";
    public string? Comment { get; set; }
}

public sealed class SelfInspectionSubmitInput
{
    public Guid Version { get; set; }
    public string? PerformedBy { get; set; }
    public string? Comment { get; set; }
}

public sealed class SelfInspectionRuleDto
{
    public Guid? SupplierId { get; set; }
    public Guid? ProductTypeId { get; set; }
    /// <summary>None, Reduced or Replace.</summary>
    public string Relief { get; set; } = "Reduced";
}

/// <summary>Settings › Self-inspection: what an accepted self-inspection does to the incoming inspection.</summary>
public sealed class SelfInspectionSettingsDto
{
    /// <summary>None, Reduced or Replace for suppliers and product types without a rule.</summary>
    public string DefaultRelief { get; set; } = "Reduced";
    /// <summary>Rules by supplier and/or product type; the most specific one applies.</summary>
    public List<SelfInspectionRuleDto> Rules { get; set; } = new();
    /// <summary>An accepted self-inspection gives relief to an incoming inspection started within this many days.</summary>
    public int ValidDays { get; set; } = 30;
}

/// <summary>Release 4 (P15): the supplier's self-inspections on the scorecard, kept apart from DAFA's own inspections.</summary>
public sealed class SelfInspectionScoreDto
{
    /// <summary>Reviewed (accepted or rejected) in the period.</summary>
    public int Reviewed { get; set; }
    public int Accepted { get; set; }
    public int Rejected { get; set; }
    public double? AcceptanceRate { get; set; }
    /// <summary>Accepted self-inspections whose incoming inspection then failed.</summary>
    public int Disagreements { get; set; }
}

// ----- Defect photo gallery -----

public sealed class GalleryQuery
{
    public Guid? SiteId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? ItemNo { get; set; }
    public Guid? ProductTypeId { get; set; }
    public Guid? DefectTypeId { get; set; }
    public string? Severity { get; set; }
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class GalleryPhotoDto
{
    public Guid PhotoId { get; set; }
    public Guid InspectionId { get; set; }
    public string InspectionNumber { get; set; } = "";
    public Guid DefectId { get; set; }
    public string DefectDescription { get; set; } = "";
    public Guid? DefectTypeId { get; set; }
    public string Severity { get; set; } = "";
    public string? SiteCode { get; set; }
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public Guid? ProductTypeId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string? Caption { get; set; }
    public bool Annotated { get; set; }
    public DateTime TakenAt { get; set; }
}
