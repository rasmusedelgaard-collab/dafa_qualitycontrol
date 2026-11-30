using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Services;

namespace Dafa.Quality.Core.Notifications;

/// <summary>
/// Release 4, batch G (D1): notifications about instruction documents. A revision waits for
/// approval (the approvers), was approved or sent back (the uploader), became effective and must
/// be read again (the readers, or a reminder to those who have not read it), and a periodic review
/// is due (the document owner). In-app and outbox e-mail in the recipient's language, through their
/// preferences; never to the person who acted. Saved by the caller.
/// </summary>
public sealed class DocumentNotifier
{
    public const string KindApproval = "DocumentApproval";
    public const string KindDecided = "DocumentDecided";
    public const string KindRead = "DocumentRead";
    public const string KindReview = "DocumentReview";

    private readonly NotificationService _notifications;
    private readonly AppLinkOptions _links;

    public DocumentNotifier(NotificationService notifications, AppLinkOptions links)
    {
        _notifications = notifications;
        _links = links;
    }

    private static readonly Dictionary<string, Dictionary<string, string>> Texts = new()
    {
        ["en"] = new()
        {
            ["approval.title"] = "{0} Rev {1} is waiting for your approval",
            ["approval.intro"] = "{0} sent revision {1} of \"{2}\" for approval. Until it is approved and effective, inspectors keep seeing the current version.",
            ["approved.title"] = "{0} Rev {1} approved",
            ["approved.intro"] = "{0} approved revision {1} of \"{2}\".",
            ["returned.title"] = "{0} Rev {1} sent back",
            ["returned.intro"] = "{0} sent revision {1} of \"{2}\" back to draft.",
            ["read.title"] = "Please read {0} Rev {1}",
            ["read.intro"] = "A new revision of \"{0}\" is in force. Read it and confirm \"I have read this\" on your next inspection.",
            ["remind.intro"] = "You have not yet confirmed that you have read \"{0}\". Read it and confirm \"I have read this\".",
            ["review.title"] = "{0} is due for its periodic review on {1}",
            ["review.intro"] = "You own \"{0}\". Check that it is still right, then record the review or upload a new revision.",
            ["f.document"] = "Document",
            ["f.change"] = "What changed",
            ["open"] = "Open the document"
        },
        ["da"] = new()
        {
            ["approval.title"] = "{0} rev. {1} afventer din godkendelse",
            ["approval.intro"] = "{0} har sendt revision {1} af \"{2}\" til godkendelse. Indtil den er godkendt og trådt i kraft, ser inspektørerne den nuværende version.",
            ["approved.title"] = "{0} rev. {1} er godkendt",
            ["approved.intro"] = "{0} har godkendt revision {1} af \"{2}\".",
            ["returned.title"] = "{0} rev. {1} er sendt tilbage",
            ["returned.intro"] = "{0} har sendt revision {1} af \"{2}\" tilbage til kladde.",
            ["read.title"] = "Læs venligst {0} rev. {1}",
            ["read.intro"] = "En ny revision af \"{0}\" er trådt i kraft. Læs den, og bekræft \"Jeg har læst dette\" ved din næste inspektion.",
            ["remind.intro"] = "Du har endnu ikke bekræftet, at du har læst \"{0}\". Læs den, og bekræft \"Jeg har læst dette\".",
            ["review.title"] = "{0} skal have sin periodiske gennemgang {1}",
            ["review.intro"] = "Du ejer \"{0}\". Kontrollér, at den stadig er korrekt, og registrér gennemgangen, eller upload en ny revision.",
            ["f.document"] = "Dokument",
            ["f.change"] = "Hvad er ændret",
            ["open"] = "Åbn dokumentet"
        },
        ["pl"] = new()
        {
            ["approval.title"] = "{0} rew. {1} czeka na Twoje zatwierdzenie",
            ["approval.intro"] = "{0} przesłał(a) rewizję {1} dokumentu \"{2}\" do zatwierdzenia. Do czasu zatwierdzenia i wejścia w życie kontrolerzy widzą obecną wersję.",
            ["approved.title"] = "{0} rew. {1} zatwierdzona",
            ["approved.intro"] = "{0} zatwierdził(a) rewizję {1} dokumentu \"{2}\".",
            ["returned.title"] = "{0} rew. {1} odesłana",
            ["returned.intro"] = "{0} odesłał(a) rewizję {1} dokumentu \"{2}\" do wersji roboczej.",
            ["read.title"] = "Przeczytaj {0} rew. {1}",
            ["read.intro"] = "Obowiązuje nowa rewizja dokumentu \"{0}\". Przeczytaj ją i potwierdź \"Przeczytałem(-am)\" przy następnej kontroli.",
            ["remind.intro"] = "Nie potwierdziłeś(-aś) jeszcze, że przeczytałeś(-aś) \"{0}\". Przeczytaj go i potwierdź \"Przeczytałem(-am)\".",
            ["review.title"] = "{0}: przegląd okresowy przypada {1}",
            ["review.intro"] = "Jesteś właścicielem dokumentu \"{0}\". Sprawdź, czy jest nadal aktualny, i zapisz przegląd albo prześlij nową rewizję.",
            ["f.document"] = "Dokument",
            ["f.change"] = "Co się zmieniło",
            ["open"] = "Otwórz dokument"
        },
        ["it"] = new()
        {
            ["approval.title"] = "{0} rev. {1} è in attesa della tua approvazione",
            ["approval.intro"] = "{0} ha inviato la revisione {1} di \"{2}\" per l'approvazione. Finché non è approvata ed in vigore, gli ispettori vedono la versione attuale.",
            ["approved.title"] = "{0} rev. {1} approvata",
            ["approved.intro"] = "{0} ha approvato la revisione {1} di \"{2}\".",
            ["returned.title"] = "{0} rev. {1} rimandata indietro",
            ["returned.intro"] = "{0} ha rimandato la revisione {1} di \"{2}\" in bozza.",
            ["read.title"] = "Leggi {0} rev. {1}",
            ["read.intro"] = "È in vigore una nuova revisione di \"{0}\". Leggila e conferma \"Ho letto\" alla tua prossima ispezione.",
            ["remind.intro"] = "Non hai ancora confermato di aver letto \"{0}\". Leggilo e conferma \"Ho letto\".",
            ["review.title"] = "{0}: revisione periodica prevista il {1}",
            ["review.intro"] = "Sei il responsabile di \"{0}\". Verifica che sia ancora corretto, poi registra la revisione periodica o carica una nuova revisione.",
            ["f.document"] = "Documento",
            ["f.change"] = "Cosa è cambiato",
            ["open"] = "Apri il documento"
        }
    };

    public static string Get(string lang, string key) =>
        Texts.TryGetValue(lang, out var t) && t.TryGetValue(key, out var v) ? v : Texts["en"].TryGetValue(key, out var en) ? en : key;

    private static string Format(string lang, string key, params object?[] args) => string.Format(ReportTexts.Culture(lang), Get(lang, key), args);

    private NotificationMessage Build(string lang, string title, string intro, InstructionDocument d, string? changeNote, string link)
    {
        var facts = new List<EmailFact> { new(Get(lang, "f.document"), d.Number + " " + d.Title) };
        if (!string.IsNullOrWhiteSpace(changeNote))
        {
            facts.Add(new EmailFact(Get(lang, "f.change"), changeNote!));
        }
        var button = new EmailLink(Get(lang, "open"), _links.Absolute(link));
        var footer = NotificationTexts.Get(lang, "footer");
        return new NotificationMessage
        {
            Title = title,
            Text = intro,
            Link = link,
            EmailSubject = "DAFA Quality: " + title,
            EmailText = NotificationEmail.Text(title, intro, facts, null, button, null, footer),
            EmailHtml = NotificationEmail.Html(lang, title, intro, facts, null, button, null, footer)
        };
    }

    private static string Link(InstructionDocument d) => "/settings/documents/" + d.Id;

    /// <summary>A revision waits for approval: the users who may approve it.</summary>
    public Task<int> ApprovalAsync(InstructionDocument d, DocumentRevision r, IEnumerable<Guid> approvers, AccessProfile actor, CancellationToken ct) =>
        _notifications.NotifyEachAsync(approvers.Where(id => id != actor.UserId), KindApproval, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            return Build(lang, Format(lang, "approval.title", d.Number, r.Revision), Format(lang, "approval.intro", actor.Name, r.Revision, d.Title), d, r.ChangeNote, Link(d));
        }, "docappr:" + r.Id.ToString("N") + ":" + (r.SubmittedAt ?? DateTime.MinValue).Ticks, ct);

    /// <summary>A revision was approved or sent back: the person who uploaded it.</summary>
    public Task<int> DecidedAsync(InstructionDocument d, DocumentRevision r, bool approved, string? comment, AccessProfile actor, CancellationToken ct)
    {
        if (r.CreatedById == actor.UserId)
        {
            return Task.FromResult(0);
        }
        return _notifications.NotifyEachAsync(new[] { r.CreatedById }, KindDecided, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var key = approved ? "approved" : "returned";
            var intro = Format(lang, key + ".intro", actor.Name, r.Revision, d.Title);
            if (!string.IsNullOrWhiteSpace(comment))
            {
                intro += " “" + comment!.Trim() + "”";
            }
            return Build(lang, Format(lang, key + ".title", d.Number, r.Revision), intro, d, null, Link(d));
        }, "docdec:" + r.Id.ToString("N") + ":" + (approved ? "a" : "r") + ":" + DateTime.UtcNow.Ticks, ct);
    }

    /// <summary>A revision that changes how to inspect is in force (or a reminder): the readers who must read it.</summary>
    public Task<int> ReadAsync(InstructionDocument d, DocumentRevision r, IEnumerable<Guid> readers, Guid? actorId, bool reminder, CancellationToken ct) =>
        _notifications.NotifyEachAsync(readers.Where(id => id != actorId), KindRead, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var intro = Format(lang, reminder ? "remind.intro" : "read.intro", d.Title);
            return Build(lang, Format(lang, "read.title", d.Number, r.Revision), intro, d, r.ChangeNote, "/");
        }, (reminder ? "docremind:" + DateTime.UtcNow.Ticks + ":" : "docread:") + r.Id.ToString("N"), ct);

    /// <summary>The periodic review is due within 30 days: the document owner, once per due date.</summary>
    public Task<int> ReviewAsync(InstructionDocument d, DateOnly due, CancellationToken ct) =>
        _notifications.NotifyEachAsync(new[] { d.OwnerId }, KindReview, user =>
        {
            var lang = ReportTexts.Code(user.Language);
            var date = due.ToString("d", ReportTexts.Culture(lang));
            return Build(lang, Format(lang, "review.title", d.Number, date), Format(lang, "review.intro", d.Title), d, null, Link(d));
        }, "docreview:" + d.Id.ToString("N") + ":" + due.DayNumber, ct);
}
