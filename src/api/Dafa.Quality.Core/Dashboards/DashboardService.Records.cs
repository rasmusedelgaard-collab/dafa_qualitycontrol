using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Dashboards;

/// <summary>
/// Round 3, batch B: customer complaints and NCRs on the dashboards. The breakdowns (customer,
/// supplier, defect type) are grouped and counted in SQL; the KPIs, the monthly trend and the ages
/// come from one narrow projection per register (open now, or received/raised/closed since the
/// start of the previous period). Filters as on the quality dashboard: site, supplier (the one the
/// cause is attributed to), customer, item, product type (the item's, or the inspection's for an
/// NCR raised from one) and inspection type (NCRs raised from an inspection only).
/// </summary>
public sealed partial class DashboardService
{
    /// <summary>An NCR open for longer than this many days counts as overdue.</summary>
    public const int NcrOverdueDays = 30;

    private sealed record DateRow(string Status, bool IsOpen, DateOnly OpenedOn, DateTime? ClosedAt, bool Overdue, bool? Justified, DateTime? RespondedAt);

    private sealed record GroupCount(Guid? Id, string? Name, string? Code, int Count, int Open);

    public async Task<RecordsDashboardDto> GetRecordsAsync(DashboardQuery query, CancellationToken ct)
    {
        var profile = await AllowedAsync(query, ct);
        var period = PeriodOf(query);
        var today = Today;
        var previousStart = period.PreviousStart;
        var start = period.Start;
        var end = period.End;

        // ----- Complaints -----
        var complaints = ComplaintScope(query, profile);
        var previousFrom = period.PreviousFrom;
        var complaintDates = (await complaints
                .Where(c => c.Status != ComplaintStatus.Closed || c.ReceivedOn >= previousFrom
                    || (c.ClosedAt != null && c.ClosedAt >= previousStart) || (c.RespondedAt != null && c.RespondedAt >= previousStart))
                .Select(c => new { c.Status, c.ReceivedOn, c.ClosedAt, c.ResponseDue, c.Justified, c.RespondedAt })
                .ToListAsync(ct))
            .Select(c => new DateRow(c.Status.ToString(), c.Status != ComplaintStatus.Closed, c.ReceivedOn, c.ClosedAt,
                c.Status is ComplaintStatus.Open or ComplaintStatus.Investigating && c.ResponseDue < today, c.Justified, c.RespondedAt))
            .ToList();
        var inPeriod = complaints.Where(c => c.ReceivedOn >= period.From && c.ReceivedOn <= period.To);
        var byCustomer = (await inPeriod
                .GroupBy(c => new { c.CustomerId, c.CustomerName })
                .Select(g => new { g.Key.CustomerId, g.Key.CustomerName, Code = g.Max(c => c.CustomerNo), Count = g.Count(), Open = g.Count(c => c.Status != ComplaintStatus.Closed) })
                .ToListAsync(ct))
            .Select(g => new GroupCount(g.CustomerId, g.CustomerName, g.Code, g.Count, g.Open))
            .ToList();
        var complaintSuppliers = (await inPeriod
                .GroupBy(c => c.SupplierId)
                .Select(g => new { g.Key, Count = g.Count(), Open = g.Count(c => c.Status != ComplaintStatus.Closed) })
                .ToListAsync(ct))
            .Select(g => new GroupCount(g.Key, null, null, g.Count, g.Open))
            .ToList();
        var complaintTypes = await inPeriod
            .GroupBy(c => c.DefectTypeId)
            .Select(g => new { g.Key, Count = g.Count(), Open = g.Count(c => c.Status != ComplaintStatus.Closed) })
            .ToListAsync(ct);

        // ----- NCRs -----
        var ncrs = NcrScope(query, profile);
        var ncrDates = (await ncrs
                .Where(n => n.Status != NcrStatus.Closed || n.CreatedAt >= previousStart || (n.ClosedAt != null && n.ClosedAt >= previousStart))
                .Select(n => new { n.Status, n.CreatedAt, n.ClosedAt })
                .ToListAsync(ct))
            .Select(n =>
            {
                var opened = DateOnly.FromDateTime(n.CreatedAt);
                return new DateRow(n.Status.ToString(), n.Status != NcrStatus.Closed, opened, n.ClosedAt, n.Status != NcrStatus.Closed && today.DayNumber - opened.DayNumber > NcrOverdueDays, null, null);
            })
            .ToList();
        var ncrsInPeriod = ncrs.Where(n => n.CreatedAt >= start && n.CreatedAt < end);
        var ncrSuppliers = (await ncrsInPeriod
                .GroupBy(n => n.SupplierId)
                .Select(g => new { g.Key, Count = g.Count(), Open = g.Count(n => n.Status != NcrStatus.Closed) })
                .ToListAsync(ct))
            .Select(g => new GroupCount(g.Key, null, null, g.Count, g.Open))
            .ToList();
        var ncrTypes = (await (from n in ncrsInPeriod
                               join d in _db.Defects.AsNoTracking() on n.DefectId equals (Guid?)d.Id into defects
                               from d in defects.DefaultIfEmpty()
                               select new { TypeId = d == null ? null : d.DefectTypeId, n.Status })
                .GroupBy(x => x.TypeId)
                .Select(g => new { g.Key, Count = g.Count(), Open = g.Count(x => x.Status != NcrStatus.Closed) })
                .ToListAsync(ct))
            .Select(g => new GroupCount(g.Key, null, null, g.Count, g.Open))
            .ToList();

        // ----- Names, once for both registers -----
        var supplierIds = complaintSuppliers.Concat(ncrSuppliers).Where(g => g.Id.HasValue).Select(g => g.Id!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, ct);
        var typeIds = complaintTypes.Select(g => g.Key).Concat(ncrTypes.Select(g => g.Id)).Where(id => id.HasValue).Select(id => id!.Value).Distinct().ToList();
        var types = await _db.DefectTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, ct);
        var categoryIds = types.Values.Select(t => t.CategoryId).Distinct().ToList();
        var categories = await _db.DefectCategories.AsNoTracking().Where(c => categoryIds.Contains(c.Id)).ToDictionaryAsync(c => c.Id, ct);

        List<RecordGroupDto> SupplierRows(List<GroupCount> rows) => Top(rows.Select(g =>
        {
            var s = g.Id is Guid id ? suppliers.GetValueOrDefault(id) : null;
            return new RecordGroupDto { Id = s?.Id, Code = s?.Number, Name = s?.Name, Count = g.Count, Open = g.Open };
        }));

        var byCategory = complaintTypes
            .GroupBy(g => g.Key is Guid id && types.TryGetValue(id, out var t) ? t.CategoryId : (Guid?)null)
            .Select(g =>
            {
                var category = g.Key is Guid id ? categories.GetValueOrDefault(id) : null;
                return new RecordGroupDto
                {
                    Id = category?.Id,
                    Text = category is null ? null : Text(category),
                    Count = g.Sum(x => x.Count),
                    Open = g.Sum(x => x.Open)
                };
            });

        return new RecordsDashboardDto
        {
            From = period.From,
            To = period.To,
            PreviousFrom = period.PreviousFrom,
            PreviousTo = period.PreviousTo,
            Complaints = new ComplaintAnalyticsDto
            {
                Kpis = RecordKpis(complaintDates, period, withJustified: true),
                OpenByStatus = Ages(complaintDates, today, new[] { ComplaintStatus.Open, ComplaintStatus.Investigating, ComplaintStatus.Responded }.Select(s => s.ToString())),
                ByCustomer = Top(byCustomer.Select(g => new RecordGroupDto { Id = g.Id, Code = g.Code, Name = g.Name, Count = g.Count, Open = g.Open })),
                BySupplier = SupplierRows(complaintSuppliers),
                ByCategory = Top(byCategory),
                Trend = RecordTrend(complaintDates, period)
            },
            Ncrs = new NcrAnalyticsDto
            {
                Kpis = RecordKpis(ncrDates, period, withJustified: false),
                OpenByStatus = Ages(ncrDates, today, new[] { NcrStatus.Open, NcrStatus.InReview, NcrStatus.Decided }.Select(s => s.ToString())),
                BySupplier = SupplierRows(ncrSuppliers),
                ByDefectType = Top(ncrTypes.Select(g =>
                {
                    var type = g.Id is Guid id ? types.GetValueOrDefault(id) : null;
                    return new RecordGroupDto { Id = type?.Id, Code = type?.Code, Text = type is null ? null : Text(type), Count = g.Count, Open = g.Open };
                })),
                Trend = RecordTrend(ncrDates, period)
            }
        };
    }

    /// <summary>The complaints the filters select (any date).</summary>
    private IQueryable<Complaint> ComplaintScope(DashboardQuery query, AccessProfile profile)
    {
        var q = _db.Complaints.AsNoTracking();
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(c => ids.Contains(c.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(c => c.SiteId == siteId);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(c => c.SupplierId == supplierId);
        }
        if (query.CustomerId is Guid customerId)
        {
            q = q.Where(c => c.CustomerId == customerId);
        }
        if (!string.IsNullOrWhiteSpace(query.ItemNo))
        {
            var itemNo = query.ItemNo.Trim();
            q = q.Where(c => c.ItemNo == itemNo);
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            q = q.Where(c => _db.Items.Any(i => i.Number == c.ItemNo && _db.ProductTypes.Any(p => p.Id == productTypeId && p.Code == i.ProductTypeCode)));
        }
        return q;
    }

    /// <summary>The NCRs the filters select (any date).</summary>
    private IQueryable<Ncr> NcrScope(DashboardQuery query, AccessProfile profile)
    {
        var q = _db.Ncrs.AsNoTracking();
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(n => ids.Contains(n.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(n => n.SiteId == siteId);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(n => n.SupplierId == supplierId);
        }
        if (query.CustomerId is Guid customerId)
        {
            q = q.Where(n => _db.Complaints.Any(c => c.NcrId == n.Id && c.CustomerId == customerId));
        }
        if (!string.IsNullOrWhiteSpace(query.ItemNo))
        {
            var itemNo = query.ItemNo.Trim();
            q = q.Where(n => n.ItemNo == itemNo);
        }
        if (query.InspectionTypeId is Guid typeId)
        {
            q = q.Where(n => _db.Inspections.Any(i => i.Id == n.InspectionId && i.InspectionTypeId == typeId));
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            q = q.Where(n => n.InspectionId != null
                ? _db.Inspections.Any(i => i.Id == n.InspectionId && i.ProductTypeId == productTypeId)
                : _db.Items.Any(i => i.Number == n.ItemNo && _db.ProductTypes.Any(p => p.Id == productTypeId && p.Code == i.ProductTypeCode)));
        }
        return q;
    }

    /// <summary>NCRs raised and complaints received in the period per supplier, for the scorecard (two grouped queries).</summary>
    private async Task<(Dictionary<Guid, int> Ncrs, Dictionary<Guid, int> Complaints)> RecordCountsBySupplierAsync(DashboardQuery query, AccessProfile profile, Period period, CancellationToken ct)
    {
        var start = period.Start;
        var end = period.End;
        var ncrs = await NcrScope(query, profile)
            .Where(n => n.SupplierId != null && n.CreatedAt >= start && n.CreatedAt < end)
            .GroupBy(n => n.SupplierId!.Value)
            .Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.Key, g => g.Count, ct);
        var from = period.From;
        var to = period.To;
        var complaints = await ComplaintScope(query, profile)
            .Where(c => c.SupplierId != null && c.ReceivedOn >= from && c.ReceivedOn <= to)
            .GroupBy(c => c.SupplierId!.Value)
            .Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.Key, g => g.Count, ct);
        return (ncrs, complaints);
    }

    private static RecordKpisDto RecordKpis(List<DateRow> rows, Period period, bool withJustified)
    {
        var start = period.Start;
        var end = period.End;
        var previousStart = period.PreviousStart;
        var closed = rows.Where(r => r.ClosedAt is DateTime at && at >= start && at < end).ToList();
        var answered = rows.Where(r => r.RespondedAt is DateTime at && at >= start && at < end).ToList();
        return new RecordKpisDto
        {
            Opened = rows.Count(r => r.OpenedOn >= period.From && r.OpenedOn <= period.To),
            PreviousOpened = rows.Count(r => r.OpenedOn >= period.PreviousFrom && r.OpenedOn <= period.PreviousTo),
            Closed = closed.Count,
            PreviousClosed = rows.Count(r => r.ClosedAt is DateTime at && at >= previousStart && at < start),
            Open = rows.Count(r => r.IsOpen),
            Overdue = rows.Count(r => r.Overdue),
            AvgDaysToClose = closed.Count == 0 ? null
                : Math.Round(closed.Average(r => Math.Max(0, DateOnly.FromDateTime(r.ClosedAt!.Value).DayNumber - r.OpenedOn.DayNumber)), 1),
            JustifiedRate = !withJustified || answered.Count == 0 ? null : Math.Round(100.0 * answered.Count(r => r.Justified == true) / answered.Count, 1)
        };
    }

    /// <summary>The open records of each status by age in days.</summary>
    private static List<RecordAgeRowDto> Ages(List<DateRow> rows, DateOnly today, IEnumerable<string> statuses) =>
        statuses.Select(status =>
        {
            var ages = rows.Where(r => r.IsOpen && r.Status == status).Select(r => today.DayNumber - r.OpenedOn.DayNumber).ToList();
            return new RecordAgeRowDto
            {
                Status = status,
                Days0To30 = ages.Count(a => a <= 30),
                Days31To90 = ages.Count(a => a > 30 && a <= 90),
                Over90 = ages.Count(a => a > 90),
                Total = ages.Count
            };
        }).ToList();

    private static List<RecordMonthDto> RecordTrend(List<DateRow> rows, Period period) =>
        Months(period).Select(m =>
        {
            var first = DateOnly.FromDateTime(m.Start);
            var next = DateOnly.FromDateTime(m.End);
            return new RecordMonthDto
            {
                Month = m.Key,
                Opened = rows.Count(r => r.OpenedOn >= first && r.OpenedOn < next && r.OpenedOn >= period.From && r.OpenedOn <= period.To),
                Closed = rows.Count(r => r.ClosedAt is DateTime at && at >= m.Start && at < m.End && at >= period.Start && at < period.End)
            };
        }).ToList();

    /// <summary>Largest first; after the top 10 the rest is one "other" row.</summary>
    private static List<RecordGroupDto> Top(IEnumerable<RecordGroupDto> rows)
    {
        var ranked = rows.OrderByDescending(r => r.Count).ThenBy(r => r.Code ?? r.Name ?? r.Text?.En ?? "~", StringComparer.Ordinal).ToList();
        var top = ranked.Take(ParetoTop).ToList();
        var rest = ranked.Skip(ParetoTop).ToList();
        if (rest.Count > 0)
        {
            top.Add(new RecordGroupDto { IsOther = true, Count = rest.Sum(r => r.Count), Open = rest.Sum(r => r.Open) });
        }
        return top;
    }

    /// <summary>Round 3, batch B: the item filter's choices (active items of the item master, for internal dashboard users).</summary>
    public async Task<List<DashboardItemDto>> ItemsAsync(CancellationToken ct)
    {
        await AllowedAsync(new DashboardQuery(), ct);
        return await _db.Items.AsNoTracking()
            .Where(i => i.IsActive)
            .OrderBy(i => i.Number)
            .Take(MasterData.CustomerService.MaxLookup)
            .Select(i => new DashboardItemDto { Number = i.Number, Name = i.Name })
            .ToListAsync(ct);
    }
}
