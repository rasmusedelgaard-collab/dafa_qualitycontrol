using Dafa.Quality.Core.Domain;

namespace Dafa.Quality.Core.Dtos;

public sealed class OrderDto
{
    public Guid Id { get; set; }
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string Kind { get; set; } = "";
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string? ProductTypeCode { get; set; }
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "";
    public string? CustomerName { get; set; }
    public string? SupplierNumber { get; set; }
    public string? SupplierName { get; set; }
    public DateOnly? PlannedStart { get; set; }
    public DateOnly? PlannedEnd { get; set; }
    public string? Status { get; set; }
    public DateTime SyncedAt { get; set; }
}

public sealed class OrderQuery
{
    /// <summary>Free text: order number, item number, item name, customer or supplier.</summary>
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    public OrderKind? Kind { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
}

public sealed class OrderSourceStatusDto
{
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    public string SiteName { get; set; } = "";
    /// <summary>"Demo", "Sql" or "Not configured".</summary>
    public string Source { get; set; } = "";
    public int ProductionOrders { get; set; }
    public int PurchaseOrders { get; set; }
    public DateTime? LastSyncedAt { get; set; }
}

public sealed class OrderSyncResultDto
{
    public string Summary { get; set; } = "";
    public List<OrderSourceStatusDto> Sites { get; set; } = new();
}
