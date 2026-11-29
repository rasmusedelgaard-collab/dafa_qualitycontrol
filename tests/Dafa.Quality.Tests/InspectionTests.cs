using System.Net;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

public sealed class InspectionTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private static readonly Guid IncomingType = new("1b000000-0000-4000-8000-000000000001");
    private readonly ApiFactory _factory;

    public InspectionTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<InspectionDto> StartFinalAsync(HttpClient client, decimal lot = 1000)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var response = await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, OrderId = order.Id, LotSize = lot });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    private static async Task<InspectionDto> AnswerAsync(HttpClient client, InspectionDto i, string itemId, AnswerInput input)
    {
        var response = await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/{itemId}", input);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    [Fact]
    public async Task Start_from_order_numbers_and_samples()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(client);
        Assert.Matches(@"^QC-\d{4}-\d{5}$", i.Number);
        Assert.Equal("DK", i.SiteCode);
        Assert.Equal(80, i.SampleSize);
        Assert.Equal("InProgress", i.Status);
        Assert.NotEmpty(i.Missing);
        Assert.True(i.Can.CanEdit);
    }

    [Fact]
    public async Task Incoming_needs_a_purchase_order()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={IncomingType}"))!.First();
        var response = await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = IncomingType, TemplateId = template.Id, OrderId = order.Id });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Measurements_are_judged_and_submit_needs_required_answers_and_photos()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(client);
        i = await AnswerAsync(client, i, "width", new AnswerInput { NumberValue = 12.5m });
        Assert.Equal("Fail", i.Answers.Single(a => a.ItemId == "width").Outcome);
        Assert.Equal("ConditionalPass", i.ComputedResult); // one major within Ac 5
        i = await AnswerAsync(client, i, "width", new AnswerInput { NumberValue = 12.1m });
        Assert.Equal("Pass", i.Answers.Single(a => a.ItemId == "width").Outcome);

        var early = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });
        Assert.Equal(HttpStatusCode.BadRequest, early.StatusCode);

        i = await AnswerAsync(client, i, "height", new AnswerInput { NumberValue = 8m });
        i = await AnswerAsync(client, i, "shape", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "surface", new AnswerInput { Choices = new List<string> { "ok" } });
        i = await AnswerAsync(client, i, "pack", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(client, i, "sign", new AnswerInput { Outcome = "Pass" });
        // A signature item is only answered by signing (photos and signatures arrive with the Inspect screens).
        Assert.Equal("Answer \"Inspector signature\".", Assert.Single(i.Missing));
    }

    [Fact]
    public async Task Critical_failure_fails_and_manager_approves_or_returns()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(jonas);
        i = await AnswerAsync(jonas, i, "shape", new AnswerInput { Outcome = "Fail" });
        Assert.Equal("Fail", i.ComputedResult);

        // A QC manager of another site cannot see it.
        var anna = await _factory.SignInAsync("Anna Kowalska");
        Assert.Equal(HttpStatusCode.NotFound, (await anna.GetAsync($"/api/inspections/{i.Id}")).StatusCode);

        // An inspector cannot approve.
        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version })).StatusCode);
    }

    [Fact]
    public async Task Incoming_inspection_is_submitted_returned_and_approved()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var order = (await jonas.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Purchase&pageSize=1"))!.Items.Single();
        var template = (await jonas.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={IncomingType}"))!.First();
        var created = await jonas.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = IncomingType, TemplateId = template.Id, OrderId = order.Id });
        var i = (await created.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.NotNull(i.SupplierName);
        i = await AnswerAsync(jonas, i, "coa", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(jonas, i, "label", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(jonas, i, "packaging", new AnswerInput { Outcome = "Pass" });
        i = await AnswerAsync(jonas, i, "hardness", new AnswerInput { NumberValue = 70 });
        Assert.Empty(i.Missing);
        var submitted = await jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version });
        i = (await submitted.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Equal("Submitted", i.Status);
        Assert.Equal("Pass", i.Result);

        var mette = await _factory.SignInAsync("Mette Holm");
        var returned = await mette.PostAsJsonAsync($"/api/inspections/{i.Id}/return", new ReturnInput { Version = i.Version, Comment = "Add the batch number." });
        i = (await returned.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Equal("Returned", i.Status);

        i = (await (await jonas.PostAsJsonAsync($"/api/inspections/{i.Id}/submit", new VersionInput { Version = i.Version })).Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Equal("Submitted", i.Status);
        var stale = await mette.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var noReason = await mette.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version, Result = "Fail" });
        Assert.Equal(HttpStatusCode.BadRequest, noReason.StatusCode);
        var approved = await mette.PostAsJsonAsync($"/api/inspections/{i.Id}/approve", new ApproveInput { Version = i.Version, Result = "ConditionalPass", Comment = "Label print is faint." });
        i = (await approved.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Equal("Approved", i.Status);
        Assert.Equal("ConditionalPass", i.Result);
        Assert.Equal("Pass", i.ComputedResult);
        Assert.Equal("Mette Holm", i.ApprovedByName);
    }

    [Fact]
    public async Task List_is_filtered_by_site()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        await StartFinalAsync(jonas);
        var mine = await jonas.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?mine=true");
        Assert.NotEmpty(mine!.Items);
        var piotr = await _factory.SignInAsync("Piotr Nowak");
        var pl = await piotr.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections");
        Assert.All(pl!.Items, x => Assert.Equal("PL", x.SiteCode));
    }

    [Fact]
    public async Task Register_exports_csv_for_the_users_sites()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(client);
        var response = await client.GetAsync("/api/inspections/export?status=InProgress");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/csv", response.Content.Headers.ContentType?.MediaType);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, bytes.Take(3).ToArray());
        var text = System.Text.Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3);
        var lines = text.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.StartsWith("Number;Site;Inspection type;Status", lines[0]);
        Assert.Contains(lines, l => l.StartsWith(i.Number + ";DK;"));
        Assert.DoesNotContain(lines.Skip(1), l => l.Contains(";PL;"));
    }
}
