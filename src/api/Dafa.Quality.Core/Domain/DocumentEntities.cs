namespace Dafa.Quality.Core.Domain;

// Release 4, batch G (D1): controlled instruction documents with revisions, approval, links to
// product types, inspection types and items, and read acknowledgements. Same persistence rules as
// Entities.cs (plain Guid keys, no navigation properties, enums as strings, UTC times).

/// <summary>What a document is. Work instructions must be read ("I have read this") before an inspection is submitted.</summary>
public enum DocumentKind
{
    WorkInstruction,
    PhotoGuide,
    Drawing,
    Other
}

/// <summary>Draft → In review → Approved → Superseded.</summary>
public enum RevisionStatus
{
    Draft,
    InReview,
    Approved,
    Superseded
}

/// <summary>Changes how to inspect (readers must read again) or a correction only (earlier reads still count).</summary>
public enum RevisionChangeKind
{
    Content,
    Correction
}

/// <summary>The language of a file of a revision: English is the master, the others are optional copies.</summary>
public enum DocumentLanguage
{
    En,
    Da,
    Pl,
    It,
    Zh
}

/// <summary>What a document is linked to.</summary>
public enum DocumentTarget
{
    ProductType,
    InspectionType,
    Item
}

/// <summary>
/// A controlled document. Its number is DOC-&lt;site&gt;-#### (GR for group documents). The status
/// lives on its revisions; a document is retired as a whole.
/// </summary>
public sealed class InstructionDocument
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public DocumentKind Kind { get; set; } = DocumentKind.WorkInstruction;
    /// <summary>The owning site; null for a group document (all sites).</summary>
    public Guid? SiteId { get; set; }
    /// <summary>Further sites where the document is used ("|id|id|"); the owning site always applies.</summary>
    public string UsedAtSiteIds { get; set; } = "|";
    /// <summary>The document owner: gets the periodic review reminder.</summary>
    public Guid OwnerId { get; set; }
    /// <summary>Suppliers see the current approved revision only when this is on (default off).</summary>
    public bool ShareWithSupplier { get; set; }
    /// <summary>Months between periodic reviews (owner default: 24).</summary>
    public int ReviewMonths { get; set; } = 24;
    /// <summary>When the next periodic review is due (set when a revision becomes effective or a review is recorded).</summary>
    public DateOnly? NextReviewDate { get; set; }
    public DateTime? RetiredAt { get; set; }
    public string? RetiredReason { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public Guid Version { get; set; } = Guid.NewGuid();
}

/// <summary>One revision (A, B, C …) of a document with its change note and approval.</summary>
public sealed class DocumentRevision
{
    public Guid Id { get; set; }
    public Guid DocumentId { get; set; }
    /// <summary>A, B, C … (or the document's own scheme, e.g. a customer drawing revision).</summary>
    public string Revision { get; set; } = "A";
    /// <summary>Order of the revisions (1, 2, 3 …), independent of the label.</summary>
    public int Sequence { get; set; }
    public RevisionStatus Status { get; set; } = RevisionStatus.Draft;
    public RevisionChangeKind ChangeKind { get; set; } = RevisionChangeKind.Content;
    public string ChangeNote { get; set; } = "";
    /// <summary>Planned effective date; null = as soon as approved.</summary>
    public DateOnly? PlannedEffective { get; set; }
    /// <summary>When the revision became (or becomes) the current one: set on approval.</summary>
    public DateTime? EffectiveAt { get; set; }
    /// <summary>Set once the approved revision has come into force (older ones superseded, readers asked to read).</summary>
    public bool InForce { get; set; }
    /// <summary>When a later revision replaced it.</summary>
    public DateTime? SupersededAt { get; set; }
    /// <summary>Pages of the English PDF, when known (page links from checklist items).</summary>
    public int? PageCount { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime? SubmittedAt { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public Guid? ApprovedById { get; set; }
    /// <summary>The last "send back" comment (the revision is a draft again).</summary>
    public string? ReturnComment { get; set; }
}

/// <summary>A file of a revision in one language. Validated by its content; stored in the file store.</summary>
public sealed class DocumentFile
{
    public Guid Id { get; set; }
    public Guid RevisionId { get; set; }
    public DocumentLanguage Language { get; set; } = DocumentLanguage.En;
    public string FileName { get; set; } = "";
    /// <summary>The type found by content sniffing (never the browser's).</summary>
    public string ContentType { get; set; } = "";
    public long Size { get; set; }
    public string FileKey { get; set; } = "";
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public Guid UploadedById { get; set; }
}

/// <summary>Where a document applies: a product type, an inspection type or an item.</summary>
public sealed class DocumentLink
{
    public Guid Id { get; set; }
    public Guid DocumentId { get; set; }
    public DocumentTarget Target { get; set; }
    public Guid TargetId { get; set; }
    /// <summary>Product type and item links: only for these inspection types ("|id|"); "|" = all types.</summary>
    public string InspectionTypeIds { get; set; } = "|";
    /// <summary>Item links only: hides a product-type document on this item (e.g. the customer's own instruction replaces it).</summary>
    public bool Hidden { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
}

/// <summary>"I have read this": a user confirmed a revision.</summary>
public sealed class DocumentRead
{
    public Guid Id { get; set; }
    public Guid DocumentId { get; set; }
    public Guid RevisionId { get; set; }
    public Guid UserId { get; set; }
    public DateTime ReadAt { get; set; } = DateTime.UtcNow;
    /// <summary>The inspection the user confirmed it on, if any.</summary>
    public Guid? InspectionId { get; set; }
}

/// <summary>
/// The approved revision of a document that applied to an inspection: recorded when the inspection
/// starts and brought up to date when it is submitted, so the history shows what the inspector was told.
/// </summary>
public sealed class InspectionDocument
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public Guid DocumentId { get; set; }
    public Guid RevisionId { get; set; }
    public string Number { get; set; } = "";
    public string Title { get; set; } = "";
    public string Revision { get; set; } = "";
    public bool RequiresRead { get; set; }
    public DateTime RecordedAt { get; set; } = DateTime.UtcNow;
}
