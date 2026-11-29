using System.Net;
using System.Text;

namespace Dafa.Quality.Core.Notifications;

/// <summary>Where the app is reachable, for links in e-mails (App:BaseUrl). Empty: links stay relative.</summary>
public sealed class AppLinkOptions
{
    public string BaseUrl { get; init; } = "";

    /// <summary>Accepts only an absolute http(s) address; anything else gives empty (relative links).</summary>
    public static AppLinkOptions From(string? baseUrl)
    {
        var value = (baseUrl ?? "").Trim().TrimEnd('/');
        if (Uri.TryCreate(value, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp))
        {
            return new AppLinkOptions { BaseUrl = value };
        }
        return new AppLinkOptions();
    }

    /// <summary>The absolute address of an app path such as /inspections/{id}.</summary>
    public string Absolute(string path) => BaseUrl + (path.StartsWith('/') ? path : "/" + path);
}

/// <summary>One line in the facts table of an e-mail.</summary>
public sealed record EmailFact(string Label, string Value);

/// <summary>A link in an e-mail: the main button or a secondary link.</summary>
public sealed record EmailLink(string Text, string Url);

/// <summary>
/// Plain, professional e-mail in two forms: text (the fallback) and simple HTML with inline styles
/// that mail clients render. Every value is HTML-encoded.
/// </summary>
public static class NotificationEmail
{
    public static string Text(string heading, string intro, IReadOnlyList<EmailFact> facts, string? note, EmailLink button, EmailLink? secondary, string footer)
    {
        var sb = new StringBuilder();
        sb.Append(heading).Append("\n\n");
        sb.Append(intro).Append("\n\n");
        foreach (var fact in facts)
        {
            sb.Append(fact.Label).Append(": ").Append(fact.Value).Append('\n');
        }
        if (!string.IsNullOrWhiteSpace(note))
        {
            sb.Append('\n').Append(note).Append('\n');
        }
        sb.Append('\n').Append(button.Text).Append(": ").Append(button.Url).Append('\n');
        if (secondary is not null)
        {
            sb.Append(secondary.Text).Append(": ").Append(secondary.Url).Append('\n');
        }
        sb.Append("\n-- \n").Append(footer).Append('\n');
        return sb.ToString();
    }

    public static string Html(string language, string heading, string intro, IReadOnlyList<EmailFact> facts, string? note, EmailLink button, EmailLink? secondary, string footer)
    {
        static string E(string value) => WebUtility.HtmlEncode(value);
        var sb = new StringBuilder();
        sb.Append("<!DOCTYPE html><html lang=\"").Append(E(language)).Append("\"><head><meta charset=\"utf-8\"><title>")
            .Append(E(heading)).Append("</title></head>");
        sb.Append("<body style=\"margin:0;padding:0;background:#f4f6f8;font-family:Segoe UI,Arial,sans-serif;color:#1f2933;\">");
        sb.Append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:#f4f6f8;padding:24px 0;\"><tr><td align=\"center\">");
        sb.Append("<table role=\"presentation\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" style=\"max-width:600px;width:100%;background:#ffffff;border:1px solid #dde3e8;border-radius:6px;\">");
        sb.Append("<tr><td style=\"background:#00456c;color:#ffffff;padding:14px 24px;font-size:15px;font-weight:bold;border-radius:6px 6px 0 0;\">DAFA Quality</td></tr>");
        sb.Append("<tr><td style=\"padding:24px;\">");
        sb.Append("<h1 style=\"margin:0 0 12px;font-size:20px;line-height:1.3;color:#00456c;\">").Append(E(heading)).Append("</h1>");
        sb.Append("<p style=\"margin:0 0 16px;font-size:15px;line-height:1.5;\">").Append(E(intro)).Append("</p>");
        if (facts.Count > 0)
        {
            sb.Append("<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" style=\"width:100%;border-collapse:collapse;margin:0 0 16px;font-size:14px;\">");
            foreach (var fact in facts)
            {
                sb.Append("<tr><td style=\"padding:6px 12px 6px 0;color:#52606d;white-space:nowrap;vertical-align:top;border-bottom:1px solid #eef1f4;\">")
                    .Append(E(fact.Label))
                    .Append("</td><td style=\"padding:6px 0;vertical-align:top;border-bottom:1px solid #eef1f4;\">")
                    .Append(E(fact.Value))
                    .Append("</td></tr>");
            }
            sb.Append("</table>");
        }
        if (!string.IsNullOrWhiteSpace(note))
        {
            sb.Append("<p style=\"margin:0 0 16px;padding:12px;background:#fff8e6;border-left:3px solid #d99a00;font-size:14px;line-height:1.5;white-space:pre-line;\">")
                .Append(E(note)).Append("</p>");
        }
        sb.Append("<p style=\"margin:8px 0 16px;\"><a href=\"").Append(E(button.Url))
            .Append("\" style=\"display:inline-block;background:#00456c;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:4px;font-size:14px;font-weight:bold;\">")
            .Append(E(button.Text)).Append("</a></p>");
        if (secondary is not null)
        {
            sb.Append("<p style=\"margin:0 0 8px;font-size:14px;\"><a href=\"").Append(E(secondary.Url)).Append("\" style=\"color:#00456c;\">")
                .Append(E(secondary.Text)).Append("</a></p>");
        }
        sb.Append("</td></tr>");
        sb.Append("<tr><td style=\"padding:16px 24px;border-top:1px solid #dde3e8;font-size:12px;line-height:1.5;color:#616e7c;\">").Append(E(footer)).Append("</td></tr>");
        sb.Append("</table></td></tr></table></body></html>");
        return sb.ToString();
    }
}
