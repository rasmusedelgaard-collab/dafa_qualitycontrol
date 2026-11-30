using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

/// <summary>Release 4 (B11): each user's choice per notification type, and the admin's system notification settings.</summary>
public sealed class NotificationPreferenceTests : IClassFixture<ApiFactory>
{
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private readonly ApiFactory _factory;

    public NotificationPreferenceTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<InspectionDto> ReadyIncomingAsync(HttpClient client)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={IncomingType}"))!.First();
        var created = await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = IncomingType, TemplateId = template.Id, OrderId = order.Id });
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var i = (await created.Content.ReadFromJsonAsync<InspectionDto>())!;
        foreach (var (item, input) in new[]
        {
            ("coa", new AnswerInput { Outcome = "Pass" }),
            ("label", new AnswerInput { Outcome = "Pass" }),
            ("packaging", new AnswerInput { Outcome = "Pass" }),
            ("hardness", new AnswerInput { NumberValue = 70 })
        })
        {
            var response = await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{item}", input);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        }
        return i;
    }

    private static async Task<InspectionDto> PostAsync(HttpClient client, string url, object body)
    {
        var response = await client.PostAsJsonAsync(url, body);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    private static async Task<List<NotificationDto>> NotificationsAsync(HttpClient client, Guid inspectionId) =>
        (await client.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!.Items.Where(n => n.Link == $"/inspections/{inspectionId}").ToList();

    private async Task<List<OutboxMessageDto>> OutboxAsync(string number)
    {
        var sara = await _factory.SignInAsync("Sara Dahl");
        return (await sara.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!.Where(m => m.Subject.Contains(number, StringComparison.Ordinal)).ToList();
    }

    private static async Task<List<NotificationPreferenceDto>> SetAsync(HttpClient client, params NotificationPreferenceDto[] preferences)
    {
        var response = await client.PutAsJsonAsync("/api/me/notifications", new NotificationPreferencesInput { Preferences = preferences.ToList() });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<List<NotificationPreferenceDto>>())!;
    }

    [Fact]
    public async Task Users_see_only_the_types_that_concern_them()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var types = (await jonas.GetFromJsonAsync<List<NotificationPreferenceDto>>("/api/me/notifications"))!.Select(p => p.Type).ToList();
        Assert.Contains("inspectionReturned", types);
        Assert.Contains("capaAssigned", types);
        Assert.DoesNotContain("approvalWaiting", types);
        Assert.DoesNotContain("inspectionShared", types);
        Assert.All((await jonas.GetFromJsonAsync<List<NotificationPreferenceDto>>("/api/me/notifications"))!, p => Assert.True(p.InApp && p.Email));

        // A type that does not concern the user is refused.
        var refused = await jonas.PutAsJsonAsync("/api/me/notifications", new NotificationPreferencesInput { Preferences = { new NotificationPreferenceDto { Type = "approvalWaiting", InApp = false, Email = false } } });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);

        var mette = await _factory.SignInAsync("Mette Holm");
        Assert.Contains((await mette.GetFromJsonAsync<List<NotificationPreferenceDto>>("/api/me/notifications"))!, p => p.Type == "approvalWaiting");

        var supplier = await _factory.SignInAsync("Katarzyna Zielińska");
        var supplierTypes = (await supplier.GetFromJsonAsync<List<NotificationPreferenceDto>>("/api/me/notifications"))!.Select(p => p.Type).ToList();
        Assert.Equal(new[] { "inspectionShared", "capaEscalated", "selfInspectionAssigned", "selfInspectionReviewed" }, supplierTypes);
    }

    [Fact]
    public async Task The_notifier_respects_in_app_and_e_mail_choices()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        try
        {
            // E-mail only: nothing in the bell, the e-mail is queued.
            var saved = await SetAsync(mette, new NotificationPreferenceDto { Type = "approvalWaiting", InApp = false, Email = true });
            Assert.Contains(saved, p => p.Type == "approvalWaiting" && !p.InApp && p.Email);
            var first = await ReadyIncomingAsync(jonas);
            first = await PostAsync(jonas, $"/api/inspections/{first.Id}/submit", new VersionInput { Version = first.Version });
            Assert.Empty(await NotificationsAsync(mette, first.Id));
            Assert.Single(await OutboxAsync(first.Number), m => m.To == "mette.holm@example.com");

            // In-app only: in the bell, no e-mail.
            await SetAsync(mette, new NotificationPreferenceDto { Type = "approvalWaiting", InApp = true, Email = false });
            var second = await ReadyIncomingAsync(jonas);
            second = await PostAsync(jonas, $"/api/inspections/{second.Id}/submit", new VersionInput { Version = second.Version });
            Assert.Single(await NotificationsAsync(mette, second.Id));
            Assert.Empty(await OutboxAsync(second.Number));

            // Neither: nothing at all; other types are not affected (Jonas still hears about the return).
            await SetAsync(mette, new NotificationPreferenceDto { Type = "approvalWaiting", InApp = false, Email = false });
            var third = await ReadyIncomingAsync(jonas);
            third = await PostAsync(jonas, $"/api/inspections/{third.Id}/submit", new VersionInput { Version = third.Version });
            Assert.Empty(await NotificationsAsync(mette, third.Id));
            Assert.Empty(await OutboxAsync(third.Number));
            third = await PostAsync(mette, $"/api/inspections/{third.Id}/return", new ReturnInput { Version = third.Version, Comment = "Mangler batch." });
            Assert.Single(await NotificationsAsync(jonas, third.Id), n => n.Kind == "InspectionReturned");
            Assert.Single(await OutboxAsync(third.Number), m => m.To == "jonas.berg@example.com");
        }
        finally
        {
            await SetAsync(mette, new NotificationPreferenceDto { Type = "approvalWaiting", InApp = true, Email = true });
        }
    }

    [Fact]
    public async Task Admin_settings_choose_who_gets_failed_results()
    {
        var sara = await _factory.SignInAsync("Sara Dahl");
        var lookups = (await sara.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var henrik = lookups.Users.Single(u => u.Name == "Henrik Vang").Id;
        var settings = (await sara.GetFromJsonAsync<GeneralSettingsDto>("/api/admin/settings"))!;
        Assert.True(settings.Notifications.FailedToSiteManagers);
        try
        {
            // Not to the site's QC managers, but to a manager from management.
            var response = await sara.PutAsJsonAsync("/api/admin/settings/notifications", new NotificationAdminSettingsDto
            {
                FailedToSiteManagers = false,
                FailedExtraUserIds = new List<Guid> { henrik },
                OverdueToSiteManagers = true
            });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var bad = await sara.PutAsJsonAsync("/api/admin/settings/notifications", new NotificationAdminSettingsDto { FailedExtraUserIds = new List<Guid> { Guid.NewGuid() } });
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

            var piotr = await _factory.SignInAsync("Piotr Nowak");
            var anna = await _factory.SignInAsync("Anna Kowalska");
            var i = await ReadyIncomingAsync(piotr);
            i = await PostAsync(piotr, $"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });
            i = await PostAsync(sara, $"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version, Result = "Fail", Comment = "Certificate is missing." });
            Assert.DoesNotContain(await NotificationsAsync(anna, i.Id), n => n.Kind == "InspectionFailed");
            var mails = await OutboxAsync(i.Number);
            Assert.DoesNotContain(mails, m => m.To == "anna.kowalska@example.com" && m.Subject.Contains("negatyw", StringComparison.OrdinalIgnoreCase));
            var failed = Assert.Single(mails, m => m.To == "henrik.vang@example.com");
            Assert.Equal($"DAFA Quality: {i.Number} failed", failed.Subject);

            // Henrik now has the "failed result" type on his own settings page.
            var henrikClient = await _factory.SignInAsync("Henrik Vang");
            Assert.Contains((await henrikClient.GetFromJsonAsync<List<NotificationPreferenceDto>>("/api/me/notifications"))!, p => p.Type == "inspectionFailed");
        }
        finally
        {
            await sara.PutAsJsonAsync("/api/admin/settings/notifications", new NotificationAdminSettingsDto());
        }
    }
}
