using System.Globalization;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Core.Reports;

/// <summary>
/// An answer as text in a language: the PDF report, the CSV export and notifications show answers
/// the same way (Release 4: every answer type, including ratings, scales, sliders, dates and times).
/// </summary>
public static class AnswerText
{
    public static string Format(TemplateItem item, AnswerDto? answer, string language, int photoCount = 0, IEnumerable<string>? signers = null)
    {
        var culture = ReportTexts.Culture(language);
        string Num(decimal v) => v.ToString("#,0.###", culture);
        switch (item.Type)
        {
            case ItemTypes.Measurement:
            case ItemTypes.Number:
            case ItemTypes.Counter:
                return answer?.NumberValue is decimal value ? WithUnit(Num(value), item.Unit) : "";
            case ItemTypes.Rating:
                // In words, not star glyphs: the report's font has no star.
                return answer?.NumberValue is decimal stars ? ReportTexts.Format(language, "outOf", Num(stars), Num(item.ScaleMax ?? 5)) : "";
            case ItemTypes.Scale:
            case ItemTypes.Slider:
                if (answer?.NumberValue is not decimal graded)
                {
                    return "";
                }
                var (_, max) = ItemTypes.Range(item);
                return ReportTexts.Format(language, "outOf", Num(graded), Num(max));
            case ItemTypes.Text:
            case ItemTypes.Time:
                return answer?.TextValue ?? "";
            case ItemTypes.Date:
                return DateOnly.TryParseExact(answer?.TextValue, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
                    ? date.ToString("d", culture)
                    : answer?.TextValue ?? "";
            case ItemTypes.SingleChoice:
            case ItemTypes.MultiChoice:
            case ItemTypes.YesNo:
                return string.Join(", ", (answer?.Choices ?? new List<string>()).Select(id =>
                {
                    var choice = item.Choices.FirstOrDefault(c => c.Id == id);
                    return choice is null ? id : ReportTexts.Pick(choice.Text, language);
                }));
            case ItemTypes.Info:
            case ItemTypes.Photo:
                return photoCount > 0 ? ReportTexts.Format(language, "photoCount", photoCount) : "";
            case ItemTypes.Signature:
                return string.Join("; ", (signers ?? Array.Empty<string>()).Select(n => ReportTexts.Format(language, "signedBy", n)));
            default:
                return "";
        }
    }

    /// <summary>The answer, or its outcome (Pass, Fail, N/A) when it has no value of its own.</summary>
    public static string FormatOrOutcome(TemplateItem item, AnswerDto? answer, string language)
    {
        var text = Format(item, answer, language);
        if (text.Length > 0 || answer is null)
        {
            return text;
        }
        return answer.Outcome is "Pass" or "Fail" or "NotApplicable" ? ReportTexts.Get(language, "answer." + answer.Outcome) : "";
    }

    public static string WithUnit(string value, string? unit) => string.IsNullOrWhiteSpace(unit) ? value : value + " " + unit;
}
