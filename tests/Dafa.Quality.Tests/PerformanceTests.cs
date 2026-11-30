using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Dafa.Quality.Api.Hosting;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Infrastructure.Data;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>The web app's files in a temporary web root, as the publish step copies them to wwwroot.</summary>
public sealed class StaticFilesApiFactory : ApiFactory
{
    public const string HashedScript = "/assets/index-AbC123xy.js";
    private readonly string _webRoot = Path.Combine(Path.GetTempPath(), "dafa-quality-tests", "webroot-" + Guid.NewGuid().ToString("N"));

    protected override void AddSettings(Dictionary<string, string> settings)
    {
        Directory.CreateDirectory(Path.Combine(_webRoot, "assets"));
        File.WriteAllText(Path.Combine(_webRoot, "index.html"), "<!doctype html><html><head><title>DAFA Quality</title></head><body><div id=\"root\"></div></body></html>");
        // Large and repetitive enough to be worth compressing, like the real bundle.
        File.WriteAllText(Path.Combine(_webRoot, "assets", "index-AbC123xy.js"), string.Concat(Enumerable.Repeat("export const value = 'DAFA Quality';\n", 400)));
        File.WriteAllText(Path.Combine(_webRoot, "theme-init.js"), "document.documentElement.dataset.theme = 'light';");
        settings["webroot"] = _webRoot;
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        try
        {
            Directory.Delete(_webRoot, true);
        }
        catch (IOException)
        {
        }
    }
}

/// <summary>Release 4 (E1): cache headers and compression of the web app's files.</summary>
public sealed class StaticFileCachingTests : IClassFixture<StaticFilesApiFactory>
{
    private readonly StaticFilesApiFactory _factory;

    public StaticFileCachingTests(StaticFilesApiFactory factory)
    {
        _factory = factory;
    }

    private static string CacheControl(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Cache-Control", out var values) ? string.Join(", ", values) : "";

    [Fact]
    public async Task Hashed_assets_are_cached_for_a_year_and_compressed()
    {
        var client = _factory.CreateClient();
        var request = new HttpRequestMessage(HttpMethod.Get, StaticFilesApiFactory.HashedScript);
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("br"));
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("gzip"));
        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var cache = CacheControl(response);
        Assert.Contains("public", cache);
        Assert.Contains("max-age=31536000", cache);
        Assert.Contains("immutable", cache);
        Assert.Contains("br", response.Content.Headers.ContentEncoding);
        var compressed = await response.Content.ReadAsByteArrayAsync();
        Assert.True(compressed.Length < 2000, $"Expected a compressed script, got {compressed.Length} bytes.");
    }

    [Fact]
    public async Task The_app_shell_and_unhashed_files_are_revalidated()
    {
        var client = _factory.CreateClient();
        foreach (var path in new[] { "/", "/index.html", "/inspections/123", "/theme-init.js" })
        {
            var response = await client.GetAsync(path);
            Assert.True(response.StatusCode == HttpStatusCode.OK, $"{path}: {(int)response.StatusCode}");
            Assert.Equal("no-cache", CacheControl(response));
        }
        // A missing hashed file is not cached (the next release may have it).
        var missing = await client.GetAsync("/assets/index-missing0.js");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.DoesNotContain("immutable", CacheControl(missing));
    }

    [Fact]
    public async Task Api_answers_are_compressed_and_never_cached()
    {
        var client = _factory.CreateClient();
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/dev/config");
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("gzip"));
        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("gzip", response.Content.Headers.ContentEncoding);
        Assert.Equal("no-store", CacheControl(response));

        // Without Accept-Encoding the answer is plain JSON, as before.
        var plain = await client.GetAsync("/api/dev/config");
        Assert.Empty(plain.Content.Headers.ContentEncoding);
        Assert.NotNull(await plain.Content.ReadFromJsonAsync<DevConfigDto>());
    }

    [Theory]
    [InlineData("/api/inspections", 200, PerformanceSupport.NoStore)]
    [InlineData("/assets/index-AbC123xy.js", 200, PerformanceSupport.ImmutableAsset)]
    [InlineData("/assets/index-AbC123xy.js", 304, PerformanceSupport.ImmutableAsset)]
    [InlineData("/assets/index-AbC123xy.js", 404, PerformanceSupport.Revalidate)]
    [InlineData("/index.html", 200, PerformanceSupport.Revalidate)]
    [InlineData("/favicon.svg", 200, PerformanceSupport.Revalidate)]
    [InlineData("/capa/42", 200, PerformanceSupport.Revalidate)]
    public void Cache_policy_by_path_and_status(string path, int status, string expected)
    {
        Assert.Equal(expected, PerformanceSupport.CacheControlFor(new PathString(path), status));
    }

    [Theory]
    [InlineData(true, PerformanceSupport.ImmutableAsset)]
    [InlineData(false, "public, max-age=86400")]
    public void Logo_is_kept_for_a_year_only_when_its_address_is_versioned(bool versioned, string expected)
    {
        Assert.Equal(expected, PerformanceSupport.LogoCacheControl(versioned));
    }
}

/// <summary>Release 4 (E1): the queries changed for speed give the same answers as before.</summary>
public sealed class QueryPerformanceTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public QueryPerformanceTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task Approval_summary_counts_match_the_registers()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        await FlowSteps.SubmitAsync(jonas, await FlowSteps.IncomingAsync(jonas));
        foreach (var name in new[] { "Mette Holm", "Sara Dahl" })
        {
            var client = await _factory.SignInAsync(name);
            var summary = (await client.GetFromJsonAsync<ApprovalSummaryDto>("/api/approvals/summary"))!;
            var submitted = (await client.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?status=Submitted&pageSize=1"))!.Total;
            var second = (await client.GetFromJsonAsync<Paged<InspectionSummaryDto>>("/api/inspections?secondApprovalForMe=true&pageSize=1"))!.Total;
            var concessions = (await client.GetFromJsonAsync<Paged<ConcessionListItemDto>>("/api/concessions?waitingForMe=true&pageSize=1"))!.Total;
            var reviews = (await client.GetFromJsonAsync<Paged<NcrListItemDto>>("/api/ncrs?reviewByMe=true&pageSize=1"))!.Total;
            Assert.True(summary.Inspections >= 1, name);
            Assert.Equal(submitted, summary.Inspections);
            Assert.Equal(second, summary.SecondApprovals);
            Assert.Equal(concessions, summary.Concessions);
            Assert.Equal(reviews, summary.NcrReviews);
        }
    }

    [Fact]
    public async Task Supplier_ncr_list_matches_the_detail()
    {
        var jonas = await _factory.SignInAsync("Jonas Berg");
        var mette = await _factory.SignInAsync("Mette Holm");
        var i = await FlowSteps.DefectAsync(jonas, await FlowSteps.IncomingAsync(jonas), "Major", "Hold");
        Assert.NotNull(i.SupplierId);
        var n = await FlowSteps.OkAsync<NcrDto>(jonas.PostAsJsonAsync("/api/ncrs", new CreateNcrInput { DefectId = i.Defects.Single().Id, Location = "Goods-in bay 2" }));
        n = await FlowSteps.OkAsync<NcrDto>(mette.PostAsJsonAsync($"/api/ncrs/{n.Id}/share", new NcrShareInput { Version = n.Version, Shared = true }));
        var supplier = await FlowSteps.SupplierClientAsync(_factory, i.SupplierId!.Value);

        async Task<(SupplierNcrDto Listed, SupplierNcrDto Detail)> ReadAsync()
        {
            var list = (await supplier.GetFromJsonAsync<Paged<SupplierNcrDto>>("/api/supplier/ncrs?pageSize=500"))!;
            var listed = Assert.Single(list.Items, x => x.Id == n.Id);
            var detail = await FlowSteps.OkAsync<SupplierNcrDto>(supplier.GetAsync($"/api/supplier/ncrs/{n.Id}"));
            return (listed, detail);
        }

        // The inspection is not shared: no inspection number, in the list as in the detail.
        var (listed, detail) = await ReadAsync();
        Assert.False(string.IsNullOrEmpty(listed.SiteCode));
        Assert.Equal(detail.SiteCode, listed.SiteCode);
        Assert.Null(listed.InspectionNumber);
        Assert.Null(detail.InspectionNumber);

        // Once the inspection is shared with the supplier, both show its number.
        i = await FlowSteps.ApproveAsync(mette, await FlowSteps.SubmitAsync(jonas, i));
        Assert.Equal("Approved", i.Status);
        i = await FlowSteps.OkAsync<InspectionDto>(mette.PostAsJsonAsync($"/api/inspections/{i.Id}/share", new ShareInspectionInput { Version = i.Version, Shared = true }));
        (listed, detail) = await ReadAsync();
        Assert.Equal(i.Number, listed.InspectionNumber);
        Assert.Equal(i.Number, detail.InspectionNumber);
        Assert.Equal(detail.SiteCode, listed.SiteCode);
    }

    [Theory]
    [InlineData(typeof(Inspection), nameof(Inspection.ApprovedAt))]
    [InlineData(typeof(Defect), nameof(Defect.DefectTypeId))]
    [InlineData(typeof(AuditEvent), nameof(AuditEvent.Action))]
    public void Common_filters_have_an_index(Type entity, string property)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var type = db.Model.FindEntityType(entity)!;
        Assert.Contains(type.GetIndexes(), ix => ix.Properties.Count == 1 && ix.Properties[0].Name == property);
    }
}
