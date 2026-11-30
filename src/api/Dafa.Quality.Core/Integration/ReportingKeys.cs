using System.Security.Cryptography;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Integration;

/// <summary>
/// Release 4 (P11): Settings › Reporting API (administrators, English). Keys for the read-only
/// reporting API: a name, the sites the key may read (or every site) and an expiry (default one
/// year). The key is shown once when it is made; only its SHA-256 hash is stored. A key is revoked,
/// never edited; making, revoking and deleting are audited.
/// </summary>
public sealed class ReportingKeyService
{
    public const int MaxKeys = 50;
    public const int MaxDays = 730;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;

    public ReportingKeyService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
    }

    private async Task<AccessProfile> AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators manage reporting API keys.");
        return profile;
    }

    public async Task<ReportingOverviewDto> OverviewAsync(CancellationToken ct)
    {
        await AdminAsync(ct);
        return new ReportingOverviewDto
        {
            BasePath = ReportingDatasets.BasePath,
            DefaultPageSize = ReportingDatasets.DefaultPageSize,
            MaxPageSize = ReportingDatasets.MaxPageSize,
            Datasets = ReportingDatasets.All.Select(d => d.ToDto()).ToList(),
            Keys = await ListAsync(ct)
        };
    }

    private async Task<List<ReportingKeyDto>> ListAsync(CancellationToken ct)
    {
        var keys = await _db.ReportingApiKeys.AsNoTracking().OrderByDescending(k => k.CreatedAt).ToListAsync(ct);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var userIds = keys.Select(k => k.CreatedById).Distinct().ToList();
        var users = await _db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        return keys.Select(k => ToDto(k, sites, users, _clock.UtcNow)).ToList();
    }

    public static ReportingKeyDto ToDto(ReportingApiKey k, IReadOnlyDictionary<Guid, string> sites, IReadOnlyDictionary<Guid, string> users, DateTime now)
    {
        var ids = ParseSites(k.SiteIds);
        return new ReportingKeyDto
        {
            Id = k.Id,
            Name = k.Name,
            Prefix = k.Prefix,
            SiteIds = ids,
            SiteCodes = ids.Select(id => sites.GetValueOrDefault(id) ?? "?").OrderBy(c => c, StringComparer.Ordinal).ToList(),
            CreatedAt = k.CreatedAt,
            CreatedByName = users.GetValueOrDefault(k.CreatedById) ?? "",
            ExpiresAt = k.ExpiresAt,
            RevokedAt = k.RevokedAt,
            LastUsedAt = k.LastUsedAt,
            Status = StatusOf(k, now)
        };
    }

    public static string StatusOf(ReportingApiKey k, DateTime now) =>
        k.RevokedAt is not null ? "Revoked" : k.ExpiresAt is DateTime e && e <= now ? "Expired" : "Active";

    public static List<Guid> ParseSites(string? value) =>
        (value ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).Select(x => Guid.TryParse(x, out var g) ? g : Guid.Empty).Where(g => g != Guid.Empty).ToList();

    public async Task<ReportingKeyCreatedDto> CreateAsync(ReportingKeyInput input, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var v = new Validator();
        v.RequireText(input.Name, "name", "Name", 100);
        v.Require(input.ExpiresInDays is null or (>= 1 and <= MaxDays), "expiresInDays", $"A key is valid for 1 to {MaxDays} days.");
        var siteIds = (input.SiteIds ?? new List<Guid>()).Distinct().ToList();
        var known = await _db.Sites.AsNoTracking().Where(s => siteIds.Contains(s.Id)).Select(s => s.Id).ToListAsync(ct);
        v.Require(known.Count == siteIds.Count, "siteIds", "Choose sites from the list.");
        var name = (input.Name ?? "").Trim();
        if (name.Length > 0)
        {
            v.Require(!await _db.ReportingApiKeys.AnyAsync(k => k.Name == name && k.RevokedAt == null, ct), "name", "Another active key has this name.");
        }
        v.Require(await _db.ReportingApiKeys.CountAsync(k => k.RevokedAt == null, ct) < MaxKeys, "name", $"At most {MaxKeys} active keys; revoke one first.");
        v.ThrowIfInvalid();

        var now = _clock.UtcNow;
        var (prefix, secret) = NewKey();
        var key = new ReportingApiKey
        {
            Id = Guid.NewGuid(),
            Name = name,
            Prefix = prefix,
            KeyHash = Hash(secret),
            SiteIds = siteIds.Count == 0 ? null : "|" + string.Join("|", siteIds) + "|",
            CreatedAt = now,
            CreatedById = profile.UserId,
            ExpiresAt = input.ExpiresInDays is int days ? now.AddDays(days) : null
        };
        _db.ReportingApiKeys.Add(key);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var scope = siteIds.Count == 0 ? "every site" : string.Join(", ", siteIds.Select(id => sites.GetValueOrDefault(id) ?? "?"));
        _audit.Record("ReportingApiKey", key.Id, "Key created",
            $"Reporting API key \"{name}\" ({prefix}) made for {scope}, {(key.ExpiresAt is null ? "without expiry" : $"valid until {key.ExpiresAt:yyyy-MM-dd}")}.",
            Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        return new ReportingKeyCreatedDto
        {
            Key = ToDto(key, sites, new Dictionary<Guid, string> { [profile.UserId] = profile.Name }, now),
            Secret = secret
        };
    }

    public async Task<ReportingKeyDto> RevokeAsync(Guid id, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var key = await _db.ReportingApiKeys.FirstOrDefaultAsync(k => k.Id == id, ct) ?? throw new NotFoundException("The key was not found.");
        if (key.RevokedAt is null)
        {
            key.RevokedAt = _clock.UtcNow;
            key.RevokedById = profile.UserId;
            _audit.Record("ReportingApiKey", key.Id, "Key revoked", $"Reporting API key \"{key.Name}\" ({key.Prefix}) revoked; it no longer reads anything.", Array.Empty<AuditChange>());
            await _db.SaveChangesAsync(ct);
        }
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var users = await _db.Users.AsNoTracking().Where(u => u.Id == key.CreatedById).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        return ToDto(key, sites, users, _clock.UtcNow);
    }

    /// <summary>Removes a revoked or expired key from the list (the audit log keeps its history).</summary>
    public async Task DeleteAsync(Guid id, CancellationToken ct)
    {
        await AdminAsync(ct);
        var key = await _db.ReportingApiKeys.FirstOrDefaultAsync(k => k.Id == id, ct) ?? throw new NotFoundException("The key was not found.");
        if (StatusOf(key, _clock.UtcNow) == "Active")
        {
            throw new ConflictException("Revoke the key before you delete it.");
        }
        _db.ReportingApiKeys.Remove(key);
        _audit.Record("ReportingApiKey", key.Id, "Key deleted", $"Reporting API key \"{key.Name}\" ({key.Prefix}) removed from the list.", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
    }

    // ----- Key format -----

    public const string KeyStart = "dqr_";

    /// <summary>A new key "dqr_xxxxxxxx_&lt;43 characters&gt;" and its public prefix "dqr_xxxxxxxx".</summary>
    public static (string Prefix, string Secret) NewKey()
    {
        const string alphabet = "abcdefghijkmnopqrstuvwxyz23456789";
        var id = new char[8];
        for (var i = 0; i < id.Length; i++)
        {
            id[i] = alphabet[RandomNumberGenerator.GetInt32(alphabet.Length)];
        }
        var prefix = KeyStart + new string(id);
        var random = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return (prefix, prefix + "_" + random);
    }

    /// <summary>The public prefix of a presented key, or null when it does not look like one.</summary>
    public static string? PrefixOf(string? key)
    {
        if (string.IsNullOrEmpty(key) || key.Length > 200 || !key.StartsWith(KeyStart, StringComparison.Ordinal))
        {
            return null;
        }
        var end = key.IndexOf('_', KeyStart.Length);
        return end <= KeyStart.Length ? null : key[..end];
    }

    public static string Hash(string key) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();
}
