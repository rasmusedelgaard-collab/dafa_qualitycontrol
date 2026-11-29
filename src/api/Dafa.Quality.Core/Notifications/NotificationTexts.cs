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
        ["footer"] = "You receive this e-mail because of your role in DAFA Quality. It was sent automatically; please do not reply."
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
        ["footer"] = "Du modtager denne e-mail på grund af din rolle i DAFA Quality. Den er sendt automatisk – svar venligst ikke på den."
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
        ["footer"] = "Otrzymujesz tę wiadomość ze względu na swoją rolę w DAFA Quality. Wiadomość została wysłana automatycznie – prosimy na nią nie odpowiadać."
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
        ["footer"] = "Ricevi questa e-mail per il tuo ruolo in DAFA Quality. È stata inviata automaticamente: ti preghiamo di non rispondere."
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
