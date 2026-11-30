using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Inspections;

/// <summary>
/// Defects found in an inspection, with disposition and cost of poor quality: hours × the site's
/// hourly rate (fixed when the defect is logged) plus materials, in the site currency and in DKK.
/// </summary>
public sealed class DefectService
{
    private readonly IAppDbContext _db;
    private readonly InspectionService _inspections;
    private readonly AuditService _audit;
    private readonly IClock _clock;

    public DefectService(IAppDbContext db, InspectionService inspections, AuditService audit, IClock clock)
    {
        _db = db;
        _inspections = inspections;
        _audit = audit;
        _clock = clock;
    }

    public async Task<InspectionDto> CreateAsync(Guid inspectionId, DefectInput input, CancellationToken ct)
    {
        var (profile, inspection) = await ChangeableAsync(inspectionId, ct);
        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == inspection.SiteId, ct);
        var defect = new Defect
        {
            Id = Guid.NewGuid(),
            InspectionId = inspection.Id,
            SiteId = inspection.SiteId,
            HourlyRate = site.HourlyRate,
            Currency = site.Currency,
            CreatedAt = _clock.UtcNow,
            CreatedById = profile.UserId
        };
        await ApplyAsync(defect, inspection, input, isNew: true, ct);
        _db.Defects.Add(defect);
        _audit.Record("Inspection", inspection.Id, "Defect logged", $"{defect.Severity} defect on {inspection.Number}: {Short(defect.Description)} ({defect.Quantity:0.##} pcs, {defect.Disposition}).");
        await _db.SaveChangesAsync(ct);
        await _inspections.RecomputeAsync(inspection, ct);
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    public async Task<InspectionDto> UpdateAsync(Guid inspectionId, Guid defectId, DefectInput input, CancellationToken ct)
    {
        var (profile, inspection) = await ChangeableAsync(inspectionId, ct);
        var defect = await _db.Defects.FirstOrDefaultAsync(d => d.Id == defectId && d.InspectionId == inspectionId, ct) ?? throw new NotFoundException("The defect was not found.");
        var before = $"{defect.Severity}, {defect.Quantity:0.##}, {defect.Disposition}, {defect.CostTotal:0.##} {defect.Currency}";
        await ApplyAsync(defect, inspection, input, isNew: false, ct);
        var after = $"{defect.Severity}, {defect.Quantity:0.##}, {defect.Disposition}, {defect.CostTotal:0.##} {defect.Currency}";
        if (before != after)
        {
            _audit.Record("Inspection", inspection.Id, "Defect changed", $"Defect \"{Short(defect.Description)}\" on {inspection.Number}: {before} → {after}.");
        }
        await _db.SaveChangesAsync(ct);
        await _inspections.RecomputeAsync(inspection, ct);
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    public async Task<InspectionDto> DeleteAsync(Guid inspectionId, Guid defectId, CancellationToken ct)
    {
        var (profile, inspection) = await ChangeableAsync(inspectionId, ct);
        var defect = await _db.Defects.FirstOrDefaultAsync(d => d.Id == defectId && d.InspectionId == inspectionId, ct) ?? throw new NotFoundException("The defect was not found.");
        // Photos of the defect stay on the inspection as evidence.
        foreach (var photo in await _db.Photos.Where(p => p.DefectId == defectId).ToListAsync(ct))
        {
            photo.DefectId = null;
        }
        _db.Defects.Remove(defect);
        _audit.Record("Inspection", inspection.Id, "Defect removed", $"Defect \"{Short(defect.Description)}\" removed from {inspection.Number}.");
        await _db.SaveChangesAsync(ct);
        await _inspections.RecomputeAsync(inspection, ct);
        return await _inspections.ToDtoAsync(inspection, profile, ct);
    }

    /// <summary>Defects across inspections the user can see (Manage › Defects).</summary>
    public async Task<DefectPageDto> ListAsync(DefectQuery query, CancellationToken ct)
    {
        var profile = await _inspections.InternalAsync(ct);
        var q = _db.Defects.AsNoTracking();
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(d => ids.Contains(d.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(d => d.SiteId == siteId);
        }
        if (Enum.TryParse<Severity>(query.Severity ?? "", true, out var severity))
        {
            q = q.Where(d => d.Severity == severity);
        }
        if (Enum.TryParse<Disposition>(query.Disposition ?? "", true, out var disposition))
        {
            q = q.Where(d => d.Disposition == disposition);
        }
        if (query.DefectTypeId is Guid typeId)
        {
            q = q.Where(d => d.DefectTypeId == typeId);
        }
        if (query.DefectCategoryId is Guid categoryId)
        {
            q = q.Where(d => d.DefectTypeId != null && _db.DefectTypes.Any(t => t.Id == d.DefectTypeId && t.CategoryId == categoryId));
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(d => d.SupplierId == supplierId);
        }
        if (query.InspectionTypeId is Guid inspectionTypeId)
        {
            q = q.Where(d => _db.Inspections.Any(i => i.Id == d.InspectionId && i.InspectionTypeId == inspectionTypeId));
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            q = q.Where(d => _db.Inspections.Any(i => i.Id == d.InspectionId && i.ProductTypeId == productTypeId));
        }
        var start = query.From?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var end = query.To?.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        if (DateBases.IsCompleted(query.DateBasis))
        {
            // The dashboards' period: defects of approved (or closed) inspections, by approval time.
            q = q.Where(d => _db.Inspections.Any(i => i.Id == d.InspectionId
                && (i.Status == InspectionStatus.Approved || i.Status == InspectionStatus.Closed) && i.ApprovedAt != null
                && (start == null || i.ApprovedAt >= start) && (end == null || i.ApprovedAt < end)));
        }
        else
        {
            if (start is not null)
            {
                q = q.Where(d => d.CreatedAt >= start);
            }
            if (end is not null)
            {
                q = q.Where(d => d.CreatedAt < end);
            }
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(d => EF.Functions.Like(d.Description, like)
                || _db.Inspections.Any(i => i.Id == d.InspectionId && (EF.Functions.Like(i.Number, like) || EF.Functions.Like(i.OrderNo, like) || EF.Functions.Like(i.ItemNo, like) || EF.Functions.Like(i.ItemName, like))));
        }

        // Totals in memory: SQLite (tests, local) cannot sum decimals; the filtered set is small.
        var sums = await q.Select(d => new { d.Quantity, d.CostDkk }).ToListAsync(ct);
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var rows = await q.OrderByDescending(d => d.CreatedAt).Skip((page - 1) * size).Take(size).ToListAsync(ct);

        var inspectionIds = rows.Select(r => r.InspectionId).Distinct().ToList();
        var inspections = await _db.Inspections.AsNoTracking().Where(i => inspectionIds.Contains(i.Id))
            .Select(i => new { i.Id, i.Number, i.Status, i.OrderNo, i.ItemNo, i.ItemName }).ToDictionaryAsync(i => i.Id, ct);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var supplierIds = rows.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var userIds = rows.Select(r => r.CreatedById).Distinct().ToList();
        var users = await _db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        var defectIds = rows.Select(r => r.Id).ToList();
        var photos = await _db.Photos.AsNoTracking().Where(p => p.DefectId != null && defectIds.Contains(p.DefectId.Value)).GroupBy(p => p.DefectId!.Value)
            .Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct);

        return new DefectPageDto
        {
            Page = page,
            PageSize = size,
            Total = sums.Count,
            TotalQuantity = sums.Sum(s => s.Quantity),
            TotalCostDkk = Math.Round(sums.Sum(s => s.CostDkk), 2),
            Items = rows.Select(d =>
            {
                var i = inspections.GetValueOrDefault(d.InspectionId);
                return new DefectListItemDto
                {
                    Id = d.Id,
                    InspectionId = d.InspectionId,
                    InspectionNumber = i?.Number ?? "",
                    InspectionStatus = i?.Status.ToString() ?? "",
                    SiteId = d.SiteId,
                    SiteCode = sites.GetValueOrDefault(d.SiteId, ""),
                    OrderNo = i?.OrderNo ?? "",
                    ItemNo = i?.ItemNo ?? "",
                    ItemName = i?.ItemName ?? "",
                    DefectTypeId = d.DefectTypeId,
                    SupplierId = d.SupplierId,
                    SupplierName = d.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
                    Description = d.Description,
                    Severity = d.Severity.ToString(),
                    Quantity = d.Quantity,
                    Disposition = d.Disposition.ToString(),
                    Currency = d.Currency,
                    CostTotal = d.CostTotal,
                    CostDkk = d.CostDkk,
                    PhotoCount = photos.GetValueOrDefault(d.Id),
                    CreatedAt = d.CreatedAt,
                    CreatedByName = users.GetValueOrDefault(d.CreatedById, "")
                };
            }).ToList()
        };
    }

    // ----- Helpers -----

    /// <summary>The inspector while editing; the QC manager also while approving (to set the disposition).</summary>
    private async Task<(AccessProfile Profile, Inspection Inspection)> ChangeableAsync(Guid id, CancellationToken ct)
    {
        var profile = await _inspections.InternalAsync(ct);
        var inspection = await _inspections.FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(InspectionService.CanEdit(inspection, profile) || InspectionService.CanApprove(inspection, profile), "The defects of this inspection cannot be changed now.");
        return (profile, inspection);
    }

    private async Task ApplyAsync(Defect defect, Inspection inspection, DefectInput input, bool isNew, CancellationToken ct)
    {
        var v = new Validator();
        DefectType? type = null;
        if (input.DefectTypeId is Guid typeId)
        {
            type = await _db.DefectTypes.AsNoTracking().FirstOrDefaultAsync(t => t.Id == typeId, ct);
            v.Require(type is not null && (type.IsActive || defect.DefectTypeId == typeId), "defectTypeId", "Choose a defect type from the catalogue.");
        }
        var snapshot = InspectionService.Snapshot(inspection);
        var item = input.ItemId is null ? null : snapshot.Content.AllItems.FirstOrDefault(i => i.Id == input.ItemId);
        v.Require(input.ItemId is null || item is not null, "itemId", "The checklist item was not found.");
        var description = (input.Description ?? "").Trim();
        v.Require(description.Length > 0 || type is not null, "description", "Choose a defect type or describe the defect.");
        v.Require(description.Length <= 2000, "description", "Description can be at most 2000 characters.");

        var severity = type?.DefaultSeverity ?? (item is not null && Enum.TryParse<Severity>(item.Severity, true, out var itemSeverity) ? itemSeverity : Severity.Major);
        if (!string.IsNullOrWhiteSpace(input.Severity))
        {
            v.Require(Enum.TryParse(input.Severity, true, out severity), "severity", "Severity must be Critical, Major or Minor.");
        }
        var disposition = Disposition.Hold;
        if (!string.IsNullOrWhiteSpace(input.Disposition))
        {
            v.Require(Enum.TryParse(input.Disposition, true, out disposition), "disposition", "Choose a disposition.");
        }
        var quantity = input.Quantity ?? 1;
        v.Require(quantity > 0 && quantity <= 10_000_000, "quantity", "Quantity must be more than 0.");
        v.Require(input.Hours is null || (input.Hours >= 0 && input.Hours <= 10_000), "hours", "Hours must be between 0 and 10,000.");
        v.Require(input.MaterialQuantity is null || input.MaterialQuantity >= 0, "materialQuantity", "Material quantity cannot be negative.");
        v.Require(input.MaterialUnitPrice is null || input.MaterialUnitPrice >= 0, "materialUnitPrice", "Unit price cannot be negative.");
        v.Require(input.MaterialAmount is null || input.MaterialAmount >= 0, "materialAmount", "Material amount cannot be negative.");
        var supplierId = input.SupplierId ?? (isNew ? inspection.SupplierId : defect.SupplierId);
        if (input.SupplierId is Guid sid)
        {
            v.Require(await _db.Suppliers.AnyAsync(s => s.Id == sid, ct), "supplierId", "The supplier was not found.");
        }
        v.ThrowIfInvalid();

        defect.DefectTypeId = type?.Id;
        defect.ItemId = item?.Id;
        defect.Description = description.Length > 0 ? description : type!.Name;
        defect.Severity = severity;
        defect.Quantity = quantity;
        defect.Disposition = disposition;
        defect.Hours = input.Hours;
        defect.MaterialQuantity = input.MaterialQuantity;
        defect.MaterialUnitPrice = input.MaterialUnitPrice;
        defect.MaterialAmount = input.MaterialAmount;
        defect.SupplierId = supplierId;
        defect.UpdatedAt = _clock.UtcNow;
        defect.CostTotal = Cost(defect.Hours, defect.HourlyRate, defect.MaterialQuantity, defect.MaterialUnitPrice, defect.MaterialAmount);
        var fx = defect.Currency == "DKK" ? 1m : await _db.FxRates.AsNoTracking().Where(f => f.Currency == defect.Currency).Select(f => (decimal?)f.RateToDkk).FirstOrDefaultAsync(ct) ?? 0m;
        defect.CostDkk = Math.Round(defect.CostTotal * fx, 2);
    }

    /// <summary>Hours × rate + materials (quantity × unit price when both are given, else the amount).</summary>
    public static decimal Cost(decimal? hours, decimal rate, decimal? materialQuantity, decimal? materialUnitPrice, decimal? materialAmount)
    {
        var materials = materialQuantity is decimal mq && materialUnitPrice is decimal mp ? mq * mp : materialAmount ?? 0;
        return Math.Round((hours ?? 0) * rate + materials, 2);
    }

    private static string Short(string text) => text.Length <= 80 ? text : text[..77] + "...";
}
