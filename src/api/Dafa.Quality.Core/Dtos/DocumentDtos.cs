namespace Dafa.Quality.Core.Dtos;

// Release 4, batch G (D1): instruction documents.

public sealed class DocumentQuery
{
    public string? Q { get; set; }
    /// <summary>ProductType, InspectionType or Item: documents with at least one such link.</summary>
    public string? Linked { get; set; }
    /// <summary>NotRetired (default), Approved, InReview, Draft, ReviewDue, Retired or All.</summary>
    public string? Status { get; set; }
    public Guid? OwnerId { get; set; }
    /// <summary>A site id, or "group" for group documents.</summary>
    public string? Site { get; set; }
    /// <summary>Only documents with a revision the user may approve now.</summary>
    public bool WaitingForMe { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class DocumentLinkSummaryDto
{
    public string Target { get; set; } = "";
    public Guid TargetId { get; set; }
    public string Label { get; set; } = "";
    public bool Hidden { get; set; }
}

public sealed class DocumentListItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Kind { get; set; } = "";
    public Guid? SiteId { get; set; }
    /// <summary>Site code, or "Group".</summary>
    public string SiteCode { get; set; } = "";
    public Guid OwnerId { get; set; }
    public string OwnerName { get; set; } = "";
    /// <summary>Approved, ReviewDue, InReview, Draft or Retired.</summary>
    public string Status { get; set; } = "";
    public string? CurrentRevision { get; set; }
    public Guid? CurrentRevisionId { get; set; }
    public DateTime? EffectiveAt { get; set; }
    /// <summary>A revision in the works (draft or in review), when there is one.</summary>
    public string? PendingRevision { get; set; }
    public string? PendingStatus { get; set; }
    /// <summary>Approved and waiting for its effective date.</summary>
    public DateTime? PendingEffectiveAt { get; set; }
    /// <summary>pdf, docx, xlsx, jpg, png or heic of the English file shown in the list.</summary>
    public string? FileType { get; set; }
    public int? PageCount { get; set; }
    public List<DocumentLinkSummaryDto> Links { get; set; } = new();
    public bool RequiresRead { get; set; }
    public int ReadCount { get; set; }
    public int ReaderCount { get; set; }
    /// <summary>The current revision became effective in the last 30 days.</summary>
    public bool NewRevision { get; set; }
    public DateOnly? NextReviewDate { get; set; }
    public bool ShareWithSupplier { get; set; }
    public bool WaitingForMe { get; set; }
    public DateTime? RetiredAt { get; set; }
}

public sealed class DocumentSummaryDto
{
    public int Approved { get; set; }
    public int ApprovedSites { get; set; }
    public int WaitingForApproval { get; set; }
    public int WaitingForMe { get; set; }
    public int ReviewDue { get; set; }
    /// <summary>Read acknowledgements of current revisions that need one, in % (null when none needs one).</summary>
    public int? ReadPercent { get; set; }
}

public sealed class DocumentFileDto
{
    public Guid Id { get; set; }
    public string Language { get; set; } = "";
    public string FileName { get; set; } = "";
    public string ContentType { get; set; } = "";
    public string FileType { get; set; } = "";
    public long Size { get; set; }
    public DateTime UploadedAt { get; set; }
}

public sealed class DocumentRevisionDto
{
    public Guid Id { get; set; }
    public string Revision { get; set; } = "";
    public int Sequence { get; set; }
    public string Status { get; set; } = "";
    public string ChangeKind { get; set; } = "";
    public string ChangeNote { get; set; } = "";
    public DateOnly? PlannedEffective { get; set; }
    public DateTime? EffectiveAt { get; set; }
    public DateTime? SupersededAt { get; set; }
    public int? PageCount { get; set; }
    public DateTime CreatedAt { get; set; }
    public string CreatedByName { get; set; } = "";
    public Guid CreatedById { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string? ApprovedByName { get; set; }
    public string? ReturnComment { get; set; }
    public List<DocumentFileDto> Files { get; set; } = new();
    /// <summary>Inspections that recorded this revision (they keep it from being removed).</summary>
    public int InspectionCount { get; set; }
}

public sealed class DocumentApproverDto
{
    public Guid UserId { get; set; }
    public string Name { get; set; } = "";
    public string? JobTitle { get; set; }
    /// <summary>Waiting, Approved or Returned.</summary>
    public string Status { get; set; } = "Waiting";
    public DateTime? At { get; set; }
    public string? Comment { get; set; }
}

public sealed class DocumentLinkDto
{
    public Guid Id { get; set; }
    public string Target { get; set; } = "";
    public Guid TargetId { get; set; }
    public string Code { get; set; } = "";
    public string Label { get; set; } = "";
    public List<Guid> InspectionTypeIds { get; set; } = new();
    public bool Hidden { get; set; }
}

public sealed class DocumentChecklistLinkDto
{
    public Guid TemplateId { get; set; }
    public string TemplateName { get; set; } = "";
    public int TemplateVersion { get; set; }
    public string ItemText { get; set; } = "";
    public int Page { get; set; }
}

public sealed class DocumentReaderDto
{
    public Guid UserId { get; set; }
    public string Name { get; set; } = "";
    public string SiteCodes { get; set; } = "";
    public bool ProductionUser { get; set; }
    public bool Read { get; set; }
    public DateTime? ReadAt { get; set; }
    public string? ReadRevision { get; set; }
    /// <summary>Joined after the current revision became effective.</summary>
    public bool NewUser { get; set; }
}

public sealed class DocumentHistoryDto
{
    public DateTime At { get; set; }
    public string UserName { get; set; } = "";
    public string Action { get; set; } = "";
    public string Text { get; set; } = "";
}

public sealed class DocumentPermissionsDto
{
    public bool CanEdit { get; set; }
    public bool CanNewRevision { get; set; }
    public bool CanEditDraft { get; set; }
    public bool CanSubmit { get; set; }
    public bool CanApprove { get; set; }
    public bool CanReturn { get; set; }
    public bool CanDeleteDraft { get; set; }
    public bool CanRetire { get; set; }
    public bool CanRecordReview { get; set; }
    public bool CanRemind { get; set; }
    /// <summary>Older revisions can be opened (QC managers and admins).</summary>
    public bool CanOpenOlder { get; set; }
}

public sealed class DocumentDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Kind { get; set; } = "";
    public Guid? SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public List<Guid> UsedAtSiteIds { get; set; } = new();
    /// <summary>Codes of every site where the document applies.</summary>
    public List<string> SiteCodes { get; set; } = new();
    public Guid OwnerId { get; set; }
    public string OwnerName { get; set; } = "";
    public bool ShareWithSupplier { get; set; }
    public int ReviewMonths { get; set; }
    public DateOnly? NextReviewDate { get; set; }
    public DateTime? RetiredAt { get; set; }
    public string? RetiredReason { get; set; }
    public bool RequiresRead { get; set; }
    public string Status { get; set; } = "";
    public Guid? CurrentRevisionId { get; set; }
    /// <summary>The revision in the works (draft, in review, or approved and not yet effective).</summary>
    public Guid? PendingRevisionId { get; set; }
    public List<DocumentRevisionDto> Revisions { get; set; } = new();
    public List<DocumentApproverDto> Approvers { get; set; } = new();
    public List<DocumentLinkDto> Links { get; set; } = new();
    /// <summary>Items that get the document through a linked product type.</summary>
    public int ItemsViaProductTypes { get; set; }
    public List<DocumentChecklistLinkDto> ChecklistLinks { get; set; } = new();
    public List<DocumentReaderDto> Readers { get; set; } = new();
    public int ReadCount { get; set; }
    public List<DocumentHistoryDto> History { get; set; } = new();
    public DocumentPermissionsDto Can { get; set; } = new();
    public Guid Version { get; set; }
}

public sealed class CreateDocumentInput
{
    public string Title { get; set; } = "";
    public string Kind { get; set; } = "WorkInstruction";
    /// <summary>Null = group document.</summary>
    public Guid? SiteId { get; set; }
    public List<Guid>? UsedAtSiteIds { get; set; }
    public Guid? OwnerId { get; set; }
    public bool ShareWithSupplier { get; set; }
    /// <summary>Links to make right away (e.g. "Upload new" on a product type).</summary>
    public List<DocumentLinkInput>? Links { get; set; }
}

public sealed class UpdateDocumentInput
{
    public Guid Version { get; set; }
    public string Title { get; set; } = "";
    public string Kind { get; set; } = "WorkInstruction";
    public List<Guid>? UsedAtSiteIds { get; set; }
    public Guid OwnerId { get; set; }
    public bool ShareWithSupplier { get; set; }
    public int ReviewMonths { get; set; } = 24;
}

public sealed class RevisionInput
{
    public string? Revision { get; set; }
    public string ChangeKind { get; set; } = "Content";
    public string? ChangeNote { get; set; }
    /// <summary>Null = effective as soon as approved.</summary>
    public DateOnly? PlannedEffective { get; set; }
}

public sealed class DocumentLinkInput
{
    public string Target { get; set; } = "";
    public Guid TargetId { get; set; }
    public List<Guid>? InspectionTypeIds { get; set; }
    public bool Hidden { get; set; }
}

public sealed class DocumentCommentInput
{
    public string? Comment { get; set; }
}

public sealed class DocumentRetireInput
{
    public Guid Version { get; set; }
    public string? Reason { get; set; }
}

public sealed class DocumentReadInput
{
    public Guid RevisionId { get; set; }
    public Guid? InspectionId { get; set; }
}

/// <summary>What applies to a product type, inspection type or item (Settings pages).</summary>
public sealed class LinkedDocumentDto
{
    public Guid DocumentId { get; set; }
    public Guid? LinkId { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Kind { get; set; } = "";
    public string? FileType { get; set; }
    public string? Revision { get; set; }
    /// <summary>Approved, InReview, Draft, ReviewDue or Retired.</summary>
    public string Status { get; set; } = "";
    public List<Guid> InspectionTypeIds { get; set; } = new();
    public bool RequiresRead { get; set; }
    public bool Hidden { get; set; }
    /// <summary>Direct, ProductType or InspectionType: where the document comes from (items).</summary>
    public string Source { get; set; } = "Direct";
    public string? SourceLabel { get; set; }
}

/// <summary>Release 4 (D1): an instruction on an inspection, with the inspector's read state.</summary>
public sealed class InspectionInstructionDto
{
    public Guid DocumentId { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Kind { get; set; } = "";
    public Guid RevisionId { get; set; }
    public string Revision { get; set; } = "";
    public DateTime? EffectiveAt { get; set; }
    public string ChangeNote { get; set; } = "";
    public int? PageCount { get; set; }
    public string? FileType { get; set; }
    /// <summary>Languages with a file (en first).</summary>
    public List<string> Languages { get; set; } = new();
    public bool RequiresRead { get; set; }
    /// <summary>When the inspector's read that counts for this revision was given.</summary>
    public DateTime? ReadAt { get; set; }
    public string? ReadRevision { get; set; }
    /// <summary>The inspector read an earlier revision: show the change note.</summary>
    public bool Updated { get; set; }
    /// <summary>The revision is no longer the current one (a completed inspection keeps what applied).</summary>
    public bool Superseded { get; set; }
}

/// <summary>A document a supplier may see (shared, current approved revision).</summary>
public sealed class SupplierDocumentDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Kind { get; set; } = "";
    public Guid RevisionId { get; set; }
    public string Revision { get; set; } = "";
    public DateTime? EffectiveAt { get; set; }
    public string? FileType { get; set; }
    public List<string> Languages { get; set; } = new();
    public List<string> LinkedTo { get; set; } = new();
}
