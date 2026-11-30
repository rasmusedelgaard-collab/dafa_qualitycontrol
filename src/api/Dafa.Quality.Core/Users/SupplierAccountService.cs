using System.Security.Cryptography;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Notifications;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Users;

/// <summary>Invitation tokens: 32 random bytes, base64url in the link, only the SHA-256 hash stored.</summary>
public static class InvitationTokens
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromDays(7);

    public static string NewToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(32);
        return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    public static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    /// <summary>The shape of a token (43 base64url characters); anything else is refused without a database look-up.</summary>
    public static bool LooksValid(string? token) =>
        token is { Length: 43 } && token.All(c => c is >= 'A' and <= 'Z' or >= 'a' and <= 'z' or >= '0' and <= '9' or '-' or '_');

    /// <summary>Constant-time comparison of two hashes.</summary>
    public static bool SameHash(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(a), Encoding.ASCII.GetBytes(b));
}

/// <summary>
/// Supplier accounts (R3): invitations and their acceptance. A supplier user is created by an admin
/// (Settings › Users); the invitation e-mail carries a single-use token that expires after
/// <see cref="InvitationTokens.Lifetime"/>. Accepting it binds the user's external sign-in (Entra
/// External ID, where the user sets the password) or, in Dev mode, signs the user in directly.
/// Every refusal looks the same to the caller: an unknown, used, revoked or expired token, an
/// inactive user and a wrong e-mail all give null.
/// </summary>
public sealed class SupplierAccountService
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly SupplierNotifier _notifier;

    public SupplierAccountService(IAppDbContext db, IClock clock, SupplierNotifier notifier)
    {
        _db = db;
        _clock = clock;
        _notifier = notifier;
    }

    /// <summary>
    /// Revokes the user's open invitations, creates a new one and queues the e-mail. Saved by the
    /// caller. Returns the expiry time.
    /// </summary>
    public async Task<DateTime> InviteAsync(AppUser user, Guid? inviterId, string inviterName, CancellationToken ct)
    {
        var now = _clock.UtcNow;
        await RevokeOpenAsync(user.Id, ct);
        var token = InvitationTokens.NewToken();
        var expires = now + InvitationTokens.Lifetime;
        _db.Invitations.Add(new UserInvitation
        {
            Id = Guid.NewGuid(),
            UserId = user.Id,
            TokenHash = InvitationTokens.Hash(token),
            CreatedAt = now,
            ExpiresAt = expires,
            CreatedById = inviterId
        });
        user.InvitedAt = now;
        var supplierName = await SupplierNameAsync(user, ct);
        _db.Outbox.Add(_notifier.InvitationEmail(user, supplierName, inviterName, token, expires, now));
        return expires;
    }

    /// <summary>Marks every open invitation of the user as revoked (deactivation, new invitation). Saved by the caller.</summary>
    public async Task RevokeOpenAsync(Guid userId, CancellationToken ct)
    {
        var now = _clock.UtcNow;
        var open = await _db.Invitations.Where(x => x.UserId == userId && x.UsedAt == null && x.RevokedAt == null).ToListAsync(ct);
        foreach (var invitation in open)
        {
            invitation.RevokedAt = now;
        }
    }

    /// <summary>The open invitation and its user for a token, or null when it cannot be used.</summary>
    public async Task<(UserInvitation Invitation, AppUser User)?> FindValidAsync(string? token, CancellationToken ct)
    {
        if (!InvitationTokens.LooksValid(token))
        {
            return null;
        }
        var hash = InvitationTokens.Hash(token!);
        var invitation = await _db.Invitations.FirstOrDefaultAsync(x => x.TokenHash == hash, ct);
        if (invitation is null || !InvitationTokens.SameHash(invitation.TokenHash, hash))
        {
            return null;
        }
        if (invitation.UsedAt is not null || invitation.RevokedAt is not null || invitation.ExpiresAt <= _clock.UtcNow)
        {
            return null;
        }
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == invitation.UserId, ct);
        if (user is null || !user.IsActive || !user.IsExternal || user.SupplierId is null)
        {
            return null;
        }
        return (invitation, user);
    }

    /// <summary>
    /// Uses the invitation: marks it used, records the acceptance and, for an external sign-in, binds
    /// its subject to the user (the verified e-mail of that sign-in must be the invited address).
    /// Saves. Returns the user, or null when the invitation cannot be used.
    /// </summary>
    public async Task<AppUser?> AcceptAsync(string? token, string? verifiedEmail, string? externalSubject, CancellationToken ct)
    {
        var found = await FindValidAsync(token, ct);
        if (found is null)
        {
            return null;
        }
        var (invitation, user) = found.Value;
        if (externalSubject is not null)
        {
            if (string.IsNullOrWhiteSpace(verifiedEmail) || !string.Equals(verifiedEmail.Trim(), user.Email.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }
            if (!string.IsNullOrEmpty(user.ExternalId) && user.ExternalId != externalSubject)
            {
                // Already bound to another external account; an admin must reset it first.
                return null;
            }
            if (await _db.Users.AnyAsync(u => u.ExternalId == externalSubject && u.Id != user.Id, ct))
            {
                return null;
            }
            user.ExternalId = externalSubject;
        }
        var now = _clock.UtcNow;
        invitation.UsedAt = now;
        user.InvitationAcceptedAt = now;
        user.LastSignInAt = now;
        await _db.SaveChangesAsync(ct);
        return user;
    }

    public async Task<string> SupplierNameAsync(AppUser user, CancellationToken ct) =>
        user.SupplierId is Guid sid
            ? await _db.Suppliers.AsNoTracking().Where(s => s.Id == sid).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? ""
            : "";

    /// <summary>The supplier user bound to an external sign-in subject, or null.</summary>
    public Task<AppUser?> FindBoundAsync(string externalSubject, CancellationToken ct) =>
        _db.Users.FirstOrDefaultAsync(u => u.ExternalId == externalSubject && u.IsExternal, ct);
}
