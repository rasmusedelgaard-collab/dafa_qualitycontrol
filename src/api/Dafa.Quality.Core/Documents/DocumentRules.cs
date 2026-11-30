using Dafa.Quality.Core.Domain;

namespace Dafa.Quality.Core.Documents;

/// <summary>Release 4 (D1): the rules of document revisions and read acknowledgements, without the database.</summary>
public static class DocumentRules
{
    /// <summary>Owner default: a periodic review every 24 months.</summary>
    public const int DefaultReviewMonths = 24;
    /// <summary>Owner default: the document owner is reminded 30 days before the review is due.</summary>
    public const int ReviewReminderDays = 30;
    /// <summary>Owner default: superseded revisions are kept as long as the inspections that used them (10 years).</summary>
    public const int SupersededYears = 10;

    public static bool RequiresRead(DocumentKind kind) => kind == DocumentKind.WorkInstruction;

    /// <summary>The revision inspectors see now: the latest approved one whose effective time has come.</summary>
    public static DocumentRevision? Current(IEnumerable<DocumentRevision> revisions, DateTime now) =>
        revisions.Where(r => r.Status is RevisionStatus.Approved or RevisionStatus.Superseded && r.EffectiveAt is DateTime at && at <= now)
            .OrderByDescending(r => r.Sequence).FirstOrDefault();

    /// <summary>The revision in the works: a draft, one in review, or one approved for a later date.</summary>
    public static DocumentRevision? Pending(IEnumerable<DocumentRevision> revisions, DateTime now) =>
        revisions.Where(r => r.Status is RevisionStatus.Draft or RevisionStatus.InReview
                || (r.Status == RevisionStatus.Approved && r.EffectiveAt is DateTime at && at > now))
            .OrderByDescending(r => r.Sequence).FirstOrDefault();

    /// <summary>
    /// The read of a user that counts for a revision: a read of that revision, or of an earlier one when
    /// every later approved revision up to it was a correction only. Null when the user must read it.
    /// </summary>
    public static DocumentRead? ReadFor(DocumentRevision revision, IReadOnlyCollection<DocumentRevision> revisions, IEnumerable<DocumentRead> userReads)
    {
        var bySequence = revisions.ToDictionary(r => r.Id, r => r.Sequence);
        foreach (var read in userReads.Where(r => bySequence.ContainsKey(r.RevisionId)).OrderByDescending(r => bySequence[r.RevisionId]).ThenByDescending(r => r.ReadAt))
        {
            var readSequence = bySequence[read.RevisionId];
            if (readSequence > revision.Sequence)
            {
                continue;
            }
            var later = revisions.Where(r => r.Sequence > readSequence && r.Sequence <= revision.Sequence && r.Status != RevisionStatus.Draft && r.Status != RevisionStatus.InReview);
            if (later.All(r => r.ChangeKind == RevisionChangeKind.Correction))
            {
                return read;
            }
            return null;
        }
        return null;
    }

    /// <summary>The next revision label: A → B, Z → AA; null when the previous one is not letters (the user gives it).</summary>
    public static string? NextLetter(string? previous)
    {
        if (string.IsNullOrWhiteSpace(previous))
        {
            return "A";
        }
        var p = previous.Trim().ToUpperInvariant();
        if (!p.All(c => c is >= 'A' and <= 'Z') || p.Length > 3)
        {
            return null;
        }
        var chars = p.ToCharArray();
        for (var i = chars.Length - 1; i >= 0; i--)
        {
            if (chars[i] != 'Z')
            {
                chars[i]++;
                return new string(chars);
            }
            chars[i] = 'A';
        }
        return "A" + new string(chars);
    }

    public static List<Guid> Ids(string? stored) =>
        (stored ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).Select(s => Guid.TryParse(s, out var g) ? g : Guid.Empty).Where(g => g != Guid.Empty).ToList();

    public static string Store(IEnumerable<Guid> ids) => "|" + string.Concat(ids.Distinct().Select(i => i + "|"));

    /// <summary>The sites where a document applies; empty = every site (a group document without sites).</summary>
    public static List<Guid> Sites(InstructionDocument d)
    {
        var used = Ids(d.UsedAtSiteIds);
        if (d.SiteId is Guid own && !used.Contains(own))
        {
            used.Insert(0, own);
        }
        return used;
    }

    public static bool AppliesAt(InstructionDocument d, Guid siteId)
    {
        var sites = Sites(d);
        return sites.Count == 0 || sites.Contains(siteId);
    }

    /// <summary>A link applies to an inspection type when it names no types or names this one.</summary>
    public static bool ForType(DocumentLink link, Guid inspectionTypeId)
    {
        var types = Ids(link.InspectionTypeIds);
        return types.Count == 0 || types.Contains(inspectionTypeId);
    }

    /// <summary>A file name for downloads: DOC-PL-0014_RevC_EN.pdf.</summary>
    public static string FileName(string number, string revision, DocumentLanguage language, string extension)
    {
        var safe = new string($"{number}_Rev{revision}_{language.ToString().ToUpperInvariant()}".Select(c => char.IsLetterOrDigit(c) || c is '-' or '_' ? c : '_').ToArray());
        return safe + extension;
    }
}
