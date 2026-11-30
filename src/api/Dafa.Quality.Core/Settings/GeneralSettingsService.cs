using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Settings;

/// <summary>A stored logo file.</summary>
public sealed class LogoFile
{
    public string Key { get; set; } = "";
    public string ContentType { get; set; } = "";
    public long Size { get; set; }
    public DateTime UploadedAt { get; set; }
    /// <summary>SVG logos: a PNG made by the admin's browser for the PDF report (PDFs cannot embed SVG).</summary>
    public string? RasterKey { get; set; }
}

/// <summary>Settings › General (AppSetting "general.settings").</summary>
public sealed class GeneralSettings
{
    public int MaxUploadMb { get; set; } = GeneralSettingsService.DefaultMaxUploadMb;
    public LogoFile? Logo { get; set; }
    public LogoFile? DarkLogo { get; set; }
}

/// <summary>
/// Release 4 (B2): the company logo (light and optional dark version) and the largest upload.
/// Logos are PNG, JPEG or SVG, checked by their content (not the browser's type) and stored in the
/// file store; SVGs are sanitised (<see cref="SvgSanitizer"/>). The upload size applies to photos and
/// logos and is enforced here and in the request limits (never above <see cref="CeilingMb"/>).
/// </summary>
public sealed class GeneralSettingsService
{
    public const string SettingKey = "general.settings";
    public const int DefaultMaxUploadMb = 15;
    /// <summary>The highest upload limit an admin can choose: below the 30 MB request limit of IIS on the test host, and the form limit in Program.cs.</summary>
    public const int CeilingMb = 25;
    public const int MaxRasterBytes = 3 * 1024 * 1024;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly IFileStore _files;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly NotificationSettingsService _notifications;

    public GeneralSettingsService(IAppDbContext db, ICurrentUser currentUser, IFileStore files, AuditService audit, IClock clock, NotificationSettingsService notifications)
    {
        _db = db;
        _currentUser = currentUser;
        _files = files;
        _audit = audit;
        _clock = clock;
        _notifications = notifications;
    }

    private async Task AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can change the general settings.");
    }

    public async Task<GeneralSettings> ReadAsync(CancellationToken ct)
    {
        var value = await _db.Settings.AsNoTracking().Where(s => s.Key == SettingKey).Select(s => s.Value).FirstOrDefaultAsync(ct);
        if (string.IsNullOrWhiteSpace(value))
        {
            return new GeneralSettings();
        }
        try
        {
            var settings = JsonSerializer.Deserialize<GeneralSettings>(value, Json) ?? new GeneralSettings();
            settings.MaxUploadMb = Math.Clamp(settings.MaxUploadMb, 1, CeilingMb);
            return settings;
        }
        catch (JsonException)
        {
            return new GeneralSettings();
        }
    }

    private async Task WriteAsync(GeneralSettings settings, CancellationToken ct)
    {
        var row = await _db.Settings.FirstOrDefaultAsync(s => s.Key == SettingKey, ct);
        if (row is null)
        {
            row = new AppSetting { Id = Guid.NewGuid(), Key = SettingKey };
            _db.Settings.Add(row);
        }
        row.Value = JsonSerializer.Serialize(settings, Json);
    }

    /// <summary>The largest photo or logo upload in bytes.</summary>
    public async Task<long> MaxUploadBytesAsync(CancellationToken ct) => (await ReadAsync(ct)).MaxUploadMb * 1024L * 1024L;

    /// <summary>"The file is too large (at most 15 MB)." for upload errors.</summary>
    public static string TooLarge(string what, long maxBytes) => $"The {what} is too large (at most {maxBytes / (1024 * 1024)} MB).";

    public async Task<BrandingDto> BrandingAsync(CancellationToken ct)
    {
        var s = await ReadAsync(ct);
        return new BrandingDto
        {
            HasLogo = s.Logo is not null,
            HasDarkLogo = s.DarkLogo is not null,
            LogoVersion = s.Logo is null && s.DarkLogo is null ? null : Version(s),
            MaxUploadMb = s.MaxUploadMb
        };
    }

    private static string Version(GeneralSettings s) =>
        ((s.Logo?.UploadedAt.Ticks ?? 0) ^ (s.DarkLogo?.UploadedAt.Ticks ?? 0)).ToString("x", System.Globalization.CultureInfo.InvariantCulture);

    public async Task<GeneralSettingsDto> GetAsync(CancellationToken ct)
    {
        await AdminAsync(ct);
        return await ToDtoAsync(ct);
    }

    private async Task<GeneralSettingsDto> ToDtoAsync(CancellationToken ct)
    {
        var s = await ReadAsync(ct);
        return new GeneralSettingsDto
        {
            MaxUploadMb = s.MaxUploadMb,
            MaxUploadCeilingMb = CeilingMb,
            Logo = Info(s.Logo),
            DarkLogo = Info(s.DarkLogo),
            Notifications = NotificationSettingsService.ToDto(await _notifications.GetAsync(ct))
        };
    }

    private static LogoInfoDto? Info(LogoFile? f) => f is null ? null : new LogoInfoDto
    {
        ContentType = f.ContentType,
        Size = f.Size,
        UploadedAt = f.UploadedAt,
        HasReportImage = f.ContentType != "image/svg+xml" || f.RasterKey is not null
    };

    public async Task<GeneralSettingsDto> SaveAsync(GeneralSettingsInput input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var v = new Validator();
        v.Require(input.MaxUploadMb >= 1 && input.MaxUploadMb <= CeilingMb, "maxUploadMb", $"Choose between 1 and {CeilingMb} MB.");
        v.ThrowIfInvalid();
        var s = await ReadAsync(ct);
        var before = s.MaxUploadMb;
        s.MaxUploadMb = input.MaxUploadMb;
        await WriteAsync(s, ct);
        _audit.Record("Settings", null, "General", $"Largest upload set to {s.MaxUploadMb} MB.",
            before == s.MaxUploadMb ? Array.Empty<AuditChange>() : new[] { new AuditChange("Largest upload (MB)", before.ToString(System.Globalization.CultureInfo.InvariantCulture), s.MaxUploadMb.ToString(System.Globalization.CultureInfo.InvariantCulture)) });
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(ct);
    }

    public async Task<GeneralSettingsDto> SaveNotificationsAsync(NotificationAdminSettingsDto input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var saved = await _notifications.SetAsync(input, ct);
        _audit.Record("Settings", null, "Notifications",
            $"System notifications: failed results to site QC managers {(saved.FailedToSiteManagers ? "on" : "off")} + {saved.FailedExtraUserIds.Count} more; overdue CAPAs to site QC managers {(saved.OverdueToSiteManagers ? "on" : "off")} + {saved.OverdueExtraUserIds.Count} more.",
            Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(ct);
    }

    private static bool IsDark(string? variant) => string.Equals(variant, "dark", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Stores a logo. <paramref name="raster"/> is the PNG copy of an SVG logo that the admin's
    /// browser draws for the PDF report; it is ignored for PNG and JPEG logos.
    /// </summary>
    public async Task<GeneralSettingsDto> UploadLogoAsync(string? variant, UploadedFile file, UploadedFile? raster, CancellationToken ct)
    {
        await AdminAsync(ct);
        var s = await ReadAsync(ct);
        var max = s.MaxUploadMb * 1024L * 1024L;
        var v = new Validator();
        v.Require(file.Length > 0, "file", "Choose a logo file.");
        v.Require(file.Length <= max, "file", TooLarge("logo", max));
        v.ThrowIfInvalid();

        var bytes = await ReadAllAsync(file.Content, max, ct);
        string contentType;
        byte[] stored;
        if (IsPng(bytes))
        {
            contentType = "image/png";
            stored = bytes;
        }
        else if (IsJpeg(bytes))
        {
            contentType = "image/jpeg";
            stored = bytes;
        }
        else if (SvgSanitizer.LooksLikeSvg(bytes.AsSpan(0, Math.Min(bytes.Length, 1024))))
        {
            contentType = "image/svg+xml";
            using var stream = new MemoryStream(bytes, writable: false);
            stored = SvgSanitizer.Sanitize(stream) ?? throw new InputValidationException("file", "The SVG file could not be read. Save it again as plain SVG, or upload a PNG.");
        }
        else
        {
            throw new InputValidationException("file", "Upload the logo as PNG, JPEG or SVG.");
        }

        byte[]? rasterBytes = null;
        if (contentType == "image/svg+xml" && raster is not null && raster.Length > 0)
        {
            v.Require(raster.Length <= MaxRasterBytes, "raster", "The report copy of the logo is too large.");
            v.ThrowIfInvalid();
            rasterBytes = await ReadAllAsync(raster.Content, MaxRasterBytes, ct);
            if (!IsPng(rasterBytes))
            {
                throw new InputValidationException("raster", "The report copy of the logo must be a PNG.");
            }
        }

        var dark = IsDark(variant);
        var old = dark ? s.DarkLogo : s.Logo;
        var extension = contentType == "image/png" ? "png" : contentType == "image/jpeg" ? "jpg" : "svg";
        var key = await _files.SaveAsync("branding", (dark ? "logo-dark." : "logo.") + extension, contentType, new MemoryStream(stored), ct);
        string? rasterKey = null;
        if (rasterBytes is not null)
        {
            rasterKey = await _files.SaveAsync("branding", dark ? "logo-dark-report.png" : "logo-report.png", "image/png", new MemoryStream(rasterBytes), ct);
        }
        var logo = new LogoFile { Key = key, ContentType = contentType, Size = stored.Length, UploadedAt = _clock.UtcNow, RasterKey = rasterKey };
        if (dark)
        {
            s.DarkLogo = logo;
        }
        else
        {
            s.Logo = logo;
        }
        await WriteAsync(s, ct);
        _audit.Record("Settings", null, "Logo", $"{(dark ? "Dark-mode logo" : "Logo")} uploaded ({extension.ToUpperInvariant()}, {stored.Length / 1024.0:0.#} KB).", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        await DeleteQuietlyAsync(old, ct);
        return await ToDtoAsync(ct);
    }

    public async Task<GeneralSettingsDto> DeleteLogoAsync(string? variant, CancellationToken ct)
    {
        await AdminAsync(ct);
        var s = await ReadAsync(ct);
        var dark = IsDark(variant);
        var old = dark ? s.DarkLogo : s.Logo;
        if (old is null)
        {
            return await ToDtoAsync(ct);
        }
        if (dark)
        {
            s.DarkLogo = null;
        }
        else
        {
            s.Logo = null;
        }
        await WriteAsync(s, ct);
        _audit.Record("Settings", null, "Logo", dark ? "Dark-mode logo removed." : "Logo removed.", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        await DeleteQuietlyAsync(old, ct);
        return await ToDtoAsync(ct);
    }

    /// <summary>The logo for the app (the dark one falls back to the light one), or null when none is set.</summary>
    public async Task<(Stream Content, string ContentType)?> OpenLogoAsync(string? variant, CancellationToken ct)
    {
        var s = await ReadAsync(ct);
        var logo = IsDark(variant) ? s.DarkLogo ?? s.Logo : s.Logo;
        if (logo is null)
        {
            return null;
        }
        try
        {
            return (await _files.OpenAsync(logo.Key, ct), logo.ContentType);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return null;
        }
    }

    /// <summary>The light logo as PNG or JPEG bytes for the PDF report (an SVG logo uses its PNG copy), or null.</summary>
    public async Task<byte[]?> ReportLogoAsync(CancellationToken ct)
    {
        var s = await ReadAsync(ct);
        var key = s.Logo is null ? null : s.Logo.ContentType == "image/svg+xml" ? s.Logo.RasterKey : s.Logo.Key;
        if (key is null)
        {
            return null;
        }
        try
        {
            await using var stream = await _files.OpenAsync(key, ct);
            using var buffer = new MemoryStream();
            await stream.CopyToAsync(buffer, ct);
            return buffer.ToArray();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return null;
        }
    }

    private async Task DeleteQuietlyAsync(LogoFile? old, CancellationToken ct)
    {
        if (old is null)
        {
            return;
        }
        foreach (var key in new[] { old.Key, old.RasterKey })
        {
            if (key is null)
            {
                continue;
            }
            try
            {
                await _files.DeleteAsync(key, ct);
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                // A stray file is harmless.
            }
        }
    }

    private static async Task<byte[]> ReadAllAsync(Stream content, long max, CancellationToken ct)
    {
        if (content.CanSeek)
        {
            content.Position = 0;
        }
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await content.ReadAsync(chunk, ct)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length > max)
            {
                throw new InputValidationException("file", TooLarge("file", max));
            }
        }
        return buffer.ToArray();
    }

    internal static bool IsPng(byte[] b) => b.Length >= 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47 && b[4] == 0x0D && b[5] == 0x0A && b[6] == 0x1A && b[7] == 0x0A;

    internal static bool IsJpeg(byte[] b) => b.Length >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF;
}
