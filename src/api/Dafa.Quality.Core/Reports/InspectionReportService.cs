using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Inspections;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Core.Reports;

/// <summary>
/// The inspection report as PDF, generated on request from the stored inspection in the chosen
/// language. Same access rule as reading the inspection: internal users at the inspection's site.
/// </summary>
public sealed class InspectionReportService
{
    public const int MaxPhotos = 60;

    private readonly IAppDbContext _db;
    private readonly InspectionService _inspections;
    private readonly IFileStore _files;
    private readonly IInspectionReportRenderer _renderer;
    private readonly IClock _clock;
    private readonly ILogger<InspectionReportService> _logger;
    private readonly Settings.GeneralSettingsService _general;

    public InspectionReportService(IAppDbContext db, InspectionService inspections, IFileStore files, IInspectionReportRenderer renderer, IClock clock, ILogger<InspectionReportService> logger, Settings.GeneralSettingsService general)
    {
        _general = general;
        _db = db;
        _inspections = inspections;
        _files = files;
        _renderer = renderer;
        _clock = clock;
        _logger = logger;
    }

    /// <summary>The PDF and its file name (<c>{Number}-{lang}.pdf</c>). <paramref name="lang"/> is en, da, pl or it;
    /// anything else takes the user's own language.</summary>
    public async Task<(byte[] Pdf, string FileName)> BuildAsync(Guid id, string? lang, CancellationToken ct)
    {
        var profile = await _inspections.InternalAsync(ct);
        var inspection = await _inspections.FindVisibleAsync(id, profile, ct);
        var dto = await _inspections.ToDtoAsync(inspection, profile, ct);
        var language = ReportTexts.Normalize(lang) ?? ReportTexts.Code(profile.Language);

        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == inspection.SiteId, ct);
        var type = await _db.InspectionTypes.AsNoTracking().FirstOrDefaultAsync(t => t.Id == inspection.InspectionTypeId, ct);
        var defectTypeIds = dto.Defects.Where(d => d.DefectTypeId.HasValue).Select(d => d.DefectTypeId!.Value).Distinct().ToList();
        var defectTypes = defectTypeIds.Count == 0
            ? new List<Domain.DefectType>()
            : await _db.DefectTypes.AsNoTracking().Where(t => defectTypeIds.Contains(t.Id)).ToListAsync(ct);

        var photoRows = await _db.Photos.AsNoTracking().Where(p => p.InspectionId == id).OrderBy(p => p.UploadedAt).Take(MaxPhotos).ToListAsync(ct);
        var photos = new List<ReportImage>();
        foreach (var photo in photoRows)
        {
            byte[]? bytes = null;
            if (!string.IsNullOrEmpty(photo.AnnotatedFileKey))
            {
                bytes = await ReadAsync(photo.AnnotatedFileKey, ct);
            }
            bytes ??= await ReadAsync(photo.FileKey, ct);
            if (bytes is not null)
            {
                photos.Add(new ReportImage(photo.Id, bytes));
            }
        }

        var signatureRows = await _db.Signatures.AsNoTracking().Where(s => s.InspectionId == id).OrderBy(s => s.SignedAt).ToListAsync(ct);
        var signatures = new List<ReportImage>();
        foreach (var signature in signatureRows)
        {
            var bytes = await ReadAsync(signature.FileKey, ct);
            if (bytes is not null)
            {
                signatures.Add(new ReportImage(signature.Id, bytes));
            }
        }

        var model = new InspectionReportModel
        {
            Inspection = dto,
            Language = language,
            SiteName = site.Name,
            LegalEntity = site.LegalEntity,
            RegistrationNumber = site.RegistrationNumber,
            Logo = await _general.ReportLogoAsync(ct),
            TimeZoneId = string.IsNullOrWhiteSpace(site.TimeZone) ? "UTC" : site.TimeZone,
            InspectionTypeName = type is null ? "" : ReportTexts.Name(type, language),
            DefectTypeNames = defectTypes.ToDictionary(t => t.Id, t => ReportTexts.Name(t, language)),
            Photos = photos,
            Signatures = signatures,
            GeneratedAt = _clock.UtcNow
        };
        var pdf = _renderer.Render(model);
        return (pdf, $"{dto.Number}-{language}.pdf");
    }

    /// <summary>The bytes of a stored file, or null when it cannot be read (the report is still produced).</summary>
    private async Task<byte[]?> ReadAsync(string key, CancellationToken ct)
    {
        try
        {
            await using var stream = await _files.OpenAsync(key, ct);
            using var buffer = new MemoryStream();
            await stream.CopyToAsync(buffer, ct);
            return buffer.ToArray();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Report: could not read stored file {Key}; it is left out of the report.", key);
            return null;
        }
    }
}
