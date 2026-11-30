using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Notifications;

/// <summary>
/// CAPA events: an in-app notification and an outbox e-mail per recipient, in the recipient's
/// language. The person who acted is never notified. Called before the caller saves (the
/// reminder job saves itself), so notifications are stored with the change that caused them.
/// </summary>
public sealed class CapaNotifier
{
    public const string KindAssigned = "CapaAssigned";
    public const string KindActionAssigned = "CapaActionAssigned";
    public const string KindDueSoon = "CapaDueSoon";
    public const string KindOverdue = "CapaOverdue";
    public const string KindActionDueSoon = "CapaActionDueSoon";
    public const string KindActionOverdue = "CapaActionOverdue";
    public const string KindSubmitted = "CapaVerification";
    public const string KindReturned = "CapaReturned";
    public const string KindClosed = "CapaClosed";

    private readonly IAppDbContext _db;
    private readonly NotificationService _notifications;
    private readonly AppLinkOptions _links;
    private readonly NotificationSettingsService _settings;

    public CapaNotifier(IAppDbContext db, NotificationService notifications, AppLinkOptions links, NotificationSettingsService settings)
    {
        _db = db;
        _notifications = notifications;
        _links = links;
        _settings = settings;
    }

    /// <summary>The owner was set (new CAPA or a new owner).</summary>
    public async Task<int> AssignedAsync(Capa capa, Guid actorId, string actorName, CancellationToken ct)
    {
        if (capa.OwnerId == actorId)
        {
            return 0;
        }
        var facts = await FactsAsync(capa, ct);
        return await _notifications.NotifyEachAsync(new[] { capa.OwnerId }, KindAssigned, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.assigned.title", capa.Number), NotificationTexts.Format(lang, "capa.assigned.intro", actorName), null, null);
        }, "capa-assigned:" + capa.Id.ToString("N") + ":" + capa.OwnerId.ToString("N") + ":" + Ticks(capa.UpdatedAt), ct);
    }

    /// <summary>An action was given to someone (new action or a new action owner).</summary>
    public async Task<int> ActionAssignedAsync(Capa capa, CapaAction action, Guid actorId, string actorName, CancellationToken ct)
    {
        if (action.OwnerId == actorId)
        {
            return 0;
        }
        var facts = await FactsAsync(capa, ct);
        return await _notifications.NotifyEachAsync(new[] { action.OwnerId }, KindActionAssigned, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.action.title", capa.Number), NotificationTexts.Format(lang, "capa.action.intro", actorName), action, null);
        }, "capa-action-assigned:" + action.Id.ToString("N") + ":" + action.OwnerId.ToString("N"), ct);
    }

    /// <summary>Sent to verification: the QC managers of the site.</summary>
    public async Task<int> SubmittedAsync(Capa capa, Guid actorId, string actorName, CancellationToken ct)
    {
        var facts = await FactsAsync(capa, ct);
        var managers = (await SiteManagersAsync(capa.SiteId, ct)).Where(id => id != actorId);
        return await _notifications.NotifyEachAsync(managers, KindSubmitted, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.submitted.title", capa.Number), NotificationTexts.Format(lang, "capa.submitted.intro", actorName), null, capa.VerificationNote);
        }, "capa-submitted:" + capa.Id.ToString("N") + ":" + Ticks(capa.SubmittedAt), ct);
    }

    /// <summary>Verification not accepted: the owner.</summary>
    public async Task<int> ReturnedAsync(Capa capa, Guid actorId, string actorName, CancellationToken ct)
    {
        if (capa.OwnerId == actorId)
        {
            return 0;
        }
        var facts = await FactsAsync(capa, ct);
        return await _notifications.NotifyEachAsync(new[] { capa.OwnerId }, KindReturned, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.returned.title", capa.Number), NotificationTexts.Format(lang, "capa.returned.intro", actorName), null, capa.ReturnComment);
        }, "capa-returned:" + capa.Id.ToString("N") + ":" + Ticks(capa.UpdatedAt), ct);
    }

    /// <summary>Closed: the owner and the person who raised it.</summary>
    public async Task<int> ClosedAsync(Capa capa, Guid actorId, string actorName, CancellationToken ct)
    {
        var facts = await FactsAsync(capa, ct);
        var recipients = new[] { capa.OwnerId, capa.CreatedById }.Where(id => id != actorId);
        return await _notifications.NotifyEachAsync(recipients, KindClosed, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.closed.title", capa.Number), NotificationTexts.Format(lang, "capa.closed.intro", actorName), null, capa.ClosureComment);
        }, "capa-closed:" + capa.Id.ToString("N") + ":" + Ticks(capa.ClosedAt), ct);
    }

    /// <summary>Due within the reminder window: the owner, once per due date.</summary>
    public async Task<int> DueSoonAsync(Capa capa, CancellationToken ct)
    {
        var facts = await FactsAsync(capa, ct);
        return await _notifications.NotifyEachAsync(new[] { capa.OwnerId }, KindDueSoon, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.due.title", capa.Number, Date(lang, capa.DueDate)), NotificationTexts.Get(lang, "capa.due.intro"), null, null);
        }, "capa-due:" + capa.Id.ToString("N") + ":" + capa.DueDate.ToString("yyyyMMdd", System.Globalization.CultureInfo.InvariantCulture), ct);
    }

    /// <summary>Overdue: the owner and, as the escalation, the QC managers of the site; once per due date.</summary>
    public async Task<int> OverdueAsync(Capa capa, CancellationToken ct)
    {
        var facts = await FactsAsync(capa, ct);
        // Release 4: the escalation recipients are set in Settings › General (default: the site's QC managers).
        var settings = await _settings.GetAsync(ct);
        var managers = settings.OverdueToSiteManagers ? await SiteManagersAsync(capa.SiteId, ct) : new List<Guid>();
        var extra = await _settings.ActiveAsync(settings.OverdueExtraUserIds, ct);
        var recipients = managers.Concat(extra).Prepend(capa.OwnerId).Distinct();
        return await _notifications.NotifyEachAsync(recipients, KindOverdue, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.overdue.title", capa.Number), NotificationTexts.Format(lang, "capa.overdue.intro", Date(lang, capa.DueDate)), null, null);
        }, "capa-overdue:" + capa.Id.ToString("N") + ":" + capa.DueDate.ToString("yyyyMMdd", System.Globalization.CultureInfo.InvariantCulture), ct);
    }

    /// <summary>An open action due within the reminder window: its owner, once per due date.</summary>
    public async Task<int> ActionDueSoonAsync(Capa capa, CapaAction action, CancellationToken ct)
    {
        var facts = await FactsAsync(capa, ct);
        return await _notifications.NotifyEachAsync(new[] { action.OwnerId }, KindActionDueSoon, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.actionDue.title", capa.Number, Date(lang, action.DueDate)), NotificationTexts.Get(lang, "capa.actionDue.intro"), action, null);
        }, "capa-action-due:" + action.Id.ToString("N") + ":" + action.DueDate.ToString("yyyyMMdd", System.Globalization.CultureInfo.InvariantCulture), ct);
    }

    /// <summary>An open action past its due date: its owner and the CAPA owner, once per due date.</summary>
    public async Task<int> ActionOverdueAsync(Capa capa, CapaAction action, CancellationToken ct)
    {
        var facts = await FactsAsync(capa, ct);
        return await _notifications.NotifyEachAsync(new[] { action.OwnerId, capa.OwnerId }, KindActionOverdue, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, facts, NotificationTexts.Format(lang, "capa.actionOverdue.title", capa.Number), NotificationTexts.Format(lang, "capa.actionOverdue.intro", Date(lang, action.DueDate)), action, null);
        }, "capa-action-overdue:" + action.Id.ToString("N") + ":" + action.DueDate.ToString("yyyyMMdd", System.Globalization.CultureInfo.InvariantCulture), ct);
    }

    // ----- Building the message -----

    private sealed class Facts
    {
        public Guid Id { get; init; }
        public string Number { get; init; } = "";
        public string Title { get; init; } = "";
        public string Site { get; init; } = "";
        public Severity Severity { get; init; }
        public CapaStatus Status { get; init; }
        public DateOnly DueDate { get; init; }
        public string Owner { get; init; } = "";
        public string? Inspection { get; init; }
        public string? Supplier { get; init; }
    }

    private NotificationMessage Build(string lang, Facts f, string title, string intro, CapaAction? action, string? note)
    {
        var link = "/capa/" + f.Id;

        // In-app: one short paragraph.
        var parts = new List<string> { intro, f.Title };
        if (action is not null)
        {
            parts.Add(NotificationTexts.Get(lang, "capa.kind." + action.Kind) + ": " + action.Description);
        }
        if (!string.IsNullOrWhiteSpace(note))
        {
            parts.Add("“" + note.Trim() + "”");
        }
        var text = string.Join(" ", parts.Where(p => !string.IsNullOrWhiteSpace(p)));

        // E-mail: facts table, the comment, a button to the CAPA.
        var facts = new List<EmailFact>
        {
            new(NotificationTexts.Get(lang, "capa.f.title"), f.Title),
            new(ReportTexts.Get(lang, "site"), f.Site),
            new(ReportTexts.Get(lang, "severity"), ReportTexts.Get(lang, "severity." + f.Severity)),
            new(ReportTexts.Get(lang, "status"), NotificationTexts.Get(lang, "capa.status." + f.Status)),
            new(NotificationTexts.Get(lang, "capa.f.owner"), Dash(f.Owner)),
            new(NotificationTexts.Get(lang, "capa.f.due"), Date(lang, f.DueDate))
        };
        if (!string.IsNullOrWhiteSpace(f.Inspection))
        {
            facts.Add(new EmailFact(NotificationTexts.Get(lang, "capa.f.inspection"), f.Inspection!));
        }
        if (!string.IsNullOrWhiteSpace(f.Supplier))
        {
            facts.Add(new EmailFact(ReportTexts.Get(lang, "supplier"), f.Supplier!));
        }
        if (action is not null)
        {
            facts.Add(new EmailFact(NotificationTexts.Get(lang, "capa.f.action"), NotificationTexts.Get(lang, "capa.kind." + action.Kind) + ": " + action.Description));
            facts.Add(new EmailFact(NotificationTexts.Get(lang, "capa.f.action") + " – " + NotificationTexts.Get(lang, "capa.f.due"), Date(lang, action.DueDate)));
        }
        var commentNote = string.IsNullOrWhiteSpace(note) ? null : ReportTexts.Get(lang, "comment") + ": " + note.Trim();
        var button = new EmailLink(NotificationTexts.Get(lang, "capa.open"), _links.Absolute(link));
        var footer = NotificationTexts.Get(lang, "footer");
        return new NotificationMessage
        {
            Title = title,
            Text = text,
            Link = link,
            EmailSubject = "DAFA Quality: " + title,
            EmailText = NotificationEmail.Text(title, intro, facts, commentNote, button, null, footer),
            EmailHtml = NotificationEmail.Html(lang, title, intro, facts, commentNote, button, null, footer)
        };
    }

    private async Task<Facts> FactsAsync(Capa c, CancellationToken ct)
    {
        var site = await _db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == c.SiteId, ct);
        string? supplier = null;
        if (c.SupplierId is not null)
        {
            supplier = await _db.Suppliers.AsNoTracking().Where(s => s.Id == c.SupplierId.Value).Select(s => s.Name).FirstOrDefaultAsync(ct);
        }
        string? inspection = null;
        if (c.InspectionId is not null)
        {
            inspection = await _db.Inspections.AsNoTracking().Where(i => i.Id == c.InspectionId.Value).Select(i => i.Number).FirstOrDefaultAsync(ct);
        }
        var owner = await _db.Users.AsNoTracking().Where(u => u.Id == c.OwnerId).Select(u => u.Name).FirstOrDefaultAsync(ct);
        return new Facts
        {
            Id = c.Id,
            Number = c.Number,
            Title = c.Title,
            Site = site is null ? "" : site.Code + " – " + site.Name,
            Severity = c.Severity,
            Status = c.Status,
            DueDate = c.DueDate,
            Owner = owner ?? "",
            Inspection = inspection,
            Supplier = supplier
        };
    }

    /// <summary>Active internal QC managers working at the site.</summary>
    private async Task<List<Guid>> SiteManagersAsync(Guid siteId, CancellationToken ct)
    {
        var siteUsers = await _db.UserSites.AsNoTracking().Where(us => us.SiteId == siteId).Select(us => us.UserId).ToListAsync(ct);
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal && siteUsers.Contains(u.Id)).ToListAsync(ct);
        return users.Where(u => u.Roles.Has(AppRole.QcManager)).Select(u => u.Id).ToList();
    }

    public static string Date(string lang, DateOnly date) => date.ToString("d", ReportTexts.Culture(lang));

    private static string Ticks(DateTime? at) => (at ?? DateTime.MinValue).Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture);

    private static string Dash(string value) => string.IsNullOrWhiteSpace(value) ? "–" : value;
}
