using System.Globalization;
using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Flow;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.SelfInspections;

/// <summary>
/// Release 4 (P15): what an accepted self-inspection does to the incoming inspection of the lot
/// (Settings › Self-inspection), and how an incoming inspection takes it. Kept apart from
/// <see cref="SelfInspectionService"/> so the inspection service can use it without a cycle.
/// </summary>
public sealed class SelfInspectionRelief
{
    public const string SettingKey = "selfInspection.rules";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly IAppDbContext _db;
    private readonly IClock _clock;

    public SelfInspectionRelief(IAppDbContext db, IClock clock)
    {
        _db = db;
        _clock = clock;
    }

    public async Task<SelfInspectionSettingsDto> SettingsAsync(CancellationToken ct)
    {
        var value = await _db.Settings.AsNoTracking().Where(s => s.Key == SettingKey).Select(s => s.Value).FirstOrDefaultAsync(ct);
        if (string.IsNullOrWhiteSpace(value))
        {
            return new SelfInspectionSettingsDto();
        }
        try
        {
            return JsonSerializer.Deserialize<SelfInspectionSettingsDto>(value, Json) ?? new SelfInspectionSettingsDto();
        }
        catch (JsonException)
        {
            return new SelfInspectionSettingsDto();
        }
    }

    public async Task SaveAsync(SelfInspectionSettingsDto value, CancellationToken ct)
    {
        var row = await _db.Settings.FirstOrDefaultAsync(s => s.Key == SettingKey, ct);
        if (row is null)
        {
            row = new AppSetting { Id = Guid.NewGuid(), Key = SettingKey };
            _db.Settings.Add(row);
        }
        row.Value = JsonSerializer.Serialize(value, Json);
    }

    /// <summary>
    /// The relief for a supplier and product type: the most specific rule (supplier and product type,
    /// then supplier, then product type), else the default.
    /// </summary>
    public static ReliefKind Match(SelfInspectionSettingsDto settings, Guid supplierId, Guid? productTypeId)
    {
        var rules = settings.Rules;
        var rule = rules.FirstOrDefault(r => r.SupplierId == supplierId && r.ProductTypeId != null && r.ProductTypeId == productTypeId)
            ?? rules.FirstOrDefault(r => r.SupplierId == supplierId && r.ProductTypeId == null)
            ?? rules.FirstOrDefault(r => r.SupplierId == null && r.ProductTypeId != null && r.ProductTypeId == productTypeId);
        var value = rule?.Relief ?? settings.DefaultRelief;
        return Enum.TryParse<ReliefKind>(value, true, out var relief) ? relief : ReliefKind.None;
    }

    /// <summary>
    /// Called when an incoming inspection starts: links the accepted, unused self-inspection of the same
    /// supplier, order and item (accepted within the valid days) and, when its relief is Reduced or
    /// Replace, samples on reduced inspection, unless the supplier is on tightened inspection. A lot
    /// sampled with relief is not counted in the switching state. Returns the self-inspection, or null.
    /// </summary>
    public async Task<SupplierInspection?> ApplyAsync(Inspection inspection, SamplingSettingsDto sampling, CancellationToken ct)
    {
        if (inspection.SupplierId is not Guid supplierId || string.IsNullOrWhiteSpace(inspection.OrderNo))
        {
            return null;
        }
        var settings = await SettingsAsync(ct);
        var since = _clock.UtcNow.AddDays(-Math.Max(1, settings.ValidDays));
        var orderNo = inspection.OrderNo;
        var itemNo = inspection.ItemNo;
        var self = await _db.SupplierInspections
            .Where(s => s.SupplierId == supplierId && s.Status == SelfInspectionStatus.Accepted && s.UsedByInspectionId == null
                && s.OrderNo == orderNo && s.ItemNo == itemNo && s.ReviewedAt != null && s.ReviewedAt >= since)
            .OrderByDescending(s => s.ReviewedAt)
            .FirstOrDefaultAsync(ct);
        if (self is null)
        {
            return null;
        }
        self.UsedByInspectionId = inspection.Id;
        inspection.SupplierInspectionId = self.Id;
        if (self.Relief != ReliefKind.None && sampling.Method == "Aql" && inspection.SamplingSeverity != AqlSeverity.Tightened)
        {
            inspection.SamplingSeverity = AqlSeverity.Reduced;
            inspection.SwitchStateId = null;
        }
        return self;
    }
}

/// <summary>
/// Release 4 (P15): suppliers inspect a lot before shipment with a checklist DAFA assigns; DAFA's QC
/// reviews it (accept, send back for correction, or reject). Internal endpoints for DAFA (QC managers
/// of the receiving site assign and review; everyone internal at the site reads), supplier endpoints
/// for the supplier's own users only.
/// </summary>
public sealed class SelfInspectionService
{
    public const int MaxPhotos = 100;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly IFileStore _files;
    private readonly RecordNotifier _notifier;
    private readonly InspectionNotifier _inspectionNotifier;
    private readonly SelfInspectionRelief _relief;
    private readonly Documents.DocumentResolver _documents;
    private readonly Settings.GeneralSettingsService _general;

    public SelfInspectionService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock, IFileStore files, RecordNotifier notifier,
        InspectionNotifier inspectionNotifier, SelfInspectionRelief relief, Documents.DocumentResolver documents, Settings.GeneralSettingsService general)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
        _files = files;
        _notifier = notifier;
        _inspectionNotifier = inspectionNotifier;
        _relief = relief;
        _documents = documents;
        _general = general;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    private async Task<AccessProfile> InternalAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "This is for DAFA users.");
        return profile;
    }

    private async Task<AccessProfile> SupplierAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsSupplier, "This is for supplier users only.");
        return profile;
    }

    // ----- Rules -----

    public static bool IsManager(SupplierInspection s, AccessProfile p) => p.CanSeeSite(s.SiteId) && (p.Has(AppRole.QcManager) || p.IsAdmin);

    public static bool CanAssign(AccessProfile p) => !p.IsExternal && (p.Has(AppRole.QcManager) || p.IsAdmin);

    public static bool CanAnswer(SupplierInspection s, AccessProfile p) =>
        p.IsSupplier && p.SupplierId == s.SupplierId && s.Status is SelfInspectionStatus.Assigned or SelfInspectionStatus.InProgress;

    public static bool CanReview(SupplierInspection s, AccessProfile p) => s.Status == SelfInspectionStatus.Submitted && IsManager(s, p);

    public static bool CanCancel(SupplierInspection s, AccessProfile p) =>
        s.Status is SelfInspectionStatus.Assigned or SelfInspectionStatus.InProgress or SelfInspectionStatus.Submitted && IsManager(s, p);

    public static bool IsOverdue(SupplierInspection s, DateOnly today) =>
        s.Status is SelfInspectionStatus.Assigned or SelfInspectionStatus.InProgress && s.DueDate < today;

    // ----- Internal: queries -----

    public async Task<Paged<SelfInspectionListItemDto>> ListAsync(SelfInspectionQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var q = Filter(_db.SupplierInspections.AsNoTracking(), query);
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(s => ids.Contains(s.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(s => s.SiteId == siteId);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(s => s.SupplierId == supplierId);
        }
        return await PageAsync(q, query, ct);
    }

    private static IQueryable<SupplierInspection> Filter(IQueryable<SupplierInspection> q, SelfInspectionQuery query)
    {
        var statuses = (query.Status ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => Enum.TryParse<SelfInspectionStatus>(s, true, out var st) ? (SelfInspectionStatus?)st : null).Where(s => s.HasValue).Select(s => s!.Value).ToList();
        if (statuses.Count > 0)
        {
            q = q.Where(s => statuses.Contains(s.Status));
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(s => EF.Functions.Like(s.Number, like) || EF.Functions.Like(s.OrderNo, like) || EF.Functions.Like(s.ItemNo, like) || EF.Functions.Like(s.ItemName, like));
        }
        return q;
    }

    private async Task<Paged<SelfInspectionListItemDto>> PageAsync(IQueryable<SupplierInspection> q, SelfInspectionQuery query, CancellationToken ct)
    {
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        // Waiting for review first, then open ones by due date, then the rest newest first.
        var rows = await q.OrderBy(s => s.Status == SelfInspectionStatus.Submitted ? 0 : s.Status == SelfInspectionStatus.Assigned || s.Status == SelfInspectionStatus.InProgress ? 1 : 2)
            .ThenBy(s => s.Status == SelfInspectionStatus.Assigned || s.Status == SelfInspectionStatus.InProgress ? s.DueDate : DateOnly.MinValue)
            .ThenByDescending(s => s.CreatedAt)
            .Skip((page - 1) * size).Take(size).ToListAsync(ct);
        return new Paged<SelfInspectionListItemDto> { Page = page, PageSize = size, Total = total, Items = await ToListItemsAsync(rows, ct) };
    }

    private async Task<List<SelfInspectionListItemDto>> ToListItemsAsync(List<SupplierInspection> rows, CancellationToken ct)
    {
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var supplierIds = rows.Select(r => r.SupplierId).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var usedIds = rows.Where(r => r.UsedByInspectionId.HasValue).Select(r => r.UsedByInspectionId!.Value).ToList();
        var used = await _db.Inspections.AsNoTracking().Where(i => usedIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Number, ct);
        var today = Today;
        return rows.Select(s => new SelfInspectionListItemDto
        {
            Id = s.Id,
            Number = s.Number,
            SiteId = s.SiteId,
            SiteCode = sites.GetValueOrDefault(s.SiteId, ""),
            SupplierId = s.SupplierId,
            SupplierName = suppliers.GetValueOrDefault(s.SupplierId, ""),
            OrderNo = s.OrderNo,
            ItemNo = s.ItemNo,
            ItemName = s.ItemName,
            Quantity = s.Quantity,
            Unit = s.Unit,
            ShipDate = s.ShipDate,
            DueDate = s.DueDate,
            Status = s.Status.ToString(),
            Result = s.Result.ToString(),
            Relief = s.Relief.ToString(),
            Overdue = IsOverdue(s, today),
            TemplateName = s.TemplateName,
            UsedByInspectionNumber = s.UsedByInspectionId is Guid u ? used.GetValueOrDefault(u) : null,
            SubmittedAt = s.SubmittedAt,
            CreatedAt = s.CreatedAt
        }).ToList();
    }

    public async Task<byte[]> ExportCsvAsync(SelfInspectionQuery query, CancellationToken ct)
    {
        query.Page = 1;
        query.PageSize = Paging.MaxPageSize;
        var profile = await InternalAsync(ct);
        var q = Filter(_db.SupplierInspections.AsNoTracking(), query);
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(s => ids.Contains(s.SiteId));
        }
        if (query.SiteId is Guid siteId)
        {
            q = q.Where(s => s.SiteId == siteId);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(s => s.SupplierId == supplierId);
        }
        var rows = await q.OrderByDescending(s => s.CreatedAt).Take(10_000).ToListAsync(ct);
        var items = await ToListItemsAsync(rows, ct);
        return Csv.Build(new[] { "Number", "Site", "Supplier", "Status", "Result", "Relief", "Order", "Item no", "Item name", "Quantity", "Unit", "Ship date", "Due", "Overdue", "Checklist", "Incoming inspection", "Submitted (UTC)", "Created (UTC)" },
            items.Select(s => new[]
            {
                s.Number, s.SiteCode, s.SupplierName, s.Status, s.Result, s.Relief, s.OrderNo, s.ItemNo, s.ItemName, Csv.Num(s.Quantity), s.Unit,
                s.ShipDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "", s.DueDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), s.Overdue ? "Yes" : "No",
                s.TemplateName, s.UsedByInspectionNumber ?? "", Csv.Time(s.SubmittedAt), Csv.Time(s.CreatedAt)
            }));
    }

    public async Task<SelfInspectionDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var s = await FindInternalAsync(id, profile, ct);
        return await ToDtoAsync(s, profile, ct);
    }

    private async Task<SupplierInspection> FindInternalAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var q = track ? _db.SupplierInspections : _db.SupplierInspections.AsNoTracking();
        var s = await q.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (s is null || !profile.CanSeeSite(s.SiteId))
        {
            throw new NotFoundException("The self-inspection was not found.");
        }
        return s;
    }

    // ----- Internal: assign, review, cancel -----

    public async Task<SelfInspectionDto> CreateAsync(CreateSelfInspectionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(CanAssign(profile), "Only QC managers and administrators assign self-inspections to suppliers.");
        var v = new Validator();
        var now = _clock.UtcNow;
        var s = new SupplierInspection { Id = Guid.NewGuid(), CreatedAt = now, UpdatedAt = now, CreatedById = profile.UserId, Status = SelfInspectionStatus.Assigned };
        string? productTypeCode = null;
        if (input.OrderId is Guid orderId)
        {
            var order = await _db.Orders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == orderId, ct) ?? throw new NotFoundException("The order was not found.");
            Guard.Require(profile.CanSeeSite(order.SiteId), "You do not have access to this site.");
            v.Require(order.Kind == OrderKind.Purchase, "orderId", "Choose a purchase order.");
            s.SiteId = order.SiteId;
            s.OrderNo = order.OrderNo;
            s.ItemNo = order.ItemNo;
            s.ItemName = order.ItemName;
            s.Quantity = order.Quantity;
            s.Unit = order.Unit;
            productTypeCode = order.ProductTypeCode;
            if (!string.IsNullOrWhiteSpace(order.SupplierNumber))
            {
                s.SupplierId = await _db.Suppliers.AsNoTracking().Where(x => x.Number == order.SupplierNumber).Select(x => x.Id).FirstOrDefaultAsync(ct);
            }
        }
        else
        {
            v.Require(input.SiteId is not null, "siteId", "Choose the receiving site.");
            v.ThrowIfInvalid();
            Guard.Require(profile.CanSeeSite(input.SiteId!.Value), "You do not have access to this site.");
            v.Require(await _db.Sites.AnyAsync(x => x.Id == input.SiteId && x.IsActive, ct), "siteId", "Choose the receiving site.");
            s.SiteId = input.SiteId!.Value;
            s.OrderNo = (input.OrderNo ?? "").Trim();
            s.ItemNo = (input.ItemNo ?? "").Trim();
            s.ItemName = (input.ItemName ?? "").Trim();
        }
        if (input.SupplierId is Guid supplierId)
        {
            s.SupplierId = supplierId;
        }
        if (input.Quantity is decimal quantity)
        {
            s.Quantity = quantity;
        }
        if (!string.IsNullOrWhiteSpace(input.Unit))
        {
            s.Unit = input.Unit.Trim()[..Math.Min(16, input.Unit.Trim().Length)];
        }
        v.Require(s.SupplierId != Guid.Empty && await _db.Suppliers.AnyAsync(x => x.Id == s.SupplierId && x.IsActive, ct), "supplierId", "Choose the supplier.");
        v.Require(!string.IsNullOrWhiteSpace(s.OrderNo), "orderNo", "Give the purchase order number.");
        v.Require(s.OrderNo.Length <= 64 && s.ItemNo.Length <= 64 && s.ItemName.Length <= 300, "orderNo", "Order and item number are at most 64 characters.");
        v.Require(!string.IsNullOrWhiteSpace(s.ItemNo) || !string.IsNullOrWhiteSpace(s.ItemName), "itemNo", "Give the item.");
        v.Require(s.Quantity is > 0 and <= 100_000_000, "quantity", "Give the quantity to ship.");
        v.Require((input.Instructions ?? "").Length <= 2000, "instructions", "Instructions can be at most 2000 characters.");
        var template = input.TemplateId is Guid templateId
            ? await _db.Templates.AsNoTracking().FirstOrDefaultAsync(t => t.Id == templateId && t.Status == TemplateStatus.Published, ct)
            : null;
        v.Require(template is not null, "templateId", "Choose a published checklist.");
        var due = input.DueDate ?? (input.ShipDate is DateOnly ship && ship > Today ? ship : Today.AddDays(7));
        v.Require(due >= Today, "dueDate", "The due date cannot be in the past.");
        v.Require(due <= Today.AddYears(1), "dueDate", "The due date can be at most a year ahead.");
        v.ThrowIfInvalid();

        // The incoming inspection type it stands in for: the checklist's first type for purchase orders.
        var typeIds = TemplateService.Ids(template!.InspectionTypeIds);
        var types = await _db.InspectionTypes.AsNoTracking().Where(t => typeIds.Contains(t.Id)).ToListAsync(ct);
        s.InspectionTypeId = types.Where(t => t.OrderKind == OrderKind.Purchase).Select(t => t.Id).FirstOrDefault();
        if (s.InspectionTypeId == Guid.Empty)
        {
            s.InspectionTypeId = types.Select(t => t.Id).FirstOrDefault();
        }
        if (productTypeCode is null && !string.IsNullOrWhiteSpace(s.ItemNo))
        {
            var itemNo = s.ItemNo;
            productTypeCode = await _db.Items.AsNoTracking().Where(x => x.Number == itemNo).Select(x => x.ProductTypeCode).FirstOrDefaultAsync(ct);
        }
        if (!string.IsNullOrWhiteSpace(productTypeCode))
        {
            var code = productTypeCode.Trim().ToUpperInvariant();
            s.ProductTypeId = await _db.ProductTypes.AsNoTracking().Where(p => p.Code == code).Select(p => (Guid?)p.Id).FirstOrDefaultAsync(ct);
        }
        // The checklist as it is now, with the product type's limits. Signatures and notifications
        // are DAFA's: signature items are not required from the supplier and rules notify nobody.
        var content = TemplateContent.Parse(template.ContentJson);
        var productType = s.ProductTypeId is Guid ptId ? await _db.ProductTypes.AsNoTracking().FirstOrDefaultAsync(p => p.Id == ptId, ct) : null;
        MasterData.SpecificationService.Apply(content, productType, now);
        foreach (var item in content.AllItems)
        {
            if (item.Type == ItemTypes.Signature)
            {
                item.Required = false;
            }
            foreach (var rule in item.Rules)
            {
                rule.NotifyUserIds = new List<Guid>();
                rule.NotifyRoles = new List<string>();
            }
        }
        s.TemplateId = template.Id;
        s.TemplateFamilyId = template.FamilyId;
        s.TemplateVersion = template.Version;
        s.TemplateName = template.Name;
        s.TemplateSnapshotJson = content.ToJson();
        s.ShipDate = input.ShipDate;
        s.DueDate = due;
        s.Instructions = string.IsNullOrWhiteSpace(input.Instructions) ? null : input.Instructions.Trim();

        var supplierName = await _db.Suppliers.AsNoTracking().Where(x => x.Id == s.SupplierId).Select(x => x.Name).FirstAsync(ct);
        for (var attempt = 1; ; attempt++)
        {
            s.Number = await NextNumberAsync(ct);
            _db.SupplierInspections.Add(s);
            _audit.Record("SupplierInspection", s.Id, "Assigned", $"Self-inspection {s.Number} assigned to {supplierName} for order {s.OrderNo} ({s.TemplateName} v{s.TemplateVersion}), due {Iso(s.DueDate)}.", siteId: s.SiteId);
            await _notifier.SelfAssignedAsync(s, ct);
            try
            {
                await _db.SaveChangesAsync(ct);
                break;
            }
            catch (DbUpdateException) when (attempt < 3)
            {
                _db.DiscardChanges();
            }
        }
        return await ToDtoAsync(s, profile, ct);
    }

    public async Task<SelfInspectionDto> ReviewAsync(Guid id, SelfInspectionReviewInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var s = await FindInternalAsync(id, profile, ct, track: true);
        Guard.Require(CanReview(s, profile), "Only a QC manager of the receiving site can review a submitted self-inspection.");
        CheckVersion(s, input.Version);
        var v = new Validator();
        var decision = input.Decision ?? "";
        v.Require(decision is "Accept" or "Return" or "Reject", "decision", "Accept, return or reject.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        v.Require(decision == "Accept" || !string.IsNullOrWhiteSpace(input.Comment), "comment", "Say why.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        var comment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        string outcomeKey;
        if (decision == "Return")
        {
            s.Status = SelfInspectionStatus.InProgress;
            s.ReturnComment = comment;
            outcomeKey = "returned";
            _audit.Record("SupplierInspection", s.Id, "Returned", $"Self-inspection {s.Number} sent back to the supplier: {comment}", siteId: s.SiteId);
        }
        else
        {
            s.Status = decision == "Accept" ? SelfInspectionStatus.Accepted : SelfInspectionStatus.Rejected;
            s.ReviewedAt = now;
            s.ReviewedById = profile.UserId;
            s.ReviewComment = comment;
            if (decision == "Accept")
            {
                var relief = SelfInspectionRelief.Match(await _relief.SettingsAsync(ct), s.SupplierId, s.ProductTypeId);
                // A failed self-inspection is accepted as information only: it never reduces the incoming inspection.
                s.Relief = s.Result == InspectionResult.Fail ? ReliefKind.None : relief;
                outcomeKey = "accepted";
                _audit.Record("SupplierInspection", s.Id, "Accepted", $"Self-inspection {s.Number} accepted (incoming inspection: {ReliefText(s.Relief)}){(comment is null ? "." : ": " + comment)}", siteId: s.SiteId);
            }
            else
            {
                s.Relief = ReliefKind.None;
                outcomeKey = "rejected";
                _audit.Record("SupplierInspection", s.Id, "Rejected", $"Self-inspection {s.Number} rejected: {comment}", siteId: s.SiteId);
            }
        }
        s.UpdatedAt = now;
        await _notifier.SelfReviewedAsync(s, outcomeKey, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(s, profile, ct);
    }

    public static string ReliefText(ReliefKind relief) => relief switch
    {
        ReliefKind.Reduced => "reduced",
        ReliefKind.Replace => "replaced",
        _ => "as usual"
    };

    public async Task<SelfInspectionDto> CancelAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var s = await FindInternalAsync(id, profile, ct, track: true);
        Guard.Require(CanCancel(s, profile), "Only a QC manager of the receiving site can cancel an open self-inspection.");
        CheckVersion(s, input.Version);
        var v = new Validator();
        v.RequireText(input.Comment, "comment", "Reason", 2000);
        v.ThrowIfInvalid();
        s.Status = SelfInspectionStatus.Cancelled;
        s.ReviewComment = input.Comment!.Trim();
        s.UpdatedAt = _clock.UtcNow;
        _audit.Record("SupplierInspection", s.Id, "Cancelled", $"Self-inspection {s.Number} cancelled: {s.ReviewComment}", siteId: s.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(s, profile, ct);
    }

    public async Task<(Stream Content, string ContentType)> OpenPhotoAsync(Guid id, Guid photoId, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        SupplierInspection? s;
        if (profile.IsExternal)
        {
            Guard.Require(profile.IsSupplier, "This is for supplier users only.");
            s = await _db.SupplierInspections.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.SupplierId == profile.SupplierId, ct);
        }
        else
        {
            s = await _db.SupplierInspections.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id, ct);
            s = s is not null && profile.CanSeeSite(s.SiteId) ? s : null;
        }
        if (s is null)
        {
            throw new NotFoundException("The self-inspection was not found.");
        }
        var photo = await _db.SupplierInspectionPhotos.AsNoTracking().FirstOrDefaultAsync(p => p.Id == photoId && p.SupplierInspectionId == id, ct)
            ?? throw new NotFoundException("The photo was not found.");
        return (await _files.OpenAsync(photo.FileKey, ct), photo.ContentType);
    }

    // ----- Settings -----

    public async Task<SelfInspectionSettingsDto> GetSettingsAsync(CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators change the self-inspection rules.");
        return await _relief.SettingsAsync(ct);
    }

    public async Task<SelfInspectionSettingsDto> SaveSettingsAsync(SelfInspectionSettingsDto input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators change the self-inspection rules.");
        var v = new Validator();
        static bool Known(string? r) => Enum.TryParse<ReliefKind>(r ?? "", true, out var x) && Enum.IsDefined(x);
        v.Require(Known(input.DefaultRelief), "defaultRelief", "Choose none, reduced or replace.");
        v.Require(input.ValidDays is >= 1 and <= 365, "validDays", "Valid for 1 to 365 days.");
        var rules = input.Rules ?? new List<SelfInspectionRuleDto>();
        v.Require(rules.Count <= 200, "rules", "At most 200 rules.");
        v.Require(rules.All(r => Known(r.Relief)), "rules", "Choose none, reduced or replace for every rule.");
        v.Require(rules.All(r => r.SupplierId is not null || r.ProductTypeId is not null), "rules", "A rule names a supplier, a product type or both.");
        v.Require(rules.Select(r => (r.SupplierId, r.ProductTypeId)).Distinct().Count() == rules.Count, "rules", "Each supplier and product type can have one rule.");
        var supplierIds = rules.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var productTypeIds = rules.Where(r => r.ProductTypeId.HasValue).Select(r => r.ProductTypeId!.Value).Distinct().ToList();
        v.Require(await _db.Suppliers.CountAsync(x => supplierIds.Contains(x.Id), ct) == supplierIds.Count, "rules", "A supplier was not found.");
        v.Require(await _db.ProductTypes.CountAsync(x => productTypeIds.Contains(x.Id), ct) == productTypeIds.Count, "rules", "A product type was not found.");
        v.ThrowIfInvalid();
        static string Norm(string? r) => Enum.Parse<ReliefKind>(r!, true).ToString();
        var value = new SelfInspectionSettingsDto
        {
            DefaultRelief = Norm(input.DefaultRelief),
            ValidDays = input.ValidDays,
            Rules = rules.Select(r => new SelfInspectionRuleDto { SupplierId = r.SupplierId, ProductTypeId = r.ProductTypeId, Relief = Norm(r.Relief) }).ToList()
        };
        await _relief.SaveAsync(value, ct);
        _audit.Record("Setting", null, "Self-inspection rules changed", $"Accepted self-inspections: incoming inspection {value.DefaultRelief.ToLowerInvariant()} by default, {value.Rules.Count} rule(s), valid {value.ValidDays} days.");
        await _db.SaveChangesAsync(ct);
        return value;
    }

    // ----- Supplier portal -----

    public async Task<Paged<SelfInspectionListItemDto>> SupplierListAsync(SelfInspectionQuery query, CancellationToken ct)
    {
        var profile = await SupplierAsync(ct);
        var sid = profile.SupplierId!.Value;
        var q = Filter(_db.SupplierInspections.AsNoTracking().Where(s => s.SupplierId == sid && s.Status != SelfInspectionStatus.Cancelled), query);
        var page = await PageAsync(q, query, ct);
        foreach (var item in page.Items)
        {
            // The incoming inspection is DAFA's.
            item.UsedByInspectionNumber = null;
        }
        return page;
    }

    private async Task<SupplierInspection> FindSupplierAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var q = track ? _db.SupplierInspections : _db.SupplierInspections.AsNoTracking();
        return await q.FirstOrDefaultAsync(x => x.Id == id && x.SupplierId == profile.SupplierId && x.Status != SelfInspectionStatus.Cancelled, ct)
            ?? throw new NotFoundException("The self-inspection was not found.");
    }

    public async Task<SelfInspectionDto> SupplierGetAsync(Guid id, CancellationToken ct)
    {
        var profile = await SupplierAsync(ct);
        return await ToDtoAsync(await FindSupplierAsync(id, profile, ct), profile, ct);
    }

    public async Task<SelfInspectionDto> AnswerAsync(Guid id, string itemId, AnswerInput input, CancellationToken ct)
    {
        var profile = await SupplierAsync(ct);
        var s = await FindSupplierAsync(id, profile, ct, track: true);
        Guard.Require(CanAnswer(s, profile), "This self-inspection cannot be changed now.");
        var content = TemplateContent.Parse(s.TemplateSnapshotJson);
        var item = content.AllItems.FirstOrDefault(i => i.Id == itemId) ?? throw new NotFoundException("The checklist item was not found.");
        var v = new Validator();
        var given = AnswerOutcome.None;
        if (!string.IsNullOrWhiteSpace(input.Outcome))
        {
            v.Require(Enum.TryParse(input.Outcome, true, out given), "outcome", "Outcome must be Pass, Fail, NotApplicable or None.");
        }
        v.Require(given != AnswerOutcome.NotApplicable || !item.Required || item.Type is ItemTypes.PassFail or ItemTypes.YesNo, "outcome", "This item must be answered.");
        var choices = (input.Choices ?? new List<string>()).Distinct().ToList();
        v.Require(choices.All(c => item.Choices.Any(x => x.Id == c)), "choices", "Unknown choice.");
        v.Require(item.Type is not (ItemTypes.SingleChoice or ItemTypes.YesNo) || choices.Count <= 1, "choices", "Choose one option.");
        v.Require((input.TextValue ?? "").Length <= 4000, "textValue", "Text can be at most 4000 characters.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        var number = ItemTypes.IsNumeric(item.Type) ? input.NumberValue : null;
        v.Require(number is null || Math.Abs(number.Value) <= 1_000_000_000m, "numberValue", "The number is too large.");
        var textValue = string.IsNullOrWhiteSpace(input.TextValue) ? null : input.TextValue.Trim();
        v.ThrowIfInvalid();
        var hasPhoto = await _db.SupplierInspectionPhotos.AnyAsync(p => p.SupplierInspectionId == id && p.ItemId == itemId, ct);
        var outcome = InspectionRules.Evaluate(item, given, number, textValue, choices, hasPhoto, false);
        var answer = await _db.SupplierInspectionAnswers.FirstOrDefaultAsync(a => a.SupplierInspectionId == id && a.ItemId == itemId, ct);
        var empty = outcome == AnswerOutcome.None && number is null && textValue is null && choices.Count == 0 && string.IsNullOrWhiteSpace(input.Comment);
        if (empty)
        {
            if (answer is not null)
            {
                _db.SupplierInspectionAnswers.Remove(answer);
            }
        }
        else
        {
            if (answer is null)
            {
                answer = new SupplierInspectionAnswer { Id = Guid.NewGuid(), SupplierInspectionId = id, ItemId = itemId };
                _db.SupplierInspectionAnswers.Add(answer);
            }
            answer.Outcome = outcome;
            answer.NumberValue = number;
            answer.TextValue = item.Type is ItemTypes.Text or ItemTypes.Date or ItemTypes.Time ? textValue : null;
            answer.Choices = choices.Count == 0 ? null : "|" + string.Join("|", choices) + "|";
            answer.Comment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
            answer.AnsweredAt = _clock.UtcNow;
            answer.AnsweredById = profile.UserId;
        }
        if (s.Status == SelfInspectionStatus.Assigned)
        {
            s.Status = SelfInspectionStatus.InProgress;
            s.StartedAt = _clock.UtcNow;
        }
        s.UpdatedAt = _clock.UtcNow;
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(s, profile, ct);
    }

    public async Task<SelfInspectionDto> AddPhotoAsync(Guid id, string? itemId, UploadedFile file, CancellationToken ct)
    {
        var profile = await SupplierAsync(ct);
        var s = await FindSupplierAsync(id, profile, ct, track: true);
        Guard.Require(CanAnswer(s, profile), "This self-inspection cannot be changed now.");
        var content = TemplateContent.Parse(s.TemplateSnapshotJson);
        var v = new Validator();
        var type = await InspectionMediaService.SniffImageAsync(file, v);
        var max = await _general.MaxUploadBytesAsync(ct);
        v.Require(file.Length <= max, "file", Settings.GeneralSettingsService.TooLarge("photo", max));
        v.Require(itemId is null || content.AllItems.Any(i => i.Id == itemId), "itemId", "The checklist item was not found.");
        v.Require(await _db.SupplierInspectionPhotos.CountAsync(p => p.SupplierInspectionId == id, ct) < MaxPhotos, "file", $"A self-inspection can have at most {MaxPhotos} photos.");
        v.ThrowIfInvalid();
        var key = await _files.SaveAsync($"self-inspections/{id:N}", type == "image/png" ? "photo.png" : type == "image/webp" ? "photo.webp" : "photo.jpg", type!, file.Content, ct);
        _db.SupplierInspectionPhotos.Add(new SupplierInspectionPhoto
        {
            Id = Guid.NewGuid(),
            SupplierInspectionId = id,
            ItemId = itemId,
            FileKey = key,
            ContentType = type!,
            Size = file.Length,
            UploadedAt = _clock.UtcNow,
            UploadedById = profile.UserId
        });
        if (s.Status == SelfInspectionStatus.Assigned)
        {
            s.Status = SelfInspectionStatus.InProgress;
            s.StartedAt = _clock.UtcNow;
        }
        s.UpdatedAt = _clock.UtcNow;
        await _db.SaveChangesAsync(ct);
        await SyncPhotoAnswerAsync(s, content, itemId, profile, ct);
        return await ToDtoAsync(s, profile, ct);
    }

    public async Task<SelfInspectionDto> DeletePhotoAsync(Guid id, Guid photoId, CancellationToken ct)
    {
        var profile = await SupplierAsync(ct);
        var s = await FindSupplierAsync(id, profile, ct, track: true);
        Guard.Require(CanAnswer(s, profile), "This self-inspection cannot be changed now.");
        var photo = await _db.SupplierInspectionPhotos.FirstOrDefaultAsync(p => p.Id == photoId && p.SupplierInspectionId == id, ct) ?? throw new NotFoundException("The photo was not found.");
        _db.SupplierInspectionPhotos.Remove(photo);
        s.UpdatedAt = _clock.UtcNow;
        await _db.SaveChangesAsync(ct);
        try
        {
            await _files.DeleteAsync(photo.FileKey, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // The row is gone; an orphaned file does no harm.
        }
        await SyncPhotoAnswerAsync(s, TemplateContent.Parse(s.TemplateSnapshotJson), photo.ItemId, profile, ct);
        return await ToDtoAsync(s, profile, ct);
    }

    /// <summary>An information item is answered by its photo.</summary>
    private async Task SyncPhotoAnswerAsync(SupplierInspection s, TemplateContent content, string? itemId, AccessProfile profile, CancellationToken ct)
    {
        var item = itemId is null ? null : content.AllItems.FirstOrDefault(i => i.Id == itemId);
        if (item is null || item.Type != ItemTypes.Info)
        {
            return;
        }
        var hasPhoto = await _db.SupplierInspectionPhotos.AnyAsync(p => p.SupplierInspectionId == s.Id && p.ItemId == itemId, ct);
        var answer = await _db.SupplierInspectionAnswers.FirstOrDefaultAsync(a => a.SupplierInspectionId == s.Id && a.ItemId == itemId, ct);
        if (hasPhoto && answer is null)
        {
            _db.SupplierInspectionAnswers.Add(new SupplierInspectionAnswer { Id = Guid.NewGuid(), SupplierInspectionId = s.Id, ItemId = itemId!, Outcome = AnswerOutcome.Pass, AnsweredAt = _clock.UtcNow, AnsweredById = profile.UserId });
        }
        else if (!hasPhoto && answer is not null && answer.Comment is null)
        {
            _db.SupplierInspectionAnswers.Remove(answer);
        }
        await _db.SaveChangesAsync(ct);
    }

    public async Task<SelfInspectionDto> SubmitAsync(Guid id, SelfInspectionSubmitInput input, CancellationToken ct)
    {
        var profile = await SupplierAsync(ct);
        var s = await FindSupplierAsync(id, profile, ct, track: true);
        Guard.Require(CanAnswer(s, profile), "This self-inspection cannot be submitted now.");
        CheckVersion(s, input.Version);
        var v = new Validator();
        v.RequireText(input.PerformedBy, "performedBy", "Inspected by", 200);
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        var (content, facts, state, photos) = await AssessAsync(s, ct);
        var missing = InspectionRules.Missing(new TemplateSnapshot { Content = content }, state, facts, photos);
        v.Require(missing.Count == 0, "answers", string.Join(" ", missing));
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        s.Result = ResultOf(content, state, facts);
        s.Status = SelfInspectionStatus.Submitted;
        s.PerformedBy = input.PerformedBy!.Trim();
        s.SupplierComment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        s.SubmittedAt = now;
        s.SubmittedById = profile.UserId;
        s.StartedAt ??= now;
        s.UpdatedAt = now;
        _audit.Record("SupplierInspection", s.Id, "Submitted", $"Self-inspection {s.Number} submitted by {s.PerformedBy} with the result {s.Result}.", siteId: s.SiteId);
        var recipients = (await _inspectionNotifier.SiteManagersAsync(s.SiteId, ct)).Append(s.CreatedById).Distinct();
        var supplierName = await _db.Suppliers.AsNoTracking().Where(x => x.Id == s.SupplierId).Select(x => x.Name).FirstAsync(ct);
        await _notifier.SelfSubmittedAsync(s, recipients, supplierName, profile, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(s, profile, ct);
    }

    /// <summary>Pass, or Fail when a visible answer fails (the supplier's own verdict; DAFA reviews it).</summary>
    public static InspectionResult ResultOf(TemplateContent content, ChecklistState state, IReadOnlyDictionary<string, AnswerFacts> facts) =>
        content.AllItems.Any(i => state.IsVisible(i.Id) && facts.TryGetValue(i.Id, out var a) && a.Outcome == AnswerOutcome.Fail)
            ? InspectionResult.Fail
            : InspectionResult.Pass;

    private async Task<(TemplateContent Content, Dictionary<string, AnswerFacts> Facts, ChecklistState State, HashSet<string> Photos)> AssessAsync(SupplierInspection s, CancellationToken ct)
    {
        var content = TemplateContent.Parse(s.TemplateSnapshotJson);
        var answers = await _db.SupplierInspectionAnswers.AsNoTracking().Where(a => a.SupplierInspectionId == s.Id).ToListAsync(ct);
        var facts = answers.ToDictionary(a => a.ItemId, a => new AnswerFacts(a.Outcome, a.NumberValue, (a.Choices ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries), !string.IsNullOrWhiteSpace(a.Comment)));
        var photos = (await _db.SupplierInspectionPhotos.AsNoTracking().Where(p => p.SupplierInspectionId == s.Id && p.ItemId != null).Select(p => p.ItemId!).ToListAsync(ct)).ToHashSet();
        return (content, facts, InspectionRules.State(content, facts), photos);
    }

    // ----- Shared -----

    private async Task<string> NextNumberAsync(CancellationToken ct)
    {
        var year = _clock.UtcNow.Year;
        var key = "SSI-" + year;
        var seq = await _db.Sequences.FirstOrDefaultAsync(x => x.Key == key, ct);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        seq.Last++;
        return $"SSI-{year}-{seq.Last:D5}";
    }

    private static void CheckVersion(SupplierInspection s, Guid version)
    {
        if (version != s.Version)
        {
            throw new ConflictException("Someone else changed this self-inspection. Reload to see the latest version.", ProblemTypes.Stale);
        }
    }

    private static string Iso(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public async Task<SelfInspectionDto> ToDtoAsync(SupplierInspection s, AccessProfile profile, CancellationToken ct)
    {
        var site = await _db.Sites.AsNoTracking().FirstAsync(x => x.Id == s.SiteId, ct);
        var supplierName = await _db.Suppliers.AsNoTracking().Where(x => x.Id == s.SupplierId).Select(x => x.Name).FirstOrDefaultAsync(ct) ?? "";
        var (content, facts, state, itemPhotos) = await AssessAsync(s, ct);
        var answers = await _db.SupplierInspectionAnswers.AsNoTracking().Where(a => a.SupplierInspectionId == s.Id).ToListAsync(ct);
        var photos = await _db.SupplierInspectionPhotos.AsNoTracking().Where(p => p.SupplierInspectionId == s.Id).OrderBy(p => p.UploadedAt).ToListAsync(ct);
        var open = s.Status is SelfInspectionStatus.Assigned or SelfInspectionStatus.InProgress;
        var external = profile.IsExternal;
        var names = await _db.Users.AsNoTracking().Where(u => u.Id == s.CreatedById || u.Id == s.ReviewedById).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        LinkedInspectionDto? used = null;
        if (!external && s.UsedByInspectionId is Guid usedId)
        {
            used = await _db.Inspections.AsNoTracking().Where(i => i.Id == usedId)
                .Select(i => new LinkedInspectionDto { Id = i.Id, Number = i.Number, Status = i.Status.ToString(), Result = i.Result.ToString(), CreatedAt = i.CreatedAt, ApprovedAt = i.ApprovedAt })
                .FirstOrDefaultAsync(ct);
        }
        // Documents shared with suppliers that apply to this lot (batch G): the supplier opens them in the portal.
        var documents = new List<SelfInspectionDocumentDto>();
        if (s.InspectionTypeId != Guid.Empty)
        {
            var applicable = await _documents.ApplicableAsync(s.SiteId, s.InspectionTypeId, s.ProductTypeId, s.ItemNo, Documents.DocumentResolver.ChecklistDocuments(content), ct);
            documents = applicable.Where(a => a.Document.ShareWithSupplier)
                .Select(a => new SelfInspectionDocumentDto { Id = a.Document.Id, Number = a.Document.Number, Title = a.Document.Title, Revision = a.Revision.Revision })
                .ToList();
        }
        var history = external
            ? new List<AuditEvent>()
            : await _db.AuditEvents.AsNoTracking().Where(a => a.EntityType == "SupplierInspection" && a.EntityId == s.Id).OrderByDescending(a => a.At).Take(100).ToListAsync(ct);
        return new SelfInspectionDto
        {
            Id = s.Id,
            Number = s.Number,
            SiteId = s.SiteId,
            SiteCode = site.Code,
            SiteName = site.Name,
            SupplierId = s.SupplierId,
            SupplierName = supplierName,
            OrderNo = s.OrderNo,
            ItemNo = s.ItemNo,
            ItemName = s.ItemName,
            Quantity = s.Quantity,
            Unit = s.Unit,
            ShipDate = s.ShipDate,
            DueDate = s.DueDate,
            Overdue = IsOverdue(s, Today),
            Instructions = s.Instructions,
            TemplateId = s.TemplateId,
            TemplateName = s.TemplateName,
            TemplateVersion = s.TemplateVersion,
            Content = content,
            Status = s.Status.ToString(),
            Result = s.Result.ToString(),
            PerformedBy = s.PerformedBy,
            SupplierComment = s.SupplierComment,
            ReturnComment = s.ReturnComment,
            SubmittedAt = s.SubmittedAt,
            ReviewedAt = s.ReviewedAt,
            ReviewedByName = external || s.ReviewedById is not Guid rb ? null : names.GetValueOrDefault(rb),
            ReviewComment = s.ReviewComment,
            Relief = s.Relief.ToString(),
            UsedByInspection = used,
            Answers = answers.Select(a => new SelfInspectionAnswerDto
            {
                ItemId = a.ItemId,
                Outcome = a.Outcome.ToString(),
                NumberValue = a.NumberValue,
                TextValue = a.TextValue,
                Choices = (a.Choices ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).ToList(),
                Comment = a.Comment
            }).ToList(),
            Photos = photos.Select(p => new SelfInspectionPhotoDto { Id = p.Id, ItemId = p.ItemId, UploadedAt = p.UploadedAt }).ToList(),
            HiddenItemIds = state.HiddenItems.ToList(),
            Missing = open ? InspectionRules.Missing(new TemplateSnapshot { Content = content }, state, facts, itemPhotos) : new List<string>(),
            Documents = documents,
            CreatedByName = external ? "" : names.GetValueOrDefault(s.CreatedById, ""),
            CreatedAt = s.CreatedAt,
            History = history.Select(h => new CapaHistoryDto { At = h.At, UserName = h.UserName, Action = h.Action, Text = h.Text }).ToList(),
            Version = s.Version,
            Can = new SelfInspectionPermissionsDto
            {
                CanAnswer = CanAnswer(s, profile),
                CanSubmit = CanAnswer(s, profile),
                CanReview = CanReview(s, profile),
                CanCancel = CanCancel(s, profile)
            }
        };
    }
}
