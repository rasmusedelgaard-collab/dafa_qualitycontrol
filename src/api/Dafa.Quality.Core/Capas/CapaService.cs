using System.Globalization;
using System.Text;
using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Capas;

/// <summary>
/// Corrective and preventive actions (brief §4, R2). QC managers (and admins) of a site raise CAPAs
/// from a defect, from an inspection or on their own and give them an internal responsible (owner)
/// and a due date. The owner works out the root cause and the actions (containment, corrective,
/// preventive; each with its own owner and due date), then sends the CAPA to verification; a QC
/// manager of the site closes it as effective or sends it back. Everyone internal who can see the
/// site can read its CAPAs. Every change is written to the audit log.
/// </summary>
public sealed class CapaService
{
    public const string EscalationSettingKey = "capa.supplierEscalation";

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly CapaNotifier _notifier;
    private readonly IClock _clock;
    private readonly SupplierNotifier _supplierNotifier;

    public CapaService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, CapaNotifier notifier, IClock clock, SupplierNotifier supplierNotifier)
    {
        _supplierNotifier = supplierNotifier;
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _notifier = notifier;
        _clock = clock;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    // ----- Queries -----

    public async Task<Paged<CapaListItemDto>> ListAsync(CapaQuery query, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var q = Filter(query, profile);
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await Ordered(q).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        return new Paged<CapaListItemDto>
        {
            Page = page,
            PageSize = size,
            Total = total,
            Items = await ToListItemsAsync(rows, ct)
        };
    }

    /// <summary>Open ones first by due date, then closed ones, newest first.</summary>
    private static IQueryable<Capa> Ordered(IQueryable<Capa> q) =>
        q.OrderBy(c => c.Status == CapaStatus.Closed ? 1 : 0).ThenBy(c => c.DueDate).ThenByDescending(c => c.CreatedAt);

    private IQueryable<Capa> Filter(CapaQuery query, AccessProfile profile)
    {
        var q = _db.Capas.AsNoTracking();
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
            .Select(s => Enum.TryParse<CapaStatus>(s, true, out var st) ? (CapaStatus?)st : null).Where(s => s.HasValue).Select(s => s!.Value).ToList();
        if (statuses.Count > 0)
        {
            q = q.Where(c => statuses.Contains(c.Status));
        }
        if (query.OwnerId is Guid ownerId)
        {
            q = q.Where(c => c.OwnerId == ownerId);
        }
        if (query.Mine)
        {
            var me = profile.UserId;
            q = q.Where(c => c.OwnerId == me || _db.CapaActions.Any(a => a.CapaId == c.Id && a.OwnerId == me && a.CompletedAt == null));
        }
        if (query.Overdue)
        {
            var today = Today;
            q = q.Where(c => c.Status != CapaStatus.Closed && c.DueDate < today);
        }
        if (Enum.TryParse<Severity>(query.Severity ?? "", true, out var severity))
        {
            q = q.Where(c => c.Severity == severity);
        }
        if (query.SupplierId is Guid supplierId)
        {
            q = q.Where(c => c.SupplierId == supplierId);
        }
        if (query.InspectionId is Guid inspectionId)
        {
            q = q.Where(c => c.InspectionId == inspectionId);
        }
        if (query.DefectId is Guid defectId)
        {
            q = q.Where(c => c.DefectId == defectId);
        }
        if (query.From is DateOnly from)
        {
            var start = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            q = q.Where(c => c.CreatedAt >= start);
        }
        if (query.To is DateOnly to)
        {
            var end = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            q = q.Where(c => c.CreatedAt < end);
        }
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            var like = "%" + text + "%";
            q = q.Where(c => EF.Functions.Like(c.Number, like) || EF.Functions.Like(c.Title, like) || EF.Functions.Like(c.Problem, like)
                || (c.InspectionId != null && _db.Inspections.Any(i => i.Id == c.InspectionId && (EF.Functions.Like(i.Number, like) || EF.Functions.Like(i.OrderNo, like) || EF.Functions.Like(i.ItemNo, like)))));
        }
        return q;
    }

    private async Task<List<CapaListItemDto>> ToListItemsAsync(List<Capa> rows, CancellationToken ct)
    {
        var ids = rows.Select(r => r.Id).ToList();
        var actions = await _db.CapaActions.AsNoTracking().Where(a => ids.Contains(a.CapaId)).Select(a => new { a.CapaId, a.CompletedAt }).ToListAsync(ct);
        var counts = actions.GroupBy(a => a.CapaId).ToDictionary(g => g.Key, g => (Total: g.Count(), Open: g.Count(a => a.CompletedAt == null)));
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        var names = await UserNamesAsync(rows.Select(r => (Guid?)r.OwnerId), ct);
        var supplierIds = rows.Where(r => r.SupplierId.HasValue).Select(r => r.SupplierId!.Value).Distinct().ToList();
        var suppliers = await _db.Suppliers.AsNoTracking().Where(s => supplierIds.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var inspectionIds = rows.Where(r => r.InspectionId.HasValue).Select(r => r.InspectionId!.Value).Distinct().ToList();
        var inspections = await _db.Inspections.AsNoTracking().Where(i => inspectionIds.Contains(i.Id)).ToDictionaryAsync(i => i.Id, i => i.Number, ct);
        var today = Today;
        return rows.Select(c =>
        {
            var n = counts.GetValueOrDefault(c.Id);
            return new CapaListItemDto
            {
                Id = c.Id,
                Number = c.Number,
                Title = c.Title,
                SiteId = c.SiteId,
                SiteCode = sites.GetValueOrDefault(c.SiteId, ""),
                Status = c.Status.ToString(),
                Severity = c.Severity.ToString(),
                OwnerId = c.OwnerId,
                OwnerName = names.GetValueOrDefault(c.OwnerId, ""),
                DueDate = c.DueDate,
                Overdue = IsOverdue(c, today),
                InspectionId = c.InspectionId,
                InspectionNumber = c.InspectionId is Guid iid ? inspections.GetValueOrDefault(iid) : null,
                DefectId = c.DefectId,
                SupplierId = c.SupplierId,
                SupplierName = c.SupplierId is Guid sid ? suppliers.GetValueOrDefault(sid) : null,
                SupplierEscalated = c.SupplierEscalated,
                ActionsTotal = n.Total,
                ActionsOpen = n.Open,
                CreatedAt = c.CreatedAt,
                ClosedAt = c.ClosedAt
            };
        }).ToList();
    }

    /// <summary>The CAPA list as CSV (same conventions as the inspection register).</summary>
    public async Task<byte[]> ExportCsvAsync(CapaQuery query, CancellationToken ct)
    {
        const int max = 10_000;
        var profile = await InternalAsync(ct);
        var rows = await Ordered(Filter(query, profile)).Take(max).ToListAsync(ct);
        var items = await ToListItemsAsync(rows, ct);
        var byId = rows.ToDictionary(r => r.Id);
        var sb = new StringBuilder();
        static string Cell(string? v)
        {
            v ??= "";
            if (v.Length > 0 && "=+-@\t\r".Contains(v[0]))
            {
                v = "'" + v;
            }
            return v.IndexOfAny(new[] { ';', '"', '\n', '\r' }) >= 0 ? "\"" + v.Replace("\"", "\"\"") + "\"" : v;
        }
        static string Time(DateTime? t) => t?.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) ?? "";
        sb.AppendLine(string.Join(';', new[] { "Number", "Site", "Title", "Status", "Severity", "Responsible", "Due date", "Overdue", "Inspection", "Supplier", "Escalated to supplier", "Actions", "Open actions", "Root cause", "Created (UTC)", "Closed (UTC)" }));
        foreach (var i in items)
        {
            var c = byId[i.Id];
            sb.AppendLine(string.Join(';', new[]
            {
                Cell(i.Number), Cell(i.SiteCode), Cell(i.Title), i.Status, i.Severity, Cell(i.OwnerName),
                i.DueDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), i.Overdue ? "Yes" : "No",
                Cell(i.InspectionNumber), Cell(i.SupplierName), i.SupplierEscalated ? "Yes" : "No",
                i.ActionsTotal.ToString(CultureInfo.InvariantCulture), i.ActionsOpen.ToString(CultureInfo.InvariantCulture),
                Cell(c.RootCause), Time(c.CreatedAt), Time(c.ClosedAt)
            }));
        }
        var bom = Encoding.UTF8.GetPreamble();
        return bom.Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray();
    }

    public async Task<CapaDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    // ----- Create, update, delete -----

    public async Task<CapaDto> CreateAsync(CreateCapaInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(profile.Has(AppRole.QcManager) || profile.IsAdmin, "Only QC managers can raise a CAPA.");
        var v = new Validator();
        var now = _clock.UtcNow;
        var capa = new Capa { Id = Guid.NewGuid(), CreatedAt = now, CreatedById = profile.UserId, UpdatedAt = now, Status = CapaStatus.Open };
        string? defaultTitle = null;
        string? defaultProblem = null;
        var severity = Severity.Major;
        Inspection? inspection = null;

        if (input.DefectId is Guid defectId)
        {
            var defect = await _db.Defects.AsNoTracking().FirstOrDefaultAsync(d => d.Id == defectId, ct);
            if (defect is null || !profile.CanSeeSite(defect.SiteId))
            {
                throw new NotFoundException("The defect was not found.");
            }
            // One open CAPA per defect; a closed one does not stop a new CAPA (a recurrence).
            var open = await _db.Capas.AsNoTracking().Where(c => c.DefectId == defect.Id && c.Status != CapaStatus.Closed).Select(c => c.Number).FirstOrDefaultAsync(ct);
            if (open is not null)
            {
                throw new ConflictException($"This defect already has an open CAPA ({open}).", ProblemTypes.CapaExists);
            }
            inspection = await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == defect.InspectionId, ct);
            capa.SiteId = defect.SiteId;
            capa.DefectId = defect.Id;
            capa.InspectionId = defect.InspectionId;
            capa.SupplierId = defect.SupplierId;
            severity = defect.Severity;
            defaultTitle = Cut(defect.Description, 200);
            var place = inspection is null ? "" : $"{inspection.Number}: {Join(" · ", inspection.OrderNo, inspection.ItemNo, inspection.ItemName)}. ";
            defaultProblem = Cut($"{place}{defect.Description} ({defect.Quantity.ToString("0.##", CultureInfo.InvariantCulture)} pcs, {defect.Severity}, {defect.Disposition}).", 4000);
        }
        else if (input.InspectionId is Guid inspectionId)
        {
            inspection = await _db.Inspections.AsNoTracking().FirstOrDefaultAsync(i => i.Id == inspectionId, ct);
            if (inspection is null || !profile.CanSeeSite(inspection.SiteId))
            {
                throw new NotFoundException("The inspection was not found.");
            }
            capa.SiteId = inspection.SiteId;
            capa.InspectionId = inspection.Id;
            capa.SupplierId = inspection.SupplierId;
            defaultProblem = Cut($"{inspection.Number}: {Join(" · ", inspection.OrderNo, inspection.ItemNo, inspection.ItemName)}.", 4000);
        }
        else
        {
            v.Require(input.SiteId is not null, "siteId", "Choose the site.");
            v.ThrowIfInvalid();
            Guard.Require(profile.CanSeeSite(input.SiteId!.Value), "You do not have access to this site.");
            v.Require(await _db.Sites.AnyAsync(s => s.Id == input.SiteId && s.IsActive, ct), "siteId", "Choose the site.");
            capa.SiteId = input.SiteId!.Value;
        }
        Guard.Require(profile.CanSeeSite(capa.SiteId), "You do not have access to this site.");

        var title = string.IsNullOrWhiteSpace(input.Title) ? defaultTitle : input.Title.Trim();
        var problem = string.IsNullOrWhiteSpace(input.Problem) ? defaultProblem : input.Problem.Trim();
        v.RequireText(title, "title", "Title", 200);
        v.RequireText(problem, "problem", "Problem description", 4000);
        if (!string.IsNullOrWhiteSpace(input.Severity))
        {
            v.Require(Enum.TryParse(input.Severity, true, out severity), "severity", "Severity must be Critical, Major or Minor.");
        }
        var ownerId = input.OwnerId ?? profile.UserId;
        v.Require(await CanOwnAsync(ownerId, capa.SiteId, ct), "ownerId", "Choose a responsible person who works at the site.");
        var due = input.DueDate ?? Today.AddDays(30);
        CheckDueDate(v, "dueDate", due, null);
        if (input.SupplierId is Guid supplierId)
        {
            v.Require(await _db.Suppliers.AnyAsync(s => s.Id == supplierId, ct), "supplierId", "The supplier was not found.");
            capa.SupplierId = supplierId;
        }
        v.ThrowIfInvalid();

        capa.Title = title!;
        capa.Problem = problem!;
        capa.Severity = severity;
        capa.OwnerId = ownerId;
        capa.DueDate = due;

        for (var attempt = 1; ; attempt++)
        {
            capa.Number = await NextNumberAsync(ct);
            _db.Capas.Add(capa);
            var origin = inspection is null ? "" : capa.DefectId is null ? $" from inspection {inspection.Number}" : $" from a defect on {inspection.Number}";
            _audit.Record("Capa", capa.Id, "Created", $"CAPA {capa.Number} raised{origin}: {Short(capa.Title)}. Responsible {await NameAsync(capa.OwnerId, ct)}, due {Iso(capa.DueDate)}.");
            if (inspection is not null)
            {
                _audit.Record("Inspection", inspection.Id, "CAPA raised", $"CAPA {capa.Number} raised: {Short(capa.Title)}.");
            }
            await _notifier.AssignedAsync(capa, profile.UserId, profile.Name, ct);
            try
            {
                await _db.SaveChangesAsync(ct);
                break;
            }
            catch (DbUpdateException) when (attempt < 3)
            {
                // Two CAPAs took the same number at once: take the next one.
                _db.DiscardChanges();
            }
        }
        return await ToDtoAsync(capa, profile, ct);
    }

    private async Task<string> NextNumberAsync(CancellationToken ct)
    {
        var year = _clock.UtcNow.Year;
        var key = "CAPA-" + year;
        var seq = await _db.Sequences.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (seq is null)
        {
            seq = new NumberSequence { Id = Guid.NewGuid(), Key = key, Last = 0 };
            _db.Sequences.Add(seq);
        }
        seq.Last++;
        return $"CAPA-{year}-{seq.Last:D5}";
    }

    public async Task<CapaDto> UpdateAsync(Guid id, UpdateCapaInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEdit(capa, profile), "This CAPA cannot be changed now.");
        CheckVersion(capa, input.Version);
        var v = new Validator();
        var title = (input.Title ?? "").Trim();
        var problem = (input.Problem ?? "").Trim();
        var rootCause = string.IsNullOrWhiteSpace(input.RootCause) ? null : input.RootCause.Trim();
        v.RequireText(title, "title", "Title", 200);
        v.RequireText(problem, "problem", "Problem description", 4000);
        v.Require((rootCause ?? "").Length <= 4000, "rootCause", "Root cause can be at most 4000 characters.");
        var severity = capa.Severity;
        if (!string.IsNullOrWhiteSpace(input.Severity))
        {
            v.Require(Enum.TryParse(input.Severity, true, out severity), "severity", "Severity must be Critical, Major or Minor.");
        }
        var ownerId = input.OwnerId ?? capa.OwnerId;
        var due = input.DueDate ?? capa.DueDate;
        var assigning = ownerId != capa.OwnerId || due != capa.DueDate;
        if (assigning)
        {
            Guard.Require(CanAssign(capa, profile), "Only a QC manager of the site can change the responsible person or the due date.");
        }
        if (ownerId != capa.OwnerId)
        {
            v.Require(await CanOwnAsync(ownerId, capa.SiteId, ct), "ownerId", "Choose a responsible person who works at the site.");
        }
        if (due != capa.DueDate)
        {
            CheckDueDate(v, "dueDate", due, capa.DueDate);
        }
        if (input.SupplierId is Guid supplierId && supplierId != capa.SupplierId)
        {
            v.Require(await _db.Suppliers.AnyAsync(s => s.Id == supplierId, ct), "supplierId", "The supplier was not found.");
        }
        var supplier = input.SupplierId;
        v.Require(!input.SupplierEscalated || supplier is not null, "supplierEscalated", "Choose the supplier before escalating to them.");
        var reference = string.IsNullOrWhiteSpace(input.SupplierReference) ? null : input.SupplierReference.Trim();
        v.Require((reference ?? "").Length <= 100, "supplierReference", "Supplier reference can be at most 100 characters.");
        v.ThrowIfInvalid();

        var changed = new List<string>();
        void Note(bool differs, string what)
        {
            if (differs)
            {
                changed.Add(what);
            }
        }
        Note(title != capa.Title, "title");
        Note(problem != capa.Problem, "problem");
        Note(rootCause != capa.RootCause, "root cause");
        Note(severity != capa.Severity, $"severity {capa.Severity} → {severity}");
        Note(supplier != capa.SupplierId, "supplier");
        Note(reference != capa.SupplierReference, "supplier reference");
        Note(due != capa.DueDate, $"due date {Iso(capa.DueDate)} → {Iso(due)}");
        // Escalated now, or still escalated but to another supplier: the escalation starts anew.
        var escalatedNow = input.SupplierEscalated && (!capa.SupplierEscalated || supplier != capa.SupplierId);
        var unescalated = !input.SupplierEscalated && capa.SupplierEscalated;
        var oldOwner = capa.OwnerId;

        capa.Title = title;
        capa.Problem = problem;
        capa.RootCause = rootCause;
        capa.Severity = severity;
        capa.SupplierId = supplier;
        capa.SupplierReference = reference;
        capa.SupplierEscalated = input.SupplierEscalated;
        capa.SupplierEscalatedAt = input.SupplierEscalated ? (escalatedNow ? _clock.UtcNow : capa.SupplierEscalatedAt ?? _clock.UtcNow) : null;
        capa.DueDate = due;
        capa.OwnerId = ownerId;
        Touch(capa);

        if (changed.Count > 0)
        {
            _audit.Record("Capa", capa.Id, "Changed", $"CAPA {capa.Number}: {string.Join(", ", changed)} changed.");
        }
        if (escalatedNow)
        {
            var supplierName = await _db.Suppliers.AsNoTracking().Where(s => s.Id == supplier).Select(s => s.Name).FirstOrDefaultAsync(ct);
            _audit.Record("Capa", capa.Id, "Escalated to supplier", $"CAPA {capa.Number} escalated to the supplier {supplierName}{(reference is null ? "" : $" (their reference {reference})")}.");
            // R3: the supplier's users can now see the CAPA and answer it.
            await _supplierNotifier.CapaEscalatedAsync(capa, profile.UserId, ct);
        }
        if (unescalated)
        {
            _audit.Record("Capa", capa.Id, "Escalation withdrawn", $"CAPA {capa.Number} is no longer marked as escalated to the supplier.");
        }
        if (ownerId != oldOwner)
        {
            _audit.Record("Capa", capa.Id, "Assigned", $"CAPA {capa.Number}: responsible changed from {await NameAsync(oldOwner, ct)} to {await NameAsync(ownerId, ct)}.");
            await _notifier.AssignedAsync(capa, profile.UserId, profile.Name, ct);
        }
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    /// <summary>Only an open CAPA without completed actions (raised by mistake) can be deleted; the audit keeps a stub.</summary>
    public async Task DeleteAsync(Guid id, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        var actions = await _db.CapaActions.Where(a => a.CapaId == id).ToListAsync(ct);
        Guard.Require(CanDelete(capa, profile, actions), "Only an open CAPA without completed actions can be deleted.");
        _db.CapaActions.RemoveRange(actions);
        _db.CapaDisciplines.RemoveRange(await _db.CapaDisciplines.Where(d => d.CapaId == id).ToListAsync(ct));
        _db.Capas.Remove(capa);
        _audit.Record("Capa", capa.Id, "Deleted", $"CAPA {capa.Number} deleted: {Short(capa.Title)}.");
        await _db.SaveChangesAsync(ct);
    }

    // ----- Status workflow -----

    public async Task<CapaDto> StartAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanStart(capa, profile), "This CAPA cannot be started now.");
        CheckVersion(capa, input.Version);
        capa.Status = CapaStatus.InProgress;
        capa.StartedAt ??= _clock.UtcNow;
        Touch(capa);
        _audit.Record("Capa", capa.Id, "Started", $"CAPA {capa.Number} in progress.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    /// <summary>To verification: needs the root cause, a corrective or preventive action, and every action done.</summary>
    public async Task<CapaDto> SubmitAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanSubmit(capa, profile), "This CAPA cannot be sent to verification now.");
        CheckVersion(capa, input.Version);
        var actions = await _db.CapaActions.AsNoTracking().Where(a => a.CapaId == id).ToListAsync(ct);
        var v = new Validator();
        v.Require(!string.IsNullOrWhiteSpace(capa.RootCause), "rootCause", "Describe the root cause first.");
        v.Require(actions.Any(a => a.Kind != CapaActionKind.Containment), "actions", "Add at least one corrective or preventive action.");
        var open = actions.Count(a => a.CompletedAt == null);
        v.Require(open == 0, "actions", open == 1 ? "One action is not done yet." : $"{open} actions are not done yet.");
        v.Require((input.Comment ?? "").Length <= 2000, "comment", "Comment can be at most 2000 characters.");
        if (capa.EightD)
        {
            // Release 4 (P07): D1–D7 of the 8D report are done before verification.
            var notDone = EightDService.NotDone(await _db.CapaDisciplines.AsNoTracking().Where(d => d.CapaId == id).ToListAsync(ct), 7);
            v.Require(notDone.Count == 0, "eightD", $"Finish the 8D report first: {EightDService.StepList(notDone)} not done.");
        }
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        capa.Status = CapaStatus.Verification;
        capa.StartedAt ??= now;
        capa.SubmittedAt = now;
        capa.VerificationNote = string.IsNullOrWhiteSpace(input.Comment) ? null : input.Comment.Trim();
        Touch(capa);
        _audit.Record("Capa", capa.Id, "Sent to verification", $"CAPA {capa.Number} sent to verification{(capa.VerificationNote is null ? "." : ": " + capa.VerificationNote)}");
        await _notifier.SubmittedAsync(capa, profile.UserId, profile.Name, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    /// <summary>The QC manager confirms the actions are effective and closes the CAPA.</summary>
    public async Task<CapaDto> CloseAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanVerify(capa, profile), "Only a QC manager of the site can close this CAPA.");
        CheckVersion(capa, input.Version);
        var v = new Validator();
        v.RequireText(input.Comment, "comment", "Verification of effectiveness", 2000);
        if (capa.EightD)
        {
            // Release 4 (P07): D8 (recognise the team) closes the 8D report.
            var notDone = EightDService.NotDone(await _db.CapaDisciplines.AsNoTracking().Where(d => d.CapaId == id).ToListAsync(ct), 8);
            v.Require(notDone.Count == 0, "eightD", $"Finish the 8D report first: {EightDService.StepList(notDone)} not done.");
        }
        v.ThrowIfInvalid();
        var now = _clock.UtcNow;
        capa.Status = CapaStatus.Closed;
        capa.ClosureComment = input.Comment!.Trim();
        capa.ClosedAt = now;
        capa.ClosedById = profile.UserId;
        Touch(capa);
        _audit.Record("Capa", capa.Id, "Closed", $"CAPA {capa.Number} verified as effective and closed: {capa.ClosureComment}");
        await _notifier.ClosedAsync(capa, profile.UserId, profile.Name, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    /// <summary>The QC manager does not accept the verification: back to in progress with a comment.</summary>
    public async Task<CapaDto> ReturnAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanVerify(capa, profile), "Only a QC manager of the site can send this CAPA back.");
        CheckVersion(capa, input.Version);
        var v = new Validator();
        v.RequireText(input.Comment, "comment", "Comment", 2000);
        v.ThrowIfInvalid();
        capa.Status = CapaStatus.InProgress;
        capa.ReturnComment = input.Comment!.Trim();
        Touch(capa);
        _audit.Record("Capa", capa.Id, "Returned", $"CAPA {capa.Number} sent back from verification: {capa.ReturnComment}");
        await _notifier.ReturnedAsync(capa, profile.UserId, profile.Name, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    // ----- Actions -----

    public async Task<CapaDto> AddActionAsync(Guid id, CapaActionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEditActions(capa, profile), "The actions of this CAPA cannot be changed now.");
        if (await _db.CapaActions.CountAsync(a => a.CapaId == id, ct) >= 50)
        {
            throw new InputValidationException("actions", "A CAPA can have at most 50 actions.");
        }
        var action = new CapaAction { Id = Guid.NewGuid(), CapaId = id, CreatedAt = _clock.UtcNow, CreatedById = profile.UserId };
        await ApplyActionAsync(action, capa, input, isNew: true, ct);
        _db.CapaActions.Add(action);
        Touch(capa);
        _audit.Record("Capa", capa.Id, "Action added", $"CAPA {capa.Number}: {action.Kind} action \"{Short(action.Description)}\" for {await NameAsync(action.OwnerId, ct)}, due {Iso(action.DueDate)}.");
        await _notifier.ActionAssignedAsync(capa, action, profile.UserId, profile.Name, ct);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    public async Task<CapaDto> UpdateActionAsync(Guid id, Guid actionId, CapaActionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEditActions(capa, profile), "The actions of this CAPA cannot be changed now.");
        var action = await _db.CapaActions.FirstOrDefaultAsync(a => a.Id == actionId && a.CapaId == id, ct) ?? throw new NotFoundException("The action was not found.");
        var before = $"{action.Kind}, {Short(action.Description)}, {await NameAsync(action.OwnerId, ct)}, due {Iso(action.DueDate)}";
        var oldOwner = action.OwnerId;
        await ApplyActionAsync(action, capa, input, isNew: false, ct);
        var after = $"{action.Kind}, {Short(action.Description)}, {await NameAsync(action.OwnerId, ct)}, due {Iso(action.DueDate)}";
        Touch(capa);
        if (before != after)
        {
            _audit.Record("Capa", capa.Id, "Action changed", $"CAPA {capa.Number}: action {before} → {after}.");
        }
        if (action.OwnerId != oldOwner)
        {
            await _notifier.ActionAssignedAsync(capa, action, profile.UserId, profile.Name, ct);
        }
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    /// <summary>Marks an action done (or open again). The action owner can do this too.</summary>
    public async Task<CapaDto> CompleteActionAsync(Guid id, Guid actionId, CompleteCapaActionInput input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        var action = await _db.CapaActions.FirstOrDefaultAsync(a => a.Id == actionId && a.CapaId == id, ct) ?? throw new NotFoundException("The action was not found.");
        Guard.Require(CanCompleteAction(capa, action, profile), "This action cannot be changed now.");
        var v = new Validator();
        v.Require((input.Note ?? "").Length <= 2000, "note", "Note can be at most 2000 characters.");
        v.ThrowIfInvalid();
        if (input.Done)
        {
            action.CompletedAt = _clock.UtcNow;
            action.CompletedById = profile.UserId;
            action.CompletionNote = string.IsNullOrWhiteSpace(input.Note) ? null : input.Note.Trim();
            _audit.Record("Capa", capa.Id, "Action done", $"CAPA {capa.Number}: action \"{Short(action.Description)}\" done{(action.CompletionNote is null ? "." : ": " + action.CompletionNote)}");
        }
        else
        {
            action.CompletedAt = null;
            action.CompletedById = null;
            action.CompletionNote = null;
            _audit.Record("Capa", capa.Id, "Action reopened", $"CAPA {capa.Number}: action \"{Short(action.Description)}\" is open again.");
        }
        Touch(capa);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    public async Task<CapaDto> DeleteActionAsync(Guid id, Guid actionId, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        var capa = await FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanEditActions(capa, profile), "The actions of this CAPA cannot be changed now.");
        var action = await _db.CapaActions.FirstOrDefaultAsync(a => a.Id == actionId && a.CapaId == id, ct) ?? throw new NotFoundException("The action was not found.");
        _db.CapaActions.Remove(action);
        Touch(capa);
        _audit.Record("Capa", capa.Id, "Action removed", $"CAPA {capa.Number}: action \"{Short(action.Description)}\" removed.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(capa, profile, ct);
    }

    private async Task ApplyActionAsync(CapaAction action, Capa capa, CapaActionInput input, bool isNew, CancellationToken ct)
    {
        var v = new Validator();
        var kind = CapaActionKind.Corrective;
        if (!string.IsNullOrWhiteSpace(input.Kind))
        {
            v.Require(Enum.TryParse(input.Kind, true, out kind), "kind", "Kind must be Containment, Corrective or Preventive.");
        }
        else if (!isNew)
        {
            kind = action.Kind;
        }
        var description = (input.Description ?? "").Trim();
        v.RequireText(description, "description", "Description", 2000);
        var ownerId = input.OwnerId ?? (isNew ? capa.OwnerId : action.OwnerId);
        if (isNew || ownerId != action.OwnerId)
        {
            v.Require(await CanOwnAsync(ownerId, capa.SiteId, ct), "ownerId", "Choose a person who works at the site.");
        }
        var due = input.DueDate ?? (isNew ? capa.DueDate : action.DueDate);
        if (isNew || due != action.DueDate)
        {
            CheckDueDate(v, "dueDate", due, isNew ? null : action.DueDate);
        }
        v.ThrowIfInvalid();
        action.Kind = kind;
        action.Description = description;
        action.OwnerId = ownerId;
        action.DueDate = due;
    }

    // ----- Supplier escalation process text -----

    public static readonly TextDto DefaultEscalationText = new()
    {
        En = "1. Check that the defect is the supplier's responsibility (purchase order, drawing, agreed specification).\n2. Contact the supplier's quality contact by e-mail with the CAPA number, photos, quantities and the disposition.\n3. Ask for containment within 2 working days and a root cause analysis (8D) within 10 working days.\n4. Write the supplier's reference on the CAPA and mark it as escalated.\n5. Verify the supplier's actions on the next deliveries before closing the CAPA.",
        Da = "1. Kontrollér, at fejlen er leverandørens ansvar (indkøbsordre, tegning, aftalt specifikation).\n2. Kontakt leverandørens kvalitetskontakt pr. e-mail med CAPA-nummer, fotos, antal og disponering.\n3. Bed om umiddelbare handlinger inden for 2 arbejdsdage og en årsagsanalyse (8D) inden for 10 arbejdsdage.\n4. Skriv leverandørens reference på CAPA'en, og markér den som eskaleret.\n5. Verificér leverandørens handlinger på de næste leverancer, før CAPA'en lukkes.",
        Pl = "1. Sprawdź, czy wada leży po stronie dostawcy (zamówienie, rysunek, uzgodniona specyfikacja).\n2. Skontaktuj się e-mailem z osobą ds. jakości u dostawcy, podając numer CAPA, zdjęcia, ilości i decyzję.\n3. Poproś o działania natychmiastowe w ciągu 2 dni roboczych i analizę przyczyn (8D) w ciągu 10 dni roboczych.\n4. Wpisz numer referencyjny dostawcy w sprawie CAPA i oznacz ją jako eskalowaną.\n5. Przed zamknięciem sprawy CAPA sprawdź skuteczność działań dostawcy na kolejnych dostawach.",
        It = "1. Verifica che il difetto sia responsabilità del fornitore (ordine d'acquisto, disegno, specifica concordata).\n2. Contatta via e-mail il referente qualità del fornitore indicando il numero CAPA, foto, quantità e la decisione.\n3. Chiedi un contenimento entro 2 giorni lavorativi e un'analisi delle cause (8D) entro 10 giorni lavorativi.\n4. Riporta il riferimento del fornitore nella CAPA e segnala che è stata inoltrata al fornitore.\n5. Verifica le azioni del fornitore sulle consegne successive prima di chiudere la CAPA."
    };

    public async Task<SupplierEscalationTextDto> GetEscalationTextAsync(CancellationToken ct)
    {
        await InternalAsync(ct);
        return new SupplierEscalationTextDto { Text = await ReadEscalationTextAsync(ct) };
    }

    public async Task<SupplierEscalationTextDto> SaveEscalationTextAsync(TextDto input, CancellationToken ct)
    {
        var profile = await InternalAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can do this.");
        var v = new Validator();
        v.RequireText(input.En, "en", "The English text", 8000);
        foreach (var (field, value) in new[] { ("da", input.Da), ("pl", input.Pl), ("it", input.It) })
        {
            v.Require((value ?? "").Length <= 8000, field, "The text can be at most 8000 characters.");
        }
        v.ThrowIfInvalid();
        var text = new TextDto
        {
            En = input.En.Trim(),
            Da = string.IsNullOrWhiteSpace(input.Da) ? null : input.Da.Trim(),
            Pl = string.IsNullOrWhiteSpace(input.Pl) ? null : input.Pl.Trim(),
            It = string.IsNullOrWhiteSpace(input.It) ? null : input.It.Trim()
        };
        var row = await _db.Settings.FirstOrDefaultAsync(s => s.Key == EscalationSettingKey, ct);
        if (row is null)
        {
            row = new AppSetting { Id = Guid.NewGuid(), Key = EscalationSettingKey };
            _db.Settings.Add(row);
        }
        row.Value = JsonSerializer.Serialize(text);
        _audit.Record("Settings", null, "Supplier escalation text changed", "The supplier escalation process text for CAPAs was changed.");
        await _db.SaveChangesAsync(ct);
        return new SupplierEscalationTextDto { Text = text };
    }

    private async Task<TextDto> ReadEscalationTextAsync(CancellationToken ct)
    {
        var value = await _db.Settings.AsNoTracking().Where(s => s.Key == EscalationSettingKey).Select(s => s.Value).FirstOrDefaultAsync(ct);
        if (!string.IsNullOrWhiteSpace(value))
        {
            try
            {
                var text = JsonSerializer.Deserialize<TextDto>(value);
                if (text is not null && !string.IsNullOrWhiteSpace(text.En))
                {
                    return text;
                }
            }
            catch (JsonException)
            {
                // A damaged value falls back to the built-in text.
            }
        }
        return DefaultEscalationText;
    }

    // ----- Rules -----

    public static bool IsManager(Capa c, AccessProfile p) => p.CanSeeSite(c.SiteId) && (p.Has(AppRole.QcManager) || p.IsAdmin);

    private static bool IsOwner(Capa c, AccessProfile p) => c.OwnerId == p.UserId;

    public static bool CanEdit(Capa c, AccessProfile p) =>
        c.Status != CapaStatus.Closed && (IsManager(c, p) || (IsOwner(c, p) && c.Status != CapaStatus.Verification));

    public static bool CanAssign(Capa c, AccessProfile p) => c.Status != CapaStatus.Closed && IsManager(c, p);

    public static bool CanEditActions(Capa c, AccessProfile p) =>
        c.Status is CapaStatus.Open or CapaStatus.InProgress && (IsManager(c, p) || IsOwner(c, p));

    public static bool CanCompleteAction(Capa c, CapaAction a, AccessProfile p) =>
        c.Status is CapaStatus.Open or CapaStatus.InProgress && p.CanSeeSite(c.SiteId) && (IsManager(c, p) || IsOwner(c, p) || a.OwnerId == p.UserId);

    public static bool CanStart(Capa c, AccessProfile p) => c.Status == CapaStatus.Open && (IsManager(c, p) || IsOwner(c, p));

    public static bool CanSubmit(Capa c, AccessProfile p) => c.Status is CapaStatus.Open or CapaStatus.InProgress && (IsManager(c, p) || IsOwner(c, p));

    public static bool CanVerify(Capa c, AccessProfile p) => c.Status == CapaStatus.Verification && IsManager(c, p);

    private static bool CanDelete(Capa c, AccessProfile p, IEnumerable<CapaAction> actions) =>
        c.Status == CapaStatus.Open && IsManager(c, p) && actions.All(a => a.CompletedAt == null);

    public static bool IsOverdue(Capa c, DateOnly today) => c.Status != CapaStatus.Closed && c.DueDate < today;

    /// <summary>An active internal user who works at the site (or sees all sites).</summary>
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

    /// <summary>A new due date is today or later and at most two years ahead; an unchanged one is always fine.</summary>
    private void CheckDueDate(Validator v, string field, DateOnly due, DateOnly? current)
    {
        if (current == due)
        {
            return;
        }
        v.Require(due >= Today, field, "The due date cannot be in the past.");
        v.Require(due <= Today.AddYears(2), field, "The due date can be at most two years ahead.");
    }

    /// <summary>Changes the concurrency token, also when only an action of the CAPA changed.</summary>
    private void Touch(Capa capa)
    {
        capa.UpdatedAt = _clock.UtcNow;
        capa.Version = Guid.NewGuid();
    }

    public static void CheckVersion(Capa capa, Guid version)
    {
        if (version != capa.Version)
        {
            throw new ConflictException("Someone else changed this CAPA. Reload to see the latest version.", ProblemTypes.Stale);
        }
    }

    public async Task<Capa> FindVisibleAsync(Guid id, AccessProfile profile, CancellationToken ct, bool track = false)
    {
        var query = track ? _db.Capas : _db.Capas.AsNoTracking();
        var capa = await query.FirstOrDefaultAsync(c => c.Id == id, ct);
        if (capa is null || !profile.CanSeeSite(capa.SiteId))
        {
            throw new NotFoundException("The CAPA was not found.");
        }
        return capa;
    }

    /// <summary>CAPAs are internal until suppliers get access (R3).</summary>
    public async Task<AccessProfile> InternalAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "CAPAs are internal.");
        return profile;
    }

    private async Task<Dictionary<Guid, string>> UserNamesAsync(IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var list = ids.Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToList();
        return list.Count == 0
            ? new Dictionary<Guid, string>()
            : await _db.Users.AsNoTracking().Where(u => list.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
    }

    private async Task<string> NameAsync(Guid id, CancellationToken ct) =>
        await _db.Users.AsNoTracking().Where(u => u.Id == id).Select(u => u.Name).FirstOrDefaultAsync(ct) ?? "?";

    public async Task<CapaDto> ToDtoAsync(Capa c, AccessProfile profile, CancellationToken ct)
    {
        var actions = (await _db.CapaActions.AsNoTracking().Where(a => a.CapaId == c.Id).ToListAsync(ct))
            .OrderBy(a => a.Kind).ThenBy(a => a.CreatedAt).ToList();
        var disciplines = c.EightD
            ? await _db.CapaDisciplines.AsNoTracking().Where(d => d.CapaId == c.Id).OrderBy(d => d.Step).ToListAsync(ct)
            : new List<CapaDiscipline>();
        var site = await _db.Sites.AsNoTracking().FirstAsync(s => s.Id == c.SiteId, ct);
        var names = await UserNamesAsync(actions.Select(a => (Guid?)a.OwnerId).Concat(actions.Select(a => a.CompletedById))
            .Append(c.OwnerId).Append(c.CreatedById).Append(c.ClosedById)
            .Concat(disciplines.Select(d => d.OwnerId)).Concat(disciplines.Select(d => d.CompletedById))
            .Concat(disciplines.SelectMany(d => EightDService.Ids(d.TeamUserIds)).Select(x => (Guid?)x)), ct);
        var supplierName = c.SupplierId is Guid sid ? await _db.Suppliers.AsNoTracking().Where(s => s.Id == sid).Select(s => s.Name).FirstOrDefaultAsync(ct) : null;
        var inspectionNumber = c.InspectionId is Guid iid ? await _db.Inspections.AsNoTracking().Where(i => i.Id == iid).Select(i => i.Number).FirstOrDefaultAsync(ct) : null;
        var defectDescription = c.DefectId is Guid did ? await _db.Defects.AsNoTracking().Where(d => d.Id == did).Select(d => d.Description).FirstOrDefaultAsync(ct) : null;
        var history = await _db.AuditEvents.AsNoTracking().Where(a => a.EntityType == "Capa" && a.EntityId == c.Id)
            .OrderByDescending(a => a.At).Take(200).ToListAsync(ct);
        var today = Today;
        var actionRows = actions.Select(a => new CapaActionDto
        {
            Id = a.Id,
            Kind = a.Kind.ToString(),
            Description = a.Description,
            OwnerId = a.OwnerId,
            OwnerName = names.GetValueOrDefault(a.OwnerId, ""),
            DueDate = a.DueDate,
            Done = a.CompletedAt != null,
            Overdue = a.CompletedAt == null && c.Status != CapaStatus.Closed && a.DueDate < today,
            CompletedAt = a.CompletedAt,
            CompletedByName = a.CompletedById is Guid cb ? names.GetValueOrDefault(cb) : null,
            CompletionNote = a.CompletionNote,
            CreatedAt = a.CreatedAt
        }).ToList();
        return new CapaDto
        {
            Id = c.Id,
            Number = c.Number,
            SiteId = c.SiteId,
            SiteCode = site.Code,
            InspectionId = c.InspectionId,
            InspectionNumber = inspectionNumber,
            DefectId = c.DefectId,
            DefectDescription = defectDescription,
            SupplierId = c.SupplierId,
            SupplierName = supplierName,
            Title = c.Title,
            Problem = c.Problem,
            RootCause = c.RootCause,
            Severity = c.Severity.ToString(),
            OwnerId = c.OwnerId,
            OwnerName = names.GetValueOrDefault(c.OwnerId, ""),
            DueDate = c.DueDate,
            Overdue = IsOverdue(c, today),
            Status = c.Status.ToString(),
            SupplierEscalated = c.SupplierEscalated,
            SupplierEscalatedAt = c.SupplierEscalatedAt,
            SupplierReference = c.SupplierReference,
            SupplierResponse = c.SupplierResponse,
            SupplierRespondedAt = c.SupplierRespondedAt,
            VerificationNote = c.VerificationNote,
            ReturnComment = c.ReturnComment,
            ClosureComment = c.ClosureComment,
            CreatedAt = c.CreatedAt,
            CreatedByName = names.GetValueOrDefault(c.CreatedById, ""),
            StartedAt = c.StartedAt,
            SubmittedAt = c.SubmittedAt,
            ClosedAt = c.ClosedAt,
            ClosedByName = c.ClosedById is Guid closer ? names.GetValueOrDefault(closer) : null,
            UpdatedAt = c.UpdatedAt,
            Version = c.Version,
            Actions = actionRows,
            History = history.Select(h => new CapaHistoryDto { At = h.At, UserName = h.UserName, Action = h.Action, Text = h.Text }).ToList(),
            EightD = c.EightD,
            Disciplines = disciplines.Select(d => new CapaDisciplineDto
            {
                Id = d.Id,
                Step = d.Step,
                OwnerId = d.OwnerId,
                OwnerName = d.OwnerId is Guid o ? names.GetValueOrDefault(o) : null,
                DueDate = d.DueDate,
                Status = d.Status.ToString(),
                Text = d.Text,
                TeamUserIds = EightDService.Ids(d.TeamUserIds),
                TeamNames = EightDService.Ids(d.TeamUserIds).Select(x => names.GetValueOrDefault(x, "")).Where(n => n.Length > 0).ToList(),
                Overdue = d.Status != DisciplineStatus.Done && c.Status != CapaStatus.Closed && d.DueDate is DateOnly due && due < today,
                CompletedAt = d.CompletedAt,
                CompletedByName = d.CompletedById is Guid cb2 ? names.GetValueOrDefault(cb2) : null,
                CanEdit = EightDService.CanEditDiscipline(c, d, profile),
                CanAssign = EightDService.CanAssignDiscipline(c, profile)
            }).ToList(),
            Can = new CapaPermissionsDto
            {
                CanStartEightD = EightDService.CanStart(c, profile),
                CanStopEightD = EightDService.CanStop(c, profile, disciplines),
                CanEdit = CanEdit(c, profile),
                CanAssign = CanAssign(c, profile),
                CanEditActions = CanEditActions(c, profile),
                CanStart = CanStart(c, profile),
                CanSubmit = CanSubmit(c, profile),
                CanVerify = CanVerify(c, profile),
                CanDelete = CanDelete(c, profile, actions)
            }
        };
    }

    private static string Iso(DateOnly date) => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Short(string text) => text.Length <= 80 ? text : text[..77] + "...";

    private static string Cut(string text, int max) => text.Length <= max ? text : text[..max];

    private static string Join(string separator, params string[] values) =>
        string.Join(separator, values.Where(v => !string.IsNullOrWhiteSpace(v)).Select(v => v.Trim()));
}
