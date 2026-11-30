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
    /// <summary>Round 3, batch A: the orders of one item (exact item number).</summary>
    public string? ItemNo { get; set; }
    /// <summary>Round 3, batch A: the orders of one customer (exact name, as the order source gives it).</summary>
    public string? Customer { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
}

/// <summary>Round 3, batch A: an item or a customer found in the orders, with how many orders it has.</summary>
public sealed class OrderGroupDto
{
    /// <summary>The item number, or the customer name.</summary>
    public string Key { get; set; } = "";
    /// <summary>The item name (items only).</summary>
    public string? Name { get; set; }
    public int Orders { get; set; }
}

/// <summary>
/// Round 3, batch A: one order with what happened to it: its inspections, their defects and photos,
/// and the NCRs and customer complaints with its number. Internal users; scoped like the registers.
/// </summary>
public sealed class OrderHistoryDto
{
    public OrderDto Order { get; set; } = new();
    public List<InspectionSummaryDto> Inspections { get; set; } = new();
    public List<OrderDefectDto> Defects { get; set; } = new();
    public List<NcrListItemDto> Ncrs { get; set; } = new();
    public List<ComplaintListItemDto> Complaints { get; set; } = new();
    public List<OrderPhotoDto> Photos { get; set; } = new();
}

public sealed class OrderDefectDto
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public string InspectionNumber { get; set; } = "";
    /// <summary>The defect type in the user's language.</summary>
    public string? DefectTypeName { get; set; }
    public string Description { get; set; } = "";
    public string Severity { get; set; } = "";
    public decimal Quantity { get; set; }
    public string Disposition { get; set; } = "";
    public DateTime CreatedAt { get; set; }
}

public sealed class OrderPhotoDto
{
    public Guid Id { get; set; }
    public Guid InspectionId { get; set; }
    public string InspectionNumber { get; set; } = "";
    public Guid? DefectId { get; set; }
    public string? Caption { get; set; }
    public bool Annotated { get; set; }
    public DateTime UploadedAt { get; set; }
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
