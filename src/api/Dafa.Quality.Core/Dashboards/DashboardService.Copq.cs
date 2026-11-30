using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Dashboards;

/// <summary>
/// Cost of poor quality (T18): the cost of the defects of the inspections completed in the period
/// (the same defects as the Pareto), split by month, site, category, type, disposition, supplier
/// and product type, with labour and material apart. In the site currency when one site is
/// chosen, else in DKK (the amounts stored on each defect; see docs/DECISIONS.md).
/// </summary>
public sealed partial class DashboardService
{
    private sealed record Group(Guid? Id, string? Code, TextDto? Name, List<DefectRow> Rows);

    public async Task<CopqDashboardDto> GetCopqAsync(DashboardQuery query, CancellationToken ct)
    {
        var data = await LoadAsync(query, ct);
        var (local, currency) = await CurrencyAsync(query, ct);
        var period = data.Period;
        var defects = data.CurrentDefects;
        var current = Copq(defects, local);
        var previous = Copq(data.PreviousDefects, local);
        var dto = new CopqDashboardDto
        {
            From = period.From,
            To = period.To,
            PreviousFrom = period.PreviousFrom,
            PreviousTo = period.PreviousTo,
            Currency = currency,
            Current = current,
            Previous = previous,
            Inspections = data.Current.Count,
            CostPerInspection = PerInspection(current.Total, data.Current.Count),
            PreviousCostPerInspection = PerInspection(previous.Total, data.Previous.Count),
            Trend = Months(period).Select(m => new CopqPointDto
            {
                Month = m.Key,
                Copq = Copq(defects.Where(d => d.CompletedAt >= m.Start && d.CompletedAt < m.End), local)
            }).ToList()
        };

        var sites = await VisibleSitesAsync(query, data.Profile, ct);
        dto.Sites = Rank(sites.Select(s => new Group(s.Id, s.Code, new TextDto { En = s.Name }, defects.Where(d => d.SiteId == s.Id).ToList())), local, byQuantity: false, top: null);

        var typeIds = defects.Where(d => d.DefectTypeId.HasValue).Select(d => d.DefectTypeId!.Value).Distinct().ToList();
        var types = await _db.DefectTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, ct);
        var categoryIds = types.Values.Select(t => t.CategoryId).Distinct().ToList();
        var categories = await _db.DefectCategories.AsNoTracking().Where(c => categoryIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id, ct);
        Guid? CategoryOf(DefectRow d) =>
            d.DefectTypeId is Guid id && types.TryGetValue(id, out var t) && categories.ContainsKey(t.CategoryId) ? t.CategoryId : null;
        dto.Categories = Rank(defects.GroupBy(CategoryOf).Select(g =>
        {
            var c = g.Key is Guid id ? categories.GetValueOrDefault(id) : null;
            return new Group(g.Key, null, c is null ? null : Text(c), g.ToList());
        }), local, byQuantity: false, top: null);

        var typeGroups = defects.GroupBy(d => d.DefectTypeId).Select(g =>
        {
            var t = g.Key is Guid id ? types.GetValueOrDefault(id) : null;
            return new Group(g.Key, t?.Code, t is null ? null : Text(t), g.ToList());
        }).ToList();
        dto.TypesByCost = Rank(typeGroups, local, byQuantity: false, top: ParetoTop);
        dto.TypesByQuantity = Rank(typeGroups, local, byQuantity: true, top: ParetoTop);

        dto.Dispositions = Rank(defects.GroupBy(d => d.Disposition).Select(g => new Group(null, g.Key.ToString(), null, g.ToList())), local, byQuantity: false, top: null);

        var supplierIds = defects.Where(d => d.SupplierId.HasValue).Select(d => d.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, ct);
        dto.Suppliers = Rank(defects.GroupBy(d => d.SupplierId).Select(g =>
        {
            var s = g.Key is Guid id ? suppliers.GetValueOrDefault(id) : null;
            return new Group(s is null ? null : g.Key, s?.Number, s is null ? null : new TextDto { En = s.Name }, g.ToList());
        }), local, byQuantity: false, top: ParetoTop);

        var productTypeIds = defects.Where(d => d.ProductTypeId.HasValue).Select(d => d.ProductTypeId!.Value).Distinct().ToList();
        var productTypes = await _db.ProductTypes.AsNoTracking().Where(p => productTypeIds.Contains(p.Id)).ToDictionaryAsync(p => p.Id, ct);
        dto.ProductTypes = Rank(defects.GroupBy(d => d.ProductTypeId).Select(g =>
        {
            var p = g.Key is Guid id ? productTypes.GetValueOrDefault(id) : null;
            return new Group(p is null ? null : g.Key, p?.Code, p is null ? null : Text(p), g.ToList());
        }), local, byQuantity: false, top: null);
        return dto;
    }

    private static CopqSetDto Copq(IEnumerable<DefectRow> rows, bool local) => DashboardMath.Copq(rows.Select(r => r.Cost).ToList(), local);

    private static double? PerInspection(decimal total, int inspections) => inspections > 0 ? DashboardMath.Round((double)total / inspections, 2) : null;

    /// <summary>
    /// Groups ranked by cost (or quantity), then by number of defects and code; with `top`, the rest
    /// is one "other" row. Percent and cumulative percent are of the ranking measure.
    /// </summary>
    private static List<CopqRowDto> Rank(IEnumerable<Group> groups, bool local, bool byQuantity, int? top)
    {
        decimal Measure(CopqSetDto c) => byQuantity ? c.Quantity : c.Total;
        var ranked = groups
            .Select(g => new { Group = g, Copq = Copq(g.Rows, local) })
            .OrderByDescending(x => Measure(x.Copq))
            .ThenByDescending(x => x.Copq.Defects)
            .ThenBy(x => x.Group.Code ?? "~", StringComparer.Ordinal)
            .ThenBy(x => x.Group.Name?.En ?? "~", StringComparer.Ordinal)
            .ToList();
        var shown = top is int n ? ranked.Take(n).ToList() : ranked;
        var list = shown.Select(x => new CopqRowDto { Id = x.Group.Id, Code = x.Group.Code, Name = x.Group.Name, Copq = x.Copq }).ToList();
        if (top is int k && ranked.Count > k)
        {
            list.Add(new CopqRowDto { IsOther = true, Copq = Copq(ranked.Skip(k).SelectMany(x => x.Group.Rows), local) });
        }
        var total = list.Sum(r => Measure(r.Copq));
        decimal running = 0;
        foreach (var r in list)
        {
            running += Measure(r.Copq);
            r.Percent = DashboardMath.Percent((double)Measure(r.Copq), (double)total) ?? 0;
            r.CumulativePercent = DashboardMath.Percent((double)running, (double)total) ?? 0;
        }
        return list;
    }
}
