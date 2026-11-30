using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Core.Inspections;

/// <summary>What an inspection keeps of its template: the checklist and the sampling settings.</summary>
public sealed class TemplateSnapshot
{
    public TemplateContent Content { get; set; } = new();
    public SamplingSettingsDto Sampling { get; set; } = new();
    /// <summary>Release 4 (P05): the product type specification copied when the inspection started.</summary>
    public SnapshotSpecification? Specification { get; set; }
}

/// <summary>The specification revision an inspection used (limits are copied into its items).</summary>
public sealed class SnapshotSpecification
{
    public Guid ProductTypeId { get; set; }
    public string ProductTypeCode { get; set; } = "";
    public int Revision { get; set; }
    public DateTime? RevisionDate { get; set; }
    public DateTime CopiedAt { get; set; }
}

/// <summary>An answer as the rules see it.</summary>
public sealed record AnswerFacts(AnswerOutcome Outcome, decimal? Number, IReadOnlyCollection<string> Choices, bool HasComment)
{
    public static AnswerFacts Of(InspectionAnswer a) => new(a.Outcome, a.NumberValue,
        (a.Choices ?? "").Split('|', StringSplitOptions.RemoveEmptyEntries), !string.IsNullOrWhiteSpace(a.Comment));
}

/// <summary>
/// Release 4 (P10): which items and sections are shown, which rules apply and what they require,
/// for the answers given so far.
/// </summary>
public sealed class ChecklistState
{
    public HashSet<string> HiddenItems { get; } = new(StringComparer.Ordinal);
    public HashSet<string> HiddenSections { get; } = new(StringComparer.Ordinal);
    public List<(TemplateItem Item, ItemRule Rule)> ActiveRules { get; } = new();
    /// <summary>Visible items that need at least one photo now.</summary>
    public HashSet<string> PhotoRequired { get; } = new(StringComparer.Ordinal);
    /// <summary>Visible items that need a comment now.</summary>
    public HashSet<string> CommentRequired { get; } = new(StringComparer.Ordinal);

    public bool IsVisible(string itemId) => !HiddenItems.Contains(itemId);
}

/// <summary>Everything the answers and defects decide, in one place.</summary>
public sealed class Assessment
{
    public ChecklistState State { get; init; } = new();
    public List<SeverityCountDto> Counts { get; init; } = new();
    public ScoreDto? Score { get; init; }
    public InspectionResult Result { get; init; }
}

/// <summary>
/// The rules that turn answers and defects into outcomes and a result. Kept in one place so the API,
/// the reports and the dashboards agree. The web app's demo mode mirrors them (src/web/src/lib/checklist.ts).
/// </summary>
public static class InspectionRules
{
    /// <summary>The outcome of an answer. Measurements, numbers and counters with limits, scales with
    /// a pass mark and choices marked as failing are judged here; pass/fail items take the inspector's outcome.</summary>
    public static AnswerOutcome Evaluate(TemplateItem item, AnswerOutcome given, decimal? number, string? text, IReadOnlyCollection<string> choices, bool hasPhoto, bool hasSignature)
    {
        if (given == AnswerOutcome.NotApplicable)
        {
            return AnswerOutcome.NotApplicable;
        }
        switch (item.Type)
        {
            case ItemTypes.PassFail:
                return given;
            case ItemTypes.Measurement:
            case ItemTypes.Number:
            case ItemTypes.Counter:
                if (number is not decimal value)
                {
                    return AnswerOutcome.None;
                }
                var inside = (item.Min is null || value >= item.Min) && (item.Max is null || value <= item.Max);
                return inside ? AnswerOutcome.Pass : AnswerOutcome.Fail;
            case ItemTypes.Rating:
            case ItemTypes.Scale:
            case ItemTypes.Slider:
                if (number is not decimal graded)
                {
                    return AnswerOutcome.None;
                }
                return item.PassThreshold is decimal mark && graded < mark ? AnswerOutcome.Fail : AnswerOutcome.Pass;
            case ItemTypes.Text:
            case ItemTypes.Date:
            case ItemTypes.Time:
                return string.IsNullOrWhiteSpace(text) ? AnswerOutcome.None : AnswerOutcome.Pass;
            case ItemTypes.SingleChoice:
            case ItemTypes.MultiChoice:
            case ItemTypes.YesNo:
                if (choices.Count == 0)
                {
                    return AnswerOutcome.None;
                }
                return item.Choices.Any(c => c.IsFail && choices.Contains(c.Id)) ? AnswerOutcome.Fail : AnswerOutcome.Pass;
            case ItemTypes.Info:
            case ItemTypes.Photo:
                return hasPhoto ? AnswerOutcome.Pass : AnswerOutcome.None;
            case ItemTypes.Signature:
                return hasSignature ? AnswerOutcome.Pass : AnswerOutcome.None;
            default:
                return given;
        }
    }

    /// <summary>Whether a rule's condition is met by its item's answer.</summary>
    public static bool Matches(ItemRule rule, AnswerFacts? answer)
    {
        if (answer is null || answer.Outcome == AnswerOutcome.None)
        {
            return false;
        }
        return rule.When switch
        {
            RuleConditions.Fail => answer.Outcome == AnswerOutcome.Fail,
            RuleConditions.Pass => answer.Outcome == AnswerOutcome.Pass,
            RuleConditions.NotApplicable => answer.Outcome == AnswerOutcome.NotApplicable,
            RuleConditions.Choice => answer.Choices.Any(c => rule.ChoiceIds.Contains(c)),
            RuleConditions.Below => answer.Number is decimal n && rule.Value is decimal v && n < v,
            RuleConditions.Above => answer.Number is decimal n2 && rule.Value is decimal v2 && n2 > v2,
            RuleConditions.Outside => answer.Number is decimal n3 && ((rule.Min is decimal lo && n3 < lo) || (rule.Max is decimal hi && n3 > hi)),
            _ => false
        };
    }

    /// <summary>
    /// Walks the checklist in order. An item that a rule shows is hidden until that rule applies; a
    /// skipped section hides all its items. Rules may only point forward (checked when the checklist
    /// is saved), so one pass is enough. Hidden items are not required and not counted.
    /// </summary>
    public static ChecklistState State(TemplateContent content, IReadOnlyDictionary<string, AnswerFacts> answers)
    {
        var state = new ChecklistState();
        var targeted = content.AllItems.SelectMany(i => i.Rules).SelectMany(r => r.ShowItemIds).ToHashSet(StringComparer.Ordinal);
        var shown = new HashSet<string>(StringComparer.Ordinal);
        foreach (var section in content.Sections)
        {
            var sectionHidden = state.HiddenSections.Contains(section.Id);
            foreach (var item in section.Items)
            {
                var visible = !sectionHidden && (!targeted.Contains(item.Id) || shown.Contains(item.Id));
                if (!visible)
                {
                    state.HiddenItems.Add(item.Id);
                    continue;
                }
                answers.TryGetValue(item.Id, out var answer);
                if (item.PhotoRequired || (item.PhotoOnFail && answer?.Outcome == AnswerOutcome.Fail))
                {
                    state.PhotoRequired.Add(item.Id);
                }
                foreach (var rule in item.Rules)
                {
                    if (!Matches(rule, answer))
                    {
                        continue;
                    }
                    state.ActiveRules.Add((item, rule));
                    shown.UnionWith(rule.ShowItemIds);
                    foreach (var skipped in rule.SkipSectionIds.Where(s => s != section.Id))
                    {
                        state.HiddenSections.Add(skipped);
                    }
                    if (rule.RequirePhoto)
                    {
                        state.PhotoRequired.Add(item.Id);
                    }
                    if (rule.RequireComment)
                    {
                        state.CommentRequired.Add(item.Id);
                    }
                }
            }
        }
        return state;
    }

    /// <summary>
    /// Release 4 (P13): the score in percent. Each scored, answered, visible item earns its points:
    /// all of them when it passes, none when it fails, and in proportion to the value for ratings,
    /// scales and sliders. N.A. and unanswered items are left out. A section's percentage counts
    /// with its weight. Null when nothing can be scored yet.
    /// </summary>
    public static ScoreDto? Score(TemplateContent content, ChecklistState state, IReadOnlyDictionary<string, AnswerFacts> answers)
    {
        var sections = new List<SectionScoreDto>();
        decimal weighted = 0;
        decimal weights = 0;
        foreach (var section in content.Sections)
        {
            if (state.HiddenSections.Contains(section.Id))
            {
                continue;
            }
            decimal earned = 0;
            decimal possible = 0;
            foreach (var item in section.Items)
            {
                if (!state.IsVisible(item.Id) || item.Points <= 0 || !ItemTypes.IsScored(item.Type)
                    || !answers.TryGetValue(item.Id, out var a) || a.Outcome is AnswerOutcome.None or AnswerOutcome.NotApplicable)
                {
                    continue;
                }
                possible += item.Points;
                earned += item.Points * Fraction(item, a);
            }
            if (possible <= 0)
            {
                continue;
            }
            var percent = earned / possible * 100;
            sections.Add(new SectionScoreDto { SectionId = section.Id, Earned = Round(earned, 2), Possible = Round(possible, 2), Percent = Round(percent, 1), Weight = section.Weight });
            if (section.Weight > 0)
            {
                weighted += percent * section.Weight;
                weights += section.Weight;
            }
        }
        if (weights <= 0)
        {
            return null;
        }
        var pass = content.Scoring.PassPercent;
        var total = Round(weighted / weights, 1);
        return new ScoreDto
        {
            Percent = total,
            PassPercent = pass,
            Passed = pass is null || total >= pass,
            Rule = content.Scoring.Rule,
            Sections = sections
        };
    }

    /// <summary>The share of an item's points an answer earns (0 to 1).</summary>
    public static decimal Fraction(TemplateItem item, AnswerFacts answer)
    {
        if (ItemTypes.IsGraded(item.Type) && answer.Number is decimal value)
        {
            var (min, max) = ItemTypes.Range(item);
            return max <= min ? (answer.Outcome == AnswerOutcome.Fail ? 0 : 1) : Math.Clamp((value - min) / (max - min), 0, 1);
        }
        return answer.Outcome == AnswerOutcome.Pass ? 1 : 0;
    }

    private static decimal Round(decimal value, int digits) => Math.Round(value, digits, MidpointRounding.AwayFromZero);

    /// <summary>Answers, conditional logic, counts, score and result together.</summary>
    public static Assessment Assess(TemplateSnapshot snapshot, SamplingResultDto plan, IEnumerable<InspectionAnswer> answers, IEnumerable<Defect> defects)
    {
        var facts = new Dictionary<string, AnswerFacts>(StringComparer.Ordinal);
        foreach (var a in answers)
        {
            facts[a.ItemId] = AnswerFacts.Of(a);
        }
        return Assess(snapshot, plan, facts, defects);
    }

    public static Assessment Assess(TemplateSnapshot snapshot, SamplingResultDto plan, IReadOnlyDictionary<string, AnswerFacts> facts, IEnumerable<Defect> defects)
    {
        var state = State(snapshot.Content, facts);
        var outcomes = facts.Where(f => state.IsVisible(f.Key)).ToDictionary(f => f.Key, f => f.Value.Outcome);
        var counts = Counts(snapshot, plan, outcomes, defects);
        var score = ResultRules.UsesScore(snapshot.Content.Scoring.Rule) ? Score(snapshot.Content, state, facts) : null;
        return new Assessment { State = state, Counts = counts, Score = score, Result = Result(plan, counts, snapshot.Content.Scoring, score) };
    }

    /// <summary>Nonconforming units per severity: logged defects (quantity) plus failed items without a defect.</summary>
    public static List<SeverityCountDto> Counts(TemplateSnapshot snapshot, SamplingResultDto plan, IReadOnlyDictionary<string, AnswerOutcome> outcomes, IEnumerable<Defect> defects)
    {
        var list = defects.ToList();
        var items = new Dictionary<string, TemplateItem>(StringComparer.Ordinal);
        foreach (var item in snapshot.Content.AllItems)
        {
            items.TryAdd(item.Id, item);
        }
        var result = new List<SeverityCountDto>();
        foreach (var severity in new[] { "Critical", "Major", "Minor" })
        {
            var logged = list.Where(d => d.Severity.ToString() == severity).Sum(d => d.Quantity);
            var failedWithoutDefect = outcomes.Count(o => o.Value == AnswerOutcome.Fail && items.TryGetValue(o.Key, out var item)
                && item.Severity == severity && !list.Any(d => d.ItemId == o.Key));
            var p = plan.Plans.FirstOrDefault(x => x.Severity == severity);
            result.Add(new SeverityCountDto { Severity = severity, Found = logged + failedWithoutDefect, Accept = p?.Accept, Reject = p?.Reject });
        }
        return result;
    }

    /// <summary>
    /// Fail: a critical nonconformity, or (with AQL) a severity at or above its reject number, or
    /// (without AQL) any major nonconformity. ConditionalPass: nonconformities within the limits.
    /// Pass: nothing found.
    /// </summary>
    public static InspectionResult Result(SamplingResultDto plan, IReadOnlyList<SeverityCountDto> counts)
    {
        var critical = counts.First(c => c.Severity == "Critical");
        if (critical.Found > 0 && (critical.Reject is null || critical.Found >= critical.Reject))
        {
            return InspectionResult.Fail;
        }
        if (plan.Method == "Aql" && plan.Plans.Count > 0)
        {
            if (counts.Any(c => c.Reject is int re && c.Found >= re))
            {
                return InspectionResult.Fail;
            }
        }
        else if (counts.First(c => c.Severity == "Major").Found > 0)
        {
            return InspectionResult.Fail;
        }
        return counts.Any(c => c.Found > 0) ? InspectionResult.ConditionalPass : InspectionResult.Pass;
    }

    /// <summary>
    /// Release 4 (P13): the result by the checklist's rule. Defects: as above. Score: Pass when the
    /// score reaches the pass mark (or nothing is scored yet), else Fail. Both: Fail when either
    /// fails, otherwise the defects decide between Pass and Conditional pass.
    /// </summary>
    public static InspectionResult Result(SamplingResultDto plan, IReadOnlyList<SeverityCountDto> counts, TemplateScoring scoring, ScoreDto? score)
    {
        var byDefects = Result(plan, counts);
        var scorePasses = score is null || score.Passed;
        return scoring.Rule switch
        {
            ResultRules.Score => scorePasses ? InspectionResult.Pass : InspectionResult.Fail,
            ResultRules.Both => !scorePasses ? InspectionResult.Fail : byDefects,
            _ => byDefects
        };
    }

    /// <summary>What still blocks submitting, in plain sentences (before Release 4).</summary>
    public static List<string> Missing(TemplateSnapshot snapshot, IReadOnlyDictionary<string, AnswerOutcome> outcomes, ISet<string> itemsWithPhotos)
    {
        var facts = outcomes.ToDictionary(o => o.Key, o => new AnswerFacts(o.Value, null, Array.Empty<string>(), false));
        return Missing(snapshot, State(snapshot.Content, facts), facts, itemsWithPhotos);
    }

    /// <summary>
    /// What still blocks submitting, in plain sentences: visible required items without an answer,
    /// items that need a photo (always, when failed, or by a rule) and items a rule asks a comment for.
    /// </summary>
    public static List<string> Missing(TemplateSnapshot snapshot, ChecklistState state, IReadOnlyDictionary<string, AnswerFacts> answers, ISet<string> itemsWithPhotos)
    {
        var missing = new List<string>();
        var visible = snapshot.Content.AllItems.Where(i => state.IsVisible(i.Id)).ToList();
        var unanswered = visible.Where(i => i.Required && i.Type != ItemTypes.Info
            && (!answers.TryGetValue(i.Id, out var a) || a.Outcome == AnswerOutcome.None)).ToList();
        if (unanswered.Count > 0)
        {
            missing.Add(unanswered.Count == 1 ? $"Answer \"{unanswered[0].Text.En}\"." : $"Answer {unanswered.Count} required items.");
        }
        var noPhoto = visible.Where(i => state.PhotoRequired.Contains(i.Id) && !itemsWithPhotos.Contains(i.Id)).ToList();
        if (noPhoto.Count > 0)
        {
            missing.Add(noPhoto.Count == 1 ? $"Add a photo to \"{noPhoto[0].Text.En}\"." : $"Add photos to {noPhoto.Count} items.");
        }
        var noComment = visible.Where(i => state.CommentRequired.Contains(i.Id) && !(answers.TryGetValue(i.Id, out var a) && a.HasComment)).ToList();
        if (noComment.Count > 0)
        {
            missing.Add(noComment.Count == 1 ? $"Add a comment to \"{noComment[0].Text.En}\"." : $"Add comments to {noComment.Count} items.");
        }
        return missing;
    }
}
