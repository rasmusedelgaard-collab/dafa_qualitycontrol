using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// A handful of demo CAPAs in every status (one due soon, one overdue, one waiting for verification,
/// one closed) while there are none. Linked to a failed demo inspection and its defect when the demo
/// history is there; standalone otherwise (tests and local runs).
/// </summary>
public sealed partial class DatabaseInitializer
{
    private async Task SeedDemoCapasAsync(CancellationToken cancellationToken)
    {
        if (await _db.Capas.AnyAsync(cancellationToken))
        {
            return;
        }
        var users = await _db.Users.AsNoTracking().ToListAsync(cancellationToken);
        Guid? UserId(string email) => users.FirstOrDefault(u => u.Email == email)?.Id;
        var mette = UserId("mette.holm@example.com");
        var jonas = UserId("jonas.berg@example.com");
        var freja = UserId("freja.lund@example.com");
        var anna = UserId("anna.kowalska@example.com");
        var piotr = UserId("piotr.nowak@example.com");
        var giulia = UserId("giulia.rossi@example.com");
        var li = UserId("li.wei@example.com");
        if (mette is null || jonas is null || freja is null || anna is null || piotr is null || giulia is null || li is null)
        {
            return;
        }
        var suppliers = await _db.Suppliers.AsNoTracking().ToDictionaryAsync(s => s.Number, s => s.Id, cancellationToken);
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now);
        var year = now.Year;
        var key = "CAPA-" + year;
        var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, cancellationToken);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        NumberSequence sequence = seq;

        // A failed demo inspection at DK with a defect, when the history seed made one.
        var dkDefects = await _db.Defects.AsNoTracking().Where(d => d.SiteId == SiteDk).ToListAsync(cancellationToken);
        var dkDefect = dkDefects.OrderByDescending(d => d.Severity).ThenByDescending(d => d.CreatedAt).FirstOrDefault();

        Capa Add(Guid site, string title, string problem, Severity severity, Guid owner, Guid creator, int dueInDays, CapaStatus status, int createdDaysAgo)
        {
            sequence.Last++;
            var created = now.AddDays(-createdDaysAgo);
            var capa = new Capa
            {
                Id = Guid.NewGuid(),
                Number = $"CAPA-{year}-{sequence.Last:D5}",
                SiteId = site,
                Title = title,
                Problem = problem,
                Severity = severity,
                OwnerId = owner,
                DueDate = today.AddDays(dueInDays),
                Status = status,
                CreatedAt = created,
                CreatedById = creator,
                UpdatedAt = created,
                StartedAt = status == CapaStatus.Open ? null : created.AddDays(1)
            };
            _db.Capas.Add(capa);
            var creatorName = users.First(u => u.Id == creator).Name;
            _db.AuditEvents.Add(new AuditEvent
            {
                Id = Guid.NewGuid(),
                At = created,
                UserId = creator,
                UserName = creatorName,
                EntityType = "Capa",
                EntityId = capa.Id,
                Action = "Created",
                Text = $"CAPA {capa.Number} raised (demo data): {title}."
            });
            return capa;
        }

        void Act(Capa capa, CapaActionKind kind, string description, Guid owner, int dueInDays, int? doneDaysAgo = null, string? note = null)
        {
            _db.CapaActions.Add(new CapaAction
            {
                Id = Guid.NewGuid(),
                CapaId = capa.Id,
                Kind = kind,
                Description = description,
                OwnerId = owner,
                DueDate = today.AddDays(dueInDays),
                CreatedAt = capa.CreatedAt.AddHours(2),
                CreatedById = capa.OwnerId,
                CompletedAt = doneDaysAgo is int d ? now.AddDays(-d) : null,
                CompletedById = doneDaysAgo is null ? null : owner,
                CompletionNote = note
            });
        }

        // 1. DK, in progress: from the latest defect of the demo history, else standalone.
        var lip = Add(SiteDk, dkDefect is null ? "Damaged sealing lip on rotary seals" : Cut(dkDefect.Description, 200),
            dkDefect is null
                ? "Final inspection found nicks on the sealing lip of 40 mm rotary seals (12 of 200 sampled). Parts were put on hold."
                : $"Defect from the final inspection: {dkDefect.Description} ({dkDefect.Quantity:0.##} pcs).",
            dkDefect?.Severity ?? Severity.Major, mette.Value, mette.Value, 10, CapaStatus.InProgress, 6);
        if (dkDefect is not null)
        {
            lip.DefectId = dkDefect.Id;
            lip.InspectionId = dkDefect.InspectionId;
            lip.SupplierId = dkDefect.SupplierId;
        }
        lip.RootCause = "Worn trimming knife on the deflashing station; the knife change interval was not followed on the night shift.";
        Act(lip, CapaActionKind.Containment, "Sort the parts on hold and the finished-goods stock of the same week.", jonas.Value, -3, 4, "1,800 pcs sorted, 37 rejected.");
        Act(lip, CapaActionKind.Corrective, "Replace the trimming knife and check the first 50 parts.", freja.Value, 2);
        Act(lip, CapaActionKind.Preventive, "Add the knife change to the shift checklist with a counter on the station.", mette.Value, 9);

        // 2. DK, open and due soon: just raised.
        Add(SiteDk, "Wrong labels on outgoing pallets",
            "Two pallets for the same customer were shipped with the label of another item number. Found by the customer at goods receipt.",
            Severity.Major, jonas.Value, mette.Value, 2, CapaStatus.Open, 1);

        // 3. PL, waiting for verification: supplier issue, escalated.
        var hardness = Add(SitePl, "Foam hardness below specification from supplier",
            "Incoming inspection measured 38–41 Shore 00 against 45 ± 5 on three deliveries of polyurethane foam.",
            Severity.Major, anna.Value, anna.Value, 5, CapaStatus.Verification, 20);
        hardness.SupplierId = suppliers.TryGetValue("S-1004", out var vistula) ? vistula : null;
        hardness.SupplierEscalated = hardness.SupplierId is not null;
        hardness.SupplierEscalatedAt = hardness.SupplierId is null ? null : now.AddDays(-18);
        hardness.SupplierReference = hardness.SupplierId is null ? null : "8D-2025-117";
        hardness.RootCause = "The supplier changed the catalyst batch without notice; curing time was too short for the new batch.";
        hardness.SubmittedAt = now.AddDays(-1);
        hardness.VerificationNote = "Last four deliveries measured 44–47 Shore 00.";
        Act(hardness, CapaActionKind.Containment, "Block the remaining stock of the three deliveries and use the safety stock.", piotr.Value, -15, 18);
        Act(hardness, CapaActionKind.Corrective, "Supplier to adjust curing time and send a test report with each delivery.", anna.Value, -5, 6, "Test reports received with the last four deliveries.");
        Act(hardness, CapaActionKind.Preventive, "Add Shore hardness to the incoming checklist for this supplier for six months.", anna.Value, -2, 3);

        // 4. IT, closed.
        var closed = Add(SiteIt, "Adhesive residue on release liner",
            "Customer complaint: adhesive transfers to the release liner on die-cut gaskets after storage.",
            Severity.Minor, giulia.Value, giulia.Value, -20, CapaStatus.Closed, 45);
        closed.RootCause = "Storage temperature above 30 °C in the summer months in the dispatch area.";
        closed.SubmittedAt = now.AddDays(-22);
        closed.ClosedAt = now.AddDays(-20);
        closed.ClosedById = giulia.Value;
        closed.ClosureComment = "No residue found on the last six weeks of production; dispatch area now air-conditioned.";
        Act(closed, CapaActionKind.Corrective, "Move finished gaskets to the air-conditioned store.", giulia.Value, -30, 32);
        Act(closed, CapaActionKind.Preventive, "Add a temperature logger to the dispatch area with an alarm at 28 °C.", giulia.Value, -25, 26);

        // 5. CN, overdue.
        var cn = Add(SiteCn, "Dimensional deviation on die-cut foam parts",
            "In-line check found outer diameter 0.4 mm above tolerance on two production orders.",
            Severity.Major, li.Value, li.Value, -4, CapaStatus.InProgress, 25);
        Act(cn, CapaActionKind.Containment, "100 % check of the two orders before shipment.", li.Value, -20, 22);
        Act(cn, CapaActionKind.Corrective, "Re-make the cutting die with compensation for material shrinkage.", li.Value, -6);

        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation("Seeded demo CAPAs");
    }

    private static string Cut(string text, int max) => text.Length <= max ? text : text[..max];
}
