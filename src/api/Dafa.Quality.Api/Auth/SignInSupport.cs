using System.Security.Claims;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Users;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Api.Auth;

/// <summary>One entry of Auth:Entra:RoleMappings: an Entra group object id or app role value, and what it grants.</summary>
public sealed record EntraRoleMapping(string? Group, string? AppRole, AppRole Roles, bool AllSites, IReadOnlyList<string> SiteCodes);

/// <summary>The roles and sites a set of group/app-role claims maps to.</summary>
public sealed record EntraRoleGrant(bool Matched, AppRole Roles, bool AllSites, IReadOnlyCollection<string> SiteCodes);

/// <summary>
/// Maps Entra groups (object ids in the "groups" claim) or app roles (the "roles" claim) to roles
/// and sites, from configuration:
/// <code>
/// "Auth": { "Entra": { "RoleMappings": [
///   { "Group": "&lt;group object id&gt;", "Roles": [ "QcManager", "Inspector" ], "Sites": [ "DK" ] },
///   { "AppRole": "Quality.Admin", "Roles": [ "Admin" ], "Sites": [ "*" ] } ] } }
/// </code>
/// Every matching entry adds its roles and sites; "*" means all sites. Supplier is never granted.
/// </summary>
public static class EntraRoleMappings
{
    public static List<EntraRoleMapping> Read(IConfiguration configuration)
    {
        var result = new List<EntraRoleMapping>();
        foreach (var entry in configuration.GetSection("Auth:Entra:RoleMappings").GetChildren())
        {
            var group = entry["Group"]?.Trim();
            var appRole = entry["AppRole"]?.Trim();
            if (string.IsNullOrEmpty(group) && string.IsNullOrEmpty(appRole))
            {
                continue;
            }
            var roles = AppRoleExtensions.FromNames(ReadList(entry.GetSection("Roles"))) & UserAdminService.InternalRoles;
            var sites = ReadList(entry.GetSection("Sites"));
            var all = sites.Any(s => s == "*" || string.Equals(s, "All", StringComparison.OrdinalIgnoreCase));
            result.Add(new EntraRoleMapping(
                string.IsNullOrEmpty(group) ? null : group,
                string.IsNullOrEmpty(appRole) ? null : appRole,
                roles,
                all,
                sites.Where(s => s != "*" && !string.Equals(s, "All", StringComparison.OrdinalIgnoreCase)).Select(s => s.ToUpperInvariant()).ToList()));
        }
        return result;
    }

    /// <summary>A list given as an array or as one string separated by commas or semicolons.</summary>
    private static List<string> ReadList(IConfigurationSection section)
    {
        var values = new List<string?> { section.Value };
        values.AddRange(section.GetChildren().Select(c => c.Value));
        return values
            .SelectMany(v => (v ?? "").Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            .ToList();
    }

    public static EntraRoleGrant Resolve(IReadOnlyList<EntraRoleMapping> mappings, IEnumerable<string> groups, IEnumerable<string> appRoles)
    {
        var groupSet = new HashSet<string>(groups, StringComparer.OrdinalIgnoreCase);
        var roleSet = new HashSet<string>(appRoles, StringComparer.Ordinal);
        var matched = false;
        var roles = AppRole.None;
        var all = false;
        var sites = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var mapping in mappings)
        {
            var hit = (mapping.Group is not null && groupSet.Contains(mapping.Group))
                || (mapping.AppRole is not null && roleSet.Contains(mapping.AppRole));
            if (!hit)
            {
                continue;
            }
            matched = true;
            roles |= mapping.Roles;
            all |= mapping.AllSites;
            foreach (var code in mapping.SiteCodes)
            {
                sites.Add(code);
            }
        }
        return new EntraRoleGrant(matched, roles, all, sites);
    }

    public static IEnumerable<string> Groups(ClaimsPrincipal principal) =>
        principal.FindAll("groups").Select(c => c.Value);

    public static IEnumerable<string> AppRoles(ClaimsPrincipal principal) =>
        principal.FindAll("roles").Concat(principal.FindAll(ClaimTypes.Role)).Select(c => c.Value);

    /// <summary>
    /// True when the token left the groups out because the user is in too many ("groups overage"):
    /// then the mapping is not applied and the user keeps the roles of the last sign-in.
    /// </summary>
    public static bool GroupsOverage(ClaimsPrincipal principal) =>
        principal.HasClaim(c => c.Type == "hasgroups")
        || principal.FindAll("_claim_names").Any(c => c.Value.Contains("groups", StringComparison.OrdinalIgnoreCase));
}

/// <summary>
/// Entra mode, internal users: runs once per sign-in (OpenID Connect token validated). Finds or
/// creates the AppUser, applies the group mapping to roles and sites, and audits the sign-in.
/// </summary>
public sealed class InternalSignInHandler
{
    private readonly IAppDbContext _db;
    private readonly EntraUserResolver _resolver;
    private readonly AuditService _audit;
    private readonly IConfiguration _configuration;
    private readonly IClock _clock;
    private readonly ILogger<InternalSignInHandler> _logger;

    public InternalSignInHandler(IAppDbContext db, EntraUserResolver resolver, AuditService audit, IConfiguration configuration, IClock clock, ILogger<InternalSignInHandler> logger)
    {
        _db = db;
        _resolver = resolver;
        _audit = audit;
        _configuration = configuration;
        _clock = clock;
        _logger = logger;
    }

    public async Task SignedInAsync(ClaimsPrincipal principal, CancellationToken ct)
    {
        var user = await _resolver.FindOrCreateAsync(principal);
        var who = principal.FindFirst("name")?.Value ?? EntraUserResolver.Email(principal);
        if (user is null)
        {
            await _audit.SignInFailedAsync(null, who, "Microsoft Entra", "no DAFA Quality user for this account.", ct);
            return;
        }
        var tracked = await _db.Users.FirstAsync(u => u.Id == user.Id, ct);
        if (!tracked.IsActive)
        {
            await _audit.SignInFailedAsync(tracked.Id, tracked.Name, "Microsoft Entra", "the user is deactivated.", ct);
            return;
        }
        await ApplyMappingAsync(tracked, principal, ct);
        tracked.LastSignInAt = _clock.UtcNow;
        var roles = AccessProfileLoader.EffectiveRoles(tracked);
        await _audit.SignedInAsync(tracked, roles == AppRole.None ? "Microsoft Entra, no roles yet" : "Microsoft Entra", ct);
    }

    /// <summary>Sets roles and sites from the group mapping (when one is configured). Saved by the caller.</summary>
    public async Task ApplyMappingAsync(AppUser user, ClaimsPrincipal principal, CancellationToken ct)
    {
        var mappings = EntraRoleMappings.Read(_configuration);
        if (mappings.Count == 0)
        {
            return;
        }
        if (EntraRoleMappings.GroupsOverage(principal))
        {
            _logger.LogWarning("Entra sign-in of {User}: the token has no group list (too many groups); roles were not changed. Map app roles or assign the groups to the application.", user.Id);
            return;
        }
        var grant = EntraRoleMappings.Resolve(mappings, EntraRoleMappings.Groups(principal), EntraRoleMappings.AppRoles(principal));
        var bootstrap = _resolver.IsBootstrapAdmin(principal) ? AppRole.Admin : AppRole.None;
        var current = await _db.UserSites.Where(s => s.UserId == user.Id).ToListAsync(ct);
        List<Guid> wanted;
        AppRole roles;
        if (grant.Matched)
        {
            roles = grant.Roles | bootstrap;
            var sites = await _db.Sites.AsNoTracking().ToListAsync(ct);
            wanted = sites.Where(s => grant.AllSites || grant.SiteCodes.Contains(s.Code, StringComparer.OrdinalIgnoreCase)).Select(s => s.Id).ToList();
        }
        else if (user.RolesFromDirectory)
        {
            // Was managed by the directory and no longer is in any mapped group: nothing is left.
            roles = bootstrap;
            wanted = new List<Guid>();
        }
        else
        {
            // Not in a mapped group: roles stay as admins set them in the app.
            return;
        }
        var before = $"{string.Join("+", user.Roles.ToNames())} at {current.Count} site(s)";
        var changed = roles != user.Roles || !wanted.ToHashSet().SetEquals(current.Select(s => s.SiteId)) || user.RolesFromDirectory != grant.Matched;
        user.Roles = roles;
        user.RolesFromDirectory = grant.Matched;
        foreach (var row in current.Where(r => !wanted.Contains(r.SiteId)))
        {
            _db.UserSites.Remove(row);
        }
        foreach (var siteId in wanted.Where(id => current.All(r => r.SiteId != id)))
        {
            _db.UserSites.Add(new UserSite { Id = Guid.NewGuid(), UserId = user.Id, SiteId = siteId });
        }
        if (changed)
        {
            var after = roles == AppRole.None ? "no roles" : $"{string.Join("+", roles.ToNames())} at {wanted.Count} site(s)";
            _audit.RecordAs(user.Id, user.Name, "User", user.Id, "Roles from directory", $"{user.Name}: {before} → {after} (Entra groups at sign-in).");
        }
    }

    public Task FailedAsync(string? reason, CancellationToken ct) =>
        _audit.SignInFailedAsync(null, null, "Microsoft Entra", Short(reason), ct);

    public static string Short(string? reason)
    {
        var text = string.IsNullOrWhiteSpace(reason) ? "the sign-in did not complete." : reason.Trim();
        return text.Length > 300 ? text.Substring(0, 300) : text;
    }
}

/// <summary>
/// Entra mode, supplier users (Microsoft Entra External ID): runs once per sign-in. A first sign-in
/// needs the invitation (token kept in the sign-in state) and the verified e-mail it was sent to;
/// later sign-ins find the user by the bound external subject. Returns the app's own principal
/// (user id + subject) or null when the sign-in is refused. Every outcome is audited.
/// </summary>
public sealed class SupplierSignInHandler
{
    public const string InviteItem = "dafa.invite";
    public const string Method = "Entra External ID";

    private readonly SupplierAccountService _accounts;
    private readonly AuditService _audit;
    private readonly IAppDbContext _db;
    private readonly IClock _clock;

    public SupplierSignInHandler(SupplierAccountService accounts, AuditService audit, IAppDbContext db, IClock clock)
    {
        _accounts = accounts;
        _audit = audit;
        _db = db;
        _clock = clock;
    }

    /// <summary>The external subject as stored on the user: "ciam:" + the object id (or sub).</summary>
    public static string? Subject(ClaimsPrincipal principal)
    {
        var id = principal.FindFirst("oid")?.Value ?? principal.FindFirst(EntraUserResolver.ObjectIdClaim)?.Value ?? principal.FindFirst("sub")?.Value
            ?? principal.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        return string.IsNullOrWhiteSpace(id) ? null : "ciam:" + id.Trim();
    }

    public async Task<ClaimsPrincipal?> CompleteAsync(ClaimsPrincipal external, string? inviteToken, CancellationToken ct)
    {
        var subject = Subject(external);
        var email = external.FindFirst("email")?.Value ?? external.FindFirst(ClaimTypes.Email)?.Value;
        if (subject is null)
        {
            await _audit.SignInFailedAsync(null, email, Method, "the sign-in has no subject.", ct);
            return null;
        }
        AppUser? user = await _accounts.FindBoundAsync(subject, ct);
        if (user is null && !string.IsNullOrEmpty(inviteToken))
        {
            user = await _accounts.AcceptAsync(inviteToken, email, subject, ct);
            if (user is not null)
            {
                _audit.RecordAs(user.Id, user.Name, "User", user.Id, "Invitation accepted", $"{user.Name} accepted the invitation and set up the sign-in.");
            }
        }
        if (user is null)
        {
            await _audit.SignInFailedAsync(null, email, Method, string.IsNullOrEmpty(inviteToken) ? "no invited supplier user for this account." : "the invitation is not valid for this account.", ct);
            return null;
        }
        if (!user.IsActive)
        {
            await _audit.SignInFailedAsync(user.Id, user.Name, Method, "the user is deactivated.", ct);
            return null;
        }
        var tracked = await _db.Users.FirstAsync(u => u.Id == user.Id, ct);
        tracked.LastSignInAt = _clock.UtcNow;
        await _audit.SignedInAsync(tracked, Method, ct);
        var identity = new ClaimsIdentity(new[]
        {
            new Claim(AppClaims.SupplierUserId, tracked.Id.ToString()),
            new Claim(AppClaims.SupplierSubject, subject),
            new Claim(ClaimTypes.Name, tracked.Name)
        }, SupplierAuthExtensions.Scheme, ClaimTypes.Name, ClaimTypes.Role);
        return new ClaimsPrincipal(identity);
    }

    public Task FailedAsync(string? reason, CancellationToken ct) =>
        _audit.SignInFailedAsync(null, null, Method, InternalSignInHandler.Short(reason), ct);
}
