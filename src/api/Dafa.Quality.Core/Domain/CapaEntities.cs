namespace Dafa.Quality.Core.Domain;

// CAPA (R2): corrective and preventive actions. Same persistence rules as Entities.cs.

/// <summary>Open → InProgress → Verification → Closed; verification can send it back to InProgress.</summary>
public enum CapaStatus
{
    Open,
    InProgress,
    Verification,
    Closed
}

/// <summary>What an action of a CAPA is for (brief §4: containment, corrective and preventive actions).</summary>
public enum CapaActionKind
{
    Containment,
    Corrective,
    Preventive
}

/// <summary>
/// A corrective and preventive action case, raised from a defect, from an inspection or on its own.
/// One internal responsible (the owner) per CAPA; each action has its own owner and due date.
/// A QC manager of the site verifies the effectiveness and closes it.
/// </summary>
public sealed class Capa
{
    public Guid Id { get; set; }
    /// <summary>CAPA-YYYY-NNNNN, unique.</summary>
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    /// <summary>The inspection it was raised from (also set when raised from a defect).</summary>
    public Guid? InspectionId { get; set; }
    /// <summary>The defect it was raised from.</summary>
    public Guid? DefectId { get; set; }
    public Guid? SupplierId { get; set; }
    public string Title { get; set; } = "";
    /// <summary>Problem description (what, where, how many).</summary>
    public string Problem { get; set; } = "";
    public string? RootCause { get; set; }
    public Severity Severity { get; set; } = Severity.Major;
    /// <summary>Internal responsible.</summary>
    public Guid OwnerId { get; set; }
    public DateOnly DueDate { get; set; }
    public CapaStatus Status { get; set; } = CapaStatus.Open;
    /// <summary>The internal responsible has escalated the issue to the supplier.</summary>
    public bool SupplierEscalated { get; set; }
    public DateTime? SupplierEscalatedAt { get; set; }
    /// <summary>The supplier's own reference (e.g. their 8D or complaint number).</summary>
    public string? SupplierReference { get; set; }
    /// <summary>The supplier's own answer (their root cause analysis, containment, comments), written by a supplier user.</summary>
    public string? SupplierResponse { get; set; }
    public DateTime? SupplierRespondedAt { get; set; }
    /// <summary>Note of the owner when sending it to verification.</summary>
    public string? VerificationNote { get; set; }
    /// <summary>Why verification sent it back (last time).</summary>
    public string? ReturnComment { get; set; }
    /// <summary>The QC manager's verification of effectiveness when closing.</summary>
    public string? ClosureComment { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime? StartedAt { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ClosedAt { get; set; }
    public Guid? ClosedById { get; set; }
    /// <summary>Release 4 (P07): the CAPA is worked as an 8D report (disciplines in CapaDisciplines).</summary>
    public bool EightD { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>Optimistic concurrency token, replaced on every save.</summary>
    public Guid Version { get; set; } = Guid.NewGuid();
}

public sealed class CapaAction
{
    public Guid Id { get; set; }
    public Guid CapaId { get; set; }
    public CapaActionKind Kind { get; set; } = CapaActionKind.Corrective;
    public string Description { get; set; } = "";
    public Guid OwnerId { get; set; }
    public DateOnly DueDate { get; set; }
    public DateTime? CompletedAt { get; set; }
    public Guid? CompletedById { get; set; }
    public string? CompletionNote { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
}
