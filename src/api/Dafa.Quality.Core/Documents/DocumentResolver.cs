using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Documents;

/// <summary>
/// Release 4 (D1): which approved instruction revisions apply to an inspection. A document applies
/// when it is not retired, has a current approved revision, applies at the inspection's site and is
/// linked to the inspection type, the item's product type (for the chosen inspection types) or the
/// item itself, unless the item hides it. Documents a checklist item links to as "How to check" apply too.
/// </summary>
public sealed class DocumentResolver
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;

    public DocumentResolver(IAppDbContext db, IClock clock)
    {
        _db = db;
        _clock = clock;
    }

    public sealed record Applicable(InstructionDocument Document, DocumentRevision Revision, List<DocumentRevision> Revisions, List<DocumentFile> Files);

    /// <summary>The documents that apply now, in number order.</summary>
    public async Task<List<Applicable>> ApplicableAsync(Guid siteId, Guid inspectionTypeId, Guid? productTypeId, string? itemNo, IEnumerable<Guid> checklistDocumentIds, CancellationToken ct)
    {
        var itemId = string.IsNullOrWhiteSpace(itemNo)
            ? (Guid?)null
            : await _db.Items.AsNoTracking().Where(x => x.Number == itemNo).Select(x => (Guid?)x.Id).FirstOrDefaultAsync(ct);
        var links = await _db.DocumentLinks.AsNoTracking()
            .Where(l => (l.Target == DocumentTarget.InspectionType && l.TargetId == inspectionTypeId)
                || (productTypeId != null && l.Target == DocumentTarget.ProductType && l.TargetId == productTypeId)
                || (itemId != null && l.Target == DocumentTarget.Item && l.TargetId == itemId))
            .ToListAsync(ct);
        var hidden = links.Where(l => l.Target == DocumentTarget.Item && l.Hidden).Select(l => l.DocumentId).ToHashSet();
        var ids = links.Where(l => !l.Hidden && (l.Target == DocumentTarget.InspectionType || DocumentRules.ForType(l, inspectionTypeId)))
            .Select(l => l.DocumentId)
            .Concat(checklistDocumentIds)
            .Where(id => !hidden.Contains(id))
            .Distinct().ToList();
        return await LoadAsync(ids, siteId, ct);
    }

    private async Task<List<Applicable>> LoadAsync(List<Guid> ids, Guid siteId, CancellationToken ct)
    {
        if (ids.Count == 0)
        {
            return new List<Applicable>();
        }
        var now = _clock.UtcNow;
        var docs = await _db.Documents.AsNoTracking().Where(d => ids.Contains(d.Id) && d.RetiredAt == null).ToListAsync(ct);
        docs = docs.Where(d => DocumentRules.AppliesAt(d, siteId)).ToList();
        var docIds = docs.Select(d => d.Id).ToList();
        var revisions = await _db.DocumentRevisions.AsNoTracking().Where(r => docIds.Contains(r.DocumentId)).ToListAsync(ct);
        var result = new List<Applicable>();
        foreach (var d in docs.OrderBy(d => d.Number, StringComparer.Ordinal))
        {
            var mine = revisions.Where(r => r.DocumentId == d.Id).ToList();
            var current = DocumentRules.Current(mine, now);
            if (current is not null)
            {
                result.Add(new Applicable(d, current, mine, new List<DocumentFile>()));
            }
        }
        await AddFilesAsync(result, ct);
        return result;
    }

    private async Task AddFilesAsync(List<Applicable> list, CancellationToken ct)
    {
        var revisionIds = list.Select(a => a.Revision.Id).ToList();
        if (revisionIds.Count == 0)
        {
            return;
        }
        var files = await _db.DocumentFiles.AsNoTracking().Where(f => revisionIds.Contains(f.RevisionId)).ToListAsync(ct);
        foreach (var a in list)
        {
            a.Files.AddRange(files.Where(f => f.RevisionId == a.Revision.Id).OrderBy(f => f.Language));
        }
    }

    /// <summary>The "How to check" documents of a checklist.</summary>
    public static IEnumerable<Guid> ChecklistDocuments(Templates.TemplateContent content) =>
        content.AllItems.Where(i => i.HowToCheck is not null).Select(i => i.HowToCheck!.DocumentId).Distinct();

    /// <summary>The instructions of an inspection: live while it can be edited, otherwise what was recorded.</summary>
    public async Task<List<InspectionInstructionDto>> InstructionsAsync(Inspection inspection, Templates.TemplateContent content, bool live, CancellationToken ct)
    {
        List<Applicable> items;
        var now = _clock.UtcNow;
        if (live)
        {
            items = await ApplicableAsync(inspection.SiteId, inspection.InspectionTypeId, inspection.ProductTypeId, inspection.ItemNo, ChecklistDocuments(content), ct);
        }
        else
        {
            var recorded = await _db.InspectionDocuments.AsNoTracking().Where(x => x.InspectionId == inspection.Id).ToListAsync(ct);
            var docIds = recorded.Select(r => r.DocumentId).ToList();
            var docs = await _db.Documents.AsNoTracking().Where(d => docIds.Contains(d.Id)).ToDictionaryAsync(d => d.Id, ct);
            var revisions = await _db.DocumentRevisions.AsNoTracking().Where(r => docIds.Contains(r.DocumentId)).ToListAsync(ct);
            items = new List<Applicable>();
            foreach (var r in recorded.OrderBy(r => r.Number, StringComparer.Ordinal))
            {
                var rev = revisions.FirstOrDefault(x => x.Id == r.RevisionId);
                if (rev is not null && docs.TryGetValue(r.DocumentId, out var d))
                {
                    items.Add(new Applicable(d, rev, revisions.Where(x => x.DocumentId == d.Id).ToList(), new List<DocumentFile>()));
                }
            }
            await AddFilesAsync(items, ct);
        }
        var allIds = items.Select(a => a.Document.Id).ToList();
        var reads = await _db.DocumentReads.AsNoTracking().Where(r => r.UserId == inspection.InspectorId && allIds.Contains(r.DocumentId)).ToListAsync(ct);
        return items.Select(a =>
        {
            var mine = reads.Where(r => r.DocumentId == a.Document.Id).ToList();
            var read = DocumentRules.ReadFor(a.Revision, a.Revisions, mine);
            var english = a.Files.FirstOrDefault(f => f.Language == DocumentLanguage.En) ?? a.Files.FirstOrDefault();
            return new InspectionInstructionDto
            {
                DocumentId = a.Document.Id,
                Number = a.Document.Number,
                Title = a.Document.Title,
                Kind = a.Document.Kind.ToString(),
                RevisionId = a.Revision.Id,
                Revision = a.Revision.Revision,
                EffectiveAt = a.Revision.EffectiveAt,
                ChangeNote = a.Revision.ChangeNote,
                PageCount = a.Revision.PageCount,
                FileType = english is null ? null : DocumentFileTypes.KeyOf(english.ContentType),
                Languages = a.Files.Select(f => f.Language.ToString().ToLowerInvariant()).ToList(),
                RequiresRead = DocumentRules.RequiresRead(a.Document.Kind),
                ReadAt = read?.ReadAt,
                ReadRevision = read is null ? null : a.Revisions.FirstOrDefault(r => r.Id == read.RevisionId)?.Revision,
                Updated = read is null && mine.Count > 0,
                Superseded = DocumentRules.Current(a.Revisions, now)?.Id != a.Revision.Id
            };
        }).ToList();
    }

    /// <summary>What still blocks submitting: instructions the inspector has not confirmed.</summary>
    public static List<string> Missing(IEnumerable<InspectionInstructionDto> instructions) =>
        instructions.Where(i => i.RequiresRead && i.ReadAt is null)
            .Select(i => $"Confirm that you have read {i.Number} Rev {i.Revision} (\"{i.Title}\").")
            .ToList();

    /// <summary>
    /// Records the revisions that apply now on the inspection (added to the context; the caller
    /// saves). Returns a text for the audit log when something changed, or null.
    /// </summary>
    public async Task<string?> RecordAsync(Inspection inspection, Templates.TemplateContent content, CancellationToken ct)
    {
        var applicable = await ApplicableAsync(inspection.SiteId, inspection.InspectionTypeId, inspection.ProductTypeId, inspection.ItemNo, ChecklistDocuments(content), ct);
        var existing = await _db.InspectionDocuments.Where(x => x.InspectionId == inspection.Id).ToListAsync(ct);
        var changes = new List<string>();
        var now = _clock.UtcNow;
        foreach (var a in applicable)
        {
            var row = existing.FirstOrDefault(x => x.DocumentId == a.Document.Id);
            if (row is null)
            {
                _db.InspectionDocuments.Add(new InspectionDocument
                {
                    Id = Guid.NewGuid(),
                    InspectionId = inspection.Id,
                    DocumentId = a.Document.Id,
                    RevisionId = a.Revision.Id,
                    Number = a.Document.Number,
                    Title = a.Document.Title,
                    Revision = a.Revision.Revision,
                    RequiresRead = DocumentRules.RequiresRead(a.Document.Kind),
                    RecordedAt = now
                });
                changes.Add($"{a.Document.Number} Rev {a.Revision.Revision}");
            }
            else if (row.RevisionId != a.Revision.Id)
            {
                changes.Add($"{a.Document.Number} Rev {a.Revision.Revision} (was Rev {row.Revision})");
                row.RevisionId = a.Revision.Id;
                row.Revision = a.Revision.Revision;
                row.Title = a.Document.Title;
                row.RequiresRead = DocumentRules.RequiresRead(a.Document.Kind);
                row.RecordedAt = now;
            }
        }
        return changes.Count == 0 ? null : string.Join(", ", changes);
    }
}
