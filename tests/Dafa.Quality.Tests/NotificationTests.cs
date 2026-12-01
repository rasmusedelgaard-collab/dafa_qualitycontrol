using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

/// <summary>Inspection notifications (brief §4): recipients, the recipient's language, the actor left out, outbox e-mails.</summary>
public sealed class NotificationTests : IClassFixture<ApiFactory>
{
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private readonly ApiFactory _factory;

    public NotificationTests(ApiFactory factory)
    {
        _factory = factory;
    }

    /// <summary>An incoming-goods inspection at the user's site with every answer given (result Pass).</summary>
    private static async Task<InspectionDto> ReadyIncomingAsync(HttpClient client)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={IncomingType}"))!.First();
        var created = await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = IncomingType, TemplateId = template.Id, OrderId = order.Id });
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var i = (await created.Content.ReadFromJsonAsync<InspectionDto>())!;
        i = await AnswerAsync(client, i, "coa", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "label", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "packaging", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "hardness", new AnswerInput { NumberValue = 70 });
        Assert.Empty(i.Missing);
        return i;
    }

    private static async Task<InspectionDto> AnswerAsync(HttpClient client, InspectionDto i, string itemId, AnswerInput input)
    {
        var response = await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{itemId}", input);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    private static async Task<InspectionDto> PostAsync(HttpClient client, string url, object body)
    {
        var response = await client.PostAsJsonAsync(url, body);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    /// <summary>The signed-in user's notifications about one inspection.</summary>
    private static async Task<List<NotificationDto>> NotificationsAsync(HttpClient client, Guid inspectionId)
    {
        var list = (await client.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
        return list.Items.Where(n => n.Link == $"/inspections/{inspectionId}").ToList();
    }

    private async Task<List<OutboxMessageDto>> OutboxAsync(string number)
    {
        var sara = await _factory.SignInAsync("Sara Dahl");
        var all = (await sara.GetFromJsonAsync<List<OutboxMessageDto>>("/api/admin/system/outbox"))!;
        return all.Where(m => m.Subject.Contains(number, StringComparison.Ordinal)).ToList();
    }

    [Fact]
    public async Task Submit_return_and_approve_notify_the_other_party_in_danish()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var i = await ReadyIncomingAsync(jonas);

        i = await PostAsync(jonas, $"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });
        var submitted = Assert.Single(await NotificationsAsync(mette, i.Id));
        Assert.Equal("InspectionSubmitted", submitted.Kind);
        Assert.Equal($"{i.Number} afventer din godkendelse", submitted.Title);
        Assert.Contains("Jonas Berg har indsendt en inspektion til godkendelse.", submitted.Text);
        Assert.Contains("Resultat: Bestået", submitted.Text);
        Assert.False(submitted.Read);
        Assert.Empty(await NotificationsAsync(jonas, i.Id));

        i = await PostAsync(mette, $"/api/inspections/{i.Id}/return", new ReturnInput { Version = i.Version, Comment = "Tilføj batchnummeret." });
        var returned = Assert.Single(await NotificationsAsync(jonas, i.Id));
        Assert.Equal("InspectionReturned", returned.Kind);
        Assert.Equal($"{i.Number} er sendt tilbage til dig", returned.Title);
        Assert.Contains("Mette Holm har sendt inspektionen tilbage.", returned.Text);
        Assert.Contains("Tilføj batchnummeret.", returned.Text);
        Assert.Single(await NotificationsAsync(mette, i.Id));

        i = await PostAsync(jonas, $"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });
        Assert.Equal(2, (await NotificationsAsync(mette, i.Id)).Count(n => n.Kind == "InspectionSubmitted"));
        i = await PostAsync(mette, $"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version, Result = "Fail", Comment = "Hårdheden er målt forkert." });
        Assert.Equal("Approved", i.Status);

        var jonasList = await NotificationsAsync(jonas, i.Id);
        var approved = Assert.Single(jonasList, n => n.Kind == "InspectionApproved");
        Assert.Equal($"{i.Number} er godkendt", approved.Title);
        Assert.Contains("Mette Holm har godkendt inspektionen med resultatet Ikke bestået.", approved.Text);
        // The inspector learns the failed result from the approval; Mette is the only QC manager in DK
        // and approved it herself, so nobody gets a separate "failed" notification.
        Assert.DoesNotContain(jonasList, n => n.Kind == "InspectionFailed");
        var metteList = await NotificationsAsync(mette, i.Id);
        Assert.All(metteList, n => Assert.Equal("InspectionSubmitted", n.Kind));

        var mails = await OutboxAsync(i.Number);
        Assert.Equal(4, mails.Count);
        Assert.Equal(2, mails.Count(m => m.To == "mette.holm@example.com"));
        Assert.Equal(2, mails.Count(m => m.To == "jonas.berg@example.com"));
        var toMette = mails.First(m => m.To == "mette.holm@example.com");
        Assert.Equal($"DAFA Quality: {i.Number} afventer din godkendelse", toMette.Subject);
        Assert.Contains(i.OrderNo, toMette.Body);
        Assert.Contains("Fabrik: DK", toMette.Body);
        Assert.Contains("Åbn inspektionen: /inspections/" + i.Id, toMette.Body);
        Assert.Contains("Alle inspektioner, der afventer godkendelse: /approvals", toMette.Body);
        Assert.NotNull(toMette.HtmlBody);
        Assert.Contains("<html lang=\"da\">", toMette.HtmlBody);
        Assert.Contains("href=\"/inspections/" + i.Id + "\"", toMette.HtmlBody);
        var approvedMail = Assert.Single(mails, m => m.Subject == $"DAFA Quality: {i.Number} er godkendt");
        Assert.Equal("jonas.berg@example.com", approvedMail.To);
        Assert.Contains("Resultat: Ikke bestået", approvedMail.Body);
        Assert.Contains("Kommentar: Hårdheden er målt forkert.", approvedMail.Body);
    }

    [Fact]
    public async Task Failed_result_goes_to_the_site_qc_managers_in_polish_and_never_to_the_actor()
    {
        var piotr = await _factory.SignInAsync("Piotr Nowak");
        var anna = await _factory.SignInAsync("Anna Kowalska");
        var sara = await _factory.SignInAsync("Sara Dahl");
        var i = await ReadyIncomingAsync(piotr);
        i = await PostAsync(piotr, $"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });

        var waiting = Assert.Single(await NotificationsAsync(anna, i.Id));
        Assert.Equal($"{i.Number} czeka na Twoje zatwierdzenie", waiting.Title);
        Assert.Contains("Kontrola została wysłana do zatwierdzenia przez: Piotr Nowak.", waiting.Text);

        // The group admin (no site of her own) approves as Fail: inspector and site QC manager are told, she is not.
        i = await PostAsync(sara, $"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version, Result = "Fail", Comment = "Certificate is missing." });
        var approved = Assert.Single(await NotificationsAsync(piotr, i.Id));
        Assert.Equal("InspectionApproved", approved.Kind);
        Assert.Equal($"{i.Number} została zatwierdzona", approved.Title);
        Assert.Contains("Kontrola została zatwierdzona przez: Sara Dahl. Wynik: Negatywny.", approved.Text);

        var failed = Assert.Single(await NotificationsAsync(anna, i.Id), n => n.Kind == "InspectionFailed");
        Assert.Equal($"{i.Number} – wynik negatywny", failed.Title);
        Assert.Contains("Ostateczny wynik tej kontroli: Negatywny.", failed.Text);
        Assert.Empty(await NotificationsAsync(sara, i.Id));

        var mails = await OutboxAsync(i.Number);
        Assert.Equal(3, mails.Count);
        Assert.DoesNotContain(mails, m => m.To == "sara.dahl@example.com");
        var failedMail = Assert.Single(mails, m => m.Subject == $"DAFA Quality: {i.Number} – wynik negatywny");
        Assert.Equal("anna.kowalska@example.com", failedMail.To);
        Assert.Contains("Zakład: PL", failedMail.Body);
        Assert.Contains("Otwórz kontrolę", failedMail.Body);
        Assert.Contains("Komentarz: Certificate is missing.", failedMail.Body);
    }

    [Fact]
    public async Task A_qc_manager_submitting_her_own_inspection_notifies_nobody()
    {
        var mette = await _factory.SignInAsync("Mette Holm");
        var i = await ReadyIncomingAsync(mette);
        i = await PostAsync(mette, $"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });
        Assert.Equal("Submitted", i.Status);
        Assert.Empty(await NotificationsAsync(mette, i.Id));
        Assert.Empty(await OutboxAsync(i.Number));

        // Approving her own inspection does not notify her either.
        i = await PostAsync(mette, $"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version });
        Assert.Empty(await NotificationsAsync(mette, i.Id));
        Assert.Empty(await OutboxAsync(i.Number));
    }

    [Fact]
    public async Task Notifications_are_marked_read()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var i = await ReadyIncomingAsync(jonas);
        await PostAsync(jonas, $"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });
        var before = (await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
        Assert.True(before.Unread >= 1);
        var mine = Assert.Single(await NotificationsAsync(mette, i.Id));
        Assert.Equal(HttpStatusCode.NoContent, (await mette.PostAsync($"/api/notifications/{mine.Id}/read", null)).StatusCode);
        var after = (await mette.GetFromJsonAsync<NotificationListDto>("/api/notifications"))!;
        Assert.Equal(before.Unread - 1, after.Unread);
        Assert.True(Assert.Single(await NotificationsAsync(mette, i.Id)).Read);
    }
}
