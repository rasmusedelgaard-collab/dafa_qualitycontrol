using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Notifications;

/// <summary>
/// Release 4, batch H: notifications of 8D disciplines, customer complaints and supplier
/// self-inspections. In-app and outbox e-mail per recipient, in the recipient's language, through
/// their notification preferences; never to the person who acted. Saved by the caller.
/// </summary>
public sealed class RecordNotifier
{
    public const string KindDisciplineAssigned = "CapaDisciplineAssigned";
    public const string KindComplaintNew = "ComplaintNew";
    public const string KindComplaintAssigned = "ComplaintAssigned";
    public const string KindSelfAssigned = "SelfInspectionAssigned";
    public const string KindSelfSubmitted = "SelfInspectionSubmitted";
    public const string KindSelfReviewed = "SelfInspectionReviewed";

    private readonly IAppDbContext _db;
    private readonly NotificationService _notifications;
    private readonly AppLinkOptions _links;

    public RecordNotifier(IAppDbContext db, NotificationService notifications, AppLinkOptions links)
    {
        _db = db;
        _notifications = notifications;
        _links = links;
    }

    private static readonly Dictionary<string, Dictionary<string, string>> Texts = new()
    {
        ["en"] = new()
        {
            ["d.title"] = "{0}: you own {1} of the 8D report",
            ["d.intro"] = "{0} made you responsible for {1} of the 8D report.",
            ["cc.new.title"] = "New customer complaint {0} from {1}",
            ["cc.new.intro"] = "{0} logged a customer complaint at your site.",
            ["cc.assigned.title"] = "Customer complaint {0} is yours to investigate",
            ["cc.assigned.intro"] = "{0} made you responsible for the investigation and the answer to the customer.",
            ["si.assigned.title"] = "DAFA asks for self-inspection {0} before shipment",
            ["si.assigned.intro"] = "Please inspect the lot with the checklist DAFA assigned and submit the result before you ship.",
            ["si.submitted.title"] = "Self-inspection {0} from {1} is ready for review",
            ["si.submitted.intro"] = "{0} submitted a self-inspection before shipment with the result {1}.",
            ["si.reviewed.title"] = "Self-inspection {0}: {1}",
            ["si.reviewed.intro"] = "DAFA reviewed your self-inspection: {0}.",
            ["f.customer"] = "Customer",
            ["f.due"] = "Due",
            ["f.quantity"] = "Quantity",
            ["f.discipline"] = "Discipline",
            ["accepted"] = "accepted",
            ["rejected"] = "rejected",
            ["returned"] = "sent back for correction",
            ["open.capa"] = "Open the CAPA",
            ["open.complaint"] = "Open the complaint",
            ["open.self"] = "Open the self-inspection",
            ["d1"] = "D1 Team", ["d2"] = "D2 Problem", ["d3"] = "D3 Containment", ["d4"] = "D4 Root cause",
            ["d5"] = "D5 Corrective actions", ["d6"] = "D6 Implementation", ["d7"] = "D7 Prevention", ["d8"] = "D8 Recognition"
        },
        ["da"] = new()
        {
            ["d.title"] = "{0}: du er ansvarlig for {1} i 8D-rapporten",
            ["d.intro"] = "{0} har gjort dig ansvarlig for {1} i 8D-rapporten.",
            ["cc.new.title"] = "Ny kundereklamation {0} fra {1}",
            ["cc.new.intro"] = "{0} har registreret en kundereklamation på dit site.",
            ["cc.assigned.title"] = "Du skal undersøge kundereklamation {0}",
            ["cc.assigned.intro"] = "{0} har gjort dig ansvarlig for undersøgelsen og svaret til kunden.",
            ["si.assigned.title"] = "DAFA beder om egenkontrol {0} før afsendelse",
            ["si.assigned.intro"] = "Kontrollér partiet med den tjekliste, DAFA har tildelt, og indsend resultatet før afsendelse.",
            ["si.submitted.title"] = "Egenkontrol {0} fra {1} er klar til vurdering",
            ["si.submitted.intro"] = "{0} har indsendt en egenkontrol før afsendelse med resultatet {1}.",
            ["si.reviewed.title"] = "Egenkontrol {0}: {1}",
            ["si.reviewed.intro"] = "DAFA har vurderet jeres egenkontrol: {0}.",
            ["f.customer"] = "Kunde",
            ["f.due"] = "Frist",
            ["f.quantity"] = "Antal",
            ["f.discipline"] = "Disciplin",
            ["accepted"] = "godkendt",
            ["rejected"] = "afvist",
            ["returned"] = "sendt tilbage til rettelse",
            ["open.capa"] = "Åbn CAPA",
            ["open.complaint"] = "Åbn reklamationen",
            ["open.self"] = "Åbn egenkontrollen",
            ["d1"] = "D1 Team", ["d2"] = "D2 Problem", ["d3"] = "D3 Inddæmning", ["d4"] = "D4 Grundårsag",
            ["d5"] = "D5 Korrigerende handlinger", ["d6"] = "D6 Implementering", ["d7"] = "D7 Forebyggelse", ["d8"] = "D8 Anerkendelse"
        },
        ["pl"] = new()
        {
            ["d.title"] = "{0}: odpowiadasz za {1} raportu 8D",
            ["d.intro"] = "{0} wyznaczył(a) Cię jako odpowiedzialną osobę za {1} raportu 8D.",
            ["cc.new.title"] = "Nowa reklamacja klienta {0} od {1}",
            ["cc.new.intro"] = "{0} zarejestrował(a) reklamację klienta w Twoim zakładzie.",
            ["cc.assigned.title"] = "Reklamacja klienta {0} jest do zbadania przez Ciebie",
            ["cc.assigned.intro"] = "{0} wyznaczył(a) Cię do zbadania sprawy i odpowiedzi klientowi.",
            ["si.assigned.title"] = "DAFA prosi o kontrolę własną {0} przed wysyłką",
            ["si.assigned.intro"] = "Prosimy skontrolować partię według listy kontrolnej przypisanej przez DAFA i przesłać wynik przed wysyłką.",
            ["si.submitted.title"] = "Kontrola własna {0} od {1} czeka na ocenę",
            ["si.submitted.intro"] = "{0} przesłał(a) kontrolę własną przed wysyłką z wynikiem {1}.",
            ["si.reviewed.title"] = "Kontrola własna {0}: {1}",
            ["si.reviewed.intro"] = "DAFA oceniła Waszą kontrolę własną: {0}.",
            ["f.customer"] = "Klient",
            ["f.due"] = "Termin",
            ["f.quantity"] = "Ilość",
            ["f.discipline"] = "Dyscyplina",
            ["accepted"] = "zaakceptowana",
            ["rejected"] = "odrzucona",
            ["returned"] = "odesłana do poprawy",
            ["open.capa"] = "Otwórz CAPA",
            ["open.complaint"] = "Otwórz reklamację",
            ["open.self"] = "Otwórz kontrolę własną",
            ["d1"] = "D1 Zespół", ["d2"] = "D2 Problem", ["d3"] = "D3 Działania doraźne", ["d4"] = "D4 Przyczyna źródłowa",
            ["d5"] = "D5 Działania korygujące", ["d6"] = "D6 Wdrożenie", ["d7"] = "D7 Zapobieganie", ["d8"] = "D8 Docenienie zespołu"
        },
        ["it"] = new()
        {
            ["d.title"] = "{0}: sei responsabile di {1} del rapporto 8D",
            ["d.intro"] = "{0} ti ha reso responsabile di {1} del rapporto 8D.",
            ["cc.new.title"] = "Nuovo reclamo cliente {0} da {1}",
            ["cc.new.intro"] = "{0} ha registrato un reclamo cliente nel tuo stabilimento.",
            ["cc.assigned.title"] = "Il reclamo cliente {0} è da analizzare da te",
            ["cc.assigned.intro"] = "{0} ti ha reso responsabile dell'analisi e della risposta al cliente.",
            ["si.assigned.title"] = "DAFA chiede l'autocontrollo {0} prima della spedizione",
            ["si.assigned.intro"] = "Controllate il lotto con la checklist assegnata da DAFA e inviate il risultato prima della spedizione.",
            ["si.submitted.title"] = "L'autocontrollo {0} di {1} è pronto per la revisione",
            ["si.submitted.intro"] = "{0} ha inviato un autocontrollo prima della spedizione con il risultato {1}.",
            ["si.reviewed.title"] = "Autocontrollo {0}: {1}",
            ["si.reviewed.intro"] = "DAFA ha valutato il vostro autocontrollo: {0}.",
            ["f.customer"] = "Cliente",
            ["f.due"] = "Scadenza",
            ["f.quantity"] = "Quantità",
            ["f.discipline"] = "Disciplina",
            ["accepted"] = "accettato",
            ["rejected"] = "respinto",
            ["returned"] = "rimandato per correzione",
            ["open.capa"] = "Apri la CAPA",
            ["open.complaint"] = "Apri il reclamo",
            ["open.self"] = "Apri l'autocontrollo",
            ["d1"] = "D1 Team", ["d2"] = "D2 Problema", ["d3"] = "D3 Contenimento", ["d4"] = "D4 Causa radice",
            ["d5"] = "D5 Azioni correttive", ["d6"] = "D6 Attuazione", ["d7"] = "D7 Prevenzione", ["d8"] = "D8 Riconoscimento"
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

    private static string Item(string no, string name) => string.Join(" ", new[] { no, name }.Where(s => !string.IsNullOrWhiteSpace(s)));

    private static string Date(string lang, DateOnly? d) => d?.ToString("d", ReportTexts.Culture(lang)) ?? "";

    private static string Qty(string lang, decimal q, string unit) => q.ToString("0.##", ReportTexts.Culture(lang)) + " " + unit;

    private async Task<List<Guid>> SupplierUsersAsync(Guid supplierId, CancellationToken ct) =>
        await _db.Users.AsNoTracking().Where(u => u.IsActive && u.IsExternal && u.SupplierId == supplierId).Select(u => u.Id).ToListAsync(ct);

    /// <summary>A discipline of an 8D report was given to someone.</summary>
    public async Task<int> DisciplineAssignedAsync(Capa capa, CapaDiscipline d, AccessProfile actor, CancellationToken ct)
    {
        if (d.OwnerId is not Guid owner || owner == actor.UserId)
        {
            return 0;
        }
        var link = "/capa/" + capa.Id;
        return await _notifications.NotifyEachAsync(new[] { owner }, KindDisciplineAssigned, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var step = Get(lang, "d" + d.Step);
            var facts = new List<EmailFact> { new(Get(lang, "f.discipline"), step), new(Get(lang, "f.due"), Date(lang, d.DueDate)) };
            return Build(lang, Format(lang, "d.title", capa.Number, step), Format(lang, "d.intro", actor.Name, step), facts, capa.Title, link, "open.capa");
        }, "8d:" + d.Id.ToString("N") + ":" + owner.ToString("N"), ct);
    }

    /// <summary>A complaint was logged: the QC managers of the site.</summary>
    public async Task<int> ComplaintNewAsync(Complaint c, IEnumerable<Guid> managers, AccessProfile actor, CancellationToken ct)
    {
        var link = "/complaints/" + c.Id;
        return await _notifications.NotifyEachAsync(managers.Where(id => id != actor.UserId && id != c.OwnerId), KindComplaintNew, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, Format(lang, "cc.new.title", c.Number, c.CustomerName), Format(lang, "cc.new.intro", actor.Name), Facts(lang, c), c.Description, link, "open.complaint");
        }, "cc-new:" + c.Id.ToString("N"), ct);
    }

    /// <summary>The owner of a complaint was set (new complaint or a new owner).</summary>
    public async Task<int> ComplaintAssignedAsync(Complaint c, AccessProfile actor, CancellationToken ct)
    {
        if (c.OwnerId == actor.UserId)
        {
            return 0;
        }
        var link = "/complaints/" + c.Id;
        return await _notifications.NotifyEachAsync(new[] { c.OwnerId }, KindComplaintAssigned, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, Format(lang, "cc.assigned.title", c.Number), Format(lang, "cc.assigned.intro", actor.Name), Facts(lang, c), c.Description, link, "open.complaint");
        }, "cc-owner:" + c.Id.ToString("N") + ":" + c.OwnerId.ToString("N"), ct);
    }

    private static List<EmailFact> Facts(string lang, Complaint c)
    {
        var facts = new List<EmailFact>
        {
            new(Get(lang, "f.customer"), c.CustomerName),
            new(ReportTexts.Get(lang, "item"), Item(c.ItemNo, c.ItemName)),
            new(Get(lang, "f.due"), Date(lang, c.ResponseDue))
        };
        if (!string.IsNullOrWhiteSpace(c.OrderNo))
        {
            facts.Insert(1, new EmailFact(ReportTexts.Get(lang, "order"), c.OrderNo));
        }
        return facts;
    }

    /// <summary>A self-inspection was assigned to a supplier: its active users.</summary>
    public async Task<int> SelfAssignedAsync(SupplierInspection s, CancellationToken ct)
    {
        var users = await SupplierUsersAsync(s.SupplierId, ct);
        var link = "/self-inspections/" + s.Id;
        return await _notifications.NotifyEachAsync(users, KindSelfAssigned, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, Format(lang, "si.assigned.title", s.Number), Get(lang, "si.assigned.intro"), SelfFacts(lang, s), s.Instructions, link, "open.self");
        }, "si-assigned:" + s.Id.ToString("N"), ct);
    }

    /// <summary>A supplier submitted a self-inspection: the person who assigned it and the QC managers of the site.</summary>
    public async Task<int> SelfSubmittedAsync(SupplierInspection s, IEnumerable<Guid> recipients, string supplierName, AccessProfile actor, CancellationToken ct)
    {
        var link = "/self-inspections/" + s.Id;
        return await _notifications.NotifyEachAsync(recipients.Where(id => id != actor.UserId), KindSelfSubmitted, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var result = ReportTexts.Get(lang, "result." + s.Result);
            return Build(lang, Format(lang, "si.submitted.title", s.Number, supplierName), Format(lang, "si.submitted.intro", actor.Name, result), SelfFacts(lang, s), s.SupplierComment, link, "open.self");
        }, "si-submitted:" + s.Id.ToString("N") + ":" + (s.SubmittedAt ?? DateTime.MinValue).Ticks, ct);
    }

    /// <summary>DAFA accepted, rejected or returned a self-inspection: the supplier's users.</summary>
    public async Task<int> SelfReviewedAsync(SupplierInspection s, string outcomeKey, CancellationToken ct)
    {
        var users = await SupplierUsersAsync(s.SupplierId, ct);
        var link = "/self-inspections/" + s.Id;
        return await _notifications.NotifyEachAsync(users, KindSelfReviewed, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var outcome = Get(lang, outcomeKey);
            var note = outcomeKey == "returned" ? s.ReturnComment : s.ReviewComment;
            return Build(lang, Format(lang, "si.reviewed.title", s.Number, outcome), Format(lang, "si.reviewed.intro", outcome), SelfFacts(lang, s), note, link, "open.self");
        }, "si-reviewed:" + s.Id.ToString("N") + ":" + outcomeKey + ":" + DateTime.UtcNow.Ticks, ct);
    }

    private static List<EmailFact> SelfFacts(string lang, SupplierInspection s) => new()
    {
        new(ReportTexts.Get(lang, "order"), s.OrderNo),
        new(ReportTexts.Get(lang, "item"), Item(s.ItemNo, s.ItemName)),
        new(Get(lang, "f.quantity"), Qty(lang, s.Quantity, s.Unit)),
        new(Get(lang, "f.due"), Date(lang, s.DueDate))
    };
}
