using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Dtos;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>A clock the tests can move forward (the reminder job works on dates).</summary>
public sealed class ShiftedClock : IClock
{
    public TimeSpan Offset { get; set; }
    public DateTime UtcNow => DateTime.UtcNow + Offset;
}

/// <summary>The API with a clock the tests can move.</summary>
public sealed class CapaApiFactory : ApiFactory
{
    public ShiftedClock Clock { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(services => services.AddSingleton<IClock>(Clock));
    }
}

/// <summary>CAPA (T16): raise from a defect, workflow, permissions, concurrency, notifications, reminders.</summary>
public sealed class CapaTests : IClassFixture<CapaApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    private readonly CapaApiFactory _factory;

    public CapaTests(CapaApiFactory factory)
    {
        _factory = factory;
    }

    private static DateOnly Today => DateOnly.FromDateTime(DateTime.UtcNow);

    private static async Task<(InspectionDto Inspection, DefectDto Defect)> DefectAsync(HttpClient client)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var response = await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 500 });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        response = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput { Description = "Cracked flange", Severity = "Critical", Quantity = 4, Disposition = "Hold" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        return (i, i.Defects.Single());
    }

    private static async Task<CapaDto> OkAsync(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"Expected 200, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<CapaDto>())!;
    }

    private static async Task<List<NotificationDto>> NotificationsAsync(HttpClient client, Guid capaId)
    {
        var list = (await client.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
        return list.Items.Where(n => n.Link == $"/capa/{capaId}").ToList();
    }

    private static UpdateCapaInput Edit(CapaDto c) => new()
    {
        Version = c.Version,
        Title = c.Title,
        Problem = c.Problem,
        RootCause = c.RootCause,
        Severity = c.Severity,
        OwnerId = c.OwnerId,
        DueDate = c.DueDate,
        SupplierId = c.SupplierId,
        SupplierEscalated = c.SupplierEscalated,
        SupplierReference = c.SupplierReference
    };

    private static async Task<Guid> UserIdAsync(HttpClient client, string name)
    {
        var lookups = (await client.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        return lookups.Users.Single(u => u.Name == name).Id;
    }

    [Fact]
    public async Task Capa_from_a_defect_goes_through_the_workflow()
    {
        var piotr = await _factory.SignInAsync("Piotr Nowak");
        var anna = await _factory.SignInAsync("Anna Kowalska");
        var (inspection, defect) = await DefectAsync(piotr);
        var piotrId = await UserIdAsync(anna, "Piotr Nowak");
        var annaId = await UserIdAsync(anna, "Anna Kowalska");

        // Inspectors do not raise CAPAs; the QC manager does.
        var denied = await piotr.PostAsJsonAsync("/api/capas", new CreateCapaInput { DefectId = defect.Id });
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        var c = await OkAsync(anna.PostAsJsonAsync("/api/capas", new CreateCapaInput { DefectId = defect.Id, OwnerId = piotrId, DueDate = Today.AddDays(14) }));
        Assert.StartsWith($"CAPA-{DateTime.UtcNow.Year}-", c.Number);
        Assert.Equal("PL", c.SiteCode);
        Assert.Equal("Open", c.Status);
        Assert.Equal("Critical", c.Severity);
        Assert.Equal("Cracked flange", c.Title);
        Assert.Equal(inspection.Number, c.InspectionNumber);
        Assert.Equal(defect.Id, c.DefectId);
        Assert.Contains("Cracked flange", c.Problem);
        Assert.Equal("Piotr Nowak", c.OwnerName);
        Assert.False(c.Overdue);
        Assert.True(c.Can.CanAssign);
        Assert.Contains(c.History, h => h.Action == "Created");

        // The owner is told, in Polish; the actor is not.
        var assigned = Assert.Single(await NotificationsAsync(piotr, c.Id));
        Assert.Equal("CapaAssigned", assigned.Kind);
        Assert.Equal($"{c.Number}: jesteś osobą odpowiedzialną", assigned.Title);
        Assert.Empty(await NotificationsAsync(anna, c.Id));

        // Another site neither sees nor finds it.
        var jonas = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.NotFound, (await jonas.GetAsync($"/api/capas/{c.Id}")).StatusCode);
        Assert.DoesNotContain((await jonas.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas"))!.Items, x => x.Id == c.Id);

        // The owner edits the root cause but cannot move the due date; stale versions are refused.
        var mine = await piotr.GetFromJsonAsync<CapaDto>($"/api/capas/{c.Id}");
        Assert.True(mine!.Can.CanEdit);
        Assert.False(mine.Can.CanAssign);
        var edit = Edit(mine);
        edit.DueDate = Today.AddDays(60);
        Assert.Equal(HttpStatusCode.Forbidden, (await piotr.PutAsJsonAsync($"/api/capas/{c.Id}", edit)).StatusCode);
        edit = Edit(mine);
        edit.RootCause = "Mould temperature too low after the weekend start-up.";
        c = await OkAsync(piotr.PutAsJsonAsync($"/api/capas/{c.Id}", edit));
        Assert.Equal("Mould temperature too low after the weekend start-up.", c.RootCause);
        Assert.Equal(HttpStatusCode.Conflict, (await piotr.PutAsJsonAsync($"/api/capas/{c.Id}", edit)).StatusCode);

        // Escalating to a supplier needs the supplier.
        edit = Edit(c);
        edit.SupplierId = null;
        edit.SupplierEscalated = true;
        Assert.Equal(HttpStatusCode.BadRequest, (await piotr.PutAsJsonAsync($"/api/capas/{c.Id}", edit)).StatusCode);
        var lookups = (await anna.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        edit.SupplierId = lookups.Suppliers.First().Id;
        edit.SupplierReference = "8D-77";
        c = await OkAsync(piotr.PutAsJsonAsync($"/api/capas/{c.Id}", edit));
        Assert.True(c.SupplierEscalated);
        Assert.NotNull(c.SupplierEscalatedAt);
        Assert.Contains(c.History, h => h.Action == "Escalated to supplier");

        // Verification needs actions, all of them done.
        Assert.Equal(HttpStatusCode.BadRequest, (await piotr.PostAsJsonAsync($"/api/capas/{c.Id}/submit", new CapaTransitionInput { Version = c.Version })).StatusCode);
        c = await OkAsync(piotr.PostAsJsonAsync($"/api/capas/{c.Id}/start", new CapaTransitionInput { Version = c.Version }));
        Assert.Equal("InProgress", c.Status);
        c = await OkAsync(piotr.PostAsJsonAsync($"/api/capas/{c.Id}/actions", new CapaActionInput { Kind = "Corrective", Description = "Pre-heat the mould for 30 minutes after a stop.", DueDate = Today.AddDays(7) }));
        var corrective = Assert.Single(c.Actions);
        Assert.Equal(piotrId, corrective.OwnerId);
        c = await OkAsync(piotr.PostAsJsonAsync($"/api/capas/{c.Id}/actions", new CapaActionInput { Kind = "Containment", Description = "Sort the stock on hold.", OwnerId = annaId, DueDate = Today.AddDays(2) }));
        Assert.Equal(new[] { "Containment", "Corrective" }, c.Actions.Select(a => a.Kind).ToArray());
        Assert.Equal("CapaActionAssigned", Assert.Single(await NotificationsAsync(anna, c.Id)).Kind);
        var bad = await piotr.PostAsJsonAsync($"/api/capas/{c.Id}/actions", new CapaActionInput { Kind = "Other", Description = "x" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await piotr.PostAsJsonAsync($"/api/capas/{c.Id}/submit", new CapaTransitionInput { Version = c.Version })).StatusCode);

        var containment = c.Actions.Single(a => a.Kind == "Containment");
        await OkAsync(anna.PostAsJsonAsync($"/api/capas/{c.Id}/actions/{containment.Id}/complete", new CompleteCapaActionInput { Done = true, Note = "120 pcs sorted." }));
        c = await OkAsync(piotr.PostAsJsonAsync($"/api/capas/{c.Id}/actions/{corrective.Id}/complete", new CompleteCapaActionInput { Done = true }));
        Assert.All(c.Actions, a => Assert.True(a.Done));
        Assert.Equal("Anna Kowalska", c.Actions.Single(a => a.Kind == "Containment").CompletedByName);

        c = await OkAsync(piotr.PostAsJsonAsync($"/api/capas/{c.Id}/submit", new CapaTransitionInput { Version = c.Version, Comment = "Two weeks without cracks." }));
        Assert.Equal("Verification", c.Status);
        Assert.False(c.Can.CanEditActions);
        Assert.Contains(await NotificationsAsync(anna, c.Id), n => n.Kind == "CapaVerification");

        // Only the QC manager verifies; sending back needs a comment.
        Assert.Equal(HttpStatusCode.Forbidden, (await piotr.PostAsJsonAsync($"/api/capas/{c.Id}/close", new CapaTransitionInput { Version = c.Version, Comment = "Done" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync($"/api/capas/{c.Id}/return", new CapaTransitionInput { Version = c.Version })).StatusCode);
        c = await OkAsync(anna.PostAsJsonAsync($"/api/capas/{c.Id}/return", new CapaTransitionInput { Version = c.Version, Comment = "Show the temperature log." }));
        Assert.Equal("InProgress", c.Status);
        Assert.Equal("Show the temperature log.", c.ReturnComment);
        Assert.Contains(await NotificationsAsync(piotr, c.Id), n => n.Kind == "CapaReturned");

        c = await OkAsync(piotr.PostAsJsonAsync($"/api/capas/{c.Id}/submit", new CapaTransitionInput { Version = c.Version, Comment = "Log attached to the action." }));
        Assert.Equal(HttpStatusCode.BadRequest, (await anna.PostAsJsonAsync($"/api/capas/{c.Id}/close", new CapaTransitionInput { Version = c.Version })).StatusCode);
        c = await OkAsync(anna.PostAsJsonAsync($"/api/capas/{c.Id}/close", new CapaTransitionInput { Version = c.Version, Comment = "No cracks in four weeks of production." }));
        Assert.Equal("Closed", c.Status);
        Assert.Equal("Anna Kowalska", c.ClosedByName);
        Assert.NotNull(c.ClosedAt);
        Assert.False(c.Can.CanEdit);
        Assert.Contains(await NotificationsAsync(piotr, c.Id), n => n.Kind == "CapaClosed");
        Assert.DoesNotContain(await NotificationsAsync(anna, c.Id), n => n.Kind == "CapaClosed");
        Assert.Equal(HttpStatusCode.Forbidden, (await anna.PutAsJsonAsync($"/api/capas/{c.Id}", Edit(c))).StatusCode);

        // Filters, export and audit.
        var byDefect = (await anna.GetFromJsonAsync<Paged<CapaListItemDto>>($"/api/capas?defectId={defect.Id}"))!;
        var row = Assert.Single(byDefect.Items);
        Assert.Equal(2, row.ActionsTotal);
        Assert.Equal(0, row.ActionsOpen);
        Assert.Equal(inspection.Number, row.InspectionNumber);
        Assert.Contains((await anna.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas?status=Closed"))!.Items, x => x.Id == c.Id);
        Assert.DoesNotContain((await anna.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas?status=Open,InProgress"))!.Items, x => x.Id == c.Id);
        Assert.Contains((await piotr.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas?mine=true&status=Closed"))!.Items, x => x.Id == c.Id);
        var csv = await anna.GetStringAsync("/api/capas/export?status=Closed");
        Assert.Contains(c.Number, csv);
        Assert.StartsWith("Number;Site;Title", csv.TrimStart('﻿'));
        var admin = await _factory.SignInAsync("Sara Dahl");
        var audit = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=Capa&entityId={c.Id}"))!;
        Assert.Contains(audit.Items, a => a.Action == "Closed");
        Assert.Contains(audit.Items, a => a.Action == "Action done");
        var inspectionAudit = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=Inspection&entityId={inspection.Id}"))!;
        Assert.Contains(inspectionAudit.Items, a => a.Action == "CAPA raised");
    }

    [Fact]
    public async Task Standalone_capa_validation_owner_rules_and_delete()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var jonasId = await UserIdAsync(mette, "Jonas Berg");
        var annaId = await UserIdAsync(mette, "Anna Kowalska");

        Assert.Equal(HttpStatusCode.BadRequest, (await mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { Title = "No site", Problem = "x" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { SiteId = SiteDk, Problem = "No title" })).StatusCode);
        // The owner must work at the site.
        Assert.Equal(HttpStatusCode.BadRequest, (await mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { SiteId = SiteDk, Title = "T", Problem = "P", OwnerId = annaId })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { SiteId = SiteDk, Title = "T", Problem = "P", DueDate = Today.AddDays(-1) })).StatusCode);

        var c = await OkAsync(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { SiteId = SiteDk, Title = "Label printer misaligned", Problem = "Labels print 3 mm off.", OwnerId = jonasId }));
        Assert.Equal(Today.AddDays(30), c.DueDate);
        Assert.Equal("Major", c.Severity);
        Assert.Null(c.InspectionId);
        Assert.True(c.Can.CanDelete);
        var assigned = Assert.Single(await NotificationsAsync(jonas, c.Id));
        Assert.Equal($"{c.Number}: du er ansvarlig", assigned.Title);

        // A new owner is told.
        var freja = await _factory.SignInAsync("Freja Lund");
        var edit = Edit(c);
        edit.OwnerId = await UserIdAsync(mette, "Freja Lund");
        c = await OkAsync(mette.PutAsJsonAsync($"/api/capas/{c.Id}", edit));
        Assert.Equal("Freja Lund", c.OwnerName);
        Assert.Contains(c.History, h => h.Action == "Assigned");
        Assert.Equal("CapaAssigned", Assert.Single(await NotificationsAsync(freja, c.Id)).Kind);

        // Only a QC manager deletes, and only an open one.
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.DeleteAsync($"/api/capas/{c.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await mette.DeleteAsync($"/api/capas/{c.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await mette.GetAsync($"/api/capas/{c.Id}")).StatusCode);

        // Demo CAPAs are seeded; management sees every site.
        var henrik = await _factory.SignInAsync("Henrik Vang");
        var all = (await henrik.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas?pageSize=200"))!;
        Assert.True(all.Total >= 5);
        Assert.Equal(new[] { "CN", "DK", "IT", "PL" }, all.Items.Select(x => x.SiteCode).Distinct().OrderBy(x => x).ToArray());
        Assert.Contains(all.Items, x => x.Overdue);
        Assert.Equal(HttpStatusCode.Forbidden, (await henrik.PostAsJsonAsync("/api/capas", new CreateCapaInput { SiteId = SiteDk, Title = "T", Problem = "P" })).StatusCode);
    }

    [Fact]
    public async Task Reminder_job_sends_due_soon_and_overdue_once()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var freja = await _factory.SignInAsync("Freja Lund");
        var admin = await _factory.SignInAsync("Sara Dahl");
        var jonasId = await UserIdAsync(mette, "Jonas Berg");
        var frejaId = await UserIdAsync(mette, "Freja Lund");
        var c = await OkAsync(mette.PostAsJsonAsync("/api/capas", new CreateCapaInput { SiteId = SiteDk, Title = "Glue line skips", Problem = "Glue missing on 5 % of parts.", OwnerId = jonasId, DueDate = Today.AddDays(2) }));
        c = await OkAsync(mette.PostAsJsonAsync($"/api/capas/{c.Id}/actions", new CapaActionInput { Kind = "Corrective", Description = "Clean the glue nozzle daily.", OwnerId = frejaId, DueDate = Today.AddDays(1) }));

        try
        {
            for (var run = 0; run < 2; run++)
            {
                var jobs = await admin.PostAsync("/api/admin/system/jobs/run", null);
                Assert.Equal(HttpStatusCode.OK, jobs.StatusCode);
            }
            Assert.Single(await NotificationsAsync(jonas, c.Id), n => n.Kind == "CapaDueSoon");
            Assert.Single(await NotificationsAsync(freja, c.Id), n => n.Kind == "CapaActionDueSoon");
            Assert.DoesNotContain(await NotificationsAsync(mette, c.Id), n => n.Kind == "CapaOverdue");

            // Five days later both are overdue: the owner and the site's QC manager hear about it, once.
            _factory.Clock.Offset = TimeSpan.FromDays(5);
            for (var run = 0; run < 2; run++)
            {
                await admin.PostAsync("/api/admin/system/jobs/run", null);
            }
            Assert.Single(await NotificationsAsync(jonas, c.Id), n => n.Kind == "CapaOverdue");
            Assert.Single(await NotificationsAsync(mette, c.Id), n => n.Kind == "CapaOverdue");
            Assert.Single(await NotificationsAsync(freja, c.Id), n => n.Kind == "CapaActionOverdue");
            Assert.Single(await NotificationsAsync(jonas, c.Id), n => n.Kind == "CapaActionOverdue");
            var overdue = (await mette.GetFromJsonAsync<Paged<CapaListItemDto>>("/api/capas?overdue=true"))!;
            Assert.Contains(overdue.Items, x => x.Id == c.Id && x.Overdue);
            c = (await mette.GetFromJsonAsync<CapaDto>($"/api/capas/{c.Id}"))!;
            Assert.True(c.Actions.Single().Overdue);
            Assert.Contains(c.History, h => h.Action == "Overdue escalated");
        }
        finally
        {
            _factory.Clock.Offset = TimeSpan.Zero;
        }
    }

    [Fact]
    public async Task Supplier_escalation_text_has_a_default_and_admins_change_it()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var text = (await jonas.GetFromJsonAsync<SupplierEscalationTextDto>("/api/capas/supplier-escalation"))!;
        Assert.False(string.IsNullOrWhiteSpace(text.Text.En));
        Assert.False(string.IsNullOrWhiteSpace(text.Text.Da));

        var input = new TextDto { En = "Call the supplier's quality contact.", Da = "Ring til leverandørens kvalitetskontakt." };
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.PutAsJsonAsync("/api/admin/capa/supplier-escalation", input)).StatusCode);
        var admin = await _factory.SignInAsync("Sara Dahl");
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync("/api/admin/capa/supplier-escalation", new TextDto())).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync("/api/admin/capa/supplier-escalation", input)).StatusCode);
        text = (await jonas.GetFromJsonAsync<SupplierEscalationTextDto>("/api/capas/supplier-escalation"))!;
        Assert.Equal("Call the supplier's quality contact.", text.Text.En);
        Assert.Null(text.Text.Pl);
    }
}
