using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// Demo supplier users (R3), DEMO DATA ONLY (Seed:DemoData with Auth:Mode=Dev): one user for
/// Vistula Foam (S-1004, which has the escalated demo CAPA) and one for Baltic Rubber Compounds
/// (S-1002). They sign in through the demo-user picker like everyone on the test site; they have
/// no password. When the demo history is there, the latest approved inspections of those two
/// suppliers are shared with them, and the worst defect of Vistula Foam's shared inspections gets
/// an escalated CAPA (its existing demo CAPA is escalated, or a new open one is raised), so the
/// supplier can answer it in the demo.
/// </summary>
public sealed partial class DatabaseInitializer
{
    private async Task SeedDemoSupplierUsersAsync(CancellationToken cancellationToken)
    {
        if (await _db.Users.AnyAsync(u => u.IsExternal, cancellationToken))
        {
            return;
        }
        var suppliers = await _db.Suppliers.AsNoTracking().ToDictionaryAsync(s => s.Number, s => s.Id, cancellationToken);
        var demo = new (string Number, string Name, string Email, string Title, Language Lang)[]
        {
            ("S-1004", "Katarzyna Zielińska", "katarzyna.zielinska@vistula-foam.example.com", "Quality engineer, Vistula Foam", Language.En),
            ("S-1002", "Tomas Petrauskas", "tomas.petrauskas@baltic-rubber.example.com", "Quality manager, Baltic Rubber", Language.En)
        };
        var now = DateTime.UtcNow;
        foreach (var d in demo)
        {
            if (!suppliers.TryGetValue(d.Number, out var supplierId))
            {
                continue;
            }
            _db.Users.Add(new AppUser
            {
                Id = Guid.NewGuid(),
                Name = d.Name,
                Email = d.Email,
                Initials = Core.Services.AccessProfileLoader.MakeInitials(d.Name),
                JobTitle = d.Title,
                Roles = AppRole.Supplier,
                IsExternal = true,
                SupplierId = supplierId,
                Language = d.Lang,
                IsActive = true,
                InvitedAt = now.AddDays(-30),
                InvitationAcceptedAt = now.AddDays(-29)
            });

            // Share the latest approved inspections of this supplier (demo history only).
            var latest = await _db.Inspections
                .Where(i => i.SupplierId == supplierId && i.ApprovedAt != null && i.SharedWithSupplierAt == null)
                .OrderByDescending(i => i.ApprovedAt)
                .Take(8)
                .ToListAsync(cancellationToken);
            foreach (var inspection in latest)
            {
                var at = inspection.ApprovedAt!.Value.AddHours(2);
                inspection.SharedWithSupplierAt = at > now ? now : at;
                inspection.SharedWithSupplierById = inspection.ApprovedById;
            }
            if (d.Number == "S-1004")
            {
                await SeedDemoSupplierCapaAsync(supplierId, latest, now, cancellationToken);
            }
        }
        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation("Seeded demo supplier users");
    }

    /// <summary>An open CAPA escalated to the supplier from the worst defect of its shared inspections, or that defect's existing demo CAPA escalated (demo history only).</summary>
    private async Task SeedDemoSupplierCapaAsync(Guid supplierId, List<Inspection> shared, DateTime now, CancellationToken cancellationToken)
    {
        var ids = shared.Where(i => i.ApprovedById != null).Select(i => i.Id).ToList();
        if (ids.Count == 0)
        {
            return;
        }
        var defects = await _db.Defects.AsNoTracking()
            .Where(x => ids.Contains(x.InspectionId) && (x.SupplierId == null || x.SupplierId == supplierId))
            .ToListAsync(cancellationToken);
        var defect = defects.OrderByDescending(x => x.Severity).ThenByDescending(x => x.CreatedAt).FirstOrDefault();
        if (defect is null)
        {
            return;
        }
        // The defect may already have a demo CAPA (CapaSeed links the latest DK defect): escalate that one.
        var existing = await _db.Capas.FirstOrDefaultAsync(c => c.DefectId == defect.Id, cancellationToken);
        if (existing is not null)
        {
            if (existing.Status != CapaStatus.Closed && !existing.SupplierEscalated)
            {
                existing.SupplierId = supplierId;
                existing.SupplierEscalated = true;
                existing.SupplierEscalatedAt = now.AddDays(-1);
                var escalatorName = await _db.Users.AsNoTracking().Where(u => u.Id == existing.OwnerId).Select(u => u.Name).FirstOrDefaultAsync(cancellationToken) ?? "System";
                var supplierName = await _db.Suppliers.AsNoTracking().Where(s => s.Id == supplierId).Select(s => s.Name).FirstOrDefaultAsync(cancellationToken) ?? "";
                _db.AuditEvents.Add(new AuditEvent
                {
                    Id = Guid.NewGuid(),
                    At = now.AddDays(-1),
                    UserId = existing.OwnerId,
                    UserName = escalatorName,
                    EntityType = "Capa",
                    EntityId = existing.Id,
                    Action = "Escalated to supplier",
                    Text = $"CAPA {existing.Number} escalated to the supplier {supplierName}."
                });
            }
            return;
        }
        var inspection = shared.First(i => i.Id == defect.InspectionId);
        var owner = inspection.ApprovedById!.Value;
        var ownerName = await _db.Users.AsNoTracking().Where(u => u.Id == owner).Select(u => u.Name).FirstOrDefaultAsync(cancellationToken) ?? "System";
        var key = "CAPA-" + now.Year;
        var sequence = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, cancellationToken);
        if (sequence is null)
        {
            sequence = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(sequence);
        }
        sequence.Last++;
        var created = now.AddDays(-2);
        var description = defect.Description.Length <= 200 ? defect.Description : defect.Description[..200];
        var capa = new Capa
        {
            Id = Guid.NewGuid(),
            Number = $"CAPA-{now.Year}-{sequence.Last:D5}",
            SiteId = inspection.SiteId,
            InspectionId = inspection.Id,
            DefectId = defect.Id,
            SupplierId = supplierId,
            Title = description,
            Problem = $"Defect from incoming inspection {inspection.Number}: {defect.Description} ({defect.Quantity:0.##} pcs). Please send your root cause analysis and corrective actions.",
            Severity = defect.Severity,
            OwnerId = owner,
            DueDate = DateOnly.FromDateTime(now).AddDays(21),
            Status = CapaStatus.Open,
            SupplierEscalated = true,
            SupplierEscalatedAt = created.AddHours(1),
            CreatedAt = created,
            CreatedById = owner,
            UpdatedAt = created
        };
        _db.Capas.Add(capa);
        _db.CapaActions.Add(new CapaAction
        {
            Id = Guid.NewGuid(),
            CapaId = capa.Id,
            Kind = CapaActionKind.Containment,
            Description = "Block the affected delivery and check the stock at DAFA.",
            OwnerId = owner,
            DueDate = DateOnly.FromDateTime(now).AddDays(3),
            CreatedAt = created.AddHours(2),
            CreatedById = owner
        });
        _db.AuditEvents.Add(new AuditEvent
        {
            Id = Guid.NewGuid(),
            At = created,
            UserId = owner,
            UserName = ownerName,
            EntityType = "Capa",
            EntityId = capa.Id,
            Action = "Created",
            Text = $"CAPA {capa.Number} raised (demo data): {capa.Title}."
        });
    }
}
