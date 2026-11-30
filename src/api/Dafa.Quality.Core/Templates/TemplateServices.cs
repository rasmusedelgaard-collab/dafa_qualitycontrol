using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Templates;

/// <summary>Sample sizes from a template's sampling settings and a lot size.</summary>
public static class SamplingCalculator
{
    public static SamplingResultDto Compute(SamplingSettingsDto s, int lotSize) => Compute(s, lotSize, null);

    /// <summary>
    /// With a severity (Release 4, P06: the supplier's switching state) the AQL plans use it instead
    /// of the template's fixed normal/tightened choice.
    /// </summary>
    public static SamplingResultDto Compute(SamplingSettingsDto s, int lotSize, Domain.AqlSeverity? severity)
    {
        var lot = Math.Max(0, lotSize);
        var result = new SamplingResultDto { Method = s.Method, LotSize = lot };
        var effective = severity ?? (s.AqlTightened ? Domain.AqlSeverity.Tightened : Domain.AqlSeverity.Normal);
        switch (s.Method)
        {
            case "Fixed":
                result.SampleSize = Math.Min(Math.Max(1, s.FixedSampleSize ?? 1), Math.Max(lot, 1));
                break;
            case "Percent":
                result.SampleSize = Math.Min(Math.Max(1, (int)Math.Ceiling(lot * (s.SamplePercent ?? 0) / 100m)), Math.Max(lot, 1));
                break;
            case "Hundred":
                result.SampleSize = Math.Max(lot, 1);
                break;
            case "Aql":
                foreach (var (level, aql) in new[] { ("Critical", s.AqlCritical), ("Major", s.AqlMajor), ("Minor", s.AqlMinor) })
                {
                    if (aql is not decimal value || !Aql.IsTableValue(value))
                    {
                        continue;
                    }
                    var plan = Aql.Plan(Math.Max(lot, 1), s.AqlLevel, value, effective);
                    result.Plans.Add(new SamplingPlanDto { Severity = level, Aql = value, CodeLetter = plan.CodeLetter, SampleSize = plan.SampleSize, Accept = plan.Accept, Reject = plan.Reject });
                }
                // One sample for the whole inspection: the largest the major/minor plans ask for.
                // Critical nonconformities are zero-acceptance on that sample (Ac 0, Re 1), so a
                // small critical AQL does not multiply the sample size.
                var normal = result.Plans.Where(p => p.Severity != "Critical").ToList();
                if (normal.Count > 0)
                {
                    var n = normal.Max(p => p.SampleSize);
                    foreach (var p in result.Plans.Where(p => p.Severity == "Critical"))
                    {
                        p.SampleSize = n;
                        p.Accept = 0;
                        p.Reject = 1;
                    }
                }
                result.SampleSize = result.Plans.Count == 0 ? null : result.Plans.Max(p => p.SampleSize);
                result.Severity = effective.ToString();
                result.Switching = severity is not null;
                break;
            default:
                result.Method = "None";
                break;
        }
        return result;
    }
}

/// <summary>
/// Checklist templates with versions. A family (FamilyId) has at most one draft and one published
/// version; publishing a draft retires the previous published version. Published versions never
/// change. Admins (the QC department) maintain them; every internal user reads published ones.
/// </summary>
public sealed class TemplateService
{
    private static readonly string[] Methods = { "None", "Fixed", "Percent", "Hundred", "Aql" };
    private static readonly string[] Severities = { "Critical", "Major", "Minor" };

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;

    public TemplateService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
    }

    public async Task<List<TemplateSummaryDto>> ListAsync(CancellationToken ct)
    {
        var profile = await ReaderAsync(ct);
        var query = _db.Templates.AsNoTracking();
        if (!profile.IsAdmin)
        {
            query = query.Where(t => t.Status == TemplateStatus.Published);
        }
        var rows = await query.OrderBy(t => t.Name).ThenByDescending(t => t.Version).ToListAsync(ct);
        var names = await UserNamesAsync(rows.Select(r => r.PublishedById), ct);
        var used = profile.IsAdmin
            ? await _db.Inspections.AsNoTracking().GroupBy(i => i.TemplateFamilyId).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.Count, ct)
            : new Dictionary<Guid, int>();
        return rows.Select(t => new TemplateSummaryDto
        {
            Id = t.Id,
            FamilyId = t.FamilyId,
            Version = t.Version,
            Status = t.Status.ToString(),
            Name = t.Name,
            Description = t.Description,
            InspectionTypeIds = Ids(t.InspectionTypeIds),
            ProductTypeIds = Ids(t.ProductTypeIds),
            Sampling = t.Sampling.ToString(),
            ItemCount = TemplateContent.Parse(t.ContentJson).AllItems.Count(),
            CreatedAt = t.CreatedAt,
            PublishedAt = t.PublishedAt,
            PublishedByName = t.PublishedById is Guid p && names.TryGetValue(p, out var n) ? n : null,
            InspectionCount = used.TryGetValue(t.FamilyId, out var c) ? c : 0
        }).ToList();
    }

    public async Task<TemplateDto> GetAsync(Guid id, CancellationToken ct)
    {
        var profile = await ReaderAsync(ct);
        var t = await _db.Templates.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("The checklist was not found.");
        if (!profile.IsAdmin && t.Status != TemplateStatus.Published)
        {
            throw new NotFoundException("The checklist was not found.");
        }
        return await ToDtoAsync(t, ct);
    }

    /// <summary>Published templates for an inspection type and product type; product-specific ones first.</summary>
    public async Task<List<TemplateSummaryDto>> MatchAsync(Guid inspectionTypeId, string? productTypeCode, CancellationToken ct)
    {
        var all = await ListAsync(ct);
        Guid? productTypeId = null;
        if (!string.IsNullOrWhiteSpace(productTypeCode))
        {
            var code = productTypeCode.Trim().ToUpperInvariant();
            productTypeId = await _db.ProductTypes.Where(p => p.Code == code).Select(p => (Guid?)p.Id).FirstOrDefaultAsync(ct);
        }
        return all.Where(t => t.Status == "Published" && t.InspectionTypeIds.Contains(inspectionTypeId))
            .Where(t => t.ProductTypeIds.Count == 0 || (productTypeId is Guid pid && t.ProductTypeIds.Contains(pid)))
            .OrderBy(t => t.ProductTypeIds.Count == 0 ? 1 : 0).ThenBy(t => t.Name)
            .ToList();
    }

    public async Task<TemplateDto> CreateAsync(TemplateInput input, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var clean = await ValidateAsync(input, publishing: false, ct);
        var t = new ChecklistTemplate { Id = Guid.NewGuid(), FamilyId = Guid.NewGuid(), Version = 1, Status = TemplateStatus.Draft, CreatedAt = _clock.UtcNow, CreatedById = profile.UserId };
        Apply(t, input, clean);
        _db.Templates.Add(t);
        _audit.Record("Template", t.Id, "Created", $"Checklist '{t.Name}' created.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(t, ct);
    }

    public async Task<TemplateDto> UpdateAsync(Guid id, TemplateInput input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var t = await FindAsync(id, ct);
        if (t.Status != TemplateStatus.Draft)
        {
            throw new ConflictException("Only a draft can be changed. Start a new version to change a published checklist.");
        }
        var clean = await ValidateAsync(input, publishing: false, ct);
        Apply(t, input, clean);
        _audit.Record("Template", t.Id, "Updated", $"Checklist '{t.Name}' v{t.Version} draft saved.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(t, ct);
    }

    public async Task<TemplateDto> PublishAsync(Guid id, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var t = await FindAsync(id, ct);
        if (t.Status != TemplateStatus.Draft)
        {
            throw new ConflictException("Only a draft can be published.");
        }
        await ValidateAsync(ToInput(t), publishing: true, ct);
        var previous = await _db.Templates.Where(x => x.FamilyId == t.FamilyId && x.Status == TemplateStatus.Published).ToListAsync(ct);
        foreach (var p in previous)
        {
            p.Status = TemplateStatus.Retired;
        }
        t.Status = TemplateStatus.Published;
        t.PublishedAt = _clock.UtcNow;
        t.PublishedById = profile.UserId;
        _audit.Record("Template", t.Id, "Published", $"Checklist '{t.Name}' v{t.Version} published.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(t, ct);
    }

    public async Task<TemplateDto> NewVersionAsync(Guid id, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var source = await FindAsync(id, ct);
        var family = await _db.Templates.Where(x => x.FamilyId == source.FamilyId).ToListAsync(ct);
        if (family.Any(x => x.Status == TemplateStatus.Draft))
        {
            throw new ConflictException("This checklist already has a draft. Open the draft instead.");
        }
        var draft = Copy(source, source.FamilyId, family.Max(x => x.Version) + 1, source.Name, profile.UserId);
        _db.Templates.Add(draft);
        _audit.Record("Template", draft.Id, "Created", $"Checklist '{draft.Name}' v{draft.Version} draft started.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(draft, ct);
    }

    public async Task<TemplateDto> CopyAsync(Guid id, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var source = await FindAsync(id, ct);
        var copy = Copy(source, Guid.NewGuid(), 1, Clip("Copy of " + source.Name, 200), profile.UserId);
        _db.Templates.Add(copy);
        _audit.Record("Template", copy.Id, "Created", $"Checklist '{copy.Name}' copied from '{source.Name}' v{source.Version}.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(copy, ct);
    }

    public async Task<TemplateDto> RetireAsync(Guid id, CancellationToken ct)
    {
        await AdminAsync(ct);
        var t = await FindAsync(id, ct);
        if (t.Status != TemplateStatus.Published)
        {
            throw new ConflictException("Only a published checklist can be retired.");
        }
        t.Status = TemplateStatus.Retired;
        _audit.Record("Template", t.Id, "Retired", $"Checklist '{t.Name}' v{t.Version} retired.");
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(t, ct);
    }

    public async Task DeleteDraftAsync(Guid id, CancellationToken ct)
    {
        await AdminAsync(ct);
        var t = await FindAsync(id, ct);
        if (t.Status != TemplateStatus.Draft)
        {
            throw new ConflictException("Only a draft can be deleted. Retire a published checklist instead.");
        }
        _db.Templates.Remove(t);
        _audit.Record("Template", t.Id, "Deleted", $"Draft of checklist '{t.Name}' v{t.Version} deleted.");
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>
    /// Release 4 (B8): deletes every version of a checklist that no inspection has used. A checklist
    /// that has been used keeps its versions (retire it or start a new version); only its draft can go.
    /// </summary>
    public async Task<int> DeleteUnusedAsync(Guid id, CancellationToken ct)
    {
        await AdminAsync(ct);
        var t = await FindAsync(id, ct);
        var used = await _db.Inspections.CountAsync(i => i.TemplateFamilyId == t.FamilyId, ct);
        if (used > 0)
        {
            throw new ConflictException($"This checklist was used by {(used == 1 ? "1 inspection" : used + " inspections")}, so it cannot be deleted. Retire it instead.");
        }
        var versions = await _db.Templates.Where(x => x.FamilyId == t.FamilyId).ToListAsync(ct);
        _db.Templates.RemoveRange(versions);
        _audit.Record("Template", t.Id, "Deleted", $"Checklist '{t.Name}' deleted with {(versions.Count == 1 ? "its only version" : "all " + versions.Count + " versions")} (never used by an inspection).", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        return versions.Count;
    }

    public async Task<SamplingResultDto> PreviewSamplingAsync(SamplingPreviewQuery q, CancellationToken ct)
    {
        await ReaderAsync(ct);
        var settings = new SamplingSettingsDto
        {
            Method = q.Method, FixedSampleSize = q.FixedSampleSize, SamplePercent = q.SamplePercent, AqlLevel = q.AqlLevel,
            AqlTightened = q.AqlTightened, AqlCritical = q.AqlCritical, AqlMajor = q.AqlMajor, AqlMinor = q.AqlMinor
        };
        var v = new Validator();
        v.Require(q.LotSize is > 0 and <= 100_000_000, "lotSize", "Lot size must be between 1 and 100,000,000.");
        ValidateSampling(settings, v, publishing: false);
        v.ThrowIfInvalid();
        return SamplingCalculator.Compute(settings, q.LotSize);
    }

    // ----- helpers -----

    private async Task<AccessProfile> ReaderAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Checklists are internal.");
        return profile;
    }

    private async Task<AccessProfile> AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can change checklists.");
        return profile;
    }

    private async Task<ChecklistTemplate> FindAsync(Guid id, CancellationToken ct) =>
        await _db.Templates.FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("The checklist was not found.");

    private sealed record Clean(TemplateContent Content);

    /// <summary>Checks the input and returns cleaned content (ids filled in, texts trimmed).</summary>
    private async Task<Clean> ValidateAsync(TemplateInput input, bool publishing, CancellationToken ct)
    {
        var v = new Validator();
        v.RequireText(input.Name, "name", "Name", 200);
        v.Require((input.Description ?? "").Length <= 1000, "description", "Description can be at most 1000 characters.");
        var typeIds = await _db.InspectionTypes.Select(t => t.Id).ToListAsync(ct);
        var productIds = await _db.ProductTypes.Select(t => t.Id).ToListAsync(ct);
        v.Require(input.InspectionTypeIds.All(typeIds.Contains), "inspectionTypeIds", "Unknown inspection type.");
        v.Require(input.ProductTypeIds.All(productIds.Contains), "productTypeIds", "Unknown product type.");
        if (publishing)
        {
            v.Require(input.InspectionTypeIds.Count > 0, "inspectionTypeIds", "Choose at least one inspection type.");
        }
        ValidateSampling(input.Sampling, v, publishing);

        var content = new TemplateContent();
        var sections = input.Content?.Sections ?? new List<TemplateSection>();
        v.Require(sections.Count <= 50, "content", "A checklist can have at most 50 sections.");
        v.Require(sections.Sum(s => s.Items?.Count ?? 0) <= 500, "content", "A checklist can have at most 500 items.");
        if (publishing)
        {
            v.Require(sections.Any(s => s.Items?.Count > 0), "content", "Add at least one item before publishing.");
        }
        // Release 4 (P13): the result rule and the pass mark.
        var scoring = input.Content?.Scoring ?? new TemplateScoring();
        v.Require(ResultRules.All.Contains(scoring.Rule), "content.scoring.rule", "Choose how the result is decided.");
        if (ResultRules.UsesScore(scoring.Rule))
        {
            v.Require(scoring.PassPercent is >= 0 and <= 100, "content.scoring.passPercent", "Give the pass mark in percent (0 to 100).");
        }
        content.Scoring = new TemplateScoring
        {
            Rule = ResultRules.All.Contains(scoring.Rule) ? scoring.Rule : ResultRules.Defects,
            PassPercent = ResultRules.UsesScore(scoring.Rule) ? scoring.PassPercent : null
        };
        var rules = new List<(string Field, int Section, int Order, TemplateItem Item)>();
        var order = 0;
        var usedIds = new HashSet<string>(StringComparer.Ordinal);
        for (var si = 0; si < sections.Count && si < 50; si++)
        {
            var s = sections[si];
            var field = $"content.sections.{si}";
            v.Require(!string.IsNullOrWhiteSpace(s.Title?.En), field + ".title.en", "Section title (English) is required.");
            v.Require(s.Weight is >= 0 and <= 100, field + ".weight", "Section weight must be between 0 and 100.");
            var section = new TemplateSection { Id = NewId(s.Id), Title = CleanText(s.Title), Weight = Math.Clamp(s.Weight, 0, 100) };
            var items = s.Items ?? new List<TemplateItem>();
            for (var ii = 0; ii < items.Count && ii < 500; ii++)
            {
                var item = items[ii];
                var f = $"{field}.items.{ii}";
                if (item.Type == ItemTypes.Photo)
                {
                    v.Add(f + ".type", "Photo is no longer an answer type. Every item can take photos; tick \"Photo required\" or use an information item.");
                }
                else
                {
                    v.Require(ItemTypes.All.Contains(item.Type), f + ".type", "Unknown answer type.");
                }
                v.Require(!string.IsNullOrWhiteSpace(item.Text?.En), f + ".text.en", "Question (English) is required.");
                v.Require(Severities.Contains(item.Severity), f + ".severity", "Severity must be Critical, Major or Minor.");
                v.Require(item.Points is >= 0 and <= 1000, f + ".points", "Points must be between 0 and 1000.");
                var type = item.Type;
                var specKey = type == ItemTypes.Measurement && !string.IsNullOrWhiteSpace(item.SpecKey) ? item.SpecKey.Trim().ToUpperInvariant() : null;
                if (type == ItemTypes.Measurement)
                {
                    v.Require(specKey is not null || item.Min is not null || item.Max is not null, f + ".min", "Give a lower or an upper limit, or take the limits from the product type's specification.");
                    v.Require(specKey is null || specKey.Length <= 32, f + ".specKey", "The characteristic key can be at most 32 characters.");
                }
                if (type is ItemTypes.Measurement or ItemTypes.Number or ItemTypes.Counter)
                {
                    v.Require(item.Min is null || item.Max is null || item.Min <= item.Max, f + ".max", "The upper limit must be at least the lower limit.");
                }
                int? scaleMin = null, scaleMax = null;
                decimal? step = null, threshold = null;
                if (ItemTypes.IsGraded(type))
                {
                    switch (type)
                    {
                        case ItemTypes.Rating:
                            scaleMin = 1;
                            scaleMax = item.ScaleMax ?? 5;
                            v.Require(scaleMax is >= 3 and <= 10, f + ".scaleMax", "A rating has 3 to 10 stars.");
                            break;
                        case ItemTypes.Scale:
                            scaleMin = item.ScaleMin ?? 1;
                            scaleMax = item.ScaleMax ?? 10;
                            v.Require(scaleMin is >= 0 and <= 1, f + ".scaleMin", "A scale starts at 0 or 1.");
                            v.Require(scaleMax > scaleMin && scaleMax - scaleMin <= 10, f + ".scaleMax", "A scale has 2 to 11 buttons (e.g. 1 to 10).");
                            break;
                        default:
                            scaleMin = item.ScaleMin ?? 0;
                            scaleMax = item.ScaleMax ?? 10;
                            step = item.Step ?? 1;
                            v.Require(scaleMax > scaleMin && scaleMin >= -1000 && scaleMax <= 1000, f + ".scaleMax", "The slider needs a start below its end (between -1000 and 1000).");
                            v.Require(step > 0 && scaleMax > scaleMin && (scaleMax - scaleMin) / step <= 100 && (scaleMax - scaleMin) % step == 0, f + ".step", "The step must divide the range into at most 100 steps.");
                            break;
                    }
                    threshold = item.PassThreshold;
                    v.Require(threshold is null || (threshold >= scaleMin && threshold <= scaleMax), f + ".passThreshold", "The pass mark must be within the range.");
                }
                var choices = item.Choices ?? new List<TemplateChoice>();
                List<TemplateChoice> cleanChoices = new();
                if (type is ItemTypes.SingleChoice or ItemTypes.MultiChoice)
                {
                    v.Require(choices.Count >= 2, f + ".choices", "Give at least two choices.");
                    v.Require(choices.Count <= 30, f + ".choices", "Give at most 30 choices.");
                    v.Require(choices.All(c => !string.IsNullOrWhiteSpace(c.Text?.En)), f + ".choices", "Every choice needs an English text.");
                    cleanChoices = choices.Take(30).Select(c => new TemplateChoice { Id = NewId(c.Id), Text = CleanText(c.Text), IsFail = c.IsFail }).ToList();
                }
                else if (type == ItemTypes.YesNo)
                {
                    cleanChoices = YesNoChoices(choices);
                }
                var id = NewId(item.Id);
                if (!usedIds.Add(id))
                {
                    id = NewId(null);
                    usedIds.Add(id);
                }
                var clean = new TemplateItem
                {
                    Id = id,
                    Type = type,
                    Text = CleanText(item.Text),
                    Help = item.Help is null || string.IsNullOrWhiteSpace(item.Help.En) ? null : CleanText(item.Help),
                    Required = type != ItemTypes.Info && item.Required,
                    PhotoOnFail = type != ItemTypes.Info && item.PhotoOnFail,
                    PhotoRequired = item.PhotoRequired,
                    Severity = item.Severity,
                    Nominal = type == ItemTypes.Measurement ? item.Nominal : null,
                    Min = type is ItemTypes.Measurement or ItemTypes.Number or ItemTypes.Counter ? item.Min : null,
                    Max = type is ItemTypes.Measurement or ItemTypes.Number or ItemTypes.Counter ? item.Max : null,
                    Unit = type is ItemTypes.Measurement or ItemTypes.Number or ItemTypes.Counter ? Clip(item.Unit?.Trim() ?? "", 16) : null,
                    SpecKey = specKey,
                    ScaleMin = scaleMin,
                    ScaleMax = scaleMax,
                    Step = step,
                    PassThreshold = threshold,
                    LowLabel = type is ItemTypes.Scale or ItemTypes.Slider && item.LowLabel is not null && !string.IsNullOrWhiteSpace(item.LowLabel.En) ? CleanText(item.LowLabel) : null,
                    HighLabel = type is ItemTypes.Scale or ItemTypes.Slider && item.HighLabel is not null && !string.IsNullOrWhiteSpace(item.HighLabel.En) ? CleanText(item.HighLabel) : null,
                    Choices = cleanChoices,
                    Points = ItemTypes.IsScored(type) ? Math.Clamp(item.Points, 0, 1000) : 0,
                    Rules = item.Rules ?? new List<ItemRule>(),
                    HowToCheck = item.HowToCheck is { } how && how.DocumentId != Guid.Empty ? new HowToCheckRef { DocumentId = how.DocumentId, Page = how.Page } : null
                };
                if (clean.HowToCheck is { } howTo)
                {
                    v.Require(howTo.Page is >= 1 and <= 999, f + ".howToCheck", "Give a page between 1 and 999.");
                    v.Require(await _db.Documents.AnyAsync(d => d.Id == howTo.DocumentId && d.RetiredAt == null, ct), f + ".howToCheck", "The instruction document was not found or is retired.");
                }
                section.Items.Add(clean);
                rules.Add((f, si, order++, clean));
            }
            content.Sections.Add(section);
        }
        ValidateRules(content, rules, v, await InternalUserIdsAsync(rules.SelectMany(r => r.Item.Rules).SelectMany(r => r.NotifyUserIds ?? new List<Guid>()), ct));
        v.ThrowIfInvalid();
        return new Clean(content);
    }

    /// <summary>Yes and No, keeping the editor's texts and which answer fails (No by default).</summary>
    internal static List<TemplateChoice> YesNoChoices(IReadOnlyCollection<TemplateChoice> given)
    {
        var yes = given.FirstOrDefault(c => c.Id == "yes");
        var no = given.FirstOrDefault(c => c.Id == "no");
        TextDto Text(TemplateChoice? c, TextDto fallback) => c is null || string.IsNullOrWhiteSpace(c.Text?.En) ? fallback : CleanText(c.Text);
        return new List<TemplateChoice>
        {
            new() { Id = "yes", Text = Text(yes, new TextDto { En = "Yes", Da = "Ja", Pl = "Tak", It = "Sì" }), IsFail = yes?.IsFail ?? false },
            new() { Id = "no", Text = Text(no, new TextDto { En = "No", Da = "Nej", Pl = "Nie", It = "No" }), IsFail = no?.IsFail ?? (yes is null || !yes.IsFail) }
        };
    }

    private async Task<HashSet<Guid>> InternalUserIdsAsync(IEnumerable<Guid> ids, CancellationToken ct)
    {
        var list = ids.Distinct().ToList();
        if (list.Count == 0)
        {
            return new HashSet<Guid>();
        }
        return (await _db.Users.AsNoTracking().Where(u => list.Contains(u.Id) && u.IsActive && !u.IsExternal).Select(u => u.Id).ToListAsync(ct)).ToHashSet();
    }

    /// <summary>
    /// Release 4 (P10): checks and cleans the rules. A condition must suit the item's answer type;
    /// a rule must do something; follow-up items and skipped sections must come later in the
    /// checklist (so the checklist reads top to bottom and rules cannot loop).
    /// </summary>
    private static void ValidateRules(TemplateContent content, List<(string Field, int Section, int Order, TemplateItem Item)> items, Validator v, ISet<Guid> internalUsers)
    {
        var position = items.GroupBy(i => i.Item.Id).ToDictionary(g => g.Key, g => g.First().Order);
        var sectionIndex = content.Sections.Select((s, n) => (s.Id, n)).GroupBy(x => x.Id).ToDictionary(g => g.Key, g => g.First().n);
        foreach (var (field, section, order, item) in items)
        {
            var given = item.Rules;
            v.Require(given.Count <= 10, field + ".rules", "An item can have at most 10 rules.");
            var clean = new List<ItemRule>();
            for (var n = 0; n < given.Count && n < 10; n++)
            {
                var r = given[n] ?? new ItemRule();
                var f = $"{field}.rules.{n}";
                var when = r.When ?? "";
                var fits = when switch
                {
                    RuleConditions.Fail or RuleConditions.Pass or RuleConditions.NotApplicable => ItemTypes.IsScored(item.Type),
                    RuleConditions.Choice => ItemTypes.IsChoice(item.Type),
                    RuleConditions.Below or RuleConditions.Above or RuleConditions.Outside => ItemTypes.IsNumeric(item.Type),
                    _ => false
                };
                v.Require(fits, f + ".when", "This condition does not fit the item's answer type.");
                var choiceIds = (r.ChoiceIds ?? new List<string>()).Distinct().ToList();
                if (when == RuleConditions.Choice)
                {
                    v.Require(choiceIds.Count > 0 && choiceIds.All(c => item.Choices.Any(x => x.Id == c)), f + ".choiceIds", "Choose the answers that start the rule.");
                }
                if (when is RuleConditions.Below or RuleConditions.Above)
                {
                    v.Require(r.Value is not null, f + ".value", "Give the value to compare with.");
                }
                if (when == RuleConditions.Outside)
                {
                    v.Require(r.Min is not null || r.Max is not null, f + ".min", "Give the range the answer should stay in.");
                    v.Require(r.Min is null || r.Max is null || r.Min <= r.Max, f + ".max", "The upper value must be at least the lower value.");
                }
                var show = (r.ShowItemIds ?? new List<string>()).Distinct().ToList();
                var skip = (r.SkipSectionIds ?? new List<string>()).Distinct().ToList();
                var users = (r.NotifyUserIds ?? new List<Guid>()).Distinct().ToList();
                var roles = (r.NotifyRoles ?? new List<string>()).Distinct().ToList();
                v.Require(show.All(id => position.TryGetValue(id, out var p) && p > order), f + ".showItemIds", "Follow-up questions must come after the question with the rule.");
                v.Require(skip.All(id => sectionIndex.TryGetValue(id, out var si) && si > section), f + ".skipSectionIds", "Only later sections can be skipped.");
                v.Require(users.All(internalUsers.Contains), f + ".notifyUserIds", "Choose active DAFA users to notify.");
                v.Require(users.Count <= 20, f + ".notifyUserIds", "Notify at most 20 users.");
                v.Require(roles.All(x => Notifications.InspectionNotifier.RuleRoles.Contains(x)), f + ".notifyRoles", "Unknown role.");
                v.Require(show.Count + skip.Count + users.Count + roles.Count > 0 || r.RequirePhoto || r.RequireComment, f, "Choose what the rule does.");
                clean.Add(new ItemRule
                {
                    Id = NewId(r.Id),
                    When = when,
                    ChoiceIds = when == RuleConditions.Choice ? choiceIds : new List<string>(),
                    Value = when is RuleConditions.Below or RuleConditions.Above ? r.Value : null,
                    Min = when == RuleConditions.Outside ? r.Min : null,
                    Max = when == RuleConditions.Outside ? r.Max : null,
                    ShowItemIds = show,
                    RequirePhoto = r.RequirePhoto,
                    RequireComment = r.RequireComment,
                    NotifyUserIds = users,
                    NotifyRoles = roles,
                    SkipSectionIds = skip
                });
            }
            item.Rules = clean;
        }
    }

    private static void ValidateSampling(SamplingSettingsDto s, Validator v, bool publishing)
    {
        v.Require(Methods.Contains(s.Method), "sampling.method", "Unknown sampling method.");
        switch (s.Method)
        {
            case "Fixed":
                v.Require(s.FixedSampleSize is > 0 and <= 100000, "sampling.fixedSampleSize", "Sample size must be between 1 and 100,000.");
                break;
            case "Percent":
                v.Require(s.SamplePercent is > 0 and <= 100, "sampling.samplePercent", "Percent must be above 0 and at most 100.");
                break;
            case "Aql":
                v.Require(s.AqlLevel is "I" or "II" or "III", "sampling.aqlLevel", "Inspection level must be I, II or III.");
                foreach (var (field, value) in new[] { ("aqlCritical", s.AqlCritical), ("aqlMajor", s.AqlMajor), ("aqlMinor", s.AqlMinor) })
                {
                    v.Require(value is null || Aql.IsTableValue(value.Value), "sampling." + field, "Choose an AQL value from the ISO 2859-1 table (0.010 to 10).");
                }
                if (publishing)
                {
                    v.Require(s.AqlCritical is not null || s.AqlMajor is not null || s.AqlMinor is not null, "sampling.aqlMajor", "Give at least one AQL value.");
                }
                break;
        }
    }

    private static void Apply(ChecklistTemplate t, TemplateInput input, Clean clean)
    {
        t.Name = input.Name.Trim();
        t.Description = string.IsNullOrWhiteSpace(input.Description) ? null : input.Description.Trim();
        t.InspectionTypeIds = Join(input.InspectionTypeIds);
        t.ProductTypeIds = Join(input.ProductTypeIds);
        var s = input.Sampling;
        t.Sampling = Enum.Parse<SamplingMethod>(s.Method);
        t.FixedSampleSize = s.Method == "Fixed" ? s.FixedSampleSize : null;
        t.SamplePercent = s.Method == "Percent" ? s.SamplePercent : null;
        t.AqlLevel = s.Method == "Aql" ? s.AqlLevel : "II";
        t.AqlTightened = s.Method == "Aql" && s.AqlTightened;
        t.AqlCritical = s.Method == "Aql" ? s.AqlCritical : null;
        t.AqlMajor = s.Method == "Aql" ? s.AqlMajor : null;
        t.AqlMinor = s.Method == "Aql" ? s.AqlMinor : null;
        t.ContentJson = clean.Content.ToJson();
    }

    public static SamplingSettingsDto SamplingOf(ChecklistTemplate t) => new()
    {
        Method = t.Sampling.ToString(),
        FixedSampleSize = t.FixedSampleSize,
        SamplePercent = t.SamplePercent,
        AqlLevel = t.AqlLevel,
        AqlTightened = t.AqlTightened,
        AqlCritical = t.AqlCritical,
        AqlMajor = t.AqlMajor,
        AqlMinor = t.AqlMinor
    };

    private static TemplateInput ToInput(ChecklistTemplate t) => new()
    {
        Name = t.Name,
        Description = t.Description,
        InspectionTypeIds = Ids(t.InspectionTypeIds),
        ProductTypeIds = Ids(t.ProductTypeIds),
        Sampling = SamplingOf(t),
        Content = TemplateContent.Parse(t.ContentJson)
    };

    private ChecklistTemplate Copy(ChecklistTemplate s, Guid familyId, int version, string name, Guid userId) => new()
    {
        Id = Guid.NewGuid(),
        FamilyId = familyId,
        Version = version,
        Status = TemplateStatus.Draft,
        Name = name,
        Description = s.Description,
        InspectionTypeIds = s.InspectionTypeIds,
        ProductTypeIds = s.ProductTypeIds,
        Sampling = s.Sampling,
        FixedSampleSize = s.FixedSampleSize,
        SamplePercent = s.SamplePercent,
        AqlLevel = s.AqlLevel,
        AqlTightened = s.AqlTightened,
        AqlCritical = s.AqlCritical,
        AqlMajor = s.AqlMajor,
        AqlMinor = s.AqlMinor,
        ContentJson = s.ContentJson,
        CreatedAt = _clock.UtcNow,
        CreatedById = userId
    };

    private async Task<TemplateDto> ToDtoAsync(ChecklistTemplate t, CancellationToken ct)
    {
        var names = await UserNamesAsync(new[] { t.PublishedById }, ct);
        return new TemplateDto
        {
            Id = t.Id,
            FamilyId = t.FamilyId,
            Version = t.Version,
            Status = t.Status.ToString(),
            Name = t.Name,
            Description = t.Description,
            InspectionTypeIds = Ids(t.InspectionTypeIds),
            ProductTypeIds = Ids(t.ProductTypeIds),
            Sampling = SamplingOf(t),
            Content = TemplateContent.Parse(t.ContentJson),
            CreatedAt = t.CreatedAt,
            PublishedAt = t.PublishedAt,
            PublishedByName = t.PublishedById is Guid p && names.TryGetValue(p, out var n) ? n : null
        };
    }

    private async Task<Dictionary<Guid, string>> UserNamesAsync(IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var list = ids.Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToList();
        if (list.Count == 0)
        {
            return new Dictionary<Guid, string>();
        }
        return await _db.Users.AsNoTracking().Where(u => list.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.Name, ct);
    }

    public static List<Guid> Ids(string value) =>
        (value ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries).Select(x => Guid.TryParse(x, out var g) ? g : Guid.Empty).Where(g => g != Guid.Empty).ToList();

    public static string Join(IEnumerable<Guid> ids)
    {
        var list = ids.Distinct().ToList();
        return list.Count == 0 ? "|" : "|" + string.Join("|", list) + "|";
    }

    private static string NewId(string? id) =>
        !string.IsNullOrWhiteSpace(id) && id.Length <= 40 ? id.Trim() : Guid.NewGuid().ToString("N").Substring(0, 12);

    private static TextDto CleanText(TextDto? t) => new()
    {
        En = Clip(t?.En?.Trim() ?? "", 500),
        Da = TextMapping.Clean(t?.Da, 500),
        Pl = TextMapping.Clean(t?.Pl, 500),
        It = TextMapping.Clean(t?.It, 500)
    };

    private static string Clip(string value, int max) => value.Length > max ? value.Substring(0, max) : value;
}
