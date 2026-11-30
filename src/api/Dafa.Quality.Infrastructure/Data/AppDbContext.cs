using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Infrastructure.Data;

public sealed partial class AppDbContext : DbContext, IAppDbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<Site> Sites => Set<Site>();
    public DbSet<UserSite> UserSites => Set<UserSite>();
    public DbSet<UserInvitation> Invitations => Set<UserInvitation>();
    public DbSet<FxRate> FxRates => Set<FxRate>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();
    public DbSet<OutboxMessage> Outbox => Set<OutboxMessage>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<JobState> JobStates => Set<JobState>();
    public DbSet<AppSetting> Settings => Set<AppSetting>();
    public DbSet<ReportingApiKey> ReportingApiKeys => Set<ReportingApiKey>();

    public string ProviderName => Database.ProviderName?.Contains("Sqlite", StringComparison.OrdinalIgnoreCase) == true ? "Sqlite" : "SqlServer";

    public void DiscardChanges()
    {
        ChangeTracker.Clear();
    }

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        configurationBuilder.Properties<decimal>().HavePrecision(18, 4);
        configurationBuilder.Properties<Language>().HaveConversion<string>().HaveMaxLength(8);
        ConfigureDomainConventions(configurationBuilder);
    }

    /// <summary>Extended by the other partial files of this class.</summary>
    partial void ConfigureDomainConventions(ModelConfigurationBuilder configurationBuilder);

    partial void ConfigureDomain(ModelBuilder modelBuilder);

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<AppUser>(e =>
        {
            e.ToTable("Users");
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.Email).HasMaxLength(320);
            e.Property(x => x.Initials).HasMaxLength(8);
            e.Property(x => x.JobTitle).HasMaxLength(200);
            e.Property(x => x.Theme).HasMaxLength(8);
            e.Property(x => x.NotificationPrefs).HasMaxLength(4000);
            e.Property(x => x.ExternalId).HasMaxLength(200);
            e.HasIndex(x => x.ExternalId).IsUnique();
            e.HasIndex(x => x.Email);
        });
        modelBuilder.Entity<UserInvitation>(e =>
        {
            e.ToTable("UserInvitations");
            e.Property(x => x.TokenHash).HasMaxLength(64);
            e.HasIndex(x => x.TokenHash).IsUnique();
            e.HasIndex(x => x.UserId);
            e.HasIndex(x => x.ExpiresAt);
        });
        modelBuilder.Entity<Site>(e =>
        {
            e.ToTable("Sites");
            e.Property(x => x.Code).HasMaxLength(16);
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.LegalEntity).HasMaxLength(200);
            e.Property(x => x.RegistrationNumber).HasMaxLength(64);
            e.Property(x => x.Country).HasMaxLength(64);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.TimeZone).HasMaxLength(64);
            e.Property(x => x.OrderSourceKey).HasMaxLength(64);
            e.HasIndex(x => x.Code).IsUnique();
        });
        modelBuilder.Entity<UserSite>(e =>
        {
            e.ToTable("UserSites");
            e.HasIndex(x => new { x.UserId, x.SiteId }).IsUnique();
        });
        modelBuilder.Entity<FxRate>(e =>
        {
            e.ToTable("FxRates");
            e.Property(x => x.Currency).HasMaxLength(3);
            e.HasIndex(x => x.Currency).IsUnique();
        });
        modelBuilder.Entity<AuditEvent>(e =>
        {
            e.ToTable("AuditEvents");
            e.Property(x => x.UserName).HasMaxLength(200);
            e.Property(x => x.EntityType).HasMaxLength(64);
            e.Property(x => x.Action).HasMaxLength(64);
            e.Property(x => x.Text).HasMaxLength(1000);
            e.HasIndex(x => x.At);
            e.HasIndex(x => new { x.EntityType, x.EntityId });
            e.HasIndex(x => x.UserId);
            e.HasIndex(x => x.SiteId);
            // Release 4 (E1): the audit log's action filter and its list of actions.
            e.HasIndex(x => x.Action);
        });
        modelBuilder.Entity<OutboxMessage>(e =>
        {
            e.ToTable("Outbox");
            e.Property(x => x.To).HasMaxLength(320);
            e.Property(x => x.Subject).HasMaxLength(300);
            e.HasIndex(x => x.SentAt);
            e.HasIndex(x => x.CreatedAt);
        });
        modelBuilder.Entity<ReportingApiKey>(e =>
        {
            e.ToTable("ReportingApiKeys");
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.Prefix).HasMaxLength(32);
            e.Property(x => x.KeyHash).HasMaxLength(64);
            e.Property(x => x.SiteIds).HasMaxLength(2000);
            e.HasIndex(x => x.Prefix).IsUnique();
        });
        modelBuilder.Entity<Notification>(e =>
        {
            e.ToTable("Notifications");
            e.Property(x => x.Kind).HasMaxLength(64);
            e.Property(x => x.Title).HasMaxLength(300);
            e.Property(x => x.Link).HasMaxLength(300);
            e.Property(x => x.DedupKey).HasMaxLength(200);
            e.HasIndex(x => new { x.UserId, x.CreatedAt });
            e.HasIndex(x => x.DedupKey);
        });
        modelBuilder.Entity<JobState>(e =>
        {
            e.ToTable("JobStates");
            e.Property(x => x.Name).HasMaxLength(100);
            e.HasIndex(x => x.Name).IsUnique();
        });
        modelBuilder.Entity<AppSetting>(e =>
        {
            e.ToTable("Settings");
            e.Property(x => x.Key).HasMaxLength(100);
            e.HasIndex(x => x.Key).IsUnique();
        });

        ConfigureDomain(modelBuilder);
    }
}
