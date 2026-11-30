using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Abstractions;

/// <summary>EF Core context as seen by the services. Implemented in Infrastructure.</summary>
public interface IAppDbContext
{
    DbSet<AppUser> Users { get; }
    DbSet<Site> Sites { get; }
    DbSet<UserSite> UserSites { get; }
    DbSet<UserInvitation> Invitations { get; }
    DbSet<FxRate> FxRates { get; }
    DbSet<AuditEvent> AuditEvents { get; }
    DbSet<OutboxMessage> Outbox { get; }
    DbSet<Notification> Notifications { get; }
    DbSet<JobState> JobStates { get; }
    DbSet<AppSetting> Settings { get; }
    DbSet<ProductType> ProductTypes { get; }
    DbSet<Item> Items { get; }
    DbSet<InspectionType> InspectionTypes { get; }
    DbSet<Supplier> Suppliers { get; }
    DbSet<Customer> Customers { get; }
    DbSet<DefectCategory> DefectCategories { get; }
    DbSet<DefectType> DefectTypes { get; }
    DbSet<Order> Orders { get; }
    DbSet<ChecklistTemplate> Templates { get; }
    DbSet<Inspection> Inspections { get; }
    DbSet<InspectionAnswer> Answers { get; }
    DbSet<InspectionPhoto> Photos { get; }
    DbSet<InspectionSignature> Signatures { get; }
    DbSet<Defect> Defects { get; }
    DbSet<NumberSequence> Sequences { get; }
    DbSet<Capa> Capas { get; }
    DbSet<CapaAction> CapaActions { get; }
    DbSet<AqlSwitchState> AqlSwitchStates { get; }
    DbSet<AqlSwitchEvent> AqlSwitchEvents { get; }
    DbSet<ApprovalRecord> Approvals { get; }
    DbSet<Concession> Concessions { get; }
    DbSet<Ncr> Ncrs { get; }
    DbSet<NcrReview> NcrReviews { get; }
    DbSet<NcrBoardMember> NcrBoardMembers { get; }
    DbSet<InstructionDocument> Documents { get; }
    DbSet<DocumentRevision> DocumentRevisions { get; }
    DbSet<DocumentFile> DocumentFiles { get; }
    DbSet<DocumentLink> DocumentLinks { get; }
    DbSet<DocumentRead> DocumentReads { get; }
    DbSet<InspectionDocument> InspectionDocuments { get; }
    DbSet<CapaDiscipline> CapaDisciplines { get; }
    DbSet<Complaint> Complaints { get; }
    DbSet<ComplaintInspection> ComplaintInspections { get; }
    DbSet<ComplaintAttachment> ComplaintAttachments { get; }
    DbSet<SupplierInspection> SupplierInspections { get; }
    DbSet<SupplierInspectionAnswer> SupplierInspectionAnswers { get; }
    DbSet<SupplierInspectionPhoto> SupplierInspectionPhotos { get; }
    DbSet<ReportingApiKey> ReportingApiKeys { get; }

    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);

    /// <summary>Detaches every tracked entity (used after a failed save that will be retried).</summary>
    void DiscardChanges();

    /// <summary>
    /// Audit events are append-only: saving a changed or removed <see cref="AuditEvent"/> throws.
    /// Only the retention job (removing events past their retention period) and the anonymisation
    /// of a user (replacing their name and e-mail) open this scope. Dispose it to close it again.
    /// </summary>
    IDisposable AllowAuditMaintenance();

    /// <summary>Runs the work in one database transaction (with the provider's retry strategy).</summary>
    Task InTransactionAsync(Func<Task> work, CancellationToken cancellationToken);

    /// <summary>"Sqlite" or "SqlServer".</summary>
    string ProviderName { get; }
}

public interface IClock
{
    DateTime UtcNow { get; }
}

public sealed class SystemClock : IClock
{
    public DateTime UtcNow => DateTime.UtcNow;
}

/// <summary>The signed-in user of the current request.</summary>
public interface ICurrentUser
{
    Guid? UserId { get; }
    string? UserName { get; }
    Task<AccessProfile> GetProfileAsync(CancellationToken cancellationToken = default);
}

/// <summary>Everything the access rules need about a user, loaded once per request.</summary>
public sealed class AccessProfile
{
    public Guid UserId { get; init; }
    public string Name { get; init; } = "";
    public string Email { get; init; } = "";
    public string Initials { get; init; } = "";
    public AppRole Roles { get; init; }
    public bool IsExternal { get; init; }
    public Guid? SupplierId { get; init; }
    public string? SupplierName { get; init; }
    public Language Language { get; init; }
    /// <summary>light, dark or system.</summary>
    public string Theme { get; init; } = "system";
    public IReadOnlyCollection<Guid> SiteIds { get; init; } = Array.Empty<Guid>();

    public bool Has(AppRole role) => Roles.Has(role);
    public bool IsAdmin => !IsExternal && Has(AppRole.Admin);
    /// <summary>A supplier user bound to one supplier (R3).</summary>
    public bool IsSupplier => IsExternal && SupplierId is not null && Has(AppRole.Supplier);

    /// <summary>Admin and Management see every site; others only their own sites.</summary>
    public bool SeesAllSites => !IsExternal && (Has(AppRole.Admin) || Has(AppRole.Management));

    public bool CanSeeSite(Guid siteId) => !IsExternal && (SeesAllSites || SiteIds.Contains(siteId));
}

/// <summary>Sends e-mail. Test mode keeps messages in the outbox table.</summary>
public interface IEmailSender
{
    string Name { get; }
    Task SendAsync(OutboxMessage message, CancellationToken cancellationToken);
}

/// <summary>
/// Release 4 (P03): a sender's refusal with what the outbox should do about it. Permanent errors
/// (e.g. an address Microsoft Graph refuses) are not tried again; others wait at least
/// <see cref="RetryAfter"/> (Graph's Retry-After when it throttles) before the next attempt.
/// </summary>
public sealed class EmailSendException : Exception
{
    public EmailSendException(string message, bool permanent = false, TimeSpan? retryAfter = null) : base(message)
    {
        Permanent = permanent;
        RetryAfter = retryAfter;
    }

    public bool Permanent { get; }
    public TimeSpan? RetryAfter { get; }
}

/// <summary>
/// Release 4 (P03): how e-mail is set up on this server, for Settings › E-mail. Built from the
/// server settings by Infrastructure; never holds a secret, only whether one is there.
/// </summary>
public sealed class EmailSetup
{
    /// <summary>Outbox, Smtp or Graph.</summary>
    public string Provider { get; init; } = "Outbox";
    /// <summary>The mailbox (Graph) or From address (SMTP) e-mails are sent as.</summary>
    public string? Sender { get; init; }
    /// <summary>Graph: "App registration (client secret)" or "Managed identity"; SMTP: "User name and password" or "None".</summary>
    public string? Authentication { get; init; }
    public string? TenantId { get; init; }
    public string? ClientId { get; init; }
    public bool SecretConfigured { get; init; }
    public bool SaveToSentItems { get; init; }
    /// <summary>What is missing or wrong in the server settings (empty when complete).</summary>
    public IReadOnlyList<string> Problems { get; init; } = Array.Empty<string>();

    public bool IsTestMode => string.Equals(Provider, "Outbox", StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// Release 4 (P24): a text-generation service for suggestions (Azure OpenAI, Anthropic, or the
/// canned demo provider). Configured by server settings only; with none, nothing is ever sent.
/// </summary>
public interface IAiProvider
{
    /// <summary>The canned demo provider: answers are examples built in the app, nothing is sent anywhere.</summary>
    bool IsDemo { get; }
    /// <summary>One request: instructions and the user's content; returns the model's text answer.</summary>
    Task<string> CompleteAsync(string system, string user, int maxTokens, CancellationToken cancellationToken);
}

/// <summary>Release 4 (P24): how AI assistance is set up on the server (never the key itself).</summary>
public sealed class AiSetup
{
    /// <summary>None, AzureOpenAI, Anthropic or Demo.</summary>
    public string Provider { get; init; } = "None";
    /// <summary>Host name of the service, e.g. dafa-quality.openai.azure.com.</summary>
    public string? Endpoint { get; init; }
    /// <summary>Azure OpenAI deployment or model name from the server settings.</summary>
    public string? Model { get; init; }
    public bool KeyConfigured { get; init; }
    public IReadOnlyList<string> Problems { get; init; } = Array.Empty<string>();

    public bool IsDemo => Provider == "Demo";
    public bool Configured => Provider != "None" && Problems.Count == 0;
}

/// <summary>Stores binary files (photos, PDFs). Keys are opaque, generated by the store.</summary>
public interface IFileStore
{
    string Name { get; }
    Task<string> SaveAsync(string folder, string fileName, string contentType, Stream content, CancellationToken cancellationToken);
    Task<Stream> OpenAsync(string key, CancellationToken cancellationToken);
    Task DeleteAsync(string key, CancellationToken cancellationToken);
}
