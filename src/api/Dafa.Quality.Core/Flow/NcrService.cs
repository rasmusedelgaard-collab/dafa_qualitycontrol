using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Capas;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Flow;

/// <summary>
/// Release 4 (P14): non-conformance reports for material on hold. Open → In review → Decided →
/// Closed. Raised from a defect on Hold (one NCR per defect that is not closed) or by hand; reviewed
/// by the site's board (quality, production, purchasing; Settings › NCR board), each member giving a
/// recommendation; decided by a QC manager of the site (Use as is needs an approved concession);
/// linked to the defect's cost, a CAPA, a concession and a re-inspection. Suppliers see an NCR only
/// when it is shared with them (default: not shared).
/// </summary>
public sealed class NcrService
{
    public static readonly Disposition[] Dispositions = { Disposition.UseAsIs, Disposition.Rework, Disposition.Scrap, Disposition.ReturnToSupplier, Disposition.Sort };

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly FlowNotifier _notifier;
    private readonly InspectionNotifier _inspectionNotifier;
    private readonly ConcessionService _concessions;
    private readonly CapaService _capas;
    private readonly InspectionService _inspections;

    public NcrService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock, FlowNotifier notifier, InspectionNotifier inspectionNotifier,
        ConcessionService concessions, CapaService capas, InspectionService inspections)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
        _notifier = notifier;
        _inspectionNotifier = inspectionNotifier;
        _concessions = concessions;
        _capas = capas;
        _inspections = inspections;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    private async Task<AccessProfile> InternalAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "NCRs are internal.");
        return profile;
    }

    private static bool IsManager(Ncr n, AccessProfile p) => p.CanSeeSite(n.SiteId) && (p.Has(AppRole.QcManager) || p.IsAdmin);

    private static bool CanCreate(AccessProfile p) =>
        !p.IsExternal && (p.Has(AppRole.Inspector) || p.Has(AppRole.ProductionUser) || p.Has(AppRole.QcManager) || p.IsAdmin);

    // ----- Queries -----

    public async Task<Paged<NcrListItemDto>> ListAsync(NcrQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var q = Filter(query, profile);
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        // Open first, then in review, decided and closed; newest first within a status.
        var rows = await q.OrderBy(n => n.Status == NcrStatus.Closed ? 1 : 0).ThenByDescending(n => n.CreatedAt).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        return new Paged<NcrListItemDto> { Page = page, PageSize = size, Total = total, Items = await ToListItemsAsync(rows, profile, ct) };
    }

    /// <summary>Release 4 (E1): only how many NCRs match (the badges): the filter of <see cref="ListAsync"/> without the page.</summary>
    public async Task<int> CountAsync(NcrQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        return await Filter(query, profile).CountAsync(ct);
    }

    private IQueryable<Ncr> Filter(NcrQuery query, AccessProfile profile)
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
        if (query.InspectionId is Guid inspectionId)
        {
            q = q.Where(n => n.InspectionId == inspectionId);
        }
        if (query.DefectId is Guid defectId)
        {
            q = q.Where(n => n.DefectId == defectId);
        }
        // Round 3, batch B: drill-down from the dashboards.
        if (query.DefectTypeId is Guid defectTypeId)
        {
            q = q.Where(n => _db.Defects.Any(d => d.Id == n.DefectId && d.DefectTypeId == defectTypeId));
        }
        if (!string.IsNullOrWhiteSpace(query.ItemNo))
        {
            var itemNo = query.ItemNo.Trim();
            q = q.Where(n => n.ItemNo == itemNo);
        }
        if (query.From is DateOnly from)
        {
            var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            q = q.Where(n => n.CreatedAt >= start);
        }
        if (query.To is DateOnly to)
        {
            var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            q = q.Where(n => n.CreatedAt < end);
        }
        var statuses = (query.Status ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => Enum.TryParse<NcrStatus>(s, true, out var st) ? (NcrStatus?)st : null).Where(s => s.HasValue).Select(s => s!.Value).ToList();
        if (statuses.Count > 0)
        {
            q = q.Where(n => statuses.Contains(n.Status));
        }
        if (Enum.TryParse<Disposition>(query.Disposition ?? "", true, out var disposition))
        {
            q = q.Where(n => n.Disposition == disposition);
        }
        if (query.ReviewByMe)
        {
            var me = profile.UserId;
            q = q.Where(n => n.Status == NcrStatus.InReview && _db.NcrReviews.Any(r => r.NcrId == n.Id && r.UserId == me && r.RespondedAt == null));
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(n => EF.Functions.Like(n.Number, like) || EF.Functions.Like(n.ItemNo, like) || EF.Functions.Like(n.ItemName, like)
                || EF.Functions.Like(n.OrderNo, like) || EF.Functions.Like(n.Description, like) || EF.Functions.Like(n.Location, like));
        }
        return q;
    }

    private async Task<List<NcrListItemDto>> ToListItemsAsync(List<Ncr> rows, AccessProfile profile, CancellationToken ct)
    {
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var supplierIds = rows.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var ids = rows.Select(r => r.Id).ToList();
        var reviews = await _db.NcrReviews.AsNoTracking().Where(r => ids.Contains(r.NcrId)).ToListAsync(ct);
        var today = Today;
        return rows.Select(n =>
        {
            var mine = reviews.Where(r => r.NcrId == n.Id).ToList();
            return new NcrListItemDto
            {
                Id = n.Id,
                Number = n.Number,
                SiteId = n.SiteId,
                SiteCode = sites.GetValueOrDefault(n.SiteId, ""),
                ItemNo = n.ItemNo,
                ItemName = n.ItemName,
                OrderNo = n.OrderNo,
                Quantity = n.Quantity,
                Unit = n.Unit,
                Location = n.Location,
                HeldSince = n.HeldSince,
                DaysHeld = DaysHeld(n, today),
                Description = n.Description,
                SupplierName = n.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
                Status = n.Status.ToString(),
                Disposition = n.Disposition?.ToString(),
                Reviewers = mine.Count,
                Recommendations = mine.Count(r => r.RespondedAt != null),
                WaitingForMe = n.Status == NcrStatus.InReview && mine.Any(r => r.UserId == profile.UserId && r.RespondedAt == null),
                SharedWithSupplier = n.SharedWithSupplierAt != null,
                CreatedAt = n.CreatedAt
            };
        }).ToList();
    }

    /// <summary>Days on hold: until the decision (or today while undecided).</summary>
    private static int DaysHeld(Ncr n, DateOnly today)
    {
        var end = n.DecidedAt is DateTime d ? DateOnly.FromDateTime(d) : today;
        return Math.Max(0, end.DayNumber - n.HeldSince.DayNumber);
    }

    public async Task<byte[]> ExportCsvAsync(NcrQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var rows = await Filter(query, profile).OrderByDescending(n => n.CreatedAt).Take(10_000).ToListAsync(ct);
        var items = await ToListItemsAsync(rows, profile, ct);
        return Csv.Build(new[] { "Number", "Site", "Status", "Disposition", "Order", "Item no", "Item name", "Quantity", "Unit", "Location", "Held since", "Days held", "Supplier", "Description", "Recommendations", "Shared with supplier", "Created (UTC)" },
            items.Select(n => new[]
            {
                n.Number, n.SiteCode, n.Status, n.Disposition ?? "", n.OrderNo, n.ItemNo, n.ItemName, Csv.Num(n.Quantity), n.Unit, n.Location,
                n.HeldSince.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), n.DaysHeld.ToString(CultureInfo.InvariantCulture), n.SupplierName ?? "", n.Description,
                $"{n.Recommendations}/{n.Reviewers}", n.SharedWithSupplier ? "Yes" : "No", Csv.Time(n.CreatedAt)
            }));
    }

    public async Task<NcrDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        return await ToDtoAsync(await FindAsync(id, profile, ct), profile, ct);
    }

    private async Task<Ncr> FindAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var q = track ? _db.Ncrs : _db.Ncrs.AsNoTracking();
        var n = await q.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (n is null || !profile.CanSeeSite(n.SiteId))
        {
            throw new NotFoundException("The NCR was not found.");
        }
        return n;
    }

    // ----- Create and edit -----

    public async Task<NcrDto> CreateAsync(CreateNcrInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(CanCreate(profile), "You cannot raise NCRs.");
        var v = new Validator();
        var now = _clock.UtcNow;
        var n = new Ncr { Id = Guid.NewGuid(), CreatedAt = now, UpdatedAt = now, CreatedById = profile.UserId, Status = NcrStatus.Open };
        decimal? quantity = input.Quantity;
        string? description = input.Description;
        if (input.DefectId is Guid defectId)
        {
            var defect = await _db.Defects.AsNoTracking().FirstOrDefaultAsync(d => d.Id == defectId, ct);
            if (defect is null || !profile.CanSeeSite(defect.SiteId))
            {
                throw new NotFoundException("The defect was not found.");
            }
            v.Require(defect.Disposition == Disposition.Hold, "defectId", "An NCR is raised for a defect on Hold.");
            v.ThrowIfInvalid();
            var open = await _db.Ncrs.AsNoTracking().Where(x => x.DefectId == defect.Id && x.Status != NcrStatus.Closed).Select(x => x.Number).FirstOrDefaultAsync(ct);
            if (open is not null)
            {
                throw new ConflictException($"This defect already has an open NCR ({open}).", ProblemTypes.NcrExists);
            }
            var inspection = await _db.Inspections.AsNoTracking().FirstAsync(i => i.Id == defect.InspectionId, ct);
            n.DefectId = defect.Id;
            n.InspectionId = inspection.Id;
            n.SiteId = defect.SiteId;
            n.SupplierId = defect.SupplierId ?? inspection.SupplierId;
            n.OrderNo = inspection.OrderNo;
            n.ItemNo = inspection.ItemNo;
            n.ItemName = inspection.ItemName;
            quantity ??= defect.Quantity;
            description = string.IsNullOrWhiteSpace(description) ? $"{inspection.Number}: {defect.Description} ({defect.Severity})." : description;
            n.HeldSince = input.HeldSince ?? DateOnly.FromDateTime(defect.CreatedAt);
        }
        else if (input.InspectionId is Guid inspectionId)
        {
            var inspection = await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == inspectionId, ct);
            if (inspection is null || !profile.CanSeeSite(inspection.SiteId))
            {
                throw new NotFoundException("The inspection was not found.");
            }
            n.InspectionId = inspection.Id;
            n.SiteId = inspection.SiteId;
            n.SupplierId = inspection.SupplierId;
            n.OrderNo = inspection.OrderNo;
            n.ItemNo = inspection.ItemNo;
            n.ItemName = inspection.ItemName;
            quantity ??= inspection.LotSize;
            n.HeldSince = input.HeldSince ?? Today;
        }
        else
        {
            v.Require(input.SiteId is not null, "siteId", "Choose the site.");
            v.ThrowIfInvalid();
            Guard.Require(profile.CanSeeSite(input.SiteId!.Value), "You do not have access to this site.");
            v.Require(await _db.Sites.AnyAsync(s => s.Id == input.SiteId && s.IsActive, ct), "siteId", "Choose the site.");
            n.SiteId = input.SiteId!.Value;
            n.HeldSince = input.HeldSince ?? Today;
        }
        if (input.SupplierId is Guid supplierId)
        {
            v.Require(await _db.Suppliers.AnyAsync(s => s.Id == supplierId, ct), "supplierId", "The supplier was not found.");
            n.SupplierId = supplierId;
        }
        if (!string.IsNullOrWhiteSpace(input.OrderNo))
        {
            n.OrderNo = input.OrderNo.Trim();
        }
        if (!string.IsNullOrWhiteSpace(input.ItemNo))
        {
            n.ItemNo = input.ItemNo.Trim();
        }
        if (!string.IsNullOrWhiteSpace(input.ItemName))
        {
            n.ItemName = input.ItemName.Trim();
        }
        v.Require(n.OrderNo.Length <= 64 && n.ItemNo.Length <= 64 && n.ItemName.Length <= 300, "itemNo", "Order and item number are at most 64 characters.");
        v.Require(!string.IsNullOrWhiteSpace(n.ItemNo) || !string.IsNullOrWhiteSpace(n.ItemName), "itemNo", "Give the item.");
        v.Require(quantity is > 0 and <= 100_000_000, "quantity", "Give the quantity on hold.");
        v.RequireText(input.Location, "location", "Location", 200);
        v.RequireText(description, "description", "Description", 4000);
        v.Require(n.HeldSince <= Today, "heldSince", "The material cannot be held from a future date.");
        v.ThrowIfInvalid();
        n.Quantity = quantity!.Value;
        n.Unit = string.IsNullOrWhiteSpace(input.Unit) ? "pcs" : input.Unit.Trim()[..Math.Min(16, input.Unit.Trim().Length)];
        n.Location = input.Location.Trim();
        n.Description = description!.Trim();

        for (var attempt = 1; ; attempt++)
        {
            n.Number = await NextNumberAsync(ct);
            _db.Ncrs.Add(n);
            _audit.Record("Ncr", n.Id, "Created", $"NCR {n.Number} raised: {Fmt(n.Quantity)} {n.Unit} on hold at {n.Location}.", siteId: n.SiteId);
            if (n.InspectionId is Guid iid)
            {
                _audit.Record("Inspection", iid, "NCR raised", $"NCR {n.Number} raised for material on hold.", siteId: n.SiteId);
            }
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
        return await ToDtoAsync(n, profile, ct);
    }

    private async Task<string> NextNumberAsync(CancellationToken ct)
    {
        var year = _clock.UtcNow.Year;
        var key = "NCR-" + year;
        var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        seq.Last++;
        return $"NCR-{year}-{seq.Last:D5}";
    }

    private static bool CanEdit(Ncr n, AccessProfile p) =>
        n.Status is NcrStatus.Open or NcrStatus.InReview && p.CanSeeSite(n.SiteId) && (n.CreatedById == p.UserId || p.Has(AppRole.QcManager) || p.IsAdmin);

    public async Task<NcrDto> UpdateAsync(Guid id, UpdateNcrInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct, track: true);
        Guard.Require(CanEdit(n, profile), "This NCR cannot be changed now.");
        CheckVersion(n, input.Version);
        var v = new Validator();
        v.Require(input.Quantity is > 0 and <= 100_000_000, "quantity", "Give the quantity on hold.");
        v.RequireText(input.Location, "location", "Location", 200);
        v.RequireText(input.Description, "description", "Description", 4000);
        v.Require(input.HeldSince <= Today, "heldSince", "The material cannot be held from a future date.");
        v.ThrowIfInvalid();
        var before = $"{Fmt(n.Quantity)} {n.Unit} at {n.Location} since {Iso(n.HeldSince)}";
        n.Quantity = input.Quantity;
        n.Unit = string.IsNullOrWhiteSpace(input.Unit) ? n.Unit : input.Unit.Trim()[..Math.Min(16, input.Unit.Trim().Length)];
        n.Location = input.Location.Trim();
        n.HeldSince = input.HeldSince;
        n.Description = input.Description.Trim();
        n.UpdatedAt = _clock.UtcNow;
        _audit.Record("Ncr", n.Id, "Changed", $"NCR {n.Number} changed (was {before}; now {Fmt(n.Quantity)} {n.Unit} at {n.Location} since {Iso(n.HeldSince)}).", siteId: n.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(n, profile, ct);
    }

    // ----- Review and decision -----

    /// <summary>The board of the site; without a configured board, the site's QC managers as the quality members.</summary>
    public async Task<List<(BoardRole Role, Guid UserId)>> BoardAsync(Guid siteId, CancellationToken ct)
    {
        var members = await _db.NcrBoardMembers.AsNoTracking().Where(m => m.SiteId == siteId).ToListAsync(ct);
        var ids = members.Select(m => m.UserId).ToList();
        var active = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.IsActive && !u.IsExternal).Select(u => u.Id).ToListAsync(ct);
        var board = members.Where(m => active.Contains(m.UserId)).Select(m => (m.Role, m.UserId)).ToList();
        if (board.Count == 0)
        {
            board = (await _inspectionNotifier.SiteManagersAsync(siteId, ct)).Select(id => (BoardRole.Quality, id)).ToList();
        }
        return board;
    }

    public async Task<NcrDto> StartReviewAsync(Guid id, VersionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct, track: true);
        Guard.Require(n.Status == NcrStatus.Open && IsManager(n, profile), "Only a QC manager of the site can send an open NCR to review.");
        CheckVersion(n, input.Version);
        var board = await BoardAsync(n.SiteId, ct);
        if (board.Count == 0)
        {
            throw new InputValidationException("board", "The site has no NCR review board. An administrator sets it up in Settings › NCR board.");
        }
        foreach (var (role, userId) in board)
        {
            _db.NcrReviews.Add(new NcrReview { Id = Guid.NewGuid(), NcrId = n.Id, Role = role, UserId = userId });
        }
        n.Status = NcrStatus.InReview;
        n.UpdatedAt = _clock.UtcNow;
        _audit.Record("Ncr", n.Id, "Review started", $"NCR {n.Number} sent to review by {board.Count} board member(s).", siteId: n.SiteId);
        await _notifier.NcrReviewAsync(n, board.Select(b => b.UserId).Distinct(), profile, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(n, profile, ct);
    }

    public async Task<NcrDto> RecommendAsync(Guid id, NcrRecommendInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct, track: true);
        var mine = await _db.NcrReviews.Where(r => r.NcrId == n.Id && r.UserId == profile.UserId).ToListAsync(ct);
        Guard.Require(n.Status == NcrStatus.InReview && mine.Count > 0, "Only a member of the review board can recommend while the NCR is in review.");
        var v = new Validator();
        v.Require(Enum.TryParse<Disposition>(input.Recommendation, true, out var recommendation) && Dispositions.Contains(recommendation), "recommendation", "Choose use as is, rework, scrap, return to supplier or sort.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        foreach (var r in mine)
        {
            r.Recommendation = recommendation;
            r.Comment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
            r.RespondedAt = now;
        }
        n.UpdatedAt = now;
        _audit.Record("Ncr", n.Id, "Recommended", $"{string.Join(", ", mine.Select(r => r.Role))}: {Label(recommendation)}{(string.IsNullOrWhiteSpace(input.Comment) ? "" : " – " + input.Comment.Trim())}", siteId: n.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(n, profile, ct);
    }

    public async Task<NcrDto> DecideAsync(Guid id, NcrDecideInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct, track: true);
        Guard.Require(n.Status == NcrStatus.InReview && IsManager(n, profile), "Only a QC manager of the site can decide an NCR in review.");
        CheckVersion(n, input.Version);
        var v = new Validator();
        v.Require(Enum.TryParse<Disposition>(input.Disposition, true, out var disposition) && Dispositions.Contains(disposition), "disposition", "Choose use as is, rework, scrap, return to supplier or sort.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        if (disposition == Disposition.UseAsIs)
        {
            var concession = n.ConcessionId is Guid cid ? await _db.Concessions.AsNoTracking().FirstOrDefaultAsync(c => c.Id == cid, ct) : null;
            v.Require(concession is { Status: ConcessionStatus.Approved }, "disposition", "Use as is needs an approved concession. Request one from this NCR first.");
            v.ThrowIfInvalid();
        }
        var now = _clock.UtcNow;
        n.Status = NcrStatus.Decided;
        n.Disposition = disposition;
        n.DecisionComment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        n.DecidedAt = now;
        n.DecidedById = profile.UserId;
        n.UpdatedAt = now;
        _audit.Record("Ncr", n.Id, "Decided", $"NCR {n.Number} decided: {Label(disposition)}{(n.DecisionComment is null ? "" : " – " + n.DecisionComment)}", siteId: n.SiteId);
        var reviewers = await _db.NcrReviews.AsNoTracking().Where(r => r.NcrId == n.Id).Select(r => r.UserId).ToListAsync(ct);
        await _notifier.NcrDecidedAsync(n, reviewers.Append(n.CreatedById).Distinct(), profile, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(n, profile, ct);
    }

    public async Task<NcrDto> CloseAsync(Guid id, NcrCloseInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct, track: true);
        Guard.Require(n.Status == NcrStatus.Decided && IsManager(n, profile), "Only a QC manager of the site can close a decided NCR.");
        CheckVersion(n, input.Version);
        var v = new Validator();
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        v.ThrowIfInvalid();
        n.Status = NcrStatus.Closed;
        n.ClosureComment = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        n.ClosedAt = _clock.UtcNow;
        n.ClosedById = profile.UserId;
        n.UpdatedAt = _clock.UtcNow;
        _audit.Record("Ncr", n.Id, "Closed", $"NCR {n.Number} closed{(n.ClosureComment is null ? "." : ": " + n.ClosureComment)}", siteId: n.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(n, profile, ct);
    }

    public async Task<NcrDto> ShareAsync(Guid id, NcrShareInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct, track: true);
        Guard.Require(n.SupplierId is not null && IsManager(n, profile), "Only a QC manager of the site can share an NCR with its supplier.");
        CheckVersion(n, input.Version);
        var supplier = await _db.Suppliers.AsNoTracking().Where(s => s.Id == n.SupplierId).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? "";
        if (input.Shared && n.SharedWithSupplierAt is null)
        {
            n.SharedWithSupplierAt = _clock.UtcNow;
            n.SharedWithSupplierById = profile.UserId;
            n.UpdatedAt = _clock.UtcNow;
            _audit.Record("Ncr", n.Id, "Shared with supplier", $"NCR {n.Number} shared with the supplier {supplier}.", siteId: n.SiteId);
            await _notifier.NcrSharedAsync(n, profile, ct);
            await _db.SaveChangesAsync(ct);
        }
        else if (!input.Shared && n.SharedWithSupplierAt is not null)
        {
            n.SharedWithSupplierAt = null;
            n.SharedWithSupplierById = null;
            n.UpdatedAt = _clock.UtcNow;
            _audit.Record("Ncr", n.Id, "Sharing withdrawn", $"NCR {n.Number} is no longer shared with the supplier {supplier}.", siteId: n.SiteId);
            await _db.SaveChangesAsync(ct);
        }
        return await ToDtoAsync(n, profile, ct);
    }

    // ----- Links -----

    /// <summary>Raises a CAPA from the NCR (or links the defect's open CAPA) and links it.</summary>
    public async Task<NcrDto> RaiseCapaAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct);
        Guard.Require(IsManager(n, profile) && n.CapaId is null, "Only a QC manager of the site can raise a CAPA from this NCR.");
        Guid capaId;
        var existing = n.DefectId is Guid did
            ? await _db.Capas.AsNoTracking().Where(c => c.DefectId == did && c.Status != CapaStatus.Closed).Select(c => (Guid?)c.Id).FirstOrDefaultAsync(ct)
            : null;
        if (existing is Guid e)
        {
            capaId = e;
        }
        else
        {
            var capa = await _capas.CreateAsync(new CreateCapaInput
            {
                DefectId = n.DefectId,
                InspectionId = n.DefectId is null ? n.InspectionId : null,
                SiteId = n.DefectId is null && n.InspectionId is null ? n.SiteId : null,
                SupplierId = n.SupplierId,
                Title = Cut($"{n.Number}: {n.ItemNo} {n.ItemName}".Trim(), 200),
                Problem = Cut($"{n.Number}: {Fmt(n.Quantity)} {n.Unit} on hold at {n.Location} since {Iso(n.HeldSince)}. {n.Description}", 4000)
            }, ct);
            capaId = capa.Id;
        }
        var tracked = await FindAsync(id, profile, ct, track: true);
        tracked.CapaId = capaId;
        tracked.UpdatedAt = _clock.UtcNow;
        var number = await _db.Capas.AsNoTracking().Where(c => c.Id == capaId).Select(c => c.Number).FirstAsync(ct);
        _audit.Record("Ncr", n.Id, "CAPA linked", $"CAPA {number} linked to NCR {n.Number}.", siteId: n.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(tracked, profile, ct);
    }

    /// <summary>Requests a concession for the material of the NCR (needed before deciding "use as is").</summary>
    public async Task<NcrDto> RequestConcessionAsync(Guid id, CreateConcessionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct, track: true);
        Guard.Require(n.Status is NcrStatus.Open or NcrStatus.InReview && CanCreate(profile) && profile.CanSeeSite(n.SiteId), "A concession can be requested while the NCR is open or in review.");
        if (n.ConcessionId is Guid current)
        {
            var status = await _db.Concessions.AsNoTracking().Where(c => c.Id == current).Select(c => c.Status).FirstOrDefaultAsync(ct);
            if (status is ConcessionStatus.Requested or ConcessionStatus.SecondApproval or ConcessionStatus.Approved)
            {
                throw new ConflictException("This NCR already has a concession.");
            }
        }
        input.NcrId = n.Id;
        input.DefectId = null;
        input.InspectionId = null;
        var concession = await _concessions.NewAsync(input, profile, ct);
        await _concessions.SaveNewAsync(concession, profile, ct, () =>
        {
            n.ConcessionId = concession.Id;
            n.UpdatedAt = _clock.UtcNow;
            _audit.Record("Ncr", n.Id, "Concession requested", $"Concession {concession.Number} requested for NCR {n.Number}.", siteId: n.SiteId);
        });
        return await ToDtoAsync(n, profile, ct);
    }

    /// <summary>Rework or sorting decided: starts the re-inspection of the inspection the NCR came from (P01).</summary>
    public async Task<NcrDto> ReinspectAsync(Guid id, ReinspectInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var n = await FindAsync(id, profile, ct);
        Guard.Require(CanStartReinspection(n), "A re-inspection is offered when rework or sorting is decided for material from an inspection.");
        var inspection = await _inspections.ReinspectAsync(n.InspectionId!.Value, input, ct);
        var tracked = await FindAsync(id, profile, ct, track: true);
        tracked.ReinspectionId = inspection.Id;
        tracked.UpdatedAt = _clock.UtcNow;
        _audit.Record("Ncr", n.Id, "Re-inspection started", $"Re-inspection {inspection.Number} started for NCR {n.Number}.", siteId: n.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(tracked, profile, ct);
    }

    private static bool CanStartReinspection(Ncr n) =>
        n.Status is NcrStatus.Decided or NcrStatus.Closed && n.Disposition is Disposition.Rework or Disposition.Sort && n.InspectionId is not null && n.ReinspectionId is null;

    // ----- Supplier portal -----

    private async Task<Guid> SupplierAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsSupplier, "This is for supplier users only.");
        return profile.SupplierId!.Value;
    }

    public async Task<Paged<SupplierNcrDto>> SupplierListAsync(int page, int pageSize, CancellationToken ct)
    {
        var sid = await SupplierAsync(ct);
        var q = _db.Ncrs.AsNoTracking().Where(n => n.SupplierId == sid && n.SharedWithSupplierAt != null);
        page = Math.Max(1, page);
        var size = Math.Clamp(pageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(n => n.SharedWithSupplierAt).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        // Release 4 (E1): the site codes and inspection numbers of the page in two queries, not two per row.
        var siteIds = rows.Select(n => n.SiteId).Distinct().ToList();
        var siteCodes = await _db.Sites.AsNoTracking().Where(s => siteIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var inspectionIds = rows.Where(n => n.InspectionId.HasValue).Select(n => n.InspectionId!.Value).Distinct().ToList();
        // The inspection number only when that inspection is shared with this supplier too.
        var numbers = await _db.Inspections.AsNoTracking()
            .Where(i => inspectionIds.Contains(i.Id) && i.SharedWithSupplierAt != null && i.SupplierId == sid)
            .ToDictionaryAsync(i => i.Id, i => i.Number, ct);
        var items = rows.Select(n => ToSupplierDto(n, siteCodes.GetValueOrDefault(n.SiteId) ?? "",
            n.InspectionId is Guid iid ? numbers.GetValueOrDefault(iid) : null)).ToList();
        return new Paged<SupplierNcrDto> { Page = page, PageSize = size, Total = total, Items = items };
    }

    public async Task<SupplierNcrDto> SupplierGetAsync(Guid id, CancellationToken ct)
    {
        var sid = await SupplierAsync(ct);
        var n = await _db.Ncrs.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id && x.SupplierId == sid && x.SharedWithSupplierAt != null, ct)
            ?? throw new NotFoundException("The NCR was not found.");
        return await ToSupplierDtoAsync(n, ct);
    }

    private async Task<SupplierNcrDto> ToSupplierDtoAsync(Ncr n, CancellationToken ct) => ToSupplierDto(
        n,
        await _db.Sites.AsNoTracking().Where(s => s.Id == n.SiteId).Select(s => s.Code).FirstOrDefaultAsync(ct) ?? "",
        // The inspection number only when that inspection is shared too.
        n.InspectionId is Guid iid
            ? await _db.Inspections.AsNoTracking().Where(i => i.Id == iid && i.SharedWithSupplierAt != null && i.SupplierId == n.SupplierId).Select(i => i.Number).FirstOrDefaultAsync(ct)
            : null);

    private static SupplierNcrDto ToSupplierDto(Ncr n, string siteCode, string? inspectionNumber) => new()
    {
        Id = n.Id,
        Number = n.Number,
        SiteCode = siteCode,
        InspectionNumber = inspectionNumber,
        OrderNo = n.OrderNo,
        ItemNo = n.ItemNo,
        ItemName = n.ItemName,
        Quantity = n.Quantity,
        Unit = n.Unit,
        HeldSince = n.HeldSince,
        Description = n.Description,
        Status = n.Status.ToString(),
        Disposition = n.Disposition?.ToString(),
        DecidedAt = n.DecidedAt,
        SharedAt = n.SharedWithSupplierAt ?? DateTime.MinValue
    };

    // ----- Shared -----

    private static void CheckVersion(Ncr n, Guid version)
    {
        if (version != n.Version)
        {
            throw new ConflictException("Someone else changed this NCR. Reload to see the latest version.", ProblemTypes.Stale);
        }
    }

    public async Task<NcrDto> ToDtoAsync(Ncr n, AccessProfile profile, CancellationToken ct)
    {
        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == n.SiteId, ct);
        var reviews = await _db.NcrReviews.AsNoTracking().Where(r => r.NcrId == n.Id).OrderBy(r => r.Role).ToListAsync(ct);
        var ids = reviews.Select(r => r.UserId).Append(n.CreatedById).Concat(new[] { n.DecidedById }.Where(x => x.HasValue).Select(x => x!.Value)).Distinct().ToList();
        var names = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        var defect = n.DefectId is Guid did ? await _db.Defects.AsNoTracking().FirstOrDefaultAsync(d => d.Id == did, ct) : null;
        var concession = n.ConcessionId is Guid cid ? await _db.Concessions.AsNoTracking().FirstOrDefaultAsync(c => c.Id == cid, ct) : null;
        var reinspection = n.ReinspectionId is Guid rid ? await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == rid, ct) : null;
        var history = await _db.AuditEvents.AsNoTracking().Where(a => a.EntityType == "Ncr" && a.EntityId == n.Id).OrderByDescending(a => a.At).Take(100).ToListAsync(ct);
        var manager = IsManager(n, profile);
        var inspection = n.InspectionId is Guid iid ? await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == iid, ct) : null;
        return new NcrDto
        {
            Id = n.Id,
            Number = n.Number,
            SiteId = n.SiteId,
            SiteCode = site.Code,
            InspectionId = n.InspectionId,
            InspectionNumber = inspection?.Number,
            DefectId = n.DefectId,
            DefectDescription = defect?.Description,
            DefectSeverity = defect?.Severity.ToString(),
            DefectCost = defect?.CostTotal,
            Currency = defect?.Currency ?? site.Currency,
            SupplierId = n.SupplierId,
            SupplierName = n.SupplierId is Guid sid ? await _db.Suppliers.AsNoTracking().Where(s => s.Id == sid).Select(s => s.Name).FirstOrDefaultAsync(ct) : null,
            OrderNo = n.OrderNo,
            ItemNo = n.ItemNo,
            ItemName = n.ItemName,
            Quantity = n.Quantity,
            Unit = n.Unit,
            Location = n.Location,
            HeldSince = n.HeldSince,
            DaysHeld = DaysHeld(n, Today),
            Description = n.Description,
            Status = n.Status.ToString(),
            Disposition = n.Disposition?.ToString(),
            DecisionComment = n.DecisionComment,
            DecidedAt = n.DecidedAt,
            DecidedByName = n.DecidedById is Guid db ? names.GetValueOrDefault(db) : null,
            ConcessionId = n.ConcessionId,
            ConcessionNumber = concession?.Number,
            ConcessionStatus = concession?.Status.ToString(),
            CapaId = n.CapaId,
            CapaNumber = n.CapaId is Guid capaId ? await _db.Capas.AsNoTracking().Where(c => c.Id == capaId).Select(c => c.Number).FirstOrDefaultAsync(ct) : null,
            ReinspectionId = n.ReinspectionId,
            ReinspectionNumber = reinspection?.Number,
            ReinspectionStatus = reinspection?.Status.ToString(),
            ReinspectionResult = reinspection?.Result.ToString(),
            ClosureComment = n.ClosureComment,
            ClosedAt = n.ClosedAt,
            SharedWithSupplierAt = n.SharedWithSupplierAt,
            CreatedByName = names.GetValueOrDefault(n.CreatedById, ""),
            CreatedAt = n.CreatedAt,
            Reviews = reviews.Select(r => new NcrReviewDto
            {
                Id = r.Id,
                Role = r.Role.ToString(),
                UserId = r.UserId,
                UserName = names.GetValueOrDefault(r.UserId, ""),
                Recommendation = r.Recommendation?.ToString(),
                Comment = r.Comment,
                RespondedAt = r.RespondedAt
            }).ToList(),
            History = history.Select(h => new CapaHistoryDto { At = h.At, UserName = h.UserName, Action = h.Action, Text = h.Text }).ToList(),
            Version = n.Version,
            Can = new NcrPermissionsDto
            {
                CanEdit = CanEdit(n, profile),
                CanStartReview = n.Status == NcrStatus.Open && manager,
                CanRecommend = n.Status == NcrStatus.InReview && reviews.Any(r => r.UserId == profile.UserId),
                CanDecide = n.Status == NcrStatus.InReview && manager,
                CanClose = n.Status == NcrStatus.Decided && manager,
                CanShare = manager && n.SupplierId is not null,
                CanRaiseCapa = manager && n.CapaId is null,
                CanRequestConcession = n.Status is NcrStatus.Open or NcrStatus.InReview && CanCreate(profile) && profile.CanSeeSite(n.SiteId)
                    && (concession is null || concession.Status is ConcessionStatus.Rejected or ConcessionStatus.Withdrawn),
                CanReinspect = CanStartReinspection(n) && inspection is not null && (profile.Has(AppRole.Inspector) || profile.Has(AppRole.ProductionUser) || profile.Has(AppRole.QcManager) || profile.IsAdmin)
            }
        };
    }

    public static string Label(Disposition d) => d switch
    {
        Disposition.UseAsIs => "use as is",
        Disposition.ReturnToSupplier => "return to supplier",
        _ => d.ToString().ToLowerInvariant()
    };

    private static string Fmt(decimal v) => v.ToString("0.##", CultureInfo.InvariantCulture);

    private static string Iso(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Cut(string text, int max) => text.Length <= max ? text : text[..max];
}
