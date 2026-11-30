namespace Dafa.Quality.Core.Dtos;

// CAPA (T16). Mirrors src/web/src/api/types.ts. Enums travel as strings; dates as yyyy-MM-dd.

public sealed class CapaListItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    /// <summary>Open, InProgress, Verification or Closed.</summary>
    public string Status { get; set; } = "";
    /// <summary>Critical, Major or Minor.</summary>
    public string Severity { get; set; } = "";
    public Guid OwnerId { get; set; }
    public string OwnerName { get; set; } = "";
    public DateOnly DueDate { get; set; }
    /// <summary>Not closed and the due date has passed.</summary>
    public bool Overdue { get; set; }
    public Guid? InspectionId { get; set; }
    public string? InspectionNumber { get; set; }
    public Guid? DefectId { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public bool SupplierEscalated { get; set; }
    public int ActionsTotal { get; set; }
    public int ActionsOpen { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? ClosedAt { get; set; }
}

public sealed class CapaActionDto
{
    public Guid Id { get; set; }
    /// <summary>Containment, Corrective or Preventive.</summary>
    public string Kind { get; set; } = "";
    public string Description { get; set; } = "";
    public Guid OwnerId { get; set; }
    public string OwnerName { get; set; } = "";
    public DateOnly DueDate { get; set; }
    public bool Done { get; set; }
    /// <summary>Not done, the CAPA is not closed and the due date has passed.</summary>
    public bool Overdue { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? CompletedByName { get; set; }
    public string? CompletionNote { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class CapaPermissionsDto
{
    /// <summary>Title, problem, root cause, severity, supplier fields.</summary>
    public bool CanEdit { get; set; }
    /// <summary>Owner and due date (QC manager of the site or admin).</summary>
    public bool CanAssign { get; set; }
    /// <summary>Add, change and remove actions.</summary>
    public bool CanEditActions { get; set; }
    public bool CanStart { get; set; }
    public bool CanSubmit { get; set; }
    /// <summary>Close (effective) or return to in progress (QC manager of the site or admin).</summary>
    public bool CanVerify { get; set; }
    public bool CanDelete { get; set; }
    /// <summary>Release 4 (P07): switch the 8D report on (owner, QC manager of the site, admin).</summary>
    public bool CanStartEightD { get; set; }
    /// <summary>Switch the 8D report off again (QC manager of the site or admin, while no discipline is done).</summary>
    public bool CanStopEightD { get; set; }
}

public sealed class CapaHistoryDto
{
    public DateTime At { get; set; }
    public string UserName { get; set; } = "";
    public string Action { get; set; } = "";
    public string Text { get; set; } = "";
}

public sealed class CapaDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public Guid? InspectionId { get; set; }
    public string? InspectionNumber { get; set; }
    public Guid? DefectId { get; set; }
    public string? DefectDescription { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string Title { get; set; } = "";
    public string Problem { get; set; } = "";
    public string? RootCause { get; set; }
    public string Severity { get; set; } = "";
    public Guid OwnerId { get; set; }
    public string OwnerName { get; set; } = "";
    public DateOnly DueDate { get; set; }
    public bool Overdue { get; set; }
    public string Status { get; set; } = "";
    public bool SupplierEscalated { get; set; }
    public DateTime? SupplierEscalatedAt { get; set; }
    public string? SupplierReference { get; set; }
    /// <summary>The supplier's answer, written in the supplier portal (R3).</summary>
    public string? SupplierResponse { get; set; }
    public DateTime? SupplierRespondedAt { get; set; }
    public string? VerificationNote { get; set; }
    public string? ReturnComment { get; set; }
    public string? ClosureComment { get; set; }
    public DateTime CreatedAt { get; set; }
    public string CreatedByName { get; set; } = "";
    public DateTime? StartedAt { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ClosedAt { get; set; }
    public string? ClosedByName { get; set; }
    public DateTime UpdatedAt { get; set; }
    public Guid Version { get; set; }
    public List<CapaActionDto> Actions { get; set; } = new();
    /// <summary>The audit trail of this CAPA, newest first.</summary>
    public List<CapaHistoryDto> History { get; set; } = new();
    /// <summary>Release 4 (P07): the CAPA is worked as an 8D report.</summary>
    public bool EightD { get; set; }
    /// <summary>D1 … D8 when <see cref="EightD"/> is on.</summary>
    public List<CapaDisciplineDto> Disciplines { get; set; } = new();
    public CapaPermissionsDto Can { get; set; } = new();
}

/// <summary>Release 4 (P07): one discipline of an 8D report.</summary>
public sealed class CapaDisciplineDto
{
    public Guid Id { get; set; }
    /// <summary>1 … 8.</summary>
    public int Step { get; set; }
    public Guid? OwnerId { get; set; }
    public string? OwnerName { get; set; }
    public DateOnly? DueDate { get; set; }
    /// <summary>NotStarted, InProgress or Done.</summary>
    public string Status { get; set; } = "NotStarted";
    public string? Text { get; set; }
    /// <summary>D1: the team.</summary>
    public List<Guid> TeamUserIds { get; set; } = new();
    public List<string> TeamNames { get; set; } = new();
    public bool Overdue { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? CompletedByName { get; set; }
    /// <summary>The signed-in user may change this discipline (text and status; owner and due date need <see cref="CanAssign"/>).</summary>
    public bool CanEdit { get; set; }
    public bool CanAssign { get; set; }
}

public sealed class CapaDisciplineInput
{
    public string? Text { get; set; }
    public string? Status { get; set; }
    public Guid? OwnerId { get; set; }
    public DateOnly? DueDate { get; set; }
    public List<Guid>? TeamUserIds { get; set; }
}

public sealed class CapaQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    /// <summary>One status or several separated by commas.</summary>
    public string? Status { get; set; }
    public Guid? OwnerId { get; set; }
    /// <summary>CAPAs the user owns or has an open action in.</summary>
    public bool Mine { get; set; }
    public bool Overdue { get; set; }
    public string? Severity { get; set; }
    public Guid? SupplierId { get; set; }
    public Guid? InspectionId { get; set; }
    public Guid? DefectId { get; set; }
    /// <summary>Created on or after (UTC day).</summary>
    public DateOnly? From { get; set; }
    /// <summary>Created on or before (UTC day).</summary>
    public DateOnly? To { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class CreateCapaInput
{
    /// <summary>Raise from a defect: site, inspection, supplier and severity come from it.</summary>
    public Guid? DefectId { get; set; }
    /// <summary>Raise from an inspection: site and supplier come from it.</summary>
    public Guid? InspectionId { get; set; }
    /// <summary>Needed for a standalone CAPA.</summary>
    public Guid? SiteId { get; set; }
    public string? Title { get; set; }
    public string? Problem { get; set; }
    public string? Severity { get; set; }
    public Guid? OwnerId { get; set; }
    public DateOnly? DueDate { get; set; }
    public Guid? SupplierId { get; set; }
}

public sealed class UpdateCapaInput
{
    public Guid Version { get; set; }
    public string? Title { get; set; }
    public string? Problem { get; set; }
    public string? RootCause { get; set; }
    public string? Severity { get; set; }
    public Guid? OwnerId { get; set; }
    public DateOnly? DueDate { get; set; }
    public Guid? SupplierId { get; set; }
    public bool SupplierEscalated { get; set; }
    public string? SupplierReference { get; set; }
}

public sealed class CapaActionInput
{
    public string? Kind { get; set; }
    public string? Description { get; set; }
    public Guid? OwnerId { get; set; }
    public DateOnly? DueDate { get; set; }
}

public sealed class CompleteCapaActionInput
{
    /// <summary>True marks the action done; false opens it again.</summary>
    public bool Done { get; set; } = true;
    public string? Note { get; set; }
}

public sealed class CapaTransitionInput
{
    public Guid Version { get; set; }
    public string? Comment { get; set; }
}

/// <summary>How to escalate a quality issue to a supplier: maintained by admins, shown on CAPAs with a supplier.</summary>
public sealed class SupplierEscalationTextDto
{
    public TextDto Text { get; set; } = new();
}
