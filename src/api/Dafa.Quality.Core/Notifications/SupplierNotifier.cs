using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Notifications;

/// <summary>
/// Supplier access (R3): notifications to supplier users (an inspection result was shared with them,
/// a CAPA was escalated to them) and to the CAPA owner when a supplier answers. In-app and outbox
/// e-mail, in each recipient's language, never to the person who acted. Saved by the caller.
/// </summary>
public sealed class SupplierNotifier
{
    public const string KindInspectionShared = "InspectionShared";
    public const string KindCapaEscalated = "CapaEscalated";
    public const string KindSupplierUpdate = "CapaSupplierUpdate";

    private readonly IAppDbContext _db;
    private readonly NotificationService _notifications;
    private readonly AppLinkOptions _links;

    public SupplierNotifier(IAppDbContext db, NotificationService notifications, AppLinkOptions links)
    {
        _db = db;
        _notifications = notifications;
        _links = links;
    }

    /// <summary>Active supplier users of the supplier.</summary>
    public async Task<List<Guid>> SupplierUsersAsync(Guid supplierId, CancellationToken ct) =>
        await _db.Users.AsNoTracking().Where(u => u.IsActive && u.IsExternal && u.SupplierId == supplierId).Select(u => u.Id).ToListAsync(ct);

    /// <summary>An inspection of the supplier's delivery was shared with them.</summary>
    public async Task<int> InspectionSharedAsync(Inspection i, Guid actorId, CancellationToken ct)
    {
        if (i.SupplierId is not Guid supplierId)
        {
            return 0;
        }
        var recipients = (await SupplierUsersAsync(supplierId, ct)).Where(id => id != actorId).ToList();
        if (recipients.Count == 0)
        {
            return 0;
        }
        var site = await _db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == i.SiteId, ct);
        var type = await _db.InspectionTypes.AsNoTracking().FirstOrDefaultAsync(t => t.Id == i.InspectionTypeId, ct);
        var link = "/inspections/" + i.Id;
        return await _notifications.NotifyEachAsync(recipients, KindInspectionShared, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var result = ReportTexts.Get(lang, "result." + i.Result);
            var title = NotificationTexts.Format(lang, "supplier.shared.title", i.Number, result);
            var intro = NotificationTexts.Get(lang, "supplier.shared.intro");
            var facts = new List<EmailFact>
            {
                new(ReportTexts.Get(lang, "order"), Dash(i.OrderNo)),
                new(ReportTexts.Get(lang, "item"), Dash(Join(" ", i.ItemNo, i.ItemName))),
                new(ReportTexts.Get(lang, "site"), site is null ? "–" : site.LegalEntity),
                new(ReportTexts.Get(lang, "type"), type is null ? "–" : ReportTexts.Name(type, lang)),
                new(ReportTexts.Get(lang, "result"), result)
            };
            var text = intro + " " + Join(" · ", i.OrderNo, i.ItemName, ReportTexts.Get(lang, "result") + ": " + result);
            return Message(lang, title, intro, text, facts, link, NotificationTexts.Get(lang, "open"));
        }, "inspection-shared:" + i.Id.ToString("N") + ":" + Ticks(i.SharedWithSupplierAt), ct);
    }

    /// <summary>A CAPA was escalated to the supplier: their users are asked to answer.</summary>
    public async Task<int> CapaEscalatedAsync(Capa c, Guid actorId, CancellationToken ct)
    {
        if (c.SupplierId is not Guid supplierId)
        {
            return 0;
        }
        var recipients = (await SupplierUsersAsync(supplierId, ct)).Where(id => id != actorId).ToList();
        if (recipients.Count == 0)
        {
            return 0;
        }
        var supplier = await _db.Suppliers.AsNoTracking().Where(s => s.Id == supplierId).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? "";
        var site = await _db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == c.SiteId, ct);
        var owner = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == c.OwnerId, ct);
        var link = "/capa/" + c.Id;
        return await _notifications.NotifyEachAsync(recipients, KindCapaEscalated, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var title = NotificationTexts.Format(lang, "supplier.escalated.title", c.Number);
            var intro = NotificationTexts.Format(lang, "supplier.escalated.intro", supplier);
            var facts = new List<EmailFact>
            {
                new(NotificationTexts.Get(lang, "capa.f.title"), c.Title),
                new(ReportTexts.Get(lang, "site"), site is null ? "–" : site.LegalEntity),
                new(ReportTexts.Get(lang, "severity"), ReportTexts.Get(lang, "severity." + c.Severity)),
                new(NotificationTexts.Get(lang, "capa.f.due"), CapaNotifier.Date(lang, c.DueDate)),
                new(NotificationTexts.Get(lang, "supplier.f.contact"), owner is null ? "–" : Join(" · ", owner.Name, owner.Email))
            };
            return Message(lang, title, intro, intro + " " + c.Title, facts, link, NotificationTexts.Get(lang, "capa.open"));
        }, "capa-escalated:" + c.Id.ToString("N") + ":" + Ticks(c.SupplierEscalatedAt), ct);
    }

    /// <summary>
    /// A supplier user changed their part of a CAPA: the CAPA owner hears about it. <paramref name="whatKey"/>
    /// is one of the supplier.what.* texts. One notification per change.
    /// </summary>
    public async Task<int> SupplierUpdatedAsync(Capa c, AccessProfile actor, string whatKey, DateTime at, CancellationToken ct)
    {
        if (c.OwnerId == actor.UserId)
        {
            return 0;
        }
        var link = "/capa/" + c.Id;
        var supplier = actor.SupplierName ?? "";
        return await _notifications.NotifyEachAsync(new[] { c.OwnerId }, KindSupplierUpdate, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var title = NotificationTexts.Format(lang, "supplier.updated.title", c.Number);
            var intro = NotificationTexts.Format(lang, "supplier.updated.intro", actor.Name, supplier, NotificationTexts.Get(lang, whatKey));
            var facts = new List<EmailFact>
            {
                new(NotificationTexts.Get(lang, "capa.f.title"), c.Title),
                new(ReportTexts.Get(lang, "supplier"), Dash(supplier)),
                new(ReportTexts.Get(lang, "status"), NotificationTexts.Get(lang, "capa.status." + c.Status))
            };
            return Message(lang, title, intro, intro + " " + c.Title, facts, link, NotificationTexts.Get(lang, "capa.open"));
        }, "capa-supplier:" + c.Id.ToString("N") + ":" + whatKey + ":" + at.Ticks.ToString(CultureInfo.InvariantCulture), ct);
    }

    /// <summary>The invitation e-mail for a supplier user, in their language. The link carries the token.</summary>
    public OutboxMessage InvitationEmail(AppUser user, string supplierName, string inviterName, string token, DateTime expiresAt, DateTime now)
    {
        var lang = ReportTexts.Code(user.Language);
        var title = NotificationTexts.Get(lang, "invite.title");
        var intro = NotificationTexts.Format(lang, "invite.intro", inviterName, supplierName);
        var how = NotificationTexts.Format(lang, "invite.how", expiresAt.ToString("d", ReportTexts.Culture(lang)) + " " + expiresAt.ToString("HH:mm", CultureInfo.InvariantCulture) + " UTC");
        var facts = new List<EmailFact>
        {
            new(NotificationTexts.Get(lang, "invite.f.email"), user.Email),
            new(NotificationTexts.Get(lang, "invite.f.supplier"), supplierName)
        };
        var button = new EmailLink(NotificationTexts.Get(lang, "invite.button"), _links.Absolute("/invite?token=" + token));
        var footer = NotificationTexts.Get(lang, "invite.ignore") + " " + NotificationTexts.Get(lang, "footer");
        return new OutboxMessage
        {
            Id = Guid.NewGuid(),
            CreatedAt = now,
            To = user.Email,
            Subject = "DAFA Quality: " + title,
            Body = NotificationEmail.Text(title, intro + "\n\n" + how, facts, null, button, null, footer),
            HtmlBody = NotificationEmail.Html(lang, title, intro + " " + how, facts, null, button, null, footer)
        };
    }

    private NotificationMessage Message(string lang, string title, string intro, string text, List<EmailFact> facts, string link, string buttonText)
    {
        var button = new EmailLink(buttonText, _links.Absolute(link));
        var footer = NotificationTexts.Get(lang, "footer");
        return new NotificationMessage
        {
            Title = title,
            Text = text,
            Link = link,
            EmailSubject = "DAFA Quality: " + title,
            EmailText = NotificationEmail.Text(title, intro, facts, null, button, null, footer),
            EmailHtml = NotificationEmail.Html(lang, title, intro, facts, null, button, null, footer)
        };
    }

    private static string Ticks(DateTime? at) => (at ?? DateTime.MinValue).Ticks.ToString(CultureInfo.InvariantCulture);

    private static string Dash(string value) => string.IsNullOrWhiteSpace(value) ? "–" : value;

    private static string Join(string separator, params string[] values) =>
        string.Join(separator, values.Where(v => !string.IsNullOrWhiteSpace(v)).Select(v => v.Trim()));
}
