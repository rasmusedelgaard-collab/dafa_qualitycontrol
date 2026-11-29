using Dafa.Quality.Core.Reports;

namespace Dafa.Quality.Core.Notifications;

/// <summary>
/// Fixed texts of notifications and e-mails in English, Danish, Polish and Italian. Labels shared
/// with the PDF report (order, item, site, result names) come from <see cref="ReportTexts"/>.
/// A missing text falls back to English. Placeholders use string.Format ({0}, {1}).
/// </summary>
public static class NotificationTexts
{
    public static readonly IReadOnlyDictionary<string, string> En = new Dictionary<string, string>
    {
        ["submitted.title"] = "{0} is waiting for your approval",
        ["submitted.intro"] = "{0} has submitted an inspection for approval.",
        ["returned.title"] = "{0} was returned to you",
        ["returned.intro"] = "{0} returned the inspection. Please correct it and submit it again.",
        ["approved.title"] = "{0} was approved",
        ["approved.intro"] = "{0} approved the inspection with the result {1}.",
        ["failed.title"] = "{0} failed",
        ["failed.intro"] = "The final result of this inspection is {0}.",
        ["critical"] = "Critical nonconformities: {0}",
        ["open"] = "Open the inspection",
        ["approvals"] = "All inspections waiting for approval",
        ["footer"] = "You receive this e-mail because of your role in DAFA Quality. It was sent automatically; please do not reply.",
        ["capa.assigned.title"] = "{0}: you are responsible",
        ["capa.assigned.intro"] = "{0} made you responsible for this CAPA.",
        ["capa.action.title"] = "{0}: new action for you",
        ["capa.action.intro"] = "{0} gave you an action in this CAPA.",
        ["capa.due.title"] = "{0} is due on {1}",
        ["capa.due.intro"] = "This CAPA is not closed yet and is due soon.",
        ["capa.overdue.title"] = "{0} is overdue",
        ["capa.overdue.intro"] = "This CAPA was due on {0} and is not closed.",
        ["capa.actionDue.title"] = "Action in {0} is due on {1}",
        ["capa.actionDue.intro"] = "Your action is not done yet and is due soon.",
        ["capa.actionOverdue.title"] = "Action in {0} is overdue",
        ["capa.actionOverdue.intro"] = "This action was due on {0} and is not done.",
        ["capa.submitted.title"] = "{0} is waiting for verification",
        ["capa.submitted.intro"] = "{0} has completed the actions and asks you to verify that they are effective.",
        ["capa.returned.title"] = "{0} was sent back to you",
        ["capa.returned.intro"] = "{0} did not accept the verification. Please continue the work.",
        ["capa.closed.title"] = "{0} was closed",
        ["capa.closed.intro"] = "{0} verified the actions as effective and closed the CAPA.",
        ["capa.open"] = "Open the CAPA",
        ["capa.f.title"] = "Title",
        ["capa.f.due"] = "Due date",
        ["capa.f.owner"] = "Responsible",
        ["capa.f.inspection"] = "Inspection",
        ["capa.f.action"] = "Action",
        ["capa.status.Open"] = "Open",
        ["capa.status.InProgress"] = "In progress",
        ["capa.status.Verification"] = "Waiting for verification",
        ["capa.status.Closed"] = "Closed",
        ["capa.kind.Containment"] = "Containment",
        ["capa.kind.Corrective"] = "Corrective action",
        ["capa.kind.Preventive"] = "Preventive action"
    };

    public static readonly IReadOnlyDictionary<string, string> Da = new Dictionary<string, string>
    {
        ["submitted.title"] = "{0} afventer din godkendelse",
        ["submitted.intro"] = "{0} har indsendt en inspektion til godkendelse.",
        ["returned.title"] = "{0} er sendt retur til dig",
        ["returned.intro"] = "{0} har sendt inspektionen retur. Ret den, og indsend den igen.",
        ["approved.title"] = "{0} er godkendt",
        ["approved.intro"] = "{0} har godkendt inspektionen med resultatet {1}.",
        ["failed.title"] = "{0} er afvist",
        ["failed.intro"] = "Det endelige resultat af inspektionen er {0}.",
        ["critical"] = "Kritiske fejl: {0}",
        ["open"] = "Åbn inspektionen",
        ["approvals"] = "Alle inspektioner, der afventer godkendelse",
        ["footer"] = "Du modtager denne e-mail på grund af din rolle i DAFA Quality. Den er sendt automatisk – svar venligst ikke på den.",
        ["capa.assigned.title"] = "{0}: du er ansvarlig",
        ["capa.assigned.intro"] = "{0} har gjort dig ansvarlig for denne CAPA.",
        ["capa.action.title"] = "{0}: ny handling til dig",
        ["capa.action.intro"] = "{0} har givet dig en handling i denne CAPA.",
        ["capa.due.title"] = "{0} har frist {1}",
        ["capa.due.intro"] = "Denne CAPA er ikke lukket endnu, og fristen nærmer sig.",
        ["capa.overdue.title"] = "{0} har overskredet fristen",
        ["capa.overdue.intro"] = "Fristen for denne CAPA var {0}, og den er ikke lukket.",
        ["capa.actionDue.title"] = "Handling i {0} har frist {1}",
        ["capa.actionDue.intro"] = "Din handling er ikke udført endnu, og fristen nærmer sig.",
        ["capa.actionOverdue.title"] = "Handling i {0} har overskredet fristen",
        ["capa.actionOverdue.intro"] = "Fristen for denne handling var {0}, og den er ikke udført.",
        ["capa.submitted.title"] = "{0} afventer verifikation",
        ["capa.submitted.intro"] = "{0} har gennemført handlingerne og beder dig verificere, at de er effektive.",
        ["capa.returned.title"] = "{0} er sendt tilbage til dig",
        ["capa.returned.intro"] = "{0} har ikke godkendt verifikationen. Fortsæt arbejdet.",
        ["capa.closed.title"] = "{0} er lukket",
        ["capa.closed.intro"] = "{0} har verificeret handlingerne som effektive og lukket CAPA'en.",
        ["capa.open"] = "Åbn CAPA'en",
        ["capa.f.title"] = "Titel",
        ["capa.f.due"] = "Frist",
        ["capa.f.owner"] = "Ansvarlig",
        ["capa.f.inspection"] = "Inspektion",
        ["capa.f.action"] = "Handling",
        ["capa.status.Open"] = "Åben",
        ["capa.status.InProgress"] = "I gang",
        ["capa.status.Verification"] = "Afventer verifikation",
        ["capa.status.Closed"] = "Lukket",
        ["capa.kind.Containment"] = "Umiddelbar handling",
        ["capa.kind.Corrective"] = "Korrigerende handling",
        ["capa.kind.Preventive"] = "Forebyggende handling"
    };

    public static readonly IReadOnlyDictionary<string, string> Pl = new Dictionary<string, string>
    {
        ["submitted.title"] = "{0} czeka na Twoje zatwierdzenie",
        ["submitted.intro"] = "Kontrola została wysłana do zatwierdzenia przez: {0}.",
        ["returned.title"] = "{0} została zwrócona do poprawy",
        ["returned.intro"] = "Kontrola została zwrócona przez: {0}. Popraw ją i wyślij ponownie.",
        ["approved.title"] = "{0} została zatwierdzona",
        ["approved.intro"] = "Kontrola została zatwierdzona przez: {0}. Wynik: {1}.",
        ["failed.title"] = "{0} – wynik negatywny",
        ["failed.intro"] = "Ostateczny wynik tej kontroli: {0}.",
        ["critical"] = "Niezgodności krytyczne: {0}",
        ["open"] = "Otwórz kontrolę",
        ["approvals"] = "Wszystkie kontrole czekające na zatwierdzenie",
        ["footer"] = "Otrzymujesz tę wiadomość ze względu na swoją rolę w DAFA Quality. Wiadomość została wysłana automatycznie – prosimy na nią nie odpowiadać.",
        ["capa.assigned.title"] = "{0}: jesteś osobą odpowiedzialną",
        ["capa.assigned.intro"] = "{0} przypisuje Ci odpowiedzialność za tę sprawę CAPA.",
        ["capa.action.title"] = "{0}: nowe działanie dla Ciebie",
        ["capa.action.intro"] = "{0} przypisuje Ci działanie w tej sprawie CAPA.",
        ["capa.due.title"] = "{0}: termin {1}",
        ["capa.due.intro"] = "Ta sprawa CAPA nie jest jeszcze zamknięta, a termin się zbliża.",
        ["capa.overdue.title"] = "{0}: termin minął",
        ["capa.overdue.intro"] = "Termin tej sprawy CAPA upłynął {0}, a sprawa nie jest zamknięta.",
        ["capa.actionDue.title"] = "Działanie w {0}: termin {1}",
        ["capa.actionDue.intro"] = "Twoje działanie nie zostało jeszcze wykonane, a termin się zbliża.",
        ["capa.actionOverdue.title"] = "Działanie w {0}: termin minął",
        ["capa.actionOverdue.intro"] = "Termin tego działania upłynął {0}, a działanie nie zostało wykonane.",
        ["capa.submitted.title"] = "{0} czeka na weryfikację",
        ["capa.submitted.intro"] = "Działania zostały zakończone przez: {0}. Sprawdź, czy są skuteczne.",
        ["capa.returned.title"] = "{0} została Ci zwrócona",
        ["capa.returned.intro"] = "Weryfikacja nie została zaakceptowana przez: {0}. Kontynuuj pracę.",
        ["capa.closed.title"] = "{0} została zamknięta",
        ["capa.closed.intro"] = "Działania zostały uznane za skuteczne, a sprawa CAPA zamknięta przez: {0}.",
        ["capa.open"] = "Otwórz sprawę CAPA",
        ["capa.f.title"] = "Tytuł",
        ["capa.f.due"] = "Termin",
        ["capa.f.owner"] = "Osoba odpowiedzialna",
        ["capa.f.inspection"] = "Kontrola",
        ["capa.f.action"] = "Działanie",
        ["capa.status.Open"] = "Otwarta",
        ["capa.status.InProgress"] = "W toku",
        ["capa.status.Verification"] = "Czeka na weryfikację",
        ["capa.status.Closed"] = "Zamknięta",
        ["capa.kind.Containment"] = "Działanie natychmiastowe",
        ["capa.kind.Corrective"] = "Działanie korygujące",
        ["capa.kind.Preventive"] = "Działanie zapobiegawcze"
    };

    public static readonly IReadOnlyDictionary<string, string> It = new Dictionary<string, string>
    {
        ["submitted.title"] = "{0} è in attesa della tua approvazione",
        ["submitted.intro"] = "{0} ha inviato un'ispezione per l'approvazione.",
        ["returned.title"] = "{0} ti è stata restituita",
        ["returned.intro"] = "{0} ha restituito l'ispezione. Correggila e inviala di nuovo.",
        ["approved.title"] = "{0} è stata approvata",
        ["approved.intro"] = "{0} ha approvato l'ispezione con esito {1}.",
        ["failed.title"] = "{0}: esito non conforme",
        ["failed.intro"] = "L'esito finale di questa ispezione è {0}.",
        ["critical"] = "Non conformità critiche: {0}",
        ["open"] = "Apri l'ispezione",
        ["approvals"] = "Tutte le ispezioni in attesa di approvazione",
        ["footer"] = "Ricevi questa e-mail per il tuo ruolo in DAFA Quality. È stata inviata automaticamente: ti preghiamo di non rispondere.",
        ["capa.assigned.title"] = "{0}: sei il responsabile",
        ["capa.assigned.intro"] = "{0} ti ha nominato responsabile di questa CAPA.",
        ["capa.action.title"] = "{0}: nuova azione per te",
        ["capa.action.intro"] = "{0} ti ha assegnato un'azione in questa CAPA.",
        ["capa.due.title"] = "{0} scade il {1}",
        ["capa.due.intro"] = "Questa CAPA non è ancora chiusa e la scadenza si avvicina.",
        ["capa.overdue.title"] = "{0} è scaduta",
        ["capa.overdue.intro"] = "Questa CAPA scadeva il {0} e non è chiusa.",
        ["capa.actionDue.title"] = "Un'azione in {0} scade il {1}",
        ["capa.actionDue.intro"] = "La tua azione non è ancora completata e la scadenza si avvicina.",
        ["capa.actionOverdue.title"] = "Un'azione in {0} è scaduta",
        ["capa.actionOverdue.intro"] = "Questa azione scadeva il {0} e non è completata.",
        ["capa.submitted.title"] = "{0} è in attesa di verifica",
        ["capa.submitted.intro"] = "{0} ha completato le azioni e ti chiede di verificarne l'efficacia.",
        ["capa.returned.title"] = "{0} ti è stata restituita",
        ["capa.returned.intro"] = "{0} non ha accettato la verifica. Continua il lavoro.",
        ["capa.closed.title"] = "{0} è stata chiusa",
        ["capa.closed.intro"] = "{0} ha verificato l'efficacia delle azioni e ha chiuso la CAPA.",
        ["capa.open"] = "Apri la CAPA",
        ["capa.f.title"] = "Titolo",
        ["capa.f.due"] = "Scadenza",
        ["capa.f.owner"] = "Responsabile",
        ["capa.f.inspection"] = "Ispezione",
        ["capa.f.action"] = "Azione",
        ["capa.status.Open"] = "Aperta",
        ["capa.status.InProgress"] = "In corso",
        ["capa.status.Verification"] = "In attesa di verifica",
        ["capa.status.Closed"] = "Chiusa",
        ["capa.kind.Containment"] = "Contenimento",
        ["capa.kind.Corrective"] = "Azione correttiva",
        ["capa.kind.Preventive"] = "Azione preventiva"
    };

    public static IReadOnlyDictionary<string, string> For(string language) => language switch
    {
        "da" => Da,
        "pl" => Pl,
        "it" => It,
        _ => En
    };

    /// <summary>The text for a key in the language, falling back to English, then to the report texts.</summary>
    public static string Get(string language, string key)
    {
        if (For(language).TryGetValue(key, out var text) && !string.IsNullOrEmpty(text))
        {
            return text;
        }
        return En.TryGetValue(key, out var english) ? english : ReportTexts.Get(language, key);
    }

    public static string Format(string language, string key, params object?[] args) =>
        string.Format(ReportTexts.Culture(language), Get(language, key), args);
}
