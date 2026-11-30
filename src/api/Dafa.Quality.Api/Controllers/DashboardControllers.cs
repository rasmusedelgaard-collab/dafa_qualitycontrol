using Dafa.Quality.Core.Dashboards;
using Dafa.Quality.Core.Dtos;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

[Route("api/dashboards")]
public class DashboardsController : ApiControllerBase
{
    private readonly DashboardService _service;

    public DashboardsController(DashboardService service)
    {
        _service = service;
    }

    /// <summary>Quality KPIs for the period (default: the last 90 days), with the previous period of equal length.</summary>
    [HttpGet("quality")]
    public Task<QualityDashboardDto> Quality([FromQuery] DashboardQuery query, CancellationToken ct) => _service.GetAsync(query, ct);

    /// <summary>One table as CSV: summary (default), pareto, severity, results or workload.</summary>
    [HttpGet("quality/export")]
    public async Task<IActionResult> Export([FromQuery] DashboardQuery query, [FromQuery] string? table, CancellationToken ct)
    {
        var (csv, fileName) = await _service.ExportCsvAsync(query, table, ct);
        return File(csv, "text/csv; charset=utf-8", fileName);
    }

    /// <summary>Cost of poor quality of the defects of the inspections completed in the period.</summary>
    [HttpGet("copq")]
    public Task<CopqDashboardDto> Copq([FromQuery] DashboardQuery query, CancellationToken ct) => _service.GetCopqAsync(query, ct);

    [HttpGet("copq/export")]
    public async Task<IActionResult> ExportCopq([FromQuery] DashboardQuery query, CancellationToken ct)
    {
        var (csv, fileName) = await _service.ExportCopqCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", fileName);
    }

    /// <summary>Supplier scorecard for the period.</summary>
    [HttpGet("suppliers")]
    public Task<SupplierScorecardDto> Suppliers([FromQuery] DashboardQuery query, CancellationToken ct) => _service.GetSuppliersAsync(query, ct);

    [HttpGet("suppliers/export")]
    public async Task<IActionResult> ExportSuppliers([FromQuery] DashboardQuery query, CancellationToken ct)
    {
        var (csv, fileName) = await _service.ExportSuppliersCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", fileName);
    }

    /// <summary>Round 3, batch B: complaints and NCRs (KPIs, open by status and age, breakdowns, monthly trend).</summary>
    [HttpGet("records")]
    public Task<RecordsDashboardDto> Records([FromQuery] DashboardQuery query, CancellationToken ct) => _service.GetRecordsAsync(query, ct);

    [HttpGet("records/export")]
    public async Task<IActionResult> ExportRecords([FromQuery] DashboardQuery query, CancellationToken ct)
    {
        var (csv, fileName) = await _service.ExportRecordsCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", fileName);
    }

    /// <summary>Round 3, batch B: the choices of the item filter.</summary>
    [HttpGet("items")]
    public Task<List<DashboardItemDto>> Items(CancellationToken ct) => _service.ItemsAsync(ct);

    /// <summary>One supplier: score, previous period, monthly trend and top defects.</summary>
    [HttpGet("suppliers/{id:guid}")]
    public Task<SupplierDetailDto> Supplier(Guid id, [FromQuery] DashboardQuery query, CancellationToken ct) => _service.GetSupplierAsync(id, query, ct);
}
