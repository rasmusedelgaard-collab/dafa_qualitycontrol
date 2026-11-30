using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Capas;

/// <summary>
/// Hourly CAPA reminders and escalation (brief §4): "due in 3 days" to the owner (and to the owner
/// of each open action), "overdue" to the owner and, as the escalation, to the site's QC managers.
/// Each reminder is sent once per due date (dedup keys), so moving the due date sends it again.
/// Days are UTC days.
/// </summary>
public sealed class CapaReminderJob : IJob
{
    public const int DueSoonDays = 3;

    private readonly IAppDbContext _db;
    private readonly CapaNotifier _notifier;
    private readonly AuditService _audit;
    private readonly IClock _clock;

    public CapaReminderJob(IAppDbContext db, CapaNotifier notifier, AuditService audit, IClock clock)
    {
        _db = db;
        _notifier = notifier;
        _audit = audit;
        _clock = clock;
    }

    public string Name => "CAPA reminders";
    public TimeSpan Interval => TimeSpan.FromHours(1);

    public async Task<string> RunAsync(CancellationToken cancellationToken)
    {
        var today = DateOnly.FromDateTime(_clock.UtcNow);
        var soon = today.AddDays(DueSoonDays);
        var capas = await _db.Capas.AsNoTracking().Where(c => c.Status != CapaStatus.Closed && c.DueDate <= soon).ToListAsync(cancellationToken);
        int dueSoon = 0, overdue = 0, actionsDueSoon = 0, actionsOverdue = 0;
        foreach (var capa in capas.OrderBy(c => c.DueDate))
        {
            if (capa.DueDate < today)
            {
                if (await _notifier.OverdueAsync(capa, cancellationToken) > 0)
                {
                    overdue++;
                    _audit.Record("Capa", capa.Id, "Overdue escalated", $"CAPA {capa.Number} is overdue (due {capa.DueDate:yyyy-MM-dd}); the responsible and the site's QC managers were notified.");
                }
            }
            else if (capa.Status != CapaStatus.Verification && await _notifier.DueSoonAsync(capa, cancellationToken) > 0)
            {
                dueSoon++;
            }
        }

        var actions = await _db.CapaActions.AsNoTracking().Where(a => a.CompletedAt == null && a.DueDate <= soon).ToListAsync(cancellationToken);
        var capaIds = actions.Select(a => a.CapaId).Distinct().ToList();
        var owners = await _db.Capas.AsNoTracking()
            .Where(c => capaIds.Contains(c.Id) && (c.Status == CapaStatus.Open || c.Status == CapaStatus.InProgress))
            .ToDictionaryAsync(c => c.Id, cancellationToken);
        foreach (var action in actions.OrderBy(a => a.DueDate))
        {
            if (!owners.TryGetValue(action.CapaId, out var capa))
            {
                continue;
            }
            if (action.DueDate < today)
            {
                if (await _notifier.ActionOverdueAsync(capa, action, cancellationToken) > 0)
                {
                    actionsOverdue++;
                }
            }
            else if (await _notifier.ActionDueSoonAsync(capa, action, cancellationToken) > 0)
            {
                actionsDueSoon++;
            }
        }
        await _db.SaveChangesAsync(cancellationToken);
        return $"CAPAs: {dueSoon} due soon, {overdue} overdue. Actions: {actionsDueSoon} due soon, {actionsOverdue} overdue.";
    }
}
