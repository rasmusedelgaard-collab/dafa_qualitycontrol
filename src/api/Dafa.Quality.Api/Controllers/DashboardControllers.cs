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

    [HttpGet("quality/export")]
    public async Task<IActionResult> Export([FromQuery] DashboardQuery query, CancellationToken ct)
    {
        var (csv, fileName) = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", fileName);
    }
}
