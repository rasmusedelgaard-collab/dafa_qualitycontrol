using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Complaints;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.SelfInspections;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;

namespace Dafa.Quality.Api.Controllers;

// Release 4, batch H: customer complaints, supplier self-inspection and the defect photo gallery.

[Route("api/complaints")]
public class ComplaintsController : ApiControllerBase
{
    private const long PhotoLimit = InspectionMediaService.MaxPhotoBytes + 1024 * 1024;

    private readonly ComplaintService _service;

    public ComplaintsController(ComplaintService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<ComplaintListItemDto>> List([FromQuery] ComplaintQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] ComplaintQuery query, CancellationToken ct)
    {
        var csv = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", $"complaints-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpGet("{id:guid}")]
    public Task<ComplaintDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<ComplaintDto> Create([FromBody] ComplaintInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPut("{id:guid}")]
    public Task<ComplaintDto> Update(Guid id, [FromBody] ComplaintInput input, CancellationToken ct) => _service.UpdateAsync(id, input, ct);

    [HttpPost("{id:guid}/start")]
    public Task<ComplaintDto> Start(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.StartAsync(id, input, ct);

    [HttpPost("{id:guid}/respond")]
    public Task<ComplaintDto> Respond(Guid id, [FromBody] ComplaintRespondInput input, CancellationToken ct) => _service.RespondAsync(id, input, ct);

    [HttpPost("{id:guid}/close")]
    public Task<ComplaintDto> Close(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.CloseAsync(id, input, ct);

    [HttpPost("{id:guid}/reopen")]
    public Task<ComplaintDto> Reopen(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.ReopenAsync(id, input, ct);

    [HttpPost("{id:guid}/links")]
    public Task<ComplaintDto> Link(Guid id, [FromBody] ComplaintLinkInput input, CancellationToken ct) => _service.LinkAsync(id, input, ct);

    /// <summary>Removes a link; <paramref name="kind"/> is inspection, ncr or capa (the target id is needed for inspections).</summary>
    [HttpDelete("{id:guid}/links/{kind}")]
    public Task<ComplaintDto> Unlink(Guid id, string kind, [FromQuery] Guid? targetId, CancellationToken ct) => _service.UnlinkAsync(id, kind, targetId, ct);

    [HttpPost("{id:guid}/capa")]
    public Task<ComplaintDto> RaiseCapa(Guid id, CancellationToken ct) => _service.RaiseCapaAsync(id, ct);

    [HttpPost("{id:guid}/ncr")]
    public Task<ComplaintDto> RaiseNcr(Guid id, [FromBody] ComplaintNcrInput input, CancellationToken ct) => _service.RaiseNcrAsync(id, input, ct);

    /// <summary>Round 3, batch B: attach one file (photo, PDF, Office document, e-mail or text) with an optional caption.</summary>
    [HttpPost("{id:guid}/attachments")]
    [RequestSizeLimit(PhotoLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = PhotoLimit)]
    public Task<ComplaintDto> AddAttachment(Guid id, IFormFile? file, [FromForm] string? caption, CancellationToken ct)
    {
        if (file is null)
        {
            throw new InputValidationException("file", "Choose a file.");
        }
        return _service.AddAttachmentAsync(id, new UploadedFile(file.OpenReadStream(), file.ContentType, file.Length), file.FileName, caption, ct);
    }

    [HttpDelete("{id:guid}/attachments/{attachmentId:guid}")]
    public Task<ComplaintDto> DeleteAttachment(Guid id, Guid attachmentId, CancellationToken ct) => _service.DeleteAttachmentAsync(id, attachmentId, ct);

    /// <summary>
    /// An attached file with its stored type: images and PDFs inline (for the preview) unless
    /// download=true; every other type as an attachment. Private cache only.
    /// </summary>
    [HttpGet("{id:guid}/attachments/{attachmentId:guid}")]
    public async Task<IActionResult> Attachment(Guid id, Guid attachmentId, [FromQuery] bool download, CancellationToken ct)
    {
        var file = await _service.OpenAttachmentAsync(id, attachmentId, ct);
        var disposition = new ContentDispositionHeaderValue(file.Inline && !download ? "inline" : "attachment");
        disposition.SetHttpFileName(file.FileName);
        Response.Headers[HeaderNames.ContentDisposition] = disposition.ToString();
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(file.Content, file.ContentType);
    }
}

[Route("api/self-inspections")]
public class SelfInspectionsController : ApiControllerBase
{
    private readonly SelfInspectionService _service;

    public SelfInspectionsController(SelfInspectionService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<SelfInspectionListItemDto>> List([FromQuery] SelfInspectionQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] SelfInspectionQuery query, CancellationToken ct)
    {
        var csv = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", $"self-inspections-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpGet("{id:guid}")]
    public Task<SelfInspectionDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<SelfInspectionDto> Create([FromBody] CreateSelfInspectionInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPost("{id:guid}/review")]
    public Task<SelfInspectionDto> Review(Guid id, [FromBody] SelfInspectionReviewInput input, CancellationToken ct) => _service.ReviewAsync(id, input, ct);

    [HttpPost("{id:guid}/cancel")]
    public Task<SelfInspectionDto> Cancel(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.CancelAsync(id, input, ct);

    [HttpGet("{id:guid}/photos/{photoId:guid}")]
    public async Task<IActionResult> Photo(Guid id, Guid photoId, CancellationToken ct)
    {
        var (content, type) = await _service.OpenPhotoAsync(id, photoId, ct);
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(content, type);
    }
}

[Route("api/admin/self-inspection-settings")]
public class SelfInspectionSettingsController : ApiControllerBase
{
    private readonly SelfInspectionService _service;

    public SelfInspectionSettingsController(SelfInspectionService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<SelfInspectionSettingsDto> Get(CancellationToken ct) => _service.GetSettingsAsync(ct);

    [HttpPut]
    public Task<SelfInspectionSettingsDto> Save([FromBody] SelfInspectionSettingsDto input, CancellationToken ct) => _service.SaveSettingsAsync(input, ct);
}

/// <summary>The supplier's side of self-inspection: only the supplier's own self-inspections.</summary>
[Route("api/supplier/self-inspections")]
public class SupplierSelfInspectionsController : ApiControllerBase
{
    private const long PhotoLimit = InspectionMediaService.MaxPhotoBytes + 1024 * 1024;

    private readonly SelfInspectionService _service;

    public SupplierSelfInspectionsController(SelfInspectionService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<SelfInspectionListItemDto>> List([FromQuery] SelfInspectionQuery query, CancellationToken ct) => _service.SupplierListAsync(query, ct);

    [HttpGet("{id:guid}")]
    public Task<SelfInspectionDto> Get(Guid id, CancellationToken ct) => _service.SupplierGetAsync(id, ct);

    [HttpPut("{id:guid}/answers/{itemId}")]
    public Task<SelfInspectionDto> Answer(Guid id, string itemId, [FromBody] AnswerInput input, CancellationToken ct) => _service.AnswerAsync(id, itemId, input, ct);

    [HttpPost("{id:guid}/photos")]
    [RequestSizeLimit(PhotoLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = PhotoLimit)]
    public Task<SelfInspectionDto> AddPhoto(Guid id, IFormFile? file, [FromForm] string? itemId, CancellationToken ct)
    {
        if (file is null)
        {
            throw new InputValidationException("file", "Choose a photo.");
        }
        return _service.AddPhotoAsync(id, itemId, new UploadedFile(file.OpenReadStream(), file.ContentType, file.Length), ct);
    }

    [HttpDelete("{id:guid}/photos/{photoId:guid}")]
    public Task<SelfInspectionDto> DeletePhoto(Guid id, Guid photoId, CancellationToken ct) => _service.DeletePhotoAsync(id, photoId, ct);

    [HttpGet("{id:guid}/photos/{photoId:guid}")]
    public async Task<IActionResult> Photo(Guid id, Guid photoId, CancellationToken ct)
    {
        var (content, type) = await _service.OpenPhotoAsync(id, photoId, ct);
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(content, type);
    }

    [HttpPost("{id:guid}/submit")]
    public Task<SelfInspectionDto> Submit(Guid id, [FromBody] SelfInspectionSubmitInput input, CancellationToken ct) => _service.SubmitAsync(id, input, ct);
}

[Route("api/gallery")]
public class GalleryController : ApiControllerBase
{
    private readonly PhotoGalleryService _service;

    public GalleryController(PhotoGalleryService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<GalleryPhotoDto>> List([FromQuery] GalleryQuery query, CancellationToken ct) => _service.ListAsync(query, ct);
}

[Route("api/supplier/gallery")]
public class SupplierGalleryController : ApiControllerBase
{
    private readonly PhotoGalleryService _service;

    public SupplierGalleryController(PhotoGalleryService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<GalleryPhotoDto>> List([FromQuery] GalleryQuery query, CancellationToken ct) => _service.SupplierListAsync(query, ct);
}
