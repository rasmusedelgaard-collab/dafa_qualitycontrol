using Dafa.Quality.Api.Hosting;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.MasterData;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Settings;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

// Release 4, batch B: branding and general settings, notification preferences, item master and
// master data sync. The services check who may do what (admins for everything under api/admin).

/// <summary>The logo and the upload limit; anonymous, so the sign-in page can show the logo too.</summary>
[Route("api/branding")]
public class BrandingController : ApiControllerBase
{
    /// <summary>Sandbox for a served SVG: no scripts, no external loads, no navigation.</summary>
    public const string SvgPolicy = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

    private readonly GeneralSettingsService _service;

    public BrandingController(GeneralSettingsService service)
    {
        _service = service;
    }

    [HttpGet]
    [AllowAnonymous]
    public Task<BrandingDto> Get(CancellationToken ct) => _service.BrandingAsync(ct);

    /// <summary>The logo file; <c>theme=dark</c> gives the dark-mode logo (or the normal one when there is none).</summary>
    [HttpGet("logo")]
    [AllowAnonymous]
    public async Task<IActionResult> Logo([FromQuery] string? theme, CancellationToken ct)
    {
        var logo = await _service.OpenLogoAsync(theme, ct);
        if (logo is null)
        {
            return NotFound();
        }
        var (content, contentType) = logo.Value;
        if (contentType == "image/svg+xml")
        {
            Response.Headers["Content-Security-Policy"] = SvgPolicy;
        }
        // The address carries the version (?v=): a versioned address never changes, so the browser may
        // keep it for a year; without a version, for a day.
        Response.Headers["Cache-Control"] = PerformanceSupport.LogoCacheControl(Request.Query.ContainsKey("v"));
        return File(content, contentType);
    }
}

/// <summary>My settings › Notifications: the signed-in user's own choice per notification type.</summary>
[Route("api/me/notifications")]
public class MyNotificationsController : ApiControllerBase
{
    private readonly MeService _me;
    private readonly NotificationSettingsService _settings;

    public MyNotificationsController(MeService me, NotificationSettingsService settings)
    {
        _me = me;
        _settings = settings;
    }

    [HttpGet]
    public Task<List<NotificationPreferenceDto>> Get(CancellationToken ct) => _me.NotificationPreferencesAsync(_settings, ct);

    [HttpPut]
    public Task<List<NotificationPreferenceDto>> Put([FromBody] NotificationPreferencesInput input, CancellationToken ct) =>
        _me.SetNotificationPreferencesAsync(_settings, input, ct);
}

/// <summary>Settings › General: upload limit, logo, system notifications (admins).</summary>
[Route("api/admin/settings")]
public class GeneralSettingsController : ApiControllerBase
{
    private const long LogoRequestLimit = (GeneralSettingsService.CeilingMb + 4) * 1024L * 1024L;

    private readonly GeneralSettingsService _service;

    public GeneralSettingsController(GeneralSettingsService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<GeneralSettingsDto> Get(CancellationToken ct) => _service.GetAsync(ct);

    [HttpPut("general")]
    public Task<GeneralSettingsDto> Save([FromBody] GeneralSettingsInput input, CancellationToken ct) => _service.SaveAsync(input, ct);

    [HttpPut("notifications")]
    public Task<GeneralSettingsDto> SaveNotifications([FromBody] NotificationAdminSettingsDto input, CancellationToken ct) => _service.SaveNotificationsAsync(input, ct);

    /// <summary>Uploads the logo (<c>variant=dark</c> for the dark-mode logo); <c>raster</c> is the PNG copy of an SVG for the PDF report.</summary>
    [HttpPost("logo")]
    [RequestSizeLimit(LogoRequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = LogoRequestLimit)]
    public Task<GeneralSettingsDto> UploadLogo([FromQuery] string? variant, IFormFile? file, IFormFile? raster, CancellationToken ct)
    {
        if (file is null)
        {
            throw new InputValidationException("file", "Choose a logo file.");
        }
        return _service.UploadLogoAsync(variant, new UploadedFile(file.OpenReadStream(), file.ContentType, file.Length),
            raster is null ? null : new UploadedFile(raster.OpenReadStream(), raster.ContentType, raster.Length), ct);
    }

    [HttpDelete("logo")]
    public Task<GeneralSettingsDto> DeleteLogo([FromQuery] string? variant, CancellationToken ct) => _service.DeleteLogoAsync(variant, ct);
}

/// <summary>Settings › Data sync and Settings › Power BI (admins).</summary>
[Route("api/admin/master-data")]
public class MasterDataController : ApiControllerBase
{
    private readonly MasterDataService _service;

    public MasterDataController(MasterDataService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<MasterDataSyncDto> Get(CancellationToken ct) => _service.GetAsync(ct);

    [HttpPut("sync")]
    public Task<MasterDataSyncDto> SaveSync([FromBody] MasterDataSyncInput input, CancellationToken ct) => _service.SaveSyncAsync(input, ct);

    [HttpPut("power-bi")]
    public Task<MasterDataSyncDto> SavePowerBi([FromBody] PowerBiSettingsInput input, CancellationToken ct) => _service.SavePowerBiAsync(input, ct);

    /// <summary>Tests a source: <c>sql</c> or <c>power-bi</c>.</summary>
    [HttpPost("test/{source}")]
    public Task<ConnectionTestDto> Test(string source, CancellationToken ct)
    {
        var kind = source.ToLowerInvariant() switch
        {
            "sql" => SyncSourceKind.Sql,
            "power-bi" or "powerbi" => SyncSourceKind.PowerBi,
            _ => throw new NotFoundException("Unknown source.")
        };
        return _service.TestAsync(kind, ct);
    }

    /// <summary>Syncs now: one entity (<c>?entity=Items</c>) or every entity with a source.</summary>
    [HttpPost("sync-now")]
    public Task<MasterDataSyncDto> SyncNow([FromQuery] string? entity, CancellationToken ct) => _service.SyncNowAsync(entity, ct);
}

/// <summary>Settings › Items (admins).</summary>
[Route("api/admin/items")]
public class ItemsController : ApiControllerBase
{
    private readonly ItemService _service;

    public ItemsController(ItemService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<ItemDto>> List([FromQuery] ItemQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpPost]
    public Task<ItemDto> Create([FromBody] ItemInput input, CancellationToken ct) => _service.SaveAsync(null, input, ct);

    [HttpPut("{id:guid}")]
    public Task<ItemDto> Update(Guid id, [FromBody] ItemInput input, CancellationToken ct) => _service.SaveAsync(id, input, ct);
}

/// <summary>Round 3, batch B: the customer list (read only) for Settings › Customers and the customer pickers.</summary>
[Route("api/customers")]
public class CustomersController : ApiControllerBase
{
    private readonly CustomerService _service;

    public CustomersController(CustomerService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<CustomerDto>> List([FromQuery] CustomerQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    /// <summary>Active customers of a site (or of every site the user sees) for a searchable picker.</summary>
    [HttpGet("lookup")]
    public Task<List<CustomerRefDto>> Lookup([FromQuery] Guid? siteId, CancellationToken ct) => _service.LookupAsync(siteId, ct);
}
