using System.Text.RegularExpressions;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Users;

/// <summary>
/// Settings › Users (admins only): internal users (roles and sites) and supplier users (invited by
/// e-mail, bound to one supplier). Every change is audited. An admin cannot take away their own
/// admin role or deactivate themself, and the last active admin cannot lose the role.
/// Internal users whose roles come from Entra groups (<see cref="AppUser.RolesFromDirectory"/>)
/// are changed in the directory, not here.
/// </summary>
public sealed class UserAdminService
{
    public static readonly AppRole InternalRoles = AppRole.Inspector | AppRole.ProductionUser | AppRole.QcManager | AppRole.Admin | AppRole.Management;

    private static readonly Regex EmailPattern = new(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.CultureInvariant);

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly SupplierAccountService _accounts;
    private readonly IClock _clock;

    public UserAdminService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, SupplierAccountService accounts, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _accounts = accounts;
        _clock = clock;
    }

    private async Task<AccessProfile> AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can manage users.");
        return profile;
    }

    public async Task<List<AdminUserDto>> ListAsync(CancellationToken ct)
    {
        await AdminAsync(ct);
        var users = await _db.Users.AsNoTracking().ToListAsync(ct);
        return await ToDtosAsync(users, ct);
    }

    public async Task<AdminUserDto> GetAsync(Guid id, CancellationToken ct)
    {
        await AdminAsync(ct);
        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id, ct) ?? throw new NotFoundException("The user was not found.");
        return (await ToDtosAsync(new List<AppUser> { user }, ct)).Single();
    }

    /// <summary>An internal user created ahead of their first Entra sign-in (linked by e-mail then).</summary>
    public async Task<AdminUserDto> CreateInternalAsync(CreateInternalUserInput input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var v = new Validator();
        var name = (input.Name ?? "").Trim();
        var email = NormalizeEmail(input.Email);
        v.RequireText(name, "name", "Name", 200);
        v.Require(EmailPattern.IsMatch(email) && email.Length <= 320, "email", "Enter a valid e-mail address.");
        var roles = ParseInternalRoles(input.Roles, v);
        var siteIds = await ValidSitesAsync(input.SiteIds, v, ct);
        var language = ParseLanguage(input.Language, v);
        v.Require((input.JobTitle ?? "").Length <= 200, "jobTitle", "Job title can be at most 200 characters.");
        v.ThrowIfInvalid();
        await RequireUnusedEmailAsync(email, null, ct);

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Name = name,
            Email = email,
            Initials = AccessProfileLoader.MakeInitials(name),
            JobTitle = string.IsNullOrWhiteSpace(input.JobTitle) ? null : input.JobTitle.Trim(),
            Roles = roles,
            Language = language,
            IsActive = true,
            IsExternal = false,
            CreatedAt = _clock.UtcNow
        };
        _db.Users.Add(user);
        foreach (var siteId in siteIds)
        {
            _db.UserSites.Add(new UserSite { Id = Guid.NewGuid(), UserId = user.Id, SiteId = siteId });
        }
        _audit.Record("User", user.Id, "Created", $"Internal user {name} ({email}) created with roles {RoleText(roles)} and sites {await SiteText(siteIds, ct)}.");
        await _db.SaveChangesAsync(ct);
        return await GetAsync(user.Id, ct);
    }

    /// <summary>Creates a supplier user and sends the invitation e-mail.</summary>
    public async Task<AdminUserDto> InviteSupplierUserAsync(InviteSupplierUserInput input, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var v = new Validator();
        var name = (input.Name ?? "").Trim();
        var email = NormalizeEmail(input.Email);
        v.RequireText(name, "name", "Name", 200);
        v.Require(EmailPattern.IsMatch(email) && email.Length <= 320, "email", "Enter a valid e-mail address.");
        var language = ParseLanguage(input.Language, v);
        Supplier? supplier = null;
        if (input.SupplierId is Guid supplierId)
        {
            supplier = await _db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == supplierId, ct);
        }
        v.Require(supplier is not null, "supplierId", "Choose the supplier.");
        v.Require(supplier is null || supplier.IsActive, "supplierId", "The supplier is not active.");
        v.ThrowIfInvalid();
        await RequireUnusedEmailAsync(email, null, ct);

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            Name = name,
            Email = email,
            Initials = AccessProfileLoader.MakeInitials(name),
            Roles = AppRole.Supplier,
            Language = language,
            IsActive = true,
            IsExternal = true,
            SupplierId = supplier!.Id,
            CreatedAt = _clock.UtcNow
        };
        _db.Users.Add(user);
        var expires = await _accounts.InviteAsync(user, profile.UserId, profile.Name, ct);
        _audit.Record("User", user.Id, "Invited", $"Supplier user {name} ({email}) of {supplier.Name} invited; the invitation expires {expires:yyyy-MM-dd HH:mm} UTC.");
        await _db.SaveChangesAsync(ct);
        return await GetAsync(user.Id, ct);
    }

    /// <summary>A new invitation for a supplier user (the earlier links stop working).</summary>
    public async Task<AdminUserDto> ResendInvitationAsync(Guid id, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct) ?? throw new NotFoundException("The user was not found.");
        if (!user.IsExternal)
        {
            throw new ConflictException("Internal users sign in with their DAFA account and get no invitation.");
        }
        if (!user.IsActive)
        {
            throw new ConflictException("Reactivate the user before sending a new invitation.");
        }
        var expires = await _accounts.InviteAsync(user, profile.UserId, profile.Name, ct);
        _audit.Record("User", user.Id, "Invited", $"New invitation sent to {user.Name} ({user.Email}); earlier links no longer work. It expires {expires:yyyy-MM-dd HH:mm} UTC.");
        await _db.SaveChangesAsync(ct);
        return await GetAsync(user.Id, ct);
    }

    public async Task<AdminUserDto> UpdateAsync(Guid id, UpdateUserInput input, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct) ?? throw new NotFoundException("The user was not found.");
        RequireNotAnonymised(user);
        var v = new Validator();
        var changes = new List<string>();

        if (input.Name is not null)
        {
            var name = input.Name.Trim();
            v.RequireText(name, "name", "Name", 200);
            if (name.Length > 0 && name != user.Name)
            {
                changes.Add($"name {user.Name} → {name}");
                user.Name = name;
                user.Initials = AccessProfileLoader.MakeInitials(name);
            }
        }
        if (input.JobTitle is not null)
        {
            v.Require(input.JobTitle.Length <= 200, "jobTitle", "Job title can be at most 200 characters.");
            var title = string.IsNullOrWhiteSpace(input.JobTitle) ? null : input.JobTitle.Trim();
            if (title != user.JobTitle)
            {
                changes.Add("job title");
                user.JobTitle = title;
            }
        }
        if (input.Language is not null)
        {
            var language = ParseLanguage(input.Language, v);
            if (language != user.Language)
            {
                changes.Add($"language {LanguageCodes.ToCode(user.Language)} → {LanguageCodes.ToCode(language)}");
                user.Language = language;
            }
        }

        if (user.IsExternal)
        {
            v.Require(input.Roles is null || AppRoleExtensions.FromNames(input.Roles) is AppRole.None or AppRole.Supplier, "roles", "Supplier users have the Supplier role only.");
            v.Require(input.SiteIds is null || input.SiteIds.Count == 0, "siteIds", "Supplier users do not work at a site.");
            if (input.SupplierId is Guid supplierId && supplierId != user.SupplierId)
            {
                var supplier = await _db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == supplierId, ct);
                v.Require(supplier is not null, "supplierId", "The supplier was not found.");
                if (supplier is not null)
                {
                    changes.Add($"supplier → {supplier.Name}");
                    user.SupplierId = supplier.Id;
                }
            }
            v.ThrowIfInvalid();
        }
        else
        {
            v.Require(input.SupplierId is null, "supplierId", "Internal users do not belong to a supplier.");
            AppRole? roles = input.Roles is null ? null : ParseInternalRoles(input.Roles, v);
            List<Guid>? siteIds = input.SiteIds is null ? null : await ValidSitesAsync(input.SiteIds, v, ct);
            v.ThrowIfInvalid();
            var currentSites = await _db.UserSites.Where(s => s.UserId == user.Id).ToListAsync(ct);
            var rolesChange = roles is not null && roles.Value != user.Roles;
            var sitesChange = siteIds is not null && !siteIds.ToHashSet().SetEquals(currentSites.Select(s => s.SiteId));
            if ((rolesChange || sitesChange) && user.RolesFromDirectory)
            {
                throw new ConflictException("The roles and sites of this user come from their Entra groups. Change the group membership in Entra; it applies at the next sign-in.");
            }
            if (rolesChange)
            {
                var losesAdmin = user.Roles.Has(AppRole.Admin) && !roles!.Value.Has(AppRole.Admin);
                if (losesAdmin && user.Id == profile.UserId)
                {
                    throw new ConflictException("You cannot remove your own administrator role. Ask another administrator.");
                }
                if (losesAdmin && user.IsActive)
                {
                    await RequireAnotherAdminAsync(user.Id, ct);
                }
                changes.Add($"roles {RoleText(user.Roles)} → {RoleText(roles!.Value)}");
                user.Roles = roles!.Value;
            }
            if (sitesChange)
            {
                changes.Add($"sites {await SiteText(currentSites.Select(s => s.SiteId), ct)} → {await SiteText(siteIds!, ct)}");
                foreach (var row in currentSites.Where(s => !siteIds!.Contains(s.SiteId)))
                {
                    _db.UserSites.Remove(row);
                }
                foreach (var siteId in siteIds!.Where(s => currentSites.All(c => c.SiteId != s)))
                {
                    _db.UserSites.Add(new UserSite { Id = Guid.NewGuid(), UserId = user.Id, SiteId = siteId });
                }
            }
        }
        v.ThrowIfInvalid();

        if (changes.Count > 0)
        {
            _audit.Record("User", user.Id, "Changed", $"User {user.Name}: {string.Join(", ", changes)}.");
            await _db.SaveChangesAsync(ct);
        }
        return await GetAsync(user.Id, ct);
    }

    public async Task<AdminUserDto> SetActiveAsync(Guid id, bool active, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id, ct) ?? throw new NotFoundException("The user was not found.");
        if (user.IsActive == active)
        {
            return await GetAsync(user.Id, ct);
        }
        RequireNotAnonymised(user);
        if (!active)
        {
            if (user.Id == profile.UserId)
            {
                throw new ConflictException("You cannot deactivate yourself. Ask another administrator.");
            }
            if (!user.IsExternal && user.Roles.Has(AppRole.Admin))
            {
                await RequireAnotherAdminAsync(user.Id, ct);
            }
            await _accounts.RevokeOpenAsync(user.Id, ct);
        }
        user.IsActive = active;
        _audit.Record("User", user.Id, active ? "Reactivated" : "Deactivated",
            active ? $"User {user.Name} ({user.Email}) reactivated." : $"User {user.Name} ({user.Email}) deactivated; they can no longer sign in.");
        await _db.SaveChangesAsync(ct);
        return await GetAsync(user.Id, ct);
    }

    // ----- Personal data -----

    public const string FormerUserPrefix = "Former user ";

    /// <summary>
    /// Anonymises a deactivated user at an admin's request (GDPR): the name and e-mail are replaced
    /// by "Former user N" in the user record, in the audit log, in notifications and e-mails of
    /// other users and on the user's signatures; the user's own notifications, e-mails and
    /// invitations are removed. Inspections, defects, CAPAs and the audit trail stay and now show
    /// the pseudonym. Cannot be undone; an anonymised user cannot be reactivated or changed.
    /// </summary>
    public async Task<AdminUserDto> AnonymiseAsync(Guid id, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id, ct) ?? throw new NotFoundException("The user was not found.");
        if (user.AnonymisedAt is not null)
        {
            return await GetAsync(id, ct);
        }
        if (user.Id == profile.UserId)
        {
            throw new ConflictException("You cannot anonymise yourself.");
        }
        if (user.IsActive)
        {
            throw new ConflictException("Deactivate the user before you anonymise them.");
        }
        var oldName = user.Name.Trim();
        var oldEmail = user.Email.Trim();
        await _db.InTransactionAsync(async () =>
        {
            _db.DiscardChanges();
            var row = await _db.Users.FirstAsync(u => u.Id == id, ct);
            var key = "FormerUser";
            var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, ct);
            if (seq is null)
            {
                seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
                _db.Sequences.Add(seq);
            }
            seq.Last++;
            seq.Version = Guid.NewGuid();
            var pseudonym = FormerUserPrefix + seq.Last;
            row.Name = pseudonym;
            row.Email = "";
            row.Initials = "FU";
            row.JobTitle = null;
            row.ExternalId = null;
            row.AnonymisedAt = _clock.UtcNow;
            _db.Invitations.RemoveRange(await _db.Invitations.Where(x => x.UserId == id).ToListAsync(ct));
            _db.Notifications.RemoveRange(await _db.Notifications.Where(n => n.UserId == id).ToListAsync(ct));
            if (oldEmail.Length > 0)
            {
                var lower = oldEmail.ToLowerInvariant();
                _db.Outbox.RemoveRange(await _db.Outbox.Where(m => m.To.ToLower() == lower).ToListAsync(ct));
            }
            foreach (var signature in await _db.Signatures.Where(x => x.UserId == id).ToListAsync(ct))
            {
                signature.Name = pseudonym;
            }
            // No before/after on this event: it would keep the old name.
            _audit.Record("User", id, "Anonymised",
                $"{pseudonym}: name, e-mail and job title removed at an administrator's request. Their inspections, defects, CAPAs and the audit trail are kept under this name.",
                Array.Empty<AuditChange>());
            await _db.SaveChangesAsync(ct);
            _db.DiscardChanges();
            await PersonalData.ScrubAsync(_db, id, oldName, oldEmail, pseudonym, ct);
        }, ct);
        return await GetAsync(id, ct);
    }

    private static void RequireNotAnonymised(AppUser user)
    {
        if (user.AnonymisedAt is not null)
        {
            throw new ConflictException("This user was anonymised and can no longer be changed or reactivated.");
        }
    }

    // ----- Helpers -----

    private async Task RequireAnotherAdminAsync(Guid exceptUserId, CancellationToken ct)
    {
        var admins = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal && u.Id != exceptUserId).Select(u => u.Roles).ToListAsync(ct);
        if (!admins.Any(r => r.Has(AppRole.Admin)))
        {
            throw new ConflictException("This is the last active administrator. Make someone else an administrator first.");
        }
    }

    private async Task RequireUnusedEmailAsync(string email, Guid? exceptId, CancellationToken ct)
    {
        var lower = email.ToLowerInvariant();
        if (await _db.Users.AnyAsync(u => u.Email.ToLower() == lower && u.Id != exceptId, ct))
        {
            throw new ConflictException("A user with this e-mail address already exists.");
        }
    }

    private static string NormalizeEmail(string? email) => (email ?? "").Trim().ToLowerInvariant();

    private static AppRole ParseInternalRoles(IEnumerable<string>? names, Validator v)
    {
        var list = (names ?? Enumerable.Empty<string>()).Select(n => (n ?? "").Trim()).Where(n => n.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        var roles = AppRoleExtensions.FromNames(list);
        v.Require(list.Count == roles.ToNames().Count, "roles", "Unknown role.");
        v.Require((roles & ~InternalRoles) == AppRole.None, "roles", "Internal users cannot have the Supplier role.");
        return roles & InternalRoles;
    }

    private async Task<List<Guid>> ValidSitesAsync(IEnumerable<Guid>? ids, Validator v, CancellationToken ct)
    {
        var list = (ids ?? Enumerable.Empty<Guid>()).Distinct().ToList();
        if (list.Count == 0)
        {
            return list;
        }
        var known = await _db.Sites.AsNoTracking().Where(s => list.Contains(s.Id)).Select(s => s.Id).ToListAsync(ct);
        v.Require(known.Count == list.Count, "siteIds", "Unknown site.");
        return known;
    }

    private static Language ParseLanguage(string? code, Validator v)
    {
        if (string.IsNullOrWhiteSpace(code))
        {
            return Language.En;
        }
        if (Enum.TryParse<Language>(code.Trim(), true, out var language) && Enum.IsDefined(language))
        {
            return language;
        }
        v.Add("language", "Language must be one of en, da, pl, it.");
        return Language.En;
    }

    private static string RoleText(AppRole roles)
    {
        var names = roles.ToNames();
        return names.Count == 0 ? "none" : string.Join("+", names);
    }

    private async Task<string> SiteText(IEnumerable<Guid> ids, CancellationToken ct)
    {
        var list = ids.ToList();
        if (list.Count == 0)
        {
            return "none";
        }
        var codes = await _db.Sites.AsNoTracking().Where(s => list.Contains(s.Id)).OrderBy(s => s.SortOrder).Select(s => s.Code).ToListAsync(ct);
        return string.Join("+", codes);
    }

    private async Task<List<AdminUserDto>> ToDtosAsync(List<AppUser> users, CancellationToken ct)
    {
        var ids = users.Select(u => u.Id).ToList();
        var sites = await _db.UserSites.AsNoTracking().Where(s => ids.Contains(s.UserId)).ToListAsync(ct);
        var supplierIds = users.Where(u => u.SupplierId.HasValue).Select(u => u.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var externalIds = users.Where(u => u.IsExternal).Select(u => u.Id).ToList();
        var invitations = await _db.Invitations.AsNoTracking().Where(x => externalIds.Contains(x.UserId)).ToListAsync(ct);
        var now = _clock.UtcNow;
        return users
            .OrderBy(u => u.IsExternal)
            .ThenBy(u => u.Name, StringComparer.OrdinalIgnoreCase)
            .Select(u =>
            {
                var latest = invitations.Where(x => x.UserId == u.Id).OrderByDescending(x => x.CreatedAt).FirstOrDefault();
                var state = !u.IsExternal ? "None"
                    : u.InvitationAcceptedAt is not null ? "Accepted"
                    : latest is null ? "None"
                    : latest.UsedAt is null && latest.RevokedAt is null && latest.ExpiresAt > now ? "Pending"
                    : "Expired";
                return new AdminUserDto
                {
                    Id = u.Id,
                    Name = u.Name,
                    Email = u.Email,
                    Initials = u.Initials,
                    JobTitle = u.JobTitle,
                    Roles = AccessProfileLoader.EffectiveRoles(u).ToNames(),
                    SiteIds = u.IsExternal ? new List<Guid>() : sites.Where(s => s.UserId == u.Id).Select(s => s.SiteId).ToList(),
                    IsActive = u.IsActive,
                    IsExternal = u.IsExternal,
                    SupplierId = u.SupplierId,
                    SupplierName = u.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
                    Language = LanguageCodes.ToCode(u.Language),
                    LastSignInAt = u.LastSignInAt,
                    CreatedAt = u.CreatedAt,
                    RolesFromDirectory = u.RolesFromDirectory,
                    Invitation = state,
                    InvitedAt = u.InvitedAt,
                    InvitationExpiresAt = latest?.ExpiresAt,
                    Anonymised = u.AnonymisedAt is not null,
                    AnonymisedAt = u.AnonymisedAt
                };
            })
            .ToList();
    }
}
