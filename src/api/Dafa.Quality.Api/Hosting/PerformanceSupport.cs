using System.IO.Compression;
using Microsoft.AspNetCore.ResponseCompression;

namespace Dafa.Quality.Api.Hosting;

/// <summary>
/// Release 4 (E1): compressed answers and browser caching of the web app.
/// <list type="bullet">
/// <item>Brotli or gzip for the app's scripts, styles and JSON. App Service on Linux does not
/// compress by itself; the scripts are about a third of their size compressed.</item>
/// <item>The files under <c>/assets</c> have a content hash in their name (Vite), so they are cached
/// for a year and never asked again; a new release has new names. Everything else of the web app
/// (index.html, theme-init.js, the icons) is asked again on every load (<c>no-cache</c>; a 304 when
/// unchanged), so a deployment is seen at once. API answers stay <c>no-store</c> unless the action
/// sets its own policy (photos and the logo do).</item>
/// </list>
/// </summary>
public static class PerformanceSupport
{
    public const string ImmutableAsset = "public, max-age=31536000, immutable";
    public const string Revalidate = "no-cache";
    public const string NoStore = "no-store";

    /// <summary>The types compressed besides ASP.NET Core's defaults (text, JavaScript, JSON, XML).</summary>
    public static readonly string[] ExtraCompressedTypes =
    {
        "image/svg+xml",
        "text/csv",
        "application/problem+json",
        "application/manifest+json"
    };

    public static IServiceCollection AddDafaResponseCompression(this IServiceCollection services)
    {
        services.AddResponseCompression(options =>
        {
            // The session cookie is SameSite=Lax and the API needs a custom header for changes, so a
            // page on another site cannot read or time compressed answers (BREACH): see DECISIONS.md.
            options.EnableForHttps = true;
            options.Providers.Add<BrotliCompressionProvider>();
            options.Providers.Add<GzipCompressionProvider>();
            options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(ExtraCompressedTypes);
        });
        // Fastest: most of the gain at little processor time; images, PDFs and Office files are
        // already compressed and are not in the list.
        services.Configure<BrotliCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);
        services.Configure<GzipCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);
        return services;
    }

    /// <summary>The logo: a year when the address carries its version (<c>?v=</c>), else a day.</summary>
    public static string LogoCacheControl(bool versioned) => versioned ? ImmutableAsset : "public, max-age=86400";

    /// <summary>
    /// The Cache-Control header for an answer that has none of its own: <c>no-store</c> for the
    /// API, a year for a hashed file under <c>/assets</c> that was found, else <c>no-cache</c>.
    /// </summary>
    public static string CacheControlFor(PathString path, int statusCode)
    {
        if (path.StartsWithSegments("/api"))
        {
            return NoStore;
        }
        var found = statusCode is >= 200 and < 300 or StatusCodes.Status304NotModified;
        return found && path.StartsWithSegments("/assets") ? ImmutableAsset : Revalidate;
    }
}
