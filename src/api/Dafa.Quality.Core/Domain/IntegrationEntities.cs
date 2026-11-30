namespace Dafa.Quality.Core.Domain;

// Release 4, batch I: the reporting API for Power BI (P11). Same persistence rules as Entities.cs.

/// <summary>
/// A key for the read-only reporting API, made by an administrator in Settings › Reporting API.
/// Only a SHA-256 hash of the key is stored; the key itself is shown once when it is made. A key
/// reads the sites it was given (all sites when <see cref="SiteIds"/> is empty).
/// </summary>
public sealed class ReportingApiKey
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    /// <summary>The public part of the key (dqr_xxxxxxxx), shown in the list and used to find the key.</summary>
    public string Prefix { get; set; } = "";
    /// <summary>SHA-256 of the whole key, lower-case hex.</summary>
    public string KeyHash { get; set; } = "";
    /// <summary>The sites the key may read as |id|id|; null or empty = every site.</summary>
    public string? SiteIds { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public Guid CreatedById { get; set; }
    public DateTime? ExpiresAt { get; set; }
    public DateTime? RevokedAt { get; set; }
    public Guid? RevokedById { get; set; }
    public DateTime? LastUsedAt { get; set; }
}
