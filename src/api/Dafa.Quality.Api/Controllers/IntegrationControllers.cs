using Dafa.Quality.Api.Hosting;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Integration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Dafa.Quality.Api.Controllers;

// Release 4, batch I: e-mail set-up (P03), the reporting API for Power BI (P11) and AI assistance (P24).

/// <summary>Settings › E-mail (administrators; the service checks).</summary>
[Route("api/admin/email")]
public class EmailAdminController : ApiControllerBase
{
    private readonly EmailAdminService _service;

    public EmailAdminController(EmailAdminService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<EmailStatusDto> Status(CancellationToken ct) => _service.StatusAsync(ct);

    [HttpPost("test")]
    public Task<EmailTestResultDto> Test([FromBody] EmailTestInput input, CancellationToken ct) => _service.SendTestAsync(input, ct);

    [HttpPost("outbox/{id:guid}/retry")]
    public Task<EmailRetryResultDto> Retry(Guid id, CancellationToken ct) => _service.RetryAsync(id, ct);

    [HttpPost("outbox/retry-failed")]
    public Task<EmailRetryResultDto> RetryFailed(CancellationToken ct) => _service.RetryFailedAsync(ct);
}

/// <summary>Settings › Reporting API: the keys and the dataset list (administrators; the service checks).</summary>
[Route("api/admin/reporting")]
public class ReportingAdminController : ApiControllerBase
{
    private readonly ReportingKeyService _service;

    public ReportingAdminController(ReportingKeyService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<ReportingOverviewDto> Overview(CancellationToken ct) => _service.OverviewAsync(ct);

    [HttpPost("keys")]
    public Task<ReportingKeyCreatedDto> Create([FromBody] ReportingKeyInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPost("keys/{id:guid}/revoke")]
    public Task<ReportingKeyDto> Revoke(Guid id, CancellationToken ct) => _service.RevokeAsync(id, ct);

    [HttpDelete("keys/{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        await _service.DeleteAsync(id, ct);
        return NoContent();
    }
}

/// <summary>
/// The read-only reporting API for Power BI and other tools. No session: every request carries a
/// reporting key (X-Api-Key header, Authorization: Bearer, or the api_key query parameter used by
/// Power BI's "Web API" credential). GET only; answers are never cached.
/// </summary>
[ApiController]
[Route("api/reporting/v1")]
[AllowAnonymous]
[EnableRateLimiting(ApiRateLimits.Reporting)]
public class ReportingController : ControllerBase
{
    public const string KeyHeader = "X-Api-Key";
    public const string KeyParameter = "api_key";

    private readonly ReportingDataService _service;

    public ReportingController(ReportingDataService service)
    {
        _service = service;
    }

    private string? PresentedKey()
    {
        var header = Request.Headers[KeyHeader].ToString();
        if (!string.IsNullOrWhiteSpace(header))
        {
            return header.Trim();
        }
        var authorization = Request.Headers.Authorization.ToString();
        if (authorization.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            return authorization["Bearer ".Length..].Trim();
        }
        var query = Request.Query[KeyParameter].ToString();
        return string.IsNullOrWhiteSpace(query) ? null : query.Trim();
    }

    /// <summary>The datasets and their columns (a valid key is needed here too).</summary>
    [HttpGet]
    public async Task<object> Datasets(CancellationToken ct)
    {
        var scope = await _service.AuthenticateAsync(PresentedKey(), ct);
        return new { key = scope.KeyName, datasets = _service.Datasets() };
    }

    [HttpGet("{dataset}")]
    public async Task<IActionResult> Read(string dataset, [FromQuery] ReportingQuery query, CancellationToken ct)
    {
        var scope = await _service.AuthenticateAsync(PresentedKey(), ct);
        var page = await _service.ReadAsync(scope, dataset, query, ct);
        Response.Headers["X-Total-Count"] = page.Total.ToString(System.Globalization.CultureInfo.InvariantCulture);
        if (string.Equals(query.Format, "csv", StringComparison.OrdinalIgnoreCase))
        {
            return File(ReportingDataService.ToCsv(page.Dataset, page), "text/csv; charset=utf-8", $"{page.Dataset}-page{page.Page}.csv");
        }
        return Ok(page);
    }
}

/// <summary>AI assistance: whether it is offered, suggestions, and recording an accepted one.</summary>
[Route("api/ai")]
public class AiController : ApiControllerBase
{
    private readonly AiAssistService _service;

    public AiController(AiAssistService service)
    {
        _service = service;
    }

    [HttpGet("status")]
    public Task<AiStatusDto> Status(CancellationToken ct) => _service.StatusAsync(ct);

    [HttpPost("defect-suggestions")]
    [EnableRateLimiting(ApiRateLimits.Ai)]
    public Task<DefectSuggestionDto> SuggestDefect([FromBody] DefectSuggestionInput input, CancellationToken ct) => _service.SuggestDefectAsync(input, ct);

    [HttpPost("capas/{id:guid}/root-cause")]
    [EnableRateLimiting(ApiRateLimits.Ai)]
    public Task<RootCauseSuggestionDto> SuggestRootCause(Guid id, [FromBody] RootCauseSuggestionInput input, CancellationToken ct) => _service.SuggestRootCauseAsync(id, input, ct);

    [HttpPost("accepted")]
    public async Task<IActionResult> Accepted([FromBody] AiAcceptInput input, CancellationToken ct)
    {
        await _service.AcceptAsync(input, ct);
        return NoContent();
    }
}

/// <summary>Settings › AI assistance (administrators; the service checks).</summary>
[Route("api/admin/ai")]
public class AiAdminController : ApiControllerBase
{
    private readonly AiAssistService _service;

    public AiAdminController(AiAssistService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<AiAdminDto> Get(CancellationToken ct) => _service.AdminStatusAsync(ct);

    [HttpPut]
    public Task<AiAdminDto> Save([FromBody] AiSettingsInput input, CancellationToken ct) => _service.SaveAsync(input, ct);

    [HttpPost("test")]
    public Task<AiTestResultDto> Test(CancellationToken ct) => _service.TestAsync(ct);
}
