using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Documents;

/// <summary>
/// Release 4 (D1), hourly: approved revisions whose effective date has come are brought into force
/// (older revisions superseded, readers asked to read again), and the owner of a document whose
/// periodic review is due within 30 days is reminded once per due date.
/// </summary>
public sealed class DocumentReviewJob : IJob
{
    private readonly IAppDbContext _db;
    private readonly DocumentService _documents;
    private readonly DocumentNotifier _notifier;
    private readonly IClock _clock;

    public DocumentReviewJob(IAppDbContext db, DocumentService documents, DocumentNotifier notifier, IClock clock)
    {
        _db = db;
        _documents = documents;
        _notifier = notifier;
        _clock = clock;
    }

    public string Name => "Document reviews";
    public TimeSpan Interval => TimeSpan.FromHours(1);

    public async Task<string> RunAsync(CancellationToken cancellationToken)
    {
        var now = _clock.UtcNow;
        var due = await _db.DocumentRevisions.Where(r => r.Status == RevisionStatus.Approved && !r.InForce && r.EffectiveAt != null && r.EffectiveAt <= now).ToListAsync(cancellationToken);
        var effective = 0;
        foreach (var r in due.OrderBy(r => r.Sequence))
        {
            var d = await _db.Documents.FirstOrDefaultAsync(x => x.Id == r.DocumentId, cancellationToken);
            if (d is null)
            {
                continue;
            }
            var revisions = await _db.DocumentRevisions.Where(x => x.DocumentId == d.Id).ToListAsync(cancellationToken);
            await _documents.BringIntoForceAsync(d, revisions.First(x => x.Id == r.Id), revisions, null, cancellationToken);
            effective++;
        }
        await _db.SaveChangesAsync(cancellationToken);

        var horizon = DateOnly.FromDateTime(now).AddDays(DocumentRules.ReviewReminderDays);
        var reviews = await _db.Documents.AsNoTracking().Where(d => d.RetiredAt == null && d.NextReviewDate != null && d.NextReviewDate <= horizon).ToListAsync(cancellationToken);
        var reminded = 0;
        foreach (var d in reviews)
        {
            reminded += await _notifier.ReviewAsync(d, d.NextReviewDate!.Value, cancellationToken);
        }
        await _db.SaveChangesAsync(cancellationToken);
        return $"Documents: {effective} revision(s) came into force, {reminded} review reminder(s) sent.";
    }
}
