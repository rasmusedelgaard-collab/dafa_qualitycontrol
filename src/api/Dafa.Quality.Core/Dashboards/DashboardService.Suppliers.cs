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
        var self = await SelfInspectionScoresAsync(query, data.Profile, data.Period, ct);
        var (ncrs, complaints) = await RecordCountsBySupplierAsync(query, data.Profile, data.Period, ct);
        var ids = data.Current.Select(r => r.SupplierId)
            .Concat(data.CurrentDefects.Select(d => d.SupplierId))
            .Concat(self.Keys.Select(k => (Guid?)k))
            .Concat(ncrs.Keys.Select(k => (Guid?)k))
            .Concat(complaints.Keys.Select(k => (Guid?)k))
            .Concat(capas.Where(c => c.Capa.Status != CapaStatus.Closed).Select(c => c.SupplierId))
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => ids.Contains(s.Id)).ToListAsync(ct);
        var today = Today;
        // Release 4 (E1): the rows grouped by supplier once, not filtered again for every supplier.
        var rowsBy = data.Current.Where(r => r.SupplierId.HasValue).ToLookup(r => r.SupplierId!.Value);
        var defectsBy = data.CurrentDefects.Where(d => d.SupplierId.HasValue).ToLookup(d => d.SupplierId!.Value);
        var capasBy = capas.Where(c => c.SupplierId.HasValue).ToLookup(c => c.SupplierId!.Value);
        return new SupplierScorecardDto
        {
            From = data.Period.From,
            To = data.Period.To,
            Currency = currency,
            Suppliers = suppliers
                .Select(s => WithRecords(WithSelf(Score(s, rowsBy[s.Id], defectsBy[s.Id], capasBy[s.Id], local, today), self), ncrs, complaints))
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
            SupplierId = supplierId,
            CustomerId = filters.CustomerId,
            ItemNo = filters.ItemNo
        };
        var data = await LoadAsync(query, ct);
        var supplier = await _db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == supplierId, ct)
            ?? throw new NotFoundException("The supplier was not found.");
        var (local, currency) = await CurrencyAsync(query, ct);
        var capas = await CapaRowsAsync(query, data.Profile, data.Period, ct);
        var self = await SelfInspectionScoresAsync(query, data.Profile, data.Period, ct);
        var (ncrs, complaints) = await RecordCountsBySupplierAsync(query, data.Profile, data.Period, ct);
        var period = data.Period;
        return new SupplierDetailDto
        {
            From = period.From,
            To = period.To,
            PreviousFrom = period.PreviousFrom,
            PreviousTo = period.PreviousTo,
            Currency = currency,
            Current = WithRecords(WithSelf(Score(supplier, data.Current, data.CurrentDefects, capas, local, Today), self), ncrs, complaints),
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

    private static SupplierScoreDto Score(Supplier s, IEnumerable<Row> rows, IEnumerable<DefectRow> defects, IEnumerable<CapaRow> capas, bool local, DateOnly today)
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

    private static SupplierScoreDto WithSelf(SupplierScoreDto score, Dictionary<Guid, SelfInspectionScoreDto> self)
    {
        score.SelfInspections = self.GetValueOrDefault(score.SupplierId);
        return score;
    }

    /// <summary>Round 3, batch B: the supplier's NCRs and complaints of the period (shown, not in the score).</summary>
    private static SupplierScoreDto WithRecords(SupplierScoreDto score, Dictionary<Guid, int> ncrs, Dictionary<Guid, int> complaints)
    {
        score.Ncrs = ncrs.GetValueOrDefault(score.SupplierId);
        score.Complaints = complaints.GetValueOrDefault(score.SupplierId);
        return score;
    }

    /// <summary>
    /// Release 4 (P15): the self-inspections DAFA reviewed in the period, per supplier, shown apart
    /// from the score (they do not enter the formula). A disagreement is an accepted self-inspection
    /// whose incoming inspection then failed.
    /// </summary>
    private async Task<Dictionary<Guid, SelfInspectionScoreDto>> SelfInspectionScoresAsync(DashboardQuery query, Abstractions.AccessProfile profile, Period period, CancellationToken ct)
    {
        var q = _db.SupplierInspections.AsNoTracking()
            .Where(s => (s.Status == SelfInspectionStatus.Accepted || s.Status == SelfInspectionStatus.Rejected)
                && s.ReviewedAt != null && s.ReviewedAt >= period.Start && s.ReviewedAt < period.End);
        if (!profile.SeesAllSites)
        {
            var siteIds = profile.SiteIds.ToList();
            q = q.Where(s => siteIds.Contains(s.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(s => s.SiteId == siteId);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(s => s.SupplierId == supplierId);
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            q = q.Where(s => s.ProductTypeId == productTypeId);
        }
        if (!string.IsNullOrWhiteSpace(query.ItemNo))
        {
            var itemNo = query.ItemNo.Trim();
            q = q.Where(s => s.ItemNo == itemNo);
        }
        if (query.CustomerId is not null)
        {
            // A self-inspection belongs to a supplier's lot, not to a customer.
            return new Dictionary<Guid, SelfInspectionScoreDto>();
        }
        var rows = await q.Select(s => new
        {
            s.SupplierId,
            s.Status,
            Failed = s.UsedByInspectionId != null && _db.Inspections.Any(i => i.Id == s.UsedByInspectionId && i.Result == InspectionResult.Fail)
        }).ToListAsync(ct);
        return rows.GroupBy(r => r.SupplierId).ToDictionary(g => g.Key, g =>
        {
            var accepted = g.Count(r => r.Status == SelfInspectionStatus.Accepted);
            var reviewed = g.Count();
            return new SelfInspectionScoreDto
            {
                Reviewed = reviewed,
                Accepted = accepted,
                Rejected = reviewed - accepted,
                AcceptanceRate = reviewed == 0 ? null : Math.Round(100.0 * accepted / reviewed, 1),
                Disagreements = g.Count(r => r.Status == SelfInspectionStatus.Accepted && r.Failed)
            };
        });
    }
}
