using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Api.Auth;

public static class AuthModes
{
    public const string Dev = "Dev";
    public const string Entra = "Entra";

    /// <summary>Name of the OpenID Connect scheme registered in Entra mode (OpenIdConnectDefaults.AuthenticationScheme).</summary>
    public const string EntraChallengeScheme = "OpenIdConnect";

    /// <summary>
    /// Fails closed (H3): only the exact words Dev and Entra (any casing) are accepted. A missing,
    /// empty or misspelled value stops the app at startup instead of silently becoming Dev mode.
    /// </summary>
    public static string Parse(string? value)
    {
        var text = (value ?? "").Trim();
        if (string.Equals(text, Entra, StringComparison.OrdinalIgnoreCase))
        {
            return Entra;
        }
        if (string.Equals(text, Dev, StringComparison.OrdinalIgnoreCase))
        {
            return Dev;
        }
        throw new InvalidOperationException(
            "Auth:Mode must be set to 'Dev' or 'Entra' (found '" + text + "'). The application does not start without a valid sign-in mode.");
    }
}

/// <summary>Resolved once at startup from Auth:Mode and Auth:Dev:AccessCode.</summary>
public sealed class AuthSettings
{
    public AuthSettings(string mode, string? devAccessCode)
    {
        Mode = mode;
        DevAccessCode = string.IsNullOrWhiteSpace(devAccessCode) ? null : devAccessCode.Trim();
    }

    public string Mode { get; }
    public string? DevAccessCode { get; }
    public bool IsDev => Mode == AuthModes.Dev;
    public bool AccessCodeRequired => IsDev && DevAccessCode is not null;

    /// <summary>
    /// True when the session cookie is always marked Secure (see <see cref="CookieSetup"/>): a
    /// browser only keeps it on https, so sign-in cannot work on a plain http address. Reported by
    /// GET api/dev/config; the web app then moves an http page to https by itself.
    /// </summary>
    public bool HttpsRequired { get; init; }

    /// <summary>
    /// Entra mode: suppliers can sign in with Microsoft Entra External ID (the ExternalId section is
    /// configured). Dev mode: always true, suppliers are picked like every demo user.
    /// </summary>
    public bool SupplierSignInEnabled { get; init; }

    public const int MinAccessCodeLength = 12;

    /// <summary>
    /// Startup guard (H3). Dev sign-in lets a visitor act as any demo user, so outside the
    /// Development environment it is refused unless a shared access code of at least
    /// <see cref="MinAccessCodeLength"/> characters is configured. Throws when the rule is broken.
    /// </summary>
    public void EnsureSafeFor(bool isDevelopmentEnvironment)
    {
        if (!IsDev || isDevelopmentEnvironment)
        {
            return;
        }
        if (DevAccessCode is null || DevAccessCode.Length < MinAccessCodeLength)
        {
            throw new InvalidOperationException(
                "Auth:Mode=Dev outside the Development environment requires Auth:Dev:AccessCode with at least "
                + MinAccessCodeLength + " characters. Set the access code, or use Auth:Mode=Entra.");
        }
    }

    /// <summary>
    /// Startup guard: Dev sign-in (demo users behind a shared code) never runs on a production set-up.
    /// The production settings of the Azure template (EF Core migrations, Blob Storage for files or
    /// for the cookie keys) cannot be combined with Auth:Mode=Dev, so a wrong or leftover setting
    /// stops the app instead of opening a production database to the demo-user picker. The demo seed
    /// needs Dev mode as well, so it cannot run there either. Throws when the rule is broken.
    /// </summary>
    public void EnsureDevIsNotProduction(IConfiguration configuration)
    {
        if (!IsDev)
        {
            return;
        }
        var markers = new List<string>();
        if (string.Equals((configuration["Database:Schema"] ?? "").Trim(), "Migrate", StringComparison.OrdinalIgnoreCase))
        {
            markers.Add("Database:Schema=Migrate");
        }
        if (string.Equals((configuration["Files:Provider"] ?? "").Trim(), "AzureBlob", StringComparison.OrdinalIgnoreCase))
        {
            markers.Add("Files:Provider=AzureBlob");
        }
        if (!string.IsNullOrWhiteSpace(configuration["DataProtection:BlobUri"]))
        {
            markers.Add("DataProtection:BlobUri");
        }
        if (markers.Count > 0)
        {
            throw new InvalidOperationException(
                "Auth:Mode=Dev (demo users) is not allowed with production settings (" + string.Join(", ", markers)
                + "). Use Auth:Mode=Entra in production; Dev mode is for the test site only.");
        }
    }

    /// <summary>
    /// A short fingerprint of the configured access code, stored in the dev session cookie. A session
    /// issued under another code (or before a code was set) stops working when the code changes.
    /// </summary>
    public string AccessCodeStamp()
    {
        if (DevAccessCode is null)
        {
            return "";
        }
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes("dafa-quality-dev-code:" + DevAccessCode));
        return Convert.ToHexString(hash, 0, 8);
    }

    /// <summary>Constant-time comparison of a supplied access code with the configured one.</summary>
    public bool AccessCodeMatches(string? supplied)
    {
        if (DevAccessCode is null)
        {
            return true;
        }
        if (string.IsNullOrEmpty(supplied))
        {
            return false;
        }
        // Hash first so the comparison time does not depend on the length of either value.
        var expected = SHA256.HashData(Encoding.UTF8.GetBytes(DevAccessCode));
        var actual = SHA256.HashData(Encoding.UTF8.GetBytes(supplied.Trim()));
        return CryptographicOperations.FixedTimeEquals(expected, actual);
    }
}

public static class AppClaims
{
    /// <summary>Set by dev login: the id of the chosen demo user.</summary>
    public const string DevUserId = "dafa:dev_uid";
    /// <summary>Set by dev login: fingerprint of the access code the session was issued under.</summary>
    public const string DevCodeStamp = "dafa:dev_code";
    /// <summary>Added per request by the claims transformation: the AppUser id.</summary>
    public const string AppUserId = "dafa:uid";
    public const string AppUserName = "dafa:name";
    /// <summary>Added per request for supplier users ("1"); the supplier boundary keys on it.</summary>
    public const string External = "dafa:ext";
    /// <summary>Set at a supplier's External ID sign-in: the AppUser id and the bound external subject.</summary>
    public const string SupplierUserId = "dafa:sup_uid";
    public const string SupplierSubject = "dafa:sup_sub";
    public const string AppIdentityType = "DafaApp";
}

/// <summary>
/// Maps the authenticated principal (dev cookie or Entra sign-in) to an AppUser on every request
/// and adds its id, name and roles as a second identity. Roles therefore always come from the
/// database, never from the cookie.
/// </summary>
public sealed class AppUserClaimsTransformation : IClaimsTransformation
{
    private readonly IAppDbContext _db;
    private readonly AuthSettings _settings;
    private readonly EntraUserResolver _entra;

    public AppUserClaimsTransformation(IAppDbContext db, AuthSettings settings, EntraUserResolver entra)
    {
        _db = db;
        _settings = settings;
        _entra = entra;
    }

    public async Task<ClaimsPrincipal> TransformAsync(ClaimsPrincipal principal)
    {
        if (principal.Identity?.IsAuthenticated != true)
        {
            return principal;
        }
        if (principal.Identities.Any(i => i.AuthenticationType == AppClaims.AppIdentityType))
        {
            return principal;
        }

        AppUser? user;
        if (_settings.IsDev)
        {
            var raw = principal.FindFirst(AppClaims.DevUserId)?.Value;
            if (!Guid.TryParse(raw, out var id))
            {
                return principal;
            }
            var stamp = principal.FindFirst(AppClaims.DevCodeStamp)?.Value ?? "";
            if (!string.Equals(stamp, _settings.AccessCodeStamp(), StringComparison.Ordinal))
            {
                // The access code was set or changed after this session was issued.
                return principal;
            }
            user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id);
        }
        else if (principal.FindFirst(AppClaims.SupplierUserId) is { } supplierClaim)
        {
            // A supplier's External ID session: the user must still be the external user bound to
            // the same external subject. Never falls through to the internal (Entra) look-up.
            var subject = principal.FindFirst(AppClaims.SupplierSubject)?.Value;
            if (!Guid.TryParse(supplierClaim.Value, out var id) || string.IsNullOrEmpty(subject))
            {
                return principal;
            }
            user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id && u.IsExternal && u.ExternalId == subject);
        }
        else
        {
            user = await _entra.FindOrCreateAsync(principal);
        }

        if (user is null || !user.IsActive)
        {
            return principal;
        }

        var claims = new List<Claim>
        {
            new(AppClaims.AppUserId, user.Id.ToString()),
            new(AppClaims.AppUserName, user.Name)
        };
        if (user.IsExternal)
        {
            claims.Add(new Claim(AppClaims.External, "1"));
        }
        foreach (var role in AccessProfileLoader.EffectiveRoles(user).ToNames())
        {
            claims.Add(new Claim(ClaimTypes.Role, role));
        }
        principal.AddIdentity(new ClaimsIdentity(claims, AppClaims.AppIdentityType, AppClaims.AppUserName, ClaimTypes.Role));
        return principal;
    }

    /// <summary>E-mail addresses / UPNs in Auth:BootstrapAdmins (array, or one string separated by commas or semicolons).</summary>
    public static HashSet<string> ReadBootstrapAdmins(IConfiguration configuration)
    {
        var result = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var section = configuration.GetSection("Auth:BootstrapAdmins");
        var values = new List<string?> { section.Value };
        values.AddRange(section.GetChildren().Select(child => child.Value));
        foreach (var value in values)
        {
            foreach (var part in (value ?? "").Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                result.Add(part);
            }
        }
        return result;
    }
}

/// <summary>
/// Entra mode (M9): the AppUser of an internal directory account, created or linked when allowed.
/// Used per request by the claims transformation and once at sign-in, where the group mapping is
/// applied (<see cref="InternalSignInHandler"/>).
/// - the directory object id is the identity; a sign-in without one maps to nobody;
/// - a row is linked by e-mail only while it has no object id yet, so a reused address never
///   inherits another person's roles; supplier (external) rows are never linked or matched;
/// - the unique index on the object id makes parallel first requests safe: the loser of the race
///   discards its insert and reads the winner's row;
/// - accounts listed in Auth:BootstrapAdmins are created (even when AutoProvision is off) and
///   given the Admin role, which is how the first administrators come into being.
/// </summary>
public sealed class EntraUserResolver
{
    public const string ObjectIdClaim = "http://schemas.microsoft.com/identity/claims/objectidentifier";

    private readonly IAppDbContext _db;
    private readonly IConfiguration _configuration;

    public EntraUserResolver(IAppDbContext db, IConfiguration configuration)
    {
        _db = db;
        _configuration = configuration;
    }

    public static string? ObjectId(ClaimsPrincipal principal) =>
        (principal.FindFirst(ObjectIdClaim)?.Value ?? principal.FindFirst("oid")?.Value)?.Trim();

    public static string? Email(ClaimsPrincipal principal) =>
        principal.FindFirst("preferred_username")?.Value
        ?? principal.FindFirst(ClaimTypes.Upn)?.Value
        ?? principal.FindFirst(ClaimTypes.Email)?.Value
        ?? principal.FindFirst("email")?.Value;

    public bool IsBootstrapAdmin(ClaimsPrincipal principal)
    {
        var email = Email(principal);
        return !string.IsNullOrWhiteSpace(email) && AppUserClaimsTransformation.ReadBootstrapAdmins(_configuration).Contains(email.Trim());
    }

    public async Task<AppUser?> FindOrCreateAsync(ClaimsPrincipal principal)
    {
        var objectId = ObjectId(principal);
        var email = Email(principal);
        var name = principal.FindFirst("name")?.Value ?? principal.FindFirst(ClaimTypes.Name)?.Value ?? email;
        if (string.IsNullOrWhiteSpace(objectId))
        {
            return null;
        }

        var isBootstrapAdmin = IsBootstrapAdmin(principal);

        for (var attempt = 1; attempt <= 2; attempt++)
        {
            var user = await _db.Users.FirstOrDefaultAsync(u => u.ExternalId == objectId);
            if (user is not null && user.IsExternal)
            {
                return null;
            }
            var changed = false;
            if (user is null && !string.IsNullOrEmpty(email))
            {
                var lower = email.Trim().ToLowerInvariant();
                var candidates = await _db.Users.Where(u => u.Email.ToLower() == lower && !u.IsExternal).ToListAsync();
                user = candidates
                    .Where(u => string.IsNullOrEmpty(u.ExternalId))
                    .OrderBy(u => u.Id)
                    .FirstOrDefault();
                if (user is not null)
                {
                    user.ExternalId = objectId;
                    changed = true;
                }
            }
            if (user is null)
            {
                if (string.IsNullOrEmpty(email) || string.IsNullOrEmpty(name))
                {
                    return null;
                }
                if (!isBootstrapAdmin && !_configuration.GetValue("Auth:Entra:AutoProvision", true))
                {
                    return null;
                }
                // First sign-in of someone in the tenant: a reader without any memberships.
                user = new AppUser
                {
                    Id = Guid.NewGuid(),
                    ExternalId = objectId,
                    Name = name,
                    Email = email,
                    Initials = AccessProfileLoader.MakeInitials(name),
                    Roles = AppRole.None,
                    IsActive = true
                };
                _db.Users.Add(user);
                changed = true;
            }
            if (isBootstrapAdmin && user.IsActive && (user.Roles & AppRole.Admin) != AppRole.Admin)
            {
                user.Roles = user.Roles | AppRole.Admin;
                changed = true;
            }
            if (!changed)
            {
                return user;
            }
            try
            {
                await _db.SaveChangesAsync();
                return user;
            }
            catch (DbUpdateException)
            {
                // Another request for the same person saved first (unique index on the object id).
                // Forget our copy and read theirs.
                _db.DiscardChanges();
            }
        }
        return await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.ExternalId == objectId && !u.IsExternal);
    }
}

/// <summary>The signed-in user of the current HTTP request. Outside a request there is no user.</summary>
public sealed class HttpCurrentUser : ICurrentUser
{
    private readonly IHttpContextAccessor _accessor;
    private readonly IAppDbContext _db;
    private AccessProfile? _profile;

    public HttpCurrentUser(IHttpContextAccessor accessor, IAppDbContext db)
    {
        _accessor = accessor;
        _db = db;
    }

    public Guid? UserId
    {
        get
        {
            var raw = _accessor.HttpContext?.User.FindFirst(AppClaims.AppUserId)?.Value;
            return Guid.TryParse(raw, out var id) ? id : (Guid?)null;
        }
    }

    public string? UserName => _accessor.HttpContext?.User.FindFirst(AppClaims.AppUserName)?.Value;

    public async Task<AccessProfile> GetProfileAsync(CancellationToken cancellationToken = default)
    {
        if (_profile is not null)
        {
            return _profile;
        }
        var userId = UserId;
        if (userId is null)
        {
            throw new UnauthorizedException("Sign in to continue.");
        }
        var profile = await AccessProfileLoader.LoadAsync(_db, userId.Value, cancellationToken);
        if (profile is null)
        {
            throw new UnauthorizedException("Your user is unknown or inactive.");
        }
        _profile = profile;
        return profile;
    }
}

public static class CookieSetup
{
    public const string CookieName = "dafa.quality.auth";

    /// <summary>
    /// False (the default outside Development): the session cookie is always marked Secure, whatever
    /// scheme the app sees behind the host's proxy. True only in the Development environment or with
    /// Auth:Cookie:AllowInsecure=true; then the cookie follows the request (plain http works).
    /// </summary>
    public static bool AllowsInsecure(IConfiguration configuration, bool isDevelopment)
    {
        return isDevelopment || configuration.GetValue("Auth:Cookie:AllowInsecure", false);
    }

    /// <summary>Shared session cookie settings: HttpOnly, SameSite=Lax, Secure, and 401/403 instead of redirects.</summary>
    public static void Configure(CookieAuthenticationOptions options, IConfiguration configuration, IHostEnvironment environment)
    {
        var allowInsecure = AllowsInsecure(configuration, environment.IsDevelopment());
        options.Cookie.Name = CookieName;
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Lax;
        options.Cookie.SecurePolicy = allowInsecure ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
        options.ExpireTimeSpan = TimeSpan.FromHours(12);
        options.SlidingExpiration = true;
        options.Events.OnRedirectToLogin = context =>
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            return Task.CompletedTask;
        };
        options.Events.OnRedirectToAccessDenied = context =>
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return Task.CompletedTask;
        };
    }
}
