namespace Dafa.Quality.Core.Domain;

// Persistence rules (portable across Sqlite and SQL Server, same as dafa-contracts):
// plain Guid foreign-key columns, no navigation properties, no cascades; enums stored as strings;
// money as decimal (summed in memory); timestamps in UTC.

[Flags]
public enum AppRole
{
    None = 0,
    Inspector = 1,
    ProductionUser = 2,
    QcManager = 4,
    Admin = 8,
    Management = 16,
    Supplier = 32
}

public static class AppRoleExtensions
{
    public static readonly AppRole[] All =
    {
        AppRole.Inspector, AppRole.ProductionUser, AppRole.QcManager, AppRole.Admin, AppRole.Management, AppRole.Supplier
    };

    public static List<string> ToNames(this AppRole roles) =>
        All.Where(role => (roles & role) == role).Select(role => role.ToString()).ToList();

    public static AppRole FromNames(IEnumerable<string>? names)
    {
        var result = AppRole.None;
        foreach (var name in names ?? Enumerable.Empty<string>())
        {
            if (Enum.TryParse<AppRole>(name, true, out var role) && All.Contains(role))
            {
                result |= role;
            }
        }
        return result;
    }

    public static bool Has(this AppRole roles, AppRole role) => (roles & role) == role;
}

public enum Language
{
    En,
    Da,
    Pl,
    It
}

public sealed class AppUser
{
    public Guid Id { get; set; }
    /// <summary>Entra object id (internal) or external identity id (suppliers). Null for demo users.</summary>
    public string? ExternalId { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string Initials { get; set; } = "";
    public string? JobTitle { get; set; }
    public AppRole Roles { get; set; }
    public bool IsActive { get; set; } = true;
    /// <summary>True for supplier users who sign in outside the company directory.</summary>
    public bool IsExternal { get; set; }
    /// <summary>Supplier users only: the supplier whose data they may see.</summary>
    public Guid? SupplierId { get; set; }
    public Language Language { get; set; } = Language.En;
    /// <summary>light, dark or system (Release 4).</summary>
    public string Theme { get; set; } = "system";
    /// <summary>
    /// Release 4: the user's choice per notification type as JSON ({"capaAssigned":{"inApp":true,"email":false}}).
    /// Null or a missing type means both channels on (see NotificationPreferences).
    /// </summary>
    public string? NotificationPrefs { get; set; }
    public DateTime? LastSignInAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>
    /// Internal users in Entra mode: roles and sites come from the directory group mapping
    /// (Auth:Entra:RoleMappings) and are set again at every sign-in, so admins cannot change them in the app.
    /// </summary>
    public bool RolesFromDirectory { get; set; }
    /// <summary>Supplier users: when the last invitation was sent.</summary>
    public DateTime? InvitedAt { get; set; }
    /// <summary>Supplier users: when an invitation was accepted (first sign-in).</summary>
    public DateTime? InvitationAcceptedAt { get; set; }
    /// <summary>
    /// Set when an admin anonymised the (deactivated) user: name and e-mail were replaced by
    /// "Former user N" here and in the audit log; the user's records stay.
    /// </summary>
    public DateTime? AnonymisedAt { get; set; }
}

/// <summary>
/// A single-use invitation for a supplier user. Only the SHA-256 hash of the token is stored; the
/// token itself is in the invitation e-mail. Sending a new invitation revokes the open ones.
/// </summary>
public sealed class UserInvitation
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    /// <summary>Upper-case hex SHA-256 of the token.</summary>
    public string TokenHash { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }
    public DateTime? UsedAt { get; set; }
    public DateTime? RevokedAt { get; set; }
    public Guid? CreatedById { get; set; }
}

public sealed class Site
{
    public Guid Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string LegalEntity { get; set; } = "";
    /// <summary>Company registration number of the legal entity (e.g. CVR, KRS, P.IVA), shown on reports.</summary>
    public string? RegistrationNumber { get; set; }
    public string Country { get; set; } = "";
    public string Currency { get; set; } = "DKK";
    public string TimeZone { get; set; } = "Europe/Copenhagen";
    /// <summary>Key of the order source connection for this site (Orders:Sources:&lt;key&gt;).</summary>
    public string OrderSourceKey { get; set; } = "";
    /// <summary>Standard cost per hour in the site currency, used for cost of poor quality.</summary>
    public decimal HourlyRate { get; set; }
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

/// <summary>Sites a user works at (internal users). Management and Admin see all sites regardless.</summary>
public sealed class UserSite
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public Guid SiteId { get; set; }
}

/// <summary>Conversion rate to DKK, maintained by admins: 1 unit of Currency = RateToDkk DKK.</summary>
public sealed class FxRate
{
    public Guid Id { get; set; }
    public string Currency { get; set; } = "";
    public decimal RateToDkk { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// One line of the audit log. Written once and never changed: the database context refuses to
/// update or delete audit events, except inside the retention job and the anonymisation of a user
/// (see <c>IAppDbContext.AllowAuditMaintenance</c>).
/// </summary>
public sealed class AuditEvent
{
    public Guid Id { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public Guid? UserId { get; set; }
    public string UserName { get; set; } = "";
    /// <summary>Entity kind, e.g. Inspection, Template, Defect, Capa, User, Settings.</summary>
    public string EntityType { get; set; } = "";
    public Guid? EntityId { get; set; }
    /// <summary>Site of the entity (inspections, CAPAs, sites), filled in when the event is saved.</summary>
    public Guid? SiteId { get; set; }
    public string Action { get; set; } = "";
    public string Text { get; set; } = "";
    /// <summary>Before and after values as a JSON array of {field, before, after}, when known.</summary>
    public string? Changes { get; set; }
}

/// <summary>E-mail waiting to be sent (Outbox provider keeps them here; real providers mark them sent).</summary>
public sealed class OutboxMessage
{
    public Guid Id { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string To { get; set; } = "";
    public string Subject { get; set; } = "";
    /// <summary>Plain-text body (always set; the fallback for mail clients without HTML).</summary>
    public string Body { get; set; } = "";
    /// <summary>Optional HTML body, sent as an alternative view next to the text.</summary>
    public string? HtmlBody { get; set; }
    public DateTime? SentAt { get; set; }
    public int Attempts { get; set; }
    public string? LastError { get; set; }
    /// <summary>Release 4 (P03): not tried again before this time after a failed attempt (back-off).</summary>
    public DateTime? NextAttemptAt { get; set; }
}

/// <summary>In-app notification (bell).</summary>
public sealed class Notification
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string Kind { get; set; } = "";
    public string Title { get; set; } = "";
    public string Text { get; set; } = "";
    /// <summary>Relative SPA link, e.g. /inspections/{id}.</summary>
    public string Link { get; set; } = "";
    public DateTime? ReadAt { get; set; }
    /// <summary>Idempotency key so a job never creates the same notification twice.</summary>
    public string? DedupKey { get; set; }
    /// <summary>
    /// Release 4: the user switched in-app off for this type; the row is kept only for its dedup key
    /// (so a reminder is not e-mailed again) and is never shown.
    /// </summary>
    public bool Hidden { get; set; }
}

/// <summary>Last run of each background job.</summary>
public sealed class JobState
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public DateTime? LastRunAt { get; set; }
    public string? LastResult { get; set; }
}

/// <summary>Single-row key/value settings (JSON values) for admin-editable options.</summary>
public sealed class AppSetting
{
    public Guid Id { get; set; }
    public string Key { get; set; } = "";
    public string Value { get; set; } = "";
}
