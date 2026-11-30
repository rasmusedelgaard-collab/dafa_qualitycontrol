using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Core.Services;

public static class AccessProfileLoader
{
    /// <summary>Loads the profile of an active user, or null when the user is unknown or inactive.</summary>
    public static async Task<AccessProfile?> LoadAsync(IAppDbContext db, Guid userId, CancellationToken cancellationToken)
    {
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId && u.IsActive, cancellationToken);
        if (user is null)
        {
            return null;
        }
        if (user.IsExternal)
        {
            // A supplier user holds the Supplier role and nothing else, is bound to exactly one
            // (existing) supplier and works at no site, whatever the row says.
            string? supplierName = null;
            if (user.SupplierId is Guid supplierId)
            {
                supplierName = await db.Suppliers.AsNoTracking().Where(s => s.Id == supplierId).Select(s => s.Name).FirstOrDefaultAsync(cancellationToken);
            }
            var bound = supplierName is not null;
            return new AccessProfile
            {
                UserId = user.Id,
                Name = user.Name,
                Email = user.Email,
                Initials = user.Initials,
                Roles = bound ? AppRole.Supplier : AppRole.None,
                IsExternal = true,
                SupplierId = bound ? user.SupplierId : null,
                SupplierName = supplierName,
                Language = user.Language,
                Theme = user.Theme,
                SiteIds = Array.Empty<Guid>()
            };
        }
        var siteIds = await db.UserSites.AsNoTracking()
            .Where(s => s.UserId == userId)
            .Select(s => s.SiteId)
            .ToListAsync(cancellationToken);
        return new AccessProfile
        {
            UserId = user.Id,
            Name = user.Name,
            Email = user.Email,
            Initials = user.Initials,
            // Internal users never hold the Supplier role.
            Roles = user.Roles & ~AppRole.Supplier,
            IsExternal = false,
            SupplierId = null,
            Language = user.Language,
                Theme = user.Theme,
            SiteIds = siteIds
        };
    }

    /// <summary>The roles a user really has (see <see cref="LoadAsync"/>): Supplier only for external users, never for internal ones.</summary>
    public static AppRole EffectiveRoles(AppUser user) =>
        user.IsExternal ? (user.SupplierId is null ? AppRole.None : AppRole.Supplier) : user.Roles & ~AppRole.Supplier;

    public static string MakeInitials(string name)
    {
        var parts = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0)
        {
            return "?";
        }
        if (parts.Length == 1)
        {
            return parts[0].Substring(0, Math.Min(2, parts[0].Length)).ToUpperInvariant();
        }
        return (parts[0].Substring(0, 1) + parts[parts.Length - 1].Substring(0, 1)).ToUpperInvariant();
    }
}

/// <summary>Writes audit events. Call before SaveChanges so the event is saved with the change.</summary>
public sealed class AuditService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly IClock _clock;

    public AuditService(IAppDbContext db, ICurrentUser currentUser, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _clock = clock;
    }

    /// <summary>
    /// Records an event of the signed-in user (or "System" in a background job). Without
    /// <paramref name="changes"/>, the database context adds the changed fields of the entity as
    /// before/after; pass an empty list to store none. The site is taken from the entity when not given.
    /// </summary>
    public void Record(string entityType, Guid? entityId, string action, string text, IReadOnlyCollection<AuditChange>? changes = null, Guid? siteId = null)
    {
        _db.AuditEvents.Add(new AuditEvent
        {
            Id = Guid.NewGuid(),
            At = _clock.UtcNow,
            UserId = _currentUser.UserId,
            UserName = _currentUser.UserName ?? "System",
            EntityType = entityType,
            EntityId = entityId,
            SiteId = siteId,
            Action = action.Length > 64 ? action.Substring(0, 64) : action,
            Text = text.Length > 1000 ? text.Substring(0, 1000) : text,
            Changes = changes is null ? null : AuditChange.Serialize(changes)
        });
    }

    /// <summary>
    /// An event on behalf of a named user, for moments without a signed-in user of the request
    /// (sign-in, invitation). Saved by the caller.
    /// </summary>
    public void RecordAs(Guid? userId, string userName, string entityType, Guid? entityId, string action, string text)
    {
        _db.AuditEvents.Add(new AuditEvent
        {
            Id = Guid.NewGuid(),
            At = _clock.UtcNow,
            UserId = userId,
            UserName = string.IsNullOrWhiteSpace(userName) ? "Unknown" : (userName.Length > 200 ? userName.Substring(0, 200) : userName),
            EntityType = entityType,
            EntityId = entityId,
            Action = action.Length > 64 ? action.Substring(0, 64) : action,
            Text = text.Length > 1000 ? text.Substring(0, 1000) : text
        });
    }

    public const string SignedIn = "Signed in";
    public const string SignInFailed = "Sign-in failed";

    /// <summary>A successful sign-in, saved at once.</summary>
    public async Task SignedInAsync(AppUser user, string method, CancellationToken cancellationToken)
    {
        RecordAs(user.Id, user.Name, "User", user.Id, SignedIn, $"{user.Name} signed in ({method}).");
        await _db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>A refused sign-in, saved at once. <paramref name="who"/> is what is known (a name, an e-mail or nothing).</summary>
    public async Task SignInFailedAsync(Guid? userId, string? who, string method, string reason, CancellationToken cancellationToken)
    {
        var name = string.IsNullOrWhiteSpace(who) ? "Unknown" : who.Trim();
        RecordAs(userId, name, "User", userId, SignInFailed, $"Sign-in refused ({method}): {reason}");
        await _db.SaveChangesAsync(cancellationToken);
    }
}

/// <summary>One notification for one recipient: the in-app text and the e-mail (text and optional HTML).</summary>
public sealed class NotificationMessage
{
    public string Title { get; init; } = "";
    public string Text { get; init; } = "";
    /// <summary>Relative SPA link, e.g. /inspections/{id}.</summary>
    public string Link { get; init; } = "";
    public string EmailSubject { get; init; } = "";
    public string EmailText { get; init; } = "";
    public string? EmailHtml { get; init; }
}

/// <summary>
/// Creates in-app notifications and queues e-mails in the outbox. Saved by the caller, so the
/// notification is stored with the change that caused it. Event-specific wording lives in the
/// notifiers (e.g. <c>InspectionNotifier</c>); later events (CAPA) add their own notifier.
/// </summary>
public sealed class NotificationService
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;

    public NotificationService(IAppDbContext db, IClock clock)
    {
        _db = db;
        _clock = clock;
    }

    /// <summary>
    /// Notifies each user once per dedup key (when given): in-app always, e-mail when the user has an
    /// address. Returns the number of users notified.
    /// </summary>
    public Task<int> NotifyAsync(IEnumerable<Guid> userIds, string kind, string title, string text, string link,
        string? dedupKey, CancellationToken cancellationToken) =>
        NotifyEachAsync(userIds, kind, _ => new NotificationMessage
        {
            Title = title,
            Text = text,
            Link = link,
            EmailSubject = "DAFA Quality: " + title,
            EmailText = text + "\n\nOpen: " + link
        }, dedupKey, cancellationToken);

    /// <summary>
    /// Like <see cref="NotifyAsync"/>, with the message built per recipient (e.g. in the recipient's
    /// language). Inactive users are skipped.
    /// </summary>
    public async Task<int> NotifyEachAsync(IEnumerable<Guid> userIds, string kind, Func<AppUser, NotificationMessage> build,
        string? dedupKey, CancellationToken cancellationToken)
    {
        var ids = userIds.Distinct().ToList();
        if (ids.Count == 0)
        {
            return 0;
        }
        var users = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.IsActive).ToListAsync(cancellationToken);
        var count = 0;
        foreach (var user in users)
        {
            string? key = null;
            if (dedupKey is not null)
            {
                key = dedupKey + ":" + user.Id.ToString("N");
                var exists = _db.Notifications.Local.Any(n => n.DedupKey == key)
                    || await _db.Notifications.AnyAsync(n => n.DedupKey == key, cancellationToken);
                if (exists)
                {
                    continue;
                }
            }
            // Release 4: the user's choice per notification type (in-app and/or e-mail; neither skips the user).
            var channels = Notifications.NotificationPreferences.For(user, kind);
            if (!channels.Any)
            {
                continue;
            }
            AddFor(user, kind, build(user), key, channels);
            count++;
        }
        return count;
    }

    private void AddFor(AppUser user, string kind, NotificationMessage message, string? key, Notifications.NotificationChannels channels)
    {
        // Without in-app the row is still stored (hidden) when it carries a dedup key, so a reminder
        // job does not send the e-mail again on its next run.
        if (channels.InApp || key is not null)
        {
            _db.Notifications.Add(new Notification
            {
                Id = Guid.NewGuid(),
                UserId = user.Id,
                CreatedAt = _clock.UtcNow,
                Kind = kind,
                Title = Cut(message.Title, 300),
                Text = message.Text,
                Link = Cut(message.Link, 300),
                DedupKey = key,
                Hidden = !channels.InApp,
                ReadAt = channels.InApp ? null : _clock.UtcNow
            });
        }
        if (channels.Email && !string.IsNullOrWhiteSpace(user.Email))
        {
            _db.Outbox.Add(new OutboxMessage
            {
                Id = Guid.NewGuid(),
                CreatedAt = _clock.UtcNow,
                To = user.Email,
                Subject = Cut(message.EmailSubject, 300),
                Body = message.EmailText,
                HtmlBody = message.EmailHtml
            });
        }
    }

    private static string Cut(string value, int max) => value.Length > max ? value.Substring(0, max) : value;
}

/// <summary>A background job. Jobs run hourly from the host and on demand from the admin page.</summary>
public interface IJob
{
    string Name { get; }
    TimeSpan Interval { get; }
    Task<string> RunAsync(CancellationToken cancellationToken);
}

public sealed class JobRunner
{
    private readonly IEnumerable<IJob> _jobs;
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly ILogger<JobRunner> _logger;

    public JobRunner(IEnumerable<IJob> jobs, IAppDbContext db, IClock clock, ILogger<JobRunner> logger)
    {
        _jobs = jobs;
        _db = db;
        _clock = clock;
        _logger = logger;
    }

    public IReadOnlyList<string> JobNames => _jobs.Select(j => j.Name).ToList();

    /// <summary>Runs jobs whose interval has passed. Returns how many ran.</summary>
    public async Task<int> RunDueAsync(CancellationToken cancellationToken)
    {
        var ran = 0;
        foreach (var job in _jobs)
        {
            var state = await _db.JobStates.FirstOrDefaultAsync(s => s.Name == job.Name, cancellationToken);
            if (state?.LastRunAt is not null && _clock.UtcNow - state.LastRunAt.Value < job.Interval)
            {
                continue;
            }
            await RunOneAsync(job, cancellationToken);
            ran++;
        }
        return ran;
    }

    /// <summary>Runs every job now (admin "run jobs now").</summary>
    public async Task<List<JobResult>> RunAllAsync(CancellationToken cancellationToken)
    {
        var results = new List<JobResult>();
        foreach (var job in _jobs)
        {
            results.Add(await RunOneAsync(job, cancellationToken));
        }
        return results;
    }

    private async Task<JobResult> RunOneAsync(IJob job, CancellationToken cancellationToken)
    {
        string result;
        try
        {
            result = await job.RunAsync(cancellationToken);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            _db.DiscardChanges();
            result = "Failed: " + ex.Message;
            // Fixed message start, logged without the exception so it stays a trace: the Azure alert
            // "job failed" searches for it (infra/main.bicep). The stack trace follows separately.
            _logger.LogError("Background job failed: {Job}. {Error}", job.Name, ex.Message);
            _logger.LogWarning(ex, "Details of the failed background job {Job}", job.Name);
        }
        var state = await _db.JobStates.FirstOrDefaultAsync(s => s.Name == job.Name, cancellationToken);
        if (state is null)
        {
            state = new JobState { Id = Guid.NewGuid(), Name = job.Name };
            _db.JobStates.Add(state);
        }
        state.LastRunAt = _clock.UtcNow;
        state.LastResult = result.Length > 500 ? result.Substring(0, 500) : result;
        await _db.SaveChangesAsync(cancellationToken);
        return new JobResult(job.Name, state.LastResult);
    }
}

public sealed record JobResult(string Name, string Result);

/// <summary>
/// Sends queued e-mails through the configured sender. Release 4 (P03): a failed e-mail waits
/// longer before each next attempt (<see cref="RetryDelays"/>, or Graph's Retry-After when longer);
/// an e-mail the sender refuses for good is not tried again. An administrator can send failed
/// e-mails again from Settings › E-mail outbox.
/// </summary>
public sealed class OutboxDispatchJob : IJob
{
    /// <summary>Attempts per message before it is left as failed (shown in Settings › E-mail outbox).</summary>
    public const int MaxAttempts = 5;

    /// <summary>The wait after the 1st, 2nd, 3rd and 4th failed attempt: about five hours in all.</summary>
    public static readonly IReadOnlyList<TimeSpan> RetryDelays = new[]
    {
        TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(15), TimeSpan.FromMinutes(60), TimeSpan.FromMinutes(240)
    };

    private readonly IAppDbContext _db;
    private readonly IEmailSender _sender;
    private readonly IClock _clock;
    private readonly ILogger<OutboxDispatchJob> _logger;

    public OutboxDispatchJob(IAppDbContext db, IEmailSender sender, IClock clock, ILogger<OutboxDispatchJob> logger)
    {
        _db = db;
        _sender = sender;
        _clock = clock;
        _logger = logger;
    }

    public string Name => JobName;
    public const string JobName = "Send e-mails";
    public TimeSpan Interval => TimeSpan.FromMinutes(5);

    /// <summary>Sent, Waiting (not tried yet), Retrying (failed, will be tried again) or Failed (given up).</summary>
    public static string StatusOf(OutboxMessage m) =>
        m.SentAt is not null ? "Sent" : m.Attempts >= MaxAttempts ? "Failed" : m.Attempts > 0 ? "Retrying" : "Waiting";

    /// <summary>Records one attempt's outcome on the message (the caller saves).</summary>
    public static void Record(OutboxMessage message, Exception? error, DateTime now)
    {
        if (error is null)
        {
            message.SentAt = now;
            message.LastError = null;
            message.NextAttemptAt = null;
            return;
        }
        message.LastError = error.Message.Length > 1000 ? error.Message.Substring(0, 1000) : error.Message;
        if (error is EmailSendException { Permanent: true })
        {
            message.Attempts = Math.Max(message.Attempts, MaxAttempts);
            message.NextAttemptAt = null;
            return;
        }
        if (message.Attempts >= MaxAttempts)
        {
            message.NextAttemptAt = null;
            return;
        }
        var delay = RetryDelays[Math.Clamp(message.Attempts - 1, 0, RetryDelays.Count - 1)];
        if (error is EmailSendException { RetryAfter: TimeSpan retryAfter } && retryAfter > delay)
        {
            delay = retryAfter;
        }
        message.NextAttemptAt = now.Add(delay);
    }

    public async Task<string> RunAsync(CancellationToken cancellationToken)
    {
        if (_sender.Name == "Outbox")
        {
            return "Test mode: e-mails stay in the outbox.";
        }
        var now = _clock.UtcNow;
        var pending = await _db.Outbox.Where(m => m.SentAt == null && m.Attempts < MaxAttempts && (m.NextAttemptAt == null || m.NextAttemptAt <= now))
            .OrderBy(m => m.CreatedAt).Take(100).ToListAsync(cancellationToken);
        var sent = 0;
        foreach (var message in pending)
        {
            message.Attempts++;
            try
            {
                await _sender.SendAsync(message, cancellationToken);
                Record(message, null, _clock.UtcNow);
                sent++;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                Record(message, ex, _clock.UtcNow);
                // Fixed message start, logged without the exception so it stays a trace: the Azure alert
                // "e-mail failed" searches for it (infra/main.bicep). The recipient's address is not logged.
                _logger.LogWarning(ex, "E-mail sending failed: message {MessageId}, attempt {Attempts}", message.Id, message.Attempts);
                if (message.Attempts >= MaxAttempts)
                {
                    _logger.LogError("E-mail sending gave up: message {MessageId} after {Attempts} attempts. {Error}", message.Id, message.Attempts, message.LastError);
                }
            }
        }
        await _db.SaveChangesAsync(cancellationToken);
        return "Sent " + sent + " of " + pending.Count + ".";
    }
}

public static class Guard
{
    public static void Require(bool condition, string message = "You do not have access to this.")
    {
        if (!condition)
        {
            throw new ForbiddenException(message);
        }
    }
}
