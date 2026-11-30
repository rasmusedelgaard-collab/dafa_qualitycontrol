using System.Text.Json;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Flow;

/// <summary>Release 4 (P06): which inspection types use the ISO 2859-1 switching rules.</summary>
public sealed class SwitchingSettings
{
    /// <summary>False until an admin saves: then the built-in default applies (incoming goods on).</summary>
    public bool Saved { get; set; }
    public List<Guid> EnabledTypeIds { get; set; } = new();
    /// <summary>Types for which the QC department has approved reduced inspection (ISO 2859-1 9.3.3 c).</summary>
    public List<Guid> ReducedTypeIds { get; set; } = new();
    /// <summary>"Production steady": at most this many days between two lots; a longer gap ends reduced inspection.</summary>
    public int MaxGapDays { get; set; } = 90;
}

/// <summary>Release 4 (P22): when a second approval is needed and who gives it.</summary>
public sealed class ApprovalRules
{
    /// <summary>The approver gave a better result than the computed one (e.g. Fail → Conditional pass).</summary>
    public bool OverrideToBetter { get; set; } = true;
    /// <summary>The inspection has a Critical defect.</summary>
    public bool CriticalDefect { get; set; }
    /// <summary>A defect has the disposition "Use as is".</summary>
    public bool UseAsIs { get; set; } = true;
    /// <summary>Concessions need a second approval.</summary>
    public bool Concession { get; set; } = true;
    /// <summary>Role: users with <see cref="ApproverRole"/> who can see the site; Users: the named users.</summary>
    public string ApproverMode { get; set; } = "Role";
    public string ApproverRole { get; set; } = "QcManager";
    public List<Guid> ApproverUserIds { get; set; } = new();
}

/// <summary>Reasons (rule ids) a second approval is needed.</summary>
public static class SecondApprovalReasons
{
    public const string Override = "Override";
    public const string Critical = "Critical";
    public const string UseAsIs = "UseAsIs";
    public const string Concession = "Concession";

    private static int Rank(InspectionResult r) => r switch
    {
        InspectionResult.Pass => 3,
        InspectionResult.ConditionalPass => 2,
        InspectionResult.Fail => 1,
        _ => 0
    };

    /// <summary>The rules that apply to an approval with the given result (empty: one approval is enough).</summary>
    public static List<string> For(ApprovalRules rules, InspectionResult computed, InspectionResult given, IEnumerable<Defect> defects)
    {
        var list = defects.ToList();
        var reasons = new List<string>();
        if (rules.OverrideToBetter && computed != InspectionResult.None && Rank(given) > Rank(computed))
        {
            reasons.Add(Override);
        }
        if (rules.CriticalDefect && list.Any(d => d.Severity == Severity.Critical))
        {
            reasons.Add(Critical);
        }
        if (rules.UseAsIs && list.Any(d => d.Disposition == Disposition.UseAsIs))
        {
            reasons.Add(UseAsIs);
        }
        return reasons;
    }
}

/// <summary>
/// Release 4, batch F: the admin settings of the inspection flow (switching rules, approval rules,
/// NCR review boards), kept as AppSettings like the other admin settings.
/// </summary>
public sealed class FlowSettingsService
{
    public const string SwitchingKey = "sampling.switching";
    public const string ApprovalKey = "approvals.rules";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly string[] ApproverRoles = { "QcManager", "Management", "Admin" };

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;

    public FlowSettingsService(IAppDbContext db, ICurrentUser currentUser, AuditService audit)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
    }

    private async Task<T?> ReadAsync<T>(string key, CancellationToken ct) where T : class
    {
        var value = await _db.Settings.AsNoTracking().Where(s => s.Key == key).Select(s => s.Value).FirstOrDefaultAsync(ct);
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }
        try
        {
            return JsonSerializer.Deserialize<T>(value, Json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private async Task WriteAsync<T>(string key, T value, CancellationToken ct)
    {
        var row = await _db.Settings.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (row is null)
        {
            row = new AppSetting { Id = Guid.NewGuid(), Key = key };
            _db.Settings.Add(row);
        }
        row.Value = JsonSerializer.Serialize(value, Json);
    }

    /// <summary>The switching settings; until an admin saves them, switching is on for incoming goods.</summary>
    public async Task<SwitchingSettings> SwitchingAsync(CancellationToken ct)
    {
        var stored = await ReadAsync<SwitchingSettings>(SwitchingKey, ct);
        if (stored is { Saved: true })
        {
            return stored;
        }
        var incoming = await _db.InspectionTypes.AsNoTracking().Where(t => t.Code == "Incoming").Select(t => t.Id).ToListAsync(ct);
        return new SwitchingSettings { Saved = false, EnabledTypeIds = incoming, MaxGapDays = 90 };
    }

    public async Task<ApprovalRules> ApprovalRulesAsync(CancellationToken ct) =>
        await ReadAsync<ApprovalRules>(ApprovalKey, ct) ?? new ApprovalRules();

    private async Task<AccessProfile> AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can change these settings.");
        return profile;
    }

    public async Task<FlowSettingsDto> GetAsync(CancellationToken ct)
    {
        await AdminAsync(ct);
        return await ToDtoAsync(ct);
    }

    private async Task<FlowSettingsDto> ToDtoAsync(CancellationToken ct)
    {
        var switching = await SwitchingAsync(ct);
        var rules = await ApprovalRulesAsync(ct);
        var members = await _db.NcrBoardMembers.AsNoTracking().ToListAsync(ct);
        return new FlowSettingsDto
        {
            Switching = new SwitchingSettingsDto { EnabledTypeIds = switching.EnabledTypeIds, ReducedTypeIds = switching.ReducedTypeIds, MaxGapDays = switching.MaxGapDays },
            Approvals = new ApprovalRulesDto
            {
                OverrideToBetter = rules.OverrideToBetter,
                CriticalDefect = rules.CriticalDefect,
                UseAsIs = rules.UseAsIs,
                Concession = rules.Concession,
                ApproverMode = rules.ApproverMode,
                ApproverRole = rules.ApproverRole,
                ApproverUserIds = rules.ApproverUserIds
            },
            Boards = members.GroupBy(m => m.SiteId).Select(g => new NcrBoardDto
            {
                SiteId = g.Key,
                Members = g.Select(m => new NcrBoardMemberDto { Role = m.Role.ToString(), UserId = m.UserId }).ToList()
            }).ToList()
        };
    }

    public async Task<FlowSettingsDto> SaveSwitchingAsync(SwitchingSettingsDto input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var types = await _db.InspectionTypes.AsNoTracking().Select(t => t.Id).ToListAsync(ct);
        var v = new Validator();
        v.Require(input.EnabledTypeIds.All(types.Contains) && input.ReducedTypeIds.All(types.Contains), "enabledTypeIds", "Unknown inspection type.");
        v.Require(input.MaxGapDays is >= 1 and <= 730, "maxGapDays", "Give 1 to 730 days.");
        v.ThrowIfInvalid();
        var value = new SwitchingSettings
        {
            Saved = true,
            EnabledTypeIds = input.EnabledTypeIds.Distinct().ToList(),
            ReducedTypeIds = input.ReducedTypeIds.Distinct().ToList(),
            MaxGapDays = input.MaxGapDays
        };
        await WriteAsync(SwitchingKey, value, ct);
        _audit.Record("Setting", null, "Switching rules changed", $"AQL switching on for {value.EnabledTypeIds.Count} inspection type(s), reduced inspection allowed for {value.ReducedTypeIds.Count}, production steady within {value.MaxGapDays} days.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(ct);
    }

    public async Task<FlowSettingsDto> SaveApprovalRulesAsync(ApprovalRulesDto input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var v = new Validator();
        v.Require(input.ApproverMode is "Role" or "Users", "approverMode", "Choose Role or Users.");
        v.Require(ApproverRoles.Contains(input.ApproverRole), "approverRole", "Choose QcManager, Management or Admin.");
        var ids = input.ApproverUserIds.Distinct().ToList();
        var known = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.IsActive && !u.IsExternal).Select(u => u.Id).ToListAsync(ct);
        v.Require(ids.All(known.Contains), "approverUserIds", "Choose active DAFA users.");
        v.Require(ids.Count <= 20, "approverUserIds", "At most 20 second approvers.");
        v.Require(input.ApproverMode != "Users" || ids.Count > 0, "approverUserIds", "Choose at least one second approver.");
        v.ThrowIfInvalid();
        var value = new ApprovalRules
        {
            OverrideToBetter = input.OverrideToBetter,
            CriticalDefect = input.CriticalDefect,
            UseAsIs = input.UseAsIs,
            Concession = input.Concession,
            ApproverMode = input.ApproverMode,
            ApproverRole = input.ApproverRole,
            ApproverUserIds = ids
        };
        await WriteAsync(ApprovalKey, value, ct);
        var on = new[] { (value.OverrideToBetter, "result overridden to a better one"), (value.CriticalDefect, "critical defect"), (value.UseAsIs, "use as is"), (value.Concession, "concession") }
            .Where(x => x.Item1).Select(x => x.Item2).ToList();
        _audit.Record("Setting", null, "Approval rules changed", $"Second approval for: {(on.Count == 0 ? "nothing" : string.Join(", ", on))}. Second approver: {(value.ApproverMode == "Users" ? ids.Count + " named user(s)" : "role " + value.ApproverRole)}.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(ct);
    }

    public async Task<FlowSettingsDto> SaveBoardAsync(NcrBoardDto input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var v = new Validator();
        v.Require(await _db.Sites.AnyAsync(s => s.Id == input.SiteId, ct), "siteId", "Unknown site.");
        var ids = input.Members.Select(m => m.UserId).Distinct().ToList();
        var users = await _db.Users.AsNoTracking().Where(u => ids.Contains(u.Id) && u.IsActive && !u.IsExternal).Select(u => u.Id).ToListAsync(ct);
        v.Require(ids.All(users.Contains), "members", "Choose active DAFA users.");
        v.Require(input.Members.All(m => Enum.TryParse<BoardRole>(m.Role, true, out _)), "members", "Board roles are Quality, Production and Purchasing.");
        v.Require(input.Members.Count <= 30, "members", "At most 30 board members per site.");
        v.ThrowIfInvalid();
        var old = await _db.NcrBoardMembers.Where(m => m.SiteId == input.SiteId).ToListAsync(ct);
        _db.NcrBoardMembers.RemoveRange(old);
        foreach (var m in input.Members.Select(m => (Role: Enum.Parse<BoardRole>(m.Role, true), m.UserId)).Distinct())
        {
            _db.NcrBoardMembers.Add(new NcrBoardMember { Id = Guid.NewGuid(), SiteId = input.SiteId, Role = m.Role, UserId = m.UserId });
        }
        var code = await _db.Sites.AsNoTracking().Where(s => s.Id == input.SiteId).Select(s => s.Code).FirstAsync(ct);
        _audit.Record("Site", input.SiteId, "NCR board changed", $"NCR review board of {code}: {input.Members.Count} member(s).", siteId: input.SiteId);
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(ct);
    }

    // ----- Who gives a second approval -----

    /// <summary>Whether the user may give the second approval at the site (never the first approver).</summary>
    public static bool IsSecondApprover(ApprovalRules rules, AccessProfile p, Guid siteId, Guid? firstApproverId)
    {
        if (p.IsExternal || !p.CanSeeSite(siteId) || p.UserId == firstApproverId)
        {
            return false;
        }
        if (p.IsAdmin)
        {
            return true;
        }
        return rules.ApproverMode == "Users"
            ? rules.ApproverUserIds.Contains(p.UserId)
            : Enum.TryParse<AppRole>(rules.ApproverRole, out var role) && p.Has(role);
    }

    /// <summary>Active internal users who may give the second approval at the site (for notifications).</summary>
    public async Task<List<Guid>> SecondApproversAsync(ApprovalRules rules, Guid siteId, Guid? firstApproverId, CancellationToken ct)
    {
        var siteUsers = await _db.UserSites.AsNoTracking().Where(us => us.SiteId == siteId).Select(us => us.UserId).ToListAsync(ct);
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal).ToListAsync(ct);
        var result = new List<Guid>();
        foreach (var u in users)
        {
            if (u.Id == firstApproverId)
            {
                continue;
            }
            var seesAll = u.Roles.Has(AppRole.Admin) || u.Roles.Has(AppRole.Management);
            if (!seesAll && !siteUsers.Contains(u.Id))
            {
                continue;
            }
            var eligible = rules.ApproverMode == "Users"
                ? rules.ApproverUserIds.Contains(u.Id)
                : Enum.TryParse<AppRole>(rules.ApproverRole, out var role) && u.Roles.Has(role);
            if (eligible)
            {
                result.Add(u.Id);
            }
        }
        return result;
    }
}
