using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Orders;

/// <summary>
/// Copies each site's orders from the order source into the Orders table. New orders are added and
/// known ones updated (matched on site, kind and order number). Orders the source no longer returns
/// stay, because inspections point at them. One site failing does not stop the others.
/// </summary>
public sealed class OrderSyncService
{
    private readonly IAppDbContext _db;
    private readonly IOrderSource _source;
    private readonly IClock _clock;

    public OrderSyncService(IAppDbContext db, IOrderSource source, IClock clock)
    {
        _db = db;
        _source = source;
        _clock = clock;
    }

    public async Task<string> SyncAsync(CancellationToken cancellationToken)
    {
        var sites = await _db.Sites.Where(s => s.IsActive).OrderBy(s => s.SortOrder).ToListAsync(cancellationToken);
        var parts = new List<string>();
        foreach (var site in sites)
        {
            if (!_source.IsConfigured(site))
            {
                continue;
            }
            try
            {
                var records = await _source.FetchAsync(site, cancellationToken);
                var (added, updated) = await UpsertAsync(site, records, cancellationToken);
                parts.Add($"{site.Code}: {added} new, {updated} updated");
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                _db.DiscardChanges();
                parts.Add($"{site.Code}: failed ({ex.Message})");
            }
        }
        return parts.Count == 0 ? "No site has an order source." : string.Join("; ", parts) + ".";
    }

    private async Task<(int Added, int Updated)> UpsertAsync(Site site, IReadOnlyList<OrderRecord> records, CancellationToken cancellationToken)
    {
        var existing = await _db.Orders.Where(o => o.SiteId == site.Id).ToListAsync(cancellationToken);
        var byKey = existing.ToDictionary(o => Key(o.Kind, o.OrderNo), StringComparer.OrdinalIgnoreCase);
        var now = _clock.UtcNow;
        var added = 0;
        var updated = 0;
        foreach (var r in records)
        {
            var orderNo = Clip(r.OrderNo, 64);
            if (orderNo.Length == 0 || r.Kind == OrderKind.None)
            {
                continue;
            }
            if (!byKey.TryGetValue(Key(r.Kind, orderNo), out var order))
            {
                order = new Order { Id = Guid.NewGuid(), SiteId = site.Id, Kind = r.Kind, OrderNo = orderNo };
                _db.Orders.Add(order);
                byKey[Key(r.Kind, orderNo)] = order;
                added++;
            }
            else if (Changed(order, r))
            {
                updated++;
            }
            else
            {
                order.SyncedAt = now;
                continue;
            }
            order.ItemNo = Clip(r.ItemNo, 64);
            order.ItemName = Clip(r.ItemName, 300);
            order.ProductTypeCode = ClipOrNull(r.ProductTypeCode, 32);
            order.Quantity = Math.Round(r.Quantity, 4);
            order.Unit = Clip(string.IsNullOrWhiteSpace(r.Unit) ? "pcs" : r.Unit, 16);
            order.CustomerName = ClipOrNull(r.CustomerName, 200);
            order.SupplierNumber = ClipOrNull(r.SupplierNumber, 32);
            order.SupplierName = ClipOrNull(r.SupplierName, 200);
            order.PlannedStart = r.PlannedStart;
            order.PlannedEnd = r.PlannedEnd;
            order.Status = ClipOrNull(r.Status, 32);
            order.SyncedAt = now;
        }
        await _db.SaveChangesAsync(cancellationToken);
        return (added, updated);
    }

    private static bool Changed(Order o, OrderRecord r) =>
        o.ItemNo != Clip(r.ItemNo, 64) || o.ItemName != Clip(r.ItemName, 300) || o.ProductTypeCode != ClipOrNull(r.ProductTypeCode, 32)
        || o.Quantity != Math.Round(r.Quantity, 4) || o.Unit != Clip(string.IsNullOrWhiteSpace(r.Unit) ? "pcs" : r.Unit, 16)
        || o.CustomerName != ClipOrNull(r.CustomerName, 200) || o.SupplierNumber != ClipOrNull(r.SupplierNumber, 32)
        || o.SupplierName != ClipOrNull(r.SupplierName, 200) || o.PlannedStart != r.PlannedStart || o.PlannedEnd != r.PlannedEnd
        || o.Status != ClipOrNull(r.Status, 32);

    private static string Key(OrderKind kind, string orderNo) => kind + "|" + orderNo;

    private static string Clip(string? value, int max)
    {
        var v = (value ?? "").Trim();
        return v.Length > max ? v.Substring(0, max) : v;
    }

    private static string? ClipOrNull(string? value, int max)
    {
        var v = Clip(value, max);
        return v.Length == 0 ? null : v;
    }
}

/// <summary>Background job: syncs orders every Orders:SyncMinutes (default 15).</summary>
public sealed class OrderSyncJob : IJob
{
    private readonly OrderSyncService _sync;
    private readonly OrderSyncOptions _options;

    public OrderSyncJob(OrderSyncService sync, OrderSyncOptions options)
    {
        _sync = sync;
        _options = options;
    }

    public string Name => "Sync orders";
    public TimeSpan Interval => TimeSpan.FromMinutes(Math.Max(1, _options.SyncMinutes));
    public Task<string> RunAsync(CancellationToken cancellationToken) => _sync.SyncAsync(cancellationToken);
}

/// <summary>Order search, scan lookup and admin status. Users see orders of their own sites only.</summary>
public sealed class OrderService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly IOrderSource _source;
    private readonly OrderSyncService _sync;
    private readonly AuditService _audit;

    public OrderService(IAppDbContext db, ICurrentUser currentUser, IOrderSource source, OrderSyncService sync, AuditService audit)
    {
        _db = db;
        _currentUser = currentUser;
        _source = source;
        _sync = sync;
        _audit = audit;
    }

    public async Task<Paged<OrderDto>> SearchAsync(OrderQuery query, CancellationToken cancellationToken)
    {
        var (orders, sites) = await VisibleAsync(cancellationToken);
        if (query.SiteId is Guid siteId)
        {
            orders = orders.Where(o => o.SiteId == siteId);
        }
        if (query.Kind is OrderKind kind && kind != OrderKind.None)
        {
            orders = orders.Where(o => o.Kind == kind);
        }
        // Round 3, batch A: the orders of one item or one customer (from the search).
        var itemNo = (query.ItemNo ?? "").Trim();
        if (itemNo.Length > 0)
        {
            orders = orders.Where(o => o.ItemNo == itemNo);
        }
        var customer = (query.Customer ?? "").Trim();
        if (customer.Length > 0)
        {
            orders = orders.Where(o => o.CustomerName == customer);
        }
        var q = (query.Q ?? "").Trim();
        if (q.Length > 0)
        {
            var like = Like(q);
            orders = orders.Where(o => EF.Functions.Like(o.OrderNo, like) || EF.Functions.Like(o.ItemNo, like) || EF.Functions.Like(o.ItemName, like)
                || (o.CustomerName != null && EF.Functions.Like(o.CustomerName, like)) || (o.SupplierName != null && EF.Functions.Like(o.SupplierName, like)));
        }
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await orders.CountAsync(cancellationToken);
        var rows = await orders.OrderByDescending(o => o.PlannedStart).ThenByDescending(o => o.OrderNo)
            .Skip((page - 1) * size).Take(size).ToListAsync(cancellationToken);
        return new Paged<OrderDto> { Items = rows.Select(o => ToDto(o, sites)).ToList(), Total = total, Page = page, PageSize = size };
    }

    /// <summary>
    /// Round 3, batch A: the items (item number and name) of the orders the user can see whose number
    /// or name matches, with how many orders each has. For the global search.
    /// </summary>
    public async Task<Paged<OrderGroupDto>> ItemsAsync(string text, int page, int pageSize, CancellationToken cancellationToken)
    {
        var (orders, _) = await VisibleAsync(cancellationToken);
        var like = Like(text);
        var matching = orders.Where(o => o.ItemNo != "" && (EF.Functions.Like(o.ItemNo, like) || EF.Functions.Like(o.ItemName, like)));
        var total = await matching.Select(o => o.ItemNo).Distinct().CountAsync(cancellationToken);
        var (p, size) = Window(page, pageSize);
        var rows = await matching.GroupBy(o => o.ItemNo)
            .Select(g => new { g.Key, Name = g.Max(o => o.ItemName), Count = g.Count() })
            .OrderBy(g => g.Key).Skip((p - 1) * size).Take(size).ToListAsync(cancellationToken);
        return new Paged<OrderGroupDto>
        {
            Items = rows.Select(r => new OrderGroupDto { Key = r.Key, Name = r.Name, Orders = r.Count }).ToList(),
            Total = total,
            Page = p,
            PageSize = size
        };
    }

    /// <summary>Round 3, batch A: the customers on the orders the user can see whose name matches, with how many orders each has.</summary>
    public async Task<Paged<OrderGroupDto>> CustomersAsync(string text, int page, int pageSize, CancellationToken cancellationToken)
    {
        var (orders, _) = await VisibleAsync(cancellationToken);
        var like = Like(text);
        var matching = orders.Where(o => o.CustomerName != null && o.CustomerName != "" && EF.Functions.Like(o.CustomerName, like));
        var total = await matching.Select(o => o.CustomerName).Distinct().CountAsync(cancellationToken);
        var (p, size) = Window(page, pageSize);
        var rows = await matching.GroupBy(o => o.CustomerName!)
            .Select(g => new { g.Key, Count = g.Count() })
            .OrderBy(g => g.Key).Skip((p - 1) * size).Take(size).ToListAsync(cancellationToken);
        return new Paged<OrderGroupDto>
        {
            Items = rows.Select(r => new OrderGroupDto { Key = r.Key, Orders = r.Count }).ToList(),
            Total = total,
            Page = p,
            PageSize = size
        };
    }

    private static (int Page, int Size) Window(int page, int pageSize) => (Math.Max(1, page), Math.Clamp(pageSize, 1, Paging.MaxPageSize));

    /// <summary>A LIKE pattern for "contains", with the provider's escapes.</summary>
    private string Like(string text)
    {
        if (_db.ProviderName.Contains("Sqlite", StringComparison.OrdinalIgnoreCase))
        {
            // Sqlite LIKE has no [] escapes; its LIKE is case-insensitive for ASCII already.
            return "%" + text + "%";
        }
        return "%" + text.Replace("[", "[[]").Replace("%", "[%]").Replace("_", "[_]") + "%";
    }

    public async Task<OrderDto> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var (orders, sites) = await VisibleAsync(cancellationToken);
        var order = await orders.FirstOrDefaultAsync(o => o.Id == id, cancellationToken) ?? throw new NotFoundException("The order was not found.");
        return ToDto(order, sites);
    }

    /// <summary>
    /// Orders matching a scanned barcode or QR code exactly. A code can carry a prefix such as
    /// "PO:" or a URL; the last part after ':', '/', '=' or '#' is tried as well.
    /// </summary>
    public async Task<List<OrderDto>> LookupAsync(string? code, CancellationToken cancellationToken)
    {
        var candidates = Candidates(code);
        if (candidates.Count == 0)
        {
            return new List<OrderDto>();
        }
        var (orders, sites) = await VisibleAsync(cancellationToken);
        var upper = candidates.Select(c => c.ToUpperInvariant()).ToList();
        var rows = await orders.Where(o => upper.Contains(o.OrderNo.ToUpper())).OrderBy(o => o.Kind).Take(20).ToListAsync(cancellationToken);
        return rows.Select(o => ToDto(o, sites)).ToList();
    }

    internal static List<string> Candidates(string? code)
    {
        var value = (code ?? "").Trim();
        if (value.Length == 0 || value.Length > 500)
        {
            return new List<string>();
        }
        var list = new List<string> { value };
        var cut = value.LastIndexOfAny(new[] { ':', '/', '=', '#' });
        if (cut >= 0 && cut < value.Length - 1)
        {
            list.Add(value.Substring(cut + 1).Trim());
        }
        return list.Where(c => c.Length is > 0 and <= 64).Distinct().ToList();
    }

    public async Task<List<OrderSourceStatusDto>> StatusAsync(CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var sites = await _db.Sites.AsNoTracking().OrderBy(s => s.SortOrder).ToListAsync(cancellationToken);
        var counts = await _db.Orders.AsNoTracking().GroupBy(o => new { o.SiteId, o.Kind })
            .Select(g => new { g.Key.SiteId, g.Key.Kind, Count = g.Count(), Last = g.Max(o => o.SyncedAt) }).ToListAsync(cancellationToken);
        return sites.Select(s => new OrderSourceStatusDto
        {
            SiteId = s.Id,
            SiteCode = s.Code,
            SiteName = s.Name,
            Source = _source.IsConfigured(s) ? _source.Name : "Not configured",
            ProductionOrders = counts.Where(c => c.SiteId == s.Id && c.Kind == OrderKind.Production).Sum(c => c.Count),
            PurchaseOrders = counts.Where(c => c.SiteId == s.Id && c.Kind == OrderKind.Purchase).Sum(c => c.Count),
            LastSyncedAt = counts.Where(c => c.SiteId == s.Id).Select(c => (DateTime?)c.Last).Max()
        }).ToList();
    }

    public async Task<OrderSyncResultDto> SyncNowAsync(CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var summary = await _sync.SyncAsync(cancellationToken);
        _audit.Record("Orders", null, "Sync", summary);
        await _db.SaveChangesAsync(cancellationToken);
        return new OrderSyncResultDto { Summary = summary, Sites = await StatusAsync(cancellationToken) };
    }

    private async Task RequireAdminAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        Guard.Require(profile.IsAdmin, "Only administrators can manage the order source.");
    }

    /// <summary>Orders the user may see, and the site codes for the DTOs.</summary>
    private async Task<(IQueryable<Order> Orders, Dictionary<Guid, string> Sites)> VisibleAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, cancellationToken);
        IQueryable<Order> orders = _db.Orders.AsNoTracking();
        if (profile.IsExternal)
        {
            // Suppliers (R3) see their own purchase orders only.
            var number = profile.SupplierId is Guid sid
                ? await _db.Suppliers.Where(s => s.Id == sid).Select(s => s.Number).FirstOrDefaultAsync(cancellationToken)
                : null;
            orders = number is null ? orders.Where(o => false) : orders.Where(o => o.Kind == OrderKind.Purchase && o.SupplierNumber == number);
        }
        else if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            orders = orders.Where(o => ids.Contains(o.SiteId));
        }
        return (orders, sites);
    }

    public static OrderDto ToDto(Order o, IReadOnlyDictionary<Guid, string> sites) => new()
    {
        Id = o.Id,
        SiteId = o.SiteId,
        SiteCode = sites.TryGetValue(o.SiteId, out var code) ? code : "",
        Kind = o.Kind.ToString(),
        OrderNo = o.OrderNo,
        ItemNo = o.ItemNo,
        ItemName = o.ItemName,
        ProductTypeCode = o.ProductTypeCode,
        Quantity = o.Quantity,
        Unit = o.Unit,
        CustomerName = o.CustomerName,
        SupplierNumber = o.SupplierNumber,
        SupplierName = o.SupplierName,
        PlannedStart = o.PlannedStart,
        PlannedEnd = o.PlannedEnd,
        Status = o.Status,
        SyncedAt = o.SyncedAt
    };
}
