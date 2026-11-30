using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Flow;

/// <summary>
/// Release 4 (P22): concessions (deviation permits) to use material outside specification.
/// Requested by internal users who inspect; approved or rejected by a QC manager of the site (or an
/// admin), and when Settings › Approvals says so, approved a second time by another person the rule
/// names. Linked to an inspection, defect or NCR. Everyone internal who sees the site reads them.
/// </summary>
public sealed class ConcessionService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly FlowSettingsService _settings;
    private readonly FlowNotifier _notifier;
    private readonly InspectionNotifier _inspectionNotifier;

    public ConcessionService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock, FlowSettingsService settings, FlowNotifier notifier, InspectionNotifier inspectionNotifier)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
        _settings = settings;
        _notifier = notifier;
        _inspectionNotifier = inspectionNotifier;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    private async Task<AccessProfile> InternalAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Concessions are internal.");
        return profile;
    }

    public static bool IsExpired(Concession c, DateOnly today) => c.Status == ConcessionStatus.Approved && c.ValidUntil is DateOnly until && until < today;

    public static bool CanFirstApprove(Concession c, AccessProfile p) =>
        c.Status == ConcessionStatus.Requested && p.CanSeeSite(c.SiteId) && (p.Has(AppRole.QcManager) || p.IsAdmin);

    // ----- Queries -----

    public async Task<Paged<ConcessionListItemDto>> ListAsync(ConcessionQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var rules = await _settings.ApprovalRulesAsync(ct);
        var q = Filter(query, profile, rules);
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(c => c.CreatedAt).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        return new Paged<ConcessionListItemDto> { Page = page, PageSize = size, Total = total, Items = await ToListItemsAsync(rows, ct) };
    }

    /// <summary>Release 4 (E1): only how many concessions match (the badges): the filter of <see cref="ListAsync"/> without the page.</summary>
    public async Task<int> CountAsync(ConcessionQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var rules = await _settings.ApprovalRulesAsync(ct);
        return await Filter(query, profile, rules).CountAsync(ct);
    }

    private IQueryable<Concession> Filter(ConcessionQuery query, AccessProfile profile, ApprovalRules rules)
    {
        var q = _db.Concessions.AsNoTracking();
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
        if (query.InspectionId is Guid inspectionId)
        {
            q = q.Where(c => c.InspectionId == inspectionId);
        }
        if (query.NcrId is Guid ncrId)
        {
            q = q.Where(c => c.NcrId == ncrId);
        }
        var statuses = (query.Status ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => Enum.TryParse<ConcessionStatus>(s, true, out var st) ? (ConcessionStatus?)st : null).Where(s => s.HasValue).Select(s => s!.Value).ToList();
        if (statuses.Count > 0)
        {
            q = q.Where(c => statuses.Contains(c.Status));
        }
        if (query.WaitingForMe)
        {
            var me = profile.UserId;
            var first = profile.Has(AppRole.QcManager) || profile.IsAdmin;
            var second = profile.IsAdmin || (rules.ApproverMode == "Users" ? rules.ApproverUserIds.Contains(me) : Enum.TryParse<AppRole>(rules.ApproverRole, out var role) && profile.Has(role));
            q = q.Where(c => (first && c.Status == ConcessionStatus.Requested)
                || (second && c.Status == ConcessionStatus.SecondApproval
                    && !_db.Approvals.Any(a => a.EntityType == "Concession" && a.EntityId == c.Id && a.Level == 1 && !a.Superseded && a.UserId == me)));
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(c => EF.Functions.Like(c.Number, like) || EF.Functions.Like(c.ItemNo, like) || EF.Functions.Like(c.ItemName, like)
                || EF.Functions.Like(c.LotNo, like) || EF.Functions.Like(c.Deviation, like));
        }
        return q;
    }

    private async Task<List<ConcessionListItemDto>> ToListItemsAsync(List<Concession> rows, CancellationToken ct)
    {
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var supplierIds = rows.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var userIds = rows.Select(r => r.RequestedById).Distinct().ToList();
        var names = await _db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        var today = Today;
        return rows.Select(c => new ConcessionListItemDto
        {
            Id = c.Id,
            Number = c.Number,
            SiteId = c.SiteId,
            SiteCode = sites.GetValueOrDefault(c.SiteId, ""),
            ItemNo = c.ItemNo,
            ItemName = c.ItemName,
            LotNo = c.LotNo,
            Quantity = c.Quantity,
            Unit = c.Unit,
            Deviation = c.Deviation,
            SupplierName = c.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
            Status = c.Status.ToString(),
            ValidUntil = c.ValidUntil,
            Expired = IsExpired(c, today),
            CustomerApprovalNeeded = c.CustomerApprovalNeeded,
            RequestedByName = names.GetValueOrDefault(c.RequestedById, ""),
            CreatedAt = c.CreatedAt
        }).ToList();
    }

    public async Task<byte[]> ExportCsvAsync(ConcessionQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var rows = await Filter(query, profile, await _settings.ApprovalRulesAsync(ct)).OrderByDescending(c => c.CreatedAt).Take(10_000).ToListAsync(ct);
        var items = await ToListItemsAsync(rows, ct);
        return Csv.Build(new[] { "Number", "Site", "Status", "Expired", "Item no", "Item name", "Lot", "Quantity", "Unit", "Deviation", "Supplier", "Valid until", "Customer approval needed", "Requested by", "Created (UTC)" },
            items.Select(c => new[]
            {
                c.Number, c.SiteCode, c.Status, c.Expired ? "Yes" : "No", c.ItemNo, c.ItemName, c.LotNo, Csv.Num(c.Quantity), c.Unit, c.Deviation, c.SupplierName ?? "",
                c.ValidUntil?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "", c.CustomerApprovalNeeded ? "Yes" : "No", c.RequestedByName, Csv.Time(c.CreatedAt)
            }));
    }

    public async Task<ConcessionDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct);
        return await ToDtoAsync(c, profile, ct);
    }

    private async Task<Concession> FindAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var q = track ? _db.Concessions : _db.Concessions.AsNoTracking();
        var c = await q.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (c is null || !profile.CanSeeSite(c.SiteId))
        {
            throw new NotFoundException("The concession was not found.");
        }
        return c;
    }

    // ----- Request -----

    public async Task<ConcessionDto> CreateAsync(CreateConcessionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(profile.Has(AppRole.Inspector) || profile.Has(AppRole.ProductionUser) || profile.Has(AppRole.QcManager) || profile.IsAdmin, "You cannot request concessions.");
        var c = await NewAsync(input, profile, ct);
        await SaveNewAsync(c, profile, ct);
        return await ToDtoAsync(c, profile, ct);
    }

    /// <summary>Builds a validated concession (not added); used by the NCR service too.</summary>
    public async Task<Concession> NewAsync(CreateConcessionInput input, AccessProfile profile, CancellationToken ct)
    {
        var v = new Validator();
        var now = _clock.UtcNow;
        var c = new Concession { Id = Guid.NewGuid(), CreatedAt = now, UpdatedAt = now, RequestedById = profile.UserId, Status = ConcessionStatus.Requested };
        decimal? defaultQty = null;
        string? defaultUnit = null;
        if (input.NcrId is Guid ncrId)
        {
            var ncr = await _db.Ncrs.AsNoTracking().FirstOrDefaultAsync(n => n.Id == ncrId, ct);
            if (ncr is null || !profile.CanSeeSite(ncr.SiteId))
            {
                throw new NotFoundException("The NCR was not found.");
            }
            c.NcrId = ncr.Id;
            c.SiteId = ncr.SiteId;
            c.InspectionId = ncr.InspectionId;
            c.DefectId = ncr.DefectId;
            c.SupplierId = ncr.SupplierId;
            c.ItemNo = ncr.ItemNo;
            c.ItemName = ncr.ItemName;
            c.LotNo = ncr.OrderNo;
            defaultQty = ncr.Quantity;
            defaultUnit = ncr.Unit;
        }
        else if (input.DefectId is Guid defectId)
        {
            var defect = await _db.Defects.AsNoTracking().FirstOrDefaultAsync(d => d.Id == defectId, ct);
            if (defect is null || !profile.CanSeeSite(defect.SiteId))
            {
                throw new NotFoundException("The defect was not found.");
            }
            var inspection = await _db.Inspections.AsNoTracking().FirstAsync(i => i.Id == defect.InspectionId, ct);
            c.DefectId = defect.Id;
            c.InspectionId = inspection.Id;
            c.SiteId = defect.SiteId;
            c.SupplierId = defect.SupplierId ?? inspection.SupplierId;
            c.ItemNo = inspection.ItemNo;
            c.ItemName = inspection.ItemName;
            c.LotNo = inspection.OrderNo;
            defaultQty = defect.Quantity;
        }
        else if (input.InspectionId is Guid inspectionId)
        {
            var inspection = await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == inspectionId, ct);
            if (inspection is null || !profile.CanSeeSite(inspection.SiteId))
            {
                throw new NotFoundException("The inspection was not found.");
            }
            c.InspectionId = inspection.Id;
            c.SiteId = inspection.SiteId;
            c.SupplierId = inspection.SupplierId;
            c.ItemNo = inspection.ItemNo;
            c.ItemName = inspection.ItemName;
            c.LotNo = inspection.OrderNo;
            defaultQty = inspection.LotSize;
        }
        else
        {
            v.Require(input.SiteId is not null, "siteId", "Choose the site.");
            v.ThrowIfInvalid();
            Guard.Require(profile.CanSeeSite(input.SiteId!.Value), "You do not have access to this site.");
            v.Require(await _db.Sites.AnyAsync(s => s.Id == input.SiteId && s.IsActive, ct), "siteId", "Choose the site.");
            c.SiteId = input.SiteId!.Value;
        }
        if (input.SupplierId is Guid supplierId)
        {
            v.Require(await _db.Suppliers.AnyAsync(s => s.Id == supplierId, ct), "supplierId", "The supplier was not found.");
            c.SupplierId = supplierId;
        }
        if (!string.IsNullOrWhiteSpace(input.ItemNo))
        {
            c.ItemNo = input.ItemNo.Trim();
        }
        if (!string.IsNullOrWhiteSpace(input.ItemName))
        {
            c.ItemName = input.ItemName.Trim();
        }
        if (!string.IsNullOrWhiteSpace(input.LotNo))
        {
            c.LotNo = input.LotNo.Trim();
        }
        var quantity = input.Quantity > 0 ? input.Quantity : defaultQty ?? 0;
        v.Require(c.ItemNo.Length <= 64 && c.LotNo.Length <= 64 && c.ItemName.Length <= 300, "itemNo", "Item number and lot are at most 64 characters.");
        v.Require(!string.IsNullOrWhiteSpace(c.ItemNo) || !string.IsNullOrWhiteSpace(c.ItemName), "itemNo", "Give the item.");
        v.Require(quantity > 0 && quantity <= 100_000_000, "quantity", "Give the quantity.");
        v.RequireText(input.Deviation, "deviation", "Deviation", 2000);
        v.RequireText(input.Reason, "reason", "Reason", 2000);
        v.Require(input.ValidUntil is not null || input.ValidQuantity is not null, "validUntil", "Give how long the concession is valid: a date, a quantity or both.");
        v.Require(input.ValidUntil is not DateOnly until || (until >= Today && until <= Today.AddYears(2)), "validUntil", "The date must be from today and at most two years ahead.");
        v.Require(input.ValidQuantity is not decimal vq || (vq > 0 && vq <= 100_000_000), "validQuantity", "Give a positive quantity.");
        v.Require((input.CustomerReference ?? "").Length <= 100, "customerReference", "At most 100 characters.");
        v.ThrowIfInvalid();
        c.Quantity = quantity;
        c.Unit = string.IsNullOrWhiteSpace(input.Unit) ? defaultUnit ?? "pcs" : input.Unit.Trim()[..Math.Min(16, input.Unit.Trim().Length)];
        c.Deviation = input.Deviation.Trim();
        c.Reason = input.Reason.Trim();
        c.ValidUntil = input.ValidUntil;
        c.ValidQuantity = input.ValidQuantity;
        c.CustomerApprovalNeeded = input.CustomerApprovalNeeded;
        c.CustomerReference = string.IsNullOrWhiteSpace(input.CustomerReference) ? null : input.CustomerReference.Trim();
        return c;
    }

    /// <summary>Numbers, adds, audits and notifies the site's QC managers; saves.</summary>
    public async Task SaveNewAsync(Concession c, AccessProfile profile, CancellationToken ct, Action? beforeSave = null)
    {
        var managers = (await _inspectionNotifier.SiteManagersAsync(c.SiteId, ct)).ToList();
        for (var attempt = 1; ; attempt++)
        {
            c.Number = await NextNumberAsync("CON", ct);
            _db.Concessions.Add(c);
            beforeSave?.Invoke();
            _audit.Record("Concession", c.Id, "Requested", $"Concession {c.Number} requested: {Short(c.Deviation)} ({c.Quantity.ToString("0.##", CultureInfo.InvariantCulture)} {c.Unit}).", siteId: c.SiteId);
            if (c.InspectionId is Guid iid)
            {
                _audit.Record("Inspection", iid, "Concession requested", $"Concession {c.Number} requested: {Short(c.Deviation)}.", siteId: c.SiteId);
            }
            await _notifier.ConcessionWaitingAsync(c, managers, profile, false, ct);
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
    }

    private async Task<string> NextNumberAsync(string prefix, CancellationToken ct)
    {
        var year = _clock.UtcNow.Year;
        var key = prefix + "-" + year;
        var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        seq.Last++;
        return $"{prefix}-{year}-{seq.Last:D5}";
    }

    // ----- Decide -----

    /// <summary>First approval (QC manager of the site), or the second approval when the rules ask for one. Reject ends it.</summary>
    public async Task<ConcessionDto> DecideAsync(Guid id, ConcessionDecisionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        CheckVersion(c, input.Version);
        var rules = await _settings.ApprovalRulesAsync(ct);
        var approve = string.Equals(input.Decision, "Approve", StringComparison.OrdinalIgnoreCase);
        var reject = string.Equals(input.Decision, "Reject", StringComparison.OrdinalIgnoreCase);
        var v = new Validator();
        v.Require(approve || reject, "decision", "Choose Approve or Reject.");
        v.Require(!reject || !string.IsNullOrWhiteSpace(input.Comment), "comment", "Explain why the concession is rejected.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        var first = await FirstApproverAsync(c.Id, ct);
        int level;
        if (c.Status == ConcessionStatus.Requested)
        {
            Guard.Require(CanFirstApprove(c, profile), "Only a QC manager of the site can approve this concession.");
            level = 1;
        }
        else if (c.Status == ConcessionStatus.SecondApproval)
        {
            Guard.Require(FlowSettingsService.IsSecondApprover(rules, profile, c.SiteId, first), "A second approval must be given by another person the approval rules name.");
            level = 2;
        }
        else
        {
            throw new ConflictException("This concession is already decided.");
        }
        var now = _clock.UtcNow;
        var comment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        _db.Approvals.Add(new ApprovalRecord { Id = Guid.NewGuid(), EntityType = "Concession", EntityId = c.Id, Level = level, Decision = approve ? "Approved" : "Rejected", UserId = profile.UserId, At = now, Comment = comment });
        c.UpdatedAt = now;
        if (reject)
        {
            c.Status = ConcessionStatus.Rejected;
            c.DecidedAt = now;
            c.DecisionComment = comment;
            _audit.Record("Concession", c.Id, "Rejected", $"Concession {c.Number} rejected{(level == 2 ? " at the second approval" : "")}: {comment}", siteId: c.SiteId);
            await _notifier.ConcessionDecidedAsync(c, profile, ct);
        }
        else if (level == 1 && rules.Concession)
        {
            c.Status = ConcessionStatus.SecondApproval;
            _audit.Record("Concession", c.Id, "First approval", $"Concession {c.Number} approved; waiting for a second approval.", siteId: c.SiteId);
            var approvers = await _settings.SecondApproversAsync(rules, c.SiteId, profile.UserId, ct);
            await _notifier.ConcessionWaitingAsync(c, approvers, profile, true, ct);
        }
        else
        {
            c.Status = ConcessionStatus.Approved;
            c.DecidedAt = now;
            c.DecisionComment = comment;
            _audit.Record("Concession", c.Id, "Approved", $"Concession {c.Number} approved{(level == 2 ? " (second approval)" : "")}.", siteId: c.SiteId);
            await _notifier.ConcessionDecidedAsync(c, profile, ct);
        }
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    /// <summary>The person who asked (or a QC manager) withdraws a concession that is not decided yet.</summary>
    public async Task<ConcessionDto> WithdrawAsync(Guid id, VersionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var c = await FindAsync(id, profile, ct, track: true);
        CheckVersion(c, input.Version);
        Guard.Require(CanWithdraw(c, profile), "Only the person who asked, or a QC manager of the site, can withdraw this concession.");
        c.Status = ConcessionStatus.Withdrawn;
        c.DecidedAt = _clock.UtcNow;
        c.UpdatedAt = _clock.UtcNow;
        _audit.Record("Concession", c.Id, "Withdrawn", $"Concession {c.Number} withdrawn.", siteId: c.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(c, profile, ct);
    }

    private static bool CanWithdraw(Concession c, AccessProfile p) =>
        c.Status is ConcessionStatus.Requested or ConcessionStatus.SecondApproval
        && (c.RequestedById == p.UserId || (p.CanSeeSite(c.SiteId) && (p.Has(AppRole.QcManager) || p.IsAdmin)));

    private async Task<Guid?> FirstApproverAsync(Guid id, CancellationToken ct) =>
        await _db.Approvals.AsNoTracking().Where(a => a.EntityType == "Concession" && a.EntityId == id && a.Level == 1 && !a.Superseded)
            .OrderByDescending(a => a.At).Select(a => (Guid?)a.UserId).FirstOrDefaultAsync(ct);

    private static void CheckVersion(Concession c, Guid version)
    {
        if (version != c.Version)
        {
            throw new ConflictException("Someone else changed this concession. Reload to see the latest version.", ProblemTypes.Stale);
        }
    }

    public async Task<ConcessionDto> ToDtoAsync(Concession c, AccessProfile profile, CancellationToken ct)
    {
        var rules = await _settings.ApprovalRulesAsync(ct);
        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == c.SiteId, ct);
        var approvals = await _db.Approvals.AsNoTracking().Where(a => a.EntityType == "Concession" && a.EntityId == c.Id && !a.Superseded).OrderBy(a => a.At).ToListAsync(ct);
        var ids = approvals.Select(a => a.UserId).Append(c.RequestedById).Distinct().ToList();
        var names = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        var history = await _db.AuditEvents.AsNoTracking().Where(a => a.EntityType == "Concession" && a.EntityId == c.Id).OrderByDescending(a => a.At).Take(100).ToListAsync(ct);
        var first = approvals.Where(a => a.Level == 1).Select(a => (Guid?)a.UserId).LastOrDefault();
        return new ConcessionDto
        {
            Id = c.Id,
            Number = c.Number,
            SiteId = c.SiteId,
            SiteCode = site.Code,
            InspectionId = c.InspectionId,
            InspectionNumber = c.InspectionId is Guid iid ? await _db.Inspections.AsNoTracking().Where(i => i.Id == iid).Select(i => i.Number).FirstOrDefaultAsync(ct) : null,
            DefectId = c.DefectId,
            DefectDescription = c.DefectId is Guid did ? await _db.Defects.AsNoTracking().Where(d => d.Id == did).Select(d => d.Description).FirstOrDefaultAsync(ct) : null,
            NcrId = c.NcrId,
            NcrNumber = c.NcrId is Guid nid ? await _db.Ncrs.AsNoTracking().Where(n => n.Id == nid).Select(n => n.Number).FirstOrDefaultAsync(ct) : null,
            SupplierId = c.SupplierId,
            SupplierName = c.SupplierId is Guid sid ? await _db.Suppliers.AsNoTracking().Where(s => s.Id == sid).Select(s => s.Name).FirstOrDefaultAsync(ct) : null,
            ItemNo = c.ItemNo,
            ItemName = c.ItemName,
            LotNo = c.LotNo,
            Quantity = c.Quantity,
            Unit = c.Unit,
            Deviation = c.Deviation,
            Reason = c.Reason,
            ValidUntil = c.ValidUntil,
            ValidQuantity = c.ValidQuantity,
            Expired = IsExpired(c, Today),
            CustomerApprovalNeeded = c.CustomerApprovalNeeded,
            CustomerReference = c.CustomerReference,
            Status = c.Status.ToString(),
            DecisionComment = c.DecisionComment,
            RequestedByName = names.GetValueOrDefault(c.RequestedById, ""),
            CreatedAt = c.CreatedAt,
            DecidedAt = c.DecidedAt,
            SecondApprovalNeeded = rules.Concession,
            Approvals = approvals.Select(a => new ApprovalDto { Level = a.Level, Decision = a.Decision, UserName = names.GetValueOrDefault(a.UserId, ""), At = a.At, Comment = a.Comment }).ToList(),
            History = history.Select(h => new CapaHistoryDto { At = h.At, UserName = h.UserName, Action = h.Action, Text = h.Text }).ToList(),
            Version = c.Version,
            Can = new ConcessionPermissionsDto
            {
                CanApprove = CanFirstApprove(c, profile),
                CanSecondApprove = c.Status == ConcessionStatus.SecondApproval && FlowSettingsService.IsSecondApprover(rules, profile, c.SiteId, first),
                CanWithdraw = CanWithdraw(c, profile)
            }
        };
    }

    private static string Short(string text) => text.Length <= 80 ? text : text[..77] + "...";
}

/// <summary>CSV like the registers: semicolon, UTF-8 with BOM, formula-safe cells, invariant numbers, UTC.</summary>
public static class Csv
{
    public static string Cell(string? v)
    {
        v ??= "";
        if (v.Length > 0 && "=+-@\t\r".Contains(v[0]))
        {
            v = "'" + v;
        }
        return v.IndexOfAny(new[] { ';', '"', '\n', '\r' }) >= 0 ? "\"" + v.Replace("\"", "\"\"") + "\"" : v;
    }

    public static string Num(decimal v) => v.ToString("0.##", CultureInfo.InvariantCulture);

    public static string Time(DateTime? t) => t?.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) ?? "";

    public static byte[] Build(IEnumerable<string> head, IEnumerable<IEnumerable<string>> rows)
    {
        var sb = new System.Text.StringBuilder();
        sb.AppendLine(string.Join(';', head));
        foreach (var row in rows)
        {
            sb.AppendLine(string.Join(';', row.Select(Cell)));
        }
        var bom = System.Text.Encoding.UTF8.GetPreamble();
        return bom.Concat(System.Text.Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
    }
}
