using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Flow;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Documents;

/// <summary>
/// Release 4, batch G (D1): controlled instruction documents (Settings › Documents). A document
/// (DOC-&lt;site&gt;-####) has revisions A, B, C … that go Draft → In review → Approved →
/// Superseded. One approver: a QC manager of the document's site; admins (and group QC managers
/// who see every site) approve for every site; nobody approves their own upload. Inspectors see
/// only the current approved revision on their inspections and confirm "I have read this" for work
/// instructions. Suppliers only see documents shared with them. Every action is audited.
/// </summary>
public sealed class DocumentService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly IFileStore _files;
    private readonly DocumentNotifier _notifier;
    private readonly InspectionNotifier _inspectionNotifier;
    private readonly Settings.GeneralSettingsService _general;

    public DocumentService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock, IFileStore files, DocumentNotifier notifier,
        InspectionNotifier inspectionNotifier, Settings.GeneralSettingsService general)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
        _files = files;
        _notifier = notifier;
        _inspectionNotifier = inspectionNotifier;
        _general = general;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    // ----- Access -----

    private async Task<AccessProfile> InternalAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Instruction documents are internal.");
        return profile;
    }

    /// <summary>The library is for QC managers, management and admins; inspectors see documents on their inspections.</summary>
    public static bool CanSeeLibrary(AccessProfile p) => !p.IsExternal && (p.Has(AppRole.QcManager) || p.Has(AppRole.Management) || p.IsAdmin);

    private async Task<AccessProfile> LibraryAsync(CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(CanSeeLibrary(profile), "Only QC managers, management and administrators open the document library.");
        return profile;
    }

    public static bool CanSee(InstructionDocument d, AccessProfile p)
    {
        if (p.IsExternal)
        {
            return false;
        }
        if (p.SeesAllSites)
        {
            return true;
        }
        var sites = DocumentRules.Sites(d);
        return sites.Count == 0 || sites.Any(p.SiteIds.Contains);
    }

    /// <summary>Edit, upload and approve: a QC manager of the owning site; admins and group QC managers for every site.</summary>
    public static bool CanManage(InstructionDocument d, AccessProfile p) =>
        !p.IsExternal && (p.IsAdmin || (p.Has(AppRole.QcManager) && (d.SiteId is Guid s ? p.CanSeeSite(s) : p.SeesAllSites)));

    private static bool CanApprove(InstructionDocument d, DocumentRevision r, AccessProfile p) =>
        r.Status == RevisionStatus.InReview && CanManage(d, p) && r.CreatedById != p.UserId && d.RetiredAt is null;

    private async Task<InstructionDocument> FindAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var q = track ? _db.Documents : _db.Documents.AsNoTracking();
        var d = await q.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (d is null || !CanSee(d, profile))
        {
            throw new NotFoundException("The document was not found.");
        }
        return d;
    }

    private async Task<DocumentRevision> RevisionAsync(InstructionDocument d, Guid revisionId, CancellationToken ct) =>
        await _db.DocumentRevisions.FirstOrDefaultAsync(r => r.Id == revisionId && r.DocumentId == d.Id, ct)
        ?? throw new NotFoundException("The revision was not found.");

    private static void CheckVersion(InstructionDocument d, Guid version)
    {
        if (version != d.Version)
        {
            throw new ConflictException("Someone else changed this document. Reload to see the latest version.", ProblemTypes.Stale);
        }
    }

    // ----- Library -----

    private sealed class Library
    {
        public List<InstructionDocument> Docs = new();
        public List<DocumentRevision> Revisions = new();
        public List<DocumentFile> Files = new();
        public List<DocumentLink> Links = new();
        public List<DocumentRead> Reads = new();
        public List<AppUser> Readers = new();
        public Dictionary<Guid, List<Guid>> UserSites = new();
        public Dictionary<Guid, string> SiteCodes = new();
        public Dictionary<Guid, string> UserNames = new();
        public Dictionary<Guid, string> ProductTypes = new();
        public Dictionary<Guid, string> InspectionTypes = new();
        public Dictionary<Guid, string> Items = new();
    }

    private async Task<Library> LoadAsync(AccessProfile profile, CancellationToken ct, Guid? onlyId = null)
    {
        var lib = new Library();
        var docs = await (onlyId is Guid id ? _db.Documents.AsNoTracking().Where(d => d.Id == id) : _db.Documents.AsNoTracking()).ToListAsync(ct);
        lib.Docs = docs.Where(d => CanSee(d, profile)).ToList();
        var ids = lib.Docs.Select(d => d.Id).ToList();
        lib.Revisions = await _db.DocumentRevisions.AsNoTracking().Where(r => ids.Contains(r.DocumentId)).ToListAsync(ct);
        var revisionIds = lib.Revisions.Select(r => r.Id).ToList();
        lib.Files = await _db.DocumentFiles.AsNoTracking().Where(f => revisionIds.Contains(f.RevisionId)).ToListAsync(ct);
        lib.Links = await _db.DocumentLinks.AsNoTracking().Where(l => ids.Contains(l.DocumentId)).ToListAsync(ct);
        lib.Reads = await _db.DocumentReads.AsNoTracking().Where(r => ids.Contains(r.DocumentId)).ToListAsync(ct);
        var users = await _db.Users.AsNoTracking().Where(u => !u.IsExternal).ToListAsync(ct);
        lib.UserNames = users.ToDictionary(u => u.Id, u => u.Name);
        lib.Readers = users.Where(u => u.IsActive && (u.Roles.Has(AppRole.Inspector) || u.Roles.Has(AppRole.ProductionUser))).ToList();
        lib.UserSites = (await _db.UserSites.AsNoTracking().ToListAsync(ct)).GroupBy(us => us.UserId).ToDictionary(g => g.Key, g => g.Select(x => x.SiteId).ToList());
        lib.SiteCodes = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var productTypeIds = lib.Links.Where(l => l.Target == DocumentTarget.ProductType).Select(l => l.TargetId).ToList();
        lib.ProductTypes = await _db.ProductTypes.AsNoTracking().Where(p => productTypeIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.Name, ct);
        lib.InspectionTypes = await _db.InspectionTypes.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Name, ct);
        var itemIds = lib.Links.Where(l => l.Target == DocumentTarget.Item).Select(l => l.TargetId).ToList();
        lib.Items = await _db.Items.AsNoTracking().Where(i => itemIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Number, ct);
        return lib;
    }

    private static List<AppUser> ReadersOf(InstructionDocument d, Library lib)
    {
        var sites = DocumentRules.Sites(d);
        return lib.Readers.Where(u => sites.Count == 0 || (lib.UserSites.TryGetValue(u.Id, out var mine) && mine.Any(sites.Contains))).OrderBy(u => u.Name).ToList();
    }

    private string StatusOf(InstructionDocument d, DocumentRevision? current, DocumentRevision? pending)
    {
        if (d.RetiredAt is not null)
        {
            return "Retired";
        }
        if (current is not null)
        {
            return d.NextReviewDate is DateOnly due && due <= Today.AddDays(DocumentRules.ReviewReminderDays) ? "ReviewDue" : "Approved";
        }
        return pending?.Status == RevisionStatus.InReview ? "InReview" : pending?.Status == RevisionStatus.Approved ? "Approved" : "Draft";
    }

    private string SiteCode(InstructionDocument d, Library lib) => d.SiteId is Guid s ? lib.SiteCodes.GetValueOrDefault(s, "") : "Group";

    private string LinkLabel(DocumentLink l, Library lib) => l.Target switch
    {
        DocumentTarget.ProductType => lib.ProductTypes.GetValueOrDefault(l.TargetId, "?"),
        DocumentTarget.InspectionType => lib.InspectionTypes.GetValueOrDefault(l.TargetId, "?"),
        _ => lib.Items.GetValueOrDefault(l.TargetId, "?")
    };

    private DocumentListItemDto ToListItem(InstructionDocument d, Library lib, AccessProfile profile)
    {
        var now = _clock.UtcNow;
        var revisions = lib.Revisions.Where(r => r.DocumentId == d.Id).ToList();
        var current = DocumentRules.Current(revisions, now);
        var pending = DocumentRules.Pending(revisions, now);
        var shown = current ?? pending;
        var file = shown is null ? null : lib.Files.Where(f => f.RevisionId == shown.Id).OrderBy(f => f.Language).FirstOrDefault();
        var requiresRead = DocumentRules.RequiresRead(d.Kind);
        var readers = requiresRead && current is not null ? ReadersOf(d, lib) : new List<AppUser>();
        var read = current is null ? 0 : readers.Count(u => DocumentRules.ReadFor(current, revisions, lib.Reads.Where(r => r.DocumentId == d.Id && r.UserId == u.Id).ToList()) is not null);
        return new DocumentListItemDto
        {
            Id = d.Id,
            Number = d.Number,
            Title = d.Title,
            Kind = d.Kind.ToString(),
            SiteId = d.SiteId,
            SiteCode = SiteCode(d, lib),
            OwnerId = d.OwnerId,
            OwnerName = lib.UserNames.GetValueOrDefault(d.OwnerId, ""),
            Status = StatusOf(d, current, pending),
            CurrentRevision = current?.Revision,
            CurrentRevisionId = current?.Id,
            EffectiveAt = current?.EffectiveAt,
            PendingRevision = pending?.Revision,
            PendingStatus = pending?.Status.ToString(),
            PendingEffectiveAt = pending?.Status == RevisionStatus.Approved ? pending.EffectiveAt : null,
            FileType = file is null ? null : DocumentFileTypes.KeyOf(file.ContentType),
            PageCount = shown?.PageCount,
            Links = lib.Links.Where(l => l.DocumentId == d.Id).OrderBy(l => l.Target).Select(l => new DocumentLinkSummaryDto { Target = l.Target.ToString(), TargetId = l.TargetId, Label = LinkLabel(l, lib), Hidden = l.Hidden }).ToList(),
            RequiresRead = requiresRead,
            ReadCount = read,
            ReaderCount = readers.Count,
            NewRevision = current is not null && current.Sequence > 1 && current.EffectiveAt is DateTime at && at > now.AddDays(-30),
            NextReviewDate = d.NextReviewDate,
            ShareWithSupplier = d.ShareWithSupplier,
            WaitingForMe = pending is not null && CanApprove(d, pending, profile),
            RetiredAt = d.RetiredAt
        };
    }

    private IEnumerable<DocumentListItemDto> Filter(IEnumerable<DocumentListItemDto> rows, DocumentQuery query)
    {
        var status = string.IsNullOrWhiteSpace(query.Status) ? "NotRetired" : query.Status.Trim();
        rows = status switch
        {
            "All" => rows,
            "Retired" => rows.Where(r => r.Status == "Retired"),
            "Approved" => rows.Where(r => r.Status is "Approved" or "ReviewDue"),
            "InReview" => rows.Where(r => r.Status != "Retired" && (r.Status == "InReview" || r.PendingStatus == "InReview")),
            "Draft" => rows.Where(r => r.Status != "Retired" && (r.Status == "Draft" || r.PendingStatus == "Draft")),
            "ReviewDue" => rows.Where(r => r.Status == "ReviewDue"),
            _ => rows.Where(r => r.Status != "Retired")
        };
        if (!string.IsNullOrWhiteSpace(query.Linked) && Enum.TryParse<DocumentTarget>(query.Linked, true, out var target))
        {
            rows = rows.Where(r => r.Links.Any(l => l.Target == target.ToString()));
        }
        if (query.OwnerId is Guid owner)
        {
            rows = rows.Where(r => r.OwnerId == owner);
        }
        if (!string.IsNullOrWhiteSpace(query.Site))
        {
            rows = query.Site.Trim().Equals("group", StringComparison.OrdinalIgnoreCase)
                ? rows.Where(r => r.SiteId is null)
                : Guid.TryParse(query.Site, out var site) ? rows.Where(r => r.SiteId == site) : rows;
        }
        if (query.WaitingForMe)
        {
            rows = rows.Where(r => r.WaitingForMe);
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            rows = rows.Where(r => r.Number.Contains(text, StringComparison.OrdinalIgnoreCase) || r.Title.Contains(text, StringComparison.OrdinalIgnoreCase)
                || r.Links.Any(l => l.Label.Contains(text, StringComparison.OrdinalIgnoreCase)) || r.OwnerName.Contains(text, StringComparison.OrdinalIgnoreCase));
        }
        return rows;
    }

    public async Task<Paged<DocumentListItemDto>> ListAsync(DocumentQuery query, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var lib = await LoadAsync(profile, ct);
        var rows = Filter(lib.Docs.Select(d => ToListItem(d, lib, profile)), query)
            .OrderBy(r => r.WaitingForMe ? 0 : 1).ThenBy(r => r.Number, StringComparer.Ordinal).ToList();
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        return new Paged<DocumentListItemDto> { Page = page, PageSize = size, Total = rows.Count, Items = rows.Skip((page - 1) * size).Take(size).ToList() };
    }

    public async Task<DocumentSummaryDto> SummaryAsync(CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var lib = await LoadAsync(profile, ct);
        var rows = lib.Docs.Select(d => (Doc: d, Row: ToListItem(d, lib, profile))).Where(x => x.Row.Status != "Retired").ToList();
        var approved = rows.Where(x => x.Row.CurrentRevisionId is not null).ToList();
        var sites = new HashSet<Guid>();
        foreach (var (doc, _) in approved)
        {
            var s = DocumentRules.Sites(doc);
            foreach (var id in s.Count == 0 ? lib.SiteCodes.Keys.ToList() : s)
            {
                sites.Add(id);
            }
        }
        var needRead = approved.Where(x => x.Row.RequiresRead).ToList();
        var readers = needRead.Sum(x => x.Row.ReaderCount);
        return new DocumentSummaryDto
        {
            Approved = approved.Count,
            ApprovedSites = sites.Count,
            WaitingForApproval = rows.Count(x => x.Row.PendingStatus == "InReview"),
            WaitingForMe = rows.Count(x => x.Row.WaitingForMe),
            ReviewDue = rows.Count(x => x.Row.Status == "ReviewDue"),
            ReadPercent = readers == 0 ? null : (int)Math.Round(100.0 * needRead.Sum(x => x.Row.ReadCount) / readers)
        };
    }

    public async Task<byte[]> ExportCsvAsync(DocumentQuery query, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var lib = await LoadAsync(profile, ct);
        var rows = Filter(lib.Docs.Select(d => ToListItem(d, lib, profile)), query).OrderBy(r => r.Number, StringComparer.Ordinal).ToList();
        return Csv.Build(new[] { "Number", "Title", "Kind", "Site", "Owner", "Status", "Current revision", "Effective (UTC)", "Pending revision", "Pending status", "Linked to", "Read", "Readers", "Next review", "Shared with supplier" },
            rows.Select(r => new[]
            {
                r.Number, r.Title, r.Kind, r.SiteCode, r.OwnerName, r.Status, r.CurrentRevision ?? "", Csv.Time(r.EffectiveAt), r.PendingRevision ?? "", r.PendingStatus ?? "",
                string.Join(", ", r.Links.Select(l => l.Target + ": " + l.Label)), r.RequiresRead ? r.ReadCount.ToString(CultureInfo.InvariantCulture) : "",
                r.RequiresRead ? r.ReaderCount.ToString(CultureInfo.InvariantCulture) : "", r.NextReviewDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "", r.ShareWithSupplier ? "Yes" : "No"
            }));
    }

    // ----- Detail -----

    public async Task<DocumentDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        await FindAsync(id, profile, ct);
        return await ToDtoAsync(id, profile, ct);
    }

    private async Task<DocumentDto> ToDtoAsync(Guid id, AccessProfile profile, CancellationToken ct)
    {
        var lib = await LoadAsync(profile, ct, id);
        var d = lib.Docs.Single();
        var now = _clock.UtcNow;
        var revisions = lib.Revisions.OrderByDescending(r => r.Sequence).ToList();
        var current = DocumentRules.Current(revisions, now);
        var pending = DocumentRules.Pending(revisions, now);
        var revisionIds = revisions.Select(r => r.Id).ToList();
        var used = await _db.InspectionDocuments.AsNoTracking().Where(x => revisionIds.Contains(x.RevisionId)).GroupBy(x => x.RevisionId)
            .Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct);
        var manage = CanManage(d, profile);
        var requiresRead = DocumentRules.RequiresRead(d.Kind);

        // Approvers of the revision in review: the site's QC managers (or admins for a group document).
        var approvers = new List<DocumentApproverDto>();
        var reviewed = pending ?? current;
        if (reviewed is not null)
        {
            var steps = await _db.Approvals.AsNoTracking().Where(a => a.EntityType == "DocumentRevision" && a.EntityId == reviewed.Id).OrderBy(a => a.At).ToListAsync(ct);
            var candidates = await ApproverIdsAsync(d, reviewed.CreatedById, ct);
            var ids = candidates.Concat(steps.Select(s => s.UserId)).Distinct().ToList();
            var people = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, ct);
            foreach (var uid in ids)
            {
                var step = steps.LastOrDefault(s => s.UserId == uid && !s.Superseded);
                if (!people.TryGetValue(uid, out var u))
                {
                    continue;
                }
                approvers.Add(new DocumentApproverDto
                {
                    UserId = uid,
                    Name = u.Name,
                    JobTitle = u.JobTitle,
                    Status = step?.Decision ?? (reviewed.Status == RevisionStatus.InReview ? "Waiting" : "-"),
                    At = step?.At,
                    Comment = step?.Comment
                });
            }
            if (reviewed.Status != RevisionStatus.InReview)
            {
                approvers = approvers.Where(a => a.Status != "-").ToList();
            }
        }

        var readers = new List<DocumentReaderDto>();
        if (requiresRead && current is not null)
        {
            foreach (var u in ReadersOf(d, lib))
            {
                var mine = lib.Reads.Where(r => r.UserId == u.Id).ToList();
                var read = DocumentRules.ReadFor(current, revisions, mine);
                readers.Add(new DocumentReaderDto
                {
                    UserId = u.Id,
                    Name = u.Name,
                    SiteCodes = string.Join(", ", (lib.UserSites.GetValueOrDefault(u.Id) ?? new List<Guid>()).Select(s => lib.SiteCodes.GetValueOrDefault(s, "")).Where(c => c.Length > 0)),
                    ProductionUser = !u.Roles.Has(AppRole.Inspector) && u.Roles.Has(AppRole.ProductionUser),
                    Read = read is not null,
                    ReadAt = read?.ReadAt ?? mine.OrderByDescending(r => r.ReadAt).FirstOrDefault()?.ReadAt,
                    ReadRevision = read is not null ? revisions.FirstOrDefault(r => r.Id == read.RevisionId)?.Revision : null,
                    NewUser = current.EffectiveAt is DateTime eff && u.CreatedAt > eff
                });
            }
            readers = readers.OrderBy(r => r.Read ? 0 : 1).ThenBy(r => r.Name).ToList();
        }

        var linkedTypes = lib.Links.Where(l => l.Target == DocumentTarget.ProductType).Select(l => l.TargetId).ToList();
        var codes = await _db.ProductTypes.AsNoTracking().Where(p => linkedTypes.Contains(p.Id)).Select(p => p.Code).ToListAsync(ct);
        var viaTypes = codes.Count == 0 ? 0 : await _db.Items.AsNoTracking().CountAsync(i => i.ProductTypeCode != null && codes.Contains(i.ProductTypeCode), ct);
        var history = await _db.AuditEvents.AsNoTracking().Where(a => a.EntityType == "Document" && a.EntityId == d.Id).OrderByDescending(a => a.At).Take(100).ToListAsync(ct);
        var productTypeCodes = await _db.ProductTypes.AsNoTracking().Where(p => linkedTypes.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.Code, ct);
        var itemKeys = lib.Items.Keys.ToList();
        var itemNames = await _db.Items.AsNoTracking().Where(i => itemKeys.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Name, ct);

        return new DocumentDto
        {
            Id = d.Id,
            Number = d.Number,
            Title = d.Title,
            Kind = d.Kind.ToString(),
            SiteId = d.SiteId,
            SiteCode = SiteCode(d, lib),
            UsedAtSiteIds = DocumentRules.Ids(d.UsedAtSiteIds),
            SiteCodes = DocumentRules.Sites(d).Select(s => lib.SiteCodes.GetValueOrDefault(s, "")).Where(c => c.Length > 0).ToList(),
            OwnerId = d.OwnerId,
            OwnerName = lib.UserNames.GetValueOrDefault(d.OwnerId, ""),
            ShareWithSupplier = d.ShareWithSupplier,
            ReviewMonths = d.ReviewMonths,
            NextReviewDate = d.NextReviewDate,
            RetiredAt = d.RetiredAt,
            RetiredReason = d.RetiredReason,
            RequiresRead = requiresRead,
            Status = StatusOf(d, current, pending),
            CurrentRevisionId = current?.Id,
            PendingRevisionId = pending?.Id,
            Revisions = revisions.Select(r => new DocumentRevisionDto
            {
                Id = r.Id,
                Revision = r.Revision,
                Sequence = r.Sequence,
                Status = r.Status.ToString(),
                ChangeKind = r.ChangeKind.ToString(),
                ChangeNote = r.ChangeNote,
                PlannedEffective = r.PlannedEffective,
                EffectiveAt = r.EffectiveAt,
                SupersededAt = r.SupersededAt,
                PageCount = r.PageCount,
                CreatedAt = r.CreatedAt,
                CreatedById = r.CreatedById,
                CreatedByName = lib.UserNames.GetValueOrDefault(r.CreatedById, ""),
                SubmittedAt = r.SubmittedAt,
                ApprovedAt = r.ApprovedAt,
                ApprovedByName = r.ApprovedById is Guid a ? lib.UserNames.GetValueOrDefault(a) : null,
                ReturnComment = r.ReturnComment,
                InspectionCount = used.GetValueOrDefault(r.Id),
                Files = lib.Files.Where(f => f.RevisionId == r.Id).OrderBy(f => f.Language).Select(ToFileDto).ToList()
            }).ToList(),
            Approvers = approvers,
            Links = lib.Links.OrderBy(l => l.Target).ThenBy(l => LinkLabel(l, lib)).Select(l => new DocumentLinkDto
            {
                Id = l.Id,
                Target = l.Target.ToString(),
                TargetId = l.TargetId,
                Code = l.Target == DocumentTarget.ProductType ? productTypeCodes.GetValueOrDefault(l.TargetId, "") : l.Target == DocumentTarget.Item ? lib.Items.GetValueOrDefault(l.TargetId, "") : "",
                Label = l.Target == DocumentTarget.Item ? itemNames.GetValueOrDefault(l.TargetId, "") : LinkLabel(l, lib),
                InspectionTypeIds = DocumentRules.Ids(l.InspectionTypeIds),
                Hidden = l.Hidden
            }).ToList(),
            ItemsViaProductTypes = viaTypes,
            ChecklistLinks = await ChecklistLinksAsync(d.Id, ct),
            Readers = readers,
            ReadCount = readers.Count(r => r.Read),
            History = history.Select(h => new DocumentHistoryDto { At = h.At, UserName = h.UserName, Action = h.Action, Text = h.Text }).ToList(),
            Version = d.Version,
            Can = new DocumentPermissionsDto
            {
                CanEdit = manage && d.RetiredAt is null,
                CanNewRevision = manage && d.RetiredAt is null && pending is null,
                CanEditDraft = manage && d.RetiredAt is null && pending?.Status == RevisionStatus.Draft,
                CanSubmit = manage && d.RetiredAt is null && pending?.Status == RevisionStatus.Draft,
                CanApprove = pending is not null && CanApprove(d, pending, profile),
                CanReturn = pending is not null && pending.Status == RevisionStatus.InReview && CanManage(d, profile),
                CanDeleteDraft = manage && pending?.Status == RevisionStatus.Draft,
                CanRetire = manage && d.RetiredAt is null,
                CanRecordReview = manage && d.RetiredAt is null && current is not null,
                CanRemind = manage && d.RetiredAt is null && readers.Any(r => !r.Read),
                CanOpenOlder = true
            }
        };
    }

    private static DocumentFileDto ToFileDto(DocumentFile f) => new()
    {
        Id = f.Id,
        Language = f.Language.ToString().ToLowerInvariant(),
        FileName = f.FileName,
        ContentType = f.ContentType,
        FileType = DocumentFileTypes.KeyOf(f.ContentType),
        Size = f.Size,
        UploadedAt = f.UploadedAt
    };

    private async Task<List<DocumentChecklistLinkDto>> ChecklistLinksAsync(Guid documentId, CancellationToken ct)
    {
        var needle = "%" + documentId.ToString() + "%";
        var templates = await _db.Templates.AsNoTracking().Where(t => t.Status != TemplateStatus.Retired && EF.Functions.Like(t.ContentJson, needle)).ToListAsync(ct);
        var result = new List<DocumentChecklistLinkDto>();
        foreach (var t in templates)
        {
            foreach (var item in TemplateContent.Parse(t.ContentJson).AllItems.Where(i => i.HowToCheck?.DocumentId == documentId))
            {
                result.Add(new DocumentChecklistLinkDto { TemplateId = t.Id, TemplateName = t.Name, TemplateVersion = t.Version, ItemText = item.Text.En, Page = item.HowToCheck!.Page });
            }
        }
        return result;
    }

    /// <summary>
    /// Who is asked to approve: the QC managers of the owning site other than the uploader; when
    /// there is none (or for a group document), the admins and group QC managers.
    /// </summary>
    private async Task<List<Guid>> ApproverIdsAsync(InstructionDocument d, Guid uploaderId, CancellationToken ct)
    {
        if (d.SiteId is Guid site)
        {
            var managers = (await _inspectionNotifier.SiteManagersAsync(site, ct)).Where(id => id != uploaderId).ToList();
            if (managers.Count > 0)
            {
                return managers;
            }
        }
        var all = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal && u.Id != uploaderId).ToListAsync(ct);
        return all.Where(u => u.Roles.Has(AppRole.Admin) || (u.Roles.Has(AppRole.QcManager) && u.Roles.Has(AppRole.Management))).Select(u => u.Id).ToList();
    }

    // ----- Create and edit -----

    public async Task<DocumentDto> CreateAsync(CreateDocumentInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var v = new Validator();
        v.RequireText(input.Title, "title", "Title", 300);
        v.Require(Enum.TryParse<DocumentKind>(input.Kind, true, out var kind), "kind", "Choose the kind of document.");
        Site? site = null;
        if (input.SiteId is Guid siteId)
        {
            site = await _db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == siteId && s.IsActive, ct);
            v.Require(site is not null, "siteId", "Choose the site.");
        }
        v.ThrowIfInvalid();
        var probe = new InstructionDocument { SiteId = input.SiteId };
        Guard.Require(CanManage(probe, profile), input.SiteId is null
            ? "Only administrators and group QC managers create group documents."
            : "Only a QC manager of the site or an administrator creates documents for it.");
        var usedAt = await CleanSitesAsync(input.UsedAtSiteIds, input.SiteId, v, ct);
        var owner = input.OwnerId ?? profile.UserId;
        v.Require(await _db.Users.AnyAsync(u => u.Id == owner && u.IsActive && !u.IsExternal, ct), "ownerId", "Choose an active DAFA user as the owner.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        var d = new InstructionDocument
        {
            Id = Guid.NewGuid(),
            Title = input.Title.Trim(),
            Kind = kind,
            SiteId = input.SiteId,
            UsedAtSiteIds = DocumentRules.Store(usedAt),
            OwnerId = owner,
            ShareWithSupplier = input.ShareWithSupplier,
            ReviewMonths = DocumentRules.DefaultReviewMonths,
            CreatedAt = now,
            CreatedById = profile.UserId,
            UpdatedAt = now
        };
        var revision = new DocumentRevision { Id = Guid.NewGuid(), DocumentId = d.Id, Revision = "A", Sequence = 1, Status = RevisionStatus.Draft, CreatedAt = now, CreatedById = profile.UserId };
        var links = new List<DocumentLink>();
        foreach (var l in input.Links ?? new List<DocumentLinkInput>())
        {
            links.Add(await NewLinkAsync(d.Id, l, profile, v, ct));
        }
        v.ThrowIfInvalid();
        for (var attempt = 1; ; attempt++)
        {
            d.Number = await NextNumberAsync(site?.Code ?? "GR", ct);
            _db.Documents.Add(d);
            _db.DocumentRevisions.Add(revision);
            _db.DocumentLinks.AddRange(links);
            _audit.Record("Document", d.Id, "Created", $"Document {d.Number} \"{d.Title}\" created ({Label(kind)}, {(site?.Code ?? "group")}); revision A started as a draft.", Array.Empty<AuditChange>(), d.SiteId);
            try
            {
                await _db.SaveChangesAsync(ct);
                break;
            }
            catch (DbUpdateException) when (attempt < 3)
            {
                _db.DiscardChanges();
            }
        }
        return await ToDtoAsync(d.Id, profile, ct);
    }

    private async Task<string> NextNumberAsync(string siteCode, CancellationToken ct)
    {
        var key = "DOC-" + siteCode;
        var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        seq.Last++;
        return $"DOC-{siteCode}-{seq.Last:D4}";
    }

    private async Task<List<Guid>> CleanSitesAsync(List<Guid>? ids, Guid? own, Validator v, CancellationToken ct)
    {
        var list = (ids ?? new List<Guid>()).Distinct().Where(x => x != own).ToList();
        var known = await _db.Sites.AsNoTracking().Where(s => list.Contains(s.Id)).Select(s => s.Id).ToListAsync(ct);
        v.Require(list.All(known.Contains), "usedAtSiteIds", "Choose existing sites.");
        return list;
    }

    public async Task<DocumentDto> UpdateAsync(Guid id, UpdateDocumentInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanManage(d, profile) && d.RetiredAt is null, "Only a QC manager of the site or an administrator changes this document.");
        CheckVersion(d, input.Version);
        var v = new Validator();
        v.RequireText(input.Title, "title", "Title", 300);
        v.Require(Enum.TryParse<DocumentKind>(input.Kind, true, out var kind), "kind", "Choose the kind of document.");
        v.Require(input.ReviewMonths is >= 1 and <= 120, "reviewMonths", "Give a review cycle between 1 and 120 months.");
        v.Require(await _db.Users.AnyAsync(u => u.Id == input.OwnerId && u.IsActive && !u.IsExternal, ct), "ownerId", "Choose an active DAFA user as the owner.");
        var usedAt = await CleanSitesAsync(input.UsedAtSiteIds, d.SiteId, v, ct);
        v.ThrowIfInvalid();
        var sharedBefore = d.ShareWithSupplier;
        var sitesBefore = d.UsedAtSiteIds;
        d.Title = input.Title.Trim();
        d.Kind = kind;
        d.OwnerId = input.OwnerId;
        d.ShareWithSupplier = input.ShareWithSupplier;
        if (d.ReviewMonths != input.ReviewMonths && d.NextReviewDate is DateOnly next)
        {
            d.NextReviewDate = next.AddMonths(input.ReviewMonths - d.ReviewMonths);
        }
        d.ReviewMonths = input.ReviewMonths;
        d.UsedAtSiteIds = DocumentRules.Store(usedAt);
        _audit.Record("Document", d.Id, "Changed", $"Document {d.Number} changed.", siteId: d.SiteId);
        if (sharedBefore != d.ShareWithSupplier)
        {
            _audit.Record("Document", d.Id, d.ShareWithSupplier ? "Shared with suppliers" : "Sharing withdrawn",
                d.ShareWithSupplier ? $"Document {d.Number} is shared with suppliers (current approved revision only)." : $"Document {d.Number} is no longer shared with suppliers.", Array.Empty<AuditChange>(), d.SiteId);
        }
        if (sitesBefore != d.UsedAtSiteIds)
        {
            var codes = await _db.Sites.AsNoTracking().Where(s => usedAt.Contains(s.Id)).Select(s => s.Code).ToListAsync(ct);
            _audit.Record("Document", d.Id, "Sites changed", $"Document {d.Number} is also used at: {(codes.Count == 0 ? "no other site" : string.Join(", ", codes))}.", Array.Empty<AuditChange>(), d.SiteId);
        }
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    // ----- Revisions -----

    public async Task<DocumentDto> NewRevisionAsync(Guid id, RevisionInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanManage(d, profile) && d.RetiredAt is null, "Only a QC manager of the site or an administrator uploads new versions.");
        var revisions = await _db.DocumentRevisions.Where(r => r.DocumentId == d.Id).ToListAsync(ct);
        if (DocumentRules.Pending(revisions, _clock.UtcNow) is { } open)
        {
            throw new ConflictException($"Revision {open.Revision} is still {Label(open.Status)}. Finish or delete it first.");
        }
        var last = revisions.OrderByDescending(r => r.Sequence).FirstOrDefault();
        var label = string.IsNullOrWhiteSpace(input.Revision) ? DocumentRules.NextLetter(last?.Revision) : input.Revision.Trim();
        var v = new Validator();
        v.Require(!string.IsNullOrWhiteSpace(label), "revision", "Give the revision (the previous one is not a letter).");
        v.Require((label ?? "").Length <= 16, "revision", "The revision can be at most 16 characters.");
        v.Require(revisions.All(r => !string.Equals(r.Revision, label, StringComparison.OrdinalIgnoreCase)), "revision", "This revision already exists.");
        var changeKind = ParseChangeKind(input.ChangeKind, v);
        v.Require((input.ChangeNote ?? "").Length <= 2000, "changeNote", "The change note can be at most 2000 characters.");
        v.Require(input.PlannedEffective is null || input.PlannedEffective >= Today, "plannedEffective", "The effective date cannot be in the past.");
        v.ThrowIfInvalid();
        var r = new DocumentRevision
        {
            Id = Guid.NewGuid(),
            DocumentId = d.Id,
            Revision = label!,
            Sequence = (last?.Sequence ?? 0) + 1,
            Status = RevisionStatus.Draft,
            ChangeKind = changeKind,
            ChangeNote = (input.ChangeNote ?? "").Trim(),
            PlannedEffective = input.PlannedEffective,
            CreatedAt = _clock.UtcNow,
            CreatedById = profile.UserId
        };
        _db.DocumentRevisions.Add(r);
        d.UpdatedAt = _clock.UtcNow;
        _audit.Record("Document", d.Id, "Revision started", $"Revision {r.Revision} of {d.Number} started as a draft.", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    private static RevisionChangeKind ParseChangeKind(string? value, Validator v)
    {
        v.Require(Enum.TryParse<RevisionChangeKind>(value ?? "Content", true, out var kind), "changeKind", "Choose what kind of change it is.");
        return kind;
    }

    private async Task<(AccessProfile Profile, InstructionDocument Doc, DocumentRevision Revision)> DraftAsync(Guid id, Guid revisionId, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanManage(d, profile) && d.RetiredAt is null, "Only a QC manager of the site or an administrator changes drafts.");
        var r = await RevisionAsync(d, revisionId, ct);
        Guard.Require(r.Status == RevisionStatus.Draft, "Only a draft revision can be changed.");
        return (profile, d, r);
    }

    public async Task<DocumentDto> UpdateRevisionAsync(Guid id, Guid revisionId, RevisionInput input, CancellationToken ct)
    {
        var (profile, d, r) = await DraftAsync(id, revisionId, ct);
        var v = new Validator();
        var label = string.IsNullOrWhiteSpace(input.Revision) ? r.Revision : input.Revision.Trim();
        v.Require(label.Length <= 16, "revision", "The revision can be at most 16 characters.");
        v.Require(!await _db.DocumentRevisions.AnyAsync(x => x.DocumentId == d.Id && x.Id != r.Id && x.Revision == label, ct), "revision", "This revision already exists.");
        var changeKind = ParseChangeKind(input.ChangeKind, v);
        v.Require((input.ChangeNote ?? "").Length <= 2000, "changeNote", "The change note can be at most 2000 characters.");
        v.Require(input.PlannedEffective is null || input.PlannedEffective >= Today, "plannedEffective", "The effective date cannot be in the past.");
        v.ThrowIfInvalid();
        r.Revision = label;
        r.ChangeKind = changeKind;
        r.ChangeNote = (input.ChangeNote ?? "").Trim();
        r.PlannedEffective = input.PlannedEffective;
        d.UpdatedAt = _clock.UtcNow;
        _audit.Record("Document", d.Id, "Draft changed", $"Draft revision {r.Revision} of {d.Number}: {Label(r.ChangeKind)}, effective {(r.PlannedEffective is DateOnly p ? p.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "when approved")}.", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    /// <summary>Adds (or replaces) the file of a language on a draft revision. Validated by content; at most the system upload size.</summary>
    public async Task<DocumentDto> UploadFileAsync(Guid id, Guid revisionId, string? language, UploadedFile file, CancellationToken ct)
    {
        var (profile, d, r) = await DraftAsync(id, revisionId, ct);
        var v = new Validator();
        v.Require(Enum.TryParse<DocumentLanguage>(language ?? "En", true, out var lang) && Enum.IsDefined(lang), "language", "Choose English, Danish, Polish, Italian or Chinese.");
        var max = await _general.MaxUploadBytesAsync(ct);
        v.Require(file.Length > 0, "file", "The file is empty.");
        v.Require(file.Length <= max, "file", Settings.GeneralSettingsService.TooLarge("file", max));
        v.ThrowIfInvalid();
        var bytes = await ReadBoundedAsync(file.Content, max, ct);
        v.Require(bytes is not null, "file", Settings.GeneralSettingsService.TooLarge("file", max));
        v.ThrowIfInvalid();
        var type = DocumentFileTypes.Sniff(bytes!);
        v.Require(type is not null, "file", DocumentFileTypes.Accepted);
        v.ThrowIfInvalid();
        var name = DocumentRules.FileName(d.Number, r.Revision, lang, type!.Extension);
        string key;
        using (var stream = new MemoryStream(bytes!, writable: false))
        {
            key = await _files.SaveAsync($"documents/{d.Id:N}", name, type.ContentType, stream, ct);
        }
        var old = await _db.DocumentFiles.FirstOrDefaultAsync(f => f.RevisionId == r.Id && f.Language == lang, ct);
        if (old is not null)
        {
            _db.DocumentFiles.Remove(old);
            // The unique (revision, language) index: remove the old row before adding the new one.
            await _db.SaveChangesAsync(ct);
        }
        _db.DocumentFiles.Add(new DocumentFile
        {
            Id = Guid.NewGuid(),
            RevisionId = r.Id,
            Language = lang,
            FileName = name,
            ContentType = type.ContentType,
            Size = bytes!.Length,
            FileKey = key,
            UploadedAt = _clock.UtcNow,
            UploadedById = profile.UserId
        });
        if (lang == DocumentLanguage.En)
        {
            r.PageCount = type == DocumentFileTypes.Pdf ? DocumentFileTypes.PdfPages(bytes) : type.Key is "jpg" or "png" or "heic" ? (int?)1 : null;
        }
        d.UpdatedAt = _clock.UtcNow;
        _audit.Record("Document", d.Id, "File uploaded", $"{name} ({type.Key.ToUpperInvariant()}, {Size(bytes.Length)}) {(old is null ? "added to" : "replaced on")} revision {r.Revision}.", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        if (old is not null)
        {
            await DeleteQuietlyAsync(old.FileKey, ct);
        }
        return await ToDtoAsync(d.Id, profile, ct);
    }

    private static async Task<byte[]?> ReadBoundedAsync(Stream content, long max, CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int n;
        while ((n = await content.ReadAsync(chunk, ct)) > 0)
        {
            buffer.Write(chunk, 0, n);
            if (buffer.Length > max)
            {
                return null;
            }
        }
        return buffer.ToArray();
    }

    public async Task<DocumentDto> DeleteFileAsync(Guid id, Guid revisionId, Guid fileId, CancellationToken ct)
    {
        var (profile, d, r) = await DraftAsync(id, revisionId, ct);
        var f = await _db.DocumentFiles.FirstOrDefaultAsync(x => x.Id == fileId && x.RevisionId == r.Id, ct) ?? throw new NotFoundException("The file was not found.");
        _db.DocumentFiles.Remove(f);
        if (f.Language == DocumentLanguage.En)
        {
            r.PageCount = null;
        }
        d.UpdatedAt = _clock.UtcNow;
        _audit.Record("Document", d.Id, "File removed", $"{f.FileName} removed from draft revision {r.Revision}.", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        await DeleteQuietlyAsync(f.FileKey, ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    /// <summary>Draft → In review: needs the English master file and a change note; the approvers are notified.</summary>
    public async Task<DocumentDto> SubmitAsync(Guid id, Guid revisionId, CancellationToken ct)
    {
        var (profile, d, r) = await DraftAsync(id, revisionId, ct);
        var v = new Validator();
        v.Require(await _db.DocumentFiles.AnyAsync(f => f.RevisionId == r.Id && f.Language == DocumentLanguage.En, ct), "file", "Upload the English master file first.");
        v.Require(r.ChangeNote.Trim().Length >= 3, "changeNote", "Write a change note: it is shown to inspectors when they are asked to read the document.");
        v.Require(r.PlannedEffective is null || r.PlannedEffective >= Today, "plannedEffective", "The effective date cannot be in the past.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        r.Status = RevisionStatus.InReview;
        r.SubmittedAt = now;
        r.ReturnComment = null;
        d.UpdatedAt = now;
        var old = await _db.Approvals.Where(a => a.EntityType == "DocumentRevision" && a.EntityId == r.Id && !a.Superseded).ToListAsync(ct);
        old.ForEach(a => a.Superseded = true);
        _audit.Record("Document", d.Id, "Sent for approval", $"Revision {r.Revision} of {d.Number} sent for approval: {r.ChangeNote}", Array.Empty<AuditChange>(), d.SiteId);
        await _notifier.ApprovalAsync(d, r, await ApproverIdsAsync(d, r.CreatedById, ct), profile, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    public async Task<DocumentDto> ApproveAsync(Guid id, Guid revisionId, DocumentCommentInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        var r = await RevisionAsync(d, revisionId, ct);
        if (r.Status == RevisionStatus.InReview && r.CreatedById == profile.UserId && CanManage(d, profile))
        {
            throw new ForbiddenException("You cannot approve your own upload. Another QC manager of the site or an administrator approves it.");
        }
        Guard.Require(CanApprove(d, r, profile), "Only a QC manager of the site or an administrator approves a revision in review.");
        var v = new Validator();
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "The comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        r.Status = RevisionStatus.Approved;
        r.ApprovedAt = now;
        r.ApprovedById = profile.UserId;
        r.EffectiveAt = r.PlannedEffective is DateOnly planned && planned > Today ? planned.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc) : now;
        d.UpdatedAt = now;
        _db.Approvals.Add(new ApprovalRecord { Id = Guid.NewGuid(), EntityType = "DocumentRevision", EntityId = r.Id, Level = 1, Decision = "Approved", UserId = profile.UserId, At = now, Comment = Clean(input.Comment) });
        _audit.Record("Document", d.Id, "Approved", $"Revision {r.Revision} of {d.Number} approved{(r.EffectiveAt > now ? $", effective {r.EffectiveAt:yyyy-MM-dd}" : "")}{(Clean(input.Comment) is string c ? ": " + c : ".")}", Array.Empty<AuditChange>(), d.SiteId);
        await _notifier.DecidedAsync(d, r, true, input.Comment, profile, ct);
        if (r.EffectiveAt <= now)
        {
            var revisions = await _db.DocumentRevisions.Where(x => x.DocumentId == d.Id && x.Id != r.Id).ToListAsync(ct);
            revisions.Add(r);
            await BringIntoForceAsync(d, r, revisions, profile.UserId, ct);
        }
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    /// <summary>In review → Draft with a comment (any approver, or the uploader taking it back).</summary>
    public async Task<DocumentDto> ReturnAsync(Guid id, Guid revisionId, DocumentCommentInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        var r = await RevisionAsync(d, revisionId, ct);
        Guard.Require(r.Status == RevisionStatus.InReview && CanManage(d, profile), "Only a QC manager of the site or an administrator sends a revision in review back.");
        var v = new Validator();
        v.RequireText(input.Comment, "comment", "Comment", 2000);
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        r.Status = RevisionStatus.Draft;
        r.ReturnComment = input.Comment!.Trim();
        d.UpdatedAt = now;
        _db.Approvals.Add(new ApprovalRecord { Id = Guid.NewGuid(), EntityType = "DocumentRevision", EntityId = r.Id, Level = 1, Decision = "Returned", UserId = profile.UserId, At = now, Comment = r.ReturnComment });
        _audit.Record("Document", d.Id, "Sent back", $"Revision {r.Revision} of {d.Number} sent back to draft: {r.ReturnComment}", Array.Empty<AuditChange>(), d.SiteId);
        await _notifier.DecidedAsync(d, r, false, r.ReturnComment, profile, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    /// <summary>Deletes a draft revision and its files; a document whose only revision is that draft goes with it.</summary>
    public async Task<DocumentDto?> DeleteDraftAsync(Guid id, Guid revisionId, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanManage(d, profile), "Only a QC manager of the site or an administrator deletes drafts.");
        var r = await RevisionAsync(d, revisionId, ct);
        Guard.Require(r.Status == RevisionStatus.Draft, "Only a draft revision can be deleted. Approved and superseded revisions are kept.");
        var files = await _db.DocumentFiles.Where(f => f.RevisionId == r.Id).ToListAsync(ct);
        _db.DocumentFiles.RemoveRange(files);
        _db.DocumentRevisions.Remove(r);
        _db.Approvals.RemoveRange(await _db.Approvals.Where(a => a.EntityType == "DocumentRevision" && a.EntityId == r.Id).ToListAsync(ct));
        var others = await _db.DocumentRevisions.AnyAsync(x => x.DocumentId == d.Id && x.Id != r.Id, ct);
        if (!others)
        {
            _db.DocumentLinks.RemoveRange(await _db.DocumentLinks.Where(l => l.DocumentId == d.Id).ToListAsync(ct));
            _db.Documents.Remove(d);
            _audit.Record("Document", d.Id, "Deleted", $"Document {d.Number} \"{d.Title}\" deleted with its only draft (revision {r.Revision}).", Array.Empty<AuditChange>(), d.SiteId);
        }
        else
        {
            d.UpdatedAt = _clock.UtcNow;
            _audit.Record("Document", d.Id, "Draft deleted", $"Draft revision {r.Revision} of {d.Number} deleted with {files.Count} file(s).", Array.Empty<AuditChange>(), d.SiteId);
        }
        await _db.SaveChangesAsync(ct);
        foreach (var f in files)
        {
            await DeleteQuietlyAsync(f.FileKey, ct);
        }
        return others ? await ToDtoAsync(d.Id, profile, ct) : null;
    }

    public async Task<DocumentDto> RetireAsync(Guid id, DocumentRetireInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanManage(d, profile) && d.RetiredAt is null, "Only a QC manager of the site or an administrator retires this document.");
        CheckVersion(d, input.Version);
        var v = new Validator();
        v.Require((input.Reason ?? "").Length <= 1000, "reason", "The reason can be at most 1000 characters.");
        v.ThrowIfInvalid();
        d.RetiredAt = _clock.UtcNow;
        d.RetiredReason = Clean(input.Reason);
        _audit.Record("Document", d.Id, "Retired", $"Document {d.Number} retired{(d.RetiredReason is null ? "." : ": " + d.RetiredReason)} Inspectors no longer see it; every revision is kept.", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    /// <summary>The owner checked the document: the next periodic review moves one cycle on.</summary>
    public async Task<DocumentDto> RecordReviewAsync(Guid id, DocumentCommentInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require((CanManage(d, profile) || d.OwnerId == profile.UserId) && d.RetiredAt is null, "Only the owner, a QC manager of the site or an administrator records the review.");
        var v = new Validator();
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "The comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        d.NextReviewDate = Today.AddMonths(d.ReviewMonths);
        _audit.Record("Document", d.Id, "Reviewed", $"Periodic review of {d.Number} recorded; next review {d.NextReviewDate:yyyy-MM-dd}{(Clean(input.Comment) is string c ? ": " + c : ".")}", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    // ----- Coming into force -----

    /// <summary>
    /// An approved revision whose time has come: older approved revisions are superseded, the next
    /// review is set, and when it changes how to inspect, the readers are asked to read it again.
    /// The caller saves.
    /// </summary>
    public async Task BringIntoForceAsync(InstructionDocument d, DocumentRevision r, List<DocumentRevision> revisions, Guid? actorId, CancellationToken ct)
    {
        var superseded = new List<string>();
        foreach (var older in revisions.Where(x => x.Sequence < r.Sequence && x.Status == RevisionStatus.Approved))
        {
            older.Status = RevisionStatus.Superseded;
            older.SupersededAt = r.EffectiveAt;
            superseded.Add(older.Revision);
        }
        r.InForce = true;
        d.NextReviewDate = DateOnly.FromDateTime(r.EffectiveAt ?? _clock.UtcNow).AddMonths(d.ReviewMonths);
        d.UpdatedAt = _clock.UtcNow;
        _audit.Record("Document", d.Id, "Effective", $"Revision {r.Revision} of {d.Number} is effective{(superseded.Count > 0 ? $"; revision {string.Join(", ", superseded)} superseded" : "")}. Next review {d.NextReviewDate:yyyy-MM-dd}.", Array.Empty<AuditChange>(), d.SiteId);
        if (DocumentRules.RequiresRead(d.Kind) && r.ChangeKind == RevisionChangeKind.Content && d.RetiredAt is null)
        {
            await _notifier.ReadAsync(d, r, await ReaderIdsAsync(d, ct), actorId, reminder: false, ct);
        }
    }

    private async Task<List<Guid>> ReaderIdsAsync(InstructionDocument d, CancellationToken ct)
    {
        var sites = DocumentRules.Sites(d);
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal).ToListAsync(ct);
        var userSites = await _db.UserSites.AsNoTracking().ToListAsync(ct);
        return users.Where(u => (u.Roles.Has(AppRole.Inspector) || u.Roles.Has(AppRole.ProductionUser))
                && (sites.Count == 0 || userSites.Any(us => us.UserId == u.Id && sites.Contains(us.SiteId))))
            .Select(u => u.Id).ToList();
    }

    // ----- Links -----

    private async Task<DocumentLink> NewLinkAsync(Guid documentId, DocumentLinkInput input, AccessProfile profile, Validator v, CancellationToken ct)
    {
        var ok = Enum.TryParse<DocumentTarget>(input.Target, true, out var target);
        v.Require(ok, "target", "Link to a product type, an inspection type or an item.");
        if (ok)
        {
            var exists = target switch
            {
                DocumentTarget.ProductType => await _db.ProductTypes.AnyAsync(p => p.Id == input.TargetId, ct),
                DocumentTarget.InspectionType => await _db.InspectionTypes.AnyAsync(t => t.Id == input.TargetId, ct),
                _ => await _db.Items.AnyAsync(i => i.Id == input.TargetId, ct)
            };
            v.Require(exists, "targetId", "The product type, inspection type or item was not found.");
        }
        var types = (input.InspectionTypeIds ?? new List<Guid>()).Distinct().ToList();
        var known = await _db.InspectionTypes.AsNoTracking().Where(t => types.Contains(t.Id)).Select(t => t.Id).ToListAsync(ct);
        v.Require(types.All(known.Contains), "inspectionTypeIds", "Choose existing inspection types.");
        v.Require(!input.Hidden || target == DocumentTarget.Item, "hidden", "Only an item can hide a document.");
        return new DocumentLink
        {
            Id = Guid.NewGuid(),
            DocumentId = documentId,
            Target = target,
            TargetId = input.TargetId,
            InspectionTypeIds = target == DocumentTarget.InspectionType ? "|" : DocumentRules.Store(types),
            Hidden = input.Hidden,
            CreatedAt = _clock.UtcNow,
            CreatedById = profile.UserId
        };
    }

    /// <summary>Links the document (or changes the inspection types of an existing link).</summary>
    public async Task<DocumentDto> LinkAsync(Guid id, DocumentLinkInput input, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require((CanManage(d, profile) || profile.IsAdmin) && d.RetiredAt is null, "Only a QC manager of the site or an administrator links this document.");
        var v = new Validator();
        var link = await NewLinkAsync(d.Id, input, profile, v, ct);
        v.ThrowIfInvalid();
        var existing = await _db.DocumentLinks.FirstOrDefaultAsync(l => l.DocumentId == d.Id && l.Target == link.Target && l.TargetId == link.TargetId, ct);
        var label = await TargetLabelAsync(link.Target, link.TargetId, ct);
        if (existing is null)
        {
            _db.DocumentLinks.Add(link);
            _audit.Record("Document", d.Id, link.Hidden ? "Hidden on item" : "Linked", $"{(link.Hidden ? "Hidden on" : "Linked to")} {TargetName(link.Target)} {label}{await TypesTextAsync(link, ct)}.", Array.Empty<AuditChange>(), d.SiteId);
        }
        else
        {
            existing.InspectionTypeIds = link.InspectionTypeIds;
            existing.Hidden = link.Hidden;
            _audit.Record("Document", d.Id, "Link changed", $"Link to {TargetName(link.Target)} {label} changed{await TypesTextAsync(link, ct)}.", Array.Empty<AuditChange>(), d.SiteId);
        }
        d.UpdatedAt = _clock.UtcNow;
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    public async Task<DocumentDto> UnlinkAsync(Guid id, Guid linkId, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanManage(d, profile) || profile.IsAdmin, "Only a QC manager of the site or an administrator unlinks this document.");
        var link = await _db.DocumentLinks.FirstOrDefaultAsync(l => l.Id == linkId && l.DocumentId == d.Id, ct) ?? throw new NotFoundException("The link was not found.");
        _db.DocumentLinks.Remove(link);
        d.UpdatedAt = _clock.UtcNow;
        _audit.Record("Document", d.Id, "Unlinked", $"Unlinked from {TargetName(link.Target)} {await TargetLabelAsync(link.Target, link.TargetId, ct)}.", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    private static string TargetName(DocumentTarget t) => t switch
    {
        DocumentTarget.ProductType => "product type",
        DocumentTarget.InspectionType => "inspection type",
        _ => "item"
    };

    private async Task<string> TargetLabelAsync(DocumentTarget t, Guid id, CancellationToken ct) => t switch
    {
        DocumentTarget.ProductType => await _db.ProductTypes.AsNoTracking().Where(p => p.Id == id).Select(p => p.Code + " " + p.Name).FirstOrDefaultAsync(ct) ?? "?",
        DocumentTarget.InspectionType => await _db.InspectionTypes.AsNoTracking().Where(p => p.Id == id).Select(p => p.Name).FirstOrDefaultAsync(ct) ?? "?",
        _ => await _db.Items.AsNoTracking().Where(p => p.Id == id).Select(p => p.Number + " " + p.Name).FirstOrDefaultAsync(ct) ?? "?"
    };

    private async Task<string> TypesTextAsync(DocumentLink link, CancellationToken ct)
    {
        var ids = DocumentRules.Ids(link.InspectionTypeIds);
        if (link.Target == DocumentTarget.InspectionType || link.Hidden)
        {
            return "";
        }
        if (ids.Count == 0)
        {
            return " (all inspection types)";
        }
        var names = await _db.InspectionTypes.AsNoTracking().Where(t => ids.Contains(t.Id)).Select(t => t.Name).ToListAsync(ct);
        return " (" + string.Join(", ", names) + ")";
    }

    /// <summary>The documents on a product type, inspection type or item; an item also shows what it gets from its product type and the inspection types.</summary>
    public async Task<List<LinkedDocumentDto>> LinkedAsync(string target, Guid targetId, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        Guard.Require(Enum.TryParse<DocumentTarget>(target, true, out var t), "Unknown link target.");
        var lib = await LoadAsync(profile, ct);
        var now = _clock.UtcNow;
        var result = new List<LinkedDocumentDto>();
        void Add(DocumentLink l, string source, string? sourceLabel)
        {
            var d = lib.Docs.FirstOrDefault(x => x.Id == l.DocumentId);
            if (d is null || (d.RetiredAt is not null && source != "Direct"))
            {
                return;
            }
            var revisions = lib.Revisions.Where(r => r.DocumentId == d.Id).ToList();
            var current = DocumentRules.Current(revisions, now);
            var pending = DocumentRules.Pending(revisions, now);
            var shown = current ?? pending;
            var file = shown is null ? null : lib.Files.Where(f => f.RevisionId == shown.Id).OrderBy(f => f.Language).FirstOrDefault();
            result.Add(new LinkedDocumentDto
            {
                DocumentId = d.Id,
                LinkId = source == "Direct" ? l.Id : null,
                Number = d.Number,
                Title = d.Title,
                Kind = d.Kind.ToString(),
                FileType = file is null ? null : DocumentFileTypes.KeyOf(file.ContentType),
                Revision = shown?.Revision,
                Status = StatusOf(d, current, pending),
                InspectionTypeIds = DocumentRules.Ids(l.InspectionTypeIds),
                RequiresRead = DocumentRules.RequiresRead(d.Kind),
                Hidden = l.Hidden,
                Source = source,
                SourceLabel = sourceLabel
            });
        }
        foreach (var l in lib.Links.Where(l => l.Target == t && l.TargetId == targetId))
        {
            Add(l, "Direct", null);
        }
        if (t == DocumentTarget.Item)
        {
            var item = await _db.Items.AsNoTracking().FirstOrDefaultAsync(i => i.Id == targetId, ct) ?? throw new NotFoundException("The item was not found.");
            var hidden = lib.Links.Where(l => l.Target == DocumentTarget.Item && l.TargetId == targetId && l.Hidden).Select(l => l.DocumentId).ToHashSet();
            var code = (item.ProductTypeCode ?? "").Trim().ToUpperInvariant();
            var productType = code.Length == 0 ? null : await _db.ProductTypes.AsNoTracking().FirstOrDefaultAsync(p => p.Code == code, ct);
            if (productType is not null)
            {
                foreach (var l in lib.Links.Where(l => l.Target == DocumentTarget.ProductType && l.TargetId == productType.Id && !hidden.Contains(l.DocumentId)))
                {
                    Add(l, "ProductType", productType.Name);
                }
            }
            foreach (var l in lib.Links.Where(l => l.Target == DocumentTarget.InspectionType && !hidden.Contains(l.DocumentId)))
            {
                Add(l, "InspectionType", lib.InspectionTypes.GetValueOrDefault(l.TargetId));
            }
        }
        return result.OrderBy(r => r.Source == "Direct" ? 0 : r.Source == "ProductType" ? 1 : 2).ThenBy(r => r.Number, StringComparer.Ordinal).ToList();
    }

    // ----- Reading -----

    /// <summary>"I have read this" for the current approved revision (or the one recorded on the user's inspection).</summary>
    public async Task<DateTime> ReadAsync(Guid id, DocumentReadInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var d = await _db.Documents.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id, ct);
        if (d is null || !CanSee(d, profile))
        {
            throw new NotFoundException("The document was not found.");
        }
        var revisions = await _db.DocumentRevisions.AsNoTracking().Where(r => r.DocumentId == d.Id).ToListAsync(ct);
        var r = revisions.FirstOrDefault(x => x.Id == input.RevisionId) ?? throw new NotFoundException("The revision was not found.");
        var current = DocumentRules.Current(revisions, _clock.UtcNow);
        var recorded = input.InspectionId is Guid iid && await _db.InspectionDocuments.AnyAsync(x => x.InspectionId == iid && x.RevisionId == r.Id, ct)
            && await _db.Inspections.AnyAsync(i => i.Id == iid && i.InspectorId == profile.UserId, ct);
        Guard.Require(r.Id == current?.Id || recorded, "Only the current approved revision can be confirmed.");
        var existing = await _db.DocumentReads.AsNoTracking().FirstOrDefaultAsync(x => x.RevisionId == r.Id && x.UserId == profile.UserId, ct);
        if (existing is not null)
        {
            return existing.ReadAt;
        }
        var now = _clock.UtcNow;
        _db.DocumentReads.Add(new DocumentRead { Id = Guid.NewGuid(), DocumentId = d.Id, RevisionId = r.Id, UserId = profile.UserId, ReadAt = now, InspectionId = input.InspectionId });
        string? number = null;
        if (input.InspectionId is Guid inspectionId)
        {
            number = await _db.Inspections.AsNoTracking().Where(i => i.Id == inspectionId).Select(i => i.Number).FirstOrDefaultAsync(ct);
        }
        _audit.Record("Document", d.Id, "Read", $"{profile.Name} confirmed reading {d.Number} Rev {r.Revision}{(number is null ? "" : " on " + number)}.", Array.Empty<AuditChange>(), d.SiteId);
        if (input.InspectionId is Guid insp && number is not null)
        {
            _audit.Record("Inspection", insp, "Instruction read", $"{profile.Name} confirmed reading {d.Number} Rev {r.Revision}.", Array.Empty<AuditChange>());
        }
        await _db.SaveChangesAsync(ct);
        return now;
    }

    /// <summary>Reminds the readers who have not confirmed the current revision.</summary>
    public async Task<DocumentDto> RemindAsync(Guid id, CancellationToken ct)
    {
        var profile = await LibraryAsync(ct);
        var d = await FindAsync(id, profile, ct);
        Guard.Require(CanManage(d, profile) && d.RetiredAt is null, "Only a QC manager of the site or an administrator sends reminders.");
        var dto = await ToDtoAsync(d.Id, profile, ct);
        var waiting = dto.Readers.Where(r => !r.Read).Select(r => r.UserId).ToList();
        var current = await _db.DocumentRevisions.AsNoTracking().FirstOrDefaultAsync(r => r.Id == dto.CurrentRevisionId, ct);
        if (waiting.Count == 0 || current is null)
        {
            return dto;
        }
        var sent = await _notifier.ReadAsync(d, current, waiting, profile.UserId, reminder: true, ct);
        _audit.Record("Document", d.Id, "Readers reminded", $"{sent} reader(s) reminded to read {d.Number} Rev {current.Revision}.", Array.Empty<AuditChange>(), d.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(d.Id, profile, ct);
    }

    public async Task<byte[]> ExportReadersAsync(Guid id, CancellationToken ct)
    {
        var dto = await GetAsync(id, ct);
        return Csv.Build(new[] { "Document", "Revision", "Reader", "Sites", "Read", "Read at (UTC)", "Read revision" },
            dto.Readers.Select(r => new[]
            {
                dto.Number, dto.Revisions.FirstOrDefault(x => x.Id == dto.CurrentRevisionId)?.Revision ?? "", r.Name, r.SiteCodes, r.Read ? "Yes" : "No",
                r.Read ? Csv.Time(r.ReadAt) : "", r.ReadRevision ?? ""
            }));
    }

    // ----- Files -----

    public sealed record OpenedFile(Stream Content, DocumentFileType Type, string FileName);

    /// <summary>
    /// A file of a revision in the requested language (English when there is none). QC managers,
    /// management and admins open every revision; other internal users only the current approved
    /// revision of a document of their sites, or the revision recorded on an inspection they can see.
    /// </summary>
    public async Task<OpenedFile> OpenAsync(Guid id, Guid revisionId, string? language, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var d = await _db.Documents.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id, ct);
        if (d is null || !CanSee(d, profile))
        {
            throw new NotFoundException("The document was not found.");
        }
        var revisions = await _db.DocumentRevisions.AsNoTracking().Where(r => r.DocumentId == d.Id).ToListAsync(ct);
        var r = revisions.FirstOrDefault(x => x.Id == revisionId) ?? throw new NotFoundException("The revision was not found.");
        if (!CanSeeLibrary(profile))
        {
            var current = d.RetiredAt is null ? DocumentRules.Current(revisions, _clock.UtcNow) : null;
            var onInspection = await _db.InspectionDocuments.AsNoTracking().Where(x => x.RevisionId == r.Id)
                .Join(_db.Inspections.AsNoTracking(), x => x.InspectionId, i => i.Id, (x, i) => i.SiteId).Distinct().ToListAsync(ct);
            if (r.Id != current?.Id && !onInspection.Any(profile.CanSeeSite))
            {
                throw new NotFoundException("The revision was not found.");
            }
        }
        return await OpenFileAsync(d, r, language, ct);
    }

    private async Task<OpenedFile> OpenFileAsync(InstructionDocument d, DocumentRevision r, string? language, CancellationToken ct)
    {
        var files = await _db.DocumentFiles.AsNoTracking().Where(f => f.RevisionId == r.Id).ToListAsync(ct);
        DocumentFile? file = null;
        if (Enum.TryParse<DocumentLanguage>(language ?? "", true, out var lang))
        {
            file = files.FirstOrDefault(f => f.Language == lang);
        }
        file ??= files.FirstOrDefault(f => f.Language == DocumentLanguage.En) ?? files.FirstOrDefault() ?? throw new NotFoundException("The revision has no file.");
        var type = DocumentFileTypes.ByContentType(file.ContentType) ?? throw new NotFoundException("The file was not found.");
        return new OpenedFile(await _files.OpenAsync(file.FileKey, ct), type, file.FileName);
    }

    // ----- Supplier portal -----

    private async Task<AccessProfile> SupplierAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsSupplier, "This is for supplier users only.");
        return profile;
    }

    /// <summary>Documents DAFA shares with suppliers: their current approved revision only.</summary>
    public async Task<List<SupplierDocumentDto>> SupplierListAsync(CancellationToken ct)
    {
        await SupplierAsync(ct);
        var now = _clock.UtcNow;
        var docs = await _db.Documents.AsNoTracking().Where(d => d.ShareWithSupplier && d.RetiredAt == null).ToListAsync(ct);
        var ids = docs.Select(d => d.Id).ToList();
        var revisions = await _db.DocumentRevisions.AsNoTracking().Where(r => ids.Contains(r.DocumentId)).ToListAsync(ct);
        var links = await _db.DocumentLinks.AsNoTracking().Where(l => ids.Contains(l.DocumentId) && !l.Hidden).ToListAsync(ct);
        var productTypeIds = links.Where(l => l.Target == DocumentTarget.ProductType).Select(l => l.TargetId).ToList();
        var productTypes = await _db.ProductTypes.AsNoTracking().Where(p => productTypeIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.Name, ct);
        var itemIds = links.Where(l => l.Target == DocumentTarget.Item).Select(l => l.TargetId).ToList();
        var items = await _db.Items.AsNoTracking().Where(i => itemIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Number, ct);
        var result = new List<SupplierDocumentDto>();
        var currentIds = new List<Guid>();
        foreach (var d in docs)
        {
            var current = DocumentRules.Current(revisions.Where(r => r.DocumentId == d.Id), now);
            if (current is null)
            {
                continue;
            }
            currentIds.Add(current.Id);
            result.Add(new SupplierDocumentDto
            {
                Id = d.Id,
                Number = d.Number,
                Title = d.Title,
                Kind = d.Kind.ToString(),
                RevisionId = current.Id,
                Revision = current.Revision,
                EffectiveAt = current.EffectiveAt,
                LinkedTo = links.Where(l => l.DocumentId == d.Id && l.Target != DocumentTarget.InspectionType)
                    .Select(l => l.Target == DocumentTarget.ProductType ? productTypes.GetValueOrDefault(l.TargetId, "") : items.GetValueOrDefault(l.TargetId, ""))
                    .Where(x => x.Length > 0).ToList()
            });
        }
        var files = await _db.DocumentFiles.AsNoTracking().Where(f => currentIds.Contains(f.RevisionId)).ToListAsync(ct);
        foreach (var dto in result)
        {
            var mine = files.Where(f => f.RevisionId == dto.RevisionId).OrderBy(f => f.Language).ToList();
            dto.Languages = mine.Select(f => f.Language.ToString().ToLowerInvariant()).ToList();
            dto.FileType = mine.Count == 0 ? null : DocumentFileTypes.KeyOf(mine[0].ContentType);
        }
        return result.OrderBy(r => r.Number, StringComparer.Ordinal).ToList();
    }

    public async Task<OpenedFile> SupplierOpenAsync(Guid id, string? language, CancellationToken ct)
    {
        await SupplierAsync(ct);
        var d = await _db.Documents.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.ShareWithSupplier && x.RetiredAt == null, ct)
            ?? throw new NotFoundException("The document was not found.");
        var revisions = await _db.DocumentRevisions.AsNoTracking().Where(r => r.DocumentId == d.Id).ToListAsync(ct);
        var current = DocumentRules.Current(revisions, _clock.UtcNow) ?? throw new NotFoundException("The document was not found.");
        return await OpenFileAsync(d, current, language, ct);
    }

    // ----- Helpers -----

    private async Task DeleteQuietlyAsync(string key, CancellationToken ct)
    {
        try
        {
            await _files.DeleteAsync(key, ct);
        }
        catch (Exception) when (!ct.IsCancellationRequested)
        {
            // The row is gone; a stray file is harmless.
        }
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    private static string Size(long bytes) => bytes >= 1024 * 1024 ? (bytes / 1024d / 1024d).ToString("0.0", CultureInfo.InvariantCulture) + " MB" : Math.Max(1, bytes / 1024) + " KB";

    public static string Label(DocumentKind k) => k switch
    {
        DocumentKind.WorkInstruction => "work instruction",
        DocumentKind.PhotoGuide => "photo guide",
        DocumentKind.Drawing => "drawing",
        _ => "other"
    };

    private static string Label(RevisionStatus s) => s switch
    {
        RevisionStatus.InReview => "in review",
        _ => s.ToString().ToLowerInvariant()
    };

    private static string Label(RevisionChangeKind k) => k == RevisionChangeKind.Content ? "changes how to inspect" : "correction only";
}
