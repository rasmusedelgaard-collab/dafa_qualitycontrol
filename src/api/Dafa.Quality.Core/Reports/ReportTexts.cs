using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Reports;

/// <summary>
/// The fixed texts of the inspection report in English, Danish, Polish and Italian (wording as in
/// the web app). A missing text falls back to English. Placeholders use string.Format ({0}, {1}).
/// </summary>
public static class ReportTexts
{
    public static readonly string[] Languages = { "en", "da", "pl", "it" };

    public static readonly IReadOnlyDictionary<string, string> En = new Dictionary<string, string>
    {
        ["title"] = "Inspection report",
        ["draft"] = "Draft, not approved",
        ["site"] = "Site",
        ["type"] = "Inspection type",
        ["order"] = "Order",
        ["item"] = "Item",
        ["supplier"] = "Supplier",
        ["customer"] = "Customer",
        ["checklist"] = "Checklist",
        ["version"] = "version {0}",
        ["lotSize"] = "Lot size",
        ["sampleSize"] = "Sample size",
        ["inspector"] = "Inspector",
        ["created"] = "Created",
        ["submitted"] = "Submitted",
        ["approved"] = "Approved",
        ["approvedBy"] = "{0} by {1}",
        ["overrideComment"] = "Reason for the result",
        ["comment"] = "Comment",
        ["status"] = "Status",
        ["result"] = "Result",
        ["computedResult"] = "Computed result",
        ["severity"] = "Severity",
        ["found"] = "Found",
        ["accept"] = "Accept",
        ["reject"] = "Reject",
        ["check"] = "Check",
        ["answer"] = "Answer",
        ["outcome"] = "Outcome",
        ["notAnswered"] = "Not answered",
        ["limits"] = "Limits",
        ["nominal"] = "Nominal",
        ["photoCount"] = "{0} photo(s)",
        ["signedBy"] = "Signed by {0}",
        ["answer.Pass"] = "Pass",
        ["answer.Fail"] = "Fail",
        ["answer.NotApplicable"] = "N/A",
        ["defects"] = "Defects",
        ["defect"] = "Defect",
        ["quantity"] = "Quantity",
        ["disposition"] = "Disposition",
        ["cost"] = "Cost of poor quality",
        ["total"] = "Total",
        ["noDefects"] = "No defects logged.",
        ["photos"] = "Photos",
        ["other"] = "Other",
        ["uploaded"] = "Uploaded {0}",
        ["signatures"] = "Signatures",
        ["page"] = "Page",
        ["of"] = "of",
        ["generated"] = "Generated {0}",
        ["regNo"] = "Reg. no. {0}",
        ["timeZone"] = "Times in {0}",
        ["photosLimited"] = "Showing the first {0} photos.",
        ["score"] = "Score",
        ["scoreLine"] = "{0} % (pass mark {1} %)",
        ["scoreNoMark"] = "{0} %",
        ["scoreResult.Pass"] = "Score passed",
        ["scoreResult.Fail"] = "Score below the pass mark",
        ["specification"] = "Specification",
        ["instructions"] = "Instructions",
        ["specRevision"] = "{0}, revision {1}",
        ["ctq"] = "Critical to quality",
        ["drawing"] = "Drawing {0}",
        ["outOf"] = "{0} of {1}",
        ["generalPhotos"] = "Photos of the checklist",
        ["result.Pass"] = "Pass",
        ["result.ConditionalPass"] = "Conditional pass",
        ["result.Fail"] = "Fail",
        ["result.None"] = "Not decided",
        ["status.Draft"] = "Draft",
        ["status.InProgress"] = "In progress",
        ["status.Submitted"] = "Waiting for approval",
        ["status.Returned"] = "Sent back",
        ["status.Approved"] = "Approved",
        ["status.Closed"] = "Closed",
        ["severity.Critical"] = "Critical",
        ["severity.Major"] = "Major",
        ["severity.Minor"] = "Minor",
        ["disposition.Accept"] = "Accept as is",
        ["disposition.Rework"] = "Rework",
        ["disposition.Hold"] = "Hold",
        ["disposition.Reject"] = "Reject",
        ["disposition.Scrap"] = "Scrap",
        ["disposition.ReturnToSupplier"] = "Return to supplier",
        ["status.SecondApproval"] = "Waiting for second approval",
        ["disposition.UseAsIs"] = "Use as is",
        ["disposition.Sort"] = "Sort",
        ["approval1"] = "First approval",
        ["approval2"] = "Second approval",
        ["reinspectionOf"] = "Re-inspection of",
        ["reinspections"] = "Re-inspections",
        ["samplingSeverity"] = "Inspection severity",
        ["aqlSeverity.Normal"] = "Normal",
        ["aqlSeverity.Tightened"] = "Tightened",
        ["aqlSeverity.Reduced"] = "Reduced",
        ["sampling.None"] = "No sampling",
        ["sampling.Fixed"] = "Fixed sample",
        ["sampling.Percent"] = "Percentage of the lot",
        ["sampling.Hundred"] = "100% inspection",
        ["sampling.Aql"] = "AQL (ISO 2859-1)"
    };

    public static readonly IReadOnlyDictionary<string, string> Da = new Dictionary<string, string>
    {
        ["title"] = "Inspektionsrapport",
        ["draft"] = "Kladde, ikke godkendt",
        ["site"] = "Fabrik",
        ["type"] = "Inspektionstype",
        ["order"] = "Ordre",
        ["item"] = "Vare",
        ["supplier"] = "Leverandør",
        ["customer"] = "Kunde",
        ["checklist"] = "Tjekliste",
        ["version"] = "version {0}",
        ["lotSize"] = "Partistørrelse",
        ["sampleSize"] = "Stikprøvestørrelse",
        ["inspector"] = "Inspektør",
        ["created"] = "Oprettet",
        ["submitted"] = "Indsendt",
        ["approved"] = "Godkendt",
        ["approvedBy"] = "{0} af {1}",
        ["overrideComment"] = "Begrundelse for resultatet",
        ["comment"] = "Kommentar",
        ["status"] = "Status",
        ["result"] = "Resultat",
        ["computedResult"] = "Beregnet resultat",
        ["severity"] = "Alvorlighed",
        ["found"] = "Fundet",
        ["accept"] = "Accept",
        ["reject"] = "Afvis",
        ["check"] = "Kontrolpunkt",
        ["answer"] = "Svar",
        ["outcome"] = "Udfald",
        ["notAnswered"] = "Ikke besvaret",
        ["limits"] = "Grænser",
        ["nominal"] = "Nominel",
        ["photoCount"] = "{0} foto(s)",
        ["signedBy"] = "Underskrevet af {0}",
        ["answer.Pass"] = "OK",
        ["answer.Fail"] = "Fejl",
        ["answer.NotApplicable"] = "Ikke relevant",
        ["defects"] = "Fejl",
        ["defect"] = "Fejl",
        ["quantity"] = "Antal",
        ["disposition"] = "Disposition",
        ["cost"] = "Fejlomkostninger",
        ["total"] = "I alt",
        ["noDefects"] = "Ingen fejl registreret.",
        ["photos"] = "Fotos",
        ["other"] = "Andet",
        ["uploaded"] = "Uploadet {0}",
        ["signatures"] = "Underskrifter",
        ["page"] = "Side",
        ["of"] = "af",
        ["generated"] = "Genereret {0}",
        ["regNo"] = "Reg.-nr. {0}",
        ["timeZone"] = "Tidspunkter i {0}",
        ["photosLimited"] = "Viser de første {0} fotos.",
        ["score"] = "Score",
        ["scoreLine"] = "{0} % (grænse {1} %)",
        ["scoreNoMark"] = "{0} %",
        ["scoreResult.Pass"] = "Score bestået",
        ["scoreResult.Fail"] = "Score under grænsen",
        ["specification"] = "Specifikation",
        ["instructions"] = "Instruktioner",
        ["specRevision"] = "{0}, revision {1}",
        ["ctq"] = "Kritisk for kvaliteten",
        ["drawing"] = "Tegning {0}",
        ["outOf"] = "{0} af {1}",
        ["generalPhotos"] = "Fotos af tjeklisten",
        ["result.Pass"] = "Bestået",
        ["result.ConditionalPass"] = "Betinget bestået",
        ["result.Fail"] = "Ikke bestået",
        ["result.None"] = "Ikke afgjort",
        ["status.Draft"] = "Kladde",
        ["status.InProgress"] = "I gang",
        ["status.Submitted"] = "Afventer godkendelse",
        ["status.Returned"] = "Sendt tilbage",
        ["status.Approved"] = "Godkendt",
        ["status.Closed"] = "Lukket",
        ["severity.Critical"] = "Kritisk",
        ["severity.Major"] = "Større",
        ["severity.Minor"] = "Mindre",
        ["disposition.Accept"] = "Accepteret som den er",
        ["disposition.Rework"] = "Omarbejdes",
        ["disposition.Hold"] = "Spærret",
        ["disposition.Reject"] = "Afvist",
        ["disposition.Scrap"] = "Kasseres",
        ["disposition.ReturnToSupplier"] = "Retur til leverandør",
        ["status.SecondApproval"] = "Afventer anden godkendelse",
        ["disposition.UseAsIs"] = "Brug som den er",
        ["disposition.Sort"] = "Sorteres",
        ["approval1"] = "Første godkendelse",
        ["approval2"] = "Anden godkendelse",
        ["reinspectionOf"] = "Geninspektion af",
        ["reinspections"] = "Geninspektioner",
        ["samplingSeverity"] = "Kontrolniveau",
        ["aqlSeverity.Normal"] = "Normal",
        ["aqlSeverity.Tightened"] = "Skærpet",
        ["aqlSeverity.Reduced"] = "Reduceret",
        ["sampling.None"] = "Ingen stikprøve",
        ["sampling.Fixed"] = "Fast stikprøve",
        ["sampling.Percent"] = "Procent af partiet",
        ["sampling.Hundred"] = "100 % kontrol",
        ["sampling.Aql"] = "AQL (ISO 2859-1)"
    };

    public static readonly IReadOnlyDictionary<string, string> Pl = new Dictionary<string, string>
    {
        ["title"] = "Raport z kontroli",
        ["draft"] = "Wersja robocza, niezatwierdzona",
        ["site"] = "Zakład",
        ["type"] = "Rodzaj kontroli",
        ["order"] = "Zlecenie",
        ["item"] = "Towar",
        ["supplier"] = "Dostawca",
        ["customer"] = "Klient",
        ["checklist"] = "Lista kontrolna",
        ["version"] = "wersja {0}",
        ["lotSize"] = "Wielkość partii",
        ["sampleSize"] = "Wielkość próbki",
        ["inspector"] = "Kontroler",
        ["created"] = "Utworzono",
        ["submitted"] = "Wysłano",
        ["approved"] = "Zatwierdzono",
        ["approvedBy"] = "{0}, {1}",
        ["overrideComment"] = "Uzasadnienie wyniku",
        ["comment"] = "Komentarz",
        ["status"] = "Status",
        ["result"] = "Wynik",
        ["computedResult"] = "Wynik obliczony",
        ["severity"] = "Waga",
        ["found"] = "Znaleziono",
        ["accept"] = "Akceptacja",
        ["reject"] = "Odrzucenie",
        ["check"] = "Punkt kontroli",
        ["answer"] = "Odpowiedź",
        ["outcome"] = "Ocena",
        ["notAnswered"] = "Brak odpowiedzi",
        ["limits"] = "Granice",
        ["nominal"] = "Wartość nominalna",
        ["photoCount"] = "Zdjęcia: {0}",
        ["signedBy"] = "Podpisał(a) {0}",
        ["answer.Pass"] = "OK",
        ["answer.Fail"] = "Błąd",
        ["answer.NotApplicable"] = "N/D",
        ["defects"] = "Wady",
        ["defect"] = "Wada",
        ["quantity"] = "Ilość",
        ["disposition"] = "Decyzja",
        ["cost"] = "Koszt złej jakości",
        ["total"] = "Razem",
        ["noDefects"] = "Brak zarejestrowanych wad.",
        ["photos"] = "Zdjęcia",
        ["other"] = "Inne",
        ["uploaded"] = "Przesłano {0}",
        ["signatures"] = "Podpisy",
        ["page"] = "Strona",
        ["of"] = "z",
        ["generated"] = "Wygenerowano {0}",
        ["regNo"] = "Nr rej. {0}",
        ["timeZone"] = "Czas według strefy {0}",
        ["photosLimited"] = "Pokazano pierwsze {0} zdjęć.",
        ["score"] = "Wynik punktowy",
        ["scoreLine"] = "{0} % (próg {1} %)",
        ["scoreNoMark"] = "{0} %",
        ["scoreResult.Pass"] = "Wynik punktowy zaliczony",
        ["scoreResult.Fail"] = "Wynik punktowy poniżej progu",
        ["specification"] = "Specyfikacja",
        ["instructions"] = "Instrukcje",
        ["specRevision"] = "{0}, rewizja {1}",
        ["ctq"] = "Krytyczne dla jakości",
        ["drawing"] = "Rysunek {0}",
        ["outOf"] = "{0} z {1}",
        ["generalPhotos"] = "Zdjęcia listy kontrolnej",
        ["result.Pass"] = "Pozytywny",
        ["result.ConditionalPass"] = "Warunkowo pozytywny",
        ["result.Fail"] = "Negatywny",
        ["result.None"] = "Nierozstrzygnięty",
        ["status.Draft"] = "Szkic",
        ["status.InProgress"] = "W toku",
        ["status.Submitted"] = "Czeka na zatwierdzenie",
        ["status.Returned"] = "Odesłana",
        ["status.Approved"] = "Zatwierdzona",
        ["status.Closed"] = "Zamknięta",
        ["severity.Critical"] = "Krytyczna",
        ["severity.Major"] = "Poważna",
        ["severity.Minor"] = "Drobna",
        ["disposition.Accept"] = "Akceptacja bez zmian",
        ["disposition.Rework"] = "Do poprawy",
        ["disposition.Hold"] = "Wstrzymane",
        ["disposition.Reject"] = "Odrzucone",
        ["disposition.Scrap"] = "Złom",
        ["disposition.ReturnToSupplier"] = "Zwrot do dostawcy",
        ["status.SecondApproval"] = "Czeka na drugie zatwierdzenie",
        ["disposition.UseAsIs"] = "Użyć bez zmian",
        ["disposition.Sort"] = "Sortowanie",
        ["approval1"] = "Pierwsze zatwierdzenie",
        ["approval2"] = "Drugie zatwierdzenie",
        ["reinspectionOf"] = "Ponowna kontrola dla",
        ["reinspections"] = "Ponowne kontrole",
        ["samplingSeverity"] = "Stopień kontroli",
        ["aqlSeverity.Normal"] = "Normalna",
        ["aqlSeverity.Tightened"] = "Zaostrzona",
        ["aqlSeverity.Reduced"] = "Ograniczona",
        ["sampling.None"] = "Bez próbkowania",
        ["sampling.Fixed"] = "Stała próbka",
        ["sampling.Percent"] = "Procent partii",
        ["sampling.Hundred"] = "Kontrola 100%",
        ["sampling.Aql"] = "AQL (ISO 2859-1)"
    };

    public static readonly IReadOnlyDictionary<string, string> It = new Dictionary<string, string>
    {
        ["title"] = "Rapporto di ispezione",
        ["draft"] = "Bozza, non approvata",
        ["site"] = "Stabilimento",
        ["type"] = "Tipo di ispezione",
        ["order"] = "Ordine",
        ["item"] = "Articolo",
        ["supplier"] = "Fornitore",
        ["customer"] = "Cliente",
        ["checklist"] = "Checklist",
        ["version"] = "versione {0}",
        ["lotSize"] = "Dimensione del lotto",
        ["sampleSize"] = "Dimensione del campione",
        ["inspector"] = "Ispettore",
        ["created"] = "Creata",
        ["submitted"] = "Inviata",
        ["approved"] = "Approvata",
        ["approvedBy"] = "{0} da {1}",
        ["overrideComment"] = "Motivo dell'esito",
        ["comment"] = "Commento",
        ["status"] = "Stato",
        ["result"] = "Esito",
        ["computedResult"] = "Esito calcolato",
        ["severity"] = "Gravità",
        ["found"] = "Trovati",
        ["accept"] = "Accettazione",
        ["reject"] = "Rifiuto",
        ["check"] = "Punto di controllo",
        ["answer"] = "Risposta",
        ["outcome"] = "Esito",
        ["notAnswered"] = "Senza risposta",
        ["limits"] = "Limiti",
        ["nominal"] = "Nominale",
        ["photoCount"] = "Foto: {0}",
        ["signedBy"] = "Firmato da {0}",
        ["answer.Pass"] = "OK",
        ["answer.Fail"] = "KO",
        ["answer.NotApplicable"] = "N/A",
        ["defects"] = "Difetti",
        ["defect"] = "Difetto",
        ["quantity"] = "Quantità",
        ["disposition"] = "Decisione",
        ["cost"] = "Costo della non qualità",
        ["total"] = "Totale",
        ["noDefects"] = "Nessun difetto registrato.",
        ["photos"] = "Foto",
        ["other"] = "Altro",
        ["uploaded"] = "Caricata il {0}",
        ["signatures"] = "Firme",
        ["page"] = "Pagina",
        ["of"] = "di",
        ["generated"] = "Generato il {0}",
        ["regNo"] = "N. reg. {0}",
        ["timeZone"] = "Orari nel fuso {0}",
        ["photosLimited"] = "Sono mostrate le prime {0} foto.",
        ["score"] = "Punteggio",
        ["scoreLine"] = "{0} % (soglia {1} %)",
        ["scoreNoMark"] = "{0} %",
        ["scoreResult.Pass"] = "Punteggio superato",
        ["scoreResult.Fail"] = "Punteggio sotto la soglia",
        ["specification"] = "Specifica",
        ["instructions"] = "Istruzioni",
        ["specRevision"] = "{0}, revisione {1}",
        ["ctq"] = "Critico per la qualità",
        ["drawing"] = "Disegno {0}",
        ["outOf"] = "{0} su {1}",
        ["generalPhotos"] = "Foto della checklist",
        ["result.Pass"] = "Conforme",
        ["result.ConditionalPass"] = "Conforme con riserva",
        ["result.Fail"] = "Non conforme",
        ["result.None"] = "Non deciso",
        ["status.Draft"] = "Bozza",
        ["status.InProgress"] = "In corso",
        ["status.Submitted"] = "In attesa di approvazione",
        ["status.Returned"] = "Rimandata indietro",
        ["status.Approved"] = "Approvata",
        ["status.Closed"] = "Chiusa",
        ["severity.Critical"] = "Critico",
        ["severity.Major"] = "Maggiore",
        ["severity.Minor"] = "Minore",
        ["disposition.Accept"] = "Accettato così",
        ["disposition.Rework"] = "Da rilavorare",
        ["disposition.Hold"] = "In attesa",
        ["disposition.Reject"] = "Rifiutato",
        ["disposition.Scrap"] = "Scarto",
        ["disposition.ReturnToSupplier"] = "Reso al fornitore",
        ["status.SecondApproval"] = "In attesa di seconda approvazione",
        ["disposition.UseAsIs"] = "Usare così com'è",
        ["disposition.Sort"] = "Selezione",
        ["approval1"] = "Prima approvazione",
        ["approval2"] = "Seconda approvazione",
        ["reinspectionOf"] = "Riispezione di",
        ["reinspections"] = "Riispezioni",
        ["samplingSeverity"] = "Livello di ispezione",
        ["aqlSeverity.Normal"] = "Normale",
        ["aqlSeverity.Tightened"] = "Rinforzata",
        ["aqlSeverity.Reduced"] = "Ridotta",
        ["sampling.None"] = "Nessun campionamento",
        ["sampling.Fixed"] = "Campione fisso",
        ["sampling.Percent"] = "Percentuale del lotto",
        ["sampling.Hundred"] = "Controllo al 100%",
        ["sampling.Aql"] = "AQL (ISO 2859-1)"
    };

    /// <summary>The texts of one language ("en", "da", "pl" or "it").</summary>
    public static IReadOnlyDictionary<string, string> For(string language) => language switch
    {
        "da" => Da,
        "pl" => Pl,
        "it" => It,
        _ => En
    };

    /// <summary>The text for a key in the language, falling back to English and then to the key itself.</summary>
    public static string Get(string language, string key)
    {
        if (For(language).TryGetValue(key, out var text) && !string.IsNullOrEmpty(text))
        {
            return text;
        }
        return En.TryGetValue(key, out var english) ? english : key;
    }

    /// <summary>A formatted text, e.g. Format("da", "signedBy", name).</summary>
    public static string Format(string language, string key, params object?[] args) =>
        string.Format(Culture(language), Get(language, key), args);

    /// <summary>"en", "da", "pl" or "it" when the value is one of them (any case), else null.</summary>
    public static string? Normalize(string? language)
    {
        var code = (language ?? "").Trim().ToLowerInvariant();
        return Languages.Contains(code) ? code : null;
    }

    public static string Code(Language language) => language switch
    {
        Language.Da => "da",
        Language.Pl => "pl",
        Language.It => "it",
        _ => "en"
    };

    /// <summary>The text of a checklist text in the language, falling back to English.</summary>
    public static string Pick(TextDto? text, string language)
    {
        if (text is null)
        {
            return "";
        }
        var value = language switch
        {
            "da" => text.Da,
            "pl" => text.Pl,
            "it" => text.It,
            _ => text.En
        };
        return string.IsNullOrWhiteSpace(value) ? text.En : value;
    }

    /// <summary>The name of a translated reference item (inspection type, defect type) in the language.</summary>
    public static string Name(ITranslated item, string language)
    {
        var value = language switch
        {
            "da" => item.NameDa,
            "pl" => item.NamePl,
            "it" => item.NameIt,
            _ => item.Name
        };
        return string.IsNullOrWhiteSpace(value) ? item.Name : value;
    }

    /// <summary>Number formatting for the language (decimal comma in Danish, Polish and Italian).</summary>
    public static System.Globalization.CultureInfo Culture(string language)
    {
        var name = language switch
        {
            "da" => "da-DK",
            "pl" => "pl-PL",
            "it" => "it-IT",
            _ => "en-GB"
        };
        try
        {
            return System.Globalization.CultureInfo.GetCultureInfo(name);
        }
        catch (System.Globalization.CultureNotFoundException)
        {
            return System.Globalization.CultureInfo.InvariantCulture;
        }
    }
}
