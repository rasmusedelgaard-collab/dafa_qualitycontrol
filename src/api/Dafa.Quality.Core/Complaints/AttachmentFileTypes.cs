using System.IO.Compression;
using System.Text;
using Dafa.Quality.Core.Documents;

namespace Dafa.Quality.Core.Complaints;

/// <summary>A file type a complaint accepts; <see cref="Inline"/> types may be shown in the browser.</summary>
public sealed record AttachmentFileType(string Kind, string ContentType, string Extension, bool Inline);

/// <summary>
/// Round 3, batch B: what can be attached to a customer complaint. Recognised by content where the
/// format has a signature (PDF, JPEG, PNG, WebP, GIF, HEIC, Office Open XML without macros, the
/// Outlook/Office 97–2003 compound file), and by extension plus a text check for e-mails (.eml) and
/// text files (.txt, .csv). Never HTML, SVG, scripts or executables. Only images and PDFs are sent
/// inline; everything else is a download.
/// </summary>
public static class AttachmentFileTypes
{
    public const string Accepted = "Attach a PDF, an image (JPEG, PNG, WebP, GIF, HEIC), an Office document (Word, Excel, PowerPoint), an e-mail (.eml, .msg) or a text file (.txt, .csv).";

    private static readonly AttachmentFileType Pdf = new("pdf", "application/pdf", ".pdf", true);
    private static readonly AttachmentFileType Jpeg = new("image", "image/jpeg", ".jpg", true);
    private static readonly AttachmentFileType Png = new("image", "image/png", ".png", true);
    private static readonly AttachmentFileType Webp = new("image", "image/webp", ".webp", true);
    private static readonly AttachmentFileType Gif = new("image", "image/gif", ".gif", true);
    // Most browsers cannot show HEIC: a download, like an Office file.
    private static readonly AttachmentFileType Heic = new("image", "image/heic", ".heic", false);
    private static readonly AttachmentFileType Docx = new("word", DocumentFileTypes.Docx.ContentType, ".docx", false);
    private static readonly AttachmentFileType Xlsx = new("excel", DocumentFileTypes.Xlsx.ContentType, ".xlsx", false);
    private static readonly AttachmentFileType Pptx = new("powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".pptx", false);
    private static readonly AttachmentFileType Doc = new("word", "application/msword", ".doc", false);
    private static readonly AttachmentFileType Xls = new("excel", "application/vnd.ms-excel", ".xls", false);
    private static readonly AttachmentFileType Ppt = new("powerpoint", "application/vnd.ms-powerpoint", ".ppt", false);
    private static readonly AttachmentFileType Msg = new("email", "application/vnd.ms-outlook", ".msg", false);
    private static readonly AttachmentFileType Eml = new("email", "message/rfc822", ".eml", false);
    private static readonly AttachmentFileType Txt = new("text", "text/plain", ".txt", false);
    private static readonly AttachmentFileType Csv = new("text", "text/csv", ".csv", false);

    private static readonly IReadOnlyList<AttachmentFileType> All = new[] { Pdf, Jpeg, Png, Webp, Gif, Heic, Docx, Xlsx, Pptx, Doc, Xls, Ppt, Msg, Eml, Txt, Csv };

    /// <summary>The type of a stored file, by its content type (null for one no longer accepted).</summary>
    public static AttachmentFileType? ByContentType(string contentType) => All.FirstOrDefault(t => t.ContentType == contentType);

    /// <summary>Images and PDFs the browser can show (HEIC is not one of them).</summary>
    public static bool Previewable(string contentType) => ByContentType(contentType)?.Inline == true;

    /// <summary>Recognises the file from its bytes and, for the formats without a signature, its name; null when not accepted.</summary>
    public static AttachmentFileType? Sniff(byte[] bytes, string fileName)
    {
        var extension = Path.GetExtension(fileName ?? "").ToLowerInvariant();
        if (bytes.Length == 0)
        {
            return null;
        }
        var document = DocumentFileTypes.Sniff(bytes);
        if (document is not null)
        {
            return document.Key switch
            {
                "pdf" => Pdf,
                "jpg" => Jpeg,
                "png" => Png,
                "heic" => Heic,
                "docx" => Docx,
                _ => Xlsx
            };
        }
        if (bytes.Length >= 12 && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F' && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P')
        {
            return Webp;
        }
        if (bytes.Length >= 6 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8' && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a')
        {
            return Gif;
        }
        if (bytes.Length >= 4 && bytes[0] == 'P' && bytes[1] == 'K' && bytes[2] == 3 && bytes[3] == 4)
        {
            return IsPowerPoint(bytes) ? Pptx : null;
        }
        if (bytes.Length >= 8 && bytes[0] == 0xD0 && bytes[1] == 0xCF && bytes[2] == 0x11 && bytes[3] == 0xE0 && bytes[4] == 0xA1 && bytes[5] == 0xB1 && bytes[6] == 0x1A && bytes[7] == 0xE1)
        {
            // Compound file (Outlook message or Office 97–2003): the extension says which.
            return extension switch
            {
                ".msg" => Msg,
                ".doc" => Doc,
                ".xls" => Xls,
                ".ppt" => Ppt,
                _ => null
            };
        }
        if (extension is ".eml" or ".txt" or ".csv" && LooksLikeText(bytes))
        {
            return extension == ".eml" ? Eml : extension == ".csv" ? Csv : Txt;
        }
        return null;
    }

    /// <summary>A PowerPoint package: [Content_Types].xml, the presentation part, and no macros.</summary>
    private static bool IsPowerPoint(byte[] bytes)
    {
        try
        {
            using var zip = new ZipArchive(new MemoryStream(bytes, writable: false), ZipArchiveMode.Read);
            var names = zip.Entries.Select(e => e.FullName).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (!names.Contains("[Content_Types].xml") || !names.Contains("ppt/presentation.xml") || names.Any(n => n.EndsWith("vbaProject.bin", StringComparison.OrdinalIgnoreCase)))
            {
                return false;
            }
            using var reader = new StreamReader(zip.GetEntry("[Content_Types].xml")!.Open());
            var buffer = new char[256 * 1024];
            var types = new string(buffer, 0, reader.ReadBlock(buffer, 0, buffer.Length));
            return !types.Contains("macroEnabled", StringComparison.OrdinalIgnoreCase)
                && types.Contains("presentationml.presentation.main+xml", StringComparison.OrdinalIgnoreCase);
        }
        catch (InvalidDataException)
        {
            return false;
        }
    }

    /// <summary>Text: no NUL bytes in the first 64 KB and not an HTML or script page in disguise.</summary>
    private static bool LooksLikeText(byte[] bytes)
    {
        var length = Math.Min(bytes.Length, 64 * 1024);
        for (var i = 0; i < length; i++)
        {
            if (bytes[i] == 0)
            {
                return false;
            }
        }
        var head = Encoding.UTF8.GetString(bytes, 0, Math.Min(length, 512)).TrimStart('﻿', ' ', '\t', '\r', '\n').ToLowerInvariant();
        return !(head.StartsWith("<!doctype html", StringComparison.Ordinal) || head.StartsWith("<html", StringComparison.Ordinal)
            || head.StartsWith("<script", StringComparison.Ordinal) || head.StartsWith("<svg", StringComparison.Ordinal));
    }

    /// <summary>The file name to keep: no folders or control characters, at most 200 characters, with the type's extension.</summary>
    public static string CleanName(string? fileName, AttachmentFileType type)
    {
        var name = Path.GetFileName((fileName ?? "").Replace('\\', '/'));
        var sb = new StringBuilder(name.Length);
        foreach (var ch in name)
        {
            sb.Append(char.IsControl(ch) || ch is '/' or ':' or '*' or '?' or '"' or '<' or '>' or '|' ? '_' : ch);
        }
        var clean = sb.ToString().Trim().Trim('.');
        var stem = Path.GetFileNameWithoutExtension(clean);
        var extension = Path.GetExtension(clean).ToLowerInvariant();
        if (stem.Length == 0)
        {
            stem = type.Kind == "image" ? "photo" : "file";
        }
        // Keep the user's extension when it names the same type (.jpeg for a JPEG), else use the type's.
        var keep = extension == type.Extension || (type.Extension == ".jpg" && extension == ".jpeg");
        var suffix = keep ? extension : type.Extension;
        if (stem.Length + suffix.Length > 200)
        {
            stem = stem.Substring(0, 200 - suffix.Length);
        }
        return stem + suffix;
    }
}
