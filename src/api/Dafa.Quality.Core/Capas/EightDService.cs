using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Capas;

/// <summary>
/// Release 4 (P07): the optional 8D report of a CAPA. Switching it on creates the eight disciplines
/// (D1 team … D8 recognise the team), each with an owner, a due date, a status and a text. D2 starts
/// with the CAPA's problem and D4 is the CAPA's root cause. D1–D7 must be done before the CAPA goes
/// to verification and D8 before it is closed (checked in <see cref="CapaService"/>).
/// </summary>
public sealed class EightDService
{
    public const int Steps = 8;

    private readonly IAppDbContext _db;
    private readonly CapaService _capas;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly RecordNotifier _notifier;

    public EightDService(IAppDbContext db, CapaService capas, AuditService audit, IClock clock, RecordNotifier notifier)
    {
        _db = db;
        _capas = capas;
        _audit = audit;
        _clock = clock;
        _notifier = notifier;
    }

    private DateOnly Today => DateOnly.FromDateTime(_clock.UtcNow);

    /// <summary>English names of the disciplines (audit texts and the CSV).</summary>
    public static string Name(int step) => step switch
    {
        1 => "D1 Team",
        2 => "D2 Problem description",
        3 => "D3 Containment",
        4 => "D4 Root cause",
        5 => "D5 Corrective actions",
        6 => "D6 Implementation and verification",
        7 => "D7 Prevent recurrence",
        8 => "D8 Recognise the team",
        _ => "D" + step
    };

    // ----- Rules (also used by CapaService) -----

    public static bool CanStart(Capa c, AccessProfile p) => !c.EightD && c.Status is CapaStatus.Open or CapaStatus.InProgress && CapaService.CanEdit(c, p);

    public static bool CanStop(Capa c, AccessProfile p, IEnumerable<CapaDiscipline> disciplines) =>
        c.EightD && c.Status is CapaStatus.Open or CapaStatus.InProgress && CapaService.IsManager(c, p) && disciplines.All(d => d.Status != DisciplineStatus.Done);

    /// <summary>
    /// Text and status: the CAPA's owner or a QC manager of the site, or the discipline's owner, while
    /// the CAPA is open or in progress; D8 (recognise the team) also during verification, as it is
    /// done before closing.
    /// </summary>
    public static bool CanEditDiscipline(Capa c, CapaDiscipline d, AccessProfile p) =>
        c.EightD && (c.Status is CapaStatus.Open or CapaStatus.InProgress || (c.Status == CapaStatus.Verification && d.Step == Steps))
        && p.CanSeeSite(c.SiteId) && (CapaService.IsManager(c, p) || c.OwnerId == p.UserId || d.OwnerId == p.UserId);

    /// <summary>Owner, due date and team: the CAPA's owner or a QC manager of the site.</summary>
    public static bool CanAssignDiscipline(Capa c, AccessProfile p) => c.EightD && c.Status is CapaStatus.Open or CapaStatus.InProgress && CapaService.CanEdit(c, p);

    /// <summary>What still blocks verification (D1–D7 done) or closing (D8 done); empty when nothing does.</summary>
    public static List<int> NotDone(IEnumerable<CapaDiscipline> disciplines, int upTo) =>
        Enumerable.Range(1, upTo).Where(step => !disciplines.Any(d => d.Step == step && d.Status == DisciplineStatus.Done)).ToList();

    public static string StepList(IEnumerable<int> steps) => string.Join(", ", steps.Select(s => "D" + s));

    // ----- Operations -----

    public async Task<CapaDto> StartAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await _capas.InternalAsync(ct);
        var capa = await _capas.FindVisibleAsync(id, profile, ct, track: true);
        Guard.Require(CanStart(capa, profile), "Only the CAPA's owner or a QC manager of the site can start an 8D report while the CAPA is open or in progress.");
        CapaService.CheckVersion(capa, input.Version);
        var existing = await _db.CapaDisciplines.Where(d => d.CapaId == capa.Id).ToListAsync(ct);
        foreach (var old in existing)
        {
            _db.CapaDisciplines.Remove(old);
        }
        var today = Today;
        DateOnly Due(int days)
        {
            var due = today.AddDays(days);
            return capa.DueDate >= today && due > capa.DueDate ? capa.DueDate : due;
        }
        var now = _clock.UtcNow;
        for (var step = 1; step <= Steps; step++)
        {
            _db.CapaDisciplines.Add(new CapaDiscipline
            {
                Id = Guid.NewGuid(),
                CapaId = capa.Id,
                Step = step,
                OwnerId = capa.OwnerId,
                // Team and problem in two days, containment in three, root cause in two weeks, the rest by the CAPA's due date.
                DueDate = step switch
                {
                    1 or 2 => Due(2),
                    3 => Due(3),
                    4 => Due(14),
                    _ => capa.DueDate >= today ? capa.DueDate : today
                },
                Text = step switch
                {
                    2 => capa.Problem,
                    4 => capa.RootCause,
                    _ => null
                },
                TeamUserIds = step == 1 ? "|" + capa.OwnerId + "|" : null,
                UpdatedAt = now
            });
        }
        capa.EightD = true;
        capa.UpdatedAt = now;
        _audit.Record("Capa", capa.Id, "8D started", $"CAPA {capa.Number} is worked as an 8D report.", siteId: capa.SiteId);
        await _db.SaveChangesAsync(ct);
        return await _capas.ToDtoAsync(capa, profile, ct);
    }

    public async Task<CapaDto> StopAsync(Guid id, CapaTransitionInput input, CancellationToken ct)
    {
        var profile = await _capas.InternalAsync(ct);
        var capa = await _capas.FindVisibleAsync(id, profile, ct, track: true);
        var disciplines = await _db.CapaDisciplines.Where(d => d.CapaId == capa.Id).ToListAsync(ct);
        Guard.Require(CanStop(capa, profile, disciplines), "Only a QC manager of the site can switch the 8D report off, and only while no discipline is done.");
        CapaService.CheckVersion(capa, input.Version);
        foreach (var d in disciplines)
        {
            _db.CapaDisciplines.Remove(d);
        }
        capa.EightD = false;
        capa.UpdatedAt = _clock.UtcNow;
        _audit.Record("Capa", capa.Id, "8D removed", $"The 8D report of CAPA {capa.Number} was switched off.", siteId: capa.SiteId);
        await _db.SaveChangesAsync(ct);
        return await _capas.ToDtoAsync(capa, profile, ct);
    }

    public async Task<CapaDto> UpdateAsync(Guid id, int step, CapaDisciplineInput input, CancellationToken ct)
    {
        var profile = await _capas.InternalAsync(ct);
        var capa = await _capas.FindVisibleAsync(id, profile, ct, track: true);
        var all = await _db.CapaDisciplines.Where(x => x.CapaId == capa.Id).ToListAsync(ct);
        var d = all.FirstOrDefault(x => x.Step == step) ?? throw new NotFoundException("The 8D discipline was not found.");
        Guard.Require(CanEditDiscipline(capa, d, profile), "You cannot change this discipline now.");
        var assign = CanAssignDiscipline(capa, profile);
        var v = new Validator();
        // Text left out keeps the text; an empty text clears it.
        var text = input.Text is null ? d.Text : string.IsNullOrWhiteSpace(input.Text) ? null : input.Text.Trim();
        v.Require((text ?? "").Length <= 4000, "text", "The text can be at most 4000 characters.");
        var status = d.Status;
        if (input.Status is not null)
        {
            v.Require(Enum.TryParse(input.Status, true, out status) && Enum.IsDefined(status), "status", "Choose not started, in progress or done.");
        }
        var ownerChanged = input.OwnerId is Guid newOwner && newOwner != d.OwnerId;
        var dueChanged = input.DueDate is DateOnly newDue && newDue != d.DueDate;
        var team = input.TeamUserIds?.Distinct().ToList();
        var newTeam = team is null ? d.TeamUserIds : team.Count == 0 ? null : "|" + string.Join("|", team) + "|";
        var teamChanged = step == 1 && team is not null && newTeam != d.TeamUserIds;
        if (ownerChanged || dueChanged || teamChanged)
        {
            Guard.Require(assign, "Only the CAPA's owner or a QC manager of the site can change the owner, due date or team.");
        }
        if (ownerChanged)
        {
            v.Require(await CanOwnAsync(input.OwnerId!.Value, capa.SiteId, ct), "ownerId", "The owner must be an active DAFA user of the site.");
        }
        if (dueChanged)
        {
            v.Require(input.DueDate!.Value >= Today, "dueDate", "The due date cannot be in the past.");
            v.Require(input.DueDate!.Value <= Today.AddYears(2), "dueDate", "The due date can be at most two years ahead.");
        }
        if (teamChanged)
        {
            v.Require(team!.Count <= 30, "teamUserIds", "A team can have at most 30 members.");
            foreach (var member in team)
            {
                if (!await CanOwnAsync(member, capa.SiteId, ct))
                {
                    v.Add("teamUserIds", "Every team member must be an active DAFA user of the site.");
                    break;
                }
            }
        }
        v.ThrowIfInvalid();
        if (status == DisciplineStatus.Done)
        {
            v.Require(text is not null, "text", "Write what was done before marking the discipline done.");
            var members = step == 1 ? (teamChanged ? team! : Ids(d.TeamUserIds)) : new List<Guid>();
            v.Require(step != 1 || members.Count > 0, "teamUserIds", "Name the team before marking D1 done.");
            if (step == 8)
            {
                var open = NotDone(all.Where(x => x.Step < 8), 7);
                v.Require(open.Count == 0, "status", $"D8 is done when D1–D7 are done ({StepList(open)} not yet).");
            }
            v.ThrowIfInvalid();
        }

        var now = _clock.UtcNow;
        var changes = new List<string>();
        if (text != d.Text)
        {
            d.Text = text;
            changes.Add("text");
            if (step == 4 && text is not null)
            {
                // D4 is the CAPA's root cause.
                capa.RootCause = text;
            }
        }
        if (status != d.Status)
        {
            changes.Add("status " + d.Status + " → " + status);
            d.Status = status;
            d.CompletedAt = status == DisciplineStatus.Done ? now : null;
            d.CompletedById = status == DisciplineStatus.Done ? profile.UserId : null;
        }
        if (ownerChanged)
        {
            d.OwnerId = input.OwnerId;
            changes.Add("owner");
        }
        if (dueChanged)
        {
            d.DueDate = input.DueDate;
            changes.Add("due " + input.DueDate!.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        }
        if (teamChanged)
        {
            d.TeamUserIds = newTeam;
            changes.Add("team (" + team!.Count + ")");
        }
        if (changes.Count == 0)
        {
            return await _capas.ToDtoAsync(capa, profile, ct);
        }
        d.UpdatedAt = now;
        // Any change of the report is a change of the CAPA (its version and the other pages refresh).
        capa.UpdatedAt = now;
        capa.Version = Guid.NewGuid();
        _audit.Record("Capa", capa.Id, status == DisciplineStatus.Done && changes.Any(c => c.StartsWith("status", StringComparison.Ordinal)) ? "8D discipline done" : "8D changed",
            $"{Name(step)}: {string.Join(", ", changes)}.", Array.Empty<AuditChange>(), capa.SiteId);
        if (ownerChanged)
        {
            await _notifier.DisciplineAssignedAsync(capa, d, profile, ct);
        }
        await _db.SaveChangesAsync(ct);
        return await _capas.ToDtoAsync(capa, profile, ct);
    }

    public static List<Guid> Ids(string? value) =>
        (value ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).Select(x => Guid.TryParse(x, out var g) ? g : Guid.Empty).Where(g => g != Guid.Empty).ToList();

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
}
