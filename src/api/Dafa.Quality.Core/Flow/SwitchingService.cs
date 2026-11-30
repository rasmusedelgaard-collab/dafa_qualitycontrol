using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Flow;

/// <summary>
/// Release 4 (P06): keeps the ISO 2859-1 switching state per supplier, product type and inspection
/// type. An inspection that starts with AQL sampling takes the state's severity (normal, tightened
/// or reduced) and copies it; when the inspection is completed its lot is counted in the state.
/// The rules themselves are in <see cref="AqlSwitching"/>.
/// </summary>
public sealed class SwitchingService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly FlowSettingsService _settings;
    private readonly IClock _clock;

    public SwitchingService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, FlowSettingsService settings, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _settings = settings;
        _clock = clock;
    }

    /// <summary>
    /// The switching state an inspection starting now uses, or null when switching does not apply
    /// (no supplier, no AQL sampling, or switched off for the inspection type). A state is created
    /// (normal inspection) the first time; the caller saves it with the inspection.
    /// </summary>
    public async Task<AqlSwitchState?> StateForAsync(Guid inspectionTypeId, Guid? supplierId, Guid? productTypeId, SamplingSettingsDto sampling, CancellationToken ct)
    {
        if (supplierId is not Guid sid || sampling.Method != "Aql")
        {
            return null;
        }
        var settings = await _settings.SwitchingAsync(ct);
        if (!settings.EnabledTypeIds.Contains(inspectionTypeId))
        {
            return null;
        }
        var state = _db.AqlSwitchStates.Local.FirstOrDefault(s => s.SupplierId == sid && s.ProductTypeId == productTypeId && s.InspectionTypeId == inspectionTypeId)
            ?? await _db.AqlSwitchStates.FirstOrDefaultAsync(s => s.SupplierId == sid && s.ProductTypeId == productTypeId && s.InspectionTypeId == inspectionTypeId, ct);
        if (state is null)
        {
            var now = _clock.UtcNow;
            state = new AqlSwitchState { Id = Guid.NewGuid(), SupplierId = sid, ProductTypeId = productTypeId, InspectionTypeId = inspectionTypeId, Severity = AqlSeverity.Normal, CreatedAt = now, UpdatedAt = now };
            _db.AqlSwitchStates.Add(state);
        }
        return state;
    }

    /// <summary>
    /// Counts a completed original inspection in its switching state (once). Accepted means neither
    /// the computed nor the final result is Fail. The caller saves.
    /// </summary>
    public async Task CountLotAsync(Inspection inspection, CancellationToken ct)
    {
        if (inspection.SwitchStateId is not Guid stateId || inspection.SwitchCounted || inspection.OriginalInspectionId is not null)
        {
            return;
        }
        var state = await _db.AqlSwitchStates.FirstOrDefaultAsync(s => s.Id == stateId, ct);
        if (state is null)
        {
            return;
        }
        var settings = await _settings.SwitchingAsync(ct);
        var plan = InspectionService.Plan(inspection);
        var answers = await _db.Answers.AsNoTracking().Where(a => a.InspectionId == inspection.Id).ToListAsync(ct);
        var defects = await _db.Defects.AsNoTracking().Where(d => d.InspectionId == inspection.Id).ToListAsync(ct);
        var counts = InspectionRules.Assess(InspectionService.Snapshot(inspection), plan, answers, defects).Counts;
        var accepted = inspection.ComputedResult != InspectionResult.Fail && inspection.Result != InspectionResult.Fail;
        var increment = state.Severity == AqlSeverity.Normal ? AqlSwitching.ScoreIncrement(plan, counts, accepted) : null;
        var now = _clock.UtcNow;
        var outcome = AqlSwitching.Apply(state, accepted, increment, now, settings.ReducedTypeIds.Contains(state.InspectionTypeId), settings.MaxGapDays);
        inspection.SwitchCounted = true;
        _db.AqlSwitchEvents.Add(new AqlSwitchEvent
        {
            Id = Guid.NewGuid(),
            StateId = state.Id,
            At = now,
            Kind = "Lot",
            InspectionId = inspection.Id,
            InspectionNumber = inspection.Number,
            Accepted = accepted,
            SeverityBefore = outcome.Before,
            SeverityAfter = outcome.After,
            ScoreAfter = state.SwitchingScore,
            Text = $"Lot {inspection.Number} {(accepted ? "accepted" : "not accepted")} on {outcome.Before.ToString().ToLowerInvariant()} inspection."
        });
        if (outcome.Switched || outcome.BecameDiscontinued)
        {
            _db.AqlSwitchEvents.Add(new AqlSwitchEvent
            {
                Id = Guid.NewGuid(),
                StateId = state.Id,
                At = now.AddMilliseconds(1),
                Kind = "Switch",
                InspectionId = inspection.Id,
                InspectionNumber = inspection.Number,
                SeverityBefore = outcome.Before,
                SeverityAfter = outcome.After,
                ScoreAfter = state.SwitchingScore,
                Text = outcome.Reason ?? ""
            });
            var supplier = await _db.Suppliers.AsNoTracking().Where(s => s.Id == state.SupplierId).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? "";
            var what = outcome.Switched ? $"switched from {outcome.Before} to {outcome.After}" : "should be discontinued";
            _audit.Record("Inspection", inspection.Id, "Sampling switched", $"AQL inspection of {supplier} {what} after {inspection.Number}: {outcome.Reason}", siteId: inspection.SiteId);
        }
    }

    // ----- Supplier page -----

    public async Task<SupplierSamplingDto> SupplierAsync(Guid supplierId, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "This is internal.");
        var supplier = await _db.Suppliers.AsNoTracking().FirstOrDefaultAsync(s => s.Id == supplierId, ct) ?? throw new NotFoundException("The supplier was not found.");
        var states = await _db.AqlSwitchStates.AsNoTracking().Where(s => s.SupplierId == supplierId).ToListAsync(ct);
        var ids = states.Select(s => s.Id).ToList();
        var events = await _db.AqlSwitchEvents.AsNoTracking().Where(e => ids.Contains(e.StateId)).OrderByDescending(e => e.At).Take(200).ToListAsync(ct);
        var userIds = events.Where(e => e.UserId != null).Select(e => e.UserId!.Value).Distinct().ToList();
        var names = await _db.Users.AsNoTracking().Where(u => userIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
        var productTypes = await _db.ProductTypes.AsNoTracking().ToDictionaryAsync(p => p.Id, p => p.Code, ct);
        return new SupplierSamplingDto
        {
            CanOverride = profile.IsAdmin,
            States = states.OrderBy(s => s.ProductTypeId is Guid p ? productTypes.GetValueOrDefault(p, "") : "").Select(s => ToDto(s, supplier.Name, productTypes)).ToList(),
            Events = events.Select(e => new SwitchEventDto
            {
                Id = e.Id,
                StateId = e.StateId,
                At = e.At,
                Kind = e.Kind,
                InspectionId = e.InspectionId,
                InspectionNumber = e.InspectionNumber,
                Accepted = e.Accepted,
                SeverityBefore = e.SeverityBefore.ToString(),
                SeverityAfter = e.SeverityAfter.ToString(),
                ScoreAfter = e.ScoreAfter,
                Text = e.Text,
                UserName = e.UserId is Guid uid ? names.GetValueOrDefault(uid) : null
            }).ToList()
        };
    }

    public static SwitchStateDto ToDto(AqlSwitchState s, string supplierName, IReadOnlyDictionary<Guid, string> productTypes) => new()
    {
        Id = s.Id,
        SupplierId = s.SupplierId,
        SupplierName = supplierName,
        ProductTypeId = s.ProductTypeId,
        ProductTypeCode = s.ProductTypeId is Guid p ? productTypes.GetValueOrDefault(p) : null,
        InspectionTypeId = s.InspectionTypeId,
        Severity = s.Severity.ToString(),
        Discontinued = s.Discontinued,
        SwitchingScore = s.SwitchingScore,
        RecentLots = s.RecentLots,
        TightenedAccepted = s.TightenedAccepted,
        TightenedRejected = s.TightenedRejected,
        LotCount = s.LotCount,
        LastLotAt = s.LastLotAt,
        Version = s.Version
    };

    /// <summary>An admin sets the severity by hand (e.g. after a supplier audit), with a reason; audited.</summary>
    public async Task<SupplierSamplingDto> OverrideAsync(Guid stateId, SwitchOverrideInput input, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can change the inspection severity.");
        var state = await _db.AqlSwitchStates.FirstOrDefaultAsync(s => s.Id == stateId, ct) ?? throw new NotFoundException("The sampling state was not found.");
        if (input.Version != state.Version)
        {
            throw new ConflictException("Someone else changed this sampling state. Reload to see the latest version.", ProblemTypes.Stale);
        }
        var v = new Validator();
        v.Require(Enum.TryParse<AqlSeverity>(input.Severity, true, out var severity), "severity", "Choose Normal, Tightened or Reduced.");
        v.RequireText(input.Reason, "reason", "Reason", 1000);
        v.ThrowIfInvalid();
        var before = state.Severity;
        var wasDiscontinued = state.Discontinued;
        AqlSwitching.To(state, severity);
        var now = _clock.UtcNow;
        var reason = input.Reason.Trim();
        _db.AqlSwitchEvents.Add(new AqlSwitchEvent
        {
            Id = Guid.NewGuid(),
            StateId = state.Id,
            At = now,
            Kind = "Override",
            SeverityBefore = before,
            SeverityAfter = severity,
            ScoreAfter = 0,
            Text = reason,
            UserId = profile.UserId
        });
        var supplier = await _db.Suppliers.AsNoTracking().Where(s => s.Id == state.SupplierId).Select(s => s.Name).FirstOrDefaultAsync(ct) ?? "";
        _audit.Record("Supplier", state.SupplierId, "Sampling overridden",
            $"AQL inspection of {supplier} set from {before}{(wasDiscontinued ? " (discontinued)" : "")} to {severity} by hand: {reason}");
        await _db.SaveChangesAsync(ct);
        return await SupplierAsync(state.SupplierId, ct);
    }
}
