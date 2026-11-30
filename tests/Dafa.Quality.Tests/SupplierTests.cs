using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

/// <summary>
/// Supplier access (T19): invitation, sign-in, the supplier boundary on every internal endpoint and
/// IDOR checks per resource (inspection, photo, defect, CAPA, CAPA action): a supplier sees only
/// what DAFA shared with its own supplier and can change only its own part of a CAPA.
/// </summary>
public sealed class SupplierTests : IClassFixture<ApiFactory>
{
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private static readonly byte[] Jpeg = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, (byte)'J', (byte)'F', (byte)'I', (byte)'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xD9 };
    private readonly ApiFactory _factory;

    public SupplierTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow);

    private HttpClient NewClient()
    {
        var client = _factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-Requested-With", "dafa-quality");
        return client;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    /// <summary>The admin invites a supplier user; returns the user and the token from the outbox e-mail.</summary>
    private async Task<(AdminUserDto User, string Token)> InviteAsync(Guid supplierId, string language = "en")
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var email = $"s{Guid.NewGuid():N}@supplier.example.com";
        var user = await OkAsync<AdminUserDto>(admin.PostAsJsonAsync("/api/admin/users/suppliers", new InviteSupplierUserInput { Name = "Test Supplier " + email[..6], Email = email, SupplierId = supplierId, Language = language }));
        Assert.True(user.IsExternal);
        Assert.Equal(new List<string> { "Supplier" }, user.Roles);
        Assert.Equal("Pending", user.Invitation);
        var outbox = (await admin.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!;
        var mail = outbox.First(m => m.To == email);
        var token = Regex.Match(mail.Body, @"token=([A-Za-z0-9_-]{43})").Groups[1].Value;
        Assert.Equal(43, token.Length);
        return (user, token);
    }

    private async Task<(HttpClient Client, MeDto Me)> AcceptAsync(string token)
    {
        var client = NewClient();
        var me = await OkAsync<MeDto>(client.PostAsJsonAsync("/api/dev/invitations/accept", new InvitationTokenInput { Token = token }));
        return (client, me);
    }

    private async Task<HttpClient> SupplierClientAsync(Guid supplierId, string language = "en") => (await AcceptAsync((await InviteAsync(supplierId, language)).Token)).Client;

    private sealed record Setup(InspectionDto Inspection, Guid SupplierA, Guid SupplierB, DefectDto OwnDefect, DefectDto OtherDefect, PhotoDto OwnPhoto, PhotoDto OtherPhoto);

    /// <summary>An approved incoming inspection of supplier A with a defect of A and one attributed to B, each with a photo.</summary>
    private async Task<Setup> ApprovedIncomingAsync()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var lookups = (await jonas.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var order = (await jonas.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=1"))!.Items.Single();
        var supplierA = lookups.Suppliers.Single(s => s.Number == order.SupplierNumber).Id;
        var supplierB = lookups.Suppliers.First(s => s.Id != supplierA).Id;
        var template = (await jonas.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={IncomingType}"))!.First();
        var i = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = IncomingType, TemplateId = template.Id, OrderId = order.Id }));
        Assert.Equal(supplierA, i.SupplierId);
        foreach (var item in new[] { "coa", "label", "packaging" })
        {
            i = await OkAsync<InspectionDto>(jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{item}", new AnswerInput { Outcome = "Pass" }));
        }
        i = await OkAsync<InspectionDto>(jonas.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/hardness", new AnswerInput { NumberValue = 70 }));
        i = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput { Description = "Torn foam edge", Severity = "Minor", Quantity = 2, Disposition = "Rework", Hours = 1.5m }));
        i = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput { Description = "Pallet damaged by the carrier", Severity = "Minor", Quantity = 1, Disposition = "Accept", SupplierId = supplierB }));
        var own = i.Defects.Single(d => d.Description == "Torn foam edge");
        var other = i.Defects.Single(d => d.Description == "Pallet damaged by the carrier");
        Assert.Equal(supplierA, own.SupplierId);
        i = await UploadAsync(jonas, i.Id, own.Id);
        i = await UploadAsync(jonas, i.Id, other.Id);
        var ownPhoto = i.Photos.Single(p => p.DefectId == own.Id);
        var otherPhoto = i.Photos.Single(p => p.DefectId == other.Id);
        i = await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version }));
        Assert.False(i.Can.CanShare);
        var mette = await _factory.SignInAsync("Mette Holm");
        i = await OkAsync<InspectionDto>(mette.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version }));
        Assert.True(i.Can.CanShare);
        return new Setup(i, supplierA, supplierB, own, other, ownPhoto, otherPhoto);
    }

    private static async Task<InspectionDto> UploadAsync(HttpClient client, Guid id, Guid defectId)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "file", "p.jpg");
        form.Add(new StringContent(defectId.ToString()), "defectId");
        return await OkAsync<InspectionDto>(client.PostAsync($"/api/inspections/{id}/photos", form));
    }

    private static async Task<InspectionDto> ShareAsync(HttpClient client, InspectionDto i, bool shared = true) =>
        await OkAsync<InspectionDto>(client.PostAsJsonAsync($"/api/inspections/{i.Id}/share", new ShareInspectionInput { Version = i.Version, Shared = shared }));

    [Fact]
    public async Task Invitation_signs_in_once_and_gives_a_supplier_only_profile()
    {
        var supplierId = (await (await _factory.SignInAsync("Sara Dahl")).GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Suppliers.First().Id;
        var (user, token) = await InviteAsync(supplierId, "pl");

        // Wrong or malformed tokens get one generic answer.
        var stranger = NewClient();
        var wrong = await stranger.PostAsJsonAsync("/api/dev/invitations/accept", new InvitationTokenInput { Token = new string('A', 43) });
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        var malformed = await stranger.PostAsJsonAsync("/api/dev/invitations/accept", new InvitationTokenInput { Token = "x" });
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        var wrongProblem = await wrong.Content.ReadFromJsonAsync<Microsoft.AspNetCore.Mvc.ProblemDetails>();
        var malformedProblem = await malformed.Content.ReadFromJsonAsync<Microsoft.AspNetCore.Mvc.ProblemDetails>();
        Assert.Equal(wrongProblem!.Detail, malformedProblem!.Detail);
        var check = await OkAsync<InvitationInfoDto>(stranger.PostAsJsonAsync("/api/auth/invitations/check", new InvitationTokenInput { Token = new string('A', 43) }));
        Assert.False(check.Valid);
        Assert.Null(check.Email);

        var info = await OkAsync<InvitationInfoDto>(stranger.PostAsJsonAsync("/api/auth/invitations/check", new InvitationTokenInput { Token = token }));
        Assert.True(info.Valid);
        Assert.Equal(user.Email, info.Email);

        var (client, me) = await AcceptAsync(token);
        Assert.True(me.IsExternal);
        Assert.Equal(new List<string> { "Supplier" }, me.Roles);
        Assert.Equal(supplierId, me.SupplierId);
        Assert.Empty(me.SiteIds);
        Assert.False(me.SeesAllSites);
        Assert.Equal("pl", me.Language);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/supplier/summary")).StatusCode);

        // Single use.
        var again = await NewClient().PostAsJsonAsync("/api/dev/invitations/accept", new InvitationTokenInput { Token = token });
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
        var admin = await _factory.SignInAsync("Sara Dahl");
        var row = await OkAsync<AdminUserDto>(admin.GetAsync($"/api/admin/users/{user.Id}"));
        Assert.Equal("Accepted", row.Invitation);

        // Sign-ins and the invitation are in the audit log.
        var audit = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=User&entityId={user.Id}"))!;
        Assert.Contains(audit.Items, a => a.Action == "Signed in");
        Assert.Contains(audit.Items, a => a.Action == "Invitation accepted");
        Assert.Contains(audit.Items, a => a.Action == "Invited");
    }

    [Fact]
    public async Task A_new_invitation_revokes_the_old_link_and_deactivation_ends_access()
    {
        var supplierId = (await (await _factory.SignInAsync("Sara Dahl")).GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Suppliers.First().Id;
        var (user, first) = await InviteAsync(supplierId);
        var admin = await _factory.SignInAsync("Sara Dahl");
        await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{user.Id}/invite", null));
        Assert.Equal(HttpStatusCode.BadRequest, (await NewClient().PostAsJsonAsync("/api/dev/invitations/accept", new InvitationTokenInput { Token = first })).StatusCode);

        var outbox = (await admin.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!;
        var second = Regex.Match(outbox.First(m => m.To == user.Email).Body, @"token=([A-Za-z0-9_-]{43})").Groups[1].Value;
        Assert.NotEqual(first, second);
        var (client, _) = await AcceptAsync(second);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/me")).StatusCode);

        await OkAsync<AdminUserDto>(admin.PostAsync($"/api/admin/users/{user.Id}/deactivate", null));
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/me")).StatusCode);
    }

    [Fact]
    public async Task Supplier_cannot_reach_internal_endpoints()
    {
        var setup = await ApprovedIncomingAsync();
        var supplier = await SupplierClientAsync(setup.SupplierA);
        var i = setup.Inspection;
        var id = i.Id;
        var gets = new[]
        {
            "/api/inspections", $"/api/inspections/{id}", "/api/inspections/export", $"/api/inspections/{id}/report",
            $"/api/inspections/{id}/photos/{setup.OwnPhoto.Id}", $"/api/inspections/{id}/signatures/{Guid.NewGuid()}",
            "/api/defects", "/api/capas", "/api/capas/export", "/api/capas/supplier-escalation", "/api/dashboards/quality",
            "/api/dashboards/copq", "/api/dashboards/suppliers", "/api/orders", "/api/templates", "/api/sites",
            "/api/admin/users", "/api/admin/system/audit", "/api/admin/system/outbox", "/api/admin/orders/status"
        };
        foreach (var url in gets)
        {
            var response = await supplier.GetAsync(url);
            Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"GET {url}: expected 403, got {(int)response.StatusCode}");
        }
        var posts = new[]
        {
            "/api/inspections", $"/api/inspections/{id}/share", $"/api/inspections/{id}/approve", $"/api/inspections/{id}/defects",
            "/api/capas", "/api/admin/users/suppliers", "/api/admin/system/jobs/run"
        };
        foreach (var url in posts)
        {
            var response = await supplier.PostAsJsonAsync(url, new { });
            Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"POST {url}: expected 403, got {(int)response.StatusCode}");
        }

        // The look-ups are cut down to the supplier itself: no users, no exchange rates, no other suppliers.
        var lookups = (await supplier.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        Assert.Empty(lookups.Users);
        Assert.Empty(lookups.FxRates);
        Assert.Empty(lookups.Sites);
        Assert.Equal(setup.SupplierA, Assert.Single(lookups.Suppliers).Id);

        // Internal users cannot use the supplier portal either.
        var mette = await _factory.SignInAsync("Mette Holm");
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync("/api/supplier/inspections")).StatusCode);
    }

    [Fact]
    public async Task Supplier_sees_only_shared_inspections_of_its_own_supplier_without_costs()
    {
        var setup = await ApprovedIncomingAsync();
        var a = await SupplierClientAsync(setup.SupplierA, "da");
        var b = await SupplierClientAsync(setup.SupplierB);
        var id = setup.Inspection.Id;

        // Not shared yet: not found, also for the photo.
        Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync($"/api/supplier/inspections/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync($"/api/supplier/inspections/{id}/photos/{setup.OwnPhoto.Id}")).StatusCode);
        Assert.DoesNotContain((await a.GetFromJsonAsync<Paged<SupplierInspectionSummaryDto>>("/api/supplier/inspections"))!.Items, x => x.Id == id);

        // An inspector cannot share; the QC manager of the site can.
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.PostAsJsonAsync($"/api/inspections/{id}/share", new ShareInspectionInput { Version = setup.Inspection.Version, Shared = true })).StatusCode);
        var mette = await _factory.SignInAsync("Mette Holm");
        var shared = await ShareAsync(mette, setup.Inspection);
        Assert.NotNull(shared.SharedWithSupplierAt);
        Assert.Equal("Mette Holm", shared.SharedWithSupplierByName);

        // Supplier A is told, in Danish.
        var notes = (await a.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
        var note = Assert.Single(notes.Items, n => n.Link == $"/inspections/{id}");
        Assert.StartsWith("Inspektionsresultat", note.Title);

        var raw = await a.GetStringAsync($"/api/supplier/inspections/{id}");
        foreach (var hidden in new[] { "costTotal", "costDkk", "hourlyRate", "\"hours\"", "materialAmount", "inspectorName", "approvedByName", "overrideComment", "Pallet damaged" })
        {
            Assert.DoesNotContain(hidden, raw, StringComparison.OrdinalIgnoreCase);
        }
        var detail = await OkAsync<SupplierInspectionDto>(a.GetAsync($"/api/supplier/inspections/{id}"));
        Assert.Equal(setup.Inspection.Number, detail.Number);
        var defect = Assert.Single(detail.Defects);
        Assert.Equal(setup.OwnDefect.Id, defect.Id);
        var photo = Assert.Single(detail.Photos);
        Assert.Equal(setup.OwnPhoto.Id, photo.Id);
        Assert.Contains((await a.GetFromJsonAsync<Paged<SupplierInspectionSummaryDto>>("/api/supplier/inspections"))!.Items, x => x.Id == id);

        // Photos: own defect yes, the other supplier's defect no, an unknown id no.
        Assert.Equal(HttpStatusCode.OK, (await a.GetAsync($"/api/supplier/inspections/{id}/photos/{setup.OwnPhoto.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync($"/api/supplier/inspections/{id}/photos/{setup.OtherPhoto.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync($"/api/supplier/inspections/{id}/photos/{Guid.NewGuid()}")).StatusCode);

        // Defects list: only the defect of A on a shared inspection.
        var defects = (await a.GetFromJsonAsync<Paged<SupplierDefectDto>>("/api/supplier/defects?pageSize=200"))!;
        Assert.Contains(defects.Items, d => d.Id == setup.OwnDefect.Id);
        Assert.DoesNotContain(defects.Items, d => d.Id == setup.OtherDefect.Id);

        // Supplier B: the inspection is A's, so nothing of it, although one defect is attributed to B.
        Assert.Equal(HttpStatusCode.NotFound, (await b.GetAsync($"/api/supplier/inspections/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await b.GetAsync($"/api/supplier/inspections/{id}/photos/{setup.OtherPhoto.Id}")).StatusCode);
        Assert.DoesNotContain((await b.GetFromJsonAsync<Paged<SupplierInspectionSummaryDto>>("/api/supplier/inspections?pageSize=100"))!.Items, x => x.Id == id);
        Assert.DoesNotContain((await b.GetFromJsonAsync<Paged<SupplierDefectDto>>("/api/supplier/defects?pageSize=200"))!.Items, d => d.InspectionId == id);

        // Taking it back hides it again.
        await ShareAsync(mette, shared, shared: false);
        Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync($"/api/supplier/inspections/{id}")).StatusCode);
    }

    [Fact]
    public async Task Supplier_answers_an_escalated_capa_but_cannot_verify_or_touch_dafa_actions()
    {
        var setup = await ApprovedIncomingAsync();
        var mette = await _factory.SignInAsync("Mette Holm");
        var capa = await OkAsync<CapaDto>(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { DefectId = setup.OwnDefect.Id }));
        Assert.Equal(setup.SupplierA, capa.SupplierId);
        capa = await OkAsync<CapaDto>(mette.PostAsJsonAsync($"/api/capas/{capa.Id}/actions", new CapaActionInput { Kind = "Containment", Description = "Sort the stock at DAFA" }));
        var dafaAction = capa.Actions.Single();

        var a = await SupplierClientAsync(setup.SupplierA, "it");
        var b = await SupplierClientAsync(setup.SupplierB);

        // Not escalated yet: not found.
        Assert.Equal(HttpStatusCode.NotFound, (await a.GetAsync($"/api/supplier/capas/{capa.Id}")).StatusCode);

        capa = await OkAsync<CapaDto>(mette.PutAsJsonAsync($"/api/capas/{capa.Id}", new UpdateCapaInput
        {
            Version = capa.Version, Title = capa.Title, Problem = capa.Problem, Severity = capa.Severity, OwnerId = capa.OwnerId,
            DueDate = capa.DueDate, SupplierId = capa.SupplierId, SupplierEscalated = true
        }));
        var notes = (await a.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
        var note = Assert.Single(notes.Items, n => n.Link == $"/capa/{capa.Id}");
        Assert.Contains("DAFA chiede", note.Title);

        var view = await OkAsync<SupplierCapaDto>(a.GetAsync($"/api/supplier/capas/{capa.Id}"));
        Assert.True(view.Can.CanRespond);
        Assert.Equal("Mette Holm", view.ContactName);
        Assert.False(Assert.Single(view.Actions).Mine);
        Assert.Contains((await a.GetFromJsonAsync<Paged<SupplierCapaSummaryDto>>("/api/supplier/capas"))!.Items, x => x.Id == capa.Id);

        // Supplier B: nothing.
        Assert.Equal(HttpStatusCode.NotFound, (await b.GetAsync($"/api/supplier/capas/{capa.Id}")).StatusCode);
        Assert.DoesNotContain((await b.GetFromJsonAsync<Paged<SupplierCapaSummaryDto>>("/api/supplier/capas"))!.Items, x => x.Id == capa.Id);
        Assert.Equal(HttpStatusCode.NotFound, (await b.PutAsJsonAsync($"/api/supplier/capas/{capa.Id}", new SupplierCapaUpdateInput { Version = view.Version, SupplierResponse = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await b.PostAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions", new SupplierCapaActionInput { Description = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await b.PostAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions/{dafaAction.Id}/complete", new CompleteCapaActionInput { Done = true })).StatusCode);

        // Respond (stale version is a conflict), add and complete an own action.
        Assert.Equal(HttpStatusCode.Conflict, (await a.PutAsJsonAsync($"/api/supplier/capas/{capa.Id}", new SupplierCapaUpdateInput { Version = Guid.NewGuid(), SupplierResponse = "x" })).StatusCode);
        view = await OkAsync<SupplierCapaDto>(a.PutAsJsonAsync($"/api/supplier/capas/{capa.Id}", new SupplierCapaUpdateInput { Version = view.Version, SupplierReference = "8D-77", SupplierResponse = "Cutting blade was worn; replaced and added a daily check." }));
        Assert.Equal("8D-77", view.SupplierReference);
        Assert.NotNull(view.SupplierRespondedAt);
        Assert.Equal(HttpStatusCode.BadRequest, (await a.PostAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions", new SupplierCapaActionInput { Description = "Late", DueDate = Today.AddDays(-1) })).StatusCode);
        view = await OkAsync<SupplierCapaDto>(a.PostAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions", new SupplierCapaActionInput { Kind = "Corrective", Description = "Replace blades weekly", DueDate = Today.AddDays(10) }));
        var mine = view.Actions.Single(x => x.Mine);
        view = await OkAsync<SupplierCapaDto>(a.PostAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions/{mine.Id}/complete", new CompleteCapaActionInput { Done = true, Note = "Done in week 48" }));
        Assert.True(view.Actions.Single(x => x.Id == mine.Id).Done);

        // DAFA's action: neither complete, change nor remove.
        Assert.Equal(HttpStatusCode.Forbidden, (await a.PostAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions/{dafaAction.Id}/complete", new CompleteCapaActionInput { Done = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await a.PutAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions/{dafaAction.Id}", new SupplierCapaActionInput { Description = "changed" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await a.DeleteAsync($"/api/supplier/capas/{capa.Id}/actions/{dafaAction.Id}")).StatusCode);
        // An action id of another CAPA is not found.
        Assert.Equal(HttpStatusCode.NotFound, (await a.PostAsJsonAsync($"/api/supplier/capas/{capa.Id}/actions/{Guid.NewGuid()}/complete", new CompleteCapaActionInput { Done = true })).StatusCode);

        // No workflow steps for the supplier: the internal endpoints are closed.
        foreach (var step in new[] { "start", "submit", "close", "return" })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await a.PostAsJsonAsync($"/api/capas/{capa.Id}/{step}", new { version = view.Version })).StatusCode);
        }
        Assert.Equal(HttpStatusCode.Forbidden, (await a.DeleteAsync($"/api/capas/{capa.Id}")).StatusCode);

        // DAFA sees the answer and the supplier's action; the owner was told.
        var internalView = await OkAsync<CapaDto>(mette.GetAsync($"/api/capas/{capa.Id}"));
        Assert.Equal("8D-77", internalView.SupplierReference);
        Assert.StartsWith("Cutting blade", internalView.SupplierResponse);
        Assert.Equal(2, internalView.Actions.Count);
        var ownerNotes = (await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
        Assert.Contains(ownerNotes.Items, n => n.Link == $"/capa/{capa.Id}" && n.Kind == "CapaSupplierUpdate");

        // In verification the supplier can only read.
        internalView = await OkAsync<CapaDto>(mette.PutAsJsonAsync($"/api/capas/{capa.Id}", new UpdateCapaInput
        {
            Version = internalView.Version, Title = internalView.Title, Problem = internalView.Problem, RootCause = "Worn blade at the supplier", Severity = internalView.Severity,
            OwnerId = internalView.OwnerId, DueDate = internalView.DueDate, SupplierId = internalView.SupplierId, SupplierEscalated = true, SupplierReference = internalView.SupplierReference
        }));
        internalView = await OkAsync<CapaDto>(mette.PostAsJsonAsync($"/api/capas/{capa.Id}/actions/{dafaAction.Id}/complete", new CompleteCapaActionInput { Done = true }));
        internalView = await OkAsync<CapaDto>(mette.PostAsJsonAsync($"/api/capas/{capa.Id}/submit", new CapaTransitionInput { Version = internalView.Version, Comment = "Done" }));
        Assert.Equal("Verification", internalView.Status);
        view = await OkAsync<SupplierCapaDto>(a.GetAsync($"/api/supplier/capas/{capa.Id}"));
        Assert.False(view.Can.CanRespond);
        Assert.Equal(HttpStatusCode.Forbidden, (await a.PutAsJsonAsync($"/api/supplier/capas/{capa.Id}", new SupplierCapaUpdateInput { Version = view.Version, SupplierResponse = "late" })).StatusCode);
    }

    [Fact]
    public async Task Supplier_summary_counts_only_its_own_data()
    {
        var setup = await ApprovedIncomingAsync();
        var mette = await _factory.SignInAsync("Mette Holm");
        await ShareAsync(mette, setup.Inspection);
        var a = await SupplierClientAsync(setup.SupplierA);
        var summary = await OkAsync<SupplierSummaryDto>(a.GetAsync("/api/supplier/summary"));
        Assert.True(summary.InspectionsShared >= 1);
        Assert.False(string.IsNullOrEmpty(summary.SupplierName));
    }
}
