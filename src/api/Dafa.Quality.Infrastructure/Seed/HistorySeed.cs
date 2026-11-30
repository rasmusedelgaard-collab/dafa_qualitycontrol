using System.Text.Json;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// Six months of finished demo inspections (with defects and a few returns) so the dashboards are
/// not empty on the test site. Only with Seed:DemoHistory=true (the test-site deploy sets it; tests
/// and local runs leave it off) and only while there are no inspections. Deterministic per day.
/// </summary>
public sealed partial class DatabaseInitializer
{
    private async Task SeedDemoHistoryAsync(CancellationToken cancellationToken)
    {
        if (!_configuration.GetValue("Seed:DemoHistory", false) || await _db.Inspections.AnyAsync(cancellationToken))
        {
            return;
        }
        var templates = await _db.Templates.AsNoTracking().Where(t => t.Status == TemplateStatus.Published).OrderBy(t => t.Name).ToListAsync(cancellationToken);
        var orders = await _db.Orders.AsNoTracking().OrderBy(o => o.OrderNo).ToListAsync(cancellationToken);
        var users = await _db.Users.AsNoTracking().ToListAsync(cancellationToken);
        var defectTypes = await _db.DefectTypes.AsNoTracking().Where(t => t.IsActive).OrderBy(t => t.Code).ToListAsync(cancellationToken);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, cancellationToken);
        var fx = await _db.FxRates.AsNoTracking().ToDictionaryAsync(f => f.Currency, f => f.RateToDkk, cancellationToken);
        var suppliers = await _db.Suppliers.AsNoTracking().ToListAsync(cancellationToken);
        var productTypes = await _db.ProductTypes.AsNoTracking().ToListAsync(cancellationToken);
        if (templates.Count == 0 || orders.Count == 0 || defectTypes.Count == 0)
        {
            return;
        }
        Guid? UserId(string email) => users.FirstOrDefault(u => u.Email == email)?.Id;
        var staff = new (Guid Site, Guid? Inspector, Guid? Manager, int Weight)[]
        {
            (SiteDk, UserId("jonas.berg@example.com"), UserId("mette.holm@example.com"), 4),
            (SitePl, UserId("piotr.nowak@example.com"), UserId("anna.kowalska@example.com"), 3),
            (SiteIt, UserId("giulia.rossi@example.com"), UserId("giulia.rossi@example.com"), 2),
            (SiteCn, UserId("li.wei@example.com"), UserId("li.wei@example.com"), 2)
        };
        var kinds = new[] { (Type: TypeIncoming, Kind: OrderKind.Purchase, Approval: true), (Type: TypeInLine, Kind: OrderKind.Production, Approval: false), (Type: TypeFinal, Kind: OrderKind.Production, Approval: true) };
        var random = new Random(20261129);
        // Materials, supplier attribution and the weaker supplier's extra defects come from a second
        // generator, so the inspections drawn from the first stay as they were.
        var extra = new Random(20261130);
        var weakSupplier = suppliers.FirstOrDefault(s => s.Number == "S-1002");
        var majorTypes = defectTypes.Where(t => t.DefaultSeverity != Severity.Minor).ToList();
        var now = DateTime.UtcNow;
        var made = new List<Inspection>();
        var answers = new List<InspectionAnswer>();
        var defects = new List<Defect>();
        var weighted = staff.SelectMany(s => Enumerable.Repeat(s, s.Weight)).ToArray();

        for (var n = 0; n < 110; n++)
        {
            var who = weighted[random.Next(weighted.Length)];
            var kind = kinds[random.Next(kinds.Length)];
            var template = templates.FirstOrDefault(t => TemplateService.Ids(t.InspectionTypeIds).Contains(kind.Type));
            var siteOrders = orders.Where(o => o.SiteId == who.Site && o.Kind == kind.Kind).ToList();
            if (template is null || siteOrders.Count == 0 || who.Inspector is not Guid inspectorId || who.Manager is not Guid managerId)
            {
                continue;
            }
            var order = siteOrders[random.Next(siteOrders.Count)];
            var settings = TemplateService.SamplingOf(template);
            var lot = Math.Clamp(Math.Round(order.Quantity), 50m, 10_000m);
            var plan = SamplingCalculator.Compute(settings, (int)lot);
            var snapshot = new TemplateSnapshot { Content = TemplateContent.Parse(template.ContentJson), Sampling = settings };
            var created = now.AddHours(-random.Next(6, 182 * 24));
            var inspection = new Inspection
            {
                Id = Guid.NewGuid(),
                SiteId = who.Site,
                InspectionTypeId = kind.Type,
                OrderId = order.Id,
                OrderKind = order.Kind,
                OrderNo = order.OrderNo,
                ItemNo = order.ItemNo,
                ItemName = order.ItemName,
                CustomerName = order.CustomerName,
                ProductTypeId = productTypes.FirstOrDefault(p => p.Code == order.ProductTypeCode)?.Id,
                SupplierId = suppliers.FirstOrDefault(s => s.Number == order.SupplierNumber)?.Id,
                TemplateId = template.Id,
                TemplateFamilyId = template.FamilyId,
                TemplateVersion = template.Version,
                TemplateName = template.Name,
                TemplateSnapshotJson = JsonSerializer.Serialize(snapshot, TemplateContent.Json),
                LotSize = lot,
                SampleSize = plan.SampleSize ?? 0,
                SamplingPlanJson = JsonSerializer.Serialize(plan, TemplateContent.Json),
                InspectorId = inspectorId,
                CreatedAt = created
            };

            // Answers: every item that can be answered without a file is answered as passed.
            var outcomes = new Dictionary<string, AnswerOutcome>();
            foreach (var item in snapshot.Content.AllItems)
            {
                var answer = new InspectionAnswer { Id = Guid.NewGuid(), InspectionId = inspection.Id, ItemId = item.Id, Outcome = AnswerOutcome.Pass, AnsweredAt = created.AddMinutes(20), AnsweredById = inspectorId };
                switch (item.Type)
                {
                    case ItemTypes.PassFail:
                        break;
                    case ItemTypes.Measurement:
                    case ItemTypes.Number:
                        answer.NumberValue = item.Nominal ?? (item.Min is decimal lo && item.Max is decimal hi ? (lo + hi) / 2 : item.Min ?? item.Max);
                        if (answer.NumberValue is null)
                        {
                            continue;
                        }
                        break;
                    case ItemTypes.Text:
                        answer.TextValue = "OK";
                        break;
                    case ItemTypes.SingleChoice:
                    case ItemTypes.MultiChoice:
                        var choice = item.Choices.FirstOrDefault(c => !c.IsFail);
                        if (choice is null)
                        {
                            continue;
                        }
                        answer.Choices = "|" + choice.Id + "|";
                        break;
                    default:
                        continue;
                }
                answers.Add(answer);
                outcomes[item.Id] = answer.Outcome;
            }

            // Defects: most lots are clean, some have minor marks, a few majors and rare criticals.
            // Types are drawn with a skew so the Pareto has a clear head.
            var site = sites[who.Site];
            var mine = new List<Defect>();
            var roll = random.NextDouble();
            var (severity, count, small, large) = roll < 0.62 ? (Severity.Minor, 0, true, false)
                : roll < 0.88 ? (Severity.Minor, 1 + random.Next(2), true, false)
                : roll < 0.95 ? (Severity.Major, 1, true, false)
                : roll < 0.985 ? (Severity.Major, 1 + random.Next(2), false, true)
                : (Severity.Critical, 1, false, false);
            var pool = defectTypes.Where(t => severity == Severity.Minor ? t.DefaultSeverity == Severity.Minor : t.DefaultSeverity != Severity.Minor).ToList();
            Defect Make(DefectType defectType, Severity defectSeverity, int qty, int order)
            {
                var defect = new Defect
                {
                    Id = Guid.NewGuid(),
                    InspectionId = inspection.Id,
                    SiteId = who.Site,
                    DefectTypeId = defectType.Id,
                    SupplierId = inspection.SupplierId,
                    Description = defectType.Name,
                    Severity = defectSeverity,
                    Quantity = qty,
                    Disposition = defectSeverity == Severity.Critical ? Disposition.Reject : defectSeverity == Severity.Major ? Disposition.Rework : Disposition.Accept,
                    Hours = Math.Round((decimal)(0.5 + random.NextDouble() * 3.5), 1),
                    HourlyRate = site.HourlyRate,
                    Currency = site.Currency,
                    CreatedAt = created.AddMinutes(30 + order),
                    CreatedById = inspectorId,
                    UpdatedAt = created.AddMinutes(30 + order)
                };
                // Scrapped or reworked parts cost material; on production orders some defects come
                // from a purchased component and are put on its supplier.
                if (defect.Disposition == Disposition.Reject || (defect.Disposition == Disposition.Rework && extra.NextDouble() < 0.6) || extra.NextDouble() < 0.12)
                {
                    defect.MaterialAmount = Math.Round(qty * site.HourlyRate * (decimal)(0.3 + extra.NextDouble() * 1.2), 2);
                }
                if (defect.SupplierId is null && suppliers.Count > 0 && extra.NextDouble() < 0.3)
                {
                    defect.SupplierId = suppliers[extra.Next(suppliers.Count)].Id;
                }
                defect.CostTotal = DefectService.Cost(defect.Hours, defect.HourlyRate, null, null, defect.MaterialAmount);
                defect.CostDkk = Math.Round(defect.CostTotal * fx.GetValueOrDefault(site.Currency, 0m), 2);
                return defect;
            }
            for (var d = 0; d < count && pool.Count > 0; d++)
            {
                var type = pool[(int)(pool.Count * Math.Pow(random.NextDouble(), 2.2))];
                var quantity = severity == Severity.Critical ? 1 : large ? 4 + random.Next(5) : small ? 1 + random.Next(2) : 1;
                mine.Add(Make(type, severity, quantity, d));
            }
            // One supplier delivers noticeably worse lots, so the scorecard has something to show.
            if (weakSupplier is not null && inspection.SupplierId == weakSupplier.Id && majorTypes.Count > 0 && extra.NextDouble() < 0.35)
            {
                mine.Add(Make(majorTypes[extra.Next(majorTypes.Count)], Severity.Major, 2 + extra.Next(3), mine.Count));
            }
            defects.AddRange(mine);
            inspection.ComputedResult = InspectionRules.Result(plan, InspectionRules.Counts(snapshot, plan, outcomes, mine));

            // Every eighth inspection is recent and still open; the rest are finished.
            var openRoll = random.NextDouble();
            var submitted = created.AddHours(1 + random.Next(20));
            var approved = kind.Approval ? submitted.AddHours(1 + random.Next(60)) : submitted;
            if (n % 8 == 0 || approved > now)
            {
                var start = now.AddHours(-(2 + random.Next(70)));
                inspection.CreatedAt = start;
                foreach (var answer in answers.Where(x => x.InspectionId == inspection.Id))
                {
                    answer.AnsweredAt = start.AddMinutes(20);
                }
                foreach (var defect in mine)
                {
                    defect.CreatedAt = start.AddMinutes(30);
                    defect.UpdatedAt = defect.CreatedAt;
                }
                inspection.Status = !kind.Approval || openRoll < 0.4 ? InspectionStatus.InProgress : openRoll < 0.8 ? InspectionStatus.Submitted : InspectionStatus.Returned;
                if (inspection.Status != InspectionStatus.InProgress)
                {
                    var sent = start.AddHours(1 + random.Next(4));
                    inspection.SubmittedAt = sent < now ? sent : now.AddMinutes(-30);
                    inspection.Result = inspection.ComputedResult;
                }
                if (inspection.Status == InspectionStatus.Returned)
                {
                    inspection.ReturnCount = 1;
                    inspection.ReturnComment = "Add the batch number and a photo of the label.";
                }
            }
            else
            {
                inspection.Status = InspectionStatus.Approved;
                inspection.SubmittedAt = submitted;
                inspection.ApprovedAt = approved;
                inspection.Result = inspection.ComputedResult;
                if (kind.Approval)
                {
                    inspection.ApprovedById = managerId;
                    inspection.ReturnCount = random.NextDouble() < 0.1 ? 1 : 0;
                    if (inspection.Result == InspectionResult.Fail && random.NextDouble() < 0.2)
                    {
                        inspection.Result = InspectionResult.ConditionalPass;
                        inspection.OverrideComment = "Accepted under deviation after sorting.";
                    }
                }
            }
            inspection.UpdatedAt = inspection.ApprovedAt ?? inspection.SubmittedAt ?? created;
            made.Add(inspection);
        }

        // Numbers in time order, per year, and the running sequence after them.
        foreach (var year in made.OrderBy(i => i.CreatedAt).GroupBy(i => i.CreatedAt.Year))
        {
            var seq = 0;
            foreach (var i in year)
            {
                i.Number = $"QC-{year.Key}-{++seq:D5}";
            }
            var key = "QC-" + year.Key;
            var existing = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, cancellationToken);
            if (existing is null)
            {
                _db.Sequences.Add(new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = seq });
            }
            else
            {
                existing.Last = Math.Max(existing.Last, seq);
            }
        }
        _db.Inspections.AddRange(made);
        _db.Answers.AddRange(answers);
        _db.Defects.AddRange(defects);
        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation("Seeded {Count} demo inspections for the dashboards", made.Count);
    }
}
