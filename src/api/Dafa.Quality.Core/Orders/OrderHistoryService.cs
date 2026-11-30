using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Complaints;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Flow;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Orders;

/// <summary>
/// Round 3, batch A: one order and what happened to it, for the order page the search opens. The
/// order is read through <see cref="OrderService"/> (404 when the user cannot see it), its
/// inspections, NCRs and complaints through the services that own those registers, so the page
/// never shows more than the registers would. Defects and photos belong to those inspections.
/// Internal users only, like the NCR and complaint registers.
/// </summary>
public sealed class OrderHistoryService
{
    /// <summary>At most this many rows per list; an order rarely has more than a handful.</summary>
    public const int MaxRows = 200;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly OrderService _orders;
    private readonly InspectionService _inspections;
    private readonly NcrService _ncrs;
    private readonly ComplaintService _complaints;

    public OrderHistoryService(IAppDbContext db, ICurrentUser currentUser, OrderService orders, InspectionService inspections, NcrService ncrs, ComplaintService complaints)
    {
        _db = db;
        _currentUser = currentUser;
        _orders = orders;
        _inspections = inspections;
        _ncrs = ncrs;
        _complaints = complaints;
    }

    public async Task<OrderHistoryDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "The order history is internal.");
        var order = await _orders.GetAsync(id, ct);

        var inspections = (await _inspections.ListAsync(new InspectionQuery { OrderId = id, PageSize = MaxRows }, ct)).Items;
        var numbers = inspections.ToDictionary(i => i.Id, i => i.Number);
        var inspectionIds = numbers.Keys.ToList();

        var defects = await _db.Defects.AsNoTracking().Where(d => inspectionIds.Contains(d.InspectionId))
            .OrderByDescending(d => d.CreatedAt).Take(MaxRows).ToListAsync(ct);
        var typeIds = defects.Where(d => d.DefectTypeId.HasValue).Select(d => d.DefectTypeId!.Value).Distinct().ToList();
        var types = await _db.DefectTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, ct);

        var photos = await _db.Photos.AsNoTracking().Where(p => inspectionIds.Contains(p.InspectionId))
            .OrderByDescending(p => p.UploadedAt).Take(MaxRows).ToListAsync(ct);

        // NCRs and complaints carry the order number as text: search the register, then keep exact matches at the order's site.
        var ncrs = (await _ncrs.ListAsync(new NcrQuery { Q = order.OrderNo, SiteId = order.SiteId, PageSize = MaxRows }, ct)).Items
            .Where(n => SameNumber(n.OrderNo, order.OrderNo)).ToList();
        var complaints = (await _complaints.ListAsync(new ComplaintQuery { Q = order.OrderNo, SiteId = order.SiteId, PageSize = MaxRows }, ct)).Items
            .Where(c => SameNumber(c.OrderNo, order.OrderNo)).ToList();

        return new OrderHistoryDto
        {
            Order = order,
            Inspections = inspections,
            Defects = defects.Select(d =>
            {
                var type = d.DefectTypeId is Guid typeId ? types.GetValueOrDefault(typeId) : null;
                return new OrderDefectDto
                {
                    Id = d.Id,
                    InspectionId = d.InspectionId,
                    InspectionNumber = numbers.GetValueOrDefault(d.InspectionId, ""),
                    DefectTypeName = type is null ? null : LanguageCodes.Pick(profile.Language, type.Name, type.NameDa, type.NamePl, type.NameIt),
                    Description = d.Description,
                    Severity = d.Severity.ToString(),
                    Quantity = d.Quantity,
                    Disposition = d.Disposition.ToString(),
                    CreatedAt = d.CreatedAt
                };
            }).ToList(),
            Ncrs = ncrs,
            Complaints = complaints,
            Photos = photos.Select(p => new OrderPhotoDto
            {
                Id = p.Id,
                InspectionId = p.InspectionId,
                InspectionNumber = numbers.GetValueOrDefault(p.InspectionId, ""),
                DefectId = p.DefectId,
                Caption = p.Caption,
                Annotated = p.AnnotatedFileKey != null,
                UploadedAt = p.UploadedAt
            }).ToList()
        };
    }

    private static bool SameNumber(string? a, string b) => string.Equals((a ?? "").Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);
}
