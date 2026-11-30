using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Infrastructure.Data;

public sealed partial class AppDbContext
{
    public DbSet<ProductType> ProductTypes => Set<ProductType>();
    public DbSet<Item> Items => Set<Item>();
    public DbSet<InspectionType> InspectionTypes => Set<InspectionType>();
    public DbSet<Supplier> Suppliers => Set<Supplier>();
    public DbSet<Customer> Customers => Set<Customer>();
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
    public DbSet<AqlSwitchState> AqlSwitchStates => Set<AqlSwitchState>();
    public DbSet<AqlSwitchEvent> AqlSwitchEvents => Set<AqlSwitchEvent>();
    public DbSet<ApprovalRecord> Approvals => Set<ApprovalRecord>();
    public DbSet<Concession> Concessions => Set<Concession>();
    public DbSet<Ncr> Ncrs => Set<Ncr>();
    public DbSet<NcrReview> NcrReviews => Set<NcrReview>();
    public DbSet<NcrBoardMember> NcrBoardMembers => Set<NcrBoardMember>();
    public DbSet<InstructionDocument> Documents => Set<InstructionDocument>();
    public DbSet<DocumentRevision> DocumentRevisions => Set<DocumentRevision>();
    public DbSet<DocumentFile> DocumentFiles => Set<DocumentFile>();
    public DbSet<DocumentLink> DocumentLinks => Set<DocumentLink>();
    public DbSet<DocumentRead> DocumentReads => Set<DocumentRead>();
    public DbSet<InspectionDocument> InspectionDocuments => Set<InspectionDocument>();
    public DbSet<CapaDiscipline> CapaDisciplines => Set<CapaDiscipline>();
    public DbSet<Complaint> Complaints => Set<Complaint>();
    public DbSet<ComplaintInspection> ComplaintInspections => Set<ComplaintInspection>();
    public DbSet<ComplaintAttachment> ComplaintAttachments => Set<ComplaintAttachment>();
    public DbSet<SupplierInspection> SupplierInspections => Set<SupplierInspection>();
    public DbSet<SupplierInspectionAnswer> SupplierInspectionAnswers => Set<SupplierInspectionAnswer>();
    public DbSet<SupplierInspectionPhoto> SupplierInspectionPhotos => Set<SupplierInspectionPhoto>();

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
        configurationBuilder.Properties<AqlSeverity>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<ConcessionStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<NcrStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<BoardRole>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<DocumentKind>().HaveConversion<string>().HaveMaxLength(20);
        configurationBuilder.Properties<RevisionStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<RevisionChangeKind>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<DocumentLanguage>().HaveConversion<string>().HaveMaxLength(4);
        configurationBuilder.Properties<DocumentTarget>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<DisciplineStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<ComplaintStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<SelfInspectionStatus>().HaveConversion<string>().HaveMaxLength(16);
        configurationBuilder.Properties<ReliefKind>().HaveConversion<string>().HaveMaxLength(16);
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
        modelBuilder.Entity<Customer>(e =>
        {
            e.ToTable("Customers");
            e.Property(x => x.Number).HasMaxLength(32);
            e.Property(x => x.Name).HasMaxLength(200);
            e.Property(x => x.Country).HasMaxLength(64);
            e.HasIndex(x => new { x.SiteId, x.Number }).IsUnique();
            e.HasIndex(x => x.Name);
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
            // Release 4 (E1): the dashboards, the supplier scorecard and the reporting API's supplier
            // scores select completed inspections by approval time.
            e.HasIndex(x => x.ApprovedAt);
            e.Property(x => x.SamplingSeverity).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.SecondApprovalReasons).HasMaxLength(200);
            e.HasIndex(x => x.OriginalInspectionId);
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
            // Release 4 (E1): the defect register's type filter, the photo gallery and "is this catalogue type used?".
            e.HasIndex(x => x.DefectTypeId);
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
        modelBuilder.Entity<AqlSwitchState>(e =>
        {
            e.ToTable("AqlSwitchStates");
            e.Property(x => x.RecentLots).HasMaxLength(8);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => new { x.SupplierId, x.ProductTypeId, x.InspectionTypeId }).IsUnique();
        });
        modelBuilder.Entity<AqlSwitchEvent>(e =>
        {
            e.ToTable("AqlSwitchEvents");
            e.Property(x => x.Kind).HasMaxLength(16);
            e.Property(x => x.InspectionNumber).HasMaxLength(20);
            e.Property(x => x.Text).HasMaxLength(1000);
            e.HasIndex(x => new { x.StateId, x.At });
        });
        modelBuilder.Entity<ApprovalRecord>(e =>
        {
            e.ToTable("ApprovalRecords");
            e.Property(x => x.EntityType).HasMaxLength(32);
            e.Property(x => x.Decision).HasMaxLength(16);
            e.Property(x => x.Result).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.Comment).HasMaxLength(2000);
            e.HasIndex(x => new { x.EntityType, x.EntityId });
        });
        modelBuilder.Entity<Concession>(e =>
        {
            e.ToTable("Concessions");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.ItemNo).HasMaxLength(64);
            e.Property(x => x.ItemName).HasMaxLength(300);
            e.Property(x => x.LotNo).HasMaxLength(64);
            e.Property(x => x.Unit).HasMaxLength(16);
            e.Property(x => x.Deviation).HasMaxLength(2000);
            e.Property(x => x.Reason).HasMaxLength(2000);
            e.Property(x => x.CustomerReference).HasMaxLength(100);
            e.Property(x => x.DecisionComment).HasMaxLength(2000);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => new { x.SiteId, x.Status });
            e.HasIndex(x => x.InspectionId);
            e.HasIndex(x => x.NcrId);
        });
        modelBuilder.Entity<Ncr>(e =>
        {
            e.ToTable("Ncrs");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.OrderNo).HasMaxLength(64);
            e.Property(x => x.ItemNo).HasMaxLength(64);
            e.Property(x => x.ItemName).HasMaxLength(300);
            e.Property(x => x.Unit).HasMaxLength(16);
            e.Property(x => x.Location).HasMaxLength(200);
            e.Property(x => x.Description).HasMaxLength(4000);
            e.Property(x => x.Disposition).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.DecisionComment).HasMaxLength(2000);
            e.Property(x => x.ClosureComment).HasMaxLength(2000);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => new { x.SiteId, x.Status });
            e.HasIndex(x => x.InspectionId);
            e.HasIndex(x => x.DefectId);
            e.HasIndex(x => new { x.SupplierId, x.SharedWithSupplierAt });
        });
        modelBuilder.Entity<NcrReview>(e =>
        {
            e.ToTable("NcrReviews");
            e.Property(x => x.Recommendation).HasConversion<string>().HasMaxLength(20);
            e.Property(x => x.Comment).HasMaxLength(2000);
            e.HasIndex(x => x.NcrId);
            e.HasIndex(x => x.UserId);
        });
        modelBuilder.Entity<NcrBoardMember>(e =>
        {
            e.ToTable("NcrBoardMembers");
            e.HasIndex(x => new { x.SiteId, x.Role, x.UserId }).IsUnique();
        });
        modelBuilder.Entity<InstructionDocument>(e =>
        {
            e.ToTable("Documents");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Title).HasMaxLength(300);
            e.Property(x => x.UsedAtSiteIds).HasMaxLength(400);
            e.Property(x => x.RetiredReason).HasMaxLength(1000);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => x.SiteId);
            e.HasIndex(x => x.OwnerId);
        });
        modelBuilder.Entity<DocumentRevision>(e =>
        {
            e.ToTable("DocumentRevisions");
            e.Property(x => x.Revision).HasMaxLength(16);
            e.Property(x => x.ChangeNote).HasMaxLength(2000);
            e.Property(x => x.ReturnComment).HasMaxLength(2000);
            e.HasIndex(x => new { x.DocumentId, x.Sequence }).IsUnique();
            e.HasIndex(x => x.Status);
        });
        modelBuilder.Entity<DocumentFile>(e =>
        {
            e.ToTable("DocumentFiles");
            e.Property(x => x.FileName).HasMaxLength(200);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.FileKey).HasMaxLength(400);
            e.HasIndex(x => new { x.RevisionId, x.Language }).IsUnique();
        });
        modelBuilder.Entity<DocumentLink>(e =>
        {
            e.ToTable("DocumentLinks");
            e.Property(x => x.InspectionTypeIds).HasMaxLength(400);
            e.HasIndex(x => new { x.DocumentId, x.Target, x.TargetId }).IsUnique();
            e.HasIndex(x => new { x.Target, x.TargetId });
        });
        modelBuilder.Entity<DocumentRead>(e =>
        {
            e.ToTable("DocumentReads");
            e.HasIndex(x => new { x.DocumentId, x.UserId });
            e.HasIndex(x => x.RevisionId);
        });
        modelBuilder.Entity<InspectionDocument>(e =>
        {
            e.ToTable("InspectionDocuments");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.Title).HasMaxLength(300);
            e.Property(x => x.Revision).HasMaxLength(16);
            e.HasIndex(x => new { x.InspectionId, x.DocumentId }).IsUnique();
            e.HasIndex(x => x.RevisionId);
        });
        // Release 4, batch H: 8D, customer complaints, supplier self-inspection.
        modelBuilder.Entity<CapaDiscipline>(e =>
        {
            e.ToTable("CapaDisciplines");
            e.Property(x => x.Text).HasMaxLength(4000);
            e.Property(x => x.TeamUserIds).HasMaxLength(2000);
            e.HasIndex(x => new { x.CapaId, x.Step }).IsUnique();
            e.HasIndex(x => x.OwnerId);
        });
        modelBuilder.Entity<Complaint>(e =>
        {
            e.ToTable("Complaints");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.CustomerName).HasMaxLength(200);
            e.Property(x => x.CustomerNo).HasMaxLength(32);
            e.Property(x => x.CustomerReference).HasMaxLength(100);
            e.Property(x => x.OrderNo).HasMaxLength(64);
            e.Property(x => x.ItemNo).HasMaxLength(64);
            e.Property(x => x.ItemName).HasMaxLength(300);
            e.Property(x => x.LotNo).HasMaxLength(64);
            e.Property(x => x.Unit).HasMaxLength(16);
            e.Property(x => x.Description).HasMaxLength(4000);
            e.Property(x => x.Response).HasMaxLength(4000);
            e.Property(x => x.ClosureComment).HasMaxLength(2000);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => new { x.SiteId, x.Status });
            e.HasIndex(x => x.OwnerId);
            e.HasIndex(x => x.CustomerName);
            e.HasIndex(x => x.CustomerId);
            e.HasIndex(x => x.SupplierId);
        });
        modelBuilder.Entity<ComplaintInspection>(e =>
        {
            e.ToTable("ComplaintInspections");
            e.HasIndex(x => new { x.ComplaintId, x.InspectionId }).IsUnique();
            e.HasIndex(x => x.InspectionId);
        });
        modelBuilder.Entity<ComplaintAttachment>(e =>
        {
            // The table kept its first name (photos only) so existing rows stay where they are.
            e.ToTable("ComplaintPhotos");
            e.Property(x => x.FileKey).HasMaxLength(300);
            e.Property(x => x.FileName).HasMaxLength(260);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.Caption).HasMaxLength(500);
            e.HasIndex(x => x.ComplaintId);
        });
        modelBuilder.Entity<SupplierInspection>(e =>
        {
            e.ToTable("SupplierInspections");
            e.Property(x => x.Number).HasMaxLength(20);
            e.Property(x => x.TemplateName).HasMaxLength(200);
            e.Property(x => x.OrderNo).HasMaxLength(64);
            e.Property(x => x.ItemNo).HasMaxLength(64);
            e.Property(x => x.ItemName).HasMaxLength(300);
            e.Property(x => x.Unit).HasMaxLength(16);
            e.Property(x => x.Instructions).HasMaxLength(2000);
            e.Property(x => x.PerformedBy).HasMaxLength(200);
            e.Property(x => x.SupplierComment).HasMaxLength(2000);
            e.Property(x => x.ReturnComment).HasMaxLength(2000);
            e.Property(x => x.ReviewComment).HasMaxLength(2000);
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasIndex(x => new { x.SupplierId, x.Status });
            e.HasIndex(x => new { x.SiteId, x.Status });
            e.HasIndex(x => x.OrderNo);
        });
        modelBuilder.Entity<SupplierInspectionAnswer>(e =>
        {
            e.ToTable("SupplierInspectionAnswers");
            e.Property(x => x.ItemId).HasMaxLength(64);
            e.Property(x => x.TextValue).HasMaxLength(4000);
            e.Property(x => x.Choices).HasMaxLength(2000);
            e.Property(x => x.Comment).HasMaxLength(2000);
            e.HasIndex(x => new { x.SupplierInspectionId, x.ItemId }).IsUnique();
        });
        modelBuilder.Entity<SupplierInspectionPhoto>(e =>
        {
            e.ToTable("SupplierInspectionPhotos");
            e.Property(x => x.ItemId).HasMaxLength(64);
            e.Property(x => x.FileKey).HasMaxLength(300);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.HasIndex(x => x.SupplierInspectionId);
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
                case Concession concession:
                    concession.Version = Guid.NewGuid();
                    concession.UpdatedAt = DateTime.UtcNow;
                    break;
                case InstructionDocument document:
                    document.Version = Guid.NewGuid();
                    document.UpdatedAt = DateTime.UtcNow;
                    break;
                case Ncr ncr:
                    ncr.Version = Guid.NewGuid();
                    ncr.UpdatedAt = DateTime.UtcNow;
                    break;
                case Complaint complaint:
                    complaint.Version = Guid.NewGuid();
                    complaint.UpdatedAt = DateTime.UtcNow;
                    break;
                case SupplierInspection selfInspection:
                    selfInspection.Version = Guid.NewGuid();
                    selfInspection.UpdatedAt = DateTime.UtcNow;
                    break;
                case AqlSwitchState state:
                    state.Version = Guid.NewGuid();
                    state.UpdatedAt = DateTime.UtcNow;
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
