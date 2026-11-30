using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// Demo supplier users (R3), DEMO DATA ONLY (Seed:DemoData with Auth:Mode=Dev): one user for
/// Vistula Foam (S-1004, which has the escalated demo CAPA) and one for Baltic Rubber Compounds
/// (S-1002). They sign in through the demo-user picker like everyone on the test site; they have
/// no password. When the demo history is there, the latest approved inspections of those two
/// suppliers are shared with them.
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
        }
        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation("Seeded demo supplier users");
    }
}
