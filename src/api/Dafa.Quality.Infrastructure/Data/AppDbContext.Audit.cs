using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Infrastructure.Data;

/// <summary>
/// The audit log in the context: audit events are append-only (saving a changed or removed event
/// throws outside <see cref="AllowAuditMaintenance"/>), and a new event gets the site of its entity
/// and the before/after values of the entity it describes when the service did not give them.
/// </summary>
public sealed partial class AppDbContext
{
    /// <summary>Audit entity names and the class whose changed fields are recorded as before/after.</summary>
    private static readonly Dictionary<string, Type> AuditedEntityTypes = new(StringComparer.Ordinal)
    {
        ["Inspection"] = typeof(Inspection),
        ["Capa"] = typeof(Capa),
        ["Template"] = typeof(ChecklistTemplate),
        ["User"] = typeof(AppUser),
        ["Site"] = typeof(Site),
        ["Supplier"] = typeof(Supplier),
        ["ProductType"] = typeof(ProductType),
        ["Item"] = typeof(Item),
        ["InspectionType"] = typeof(InspectionType),
        ["DefectCategory"] = typeof(DefectCategory),
        ["DefectType"] = typeof(DefectType),
        ["Document"] = typeof(InstructionDocument),
        ["Complaint"] = typeof(Complaint),
        ["SupplierInspection"] = typeof(SupplierInspection)
    };

    /// <summary>Technical or bulky fields that are not shown as before/after.</summary>
    private static readonly HashSet<string> UnauditedProperties = new(StringComparer.Ordinal)
    {
        "Id", "Version", "UpdatedAt", "ContentJson", "TemplateSnapshotJson", "SamplingPlanJson",
        "ExternalId", "LastSignInAt", "Initials", "TokenHash", "NotificationPrefs", "SyncedAt", "SpecificationsJson", "SpecUpdatedAt", "SpecUpdatedById", "Score", "UsedAtSiteIds"
    };

    private int _auditMaintenance;

    public IDisposable AllowAuditMaintenance()
    {
        _auditMaintenance++;
        return new MaintenanceScope(this);
    }

    private sealed class MaintenanceScope : IDisposable
    {
        private AppDbContext? _db;

        public MaintenanceScope(AppDbContext db)
        {
            _db = db;
        }

        public void Dispose()
        {
            if (_db is not null)
            {
                _db._auditMaintenance--;
                _db = null;
            }
        }
    }

    public async Task InTransactionAsync(Func<Task> work, CancellationToken cancellationToken)
    {
        var strategy = Database.CreateExecutionStrategy();
        await strategy.ExecuteAsync(async () =>
        {
            await using var transaction = await Database.BeginTransactionAsync(cancellationToken);
            await work();
            await transaction.CommitAsync(cancellationToken);
        });
    }

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        PrepareAuditEvents();
        FillAuditSitesFromTracked();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        PrepareAuditEvents();
        var missing = FillAuditSitesFromTracked();
        if (missing.Count > 0)
        {
            await FillAuditSitesFromDatabaseAsync(missing, cancellationToken);
        }
        return await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    private void PrepareAuditEvents()
    {
        ChangeTracker.DetectChanges();
        var events = ChangeTracker.Entries<AuditEvent>().ToList();
        if (events.Count == 0)
        {
            return;
        }
        if (_auditMaintenance == 0 && events.Any(e => e.State == EntityState.Modified || e.State == EntityState.Deleted))
        {
            throw new InvalidOperationException("The audit log cannot be changed: audit events are never updated or deleted.");
        }
        var added = events
            .Where(e => e.State == EntityState.Added && e.Entity.Changes is null && e.Entity.EntityId is not null)
            .Select(e => e.Entity)
            .ToList();
        if (added.Count == 0)
        {
            return;
        }
        var modified = ChangeTracker.Entries().Where(e => e.State == EntityState.Modified && e.Metadata.ClrType != typeof(AuditEvent)).ToList();
        if (modified.Count == 0)
        {
            return;
        }
        var used = new HashSet<object>(ReferenceEqualityComparer.Instance);
        foreach (var audit in added)
        {
            if (!AuditedEntityTypes.TryGetValue(audit.EntityType, out var type))
            {
                continue;
            }
            var id = audit.EntityId!.Value;
            var entry = modified.FirstOrDefault(e => e.Metadata.ClrType == type && !used.Contains(e.Entity) && Equals(e.Property("Id").CurrentValue, id));
            if (entry is null)
            {
                continue;
            }
            used.Add(entry.Entity);
            var changes = new List<AuditChange>();
            foreach (var property in entry.Properties)
            {
                if (!property.IsModified || UnauditedProperties.Contains(property.Metadata.Name))
                {
                    continue;
                }
                var before = AuditChange.Format(property.OriginalValue);
                var after = AuditChange.Format(property.CurrentValue);
                if (before != after)
                {
                    changes.Add(new AuditChange(AuditChange.Label(property.Metadata.Name), before, after));
                }
            }
            if (changes.Count > 0)
            {
                audit.Changes = AuditChange.Serialize(changes);
            }
        }
    }

    /// <summary>Sets the site of new events from tracked entities; returns the events that need a database look-up.</summary>
    private List<AuditEvent> FillAuditSitesFromTracked()
    {
        var missing = new List<AuditEvent>();
        foreach (var entry in ChangeTracker.Entries<AuditEvent>().Where(e => e.State == EntityState.Added).ToList())
        {
            var audit = entry.Entity;
            if (audit.SiteId is not null || audit.EntityId is not Guid id)
            {
                continue;
            }
            switch (audit.EntityType)
            {
                case "Site":
                    audit.SiteId = id;
                    break;
                case "Inspection":
                    var inspection = ChangeTracker.Entries<Inspection>().FirstOrDefault(e => e.Entity.Id == id)?.Entity;
                    if (inspection is not null)
                    {
                        audit.SiteId = inspection.SiteId;
                    }
                    else
                    {
                        missing.Add(audit);
                    }
                    break;
                case "Capa":
                    var capa = ChangeTracker.Entries<Capa>().FirstOrDefault(e => e.Entity.Id == id)?.Entity;
                    if (capa is not null)
                    {
                        audit.SiteId = capa.SiteId;
                    }
                    else
                    {
                        missing.Add(audit);
                    }
                    break;
            }
        }
        return missing;
    }

    private async Task FillAuditSitesFromDatabaseAsync(List<AuditEvent> missing, CancellationToken cancellationToken)
    {
        var sites = new Dictionary<Guid, Guid>();
        var inspectionIds = missing.Where(a => a.EntityType == "Inspection").Select(a => a.EntityId!.Value).Distinct().ToList();
        if (inspectionIds.Count > 0)
        {
            var rows = await Inspections.AsNoTracking().Where(i => inspectionIds.Contains(i.Id)).Select(i => new { i.Id, i.SiteId }).ToListAsync(cancellationToken);
            foreach (var row in rows)
            {
                sites[row.Id] = row.SiteId;
            }
        }
        var capaIds = missing.Where(a => a.EntityType == "Capa").Select(a => a.EntityId!.Value).Distinct().ToList();
        if (capaIds.Count > 0)
        {
            var rows = await Capas.AsNoTracking().Where(c => capaIds.Contains(c.Id)).Select(c => new { c.Id, c.SiteId }).ToListAsync(cancellationToken);
            foreach (var row in rows)
            {
                sites[row.Id] = row.SiteId;
            }
        }
        foreach (var audit in missing)
        {
            if (sites.TryGetValue(audit.EntityId!.Value, out var siteId))
            {
                audit.SiteId = siteId;
            }
        }
    }
}
