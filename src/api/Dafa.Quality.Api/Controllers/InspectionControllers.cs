using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

[Route("api/inspections")]
public class InspectionsController : ApiControllerBase
{
    private readonly InspectionService _service;

    public InspectionsController(InspectionService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<InspectionSummaryDto>> List([FromQuery] InspectionQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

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

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        await _service.DeleteAsync(id, ct);
        return NoContent();
    }
}
