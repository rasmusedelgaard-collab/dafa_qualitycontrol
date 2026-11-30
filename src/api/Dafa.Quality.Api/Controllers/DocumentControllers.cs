using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Documents;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;

namespace Dafa.Quality.Api.Controllers;

/// <summary>Instruction documents with version control (Release 4, D1).</summary>
[Route("api/documents")]
public class DocumentsController : ApiControllerBase
{
    private readonly DocumentService _service;

    public DocumentsController(DocumentService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<DocumentListItemDto>> List([FromQuery] DocumentQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpGet("summary")]
    public Task<DocumentSummaryDto> Summary(CancellationToken ct) => _service.SummaryAsync(ct);

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] DocumentQuery query, CancellationToken ct)
    {
        var csv = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", $"documents-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    /// <summary>Documents on a product type, inspection type or item (an item also lists what it inherits).</summary>
    [HttpGet("linked")]
    public Task<List<LinkedDocumentDto>> Linked([FromQuery] string target, [FromQuery] Guid targetId, CancellationToken ct) => _service.LinkedAsync(target, targetId, ct);

    [HttpGet("{id:guid}")]
    public Task<DocumentDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<DocumentDto> Create([FromBody] CreateDocumentInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPut("{id:guid}")]
    public Task<DocumentDto> Update(Guid id, [FromBody] UpdateDocumentInput input, CancellationToken ct) => _service.UpdateAsync(id, input, ct);

    [HttpPost("{id:guid}/retire")]
    public Task<DocumentDto> Retire(Guid id, [FromBody] DocumentRetireInput input, CancellationToken ct) => _service.RetireAsync(id, input, ct);

    [HttpPost("{id:guid}/reviewed")]
    public Task<DocumentDto> Reviewed(Guid id, [FromBody] DocumentCommentInput input, CancellationToken ct) => _service.RecordReviewAsync(id, input, ct);

    [HttpPost("{id:guid}/links")]
    public Task<DocumentDto> Link(Guid id, [FromBody] DocumentLinkInput input, CancellationToken ct) => _service.LinkAsync(id, input, ct);

    [HttpDelete("{id:guid}/links/{linkId:guid}")]
    public Task<DocumentDto> Unlink(Guid id, Guid linkId, CancellationToken ct) => _service.UnlinkAsync(id, linkId, ct);

    [HttpPost("{id:guid}/read")]
    public async Task<IActionResult> Read(Guid id, [FromBody] DocumentReadInput input, CancellationToken ct) =>
        Ok(new { readAt = await _service.ReadAsync(id, input, ct) });

    [HttpPost("{id:guid}/remind")]
    public Task<DocumentDto> Remind(Guid id, CancellationToken ct) => _service.RemindAsync(id, ct);

    [HttpGet("{id:guid}/readers/export")]
    public async Task<IActionResult> ExportReaders(Guid id, CancellationToken ct)
    {
        var csv = await _service.ExportReadersAsync(id, ct);
        return File(csv, "text/csv; charset=utf-8", $"document-readers-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpPost("{id:guid}/revisions")]
    public Task<DocumentDto> NewRevision(Guid id, [FromBody] RevisionInput input, CancellationToken ct) => _service.NewRevisionAsync(id, input, ct);

    [HttpPut("{id:guid}/revisions/{revisionId:guid}")]
    public Task<DocumentDto> UpdateRevision(Guid id, Guid revisionId, [FromBody] RevisionInput input, CancellationToken ct) => _service.UpdateRevisionAsync(id, revisionId, input, ct);

    [HttpDelete("{id:guid}/revisions/{revisionId:guid}")]
    public async Task<IActionResult> DeleteDraft(Guid id, Guid revisionId, CancellationToken ct)
    {
        var dto = await _service.DeleteDraftAsync(id, revisionId, ct);
        return dto is null ? NoContent() : Ok(dto);
    }

    [HttpPost("{id:guid}/revisions/{revisionId:guid}/files")]
    [RequestSizeLimit(InspectionMediaService.MaxPhotoBytes + 1024 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = InspectionMediaService.MaxPhotoBytes + 1024 * 1024)]
    public Task<DocumentDto> Upload(Guid id, Guid revisionId, IFormFile? file, [FromForm] string? language, CancellationToken ct)
    {
        if (file is null)
        {
            throw new InputValidationException("file", "Choose a file.");
        }
        return _service.UploadFileAsync(id, revisionId, language, new UploadedFile(file.OpenReadStream(), file.ContentType, file.Length), ct);
    }

    [HttpDelete("{id:guid}/revisions/{revisionId:guid}/files/{fileId:guid}")]
    public Task<DocumentDto> DeleteFile(Guid id, Guid revisionId, Guid fileId, CancellationToken ct) => _service.DeleteFileAsync(id, revisionId, fileId, ct);

    [HttpPost("{id:guid}/revisions/{revisionId:guid}/submit")]
    public Task<DocumentDto> Submit(Guid id, Guid revisionId, CancellationToken ct) => _service.SubmitAsync(id, revisionId, ct);

    [HttpPost("{id:guid}/revisions/{revisionId:guid}/approve")]
    public Task<DocumentDto> Approve(Guid id, Guid revisionId, [FromBody] DocumentCommentInput input, CancellationToken ct) => _service.ApproveAsync(id, revisionId, input, ct);

    [HttpPost("{id:guid}/revisions/{revisionId:guid}/return")]
    public Task<DocumentDto> Return(Guid id, Guid revisionId, [FromBody] DocumentCommentInput input, CancellationToken ct) => _service.ReturnAsync(id, revisionId, input, ct);

    /// <summary>The file of a revision (language falls back to English). PDFs and images inline unless download=true; Office files always as attachment.</summary>
    [HttpGet("{id:guid}/revisions/{revisionId:guid}/file")]
    public async Task<IActionResult> Download(Guid id, Guid revisionId, [FromQuery] string? lang, [FromQuery] bool download, CancellationToken ct) =>
        DocumentFileResult.Send(this, await _service.OpenAsync(id, revisionId, lang, ct), download);
}

/// <summary>Documents DAFA shares with suppliers (Release 4, D1).</summary>
[Route("api/supplier/documents")]
public class SupplierDocumentsController : ApiControllerBase
{
    private readonly DocumentService _service;

    public SupplierDocumentsController(DocumentService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<List<SupplierDocumentDto>> List(CancellationToken ct) => _service.SupplierListAsync(ct);

    [HttpGet("{id:guid}/file")]
    public async Task<IActionResult> Download(Guid id, [FromQuery] string? lang, [FromQuery] bool download, CancellationToken ct) =>
        DocumentFileResult.Send(this, await _service.SupplierOpenAsync(id, lang, ct), download);
}

/// <summary>
/// How a document file is sent: always with the sniffed type (never an executable or HTML type),
/// inline only for PDFs and images, as an attachment for Office files, and never cached publicly.
/// </summary>
public static class DocumentFileResult
{
    public static IActionResult Send(ControllerBase controller, DocumentService.OpenedFile file, bool download)
    {
        var inline = file.Type.Inline && !download;
        var disposition = new ContentDispositionHeaderValue(inline ? "inline" : "attachment");
        disposition.SetHttpFileName(file.FileName);
        controller.Response.Headers[HeaderNames.ContentDisposition] = disposition.ToString();
        controller.Response.Headers.CacheControl = "private, no-store";
        return new FileStreamResult(file.Content, file.Type.ContentType);
    }
}
