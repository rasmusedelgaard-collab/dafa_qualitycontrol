using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Orders;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

[Route("api/orders")]
public class OrdersController : ApiControllerBase
{
    private readonly OrderService _service;

    public OrdersController(OrderService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<Paged<OrderDto>> Search([FromQuery] OrderQuery query, CancellationToken ct) => _service.SearchAsync(query, ct);

    /// <summary>Orders matching a scanned barcode or QR code.</summary>
    [HttpGet("lookup")]
    public Task<List<OrderDto>> Lookup([FromQuery] string? code, CancellationToken ct) => _service.LookupAsync(code, ct);

    [HttpGet("{id:guid}")]
    public Task<OrderDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);
}

[Route("api/admin/orders")]
public class OrderAdminController : ApiControllerBase
{
    private readonly OrderService _service;

    public OrderAdminController(OrderService service)
    {
        _service = service;
    }

    [HttpGet("status")]
    public Task<List<OrderSourceStatusDto>> Status(CancellationToken ct) => _service.StatusAsync(ct);

    [HttpPost("sync")]
    public Task<OrderSyncResultDto> Sync(CancellationToken ct) => _service.SyncNowAsync(ct);
}
