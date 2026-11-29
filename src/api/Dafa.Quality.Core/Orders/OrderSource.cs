using Dafa.Quality.Core.Domain;

namespace Dafa.Quality.Core.Orders;

/// <summary>
/// One production or purchase order as the site's ERP data delivers it. The order source is read
/// only: the app copies orders into its own Orders table and never writes back.
/// </summary>
public sealed class OrderRecord
{
    public OrderKind Kind { get; set; } = OrderKind.Production;
    public string OrderNo { get; set; } = "";
    public string ItemNo { get; set; } = "";
    public string ItemName { get; set; } = "";
    public string? ProductTypeCode { get; set; }
    public decimal Quantity { get; set; }
    public string Unit { get; set; } = "pcs";
    public string? CustomerName { get; set; }
    public string? SupplierNumber { get; set; }
    public string? SupplierName { get; set; }
    public DateOnly? PlannedStart { get; set; }
    public DateOnly? PlannedEnd { get; set; }
    public string? Status { get; set; }
}

/// <summary>Where a site's orders come from (Orders:Provider = Demo | Sql).</summary>
public interface IOrderSource
{
    /// <summary>Provider name shown to admins ("Demo", "Sql").</summary>
    string Name { get; }

    /// <summary>False when the site has no connection configured; the sync skips it.</summary>
    bool IsConfigured(Site site);

    /// <summary>The site's current orders (open ones and recent history, as the source query decides).</summary>
    Task<IReadOnlyList<OrderRecord>> FetchAsync(Site site, CancellationToken cancellationToken);
}

/// <summary>Order sync settings (Orders:SyncMinutes).</summary>
public sealed class OrderSyncOptions
{
    public int SyncMinutes { get; set; } = 15;
}
