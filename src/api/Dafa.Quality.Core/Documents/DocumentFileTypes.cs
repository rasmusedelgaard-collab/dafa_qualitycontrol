using System.IO.Compression;
using System.Text;

namespace Dafa.Quality.Core.Documents;

/// <summary>A document file type found by content sniffing.</summary>
public sealed record DocumentFileType(string Key, string ContentType, string Extension, bool Inline);

/// <summary>
/// Release 4 (D1): which files a document revision accepts. PDF, Word (.docx), Excel (.xlsx), JPEG,
/// PNG and HEIC, recognised by their content, never by the file name or the browser's type. Office
/// files must be real Office Open XML packages without macros. PDFs and images may be shown in the
/// browser; Office files are always downloaded (Content-Disposition: attachment).
/// </summary>
public static class DocumentFileTypes
{
    public static readonly DocumentFileType Pdf = new("pdf", "application/pdf", ".pdf", true);
    public static readonly DocumentFileType Docx = new("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx", false);
    public static readonly DocumentFileType Xlsx = new("xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx", false);
    public static readonly DocumentFileType Jpeg = new("jpg", "image/jpeg", ".jpg", true);
    public static readonly DocumentFileType Png = new("png", "image/png", ".png", true);
    public static readonly DocumentFileType Heic = new("heic", "image/heic", ".heic", true);

    public static readonly IReadOnlyList<DocumentFileType> All = new[] { Pdf, Docx, Xlsx, Jpeg, Png, Heic };

    public const string Accepted = "Upload a PDF, Word (.docx), Excel (.xlsx), JPEG, PNG or HEIC file.";

    private static readonly string[] HeicBrands = { "heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1" };

    /// <summary>The type stored for a content type (files saved earlier), or null.</summary>
    public static DocumentFileType? ByContentType(string contentType) => All.FirstOrDefault(t => t.ContentType == contentType);

    /// <summary>The short key (pdf, docx …) of a stored content type.</summary>
    public static string KeyOf(string contentType) => ByContentType(contentType)?.Key ?? "file";

    /// <summary>Recognises the file from its bytes; null when it is none of the accepted types.</summary>
    public static DocumentFileType? Sniff(byte[] bytes)
    {
        if (bytes.Length >= 5 && bytes[0] == '%' && bytes[1] == 'P' && bytes[2] == 'D' && bytes[3] == 'F' && bytes[4] == '-')
        {
            return Pdf;
        }
        if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
        {
            return Jpeg;
        }
        if (bytes.Length >= 8 && bytes[0] == 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G' && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A)
        {
            return Png;
        }
        if (bytes.Length >= 12 && bytes[4] == 'f' && bytes[5] == 't' && bytes[6] == 'y' && bytes[7] == 'p')
        {
            var brand = Encoding.ASCII.GetString(bytes, 8, 4);
            return HeicBrands.Contains(brand) ? Heic : null;
        }
        if (bytes.Length >= 4 && bytes[0] == 'P' && bytes[1] == 'K' && bytes[2] == 3 && bytes[3] == 4)
        {
            return SniffOffice(bytes);
        }
        return null;
    }

    /// <summary>A Word or Excel package: [Content_Types].xml plus the main part, and no macros.</summary>
    private static DocumentFileType? SniffOffice(byte[] bytes)
    {
        try
        {
            using var zip = new ZipArchive(new MemoryStream(bytes, writable: false), ZipArchiveMode.Read);
            var names = zip.Entries.Select(e => e.FullName).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (!names.Contains("[Content_Types].xml") || names.Any(n => n.EndsWith("vbaProject.bin", StringComparison.OrdinalIgnoreCase)))
            {
                return null;
            }
            string types;
            using (var reader = new StreamReader(zip.GetEntry("[Content_Types].xml")!.Open()))
            {
                var buffer = new char[256 * 1024];
                var read = reader.ReadBlock(buffer, 0, buffer.Length);
                types = new string(buffer, 0, read);
            }
            if (types.Contains("macroEnabled", StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }
            if (names.Contains("word/document.xml") && types.Contains("wordprocessingml.document.main+xml", StringComparison.OrdinalIgnoreCase))
            {
                return Docx;
            }
            if (names.Contains("xl/workbook.xml") && types.Contains("spreadsheetml.sheet.main+xml", StringComparison.OrdinalIgnoreCase))
            {
                return Xlsx;
            }
            return null;
        }
        catch (InvalidDataException)
        {
            return null;
        }
    }

    /// <summary>Pages of a PDF, counted from its page objects (null when it cannot tell).</summary>
    public static int? PdfPages(byte[] bytes)
    {
        var text = Encoding.Latin1.GetString(bytes);
        var count = 0;
        var at = 0;
        while ((at = text.IndexOf("/Type", at, StringComparison.Ordinal)) >= 0)
        {
            at += 5;
            var i = at;
            while (i < text.Length && (text[i] == ' ' || text[i] == '\r' || text[i] == '\n' || text[i] == '\t'))
            {
                i++;
            }
            if (i + 5 <= text.Length && string.CompareOrdinal(text, i, "/Page", 0, 5) == 0 && (i + 5 == text.Length || !char.IsLetter(text[i + 5])))
            {
                count++;
            }
        }
        return count > 0 ? count : null;
    }
}
