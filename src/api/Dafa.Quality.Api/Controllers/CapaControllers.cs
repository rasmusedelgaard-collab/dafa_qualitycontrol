using Dafa.Quality.Core.Capas;
using Dafa.Quality.Core.Dtos;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

[Route("api/capas")]
public class CapasController : ApiControllerBase
{
    private readonly CapaService _service;
    private readonly EightDService _eightD;
    private readonly CapaReportService _reports;

    public CapasController(CapaService service, EightDService eightD, CapaReportService reports)
    {
        _service = service;
        _eightD = eightD;
        _reports = reports;
    }

    // ----- Release 4 (P07): the 8D report and the CAPA PDF -----

    [HttpPost("{id:guid}/8d")]
    public Task<CapaDto> StartEightD(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _eightD.StartAsync(id, input, ct);

    [HttpPost("{id:guid}/8d/stop")]
    public Task<CapaDto> StopEightD(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _eightD.StopAsync(id, input, ct);

    [HttpPut("{id:guid}/8d/{step:int}")]
    public Task<CapaDto> UpdateDiscipline(Guid id, int step, [FromBody] CapaDisciplineInput input, CancellationToken ct) => _eightD.UpdateAsync(id, step, input, ct);

    /// <summary>The CAPA (with its 8D) as PDF; <paramref name="lang"/> is en, da, pl or it.</summary>
    [HttpGet("{id:guid}/report")]
    public async Task<IActionResult> Report(Guid id, [FromQuery] string? lang, CancellationToken ct)
    {
        var (pdf, fileName) = await _reports.BuildAsync(id, lang, ct);
        Response.Headers.CacheControl = "private, no-store";
        return File(pdf, "application/pdf", fileName);
    }

    [HttpGet]
    public Task<Paged<CapaListItemDto>> List([FromQuery] CapaQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] CapaQuery query, CancellationToken ct)
    {
        var csv = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", $"capas-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    /// <summary>How to escalate to a supplier (admin-maintained text, all four languages).</summary>
    [HttpGet("supplier-escalation")]
    public Task<SupplierEscalationTextDto> SupplierEscalation(CancellationToken ct) => _service.GetEscalationTextAsync(ct);

    [HttpGet("{id:guid}")]
    public Task<CapaDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<CapaDto> Create([FromBody] CreateCapaInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPut("{id:guid}")]
    public Task<CapaDto> Update(Guid id, [FromBody] UpdateCapaInput input, CancellationToken ct) => _service.UpdateAsync(id, input, ct);

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        await _service.DeleteAsync(id, ct);
        return NoContent();
    }

    [HttpPost("{id:guid}/start")]
    public Task<CapaDto> Start(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.StartAsync(id, input, ct);

    [HttpPost("{id:guid}/submit")]
    public Task<CapaDto> Submit(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.SubmitAsync(id, input, ct);

    [HttpPost("{id:guid}/close")]
    public Task<CapaDto> Close(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.CloseAsync(id, input, ct);

    [HttpPost("{id:guid}/return")]
    public Task<CapaDto> Return(Guid id, [FromBody] CapaTransitionInput input, CancellationToken ct) => _service.ReturnAsync(id, input, ct);

    [HttpPost("{id:guid}/actions")]
    public Task<CapaDto> AddAction(Guid id, [FromBody] CapaActionInput input, CancellationToken ct) => _service.AddActionAsync(id, input, ct);

    [HttpPut("{id:guid}/actions/{actionId:guid}")]
    public Task<CapaDto> UpdateAction(Guid id, Guid actionId, [FromBody] CapaActionInput input, CancellationToken ct) => _service.UpdateActionAsync(id, actionId, input, ct);

    [HttpPost("{id:guid}/actions/{actionId:guid}/complete")]
    public Task<CapaDto> CompleteAction(Guid id, Guid actionId, [FromBody] CompleteCapaActionInput input, CancellationToken ct) => _service.CompleteActionAsync(id, actionId, input, ct);

    [HttpDelete("{id:guid}/actions/{actionId:guid}")]
    public Task<CapaDto> DeleteAction(Guid id, Guid actionId, CancellationToken ct) => _service.DeleteActionAsync(id, actionId, ct);
}

[Route("api/admin/capa")]
public class CapaAdminController : ApiControllerBase
{
    private readonly CapaService _service;

    public CapaAdminController(CapaService service)
    {
        _service = service;
    }

    [HttpPut("supplier-escalation")]
    public Task<SupplierEscalationTextDto> SaveSupplierEscalation([FromBody] TextDto input, CancellationToken ct) => _service.SaveEscalationTextAsync(input, ct);
}
