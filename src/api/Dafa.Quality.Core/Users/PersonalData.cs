using System.Net;
using System.Text.Encodings.Web;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Users;

/// <summary>
/// Replaces an anonymised user's name and e-mail address by their pseudonym wherever the app
/// stored them as text: the audit log (who, details and before/after), and the notifications and
/// e-mails of other users. Works in chunks; ids are collected first so every row is visited once.
/// </summary>
internal static class PersonalData
{
    private const int ChunkSize = 200;
    /// <summary>Names shorter than this are not searched for in free text (too many false hits).</summary>
    private const int MinNameLength = 3;

    public static async Task ScrubAsync(IAppDbContext db, Guid userId, string name, string email, string pseudonym, CancellationToken ct)
    {
        // The current name and earlier names of the user (from the before/after of name changes).
        var names = new List<string> { name };
        var userEvents = await db.AuditEvents.AsNoTracking()
            .Where(a => a.EntityType == "User" && a.EntityId == userId && a.Changes != null)
            .Select(a => a.Changes)
            .ToListAsync(ct);
        foreach (var json in userEvents)
        {
            foreach (var change in AuditChange.Parse(json).Where(c => c.Field == "Name"))
            {
                names.Add(change.Before ?? "");
                names.Add(change.After ?? "");
            }
        }
        var searchNames = names.Select(n => n.Trim()).Where(n => n.Length >= MinNameLength && n != pseudonym).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        var searchTerms = searchNames.ToList();
        if (email.Length > 0)
        {
            searchTerms.Add(email);
        }
        var needles = new List<string>();
        foreach (var term in searchTerms)
        {
            needles.Add(term);
            needles.Add(WebUtility.HtmlEncode(term));
            needles.Add(HtmlEncoder.Default.Encode(term));
        }
        needles = needles.Distinct(StringComparer.Ordinal).OrderByDescending(n => n.Length).ToList();

        string Replace(string text)
        {
            foreach (var needle in needles)
            {
                text = text.Replace(needle, pseudonym, StringComparison.OrdinalIgnoreCase);
            }
            return text;
        }
        string? ReplaceOrNull(string? text) => text is null ? null : Replace(text);
        static string Cut(string text, int max) => text.Length > max ? text.Substring(0, max) : text;

        // Audit log.
        var auditIds = new HashSet<Guid>(await db.AuditEvents.AsNoTracking().Where(a => a.UserId == userId || a.EntityId == userId).Select(a => a.Id).ToListAsync(ct));
        foreach (var term in searchTerms)
        {
            auditIds.UnionWith(await db.AuditEvents.AsNoTracking()
                .Where(a => a.UserName == term || a.Text.Contains(term) || (a.Changes != null && a.Changes.Contains(term)))
                .Select(a => a.Id).ToListAsync(ct));
        }
        using (db.AllowAuditMaintenance())
        {
            foreach (var chunk in auditIds.Chunk(ChunkSize))
            {
                var ids = chunk.ToList();
                foreach (var a in await db.AuditEvents.Where(x => ids.Contains(x.Id)).ToListAsync(ct))
                {
                    a.UserName = a.UserId == userId ? pseudonym : Cut(Replace(a.UserName), 200);
                    a.Text = Cut(Replace(a.Text), 1000);
                    a.Changes = ReplaceOrNull(a.Changes);
                }
                await db.SaveChangesAsync(ct);
                db.DiscardChanges();
            }
        }

        if (needles.Count == 0)
        {
            return;
        }

        // Notifications of other users (e.g. "X submitted QC-…").
        var notificationIds = new HashSet<Guid>();
        foreach (var needle in searchTerms)
        {
            notificationIds.UnionWith(await db.Notifications.AsNoTracking().Where(n => n.Title.Contains(needle) || n.Text.Contains(needle)).Select(n => n.Id).ToListAsync(ct));
        }
        foreach (var chunk in notificationIds.Chunk(ChunkSize))
        {
            var ids = chunk.ToList();
            foreach (var n in await db.Notifications.Where(x => ids.Contains(x.Id)).ToListAsync(ct))
            {
                n.Title = Cut(Replace(n.Title), 300);
                n.Text = Replace(n.Text);
            }
            await db.SaveChangesAsync(ct);
            db.DiscardChanges();
        }

        // E-mails to other users.
        var outboxIds = new HashSet<Guid>();
        foreach (var needle in needles)
        {
            outboxIds.UnionWith(await db.Outbox.AsNoTracking()
                .Where(m => m.Subject.Contains(needle) || m.Body.Contains(needle) || (m.HtmlBody != null && m.HtmlBody.Contains(needle)))
                .Select(m => m.Id).ToListAsync(ct));
        }
        foreach (var chunk in outboxIds.Chunk(ChunkSize))
        {
            var ids = chunk.ToList();
            foreach (var m in await db.Outbox.Where(x => ids.Contains(x.Id)).ToListAsync(ct))
            {
                m.Subject = Cut(Replace(m.Subject), 300);
                m.Body = Replace(m.Body);
                m.HtmlBody = ReplaceOrNull(m.HtmlBody);
            }
            await db.SaveChangesAsync(ct);
            db.DiscardChanges();
        }
    }
}
