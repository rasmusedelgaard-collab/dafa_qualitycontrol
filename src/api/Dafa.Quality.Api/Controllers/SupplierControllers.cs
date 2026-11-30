using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Suppliers;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

/// <summary>
/// The supplier portal (R3). Only supplier users get past the service's check, and every query is
/// limited to the user's own supplier; ids of other data answer 404.
/// </summary>
[Route("api/supplier")]
public class SupplierPortalController : ApiControllerBase
{
    private readonly SupplierPortalService _service;

    public SupplierPortalController(SupplierPortalService service)
    {
        _service = service;
    }

    [HttpGet("summary")]
    public Task<SupplierSummaryDto> Summary(CancellationToken ct) => _service.SummaryAsync(ct);

    [HttpGet("inspections")]
    public Task<Paged<SupplierInspectionSummaryDto>> Inspections([FromQuery] SupplierInspectionQuery query, CancellationToken ct) => _service.InspectionsAsync(query, ct);

    [HttpGet("inspections/{id:guid}")]
    public Task<SupplierInspectionDto> Inspection(Guid id, CancellationToken ct) => _service.InspectionAsync(id, ct);

    [HttpGet("inspections/{id:guid}/photos/{photoId:guid}")]
    public async Task<IActionResult> Photo(Guid id, Guid photoId, [FromQuery] bool annotated, CancellationToken ct)
    {
        var (content, type) = await _service.OpenPhotoAsync(id, photoId, annotated, ct);
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(content, type);
    }

    [HttpGet("defects")]
    public Task<Paged<SupplierDefectDto>> Defects([FromQuery] SupplierDefectQuery query, CancellationToken ct) => _service.DefectsAsync(query, ct);

    [HttpGet("capas")]
    public Task<Paged<SupplierCapaSummaryDto>> Capas([FromQuery] SupplierCapaQuery query, CancellationToken ct) => _service.CapasAsync(query, ct);

    [HttpGet("capas/{id:guid}")]
    public Task<SupplierCapaDto> Capa(Guid id, CancellationToken ct) => _service.CapaAsync(id, ct);

    [HttpPut("capas/{id:guid}")]
    public Task<SupplierCapaDto> Respond(Guid id, [FromBody] SupplierCapaUpdateInput input, CancellationToken ct) => _service.RespondAsync(id, input, ct);

    [HttpPost("capas/{id:guid}/actions")]
    public Task<SupplierCapaDto> AddAction(Guid id, [FromBody] SupplierCapaActionInput input, CancellationToken ct) => _service.AddActionAsync(id, input, ct);

    [HttpPut("capas/{id:guid}/actions/{actionId:guid}")]
    public Task<SupplierCapaDto> UpdateAction(Guid id, Guid actionId, [FromBody] SupplierCapaActionInput input, CancellationToken ct) => _service.UpdateActionAsync(id, actionId, input, ct);

    [HttpPost("capas/{id:guid}/actions/{actionId:guid}/complete")]
    public Task<SupplierCapaDto> CompleteAction(Guid id, Guid actionId, [FromBody] CompleteCapaActionInput input, CancellationToken ct) => _service.CompleteActionAsync(id, actionId, input, ct);

    [HttpDelete("capas/{id:guid}/actions/{actionId:guid}")]
    public Task<SupplierCapaDto> DeleteAction(Guid id, Guid actionId, CancellationToken ct) => _service.DeleteActionAsync(id, actionId, ct);
}
