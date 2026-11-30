using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Dashboards;

/// <summary>
/// Supplier scorecard (T18): per supplier, its completed inspections (pass rate, first-pass yield,
/// defects per 100 units), the defects attributed to it by severity and their cost, its open and
/// overdue CAPAs and a score (formula in DashboardMath.SupplierScore and docs/DECISIONS.md).
/// </summary>
public sealed partial class DashboardService
{
    public async Task<SupplierScorecardDto> GetSuppliersAsync(DashboardQuery query, CancellationToken ct)
    {
        var data = await LoadAsync(query, ct);
        var (local, currency) = await CurrencyAsync(query, ct);
        var capas = await CapaRowsAsync(query, data.Profile, data.Period, ct);
        var ids = data.Current.Select(r => r.SupplierId)
            .Concat(data.CurrentDefects.Select(d => d.SupplierId))
            .Concat(capas.Where(c => c.Capa.Status != CapaStatus.Closed).Select(c => c.SupplierId))
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => ids.Contains(s.Id)).ToListAsync(ct);
        var today = Today;
        return new SupplierScorecardDto
        {
            From = data.Period.From,
            To = data.Period.To,
            Currency = currency,
            Suppliers = suppliers
                .Select(s => Score(s, data.Current, data.CurrentDefects, capas, local, today))
                .OrderBy(s => s.Name, StringComparer.CurrentCulture)
                .ToList()
        };
    }

    /// <summary>One supplier: its score, the previous period, a monthly trend and its top defects.</summary>
    public async Task<SupplierDetailDto> GetSupplierAsync(Guid supplierId, DashboardQuery filters, CancellationToken ct)
    {
        var query = new DashboardQuery
        {
            From = filters.From,
            To = filters.To,
            SiteId = filters.SiteId,
            InspectionTypeId = filters.InspectionTypeId,
            ProductTypeId = filters.ProductTypeId,
            SupplierId = supplierId
        };
        var data = await LoadAsync(query, ct);
        var supplier = await _db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == supplierId, ct)
            ?? throw new NotFoundException("The supplier was not found.");
        var (local, currency) = await CurrencyAsync(query, ct);
        var capas = await CapaRowsAsync(query, data.Profile, data.Period, ct);
        var period = data.Period;
        return new SupplierDetailDto
        {
            From = period.From,
            To = period.To,
            PreviousFrom = period.PreviousFrom,
            PreviousTo = period.PreviousTo,
            Currency = currency,
            Current = Score(supplier, data.Current, data.CurrentDefects, capas, local, Today),
            Previous = Kpis(data.Previous),
            PreviousCopq = Copq(data.PreviousDefects, local).Total,
            Trend = Months(period).Select(m =>
            {
                var defects = data.CurrentDefects.Where(d => d.CompletedAt >= m.Start && d.CompletedAt < m.End).ToList();
                return new SupplierTrendPointDto
                {
                    Month = m.Key,
                    Kpis = Kpis(data.Current.Where(r => r.Kpi.CompletedAt >= m.Start && r.Kpi.CompletedAt < m.End)),
                    DefectQuantity = defects.Sum(d => d.Quantity),
                    Copq = Copq(defects, local).Total
                };
            }).ToList(),
            TopDefects = await ParetoAsync(data.CurrentDefects, ct)
        };
    }

    private static SupplierScoreDto Score(Supplier s, List<Row> rows, List<DefectRow> defects, List<CapaRow> capas, bool local, DateOnly today)
    {
        var kpis = Kpis(rows.Where(r => r.SupplierId == s.Id));
        var mine = defects.Where(d => d.SupplierId == s.Id).ToList();
        var open = capas.Where(c => c.SupplierId == s.Id && c.Capa.Status != CapaStatus.Closed).ToList();
        var critical = mine.Count(d => d.Severity == Severity.Critical);
        var overdue = open.Count(c => c.Capa.DueDate < today);
        var score = DashboardMath.SupplierScore(kpis.PassRate, critical, overdue);
        return new SupplierScoreDto
        {
            SupplierId = s.Id,
            Number = s.Number,
            Name = s.Name,
            Kpis = kpis,
            Critical = critical,
            Major = mine.Count(d => d.Severity == Severity.Major),
            Minor = mine.Count(d => d.Severity == Severity.Minor),
            DefectQuantity = mine.Sum(d => d.Quantity),
            Copq = Copq(mine, local).Total,
            OpenCapas = open.Count,
            OverdueCapas = overdue,
            Score = score,
            Rating = DashboardMath.SupplierRating(score)
        };
    }
}
