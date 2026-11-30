using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Notifications;

/// <summary>
/// Inspection events of brief §4 (submitted for approval, returned, failed) plus "approved" for the
/// inspector: an in-app notification and an outbox e-mail per recipient, in the recipient's language.
/// The person who acted is never notified. Called before the caller saves, so the notifications are
/// stored with the change. CAPA events (R2) get their own notifier on the same NotificationService.
/// </summary>
public sealed class InspectionNotifier
{
    public const string KindSubmitted = "InspectionSubmitted";
    public const string KindReturned = "InspectionReturned";
    public const string KindApproved = "InspectionApproved";
    public const string KindFailed = "InspectionFailed";
    public const string KindChecklistAlert = "ChecklistAlert";

    /// <summary>Roles a checklist rule can notify (among the users of the inspection's site).</summary>
    public static readonly string[] RuleRoles = { "QcManager", "Inspector", "Management" };

    private readonly IAppDbContext _db;
    private readonly NotificationService _notifications;
    private readonly AppLinkOptions _links;
    private readonly NotificationSettingsService _settings;

    public InspectionNotifier(IAppDbContext db, NotificationService notifications, AppLinkOptions links, NotificationSettingsService settings)
    {
        _db = db;
        _notifications = notifications;
        _links = links;
        _settings = settings;
    }

    /// <summary>Submitted for approval: the QC managers of the site.</summary>
    public async Task<int> SubmittedAsync(Inspection inspection, AccessProfile actor, CancellationToken ct)
    {
        var facts = await FactsAsync(inspection, ct);
        var managers = (await SiteManagersAsync(inspection.SiteId, ct)).Where(id => id != actor.UserId);
        return await _notifications.NotifyEachAsync(managers, KindSubmitted, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var intro = NotificationTexts.Format(lang, "submitted.intro", actor.Name);
            return Build(lang, facts, "submitted.title", intro, null, withResult: true, approvalsLink: true);
        }, "submitted:" + inspection.Id.ToString("N") + ":" + Ticks(inspection.SubmittedAt), ct);
    }

    /// <summary>Returned for changes: the inspector.</summary>
    public async Task<int> ReturnedAsync(Inspection inspection, AccessProfile actor, CancellationToken ct)
    {
        if (inspection.InspectorId == actor.UserId)
        {
            return 0;
        }
        var facts = await FactsAsync(inspection, ct);
        return await _notifications.NotifyEachAsync(new[] { inspection.InspectorId }, KindReturned, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var intro = NotificationTexts.Format(lang, "returned.intro", actor.Name);
            return Build(lang, facts, "returned.title", intro, inspection.ReturnComment, withResult: false, approvalsLink: false);
        }, "returned:" + inspection.Id.ToString("N") + ":" + Ticks(inspection.UpdatedAt), ct);
    }

    /// <summary>Approved: the inspector; a failed result also goes to the other QC managers of the site.</summary>
    public async Task<int> ApprovedAsync(Inspection inspection, AccessProfile actor, CancellationToken ct)
    {
        var count = 0;
        if (inspection.InspectorId != actor.UserId)
        {
            var facts = await FactsAsync(inspection, ct);
            count += await _notifications.NotifyEachAsync(new[] { inspection.InspectorId }, KindApproved, user =>
            {
                var lang = ReportTexts.Code(user.Language);
                var intro = NotificationTexts.Format(lang, "approved.intro", actor.Name, ResultName(lang, inspection.Result));
                return Build(lang, facts, "approved.title", intro, inspection.OverrideComment, withResult: false, approvalsLink: false);
            }, "approved:" + inspection.Id.ToString("N") + ":" + Ticks(inspection.ApprovedAt), ct);
        }
        if (inspection.Result == InspectionResult.Fail)
        {
            count += await FailedAsync(inspection, actor, ct);
        }
        return count;
    }

    /// <summary>
    /// Final result Fail (approved as Fail, or submitted as Fail for a type without approval): the QC
    /// managers of the site. The inspector learns the result from the approval notification.
    /// </summary>
    public async Task<int> FailedAsync(Inspection inspection, AccessProfile actor, CancellationToken ct)
    {
        var facts = await FactsAsync(inspection, ct);
        // Release 4: Settings › General decides whether the site's QC managers get failed results and
        // who else does (e.g. the quality director).
        var settings = await _settings.GetAsync(ct);
        var managers = settings.FailedToSiteManagers ? await SiteManagersAsync(inspection.SiteId, ct) : new List<Guid>();
        var extra = await _settings.ActiveAsync(settings.FailedExtraUserIds, ct);
        var recipients = managers.Concat(extra).Distinct().Where(id => id != actor.UserId && id != inspection.InspectorId);
        return await _notifications.NotifyEachAsync(recipients, KindFailed, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var intro = NotificationTexts.Format(lang, "failed.intro", ResultName(lang, inspection.Result));
            return Build(lang, facts, "failed.title", intro, inspection.OverrideComment, withResult: false, approvalsLink: false);
        }, "failed:" + inspection.Id.ToString("N") + ":" + Ticks(inspection.ApprovedAt), ct);
    }

    /// <summary>
    /// Release 4 (P10): a checklist rule applied (e.g. "notify the QC manager when the seal fails").
    /// The chosen users and the users with the chosen roles at the inspection's site, once per rule
    /// and inspection, through their notification preferences. The person who answered is left out.
    /// </summary>
    public async Task<int> RuleAppliedAsync(Inspection inspection, Templates.TemplateItem item, Templates.ItemRule rule, Func<string, string> answerText, AccessProfile actor, CancellationToken ct)
    {
        var recipients = new HashSet<Guid>(rule.NotifyUserIds);
        if (rule.NotifyRoles.Count > 0)
        {
            var siteUsers = await _db.UserSites.AsNoTracking().Where(us => us.SiteId == inspection.SiteId).Select(us => us.UserId).ToListAsync(ct);
            var users = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal && siteUsers.Contains(u.Id)).ToListAsync(ct);
            foreach (var u in users)
            {
                if (rule.NotifyRoles.Any(r => Enum.TryParse<AppRole>(r, out var role) && u.Roles.Has(role)))
                {
                    recipients.Add(u.Id);
                }
            }
        }
        recipients.Remove(actor.UserId);
        if (recipients.Count == 0)
        {
            return 0;
        }
        var internalIds = await _db.Users.AsNoTracking().Where(u => recipients.Contains(u.Id) && !u.IsExternal).Select(u => u.Id).ToListAsync(ct);
        var facts = await FactsAsync(inspection, ct);
        return await _notifications.NotifyEachAsync(internalIds, KindChecklistAlert, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var question = ReportTexts.Pick(item.Text, lang);
            var intro = NotificationTexts.Format(lang, "rule.intro", actor.Name, question, answerText(lang));
            return Build(lang, facts, "rule.title", intro, null, withResult: false, approvalsLink: false);
        }, "rule:" + inspection.Id.ToString("N") + ":" + item.Id + ":" + rule.Id, ct);
    }

    // ----- Building the message -----

    private sealed class Facts
    {
        public Guid Id { get; init; }
        public string Number { get; init; } = "";
        public string OrderNo { get; init; } = "";
        public string Item { get; init; } = "";
        public string Site { get; init; } = "";
        public InspectionType? Type { get; init; }
        public string? Supplier { get; init; }
        public string Inspector { get; init; } = "";
        public InspectionResult Result { get; init; }
        public decimal Critical { get; init; }
    }

    private NotificationMessage Build(string lang, Facts f, string titleKey, string intro, string? note, bool withResult, bool approvalsLink)
    {
        var title = NotificationTexts.Format(lang, titleKey, f.Number);
        var critical = f.Critical > 0 ? NotificationTexts.Format(lang, "critical", f.Critical.ToString("0.##", ReportTexts.Culture(lang))) : null;
        var link = "/inspections/" + f.Id;
        var resultName = ResultName(lang, f.Result);

        // In-app: one short paragraph.
        var parts = new List<string> { intro };
        if (critical is not null)
        {
            parts.Add(critical + ".");
        }
        var line = Join(" · ", f.OrderNo, f.Item);
        if (withResult)
        {
            line = Join(" · ", line, ReportTexts.Get(lang, "result") + ": " + resultName);
        }
        if (line.Length > 0)
        {
            parts.Add(line);
        }
        if (!string.IsNullOrWhiteSpace(note))
        {
            parts.Add("“" + note.Trim() + "”");
        }
        var text = string.Join(" ", parts);

        // E-mail: facts table, the comment, a button to the inspection.
        var facts = new List<EmailFact>
        {
            new(ReportTexts.Get(lang, "order"), Dash(f.OrderNo)),
            new(ReportTexts.Get(lang, "item"), Dash(f.Item)),
            new(ReportTexts.Get(lang, "site"), f.Site),
            new(ReportTexts.Get(lang, "type"), f.Type is null ? "–" : ReportTexts.Name(f.Type, lang))
        };
        if (!string.IsNullOrWhiteSpace(f.Supplier))
        {
            facts.Add(new EmailFact(ReportTexts.Get(lang, "supplier"), f.Supplier!));
        }
        facts.Add(new EmailFact(ReportTexts.Get(lang, "inspector"), Dash(f.Inspector)));
        facts.Add(new EmailFact(ReportTexts.Get(lang, "result"), resultName));
        var emailIntro = critical is null ? intro : intro + " " + critical + ".";
        var commentNote = string.IsNullOrWhiteSpace(note) ? null : ReportTexts.Get(lang, "comment") + ": " + note.Trim();
        var button = new EmailLink(NotificationTexts.Get(lang, "open"), _links.Absolute(link));
        var secondary = approvalsLink ? new EmailLink(NotificationTexts.Get(lang, "approvals"), _links.Absolute("/approvals")) : null;
        var footer = NotificationTexts.Get(lang, "footer");
        return new NotificationMessage
        {
            Title = title,
            Text = text,
            Link = link,
            EmailSubject = "DAFA Quality: " + title,
            EmailText = NotificationEmail.Text(title, emailIntro, facts, commentNote, button, secondary, footer),
            EmailHtml = NotificationEmail.Html(lang, title, emailIntro, facts, commentNote, button, secondary, footer)
        };
    }

    private async Task<Facts> FactsAsync(Inspection i, CancellationToken ct)
    {
        var site = await _db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == i.SiteId, ct);
        var type = await _db.InspectionTypes.AsNoTracking().FirstOrDefaultAsync(t => t.Id == i.InspectionTypeId, ct);
        string? supplier = null;
        if (i.SupplierId is not null)
        {
            supplier = await _db.Suppliers.AsNoTracking().Where(s => s.Id == i.SupplierId.Value).Select(s => s.Name).FirstOrDefaultAsync(ct);
        }
        var inspector = await _db.Users.AsNoTracking().Where(u => u.Id == i.InspectorId).Select(u => u.Name).FirstOrDefaultAsync(ct);
        var answers = await _db.Answers.AsNoTracking().Where(a => a.InspectionId == i.Id).ToListAsync(ct);
        var defects = await _db.Defects.AsNoTracking().Where(d => d.InspectionId == i.Id).ToListAsync(ct);
        var counts = InspectionRules.Assess(InspectionService.Snapshot(i), InspectionService.Plan(i), answers, defects).Counts;
        return new Facts
        {
            Id = i.Id,
            Number = i.Number,
            OrderNo = i.OrderNo,
            Item = Join(" ", i.ItemNo, i.ItemName),
            Site = site is null ? "" : site.Code + " – " + site.Name,
            Type = type,
            Supplier = supplier,
            Inspector = inspector ?? "",
            Result = i.Result,
            Critical = counts.Where(c => c.Severity == "Critical").Sum(c => c.Found)
        };
    }

    /// <summary>Active internal QC managers working at the site.</summary>
    public async Task<List<Guid>> SiteManagersAsync(Guid siteId, CancellationToken ct)
    {
        var siteUsers = await _db.UserSites.AsNoTracking().Where(us => us.SiteId == siteId).Select(us => us.UserId).ToListAsync(ct);
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal && siteUsers.Contains(u.Id)).ToListAsync(ct);
        return users.Where(u => u.Roles.Has(AppRole.QcManager)).Select(u => u.Id).ToList();
    }

    private static string ResultName(string lang, InspectionResult result) => ReportTexts.Get(lang, "result." + result);

    private static string Ticks(DateTime? at) => (at ?? DateTime.MinValue).Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture);

    private static string Dash(string value) => string.IsNullOrWhiteSpace(value) ? "–" : value;

    private static string Join(string separator, params string[] values) =>
        string.Join(separator, values.Where(v => !string.IsNullOrWhiteSpace(v)).Select(v => v.Trim()));
}
