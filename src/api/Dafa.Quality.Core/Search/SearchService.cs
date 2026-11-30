using System.Security.Cryptography;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Capas;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Orders;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Suppliers;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Search;

/// <summary>
/// Global search in the top bar (Release 4). One request, results grouped by kind. Every group is
/// read through the service that owns the register, so the search can never show more than the
/// register would: internal users see their sites (all sites for admins and management), supplier
/// users only what DAFA shared with their own supplier. Groups the user has no access to are left out.
/// Round 3, batch A: items and customers (from the orders the user can see) and NCRs; orders open
/// their order page; the full results view pages through one kind. Round 3, batch B: customers come
/// from the customer list, with their orders and complaints.
/// </summary>
public sealed class SearchService
{
    public const int MinLength = 2;
    public const int MaxLength = 100;
    public const int PerGroup = 5;
    /// <summary>The largest page of one kind in the full results view.</summary>
    public const int MaxPageSize = 100;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly InspectionService _inspections;
    private readonly CapaService _capas;
    private readonly DefectService _defects;
    private readonly OrderService _orders;
    private readonly TemplateService _templates;
    private readonly SupplierPortalService _portal;
    private readonly Complaints.ComplaintService _complaints;
    private readonly SelfInspections.SelfInspectionService _selfInspections;
    private readonly Flow.NcrService _ncrs;
    private readonly MasterData.CustomerService _customers;

    public SearchService(IAppDbContext db, ICurrentUser currentUser, InspectionService inspections, CapaService capas, DefectService defects, OrderService orders,
        TemplateService templates, SupplierPortalService portal, Complaints.ComplaintService complaints, SelfInspections.SelfInspectionService selfInspections,
        Flow.NcrService ncrs, MasterData.CustomerService customers)
    {
        _customers = customers;
        _complaints = complaints;
        _selfInspections = selfInspections;
        _db = db;
        _currentUser = currentUser;
        _inspections = inspections;
        _capas = capas;
        _defects = defects;
        _orders = orders;
        _templates = templates;
        _portal = portal;
        _ncrs = ncrs;
    }

    /// <summary>The page asked for one kind; every other kind gets its first <see cref="PerGroup"/> hits.</summary>
    private sealed record Window(string? Kind, int Page, int Size)
    {
        public (int Page, int Size) For(string kind) =>
            string.Equals(kind, Kind, StringComparison.OrdinalIgnoreCase) ? (Page, Size) : (1, PerGroup);

        public SearchGroupDto Group(string kind, int total, List<SearchHitDto> items)
        {
            var (page, size) = For(kind);
            return new SearchGroupDto { Kind = kind, Total = total, Page = page, PageSize = size, Items = items };
        }
    }

    public async Task<SearchResultDto> SearchAsync(SearchQuery query, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        var text = (query.Q ?? "").Trim();
        if (text.Length > MaxLength)
        {
            text = text[..MaxLength];
        }
        var result = new SearchResultDto { Q = text };
        if (text.Length < MinLength)
        {
            return result;
        }
        var window = new Window(query.Kind, Math.Max(1, query.Page), Math.Clamp(query.PageSize, 1, MaxPageSize));
        if (profile.IsExternal)
        {
            // Supplier users: the supplier portal's own queries (403 for an unbound external user).
            await SupplierAsync(result, text, window, ct);
        }
        else
        {
            await InternalAsync(result, profile, text, window, ct);
        }
        result.Groups.RemoveAll(g => g.Total == 0);
        return result;
    }

    private async Task InternalAsync(SearchResultDto result, AccessProfile profile, string text, Window window, CancellationToken ct)
    {
        // Items first: an item number or name opens the item with all its orders (round 3, batch A).
        var (page, size) = window.For(SearchKinds.Items);
        var items = await _orders.ItemsAsync(text, page, size, ct);
        result.Groups.Add(window.Group(SearchKinds.Items, items.Total, items.Items.Select(g => new SearchHitDto
        {
            Id = StableId(SearchKinds.Items, g.Key),
            Title = g.Key,
            Subtitle = g.Name,
            Orders = g.Orders,
            Link = $"/orders?item={Uri.EscapeDataString(g.Key)}"
        }).ToList()));

        (page, size) = window.For(SearchKinds.Orders);
        var orders = await _orders.SearchAsync(new OrderQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Orders, orders.Total, orders.Items.Select(o => new SearchHitDto
        {
            Id = o.Id,
            Title = o.OrderNo,
            Subtitle = Join(Item(o.ItemNo, o.ItemName), o.SupplierName ?? o.CustomerName),
            Status = o.Kind,
            SiteCode = o.SiteCode,
            // The order page: its inspections, defects, NCRs, complaints and photos (and Start inspection).
            Link = $"/orders/{o.Id}"
        }).ToList()));

        (page, size) = window.For(SearchKinds.Inspections);
        var inspections = await _inspections.ListAsync(new InspectionQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Inspections, inspections.Total, inspections.Items.Select(i => new SearchHitDto
        {
            Id = i.Id,
            Title = i.Number,
            Subtitle = Join(i.OrderNo, Item(i.ItemNo, i.ItemName), i.SupplierName ?? i.CustomerName),
            Status = i.Status,
            SiteCode = i.SiteCode,
            Link = $"/inspections/{i.Id}"
        }).ToList()));

        (page, size) = window.For(SearchKinds.Defects);
        var defects = await _defects.ListAsync(new DefectQuery { Q = text, Page = page, PageSize = size }, ct);
        var typeIds = defects.Items.Where(d => d.DefectTypeId.HasValue).Select(d => d.DefectTypeId!.Value).Distinct().ToList();
        var types = await _db.DefectTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, ct);
        result.Groups.Add(window.Group(SearchKinds.Defects, defects.Total, defects.Items.Select(d =>
        {
            var type = d.DefectTypeId is Guid id ? types.GetValueOrDefault(id) : null;
            var name = type is null ? null : LanguageCodes.Pick(profile.Language, type.Name, type.NameDa, type.NamePl, type.NameIt);
            return new SearchHitDto
            {
                Id = d.Id,
                Title = DefectTitle(name, d.Description),
                Subtitle = Join(d.InspectionNumber, Item(d.ItemNo, d.ItemName)),
                Status = d.Severity,
                SiteCode = d.SiteCode,
                Link = $"/inspections/{d.InspectionId}"
            };
        }).ToList()));

        // Round 3, batch A: NCRs, scoped like their register (sites).
        (page, size) = window.For(SearchKinds.Ncrs);
        var ncrs = await _ncrs.ListAsync(new NcrQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Ncrs, ncrs.Total, ncrs.Items.Select(n => new SearchHitDto
        {
            Id = n.Id,
            Title = n.Number,
            Subtitle = Join(n.OrderNo, Item(n.ItemNo, n.ItemName), n.SupplierName),
            Status = n.Status,
            SiteCode = n.SiteCode,
            Link = $"/ncr/{n.Id}"
        }).ToList()));

        (page, size) = window.For(SearchKinds.Capas);
        var capas = await _capas.ListAsync(new CapaQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Capas, capas.Total, capas.Items.Select(c => new SearchHitDto
        {
            Id = c.Id,
            Title = c.Number,
            Subtitle = Join(c.Title, c.SupplierName),
            Status = c.Status,
            SiteCode = c.SiteCode,
            Link = $"/capa/{c.Id}"
        }).ToList()));

        // Release 4, batch I: customer complaints and supplier self-inspections, scoped like their registers (sites).
        (page, size) = window.For(SearchKinds.Complaints);
        var complaints = await _complaints.ListAsync(new ComplaintQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Complaints, complaints.Total, complaints.Items.Select(c => new SearchHitDto
        {
            Id = c.Id,
            Title = c.Number,
            Subtitle = Join(c.CustomerName, Item(c.ItemNo, c.ItemName)),
            Status = c.Status,
            SiteCode = c.SiteCode,
            Link = $"/complaints/{c.Id}"
        }).ToList()));
        (page, size) = window.For(SearchKinds.SelfInspections);
        var selfInspections = await _selfInspections.ListAsync(new SelfInspectionQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(SelfInspectionGroup(window, selfInspections, internalUser: true));

        (page, size) = window.For(SearchKinds.Suppliers);
        var like = "%" + text + "%";
        var supplierQuery = _db.Suppliers.AsNoTracking().Where(s => EF.Functions.Like(s.Name, like) || EF.Functions.Like(s.Number, like));
        var suppliers = await supplierQuery.OrderBy(s => s.Name).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        var seesScorecard = profile.Has(AppRole.QcManager) || profile.Has(AppRole.Management) || profile.IsAdmin;
        result.Groups.Add(window.Group(SearchKinds.Suppliers, await supplierQuery.CountAsync(ct), suppliers.Select(s => new SearchHitDto
        {
            Id = s.Id,
            Title = s.Name,
            Subtitle = Join(s.Number, s.Country),
            Status = s.IsActive ? null : "Inactive",
            // The supplier page is part of the scorecard (QC managers, management, admins).
            Link = seesScorecard ? $"/suppliers/{s.Id}" : $"/inspections?supplier={s.Id}"
        }).ToList()));

        // Round 3, batch B: customers come from the customer list (number and name, per site); each
        // opens its orders at that site and links to its complaints. Before the first customer sync
        // the names on the orders are used, as in batch A.
        (page, size) = window.For(SearchKinds.Customers);
        var master = await _customers.SearchAsync(text, page, size, ct);
        if (master is not null)
        {
            result.Groups.Add(window.Group(SearchKinds.Customers, master.Total, master.Items.Select(c => new SearchHitDto
            {
                Id = c.Id,
                Title = c.Name,
                Subtitle = c.Number,
                SiteCode = c.SiteCode,
                Orders = c.Orders,
                Complaints = c.Complaints,
                ComplaintsLink = $"/complaints?site={c.SiteId}&customer={c.Id}&status=all",
                Link = $"/orders?customer={Uri.EscapeDataString(c.Name)}&site={c.SiteId}"
            }).ToList()));
        }
        else
        {
            var customers = await _orders.CustomersAsync(text, page, size, ct);
            result.Groups.Add(window.Group(SearchKinds.Customers, customers.Total, customers.Items.Select(g => new SearchHitDto
            {
                Id = StableId(SearchKinds.Customers, g.Key),
                Title = g.Key,
                Orders = g.Orders,
                Link = $"/orders?customer={Uri.EscapeDataString(g.Key)}"
            }).ToList()));
        }

        if (profile.IsAdmin)
        {
            // Checklists are managed by admins; other users meet them only inside an inspection.
            (page, size) = window.For(SearchKinds.Checklists);
            var templates = (await _templates.ListAsync(ct))
                .Where(t => t.Name.Contains(text, StringComparison.CurrentCultureIgnoreCase) || (t.Description ?? "").Contains(text, StringComparison.CurrentCultureIgnoreCase))
                .ToList();
            result.Groups.Add(window.Group(SearchKinds.Checklists, templates.Count, templates.Skip((page - 1) * size).Take(size).Select(t => new SearchHitDto
            {
                Id = t.Id,
                Title = $"{t.Name} v{t.Version}",
                Subtitle = t.Description,
                Status = t.Status,
                Link = $"/templates/{t.Id}"
            }).ToList()));
        }
    }

    private async Task SupplierAsync(SearchResultDto result, string text, Window window, CancellationToken ct)
    {
        var (page, size) = window.For(SearchKinds.Inspections);
        var inspections = await _portal.InspectionsAsync(new SupplierInspectionQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Inspections, inspections.Total, inspections.Items.Select(i => new SearchHitDto
        {
            Id = i.Id,
            Title = i.Number,
            Subtitle = Join(i.OrderNo, Item(i.ItemNo, i.ItemName)),
            Status = i.Status,
            Link = $"/inspections/{i.Id}"
        }).ToList()));
        (page, size) = window.For(SearchKinds.Capas);
        var capas = await _portal.CapasAsync(new SupplierCapaQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Capas, capas.Total, capas.Items.Select(c => new SearchHitDto
        {
            Id = c.Id,
            Title = c.Number,
            Subtitle = c.Title,
            Status = c.Status,
            Link = $"/capa/{c.Id}"
        }).ToList()));
        (page, size) = window.For(SearchKinds.Defects);
        var defects = await _portal.DefectsAsync(new SupplierDefectQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(window.Group(SearchKinds.Defects, defects.Total, defects.Items.Select(d => new SearchHitDto
        {
            Id = d.Id,
            Title = DefectTitle(d.DefectTypeName, d.Description),
            Subtitle = Join(d.InspectionNumber, Item(d.ItemNo, d.ItemName)),
            Status = d.Severity,
            Link = $"/inspections/{d.InspectionId}"
        }).ToList()));
        (page, size) = window.For(SearchKinds.SelfInspections);
        var selfInspections = await _selfInspections.SupplierListAsync(new SelfInspectionQuery { Q = text, Page = page, PageSize = size }, ct);
        result.Groups.Add(SelfInspectionGroup(window, selfInspections, internalUser: false));
    }

    private static SearchGroupDto SelfInspectionGroup(Window window, Paged<SelfInspectionListItemDto> page, bool internalUser) =>
        window.Group(SearchKinds.SelfInspections, page.Total, page.Items.Select(s => new SearchHitDto
        {
            Id = s.Id,
            Title = s.Number,
            // Supplier users see their own self-inspections: no supplier name or DAFA site code.
            Subtitle = internalUser ? Join(s.SupplierName, s.OrderNo, Item(s.ItemNo, s.ItemName)) : Join(s.OrderNo, Item(s.ItemNo, s.ItemName)),
            Status = s.Status,
            SiteCode = internalUser ? s.SiteCode : null,
            Link = $"/self-inspections/{s.Id}"
        }).ToList());

    /// <summary>A stable id for a hit that is not a row of its own (an item, a customer), so the app can key it.</summary>
    internal static Guid StableId(string kind, string key) => new(SHA256.HashData(Encoding.UTF8.GetBytes(kind + "|" + key)).AsSpan(0, 16));

    /// <summary>"Type: description", or just one of them when the other is empty or the same text.</summary>
    private static string DefectTitle(string? type, string? description)
    {
        if (string.IsNullOrWhiteSpace(type))
        {
            return description ?? "";
        }
        if (string.IsNullOrWhiteSpace(description) || string.Equals(type.Trim(), description.Trim(), StringComparison.CurrentCultureIgnoreCase))
        {
            return type;
        }
        return $"{type}: {description}";
    }

    /// <summary>The non-empty parts joined with " · ", or null.</summary>
    private static string? Join(params string?[] parts) => Joined(" · ", parts);

    /// <summary>Item number and name: "4711 Foam block".</summary>
    private static string? Item(string? number, string? name) => Joined(" ", number, name);

    private static string? Joined(string separator, params string?[] parts)
    {
        var list = parts.Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!.Trim()).ToList();
        return list.Count == 0 ? null : string.Join(separator, list);
    }
}

public static class SearchKinds
{
    public const string Inspections = "inspections";
    public const string Capas = "capas";
    public const string Defects = "defects";
    public const string Orders = "orders";
    public const string Suppliers = "suppliers";
    public const string Checklists = "checklists";
    public const string Complaints = "complaints";
    public const string SelfInspections = "selfInspections";
    /// <summary>Round 3, batch A.</summary>
    public const string Items = "items";
    public const string Customers = "customers";
    public const string Ncrs = "ncrs";
}
