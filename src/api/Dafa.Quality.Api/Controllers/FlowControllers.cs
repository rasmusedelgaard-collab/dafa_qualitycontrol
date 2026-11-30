using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Flow;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

/// <summary>Concessions: permission to use material that deviates from specification (Release 4, P22).</summary>
[Route("api/concessions")]
public class ConcessionsController : ApiControllerBase
{
    private readonly ConcessionService _service;

    public ConcessionsController(ConcessionService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<ConcessionListItemDto>> List([FromQuery] ConcessionQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] ConcessionQuery query, CancellationToken ct)
    {
        var csv = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", $"concessions-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpGet("{id:guid}")]
    public Task<ConcessionDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<ConcessionDto> Create([FromBody] CreateConcessionInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPost("{id:guid}/decide")]
    public Task<ConcessionDto> Decide(Guid id, [FromBody] ConcessionDecisionInput input, CancellationToken ct) => _service.DecideAsync(id, input, ct);

    [HttpPost("{id:guid}/withdraw")]
    public Task<ConcessionDto> Withdraw(Guid id, [FromBody] VersionInput input, CancellationToken ct) => _service.WithdrawAsync(id, input, ct);
}

/// <summary>Non-conformance reports with hold review (Release 4, P14).</summary>
[Route("api/ncrs")]
public class NcrsController : ApiControllerBase
{
    private readonly NcrService _service;

    public NcrsController(NcrService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<NcrListItemDto>> List([FromQuery] NcrQuery query, CancellationToken ct) => _service.ListAsync(query, ct);

    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] NcrQuery query, CancellationToken ct)
    {
        var csv = await _service.ExportCsvAsync(query, ct);
        return File(csv, "text/csv; charset=utf-8", $"ncrs-{DateTime.UtcNow:yyyy-MM-dd}.csv");
    }

    [HttpGet("{id:guid}")]
    public Task<NcrDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPost]
    public Task<NcrDto> Create([FromBody] CreateNcrInput input, CancellationToken ct) => _service.CreateAsync(input, ct);

    [HttpPut("{id:guid}")]
    public Task<NcrDto> Update(Guid id, [FromBody] UpdateNcrInput input, CancellationToken ct) => _service.UpdateAsync(id, input, ct);

    [HttpPost("{id:guid}/review")]
    public Task<NcrDto> StartReview(Guid id, [FromBody] VersionInput input, CancellationToken ct) => _service.StartReviewAsync(id, input, ct);

    [HttpPost("{id:guid}/recommend")]
    public Task<NcrDto> Recommend(Guid id, [FromBody] NcrRecommendInput input, CancellationToken ct) => _service.RecommendAsync(id, input, ct);

    [HttpPost("{id:guid}/decide")]
    public Task<NcrDto> Decide(Guid id, [FromBody] NcrDecideInput input, CancellationToken ct) => _service.DecideAsync(id, input, ct);

    [HttpPost("{id:guid}/close")]
    public Task<NcrDto> Close(Guid id, [FromBody] NcrCloseInput input, CancellationToken ct) => _service.CloseAsync(id, input, ct);

    [HttpPost("{id:guid}/share")]
    public Task<NcrDto> Share(Guid id, [FromBody] NcrShareInput input, CancellationToken ct) => _service.ShareAsync(id, input, ct);

    [HttpPost("{id:guid}/capa")]
    public Task<NcrDto> RaiseCapa(Guid id, CancellationToken ct) => _service.RaiseCapaAsync(id, ct);

    [HttpPost("{id:guid}/concession")]
    public Task<NcrDto> RequestConcession(Guid id, [FromBody] CreateConcessionInput input, CancellationToken ct) => _service.RequestConcessionAsync(id, input, ct);

    [HttpPost("{id:guid}/reinspect")]
    public Task<NcrDto> Reinspect(Guid id, [FromBody] ReinspectInput input, CancellationToken ct) => _service.ReinspectAsync(id, input, ct);
}

/// <summary>NCRs shared with the signed-in supplier user.</summary>
[Route("api/supplier/ncrs")]
public class SupplierNcrsController : ApiControllerBase
{
    private readonly NcrService _service;

    public SupplierNcrsController(NcrService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<SupplierNcrDto>> List([FromQuery] int page = 1, [FromQuery] int pageSize = 50, CancellationToken ct = default) => _service.SupplierListAsync(page, pageSize, ct);

    [HttpGet("{id:guid}")]
    public Task<SupplierNcrDto> Get(Guid id, CancellationToken ct) => _service.SupplierGetAsync(id, ct);
}

/// <summary>AQL switching states and history (Release 4, P06).</summary>
[Route("api")]
public class SamplingSwitchController : ApiControllerBase
{
    private readonly SwitchingService _service;

    public SamplingSwitchController(SwitchingService service)
    {
        _service = service;
    }

    [HttpGet("suppliers/{id:guid}/sampling")]
    public Task<SupplierSamplingDto> Supplier(Guid id, CancellationToken ct) => _service.SupplierAsync(id, ct);

    [HttpPost("sampling-states/{id:guid}/override")]
    public Task<SupplierSamplingDto> Override(Guid id, [FromBody] SwitchOverrideInput input, CancellationToken ct) => _service.OverrideAsync(id, input, ct);
}

/// <summary>What waits for the user's decision.</summary>
[Route("api/approvals")]
public class ApprovalSummaryController : ApiControllerBase
{
    private readonly ApprovalSummaryService _service;

    public ApprovalSummaryController(ApprovalSummaryService service)
    {
        _service = service;
    }

    [HttpGet("summary")]
    public Task<ApprovalSummaryDto> Summary(CancellationToken ct) => _service.GetAsync(ct);
}

/// <summary>Settings › Approvals, sampling switching and NCR review boards (admin).</summary>
[Route("api/admin/flow")]
public class FlowAdminController : ApiControllerBase
{
    private readonly FlowSettingsService _service;

    public FlowAdminController(FlowSettingsService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<FlowSettingsDto> Get(CancellationToken ct) => _service.GetAsync(ct);

    [HttpPut("switching")]
    public Task<FlowSettingsDto> SaveSwitching([FromBody] SwitchingSettingsDto input, CancellationToken ct) => _service.SaveSwitchingAsync(input, ct);

    [HttpPut("approvals")]
    public Task<FlowSettingsDto> SaveApprovals([FromBody] ApprovalRulesDto input, CancellationToken ct) => _service.SaveApprovalRulesAsync(input, ct);

    [HttpPut("boards")]
    public Task<FlowSettingsDto> SaveBoard([FromBody] NcrBoardDto input, CancellationToken ct) => _service.SaveBoardAsync(input, ct);
}
