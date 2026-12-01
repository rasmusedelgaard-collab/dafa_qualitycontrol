using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// Release 4, batch H demo data (Seed:DemoHistory=true only, and only while there are no complaints):
/// photos of the latest demo defects (shown on their inspections), five customer complaints in every status (with
/// photos and links), the 8D report on the DK demo CAPA, and supplier self-inspections in every state
/// for the two demo supplier users (Vistula Foam S-1004 and Baltic Rubber S-1002).
/// </summary>
public sealed partial class DatabaseInitializer
{
    private async Task SeedDemoRecordsAsync(CancellationToken cancellationToken)
    {
        if (_files is null || !_configuration.GetValue("Seed:DemoHistory", false) || await _db.Complaints.AnyAsync(cancellationToken))
        {
            return;
        }
        var users = await _db.Users.AsNoTracking().ToListAsync(cancellationToken);
        Guid? UserId(string email) => users.FirstOrDefault(u => u.Email == email)?.Id;
        if (UserId("mette.holm@example.com") is not Guid mette || UserId("jonas.berg@example.com") is not Guid jonas
            || UserId("freja.lund@example.com") is not Guid freja || UserId("anna.kowalska@example.com") is not Guid anna
            || UserId("giulia.rossi@example.com") is not Guid giulia)
        {
            return;
        }
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now);
        var year = now.Year;

        void Audit(string type, Guid id, Guid? site, Guid user, DateTime at, string action, string text) => _db.AuditEvents.Add(new AuditEvent
        {
            Id = Guid.NewGuid(),
            At = at,
            UserId = user,
            UserName = users.FirstOrDefault(u => u.Id == user)?.Name ?? "",
            EntityType = type,
            EntityId = id,
            SiteId = site,
            Action = action,
            Text = text + " (demo data)"
        });

        async Task<string> Png(string folder, int seed, (byte R, byte G, byte B) colour)
        {
            var shade = (byte)(seed * 23 % 40);
            var bytes = DemoFiles.Png(320, 240, ((byte)Math.Min(255, colour.R + shade), (byte)Math.Min(255, colour.G + shade), (byte)Math.Min(255, colour.B + shade)));
            using var stream = new MemoryStream(bytes);
            return await _files!.SaveAsync(folder, "photo.png", "image/png", stream, cancellationToken);
        }

        // ----- P12: photos of the latest defects (those the demo suppliers can see first) -----
        var shared = await _db.Inspections.AsNoTracking().Where(i => i.SharedWithSupplierAt != null && i.SupplierId != null)
            .ToDictionaryAsync(i => i.Id, i => i.SupplierId!.Value, cancellationToken);
        var defects = await _db.Defects.AsNoTracking().OrderByDescending(d => d.CreatedAt).ToListAsync(cancellationToken);
        // Up to five per supplier the demo supplier users can see, then the latest of the rest.
        var pick = defects.Where(d => shared.TryGetValue(d.InspectionId, out var sid) && (d.SupplierId == null || d.SupplierId == sid))
            .GroupBy(d => shared[d.InspectionId])
            .SelectMany(g => g.Take(5))
            .ToList();
        pick.AddRange(defects.Where(d => !shared.ContainsKey(d.InspectionId)).Take(36 - pick.Count));
        var n = 0;
        foreach (var d in pick)
        {
            n++;
            var colour = d.Severity switch
            {
                Severity.Critical => ((byte)190, (byte)60, (byte)60),
                Severity.Major => ((byte)205, (byte)135, (byte)55),
                _ => ((byte)95, (byte)140, (byte)185)
            };
            var key = await Png($"inspections/{d.InspectionId:N}", n, colour);
            _db.Photos.Add(new InspectionPhoto
            {
                Id = Guid.NewGuid(),
                InspectionId = d.InspectionId,
                DefectId = d.Id,
                ItemId = d.ItemId,
                FileKey = key,
                ContentType = "image/png",
                Size = 0,
                Caption = d.Description.Length > 120 ? d.Description[..120] : d.Description,
                UploadedAt = d.CreatedAt.AddMinutes(2),
                UploadedById = d.CreatedById
            });
        }

        // ----- P07: the 8D report on the DK demo CAPA in progress -----
        var lip = await _db.Capas.Where(c => c.SiteId == SiteDk && c.Status == CapaStatus.InProgress).OrderBy(c => c.CreatedAt).FirstOrDefaultAsync(cancellationToken);
        if (lip is not null)
        {
            lip.EightD = true;
            var started = lip.StartedAt ?? lip.CreatedAt;
            var steps = new (DisciplineStatus Status, Guid Owner, int DueDays, string? Text)[]
            {
                (DisciplineStatus.Done, mette, -4, "Team: QC manager (lead), inspector and production lead of the deflashing line."),
                (DisciplineStatus.Done, mette, -4, lip.Problem),
                (DisciplineStatus.Done, jonas, -3, "Parts on hold sorted together with the finished-goods stock of the same week: 1,800 pcs sorted, 37 rejected."),
                (DisciplineStatus.Done, freja, 0, lip.RootCause),
                (DisciplineStatus.InProgress, freja, 2, "Replace the trimming knife; first-article check of 50 parts after each change."),
                (DisciplineStatus.NotStarted, freja, 6, null),
                (DisciplineStatus.NotStarted, mette, 9, null),
                (DisciplineStatus.NotStarted, mette, 10, null)
            };
            for (var i = 0; i < steps.Length; i++)
            {
                var s = steps[i];
                var due = DateOnly.FromDateTime(started).AddDays(Math.Max(0, 6 + s.DueDays));
                _db.CapaDisciplines.Add(new CapaDiscipline
                {
                    Id = Guid.NewGuid(),
                    CapaId = lip.Id,
                    Step = i + 1,
                    OwnerId = s.Owner,
                    DueDate = due > lip.DueDate ? lip.DueDate : due,
                    Status = s.Status,
                    Text = s.Text,
                    TeamUserIds = i == 0 ? $"|{mette}|{jonas}|{freja}|" : null,
                    CompletedAt = s.Status == DisciplineStatus.Done ? started.AddDays(i + 1) : null,
                    CompletedById = s.Status == DisciplineStatus.Done ? s.Owner : null,
                    UpdatedAt = started.AddDays(i + 1)
                });
            }
            lip.Version = Guid.NewGuid();
            Audit("Capa", lip.Id, lip.SiteId, mette, started.AddHours(3), "8D started", $"8D report started on {lip.Number}");
        }

        // ----- P18: customer complaints -----
        var ccKey = "CC-" + year;
        var ccSeq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == ccKey, cancellationToken);
        if (ccSeq is null)
        {
            ccSeq = new NumberSequence { Id = Guid.NewGuid(), Key = ccKey, Last = 0 };
            _db.Sequences.Add(ccSeq);
        }
        var finals = await _db.Inspections.AsNoTracking().Where(i => i.InspectionTypeId == TypeFinal && i.ApprovedAt != null)
            .OrderByDescending(i => i.ApprovedAt).Take(40).ToListAsync(cancellationToken);
        var defectTypes = await _db.DefectTypes.AsNoTracking().Where(t => t.IsActive).OrderBy(t => t.Code).ToListAsync(cancellationToken);
        Complaint AddComplaint(Guid site, string customer, string? reference, int receivedDaysAgo, string description, Severity severity, ComplaintStatus status, Guid owner, int responseDays, int defectIndex)
        {
            ccSeq.Last++;
            // Only a final inspection delivered to this complaint's own customer is linked. The demo
            // orders draw their customer per day, so taking the site's latest final regardless (and
            // its customer) gave the complaint a different customer from day to day.
            var source = finals.FirstOrDefault(i => i.SiteId == site && i.CustomerName == customer);
            var received = today.AddDays(-receivedDaysAgo);
            var c = new Complaint
            {
                Id = Guid.NewGuid(),
                Number = $"CC-{year}-{ccSeq.Last:D5}",
                SiteId = site,
                CustomerName = customer,
                CustomerReference = reference,
                ReceivedOn = received,
                OrderNo = source?.OrderNo ?? "",
                ItemNo = source?.ItemNo ?? "",
                ItemName = source?.ItemName ?? "",
                LotNo = source is null ? "" : "L" + source.Number[^5..],
                Quantity = 40 + defectIndex * 15,
                Unit = "pcs",
                DefectTypeId = defectTypes.Count == 0 ? null : defectTypes[defectIndex % defectTypes.Count].Id,
                Description = description,
                Severity = severity,
                Status = status,
                OwnerId = owner,
                ResponseDue = received.AddDays(responseDays),
                CreatedAt = received.ToDateTime(new TimeOnly(9, 30), DateTimeKind.Utc),
                CreatedById = owner,
                UpdatedAt = now
            };
            _db.Complaints.Add(c);
            if (source is not null)
            {
                _db.ComplaintInspections.Add(new ComplaintInspection { Id = Guid.NewGuid(), ComplaintId = c.Id, InspectionId = source.Id, LinkedAt = c.CreatedAt, LinkedById = owner });
                finals.Remove(source);
            }
            Audit("Complaint", c.Id, site, owner, c.CreatedAt, "Created", $"Complaint {c.Number} from {c.CustomerName} logged");
            return c;
        }
        var c1 = AddComplaint(SiteDk, "Nordic Ventilation A/S", "NV-RMA-2291", 2, "Gaskets in the last delivery are too short: the customer measured 3–4 mm under the drawing length on 40 pcs.",
            Severity.Major, ComplaintStatus.Open, jonas, 14, 0);
        var c2 = AddComplaint(SiteDk, "Scandi Appliances AB", "SA-QN-0457", 18, "Sealing lip damaged on rotary seals; leaking at the customer's end-of-line test.",
            Severity.Critical, ComplaintStatus.Investigating, mette, 14, 1);
        c2.CapaId = lip?.Id;
        Audit("Complaint", c2.Id, SiteDk, mette, c2.CreatedAt.AddHours(5), "Investigation started", $"Investigation of {c2.Number} started");
        var c3 = AddComplaint(SiteDk, "Harbour Marine Ltd.", null, 25, "Labels on two cartons show the wrong item number.",
            Severity.Minor, ComplaintStatus.Responded, jonas, 14, 2);
        // Round 3, batch B: a name typed before the customer list existed that matches no customer,
        // so the demo shows a complaint that is "not linked".
        c3.CustomerName = "Harbour Marine Service ApS";
        c3.Justified = true;
        c3.Response = "Confirmed: the label printer used an old template on one shift. Correct labels sent; the template has been locked.";
        c3.RespondedAt = now.AddDays(-15);
        var c4 = AddComplaint(SitePl, "Euro Window Systems GmbH", "EWS-2025-118", 40, "Foam strips sticking poorly on PVC profiles.",
            Severity.Major, ComplaintStatus.Closed, anna, 14, 3);
        c4.Justified = false;
        c4.Response = "Retained samples meet the peel-strength specification; the customer's profiles were not cleaned before application. Application guide sent.";
        c4.RespondedAt = now.AddDays(-30);
        c4.ClosedAt = now.AddDays(-28);
        c4.ClosedById = anna;
        c4.ClosureComment = "Customer accepted the answer.";
        AddComplaint(SiteIt, "Alpine Doors S.p.A.", "AD-RC-77", 5, "Visible colour difference between two batches of door seals.",
            Severity.Minor, ComplaintStatus.Open, giulia, 14, 4);
        var p = 0;
        foreach (var c in new[] { c1, c1, c2 })
        {
            p++;
            var key = await Png($"complaints/{c.Id:N}", p, ((byte)120, (byte)120, (byte)130));
            _db.ComplaintAttachments.Add(new ComplaintAttachment { Id = Guid.NewGuid(), ComplaintId = c.Id, FileKey = key, FileName = $"photo-{p}.png", ContentType = "image/png", Size = 0, Caption = p == 1 ? "Returned goods" : "Customer's photo", UploadedAt = c.CreatedAt.AddMinutes(10), UploadedById = c.OwnerId });
        }

        // ----- P15: supplier self-inspections for the two demo supplier users -----
        var template = (await _db.Templates.AsNoTracking().Where(t => t.Status == TemplateStatus.Published).OrderBy(t => t.Name).ToListAsync(cancellationToken))
            .FirstOrDefault(t => TemplateService.Ids(t.InspectionTypeIds).Contains(TypeIncoming));
        var suppliers = await _db.Suppliers.AsNoTracking().ToDictionaryAsync(s => s.Number, s => s.Id, cancellationToken);
        if (template is not null)
        {
            var siKey = "SSI-" + year;
            var siSeq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == siKey, cancellationToken);
            if (siSeq is null)
            {
                siSeq = new NumberSequence { Id = Guid.NewGuid(), Key = siKey, Last = 0 };
                _db.Sequences.Add(siSeq);
            }
            var content = TemplateContent.Parse(template.ContentJson);
            foreach (var item in content.AllItems)
            {
                if (item.Type == ItemTypes.Signature)
                {
                    item.Required = false;
                }
                foreach (var rule in item.Rules)
                {
                    rule.NotifyUserIds = new List<Guid>();
                    rule.NotifyRoles = new List<string>();
                }
            }
            var snapshot = content.ToJson();
            var orders = await _db.Orders.AsNoTracking().Where(o => o.Kind == OrderKind.Purchase).OrderBy(o => o.PlannedEnd).ToListAsync(cancellationToken);

            async Task Self(string supplierNumber, SelfInspectionStatus status, bool future, bool fail, ReliefKind relief, int index)
            {
                if (!suppliers.TryGetValue(supplierNumber, out var supplierId))
                {
                    return;
                }
                var supplierUser = users.FirstOrDefault(u => u.IsExternal && u.SupplierId == supplierId);
                var candidates = orders.Where(o => o.SupplierNumber == supplierNumber && (future ? o.PlannedEnd >= today : o.PlannedEnd < today)).ToList();
                var order = candidates.Count == 0 ? null : candidates[index % candidates.Count];
                var purchase = Providers.DemoOrderSource.Purchases.First(x => x.Number == supplierNumber);
                siSeq.Last++;
                var created = now.AddDays(future ? -2 - index : -12 - index);
                var site = order?.SiteId ?? SiteDk;
                var manager = site == SitePl ? anna : site == SiteIt ? giulia : mette;
                var s = new SupplierInspection
                {
                    Id = Guid.NewGuid(),
                    Number = $"SSI-{year}-{siSeq.Last:D5}",
                    SiteId = site,
                    SupplierId = supplierId,
                    InspectionTypeId = TypeIncoming,
                    TemplateId = template.Id,
                    TemplateFamilyId = template.FamilyId,
                    TemplateVersion = template.Version,
                    TemplateName = template.Name,
                    TemplateSnapshotJson = snapshot,
                    OrderNo = order?.OrderNo ?? $"DK-PU-SI{index:D3}",
                    ItemNo = order?.ItemNo ?? purchase.ItemNo,
                    ItemName = order?.ItemName ?? purchase.ItemName,
                    Quantity = order?.Quantity ?? 1200,
                    Unit = order?.Unit ?? purchase.Unit,
                    ShipDate = order?.PlannedEnd ?? today.AddDays(future ? 4 : -8),
                    DueDate = future ? today.AddDays(3 + index) : DateOnly.FromDateTime(created).AddDays(5),
                    Instructions = index == 0 ? "Please photograph the batch label and one cut sample." : null,
                    Status = status,
                    CreatedAt = created,
                    CreatedById = manager,
                    UpdatedAt = now
                };
                Audit("SupplierInspection", s.Id, site, manager, created, "Assigned", $"Self-inspection {s.Number} assigned for order {s.OrderNo}");
                var answered = status switch
                {
                    SelfInspectionStatus.Assigned => 0,
                    SelfInspectionStatus.InProgress => 2,
                    _ => int.MaxValue
                };
                if (answered > 0 && supplierUser is not null)
                {
                    s.StartedAt = created.AddDays(1);
                    var count = 0;
                    var failed = false;
                    foreach (var item in content.AllItems)
                    {
                        if (count >= answered)
                        {
                            break;
                        }
                        var answer = new SupplierInspectionAnswer { Id = Guid.NewGuid(), SupplierInspectionId = s.Id, ItemId = item.Id, Outcome = AnswerOutcome.Pass, AnsweredAt = s.StartedAt.Value.AddMinutes(10 + count), AnsweredById = supplierUser.Id };
                        switch (item.Type)
                        {
                            case ItemTypes.PassFail:
                                if (fail && !failed)
                                {
                                    answer.Outcome = AnswerOutcome.Fail;
                                    answer.Comment = "Surface marks on 6 of 50 sheets.";
                                    failed = true;
                                }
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
                        _db.SupplierInspectionAnswers.Add(answer);
                        count++;
                    }
                    if (status is not SelfInspectionStatus.InProgress)
                    {
                        s.Result = failed ? InspectionResult.Fail : InspectionResult.Pass;
                        s.PerformedBy = supplierUser.Name;
                        s.SubmittedAt = s.StartedAt.Value.AddHours(2);
                        s.SubmittedById = supplierUser.Id;
                        s.SupplierComment = failed ? "Six sheets with marks were set aside." : "Batch checked before loading.";
                        Audit("SupplierInspection", s.Id, site, supplierUser.Id, s.SubmittedAt.Value, "Submitted", $"Self-inspection {s.Number} submitted, result {s.Result}");
                        var key = await Png($"self-inspections/{s.Id:N}", index, ((byte)150, (byte)175, (byte)150));
                        _db.SupplierInspectionPhotos.Add(new SupplierInspectionPhoto { Id = Guid.NewGuid(), SupplierInspectionId = s.Id, FileKey = key, ContentType = "image/png", Size = 0, UploadedAt = s.SubmittedAt.Value.AddMinutes(-5), UploadedById = supplierUser.Id });
                    }
                    if (status is SelfInspectionStatus.Accepted or SelfInspectionStatus.Rejected)
                    {
                        s.ReviewedAt = s.SubmittedAt!.Value.AddHours(20);
                        s.ReviewedById = manager;
                        s.Relief = status == SelfInspectionStatus.Accepted ? relief : ReliefKind.None;
                        s.ReviewComment = status == SelfInspectionStatus.Rejected ? "Surface marks are not acceptable for this item: sort the lot before shipment." : null;
                        Audit("SupplierInspection", s.Id, site, manager, s.ReviewedAt.Value, status == SelfInspectionStatus.Accepted ? "Accepted" : "Rejected", $"Self-inspection {s.Number} {status.ToString().ToLowerInvariant()}");
                    }
                }
                _db.SupplierInspections.Add(s);
            }

            await Self("S-1004", SelfInspectionStatus.Assigned, true, false, ReliefKind.None, 0);
            await Self("S-1004", SelfInspectionStatus.InProgress, true, false, ReliefKind.None, 1);
            await Self("S-1004", SelfInspectionStatus.Submitted, true, false, ReliefKind.None, 2);
            await Self("S-1004", SelfInspectionStatus.Accepted, true, false, ReliefKind.Reduced, 3);
            await Self("S-1002", SelfInspectionStatus.Assigned, true, false, ReliefKind.None, 0);
            await Self("S-1002", SelfInspectionStatus.Rejected, false, true, ReliefKind.None, 1);
            await Self("S-1002", SelfInspectionStatus.Accepted, false, false, ReliefKind.Reduced, 2);
        }

        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation("Seeded demo complaints, 8D, self-inspections and defect photos");
    }
}
