using System.Security.Claims;
using Dafa.Quality.Api.Auth;
using Dafa.Quality.Api.Hosting;
using Dafa.Quality.Core.Audit;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Search;
using Dafa.Quality.Core.Users;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Api.Controllers;

[Route("api")]
public class GeneralController : ApiControllerBase
{
    private readonly MeService _me;
    private readonly InboxService _inbox;
    private readonly AuthSettings _auth;
    private readonly SearchService _search;

    public GeneralController(MeService me, InboxService inbox, AuthSettings auth, SearchService search)
    {
        _me = me;
        _inbox = inbox;
        _auth = auth;
        _search = search;
    }

    [HttpGet("me")]
    public Task<MeDto> Me(CancellationToken cancellationToken) => _me.GetAsync(_auth.Mode, cancellationToken);

    [HttpPut("me/language")]
    public async Task<IActionResult> SetLanguage([FromBody] LanguageInput input, CancellationToken cancellationToken)
    {
        await _me.SetLanguageAsync(input.Language, cancellationToken);
        return NoContent();
    }

    /// <summary>Light, dark or system theme of the signed-in user (stored per user, applied on every device).</summary>
    [HttpPut("me/theme")]
    public async Task<IActionResult> SetTheme([FromBody] ThemeInput input, CancellationToken cancellationToken)
    {
        await _me.SetThemeAsync(input.Theme, cancellationToken);
        return NoContent();
    }

    /// <summary>Global search: what the user can see, grouped by kind; <c>kind</c> with <c>page</c> pages through one group.</summary>
    [HttpGet("search")]
    public Task<SearchResultDto> Search([FromQuery] SearchQuery query, CancellationToken cancellationToken) => _search.SearchAsync(query, cancellationToken);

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

/// <summary>
/// Settings › Background jobs, E-mail outbox and Audit log (admins; the services check). The audit log is read
/// here only: there is deliberately no endpoint that changes or deletes audit events.
/// </summary>
[Route("api/admin/system")]
public class SystemAdminController : ApiControllerBase
{
    private readonly SystemAdminService _service;
    private readonly AuditLogService _auditLog;

    public SystemAdminController(SystemAdminService service, AuditLogService auditLog)
    {
        _service = service;
        _auditLog = auditLog;
    }

    [HttpGet("audit")]
    public Task<Paged<AuditEventDto>> Audit([FromQuery] AuditQuery query, CancellationToken cancellationToken)
        => _auditLog.ListAsync(query, cancellationToken);

    [HttpGet("audit/options")]
    public Task<AuditOptionsDto> AuditOptions(CancellationToken cancellationToken) => _auditLog.OptionsAsync(cancellationToken);

    [HttpGet("audit/export")]
    public async Task<IActionResult> ExportAudit([FromQuery] AuditQuery query, CancellationToken cancellationToken)
    {
        var csv = await _auditLog.ExportCsvAsync(query, cancellationToken);
        return File(csv, "text/csv; charset=utf-8", $"audit-log-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpGet("outbox")]
    public Task<List<OutboxMessageDto>> Outbox(CancellationToken cancellationToken) => _service.OutboxAsync(cancellationToken);

    [HttpPost("jobs/run")]
    public Task<List<JobResult>> RunJobs(CancellationToken cancellationToken) => _service.RunJobsAsync(cancellationToken);
}

[Route("api/auth")]
public class AuthController : ApiControllerBase
{
    private readonly AuthSettings _auth;
    private readonly SupplierAccountService _accounts;

    public AuthController(AuthSettings auth, SupplierAccountService accounts)
    {
        _auth = auth;
        _accounts = accounts;
    }

    private string LocalOrRoot(string? returnUrl) => !string.IsNullOrEmpty(returnUrl) && Url.IsLocalUrl(returnUrl) ? returnUrl : "/";

    /// <summary>Entra mode only: starts the interactive sign-in and returns to the SPA.</summary>
    [HttpGet("login")]
    [AllowAnonymous]
    [EnableRateLimiting(SignInRateLimit.Policy)]
    public IActionResult Login([FromQuery] string? returnUrl)
    {
        if (_auth.IsDev)
        {
            return NotFound();
        }
        return Challenge(new AuthenticationProperties { RedirectUri = LocalOrRoot(returnUrl) }, AuthModes.EntraChallengeScheme);
    }

    /// <summary>Entra mode with External ID configured: a supplier signs in with their external account.</summary>
    [HttpGet("supplier/login")]
    [AllowAnonymous]
    [EnableRateLimiting(SignInRateLimit.Policy)]
    public IActionResult SupplierLogin([FromQuery] string? returnUrl)
    {
        if (_auth.IsDev || !_auth.SupplierSignInEnabled)
        {
            return NotFound();
        }
        return Challenge(new AuthenticationProperties { RedirectUri = LocalOrRoot(returnUrl) }, SupplierAuthExtensions.Scheme);
    }

    /// <summary>
    /// Entra mode: the link in the invitation e-mail continues here. A usable invitation goes on to
    /// External ID (where the supplier creates the account and password for the invited address);
    /// anything else returns to the invitation screen with one generic message.
    /// </summary>
    [HttpGet("supplier/invite")]
    [AllowAnonymous]
    [EnableRateLimiting(SignInRateLimit.Policy)]
    public async Task<IActionResult> SupplierInvite([FromQuery] string? token, CancellationToken cancellationToken)
    {
        if (_auth.IsDev || !_auth.SupplierSignInEnabled)
        {
            return NotFound();
        }
        var found = await _accounts.FindValidAsync(token, cancellationToken);
        if (found is null)
        {
            return Redirect("/invite?error=invalid");
        }
        var properties = new AuthenticationProperties { RedirectUri = "/" };
        properties.Items[SupplierSignInHandler.InviteItem] = token;
        properties.Items["login_hint"] = found.Value.User.Email;
        return Challenge(properties, SupplierAuthExtensions.Scheme);
    }

    /// <summary>What the invitation screen may show about a link (valid or not, and whose it is).</summary>
    [HttpPost("invitations/check")]
    [AllowAnonymous]
    [EnableRateLimiting(SignInRateLimit.Policy)]
    public async Task<InvitationInfoDto> CheckInvitation([FromBody] InvitationTokenInput input, CancellationToken cancellationToken)
    {
        var found = await _accounts.FindValidAsync(input.Token, cancellationToken);
        if (found is null)
        {
            return new InvitationInfoDto { Valid = false };
        }
        var user = found.Value.User;
        return new InvitationInfoDto
        {
            Valid = true,
            Name = user.Name,
            Email = user.Email,
            SupplierName = await _accounts.SupplierNameAsync(user, cancellationToken),
            Language = LanguageCodes.ToCode(user.Language)
        };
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
    private readonly AuditService _audit;
    private readonly SupplierAccountService _accounts;

    public DevController(IAppDbContext db, AuthSettings auth, AccessCodeThrottle throttle, AuditService audit, SupplierAccountService accounts)
    {
        _db = db;
        _auth = auth;
        _throttle = throttle;
        _audit = audit;
        _accounts = accounts;
    }

    [HttpGet("config")]
    public ActionResult<DevConfigDto> Config()
    {
        return new DevConfigDto
        {
            AuthMode = _auth.Mode,
            AccessCodeRequired = _auth.AccessCodeRequired,
            HttpsRequired = _auth.HttpsRequired,
            SupplierSignIn = _auth.SupplierSignInEnabled
        };
    }

    private string ClientKey() => HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";

    private async Task<ObjectResult?> CheckAccessAsync(string? suppliedCode, string missingDetail, bool audit, CancellationToken cancellationToken)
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
            if (audit)
            {
                await _audit.SignInFailedAsync(null, null, "test site", "wrong access code from " + client + ".", cancellationToken);
            }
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
        var denied = await CheckAccessAsync(Request.Headers[AccessCodeHeader].ToString(), "Enter the access code for this test site.", false, cancellationToken);
        if (denied is not null)
        {
            return denied;
        }
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive).ToListAsync(cancellationToken);
        var sites = (await _db.Sites.AsNoTracking().ToListAsync(cancellationToken)).ToDictionary(s => s.Id, s => s.Code);
        var suppliers = await _db.Suppliers.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Name, cancellationToken);
        var userSites = await _db.UserSites.AsNoTracking().ToListAsync(cancellationToken);
        return users.OrderBy(u => u.IsExternal).ThenBy(u => u.Name, StringComparer.OrdinalIgnoreCase).Select(user =>
        {
            var roles = AccessProfileLoader.EffectiveRoles(user);
            var siteCodes = userSites.Where(s => s.UserId == user.Id && sites.ContainsKey(s.SiteId)).Select(s => sites[s.SiteId]).ToList();
            var access = user.IsExternal
                ? (user.SupplierId is Guid sid && suppliers.TryGetValue(sid, out var supplierName) ? supplierName : "No supplier")
                : roles.Has(AppRole.Admin) || roles.Has(AppRole.Management)
                    ? "All sites"
                    : siteCodes.Count == 0 ? "No site" : string.Join(", ", siteCodes);
            return new DevUserDto
            {
                Id = user.Id,
                Name = user.Name,
                Email = user.Email,
                Initials = user.Initials,
                Title = user.JobTitle ?? string.Join(", ", roles.ToNames()),
                Roles = roles.ToNames(),
                Access = access
            };
        }).ToList();
    }

    /// <summary>Signs in as the chosen demo user and returns the same shape as GET me.</summary>
    [HttpPost("login")]
    [EnableRateLimiting(SignInRateLimit.Policy)]
    public async Task<ActionResult<MeDto>> Login([FromBody] DevLoginInput input, CancellationToken cancellationToken)
    {
        if (!_auth.IsDev)
        {
            return NotFound();
        }
        var supplied = string.IsNullOrEmpty(input.AccessCode) ? Request.Headers[AccessCodeHeader].ToString() : input.AccessCode;
        var denied = await CheckAccessAsync(supplied, "The access code is missing or wrong.", true, cancellationToken);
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
            await _audit.SignInFailedAsync(null, null, "test site", "unknown or deactivated demo user.", cancellationToken);
            return Problem(statusCode: StatusCodes.Status404NotFound, title: "Not found", detail: "Unknown user.");
        }
        return await SignInAsync(user, "test site, demo user", cancellationToken);
    }

    /// <summary>
    /// Dev mode: the link in a supplier's invitation e-mail. A usable invitation is used up and signs
    /// the supplier in (behind the access code, like every sign-in on the test site). Unknown, used,
    /// revoked and expired links get the same answer.
    /// </summary>
    [HttpPost("invitations/accept")]
    [EnableRateLimiting(SignInRateLimit.Policy)]
    public async Task<ActionResult<MeDto>> AcceptInvitation([FromBody] InvitationTokenInput input, CancellationToken cancellationToken)
    {
        if (!_auth.IsDev)
        {
            return NotFound();
        }
        var supplied = string.IsNullOrEmpty(input.AccessCode) ? Request.Headers[AccessCodeHeader].ToString() : input.AccessCode;
        var denied = await CheckAccessAsync(supplied, "The access code is missing or wrong.", true, cancellationToken);
        if (denied is not null)
        {
            return denied;
        }
        var user = await _accounts.AcceptAsync(input.Token, null, null, cancellationToken);
        if (user is null)
        {
            await _audit.SignInFailedAsync(null, null, "invitation", "the invitation link is not valid.", cancellationToken);
            return Problem(statusCode: StatusCodes.Status400BadRequest, title: "Invitation not valid",
                detail: "This invitation link cannot be used any more. Ask your contact at DAFA for a new invitation.");
        }
        _audit.RecordAs(user.Id, user.Name, "User", user.Id, "Invitation accepted", $"{user.Name} accepted the invitation.");
        return await SignInAsync(user, "invitation", cancellationToken);
    }

    private async Task<ActionResult<MeDto>> SignInAsync(AppUser user, string method, CancellationToken cancellationToken)
    {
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
        await _audit.SignedInAsync(user, method, cancellationToken);

        var profile = await AccessProfileLoader.LoadAsync(_db, user.Id, cancellationToken);
        if (profile is null)
        {
            return Problem(statusCode: StatusCodes.Status404NotFound, title: "Not found", detail: "Unknown user.");
        }
        return MeService.ToMe(profile, _auth.Mode);
    }
}
