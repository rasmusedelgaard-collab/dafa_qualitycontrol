using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Notifications;

/// <summary>Whether a notification goes to the bell (in-app), by e-mail, both or neither.</summary>
public readonly record struct NotificationChannels(bool InApp, bool Email)
{
    public static readonly NotificationChannels Both = new(true, true);
    public bool Any => InApp || Email;
}

/// <summary>
/// Release 4 (B11): each user chooses per notification type whether it reaches them in the app
/// and/or by e-mail. A type groups one or more notification kinds (e.g. "CAPA due soon" covers the
/// CAPA and its actions). Only the types that can reach the user (by role) are offered. Unknown or
/// unset types are on for both channels, so nobody misses anything until they decide otherwise.
/// </summary>
public static class NotificationPreferences
{
    /// <summary>A notification type the user can choose for.</summary>
    public sealed record TypeInfo(string Id, string[] Kinds, Func<AccessProfile, NotificationAdminSettings, bool> Concerns);

    private static bool Internal(AccessProfile p, NotificationAdminSettings s) => !p.IsExternal;
    private static bool Inspects(AccessProfile p, NotificationAdminSettings s) => !p.IsExternal && (p.Has(AppRole.Inspector) || p.Has(AppRole.ProductionUser) || p.Has(AppRole.QcManager));
    private static bool Manages(AccessProfile p, NotificationAdminSettings s) => !p.IsExternal && (p.Has(AppRole.QcManager) || p.Has(AppRole.Admin));
    private static bool GetsFailed(AccessProfile p, NotificationAdminSettings s) => Manages(p, s) || s.FailedExtraUserIds.Contains(p.UserId);
    private static bool Supplier(AccessProfile p, NotificationAdminSettings s) => p.IsSupplier;
    private static bool Approves(AccessProfile p, NotificationAdminSettings s) => Manages(p, s) || (!p.IsExternal && p.Has(AppRole.Management));

    /// <summary>All types, in the order the settings page shows them.</summary>
    public static readonly IReadOnlyList<TypeInfo> Types = new List<TypeInfo>
    {
        new("approvalWaiting", new[] { InspectionNotifier.KindSubmitted }, Manages),
        new("inspectionFailed", new[] { InspectionNotifier.KindFailed }, GetsFailed),
        new("inspectionReturned", new[] { InspectionNotifier.KindReturned }, Inspects),
        new("inspectionApproved", new[] { InspectionNotifier.KindApproved }, Inspects),
        new("checklistAlert", new[] { InspectionNotifier.KindChecklistAlert }, Internal),
        new("secondApproval", new[] { FlowNotifier.KindSecondApproval }, Approves),
        new("concessionWaiting", new[] { FlowNotifier.KindConcessionWaiting }, Approves),
        new("concessionDecided", new[] { FlowNotifier.KindConcessionDecided }, Internal),
        new("ncrReview", new[] { FlowNotifier.KindNcrReview }, Internal),
        new("ncrDecided", new[] { FlowNotifier.KindNcrDecided }, Internal),
        new("documentApproval", new[] { DocumentNotifier.KindApproval }, Manages),
        new("documentDecided", new[] { DocumentNotifier.KindDecided }, Manages),
        new("documentRead", new[] { DocumentNotifier.KindRead }, Inspects),
        new("documentReview", new[] { DocumentNotifier.KindReview }, Manages),
        new("complaintNew", new[] { RecordNotifier.KindComplaintNew }, Manages),
        new("complaintAssigned", new[] { RecordNotifier.KindComplaintAssigned }, Internal),
        new("selfInspectionSubmitted", new[] { RecordNotifier.KindSelfSubmitted }, Manages),
        new("capaAssigned", new[] { CapaNotifier.KindAssigned }, Internal),
        new("capaActionAssigned", new[] { CapaNotifier.KindActionAssigned, RecordNotifier.KindDisciplineAssigned }, Internal),
        new("capaDue", new[] { CapaNotifier.KindDueSoon, CapaNotifier.KindActionDueSoon }, Internal),
        new("capaOverdue", new[] { CapaNotifier.KindOverdue, CapaNotifier.KindActionOverdue }, Internal),
        new("capaVerification", new[] { CapaNotifier.KindSubmitted }, Manages),
        new("capaReturned", new[] { CapaNotifier.KindReturned }, Internal),
        new("capaClosed", new[] { CapaNotifier.KindClosed }, Internal),
        new("capaSupplierUpdate", new[] { SupplierNotifier.KindSupplierUpdate }, Internal),
        new("inspectionShared", new[] { SupplierNotifier.KindInspectionShared }, Supplier),
        new("capaEscalated", new[] { SupplierNotifier.KindCapaEscalated }, Supplier),
        // Release 4, batch I: supplier users choose for their self-inspections too.
        new("selfInspectionAssigned", new[] { RecordNotifier.KindSelfAssigned }, Supplier),
        new("selfInspectionReviewed", new[] { RecordNotifier.KindSelfReviewed }, Supplier)
    };

    /// <summary>The type id of a notification kind, or null for kinds without a choice.</summary>
    public static string? TypeOf(string kind) => Types.FirstOrDefault(t => t.Kinds.Contains(kind, StringComparer.Ordinal))?.Id;

    private sealed class Stored
    {
        public bool InApp { get; set; } = true;
        public bool Email { get; set; } = true;
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static Dictionary<string, Stored> Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new Dictionary<string, Stored>(StringComparer.Ordinal);
        }
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, Stored>>(json, Json) ?? new Dictionary<string, Stored>(StringComparer.Ordinal);
        }
        catch (JsonException)
        {
            return new Dictionary<string, Stored>(StringComparer.Ordinal);
        }
    }

    /// <summary>The channels a user wants for a notification kind (both when the user never chose).</summary>
    public static NotificationChannels For(AppUser user, string kind)
    {
        var type = TypeOf(kind);
        if (type is null)
        {
            return NotificationChannels.Both;
        }
        return Parse(user.NotificationPrefs).TryGetValue(type, out var s) ? new NotificationChannels(s.InApp, s.Email) : NotificationChannels.Both;
    }

    /// <summary>The types that concern the user, with the current choice.</summary>
    public static List<NotificationPreferenceDto> List(AppUser user, AccessProfile profile, NotificationAdminSettings settings)
    {
        var stored = Parse(user.NotificationPrefs);
        return Types.Where(t => t.Concerns(profile, settings)).Select(t =>
        {
            var s = stored.TryGetValue(t.Id, out var v) ? v : new Stored();
            return new NotificationPreferenceDto { Type = t.Id, InApp = s.InApp, Email = s.Email };
        }).ToList();
    }

    /// <summary>Stores the user's choice for the types that concern them; unknown types are refused.</summary>
    public static string Apply(AppUser user, AccessProfile profile, NotificationAdminSettings settings, IEnumerable<NotificationPreferenceDto> input)
    {
        var stored = Parse(user.NotificationPrefs);
        foreach (var p in input)
        {
            var type = Types.FirstOrDefault(t => t.Id == p.Type && t.Concerns(profile, settings))
                ?? throw new InputValidationException("type", "Unknown notification type: " + p.Type + ".");
            stored[type.Id] = new Stored { InApp = p.InApp, Email = p.Email };
        }
        return JsonSerializer.Serialize(stored, Json);
    }
}

/// <summary>
/// Release 4 (B11): who gets the system notifications that are not about the user's own work.
/// Kept as one admin setting (Settings › General); the defaults are the behaviour of Release 1–3.
/// </summary>
public sealed class NotificationAdminSettings
{
    /// <summary>Failed inspection results go to the QC managers of the site.</summary>
    public bool FailedToSiteManagers { get; set; } = true;
    /// <summary>Extra internal users who get every failed result (e.g. the quality director).</summary>
    public List<Guid> FailedExtraUserIds { get; set; } = new();
    /// <summary>Overdue CAPAs are escalated to the QC managers of the site.</summary>
    public bool OverdueToSiteManagers { get; set; } = true;
    /// <summary>Extra internal users who get every overdue CAPA escalation.</summary>
    public List<Guid> OverdueExtraUserIds { get; set; } = new();
}

/// <summary>Reads and saves <see cref="NotificationAdminSettings"/> (AppSetting "notifications.admin").</summary>
public sealed class NotificationSettingsService
{
    public const string SettingKey = "notifications.admin";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly IAppDbContext _db;

    public NotificationSettingsService(IAppDbContext db)
    {
        _db = db;
    }

    public async Task<NotificationAdminSettings> GetAsync(CancellationToken ct)
    {
        var value = await _db.Settings.AsNoTracking().Where(s => s.Key == SettingKey).Select(s => s.Value).FirstOrDefaultAsync(ct);
        if (string.IsNullOrWhiteSpace(value))
        {
            return new NotificationAdminSettings();
        }
        try
        {
            return JsonSerializer.Deserialize<NotificationAdminSettings>(value, Json) ?? new NotificationAdminSettings();
        }
        catch (JsonException)
        {
            return new NotificationAdminSettings();
        }
    }

    /// <summary>Validates and stores the settings (the caller audits and saves).</summary>
    public async Task<NotificationAdminSettings> SetAsync(NotificationAdminSettingsDto input, CancellationToken ct)
    {
        var ids = input.FailedExtraUserIds.Concat(input.OverdueExtraUserIds).Distinct().ToList();
        var known = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.IsActive && !u.IsExternal).Select(u => u.Id).ToListAsync(ct);
        var v = new Validator();
        v.Require(input.FailedExtraUserIds.All(known.Contains), "failedExtraUserIds", "Choose active DAFA users.");
        v.Require(input.OverdueExtraUserIds.All(known.Contains), "overdueExtraUserIds", "Choose active DAFA users.");
        v.Require(input.FailedExtraUserIds.Count <= 20 && input.OverdueExtraUserIds.Count <= 20, "failedExtraUserIds", "At most 20 extra recipients.");
        v.ThrowIfInvalid();
        var settings = new NotificationAdminSettings
        {
            FailedToSiteManagers = input.FailedToSiteManagers,
            FailedExtraUserIds = input.FailedExtraUserIds.Distinct().ToList(),
            OverdueToSiteManagers = input.OverdueToSiteManagers,
            OverdueExtraUserIds = input.OverdueExtraUserIds.Distinct().ToList()
        };
        var row = await _db.Settings.FirstOrDefaultAsync(s => s.Key == SettingKey, ct);
        if (row is null)
        {
            row = new AppSetting { Id = Guid.NewGuid(), Key = SettingKey };
            _db.Settings.Add(row);
        }
        row.Value = JsonSerializer.Serialize(settings, Json);
        return settings;
    }

    public static NotificationAdminSettingsDto ToDto(NotificationAdminSettings s) => new()
    {
        FailedToSiteManagers = s.FailedToSiteManagers,
        FailedExtraUserIds = s.FailedExtraUserIds,
        OverdueToSiteManagers = s.OverdueToSiteManagers,
        OverdueExtraUserIds = s.OverdueExtraUserIds
    };

    /// <summary>The extra users who are still active internal users (a deactivated one is skipped quietly).</summary>
    public async Task<List<Guid>> ActiveAsync(IEnumerable<Guid> ids, CancellationToken ct)
    {
        var list = ids.Distinct().ToList();
        if (list.Count == 0)
        {
            return list;
        }
        return await _db.Users.AsNoTracking().Where(u => list.Contains(u.Id) && u.IsActive && !u.IsExternal).Select(u => u.Id).ToListAsync(ct);
    }
}
