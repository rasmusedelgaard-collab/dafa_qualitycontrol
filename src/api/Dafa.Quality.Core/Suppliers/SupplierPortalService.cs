using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Capas;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Templates;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Suppliers;

/// <summary>
/// What a supplier user sees and does (brief §3, R3), always limited to the user's own supplier:
/// - inspections of their deliveries that DAFA has shared with them (results, checklist answers,
///   defects and photos), without costs, internal comments or names of DAFA staff other than the
///   CAPA contact;
/// - the defects on those inspections that are not attributed to another supplier;
/// - CAPAs escalated to them: read, write their reference and response, and add, change, complete
///   or remove their own actions while the CAPA is open or in progress. They never start, verify,
///   close or delete a CAPA, and never change DAFA's actions.
/// Anything else, including an id of another supplier's data, is "not found".
/// </summary>
public sealed class SupplierPortalService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly SupplierNotifier _notifier;
    private readonly IFileStore _files;
    private readonly IClock _clock;

    public SupplierPortalService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, SupplierNotifier notifier, IFileStore files, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _notifier = notifier;
        _files = files;
        _clock = clock;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    private async Task<(AccessProfile Profile, Guid SupplierId)> SupplierAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsSupplier, "This is for supplier users only.");
        return (profile, profile.SupplierId!.Value);
    }

    private IQueryable<Inspection> SharedInspections(Guid supplierId) =>
        _db.Inspections.AsNoTracking().Where(i => i.SupplierId == supplierId && i.SharedWithSupplierAt != null);

    private IQueryable<Defect> VisibleDefects(Guid supplierId) =>
        _db.Defects.AsNoTracking().Where(d => (d.SupplierId == null || d.SupplierId == supplierId)
            && _db.Inspections.Any(i => i.Id == d.InspectionId && i.SupplierId == supplierId && i.SharedWithSupplierAt != null));

    private IQueryable<Capa> EscalatedCapas(Guid supplierId) =>
        _db.Capas.AsNoTracking().Where(c => c.SupplierId == supplierId && c.SupplierEscalated);

    // ----- Summary -----

    public async Task<SupplierSummaryDto> SummaryAsync(CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var since = _clock.UtcNow.AddDays(-90);
        var shared = await SharedInspections(sid).Where(i => i.SharedWithSupplierAt >= since).Select(i => i.Result).ToListAsync(ct);
        var capas = await EscalatedCapas(sid).Where(c => c.Status != CapaStatus.Closed).Select(c => new { c.Id, c.Status, c.SupplierResponse }).ToListAsync(ct);
        var capaIds = capas.Select(c => c.Id).ToList();
        var mine = await SupplierUserIdsAsync(sid, ct);
        var openActions = await _db.CapaActions.AsNoTracking().CountAsync(a => capaIds.Contains(a.CapaId) && a.CompletedAt == null && mine.Contains(a.OwnerId), ct);
        return new SupplierSummaryDto
        {
            SupplierName = profile.SupplierName ?? "",
            OpenCapas = capas.Count,
            CapasToAnswer = capas.Count(c => (c.Status is CapaStatus.Open or CapaStatus.InProgress) && string.IsNullOrWhiteSpace(c.SupplierResponse)),
            OpenActions = openActions,
            InspectionsShared = shared.Count,
            InspectionsFailed = shared.Count(r => r == InspectionResult.Fail)
        };
    }

    // ----- Inspections -----

    public async Task<Paged<SupplierInspectionSummaryDto>> InspectionsAsync(SupplierInspectionQuery query, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var lang = ReportTexts.Code(profile.Language);
        var q = SharedInspections(sid);
        if (Enum.TryParse<InspectionResult>(query.Result ?? "", true, out var result) && result != InspectionResult.None)
        {
            q = q.Where(i => i.Result == result);
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(i => EF.Functions.Like(i.Number, like) || EF.Functions.Like(i.OrderNo, like) || EF.Functions.Like(i.ItemNo, like) || EF.Functions.Like(i.ItemName, like));
        }
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(i => i.SharedWithSupplierAt).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        var ids = rows.Select(r => r.Id).ToList();
        var defectCounts = (await VisibleDefects(sid).Where(d => ids.Contains(d.InspectionId)).Select(d => d.InspectionId).ToListAsync(ct))
            .GroupBy(x => x).ToDictionary(g => g.Key, g => g.Count());
        var names = await NamesAsync(lang, ct);
        return new Paged<SupplierInspectionSummaryDto>
        {
            Page = page,
            PageSize = size,
            Total = total,
            Items = rows.Select(i => new SupplierInspectionSummaryDto
            {
                Id = i.Id,
                Number = i.Number,
                SiteName = names.Sites.GetValueOrDefault(i.SiteId, ""),
                InspectionTypeName = names.Types.GetValueOrDefault(i.InspectionTypeId, ""),
                OrderNo = i.OrderNo,
                ItemNo = i.ItemNo,
                ItemName = i.ItemName,
                LotSize = i.LotSize,
                SampleSize = i.SampleSize,
                Status = i.Status.ToString(),
                Result = i.Result.ToString(),
                DefectCount = defectCounts.GetValueOrDefault(i.Id),
                SubmittedAt = i.SubmittedAt,
                ApprovedAt = i.ApprovedAt,
                SharedAt = i.SharedWithSupplierAt!.Value
            }).ToList()
        };
    }

    public async Task<SupplierInspectionDto> InspectionAsync(Guid id, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var lang = ReportTexts.Code(profile.Language);
        var i = await SharedInspections(sid).FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("The inspection was not found.");
        var names = await NamesAsync(lang, ct);
        var answers = await _db.Answers.AsNoTracking().Where(a => a.InspectionId == i.Id).ToListAsync(ct);
        var allDefects = await _db.Defects.AsNoTracking().Where(d => d.InspectionId == i.Id).OrderBy(d => d.CreatedAt).ToListAsync(ct);
        var defects = allDefects.Where(d => d.SupplierId == null || d.SupplierId == sid).ToList();
        var defectIds = defects.Select(d => d.Id).ToHashSet();
        var photos = (await _db.Photos.AsNoTracking().Where(p => p.InspectionId == i.Id).OrderBy(p => p.UploadedAt).ToListAsync(ct))
            .Where(p => p.DefectId is null || defectIds.Contains(p.DefectId.Value)).ToList();
        var snapshot = InspectionService.Snapshot(i);
        var assessment = InspectionRules.Assess(snapshot, InspectionService.Plan(i), answers, defects);
        var counts = assessment.Counts;
        // Rules name internal users and roles: the supplier sees the answers, not the logic.
        foreach (var item in snapshot.Content.AllItems)
        {
            item.Rules = new List<ItemRule>();
        }
        var capas = await EscalatedCapas(sid).Where(c => c.InspectionId == i.Id).OrderByDescending(c => c.CreatedAt).ToListAsync(ct);
        return new SupplierInspectionDto
        {
            Id = i.Id,
            Number = i.Number,
            SiteName = names.Sites.GetValueOrDefault(i.SiteId, ""),
            InspectionTypeName = names.Types.GetValueOrDefault(i.InspectionTypeId, ""),
            OrderKind = i.OrderKind.ToString(),
            OrderNo = i.OrderNo,
            ItemNo = i.ItemNo,
            ItemName = i.ItemName,
            TemplateName = i.TemplateName,
            Content = snapshot.Content,
            LotSize = i.LotSize,
            SampleSize = i.SampleSize,
            Status = i.Status.ToString(),
            Result = i.Result.ToString(),
            SubmittedAt = i.SubmittedAt,
            ApprovedAt = i.ApprovedAt,
            SharedAt = i.SharedWithSupplierAt!.Value,
            Answers = answers.Select(a => new SupplierAnswerDto
            {
                ItemId = a.ItemId,
                Outcome = a.Outcome.ToString(),
                NumberValue = a.NumberValue,
                TextValue = a.TextValue,
                Choices = (a.Choices ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).ToList(),
                Comment = a.Comment
            }).ToList(),
            Defects = defects.Select(d => ToDefect(d, i, names)).ToList(),
            Photos = photos.Select(p => new SupplierPhotoDto
            {
                Id = p.Id,
                ItemId = p.ItemId,
                DefectId = p.DefectId,
                Caption = p.Caption,
                Annotated = p.AnnotatedFileKey != null,
                UploadedAt = p.UploadedAt
            }).ToList(),
            Counts = counts,
            Score = assessment.Score,
            HiddenItemIds = assessment.State.HiddenItems.ToList(),
            Capas = await ToCapaSummariesAsync(capas, names, ct)
        };
    }

    /// <summary>A photo of a shared inspection that is not attached to another supplier's defect.</summary>
    public async Task<(Stream Content, string ContentType)> OpenPhotoAsync(Guid id, Guid photoId, bool annotated, CancellationToken ct)
    {
        var (_, sid) = await SupplierAsync(ct);
        var visible = await SharedInspections(sid).AnyAsync(i => i.Id == id, ct);
        var photo = visible ? await _db.Photos.AsNoTracking().FirstOrDefaultAsync(p => p.Id == photoId && p.InspectionId == id, ct) : null;
        if (photo is null)
        {
            throw new NotFoundException("The photo was not found.");
        }
        if (photo.DefectId is Guid defectId && !await VisibleDefects(sid).AnyAsync(d => d.Id == defectId, ct))
        {
            throw new NotFoundException("The photo was not found.");
        }
        var key = annotated && photo.AnnotatedFileKey is not null ? photo.AnnotatedFileKey : photo.FileKey;
        var type = key == photo.FileKey ? photo.ContentType : key.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "image/png" : "image/jpeg";
        return (await _files.OpenAsync(key, ct), type);
    }

    // ----- Defects -----

    public async Task<Paged<SupplierDefectDto>> DefectsAsync(SupplierDefectQuery query, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var lang = ReportTexts.Code(profile.Language);
        var q = VisibleDefects(sid);
        if (Enum.TryParse<Severity>(query.Severity ?? "", true, out var severity))
        {
            q = q.Where(d => d.Severity == severity);
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(d => EF.Functions.Like(d.Description, like));
        }
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(d => d.CreatedAt).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        var inspectionIds = rows.Select(d => d.InspectionId).Distinct().ToList();
        var inspections = await SharedInspections(sid).Where(i => inspectionIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, ct);
        var names = await NamesAsync(lang, ct);
        return new Paged<SupplierDefectDto>
        {
            Page = page,
            PageSize = size,
            Total = total,
            Items = rows.Where(d => inspections.ContainsKey(d.InspectionId)).Select(d => ToDefect(d, inspections[d.InspectionId], names)).ToList()
        };
    }

    // ----- CAPAs -----

    public async Task<Paged<SupplierCapaSummaryDto>> CapasAsync(SupplierCapaQuery query, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var q = EscalatedCapas(sid);
        var statuses = (query.Status ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => Enum.TryParse<CapaStatus>(s, true, out var st) ? (CapaStatus?)st : null).Where(s => s.HasValue).Select(s => s!.Value).ToList();
        if (statuses.Count > 0)
        {
            q = q.Where(c => statuses.Contains(c.Status));
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(c => EF.Functions.Like(c.Number, like) || EF.Functions.Like(c.Title, like));
        }
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(c => c.Status == CapaStatus.Closed).ThenBy(c => c.DueDate).ThenByDescending(c => c.CreatedAt)
            .Skip((page - 1) * size).Take(size).ToListAsync(ct);
        var names = await NamesAsync(ReportTexts.Code(profile.Language), ct);
        return new Paged<SupplierCapaSummaryDto>
        {
            Page = page,
            PageSize = size,
            Total = total,
            Items = await ToCapaSummariesAsync(rows, names, ct)
        };
    }

    public async Task<SupplierCapaDto> CapaAsync(Guid id, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var capa = await FindCapaAsync(id, sid, ct, track: false);
        return await ToCapaDtoAsync(capa, profile, sid, ct);
    }

    /// <summary>The supplier's reference and response.</summary>
    public async Task<SupplierCapaDto> RespondAsync(Guid id, SupplierCapaUpdateInput input, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var capa = await FindCapaAsync(id, sid, ct, track: true);
        Guard.Require(CanAnswer(capa), "This CAPA cannot be changed now.");
        CapaService.CheckVersion(capa, input.Version);
        var reference = string.IsNullOrWhiteSpace(input.SupplierReference) ? null : input.SupplierReference.Trim();
        var response = string.IsNullOrWhiteSpace(input.SupplierResponse) ? null : input.SupplierResponse.Trim();
        var v = new Validator();
        v.Require((reference ?? "").Length <= 100, "supplierReference", "Your reference can be at most 100 characters.");
        v.Require((response ?? "").Length <= 4000, "supplierResponse", "Your response can be at most 4000 characters.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        var referenceChanged = reference != capa.SupplierReference;
        var responseChanged = response != capa.SupplierResponse;
        if (!referenceChanged && !responseChanged)
        {
            return await ToCapaDtoAsync(capa, profile, sid, ct);
        }
        if (referenceChanged)
        {
            _audit.Record("Capa", capa.Id, "Supplier reference", $"CAPA {capa.Number}: the supplier's reference is now {reference ?? "empty"} ({profile.SupplierName}).");
            capa.SupplierReference = reference;
        }
        if (responseChanged)
        {
            _audit.Record("Capa", capa.Id, "Supplier response", $"CAPA {capa.Number}: {profile.SupplierName} answered: {Short(response ?? "(removed)")}");
            capa.SupplierResponse = response;
            capa.SupplierRespondedAt = response is null ? null : now;
        }
        capa.UpdatedAt = now;
        await _notifier.SupplierUpdatedAsync(capa, profile, responseChanged ? "supplier.what.response" : "supplier.what.reference", now, ct);
        await _db.SaveChangesAsync(ct);
        return await ToCapaDtoAsync(capa, profile, sid, ct);
    }

    public async Task<SupplierCapaDto> AddActionAsync(Guid id, SupplierCapaActionInput input, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var capa = await FindCapaAsync(id, sid, ct, track: true);
        Guard.Require(CanAnswer(capa), "The actions of this CAPA cannot be changed now.");
        if (await _db.CapaActions.CountAsync(a => a.CapaId == id, ct) >= 50)
        {
            throw new InputValidationException("actions", "A CAPA can have at most 50 actions.");
        }
        var now = _clock.UtcNow;
        var action = new CapaAction { Id = Guid.NewGuid(), CapaId = id, CreatedAt = now, CreatedById = profile.UserId, OwnerId = profile.UserId };
        Apply(action, capa, input, isNew: true);
        _db.CapaActions.Add(action);
        capa.UpdatedAt = now;
        _audit.Record("Capa", capa.Id, "Action added", $"CAPA {capa.Number}: {action.Kind} action \"{Short(action.Description)}\" by {profile.Name} ({profile.SupplierName}), due {Iso(action.DueDate)}.");
        await _notifier.SupplierUpdatedAsync(capa, profile, "supplier.what.action", now, ct);
        await _db.SaveChangesAsync(ct);
        return await ToCapaDtoAsync(capa, profile, sid, ct);
    }

    public async Task<SupplierCapaDto> UpdateActionAsync(Guid id, Guid actionId, SupplierCapaActionInput input, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var capa = await FindCapaAsync(id, sid, ct, track: true);
        var action = await FindOwnActionAsync(capa, actionId, sid, ct);
        Guard.Require(CanAnswer(capa), "The actions of this CAPA cannot be changed now.");
        var before = $"{action.Kind}, {Short(action.Description)}, due {Iso(action.DueDate)}";
        Apply(action, capa, input, isNew: false);
        var after = $"{action.Kind}, {Short(action.Description)}, due {Iso(action.DueDate)}";
        if (before != after)
        {
            var now = _clock.UtcNow;
            capa.UpdatedAt = now;
            _audit.Record("Capa", capa.Id, "Action changed", $"CAPA {capa.Number}: action {before} → {after} ({profile.SupplierName}).");
            await _notifier.SupplierUpdatedAsync(capa, profile, "supplier.what.actionChanged", now, ct);
            await _db.SaveChangesAsync(ct);
        }
        return await ToCapaDtoAsync(capa, profile, sid, ct);
    }

    public async Task<SupplierCapaDto> CompleteActionAsync(Guid id, Guid actionId, CompleteCapaActionInput input, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var capa = await FindCapaAsync(id, sid, ct, track: true);
        var action = await FindOwnActionAsync(capa, actionId, sid, ct);
        Guard.Require(CanAnswer(capa), "This action cannot be changed now.");
        var v = new Validator();
        v.Require((input.Note ?? "").Length <= 2000, "note", "Note can be at most 2000 characters.");
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        if (input.Done)
        {
            action.CompletedAt = now;
            action.CompletedById = profile.UserId;
            action.CompletionNote = string.IsNullOrWhiteSpace(input.Note) ? null : input.Note.Trim();
            _audit.Record("Capa", capa.Id, "Action done", $"CAPA {capa.Number}: action \"{Short(action.Description)}\" done by {profile.SupplierName}{(action.CompletionNote is null ? "." : ": " + action.CompletionNote)}");
        }
        else
        {
            action.CompletedAt = null;
            action.CompletedById = null;
            action.CompletionNote = null;
            _audit.Record("Capa", capa.Id, "Action reopened", $"CAPA {capa.Number}: action \"{Short(action.Description)}\" is open again ({profile.SupplierName}).");
        }
        capa.UpdatedAt = now;
        await _notifier.SupplierUpdatedAsync(capa, profile, input.Done ? "supplier.what.done" : "supplier.what.reopened", now, ct);
        await _db.SaveChangesAsync(ct);
        return await ToCapaDtoAsync(capa, profile, sid, ct);
    }

    public async Task<SupplierCapaDto> DeleteActionAsync(Guid id, Guid actionId, CancellationToken ct)
    {
        var (profile, sid) = await SupplierAsync(ct);
        var capa = await FindCapaAsync(id, sid, ct, track: true);
        var action = await FindOwnActionAsync(capa, actionId, sid, ct);
        Guard.Require(CanAnswer(capa) && action.CompletedAt is null, "Only an open action of an open CAPA can be removed.");
        _db.CapaActions.Remove(action);
        var now = _clock.UtcNow;
        capa.UpdatedAt = now;
        _audit.Record("Capa", capa.Id, "Action removed", $"CAPA {capa.Number}: action \"{Short(action.Description)}\" removed by {profile.Name} ({profile.SupplierName}).");
        await _notifier.SupplierUpdatedAsync(capa, profile, "supplier.what.removed", now, ct);
        await _db.SaveChangesAsync(ct);
        return await ToCapaDtoAsync(capa, profile, sid, ct);
    }

    // ----- Helpers -----

    /// <summary>The supplier answers while DAFA works on the CAPA; verification and closing are DAFA's.</summary>
    public static bool CanAnswer(Capa c) => c.Status is CapaStatus.Open or CapaStatus.InProgress;

    private async Task<Capa> FindCapaAsync(Guid id, Guid supplierId, CancellationToken ct, bool track)
    {
        var query = track ? _db.Capas : _db.Capas.AsNoTracking();
        return await query.FirstOrDefaultAsync(c => c.Id == id && c.SupplierId == supplierId && c.SupplierEscalated, ct)
            ?? throw new NotFoundException("The CAPA was not found.");
    }

    /// <summary>An action of the CAPA owned by a user of the same supplier; DAFA's actions are "not found" for changes.</summary>
    private async Task<CapaAction> FindOwnActionAsync(Capa capa, Guid actionId, Guid supplierId, CancellationToken ct)
    {
        var action = await _db.CapaActions.FirstOrDefaultAsync(a => a.Id == actionId && a.CapaId == capa.Id, ct)
            ?? throw new NotFoundException("The action was not found.");
        var mine = await SupplierUserIdsAsync(supplierId, ct);
        if (!mine.Contains(action.OwnerId))
        {
            throw new ForbiddenException("Only DAFA can change this action.");
        }
        return action;
    }

    private async Task<List<Guid>> SupplierUserIdsAsync(Guid supplierId, CancellationToken ct) =>
        await _db.Users.AsNoTracking().Where(u => u.IsExternal && u.SupplierId == supplierId).Select(u => u.Id).ToListAsync(ct);

    private void Apply(CapaAction action, Capa capa, SupplierCapaActionInput input, bool isNew)
    {
        var v = new Validator();
        var kind = isNew ? CapaActionKind.Corrective : action.Kind;
        if (!string.IsNullOrWhiteSpace(input.Kind))
        {
            v.Require(Enum.TryParse(input.Kind, true, out kind) && Enum.IsDefined(kind), "kind", "Kind must be Containment, Corrective or Preventive.");
        }
        var description = (input.Description ?? "").Trim();
        v.RequireText(description, "description", "Description", 2000);
        var current = isNew ? (DateOnly?)null : action.DueDate;
        var due = input.DueDate ?? (isNew ? (capa.DueDate < Today ? Today : capa.DueDate) : action.DueDate);
        if (current != due)
        {
            v.Require(due >= Today, "dueDate", "The due date cannot be in the past.");
            v.Require(due <= Today.AddYears(2), "dueDate", "The due date can be at most two years ahead.");
        }
        v.ThrowIfInvalid();
        action.Kind = kind;
        action.Description = description;
        action.DueDate = due;
    }

    private sealed class Names
    {
        public Dictionary<Guid, string> Sites { get; init; } = new();
        public Dictionary<Guid, string> Types { get; init; } = new();
        public Dictionary<Guid, string> DefectTypes { get; init; } = new();
    }

    private async Task<Names> NamesAsync(string lang, CancellationToken ct)
    {
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.LegalEntity, ct);
        var types = (await _db.InspectionTypes.AsNoTracking().ToListAsync(ct)).ToDictionary(t => t.Id, t => ReportTexts.Name(t, lang));
        var defectTypes = (await _db.DefectTypes.AsNoTracking().ToListAsync(ct)).ToDictionary(t => t.Id, t => ReportTexts.Name(t, lang));
        return new Names { Sites = sites, Types = types, DefectTypes = defectTypes };
    }

    private static SupplierDefectDto ToDefect(Defect d, Inspection i, Names names) => new()
    {
        Id = d.Id,
        InspectionId = i.Id,
        InspectionNumber = i.Number,
        OrderNo = i.OrderNo,
        ItemNo = i.ItemNo,
        ItemName = i.ItemName,
        ItemId = d.ItemId,
        DefectTypeName = d.DefectTypeId is Guid tid ? names.DefectTypes.GetValueOrDefault(tid, "") : "",
        Description = d.Description,
        Severity = d.Severity.ToString(),
        Quantity = d.Quantity,
        Disposition = d.Disposition.ToString(),
        CreatedAt = d.CreatedAt
    };

    private async Task<List<SupplierCapaSummaryDto>> ToCapaSummariesAsync(List<Capa> rows, Names names, CancellationToken ct)
    {
        var ids = rows.Select(c => c.Id).ToList();
        var actions = await _db.CapaActions.AsNoTracking().Where(a => ids.Contains(a.CapaId)).Select(a => new { a.CapaId, a.CompletedAt }).ToListAsync(ct);
        var inspectionIds = rows.Where(c => c.InspectionId.HasValue).Select(c => c.InspectionId!.Value).Distinct().ToList();
        var numbers = await _db.Inspections.AsNoTracking().Where(i => inspectionIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Number, ct);
        var today = Today;
        return rows.Select(c => new SupplierCapaSummaryDto
        {
            Id = c.Id,
            Number = c.Number,
            Title = c.Title,
            SiteName = names.Sites.GetValueOrDefault(c.SiteId, ""),
            Status = c.Status.ToString(),
            Severity = c.Severity.ToString(),
            DueDate = c.DueDate,
            Overdue = CapaService.IsOverdue(c, today),
            EscalatedAt = c.SupplierEscalatedAt,
            SupplierReference = c.SupplierReference,
            Answered = !string.IsNullOrWhiteSpace(c.SupplierResponse),
            InspectionNumber = c.InspectionId is Guid iid ? numbers.GetValueOrDefault(iid) : null,
            ActionsTotal = actions.Count(a => a.CapaId == c.Id),
            ActionsOpen = actions.Count(a => a.CapaId == c.Id && a.CompletedAt == null)
        }).ToList();
    }

    private async Task<SupplierCapaDto> ToCapaDtoAsync(Capa c, AccessProfile profile, Guid sid, CancellationToken ct)
    {
        var actions = (await _db.CapaActions.AsNoTracking().Where(a => a.CapaId == c.Id).ToListAsync(ct))
            .OrderBy(a => a.Kind).ThenBy(a => a.CreatedAt).ToList();
        var mine = (await SupplierUserIdsAsync(sid, ct)).ToHashSet();
        var ownerIds = actions.Select(a => a.OwnerId).Append(c.OwnerId).Distinct().ToList();
        var users = await _db.Users.AsNoTracking().Where(u => ownerIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, ct);
        var site = await _db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == c.SiteId, ct);
        Inspection? inspection = null;
        if (c.InspectionId is Guid iid)
        {
            inspection = await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == iid, ct);
        }
        var inspectionShared = inspection is not null && inspection.SupplierId == sid && inspection.SharedWithSupplierAt is not null;
        string? defectDescription = null;
        if (c.DefectId is Guid did)
        {
            defectDescription = await _db.Defects.AsNoTracking().Where(d => d.Id == did && (d.SupplierId == null || d.SupplierId == sid)).Select(d => d.Description).FirstOrDefaultAsync(ct);
        }
        var today = Today;
        var owner = users.GetValueOrDefault(c.OwnerId);
        var canAnswer = CanAnswer(c);
        return new SupplierCapaDto
        {
            Id = c.Id,
            Number = c.Number,
            Title = c.Title,
            Problem = c.Problem,
            RootCause = c.RootCause,
            SiteName = site?.LegalEntity ?? "",
            Status = c.Status.ToString(),
            Severity = c.Severity.ToString(),
            DueDate = c.DueDate,
            Overdue = CapaService.IsOverdue(c, today),
            ContactName = owner?.Name ?? "",
            ContactEmail = owner?.Email ?? "",
            InspectionId = inspectionShared ? inspection!.Id : null,
            InspectionNumber = inspection?.Number,
            DefectDescription = defectDescription,
            EscalatedAt = c.SupplierEscalatedAt,
            SupplierReference = c.SupplierReference,
            SupplierResponse = c.SupplierResponse,
            SupplierRespondedAt = c.SupplierRespondedAt,
            ClosedAt = c.ClosedAt,
            Version = c.Version,
            Actions = actions.Select(a => new SupplierCapaActionDto
            {
                Id = a.Id,
                Kind = a.Kind.ToString(),
                Description = a.Description,
                // Names of DAFA staff stay internal; DAFA's actions show as "DAFA" (the contact is the owner above).
                OwnerName = mine.Contains(a.OwnerId) && users.TryGetValue(a.OwnerId, out var u) ? u.Name : "",
                DueDate = a.DueDate,
                Done = a.CompletedAt != null,
                Overdue = a.CompletedAt == null && c.Status != CapaStatus.Closed && a.DueDate < today,
                CompletedAt = a.CompletedAt,
                CompletionNote = a.CompletionNote,
                Mine = mine.Contains(a.OwnerId)
            }).ToList(),
            Can = new SupplierCapaPermissionsDto { CanRespond = canAnswer, CanEditActions = canAnswer }
        };
    }

    private static string Iso(DateOnly date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Short(string text) => text.Length <= 80 ? text : text[..77] + "...";
}
