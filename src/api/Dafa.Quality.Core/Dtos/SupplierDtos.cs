using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Core.Dtos;

// Supplier portal (T19, R3). Mirrors src/web/src/api/types.ts. These shapes never carry costs,
// internal comments, inspector or approver names, or data of another supplier.

public sealed class SupplierSummaryDto
{
    public string SupplierName { get; set; } = "";
    /// <summary>Escalated CAPAs that are not closed.</summary>
    public int OpenCapas { get; set; }
    /// <summary>Of those: open or in progress and not answered by the supplier yet.</summary>
    public int CapasToAnswer { get; set; }
    /// <summary>Open actions owned by the supplier's users.</summary>
    public int OpenActions { get; set; }
    /// <summary>Inspections shared in the last 90 days, and how many of them failed.</summary>
    public int InspectionsShared { get; set; }
    public int InspectionsFailed { get; set; }
}

public sealed class SupplierInspectionSummaryDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string SiteName { get; set; } = "";
    public string InspectionTypeName { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public decimal LotSize { get; set; }
    public int SampleSize { get; set; }
    public string Status { get; set; } = "";
    public string Result { get; set; } = "";
    public int DefectCount { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public DateTime SharedAt { get; set; }
}

public sealed class SupplierAnswerDto
{
    public string ItemId { get; set; } = "";
    public string Outcome { get; set; } = "";
    public decimal? NumberValue { get; set; }
    public string? TextValue { get; set; }
    public List<string> Choices { get; set; } = new();
    public string? Comment { get; set; }
}

public sealed class SupplierDefectDto
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public string InspectionNumber { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string? ItemId { get; set; }
    /// <summary>Catalogue name in the reader's language, or empty for a defect described in free text only.</summary>
    public string DefectTypeName { get; set; } = "";
    public string Description { get; set; } = "";
    public string Severity { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Disposition { get; set; } = "";
    public DateTime CreatedAt { get; set; }
}

public sealed class SupplierPhotoDto
{
    public Guid Id { get; set; }
    public string? ItemId { get; set; }
    public Guid? DefectId { get; set; }
    public string? Caption { get; set; }
    public bool Annotated { get; set; }
    public DateTime UploadedAt { get; set; }
}

public sealed class SupplierInspectionDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string SiteName { get; set; } = "";
    public string InspectionTypeName { get; set; } = "";
    public string OrderKind { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string TemplateName { get; set; } = "";
    public TemplateContent Content { get; set; } = new();
    public decimal LotSize { get; set; }
    public int SampleSize { get; set; }
    public string Status { get; set; } = "";
    public string Result { get; set; } = "";
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public DateTime SharedAt { get; set; }
    public List<SupplierAnswerDto> Answers { get; set; } = new();
    public List<SupplierDefectDto> Defects { get; set; } = new();
    public List<SupplierPhotoDto> Photos { get; set; } = new();
    public List<SeverityCountDto> Counts { get; set; } = new();
    /// <summary>Release 4: the score, and the items conditional logic left out.</summary>
    public ScoreDto? Score { get; set; }
    public List<string> HiddenItemIds { get; set; } = new();
    /// <summary>Escalated CAPAs raised from this inspection.</summary>
    public List<SupplierCapaSummaryDto> Capas { get; set; } = new();
}

public sealed class SupplierInspectionQuery
{
    public string? Q { get; set; }
    public string? Result { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class SupplierDefectQuery
{
    public string? Q { get; set; }
    public string? Severity { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class SupplierCapaQuery
{
    /// <summary>Comma-separated statuses; empty = all.</summary>
    public string? Status { get; set; }
    /// <summary>Text in the CAPA's number or title.</summary>
    public string? Q { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class SupplierCapaSummaryDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string SiteName { get; set; } = "";
    public string Status { get; set; } = "";
    public string Severity { get; set; } = "";
    public DateOnly DueDate { get; set; }
    public bool Overdue { get; set; }
    public DateTime? EscalatedAt { get; set; }
    public string? SupplierReference { get; set; }
    public bool Answered { get; set; }
    public string? InspectionNumber { get; set; }
    public int ActionsTotal { get; set; }
    public int ActionsOpen { get; set; }
}

public sealed class SupplierCapaActionDto
{
    public Guid Id { get; set; }
    public string Kind { get; set; } = "";
    public string Description { get; set; } = "";
    public string OwnerName { get; set; } = "";
    public DateOnly DueDate { get; set; }
    public bool Done { get; set; }
    public bool Overdue { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? CompletionNote { get; set; }
    /// <summary>Owned by a user of the reader's supplier: they may change and complete it.</summary>
    public bool Mine { get; set; }
}

public sealed class SupplierCapaPermissionsDto
{
    /// <summary>Write the supplier's reference and response.</summary>
    public bool CanRespond { get; set; }
    /// <summary>Add actions, and change, complete or remove the supplier's own.</summary>
    public bool CanEditActions { get; set; }
}

public sealed class SupplierCapaDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Problem { get; set; } = "";
    public string? RootCause { get; set; }
    public string SiteName { get; set; } = "";
    public string Status { get; set; } = "";
    public string Severity { get; set; } = "";
    public DateOnly DueDate { get; set; }
    public bool Overdue { get; set; }
    /// <summary>DAFA's responsible person.</summary>
    public string ContactName { get; set; } = "";
    public string ContactEmail { get; set; } = "";
    /// <summary>Set only when that inspection is shared with the supplier.</summary>
    public Guid? InspectionId { get; set; }
    public string? InspectionNumber { get; set; }
    public string? DefectDescription { get; set; }
    public DateTime? EscalatedAt { get; set; }
    public string? SupplierReference { get; set; }
    public string? SupplierResponse { get; set; }
    public DateTime? SupplierRespondedAt { get; set; }
    public DateTime? ClosedAt { get; set; }
    public Guid Version { get; set; }
    public List<SupplierCapaActionDto> Actions { get; set; } = new();
    public SupplierCapaPermissionsDto Can { get; set; } = new();
}

public sealed class SupplierCapaUpdateInput
{
    public Guid Version { get; set; }
    public string? SupplierReference { get; set; }
    public string? SupplierResponse { get; set; }
}

public sealed class SupplierCapaActionInput
{
    /// <summary>Containment, Corrective or Preventive (default Corrective).</summary>
    public string? Kind { get; set; }
    public string Description { get; set; } = "";
    public DateOnly? DueDate { get; set; }
}
