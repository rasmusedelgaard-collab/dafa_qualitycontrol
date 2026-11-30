using Dafa.Quality.Core.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// Release 4, batch F demo data on top of the demo history: a re-inspection pair, a supplier on
/// tightened sampling, an inspection waiting for a second approval, concessions, NCR review boards
/// and NCRs in every status. Only with Seed:DemoHistory=true and only while there are no NCRs.
/// </summary>
public sealed partial class DatabaseInitializer
{
    private async Task SeedDemoFlowAsync(CancellationToken cancellationToken)
    {
        if (!_configuration.GetValue("Seed:DemoHistory", false)
            || await _db.Ncrs.AnyAsync(cancellationToken)
            || !await _db.Inspections.AnyAsync(cancellationToken))
        {
            return;
        }
        var users = await _db.Users.AsNoTracking().ToListAsync(cancellationToken);
        Guid? UserId(string email) => users.FirstOrDefault(u => u.Email == email)?.Id;
        if (UserId("mette.holm@example.com") is not Guid mette || UserId("jonas.berg@example.com") is not Guid jonas
            || UserId("freja.lund@example.com") is not Guid freja || UserId("anna.kowalska@example.com") is not Guid anna
            || UserId("piotr.nowak@example.com") is not Guid piotr || UserId("giulia.rossi@example.com") is not Guid giulia
            || UserId("sara.dahl@example.com") is not Guid sara)
        {
            return;
        }
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now);
        var suppliers = await _db.Suppliers.AsNoTracking().ToListAsync(cancellationToken);
        var inspections = await _db.Inspections.ToListAsync(cancellationToken);
        var defects = await _db.Defects.ToListAsync(cancellationToken);

        async Task<NumberSequence> SequenceAsync(string key)
        {
            var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, cancellationToken);
            if (seq is null)
            {
                seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
                _db.Sequences.Add(seq);
            }
            return seq;
        }

        void Audit(string type, Guid id, Guid user, DateTime at, string action, string text, Guid site) => _db.AuditEvents.Add(new AuditEvent
        {
            Id = Guid.NewGuid(),
            At = at,
            UserId = user,
            UserName = users.First(u => u.Id == user).Name,
            EntityType = type,
            EntityId = id,
            Action = action,
            Text = text + " (demo data)",
            SiteId = site
        });

        // NCR review boards for Denmark and Poland; the other sites use their QC managers.
        _db.NcrBoardMembers.AddRange(
            new NcrBoardMember { Id = Guid.NewGuid(), SiteId = SiteDk, Role = BoardRole.Quality, UserId = mette },
            new NcrBoardMember { Id = Guid.NewGuid(), SiteId = SiteDk, Role = BoardRole.Production, UserId = freja },
            new NcrBoardMember { Id = Guid.NewGuid(), SiteId = SiteDk, Role = BoardRole.Purchasing, UserId = sara },
            new NcrBoardMember { Id = Guid.NewGuid(), SiteId = SitePl, Role = BoardRole.Quality, UserId = anna },
            new NcrBoardMember { Id = Guid.NewGuid(), SiteId = SitePl, Role = BoardRole.Production, UserId = piotr });

        // 1. Re-inspection pair: a failed lot at Denmark, inspected again after rework and passed.
        var failed = inspections
            .Where(i => i.SiteId == SiteDk && i.Status == InspectionStatus.Approved && i.Result == InspectionResult.Fail && i.ApprovedAt < now.AddDays(-3))
            .OrderByDescending(i => i.ApprovedAt).FirstOrDefault();
        Inspection? reinspection = null;
        if (failed is not null)
        {
            var qc = await SequenceAsync("QC-" + now.Year);
            qc.Last++;
            var start = failed.ApprovedAt!.Value.AddDays(1);
            reinspection = new Inspection
            {
                Id = Guid.NewGuid(),
                Number = $"QC-{now.Year}-{qc.Last:D5}",
                OriginalInspectionId = failed.Id,
                SiteId = failed.SiteId,
                InspectionTypeId = failed.InspectionTypeId,
                OrderId = failed.OrderId,
                OrderKind = failed.OrderKind,
                OrderNo = failed.OrderNo,
                ItemNo = failed.ItemNo,
                ItemName = failed.ItemName,
                CustomerName = failed.CustomerName,
                ProductTypeId = failed.ProductTypeId,
                SupplierId = failed.SupplierId,
                TemplateId = failed.TemplateId,
                TemplateFamilyId = failed.TemplateFamilyId,
                TemplateVersion = failed.TemplateVersion,
                TemplateName = failed.TemplateName,
                TemplateSnapshotJson = failed.TemplateSnapshotJson,
                LotSize = failed.LotSize,
                SampleSize = failed.SampleSize,
                SamplingPlanJson = failed.SamplingPlanJson,
                SamplingSeverity = failed.SamplingSeverity,
                InspectorId = failed.InspectorId,
                CreatedAt = start,
                SubmittedAt = start.AddHours(2),
                ApprovedAt = start.AddHours(5),
                ApprovedById = failed.ApprovedById ?? mette,
                Status = InspectionStatus.Approved,
                ComputedResult = InspectionResult.Pass,
                Result = InspectionResult.Pass,
                UpdatedAt = start.AddHours(5)
            };
            _db.Inspections.Add(reinspection);
            var answers = await _db.Answers.AsNoTracking().Where(a => a.InspectionId == failed.Id).ToListAsync(cancellationToken);
            _db.Answers.AddRange(answers.Select(a => new InspectionAnswer
            {
                Id = Guid.NewGuid(),
                InspectionId = reinspection.Id,
                ItemId = a.ItemId,
                Outcome = AnswerOutcome.Pass,
                NumberValue = a.NumberValue,
                TextValue = a.TextValue,
                Choices = a.Choices,
                AnsweredAt = start.AddMinutes(40),
                AnsweredById = a.AnsweredById
            }));
            foreach (var d in defects.Where(d => d.InspectionId == failed.Id && d.Disposition is Disposition.Reject or Disposition.Accept))
            {
                d.Disposition = Disposition.Rework;
            }
            Audit("Inspection", reinspection.Id, mette, start, "Re-inspection started", $"Re-inspection {reinspection.Number} of {failed.Number} after rework.", failed.SiteId);
        }

        // 2. The weaker supplier is on tightened sampling for incoming goods: two of its last five lots were rejected.
        var weak = suppliers.FirstOrDefault(s => s.Number == "S-1002");
        if (weak is not null)
        {
            var lots = inspections
                .Where(i => i.SupplierId == weak.Id && i.InspectionTypeId == TypeIncoming && i.OriginalInspectionId == null && i.Status == InspectionStatus.Approved)
                .OrderBy(i => i.ApprovedAt).TakeLast(6).ToList();
            var productType = lots.LastOrDefault()?.ProductTypeId;
            var state = new AqlSwitchState
            {
                Id = Guid.NewGuid(),
                SupplierId = weak.Id,
                ProductTypeId = productType,
                InspectionTypeId = TypeIncoming,
                Severity = AqlSeverity.Tightened,
                RecentLots = "",
                TightenedAccepted = 1,
                LotCount = Math.Max(lots.Count, 6),
                LastLotAt = lots.LastOrDefault()?.ApprovedAt ?? now.AddDays(-4),
                CreatedAt = now.AddDays(-150),
                UpdatedAt = now.AddDays(-4)
            };
            _db.AqlSwitchStates.Add(state);
            var at = now.AddDays(-30);
            var marks = new[] { true, false, true, false, true };
            for (var k = 0; k < marks.Length; k++)
            {
                var lot = k < lots.Count ? lots[k] : null;
                var before = k < 3 ? AqlSeverity.Normal : AqlSeverity.Tightened;
                var after = k < 3 ? AqlSeverity.Normal : AqlSeverity.Tightened;
                if (k == 3)
                {
                    before = AqlSeverity.Normal;
                }
                _db.AqlSwitchEvents.Add(new AqlSwitchEvent
                {
                    Id = Guid.NewGuid(),
                    StateId = state.Id,
                    At = (lot?.ApprovedAt ?? at).AddDays(lot is null ? k * 5 : 0),
                    Kind = "Lot",
                    InspectionId = lot?.Id,
                    InspectionNumber = lot?.Number,
                    Accepted = marks[k],
                    SeverityBefore = before,
                    SeverityAfter = after,
                    Text = marks[k] ? "Lot accepted." : "Lot rejected."
                });
                if (k == 3)
                {
                    _db.AqlSwitchEvents.Add(new AqlSwitchEvent
                    {
                        Id = Guid.NewGuid(),
                        StateId = state.Id,
                        At = (lot?.ApprovedAt ?? at).AddDays(lot is null ? k * 5 : 0).AddSeconds(1),
                        Kind = "Switch",
                        InspectionId = lot?.Id,
                        InspectionNumber = lot?.Number,
                        SeverityBefore = AqlSeverity.Normal,
                        SeverityAfter = AqlSeverity.Tightened,
                        Text = "2 of the last 5 lots were rejected: switched to tightened inspection."
                    });
                }
            }
        }

        // 3. An inspection waiting for a second approval: the first approver changed the result to a better one.
        var waiting = inspections
            .Where(i => i.SiteId == SiteDk && i.Status == InspectionStatus.Submitted)
            .OrderByDescending(i => i.SubmittedAt).FirstOrDefault();
        if (waiting is not null)
        {
            var firstAt = (waiting.SubmittedAt ?? now).AddMinutes(45);
            if (firstAt > now)
            {
                firstAt = now.AddMinutes(-5);
            }
            if (waiting.ComputedResult == InspectionResult.Pass)
            {
                waiting.ComputedResult = InspectionResult.ConditionalPass;
            }
            waiting.Result = InspectionResult.Pass;
            waiting.OverrideComment = "Marks are on the packaging only; the parts themselves are fine.";
            waiting.Status = InspectionStatus.SecondApproval;
            waiting.SecondApprovalReasons = "Override";
            waiting.UpdatedAt = firstAt;
            _db.Approvals.Add(new ApprovalRecord { Id = Guid.NewGuid(), EntityType = "Inspection", EntityId = waiting.Id, Level = 1, Decision = "Approved", Result = InspectionResult.Pass, UserId = mette, At = firstAt, Comment = waiting.OverrideComment });
            Audit("Inspection", waiting.Id, mette, firstAt, "First approval", $"Inspection {waiting.Number} approved as Pass; waiting for a second approval (result changed to a better one).", waiting.SiteId);
        }

        // 4. Concessions: one waiting for approval at Poland, one approved at Denmark.
        var con = await SequenceAsync("CON-" + now.Year);
        Concession AddConcession(Guid site, Guid requester, Guid? supplier, string itemNo, string itemName, string lotNo, decimal qty, string deviation, string reason, ConcessionStatus status, int daysAgo)
        {
            con.Last++;
            var created = now.AddDays(-daysAgo);
            var c = new Concession
            {
                Id = Guid.NewGuid(),
                Number = $"CON-{now.Year}-{con.Last:D5}",
                SiteId = site,
                SupplierId = supplier,
                ItemNo = itemNo,
                ItemName = itemName,
                LotNo = lotNo,
                Quantity = qty,
                Deviation = deviation,
                Reason = reason,
                ValidUntil = today.AddDays(30),
                ValidQuantity = qty,
                Status = status,
                CreatedAt = created,
                RequestedById = requester,
                UpdatedAt = created
            };
            _db.Concessions.Add(c);
            Audit("Concession", c.Id, requester, created, "Requested", $"Concession {c.Number} requested: {deviation}", site);
            return c;
        }
        var vistula = suppliers.FirstOrDefault(s => s.Number == "S-1004");
        AddConcession(SitePl, piotr, vistula?.Id, "PU-FOAM-45", "Polyurethane foam sheet 45 Shore 00", "L-24117", 320m,
            "Hardness 41–43 Shore 00 against 45 ± 3 on one delivery.",
            "Used for packaging inserts where hardness is not critical; a new delivery takes three weeks.", ConcessionStatus.Requested, 1);
        var approvedCon = AddConcession(SiteDk, jonas, weak?.Id, "OR-40-NBR", "O-ring 40 mm NBR", "B-8812", 1200m,
            "Flash on the parting line up to 0.15 mm against 0.10 mm.",
            "Customer accepts the flash for this order; parts pass the leak test.", ConcessionStatus.Approved, 9);
        approvedCon.CustomerApprovalNeeded = true;
        approvedCon.CustomerReference = "Customer e-mail 2026-11-20";
        approvedCon.DecidedAt = now.AddDays(-8);
        approvedCon.DecisionComment = "Approved for this lot only.";
        _db.Approvals.Add(new ApprovalRecord { Id = Guid.NewGuid(), EntityType = "Concession", EntityId = approvedCon.Id, Level = 1, Decision = "Approved", UserId = mette, At = now.AddDays(-8).AddHours(-3), Comment = "Leak test passed on 50 parts." });
        _db.Approvals.Add(new ApprovalRecord { Id = Guid.NewGuid(), EntityType = "Concession", EntityId = approvedCon.Id, Level = 2, Decision = "Approved", UserId = sara, At = now.AddDays(-8), Comment = "Approved for this lot only." });

        // 5. NCRs in every status.
        var ncrSeq = await SequenceAsync("NCR-" + now.Year);
        Ncr AddNcr(Guid site, Guid creator, Inspection? from, Defect? defect, string itemNo, string itemName, decimal qty, string location, string description, NcrStatus status, int daysAgo)
        {
            ncrSeq.Last++;
            var created = now.AddDays(-daysAgo);
            var n = new Ncr
            {
                Id = Guid.NewGuid(),
                Number = $"NCR-{now.Year}-{ncrSeq.Last:D5}",
                SiteId = site,
                InspectionId = from?.Id,
                DefectId = defect?.Id,
                SupplierId = defect?.SupplierId ?? from?.SupplierId,
                OrderNo = from?.OrderNo ?? "",
                ItemNo = from?.ItemNo ?? itemNo,
                ItemName = from?.ItemName ?? itemName,
                Quantity = qty,
                Location = location,
                HeldSince = DateOnly.FromDateTime(created),
                Description = description,
                Status = status,
                CreatedAt = created,
                CreatedById = creator,
                UpdatedAt = created
            };
            _db.Ncrs.Add(n);
            Audit("Ncr", n.Id, creator, created, "Created", $"NCR {n.Number} raised: {description}", site);
            return n;
        }
        void Review(Ncr n, BoardRole role, Guid user, Disposition? recommendation, string? comment, int? daysAgo)
        {
            _db.NcrReviews.Add(new NcrReview
            {
                Id = Guid.NewGuid(),
                NcrId = n.Id,
                Role = role,
                UserId = user,
                Recommendation = recommendation,
                Comment = comment,
                RespondedAt = daysAgo is int d ? now.AddDays(-d) : null
            });
        }

        // Open: from a defect on hold at Denmark.
        var dkFrom = inspections.Where(i => i.SiteId == SiteDk && i.Status == InspectionStatus.Approved && i.Id != failed?.Id)
            .Join(defects, i => i.Id, d => d.InspectionId, (i, d) => (Inspection: i, Defect: d))
            .OrderByDescending(x => x.Inspection.ApprovedAt).FirstOrDefault();
        if (dkFrom.Defect is not null)
        {
            dkFrom.Defect.Disposition = Disposition.Hold;
        }
        AddNcr(SiteDk, jonas, dkFrom.Inspection, dkFrom.Defect, "RS-40", "Rotary seal 40 mm", dkFrom.Defect is { Quantity: > 0 } held ? held.Quantity * 50 : 400m,
            "Quarantine rack Q2", "Parts on hold after the inspection found the defect; the rest of the lot waits in quarantine.", NcrStatus.Open, 1);

        // In review: Poland, one of two board members has answered.
        var plReview = AddNcr(SitePl, anna, null, null, "PU-FOAM-45", "Polyurethane foam sheet 45 Shore 00", 640m, "Warehouse B, bay 7",
            "Second delivery with hardness at the lower limit; held until the board decides.", NcrStatus.InReview, 4);
        plReview.SupplierId = vistula?.Id;
        Review(plReview, BoardRole.Quality, anna, Disposition.ReturnToSupplier, "Second time this quarter; return and ask for a test report.", 2);
        Review(plReview, BoardRole.Production, piotr, null, null, null);

        // Decided: Denmark, rework, all board members answered.
        var decided = AddNcr(SiteDk, mette, null, null, "GK-120", "Die-cut gasket 120 mm", 900m, "Production hall, line 3",
            "Burrs on the inner edge after the die was re-sharpened.", NcrStatus.Decided, 9);
        Review(decided, BoardRole.Quality, mette, Disposition.Rework, "Deburr by hand; 100 % visual check.", 8);
        Review(decided, BoardRole.Production, freja, Disposition.Rework, "Two operators can do it this week.", 8);
        Review(decided, BoardRole.Purchasing, sara, Disposition.Rework, null, 7);
        decided.Disposition = Disposition.Rework;
        decided.DecisionComment = "Rework on line 3, then re-inspect the lot.";
        decided.DecidedAt = now.AddDays(-7);
        decided.DecidedById = mette;

        // Closed: Italy, scrapped.
        var closed = AddNcr(SiteIt, giulia, null, null, "AD-LINER-2", "Adhesive gasket with release liner", 150m, "Dispatch area",
            "Adhesive transferred to the liner after storage above 30 °C.", NcrStatus.Closed, 30);
        Review(closed, BoardRole.Quality, giulia, Disposition.Scrap, "Cannot be restored.", 29);
        closed.Disposition = Disposition.Scrap;
        closed.DecisionComment = "Scrap the 150 pcs.";
        closed.DecidedAt = now.AddDays(-28);
        closed.DecidedById = giulia;
        closed.ClosureComment = "Scrapped; scrap note 2026-118.";
        closed.ClosedAt = now.AddDays(-26);
        closed.ClosedById = giulia;

        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation("Seeded demo re-inspections, sampling states, approvals, concessions and NCRs");
    }
}
