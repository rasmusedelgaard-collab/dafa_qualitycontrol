using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Inspections;

/// <summary>
/// Release 4 (P12): the defect photo gallery: the photos taken of registered defects, newest first,
/// filtered on site, supplier, item, product type, defect type, severity and date. Internal users see
/// the inspections of their sites (the same scope as the inspection register); supplier users see the
/// photos of the inspections shared with their supplier and of the defects they may see (the same
/// rule as the photo endpoint of the supplier portal).
/// </summary>
public sealed class PhotoGalleryService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;

    public PhotoGalleryService(IAppDbContext db, ICurrentUser currentUser)
    {
        _db = db;
        _currentUser = currentUser;
    }

    public async Task<Paged<GalleryPhotoDto>> ListAsync(GalleryQuery query, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "The gallery is for internal users here.");
        var inspections = _db.Inspections.AsNoTracking();
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            inspections = inspections.Where(i => ids.Contains(i.SiteId));
        }
        return await PageAsync(query, inspections, _db.Defects.AsNoTracking(), external: false, ct);
    }

    public async Task<Paged<GalleryPhotoDto>> SupplierListAsync(GalleryQuery query, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsSupplier, "This is for supplier users only.");
        var sid = profile.SupplierId!.Value;
        var inspections = _db.Inspections.AsNoTracking().Where(i => i.SupplierId == sid && i.SharedWithSupplierAt != null);
        var defects = _db.Defects.AsNoTracking().Where(d => d.SupplierId == null || d.SupplierId == sid);
        // A supplier filters on its own lots only.
        query.SupplierId = null;
        query.SiteId = null;
        return await PageAsync(query, inspections, defects, external: true, ct);
    }

    private async Task<Paged<GalleryPhotoDto>> PageAsync(GalleryQuery query, IQueryable<Inspection> inspections, IQueryable<Defect> defects, bool external, CancellationToken ct)
    {
        if (query.SiteId is Guid siteId)
        {
            inspections = inspections.Where(i => i.SiteId == siteId);
        }
        if (query.SupplierId is Guid supplierId)
        {
            inspections = inspections.Where(i => i.SupplierId == supplierId);
        }
        if (query.ProductTypeId is Guid productTypeId)
        {
            inspections = inspections.Where(i => i.ProductTypeId == productTypeId);
        }
        var item = (query.ItemNo ?? "").Trim();
        if (item.Length > 0)
        {
            var like = "%" + item.Replace("%", "").Replace("_", "") + "%";
            inspections = inspections.Where(i => EF.Functions.Like(i.ItemNo, like) || EF.Functions.Like(i.ItemName, like));
        }
        if (query.DefectTypeId is Guid defectTypeId)
        {
            defects = defects.Where(d => d.DefectTypeId == defectTypeId);
        }
        if (Enum.TryParse<Severity>(query.Severity ?? "", true, out var severity))
        {
            defects = defects.Where(d => d.Severity == severity);
        }
        var photos = _db.Photos.AsNoTracking().Where(p => p.DefectId != null);
        if (query.From is DateOnly from)
        {
            var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            photos = photos.Where(p => p.UploadedAt >= start);
        }
        if (query.To is DateOnly to)
        {
            var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            photos = photos.Where(p => p.UploadedAt < end);
        }
        var q = from p in photos
                join d in defects on p.DefectId equals d.Id
                join i in inspections on p.InspectionId equals i.Id
                select new { p, d, i };
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(x => x.p.UploadedAt).ThenBy(x => x.p.Id).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        var siteIds = rows.Select(r => r.i.SiteId).Distinct().ToList();
        var sites = await _db.Sites.AsNoTracking().Where(s => siteIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var supplierIds = rows.Where(r => r.i.SupplierId != null).Select(r => r.i.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        return new Paged<GalleryPhotoDto>
        {
            Page = page,
            PageSize = size,
            Total = total,
            Items = rows.Select(r => new GalleryPhotoDto
            {
                PhotoId = r.p.Id,
                InspectionId = r.i.Id,
                InspectionNumber = r.i.Number,
                DefectId = r.d.Id,
                DefectDescription = r.d.Description,
                DefectTypeId = r.d.DefectTypeId,
                Severity = r.d.Severity.ToString(),
                SiteCode = external ? null : sites.GetValueOrDefault(r.i.SiteId),
                ItemNo = r.i.ItemNo,
                ItemName = r.i.ItemName,
                ProductTypeId = r.i.ProductTypeId,
                SupplierId = r.i.SupplierId,
                SupplierName = r.i.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
                Caption = r.p.Caption,
                Annotated = r.p.AnnotatedFileKey != null,
                TakenAt = r.p.UploadedAt
            }).ToList()
        };
    }
}
