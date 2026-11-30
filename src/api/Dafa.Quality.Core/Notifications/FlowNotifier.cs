using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Notifications;

/// <summary>
/// Release 4, batch F: notifications of the inspection flow (second approval waiting, concession
/// waiting and decided, NCR review and decision, NCR shared with a supplier). In-app and outbox
/// e-mail per recipient, in the recipient's language, through their notification preferences;
/// never to the person who acted. Saved by the caller.
/// </summary>
public sealed class FlowNotifier
{
    public const string KindSecondApproval = "InspectionSecondApproval";
    public const string KindConcessionWaiting = "ConcessionWaiting";
    public const string KindConcessionDecided = "ConcessionDecided";
    public const string KindNcrReview = "NcrReview";
    public const string KindNcrDecided = "NcrDecided";
    public const string KindNcrShared = "NcrShared";

    private readonly IAppDbContext _db;
    private readonly NotificationService _notifications;
    private readonly AppLinkOptions _links;

    public FlowNotifier(IAppDbContext db, NotificationService notifications, AppLinkOptions links)
    {
        _db = db;
        _notifications = notifications;
        _links = links;
    }

    private static readonly Dictionary<string, Dictionary<string, string>> Texts = new()
    {
        ["en"] = new()
        {
            ["second.title"] = "{0} needs your second approval",
            ["second.intro"] = "{0} approved the inspection with the result {1}. A rule asks for a second approval: {2}.",
            ["conc.title"] = "Concession {0} is waiting for your approval",
            ["conc.intro"] = "{0} asks to use material outside specification: {1}.",
            ["conc.second.title"] = "Concession {0} needs your second approval",
            ["conc.decided.title"] = "Concession {0}: {1}",
            ["conc.decided.intro"] = "{0} decided on your concession request: {1}.",
            ["ncr.review.title"] = "{0}: your recommendation is needed",
            ["ncr.review.intro"] = "{0} asks the review board to recommend a disposition for material on hold.",
            ["ncr.decided.title"] = "{0}: decided ({1})",
            ["ncr.decided.intro"] = "{0} decided the disposition of the material on hold: {1}.",
            ["ncr.shared.title"] = "DAFA shares non-conformance report {0}",
            ["ncr.shared.intro"] = "DAFA has shared a non-conformance report about your delivery with you.",
            ["f.number"] = "Number",
            ["f.quantity"] = "Quantity",
            ["f.location"] = "Location",
            ["f.deviation"] = "Deviation",
            ["open.inspection"] = "Open the inspection",
            ["open.concession"] = "Open the concession",
            ["open.ncr"] = "Open the NCR",
            ["approved"] = "approved",
            ["rejected"] = "rejected",
            ["reason.Override"] = "the result was changed to a better one",
            ["reason.Critical"] = "a critical defect",
            ["reason.UseAsIs"] = "a defect is used as is",
            ["reason.Concession"] = "a concession",
            ["disp.UseAsIs"] = "Use as is",
            ["disp.Rework"] = "Rework",
            ["disp.Scrap"] = "Scrap",
            ["disp.ReturnToSupplier"] = "Return to supplier",
            ["disp.Sort"] = "Sort"
        },
        ["da"] = new()
        {
            ["second.title"] = "{0} skal have din anden godkendelse",
            ["second.intro"] = "{0} har godkendt inspektionen med resultatet {1}. En regel kræver en anden godkendelse: {2}.",
            ["conc.title"] = "Dispensation {0} afventer din godkendelse",
            ["conc.intro"] = "{0} beder om at bruge materiale uden for specifikationen: {1}.",
            ["conc.second.title"] = "Dispensation {0} skal have din anden godkendelse",
            ["conc.decided.title"] = "Dispensation {0}: {1}",
            ["conc.decided.intro"] = "{0} har truffet afgørelse om din dispensationsanmodning: {1}.",
            ["ncr.review.title"] = "{0}: din anbefaling er nødvendig",
            ["ncr.review.intro"] = "{0} beder vurderingsgruppen om at anbefale en disposition for spærret materiale.",
            ["ncr.decided.title"] = "{0}: afgjort ({1})",
            ["ncr.decided.intro"] = "{0} har besluttet dispositionen af det spærrede materiale: {1}.",
            ["ncr.shared.title"] = "DAFA deler afvigelsesrapport {0}",
            ["ncr.shared.intro"] = "DAFA har delt en afvigelsesrapport om jeres levering med jer.",
            ["f.number"] = "Nummer",
            ["f.quantity"] = "Antal",
            ["f.location"] = "Placering",
            ["f.deviation"] = "Afvigelse",
            ["open.inspection"] = "Åbn inspektionen",
            ["open.concession"] = "Åbn dispensationen",
            ["open.ncr"] = "Åbn afvigelsesrapporten",
            ["approved"] = "godkendt",
            ["rejected"] = "afvist",
            ["reason.Override"] = "resultatet er ændret til et bedre",
            ["reason.Critical"] = "en kritisk fejl",
            ["reason.UseAsIs"] = "en fejl bruges som den er",
            ["reason.Concession"] = "en dispensation",
            ["disp.UseAsIs"] = "Brug som den er",
            ["disp.Rework"] = "Omarbejd",
            ["disp.Scrap"] = "Kassér",
            ["disp.ReturnToSupplier"] = "Retur til leverandør",
            ["disp.Sort"] = "Sortér"
        },
        ["pl"] = new()
        {
            ["second.title"] = "{0} wymaga Twojego drugiego zatwierdzenia",
            ["second.intro"] = "{0} zatwierdził(a) kontrolę z wynikiem {1}. Reguła wymaga drugiego zatwierdzenia: {2}.",
            ["conc.title"] = "Odstępstwo {0} czeka na Twoje zatwierdzenie",
            ["conc.intro"] = "{0} prosi o użycie materiału poza specyfikacją: {1}.",
            ["conc.second.title"] = "Odstępstwo {0} wymaga Twojego drugiego zatwierdzenia",
            ["conc.decided.title"] = "Odstępstwo {0}: {1}",
            ["conc.decided.intro"] = "{0} podjął(a) decyzję w sprawie Twojego wniosku o odstępstwo: {1}.",
            ["ncr.review.title"] = "{0}: potrzebna Twoja rekomendacja",
            ["ncr.review.intro"] = "{0} prosi zespół oceniający o rekomendację postępowania z zablokowanym materiałem.",
            ["ncr.decided.title"] = "{0}: decyzja ({1})",
            ["ncr.decided.intro"] = "{0} zdecydował(a) o postępowaniu z zablokowanym materiałem: {1}.",
            ["ncr.shared.title"] = "DAFA udostępnia raport niezgodności {0}",
            ["ncr.shared.intro"] = "DAFA udostępniła Wam raport niezgodności dotyczący Waszej dostawy.",
            ["f.number"] = "Numer",
            ["f.quantity"] = "Ilość",
            ["f.location"] = "Lokalizacja",
            ["f.deviation"] = "Odstępstwo",
            ["open.inspection"] = "Otwórz kontrolę",
            ["open.concession"] = "Otwórz odstępstwo",
            ["open.ncr"] = "Otwórz raport niezgodności",
            ["approved"] = "zatwierdzone",
            ["rejected"] = "odrzucone",
            ["reason.Override"] = "wynik zmieniono na lepszy",
            ["reason.Critical"] = "wada krytyczna",
            ["reason.UseAsIs"] = "wada użyta bez zmian",
            ["reason.Concession"] = "odstępstwo",
            ["disp.UseAsIs"] = "Użyć bez zmian",
            ["disp.Rework"] = "Przeróbka",
            ["disp.Scrap"] = "Złom",
            ["disp.ReturnToSupplier"] = "Zwrot do dostawcy",
            ["disp.Sort"] = "Sortowanie"
        },
        ["it"] = new()
        {
            ["second.title"] = "{0} richiede la tua seconda approvazione",
            ["second.intro"] = "{0} ha approvato l'ispezione con il risultato {1}. Una regola richiede una seconda approvazione: {2}.",
            ["conc.title"] = "La deroga {0} attende la tua approvazione",
            ["conc.intro"] = "{0} chiede di usare materiale fuori specifica: {1}.",
            ["conc.second.title"] = "La deroga {0} richiede la tua seconda approvazione",
            ["conc.decided.title"] = "Deroga {0}: {1}",
            ["conc.decided.intro"] = "{0} ha deciso sulla tua richiesta di deroga: {1}.",
            ["ncr.review.title"] = "{0}: serve la tua raccomandazione",
            ["ncr.review.intro"] = "{0} chiede al comitato di valutazione di raccomandare una disposizione per il materiale bloccato.",
            ["ncr.decided.title"] = "{0}: deciso ({1})",
            ["ncr.decided.intro"] = "{0} ha deciso la disposizione del materiale bloccato: {1}.",
            ["ncr.shared.title"] = "DAFA condivide il rapporto di non conformità {0}",
            ["ncr.shared.intro"] = "DAFA ha condiviso con voi un rapporto di non conformità sulla vostra fornitura.",
            ["f.number"] = "Numero",
            ["f.quantity"] = "Quantità",
            ["f.location"] = "Ubicazione",
            ["f.deviation"] = "Deviazione",
            ["open.inspection"] = "Apri l'ispezione",
            ["open.concession"] = "Apri la deroga",
            ["open.ncr"] = "Apri il rapporto di non conformità",
            ["approved"] = "approvata",
            ["rejected"] = "respinta",
            ["reason.Override"] = "il risultato è stato cambiato in uno migliore",
            ["reason.Critical"] = "un difetto critico",
            ["reason.UseAsIs"] = "un difetto è usato così com'è",
            ["reason.Concession"] = "una deroga",
            ["disp.UseAsIs"] = "Usare così com'è",
            ["disp.Rework"] = "Rilavorazione",
            ["disp.Scrap"] = "Rottamazione",
            ["disp.ReturnToSupplier"] = "Reso al fornitore",
            ["disp.Sort"] = "Selezione"
        }
    };

    /// <summary>The text in the language, English when missing.</summary>
    public static string Get(string lang, string key) =>
        Texts.TryGetValue(lang, out var t) && t.TryGetValue(key, out var v) ? v : Texts["en"].TryGetValue(key, out var en) ? en : key;

    private static string Format(string lang, string key, params object?[] args) => string.Format(ReportTexts.Culture(lang), Get(lang, key), args);

    private NotificationMessage Build(string lang, string title, string intro, List<EmailFact> facts, string? note, string link, string buttonKey)
    {
        var text = string.Join(" ", new[] { intro, string.IsNullOrWhiteSpace(note) ? null : "“" + note!.Trim() + "”" }.Where(x => x is not null));
        var button = new EmailLink(Get(lang, buttonKey), _links.Absolute(link));
        var footer = NotificationTexts.Get(lang, "footer");
        var commentNote = string.IsNullOrWhiteSpace(note) ? null : ReportTexts.Get(lang, "comment") + ": " + note!.Trim();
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

    private async Task<string> SiteAsync(Guid siteId, CancellationToken ct)
    {
        var site = await _db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == siteId, ct);
        return site is null ? "" : site.Code + " – " + site.Name;
    }

    private static string Item(string no, string name) => string.Join(" ", new[] { no, name }.Where(s => !string.IsNullOrWhiteSpace(s)));

    private static string Qty(string lang, decimal q, string unit) => q.ToString("0.##", ReportTexts.Culture(lang)) + " " + unit;

    /// <summary>An inspection waits for a second approval: the users who may give it.</summary>
    public async Task<int> SecondApprovalAsync(Inspection i, IEnumerable<Guid> recipients, AccessProfile actor, IReadOnlyList<string> reasons, CancellationToken ct)
    {
        var site = await SiteAsync(i.SiteId, ct);
        var link = "/inspections/" + i.Id;
        return await _notifications.NotifyEachAsync(recipients.Where(id => id != actor.UserId), KindSecondApproval, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var why = string.Join(", ", reasons.Select(r => Get(lang, "reason." + r)));
            var facts = new List<EmailFact>
            {
                new(ReportTexts.Get(lang, "order"), i.OrderNo),
                new(ReportTexts.Get(lang, "item"), Item(i.ItemNo, i.ItemName)),
                new(ReportTexts.Get(lang, "site"), site),
                new(ReportTexts.Get(lang, "result"), ReportTexts.Get(lang, "result." + i.Result))
            };
            return Build(lang, Format(lang, "second.title", i.Number), Format(lang, "second.intro", actor.Name, ReportTexts.Get(lang, "result." + i.Result), why), facts, i.OverrideComment, link, "open.inspection");
        }, "second:" + i.Id.ToString("N") + ":" + i.UpdatedAt.Ticks, ct);
    }

    /// <summary>A concession waits for a (first or second) approval.</summary>
    public async Task<int> ConcessionWaitingAsync(Concession c, IEnumerable<Guid> recipients, AccessProfile actor, bool second, CancellationToken ct)
    {
        var site = await SiteAsync(c.SiteId, ct);
        var link = "/concessions/" + c.Id;
        return await _notifications.NotifyEachAsync(recipients.Where(id => id != actor.UserId), KindConcessionWaiting, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var facts = new List<EmailFact>
            {
                new(ReportTexts.Get(lang, "item"), Item(c.ItemNo, c.ItemName)),
                new(ReportTexts.Get(lang, "order"), c.LotNo),
                new(Get(lang, "f.quantity"), Qty(lang, c.Quantity, c.Unit)),
                new(ReportTexts.Get(lang, "site"), site)
            };
            var title = Format(lang, second ? "conc.second.title" : "conc.title", c.Number);
            return Build(lang, title, Format(lang, "conc.intro", actor.Name, c.Deviation), facts, c.Reason, link, "open.concession");
        }, (second ? "conc2:" : "conc1:") + c.Id.ToString("N") + ":" + c.UpdatedAt.Ticks, ct);
    }

    /// <summary>A concession was approved or rejected: the person who asked for it.</summary>
    public async Task<int> ConcessionDecidedAsync(Concession c, AccessProfile actor, CancellationToken ct)
    {
        if (c.RequestedById == actor.UserId)
        {
            return 0;
        }
        var link = "/concessions/" + c.Id;
        return await _notifications.NotifyEachAsync(new[] { c.RequestedById }, KindConcessionDecided, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var outcome = Get(lang, c.Status == ConcessionStatus.Approved ? "approved" : "rejected");
            var facts = new List<EmailFact>
            {
                new(ReportTexts.Get(lang, "item"), Item(c.ItemNo, c.ItemName)),
                new(Get(lang, "f.deviation"), c.Deviation)
            };
            return Build(lang, Format(lang, "conc.decided.title", c.Number, outcome), Format(lang, "conc.decided.intro", actor.Name, outcome), facts, c.DecisionComment, link, "open.concession");
        }, "concd:" + c.Id.ToString("N") + ":" + c.Status, ct);
    }

    /// <summary>An NCR went to review: the board members.</summary>
    public async Task<int> NcrReviewAsync(Ncr n, IEnumerable<Guid> reviewers, AccessProfile actor, CancellationToken ct)
    {
        var site = await SiteAsync(n.SiteId, ct);
        var link = "/ncr/" + n.Id;
        return await _notifications.NotifyEachAsync(reviewers.Where(id => id != actor.UserId), KindNcrReview, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var facts = new List<EmailFact>
            {
                new(ReportTexts.Get(lang, "item"), Item(n.ItemNo, n.ItemName)),
                new(Get(lang, "f.quantity"), Qty(lang, n.Quantity, n.Unit)),
                new(Get(lang, "f.location"), n.Location),
                new(ReportTexts.Get(lang, "site"), site)
            };
            return Build(lang, Format(lang, "ncr.review.title", n.Number), Format(lang, "ncr.review.intro", actor.Name), facts, n.Description, link, "open.ncr");
        }, "ncrrev:" + n.Id.ToString("N"), ct);
    }

    /// <summary>An NCR was decided: the person who raised it and the board.</summary>
    public async Task<int> NcrDecidedAsync(Ncr n, IEnumerable<Guid> recipients, AccessProfile actor, CancellationToken ct)
    {
        var link = "/ncr/" + n.Id;
        return await _notifications.NotifyEachAsync(recipients.Where(id => id != actor.UserId), KindNcrDecided, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var disp = Get(lang, "disp." + n.Disposition);
            var facts = new List<EmailFact>
            {
                new(ReportTexts.Get(lang, "item"), Item(n.ItemNo, n.ItemName)),
                new(Get(lang, "f.quantity"), Qty(lang, n.Quantity, n.Unit))
            };
            return Build(lang, Format(lang, "ncr.decided.title", n.Number, disp), Format(lang, "ncr.decided.intro", actor.Name, disp), facts, n.DecisionComment, link, "open.ncr");
        }, "ncrdec:" + n.Id.ToString("N"), ct);
    }

    /// <summary>An NCR was shared with the supplier: its active users.</summary>
    public async Task<int> NcrSharedAsync(Ncr n, AccessProfile actor, CancellationToken ct)
    {
        if (n.SupplierId is not Guid sid)
        {
            return 0;
        }
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive && u.IsExternal && u.SupplierId == sid).Select(u => u.Id).ToListAsync(ct);
        var link = "/ncr/" + n.Id;
        return await _notifications.NotifyEachAsync(users, KindNcrShared, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var facts = new List<EmailFact>
            {
                new(ReportTexts.Get(lang, "order"), n.OrderNo),
                new(ReportTexts.Get(lang, "item"), Item(n.ItemNo, n.ItemName)),
                new(Get(lang, "f.quantity"), Qty(lang, n.Quantity, n.Unit))
            };
            return Build(lang, Format(lang, "ncr.shared.title", n.Number), Get(lang, "ncr.shared.intro"), facts, null, link, "open.ncr");
        }, "ncrshare:" + n.Id.ToString("N") + ":" + (n.SharedWithSupplierAt ?? DateTime.MinValue).Ticks, ct);
    }
}
