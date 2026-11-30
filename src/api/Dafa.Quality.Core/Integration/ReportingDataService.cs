using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Dashboards;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Integration;

/// <summary>What a valid reporting key may read.</summary>
public sealed record ReportingScope(Guid KeyId, string KeyName, IReadOnlyCollection<Guid>? SiteIds)
{
    public bool AllSites => SiteIds is null;
}

/// <summary>
/// Release 4 (P11): the read-only reporting API for Power BI. A request carries a reporting key
/// (header X-Api-Key, "Authorization: Bearer", or the query parameter api_key that Power BI's
/// "Web API" credential uses); the key decides the sites. Datasets are flat rows, newest last,
/// paged (default 1,000, at most 5,000 rows), filtered by date (from/to, inclusive) and site, as
/// JSON ({ value, total, nextPage }) or CSV. Nothing here writes data except the key's last use.
/// </summary>
public sealed class ReportingDataService
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;

    public ReportingDataService(IAppDbContext db, IClock clock)
    {
        _db = db;
        _clock = clock;
    }

    // ----- The key -----

    public async Task<ReportingScope> AuthenticateAsync(string? presented, CancellationToken ct)
    {
        var prefix = ReportingKeyService.PrefixOf(presented);
        if (prefix is null)
        {
            throw new UnauthorizedException("A reporting API key is required (header X-Api-Key, or the api_key parameter).");
        }
        var key = await _db.ReportingApiKeys.FirstOrDefaultAsync(k => k.Prefix == prefix, ct);
        var hash = Encoding.ASCII.GetBytes(ReportingKeyService.Hash(presented!));
        if (key is null || !CryptographicOperations.FixedTimeEquals(hash, Encoding.ASCII.GetBytes(key.KeyHash)))
        {
            throw new UnauthorizedException("The reporting API key is not valid.");
        }
        var now = _clock.UtcNow;
        var status = ReportingKeyService.StatusOf(key, now);
        if (status != "Active")
        {
            throw new UnauthorizedException(status == "Revoked" ? "The reporting API key was revoked." : "The reporting API key has expired. Ask an administrator for a new one.");
        }
        // The last use is kept to the quarter of an hour, so a refresh of many pages writes once.
        if (key.LastUsedAt is null || now - key.LastUsedAt.Value > TimeSpan.FromMinutes(15))
        {
            key.LastUsedAt = now;
            await _db.SaveChangesAsync(ct);
        }
        var sites = ReportingKeyService.ParseSites(key.SiteIds);
        return new ReportingScope(key.Id, key.Name, sites.Count == 0 ? null : sites);
    }

    public List<ReportingDatasetDto> Datasets() => ReportingDatasets.All.Select(d => d.ToDto()).ToList();

    // ----- Reading -----

    private sealed record Lookups(
        Dictionary<Guid, Site> Sites,
        Dictionary<Guid, Supplier> Suppliers,
        Dictionary<Guid, string> Users,
        Dictionary<Guid, DefectType> DefectTypes,
        Dictionary<Guid, string> Categories,
        Dictionary<Guid, string> ProductTypes,
        Dictionary<Guid, InspectionType> InspectionTypes);

    public async Task<ReportingPageDto> ReadAsync(ReportingScope scope, string dataset, ReportingQuery query, CancellationToken ct)
    {
        var set = ReportingDatasets.Find(dataset) ?? throw new NotFoundException("Unknown dataset. GET " + ReportingDatasets.BasePath + " lists them.");
        var v = new Validator();
        v.Require(query.Page >= 1, "page", "page starts at 1.");
        v.Require(query.PageSize is null or (>= 1 and <= ReportingDatasets.MaxPageSize), "pageSize", $"pageSize is 1 to {ReportingDatasets.MaxPageSize}.");
        v.Require(query.From is null || query.To is null || query.From <= query.To, "to", "to must be on or after from.");
        v.ThrowIfInvalid();
        var sites = await SitesAsync(scope, query.Site, ct);
        var page = query.Page;
        var size = query.PageSize ?? ReportingDatasets.DefaultPageSize;
        var from = query.From?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var toExclusive = query.To?.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

        (int Total, List<Dictionary<string, object?>> Rows) result = set.Name switch
        {
            "inspections" => await InspectionsAsync(sites, from, toExclusive, page, size, ct),
            "defects" => await DefectsAsync(sites, from, toExclusive, page, size, ct),
            "capas" => await CapasAsync(sites, from, toExclusive, page, size, ct),
            "ncrs" => await NcrsAsync(sites, from, toExclusive, page, size, ct),
            "complaints" => await ComplaintsAsync(sites, query.From, query.To, page, size, ct),
            "self-inspections" => await SelfInspectionsAsync(sites, from, toExclusive, page, size, ct),
            "supplier-scores" => await SupplierScoresAsync(sites, query.From, query.To, page, size, ct),
            "sites" => await SitesDatasetAsync(sites, page, size, ct),
            "customers" => await CustomersDatasetAsync(sites, page, size, ct),
            _ => await SuppliersDatasetAsync(page, size, ct)
        };
        return new ReportingPageDto
        {
            Dataset = set.Name,
            Page = page,
            PageSize = size,
            Total = result.Total,
            NextPage = (long)page * size < result.Total ? page + 1 : null,
            Value = result.Rows
        };
    }

    /// <summary>The sites to read: the key's (or all), narrowed to one by its code.</summary>
    private async Task<List<Guid>> SitesAsync(ReportingScope scope, string? code, CancellationToken ct)
    {
        var all = await _db.Sites.AsNoTracking().Select(s => new { s.Id, s.Code }).ToListAsync(ct);
        var allowed = all.Where(s => scope.AllSites || scope.SiteIds!.Contains(s.Id)).ToList();
        if (string.IsNullOrWhiteSpace(code))
        {
            return allowed.Select(s => s.Id).ToList();
        }
        var site = all.FirstOrDefault(s => string.Equals(s.Code, code.Trim(), StringComparison.OrdinalIgnoreCase))
            ?? throw new InputValidationException("site", "Unknown site code.");
        Guard.Require(allowed.Any(s => s.Id == site.Id), "This key may not read that site.");
        return new List<Guid> { site.Id };
    }

    private async Task<Lookups> LookupsAsync(CancellationToken ct, IEnumerable<Guid>? userIds = null)
    {
        var ids = (userIds ?? Enumerable.Empty<Guid>()).Distinct().ToList();
        return new Lookups(
            await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, ct),
            await _db.Suppliers.AsNoTracking().ToDictionaryAsync(s => s.Id, ct),
            ids.Count == 0 ? new Dictionary<Guid, string>() : await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct),
            await _db.DefectTypes.AsNoTracking().ToDictionaryAsync(t => t.Id, ct),
            await _db.DefectCategories.AsNoTracking().ToDictionaryAsync(c => c.Id, c => c.Name, ct),
            await _db.ProductTypes.AsNoTracking().ToDictionaryAsync(p => p.Id, p => p.Code, ct),
            await _db.InspectionTypes.AsNoTracking().ToDictionaryAsync(t => t.Id, ct));
    }

    private static int Skip(int page, int size) => (int)Math.Min(int.MaxValue, (long)(page - 1) * size);

    private async Task<(int, List<Dictionary<string, object?>>)> InspectionsAsync(List<Guid> sites, DateTime? from, DateTime? to, int page, int size, CancellationToken ct)
    {
        var q = _db.Inspections.AsNoTracking().Where(i => sites.Contains(i.SiteId));
        if (from is not null) q = q.Where(i => i.CreatedAt >= from);
        if (to is not null) q = q.Where(i => i.CreatedAt < to);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(i => i.CreatedAt).ThenBy(i => i.Id).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        var ids = rows.Select(i => i.Id).ToList();
        var defects = await _db.Defects.AsNoTracking().Where(d => ids.Contains(d.InspectionId))
            .Select(d => new { d.InspectionId, d.Severity, d.Quantity }).ToListAsync(ct);
        var byInspection = defects.GroupBy(d => d.InspectionId).ToDictionary(g => g.Key, g => g.ToList());
        var l = await LookupsAsync(ct, rows.Select(i => i.InspectorId));
        return (total, rows.Select(i =>
        {
            var mine = byInspection.GetValueOrDefault(i.Id) ?? new();
            var type = l.InspectionTypes.GetValueOrDefault(i.InspectionTypeId);
            var supplier = i.SupplierId is Guid s ? l.Suppliers.GetValueOrDefault(s) : null;
            return Row(ReportingDatasets.Inspections,
                i.Id, i.Number, SiteCode(l, i.SiteId), type?.Code, type?.Name, i.OrderKind.ToString(),
                i.OrderNo, i.ItemNo, i.ItemName, ProductType(l, i.ProductTypeId), supplier?.Number, supplier?.Name, i.CustomerName,
                i.LotSize, i.SampleSize, i.SamplingSeverity?.ToString(),
                i.Status.ToString(), i.Result.ToString(),
                i.Score, i.OriginalInspectionId is not null, i.OriginalInspectionId, l.Users.GetValueOrDefault(i.InspectorId),
                i.ReturnCount, mine.Count, mine.Sum(d => d.Quantity), mine.Count(d => d.Severity == Severity.Critical), mine.Count(d => d.Severity == Severity.Major), mine.Count(d => d.Severity == Severity.Minor),
                i.SharedWithSupplierAt is not null, i.CreatedAt, i.SubmittedAt, i.ApprovedAt, i.ClosedAt);
        }).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> DefectsAsync(List<Guid> sites, DateTime? from, DateTime? to, int page, int size, CancellationToken ct)
    {
        var q = _db.Defects.AsNoTracking().Where(d => sites.Contains(d.SiteId));
        if (from is not null) q = q.Where(d => d.CreatedAt >= from);
        if (to is not null) q = q.Where(d => d.CreatedAt < to);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(d => d.CreatedAt).ThenBy(d => d.Id).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        var ids = rows.Select(d => d.InspectionId).Distinct().ToList();
        var inspections = await _db.Inspections.AsNoTracking().Where(i => ids.Contains(i.Id))
            .Select(i => new { i.Id, i.Number, i.ItemNo, i.ItemName, i.ProductTypeId, i.ApprovedAt }).ToDictionaryAsync(i => i.Id, ct);
        var l = await LookupsAsync(ct);
        return (total, rows.Select(d =>
        {
            var i = inspections.GetValueOrDefault(d.InspectionId);
            var type = d.DefectTypeId is Guid t ? l.DefectTypes.GetValueOrDefault(t) : null;
            var supplier = d.SupplierId is Guid s ? l.Suppliers.GetValueOrDefault(s) : null;
            return Row(ReportingDatasets.Defects,
                d.Id, d.InspectionId, i?.Number, SiteCode(l, d.SiteId), i?.ItemNo, i?.ItemName, ProductType(l, i?.ProductTypeId),
                supplier?.Number, supplier?.Name, type is null ? null : l.Categories.GetValueOrDefault(type.CategoryId), type?.Code, type?.Name,
                d.Severity.ToString(), d.Quantity, d.Disposition.ToString(), d.Description, d.Hours, d.CostTotal,
                d.Currency, d.CostDkk, d.CreatedAt, i?.ApprovedAt);
        }).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> CapasAsync(List<Guid> sites, DateTime? from, DateTime? to, int page, int size, CancellationToken ct)
    {
        var q = _db.Capas.AsNoTracking().Where(c => sites.Contains(c.SiteId));
        if (from is not null) q = q.Where(c => c.CreatedAt >= from);
        if (to is not null) q = q.Where(c => c.CreatedAt < to);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(c => c.CreatedAt).ThenBy(c => c.Id).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        var ids = rows.Select(c => c.Id).ToList();
        // Grouped once (Release 4, E1), not searched again for every CAPA of the page.
        var actions = (await _db.CapaActions.AsNoTracking().Where(a => ids.Contains(a.CapaId)).Select(a => new { a.CapaId, Done = a.CompletedAt != null }).ToListAsync(ct))
            .ToLookup(a => a.CapaId);
        var l = await LookupsAsync(ct, rows.Select(c => c.OwnerId));
        var today = DateOnly.FromDateTime(_clock.UtcNow);
        return (total, rows.Select(c =>
        {
            var supplier = c.SupplierId is Guid s ? l.Suppliers.GetValueOrDefault(s) : null;
            var mine = actions[c.Id].ToList();
            return Row(ReportingDatasets.Capas,
                c.Id, c.Number, SiteCode(l, c.SiteId), c.Title, c.Severity.ToString(), c.Status.ToString(), l.Users.GetValueOrDefault(c.OwnerId),
                supplier?.Number, supplier?.Name, c.InspectionId, c.EightD, c.SupplierEscalated, mine.Count, mine.Count(a => !a.Done),
                c.DueDate, c.Status != CapaStatus.Closed && c.DueDate < today, c.CreatedAt, c.StartedAt, c.SubmittedAt, c.ClosedAt);
        }).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> NcrsAsync(List<Guid> sites, DateTime? from, DateTime? to, int page, int size, CancellationToken ct)
    {
        var q = _db.Ncrs.AsNoTracking().Where(n => sites.Contains(n.SiteId));
        if (from is not null) q = q.Where(n => n.CreatedAt >= from);
        if (to is not null) q = q.Where(n => n.CreatedAt < to);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(n => n.CreatedAt).ThenBy(n => n.Id).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        var l = await LookupsAsync(ct);
        return (total, rows.Select(n =>
        {
            var supplier = n.SupplierId is Guid s ? l.Suppliers.GetValueOrDefault(s) : null;
            return Row(ReportingDatasets.Ncrs,
                n.Id, n.Number, SiteCode(l, n.SiteId), n.Status.ToString(), n.Disposition?.ToString(), n.OrderNo, n.ItemNo, n.ItemName,
                n.Quantity, n.Unit, n.Location, n.HeldSince, supplier?.Number, supplier?.Name, n.InspectionId, n.CapaId,
                n.SharedWithSupplierAt is not null, n.CreatedAt, n.DecidedAt, n.ClosedAt);
        }).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> ComplaintsAsync(List<Guid> sites, DateOnly? from, DateOnly? to, int page, int size, CancellationToken ct)
    {
        var q = _db.Complaints.AsNoTracking().Where(c => sites.Contains(c.SiteId));
        if (from is not null) q = q.Where(c => c.ReceivedOn >= from);
        if (to is not null) q = q.Where(c => c.ReceivedOn <= to);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(c => c.ReceivedOn).ThenBy(c => c.CreatedAt).ThenBy(c => c.Id).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        var l = await LookupsAsync(ct, rows.Select(c => c.OwnerId));
        var today = DateOnly.FromDateTime(_clock.UtcNow);
        return (total, rows.Select(c =>
        {
            var supplier = c.SupplierId is Guid s ? l.Suppliers.GetValueOrDefault(s) : null;
            var type = c.DefectTypeId is Guid t ? l.DefectTypes.GetValueOrDefault(t) : null;
            double? days = c.RespondedAt is DateTime r ? Math.Round(Math.Max(0, (r - c.ReceivedOn.ToDateTime(TimeOnly.MinValue)).TotalDays), 1) : null;
            return Row(ReportingDatasets.Complaints,
                c.Id, c.Number, SiteCode(l, c.SiteId), c.CustomerId, c.CustomerNo, c.CustomerName, c.CustomerReference, c.ReceivedOn, c.OrderNo, c.ItemNo, c.ItemName,
                c.LotNo, c.Quantity, c.Unit, type?.Code, type?.Name, c.Severity.ToString(), supplier?.Number, supplier?.Name,
                c.Status.ToString(), c.Justified, l.Users.GetValueOrDefault(c.OwnerId),
                c.ResponseDue, Complaints.ComplaintService.IsOverdue(c, today), days, c.NcrId, c.CapaId, c.RespondedAt, c.ClosedAt, c.CreatedAt);
        }).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> SelfInspectionsAsync(List<Guid> sites, DateTime? from, DateTime? to, int page, int size, CancellationToken ct)
    {
        var q = _db.SupplierInspections.AsNoTracking().Where(s => sites.Contains(s.SiteId));
        if (from is not null) q = q.Where(s => s.CreatedAt >= from);
        if (to is not null) q = q.Where(s => s.CreatedAt < to);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(s => s.CreatedAt).ThenBy(s => s.Id).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        var l = await LookupsAsync(ct);
        var today = DateOnly.FromDateTime(_clock.UtcNow);
        return (total, rows.Select(s =>
        {
            var supplier = l.Suppliers.GetValueOrDefault(s.SupplierId);
            return Row(ReportingDatasets.SelfInspections,
                s.Id, s.Number, SiteCode(l, s.SiteId), supplier?.Number, supplier?.Name, s.OrderNo, s.ItemNo, s.ItemName, s.Quantity, s.Unit,
                s.TemplateName, s.Status.ToString(), s.Result.ToString(),
                s.Relief.ToString(), s.DueDate, s.ShipDate, SelfInspections.SelfInspectionService.IsOverdue(s, today), s.UsedByInspectionId, s.CreatedAt, s.SubmittedAt, s.ReviewedAt);
        }).ToList());
    }

    /// <summary>
    /// The supplier scorecard per calendar month: completed first inspections (approved or closed in
    /// the month), the defects attributed to the supplier on them, and the supplier's CAPAs that were
    /// overdue at the end of the month (or today for the running month).
    /// </summary>
    private async Task<(int, List<Dictionary<string, object?>>)> SupplierScoresAsync(List<Guid> sites, DateOnly? from, DateOnly? to, int page, int size, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(_clock.UtcNow);
        var last = new DateOnly((to ?? today).Year, (to ?? today).Month, 1);
        var first = from is DateOnly f ? new DateOnly(f.Year, f.Month, 1) : last.AddMonths(-11);
        if (first < last.AddMonths(-35))
        {
            throw new InputValidationException("from", "supplier-scores covers at most 36 months; narrow from/to.");
        }
        var start = first.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var end = last.AddMonths(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var inspections = await _db.Inspections.AsNoTracking()
            .Where(i => sites.Contains(i.SiteId) && (i.Status == InspectionStatus.Approved || i.Status == InspectionStatus.Closed)
                && i.ApprovedAt != null && i.ApprovedAt >= start && i.ApprovedAt < end)
            .Select(i => new { i.Id, i.SupplierId, i.Result, i.ReturnCount, i.CreatedAt, i.SubmittedAt, i.ApprovedAt, i.ApprovedById, i.LotSize, i.SampleSize, i.OriginalInspectionId })
            .ToListAsync(ct);
        var ids = inspections.Select(i => i.Id).ToList();
        var defects = new List<(Guid InspectionId, Guid? SupplierId, Severity Severity, decimal Quantity)>();
        foreach (var chunk in ids.Chunk(500))
        {
            var list = chunk.ToList();
            defects.AddRange((await _db.Defects.AsNoTracking().Where(d => list.Contains(d.InspectionId))
                .Select(d => new { d.InspectionId, d.SupplierId, d.Severity, d.Quantity }).ToListAsync(ct))
                .Select(d => (d.InspectionId, d.SupplierId, d.Severity, d.Quantity)));
        }
        var capas = await _db.Capas.AsNoTracking().Where(c => sites.Contains(c.SiteId) && c.SupplierId != null && c.CreatedAt < end && (c.ClosedAt == null || c.ClosedAt >= start))
            .Select(c => new { SupplierId = c.SupplierId!.Value, c.DueDate, c.CreatedAt, c.ClosedAt }).ToListAsync(ct);
        var byId = inspections.ToDictionary(i => i.Id);
        var qtyByInspection = defects.GroupBy(d => d.InspectionId).ToDictionary(g => g.Key, g => g.Sum(d => d.Quantity));
        var suppliers = await _db.Suppliers.AsNoTracking().ToDictionaryAsync(s => s.Id, ct);
        // Release 4 (E1): grouped by supplier once, not filtered again for every supplier and month.
        var capasBySupplier = capas.ToLookup(c => c.SupplierId);

        var result = new List<Dictionary<string, object?>>();
        for (var month = first; month <= last; month = month.AddMonths(1))
        {
            var mStart = month.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var mEnd = month.AddMonths(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            // A CAPA counts as overdue at the month's end (today for the running month).
            var cutoff = mEnd > _clock.UtcNow ? _clock.UtcNow : mEnd;
            var cutoffDay = DateOnly.FromDateTime(cutoff);
            var monthRows = inspections.Where(i => i.ApprovedAt >= mStart && i.ApprovedAt < mEnd && i.OriginalInspectionId == null).ToList();
            var monthDefects = defects.Where(d => d.SupplierId != null && byId.TryGetValue(d.InspectionId, out var i) && i.ApprovedAt >= mStart && i.ApprovedAt < mEnd).ToList();
            var supplierIds = monthRows.Where(i => i.SupplierId != null).Select(i => i.SupplierId!.Value)
                .Concat(monthDefects.Select(d => d.SupplierId!.Value)).Distinct();
            var rowsBySupplier = monthRows.Where(i => i.SupplierId != null).ToLookup(i => i.SupplierId!.Value);
            var defectsBySupplier = monthDefects.ToLookup(d => d.SupplierId!.Value);
            foreach (var sid in supplierIds.Where(suppliers.ContainsKey).OrderBy(id => suppliers[id].Number, StringComparer.Ordinal))
            {
                var supplier = suppliers[sid];
                var kpis = DashboardMath.Compute(rowsBySupplier[sid].Select(i => new KpiInput(
                    i.Result, i.ReturnCount > 0, i.CreatedAt, i.SubmittedAt, i.ApprovedAt!.Value, i.ApprovedById != null,
                    i.SampleSize > 0 ? i.SampleSize : i.LotSize, qtyByInspection.GetValueOrDefault(i.Id))).ToList());
                var mine = defectsBySupplier[sid].ToList();
                var critical = mine.Count(d => d.Severity == Severity.Critical);
                var overdue = capasBySupplier[sid].Count(c => c.CreatedAt < cutoff && (c.ClosedAt == null || c.ClosedAt >= cutoff) && c.DueDate < cutoffDay);
                var score = DashboardMath.SupplierScore(kpis.PassRate, critical, overdue);
                result.Add(Row(ReportingDatasets.SupplierScores,
                    month.ToString("yyyy-MM", CultureInfo.InvariantCulture), month, sid, supplier.Number, supplier.Name, kpis.Completed,
                    kpis.Passed, kpis.PassRate, kpis.FirstPassYield, kpis.UnitsInspected, mine.Sum(d => d.Quantity), kpis.DefectsPer100, critical,
                    mine.Count(d => d.Severity == Severity.Major), mine.Count(d => d.Severity == Severity.Minor), overdue, score, DashboardMath.SupplierRating(score)));
            }
        }
        return (result.Count, result.Skip(Skip(page, size)).Take(size).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> SitesDatasetAsync(List<Guid> sites, int page, int size, CancellationToken ct)
    {
        var q = _db.Sites.AsNoTracking().Where(s => sites.Contains(s.Id));
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(s => s.Code).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        return (total, rows.Select(s => Row(ReportingDatasets.Sites, s.Id, s.Code, s.Name, s.Country, s.Currency, s.IsActive)).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> SuppliersDatasetAsync(int page, int size, CancellationToken ct)
    {
        var q = _db.Suppliers.AsNoTracking();
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(s => s.Number).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        return (total, rows.Select(s => Row(ReportingDatasets.Suppliers, s.Id, s.Number, s.Name, s.Country, s.RegistrationNumber, s.IsActive)).ToList());
    }

    private async Task<(int, List<Dictionary<string, object?>>)> CustomersDatasetAsync(List<Guid> sites, int page, int size, CancellationToken ct)
    {
        var q = _db.Customers.AsNoTracking().Where(c => sites.Contains(c.SiteId));
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(c => c.SiteId).ThenBy(c => c.Number).Skip(Skip(page, size)).Take(size).ToListAsync(ct);
        var codes = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        return (total, rows.Select(c => Row(ReportingDatasets.Customers, c.Id, codes.GetValueOrDefault(c.SiteId), c.Number, c.Name, c.Country, c.IsActive, c.SyncedAt)).ToList());
    }

    private static string? SiteCode(Lookups l, Guid id) => l.Sites.GetValueOrDefault(id)?.Code;

    private static string? ProductType(Lookups l, Guid? id) => id is Guid g ? l.ProductTypes.GetValueOrDefault(g) : null;

    /// <summary>One row with the dataset's columns in order; dates as yyyy-MM-dd, times as UTC ISO 8601.</summary>
    private static Dictionary<string, object?> Row(ReportingDatasets.Dataset set, params object?[] values)
    {
        if (values.Length != set.Columns.Count)
        {
            throw new InvalidOperationException($"Dataset {set.Name}: {values.Length} values for {set.Columns.Count} columns.");
        }
        var row = new Dictionary<string, object?>(set.Columns.Count, StringComparer.Ordinal);
        for (var i = 0; i < values.Length; i++)
        {
            row[set.Columns[i].Name] = Normalize(values[i]);
        }
        return row;
    }

    private static object? Normalize(object? value) => value switch
    {
        null => null,
        Guid g => g.ToString(),
        DateTime t => DateTime.SpecifyKind(t, DateTimeKind.Utc).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
        DateOnly d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        _ => value
    };

    // ----- CSV -----

    /// <summary>The page as CSV for tools that prefer it: comma-separated, UTF-8 with BOM, header row, invariant numbers.</summary>
    public static byte[] ToCsv(string dataset, ReportingPageDto page)
    {
        var set = ReportingDatasets.Find(dataset)!;
        var sb = new StringBuilder();
        sb.Append(string.Join(',', set.Columns.Select(c => c.Name))).Append("\r\n");
        foreach (var row in page.Value)
        {
            sb.Append(string.Join(',', set.Columns.Select(c => CsvCell(row.GetValueOrDefault(c.Name))))).Append("\r\n");
        }
        return Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
    }

    private static string CsvCell(object? value)
    {
        var text = value switch
        {
            null => "",
            bool b => b ? "true" : "false",
            IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
            _ => value.ToString() ?? ""
        };
        // Text that a spreadsheet would run as a formula gets a leading apostrophe (as in the registers' CSV).
        if (value is string && text.Length > 0 && "=+-@\t\r".Contains(text[0]))
        {
            text = "'" + text;
        }
        return text.IndexOfAny(new[] { ',', '"', '\n', '\r' }) >= 0 ? "\"" + text.Replace("\"", "\"\"") + "\"" : text;
    }
}
