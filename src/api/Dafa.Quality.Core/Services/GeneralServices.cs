using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Services;

public static class LanguageCodes
{
    public static string ToCode(Language language) => language.ToString().ToLowerInvariant();

    public static Language Parse(string? code)
    {
        if (!string.IsNullOrWhiteSpace(code) && Enum.TryParse<Language>(code.Trim(), true, out var language))
        {
            return language;
        }
        throw new InputValidationException("language", "Language must be one of en, da, pl, it.");
    }

    /// <summary>Picks the text in the requested language, falling back to English.</summary>
    public static string Pick(Language language, string en, string? da, string? pl, string? it)
    {
        var value = language switch
        {
            Language.Da => da,
            Language.Pl => pl,
            Language.It => it,
            _ => en
        };
        return string.IsNullOrWhiteSpace(value) ? en : value!;
    }
}

public sealed class MeService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;

    public MeService(IAppDbContext db, ICurrentUser currentUser)
    {
        _db = db;
        _currentUser = currentUser;
    }

    public static MeDto ToMe(AccessProfile profile, string authMode) => new()
    {
        Id = profile.UserId,
        Name = profile.Name,
        Email = profile.Email,
        Initials = profile.Initials,
        Roles = profile.Roles.ToNames(),
        SiteIds = profile.SiteIds.ToList(),
        SeesAllSites = profile.SeesAllSites,
        IsExternal = profile.IsExternal,
        SupplierId = profile.SupplierId,
        SupplierName = profile.SupplierName,
        Language = LanguageCodes.ToCode(profile.Language),
        Theme = Themes.Normalize(profile.Theme),
        AuthMode = authMode
    };

    public async Task<MeDto> GetAsync(string authMode, CancellationToken cancellationToken)
    {
        return ToMe(await _currentUser.GetProfileAsync(cancellationToken), authMode);
    }

    public async Task SetLanguageAsync(string code, CancellationToken cancellationToken)
    {
        var language = LanguageCodes.Parse(code);
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var user = await _db.Users.FirstAsync(u => u.Id == profile.UserId, cancellationToken);
        user.Language = language;
        await _db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>The notification types that concern the user, with their in-app and e-mail choice (Release 4).</summary>
    public async Task<List<NotificationPreferenceDto>> NotificationPreferencesAsync(Notifications.NotificationSettingsService settings, CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var user = await _db.Users.AsNoTracking().FirstAsync(u => u.Id == profile.UserId, cancellationToken);
        return Notifications.NotificationPreferences.List(user, profile, await settings.GetAsync(cancellationToken));
    }

    public async Task<List<NotificationPreferenceDto>> SetNotificationPreferencesAsync(Notifications.NotificationSettingsService settings, NotificationPreferencesInput input, CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var admin = await settings.GetAsync(cancellationToken);
        var user = await _db.Users.FirstAsync(u => u.Id == profile.UserId, cancellationToken);
        user.NotificationPrefs = Notifications.NotificationPreferences.Apply(user, profile, admin, input.Preferences ?? new List<NotificationPreferenceDto>());
        await _db.SaveChangesAsync(cancellationToken);
        return Notifications.NotificationPreferences.List(user, profile, admin);
    }

    public async Task SetThemeAsync(string? theme, CancellationToken cancellationToken)
    {
        var value = (theme ?? "").Trim().ToLowerInvariant();
        if (!Themes.IsValid(value))
        {
            throw new InputValidationException("theme", "Theme must be one of light, dark, system.");
        }
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var user = await _db.Users.FirstAsync(u => u.Id == profile.UserId, cancellationToken);
        user.Theme = value;
        await _db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Sites the user can see (all for Admin/Management).</summary>
    public async Task<List<SiteDto>> SitesAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var sites = await _db.Sites.AsNoTracking().OrderBy(s => s.SortOrder).ThenBy(s => s.Name).ToListAsync(cancellationToken);
        return sites.Where(s => profile.CanSeeSite(s.Id)).Select(ToDto).ToList();
    }

    public static SiteDto ToDto(Site site) => new()
    {
        Id = site.Id,
        Code = site.Code,
        Name = site.Name,
        LegalEntity = site.LegalEntity,
        RegistrationNumber = site.RegistrationNumber,
        Country = site.Country,
        Currency = site.Currency,
        HourlyRate = site.HourlyRate,
        IsActive = site.IsActive
    };
}

public sealed class InboxService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly IClock _clock;

    public InboxService(IAppDbContext db, ICurrentUser currentUser, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _clock = clock;
    }

    public async Task<NotificationListDto> ListAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var query = _db.Notifications.AsNoTracking().Where(n => n.UserId == profile.UserId && !n.Hidden);
        var unread = await query.CountAsync(n => n.ReadAt == null, cancellationToken);
        var items = await query.OrderByDescending(n => n.CreatedAt).Take(50).ToListAsync(cancellationToken);
        return new NotificationListDto
        {
            Unread = unread,
            Items = items.Select(n => new NotificationDto
            {
                Id = n.Id,
                CreatedAt = n.CreatedAt,
                Kind = n.Kind,
                Title = n.Title,
                Text = n.Text,
                Link = n.Link,
                Read = n.ReadAt != null
            }).ToList()
        };
    }

    /// <summary>Marks one notification (or all when id is null) as read.</summary>
    public async Task MarkReadAsync(Guid? id, CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var query = _db.Notifications.Where(n => n.UserId == profile.UserId && n.ReadAt == null);
        if (id is not null)
        {
            query = query.Where(n => n.Id == id.Value);
        }
        foreach (var notification in await query.ToListAsync(cancellationToken))
        {
            notification.ReadAt = _clock.UtcNow;
        }
        await _db.SaveChangesAsync(cancellationToken);
    }
}

public sealed class SystemAdminService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly JobRunner _jobs;
    private readonly AuditService _audit;

    public SystemAdminService(IAppDbContext db, ICurrentUser currentUser, JobRunner jobs, AuditService audit)
    {
        _db = db;
        _currentUser = currentUser;
        _jobs = jobs;
        _audit = audit;
    }

    private async Task RequireAdminAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        Guard.Require(profile.IsAdmin, "Only administrators can do this.");
    }

    public async Task<List<OutboxMessageDto>> OutboxAsync(CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var items = await _db.Outbox.AsNoTracking().OrderByDescending(m => m.CreatedAt).Take(200).ToListAsync(cancellationToken);
        return items.Select(m => new OutboxMessageDto
        {
            Id = m.Id,
            CreatedAt = m.CreatedAt,
            To = m.To,
            Subject = m.Subject,
            Body = m.Body,
            HtmlBody = m.HtmlBody,
            SentAt = m.SentAt,
            LastError = m.LastError,
            Attempts = m.Attempts,
            NextAttemptAt = m.NextAttemptAt,
            Status = OutboxDispatchJob.StatusOf(m)
        }).ToList();
    }

    public async Task<List<JobResult>> RunJobsAsync(CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var results = await _jobs.RunAllAsync(cancellationToken);
        _audit.Record("System", null, "Jobs run", "Background jobs run by hand: " + string.Join(" ", results.Select(r => $"{r.Name}: {r.Result}")), Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(cancellationToken);
        return results;
    }
}
