using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Reports;

/// <summary>Release 4 (P07): turns a CAPA (with its 8D report) into a PDF. Implemented in Infrastructure (PDFsharp-MigraDoc).</summary>
public interface ICapaReportRenderer
{
    byte[] Render(CapaReportModel model);
}

public sealed class CapaReportModel
{
    public CapaDto Capa { get; init; } = new();
    /// <summary>"en", "da", "pl" or "it".</summary>
    public string Language { get; init; } = "en";
    public string SiteName { get; init; } = "";
    public string LegalEntity { get; init; } = "";
    public string? RegistrationNumber { get; init; }
    public byte[]? Logo { get; init; }
    public string TimeZoneId { get; init; } = "UTC";
    public DateTime GeneratedAt { get; init; }
}

/// <summary>Texts of the CAPA report in English, Danish, Polish and Italian (English is the fallback).</summary>
public static class CapaReportTexts
{
    private static readonly Dictionary<string, Dictionary<string, string>> Texts = new()
    {
        ["en"] = new()
        {
            ["title"] = "CAPA report", ["title8d"] = "8D report", ["status"] = "Status", ["severity"] = "Severity", ["site"] = "Site", ["owner"] = "Owner",
            ["due"] = "Due", ["supplier"] = "Supplier", ["inspection"] = "Inspection", ["defect"] = "Defect", ["created"] = "Created", ["closed"] = "Closed",
            ["problem"] = "Problem", ["rootCause"] = "Root cause", ["actions"] = "Actions", ["kind"] = "Kind", ["action"] = "Action", ["done"] = "Done",
            ["open"] = "Open", ["noActions"] = "No actions.", ["discipline"] = "Discipline", ["team"] = "Team", ["notWritten"] = "Not written yet.",
            ["verification"] = "Verification of effectiveness", ["supplierResponse"] = "Supplier's answer", ["generated"] = "Generated {0}", ["page"] = "Page", ["of"] = "of",
            ["regNo"] = "Reg. no. {0}", ["completed"] = "Done {0} by {1}",
            ["status.Open"] = "Open", ["status.InProgress"] = "In progress", ["status.Verification"] = "Verification", ["status.Closed"] = "Closed",
            ["sev.Critical"] = "Critical", ["sev.Major"] = "Major", ["sev.Minor"] = "Minor",
            ["kind.Containment"] = "Containment", ["kind.Corrective"] = "Corrective", ["kind.Preventive"] = "Preventive",
            ["ds.NotStarted"] = "Not started", ["ds.InProgress"] = "In progress", ["ds.Done"] = "Done",
            ["d1"] = "D1 Team", ["d2"] = "D2 Problem description", ["d3"] = "D3 Containment", ["d4"] = "D4 Root cause", ["d5"] = "D5 Corrective actions",
            ["d6"] = "D6 Implementation and verification", ["d7"] = "D7 Prevent recurrence", ["d8"] = "D8 Recognise the team"
        },
        ["da"] = new()
        {
            ["title"] = "CAPA-rapport", ["title8d"] = "8D-rapport", ["status"] = "Status", ["severity"] = "Alvorlighed", ["site"] = "Site", ["owner"] = "Ansvarlig",
            ["due"] = "Frist", ["supplier"] = "Leverandør", ["inspection"] = "Inspektion", ["defect"] = "Fejl", ["created"] = "Oprettet", ["closed"] = "Lukket",
            ["problem"] = "Problem", ["rootCause"] = "Grundårsag", ["actions"] = "Handlinger", ["kind"] = "Type", ["action"] = "Handling", ["done"] = "Udført",
            ["open"] = "Åben", ["noActions"] = "Ingen handlinger.", ["discipline"] = "Disciplin", ["team"] = "Team", ["notWritten"] = "Ikke skrevet endnu.",
            ["verification"] = "Verifikation af effektivitet", ["supplierResponse"] = "Leverandørens svar", ["generated"] = "Dannet {0}", ["page"] = "Side", ["of"] = "af",
            ["regNo"] = "CVR-nr. {0}", ["completed"] = "Udført {0} af {1}",
            ["status.Open"] = "Åben", ["status.InProgress"] = "I gang", ["status.Verification"] = "Verifikation", ["status.Closed"] = "Lukket",
            ["sev.Critical"] = "Kritisk", ["sev.Major"] = "Større", ["sev.Minor"] = "Mindre",
            ["kind.Containment"] = "Inddæmning", ["kind.Corrective"] = "Korrigerende", ["kind.Preventive"] = "Forebyggende",
            ["ds.NotStarted"] = "Ikke startet", ["ds.InProgress"] = "I gang", ["ds.Done"] = "Udført",
            ["d1"] = "D1 Team", ["d2"] = "D2 Problembeskrivelse", ["d3"] = "D3 Inddæmning", ["d4"] = "D4 Grundårsag", ["d5"] = "D5 Korrigerende handlinger",
            ["d6"] = "D6 Implementering og verifikation", ["d7"] = "D7 Forebyg gentagelse", ["d8"] = "D8 Anerkend teamet"
        },
        ["pl"] = new()
        {
            ["title"] = "Raport CAPA", ["title8d"] = "Raport 8D", ["status"] = "Status", ["severity"] = "Waga", ["site"] = "Zakład", ["owner"] = "Odpowiedzialny",
            ["due"] = "Termin", ["supplier"] = "Dostawca", ["inspection"] = "Kontrola", ["defect"] = "Wada", ["created"] = "Utworzono", ["closed"] = "Zamknięto",
            ["problem"] = "Problem", ["rootCause"] = "Przyczyna źródłowa", ["actions"] = "Działania", ["kind"] = "Rodzaj", ["action"] = "Działanie", ["done"] = "Wykonano",
            ["open"] = "Otwarte", ["noActions"] = "Brak działań.", ["discipline"] = "Dyscyplina", ["team"] = "Zespół", ["notWritten"] = "Jeszcze nie opisano.",
            ["verification"] = "Weryfikacja skuteczności", ["supplierResponse"] = "Odpowiedź dostawcy", ["generated"] = "Wygenerowano {0}", ["page"] = "Strona", ["of"] = "z",
            ["regNo"] = "Nr rej. {0}", ["completed"] = "Wykonano {0}, {1}",
            ["status.Open"] = "Otwarte", ["status.InProgress"] = "W toku", ["status.Verification"] = "Weryfikacja", ["status.Closed"] = "Zamknięte",
            ["sev.Critical"] = "Krytyczna", ["sev.Major"] = "Poważna", ["sev.Minor"] = "Drobna",
            ["kind.Containment"] = "Doraźne", ["kind.Corrective"] = "Korygujące", ["kind.Preventive"] = "Zapobiegawcze",
            ["ds.NotStarted"] = "Nierozpoczęte", ["ds.InProgress"] = "W toku", ["ds.Done"] = "Wykonane",
            ["d1"] = "D1 Zespół", ["d2"] = "D2 Opis problemu", ["d3"] = "D3 Działania doraźne", ["d4"] = "D4 Przyczyna źródłowa", ["d5"] = "D5 Działania korygujące",
            ["d6"] = "D6 Wdrożenie i weryfikacja", ["d7"] = "D7 Zapobieganie powtórzeniu", ["d8"] = "D8 Docenienie zespołu"
        },
        ["it"] = new()
        {
            ["title"] = "Rapporto CAPA", ["title8d"] = "Rapporto 8D", ["status"] = "Stato", ["severity"] = "Gravità", ["site"] = "Stabilimento", ["owner"] = "Responsabile",
            ["due"] = "Scadenza", ["supplier"] = "Fornitore", ["inspection"] = "Ispezione", ["defect"] = "Difetto", ["created"] = "Creato", ["closed"] = "Chiuso",
            ["problem"] = "Problema", ["rootCause"] = "Causa radice", ["actions"] = "Azioni", ["kind"] = "Tipo", ["action"] = "Azione", ["done"] = "Fatto",
            ["open"] = "Aperta", ["noActions"] = "Nessuna azione.", ["discipline"] = "Disciplina", ["team"] = "Team", ["notWritten"] = "Non ancora scritto.",
            ["verification"] = "Verifica dell'efficacia", ["supplierResponse"] = "Risposta del fornitore", ["generated"] = "Generato {0}", ["page"] = "Pagina", ["of"] = "di",
            ["regNo"] = "P. IVA {0}", ["completed"] = "Fatto {0} da {1}",
            ["status.Open"] = "Aperta", ["status.InProgress"] = "In corso", ["status.Verification"] = "Verifica", ["status.Closed"] = "Chiusa",
            ["sev.Critical"] = "Critico", ["sev.Major"] = "Maggiore", ["sev.Minor"] = "Minore",
            ["kind.Containment"] = "Contenimento", ["kind.Corrective"] = "Correttiva", ["kind.Preventive"] = "Preventiva",
            ["ds.NotStarted"] = "Non iniziata", ["ds.InProgress"] = "In corso", ["ds.Done"] = "Fatta",
            ["d1"] = "D1 Team", ["d2"] = "D2 Descrizione del problema", ["d3"] = "D3 Contenimento", ["d4"] = "D4 Causa radice", ["d5"] = "D5 Azioni correttive",
            ["d6"] = "D6 Attuazione e verifica", ["d7"] = "D7 Prevenire il ripetersi", ["d8"] = "D8 Riconoscere il team"
        }
    };

    public static string Get(string lang, string key) =>
        Texts.TryGetValue(lang, out var t) && t.TryGetValue(key, out var v) ? v : Texts["en"].TryGetValue(key, out var en) ? en : key;

    public static string Format(string lang, string key, params object?[] args) => string.Format(ReportTexts.Culture(lang), Get(lang, key), args);
}
