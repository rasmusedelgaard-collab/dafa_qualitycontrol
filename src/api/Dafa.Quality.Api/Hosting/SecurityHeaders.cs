namespace Dafa.Quality.Api.Hosting;

/// <summary>
/// Browser security headers on every answer (pages, API, files):
/// - Content-Security-Policy: scripts, styles, fonts and connections only from the app itself; no
///   plugins; the app cannot be framed by another site. Inline style attributes stay allowed
///   because the e-mail preview (a sandboxed srcdoc frame, which inherits this policy) is written
///   with inline styles. Images also from data: and blob: (photos being drawn on, signatures).
///   Keep in sync with CONTENT_SECURITY_POLICY in src/web/vite.config.ts.
/// - X-Frame-Options for browsers without frame-ancestors, Referrer-Policy so invitation links
///   with their token never leave the site in a Referer header, Permissions-Policy (camera only
///   for the app itself: barcode scanning and photos), Cross-Origin-Opener-Policy.
/// - Strict-Transport-Security on https answers when the cookie is https-only (not in local
///   development), so a browser that has seen the site once never tries plain http again.
/// The headers are added when the answer starts, so error answers (whose headers the exception
/// middleware clears) carry them too.
/// </summary>
public sealed class SecurityHeadersMiddleware
{
    public const string ContentSecurityPolicy =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
        + "font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; manifest-src 'self'; "
        + "frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

    public const string PermissionsPolicy = "camera=(self), microphone=(), geolocation=(), payment=(), usb=()";

    /// <summary>One year; no includeSubDomains (the test site lives under a shared host domain).</summary>
    public const string StrictTransportSecurity = "max-age=31536000";

    private readonly RequestDelegate _next;
    private readonly bool _https;

    public SecurityHeadersMiddleware(RequestDelegate next, bool httpsRequired)
    {
        _next = next;
        _https = httpsRequired;
    }

    public Task InvokeAsync(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            Apply(context.Response.Headers, _https && context.Request.IsHttps);
            return Task.CompletedTask;
        });
        return _next(context);
    }

    public static void Apply(IHeaderDictionary headers, bool https)
    {
        // An answer may set a stricter policy of its own (the SVG logo is served sandboxed).
        if (!headers.ContainsKey("Content-Security-Policy"))
        {
            headers["Content-Security-Policy"] = ContentSecurityPolicy;
        }
        headers["X-Content-Type-Options"] = "nosniff";
        headers["X-Frame-Options"] = "DENY";
        headers["Referrer-Policy"] = "same-origin";
        headers["Permissions-Policy"] = PermissionsPolicy;
        headers["Cross-Origin-Opener-Policy"] = "same-origin";
        if (https)
        {
            headers["Strict-Transport-Security"] = StrictTransportSecurity;
        }
    }
}
