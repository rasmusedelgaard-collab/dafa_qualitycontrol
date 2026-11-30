using System.Net;
using Dafa.Quality.Api.Auth;
using Dafa.Quality.Api.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Tests;

/// <summary>
/// Final security review (T22): browser security headers on every answer, and Dev sign-in refused
/// on a production set-up.
/// </summary>
public sealed class SecurityTests : IClassFixture<ApiFactory>
{
    private readonly ApiFactory _factory;

    public SecurityTests(ApiFactory factory)
    {
        _factory = factory;
    }

    private static void AssertSecurityHeaders(HttpResponseMessage response)
    {
        Assert.Equal(SecurityHeadersMiddleware.ContentSecurityPolicy, string.Join(" ", response.Headers.GetValues("Content-Security-Policy")));
        Assert.Equal("DENY", string.Join(" ", response.Headers.GetValues("X-Frame-Options")));
        Assert.Equal("same-origin", string.Join(" ", response.Headers.GetValues("Referrer-Policy")));
        Assert.Equal("nosniff", string.Join(" ", response.Headers.GetValues("X-Content-Type-Options")));
        Assert.True(response.Headers.Contains("Permissions-Policy"));
    }

    [Fact]
    public async Task Successful_answers_carry_the_security_headers()
    {
        var client = await _factory.SignInAsync("Jonas Berg");
        var response = await client.GetAsync("/api/me");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        AssertSecurityHeaders(response);

        var health = await _factory.CreateClient().GetAsync("/healthz");
        AssertSecurityHeaders(health);
    }

    [Fact]
    public async Task Error_answers_carry_the_security_headers_too()
    {
        // 401 from authorization, 403 from a service (the exception middleware clears headers), 404 fallback.
        var anonymous = _factory.CreateClient();
        AssertSecurityHeaders(await anonymous.GetAsync("/api/me"));

        var jonas = await _factory.SignInAsync("Jonas Berg");
        var forbidden = await jonas.GetAsync("/api/admin/system/audit");
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        AssertSecurityHeaders(forbidden);

        var missing = await jonas.GetAsync("/api/no-such-endpoint");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        AssertSecurityHeaders(missing);
    }

    [Fact]
    public void Content_security_policy_allows_no_inline_or_foreign_scripts_and_no_framing()
    {
        var policy = SecurityHeadersMiddleware.ContentSecurityPolicy;
        Assert.Contains("script-src 'self';", policy);
        Assert.Contains("frame-ancestors 'none'", policy);
        Assert.Contains("object-src 'none'", policy);
        Assert.DoesNotContain("unsafe-eval", policy);
        var scriptSource = policy.Split(';').Single(part => part.Trim().StartsWith("script-src", StringComparison.Ordinal));
        Assert.DoesNotContain("unsafe-inline", scriptSource);
        Assert.DoesNotContain("*", policy);
    }

    [Fact]
    public void Strict_transport_security_is_sent_only_on_https_when_https_is_required()
    {
        var https = new HeaderDictionary();
        SecurityHeadersMiddleware.Apply(https, https: true);
        Assert.Equal(SecurityHeadersMiddleware.StrictTransportSecurity, https["Strict-Transport-Security"].ToString());

        var http = new HeaderDictionary();
        SecurityHeadersMiddleware.Apply(http, https: false);
        Assert.False(http.ContainsKey("Strict-Transport-Security"));
    }

    private static IConfiguration Config(Dictionary<string, string?> values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    [Theory]
    [InlineData("Database:Schema", "Migrate")]
    [InlineData("Database:Schema", " migrate ")]
    [InlineData("Files:Provider", "AzureBlob")]
    [InlineData("DataProtection:BlobUri", "https://stdafaquality.blob.core.windows.net/dataprotection/keys.xml")]
    public void Dev_sign_in_is_refused_with_production_settings(string key, string value)
    {
        var settings = new AuthSettings(AuthModes.Dev, "a-long-enough-code");
        var ex = Assert.Throws<InvalidOperationException>(() => settings.EnsureDevIsNotProduction(Config(new() { [key] = value })));
        Assert.Contains("Auth:Mode=Dev", ex.Message);
    }

    [Fact]
    public void Dev_sign_in_is_allowed_with_the_test_site_settings()
    {
        // What deploy-test.yml writes: SQL Server, recreate on model change, local files, outbox.
        var settings = new AuthSettings(AuthModes.Dev, "a-long-enough-code");
        settings.EnsureDevIsNotProduction(Config(new()
        {
            ["Database:Provider"] = "SqlServer",
            ["Database:RecreateOnModelChange"] = "true",
            ["Files:Provider"] = "Local",
            ["Email:Provider"] = "Outbox"
        }));
    }

    [Fact]
    public void Entra_mode_is_not_affected_by_the_dev_guard()
    {
        var settings = new AuthSettings(AuthModes.Entra, null);
        settings.EnsureDevIsNotProduction(Config(new() { ["Database:Schema"] = "Migrate", ["Files:Provider"] = "AzureBlob" }));
    }
}
