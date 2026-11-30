using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Reports;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Capas;

/// <summary>
/// Release 4 (P07): the CAPA as PDF (with its 8D report when it has one), generated on request in
/// the chosen language. Same access rule as reading the CAPA: internal users of the CAPA's site.
/// </summary>
public sealed class CapaReportService
{
    private readonly IAppDbContext _db;
    private readonly CapaService _capas;
    private readonly ICapaReportRenderer _renderer;
    private readonly IClock _clock;
    private readonly Settings.GeneralSettingsService _general;

    public CapaReportService(IAppDbContext db, CapaService capas, ICapaReportRenderer renderer, IClock clock, Settings.GeneralSettingsService general)
    {
        _db = db;
        _capas = capas;
        _renderer = renderer;
        _clock = clock;
        _general = general;
    }

    /// <summary>The PDF and its file name (<c>{Number}-{lang}.pdf</c>).</summary>
    public async Task<(byte[] Pdf, string FileName)> BuildAsync(Guid id, string? lang, CancellationToken ct)
    {
        var profile = await _capas.InternalAsync(ct);
        var capa = await _capas.FindVisibleAsync(id, profile, ct);
        var dto = await _capas.ToDtoAsync(capa, profile, ct);
        var language = ReportTexts.Normalize(lang) ?? ReportTexts.Code(profile.Language);
        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == capa.SiteId, ct);
        var model = new CapaReportModel
        {
            Capa = dto,
            Language = language,
            SiteName = site.Name,
            LegalEntity = site.LegalEntity,
            RegistrationNumber = site.RegistrationNumber,
            Logo = await _general.ReportLogoAsync(ct),
            TimeZoneId = string.IsNullOrWhiteSpace(site.TimeZone) ? "UTC" : site.TimeZone,
            GeneratedAt = _clock.UtcNow
        };
        return (_renderer.Render(model), $"{dto.Number}-{language}.pdf");
    }
}
