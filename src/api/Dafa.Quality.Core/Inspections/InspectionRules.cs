using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Core.Inspections;

/// <summary>What an inspection keeps of its template: the checklist and the sampling settings.</summary>
public sealed class TemplateSnapshot
{
    public TemplateContent Content { get; set; } = new();
    public SamplingSettingsDto Sampling { get; set; } = new();
}

/// <summary>
/// The rules that turn answers and defects into outcomes and a result. Kept in one place so the API,
/// the reports and the dashboards agree.
/// </summary>
public static class InspectionRules
{
    /// <summary>The outcome of an answer. Measurements and numbers with limits, and choices marked as
    /// failing, are judged here; pass/fail items take the inspector's outcome.</summary>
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
                if (number is not decimal value)
                {
                    return AnswerOutcome.None;
                }
                var inside = (item.Min is null || value >= item.Min) && (item.Max is null || value <= item.Max);
                return inside ? AnswerOutcome.Pass : AnswerOutcome.Fail;
            case ItemTypes.Text:
                return string.IsNullOrWhiteSpace(text) ? AnswerOutcome.None : AnswerOutcome.Pass;
            case ItemTypes.SingleChoice:
            case ItemTypes.MultiChoice:
                if (choices.Count == 0)
                {
                    return AnswerOutcome.None;
                }
                return item.Choices.Any(c => c.IsFail && choices.Contains(c.Id)) ? AnswerOutcome.Fail : AnswerOutcome.Pass;
            case ItemTypes.Photo:
                return hasPhoto ? AnswerOutcome.Pass : AnswerOutcome.None;
            case ItemTypes.Signature:
                return hasSignature ? AnswerOutcome.Pass : AnswerOutcome.None;
            default:
                return given;
        }
    }

    /// <summary>Nonconforming units per severity: logged defects (quantity) plus failed items without a defect.</summary>
    public static List<SeverityCountDto> Counts(TemplateSnapshot snapshot, SamplingResultDto plan, IReadOnlyDictionary<string, AnswerOutcome> outcomes, IEnumerable<Defect> defects)
    {
        var list = defects.ToList();
        var items = snapshot.Content.AllItems.ToDictionary(i => i.Id);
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

    /// <summary>What still blocks submitting, in plain sentences.</summary>
    public static List<string> Missing(TemplateSnapshot snapshot, IReadOnlyDictionary<string, AnswerOutcome> outcomes, ISet<string> itemsWithPhotos)
    {
        var missing = new List<string>();
        var unanswered = snapshot.Content.AllItems.Where(i => i.Required && (!outcomes.TryGetValue(i.Id, out var o) || o == AnswerOutcome.None)).ToList();
        if (unanswered.Count > 0)
        {
            missing.Add(unanswered.Count == 1 ? $"Answer \"{unanswered[0].Text.En}\"." : $"Answer {unanswered.Count} required items.");
        }
        var noPhoto = snapshot.Content.AllItems.Where(i => i.PhotoOnFail && outcomes.TryGetValue(i.Id, out var o) && o == AnswerOutcome.Fail && !itemsWithPhotos.Contains(i.Id)).ToList();
        if (noPhoto.Count > 0)
        {
            missing.Add(noPhoto.Count == 1 ? $"Add a photo to \"{noPhoto[0].Text.En}\"." : $"Add photos to {noPhoto.Count} failed items.");
        }
        return missing;
    }
}
