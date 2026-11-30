using System.Linq.Expressions;
using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Core.Retention;

/// <summary>The retention periods as stored in the settings table (key "Retention").</summary>
public sealed class RetentionSettings
{
    public bool DeletionEnabled { get; set; }
    public int InspectionYears { get; set; } = 10;
    public int CapaYears { get; set; } = 10;
    public int NotificationMonths { get; set; } = 12;
    public int OutboxDays { get; set; } = 90;
    public int InvitationDays { get; set; } = 7;
    public int AuditYears { get; set; } = 10;
    /// <summary>Release 4, batch I.</summary>
    public int ComplaintYears { get; set; } = 10;
    public int SelfInspectionYears { get; set; } = 10;

    public RetentionSettingsDto ToDto() => new()
    {
        DeletionEnabled = DeletionEnabled,
        InspectionYears = InspectionYears,
        CapaYears = CapaYears,
        NotificationMonths = NotificationMonths,
        OutboxDays = OutboxDays,
        InvitationDays = InvitationDays,
        AuditYears = AuditYears,
        ComplaintYears = ComplaintYears,
        SelfInspectionYears = SelfInspectionYears
    };
}

/// <summary>
/// Data retention (brief §4 RetentionRule, T20). Approved or closed inspections (with defects,
/// answers, photos, signatures and their files) are removed a number of years after approval or
/// closure, per inspection type: automatically, after an admin's review, or never. Closed CAPAs,
/// old notifications, sent e-mails, used or expired invitations and old audit events are removed
/// after their own periods. Release 4, batch I: so are closed customer complaints (with their photos)
/// and reviewed or cancelled supplier self-inspections (with answers and photos; kept while the
/// incoming inspection that used them exists). Open or unfinished records are never removed, nor is
/// an inspection that a CAPA still refers to. Nothing is removed until an admin switches deletion on.
/// Every removed inspection and CAPA leaves an audit stub (number and dates), and each run writes
/// one summary event with the counts. Work is done in small batches, each saved on its own, so a
/// run can stop at any point and the next run carries on (files are deleted before their rows).
/// </summary>
public sealed class RetentionService
{
    public const string SettingKey = "Retention";
    public const int InspectionBatch = 50;
    public const int RowBatch = 500;
    /// <summary>Batches per kind and run: at most 2,000 inspections or 20,000 rows of each kind a day.</summary>
    public const int MaxBatches = 40;
    /// <summary>Complaints and self-inspections per batch (each with its photo files).</summary>
    public const int RecordBatch = 100;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IFileStore _files;
    private readonly IEmailSender _email;
    private readonly IClock _clock;
    private readonly ILogger<RetentionService> _logger;

    public RetentionService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IFileStore files, IEmailSender email, IClock clock, ILogger<RetentionService> logger)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _files = files;
        _email = email;
        _clock = clock;
        _logger = logger;
    }

    private async Task RequireAdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can change data retention.");
    }

    // ----- Settings -----

    public async Task<RetentionSettings> LoadSettingsAsync(CancellationToken ct)
    {
        var row = await _db.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.Key == SettingKey, ct);
        if (row is null || string.IsNullOrWhiteSpace(row.Value))
        {
            return new RetentionSettings();
        }
        try
        {
            return JsonSerializer.Deserialize<RetentionSettings>(row.Value) ?? new RetentionSettings();
        }
        catch (JsonException)
        {
            return new RetentionSettings();
        }
    }

    public async Task<RetentionOverviewDto> GetAsync(CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var settings = await LoadSettingsAsync(ct);
        var types = await _db.InspectionTypes.AsNoTracking().OrderBy(t => t.SortOrder).ThenBy(t => t.Name).ToListAsync(ct);
        var job = await _db.JobStates.AsNoTracking().FirstOrDefaultAsync(j => j.Name == RetentionJob.JobName, ct);
        return new RetentionOverviewDto
        {
            Settings = settings.ToDto(),
            Defaults = new RetentionSettings().ToDto(),
            Types = types.Select(t => new RetentionTypeDto
            {
                Id = t.Id,
                Name = t.Name,
                IsActive = t.IsActive,
                Years = t.RetentionYears,
                Action = t.RetentionAction.ToString()
            }).ToList(),
            Preview = await PreviewAsync(settings, _clock.UtcNow, ct),
            LastRunAt = job?.LastRunAt,
            LastRunResult = job?.LastResult
        };
    }

    public async Task<RetentionOverviewDto> SaveAsync(RetentionInput input, CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var v = new Validator();
        v.Require(input.InspectionYears is >= 1 and <= 50, "inspectionYears", "Keep inspections between 1 and 50 years.");
        v.Require(input.CapaYears is >= 1 and <= 50, "capaYears", "Keep CAPAs between 1 and 50 years.");
        v.Require(input.NotificationMonths is >= 1 and <= 120, "notificationMonths", "Keep notifications between 1 and 120 months.");
        v.Require(input.OutboxDays is >= 7 and <= 3650, "outboxDays", "Keep sent e-mails between 7 and 3,650 days.");
        v.Require(input.InvitationDays is >= 1 and <= 365, "invitationDays", "Keep used or expired invitations between 1 and 365 days.");
        v.Require(input.AuditYears is >= 1 and <= 100, "auditYears", "Keep the audit log between 1 and 100 years.");
        var current = await LoadSettingsAsync(ct);
        var complaintYears = input.ComplaintYears ?? current.ComplaintYears;
        var selfYears = input.SelfInspectionYears ?? current.SelfInspectionYears;
        v.Require(complaintYears is >= 1 and <= 50, "complaintYears", "Keep customer complaints between 1 and 50 years.");
        v.Require(selfYears is >= 1 and <= 50, "selfInspectionYears", "Keep supplier self-inspections between 1 and 50 years.");

        var types = await _db.InspectionTypes.OrderBy(t => t.SortOrder).ThenBy(t => t.Name).ToListAsync(ct);
        var rules = types.ToDictionary(t => t.Id, t => (Years: t.RetentionYears, Action: t.RetentionAction));
        foreach (var typeInput in input.Types ?? new List<RetentionTypeInput>())
        {
            if (!rules.ContainsKey(typeInput.Id))
            {
                v.Add("types", "Unknown inspection type.");
                continue;
            }
            var action = RetentionAction.ReviewThenDelete;
            var actionOk = Enum.TryParse(typeInput.Action, true, out action) && Enum.IsDefined(action);
            v.Require(actionOk, "types", "The action must be ReviewThenDelete, DeleteAutomatically or Keep.");
            v.Require(typeInput.Years is null or (>= 1 and <= 50), "types", "Keep inspections of a type between 1 and 50 years.");
            if (actionOk)
            {
                rules[typeInput.Id] = (typeInput.Years, action);
            }
        }
        var recordYears = new List<int> { input.InspectionYears, input.CapaYears, complaintYears, selfYears };
        recordYears.AddRange(rules.Values.Where(r => r.Action != RetentionAction.Keep && r.Years is not null).Select(r => r.Years!.Value));
        var longest = recordYears.Max();
        v.Require(input.AuditYears >= longest, "auditYears", $"Keep the audit log at least as long as the records it describes ({longest} years).");
        v.ThrowIfInvalid();

        var old = await LoadSettingsAsync(ct);
        var settings = new RetentionSettings
        {
            DeletionEnabled = input.DeletionEnabled,
            InspectionYears = input.InspectionYears,
            CapaYears = input.CapaYears,
            NotificationMonths = input.NotificationMonths,
            OutboxDays = input.OutboxDays,
            InvitationDays = input.InvitationDays,
            AuditYears = input.AuditYears,
            ComplaintYears = complaintYears,
            SelfInspectionYears = selfYears
        };
        var changes = new List<AuditChange>();
        void Compare(string field, object before, object after)
        {
            var b = AuditChange.Format(before);
            var a = AuditChange.Format(after);
            if (b != a)
            {
                changes.Add(new AuditChange(field, b, a));
            }
        }
        Compare("Deletion switched on", old.DeletionEnabled, settings.DeletionEnabled);
        Compare("Inspections (years)", old.InspectionYears, settings.InspectionYears);
        Compare("CAPAs (years)", old.CapaYears, settings.CapaYears);
        Compare("Notifications (months)", old.NotificationMonths, settings.NotificationMonths);
        Compare("Sent e-mails (days)", old.OutboxDays, settings.OutboxDays);
        Compare("Invitations (days)", old.InvitationDays, settings.InvitationDays);
        Compare("Audit log (years)", old.AuditYears, settings.AuditYears);
        Compare("Customer complaints (years)", old.ComplaintYears, settings.ComplaintYears);
        Compare("Supplier self-inspections (years)", old.SelfInspectionYears, settings.SelfInspectionYears);
        foreach (var type in types)
        {
            var (years, action) = rules[type.Id];
            if (years != type.RetentionYears)
            {
                changes.Add(new AuditChange($"{type.Name}: years", type.RetentionYears?.ToString() ?? "general setting", years?.ToString() ?? "general setting"));
                type.RetentionYears = years;
            }
            if (action != type.RetentionAction)
            {
                changes.Add(new AuditChange($"{type.Name}: action", ActionLabel(type.RetentionAction), ActionLabel(action)));
                type.RetentionAction = action;
            }
        }

        var row = await _db.Settings.FirstOrDefaultAsync(s => s.Key == SettingKey, ct);
        if (row is null)
        {
            row = new AppSetting { Id = Guid.NewGuid(), Key = SettingKey };
            _db.Settings.Add(row);
        }
        row.Value = JsonSerializer.Serialize(settings);
        if (changes.Count > 0)
        {
            var action = old.DeletionEnabled == settings.DeletionEnabled ? "Settings changed" : settings.DeletionEnabled ? "Deletion switched on" : "Deletion switched off";
            var text = settings.DeletionEnabled
                ? $"Data retention changed ({changes.Count} change(s)). Deletion is on: the daily run removes what has passed its period."
                : $"Data retention changed ({changes.Count} change(s)). Deletion is off: nothing is removed.";
            _audit.Record("Retention", null, action, text, changes);
        }
        await _db.SaveChangesAsync(ct);
        return await GetAsync(ct);
    }

    public static string ActionLabel(RetentionAction action) => action switch
    {
        RetentionAction.DeleteAutomatically => "Delete automatically",
        RetentionAction.Keep => "Keep",
        _ => "Review, then delete"
    };

    // ----- What is due -----

    private sealed record TypeRule(Guid Id, string Name, RetentionAction Action, int Years, DateTime Cutoff);

    private sealed record DueInspection(Guid Id, TypeRule Rule, DateTime CompletedAt);

    private async Task<Dictionary<Guid, TypeRule>> RulesAsync(RetentionSettings settings, DateTime now, CancellationToken ct)
    {
        var types = await _db.InspectionTypes.AsNoTracking().ToListAsync(ct);
        return types.ToDictionary(t => t.Id, t =>
        {
            var years = t.RetentionYears ?? settings.InspectionYears;
            return new TypeRule(t.Id, t.Name, t.RetentionAction, years, now.AddYears(-years));
        });
    }

    /// <summary>Approved or closed inspections past their period (types that are not kept), oldest first, and how many a CAPA holds back.</summary>
    private async Task<(List<DueInspection> Due, int HeldByCapa)> DueInspectionsAsync(RetentionSettings settings, DateTime now, CancellationToken ct)
    {
        var rules = (await RulesAsync(settings, now, ct)).Values.Where(r => r.Action != RetentionAction.Keep).ToDictionary(r => r.Id);
        if (rules.Count == 0)
        {
            return (new List<DueInspection>(), 0);
        }
        var latest = rules.Values.Max(r => r.Cutoff);
        var candidates = await _db.Inspections.AsNoTracking()
            .Where(i => (i.Status == InspectionStatus.Approved || i.Status == InspectionStatus.Closed)
                && (i.ClosedAt ?? i.ApprovedAt) != null
                && (i.ClosedAt ?? i.ApprovedAt) < latest)
            .Select(i => new { i.Id, i.InspectionTypeId, Completed = i.ClosedAt ?? i.ApprovedAt })
            .ToListAsync(ct);
        var due = candidates
            .Where(c => c.Completed is not null && rules.TryGetValue(c.InspectionTypeId, out var rule) && c.Completed.Value < rule.Cutoff)
            .Select(c => new DueInspection(c.Id, rules[c.InspectionTypeId], c.Completed!.Value))
            .ToList();
        if (due.Count == 0)
        {
            return (due, 0);
        }
        var held = await WithCapaAsync(due.Select(d => d.Id).ToList(), ct);
        return (due.Where(d => !held.Contains(d.Id)).OrderBy(d => d.CompletedAt).ToList(), held.Count);
    }

    /// <summary>The inspections among <paramref name="ids"/> that a CAPA refers to.</summary>
    private async Task<HashSet<Guid>> WithCapaAsync(List<Guid> ids, CancellationToken ct)
    {
        var result = new HashSet<Guid>();
        foreach (var chunk in ids.Chunk(RowBatch))
        {
            var list = chunk.Select(x => (Guid?)x).ToList();
            var found = await _db.Capas.AsNoTracking().Where(c => list.Contains(c.InspectionId)).Select(c => c.InspectionId!.Value).ToListAsync(ct);
            result.UnionWith(found);
        }
        return result;
    }

    private bool KeepsUnsentMail => string.Equals(_email.Name, "Outbox", StringComparison.OrdinalIgnoreCase);

    private Expression<Func<Capa, bool>> CapaDue(RetentionSettings s, DateTime now)
    {
        var cutoff = now.AddYears(-s.CapaYears);
        return c => c.Status == CapaStatus.Closed && c.ClosedAt != null && c.ClosedAt < cutoff;
    }

    /// <summary>Release 4, batch I: closed complaints past their period.</summary>
    private static Expression<Func<Complaint, bool>> ComplaintDue(RetentionSettings s, DateTime now)
    {
        var cutoff = now.AddYears(-s.ComplaintYears);
        return c => c.Status == ComplaintStatus.Closed && c.ClosedAt != null && c.ClosedAt < cutoff;
    }

    /// <summary>Release 4, batch I: reviewed or cancelled self-inspections past their period that no remaining inspection used.</summary>
    private Expression<Func<SupplierInspection, bool>> SelfInspectionDue(RetentionSettings s, DateTime now)
    {
        var cutoff = now.AddYears(-s.SelfInspectionYears);
        var inspections = _db.Inspections;
        return x => (x.Status == SelfInspectionStatus.Accepted || x.Status == SelfInspectionStatus.Rejected || x.Status == SelfInspectionStatus.Cancelled)
            && (x.ReviewedAt ?? x.UpdatedAt) < cutoff
            && !inspections.Any(i => i.SupplierInspectionId == x.Id || (x.UsedByInspectionId != null && i.Id == x.UsedByInspectionId));
    }

    private static Expression<Func<Notification, bool>> NotificationDue(RetentionSettings s, DateTime now)
    {
        var cutoff = now.AddMonths(-s.NotificationMonths);
        return n => n.CreatedAt < cutoff;
    }

    /// <summary>Sent e-mails, e-mails given up after 5 attempts and, in test mode (nothing is ever sent), every e-mail past the period.</summary>
    private Expression<Func<OutboxMessage, bool>> OutboxDue(RetentionSettings s, DateTime now)
    {
        var cutoff = now.AddDays(-s.OutboxDays);
        var all = KeepsUnsentMail;
        return m => m.CreatedAt < cutoff && (all || m.SentAt != null || m.Attempts >= 5);
    }

    private static Expression<Func<UserInvitation, bool>> InvitationDue(RetentionSettings s, DateTime now)
    {
        var cutoff = now.AddDays(-s.InvitationDays);
        return x => x.ExpiresAt < cutoff || (x.UsedAt != null && x.UsedAt < cutoff) || (x.RevokedAt != null && x.RevokedAt < cutoff);
    }

    /// <summary>Audit events past the period, except those of inspections and CAPAs that still exist (the trail stays with the record).</summary>
    private Expression<Func<AuditEvent, bool>> AuditDue(RetentionSettings s, DateTime now)
    {
        var cutoff = now.AddYears(-s.AuditYears);
        var inspections = _db.Inspections;
        var capas = _db.Capas;
        var complaints = _db.Complaints;
        var selfInspections = _db.SupplierInspections;
        return a => a.At < cutoff
            && !(a.EntityType == "Inspection" && inspections.Any(i => a.EntityId == i.Id))
            && !(a.EntityType == "Capa" && capas.Any(c => a.EntityId == c.Id))
            && !(a.EntityType == "Complaint" && complaints.Any(c => a.EntityId == c.Id))
            && !(a.EntityType == "SupplierInspection" && selfInspections.Any(s => a.EntityId == s.Id));
    }

    public async Task<RetentionPreviewDto> PreviewAsync(RetentionSettings settings, DateTime now, CancellationToken ct)
    {
        var (due, held) = await DueInspectionsAsync(settings, now, ct);
        var automatic = due.Where(d => d.Rule.Action == RetentionAction.DeleteAutomatically).Take(InspectionBatch * MaxBatches).Select(d => d.Id).ToList();
        var next = new RetentionCountsDto { Inspections = automatic.Count };
        foreach (var chunk in automatic.Chunk(RowBatch))
        {
            var ids = chunk.ToList();
            next.Defects += await _db.Defects.CountAsync(d => ids.Contains(d.InspectionId), ct);
            next.Photos += await _db.Photos.CountAsync(p => ids.Contains(p.InspectionId), ct);
            next.Signatures += await _db.Signatures.CountAsync(x => ids.Contains(x.InspectionId), ct);
            next.Files += await _db.Photos.CountAsync(p => ids.Contains(p.InspectionId) && p.AnnotatedFileKey != null, ct);
        }
        next.Files += next.Photos + next.Signatures;
        var capaDue = _db.Capas.AsNoTracking().Where(CapaDue(settings, now));
        next.Capas = Math.Min(await capaDue.CountAsync(ct), 200 * MaxBatches);
        next.CapaActions = await _db.CapaActions.AsNoTracking().CountAsync(a => capaDue.Select(c => c.Id).Contains(a.CapaId), ct);
        next.Notifications = Math.Min(await _db.Notifications.AsNoTracking().CountAsync(NotificationDue(settings, now), ct), RowBatch * MaxBatches);
        next.OutboxMessages = Math.Min(await _db.Outbox.AsNoTracking().CountAsync(OutboxDue(settings, now), ct), RowBatch * MaxBatches);
        next.Invitations = Math.Min(await _db.Invitations.AsNoTracking().CountAsync(InvitationDue(settings, now), ct), RowBatch * MaxBatches);
        next.AuditEvents = Math.Min(await _db.AuditEvents.AsNoTracking().CountAsync(AuditDue(settings, now), ct), RowBatch * MaxBatches);
        next.DocumentRevisions = (await DueRevisionsAsync(now, ct)).Count;
        next.Complaints = Math.Min(await _db.Complaints.AsNoTracking().CountAsync(ComplaintDue(settings, now), ct), RecordBatch * MaxBatches);
        next.SelfInspections = Math.Min(await _db.SupplierInspections.AsNoTracking().CountAsync(SelfInspectionDue(settings, now), ct), RecordBatch * MaxBatches);
        return new RetentionPreviewDto
        {
            Next = next,
            WaitingForReview = due.Count(d => d.Rule.Action == RetentionAction.ReviewThenDelete),
            HeldByCapa = held,
            CalculatedAt = now
        };
    }

    // ----- Review (types with "review, then delete") -----

    public async Task<RetentionReviewDto> ReviewAsync(CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var settings = await LoadSettingsAsync(ct);
        var (due, _) = await DueInspectionsAsync(settings, _clock.UtcNow, ct);
        var review = due.Where(d => d.Rule.Action == RetentionAction.ReviewThenDelete).ToList();
        var shown = review.Take(200).ToList();
        var ids = shown.Select(d => d.Id).ToList();
        var inspections = await _db.Inspections.AsNoTracking().Where(i => ids.Contains(i.Id))
            .Select(i => new { i.Id, i.Number, i.SiteId, i.ItemName, i.Status }).ToListAsync(ct);
        var byId = inspections.ToDictionary(i => i.Id);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        return new RetentionReviewDto
        {
            Total = review.Count,
            Items = shown.Where(d => byId.ContainsKey(d.Id)).Select(d =>
            {
                var i = byId[d.Id];
                return new RetentionReviewItemDto
                {
                    Id = d.Id,
                    Number = i.Number,
                    TypeName = d.Rule.Name,
                    SiteCode = sites.GetValueOrDefault(i.SiteId) ?? "",
                    ItemName = i.ItemName,
                    Status = i.Status.ToString(),
                    CompletedAt = d.CompletedAt,
                    DueAt = d.CompletedAt.AddYears(d.Rule.Years)
                };
            }).ToList()
        };
    }

    /// <summary>An admin confirms the reviewed inspections: those still due are removed now.</summary>
    public async Task<RetentionRunDto> ConfirmReviewAsync(RetentionConfirmInput input, CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var settings = await LoadSettingsAsync(ct);
        if (!settings.DeletionEnabled)
        {
            throw new ConflictException("Deletion is switched off. Switch it on under Data retention before you delete anything.");
        }
        var wanted = (input.Ids ?? new List<Guid>()).Distinct().Take(InspectionBatch * MaxBatches).ToHashSet();
        var (due, _) = await DueInspectionsAsync(settings, _clock.UtcNow, ct);
        var confirmed = due.Where(d => d.Rule.Action == RetentionAction.ReviewThenDelete && wanted.Contains(d.Id)).ToList();
        var removed = new RetentionCountsDto();
        var skipped = await DeleteInspectionsAsync(confirmed, removed, ct);
        var message = removed.Inspections == 0 ? "Nothing removed: none of the chosen inspections is due any more." : "Removed after review: " + Describe(removed) + ".";
        if (skipped > 0)
        {
            message += $" {skipped} inspection(s) skipped because a file could not be deleted; try again later.";
        }
        if (removed.Inspections > 0 || skipped > 0)
        {
            _audit.Record("Retention", null, "Review confirmed", message, Array.Empty<AuditChange>());
            await _db.SaveChangesAsync(ct);
        }
        return new RetentionRunDto { Ran = true, Message = message, Removed = removed, Skipped = skipped };
    }

    // ----- The run -----

    /// <summary>"Run now" from the retention screen (admins); refused while deletion is off.</summary>
    public async Task<RetentionRunDto> RunNowAsync(CancellationToken ct)
    {
        await RequireAdminAsync(ct);
        var settings = await LoadSettingsAsync(ct);
        if (!settings.DeletionEnabled)
        {
            throw new ConflictException("Deletion is switched off. Switch it on under Data retention before you run it.");
        }
        return await RunAsync(ct);
    }

    /// <summary>The daily run (also "Run jobs now"). With deletion off it only reports what it would remove.</summary>
    public async Task<RetentionRunDto> RunAsync(CancellationToken ct)
    {
        var settings = await LoadSettingsAsync(ct);
        var now = _clock.UtcNow;
        if (!settings.DeletionEnabled)
        {
            var preview = await PreviewAsync(settings, now, ct);
            var would = preview.Next.Total == 0 ? "nothing" : Describe(preview.Next);
            return new RetentionRunDto { Ran = false, Message = $"Deletion is switched off; nothing was removed. The next run would remove {would}." };
        }

        var removed = new RetentionCountsDto();
        // The audit log first: the trails of records removed below stay until the next run.
        using (_db.AllowAuditMaintenance())
        {
            removed.AuditEvents = await DeleteRowsAsync(_db.AuditEvents, AuditDue(settings, now), ct);
        }
        var (due, _) = await DueInspectionsAsync(settings, now, ct);
        var automatic = due.Where(d => d.Rule.Action == RetentionAction.DeleteAutomatically).Take(InspectionBatch * MaxBatches).ToList();
        var skipped = await DeleteInspectionsAsync(automatic, removed, ct);
        await DeleteCapasAsync(settings, now, removed, ct);
        await DeleteRevisionsAsync(now, removed, ct);
        await DeleteComplaintsAsync(settings, now, removed, ct);
        await DeleteSelfInspectionsAsync(settings, now, removed, ct);
        removed.Notifications = await DeleteRowsAsync(_db.Notifications, NotificationDue(settings, now), ct);
        removed.OutboxMessages = await DeleteRowsAsync(_db.Outbox, OutboxDue(settings, now), ct);
        removed.Invitations = await DeleteRowsAsync(_db.Invitations, InvitationDue(settings, now), ct);

        var message = removed.Total == 0 ? "Nothing to remove." : "Removed " + Describe(removed) + ".";
        if (skipped > 0)
        {
            message += $" {skipped} inspection(s) skipped because a file could not be deleted; they are tried again on the next run.";
        }
        if (removed.Total > 0 || skipped > 0)
        {
            _audit.Record("Retention", null, "Retention run", message, Array.Empty<AuditChange>());
            await _db.SaveChangesAsync(ct);
        }
        return new RetentionRunDto { Ran = true, Message = message, Removed = removed, Skipped = skipped };
    }

    /// <summary>
    /// Release 4 (D1): superseded document revisions are kept as long as the inspections that used
    /// them; one superseded more than 10 years ago that no remaining inspection recorded is removed.
    /// </summary>
    private async Task<List<DocumentRevision>> DueRevisionsAsync(DateTime now, CancellationToken ct)
    {
        var cutoff = now.AddYears(-Documents.DocumentRules.SupersededYears);
        return await _db.DocumentRevisions.Where(r => r.Status == RevisionStatus.Superseded && r.SupersededAt != null && r.SupersededAt < cutoff
            && !_db.InspectionDocuments.Any(x => x.RevisionId == r.Id)).Take(RowBatch).ToListAsync(ct);
    }

    private async Task DeleteRevisionsAsync(DateTime now, RetentionCountsDto removed, CancellationToken ct)
    {
        var due = await DueRevisionsAsync(now, ct);
        foreach (var r in due)
        {
            var files = await _db.DocumentFiles.Where(f => f.RevisionId == r.Id).ToListAsync(ct);
            var ok = true;
            foreach (var f in files)
            {
                try
                {
                    await _files.DeleteAsync(f.FileKey, ct);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogWarning(ex, "Retention: a file of a document revision could not be deleted; it is tried again on the next run.");
                    ok = false;
                    break;
                }
            }
            if (!ok)
            {
                continue;
            }
            var number = await _db.Documents.AsNoTracking().Where(d => d.Id == r.DocumentId).Select(d => d.Number).FirstOrDefaultAsync(ct) ?? "?";
            _db.DocumentFiles.RemoveRange(files);
            _db.DocumentReads.RemoveRange(await _db.DocumentReads.Where(x => x.RevisionId == r.Id).ToListAsync(ct));
            _db.Approvals.RemoveRange(await _db.Approvals.Where(a => a.EntityType == "DocumentRevision" && a.EntityId == r.Id).ToListAsync(ct));
            _db.DocumentRevisions.Remove(r);
            removed.DocumentRevisions++;
            removed.Files += files.Count;
            _audit.Record("Document", r.DocumentId, "Deleted by retention", $"Revision {r.Revision} of {number} (superseded {r.SupersededAt:yyyy-MM-dd}) removed after {Documents.DocumentRules.SupersededYears} years; no inspection uses it any more.", Array.Empty<AuditChange>());
        }
        if (due.Count > 0)
        {
            await _db.SaveChangesAsync(ct);
        }
    }

    private async Task<int> DeleteRowsAsync<T>(DbSet<T> set, Expression<Func<T, bool>> due, CancellationToken ct) where T : class
    {
        var total = 0;
        for (var batch = 0; batch < MaxBatches; batch++)
        {
            var rows = await set.Where(due).Take(RowBatch).ToListAsync(ct);
            if (rows.Count == 0)
            {
                break;
            }
            set.RemoveRange(rows);
            await _db.SaveChangesAsync(ct);
            _db.DiscardChanges();
            total += rows.Count;
            if (rows.Count < RowBatch)
            {
                break;
            }
        }
        return total;
    }

    /// <summary>Removes the inspections with everything on them; files first. Returns how many were skipped.</summary>
    private async Task<int> DeleteInspectionsAsync(List<DueInspection> due, RetentionCountsDto removed, CancellationToken ct)
    {
        var skipped = 0;
        foreach (var batch in due.Chunk(InspectionBatch))
        {
            var ids = batch.Select(d => d.Id).ToList();
            var byId = batch.ToDictionary(d => d.Id);
            var held = await WithCapaAsync(ids, ct);
            // Checked again: the state may have changed since the list was made.
            var inspections = (await _db.Inspections.Where(i => ids.Contains(i.Id)).ToListAsync(ct))
                .Where(i => (i.Status == InspectionStatus.Approved || i.Status == InspectionStatus.Closed) && !held.Contains(i.Id))
                .ToList();
            if (inspections.Count == 0)
            {
                continue;
            }
            var answers = await _db.Answers.Where(a => ids.Contains(a.InspectionId)).ToListAsync(ct);
            var defects = await _db.Defects.Where(d => ids.Contains(d.InspectionId)).ToListAsync(ct);
            var photos = await _db.Photos.Where(p => ids.Contains(p.InspectionId)).ToListAsync(ct);
            var signatures = await _db.Signatures.Where(s => ids.Contains(s.InspectionId)).ToListAsync(ct);
            var approvals = await _db.Approvals.Where(a => a.EntityType == "Inspection" && ids.Contains(a.EntityId)).ToListAsync(ct);
            var instructionRows = await _db.InspectionDocuments.Where(x => ids.Contains(x.InspectionId)).ToListAsync(ct);
            foreach (var inspection in inspections)
            {
                var myPhotos = photos.Where(p => p.InspectionId == inspection.Id).ToList();
                var mySignatures = signatures.Where(s => s.InspectionId == inspection.Id).ToList();
                var keys = myPhotos.Select(p => p.FileKey)
                    .Concat(myPhotos.Where(p => p.AnnotatedFileKey != null).Select(p => p.AnnotatedFileKey!))
                    .Concat(mySignatures.Select(s => s.FileKey))
                    .Where(k => !string.IsNullOrWhiteSpace(k))
                    .ToList();
                var filesOk = true;
                foreach (var key in keys)
                {
                    try
                    {
                        await _files.DeleteAsync(key, ct);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        _logger.LogWarning(ex, "Retention: a file of inspection {Number} could not be deleted; it is tried again on the next run.", inspection.Number);
                        filesOk = false;
                        break;
                    }
                }
                if (!filesOk)
                {
                    skipped++;
                    continue;
                }
                var myDefects = defects.Where(d => d.InspectionId == inspection.Id).ToList();
                _db.Answers.RemoveRange(answers.Where(a => a.InspectionId == inspection.Id));
                _db.Defects.RemoveRange(myDefects);
                _db.Photos.RemoveRange(myPhotos);
                _db.Signatures.RemoveRange(mySignatures);
                _db.Approvals.RemoveRange(approvals.Where(a => a.EntityId == inspection.Id));
                _db.InspectionDocuments.RemoveRange(instructionRows.Where(x => x.InspectionId == inspection.Id));
                _db.Inspections.Remove(inspection);
                removed.Inspections++;
                removed.Defects += myDefects.Count;
                removed.Photos += myPhotos.Count;
                removed.Signatures += mySignatures.Count;
                removed.Files += keys.Count;
                var rule = byId[inspection.Id];
                _audit.Record("Inspection", inspection.Id, "Deleted by retention",
                    $"Inspection {inspection.Number} ({rule.Rule.Name}, completed {rule.CompletedAt:yyyy-MM-dd}) removed after {rule.Rule.Years} years with {myDefects.Count} defect(s), {myPhotos.Count} photo(s) and {mySignatures.Count} signature(s).",
                    Array.Empty<AuditChange>(), inspection.SiteId);
            }
            await _db.SaveChangesAsync(ct);
            _db.DiscardChanges();
        }
        return skipped;
    }

    private async Task DeleteCapasAsync(RetentionSettings settings, DateTime now, RetentionCountsDto removed, CancellationToken ct)
    {
        for (var batch = 0; batch < MaxBatches; batch++)
        {
            var capas = await _db.Capas.Where(CapaDue(settings, now)).OrderBy(c => c.ClosedAt).Take(200).ToListAsync(ct);
            if (capas.Count == 0)
            {
                break;
            }
            var ids = capas.Select(c => c.Id).ToList();
            var actions = await _db.CapaActions.Where(a => ids.Contains(a.CapaId)).ToListAsync(ct);
            foreach (var capa in capas)
            {
                var count = actions.Count(a => a.CapaId == capa.Id);
                _audit.Record("Capa", capa.Id, "Deleted by retention",
                    $"CAPA {capa.Number} (closed {capa.ClosedAt:yyyy-MM-dd}) removed after {settings.CapaYears} years with {count} action(s).",
                    Array.Empty<AuditChange>(), capa.SiteId);
            }
            _db.CapaActions.RemoveRange(actions);
            _db.Capas.RemoveRange(capas);
            await _db.SaveChangesAsync(ct);
            _db.DiscardChanges();
            removed.Capas += capas.Count;
            removed.CapaActions += actions.Count;
            if (capas.Count < 200)
            {
                break;
            }
        }
    }

    /// <summary>Release 4, batch I: closed complaints with their attachments (files first) and inspection links.</summary>
    private async Task DeleteComplaintsAsync(RetentionSettings settings, DateTime now, RetentionCountsDto removed, CancellationToken ct)
    {
        for (var batch = 0; batch < MaxBatches; batch++)
        {
            var complaints = await _db.Complaints.Where(ComplaintDue(settings, now)).OrderBy(c => c.ClosedAt).Take(RecordBatch).ToListAsync(ct);
            if (complaints.Count == 0)
            {
                break;
            }
            var ids = complaints.Select(c => c.Id).ToList();
            var attachments = await _db.ComplaintAttachments.Where(p => ids.Contains(p.ComplaintId)).ToListAsync(ct);
            var links = await _db.ComplaintInspections.Where(l => ids.Contains(l.ComplaintId)).ToListAsync(ct);
            var skipped = 0;
            foreach (var complaint in complaints)
            {
                var mine = attachments.Where(p => p.ComplaintId == complaint.Id).ToList();
                if (!await DeleteFilesAsync(mine.Select(p => p.FileKey), "complaint " + complaint.Number, ct))
                {
                    skipped++;
                    continue;
                }
                _db.ComplaintAttachments.RemoveRange(mine);
                _db.ComplaintInspections.RemoveRange(links.Where(l => l.ComplaintId == complaint.Id));
                _db.Complaints.Remove(complaint);
                removed.Complaints++;
                removed.Files += mine.Count;
                _audit.Record("Complaint", complaint.Id, "Deleted by retention",
                    $"Customer complaint {complaint.Number} (closed {complaint.ClosedAt:yyyy-MM-dd}) removed after {settings.ComplaintYears} years with {mine.Count} attached file(s).",
                    Array.Empty<AuditChange>(), complaint.SiteId);
            }
            await _db.SaveChangesAsync(ct);
            _db.DiscardChanges();
            if (complaints.Count < RecordBatch || skipped == complaints.Count)
            {
                break;
            }
        }
    }

    /// <summary>Release 4, batch I: reviewed or cancelled self-inspections with their answers and photos (files first).</summary>
    private async Task DeleteSelfInspectionsAsync(RetentionSettings settings, DateTime now, RetentionCountsDto removed, CancellationToken ct)
    {
        for (var batch = 0; batch < MaxBatches; batch++)
        {
            var rows = await _db.SupplierInspections.Where(SelfInspectionDue(settings, now)).OrderBy(x => x.UpdatedAt).Take(RecordBatch).ToListAsync(ct);
            if (rows.Count == 0)
            {
                break;
            }
            var ids = rows.Select(x => x.Id).ToList();
            var photos = await _db.SupplierInspectionPhotos.Where(p => ids.Contains(p.SupplierInspectionId)).ToListAsync(ct);
            var answers = await _db.SupplierInspectionAnswers.Where(a => ids.Contains(a.SupplierInspectionId)).ToListAsync(ct);
            var skipped = 0;
            foreach (var row in rows)
            {
                var mine = photos.Where(p => p.SupplierInspectionId == row.Id).ToList();
                if (!await DeleteFilesAsync(mine.Select(p => p.FileKey), "self-inspection " + row.Number, ct))
                {
                    skipped++;
                    continue;
                }
                _db.SupplierInspectionPhotos.RemoveRange(mine);
                _db.SupplierInspectionAnswers.RemoveRange(answers.Where(a => a.SupplierInspectionId == row.Id));
                _db.SupplierInspections.Remove(row);
                removed.SelfInspections++;
                removed.Files += mine.Count;
                _audit.Record("SupplierInspection", row.Id, "Deleted by retention",
                    $"Supplier self-inspection {row.Number} ({row.Status}, {(row.ReviewedAt ?? row.UpdatedAt):yyyy-MM-dd}) removed after {settings.SelfInspectionYears} years with {mine.Count} photo(s).",
                    Array.Empty<AuditChange>(), row.SiteId);
            }
            await _db.SaveChangesAsync(ct);
            _db.DiscardChanges();
            if (rows.Count < RecordBatch || skipped == rows.Count)
            {
                break;
            }
        }
    }

    /// <summary>Deletes stored files; false (and nothing more is deleted) when one cannot be deleted now.</summary>
    private async Task<bool> DeleteFilesAsync(IEnumerable<string> keys, string what, CancellationToken ct)
    {
        foreach (var key in keys.Where(k => !string.IsNullOrWhiteSpace(k)))
        {
            try
            {
                await _files.DeleteAsync(key, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex, "Retention: a file of {What} could not be deleted; it is tried again on the next run.", what);
                return false;
            }
        }
        return true;
    }

    /// <summary>"3 inspections (5 defects, 8 photos, 12 files), 120 notifications": the kinds that are not zero.</summary>
    public static string Describe(RetentionCountsDto c)
    {
        static string N(int n, string one, string many) => n == 1 ? $"1 {one}" : $"{n} {many}";
        var parts = new List<string>();
        if (c.Inspections > 0)
        {
            var inner = new List<string>();
            if (c.Defects > 0) inner.Add(N(c.Defects, "defect", "defects"));
            if (c.Photos > 0) inner.Add(N(c.Photos, "photo", "photos"));
            if (c.Signatures > 0) inner.Add(N(c.Signatures, "signature", "signatures"));
            if (c.Files > 0) inner.Add(N(c.Files, "file", "files"));
            parts.Add(N(c.Inspections, "inspection", "inspections") + (inner.Count > 0 ? " (" + string.Join(", ", inner) + ")" : ""));
        }
        if (c.DocumentRevisions > 0) parts.Add(N(c.DocumentRevisions, "superseded document revision", "superseded document revisions"));
        if (c.Complaints > 0) parts.Add(N(c.Complaints, "customer complaint", "customer complaints"));
        if (c.SelfInspections > 0) parts.Add(N(c.SelfInspections, "supplier self-inspection", "supplier self-inspections"));
        if (c.Capas > 0) parts.Add(N(c.Capas, "CAPA", "CAPAs") + (c.CapaActions > 0 ? " (" + N(c.CapaActions, "action", "actions") + ")" : ""));
        if (c.Notifications > 0) parts.Add(N(c.Notifications, "notification", "notifications"));
        if (c.OutboxMessages > 0) parts.Add(N(c.OutboxMessages, "e-mail", "e-mails"));
        if (c.Invitations > 0) parts.Add(N(c.Invitations, "invitation", "invitations"));
        if (c.AuditEvents > 0) parts.Add(N(c.AuditEvents, "audit event", "audit events"));
        return parts.Count == 0 ? "nothing" : string.Join(", ", parts);
    }
}

/// <summary>Daily data retention run (with deletion off it only reports what it would remove).</summary>
public sealed class RetentionJob : IJob
{
    public const string JobName = "Data retention";

    private readonly RetentionService _service;

    public RetentionJob(RetentionService service)
    {
        _service = service;
    }

    public string Name => JobName;
    public TimeSpan Interval => TimeSpan.FromHours(24);

    public async Task<string> RunAsync(CancellationToken cancellationToken) => (await _service.RunAsync(cancellationToken)).Message;
}
