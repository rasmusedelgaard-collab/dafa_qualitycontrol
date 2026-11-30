using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Reports;

/// <summary>Turns an inspection into a PDF. Implemented in Infrastructure (PDFsharp-MigraDoc).</summary>
public interface IInspectionReportRenderer
{
    byte[] Render(InspectionReportModel model);
}

/// <summary>An image file for the report (a photo, preferably the annotated version, or a signature).</summary>
public sealed record ReportImage(Guid Id, byte[] Bytes);

/// <summary>Everything the renderer needs; texts are already in the report language.</summary>
public sealed class InspectionReportModel
{
    public InspectionDto Inspection { get; init; } = new();
    /// <summary>"en", "da", "pl" or "it".</summary>
    public string Language { get; init; } = "en";
    public string SiteName { get; init; } = "";
    /// <summary>The site's legal entity and its company registration number (Release 4), for the footer.</summary>
    public string LegalEntity { get; init; } = "";
    public string? RegistrationNumber { get; init; }
    /// <summary>The company logo (PNG or JPEG; an SVG logo's PNG copy), or null for the text mark.</summary>
    public byte[]? Logo { get; init; }
    /// <summary>IANA id of the site's time zone; times in the report are shown in it.</summary>
    public string TimeZoneId { get; init; } = "UTC";
    public string InspectionTypeName { get; init; } = "";
    public IReadOnlyDictionary<Guid, string> DefectTypeNames { get; init; } = new Dictionary<Guid, string>();
    /// <summary>Photo files by photo id (at most <see cref="InspectionReportService.MaxPhotos"/>).</summary>
    public IReadOnlyList<ReportImage> Photos { get; init; } = Array.Empty<ReportImage>();
    /// <summary>Signature files (PNG) by signature id.</summary>
    public IReadOnlyList<ReportImage> Signatures { get; init; } = Array.Empty<ReportImage>();
    public DateTime GeneratedAt { get; init; }
}
