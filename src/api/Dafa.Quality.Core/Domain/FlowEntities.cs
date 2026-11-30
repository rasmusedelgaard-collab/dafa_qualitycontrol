namespace Dafa.Quality.Core.Domain;

// Release 4, batch F: inspection flow (re-inspection, AQL switching, second approvals, concessions,
// non-conformance reports). Same persistence rules as Entities.cs.

/// <summary>ISO 2859-1 severity of inspection.</summary>
public enum AqlSeverity
{
    Normal,
    Tightened,
    Reduced
}

/// <summary>
/// Release 4 (P06): the switching state of one supplier, product type and inspection type
/// (ISO 2859-1 clause 9). Updated when a lot (an original inspection with AQL sampling) is completed.
/// </summary>
public sealed class AqlSwitchState
{
    public Guid Id { get; set; }
    public Guid SupplierId { get; set; }
    /// <summary>Null groups the lots of items without a product type.</summary>
    public Guid? ProductTypeId { get; set; }
    public Guid InspectionTypeId { get; set; }
    public AqlSeverity Severity { get; set; } = AqlSeverity.Normal;
    /// <summary>Five lots were not accepted while on tightened inspection: inspection should be discontinued (shown as a warning).</summary>
    public bool Discontinued { get; set; }
    /// <summary>The switching score of ISO 2859-1:1999 (9.3.3.2), counted on normal inspection.</summary>
    public int SwitchingScore { get; set; }
    /// <summary>Results of the latest lots on normal inspection, oldest first, at most five: A = accepted, R = not accepted.</summary>
    public string RecentLots { get; set; } = "";
    /// <summary>Consecutive accepted lots on tightened inspection.</summary>
    public int TightenedAccepted { get; set; }
    /// <summary>Lots not accepted since tightened inspection started (5 = discontinue).</summary>
    public int TightenedRejected { get; set; }
    public int LotCount { get; set; }
    public DateTime? LastLotAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public Guid Version { get; set; } = Guid.NewGuid();
}

/// <summary>One line of a switching state's history: a lot, a switch, or an admin override.</summary>
public sealed class AqlSwitchEvent
{
    public Guid Id { get; set; }
    public Guid StateId { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    /// <summary>Lot, Switch or Override.</summary>
    public string Kind { get; set; } = "Lot";
    public Guid? InspectionId { get; set; }
    public string? InspectionNumber { get; set; }
    public bool? Accepted { get; set; }
    public AqlSeverity SeverityBefore { get; set; }
    public AqlSeverity SeverityAfter { get; set; }
    public int ScoreAfter { get; set; }
    public string Text { get; set; } = "";
    public Guid? UserId { get; set; }
}

/// <summary>Release 4 (P22): one approval step of an inspection or a concession (first or second).</summary>
public sealed class ApprovalRecord
{
    public Guid Id { get; set; }
    /// <summary>Inspection or Concession.</summary>
    public string EntityType { get; set; } = "";
    public Guid EntityId { get; set; }
    /// <summary>1 = first approval, 2 = second approval.</summary>
    public int Level { get; set; }
    /// <summary>Approved, Returned or Rejected.</summary>
    public string Decision { get; set; } = "Approved";
    /// <summary>The result the approver gave (inspections).</summary>
    public InspectionResult? Result { get; set; }
    public Guid UserId { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public string? Comment { get; set; }
    /// <summary>Set when a later return or a new submission made this step void.</summary>
    public bool Superseded { get; set; }
}

public enum ConcessionStatus
{
    Requested,
    SecondApproval,
    Approved,
    Rejected,
    Withdrawn
}

/// <summary>
/// Release 4 (P22): a concession (deviation permit) to use material outside specification, approved
/// or rejected through the same approval steps as inspections. Linked to an inspection, defect or NCR.
/// </summary>
public sealed class Concession
{
    public Guid Id { get; set; }
    /// <summary>CON-YYYY-NNNNN.</summary>
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public Guid? InspectionId { get; set; }
    public Guid? DefectId { get; set; }
    public Guid? NcrId { get; set; }
    public Guid? SupplierId { get; set; }
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    /// <summary>Order or lot number.</summary>
    public string LotNo { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    /// <summary>What is outside specification and by how much.</summary>
    public string Deviation { get; set; } = "";
    public string Reason { get; set; } = "";
    public DateOnly? ValidUntil { get; set; }
    public decimal? ValidQuantity { get; set; }
    public bool CustomerApprovalNeeded { get; set; }
    public string? CustomerReference { get; set; }
    public ConcessionStatus Status { get; set; } = ConcessionStatus.Requested;
    public string? DecisionComment { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid RequestedById { get; set; }
    public DateTime? DecidedAt { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public Guid Version { get; set; } = Guid.NewGuid();
}

public enum NcrStatus
{
    Open,
    InReview,
    Decided,
    Closed
}

/// <summary>The roles of an NCR review board.</summary>
public enum BoardRole
{
    Quality,
    Production,
    Purchasing
}

/// <summary>
/// Release 4 (P14): a non-conformance report for material on hold: quantity and location, a review
/// by a small board, a final disposition, and links to the defect, a concession, a CAPA and a re-inspection.
/// </summary>
public sealed class Ncr
{
    public Guid Id { get; set; }
    /// <summary>NCR-YYYY-NNNNN.</summary>
    public string Number { get; set; } = "";
    public Guid SiteId { get; set; }
    public Guid? InspectionId { get; set; }
    public Guid? DefectId { get; set; }
    public Guid? SupplierId { get; set; }
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    /// <summary>Where the held material is (warehouse, bay, quarantine area).</summary>
    public string Location { get; set; } = "";
    public DateOnly HeldSince { get; set; }
    public string Description { get; set; } = "";
    public NcrStatus Status { get; set; } = NcrStatus.Open;
    /// <summary>UseAsIs, Rework, Scrap, ReturnToSupplier or Sort, once decided.</summary>
    public Disposition? Disposition { get; set; }
    public string? DecisionComment { get; set; }
    public DateTime? DecidedAt { get; set; }
    public Guid? DecidedById { get; set; }
    public Guid? ConcessionId { get; set; }
    public Guid? CapaId { get; set; }
    public Guid? ReinspectionId { get; set; }
    public string? ClosureComment { get; set; }
    public DateTime? ClosedAt { get; set; }
    public Guid? ClosedById { get; set; }
    /// <summary>Released to the supplier's users (default: not shared).</summary>
    public DateTime? SharedWithSupplierAt { get; set; }
    public Guid? SharedWithSupplierById { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public Guid Version { get; set; } = Guid.NewGuid();
}

/// <summary>One board member's place in an NCR review and their recommendation.</summary>
public sealed class NcrReview
{
    public Guid Id { get; set; }
    public Guid NcrId { get; set; }
    public BoardRole Role { get; set; }
    public Guid UserId { get; set; }
    public Disposition? Recommendation { get; set; }
    public string? Comment { get; set; }
    public DateTime? RespondedAt { get; set; }
}

/// <summary>Release 4 (P14): who sits on the NCR review board of a site, per board role.</summary>
public sealed class NcrBoardMember
{
    public Guid Id { get; set; }
    public Guid SiteId { get; set; }
    public BoardRole Role { get; set; }
    public Guid UserId { get; set; }
}
