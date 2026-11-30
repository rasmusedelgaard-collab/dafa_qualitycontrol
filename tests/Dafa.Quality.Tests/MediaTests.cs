using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Tests;

public sealed class MediaTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    // Smallest valid PNG (1x1, transparent) and a JPEG header followed by filler.
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");
    private static readonly byte[] Jpeg = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, (byte)'J', (byte)'F', (byte)'I', (byte)'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xD9 };
    private readonly ApiFactory _factory;

    public MediaTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<InspectionDto> StartFinalAsync(HttpClient client)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var response = await client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 500 });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
    }

    private static Task<HttpResponseMessage> UploadAsync(HttpClient client, Guid id, byte[] bytes, string? itemId, string fileName = "p.jpg")
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "file", fileName);
        if (itemId is not null)
        {
            form.Add(new StringContent(itemId), "itemId");
        }
        form.Add(new StringContent("2026-11-29T10:00:00Z"), "deviceTakenAt");
        return client.PostAsync($"/api/inspections/{id}/photos", form);
    }

    [Fact]
    public async Task Photo_answers_a_photo_item_and_satisfies_photo_on_fail()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(client);

        var bad = await UploadAsync(client, i.Id, "not an image"u8.ToArray(), null, "x.jpg");
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

        var response = await UploadAsync(client, i.Id, Jpeg, "photo");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        var photo = Assert.Single(i.Photos);
        Assert.Equal("photo", photo.ItemId);
        Assert.Equal("Pass", i.Answers.Single(a => a.ItemId == "photo").Outcome);
        Assert.NotNull(photo.DeviceTakenAt);

        var bytes = await client.GetByteArrayAsync($"/api/inspections/{i.Id}/photos/{photo.Id}");
        Assert.Equal(Jpeg, bytes);

        // A failed item with photo-on-fail is missing a photo until one is added to it.
        var answered = await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/shape", new AnswerInput { Outcome = "Fail" });
        i = (await answered.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Contains(i.Missing, m => m.Contains("Add a photo"));
        i = (await (await UploadAsync(client, i.Id, Jpeg, "shape")).Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.DoesNotContain(i.Missing, m => m.Contains("Add a photo"));

        // Annotate, then delete: the photo item is unanswered again.
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Png);
        form.Add(file, "file", "annotated.png");
        form.Add(new StringContent("{\"shapes\":[]}"), "annotationsJson");
        var annotated = await client.PutAsync($"/api/inspections/{i.Id}/photos/{photo.Id}/annotation", form);
        Assert.Equal(HttpStatusCode.OK, annotated.StatusCode);
        i = (await annotated.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.True(i.Photos.Single(p => p.Id == photo.Id).Annotated);
        Assert.Equal(Png, await client.GetByteArrayAsync($"/api/inspections/{i.Id}/photos/{photo.Id}?annotated=true"));

        var deleted = await client.DeleteAsync($"/api/inspections/{i.Id}/photos/{photo.Id}");
        i = (await deleted.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.DoesNotContain(i.Answers, a => a.ItemId == "photo");
    }

    [Fact]
    public async Task Signature_answers_the_signature_item_and_others_cannot_see_files()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(client);

        var empty = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/signatures", new SignatureInput { ItemId = "sign" });
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);

        var url = "data:image/png;base64," + Convert.ToBase64String(Png);
        var response = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/signatures", new SignatureInput { ItemId = "sign", ImageDataUrl = url });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        var signature = Assert.Single(i.Signatures);
        Assert.Equal("Jonas Berg", signature.Name);
        Assert.Equal("Pass", i.Answers.Single(a => a.ItemId == "sign").Outcome);
        Assert.DoesNotContain(i.Missing, m => m.Contains("signature"));

        // Signing again replaces the signature.
        response = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/signatures", new SignatureInput { ItemId = "sign", Name = "J. Berg", ImageDataUrl = url });
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        Assert.Equal("J. Berg", Assert.Single(i.Signatures).Name);
        Assert.Equal(Png, await client.GetByteArrayAsync($"/api/inspections/{i.Id}/signatures/{i.Signatures[0].Id}"));

        // Another site's inspector cannot read the files.
        var other = await _factory.SignInAsync("Piotr Nowak");
        var denied = await other.GetAsync($"/api/inspections/{i.Id}/signatures/{i.Signatures[0].Id}");
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
    }

    [Fact]
    public async Task Photo_and_signature_changes_are_audited()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(client);

        var response = await UploadAsync(client, i.Id, Jpeg, "photo");
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        response = await client.DeleteAsync($"/api/inspections/{i.Id}/photos/{i.Photos.Single().Id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var url = "data:image/png;base64," + Convert.ToBase64String(Png);
        response = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/signatures", new SignatureInput { ItemId = "sign", ImageDataUrl = url });
        i = (await response.Content.ReadFromJsonAsync<InspectionDto>())!;
        response = await client.DeleteAsync($"/api/inspections/{i.Id}/signatures/{i.Signatures.Single().Id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var admin = await _factory.SignInAsync("Sara Dahl");
        var audit = (await admin.GetFromJsonAsync<Paged<AuditEventDto>>($"/api/admin/system/audit?entityType=Inspection&entityId={i.Id}"))!;
        var actions = audit.Items.Select(a => a.Action).ToList();
        Assert.Contains("Photo added", actions);
        Assert.Contains("Photo removed", actions);
        Assert.Contains("Signed", actions);
        Assert.Contains("Signature removed", actions);
        var added = audit.Items.First(a => a.Action == "Photo added");
        Assert.Equal("Jonas Berg", added.UserName);
        Assert.Contains(i.Number, added.Text);
        Assert.Contains("(item photo)", added.Text);
    }
}
