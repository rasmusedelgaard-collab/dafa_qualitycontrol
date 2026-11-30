using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>Data retention (T20): defaults, preview, switch, review, the run with files, stubs and idempotency.</summary>
public sealed class RetentionTests : IClassFixture<CapaApiFactory>
{
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    private static readonly byte[] Jpeg = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, (byte)'J', (byte)'F', (byte)'I', (byte)'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xD9 };
    private readonly CapaApiFactory _factory;

    public RetentionTests(CapaApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static async Task<InspectionDto> StartIncomingAsync(HttpClient client)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={IncomingType}"))!.First();
        var i = await OkAsync<InspectionDto>(client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = IncomingType, TemplateId = template.Id, OrderId = order.Id, LotSize = 500 }));
        i = await OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/coa", new AnswerInput { Outcome = "Pass" }));
        i = await OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/label", new AnswerInput { Outcome = "Pass" }));
        i = await OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/packaging", new AnswerInput { Outcome = "Pass" }));
        return await OkAsync<InspectionDto>(client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/hardness", new AnswerInput { NumberValue = 70 }));
    }

    private static async Task<InspectionDto> FinishAsync(HttpClient inspector, HttpClient manager, InspectionDto i)
    {
        i = await OkAsync<InspectionDto>(inspector.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version }));
        return i.Status == "Approved" ? i : await OkAsync<InspectionDto>(manager.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version }));
    }

    private static async Task<InspectionDto> AddPhotoAsync(HttpClient client, InspectionDto i)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "file", "p.jpg");
        return await OkAsync<InspectionDto>(client.PostAsync($"/api/inspections/{i.Id}/photos", form));
    }

    private static RetentionInput Input(RetentionSettingsDto s, bool enabled, string incomingAction) => new()
    {
        DeletionEnabled = enabled,
        InspectionYears = s.InspectionYears,
        CapaYears = s.CapaYears,
        NotificationMonths = s.NotificationMonths,
        OutboxDays = s.OutboxDays,
        InvitationDays = s.InvitationDays,
        AuditYears = s.AuditYears,
        Types = new List<RetentionTypeInput> { new() { Id = IncomingType, Years = null, Action = incomingAction } }
    };

    [Fact]
    public async Task Only_admins_see_or_change_retention()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync("/api/admin/retention")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.PutAsJsonAsync("/api/admin/retention", new RetentionInput())).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.PostAsync("/api/admin/retention/run", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.GetAsync("/api/admin/retention/review")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await mette.PostAsJsonAsync("/api/admin/retention/review/delete", new RetentionConfirmInput())).StatusCode);
    }

    [Fact]
    public async Task Retention_previews_then_removes_only_what_has_expired()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");

        // Defaults: nothing is deleted until an admin switches it on.
        var overview = (await admin.GetFromJsonAsync<RetentionOverviewDto>("/api/admin/retention"))!;
        var s = overview.Settings;
        Assert.False(s.DeletionEnabled);
        Assert.Equal((10, 10, 12, 90, 7, 10), (s.InspectionYears, s.CapaYears, s.NotificationMonths, s.OutboxDays, s.InvitationDays, s.AuditYears));
        Assert.All(overview.Types, t => Assert.Equal("ReviewThenDelete", t.Action));

        // A finished inspection with a photo, an unfinished one, and a finished one with an open CAPA.
        var done = await StartIncomingAsync(jonas);
        done = await AddPhotoAsync(jonas, done);
        done = await FinishAsync(jonas, mette, done);
        var open = await StartIncomingAsync(jonas);
        var withCapa = await FinishAsync(jonas, mette, await StartIncomingAsync(jonas));
        var metteId = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Users.Single(u => u.Name == "Mette Holm").Id;
        await OkAsync<CapaDto>(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { InspectionId = withCapa.Id, Title = "Hold the lot", Problem = "Check again.", OwnerId = metteId, DueDate = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(30) }));
        string photoKey;
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
            photoKey = await db.Photos.AsNoTracking().Where(p => p.InspectionId == done.Id).Select(p => p.FileKey).SingleAsync();
        }
        var store = _factory.Services.GetRequiredService<IFileStore>();
        await using (var stream = await store.OpenAsync(photoKey, CancellationToken.None))
        {
            Assert.True(stream.Length > 0);
        }

        try
        {
            // Eleven years later.
            _factory.Clock.Offset = TimeSpan.FromDays(365 * 11 + 3);
            overview = (await admin.GetFromJsonAsync<RetentionOverviewDto>("/api/admin/retention"))!;
            Assert.True(overview.Preview.WaitingForReview >= 1);
            Assert.True(overview.Preview.HeldByCapa >= 1);
            Assert.Equal(0, overview.Preview.Next.Inspections);
            Assert.True(overview.Preview.Next.Notifications > 0);
            Assert.True(overview.Preview.Next.Capas >= 1);

            var review = (await admin.GetFromJsonAsync<RetentionReviewDto>("/api/admin/retention/review"))!;
            Assert.Contains(review.Items, x => x.Id == done.Id && x.SiteCode == "DK");
            Assert.DoesNotContain(review.Items, x => x.Id == open.Id || x.Id == withCapa.Id);

            // Switched off: run now and confirming are refused; the daily job only reports.
            Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsync("/api/admin/retention/run", null)).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await admin.PostAsJsonAsync("/api/admin/retention/review/delete", new RetentionConfirmInput { Ids = new List<Guid> { done.Id } })).StatusCode);
            var jobs = (await admin.PostAsync("/api/admin/system/jobs/run", null));
            Assert.Equal(HttpStatusCode.OK, jobs.StatusCode);
            Assert.Contains("switched off", await jobs.Content.ReadAsStringAsync());
            Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/inspections/{done.Id}")).StatusCode);

            // The audit log is never kept shorter than the records.
            var tooShort = Input(s, true, "DeleteAutomatically");
            tooShort.AuditYears = 5;
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync("/api/admin/retention", tooShort)).StatusCode);

            overview = await OkAsync<RetentionOverviewDto>(admin.PutAsJsonAsync("/api/admin/retention", Input(s, true, "DeleteAutomatically")));
            Assert.True(overview.Settings.DeletionEnabled);
            Assert.Equal("DeleteAutomatically", overview.Types.Single(t => t.Id == IncomingType).Action);
            Assert.True(overview.Preview.Next.Inspections >= 1);
            Assert.True(overview.Preview.Next.Photos >= 1);
            Assert.True(overview.Preview.Next.Files >= 1);

            var run = await OkAsync<RetentionRunDto>(admin.PostAsync("/api/admin/retention/run", null));
            Assert.True(run.Ran);
            Assert.True(run.Removed.Inspections >= 1);
            Assert.True(run.Removed.Photos >= 1);
            Assert.True(run.Removed.Capas >= 1);
            Assert.True(run.Removed.Notifications > 0);
            Assert.Equal(0, run.Skipped);

            // Gone with the photo file; open records and the one with a CAPA stay.
            Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync($"/api/inspections/{done.Id}")).StatusCode);
            await Assert.ThrowsAnyAsync<Exception>(async () => await store.OpenAsync(photoKey, CancellationToken.None));
            Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/inspections/{open.Id}")).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/api/inspections/{withCapa.Id}")).StatusCode);
            var closed = (await admin.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas?status=Closed"))!;
            Assert.Empty(closed.Items);
            Assert.NotEmpty((await admin.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas?status=Open"))!.Items);
            var notifications = (await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
            Assert.DoesNotContain(notifications.Items, n => n.Link.Contains(done.Id.ToString()));

            // Idempotent: a second run finds no records any more.
            var again = await OkAsync<RetentionRunDto>(admin.PostAsync("/api/admin/retention/run", null));
            Assert.Equal(0, again.Removed.Inspections);
            Assert.Equal(0, again.Removed.Capas);
            Assert.Equal(0, again.Removed.Notifications);

            // Audited: the switch with before/after, a summary per run (counts only) and a stub per record.
            var log = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>("/api/admin/system/audit?entityType=Retention&pageSize=50"))!;
            var switched = Assert.Single(log.Items, a => a.Action == "Deletion switched on");
            Assert.Contains(switched.Changes, c => c.Field == "Deletion switched on" && c.Before == "No" && c.After == "Yes");
            Assert.Contains(switched.Changes, c => c.Field.StartsWith("Incoming") && c.After == "Delete automatically");
            Assert.Contains(log.Items, a => a.Action == "Retention run" && a.Text.Contains("inspection"));
            var stub = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=Inspection&entityId={done.Id}"))!;
            var deleted = Assert.Single(stub.Items, a => a.Action == "Deleted by retention");
            Assert.Contains(done.Number, deleted.Text);
            Assert.Equal(SiteDk, deleted.SiteId);
            Assert.False(deleted.EntityExists);
        }
        finally
        {
            _factory.Clock.Offset = TimeSpan.Zero;
        }
    }
}
