using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Dashboards;

/// <summary>
/// Dashboards for QC managers (their sites), Management and Admin (all sites): quality KPIs (R1),
/// cost of poor quality and the supplier scorecard (T18), complaints and NCRs (round 3, batch B).
/// Filters: period, site, inspection type, product type, supplier, customer and item. Rows are loaded with a narrow projection and aggregated in memory:
/// SQLite cannot sum decimals, and the period is capped so the set stays small.
/// </summary>
public sealed partial class DashboardService
{
    /// <summary>Longest period (24 months plus a leap day).</summary>
    public const int MaxDays = 732;
    public const int ParetoTop = 10;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly IClock _clock;

    public DashboardService(IAppDbContext db, ICurrentUser currentUser, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _clock = clock;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    private sealed record Row(Guid Id, Guid SiteId, Guid InspectorId, Guid? SupplierId, KpiInput Kpi, decimal? Score = null);

    private sealed record OpenRow(Guid SiteId, Guid InspectorId, InspectionStatus Status);

    /// <summary>A defect of a completed inspection, placed in time by the inspection's completion.</summary>
    private sealed record DefectRow(
        Guid InspectionId,
        Guid SiteId,
        Guid? DefectTypeId,
        Guid? SupplierId,
        Guid? ProductTypeId,
        Severity Severity,
        Disposition Disposition,
        DateTime CompletedAt,
        CopqInput Cost)
    {
        public decimal Quantity => Cost.Quantity;
    }

    private sealed record CapaRow(Guid? SupplierId, CapaInput Capa);

    private sealed record Period(DateOnly From, DateOnly To, DateOnly PreviousFrom, DateOnly PreviousTo)
    {
        public DateTime Start => From.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        public DateTime End => To.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        public DateTime PreviousStart => PreviousFrom.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
    }

    private sealed record Month(string Key, DateTime Start, DateTime End);

    /// <summary>Everything the dashboards are computed from, for the period and the one before.</summary>
    private sealed class Data
    {
        public AccessProfile Profile { get; init; } = null!;
        public Period Period { get; init; } = null!;
        /// <summary>Completed inspections (supplier filter: the inspection's supplier).</summary>
        public List<Row> Current { get; init; } = new();
        public List<Row> Previous { get; init; } = new();
        /// <summary>Release 4 (P01): completed re-inspections in the period (kept out of the first-time KPIs).</summary>
        public List<Row> CurrentReinspections { get; init; } = new();
        /// <summary>Their defects (supplier filter: the supplier the defect is attributed to).</summary>
        public List<DefectRow> CurrentDefects { get; init; } = new();
        public List<DefectRow> PreviousDefects { get; init; } = new();
    }

    public async Task<QualityDashboardDto> GetAsync(DashboardQuery query, CancellationToken ct)
    {
        var data = await LoadAsync(query, ct);
        var period = data.Period;
        var current = data.Current;
        var currentDefects = data.CurrentDefects;

        var open = (await Scope(query, data.Profile, bySupplier: true).Where(i => i.Status == InspectionStatus.Draft || i.Status == InspectionStatus.InProgress
                || i.Status == InspectionStatus.Submitted || i.Status == InspectionStatus.SecondApproval || i.Status == InspectionStatus.Returned)
            .Select(i => new { i.SiteId, i.InspectorId, i.Status })
            .ToListAsync(ct))
            .Select(i => new OpenRow(i.SiteId, i.InspectorId, i.Status))
            .ToList();

        var capas = await CapaRowsAsync(query, data.Profile, period, ct);
        var dto = new QualityDashboardDto
        {
            From = period.From,
            To = period.To,
            PreviousFrom = period.PreviousFrom,
            PreviousTo = period.PreviousTo,
            Current = Kpis(current),
            Previous = Kpis(data.Previous),
            Score = new ScoreKpiDto
            {
                Scored = current.Count(r => r.Score.HasValue),
                Average = AverageScore(current),
                PreviousScored = data.Previous.Count(r => r.Score.HasValue),
                PreviousAverage = AverageScore(data.Previous)
            },
            Open = Workload(open),
            Trend = Months(period).Select(m => new TrendPointDto
            {
                Month = m.Key,
                Kpis = Kpis(current.Where(r => r.Kpi.CompletedAt >= m.Start && r.Kpi.CompletedAt < m.End))
            }).ToList(),
            Pareto = await ParetoAsync(currentDefects, ct),
            Severity = new[] { Severity.Critical, Severity.Major, Severity.Minor }.Select(s => new SeverityRowDto
            {
                Severity = s.ToString(),
                Count = currentDefects.Count(d => d.Severity == s),
                Quantity = currentDefects.Where(d => d.Severity == s).Sum(d => d.Quantity)
            }).ToList(),
            Results = new ResultSplitDto
            {
                Pass = current.Count(r => r.Kpi.Result == InspectionResult.Pass),
                ConditionalPass = current.Count(r => r.Kpi.Result == InspectionResult.ConditionalPass),
                Fail = current.Count(r => r.Kpi.Result == InspectionResult.Fail)
            },
            Capas = DashboardMath.Capas(capas.Select(c => c.Capa).ToList(), Today, period.Start, period.End),
            Reinspections = Reinspections(data.CurrentReinspections)
        };

        var sites = await VisibleSitesAsync(query, data.Profile, ct);
        dto.Sites = sites.Select(s => new SiteKpiDto
        {
            SiteId = s.Id,
            SiteCode = s.Code,
            SiteName = s.Name,
            Kpis = Kpis(current.Where(r => r.SiteId == s.Id)),
            Open = Workload(open.Where(o => o.SiteId == s.Id))
        }).ToList();

        var inspectorIds = open.Select(o => o.InspectorId).Concat(current.Select(r => r.InspectorId)).Distinct().ToList();
        var names = await _db.Users.AsNoTracking().Where(u => inspectorIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        // Grouped once (Release 4, E1), not counted again over every row for every inspector.
        var openBy = open.ToLookup(o => o.InspectorId);
        var completedBy = current.GroupBy(r => r.InspectorId).ToDictionary(g => g.Key, g => g.Count());
        dto.Inspectors = inspectorIds.Select(id => new InspectorWorkloadDto
        {
            UserId = id,
            Name = names.GetValueOrDefault(id, ""),
            InProgress = openBy[id].Count(o => o.Status == InspectionStatus.Draft || o.Status == InspectionStatus.InProgress),
            WaitingApproval = openBy[id].Count(o => o.Status == InspectionStatus.Submitted || o.Status == InspectionStatus.SecondApproval),
            Returned = openBy[id].Count(o => o.Status == InspectionStatus.Returned),
            Completed = completedBy.GetValueOrDefault(id)
        })
            .OrderByDescending(w => w.InProgress + w.WaitingApproval + w.Returned + w.Completed)
            .ThenBy(w => w.Name, StringComparer.CurrentCulture)
            .Take(100)
            .ToList();
        return dto;
    }

    /// <summary>Release 4 (P01): re-inspections completed in the period and how many passed (Pass or Conditional pass).</summary>
    private static ReinspectionStatsDto Reinspections(IReadOnlyCollection<Row> rows)
    {
        var passed = rows.Count(r => r.Kpi.Result is InspectionResult.Pass or InspectionResult.ConditionalPass);
        return new ReinspectionStatsDto
        {
            Completed = rows.Count,
            Passed = passed,
            PassRate = DashboardMath.Percent(passed, rows.Count)
        };
    }

    // ----- Loading -----

    private async Task<Data> LoadAsync(DashboardQuery query, CancellationToken ct)
    {
        var profile = await AllowedAsync(query, ct);
        var period = PeriodOf(query);
        var previousStart = period.PreviousStart;
        var end = period.End;
        var start = period.Start;

        // Without the supplier filter: a defect can be attributed to a supplier on any inspection.
        var completedQuery = Scope(query, profile, bySupplier: false).Where(i => (i.Status == InspectionStatus.Approved || i.Status == InspectionStatus.Closed)
            && i.ApprovedAt != null && i.ApprovedAt >= previousStart && i.ApprovedAt < end);
        var raw = await completedQuery
            .Select(i => new { i.Id, i.SiteId, i.InspectorId, i.SupplierId, i.ProductTypeId, i.Result, i.ReturnCount, i.CreatedAt, i.SubmittedAt, i.ApprovedAt, i.ApprovedById, i.LotSize, i.SampleSize, i.Score, i.OriginalInspectionId })
            .ToListAsync(ct);
        var rawDefects = await _db.Defects.AsNoTracking()
            .Where(d => completedQuery.Any(i => i.Id == d.InspectionId))
            .Select(d => new { d.InspectionId, d.SiteId, d.DefectTypeId, d.SupplierId, d.Severity, d.Disposition, d.Quantity, d.Hours, d.HourlyRate, d.CostTotal, d.CostDkk })
            .ToListAsync(ct);

        var supplierId = query.SupplierId;
        var byId = raw.ToDictionary(i => i.Id);
        var defectQty = rawDefects.GroupBy(d => d.InspectionId).ToDictionary(g => g.Key, g => g.Sum(d => d.Quantity));
        var all = raw
            .Where(i => supplierId == null || i.SupplierId == supplierId)
            .Select(i => (Reinspection: i.OriginalInspectionId != null, Row: new Row(i.Id, i.SiteId, i.InspectorId, i.SupplierId, new KpiInput(
                i.Result,
                i.ReturnCount > 0,
                i.CreatedAt,
                i.SubmittedAt,
                i.ApprovedAt!.Value,
                i.ApprovedById != null,
                i.SampleSize > 0 ? i.SampleSize : i.LotSize,
                defectQty.GetValueOrDefault(i.Id)), i.Score)))
            .ToList();
        // Release 4 (P01): the first-time KPIs (pass rate, first-pass yield, supplier score) count the
        // original inspection of a lot; re-inspections after rework or sorting are counted apart.
        var rows = all.Where(x => !x.Reinspection).Select(x => x.Row).ToList();
        var reinspections = all.Where(x => x.Reinspection && x.Row.Kpi.CompletedAt >= start).Select(x => x.Row).ToList();
        var defects = new List<DefectRow>();
        foreach (var d in rawDefects)
        {
            if ((supplierId != null && d.SupplierId != supplierId) || !byId.TryGetValue(d.InspectionId, out var i))
            {
                continue;
            }
            defects.Add(new DefectRow(d.InspectionId, d.SiteId, d.DefectTypeId, d.SupplierId, i.ProductTypeId, d.Severity, d.Disposition, i.ApprovedAt!.Value,
                new CopqInput(d.Quantity, d.Hours, d.HourlyRate, d.CostTotal, d.CostDkk)));
        }
        return new Data
        {
            Profile = profile,
            Period = period,
            Current = rows.Where(r => r.Kpi.CompletedAt >= start).ToList(),
            Previous = rows.Where(r => r.Kpi.CompletedAt < start).ToList(),
            CurrentReinspections = reinspections,
            CurrentDefects = defects.Where(d => d.CompletedAt >= start).ToList(),
            PreviousDefects = defects.Where(d => d.CompletedAt < start).ToList()
        };
    }

    /// <summary>
    /// CAPAs not closed now, plus those closed in the period. Filters: site, the CAPA's supplier, and
    /// inspection type and product type through the inspection the CAPA was raised from.
    /// </summary>
    private async Task<List<CapaRow>> CapaRowsAsync(DashboardQuery query, AccessProfile profile, Period period, CancellationToken ct)
    {
        var q = _db.Capas.AsNoTracking();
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
        if (query.InspectionTypeId is Guid typeId)
        {
            q = q.Where(c => _db.Inspections.Any(i => i.Id == c.InspectionId && i.InspectionTypeId == typeId));
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            q = q.Where(c => _db.Inspections.Any(i => i.Id == c.InspectionId && i.ProductTypeId == productTypeId));
        }
        if (query.CustomerId is not null || !string.IsNullOrWhiteSpace(query.ItemNo))
        {
            var inspections = Scope(query, profile, bySupplier: false);
            q = q.Where(c => inspections.Any(i => i.Id == c.InspectionId));
        }
        var start = period.Start;
        var end = period.End;
        var rows = await q.Where(c => c.Status != CapaStatus.Closed || (c.ClosedAt != null && c.ClosedAt >= start && c.ClosedAt < end))
            .Select(c => new { c.SupplierId, c.Status, c.DueDate, c.CreatedAt, c.ClosedAt })
            .ToListAsync(ct);
        return rows.Select(c => new CapaRow(c.SupplierId, new CapaInput(c.Status, c.DueDate, c.CreatedAt, c.ClosedAt))).ToList();
    }

    /// <summary>Amounts in the site's currency when one site is chosen, else in DKK.</summary>
    private async Task<(bool Local, string Currency)> CurrencyAsync(DashboardQuery query, CancellationToken ct)
    {
        if (query.SiteId is Guid siteId)
        {
            var currency = await _db.Sites.AsNoTracking().Where(s => s.Id == siteId).Select(s => s.Currency).FirstOrDefaultAsync(ct);
            if (!string.IsNullOrEmpty(currency))
            {
                return (true, currency);
            }
        }
        return (false, "DKK");
    }

    // ----- Helpers -----

    private async Task<AccessProfile> AllowedAsync(DashboardQuery query, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal && (profile.Has(AppRole.QcManager) || profile.Has(AppRole.Management) || profile.IsAdmin),
            "Dashboards are for QC managers and management.");
        if (query.SiteId is Guid siteId)
        {
            Guard.Require(profile.CanSeeSite(siteId), "You do not have access to this site.");
        }
        return profile;
    }

    private Period PeriodOf(DashboardQuery query)
    {
        var today = Today;
        var to = query.To ?? today;
        var from = query.From ?? to.AddDays(-89);
        var v = new Validator();
        v.Require(from <= to, "from", "The start date must be on or before the end date.");
        v.Require(to.DayNumber - from.DayNumber + 1 <= MaxDays, "from", "Choose a period of at most 24 months.");
        v.ThrowIfInvalid();
        var days = to.DayNumber - from.DayNumber + 1;
        var previousTo = from.AddDays(-1);
        return new Period(from, to, previousTo.AddDays(-(days - 1)), previousTo);
    }

    private IQueryable<Inspection> Scope(DashboardQuery query, AccessProfile profile, bool bySupplier)
    {
        var q = _db.Inspections.AsNoTracking();
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(i => ids.Contains(i.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(i => i.SiteId == siteId);
        }
        if (query.InspectionTypeId is Guid typeId)
        {
            q = q.Where(i => i.InspectionTypeId == typeId);
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            q = q.Where(i => i.ProductTypeId == productTypeId);
        }
        if (bySupplier && query.SupplierId is Guid supplierId)
        {
            q = q.Where(i => i.SupplierId == supplierId);
        }
        // Round 3, batch B: the order's customer is a name on the inspection; it matches the
        // customer of the same site with that name.
        if (query.CustomerId is Guid customerId)
        {
            q = q.Where(i => _db.Customers.Any(c => c.Id == customerId && c.SiteId == i.SiteId && c.Name == i.CustomerName));
        }
        if (!string.IsNullOrWhiteSpace(query.ItemNo))
        {
            var itemNo = query.ItemNo.Trim();
            q = q.Where(i => i.ItemNo == itemNo);
        }
        return q;
    }

    private async Task<List<Site>> VisibleSitesAsync(DashboardQuery query, AccessProfile profile, CancellationToken ct)
    {
        var all = await _db.Sites.AsNoTracking().ToListAsync(ct);
        return all
            .Where(s => profile.CanSeeSite(s.Id) && (query.SiteId is not Guid id || s.Id == id) && (s.IsActive || query.SiteId == s.Id))
            .OrderBy(s => s.SortOrder).ThenBy(s => s.Code, StringComparer.Ordinal)
            .ToList();
    }

    /// <summary>Release 4 (P13): mean score of the completed inspections that have one (in memory: SQLite cannot average decimals).</summary>
    private static double? AverageScore(IEnumerable<Row> rows)
    {
        var scores = rows.Where(r => r.Score.HasValue).Select(r => (double)r.Score!.Value).ToList();
        return scores.Count == 0 ? null : Math.Round(scores.Average(), 1, MidpointRounding.AwayFromZero);
    }

    private static KpiSetDto Kpis(IEnumerable<Row> rows) => DashboardMath.Compute(rows.Select(r => r.Kpi).ToList());

    private static OpenWorkloadDto Workload(IEnumerable<OpenRow> rows)
    {
        var list = rows.ToList();
        var w = new OpenWorkloadDto
        {
            InProgress = list.Count(o => o.Status is InspectionStatus.Draft or InspectionStatus.InProgress),
            WaitingApproval = list.Count(o => o.Status == InspectionStatus.Submitted || o.Status == InspectionStatus.SecondApproval),
            Returned = list.Count(o => o.Status == InspectionStatus.Returned)
        };
        w.Total = w.InProgress + w.WaitingApproval + w.Returned;
        return w;
    }

    /// <summary>Every calendar month (UTC) that overlaps the period; edge months hold only the days inside it.</summary>
    private static List<Month> Months(Period period)
    {
        var months = new List<Month>();
        var month = new DateOnly(period.From.Year, period.From.Month, 1);
        while (month <= period.To)
        {
            months.Add(new Month(
                month.ToString("yyyy-MM", CultureInfo.InvariantCulture),
                month.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
                month.AddMonths(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)));
            month = month.AddMonths(1);
        }
        return months;
    }

    private static TextDto Text(ITranslated x) => new() { En = x.Name, Da = x.NameDa, Pl = x.NamePl, It = x.NameIt };

    /// <summary>Defect quantity per catalogue type, largest first; after the top 10 the rest is one "other" row.</summary>
    private async Task<List<ParetoRowDto>> ParetoAsync(List<DefectRow> defects, CancellationToken ct)
    {
        var total = defects.Sum(d => d.Quantity);
        var groups = defects.GroupBy(d => d.DefectTypeId)
            .Select(g => new { TypeId = g.Key, Count = g.Count(), Quantity = g.Sum(d => d.Quantity) })
            .ToList();
        var typeIds = groups.Where(g => g.TypeId.HasValue).Select(g => g.TypeId!.Value).ToList();
        var types = await _db.DefectTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, ct);
        var ranked = groups
            .OrderByDescending(g => g.Quantity)
            .ThenByDescending(g => g.Count)
            .ThenBy(g => g.TypeId is Guid id && types.TryGetValue(id, out var t) ? t.Code : "~", StringComparer.Ordinal)
            .ToList();
        var rows = ranked.Take(ParetoTop).Select(g =>
        {
            var type = g.TypeId is Guid id ? types.GetValueOrDefault(id) : null;
            return new ParetoRowDto
            {
                DefectTypeId = g.TypeId,
                Code = type?.Code,
                Name = type is null ? null : Text(type),
                Count = g.Count,
                Quantity = g.Quantity
            };
        }).ToList();
        var rest = ranked.Skip(ParetoTop).ToList();
        if (rest.Count > 0)
        {
            rows.Add(new ParetoRowDto { IsOther = true, Count = rest.Sum(g => g.Count), Quantity = rest.Sum(g => g.Quantity) });
        }
        decimal running = 0;
        foreach (var r in rows)
        {
            running += r.Quantity;
            r.Percent = DashboardMath.Percent((double)r.Quantity, (double)total) ?? 0;
            r.CumulativePercent = DashboardMath.Percent((double)running, (double)total) ?? 0;
        }
        return rows;
    }
}
