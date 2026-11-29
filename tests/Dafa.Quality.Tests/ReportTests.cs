using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Templates;
using Dafa.Quality.Infrastructure.Reports;
using Microsoft.Extensions.Logging.Abstractions;

namespace Dafa.Quality.Tests;

public sealed class ReportTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    // Smallest valid PNG (1x1) and a JPEG header followed by filler (not decodable).
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");
    // A 4x3 RGB PNG.
    private static readonly byte[] RgbPng = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4IScHRww4OQD1xwwxB+utmQAAAABJRU5ErkJggg==");
    private static readonly byte[] BrokenJpeg = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, (byte)'J', (byte)'F', (byte)'I', (byte)'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xD9 };
    private readonly ApiFactory _factory;

    public ReportTests(ApiFactory factory)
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

    private static async Task UploadAsync(HttpClient client, Guid id, byte[] bytes, string? itemId)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        form.Add(file, "file", "p.png");
        if (itemId is not null)
        {
            form.Add(new StringContent(itemId), "itemId");
        }
        var response = await client.PostAsync($"/api/inspections/{id}/photos", form);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Report_is_a_pdf_in_each_language_and_only_for_users_who_see_the_site()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var i = await StartFinalAsync(client);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/width", new AnswerInput { NumberValue = 12.1m })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/shape", new AnswerInput { Outcome = "Fail", Comment = "Lip bent ±2 mm (æøå ąęł àè)" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync($"/api/inspections/{i.Id}/answers/surface", new AnswerInput { Choices = new List<string> { "minor" } })).StatusCode);
        await UploadAsync(client, i.Id, RgbPng, "photo");
        await UploadAsync(client, i.Id, Png, null);
        // A file PDFsharp cannot decode is left out, not fatal.
        await UploadAsync(client, i.Id, BrokenJpeg, "shape");
        var signed = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/signatures",
            new SignatureInput { ItemId = "sign", ImageDataUrl = "data:image/png;base64," + Convert.ToBase64String(RgbPng) });
        Assert.Equal(HttpStatusCode.OK, signed.StatusCode);
        var lookups = (await client.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var type = lookups.DefectCategories.SelectMany(c => c.Types).First(t => t.IsActive);
        var defect = await client.PostAsJsonAsync($"/api/inspections/{i.Id}/defects", new DefectInput
        {
            DefectTypeId = type.Id,
            ItemId = "shape",
            Quantity = 2,
            Disposition = "Rework",
            Hours = 1.5m
        });
        Assert.Equal(HttpStatusCode.OK, defect.StatusCode);

        foreach (var lang in new[] { "en", "da", "pl", "it" })
        {
            var response = await client.GetAsync($"/api/inspections/{i.Id}/report?lang={lang}");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("application/pdf", response.Content.Headers.ContentType?.MediaType);
            var disposition = response.Content.Headers.ContentDisposition;
            Assert.NotNull(disposition);
            Assert.Equal("attachment", disposition!.DispositionType);
            Assert.EndsWith($"-{lang}.pdf", (disposition.FileNameStar ?? disposition.FileName ?? "").Trim('"'));
            var bytes = await response.Content.ReadAsByteArrayAsync();
            Assert.True(bytes.Length > 5000, $"The {lang} report is only {bytes.Length} bytes.");
            Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(bytes, 0, 4));
            Assert.True(HasImage(bytes), $"The {lang} report has no image.");
        }

        // Without a (valid) language the report is in the user's own language (Jonas: Danish).
        var own = await client.GetAsync($"/api/inspections/{i.Id}/report?lang=xx");
        Assert.Equal(HttpStatusCode.OK, own.StatusCode);
        Assert.EndsWith("-da.pdf", (own.Content.Headers.ContentDisposition!.FileNameStar ?? own.Content.Headers.ContentDisposition.FileName ?? "").Trim('"'));

        // Another site's inspector cannot get the report of a DK inspection.
        var other = await _factory.SignInAsync("Piotr Nowak");
        var denied = await other.GetAsync($"/api/inspections/{i.Id}/report?lang=pl");
        Assert.Equal(HttpStatusCode.NotFound, denied.StatusCode);
    }

    [Fact]
    public void Every_language_has_every_report_text()
    {
        foreach (var language in ReportTexts.Languages)
        {
            var texts = ReportTexts.For(language);
            var missing = ReportTexts.En.Keys.Where(k => !texts.TryGetValue(k, out var v) || string.IsNullOrWhiteSpace(v)).ToList();
            Assert.True(missing.Count == 0, $"{language} is missing: {string.Join(", ", missing)}");
            var extra = texts.Keys.Where(k => !ReportTexts.En.ContainsKey(k)).ToList();
            Assert.True(extra.Count == 0, $"{language} has keys English lacks: {string.Join(", ", extra)}");
        }
        Assert.Equal("Inspektionsrapport", ReportTexts.Get("da", "title"));
        Assert.Equal("Inspection report", ReportTexts.Get("xx", "title"));
        Assert.Equal("Tekst", ReportTexts.Pick(new TextDto { En = "Text", Da = "Tekst" }, "da"));
        Assert.Equal("Text", ReportTexts.Pick(new TextDto { En = "Text", Da = "" }, "da"));
        Assert.Equal("pl", ReportTexts.Normalize(" PL "));
        Assert.Null(ReportTexts.Normalize("de"));
    }

    [Fact]
    public void Renderer_skips_unreadable_images_and_unknown_time_zones()
    {
        var photoOk = Guid.NewGuid();
        var photoWebp = Guid.NewGuid();
        var content = new TemplateContent
        {
            Sections =
            {
                new TemplateSection
                {
                    Id = "s",
                    Title = new TextDto { En = "Section" },
                    Items =
                    {
                        new TemplateItem { Id = "m", Type = ItemTypes.Measurement, Text = new TextDto { En = "Width" }, Min = 1, Max = 2, Unit = "mm" },
                        new TemplateItem { Id = "t", Type = ItemTypes.Text, Text = new TextDto { En = "Note" } }
                    }
                }
            }
        };
        var model = new InspectionReportModel
        {
            Inspection = new InspectionDto
            {
                Number = "QC-TEST-1",
                Status = "Approved",
                Result = "Pass",
                ComputedResult = "Pass",
                Currency = "DKK",
                Content = content,
                Answers = { new AnswerDto { ItemId = "m", Outcome = "Pass", NumberValue = 1.5m } },
                Photos =
                {
                    new PhotoDto { Id = photoOk, ItemId = "m", UploadedAt = DateTime.UtcNow },
                    new PhotoDto { Id = photoWebp, UploadedAt = DateTime.UtcNow }
                },
                Counts = { new SeverityCountDto { Severity = "Critical" }, new SeverityCountDto { Severity = "Major", Accept = 1, Reject = 2 } }
            },
            Language = "it",
            TimeZoneId = "Nowhere/Unknown",
            Photos = new[]
            {
                new ReportImage(photoOk, RgbPng),
                new ReportImage(photoWebp, "RIFF\0\0\0\0WEBPVP8 not really"u8.ToArray())
            },
            GeneratedAt = DateTime.UtcNow
        };
        var renderer = new MigraDocInspectionReportRenderer(NullLogger<MigraDocInspectionReportRenderer>.Instance);
        var pdf = renderer.Render(model);
        Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(pdf, 0, 4));
        Assert.True(HasImage(pdf), "The readable photo is missing.");
    }

    /// <summary>The PDF contains an image XObject (dictionaries are not compressed).</summary>
    private static bool HasImage(byte[] pdf) =>
        System.Text.RegularExpressions.Regex.IsMatch(System.Text.Encoding.Latin1.GetString(pdf), @"/Subtype\s*/Image");
}
