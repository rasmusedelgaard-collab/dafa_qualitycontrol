using System.Security.Claims;
using Dafa.Quality.Api.Auth;
using Dafa.Quality.Api.Hosting;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Api.Controllers;

[Route("api")]
public class GeneralController : ApiControllerBase
{
    private readonly MeService _me;
    private readonly InboxService _inbox;
    private readonly AuthSettings _auth;

    public GeneralController(MeService me, InboxService inbox, AuthSettings auth)
    {
        _me = me;
        _inbox = inbox;
        _auth = auth;
    }

    [HttpGet("me")]
    public Task<MeDto> Me(CancellationToken cancellationToken) => _me.GetAsync(_auth.Mode, cancellationToken);

    [HttpPut("me/language")]
    public async Task<IActionResult> SetLanguage([FromBody] LanguageInput input, CancellationToken cancellationToken)
    {
        await _me.SetLanguageAsync(input.Language, cancellationToken);
        return NoContent();
    }

    [HttpGet("sites")]
    public Task<List<SiteDto>> Sites(CancellationToken cancellationToken) => _me.SitesAsync(cancellationToken);

    [HttpGet("notifications")]
    public Task<NotificationListDto> Notifications(CancellationToken cancellationToken) => _inbox.ListAsync(cancellationToken);

    [HttpPost("notifications/read")]
    public async Task<IActionResult> MarkAllRead(CancellationToken cancellationToken)
    {
        await _inbox.MarkReadAsync(null, cancellationToken);
        return NoContent();
    }

    [HttpPost("notifications/{id:guid}/read")]
    public async Task<IActionResult> MarkRead(Guid id, CancellationToken cancellationToken)
    {
        await _inbox.MarkReadAsync(id, cancellationToken);
        return NoContent();
    }
}

[Route("api/admin/system")]
public class SystemAdminController : ApiControllerBase
{
    private readonly SystemAdminService _service;

    public SystemAdminController(SystemAdminService service)
    {
        _service = service;
    }

    [HttpGet("audit")]
    public Task<Paged<AuditEventDto>> Audit([FromQuery] string? entityType, [FromQuery] Guid? entityId,
        [FromQuery] int page = 1, [FromQuery] int pageSize = 50, CancellationToken cancellationToken = default)
        => _service.AuditAsync(entityType, entityId, page, pageSize, cancellationToken);

    [HttpGet("outbox")]
    public Task<List<OutboxMessageDto>> Outbox(CancellationToken cancellationToken) => _service.OutboxAsync(cancellationToken);

    [HttpPost("jobs/run")]
    public Task<List<JobResult>> RunJobs(CancellationToken cancellationToken) => _service.RunJobsAsync(cancellationToken);
}

[Route("api/auth")]
public class AuthController : ApiControllerBase
{
    private readonly AuthSettings _auth;

    public AuthController(AuthSettings auth)
    {
        _auth = auth;
    }

    /// <summary>Entra mode only: starts the interactive sign-in and returns to the SPA.</summary>
    [HttpGet("login")]
    [AllowAnonymous]
    public IActionResult Login([FromQuery] string? returnUrl)
    {
        if (_auth.IsDev)
        {
            return NotFound();
        }
        var target = !string.IsNullOrEmpty(returnUrl) && Url.IsLocalUrl(returnUrl) ? returnUrl : "/";
        return Challenge(new AuthenticationProperties { RedirectUri = target }, AuthModes.EntraChallengeScheme);
    }

    [HttpPost("logout")]
    [AllowAnonymous]
    public async Task<IActionResult> Logout()
    {
        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return NoContent();
    }
}

/// <summary>Dev mode only: pick a seeded demo user. Returns 404 in Entra mode (except config).</summary>
[ApiController]
[Route("api/dev")]
[AllowAnonymous]
public class DevController : ControllerBase
{
    public const string AccessCodeHeader = "X-Dev-Access-Code";

    private readonly IAppDbContext _db;
    private readonly AuthSettings _auth;
    private readonly AccessCodeThrottle _throttle;

    public DevController(IAppDbContext db, AuthSettings auth, AccessCodeThrottle throttle)
    {
        _db = db;
        _auth = auth;
        _throttle = throttle;
    }

    [HttpGet("config")]
    public ActionResult<DevConfigDto> Config()
    {
        return new DevConfigDto
        {
            AuthMode = _auth.Mode,
            AccessCodeRequired = _auth.AccessCodeRequired,
            HttpsRequired = _auth.HttpsRequired
        };
    }

    private string ClientKey() => HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";

    private ObjectResult? CheckAccess(string? suppliedCode, string missingDetail)
    {
        if (!_auth.AccessCodeRequired)
        {
            return null;
        }
        if (User.FindFirst(AppClaims.AppUserId) is not null)
        {
            return null;
        }
        var client = ClientKey();
        if (_throttle.IsBlocked(client))
        {
            return Problem(statusCode: StatusCodes.Status429TooManyRequests, title: "Too many attempts",
                detail: "Too many wrong access codes. Wait 10 minutes and try again.");
        }
        if (_auth.AccessCodeMatches(suppliedCode))
        {
            return null;
        }
        if (!string.IsNullOrEmpty(suppliedCode))
        {
            _throttle.RecordFailure(client);
        }
        return Problem(statusCode: StatusCodes.Status401Unauthorized, title: "Access code required", detail: missingDetail);
    }

    [HttpGet("users")]
    public async Task<ActionResult<List<DevUserDto>>> Users(CancellationToken cancellationToken)
    {
        if (!_auth.IsDev)
        {
            return NotFound();
        }
        var denied = CheckAccess(Request.Headers[AccessCodeHeader].ToString(), "Enter the access code for this test site.");
        if (denied is not null)
        {
            return denied;
        }
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive).ToListAsync(cancellationToken);
        var sites = (await _db.Sites.AsNoTracking().ToListAsync(cancellationToken)).ToDictionary(s => s.Id, s => s.Code);
        var userSites = await _db.UserSites.AsNoTracking().ToListAsync(cancellationToken);
        return users.OrderBy(u => u.Name, StringComparer.OrdinalIgnoreCase).Select(user =>
        {
            var siteCodes = userSites.Where(s => s.UserId == user.Id && sites.ContainsKey(s.SiteId)).Select(s => sites[s.SiteId]).ToList();
            var access = user.Roles.Has(AppRole.Admin) || user.Roles.Has(AppRole.Management)
                ? "All sites"
                : siteCodes.Count == 0 ? "No site" : string.Join(", ", siteCodes);
            return new DevUserDto
            {
                Id = user.Id,
                Name = user.Name,
                Email = user.Email,
                Initials = user.Initials,
                Title = user.JobTitle ?? string.Join(", ", user.Roles.ToNames()),
                Roles = user.Roles.ToNames(),
                Access = access
            };
        }).ToList();
    }

    /// <summary>Signs in as the chosen demo user and returns the same shape as GET me.</summary>
    [HttpPost("login")]
    public async Task<ActionResult<MeDto>> Login([FromBody] DevLoginInput input, CancellationToken cancellationToken)
    {
        if (!_auth.IsDev)
        {
            return NotFound();
        }
        var supplied = string.IsNullOrEmpty(input.AccessCode) ? Request.Headers[AccessCodeHeader].ToString() : input.AccessCode;
        var denied = CheckAccess(supplied, "The access code is missing or wrong.");
        if (denied is not null)
        {
            return denied;
        }
        if (input.UserId is null)
        {
            return Problem(statusCode: StatusCodes.Status400BadRequest, title: "Validation failed", detail: "userId is required.");
        }
        var userId = input.UserId.Value;
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId && u.IsActive, cancellationToken);
        if (user is null)
        {
            return Problem(statusCode: StatusCodes.Status404NotFound, title: "Not found", detail: "Unknown user.");
        }

        var identity = new ClaimsIdentity(
            new[]
            {
                new Claim(AppClaims.DevUserId, user.Id.ToString()),
                new Claim(AppClaims.DevCodeStamp, _auth.AccessCodeStamp()),
                new Claim(ClaimTypes.Name, user.Name)
            },
            CookieAuthenticationDefaults.AuthenticationScheme);
        await HttpContext.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            new ClaimsPrincipal(identity),
            new AuthenticationProperties { IsPersistent = true, ExpiresUtc = DateTimeOffset.UtcNow.AddHours(12) });

        user.LastSignInAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(cancellationToken);

        var profile = await AccessProfileLoader.LoadAsync(_db, user.Id, cancellationToken);
        if (profile is null)
        {
            return Problem(statusCode: StatusCodes.Status404NotFound, title: "Not found", detail: "Unknown user.");
        }
        return MeService.ToMe(profile, _auth.Mode);
    }
}
