using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Reports;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

[Route("api/inspections")]
public class InspectionsController : ApiControllerBase
{
    private readonly InspectionService _service;
    private readonly InspectionMediaService _media;
    private readonly DefectService _defects;
    private readonly InspectionReportService _reports;

    public InspectionsController(InspectionService service, InspectionMediaService media, DefectService defects, InspectionReportService reports)
    {
        _service = service;
        _media = media;
        _defects = defects;
        _reports = reports;
    }

    // ----- PDF report (T12) -----

    /// <summary>The inspection report as PDF; <paramref name="lang"/> is en, da, pl or it (default: the user's language).</summary>
    [HttpGet("{id:guid}/report")]
    public async Task<IActionResult> Report(Guid id, [FromQuery] string? lang, CancellationToken ct)
    {
        var (pdf, fileName) = await _reports.BuildAsync(id, lang, ct);
        Response.Headers.CacheControl = "private, no-store";
        return File(pdf, "application/pdf", fileName);
    }

    // ----- Defects (T10) -----

    [HttpPost("{id:guid}/defects")]
    public Task<InspectionDto> AddDefect(Guid id, [FromBody] DefectInput input, CancellationToken ct) => _defects.CreateAsync(id, input, ct);

    [HttpPut("{id:guid}/defects/{defectId:guid}")]
    public Task<InspectionDto> UpdateDefect(Guid id, Guid defectId, [FromBody] DefectInput input, CancellationToken ct) => _defects.UpdateAsync(id, defectId, input, ct);

    [HttpDelete("{id:guid}/defects/{defectId:guid}")]
    public Task<InspectionDto> DeleteDefect(Guid id, Guid defectId, CancellationToken ct) => _defects.DeleteAsync(id, defectId, ct);

    [HttpGet]
    public Task<Paged<InspectionSummaryDto>> List([FromQuery] InspectionQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] InspectionQuery query, CancellationToken ct)
    {
        var csv = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", $"inspections-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpGet("{id:guid}")]
    public Task<InspectionDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<InspectionDto> Create([FromBody] CreateInspectionInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPut("{id:guid}")]
    public Task<InspectionDto> Update(Guid id, [FromBody] InspectionUpdateInput input, CancellationToken ct) => _service.UpdateAsync(id, input, ct);

    [HttpPut("{id:guid}/answers/{itemId}")]
    public Task<InspectionDto> Answer(Guid id, string itemId, [FromBody] AnswerInput input, CancellationToken ct) => _service.AnswerAsync(id, itemId, input, ct);

    [HttpPost("{id:guid}/submit")]
    public Task<InspectionDto> Submit(Guid id, [FromBody] VersionInput input, CancellationToken ct) => _service.SubmitAsync(id, input, ct);

    [HttpPost("{id:guid}/approve")]
    public Task<InspectionDto> Approve(Guid id, [FromBody] ApproveInput input, CancellationToken ct) => _service.ApproveAsync(id, input, ct);

    [HttpPost("{id:guid}/return")]
    public Task<InspectionDto> Return(Guid id, [FromBody] ReturnInput input, CancellationToken ct) => _service.ReturnAsync(id, input, ct);

    /// <summary>Inspect the same lot again after rework or sorting (Release 4, P01).</summary>
    [HttpPost("{id:guid}/reinspect")]
    public Task<InspectionDto> Reinspect(Guid id, [FromBody] ReinspectInput input, CancellationToken ct) => _service.ReinspectAsync(id, input, ct);

    /// <summary>Share the approved result with the supplier (or take it back).</summary>
    [HttpPost("{id:guid}/share")]
    public Task<InspectionDto> Share(Guid id, [FromBody] ShareInspectionInput input, CancellationToken ct) => _service.ShareAsync(id, input, ct);

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        await _service.DeleteAsync(id, ct);
        return NoContent();
    }

    // ----- Photos and signatures (T09) -----

    [HttpPost("{id:guid}/photos")]
    [RequestSizeLimit(InspectionMediaService.MaxPhotoBytes + 1024 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = InspectionMediaService.MaxPhotoBytes + 1024 * 1024)]
    public Task<InspectionDto> AddPhoto(Guid id, IFormFile? file, [FromForm] PhotoUploadInput input, CancellationToken ct)
    {
        if (file is null)
        {
            throw new InputValidationException("file", "Choose a photo.");
        }
        return _media.AddPhotoAsync(id, input, new UploadedFile(file.OpenReadStream(), file.ContentType, file.Length), ct);
    }

    [HttpPut("{id:guid}/photos/{photoId:guid}/annotation")]
    [RequestSizeLimit(InspectionMediaService.MaxPhotoBytes + 1024 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = InspectionMediaService.MaxPhotoBytes + 1024 * 1024)]
    public Task<InspectionDto> Annotate(Guid id, Guid photoId, IFormFile? file, [FromForm] string? annotationsJson, CancellationToken ct) =>
        _media.AnnotatePhotoAsync(id, photoId, annotationsJson, file is null ? null : new UploadedFile(file.OpenReadStream(), file.ContentType, file.Length), ct);

    [HttpDelete("{id:guid}/photos/{photoId:guid}")]
    public Task<InspectionDto> DeletePhoto(Guid id, Guid photoId, CancellationToken ct) => _media.DeletePhotoAsync(id, photoId, ct);

    [HttpGet("{id:guid}/photos/{photoId:guid}")]
    public async Task<IActionResult> Photo(Guid id, Guid photoId, [FromQuery] bool annotated, CancellationToken ct)
    {
        var (content, type) = await _media.OpenPhotoAsync(id, photoId, annotated, ct);
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(content, type);
    }

    [HttpPost("{id:guid}/signatures")]
    public Task<InspectionDto> AddSignature(Guid id, [FromBody] SignatureInput input, CancellationToken ct) => _media.AddSignatureAsync(id, input, ct);

    [HttpDelete("{id:guid}/signatures/{signatureId:guid}")]
    public Task<InspectionDto> DeleteSignature(Guid id, Guid signatureId, CancellationToken ct) => _media.DeleteSignatureAsync(id, signatureId, ct);

    [HttpGet("{id:guid}/signatures/{signatureId:guid}")]
    public async Task<IActionResult> Signature(Guid id, Guid signatureId, CancellationToken ct)
    {
        var content = await _media.OpenSignatureAsync(id, signatureId, ct);
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(content, "image/png");
    }
}

[Route("api/defects")]
public class DefectsController : ApiControllerBase
{
    private readonly DefectService _defects;

    public DefectsController(DefectService defects)
    {
        _defects = defects;
    }

    [HttpGet]
    public Task<DefectPageDto> List([FromQuery] DefectQuery query, CancellationToken ct) => _defects.ListAsync(query, ct);
}
