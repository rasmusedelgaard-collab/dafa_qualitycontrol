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
    DbSet<ComplaintPhoto> ComplaintPhotos { get; }
    DbSet<SupplierInspection> SupplierInspections { get; }
    DbSet<SupplierInspectionAnswer> SupplierInspectionAnswers { get; }
    DbSet<SupplierInspectionPhoto> SupplierInspectionPhotos { get; }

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

/// <summary>Stores binary files (photos, PDFs). Keys are opaque, generated by the store.</summary>
public interface IFileStore
{
    string Name { get; }
    Task<string> SaveAsync(string folder, string fileName, string contentType, Stream content, CancellationToken cancellationToken);
    Task<Stream> OpenAsync(string key, CancellationToken cancellationToken);
    Task DeleteAsync(string key, CancellationToken cancellationToken);
}
