using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Capas;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Flow;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Complaints;

/// <summary>
/// Release 4 (P18): customer complaints. Open → Investigating → Responded → Closed. Logged by any
/// internal user who inspects or manages at the site; investigated and answered by the owner (a
/// QC manager can take over); closed by a QC manager of the site. Linked to inspections, an NCR and
/// a CAPA; attached files (photos, documents, e-mails) are kept in the file store under
/// <c>complaints/</c>. Round 3, batch B: the customer comes from the site's customer list. Internal only.
/// </summary>
public sealed class ComplaintService
{
    public const int MaxAttachments = 50;
    /// <summary>Default time to answer the customer.</summary>
    public const int DefaultResponseDays = 14;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly IFileStore _files;
    private readonly RecordNotifier _notifier;
    private readonly InspectionNotifier _inspectionNotifier;
    private readonly NcrService _ncrs;
    private readonly CapaService _capas;
    private readonly Settings.GeneralSettingsService _general;

    public ComplaintService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock, IFileStore files, RecordNotifier notifier,
        InspectionNotifier inspectionNotifier, NcrService ncrs, CapaService capas, Settings.GeneralSettingsService general)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
        _files = files;
        _notifier = notifier;
        _inspectionNotifier = inspectionNotifier;
        _ncrs = ncrs;
        _capas = capas;
        _general = general;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    private async Task<AccessProfile> InternalAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Customer complaints are internal.");
        return profile;
    }

    // ----- Rules -----

    public static bool CanCreate(AccessProfile p) =>
        !p.IsExternal && (p.Has(AppRole.Inspector) || p.Has(AppRole.ProductionUser) || p.Has(AppRole.QcManager) || p.IsAdmin);

    public static bool IsManager(Complaint c, AccessProfile p) => p.CanSeeSite(c.SiteId) && (p.Has(AppRole.QcManager) || p.IsAdmin);

    private static bool IsOwner(Complaint c, AccessProfile p) => c.OwnerId == p.UserId;

    public static bool CanEdit(Complaint c, AccessProfile p) =>
        c.Status is ComplaintStatus.Open or ComplaintStatus.Investigating && p.CanSeeSite(c.SiteId) && (IsManager(c, p) || IsOwner(c, p) || c.CreatedById == p.UserId);

    public static bool CanAssign(Complaint c, AccessProfile p) => c.Status != ComplaintStatus.Closed && (IsManager(c, p) || (IsOwner(c, p) && p.CanSeeSite(c.SiteId)));

    public static bool CanStart(Complaint c, AccessProfile p) => c.Status == ComplaintStatus.Open && (IsManager(c, p) || IsOwner(c, p));

    public static bool CanRespond(Complaint c, AccessProfile p) => c.Status is ComplaintStatus.Open or ComplaintStatus.Investigating && (IsManager(c, p) || IsOwner(c, p));

    public static bool CanClose(Complaint c, AccessProfile p) => c.Status == ComplaintStatus.Responded && IsManager(c, p);

    public static bool CanReopen(Complaint c, AccessProfile p) => c.Status is ComplaintStatus.Responded or ComplaintStatus.Closed && IsManager(c, p);

    public static bool CanLink(Complaint c, AccessProfile p) => c.Status != ComplaintStatus.Closed && p.CanSeeSite(c.SiteId) && (IsManager(c, p) || IsOwner(c, p) || c.CreatedById == p.UserId);

    public static bool IsOverdue(Complaint c, DateOnly today) => c.Status is ComplaintStatus.Open or ComplaintStatus.Investigating && c.ResponseDue < today;

    // ----- Queries -----

    public async Task<Paged<ComplaintListItemDto>> ListAsync(ComplaintQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var q = Filter(query, profile);
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        // Not closed first, then by the response date; closed ones newest first.
        var rows = await q.OrderBy(c => c.Status == ComplaintStatus.Closed ? 1 : 0).ThenBy(c => c.ResponseDue).ThenByDescending(c => c.CreatedAt)
            .Skip((page - 1) * size).Take(size).ToListAsync(ct);
        return new Paged<ComplaintListItemDto> { Page = page, PageSize = size, Total = total, Items = await ToListItemsAsync(rows, ct) };
    }

    private IQueryable<Complaint> Filter(ComplaintQuery query, AccessProfile profile)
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
        var statuses = (query.Status ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => Enum.TryParse<ComplaintStatus>(s, true, out var st) ? (ComplaintStatus?)st : null).Where(s => s.HasValue).Select(s => s!.Value).ToList();
        if (statuses.Count > 0)
        {
            q = q.Where(c => statuses.Contains(c.Status));
        }
        if (Enum.TryParse<Severity>(query.Severity ?? "", true, out var severity))
        {
            q = q.Where(c => c.Severity == severity);
        }
        if (query.CustomerId is Guid customerId)
        {
            q = q.Where(c => c.CustomerId == customerId);
        }
        if (query.Linked is bool linked)
        {
            q = linked ? q.Where(c => c.CustomerId != null) : q.Where(c => c.CustomerId == null);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(c => c.SupplierId == supplierId);
        }
        if (query.DefectTypeId is Guid defectTypeId)
        {
            q = q.Where(c => c.DefectTypeId == defectTypeId);
        }
        if (query.DefectCategoryId is Guid categoryId)
        {
            q = q.Where(c => _db.DefectTypes.Any(t => t.Id == c.DefectTypeId && t.CategoryId == categoryId));
        }
        if (!string.IsNullOrWhiteSpace(query.ItemNo))
        {
            var itemNo = query.ItemNo.Trim();
            q = q.Where(c => c.ItemNo == itemNo);
        }
        if (query.OwnerId is Guid ownerId)
        {
            q = q.Where(c => c.OwnerId == ownerId);
        }
        if (query.Mine)
        {
            var me = profile.UserId;
            q = q.Where(c => c.OwnerId == me && c.Status != ComplaintStatus.Closed);
        }
        if (query.Overdue)
        {
            var today = Today;
            q = q.Where(c => (c.Status == ComplaintStatus.Open || c.Status == ComplaintStatus.Investigating) && c.ResponseDue < today);
        }
        if (query.InspectionId is Guid inspectionId)
        {
            q = q.Where(c => _db.ComplaintInspections.Any(l => l.ComplaintId == c.Id && l.InspectionId == inspectionId));
        }
        if (query.From is DateOnly from)
        {
            q = q.Where(c => c.ReceivedOn >= from);
        }
        if (query.To is DateOnly to)
        {
            q = q.Where(c => c.ReceivedOn <= to);
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(c => EF.Functions.Like(c.Number, like) || EF.Functions.Like(c.CustomerName, like) || (c.CustomerNo != null && EF.Functions.Like(c.CustomerNo, like)) || EF.Functions.Like(c.ItemNo, like)
                || EF.Functions.Like(c.ItemName, like) || EF.Functions.Like(c.OrderNo, like) || EF.Functions.Like(c.LotNo, like)
                || EF.Functions.Like(c.Description, like) || (c.CustomerReference != null && EF.Functions.Like(c.CustomerReference, like)));
        }
        return q;
    }

    private async Task<List<ComplaintListItemDto>> ToListItemsAsync(List<Complaint> rows, CancellationToken ct)
    {
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var ownerIds = rows.Select(r => r.OwnerId).Distinct().ToList();
        var owners = await _db.Users.AsNoTracking().Where(u => ownerIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        var supplierIds = rows.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var ids = rows.Select(r => r.Id).ToList();
        var files = await _db.ComplaintAttachments.AsNoTracking().Where(p => ids.Contains(p.ComplaintId))
            .GroupBy(p => p.ComplaintId).Select(g => new { Id = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.Id, x => x.Count, ct);
        var today = Today;
        return rows.Select(c => new ComplaintListItemDto
        {
            Id = c.Id,
            Number = c.Number,
            SiteId = c.SiteId,
            SiteCode = sites.GetValueOrDefault(c.SiteId, ""),
            CustomerId = c.CustomerId,
            CustomerNo = c.CustomerNo,
            CustomerName = c.CustomerName,
            CustomerReference = c.CustomerReference,
            ReceivedOn = c.ReceivedOn,
            OrderNo = c.OrderNo,
            ItemNo = c.ItemNo,
            ItemName = c.ItemName,
            LotNo = c.LotNo,
            DefectTypeId = c.DefectTypeId,
            SupplierName = c.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
            Severity = c.Severity.ToString(),
            Status = c.Status.ToString(),
            OwnerId = c.OwnerId,
            OwnerName = owners.GetValueOrDefault(c.OwnerId, ""),
            ResponseDue = c.ResponseDue,
            Overdue = IsOverdue(c, today),
            Justified = c.Justified,
            Attachments = files.GetValueOrDefault(c.Id),
            Description = c.Description,
            CreatedAt = c.CreatedAt
        }).ToList();
    }

    public async Task<byte[]> ExportCsvAsync(ComplaintQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var rows = await Filter(query, profile).OrderByDescending(c => c.ReceivedOn).ThenByDescending(c => c.CreatedAt).Take(10_000).ToListAsync(ct);
        var items = await ToListItemsAsync(rows, ct);
        var defectTypes = await _db.DefectTypes.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Code + " " + t.Name, ct);
        return Csv.Build(new[] { "Number", "Site", "Status", "Customer no", "Customer", "Customer linked", "Customer reference", "Received", "Order", "Item no", "Item name", "Lot", "Defect type", "Severity", "Supplier", "Owner", "Response due", "Overdue", "Justified", "Attachments", "Description", "Created (UTC)" },
            items.Select(c => new[]
            {
                c.Number, c.SiteCode, c.Status, c.CustomerNo ?? "", c.CustomerName, c.CustomerId is null ? "No" : "Yes", c.CustomerReference ?? "", Iso(c.ReceivedOn), c.OrderNo, c.ItemNo, c.ItemName, c.LotNo,
                c.DefectTypeId is Guid t ? defectTypes.GetValueOrDefault(t, "") : "", c.Severity, c.SupplierName ?? "", c.OwnerName, Iso(c.ResponseDue),
                c.Overdue ? "Yes" : "No", c.Justified is null ? "" : c.Justified.Value ? "Yes" : "No", c.Attachments.ToString(CultureInfo.InvariantCulture), c.Description, Csv.Time(c.CreatedAt)
            }));
    }

    public async Task<ComplaintDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        return await ToDtoAsync(await FindAsync(id, profile, ct), profile, ct);
    }

    private async Task<Complaint> FindAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var q = track ? _db.Complaints : _db.Complaints.AsNoTracking();
        var c = await q.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (c is null || !profile.CanSeeSite(c.SiteId))
        {
            throw new NotFoundException("The complaint was not found.");
        }
        return c;
    }

    // ----- Create and edit -----

    public async Task<ComplaintDto> CreateAsync(ComplaintInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(CanCreate(profile), "You cannot log customer complaints.");
        var v = new Validator();
        var now = _clock.UtcNow;
        var c = new Complaint { Id = Guid.NewGuid(), CreatedAt = now, UpdatedAt = now, CreatedById = profile.UserId, Status = ComplaintStatus.Open };
        Inspection? inspection = null;
        if (input.InspectionId is Guid inspectionId)
        {
            inspection = await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == inspectionId, ct);
            if (inspection is null || !profile.CanSeeSite(inspection.SiteId))
            {
                throw new NotFoundException("The inspection was not found.");
            }
        }
        var siteId = input.SiteId ?? inspection?.SiteId;
        v.Require(siteId is not null, "siteId", "Choose the site.");
        v.ThrowIfInvalid();
        Guard.Require(profile.CanSeeSite(siteId!.Value), "You do not have access to this site.");
        v.Require(await _db.Sites.AnyAsync(s => s.Id == siteId && s.IsActive, ct), "siteId", "Choose the site.");
        c.SiteId = siteId.Value;
        if (inspection is not null)
        {
            input.OrderNo ??= inspection.OrderNo;
            input.ItemNo ??= inspection.ItemNo;
            input.ItemName ??= inspection.ItemName;
            input.CustomerName ??= inspection.CustomerName;
            input.SupplierId ??= inspection.SupplierId;
        }
        await ApplyAsync(c, input, v, profile, isNew: true, ct);
        c.ReceivedOn = input.ReceivedOn ?? Today;
        c.ResponseDue = input.ResponseDue ?? c.ReceivedOn.AddDays(DefaultResponseDays);
        v.Require(c.ReceivedOn <= Today, "receivedOn", "The complaint cannot be received in the future.");
        v.Require(c.ResponseDue >= c.ReceivedOn, "responseDue", "The response date cannot be before the complaint was received.");
        var owner = input.OwnerId ?? profile.UserId;
        v.Require(await CanOwnAsync(owner, c.SiteId, ct), "ownerId", "The owner must be an active DAFA user of the site.");
        v.ThrowIfInvalid();
        c.OwnerId = owner;

        for (var attempt = 1; ; attempt++)
        {
            c.Number = await NextNumberAsync(ct);
            _db.Complaints.Add(c);
            if (inspection is not null)
            {
                _db.ComplaintInspections.Add(new ComplaintInspection { Id = Guid.NewGuid(), ComplaintId = c.Id, InspectionId = inspection.Id, LinkedAt = now, LinkedById = profile.UserId });
            }
            _audit.Record("Complaint", c.Id, "Created", $"Customer complaint {c.Number} from {c.CustomerName} logged: {Short(c.Description)}", siteId: c.SiteId);
            await _notifier.ComplaintAssignedAsync(c, profile, ct);
            await _notifier.ComplaintNewAsync(c, await _inspectionNotifier.SiteManagersAsync(c.SiteId, ct), profile, ct);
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
        return await ToDtoAsync(c, profile, ct);
    }

    /// <summary>
    /// Round 3, batch B: the customer. A chosen customer must be one of the complaint's site (an
    /// inactive one only when it is already the complaint's). Without a choice the typed name is
    /// matched to the site's list; free text is kept only for a site without customers, or when a
    /// complaint that is not linked keeps its old text unchanged.
    /// </summary>
    private async Task ApplyCustomerAsync(Complaint c, ComplaintInput input, Validator v, bool isNew, CancellationToken ct)
    {
        Customer? chosen = null;
        if (input.CustomerId is Guid customerId)
        {
            chosen = await _db.Customers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == customerId, ct);
            if (chosen is null || chosen.SiteId != c.SiteId || (!chosen.IsActive && c.CustomerId != customerId))
            {
                v.Add("customerId", "Choose a customer of the complaint's site.");
                return;
            }
        }
        else
        {
            chosen = await MasterData.CustomerLinks.MatchAsync(_db, c.SiteId, input.CustomerName, ct);
        }
        if (chosen is not null)
        {
            c.CustomerId = chosen.Id;
            c.CustomerNo = chosen.Number;
            c.CustomerName = chosen.Name;
            return;
        }
        var typed = (input.CustomerName ?? "").Trim();
        var keepsLegacy = !isNew && c.CustomerId is null && typed == c.CustomerName;
        if (!keepsLegacy && await _db.Customers.AnyAsync(x => x.SiteId == c.SiteId && x.IsActive, ct))
        {
            v.Add("customerId", "Choose the customer from the customer list.");
            return;
        }
        v.RequireText(input.CustomerName, "customerName", "Customer", 200);
        if (typed.Length is > 0 and <= 200)
        {
            c.CustomerId = null;
            c.CustomerNo = null;
            c.CustomerName = typed;
        }
    }

    private async Task ApplyAsync(Complaint c, ComplaintInput input, Validator v, AccessProfile profile, bool isNew, CancellationToken ct)
    {
        await ApplyCustomerAsync(c, input, v, isNew, ct);
        v.RequireText(input.Description, "description", "Description", 4000);
        v.Require((input.CustomerReference ?? "").Trim().Length <= 100, "customerReference", "The customer's reference can be at most 100 characters.");
        v.Require((input.OrderNo ?? "").Trim().Length <= 64 && (input.ItemNo ?? "").Trim().Length <= 64 && (input.LotNo ?? "").Trim().Length <= 64, "itemNo", "Order, item and lot numbers are at most 64 characters.");
        v.Require((input.ItemName ?? "").Trim().Length <= 300, "itemName", "Item name can be at most 300 characters.");
        v.Require(!string.IsNullOrWhiteSpace(input.ItemNo) || !string.IsNullOrWhiteSpace(input.ItemName), "itemNo", "Give the item.");
        v.Require(input.Quantity is null || input.Quantity is > 0 and <= 100_000_000, "quantity", "The quantity must be more than 0.");
        var severity = Severity.Major;
        v.Require(input.Severity is null || Enum.TryParse(input.Severity, true, out severity) && Enum.IsDefined(severity), "severity", "Choose critical, major or minor.");
        if (input.DefectTypeId is Guid typeId)
        {
            v.Require(await _db.DefectTypes.AnyAsync(t => t.Id == typeId, ct), "defectTypeId", "The defect type was not found.");
        }
        if (input.SupplierId is Guid supplierId)
        {
            v.Require(await _db.Suppliers.AnyAsync(s => s.Id == supplierId, ct), "supplierId", "The supplier was not found.");
        }
        v.ThrowIfInvalid();
        c.CustomerReference = string.IsNullOrWhiteSpace(input.CustomerReference) ? null : input.CustomerReference.Trim();
        c.OrderNo = (input.OrderNo ?? "").Trim();
        c.ItemNo = (input.ItemNo ?? "").Trim();
        c.ItemName = (input.ItemName ?? "").Trim();
        c.LotNo = (input.LotNo ?? "").Trim();
        c.Quantity = input.Quantity;
        c.Unit = string.IsNullOrWhiteSpace(input.Unit) ? "pcs" : input.Unit.Trim()[..Math.Min(16, input.Unit.Trim().Length)];
        c.DefectTypeId = input.DefectTypeId;
        c.SupplierId = input.SupplierId;
        c.Description = input.Description!.Trim();
        if (input.Severity is not null)
        {
            c.Severity = severity;
        }
        else if (isNew && input.DefectTypeId is Guid t)
        {
            c.Severity = await _db.DefectTypes.AsNoTracking().Where(x => x.Id == t).Select(x => x.DefaultSeverity).FirstOrDefaultAsync(ct);
        }
    }

    public async Task<ComplaintDto> UpdateAsync(Guid id, ComplaintInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        var canEdit = CanEdit(c, profile);
        var canAssign = CanAssign(c, profile);
        Guard.Require(canEdit || canAssign, "This complaint cannot be changed now.");
        CheckVersion(c, input.Version);
        var v = new Validator();
        var ownerChanged = input.OwnerId is Guid newOwner && newOwner != c.OwnerId;
        var dueChanged = input.ResponseDue is DateOnly newDue && newDue != c.ResponseDue;
        if (ownerChanged || dueChanged)
        {
            Guard.Require(canAssign, "Only the owner or a QC manager of the site can change the owner or the response date.");
        }
        if (canEdit)
        {
            await ApplyAsync(c, input, v, profile, isNew: false, ct);
            if (input.ReceivedOn is DateOnly received)
            {
                v.Require(received <= Today, "receivedOn", "The complaint cannot be received in the future.");
                c.ReceivedOn = received;
            }
        }
        if (ownerChanged)
        {
            v.Require(await CanOwnAsync(input.OwnerId!.Value, c.SiteId, ct), "ownerId", "The owner must be an active DAFA user of the site.");
        }
        if (dueChanged)
        {
            v.Require(input.ResponseDue!.Value >= c.ReceivedOn, "responseDue", "The response date cannot be before the complaint was received.");
        }
        v.ThrowIfInvalid();
        if (ownerChanged)
        {
            c.OwnerId = input.OwnerId!.Value;
        }
        if (dueChanged)
        {
            c.ResponseDue = input.ResponseDue!.Value;
        }
        c.UpdatedAt = _clock.UtcNow;
        _audit.Record("Complaint", c.Id, "Changed", $"Customer complaint {c.Number} changed.", siteId: c.SiteId);
        if (ownerChanged)
        {
            await _notifier.ComplaintAssignedAsync(c, profile, ct);
        }
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    // ----- Workflow -----

    public async Task<ComplaintDto> StartAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanStart(c, profile), "Only the owner or a QC manager of the site can start the investigation.");
        CheckVersion(c, input.Version);
        c.Status = ComplaintStatus.Investigating;
        c.UpdatedAt = _clock.UtcNow;
        _audit.Record("Complaint", c.Id, "Investigating", $"Investigation of complaint {c.Number} started.", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    public async Task<ComplaintDto> RespondAsync(Guid id, ComplaintRespondInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanRespond(c, profile), "Only the owner or a QC manager of the site can record the answer to the customer.");
        CheckVersion(c, input.Version);
        var v = new Validator();
        v.Require(input.Justified is not null, "justified", "Say whether the complaint is justified.");
        v.RequireText(input.Response, "response", "Answer to the customer", 4000);
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        c.Status = ComplaintStatus.Responded;
        c.Justified = input.Justified;
        c.Response = input.Response!.Trim();
        c.RespondedAt = now;
        c.UpdatedAt = now;
        _audit.Record("Complaint", c.Id, "Responded", $"Complaint {c.Number} answered ({(c.Justified == true ? "justified" : "not justified")}): {Short(c.Response)}", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    public async Task<ComplaintDto> CloseAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanClose(c, profile), "Only a QC manager of the site can close an answered complaint.");
        CheckVersion(c, input.Version);
        var v = new Validator();
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        c.Status = ComplaintStatus.Closed;
        c.ClosureComment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        c.ClosedAt = now;
        c.ClosedById = profile.UserId;
        c.UpdatedAt = now;
        _audit.Record("Complaint", c.Id, "Closed", $"Complaint {c.Number} closed{(c.ClosureComment is null ? "." : ": " + c.ClosureComment)}", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    public async Task<ComplaintDto> ReopenAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanReopen(c, profile), "Only a QC manager of the site can reopen a complaint.");
        CheckVersion(c, input.Version);
        var v = new Validator();
        v.RequireText(input.Comment, "comment", "Reason", 2000);
        v.ThrowIfInvalid();
        c.Status = ComplaintStatus.Investigating;
        c.ClosedAt = null;
        c.ClosedById = null;
        c.UpdatedAt = _clock.UtcNow;
        _audit.Record("Complaint", c.Id, "Reopened", $"Complaint {c.Number} reopened: {input.Comment!.Trim()}", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    // ----- Links -----

    public async Task<ComplaintDto> LinkAsync(Guid id, ComplaintLinkInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanLink(c, profile), "This complaint cannot be changed now.");
        var number = (input.Number ?? "").Trim().ToUpperInvariant();
        var now = _clock.UtcNow;
        switch (input.Kind)
        {
            case "Inspection":
            {
                var inspection = await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => input.Id != null ? i.Id == input.Id : i.Number == number, ct);
                if (inspection is null || !profile.CanSeeSite(inspection.SiteId))
                {
                    throw new InputValidationException("number", "No inspection with this number was found at your sites.");
                }
                if (!await _db.ComplaintInspections.AnyAsync(l => l.ComplaintId == c.Id && l.InspectionId == inspection.Id, ct))
                {
                    _db.ComplaintInspections.Add(new ComplaintInspection { Id = Guid.NewGuid(), ComplaintId = c.Id, InspectionId = inspection.Id, LinkedAt = now, LinkedById = profile.UserId });
                    _audit.Record("Complaint", c.Id, "Inspection linked", $"Inspection {inspection.Number} linked to complaint {c.Number}.", siteId: c.SiteId);
                    _audit.Record("Inspection", inspection.Id, "Complaint linked", $"Customer complaint {c.Number} refers to this inspection.", siteId: inspection.SiteId);
                }
                break;
            }
            case "Ncr":
            {
                var ncr = await _db.Ncrs.AsNoTracking().FirstOrDefaultAsync(n => input.Id != null ? n.Id == input.Id : n.Number == number, ct);
                if (ncr is null || !profile.CanSeeSite(ncr.SiteId))
                {
                    throw new InputValidationException("number", "No NCR with this number was found at your sites.");
                }
                c.NcrId = ncr.Id;
                _audit.Record("Complaint", c.Id, "NCR linked", $"NCR {ncr.Number} linked to complaint {c.Number}.", siteId: c.SiteId);
                break;
            }
            case "Capa":
            {
                var capa = await _db.Capas.AsNoTracking().FirstOrDefaultAsync(x => input.Id != null ? x.Id == input.Id : x.Number == number, ct);
                if (capa is null || !profile.CanSeeSite(capa.SiteId))
                {
                    throw new InputValidationException("number", "No CAPA with this number was found at your sites.");
                }
                c.CapaId = capa.Id;
                _audit.Record("Complaint", c.Id, "CAPA linked", $"CAPA {capa.Number} linked to complaint {c.Number}.", siteId: c.SiteId);
                break;
            }
            default:
                throw new InputValidationException("kind", "Link an inspection, an NCR or a CAPA.");
        }
        c.UpdatedAt = now;
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    public async Task<ComplaintDto> UnlinkAsync(Guid id, string kind, Guid? targetId, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanLink(c, profile), "This complaint cannot be changed now.");
        switch (kind)
        {
            case "Inspection":
                var link = await _db.ComplaintInspections.FirstOrDefaultAsync(l => l.ComplaintId == c.Id && l.InspectionId == targetId, ct)
                    ?? throw new NotFoundException("The link was not found.");
                _db.ComplaintInspections.Remove(link);
                break;
            case "Ncr":
                c.NcrId = null;
                break;
            case "Capa":
                c.CapaId = null;
                break;
            default:
                throw new InputValidationException("kind", "Unlink an inspection, an NCR or a CAPA.");
        }
        c.UpdatedAt = _clock.UtcNow;
        _audit.Record("Complaint", c.Id, "Link removed", $"A linked {kind.ToLowerInvariant()} was removed from complaint {c.Number}.", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    /// <summary>Raises a CAPA for the complaint (QC manager of the site) and links it.</summary>
    public async Task<ComplaintDto> RaiseCapaAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct);
        Guard.Require(IsManager(c, profile) && c.CapaId is null && c.Status != ComplaintStatus.Closed, "Only a QC manager of the site can raise a CAPA from this complaint.");
        var capa = await _capas.CreateAsync(new CreateCapaInput
        {
            SiteId = c.SiteId,
            SupplierId = c.SupplierId,
            Severity = c.Severity.ToString(),
            Title = Cut($"{c.Number}: {c.CustomerName} – {c.ItemNo} {c.ItemName}".Trim(), 200),
            Problem = Cut($"Customer complaint {c.Number} from {c.CustomerName}{(c.CustomerReference is null ? "" : " (" + c.CustomerReference + ")")}, received {Iso(c.ReceivedOn)}. {c.Description}", 4000)
        }, ct);
        var tracked = await FindAsync(id, profile, ct, track: true);
        tracked.CapaId = capa.Id;
        tracked.UpdatedAt = _clock.UtcNow;
        _audit.Record("Complaint", c.Id, "CAPA raised", $"CAPA {capa.Number} raised for complaint {c.Number}.", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(tracked, profile, ct);
    }

    /// <summary>Raises an NCR for the complained material (e.g. returned goods on hold) and links it.</summary>
    public async Task<ComplaintDto> RaiseNcrAsync(Guid id, ComplaintNcrInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct);
        Guard.Require(CanLink(c, profile) && c.NcrId is null, "An NCR can be raised while the complaint is not closed and has none.");
        var ncr = await _ncrs.CreateAsync(new CreateNcrInput
        {
            SiteId = c.SiteId,
            SupplierId = c.SupplierId,
            OrderNo = c.OrderNo,
            ItemNo = c.ItemNo,
            ItemName = c.ItemName,
            Quantity = input.Quantity ?? c.Quantity,
            Unit = c.Unit,
            Location = input.Location ?? "",
            Description = Cut($"Customer complaint {c.Number} from {c.CustomerName}: {c.Description}", 4000)
        }, ct);
        var tracked = await FindAsync(id, profile, ct, track: true);
        tracked.NcrId = ncr.Id;
        tracked.UpdatedAt = _clock.UtcNow;
        _audit.Record("Complaint", c.Id, "NCR raised", $"NCR {ncr.Number} raised for complaint {c.Number}.", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(tracked, profile, ct);
    }

    // ----- Attached files (round 3, batch B) -----

    /// <summary>A file opened for download: its content, the stored type and the name to give it.</summary>
    public sealed record OpenedAttachment(Stream Content, string ContentType, string FileName, bool Inline);

    /// <summary>
    /// Attaches a photo, document, e-mail or text file. The type is recognised from the content (and,
    /// for e-mails and text, the extension); the size limit is the system's upload setting. Allowed
    /// while the complaint is not closed for those who may link records to it.
    /// </summary>
    public async Task<ComplaintDto> AddAttachmentAsync(Guid id, UploadedFile file, string? fileName, string? caption, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanLink(c, profile), "Files can be attached while the complaint is not closed.");
        var v = new Validator();
        var max = await _general.MaxUploadBytesAsync(ct);
        v.Require(file.Length > 0, "file", "The file is empty.");
        v.Require(file.Length <= max, "file", Settings.GeneralSettingsService.TooLarge("file", max));
        v.Require((caption ?? "").Length <= 500, "caption", "Caption can be at most 500 characters.");
        v.Require(await _db.ComplaintAttachments.CountAsync(p => p.ComplaintId == id, ct) < MaxAttachments, "file", $"A complaint can have at most {MaxAttachments} files.");
        v.ThrowIfInvalid();
        var bytes = await ReadBoundedAsync(file.Content, max, ct);
        v.Require(bytes is not null, "file", Settings.GeneralSettingsService.TooLarge("file", max));
        v.ThrowIfInvalid();
        var type = AttachmentFileTypes.Sniff(bytes!, fileName ?? "");
        v.Require(type is not null, "file", AttachmentFileTypes.Accepted);
        v.ThrowIfInvalid();
        var name = AttachmentFileTypes.CleanName(fileName, type!);
        string key;
        using (var stream = new MemoryStream(bytes!, writable: false))
        {
            key = await _files.SaveAsync($"complaints/{id:N}", "file" + type!.Extension, type.ContentType, stream, ct);
        }
        var now = _clock.UtcNow;
        _db.ComplaintAttachments.Add(new ComplaintAttachment
        {
            Id = Guid.NewGuid(),
            ComplaintId = id,
            FileKey = key,
            FileName = name,
            ContentType = type.ContentType,
            Size = bytes!.Length,
            Caption = string.IsNullOrWhiteSpace(caption) ? null : caption.Trim(),
            UploadedAt = now,
            UploadedById = profile.UserId
        });
        c.UpdatedAt = now;
        _audit.Record("Complaint", c.Id, "File attached", $"{name} ({SizeText(bytes.Length)}) attached to complaint {c.Number}.", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    /// <summary>Removes an attached file: the rule of editing the complaint (open or investigating; the owner, the creator or a QC manager of the site).</summary>
    public async Task<ComplaintDto> DeleteAttachmentAsync(Guid id, Guid attachmentId, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanEdit(c, profile), "Files can be removed by those who may change the complaint, while it is open or under investigation.");
        var file = await _db.ComplaintAttachments.FirstOrDefaultAsync(p => p.Id == attachmentId && p.ComplaintId == id, ct) ?? throw new NotFoundException("The file was not found.");
        _db.ComplaintAttachments.Remove(file);
        c.UpdatedAt = _clock.UtcNow;
        _audit.Record("Complaint", c.Id, "File removed", $"{DisplayName(file)} removed from complaint {c.Number}.", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        try
        {
            await _files.DeleteAsync(file.FileKey, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // The row is gone; an orphaned file does no harm.
        }
        return await ToDtoAsync(c, profile, ct);
    }

    /// <summary>Opens an attached file for a user who may see the complaint (404 otherwise).</summary>
    public async Task<OpenedAttachment> OpenAttachmentAsync(Guid id, Guid attachmentId, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        await FindAsync(id, profile, ct);
        var file = await _db.ComplaintAttachments.AsNoTracking().FirstOrDefaultAsync(p => p.Id == attachmentId && p.ComplaintId == id, ct) ?? throw new NotFoundException("The file was not found.");
        var type = AttachmentFileTypes.ByContentType(file.ContentType);
        return new OpenedAttachment(await _files.OpenAsync(file.FileKey, ct), type?.ContentType ?? "application/octet-stream", DisplayName(file), type?.Inline == true);
    }

    /// <summary>The stored name; photos added before round 3 have none.</summary>
    private static string DisplayName(ComplaintAttachment file)
    {
        if (file.FileName.Length > 0)
        {
            return file.FileName;
        }
        var type = AttachmentFileTypes.ByContentType(file.ContentType);
        return "photo-" + file.UploadedAt.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + (type?.Extension ?? ".jpg");
    }

    private static string SizeText(long bytes) => bytes >= 1024 * 1024
        ? (bytes / 1024d / 1024d).ToString("0.#", CultureInfo.InvariantCulture) + " MB"
        : Math.Max(1, (int)Math.Ceiling(bytes / 1024d)).ToString(CultureInfo.InvariantCulture) + " KB";

    private static async Task<byte[]?> ReadBoundedAsync(Stream content, long max, CancellationToken ct)
    {
        if (content.CanSeek)
        {
            content.Position = 0;
        }
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int n;
        while ((n = await content.ReadAsync(chunk, ct)) > 0)
        {
            buffer.Write(chunk, 0, n);
            if (buffer.Length > max)
            {
                return null;
            }
        }
        return buffer.ToArray();
    }

    // ----- Shared -----

    private async Task<string> NextNumberAsync(CancellationToken ct)
    {
        var year = _clock.UtcNow.Year;
        var key = "CC-" + year;
        var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        seq.Last++;
        return $"CC-{year}-{seq.Last:D5}";
    }

    private static void CheckVersion(Complaint c, Guid version)
    {
        if (version != c.Version)
        {
            throw new ConflictException("Someone else changed this complaint. Reload to see the latest version.", ProblemTypes.Stale);
        }
    }

    private async Task<bool> CanOwnAsync(Guid userId, Guid siteId, CancellationToken ct)
    {
        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId && u.IsActive && !u.IsExternal, ct);
        if (user is null)
        {
            return false;
        }
        if (user.Roles.Has(AppRole.Admin) || user.Roles.Has(AppRole.Management))
        {
            return true;
        }
        return await _db.UserSites.AnyAsync(us => us.UserId == userId && us.SiteId == siteId, ct);
    }

    public async Task<ComplaintDto> ToDtoAsync(Complaint c, AccessProfile profile, CancellationToken ct)
    {
        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == c.SiteId, ct);
        var files = await _db.ComplaintAttachments.AsNoTracking().Where(p => p.ComplaintId == c.Id).OrderBy(p => p.UploadedAt).ToListAsync(ct);
        var ids = files.Select(p => p.UploadedById).Append(c.OwnerId).Append(c.CreatedById).Concat(new[] { c.ClosedById }.Where(x => x.HasValue).Select(x => x!.Value)).Distinct().ToList();
        var names = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        var inspectionIds = await _db.ComplaintInspections.AsNoTracking().Where(l => l.ComplaintId == c.Id).OrderBy(l => l.LinkedAt).Select(l => l.InspectionId).ToListAsync(ct);
        var inspections = (await _db.Inspections.AsNoTracking().Where(i => inspectionIds.Contains(i.Id)).ToListAsync(ct))
            .OrderBy(i => inspectionIds.IndexOf(i.Id))
            .Select(i => new LinkedInspectionDto { Id = i.Id, Number = i.Number, Status = i.Status.ToString(), Result = i.Result.ToString(), CreatedAt = i.CreatedAt, ApprovedAt = i.ApprovedAt })
            .ToList();
        var ncr = c.NcrId is Guid nid ? await _db.Ncrs.AsNoTracking().Where(n => n.Id == nid).Select(n => new LinkedRecordDto { Id = n.Id, Number = n.Number, Status = n.Status.ToString() }).FirstOrDefaultAsync(ct) : null;
        var capa = c.CapaId is Guid cid ? await _db.Capas.AsNoTracking().Where(x => x.Id == cid).Select(x => new LinkedRecordDto { Id = x.Id, Number = x.Number, Status = x.Status.ToString() }).FirstOrDefaultAsync(ct) : null;
        var history = await _db.AuditEvents.AsNoTracking().Where(a => a.EntityType == "Complaint" && a.EntityId == c.Id).OrderByDescending(a => a.At).Take(100).ToListAsync(ct);
        return new ComplaintDto
        {
            Id = c.Id,
            Number = c.Number,
            SiteId = c.SiteId,
            SiteCode = site.Code,
            CustomerId = c.CustomerId,
            CustomerNo = c.CustomerNo,
            CustomerName = c.CustomerName,
            CustomerReference = c.CustomerReference,
            ReceivedOn = c.ReceivedOn,
            OrderNo = c.OrderNo,
            ItemNo = c.ItemNo,
            ItemName = c.ItemName,
            LotNo = c.LotNo,
            Quantity = c.Quantity,
            Unit = c.Unit,
            DefectTypeId = c.DefectTypeId,
            SupplierId = c.SupplierId,
            SupplierName = c.SupplierId is Guid sid ? await _db.Suppliers.AsNoTracking().Where(s => s.Id == sid).Select(s => s.Name).FirstOrDefaultAsync(ct) : null,
            Description = c.Description,
            Severity = c.Severity.ToString(),
            Status = c.Status.ToString(),
            OwnerId = c.OwnerId,
            OwnerName = names.GetValueOrDefault(c.OwnerId, ""),
            ResponseDue = c.ResponseDue,
            Overdue = IsOverdue(c, Today),
            Justified = c.Justified,
            Response = c.Response,
            RespondedAt = c.RespondedAt,
            ClosureComment = c.ClosureComment,
            ClosedAt = c.ClosedAt,
            ClosedByName = c.ClosedById is Guid cb ? names.GetValueOrDefault(cb) : null,
            Ncr = ncr,
            Capa = capa,
            Inspections = inspections,
            Attachments = files.Select(p => new ComplaintAttachmentDto
            {
                Id = p.Id,
                FileName = DisplayName(p),
                ContentType = p.ContentType,
                Kind = AttachmentFileTypes.ByContentType(p.ContentType)?.Kind ?? "file",
                Size = p.Size,
                Previewable = AttachmentFileTypes.Previewable(p.ContentType),
                Caption = p.Caption,
                UploadedAt = p.UploadedAt,
                UploadedByName = names.GetValueOrDefault(p.UploadedById, "")
            }).ToList(),
            CreatedByName = names.GetValueOrDefault(c.CreatedById, ""),
            CreatedAt = c.CreatedAt,
            History = history.Select(h => new CapaHistoryDto { At = h.At, UserName = h.UserName, Action = h.Action, Text = h.Text }).ToList(),
            Version = c.Version,
            Can = new ComplaintPermissionsDto
            {
                CanEdit = CanEdit(c, profile),
                CanAssign = CanAssign(c, profile),
                CanStart = CanStart(c, profile),
                CanRespond = CanRespond(c, profile),
                CanClose = CanClose(c, profile),
                CanReopen = CanReopen(c, profile),
                CanLink = CanLink(c, profile),
                CanDeleteAttachments = CanEdit(c, profile),
                CanRaiseCapa = IsManager(c, profile) && c.CapaId is null && c.Status != ComplaintStatus.Closed
            }
        };
    }

    private static string Iso(DateOnly date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Short(string text) => text.Length <= 80 ? text : text[..77] + "...";

    private static string Cut(string text, int max) => text.Length <= max ? text : text[..max];
}
