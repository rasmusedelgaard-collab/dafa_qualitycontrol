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
/// </summary>
public sealed class SearchService
{
    public const int MinLength = 2;
    public const int MaxLength = 100;
    public const int PerGroup = 5;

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

    public SearchService(IAppDbContext db, ICurrentUser currentUser, InspectionService inspections, CapaService capas, DefectService defects, OrderService orders,
        TemplateService templates, SupplierPortalService portal, Complaints.ComplaintService complaints, SelfInspections.SelfInspectionService selfInspections)
    {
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
    }

    public async Task<SearchResultDto> SearchAsync(string? q, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        var text = (q ?? "").Trim();
        if (text.Length > MaxLength)
        {
            text = text[..MaxLength];
        }
        var result = new SearchResultDto { Q = text };
        if (text.Length < MinLength)
        {
            return result;
        }
        if (profile.IsExternal)
        {
            // Supplier users: the supplier portal's own queries (403 for an unbound external user).
            await SupplierAsync(result, text, ct);
        }
        else
        {
            await InternalAsync(result, profile, text, ct);
        }
        result.Groups.RemoveAll(g => g.Total == 0);
        return result;
    }

    private async Task InternalAsync(SearchResultDto result, AccessProfile profile, string text, CancellationToken ct)
    {
        var inspections = await _inspections.ListAsync(new InspectionQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Inspections,
            Total = inspections.Total,
            Items = inspections.Items.Select(i => new SearchHitDto
            {
                Id = i.Id,
                Title = i.Number,
                Subtitle = Join(i.OrderNo, Item(i.ItemNo, i.ItemName), i.SupplierName ?? i.CustomerName),
                Status = i.Status,
                SiteCode = i.SiteCode,
                Link = $"/inspections/{i.Id}"
            }).ToList()
        });

        var capas = await _capas.ListAsync(new CapaQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Capas,
            Total = capas.Total,
            Items = capas.Items.Select(c => new SearchHitDto
            {
                Id = c.Id,
                Title = c.Number,
                Subtitle = Join(c.Title, c.SupplierName),
                Status = c.Status,
                SiteCode = c.SiteCode,
                Link = $"/capa/{c.Id}"
            }).ToList()
        });

        var defects = await _defects.ListAsync(new DefectQuery { Q = text, PageSize = PerGroup }, ct);
        var typeIds = defects.Items.Where(d => d.DefectTypeId.HasValue).Select(d => d.DefectTypeId!.Value).Distinct().ToList();
        var types = await _db.DefectTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, ct);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Defects,
            Total = defects.Total,
            Items = defects.Items.Select(d =>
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
            }).ToList()
        });

        // Release 4, batch I: customer complaints and supplier self-inspections, scoped like their registers (sites).
        var complaints = await _complaints.ListAsync(new ComplaintQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Complaints,
            Total = complaints.Total,
            Items = complaints.Items.Select(c => new SearchHitDto
            {
                Id = c.Id,
                Title = c.Number,
                Subtitle = Join(c.CustomerName, Item(c.ItemNo, c.ItemName)),
                Status = c.Status,
                SiteCode = c.SiteCode,
                Link = $"/complaints/{c.Id}"
            }).ToList()
        });
        var selfInspections = await _selfInspections.ListAsync(new SelfInspectionQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(SelfInspectionGroup(selfInspections, internalUser: true));

        var orders = await _orders.SearchAsync(new OrderQuery { Q = text, PageSize = PerGroup }, ct);
        var canInspect = profile.Has(AppRole.Inspector) || profile.Has(AppRole.ProductionUser) || profile.Has(AppRole.QcManager);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Orders,
            Total = orders.Total,
            Items = orders.Items.Select(o => new SearchHitDto
            {
                Id = o.Id,
                Title = o.OrderNo,
                Subtitle = Join(Item(o.ItemNo, o.ItemName), o.SupplierName ?? o.CustomerName),
                Status = o.Kind,
                SiteCode = o.SiteCode,
                // Inspectors start an inspection from the order; others see its inspections.
                Link = canInspect ? $"/inspect/new?order={o.Id}" : $"/inspections?q={Uri.EscapeDataString(o.OrderNo)}"
            }).ToList()
        });

        var like = "%" + text + "%";
        var supplierQuery = _db.Suppliers.AsNoTracking().Where(s => EF.Functions.Like(s.Name, like) || EF.Functions.Like(s.Number, like));
        var suppliers = await supplierQuery.OrderBy(s => s.Name).Take(PerGroup).ToListAsync(ct);
        var seesScorecard = profile.Has(AppRole.QcManager) || profile.Has(AppRole.Management) || profile.IsAdmin;
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Suppliers,
            Total = await supplierQuery.CountAsync(ct),
            Items = suppliers.Select(s => new SearchHitDto
            {
                Id = s.Id,
                Title = s.Name,
                Subtitle = Join(s.Number, s.Country),
                Status = s.IsActive ? null : "Inactive",
                // The supplier page is part of the scorecard (QC managers, management, admins).
                Link = seesScorecard ? $"/suppliers/{s.Id}" : $"/inspections?supplier={s.Id}"
            }).ToList()
        });

        if (profile.IsAdmin)
        {
            // Checklists are managed by admins; other users meet them only inside an inspection.
            var templates = (await _templates.ListAsync(ct))
                .Where(t => t.Name.Contains(text, StringComparison.CurrentCultureIgnoreCase) || (t.Description ?? "").Contains(text, StringComparison.CurrentCultureIgnoreCase))
                .ToList();
            result.Groups.Add(new SearchGroupDto
            {
                Kind = SearchKinds.Checklists,
                Total = templates.Count,
                Items = templates.Take(PerGroup).Select(t => new SearchHitDto
                {
                    Id = t.Id,
                    Title = $"{t.Name} v{t.Version}",
                    Subtitle = t.Description,
                    Status = t.Status,
                    Link = $"/templates/{t.Id}"
                }).ToList()
            });
        }
    }

    private async Task SupplierAsync(SearchResultDto result, string text, CancellationToken ct)
    {
        var inspections = await _portal.InspectionsAsync(new SupplierInspectionQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Inspections,
            Total = inspections.Total,
            Items = inspections.Items.Select(i => new SearchHitDto
            {
                Id = i.Id,
                Title = i.Number,
                Subtitle = Join(i.OrderNo, Item(i.ItemNo, i.ItemName)),
                Status = i.Status,
                Link = $"/inspections/{i.Id}"
            }).ToList()
        });
        var capas = await _portal.CapasAsync(new SupplierCapaQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Capas,
            Total = capas.Total,
            Items = capas.Items.Select(c => new SearchHitDto
            {
                Id = c.Id,
                Title = c.Number,
                Subtitle = c.Title,
                Status = c.Status,
                Link = $"/capa/{c.Id}"
            }).ToList()
        });
        var defects = await _portal.DefectsAsync(new SupplierDefectQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(new SearchGroupDto
        {
            Kind = SearchKinds.Defects,
            Total = defects.Total,
            Items = defects.Items.Select(d => new SearchHitDto
            {
                Id = d.Id,
                Title = DefectTitle(d.DefectTypeName, d.Description),
                Subtitle = Join(d.InspectionNumber, Item(d.ItemNo, d.ItemName)),
                Status = d.Severity,
                Link = $"/inspections/{d.InspectionId}"
            }).ToList()
        });
        var selfInspections = await _selfInspections.SupplierListAsync(new SelfInspectionQuery { Q = text, PageSize = PerGroup }, ct);
        result.Groups.Add(SelfInspectionGroup(selfInspections, internalUser: false));
    }

    private static SearchGroupDto SelfInspectionGroup(Paged<SelfInspectionListItemDto> page, bool internalUser) => new()
    {
        Kind = SearchKinds.SelfInspections,
        Total = page.Total,
        Items = page.Items.Select(s => new SearchHitDto
        {
            Id = s.Id,
            Title = s.Number,
            // Supplier users see their own self-inspections: no supplier name or DAFA site code.
            Subtitle = internalUser ? Join(s.SupplierName, s.OrderNo, Item(s.ItemNo, s.ItemName)) : Join(s.OrderNo, Item(s.ItemNo, s.ItemName)),
            Status = s.Status,
            SiteCode = internalUser ? s.SiteCode : null,
            Link = $"/self-inspections/{s.Id}"
        }).ToList()
    };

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
}
