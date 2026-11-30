using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Infrastructure.Data;

public sealed partial class AppDbContext
{
    public DbSet<ProductType> ProductTypes => Set<ProductType>();
    public DbSet<Item> Items => Set<Item>();
    public DbSet<InspectionType> InspectionTypes => Set<InspectionType>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<DefectCategory> DefectCategories => Set<DefectCategory>();
    public DbSet<DefectType> DefectTypes => Set<DefectType>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<ChecklistTemplate> Templates => Set<ChecklistTemplate>();
    public DbSet<Inspection> Inspections => Set<Inspection>();
    public DbSet<InspectionAnswer> Answers => Set<InspectionAnswer>();
    public DbSet<InspectionPhoto> Photos => Set<InspectionPhoto>();
    public DbSet<InspectionSignature> Signatures => Set<InspectionSignature>();
    public DbSet<Defect> Defects => Set<Defect>();
    public DbSet<NumberSequence> Sequences => Set<NumberSequence>();
    public DbSet<Capa> Capas => Set<Capa>();
    public DbSet<CapaAction> CapaActions => Set<CapaAction>();

    partial void ConfigureDomainConventions(ModelConfigurationBuilder configurationBuilder)
    {
        configurationBuilder.Properties<Severity>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<OrderKind>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<InspectionStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<InspectionResult>().HaveConversion<string>().HaveMaxLength(20);
        configurationBuilder.Properties<Disposition>().HaveConversion<string>().HaveMaxLength(20);
        configurationBuilder.Properties<TemplateStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<SamplingMethod>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<AnswerOutcome>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<CapaStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<CapaActionKind>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<RetentionAction>().HaveConversion<string>().HaveMaxLength(24);
        configurationBuilder.Properties<MasterDataSource>().HaveConversion<string>().HaveMaxLength(16);
    }

    partial void ConfigureDomain(ModelBuilder modelBuilder)
    {
        static void Translated<T>(Microsoft.EntityFrameworkCore.Metadata.Builders.EntityTypeBuilder<T> e) where T : class, ITranslated
        {
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.NameDa).HasMaxLength(200);
            e.Property(x => x.NamePl).HasMaxLength(200);
            e.Property(x => x.NameIt).HasMaxLength(200);
        }

        modelBuilder.Entity<ProductType>(e =>
        {
            e.ToTable("ProductTypes");
            Translated(e);
            e.Property(x => x.Code).HasMaxLength(32);
            e.HasIndex(x => x.Code).IsUnique();
        });
        modelBuilder.Entity<Item>(e =>
        {
            e.ToTable("Items");
            e.Property(x => x.Number).HasMaxLength(64);
            e.Property(x => x.Name).HasMaxLength(300);
            e.Property(x => x.ProductTypeCode).HasMaxLength(32);
            e.Property(x => x.Unit).HasMaxLength(16);
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.ProductTypeCode);
            e.HasIndex(x => x.Name);
        });
        modelBuilder.Entity<InspectionType>(e =>
        {
            e.ToTable("InspectionTypes");
            Translated(e);
            e.Property(x => x.Code).HasMaxLength(32);
            e.HasIndex(x => x.Code).IsUnique();
        });
        modelBuilder.Entity<Supplier>(e =>
        {
            e.ToTable("Suppliers");
            e.Property(x => x.Number).HasMaxLength(32);
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.Email).HasMaxLength(320);
            e.Property(x => x.Country).HasMaxLength(64);
            e.Property(x => x.RegistrationNumber).HasMaxLength(64);
            e.HasIndex(x => x.Number).IsUnique();
        });
        modelBuilder.Entity<DefectCategory>(e =>
        {
            e.ToTable("DefectCategories");
            Translated(e);
        });
        modelBuilder.Entity<DefectType>(e =>
        {
            e.ToTable("DefectTypes");
            Translated(e);
            e.Property(x => x.Code).HasMaxLength(32);
            e.HasIndex(x => x.Code).IsUnique();
            e.HasIndex(x => x.CategoryId);
        });
        modelBuilder.Entity<Order>(e =>
        {
            e.ToTable("Orders");
            e.Property(x => x.OrderNo).HasMaxLength(64);
            e.Property(x => x.ItemNo).HasMaxLength(64);
            e.Property(x => x.ItemName).HasMaxLength(300);
            e.Property(x => x.ProductTypeCode).HasMaxLength(32);
            e.Property(x => x.Unit).HasMaxLength(16);
            e.Property(x => x.CustomerName).HasMaxLength(200);
            e.Property(x => x.SupplierNumber).HasMaxLength(32);
            e.Property(x => x.SupplierName).HasMaxLength(200);
            e.Property(x => x.Status).HasMaxLength(32);
            e.HasIndex(x => new { x.SiteId, x.Kind, x.OrderNo }).IsUnique();
            e.HasIndex(x => x.ItemNo);
        });
        modelBuilder.Entity<ChecklistTemplate>(e =>
        {
            e.ToTable("ChecklistTemplates");
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.Description).HasMaxLength(1000);
            e.Property(x => x.InspectionTypeIds).HasMaxLength(2000);
            e.Property(x => x.ProductTypeIds).HasMaxLength(4000);
            e.Property(x => x.AqlLevel).HasMaxLength(8);
            e.HasIndex(x => new { x.FamilyId, x.Version }).IsUnique();
            e.HasIndex(x => x.Status);
        });
        modelBuilder.Entity<Inspection>(e =>
        {
            e.ToTable("Inspections");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.OrderNo).HasMaxLength(64);
            e.Property(x => x.ItemNo).HasMaxLength(64);
            e.Property(x => x.ItemName).HasMaxLength(300);
            e.Property(x => x.CustomerName).HasMaxLength(200);
            e.Property(x => x.TemplateName).HasMaxLength(200);
            e.Property(x => x.OverrideComment).HasMaxLength(2000);
            e.Property(x => x.Comment).HasMaxLength(4000);
            e.Property(x => x.ReturnComment).HasMaxLength(2000);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => new { x.SiteId, x.Status });
            e.HasIndex(x => x.InspectorId);
            e.HasIndex(x => x.CreatedAt);
            e.HasIndex(x => x.OrderNo);
            e.HasIndex(x => new { x.SupplierId, x.SharedWithSupplierAt });
        });
        modelBuilder.Entity<InspectionAnswer>(e =>
        {
            e.ToTable("InspectionAnswers");
            e.Property(x => x.ItemId).HasMaxLength(64);
            e.Property(x => x.TextValue).HasMaxLength(4000);
            e.Property(x => x.Choices).HasMaxLength(2000);
            e.Property(x => x.Comment).HasMaxLength(2000);
            e.HasIndex(x => new { x.InspectionId, x.ItemId }).IsUnique();
        });
        modelBuilder.Entity<InspectionPhoto>(e =>
        {
            e.ToTable("InspectionPhotos");
            e.Property(x => x.ItemId).HasMaxLength(64);
            e.Property(x => x.FileKey).HasMaxLength(300);
            e.Property(x => x.AnnotatedFileKey).HasMaxLength(300);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.Caption).HasMaxLength(500);
            e.HasIndex(x => x.InspectionId);
            e.HasIndex(x => x.DefectId);
        });
        modelBuilder.Entity<InspectionSignature>(e =>
        {
            e.ToTable("InspectionSignatures");
            e.Property(x => x.ItemId).HasMaxLength(64);
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.FileKey).HasMaxLength(300);
            e.HasIndex(x => x.InspectionId);
        });
        modelBuilder.Entity<Defect>(e =>
        {
            e.ToTable("Defects");
            e.Property(x => x.ItemId).HasMaxLength(64);
            e.Property(x => x.Description).HasMaxLength(2000);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.HasIndex(x => x.InspectionId);
            e.HasIndex(x => new { x.SiteId, x.CreatedAt });
            e.HasIndex(x => x.SupplierId);
        });
        modelBuilder.Entity<NumberSequence>(e =>
        {
            e.ToTable("NumberSequences");
            e.Property(x => x.Key).HasMaxLength(64);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Key).IsUnique();
        });
        modelBuilder.Entity<Capa>(e =>
        {
            e.ToTable("Capas");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Title).HasMaxLength(200);
            e.Property(x => x.Problem).HasMaxLength(4000);
            e.Property(x => x.RootCause).HasMaxLength(4000);
            e.Property(x => x.SupplierReference).HasMaxLength(100);
            e.Property(x => x.SupplierResponse).HasMaxLength(4000);
            e.Property(x => x.VerificationNote).HasMaxLength(2000);
            e.Property(x => x.ReturnComment).HasMaxLength(2000);
            e.Property(x => x.ClosureComment).HasMaxLength(2000);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => new { x.SiteId, x.Status });
            e.HasIndex(x => x.OwnerId);
            e.HasIndex(x => x.InspectionId);
            e.HasIndex(x => x.DefectId);
            e.HasIndex(x => x.SupplierId);
        });
        modelBuilder.Entity<CapaAction>(e =>
        {
            e.ToTable("CapaActions");
            e.Property(x => x.Description).HasMaxLength(2000);
            e.Property(x => x.CompletionNote).HasMaxLength(2000);
            e.HasIndex(x => x.CapaId);
            e.HasIndex(x => x.OwnerId);
        });
    }

    /// <summary>Replaces the concurrency token of every modified row that has one.</summary>
    private void StampVersions()
    {
        foreach (var entry in ChangeTracker.Entries())
        {
            if (entry.State != EntityState.Modified)
            {
                continue;
            }
            switch (entry.Entity)
            {
                case Inspection inspection:
                    inspection.Version = Guid.NewGuid();
                    inspection.UpdatedAt = DateTime.UtcNow;
                    break;
                case Capa capa:
                    capa.Version = Guid.NewGuid();
                    capa.UpdatedAt = DateTime.UtcNow;
                    break;
                case NumberSequence sequence:
                    sequence.Version = Guid.NewGuid();
                    break;
            }
        }
    }

    public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        StampVersions();
        return base.SaveChangesAsync(cancellationToken);
    }

    public override int SaveChanges()
    {
        StampVersions();
        return base.SaveChanges();
    }
}
