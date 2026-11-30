using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Infrastructure.Data;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>Release 4, batch B: logo and upload size (B2), registration numbers (B1, B7), deleting unused reference data and checklists (B4, B6, B8), the audit log window (B9).</summary>
public sealed class SettingsTests : IClassFixture<ApiFactory>
{
    private static readonly Guid FinalType = new("1b000000-0000-4000-8000-000000000003");
    private static readonly byte[] Png = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");
    private readonly ApiFactory _factory;

    public SettingsTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static async Task<T> OkAsync<T>(Task<HttpResponseMessage> call)
    {
        var response = await call;
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static MultipartFormDataContent Form(byte[] bytes, string fileName, string contentType, byte[]? raster = null)
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        form.Add(file, "file", fileName);
        if (raster is not null)
        {
            var r = new ByteArrayContent(raster);
            r.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            form.Add(r, "raster", "logo.png");
        }
        return form;
    }

    [Fact]
    public async Task Logo_png_and_sanitised_svg_with_dark_fallback()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var anonymous = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        Assert.False((await anonymous.GetFromJsonAsync<BrandingDto>("/api/branding"))!.HasLogo);
        Assert.Equal(HttpStatusCode.NotFound, (await anonymous.GetAsync("/api/branding/logo")).StatusCode);

        var settings = await OkAsync<GeneralSettingsDto>(admin.PostAsync("/api/admin/settings/logo", Form(Png, "logo.png", "image/png")));
        Assert.Equal("image/png", settings.Logo!.ContentType);
        Assert.Null(settings.DarkLogo);
        var branding = (await anonymous.GetFromJsonAsync<BrandingDto>("/api/branding"))!;
        Assert.True(branding.HasLogo);
        Assert.False(branding.HasDarkLogo);
        Assert.NotNull(branding.LogoVersion);
        // No dark logo: the dark theme gets the normal one.
        var dark = await anonymous.GetAsync("/api/branding/logo?theme=dark");
        Assert.Equal(HttpStatusCode.OK, dark.StatusCode);
        Assert.Equal("image/png", dark.Content.Headers.ContentType!.MediaType);
        Assert.Equal(Png, await dark.Content.ReadAsByteArrayAsync());

        // An SVG with a script, an event handler, a foreign object and an external image comes back clean.
        const string svg = """
            <?xml version="1.0"?>
            <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 40" onload="alert(1)">
              <script>alert(1)</script>
              <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>
              <image xlink:href="https://evil.example/x.png" width="10" height="10"/>
              <a href="javascript:alert(1)"><rect width="10" height="10"/></a>
              <rect x="0" y="0" width="100" height="40" fill="url(#g)" style="fill:url(https://evil.example/#x)"/>
              <linearGradient id="g"><stop offset="0" stop-color="#00456c"/></linearGradient>
              <text x="5" y="25" font-size="12">DAFA</text>
            </svg>
            """;
        var withDark = await OkAsync<GeneralSettingsDto>(admin.PostAsync("/api/admin/settings/logo?variant=dark", Form(Encoding.UTF8.GetBytes(svg), "logo.svg", "image/svg+xml", Png)));
        Assert.Equal("image/svg+xml", withDark.DarkLogo!.ContentType);
        Assert.True(withDark.DarkLogo.HasReportImage);
        var served = await anonymous.GetAsync("/api/branding/logo?theme=dark");
        Assert.Equal("image/svg+xml", served.Content.Headers.ContentType!.MediaType);
        Assert.Contains("sandbox", string.Join(" ", served.Headers.GetValues("Content-Security-Policy")));
        var text = await served.Content.ReadAsStringAsync();
        Assert.DoesNotContain("script", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("onload", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("foreignObject", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("evil.example", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("javascript", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("url(#g)", text);
        Assert.Contains("DAFA", text);

        // Other files are refused, by content (not by name or type).
        var exe = await admin.PostAsync("/api/admin/settings/logo", Form("MZ not an image"u8.ToArray(), "logo.png", "image/png"));
        Assert.Equal(HttpStatusCode.BadRequest, exe.StatusCode);
        var entity = await admin.PostAsync("/api/admin/settings/logo", Form(Encoding.UTF8.GetBytes("<?xml version=\"1.0\"?><!DOCTYPE svg [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\">&x;</svg>"), "x.svg", "image/svg+xml"));
        Assert.Equal(HttpStatusCode.BadRequest, entity.StatusCode);

        var inspector = await _factory.SignInAsync("Jonas Berg");
        Assert.Equal(HttpStatusCode.Forbidden, (await inspector.PostAsync("/api/admin/settings/logo", Form(Png, "logo.png", "image/png"))).StatusCode);

        // The report still renders with a logo.
        var report = await admin.GetAsync($"/api/inspections/{await AnyInspectionAsync(inspector)}/report?lang=da");
        Assert.Equal(HttpStatusCode.OK, report.StatusCode);

        await OkAsync<GeneralSettingsDto>(admin.DeleteAsync("/api/admin/settings/logo?variant=dark"));
        var removed = await OkAsync<GeneralSettingsDto>(admin.DeleteAsync("/api/admin/settings/logo"));
        Assert.Null(removed.Logo);
        Assert.Equal(HttpStatusCode.NotFound, (await anonymous.GetAsync("/api/branding/logo")).StatusCode);
    }

    private static async Task<Guid> AnyInspectionAsync(HttpClient client)
    {
        var order = (await client.GetFromJsonAsync<Paged<OrderDto>>("/api/orders?kind=Production&pageSize=1"))!.Items.Single();
        var template = (await client.GetFromJsonAsync<List<TemplateSummaryDto>>($"/api/templates/match?inspectionTypeId={FinalType}"))!.First();
        var created = await OkAsync<InspectionDto>(client.PostAsJsonAsync("/api/inspections", new CreateInspectionInput { InspectionTypeId = FinalType, TemplateId = template.Id, OrderId = order.Id, LotSize = 500 }));
        return created.Id;
    }

    [Fact]
    public async Task Upload_limit_is_enforced_and_named_in_the_error()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PutAsJsonAsync("/api/admin/settings/general", new GeneralSettingsInput { MaxUploadMb = 26 })).StatusCode);
        var saved = await OkAsync<GeneralSettingsDto>(admin.PutAsJsonAsync("/api/admin/settings/general", new GeneralSettingsInput { MaxUploadMb = 1 }));
        Assert.Equal(1, saved.MaxUploadMb);
        Assert.Equal(25, saved.MaxUploadCeilingMb);
        try
        {
            var jonas = await _factory.SignInAsync("Jonas Berg");
            var id = await AnyInspectionAsync(jonas);
            var big = new byte[1024 * 1024 + 10];
            big[0] = 0xFF;
            big[1] = 0xD8;
            big[2] = 0xFF;
            var response = await jonas.PostAsync($"/api/inspections/{id}/photos", Form(big, "p.jpg", "image/jpeg"));
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Contains("at most 1 MB", await response.Content.ReadAsStringAsync());
            Assert.Equal(1, (await jonas.GetFromJsonAsync<BrandingDto>("/api/branding"))!.MaxUploadMb);
        }
        finally
        {
            await admin.PutAsJsonAsync("/api/admin/settings/general", new GeneralSettingsInput { MaxUploadMb = 15 });
        }
    }

    [Fact]
    public async Task Sites_and_suppliers_keep_a_registration_number()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var lookups = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        var it = lookups.Sites.Single(s => s.Code == "IT");
        var site = await OkAsync<SiteDto>(admin.PutAsJsonAsync($"/api/admin/reference/sites/{it.Id}", new SiteInput { Name = it.Name, LegalEntity = it.LegalEntity, RegistrationNumber = " IT01234567890 ", Currency = it.Currency, HourlyRate = it.HourlyRate, IsActive = true }));
        Assert.Equal("IT01234567890", site.RegistrationNumber);
        var supplier = lookups.Suppliers.First();
        var saved = await OkAsync<SupplierDto>(admin.PutAsJsonAsync($"/api/admin/reference/suppliers/{supplier.Id}", new SupplierInput { Number = supplier.Number, Name = supplier.Name, RegistrationNumber = "LT100001", ResponsibleUserId = supplier.ResponsibleUserId, IsActive = true }));
        Assert.Equal("LT100001", saved.RegistrationNumber);
        Assert.Equal("LT100001", (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.Suppliers.Single(s => s.Id == supplier.Id).RegistrationNumber);
    }

    [Fact]
    public async Task Unused_reference_data_can_be_deleted_and_used_data_only_deactivated()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");

        var type = await OkAsync<ProductTypeDto>(admin.PostAsJsonAsync("/api/admin/reference/product-types", new ProductTypeInput { Code = "TMPDEL", Name = new TextDto { En = "Temporary" } }));
        Assert.True((await OkAsync<UsageDto>(admin.GetAsync($"/api/admin/reference/product-types/{type.Id}/usage"))).CanDelete);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/admin/reference/product-types/{type.Id}")).StatusCode);
        var lookups = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!;
        Assert.DoesNotContain(lookups.ProductTypes, p => p.Code == "TMPDEL");

        // PROFILE has demo items and checklists.
        var profile = lookups.ProductTypes.Single(p => p.Code == "PROFILE");
        var usage = await OkAsync<UsageDto>(admin.GetAsync($"/api/admin/reference/product-types/{profile.Id}/usage"));
        Assert.False(usage.CanDelete);
        Assert.Contains("item", usage.Reason);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync($"/api/admin/reference/product-types/{profile.Id}")).StatusCode);

        // Defect catalogue: an unused category goes with its unused types; a used type stays.
        var category = await OkAsync<DefectCategoryDto>(admin.PostAsJsonAsync("/api/admin/reference/defect-categories", new DefectCategoryInput { Name = new TextDto { En = "Temporary" } }));
        var unused = await OkAsync<DefectTypeDto>(admin.PostAsJsonAsync("/api/admin/reference/defect-types", new DefectTypeInput { CategoryId = category.Id, Code = "TMP-01", Name = new TextDto { En = "Unused" } }));
        var used = await OkAsync<DefectTypeDto>(admin.PostAsJsonAsync("/api/admin/reference/defect-types", new DefectTypeInput { CategoryId = category.Id, Code = "TMP-02", Name = new TextDto { En = "Used" } }));
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var inspection = await AnyInspectionAsync(jonas);
        await OkAsync<InspectionDto>(jonas.PostAsJsonAsync($"/api/inspections/{inspection}/defects", new DefectInput { DefectTypeId = used.Id, Description = "Logged", Severity = "Minor", Quantity = 1, Disposition = "Hold" }));

        Assert.True((await OkAsync<UsageDto>(admin.GetAsync($"/api/admin/reference/defect-types/{unused.Id}/usage"))).CanDelete);
        var typeUsage = await OkAsync<UsageDto>(admin.GetAsync($"/api/admin/reference/defect-types/{used.Id}/usage"));
        Assert.False(typeUsage.CanDelete);
        Assert.Contains("1 logged defect", typeUsage.Reason);
        Assert.False((await OkAsync<UsageDto>(admin.GetAsync($"/api/admin/reference/defect-categories/{category.Id}/usage"))).CanDelete);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync($"/api/admin/reference/defect-categories/{category.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/admin/reference/defect-types/{unused.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync($"/api/admin/reference/defect-types/{used.Id}")).StatusCode);

        var empty = await OkAsync<DefectCategoryDto>(admin.PostAsJsonAsync("/api/admin/reference/defect-categories", new DefectCategoryInput { Name = new TextDto { En = "Empty" } }));
        await OkAsync<DefectTypeDto>(admin.PostAsJsonAsync("/api/admin/reference/defect-types", new DefectTypeInput { CategoryId = empty.Id, Code = "TMP-03", Name = new TextDto { En = "Never used" } }));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/admin/reference/defect-categories/{empty.Id}")).StatusCode);
        var catalogue = (await admin.GetFromJsonAsync<LookupsDto>("/api/lookups"))!.DefectCategories;
        Assert.DoesNotContain(catalogue, c => c.Id == empty.Id);
        Assert.DoesNotContain(catalogue.SelectMany(c => c.Types), t => t.Code == "TMP-03");

        Assert.Equal(HttpStatusCode.Forbidden, (await jonas.DeleteAsync($"/api/admin/reference/defect-types/{used.Id}")).StatusCode);
    }

    [Fact]
    public async Task A_checklist_never_used_is_deleted_with_all_versions()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var templates = (await admin.GetFromJsonAsync<List<TemplateSummaryDto>>("/api/templates"))!;
        var source = templates.First(t => t.Status == "Published");
        var copy = await OkAsync<TemplateDto>(admin.PostAsync($"/api/templates/{source.Id}/copy", null));
        var published = await OkAsync<TemplateDto>(admin.PostAsync($"/api/templates/{copy.Id}/publish", null));
        var draft = await OkAsync<TemplateDto>(admin.PostAsync($"/api/templates/{published.Id}/new-version", null));
        var listed = (await admin.GetFromJsonAsync<List<TemplateSummaryDto>>("/api/templates"))!;
        Assert.All(listed.Where(t => t.FamilyId == copy.FamilyId), t => Assert.Equal(0, t.InspectionCount));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/templates/{draft.Id}/all")).StatusCode);
        Assert.DoesNotContain((await admin.GetFromJsonAsync<List<TemplateSummaryDto>>("/api/templates"))!, t => t.FamilyId == copy.FamilyId);

        // A checklist an inspection used keeps its versions.
        var jonas = await _factory.SignInAsync("Jonas Berg");
        await AnyInspectionAsync(jonas);
        var usedOne = (await admin.GetFromJsonAsync<List<TemplateSummaryDto>>("/api/templates"))!.First(t => t.InspectionCount > 0);
        var refused = await admin.DeleteAsync($"/api/templates/{usedOne.Id}/all");
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Contains("Retire it instead", await refused.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task The_audit_screen_shows_30_days_and_the_export_goes_further_back()
    {
        var admin = await _factory.SignInAsync("Sara Dahl");
        var marker = "Old event " + Guid.NewGuid().ToString("N");
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            db.AuditEvents.Add(new AuditEvent { Id = Guid.NewGuid(), At = DateTime.UtcNow.AddDays(-45), UserName = "System", EntityType = "Settings", Action = "Test", Text = marker });
            await db.SaveChangesAsync();
        }
        var screen = await OkAsync<Paged<AuditEventDto>>(admin.GetAsync($"/api/admin/system/audit?q={marker}"));
        Assert.Empty(screen.Items);
        var older = await OkAsync<Paged<AuditEventDto>>(admin.GetAsync($"/api/admin/system/audit?q={marker}&from={DateTime.UtcNow.AddDays(-60):yyyy-MM-dd}"));
        Assert.Empty(older.Items);
        var csv = await admin.GetStringAsync($"/api/admin/system/audit/export?q={marker}&from={DateTime.UtcNow.AddDays(-60):yyyy-MM-dd}");
        Assert.Contains(marker, csv);
    }
}
