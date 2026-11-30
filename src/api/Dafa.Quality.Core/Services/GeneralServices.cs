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
        var query = _db.Notifications.AsNoTracking().Where(n => n.UserId == profile.UserId);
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

    public SystemAdminService(IAppDbContext db, ICurrentUser currentUser, JobRunner jobs)
    {
        _db = db;
        _currentUser = currentUser;
        _jobs = jobs;
    }

    private async Task RequireAdminAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        Guard.Require(profile.IsAdmin, "Only administrators can do this.");
    }

    public async Task<Paged<AuditEventDto>> AuditAsync(string? entityType, Guid? entityId, int page, int pageSize, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 200);
        var query = _db.AuditEvents.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(entityType))
        {
            query = query.Where(a => a.EntityType == entityType);
        }
        if (entityId is not null)
        {
            query = query.Where(a => a.EntityId == entityId);
        }
        var total = await query.CountAsync(cancellationToken);
        var items = await query.OrderByDescending(a => a.At).Skip((page - 1) * pageSize).Take(pageSize).ToListAsync(cancellationToken);
        return new Paged<AuditEventDto>
        {
            Total = total,
            Page = page,
            PageSize = pageSize,
            Items = items.Select(a => new AuditEventDto
            {
                At = a.At,
                UserName = a.UserName,
                EntityType = a.EntityType,
                EntityId = a.EntityId,
                Action = a.Action,
                Text = a.Text
            }).ToList()
        };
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
            LastError = m.LastError
        }).ToList();
    }

    public async Task<List<JobResult>> RunJobsAsync(CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        return await _jobs.RunAllAsync(cancellationToken);
    }
}
