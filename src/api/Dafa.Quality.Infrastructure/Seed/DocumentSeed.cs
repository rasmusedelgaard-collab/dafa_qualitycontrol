using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Documents;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// Release 4, batch G (D1) demo data: instruction documents in every state (approved, a revision
/// in review waiting for approval, a periodic review due, a draft, a retired one), linked to the
/// demo product types, inspection types and an item, with generated PDF and PNG files, read
/// acknowledgements (one new revision the demo inspectors have not read yet) and two "How to check"
/// page links in the demo checklists. Only with Seed:DemoHistory=true and only while there are no documents.
/// </summary>
public sealed partial class DatabaseInitializer
{
    private async Task SeedDemoDocumentsAsync(CancellationToken cancellationToken)
    {
        if (_files is null || !_configuration.GetValue("Seed:DemoHistory", false) || await _db.Documents.AnyAsync(cancellationToken))
        {
            return;
        }
        var users = await _db.Users.AsNoTracking().ToListAsync(cancellationToken);
        Guid? UserId(string email) => users.FirstOrDefault(u => u.Email == email)?.Id;
        if (UserId("mette.holm@example.com") is not Guid mette || UserId("jonas.berg@example.com") is not Guid jonas
            || UserId("freja.lund@example.com") is not Guid freja || UserId("anna.kowalska@example.com") is not Guid anna
            || UserId("piotr.nowak@example.com") is not Guid piotr || UserId("giulia.rossi@example.com") is not Guid giulia
            || UserId("sara.dahl@example.com") is not Guid sara || UserId("li.wei@example.com") is not Guid liWei)
        {
            return;
        }
        var productTypes = await _db.ProductTypes.AsNoTracking().ToDictionaryAsync(p => p.Code, p => p.Id, cancellationToken);
        var gasketItem = await _db.Items.AsNoTracking().Where(i => i.Number == "30-1108").Select(i => (Guid?)i.Id).FirstOrDefaultAsync(cancellationToken);
        var now = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(now);
        var counters = new Dictionary<string, int>();

        void Audit(Guid docId, Guid? site, Guid user, DateTime at, string action, string text) => _db.AuditEvents.Add(new AuditEvent
        {
            Id = Guid.NewGuid(),
            At = at,
            UserId = user,
            UserName = users.First(u => u.Id == user).Name,
            EntityType = "Document",
            EntityId = docId,
            SiteId = site,
            Action = action,
            Text = text + " (demo data)"
        });

        InstructionDocument Doc(string site, Guid? siteId, string title, DocumentKind kind, Guid owner, bool share = false, params Guid[] usedAt)
        {
            counters[site] = counters.GetValueOrDefault(site) + 1;
            var d = new InstructionDocument
            {
                Id = Guid.NewGuid(),
                Number = $"DOC-{site}-{counters[site]:D4}",
                Title = title,
                Kind = kind,
                SiteId = siteId,
                UsedAtSiteIds = DocumentRules.Store(usedAt),
                OwnerId = owner,
                ShareWithSupplier = share,
                ReviewMonths = DocumentRules.DefaultReviewMonths,
                CreatedAt = now.AddDays(-400),
                CreatedById = owner,
                UpdatedAt = now
            };
            _db.Documents.Add(d);
            Audit(d.Id, siteId, owner, d.CreatedAt, "Created", $"Document {d.Number} \"{title}\" created");
            return d;
        }

        async Task<DocumentRevision> Rev(InstructionDocument d, string label, int seq, RevisionStatus status, Guid by, int uploadedDaysAgo, int? effectiveDaysAgo, string note,
            byte[] file, string type, Guid? approvedBy = null, RevisionChangeKind change = RevisionChangeKind.Content, DateTime? superseded = null, bool polish = false)
        {
            var created = now.AddDays(-uploadedDaysAgo);
            var r = new DocumentRevision
            {
                Id = Guid.NewGuid(),
                DocumentId = d.Id,
                Revision = label,
                Sequence = seq,
                Status = status,
                ChangeKind = change,
                ChangeNote = note,
                CreatedAt = created,
                CreatedById = by,
                SubmittedAt = status == RevisionStatus.Draft ? null : created.AddHours(2),
                ApprovedAt = effectiveDaysAgo is int e ? now.AddDays(-e - 3) : null,
                ApprovedById = effectiveDaysAgo is null ? null : approvedBy,
                EffectiveAt = effectiveDaysAgo is int ef ? now.AddDays(-ef) : null,
                InForce = effectiveDaysAgo is not null,
                SupersededAt = superseded,
                PageCount = type == "pdf" ? DocumentFileTypes.PdfPages(file) : 1
            };
            _db.DocumentRevisions.Add(r);
            var fileType = type == "pdf" ? DocumentFileTypes.Pdf : DocumentFileTypes.Png;
            foreach (var lang in polish ? new[] { DocumentLanguage.En, DocumentLanguage.Pl } : new[] { DocumentLanguage.En })
            {
                var name = DocumentRules.FileName(d.Number, label, lang, fileType.Extension);
                using var stream = new MemoryStream(file);
                var key = await _files!.SaveAsync($"documents/{d.Id:N}", name, fileType.ContentType, stream, cancellationToken);
                _db.DocumentFiles.Add(new DocumentFile { Id = Guid.NewGuid(), RevisionId = r.Id, Language = lang, FileName = name, ContentType = fileType.ContentType, Size = file.Length, FileKey = key, UploadedAt = created, UploadedById = by });
            }
            if (r.ApprovedById is Guid approver && r.ApprovedAt is DateTime approvedAt)
            {
                _db.Approvals.Add(new ApprovalRecord { Id = Guid.NewGuid(), EntityType = "DocumentRevision", EntityId = r.Id, Level = 1, Decision = "Approved", UserId = approver, At = approvedAt });
                Audit(d.Id, d.SiteId, approver, approvedAt, "Approved", $"Revision {label} of {d.Number} approved");
                Audit(d.Id, d.SiteId, approver, r.EffectiveAt!.Value, "Effective", $"Revision {label} of {d.Number} is effective");
            }
            if (status == RevisionStatus.InReview)
            {
                Audit(d.Id, d.SiteId, by, r.SubmittedAt!.Value, "Sent for approval", $"Revision {label} of {d.Number} sent for approval: {note}");
            }
            return r;
        }

        void Link(InstructionDocument d, DocumentTarget target, Guid? id, params Guid[] types)
        {
            if (id is Guid targetId)
            {
                _db.DocumentLinks.Add(new DocumentLink { Id = Guid.NewGuid(), DocumentId = d.Id, Target = target, TargetId = targetId, InspectionTypeIds = DocumentRules.Store(types), CreatedAt = d.CreatedAt, CreatedById = d.OwnerId });
            }
        }

        void Read(InstructionDocument d, DocumentRevision r, Guid user, int daysAgo) =>
            _db.DocumentReads.Add(new DocumentRead { Id = Guid.NewGuid(), DocumentId = d.Id, RevisionId = r.Id, UserId = user, ReadAt = now.AddDays(-daysAgo) });

        string[] P(params string[] lines) => lines;

        // 1. Die-cut gaskets (Poland, also used in Denmark): Rev C in force, Rev D waiting for Anna's approval.
        var gaskets = Doc("PL", SitePl, "Visual and dimensional check of die-cut gaskets", DocumentKind.WorkInstruction, anna, false, SiteDk);
        var gasketPages = new List<string[]>
        {
            P("Scope: die-cut gaskets, in-line and final inspection.", "Tools: caliper, go/no-go template GT-07."),
            P("Thickness 3.00 mm +/- 0.20 mm.", "Measure at four points, 10 mm from the edge."),
            P("Hole position: go/no-go template GT-07.", "Reject when the pin does not pass freely."),
            P("Edge burrs: compare with the photos below.", "Acceptable: burr below 0.3 mm."),
            P("Packing: 500 pieces per bag, label outside."),
            P("Records: enter results in the checklist.")
        };
        var gA = await Rev(gaskets, "A", 1, RevisionStatus.Superseded, piotr, 380, 375, "First issue, from paper instruction PL-QC-31.", DemoFiles.Pdf("DOC-PL-0001 Rev A", gasketPages.Take(4).ToList()), "pdf", anna, superseded: now.AddDays(-265));
        var gB = await Rev(gaskets, "B", 2, RevisionStatus.Superseded, anna, 270, 265, "Sampling moved to the checklist (AQL); removed paper form.", DemoFiles.Pdf("DOC-PL-0001 Rev B", gasketPages.Take(5).ToList()), "pdf", mette, superseded: now.AddDays(-47));
        var gC = await Rev(gaskets, "C", 3, RevisionStatus.Approved, anna, 54, 47, "Added 5 photos of acceptable and rejectable edge burrs; hole position now checked with go/no-go template GT-07 instead of caliper.", DemoFiles.Pdf("DOC-PL-0001 Rev C", gasketPages), "pdf", mette, polish: true);
        var gasketPagesD = gasketPages.Select((p, i) => i == 1 ? P("Thickness 3.00 mm +/- 0.15 mm (customer drawing rev 5).", "Measure at four points, 10 mm from the edge.") : p).ToList();
        gasketPagesD.Insert(4, P("Adhesive liner: lift the liner at a corner.", "Reject when the liner tears."));
        await Rev(gaskets, "D", 4, RevisionStatus.InReview, sara, 4, null, "Thickness tolerance changed to +/-0.15 mm (customer drawing rev 5); new section on adhesive liner check.", DemoFiles.Pdf("DOC-PL-0001 Rev D", gasketPagesD), "pdf", polish: true);
        gaskets.NextReviewDate = DateOnly.FromDateTime(gC.EffectiveAt!.Value).AddMonths(24);
        Link(gaskets, DocumentTarget.ProductType, productTypes.GetValueOrDefault("GASKET"), TypeInLine, TypeFinal);
        Read(gaskets, gC, piotr, 46);
        Read(gaskets, gB, jonas, 200);
        Read(gaskets, gC, jonas, 44);
        Read(gaskets, gC, mette, 45);

        // 2. Extruded profiles (Denmark): Rev D in force, read by everyone; "How to check" from the final checklist.
        var profiles = Doc("DK", SiteDk, "Final inspection of extruded profiles: width, height, shape", DocumentKind.WorkInstruction, mette);
        var pD = await Rev(profiles, "D", 1, RevisionStatus.Approved, mette, 95, 89, "Width and height measured at three points per sample; shape compared with the master drawing.",
            DemoFiles.Pdf("DOC-DK-0001 Rev D", new List<string[]>
            {
                P("Scope: extruded EPDM and silicone profiles, final inspection."),
                P("Width: measure with the caliper at 3 points per sample.", "Limits come from the product type specification."),
                P("Height: as width, at the same 3 points."),
                P("Shape: lay the profile on the master drawing 1:1.")
            }), "pdf", sara);
        profiles.NextReviewDate = DateOnly.FromDateTime(pD.EffectiveAt!.Value).AddMonths(24);
        Link(profiles, DocumentTarget.ProductType, productTypes.GetValueOrDefault("PROFILE"), TypeFinal);
        Read(profiles, pD, jonas, 88);
        Read(profiles, pD, mette, 89);
        Read(profiles, pD, freja, 80);

        // 3. Foam roll checks (group): Rev C came into force five days ago; the inspectors are asked to read it again.
        var foam = Doc("GR", null, "Incoming goods: foam roll checks (core, width, adhesion)", DocumentKind.WorkInstruction, sara, true);
        var foamPages = new List<string[]>
        {
            P("Scope: foam tape rolls at incoming goods, all sites."),
            P("Roll width: measure 3 rolls per lot, 10 cm from the end."),
            P("Core damage: compare with the photo of acceptable core damage."),
            P("Peel adhesion: test 3 rolls per lot (90 deg peel).")
        };
        var fB = await Rev(foam, "B", 1, RevisionStatus.Superseded, sara, 300, 296, "Roll width measured on 3 rolls; core check added.", DemoFiles.Pdf("DOC-GR-0001 Rev B", foamPages.Take(3).ToList()), "pdf", sara, superseded: now.AddDays(-5));
        var fC = await Rev(foam, "C", 2, RevisionStatus.Approved, sara, 9, 5, "Peel adhesion now on 3 rolls per lot instead of 1; new photo of acceptable core damage (page 3).", DemoFiles.Pdf("DOC-GR-0001 Rev C", foamPages), "pdf", mette);
        foam.NextReviewDate = DateOnly.FromDateTime(fC.EffectiveAt!.Value).AddMonths(24);
        Link(foam, DocumentTarget.InspectionType, TypeIncoming);
        Link(foam, DocumentTarget.ProductType, productTypes.GetValueOrDefault("TAPE"), TypeIncoming);
        Read(foam, fB, jonas, 290);
        Read(foam, fB, piotr, 280);
        Read(foam, fC, mette, 4);

        // 4. Photo guide (Italy): a PNG, read by the inspectors of Italy.
        var guide = Doc("IT", SiteIt, "Photo guide: membrane surface defects (accept / reject)", DocumentKind.PhotoGuide, giulia);
        var guideA = await Rev(guide, "A", 1, RevisionStatus.Approved, giulia, 185, 180, "First issue.", DemoFiles.Png(640, 420, (120, 160, 200)), "png", sara);
        guide.NextReviewDate = DateOnly.FromDateTime(guideA.EffectiveAt!.Value).AddMonths(24);
        Link(guide, DocumentTarget.ProductType, productTypes.GetValueOrDefault("MEMBRANE"));

        // 5. Drawing on one item (Poland): read not required.
        var drawing = Doc("PL", SitePl, "Drawing 30-1108 die-cut EPDM gasket 120x80 mm", DocumentKind.Drawing, anna);
        var drawingRev = await Rev(drawing, "5", 1, RevisionStatus.Approved, anna, 110, 102, "Customer drawing revision 5.", DemoFiles.Pdf("Drawing 30-1108 rev 5", new List<string[]> { P("Die-cut EPDM gasket 120 x 80 mm, 4 holes.") }), "pdf", sara);
        drawing.NextReviewDate = DateOnly.FromDateTime(drawingRev.EffectiveAt!.Value).AddMonths(24);
        Link(drawing, DocumentTarget.Item, gasketItem);

        // 6. Packing and labelling (Denmark): the periodic review is due in twelve days.
        var packing = Doc("DK", SiteDk, "Packing and labelling before dispatch", DocumentKind.WorkInstruction, mette);
        var packingB = await Rev(packing, "B", 1, RevisionStatus.Approved, mette, 720, 718, "Labels with batch number and date.", DemoFiles.Pdf("DOC-DK-0002 Rev B", new List<string[]> { P("Pack per customer specification."), P("Label: item, batch, date, quantity."), P("Photo of the pallet before dispatch.") }), "pdf", sara);
        packing.NextReviewDate = today.AddDays(12);
        Link(packing, DocumentTarget.InspectionType, TypeOutgoing);
        Read(packing, packingB, jonas, 700);
        Read(packing, packingB, mette, 715);
        Read(packing, packingB, freja, 690);

        // 7. Peel adhesion (China): a draft, not published yet.
        var peel = Doc("CN", SiteCn, "Peel adhesion test on foam tape (90 deg)", DocumentKind.WorkInstruction, liWei);
        await Rev(peel, "A", 1, RevisionStatus.Draft, liWei, 2, null, "", DemoFiles.Pdf("DOC-CN-0001 Rev A (draft)", new List<string[]> { P("Draft: peel test set-up.") }), "pdf");
        Link(peel, DocumentTarget.ProductType, productTypes.GetValueOrDefault("TAPE"), TypeInLine);

        // 8. Membrane thickness (Italy): first issue in review, waiting for an administrator (Giulia uploaded it).
        var thickness = Doc("IT", SiteIt, "Thickness and grammage of breathable membranes", DocumentKind.WorkInstruction, giulia);
        await Rev(thickness, "A", 1, RevisionStatus.InReview, giulia, 3, null, "First issue: thickness at 5 points, grammage on a 100 cm2 sample.",
            DemoFiles.Pdf("DOC-IT-0002 Rev A", new List<string[]> { P("Thickness: 5 points across the width."), P("Grammage: 100 cm2 sample, scale 0.01 g.") }), "pdf");
        Link(thickness, DocumentTarget.ProductType, productTypes.GetValueOrDefault("MEMBRANE"), TypeFinal);

        // 9. Retired (group): replaced by the Danish profile instruction.
        var hardness = Doc("GR", null, "Hardness measurement Shore A on extruded profiles", DocumentKind.WorkInstruction, sara);
        var hardnessB = await Rev(hardness, "B", 1, RevisionStatus.Approved, sara, 500, 495, "Durometer calibration check added.", DemoFiles.Pdf("DOC-GR-0002 Rev B", new List<string[]> { P("Shore A: 3 readings, 1 s dwell.") }), "pdf", mette);
        hardness.RetiredAt = pD.EffectiveAt;
        hardness.RetiredReason = "Replaced by DOC-DK-0001.";
        hardness.NextReviewDate = DateOnly.FromDateTime(hardnessB.EffectiveAt!.Value).AddMonths(24);
        Audit(hardness.Id, null, sara, pD.EffectiveAt!.Value, "Retired", "Document DOC-GR-0002 retired: replaced by DOC-DK-0001");

        foreach (var (site, last) in counters)
        {
            var key = "DOC-" + site;
            var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, cancellationToken);
            if (seq is null)
            {
                _db.Sequences.Add(new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = last });
            }
            else
            {
                seq.Last = Math.Max(seq.Last, last);
            }
        }

        // "How to check" page links in the demo checklists.
        var templates = await _db.Templates.Where(t => t.Status == TemplateStatus.Published).ToListAsync(cancellationToken);
        foreach (var t in templates)
        {
            var content = TemplateContent.Parse(t.ContentJson);
            var changed = false;
            foreach (var item in content.AllItems)
            {
                if (item.Id == "width" && TemplateServiceIds(t.InspectionTypeIds).Contains(TypeFinal))
                {
                    item.HowToCheck = new HowToCheckRef { DocumentId = profiles.Id, Page = 2 };
                    changed = true;
                }
                else if (item.Id == "packaging" && TemplateServiceIds(t.InspectionTypeIds).Contains(TypeIncoming))
                {
                    item.HowToCheck = new HowToCheckRef { DocumentId = foam.Id, Page = 3 };
                    changed = true;
                }
            }
            if (changed)
            {
                t.ContentJson = content.ToJson();
            }
        }
        await _db.SaveChangesAsync(cancellationToken);
    }

    private static List<Guid> TemplateServiceIds(string stored) => DocumentRules.Ids(stored);
}
