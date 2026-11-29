using System.Globalization;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Dashboards;

/// <summary>
/// Quality dashboard (R1): pass rate, first-pass yield, defects per 100 units, Pareto, severity,
/// lead time and workload for QC managers (their sites), Management and Admin (all sites).
/// Rows are loaded with a narrow projection and aggregated in memory: SQLite cannot sum
/// decimals, and the period is capped so the set stays small.
/// </summary>
public sealed class DashboardService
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

    private sealed record Row(Guid Id, Guid SiteId, Guid InspectorId, KpiInput Kpi);

    private sealed record OpenRow(Guid SiteId, Guid InspectorId, InspectionStatus Status);

    private sealed record DefectRow(Guid InspectionId, Guid? DefectTypeId, Severity Severity, decimal Quantity);

    private sealed record Period(DateOnly From, DateOnly To, DateOnly PreviousFrom, DateOnly PreviousTo)
    {
        public DateTime Start => From.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        public DateTime End => To.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        public DateTime PreviousStart => PreviousFrom.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
    }

    public async Task<QualityDashboardDto> GetAsync(DashboardQuery query, CancellationToken ct)
    {
        var profile = await AllowedAsync(query, ct);
        var period = PeriodOf(query);
        var scope = Scope(query, profile);

        var completedQuery = scope.Where(i => (i.Status == InspectionStatus.Approved || i.Status == InspectionStatus.Closed)
            && i.ApprovedAt != null && i.ApprovedAt >= period.PreviousStart && i.ApprovedAt < period.End);
        var raw = await completedQuery
            .Select(i => new { i.Id, i.SiteId, i.InspectorId, i.Result, i.ReturnCount, i.CreatedAt, i.SubmittedAt, i.ApprovedAt, i.ApprovedById, i.LotSize, i.SampleSize })
            .ToListAsync(ct);
        var defects = (await _db.Defects.AsNoTracking()
            .Where(d => completedQuery.Any(i => i.Id == d.InspectionId))
            .Select(d => new { d.InspectionId, d.DefectTypeId, d.Severity, d.Quantity })
            .ToListAsync(ct))
            .Select(d => new DefectRow(d.InspectionId, d.DefectTypeId, d.Severity, d.Quantity))
            .ToList();
        var defectQty = defects.GroupBy(d => d.InspectionId).ToDictionary(g => g.Key, g => g.Sum(d => d.Quantity));
        var rows = raw.Select(i => new Row(i.Id, i.SiteId, i.InspectorId, new KpiInput(
            i.Result,
            i.ReturnCount > 0,
            i.CreatedAt,
            i.SubmittedAt,
            i.ApprovedAt!.Value,
            i.ApprovedById != null,
            i.SampleSize > 0 ? i.SampleSize : i.LotSize,
            defectQty.GetValueOrDefault(i.Id)))).ToList();
        var current = rows.Where(r => r.Kpi.CompletedAt >= period.Start).ToList();
        var previous = rows.Where(r => r.Kpi.CompletedAt < period.Start).ToList();
        var currentIds = current.Select(r => r.Id).ToHashSet();
        var currentDefects = defects.Where(d => currentIds.Contains(d.InspectionId)).ToList();

        var open = (await scope.Where(i => i.Status == InspectionStatus.Draft || i.Status == InspectionStatus.InProgress
                || i.Status == InspectionStatus.Submitted || i.Status == InspectionStatus.Returned)
            .Select(i => new { i.SiteId, i.InspectorId, i.Status })
            .ToListAsync(ct))
            .Select(i => new OpenRow(i.SiteId, i.InspectorId, i.Status))
            .ToList();

        var dto = new QualityDashboardDto
        {
            From = period.From,
            To = period.To,
            PreviousFrom = period.PreviousFrom,
            PreviousTo = period.PreviousTo,
            Current = Kpis(current),
            Previous = Kpis(previous),
            Open = Workload(open),
            Trend = Trend(period, current),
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
            }
        };

        var sites = await VisibleSitesAsync(query, profile, ct);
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
        dto.Inspectors = inspectorIds.Select(id => new InspectorWorkloadDto
        {
            UserId = id,
            Name = names.GetValueOrDefault(id, ""),
            InProgress = open.Count(o => o.InspectorId == id && (o.Status == InspectionStatus.Draft || o.Status == InspectionStatus.InProgress)),
            WaitingApproval = open.Count(o => o.InspectorId == id && o.Status == InspectionStatus.Submitted),
            Returned = open.Count(o => o.InspectorId == id && o.Status == InspectionStatus.Returned),
            Completed = current.Count(r => r.InspectorId == id)
        })
            .OrderByDescending(w => w.InProgress + w.WaitingApproval + w.Returned + w.Completed)
            .ThenBy(w => w.Name, StringComparer.CurrentCulture)
            .Take(100)
            .ToList();
        return dto;
    }

    /// <summary>The monthly trend, the per-site table and the total as CSV (semicolon, UTF-8 with BOM, formula-safe).</summary>
    public async Task<(byte[] Content, string FileName)> ExportCsvAsync(DashboardQuery query, CancellationToken ct)
    {
        var d = await GetAsync(query, ct);
        var sb = new StringBuilder();
        sb.AppendLine(string.Join(';', new[]
        {
            "Table", "Month or site", "Inspections completed", "Pass rate (%)", "First-pass yield (%)", "Defects per 100 units", "Units inspected", "Defect quantity",
            "Avg lead time (h)", "Avg approval wait (h)", "Open now"
        }));
        void Line(string table, string key, KpiSetDto k, int? openNow) => sb.AppendLine(string.Join(';', new[]
        {
            table, Cell(key), k.Completed.ToString(CultureInfo.InvariantCulture), Num(k.PassRate), Num(k.FirstPassYield), Num(k.DefectsPer100),
            Num(k.UnitsInspected), Num(k.DefectQuantity), Num(k.AvgLeadTimeHours), Num(k.AvgApprovalWaitHours), openNow?.ToString(CultureInfo.InvariantCulture) ?? ""
        }));
        foreach (var p in d.Trend)
        {
            Line("Month", p.Month, p.Kpis, null);
        }
        foreach (var s in d.Sites)
        {
            Line("Site", s.SiteCode, s.Kpis, s.Open.Total);
        }
        Line("Total", $"{d.From:yyyy-MM-dd} to {d.To:yyyy-MM-dd}", d.Current, d.Open.Total);
        Line("Previous period", $"{d.PreviousFrom:yyyy-MM-dd} to {d.PreviousTo:yyyy-MM-dd}", d.Previous, null);
        var bom = Encoding.UTF8.GetPreamble();
        return (bom.Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray(), $"quality-dashboard-{d.From:yyyy-MM-dd}-{d.To:yyyy-MM-dd}.csv");
    }

    private static string Cell(string? v)
    {
        v ??= "";
        if (v.Length > 0 && "=+-@\t\r".Contains(v[0]))
        {
            v = "'" + v;
        }
        return v.IndexOfAny(new[] { ';', '"', '\n', '\r' }) >= 0 ? "\"" + v.Replace("\"", "\"\"") + "\"" : v;
    }

    private static string Num(double? v) => v?.ToString("0.##", CultureInfo.InvariantCulture) ?? "";

    private static string Num(decimal v) => v.ToString("0.##", CultureInfo.InvariantCulture);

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
        var today = DateOnly.FromDateTime(_clock.UtcNow);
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

    private IQueryable<Inspection> Scope(DashboardQuery query, AccessProfile profile)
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

    private static KpiSetDto Kpis(IEnumerable<Row> rows) => DashboardMath.Compute(rows.Select(r => r.Kpi).ToList());

    private static OpenWorkloadDto Workload(IEnumerable<OpenRow> rows)
    {
        var list = rows.ToList();
        var w = new OpenWorkloadDto
        {
            InProgress = list.Count(o => o.Status is InspectionStatus.Draft or InspectionStatus.InProgress),
            WaitingApproval = list.Count(o => o.Status == InspectionStatus.Submitted),
            Returned = list.Count(o => o.Status == InspectionStatus.Returned)
        };
        w.Total = w.InProgress + w.WaitingApproval + w.Returned;
        return w;
    }

    /// <summary>One point per calendar month (UTC) that overlaps the period; edge months hold only the days inside it.</summary>
    private static List<TrendPointDto> Trend(Period period, List<Row> current)
    {
        var points = new List<TrendPointDto>();
        var month = new DateOnly(period.From.Year, period.From.Month, 1);
        while (month <= period.To)
        {
            var start = month.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var end = month.AddMonths(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            points.Add(new TrendPointDto
            {
                Month = month.ToString("yyyy-MM", CultureInfo.InvariantCulture),
                Kpis = Kpis(current.Where(r => r.Kpi.CompletedAt >= start && r.Kpi.CompletedAt < end))
            });
            month = month.AddMonths(1);
        }
        return points;
    }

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
                Name = type is null ? null : new TextDto { En = type.Name, Da = type.NameDa, Pl = type.NamePl, It = type.NameIt },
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
