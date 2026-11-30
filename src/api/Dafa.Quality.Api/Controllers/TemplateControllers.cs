using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

/// <summary>Checklist templates. Reading is for every internal user; changes are admin only.</summary>
[Route("api/templates")]
public class TemplatesController : ApiControllerBase
{
    private readonly TemplateService _service;

    public TemplatesController(TemplateService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<List<TemplateSummaryDto>> List(CancellationToken ct) => _service.ListAsync(ct);

    /// <summary>Published checklists for an inspection type and product type (product-specific first).</summary>
    [HttpGet("match")]
    public Task<List<TemplateSummaryDto>> Match([FromQuery] Guid inspectionTypeId, [FromQuery] string? productTypeCode, CancellationToken ct) =>
        _service.MatchAsync(inspectionTypeId, productTypeCode, ct);

    [HttpGet("sampling")]
    public Task<SamplingResultDto> Sampling([FromQuery] SamplingPreviewQuery query, CancellationToken ct) => _service.PreviewSamplingAsync(query, ct);

    [HttpGet("{id:guid}")]
    public Task<TemplateDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<TemplateDto> Create([FromBody] TemplateInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPut("{id:guid}")]
    public Task<TemplateDto> Update(Guid id, [FromBody] TemplateInput input, CancellationToken ct) => _service.UpdateAsync(id, input, ct);

    [HttpPost("{id:guid}/publish")]
    public Task<TemplateDto> Publish(Guid id, CancellationToken ct) => _service.PublishAsync(id, ct);

    [HttpPost("{id:guid}/new-version")]
    public Task<TemplateDto> NewVersion(Guid id, CancellationToken ct) => _service.NewVersionAsync(id, ct);

    [HttpPost("{id:guid}/copy")]
    public Task<TemplateDto> Copy(Guid id, CancellationToken ct) => _service.CopyAsync(id, ct);

    [HttpPost("{id:guid}/retire")]
    public Task<TemplateDto> Retire(Guid id, CancellationToken ct) => _service.RetireAsync(id, ct);

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        await _service.DeleteDraftAsync(id, ct);
        return NoContent();
    }

    /// <summary>Every version of a checklist that no inspection has used (Release 4).</summary>
    [HttpDelete("{id:guid}/all")]
    public async Task<IActionResult> DeleteUnused(Guid id, CancellationToken ct)
    {
        await _service.DeleteUnusedAsync(id, ct);
        return NoContent();
    }
}
