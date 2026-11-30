namespace Dafa.Quality.Core.Dtos;

// Audit log, data retention and personal data (T20). Mirrors src/web/src/api/types.ts.

public sealed class AuditChangeDto
{
    public string Field { get; set; } = "";
    public string? Before { get; set; }
    public string? After { get; set; }
}

public sealed class AuditEventDto
{
    public Guid Id { get; set; }
    public DateTime At { get; set; }
    public Guid? UserId { get; set; }
    public string UserName { get; set; } = "";
    public string EntityType { get; set; } = "";
    public Guid? EntityId { get; set; }
    /// <summary>A readable name of the entity when it still exists (inspection or CAPA number, user name, ...).</summary>
    public string? EntityLabel { get; set; }
    /// <summary>The entity still exists, so the screen can link to it.</summary>
    public bool EntityExists { get; set; }
    public Guid? SiteId { get; set; }
    public string? SiteCode { get; set; }
    public string Action { get; set; } = "";
    public string Text { get; set; } = "";
    public List<AuditChangeDto> Changes { get; set; } = new();
}

/// <summary>Filters of the audit log (all optional). Dates are UTC days, both included.</summary>
public sealed class AuditQuery
{
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public Guid? UserId { get; set; }
    public string? Action { get; set; }
    public string? EntityType { get; set; }
    public Guid? EntityId { get; set; }
    /// <summary>An inspection or CAPA number (also part of one), or any text of the event's entity reference.</summary>
    public string? Reference { get; set; }
    public Guid? SiteId { get; set; }
    /// <summary>Free text in the details and the user name.</summary>
    public string? Q { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class AuditOptionDto
{
    public string Value { get; set; } = "";
    public string Label { get; set; } = "";
}

/// <summary>What the audit log filters offer: the actions and entity types that occur, and the users.</summary>
public sealed class AuditOptionsDto
{
    public List<string> Actions { get; set; } = new();
    public List<string> EntityTypes { get; set; } = new();
    public List<AuditOptionDto> Users { get; set; } = new();
}

// ----- Data retention -----

/// <summary>The retention periods. Nothing is deleted while <see cref="DeletionEnabled"/> is false.</summary>
public sealed class RetentionSettingsDto
{
    public bool DeletionEnabled { get; set; }
    /// <summary>Approved or closed inspections with their defects, photos and signatures, years after approval/closure (per type unless the type says otherwise).</summary>
    public int InspectionYears { get; set; }
    /// <summary>Closed CAPAs with their actions, years after closure.</summary>
    public int CapaYears { get; set; }
    public int NotificationMonths { get; set; }
    /// <summary>E-mails that were sent (or given up, or kept by the test outbox), days after they were created.</summary>
    public int OutboxDays { get; set; }
    /// <summary>Used, revoked and expired supplier invitations, days after that.</summary>
    public int InvitationDays { get; set; }
    /// <summary>Audit events, years; never shorter than the records they describe.</summary>
    public int AuditYears { get; set; }
    /// <summary>Release 4, batch I: closed customer complaints with their photos, years after closure.</summary>
    public int ComplaintYears { get; set; }
    /// <summary>Release 4, batch I: reviewed or cancelled supplier self-inspections, years after that (kept while their incoming inspection exists).</summary>
    public int SelfInspectionYears { get; set; }
}

public sealed class RetentionTypeDto
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public bool IsActive { get; set; }
    /// <summary>Null uses <see cref="RetentionSettingsDto.InspectionYears"/>.</summary>
    public int? Years { get; set; }
    /// <summary>ReviewThenDelete, DeleteAutomatically or Keep.</summary>
    public string Action { get; set; } = "ReviewThenDelete";
}

public sealed class RetentionTypeInput
{
    public Guid Id { get; set; }
    public int? Years { get; set; }
    public string Action { get; set; } = "ReviewThenDelete";
}

public sealed class RetentionInput
{
    public bool DeletionEnabled { get; set; }
    public int InspectionYears { get; set; }
    public int CapaYears { get; set; }
    public int NotificationMonths { get; set; }
    public int OutboxDays { get; set; }
    public int InvitationDays { get; set; }
    public int AuditYears { get; set; }
    /// <summary>Release 4, batch I; left out keeps the current value.</summary>
    public int? ComplaintYears { get; set; }
    public int? SelfInspectionYears { get; set; }
    /// <summary>Per inspection type; types left out keep their rule.</summary>
    public List<RetentionTypeInput> Types { get; set; } = new();
}

/// <summary>How many records of each kind are (or would be) removed.</summary>
public sealed class RetentionCountsDto
{
    public int Inspections { get; set; }
    public int Defects { get; set; }
    public int Photos { get; set; }
    public int Signatures { get; set; }
    public int Files { get; set; }
    public int Capas { get; set; }
    public int CapaActions { get; set; }
    public int Notifications { get; set; }
    public int OutboxMessages { get; set; }
    public int Invitations { get; set; }
    public int AuditEvents { get; set; }
    /// <summary>Release 4 (D1): superseded document revisions no inspection uses any more.</summary>
    public int DocumentRevisions { get; set; }
    /// <summary>Release 4, batch I: closed customer complaints and reviewed or cancelled self-inspections.</summary>
    public int Complaints { get; set; }
    public int SelfInspections { get; set; }

    public int Total => Inspections + Defects + Photos + Signatures + Capas + CapaActions + Notifications + OutboxMessages + Invitations + AuditEvents + DocumentRevisions + Complaints + SelfInspections;
}

public sealed class RetentionPreviewDto
{
    /// <summary>What the next daily run removes (automatic deletion; nothing while deletion is off).</summary>
    public RetentionCountsDto Next { get; set; } = new();
    /// <summary>Inspections past their period whose type says "review, then delete": removed only when an admin confirms.</summary>
    public int WaitingForReview { get; set; }
    /// <summary>Inspections past their period that are kept because a CAPA still refers to them.</summary>
    public int HeldByCapa { get; set; }
    public DateTime CalculatedAt { get; set; }
}

public sealed class RetentionOverviewDto
{
    public RetentionSettingsDto Settings { get; set; } = new();
    public RetentionSettingsDto Defaults { get; set; } = new();
    public List<RetentionTypeDto> Types { get; set; } = new();
    public RetentionPreviewDto Preview { get; set; } = new();
    public DateTime? LastRunAt { get; set; }
    public string? LastRunResult { get; set; }
}

public sealed class RetentionReviewItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string TypeName { get; set; } = "";
    public string SiteCode { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string Status { get; set; } = "";
    /// <summary>Approved or closed at (the start of the retention period).</summary>
    public DateTime CompletedAt { get; set; }
    public DateTime DueAt { get; set; }
}

public sealed class RetentionReviewDto
{
    public int Total { get; set; }
    public List<RetentionReviewItemDto> Items { get; set; } = new();
}

public sealed class RetentionConfirmInput
{
    public List<Guid> Ids { get; set; } = new();
}

public sealed class RetentionRunDto
{
    /// <summary>False when deletion is switched off (nothing was removed).</summary>
    public bool Ran { get; set; }
    public string Message { get; set; } = "";
    public RetentionCountsDto Removed { get; set; } = new();
    /// <summary>Inspections skipped because a file could not be deleted (tried again on the next run).</summary>
    public int Skipped { get; set; }
}
