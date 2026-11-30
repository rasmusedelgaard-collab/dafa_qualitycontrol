using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Documents;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Dafa.Quality.Tests.FlowSteps;

namespace Dafa.Quality.Tests;

/// <summary>Release 4 (D1) rules without the database: revision letters, reads that count, file sniffing.</summary>
public sealed class DocumentRuleTests
{
    [Theory]
    [InlineData(null, "A")]
    [InlineData("A", "B")]
    [InlineData("c", "D")]
    [InlineData("Z", "AA")]
    [InlineData("AZ", "BA")]
    [InlineData("5", null)]
    public void Next_revision_letter(string? previous, string? next) => Assert.Equal(next, DocumentRules.NextLetter(previous));

    private static DocumentRevision Rev(int seq, RevisionChangeKind kind, RevisionStatus status = RevisionStatus.Approved) =>
        new() { Id = Guid.NewGuid(), Sequence = seq, Revision = ((char)('A' + seq - 1)).ToString(), ChangeKind = kind, Status = status, EffectiveAt = DateTime.UtcNow.AddDays(-10 + seq) };

    [Fact]
    public void A_read_counts_until_a_revision_changes_how_to_inspect()
    {
        var a = Rev(1, RevisionChangeKind.Content);
        var b = Rev(2, RevisionChangeKind.Correction);
        var c = Rev(3, RevisionChangeKind.Content);
        var revisions = new List<DocumentRevision> { a, b, c };
        var readA = new DocumentRead { Id = Guid.NewGuid(), RevisionId = a.Id, ReadAt = DateTime.UtcNow };
        Assert.Same(readA, DocumentRules.ReadFor(a, revisions, new[] { readA }));
        // B is a correction only: the read of A still counts.
        Assert.Same(readA, DocumentRules.ReadFor(b, revisions, new[] { readA }));
        // C changes how to inspect: it must be read again.
        Assert.Null(DocumentRules.ReadFor(c, revisions, new[] { readA }));
        var readC = new DocumentRead { Id = Guid.NewGuid(), RevisionId = c.Id, ReadAt = DateTime.UtcNow };
        Assert.Same(readC, DocumentRules.ReadFor(c, revisions, new[] { readA, readC }));
        // A draft in between does not matter.
        var draft = Rev(4, RevisionChangeKind.Content, RevisionStatus.Draft);
        Assert.Same(readC, DocumentRules.ReadFor(c, revisions.Append(draft).ToList(), new[] { readC }));
        Assert.Equal(c.Id, DocumentRules.Current(revisions.Append(draft), DateTime.UtcNow)!.Id);
    }

    [Fact]
    public void Files_are_recognised_by_content_not_name()
    {
        Assert.Equal("pdf", DocumentFileTypes.Sniff(DocumentFiles.Pdf(3))!.Key);
        Assert.Equal(3, DocumentFileTypes.PdfPages(DocumentFiles.Pdf(3)));
        Assert.Equal("png", DocumentFileTypes.Sniff(DocumentFiles.Png)!.Key);
        Assert.Equal("jpg", DocumentFileTypes.Sniff(new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0, 0 })!.Key);
        Assert.Equal("heic", DocumentFileTypes.Sniff(new byte[] { 0, 0, 0, 24, (byte)'f', (byte)'t', (byte)'y', (byte)'p', (byte)'h', (byte)'e', (byte)'i', (byte)'c' })!.Key);
        Assert.Equal("docx", DocumentFileTypes.Sniff(DocumentFiles.Office("word"))!.Key);
        Assert.Equal("xlsx", DocumentFileTypes.Sniff(DocumentFiles.Office("xl"))!.Key);
        Assert.Null(DocumentFileTypes.Sniff(DocumentFiles.Office("xl", macros: true)));
        Assert.Null(DocumentFileTypes.Sniff(Encoding.UTF8.GetBytes("<html><script>alert(1)</script></html>")));
        Assert.Null(DocumentFileTypes.Sniff(new byte[] { (byte)'M', (byte)'Z', 0x90, 0 }));
        Assert.Null(DocumentFileTypes.Sniff(new byte[] { (byte)'P', (byte)'K', 3, 4, 1, 2, 3 }));
    }
}

/// <summary>Generated test files.</summary>
internal static class DocumentFiles
{
    public static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    public static byte[] Pdf(int pages, int padding = 0)
    {
        var sb = new StringBuilder("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count ").Append(pages).Append(" >> endobj\n");
        for (var i = 0; i < pages; i++)
        {
            sb.Append(3 + i).Append(" 0 obj << /Type /Page /Parent 2 0 R >> endobj\n");
        }
        sb.Append(new string(' ', padding)).Append("%%EOF\n");
        return Encoding.ASCII.GetBytes(sb.ToString());
    }

    public static byte[] Office(string part, bool macros = false)
    {
        using var buffer = new MemoryStream();
        using (var zip = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true))
        {
            var main = part == "word" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
            if (macros)
            {
                main = "application/vnd.ms-excel.sheet.macroEnabled.main+xml";
            }
            using (var w = new StreamWriter(zip.CreateEntry("[Content_Types].xml").Open()))
            {
                w.Write($"<?xml version=\"1.0\"?><Types><Override PartName=\"/{part}/x.xml\" ContentType=\"{main}\"/></Types>");
            }
            using (var w = new StreamWriter(zip.CreateEntry(part == "word" ? "word/document.xml" : "xl/workbook.xml").Open()))
            {
                w.Write("<x/>");
            }
            if (macros)
            {
                using var w = new StreamWriter(zip.CreateEntry("xl/vbaProject.bin").Open());
                w.Write("x");
            }
        }
        return buffer.ToArray();
    }
}

/// <summary>Release 4 (D1): instruction documents through the API.</summary>
public sealed class DocumentTests : IClassFixture<CapaApiFactory>
{
    private static readonly Guid SitePl = new("5a000000-0000-4000-8000-000000000002");
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");

    private readonly CapaApiFactory _factory;

    public DocumentTests(CapaApiFactory factory)
    {
        _factory = factory;
    }

    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow);

    private static Task<DocumentDto> CreateAsync(HttpClient client, Guid? siteId, string title, string kind = "WorkInstruction", List<DocumentLinkInput>? links = null) =>
        OkAsync<DocumentDto>(client.PostAsJsonAsync("/api/documents", new CreateDocumentInput { Title = title, Kind = kind, SiteId = siteId, Links = links }));

    private static Task<HttpResponseMessage> UploadAsync(HttpClient client, DocumentDto d, Guid revisionId, byte[] bytes, string fileName = "file.pdf", string language = "en")
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        // The browser's type is ignored: the content decides.
        file.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
        form.Add(file, "file", fileName);
        form.Add(new StringContent(language), "language");
        return client.PostAsync($"/api/documents/{d.Id}/revisions/{revisionId}/files", form);
    }

    private static Guid Pending(DocumentDto d) => d.PendingRevisionId!.Value;

    /// <summary>A file, a change note and "send for approval" on the pending draft.</summary>
    private static async Task<DocumentDto> ReadyAsync(HttpClient client, DocumentDto d, string note = "First issue.", string changeKind = "Content", DateOnly? effective = null)
    {
        var rev = Pending(d);
        d = await OkAsync<DocumentDto>(UploadAsync(client, d, rev, DocumentFiles.Pdf(4)));
        d = await OkAsync<DocumentDto>(client.PutAsJsonAsync($"/api/documents/{d.Id}/revisions/{rev}", new RevisionInput { ChangeKind = changeKind, ChangeNote = note, PlannedEffective = effective }));
        return await OkAsync<DocumentDto>(client.PostAsync($"/api/documents/{d.Id}/revisions/{rev}/submit", null));
    }

    private static Task<DocumentDto> ApproveAsync(HttpClient client, DocumentDto d) =>
        OkAsync<DocumentDto>(client.PostAsJsonAsync($"/api/documents/{d.Id}/revisions/{Pending(d)}/approve", new DocumentCommentInput()));

    private async Task<DocumentDto> ApprovedAsync(HttpClient author, HttpClient approver, Guid? siteId, string title, string kind = "WorkInstruction", List<DocumentLinkInput>? links = null)
    {
        var d = await ReadyAsync(author, await CreateAsync(author, siteId, title, kind, links));
        return await ApproveAsync(approver, d);
    }

    [Fact]
    public async Task Workflow_from_draft_to_superseded_with_one_approver()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var anna = await _factory.SignInAsync("Anna Kowalska");

        var d = await CreateAsync(mette, SiteDk, "Glue line check");
        Assert.StartsWith("DOC-DK-", d.Number);
        Assert.Equal("Draft", d.Status);
        var a = Assert.Single(d.Revisions);
        Assert.Equal(("A", "Draft"), (a.Revision, a.Status));

        // Submitting needs the English master file and a change note.
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(mette.PostAsync($"/api/documents/{d.Id}/revisions/{a.Id}/submit", null)));
        d = await OkAsync<DocumentDto>(UploadAsync(mette, d, a.Id, DocumentFiles.Pdf(4)));
        Assert.Equal(4, d.Revisions.Single().PageCount);
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(mette.PostAsync($"/api/documents/{d.Id}/revisions/{a.Id}/submit", null)));
        d = await ReadyAsync(mette, d);
        Assert.Equal("InReview", d.Status);
        Assert.Contains(d.History, h => h.Action == "Sent for approval");

        // Nobody approves their own upload; inspectors do not open the library; other sites do not see it.
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(mette.PostAsJsonAsync($"/api/documents/{d.Id}/revisions/{a.Id}/approve", new DocumentCommentInput())));
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(jonas.GetAsync($"/api/documents/{d.Id}")));
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(jonas.GetAsync("/api/documents")));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(anna.PostAsJsonAsync($"/api/documents/{d.Id}/revisions/{a.Id}/approve", new DocumentCommentInput())));
        var waiting = (await sara.GetFromJsonAsync<Paged<DocumentListItemDto>>("/api/documents?waitingForMe=true"))!;
        Assert.Contains(waiting.Items, x => x.Id == d.Id);
        Assert.True((await sara.GetFromJsonAsync<DocumentDto>($"/api/documents/{d.Id}"))!.Can.CanApprove);

        // An admin approves for every site: in force now, next review in 24 months.
        d = await ApproveAsync(sara, d);
        Assert.Equal("Approved", d.Status);
        Assert.Equal(a.Id, d.CurrentRevisionId);
        Assert.Equal(Today.AddMonths(24), d.NextReviewDate);
        Assert.Contains(d.History, h => h.Action == "Effective");

        // Rev B: sent back with a comment, then approved; A is superseded and kept.
        d = await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{d.Id}/revisions", new RevisionInput()));
        var b = d.Revisions.First(r => r.Id == Pending(d));
        Assert.Equal("B", b.Revision);
        Assert.Equal(HttpStatusCode.Conflict, await StatusAsync(mette.PostAsJsonAsync($"/api/documents/{d.Id}/revisions", new RevisionInput())));
        d = await ReadyAsync(mette, d, "Glue width now 3 mm.");
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(sara.PostAsJsonAsync($"/api/documents/{d.Id}/revisions/{b.Id}/return", new DocumentCommentInput())));
        d = await OkAsync<DocumentDto>(sara.PostAsJsonAsync($"/api/documents/{d.Id}/revisions/{b.Id}/return", new DocumentCommentInput { Comment = "Add the photo of the nozzle." }));
        Assert.Equal(("Draft", "Add the photo of the nozzle."), (d.Revisions.First(r => r.Id == b.Id).Status, d.Revisions.First(r => r.Id == b.Id).ReturnComment));
        d = await OkAsync<DocumentDto>(mette.PostAsync($"/api/documents/{d.Id}/revisions/{b.Id}/submit", null));
        d = await ApproveAsync(sara, d);
        Assert.Equal(b.Id, d.CurrentRevisionId);
        Assert.Equal("Superseded", d.Revisions.First(r => r.Id == a.Id).Status);
        Assert.Contains(d.History, h => h.Action == "Sent back");

        // Approved and superseded revisions stay; a draft can be deleted.
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(mette.DeleteAsync($"/api/documents/{d.Id}/revisions/{a.Id}")));
        d = await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{d.Id}/revisions", new RevisionInput { Revision = "C" }));
        d = await OkAsync<DocumentDto>(mette.DeleteAsync($"/api/documents/{d.Id}/revisions/{Pending(d)}"));
        Assert.Equal(2, d.Revisions.Count);
        Assert.Contains(d.History, h => h.Action == "Draft deleted");

        // A document whose only revision is a draft goes with it.
        var lone = await CreateAsync(mette, SiteDk, "Never finished");
        Assert.Equal(HttpStatusCode.NoContent, await StatusAsync(mette.DeleteAsync($"/api/documents/{lone.Id}/revisions/{Pending(lone)}")));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(mette.GetAsync($"/api/documents/{lone.Id}")));
    }

    [Fact]
    public async Task Site_QC_managers_manage_their_site_and_admins_every_site()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var anna = await _factory.SignInAsync("Anna Kowalska");
        var sara = await _factory.SignInAsync("Sara Dahl");
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(anna.PostAsJsonAsync("/api/documents", new CreateDocumentInput { Title = "x", SiteId = SiteDk })));
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(mette.PostAsJsonAsync("/api/documents", new CreateDocumentInput { Title = "Group doc", SiteId = null })));
        var group = await CreateAsync(sara, null, "Group instruction");
        Assert.StartsWith("DOC-GR-", group.Number);
        Assert.Equal("Group", group.SiteCode);

        // A Polish document: Anna uploads, so Anna cannot approve it; the approver list shows who can.
        var pl = await ReadyAsync(anna, await CreateAsync(anna, SitePl, "Polish instruction"));
        Assert.DoesNotContain(pl.Approvers, x => x.Name == "Anna Kowalska");
        Assert.False(pl.Can.CanApprove);
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(mette.GetAsync($"/api/documents/{pl.Id}")));
        pl = await ApproveAsync(sara, pl);
        Assert.Equal("Approved", pl.Status);
        Assert.Contains(pl.Approvers, x => x.Name == "Sara Dahl" && x.Status == "Approved");

        // Owner, kind, sites and sharing are audited changes.
        var updated = await OkAsync<DocumentDto>(anna.PutAsJsonAsync($"/api/documents/{pl.Id}", new UpdateDocumentInput
        {
            Version = pl.Version, Title = pl.Title, Kind = "Drawing", OwnerId = pl.OwnerId, ShareWithSupplier = true, ReviewMonths = 24, UsedAtSiteIds = new List<Guid> { SiteDk }
        }));
        Assert.Equal(new[] { "PL", "DK" }, updated.SiteCodes);
        Assert.False(updated.RequiresRead);
        Assert.Contains(updated.History, h => h.Action == "Shared with suppliers");
        Assert.Equal(HttpStatusCode.Conflict, await StatusAsync(anna.PutAsJsonAsync($"/api/documents/{pl.Id}", new UpdateDocumentInput { Version = pl.Version, Title = "x", Kind = "Drawing", OwnerId = pl.OwnerId })));
        // Now used in Denmark: Mette sees it but does not manage it.
        var seen = (await mette.GetFromJsonAsync<DocumentDto>($"/api/documents/{pl.Id}"))!;
        Assert.False(seen.Can.CanEdit);
    }

    [Fact]
    public async Task Uploads_are_validated_by_content_and_size_and_served_safely()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var d = await CreateAsync(mette, SiteDk, "Upload rules");
        var rev = Pending(d);
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(UploadAsync(mette, d, rev, Encoding.UTF8.GetBytes("<html><script>alert(1)</script></html>"), "evil.pdf")));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(UploadAsync(mette, d, rev, new byte[] { (byte)'M', (byte)'Z', 0x90, 0, 3, 0 }, "tool.pdf")));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(UploadAsync(mette, d, rev, DocumentFiles.Office("xl", macros: true), "sheet.xlsx")));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(UploadAsync(mette, d, rev, DocumentFiles.Pdf(1), "x.pdf", "fr")));
        d = await OkAsync<DocumentDto>(UploadAsync(mette, d, rev, DocumentFiles.Office("word"), "instruction.exe"));
        var docx = Assert.Single(d.Revisions.Single().Files);
        Assert.Equal(("docx", "en"), (docx.FileType, docx.Language));
        Assert.EndsWith("_RevA_EN.docx", docx.FileName);
        d = await OkAsync<DocumentDto>(UploadAsync(mette, d, rev, DocumentFiles.Pdf(2), "kopi.pdf", "da"));
        Assert.Equal(2, d.Revisions.Single().Files.Count);

        // The system upload limit applies.
        await OkAsync<GeneralSettingsDto>(sara.PutAsJsonAsync("/api/admin/settings/general", new GeneralSettingsInput { MaxUploadMb = 1 }));
        try
        {
            Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(UploadAsync(mette, d, rev, DocumentFiles.Pdf(1, 1_200_000), "big.pdf")));
        }
        finally
        {
            await OkAsync<GeneralSettingsDto>(sara.PutAsJsonAsync("/api/admin/settings/general", new GeneralSettingsInput { MaxUploadMb = 15 }));
        }

        // Office files are always attachments; PDFs are shown inline unless downloaded.
        var word = await mette.GetAsync($"/api/documents/{d.Id}/revisions/{rev}/file?lang=en");
        Assert.Equal(HttpStatusCode.OK, word.StatusCode);
        Assert.Equal("application/vnd.openxmlformats-officedocument.wordprocessingml.document", word.Content.Headers.ContentType!.MediaType);
        Assert.Equal("attachment", word.Content.Headers.ContentDisposition?.DispositionType ?? HeaderDisposition(word));
        var pdf = await mette.GetAsync($"/api/documents/{d.Id}/revisions/{rev}/file?lang=da");
        Assert.Equal("application/pdf", pdf.Content.Headers.ContentType!.MediaType);
        Assert.Equal("inline", pdf.Content.Headers.ContentDisposition?.DispositionType ?? HeaderDisposition(pdf));
        var download = await mette.GetAsync($"/api/documents/{d.Id}/revisions/{rev}/file?lang=da&download=true");
        Assert.Equal("attachment", download.Content.Headers.ContentDisposition?.DispositionType ?? HeaderDisposition(download));
        Assert.Equal("nosniff", string.Join("", pdf.Headers.GetValues("X-Content-Type-Options")));
        // A language without a file falls back to English.
        var italian = await mette.GetAsync($"/api/documents/{d.Id}/revisions/{rev}/file?lang=it");
        Assert.Equal("application/vnd.openxmlformats-officedocument.wordprocessingml.document", italian.Content.Headers.ContentType!.MediaType);
    }

    private static string HeaderDisposition(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Content-Disposition", out var v) ? v.First().Split(';')[0] : "";

    [Fact]
    public async Task Suppliers_only_see_shared_current_documents()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var supplierId = (await sara.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Suppliers.First().Id;
        var supplier = await SupplierClientAsync(_factory, supplierId);
        var d = await ApprovedAsync(mette, sara, SiteDk, "Supplier self-inspection");
        var current = d.CurrentRevisionId!.Value;

        Assert.DoesNotContain((await supplier.GetFromJsonAsync<List<SupplierDocumentDto>>("/api/supplier/documents"))!, x => x.Id == d.Id);
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(supplier.GetAsync($"/api/supplier/documents/{d.Id}/file")));
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(supplier.GetAsync($"/api/documents/{d.Id}")));
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(supplier.GetAsync($"/api/documents/{d.Id}/revisions/{current}/file")));
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(supplier.PostAsJsonAsync($"/api/documents/{d.Id}/read", new DocumentReadInput { RevisionId = current })));

        d = await OkAsync<DocumentDto>(mette.PutAsJsonAsync($"/api/documents/{d.Id}", new UpdateDocumentInput { Version = d.Version, Title = d.Title, Kind = d.Kind, OwnerId = d.OwnerId, ShareWithSupplier = true, ReviewMonths = 24 }));
        var shared = Assert.Single((await supplier.GetFromJsonAsync<List<SupplierDocumentDto>>("/api/supplier/documents"))!, x => x.Id == d.Id);
        Assert.Equal("A", shared.Revision);
        var file = await supplier.GetAsync($"/api/supplier/documents/{d.Id}/file");
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal("application/pdf", file.Content.Headers.ContentType!.MediaType);

        // A retired document disappears for suppliers.
        await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{d.Id}/retire", new DocumentRetireInput { Version = d.Version, Reason = "Replaced." }));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(supplier.GetAsync($"/api/supplier/documents/{d.Id}/file")));
    }

    [Fact]
    public async Task Work_instructions_must_be_read_before_submitting_and_the_revision_is_recorded()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var links = new List<DocumentLinkInput> { new() { Target = "InspectionType", TargetId = IncomingType } };
        var wi = await ApprovedAsync(mette, sara, SiteDk, "Incoming foam checks", links: links);
        var drawing = await ApprovedAsync(mette, sara, SiteDk, "Incoming drawing", "Drawing", links);
        // Inspectors open the current revision of their site's documents, not the library.
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(jonas.GetAsync($"/api/documents/{wi.Id}/revisions/{wi.CurrentRevisionId}/file")));

        try
        {
            // Starting is not blocked; submitting is, until the work instruction is confirmed.
            var i = await IncomingAsync(jonas);
            var instruction = Assert.Single(i.Instructions, x => x.DocumentId == wi.Id);
            Assert.True(instruction.RequiresRead);
            Assert.Null(instruction.ReadAt);
            Assert.False(Assert.Single(i.Instructions, x => x.DocumentId == drawing.Id).RequiresRead);
            Assert.Contains(i.Missing, m => m.Contains(wi.Number));
            Assert.DoesNotContain(i.Missing, m => m.Contains(drawing.Number));
            Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version })));
            Assert.Equal(wi.CurrentRevisionId, await RecordedAsync(i.Id, wi.Id));

            await OkAsync<object>(jonas.PostAsJsonAsync($"/api/documents/{wi.Id}/read", new DocumentReadInput { RevisionId = wi.CurrentRevisionId!.Value, InspectionId = i.Id }));
            i = (await jonas.GetFromJsonAsync<InspectionDto>($"/api/inspections/{i.Id}"))!;
            Assert.NotNull(Assert.Single(i.Instructions, x => x.DocumentId == wi.Id).ReadAt);
            Assert.DoesNotContain(i.Missing, m => m.Contains(wi.Number));

            // A second inspection is open when Rev B (changes how to inspect) comes into force.
            var second = await IncomingAsync(jonas);
            Assert.DoesNotContain(second.Missing, m => m.Contains(wi.Number));
            var revA = wi.CurrentRevisionId;
            wi = await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{wi.Id}/revisions", new RevisionInput()));
            wi = await ApproveAsync(sara, await ReadyAsync(mette, wi, "Peel adhesion on 3 rolls."));
            Assert.Contains((await jonas.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items, n => n.Kind == "DocumentRead");
            second = (await jonas.GetFromJsonAsync<InspectionDto>($"/api/inspections/{second.Id}"))!;
            var updated = Assert.Single(second.Instructions, x => x.DocumentId == wi.Id);
            Assert.Equal(("B", true, "Peel adhesion on 3 rolls."), (updated.Revision, updated.Updated, updated.ChangeNote));
            Assert.Contains(second.Missing, m => m.Contains(wi.Number));
            // The inspection still holds what applied when it started, until it is submitted.
            Assert.Equal(revA, await RecordedAsync(second.Id, wi.Id));
            await OkAsync<object>(jonas.PostAsJsonAsync($"/api/documents/{wi.Id}/read", new DocumentReadInput { RevisionId = wi.CurrentRevisionId!.Value, InspectionId = second.Id }));
            second = await SubmitAsync(jonas, (await jonas.GetFromJsonAsync<InspectionDto>($"/api/inspections/{second.Id}"))!);
            Assert.Equal(wi.CurrentRevisionId, await RecordedAsync(second.Id, wi.Id));
            Assert.Equal("B", Assert.Single(second.Instructions, x => x.DocumentId == wi.Id).Revision);

            // The first inspection, submitted after Rev B: recorded B too; the history names the change.
            i = await SubmitAsync(jonas, (await jonas.GetFromJsonAsync<InspectionDto>($"/api/inspections/{i.Id}"))!);
            Assert.Equal(wi.CurrentRevisionId, await RecordedAsync(i.Id, wi.Id));

            // A correction only does not ask for a new read.
            wi = await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{wi.Id}/revisions", new RevisionInput()));
            wi = await ApproveAsync(sara, await ReadyAsync(mette, wi, "Typo on page 2.", "Correction"));
            var third = await IncomingAsync(jonas);
            Assert.Equal("C", Assert.Single(third.Instructions, x => x.DocumentId == wi.Id).Revision);
            Assert.DoesNotContain(third.Missing, m => m.Contains(wi.Number));

            // The read state on the document: Jonas read it, Freja (production, Denmark) has not.
            var detail = (await mette.GetFromJsonAsync<DocumentDto>($"/api/documents/{wi.Id}"))!;
            Assert.True(detail.Readers.Single(r => r.Name == "Jonas Berg").Read);
            Assert.False(detail.Readers.Single(r => r.Name == "Freja Lund").Read);
            Assert.Contains(detail.History, h => h.Action == "Read");
            detail = await OkAsync<DocumentDto>(mette.PostAsync($"/api/documents/{wi.Id}/remind", null));
            Assert.Contains(detail.History, h => h.Action == "Readers reminded");
            await DeleteQuietlyAsync(jonas, third);
        }
        finally
        {
            // Other tests of this class start incoming inspections too.
            foreach (var d in new[] { wi, drawing })
            {
                var fresh = (await mette.GetFromJsonAsync<DocumentDto>($"/api/documents/{d.Id}"))!;
                await mette.PostAsJsonAsync($"/api/documents/{d.Id}/retire", new DocumentRetireInput { Version = fresh.Version });
            }
        }
    }

    private static async Task DeleteQuietlyAsync(HttpClient client, InspectionDto i) => await client.DeleteAsync($"/api/inspections/{i.Id}");

    private async Task<Guid?> RecordedAsync(Guid inspectionId, Guid documentId)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
        return await db.InspectionDocuments.AsNoTracking().Where(x => x.InspectionId == inspectionId && x.DocumentId == documentId).Select(x => (Guid?)x.RevisionId).FirstOrDefaultAsync();
    }

    [Fact]
    public async Task Links_on_product_types_and_items_and_hiding_on_an_item()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var lookups = (await sara.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var gasket = lookups.ProductTypes.Single(p => p.Code == "GASKET");
        var item = (await sara.GetFromJsonAsync<Paged<ItemDto>>("/api/admin/items?q=30-1108"))!.Items.Single();
        var d = await ApprovedAsync(mette, sara, SiteDk, "Gasket check", links: new List<DocumentLinkInput> { new() { Target = "ProductType", TargetId = gasket.Id, InspectionTypeIds = new List<Guid> { FinalType } } });
        Assert.Equal(new List<Guid> { FinalType }, Assert.Single(d.Links).InspectionTypeIds);

        var onType = (await sara.GetFromJsonAsync<List<LinkedDocumentDto>>($"/api/documents/linked?target=ProductType&targetId={gasket.Id}"))!;
        Assert.Contains(onType, x => x.DocumentId == d.Id && x.Source == "Direct");
        var onItem = (await sara.GetFromJsonAsync<List<LinkedDocumentDto>>($"/api/documents/linked?target=Item&targetId={item.Id}"))!;
        Assert.Contains(onItem, x => x.DocumentId == d.Id && x.Source == "ProductType");

        d = await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{d.Id}/links", new DocumentLinkInput { Target = "Item", TargetId = item.Id, Hidden = true }));
        onItem = (await sara.GetFromJsonAsync<List<LinkedDocumentDto>>($"/api/documents/linked?target=Item&targetId={item.Id}"))!;
        Assert.Contains(onItem, x => x.DocumentId == d.Id && x.Source == "Direct" && x.Hidden);
        Assert.DoesNotContain(onItem, x => x.DocumentId == d.Id && x.Source == "ProductType");
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(mette.PostAsJsonAsync($"/api/documents/{d.Id}/links", new DocumentLinkInput { Target = "ProductType", TargetId = gasket.Id, Hidden = true })));
        d = await OkAsync<DocumentDto>(mette.DeleteAsync($"/api/documents/{d.Id}/links/{d.Links.First(l => l.Target == "Item").Id}"));
        Assert.Contains(d.History, h => h.Action == "Unlinked");
        Assert.Contains(d.History, h => h.Action == "Hidden on item");

        var audit = (await sara.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=Document&pageSize=200"))!;
        Assert.Contains(audit.Items, e => e.EntityId == d.Id && e.EntityLabel == d.Number + " " + d.Title);
    }

    [Fact]
    public async Task Review_reminder_and_planned_effective_date_through_the_job()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var d = await ApprovedAsync(mette, sara, SiteDk, "Review cycle");
        Assert.Equal(Today.AddMonths(24), d.NextReviewDate);

        // Rev B approved for a later date: Rev A stays current until then.
        d = await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{d.Id}/revisions", new RevisionInput()));
        d = await ApproveAsync(sara, await ReadyAsync(mette, d, "New sampling.", effective: Today.AddDays(3)));
        var revA = d.Revisions.Single(r => r.Revision == "A").Id;
        Assert.Equal(revA, d.CurrentRevisionId);
        Assert.Equal("Approved", d.Revisions.Single(r => r.Revision == "B").Status);
        try
        {
            _factory.Clock.Offset = TimeSpan.FromDays(4);
            Assert.Equal(HttpStatusCode.OK, await StatusAsync(sara.PostAsync("/api/admin/system/jobs/run", null)));
            d = (await mette.GetFromJsonAsync<DocumentDto>($"/api/documents/{d.Id}"))!;
            Assert.Equal("B", d.Revisions.Single(r => r.Id == d.CurrentRevisionId).Revision);
            Assert.Equal("Superseded", d.Revisions.Single(r => r.Id == revA).Status);
            var jonas = await _factory.SignInAsync("Jonas Berg");
            Assert.Contains((await jonas.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items, n => n.Kind == "DocumentRead" && n.Title.Contains(d.Number));

            // Thirty days before the review is due, the owner is reminded, once.
            var due = d.NextReviewDate!.Value;
            _factory.Clock.Offset = TimeSpan.FromDays(due.DayNumber - Today.DayNumber - 20);
            for (var run = 0; run < 2; run++)
            {
                Assert.Equal(HttpStatusCode.OK, await StatusAsync(sara.PostAsync("/api/admin/system/jobs/run", null)));
            }
            var reminders = (await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items.Where(n => n.Kind == "DocumentReview" && n.Title.Contains(d.Number)).ToList();
            Assert.Single(reminders);
            Assert.Equal($"/settings/documents/{d.Id}", reminders[0].Link);
            var list = (await mette.GetFromJsonAsync<Paged<DocumentListItemDto>>("/api/documents?status=ReviewDue"))!;
            Assert.Contains(list.Items, x => x.Id == d.Id);

            // Recording the review moves the next one a cycle on.
            d = await OkAsync<DocumentDto>(mette.PostAsJsonAsync($"/api/documents/{d.Id}/reviewed", new DocumentCommentInput { Comment = "Still right." }));
            Assert.Equal(DateOnly.FromDateTime(DateTime.UtcNow + _factory.Clock.Offset).AddMonths(24), d.NextReviewDate);
            Assert.Equal("Approved", d.Status);
        }
        finally
        {
            _factory.Clock.Offset = TimeSpan.Zero;
        }
    }
}
