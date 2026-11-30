using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Retention;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

/// <summary>Settings › Data retention (admins only; the service checks).</summary>
[Route("api/admin/retention")]
public class RetentionController : ApiControllerBase
{
    private readonly RetentionService _service;

    public RetentionController(RetentionService service)
    {
        _service = service;
    }

    /// <summary>Settings, the rules per inspection type, the preview of the next run and the last run.</summary>
    [HttpGet]
    public Task<RetentionOverviewDto> Get(CancellationToken ct) => _service.GetAsync(ct);

    [HttpPut]
    public Task<RetentionOverviewDto> Save([FromBody] RetentionInput input, CancellationToken ct) => _service.SaveAsync(input, ct);

    /// <summary>Runs the retention now (409 while deletion is switched off).</summary>
    [HttpPost("run")]
    public Task<RetentionRunDto> Run(CancellationToken ct) => _service.RunNowAsync(ct);

    /// <summary>Inspections past their period whose type says "review, then delete".</summary>
    [HttpGet("review")]
    public Task<RetentionReviewDto> Review(CancellationToken ct) => _service.ReviewAsync(ct);

    /// <summary>Removes the reviewed inspections that are still due (409 while deletion is switched off).</summary>
    [HttpPost("review/delete")]
    public Task<RetentionRunDto> ConfirmReview([FromBody] RetentionConfirmInput input, CancellationToken ct) => _service.ConfirmReviewAsync(input, ct);
}
