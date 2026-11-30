using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Tests;

/// <summary>Release 4, batch H: the 8D report on a CAPA (P07) and the CAPA PDF.</summary>
public sealed class EightDTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private readonly ApiFactory _factory;

    public EightDTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow);

    private static async Task<Guid> UserIdAsync(HttpClient client, string name) =>
        (await client.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Users.Single(u => u.Name == name).Id;

    private static Task<CapaDto> SetAsync(HttpClient client, CapaDto c, int step, string? status = null, string? text = null, List<Guid>? team = null, Guid? owner = null) =>
        FlowSteps.OkAsync<CapaDto>(client.PutAsJsonAsync($"/api/capas/{c.Id}/8d/{step}", new CapaDisciplineInput { Status = status, Text = text, TeamUserIds = team, OwnerId = owner }));

    [Fact]
    public async Task Eight_d_report_gates_verification_and_closing()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var freja = await _factory.SignInAsync("Freja Lund");
        var jonasId = await UserIdAsync(mette, "Jonas Berg");
        var frejaId = await UserIdAsync(mette, "Freja Lund");
        var c = await FlowSteps.OkAsync<CapaDto>(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput
        {
            SiteId = FlowSteps.SiteDk,
            Title = "Burr on stamped brackets",
            Problem = "Burr above 0.2 mm on 30 brackets.",
            Severity = "Major",
            OwnerId = jonasId,
            DueDate = Today.AddDays(30)
        }));
        Assert.False(c.EightD);
        Assert.True(c.Can.CanStartEightD);
        Assert.Empty(c.Disciplines);

        // Freja (production, not the owner) cannot start it; the owner can.
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(freja.PostAsJsonAsync($"/api/capas/{c.Id}/8d", new CapaTransitionInput { Version = c.Version })));
        c = await FlowSteps.OkAsync<CapaDto>(jonas.PostAsJsonAsync($"/api/capas/{c.Id}/8d", new CapaTransitionInput { Version = c.Version }));
        Assert.True(c.EightD);
        Assert.Equal(Enumerable.Range(1, 8), c.Disciplines.Select(d => d.Step));
        Assert.All(c.Disciplines, d => Assert.Equal(jonasId, d.OwnerId));
        Assert.Equal(new[] { jonasId }, c.Disciplines[0].TeamUserIds);
        Assert.Equal("Burr above 0.2 mm on 30 brackets.", c.Disciplines[1].Text);
        Assert.All(c.Disciplines, d => Assert.True(d.DueDate <= c.DueDate));
        Assert.Contains(c.History, h => h.Action == "8D started");

        // The owner hands D3 to Freja, who is told and may then write it.
        c = await SetAsync(jonas, c, 3, owner: frejaId);
        var notes = (await freja.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items;
        Assert.Contains(notes, n => n.Kind == "CapaDisciplineAssigned" && n.Link == $"/capa/{c.Id}");
        c = await SetAsync(freja, c, 3, "Done", "Sorted 400 pcs on hold, 12 rejected.");
        Assert.Equal("Done", c.Disciplines[2].Status);
        Assert.Equal("Freja Lund", c.Disciplines[2].CompletedByName);
        // Freja owns D3 only.
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(freja.PutAsJsonAsync($"/api/capas/{c.Id}/8d/5", new CapaDisciplineInput { Text = "x" })));

        // With a discipline done the 8D cannot be switched off; done needs text, D1 a team, D8 the rest.
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/capas/{c.Id}/8d/stop", new CapaTransitionInput { Version = c.Version })));
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PutAsJsonAsync($"/api/capas/{c.Id}/8d/5", new CapaDisciplineInput { Status = "Done" })));
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PutAsJsonAsync($"/api/capas/{c.Id}/8d/1", new CapaDisciplineInput { Status = "Done", Text = "Team", TeamUserIds = new List<Guid>() })));
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PutAsJsonAsync($"/api/capas/{c.Id}/8d/8", new CapaDisciplineInput { Status = "Done", Text = "Thanks" })));

        // D4 is the root cause.
        c = await SetAsync(jonas, c, 4, "Done", "Worn punch; regrind interval too long.");
        Assert.Equal("Worn punch; regrind interval too long.", c.RootCause);

        c = await FlowSteps.OkAsync<CapaDto>(jonas.PostAsJsonAsync($"/api/capas/{c.Id}/start", new CapaTransitionInput { Version = c.Version }));
        c = await FlowSteps.OkAsync<CapaDto>(jonas.PostAsJsonAsync($"/api/capas/{c.Id}/actions", new CapaActionInput { Kind = "Corrective", Description = "Regrind the punch every 20,000 strokes.", DueDate = Today.AddDays(5) }));
        c = await FlowSteps.OkAsync<CapaDto>(jonas.PostAsJsonAsync($"/api/capas/{c.Id}/actions/{c.Actions.Single().Id}/complete", new CompleteCapaActionInput { Done = true }));

        // Verification waits for D1–D7.
        var blocked = await jonas.PostAsJsonAsync($"/api/capas/{c.Id}/submit", new CapaTransitionInput { Version = c.Version });
        Assert.Equal(HttpStatusCode.BadRequest, blocked.StatusCode);
        Assert.Contains("D1, D2, D5, D6, D7", await blocked.Content.ReadAsStringAsync());
        c = await SetAsync(jonas, c, 1, "Done", "Owner, inspector and production.", new List<Guid> { jonasId, frejaId });
        Assert.Equal(new[] { "Jonas Berg", "Freja Lund" }, c.Disciplines[0].TeamNames);
        foreach (var step in new[] { 2, 5, 6, 7 })
        {
            c = await SetAsync(jonas, c, step, "Done", $"Step {step} done.");
        }
        c = await FlowSteps.OkAsync<CapaDto>(jonas.PostAsJsonAsync($"/api/capas/{c.Id}/submit", new CapaTransitionInput { Version = c.Version }));
        Assert.Equal("Verification", c.Status);

        // Closing waits for D8, which the owner records during verification.
        var close = await mette.PostAsJsonAsync($"/api/capas/{c.Id}/close", new CapaTransitionInput { Version = c.Version, Comment = "No burr on the last 5 lots." });
        Assert.Equal(HttpStatusCode.BadRequest, close.StatusCode);
        Assert.Contains("D8", await close.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PutAsJsonAsync($"/api/capas/{c.Id}/8d/5", new CapaDisciplineInput { Text = "Changed" })));
        c = await SetAsync(jonas, c, 8, "Done", "Team thanked at the shift meeting.");
        c = await FlowSteps.OkAsync<CapaDto>(mette.PostAsJsonAsync($"/api/capas/{c.Id}/close", new CapaTransitionInput { Version = c.Version, Comment = "No burr on the last 5 lots." }));
        Assert.Equal("Closed", c.Status);

        // The CAPA PDF carries the 8D, in every language.
        foreach (var lang in new[] { "en", "da", "pl", "it" })
        {
            var pdf = await mette.GetAsync($"/api/capas/{c.Id}/report?lang={lang}");
            Assert.Equal(HttpStatusCode.OK, pdf.StatusCode);
            Assert.Equal("application/pdf", pdf.Content.Headers.ContentType?.MediaType);
            var bytes = await pdf.Content.ReadAsByteArrayAsync();
            Assert.True(bytes.Length > 1000);
            Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(bytes, 0, 4));
        }
        // Another site does not get it.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.Equal(HttpStatusCode.NotFound, (await anna.GetAsync($"/api/capas/{c.Id}/report")).StatusCode);
    }

    [Fact]
    public async Task Manager_can_switch_the_8d_off_while_nothing_is_done()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var c = await FlowSteps.OkAsync<CapaDto>(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput
        {
            SiteId = FlowSteps.SiteDk,
            Title = "Short shots",
            Problem = "Incomplete parts.",
            Severity = "Minor",
            DueDate = Today.AddDays(10)
        }));
        c = await FlowSteps.OkAsync<CapaDto>(mette.PostAsJsonAsync($"/api/capas/{c.Id}/8d", new CapaTransitionInput { Version = c.Version }));
        Assert.True(c.Can.CanStopEightD);
        Assert.Equal(HttpStatusCode.Conflict, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/capas/{c.Id}/8d/stop", new CapaTransitionInput { Version = Guid.NewGuid() })));
        c = await FlowSteps.OkAsync<CapaDto>(mette.PostAsJsonAsync($"/api/capas/{c.Id}/8d/stop", new CapaTransitionInput { Version = c.Version }));
        Assert.False(c.EightD);
        Assert.Empty(c.Disciplines);
        // Without the 8D, verification needs only the usual root cause and actions.
        Assert.DoesNotContain("eightD", await (await mette.PostAsJsonAsync($"/api/capas/{c.Id}/submit", new CapaTransitionInput { Version = c.Version })).Content.ReadAsStringAsync());
    }
}

/// <summary>Release 4, batch H: customer complaints (P18).</summary>
public sealed class ComplaintTests : IClassFixture<ApiFactory>
{
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");
    private readonly ApiFactory _factory;

    public ComplaintTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow);

    private static ComplaintInput Input() => new()
    {
        SiteId = FlowSteps.SiteDk,
        CustomerName = "Nordic Ventilation A/S",
        CustomerReference = "NV-1",
        ReceivedOn = Today.AddDays(-1),
        OrderNo = "DK-MO-1",
        ItemNo = "10-2001",
        ItemName = "Gasket",
        LotNo = "L1",
        Quantity = 40,
        Description = "Gaskets too short.",
        Severity = "Major"
    };

    private static ComplaintInput Edit(ComplaintDto c) => new()
    {
        Version = c.Version,
        CustomerId = c.CustomerId,
        CustomerName = c.CustomerName,
        CustomerReference = c.CustomerReference,
        ReceivedOn = c.ReceivedOn,
        OrderNo = c.OrderNo,
        ItemNo = c.ItemNo,
        ItemName = c.ItemName,
        LotNo = c.LotNo,
        Quantity = c.Quantity,
        Description = c.Description,
        Severity = c.Severity,
        OwnerId = c.OwnerId,
        ResponseDue = c.ResponseDue
    };

    [Fact]
    public async Task Complaint_goes_from_open_to_closed_with_links_and_files()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsJsonAsync("/api/complaints", Input()));
        Assert.StartsWith($"CC-{DateTime.UtcNow.Year}-", c.Number);
        Assert.Equal("Open", c.Status);
        Assert.Equal("Jonas Berg", c.OwnerName);
        // The typed name matches the site's customer list, so the complaint is linked.
        Assert.NotNull(c.CustomerId);
        Assert.Equal("10001", c.CustomerNo);
        Assert.Equal(c.ReceivedOn.AddDays(14), c.ResponseDue);
        Assert.False(c.Overdue);
        Assert.True(c.Can.CanStart);
        Assert.False(c.Can.CanClose);

        // The site's QC managers are told about a new complaint.
        var notes = (await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items;
        Assert.Contains(notes, n => n.Kind == "ComplaintNew" && n.Link == $"/complaints/{c.Id}");

        // Another site neither sees nor lists it; suppliers never reach complaints.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.Equal(HttpStatusCode.NotFound, (await anna.GetAsync($"/api/complaints/{c.Id}")).StatusCode);
        Assert.DoesNotContain((await anna.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints"))!.Items, x => x.Id == c.Id);

        // Validation and concurrency.
        var bad = Input();
        bad.CustomerName = "";
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync("/api/complaints", bad)));
        var future = Input();
        future.ReceivedOn = Today.AddDays(3);
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync("/api/complaints", future)));
        var edit = Edit(c);
        edit.Description = "Gaskets 3 mm too short.";
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PutAsJsonAsync($"/api/complaints/{c.Id}", edit));
        Assert.Equal(HttpStatusCode.Conflict, await FlowSteps.StatusAsync(jonas.PutAsJsonAsync($"/api/complaints/{c.Id}", edit)));

        // Link an inspection by its number; files.
        var inspection = await FlowSteps.IncomingAsync(jonas);
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsJsonAsync($"/api/complaints/{c.Id}/links", new ComplaintLinkInput { Kind = "Inspection", Number = inspection.Number }));
        Assert.Equal(inspection.Id, Assert.Single(c.Inspections).Id);
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/complaints/{c.Id}/links", new ComplaintLinkInput { Kind = "Inspection", Number = "QC-1999-99999" })));
        var linked = (await jonas.GetFromJsonAsync<InspectionDto>($"/api/inspections/{inspection.Id}"))!;
        Assert.Equal(c.Number, Assert.Single(linked.Complaints).Number);
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Png);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        form.Add(file, "file", "p.png");
        form.Add(new StringContent("Returned goods"), "caption");
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsync($"/api/complaints/{c.Id}/attachments", form));
        var photo = Assert.Single(c.Attachments);
        Assert.Equal("Returned goods", photo.Caption);
        Assert.Equal(("p.png", "image", true), (photo.FileName, photo.Kind, photo.Previewable));
        Assert.Equal(HttpStatusCode.OK, (await mette.GetAsync($"/api/complaints/{c.Id}/attachments/{photo.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await anna.GetAsync($"/api/complaints/{c.Id}/attachments/{photo.Id}")).StatusCode);

        // Investigation, a CAPA raised by the manager, the answer and closing.
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsJsonAsync($"/api/complaints/{c.Id}/start", new CapaTransitionInput { Version = c.Version }));
        Assert.Equal("Investigating", c.Status);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsync($"/api/complaints/{c.Id}/capa", null)));
        c = await FlowSteps.OkAsync<ComplaintDto>(mette.PostAsync($"/api/complaints/{c.Id}/capa", null));
        Assert.NotNull(c.Capa);
        var capa = (await mette.GetFromJsonAsync<CapaDto>($"/api/capas/{c.Capa!.Id}"))!;
        Assert.Contains(c.Number, capa.Problem);
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/complaints/{c.Id}/respond", new ComplaintRespondInput { Version = c.Version, Response = "Answer" })));
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsJsonAsync($"/api/complaints/{c.Id}/respond", new ComplaintRespondInput { Version = c.Version, Justified = true, Response = "Confirmed; replacement parts sent." }));
        Assert.Equal("Responded", c.Status);
        Assert.True(c.Justified);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/complaints/{c.Id}/close", new CapaTransitionInput { Version = c.Version })));
        c = await FlowSteps.OkAsync<ComplaintDto>(mette.PostAsJsonAsync($"/api/complaints/{c.Id}/close", new CapaTransitionInput { Version = c.Version, Comment = "Customer satisfied." }));
        Assert.Equal("Closed", c.Status);
        Assert.False(c.Can.CanLink);
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/complaints/{c.Id}/reopen", new CapaTransitionInput { Version = c.Version })));
        c = await FlowSteps.OkAsync<ComplaintDto>(mette.PostAsJsonAsync($"/api/complaints/{c.Id}/reopen", new CapaTransitionInput { Version = c.Version, Comment = "Customer found more parts." }));
        Assert.Equal("Investigating", c.Status);
        Assert.Contains(c.History, h => h.Action == "Reopened");

        // Filters and CSV.
        var mine = (await jonas.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?mine=true&status=Investigating"))!;
        Assert.Contains(mine.Items, x => x.Id == c.Id);
        Assert.DoesNotContain((await jonas.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?status=Closed"))!.Items, x => x.Id == c.Id);
        var csv = await jonas.GetStringAsync("/api/complaints/export");
        Assert.Contains(c.Number, csv);

        // The dashboards count it, also filtered by its customer.
        var dash = (await mette.GetFromJsonAsync<RecordsDashboardDto>("/api/dashboards/records"))!;
        Assert.True(dash.Complaints.Kpis.Opened >= 1);
        Assert.True(dash.Complaints.Kpis.Open >= 1);
        var byCustomer = (await mette.GetFromJsonAsync<RecordsDashboardDto>($"/api/dashboards/records?customerId={c.CustomerId}"))!;
        var row = Assert.Single(byCustomer.Complaints.ByCustomer);
        Assert.Equal(("10001", c.CustomerId), (row.Code, row.Id));
    }

    private static MultipartFormDataContent FileForm(byte[] bytes, string fileName, string contentType = "application/octet-stream")
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        form.Add(file, "file", fileName);
        return form;
    }

    [Fact]
    public async Task Complaint_customer_comes_from_the_site_list()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var dk = (await jonas.GetFromJsonAsync<List<CustomerRefDto>>("/api/customers/lookup"))!;
        Assert.NotEmpty(dk);
        Assert.All(dk, x => Assert.Equal(FlowSteps.SiteDk, x.SiteId));

        // A name that is not on the list is refused; the chosen customer is stored with its number.
        var unknown = Input();
        unknown.CustomerName = "Somebody Else A/S";
        var refused = await jonas.PostAsJsonAsync("/api/complaints", unknown);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains("customer list", await refused.Content.ReadAsStringAsync());
        var chosen = dk.First(x => x.Name == "Scandi Appliances AB");
        var input = Input();
        input.CustomerId = chosen.Id;
        input.CustomerName = null;
        var c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsJsonAsync("/api/complaints", input));
        Assert.Equal((chosen.Id, chosen.Number, chosen.Name), (c.CustomerId, c.CustomerNo, c.CustomerName));

        // A customer of another site cannot be chosen.
        var mette = await _factory.SignInAsync("Mette Holm");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var polish = (await sara.GetFromJsonAsync<List<CustomerRefDto>>($"/api/customers/lookup?siteId={FlowSteps.SitePl}"))!.First();
        var edit = Edit(c);
        edit.CustomerId = polish.Id;
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(mette.PutAsJsonAsync($"/api/complaints/{c.Id}", edit)));

        // The demo complaint typed before the list existed stays "not linked" and keeps its text when edited.
        var legacy = (await mette.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?linked=false"))!.Items
            .Single(x => x.CustomerName == "Harbour Marine Service ApS");
        Assert.Null(legacy.CustomerNo);
        var full = (await mette.GetFromJsonAsync<ComplaintDto>($"/api/complaints/{legacy.Id}"))!;
        if (full.Can.CanEdit)
        {
            var keep = Edit(full);
            keep.Description = full.Description + " Checked.";
            full = await FlowSteps.OkAsync<ComplaintDto>(mette.PutAsJsonAsync($"/api/complaints/{full.Id}", keep));
            Assert.Null(full.CustomerId);
        }
        var csv = await mette.GetStringAsync("/api/complaints/export");
        Assert.Contains("Customer no", csv);
    }

    [Fact]
    public async Task Complaint_files_accept_documents_refuse_scripts_and_follow_the_edit_rule()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var freja = await _factory.SignInAsync("Freja Lund");
        var anna = await _factory.SignInAsync("Anna Kowalska");
        var c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsJsonAsync("/api/complaints", Input()));

        var pdf = System.Text.Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF");
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsync($"/api/complaints/{c.Id}/attachments", FileForm(pdf, "8D report.pdf", "application/pdf")));
        var eml = System.Text.Encoding.UTF8.GetBytes("From: buyer@example.com\r\nSubject: Short gaskets\r\n\r\nPlease see the photos.");
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsync($"/api/complaints/{c.Id}/attachments", FileForm(eml, "customer mail.eml")));
        var txt = System.Text.Encoding.UTF8.GetBytes("Lot L1: 40 pcs measured, 3-4 mm short.");
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsync($"/api/complaints/{c.Id}/attachments", FileForm(txt, "../../measurements.txt", "text/plain")));
        Assert.Equal(new[] { "8D report.pdf", "customer mail.eml", "measurements.txt" }, c.Attachments.Select(a => a.FileName).OrderBy(n => n, StringComparer.Ordinal));
        Assert.Equal(new[] { "email", "pdf", "text" }, c.Attachments.Select(a => a.Kind).OrderBy(n => n, StringComparer.Ordinal));
        Assert.All(c.Attachments, a => Assert.Equal("Jonas Berg", a.UploadedByName));
        Assert.Equal(pdf.Length, c.Attachments.Single(a => a.Kind == "pdf").Size);

        // Scripts, HTML and executables are refused, whatever they are called.
        var html = System.Text.Encoding.UTF8.GetBytes("<!DOCTYPE html><script>alert(1)</script>");
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsync($"/api/complaints/{c.Id}/attachments", FileForm(html, "notes.txt", "text/plain"))));
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsync($"/api/complaints/{c.Id}/attachments", FileForm(html, "page.html", "text/html"))));
        var exe = new byte[] { 0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00 };
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(jonas.PostAsync($"/api/complaints/{c.Id}/attachments", FileForm(exe, "setup.pdf", "application/pdf"))));

        // A PDF opens inline (with ?download=true as a download); an e-mail always downloads under its name.
        var pdfId = c.Attachments.Single(a => a.Kind == "pdf").Id;
        var inline = await jonas.GetAsync($"/api/complaints/{c.Id}/attachments/{pdfId}");
        Assert.Equal("application/pdf", inline.Content.Headers.ContentType?.MediaType);
        Assert.Equal("inline", inline.Content.Headers.ContentDisposition?.DispositionType);
        Assert.Equal(pdf, await inline.Content.ReadAsByteArrayAsync());
        var download = await jonas.GetAsync($"/api/complaints/{c.Id}/attachments/{pdfId}?download=true");
        Assert.Equal("attachment", download.Content.Headers.ContentDisposition?.DispositionType);
        var mail = await jonas.GetAsync($"/api/complaints/{c.Id}/attachments/{c.Attachments.Single(a => a.Kind == "email").Id}");
        Assert.Equal("attachment", mail.Content.Headers.ContentDisposition?.DispositionType);
        Assert.Contains("customer mail.eml", mail.Content.Headers.ContentDisposition?.ToString());
        Assert.Equal(HttpStatusCode.NotFound, (await anna.GetAsync($"/api/complaints/{c.Id}/attachments/{pdfId}")).StatusCode);

        // Removing a file follows the rule of editing the complaint, and is audited.
        Assert.True(c.Can.CanDeleteAttachments);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(freja.DeleteAsync($"/api/complaints/{c.Id}/attachments/{pdfId}")));
        c = await FlowSteps.OkAsync<ComplaintDto>(jonas.DeleteAsync($"/api/complaints/{c.Id}/attachments/{pdfId}"));
        Assert.Equal(2, c.Attachments.Count);
        Assert.Contains(c.History, h => h.Action == "File attached");
        Assert.Contains(c.History, h => h.Action == "File removed");
        Assert.Equal(HttpStatusCode.NotFound, (await jonas.GetAsync($"/api/complaints/{c.Id}/attachments/{pdfId}")).StatusCode);
        var list = (await jonas.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?q=" + c.Number))!;
        Assert.Equal(2, list.Items.Single(x => x.Id == c.Id).Attachments);
    }

    [Fact]
    public async Task Complaint_from_an_inspection_takes_its_facts_and_overdue_shows()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var inspection = await FlowSteps.IncomingAsync(jonas);
        var input = new ComplaintInput
        {
            SiteId = FlowSteps.SiteDk,
            CustomerName = "Scandi Appliances AB",
            ReceivedOn = Today.AddDays(-20),
            Description = "Leaking seals.",
            InspectionId = inspection.Id
        };
        var c = await FlowSteps.OkAsync<ComplaintDto>(jonas.PostAsJsonAsync("/api/complaints", input));
        Assert.Equal(inspection.OrderNo, c.OrderNo);
        Assert.Equal(inspection.ItemNo, c.ItemNo);
        Assert.Single(c.Inspections);
        Assert.True(c.Overdue);
        var overdue = (await jonas.GetFromJsonAsync<Paged<ComplaintListItemDto>>("/api/complaints?overdue=true"))!;
        Assert.Contains(overdue.Items, x => x.Id == c.Id);
        // Management sees every site but cannot log complaints.
        var henrik = await _factory.SignInAsync("Henrik Vang");
        Assert.Equal(HttpStatusCode.OK, (await henrik.GetAsync($"/api/complaints/{c.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(henrik.PostAsJsonAsync("/api/complaints", Input())));
    }
}

/// <summary>Release 4, batch H: supplier self-inspection (P15) and its relief on the incoming inspection.</summary>
public sealed class SelfInspectionTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public SelfInspectionTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Supplier_performs_the_checklist_and_accepted_result_reduces_the_incoming_inspection()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var order = (await mette.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=1"))!.Items.Single();
        var template = (await mette.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FlowSteps.IncomingType}"))!.First();
        var lookups = (await mette.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var supplierId = lookups.Suppliers.Single(s => s.Number == order.SupplierNumber).Id;
        var supplier = await FlowSteps.SupplierClientAsync(_factory, supplierId);
        var other = await FlowSteps.SupplierClientAsync(_factory, lookups.Suppliers.First(s => s.Id != supplierId).Id);

        // Only QC managers assign; the settings default to reduced inspection.
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync("/api/self-inspections", new CreateSelfInspectionInput { OrderId = order.Id, TemplateId = template.Id })));
        var settings = await FlowSteps.OkAsync<SelfInspectionSettingsDto>(sara.GetAsync("/api/admin/self-inspection-settings"));
        Assert.Equal("Reduced", settings.DefaultRelief);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(mette.GetAsync("/api/admin/self-inspection-settings")));
        var s = await FlowSteps.OkAsync<SelfInspectionDto>(mette.PostAsJsonAsync("/api/self-inspections", new CreateSelfInspectionInput { OrderId = order.Id, TemplateId = template.Id, Instructions = "Photograph the label." }));
        Assert.StartsWith($"SSI-{DateTime.UtcNow.Year}-", s.Number);
        Assert.Equal("Assigned", s.Status);
        Assert.Equal(supplierId, s.SupplierId);
        Assert.Equal(order.OrderNo, s.OrderNo);
        Assert.True(s.Can.CanCancel);

        // The supplier user is told and sees it; another supplier does not; suppliers never reach the internal API.
        var notes = (await supplier.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items;
        Assert.Contains(notes, n => n.Kind == "SelfInspectionAssigned" && n.Link == $"/self-inspections/{s.Id}");
        var list = (await supplier.GetFromJsonAsync<Paged<SelfInspectionListItemDto>>("/api/supplier/self-inspections"))!;
        Assert.Contains(list.Items, x => x.Id == s.Id);
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/supplier/self-inspections/{s.Id}")).StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await supplier.GetAsync($"/api/self-inspections/{s.Id}")).StatusCode);
        var mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.GetAsync($"/api/supplier/self-inspections/{s.Id}"));
        Assert.True(mine.Can.CanAnswer);
        Assert.Empty(mine.History);
        Assert.NotEmpty(mine.Missing);

        // Submitting needs every required answer and the inspector's name.
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(supplier.PostAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/submit", new SelfInspectionSubmitInput { Version = mine.Version, PerformedBy = "K. Z." })));
        foreach (var item in new[] { "coa", "label", "packaging" })
        {
            mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PutAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/answers/{item}", new AnswerInput { Outcome = "Pass" }));
        }
        mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PutAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/answers/hardness", new AnswerInput { NumberValue = 70 }));
        Assert.Equal("InProgress", mine.Status);
        Assert.Empty(mine.Missing);
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(supplier.PostAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/submit", new SelfInspectionSubmitInput { Version = mine.Version })));
        mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PostAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/submit", new SelfInspectionSubmitInput { Version = mine.Version, PerformedBy = "Katarzyna Z.", Comment = "Checked at loading." }));
        Assert.Equal("Submitted", mine.Status);
        Assert.Equal("Pass", mine.Result);
        Assert.False(mine.Can.CanAnswer);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(supplier.PutAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/answers/coa", new AnswerInput { Outcome = "Fail" })));
        Assert.Contains((await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items, n => n.Kind == "SelfInspectionSubmitted");

        // DAFA's QC accepts it; the relief rule gives reduced inspection.
        s = (await mette.GetFromJsonAsync<SelfInspectionDto>($"/api/self-inspections/{s.Id}"))!;
        Assert.True(s.Can.CanReview);
        Assert.Equal(HttpStatusCode.Forbidden, await FlowSteps.StatusAsync(jonas.PostAsJsonAsync($"/api/self-inspections/{s.Id}/review", new SelfInspectionReviewInput { Version = s.Version, Decision = "Accept" })));
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(mette.PostAsJsonAsync($"/api/self-inspections/{s.Id}/review", new SelfInspectionReviewInput { Version = s.Version, Decision = "Reject" })));
        s = await FlowSteps.OkAsync<SelfInspectionDto>(mette.PostAsJsonAsync($"/api/self-inspections/{s.Id}/review", new SelfInspectionReviewInput { Version = s.Version, Decision = "Accept" }));
        Assert.Equal("Accepted", s.Status);
        Assert.Equal("Reduced", s.Relief);
        Assert.Contains((await supplier.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items, n => n.Kind == "SelfInspectionReviewed");

        // The next incoming inspection of the same order samples on reduced inspection and links it, once.
        var incoming = await FlowSteps.IncomingAsync(jonas, 1000);
        Assert.Equal("Reduced", incoming.SamplingSeverity);
        Assert.Equal(s.Number, incoming.SelfInspection?.Number);
        s = (await mette.GetFromJsonAsync<SelfInspectionDto>($"/api/self-inspections/{s.Id}"))!;
        Assert.Equal(incoming.Id, s.UsedByInspection?.Id);
        var next = await FlowSteps.IncomingAsync(jonas, 1000);
        Assert.Equal("Normal", next.SamplingSeverity);
        Assert.Null(next.SelfInspection);

        // The scorecard shows the self-inspections apart.
        var scores = (await mette.GetFromJsonAsync<SupplierScorecardDto>("/api/dashboards/suppliers"))!;
        var row = scores.Suppliers.Single(x => x.SupplierId == supplierId);
        Assert.Equal(1, row.SelfInspections?.Accepted);

        // Settings: a rule per supplier; unknown reliefs are refused.
        Assert.Equal(HttpStatusCode.BadRequest, await FlowSteps.StatusAsync(sara.PutAsJsonAsync("/api/admin/self-inspection-settings", new SelfInspectionSettingsDto { DefaultRelief = "Skip" })));
        var saved = await FlowSteps.OkAsync<SelfInspectionSettingsDto>(sara.PutAsJsonAsync("/api/admin/self-inspection-settings", new SelfInspectionSettingsDto
        {
            DefaultRelief = "None",
            ValidDays = 14,
            Rules = new List<SelfInspectionRuleDto> { new() { SupplierId = supplierId, Relief = "Replace" } }
        }));
        Assert.Equal("None", saved.DefaultRelief);
        Assert.Equal("Replace", Assert.Single(saved.Rules).Relief);
    }

    [Fact]
    public async Task Returned_self_inspection_goes_back_to_the_supplier_and_failed_one_gives_no_relief()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var order = (await mette.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=5"))!.Items.Last();
        var template = (await mette.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FlowSteps.IncomingType}"))!.First();
        var s = await FlowSteps.OkAsync<SelfInspectionDto>(mette.PostAsJsonAsync("/api/self-inspections", new CreateSelfInspectionInput { OrderId = order.Id, TemplateId = template.Id }));
        var supplier = await FlowSteps.SupplierClientAsync(_factory, s.SupplierId);
        SelfInspectionDto mine = null!;
        foreach (var item in new[] { "label", "packaging" })
        {
            mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PutAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/answers/{item}", new AnswerInput { Outcome = "Pass" }));
        }
        mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PutAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/answers/coa", new AnswerInput { Outcome = "Fail", Comment = "Certificate missing" }));
        mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PutAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/answers/hardness", new AnswerInput { NumberValue = 70 }));
        mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PostAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/submit", new SelfInspectionSubmitInput { Version = mine.Version, PerformedBy = "QA" }));
        Assert.Equal("Fail", mine.Result);

        s = (await mette.GetFromJsonAsync<SelfInspectionDto>($"/api/self-inspections/{s.Id}"))!;
        s = await FlowSteps.OkAsync<SelfInspectionDto>(mette.PostAsJsonAsync($"/api/self-inspections/{s.Id}/review", new SelfInspectionReviewInput { Version = s.Version, Decision = "Return", Comment = "Send the certificate." }));
        Assert.Equal("InProgress", s.Status);
        mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.GetAsync($"/api/supplier/self-inspections/{s.Id}"));
        Assert.True(mine.Can.CanAnswer);
        Assert.Equal("Send the certificate.", mine.ReturnComment);
        mine = await FlowSteps.OkAsync<SelfInspectionDto>(supplier.PostAsJsonAsync($"/api/supplier/self-inspections/{s.Id}/submit", new SelfInspectionSubmitInput { Version = mine.Version, PerformedBy = "QA" }));
        s = (await mette.GetFromJsonAsync<SelfInspectionDto>($"/api/self-inspections/{s.Id}"))!;
        s = await FlowSteps.OkAsync<SelfInspectionDto>(mette.PostAsJsonAsync($"/api/self-inspections/{s.Id}/review", new SelfInspectionReviewInput { Version = s.Version, Decision = "Accept" }));
        Assert.Equal("Accepted", s.Status);
        Assert.Equal("None", s.Relief);

        // Registers and CSV; a cancelled one is out of the supplier's to-do.
        Assert.Contains((await mette.GetFromJsonAsync<Paged<SelfInspectionListItemDto>>("/api/self-inspections?status=Accepted"))!.Items, x => x.Id == s.Id);
        Assert.Contains(s.Number, await mette.GetStringAsync("/api/self-inspections/export"));
        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.Equal(HttpStatusCode.NotFound, (await anna.GetAsync($"/api/self-inspections/{s.Id}")).StatusCode);
        var second = await FlowSteps.OkAsync<SelfInspectionDto>(mette.PostAsJsonAsync("/api/self-inspections", new CreateSelfInspectionInput { OrderId = order.Id, TemplateId = template.Id }));
        second = await FlowSteps.OkAsync<SelfInspectionDto>(mette.PostAsJsonAsync($"/api/self-inspections/{second.Id}/cancel", new CapaTransitionInput { Version = second.Version, Comment = "Order moved." }));
        Assert.Equal("Cancelled", second.Status);
        Assert.Equal(HttpStatusCode.NotFound, await FlowSteps.StatusAsync(supplier.PutAsJsonAsync($"/api/supplier/self-inspections/{second.Id}/answers/coa", new AnswerInput { Outcome = "Pass" })));
    }
}

/// <summary>Release 4, batch H: the defect photo gallery (P12) and its scope.</summary>
public sealed class GalleryTests : IClassFixture<ApiFactory>
{
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");
    private readonly ApiFactory _factory;

    public GalleryTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Gallery_shows_defect_photos_within_site_and_supplier_scope()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        // A defect photo is taken while the inspection is open; the lot is then approved.
        var i = await FlowSteps.DefectAsync(jonas, await FlowSteps.IncomingAsync(jonas), "Critical");
        var defect = i.Defects.Single();
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Png);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        form.Add(file, "file", "d.png");
        form.Add(new StringContent(defect.Id.ToString()), "defectId");
        form.Add(new StringContent("Crack at the flange"), "caption");
        i = await FlowSteps.OkAsync<InspectionDto>(jonas.PostAsync($"/api/inspections/{i.Id}/photos", form));
        i = await FlowSteps.ApproveAsync(mette, await FlowSteps.SubmitAsync(jonas, i));
        var photos = (await jonas.GetFromJsonAsync<Paged<GalleryPhotoDto>>("/api/gallery"))!;
        var p = Assert.Single(photos.Items, x => x.InspectionId == i.Id);
        Assert.Equal(defect.Id, p.DefectId);
        Assert.Equal("DK", p.SiteCode);
        Assert.Equal("Crack at the flange", p.Caption);
        // Filters.
        Assert.Contains((await jonas.GetFromJsonAsync<Paged<GalleryPhotoDto>>($"/api/gallery?supplierId={i.SupplierId}&itemNo={i.ItemNo}&severity={defect.Severity}"))!.Items, x => x.PhotoId == p.PhotoId);
        Assert.DoesNotContain((await jonas.GetFromJsonAsync<Paged<GalleryPhotoDto>>("/api/gallery?severity=Minor"))!.Items, x => x.PhotoId == p.PhotoId);
        Assert.DoesNotContain((await jonas.GetFromJsonAsync<Paged<GalleryPhotoDto>>($"/api/gallery?from={DateTime.UtcNow.AddDays(2):yyyy-MM-dd}"))!.Items, x => x.PhotoId == p.PhotoId);

        // Another site does not see it; management sees all sites.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.DoesNotContain((await anna.GetFromJsonAsync<Paged<GalleryPhotoDto>>("/api/gallery"))!.Items, x => x.PhotoId == p.PhotoId);
        var henrik = await _factory.SignInAsync("Henrik Vang");
        Assert.Contains((await henrik.GetFromJsonAsync<Paged<GalleryPhotoDto>>("/api/gallery"))!.Items, x => x.PhotoId == p.PhotoId);

        // The supplier sees it once the inspection is shared, never other suppliers' photos, and not the internal gallery.
        var supplier = await FlowSteps.SupplierClientAsync(_factory, i.SupplierId!.Value);
        Assert.DoesNotContain((await supplier.GetFromJsonAsync<Paged<GalleryPhotoDto>>("/api/supplier/gallery"))!.Items, x => x.PhotoId == p.PhotoId);
        Assert.NotEqual(HttpStatusCode.OK, (await supplier.GetAsync("/api/gallery")).StatusCode);
        i = (await mette.GetFromJsonAsync<InspectionDto>($"/api/inspections/{i.Id}"))!;
        await FlowSteps.OkAsync<InspectionDto>(mette.PostAsJsonAsync($"/api/inspections/{i.Id}/share", new ShareInspectionInput { Version = i.Version, Shared = true }));
        var shared = (await supplier.GetFromJsonAsync<Paged<GalleryPhotoDto>>("/api/supplier/gallery"))!;
        var mine = Assert.Single(shared.Items, x => x.PhotoId == p.PhotoId);
        Assert.Null(mine.SiteCode);
        Assert.Equal(HttpStatusCode.OK, (await supplier.GetAsync($"/api/supplier/inspections/{i.Id}/photos/{p.PhotoId}")).StatusCode);
        var lookups = (await mette.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var other = await FlowSteps.SupplierClientAsync(_factory, lookups.Suppliers.First(s => s.Id != i.SupplierId).Id);
        Assert.DoesNotContain((await other.GetFromJsonAsync<Paged<GalleryPhotoDto>>("/api/supplier/gallery"))!.Items, x => x.PhotoId == p.PhotoId);
    }
}
