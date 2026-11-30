using System.Text.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Templates;

/// <summary>The checklist of a template version: sections with items. Stored as JSON (ContentJson)
/// and copied into each inspection, so a published version never changes under an inspection.</summary>
public sealed class TemplateContent
{
    public List<TemplateSection> Sections { get; set; } = new();

    /// <summary>Release 4 (P13): how the result is decided (defects/AQL, score, or both).</summary>
    public TemplateScoring Scoring { get; set; } = new();

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static TemplateContent Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new TemplateContent();
        }
        return (JsonSerializer.Deserialize<TemplateContent>(json, Json) ?? new TemplateContent()).Normalize();
    }

    public string ToJson() => JsonSerializer.Serialize(this, Json);

    public IEnumerable<TemplateItem> AllItems => Sections.SelectMany(s => s.Items);

    /// <summary>
    /// Brings content written by an earlier release up to date (Release 4, C1): a "Photo" item becomes
    /// an information item that needs a photo when the old item was required. Its photos stay on the
    /// item; nothing else changes. Safe to call more than once.
    /// </summary>
    public TemplateContent Normalize()
    {
        Scoring ??= new TemplateScoring();
        Sections ??= new List<TemplateSection>();
        foreach (var section in Sections)
        {
            section.Items ??= new List<TemplateItem>();
            section.Title ??= new TextDto();
            foreach (var item in section.Items)
            {
                item.Choices ??= new List<TemplateChoice>();
                item.Rules ??= new List<ItemRule>();
                item.Text ??= new TextDto();
                if (item.Type == ItemTypes.Photo)
                {
                    item.Type = ItemTypes.Info;
                    item.PhotoRequired = item.PhotoRequired || item.Required;
                    item.Required = false;
                    item.PhotoOnFail = false;
                }
            }
        }
        return this;
    }
}

/// <summary>Release 4 (P13): the result rule of a checklist and the pass mark of its score.</summary>
public sealed class TemplateScoring
{
    /// <summary>One of <see cref="ResultRules"/>.</summary>
    public string Rule { get; set; } = ResultRules.Defects;
    /// <summary>Lowest passing score in percent (Score and Both).</summary>
    public decimal? PassPercent { get; set; }
}

public static class ResultRules
{
    /// <summary>Defects against the AQL plan (or any major without one): the rule of Release 1–3.</summary>
    public const string Defects = "Defects";
    /// <summary>Only the score: pass when it reaches the pass mark.</summary>
    public const string Score = "Score";
    /// <summary>Both must pass; the defects decide between Pass and Conditional pass.</summary>
    public const string Both = "Both";

    public static readonly string[] All = { Defects, Score, Both };

    public static bool UsesScore(string? rule) => rule is Score or Both;
}

public sealed class TemplateSection
{
    public string Id { get; set; } = "";
    public TextDto Title { get; set; } = new();
    /// <summary>Release 4 (P13): weight of the section in the score (0 leaves it out).</summary>
    public decimal Weight { get; set; } = 1;
    public List<TemplateItem> Items { get; set; } = new();
}

public sealed class TemplateItem
{
    public string Id { get; set; } = "";
    /// <summary>One of <see cref="ItemTypes"/>.</summary>
    public string Type { get; set; } = ItemTypes.PassFail;
    public TextDto Text { get; set; } = new();
    public TextDto? Help { get; set; }
    public bool Required { get; set; } = true;
    /// <summary>A photo must be added when the answer fails.</summary>
    public bool PhotoOnFail { get; set; }
    /// <summary>Release 4 (C1): a photo must always be added to this item.</summary>
    public bool PhotoRequired { get; set; }
    /// <summary>Severity of the defect a failed answer suggests: Critical, Major or Minor.</summary>
    public string Severity { get; set; } = "Major";
    // Measurement, Number and Counter: limits (pass inside them)
    public decimal? Nominal { get; set; }
    public decimal? Min { get; set; }
    public decimal? Max { get; set; }
    public string? Unit { get; set; }
    /// <summary>Release 4 (P05): a Measurement takes its limits from this characteristic of the inspected product type.</summary>
    public string? SpecKey { get; set; }
    /// <summary>Set in an inspection's copy only: the specification the limits were taken from.</summary>
    public AppliedSpec? Spec { get; set; }
    // Rating, Scale and Slider (Release 4, C2)
    /// <summary>Lowest value (Scale and Slider; Rating always starts at 1).</summary>
    public int? ScaleMin { get; set; }
    /// <summary>Highest value: the number of stars, the last button or the end of the slider.</summary>
    public int? ScaleMax { get; set; }
    /// <summary>Slider step.</summary>
    public decimal? Step { get; set; }
    /// <summary>Lowest passing value; empty = every answer passes.</summary>
    public decimal? PassThreshold { get; set; }
    /// <summary>Label of the worst end (Scale and Slider).</summary>
    public TextDto? LowLabel { get; set; }
    /// <summary>Label of the best end (Scale and Slider).</summary>
    public TextDto? HighLabel { get; set; }
    // SingleChoice / MultiChoice / YesNo
    public List<TemplateChoice> Choices { get; set; } = new();
    /// <summary>Release 4 (P13): points of the item in its section's score (0 leaves it out).</summary>
    public decimal Points { get; set; } = 1;
    /// <summary>Release 4 (P10): what happens when the answer meets a condition.</summary>
    public List<ItemRule> Rules { get; set; } = new();
    /// <summary>Release 4 (D1): "How to check" opens this page of an instruction document.</summary>
    public HowToCheckRef? HowToCheck { get; set; }
}

/// <summary>Release 4 (D1): a page of an instruction document that explains how to check an item.</summary>
public sealed class HowToCheckRef
{
    public Guid DocumentId { get; set; }
    public int Page { get; set; } = 1;
}

public sealed class TemplateChoice
{
    public string Id { get; set; } = "";
    public TextDto Text { get; set; } = new();
    /// <summary>Choosing this option fails the item.</summary>
    public bool IsFail { get; set; }
}

/// <summary>The product type specification a measurement used, copied when the inspection started.</summary>
public sealed class AppliedSpec
{
    public string ProductTypeCode { get; set; } = "";
    public int Revision { get; set; }
    public string Characteristic { get; set; } = "";
    public bool CriticalToQuality { get; set; }
    public string? DrawingRef { get; set; }
}

/// <summary>
/// Release 4 (P10): a rule on an item. When the answer meets the condition (<see cref="When"/>), the
/// actions apply: follow-up items appear, a photo or comment becomes required, people are notified,
/// or later sections are skipped. Rules only look at their own item's answer.
/// </summary>
public sealed class ItemRule
{
    public string Id { get; set; } = "";
    /// <summary>One of <see cref="RuleConditions"/>.</summary>
    public string When { get; set; } = RuleConditions.Fail;
    /// <summary>Choice: any of these options (or "yes"/"no" for a yes/no item).</summary>
    public List<string> ChoiceIds { get; set; } = new();
    /// <summary>Below / Above: the value compared with.</summary>
    public decimal? Value { get; set; }
    /// <summary>Outside: the range the answer must stay in.</summary>
    public decimal? Min { get; set; }
    public decimal? Max { get; set; }
    /// <summary>Follow-up items (later in the checklist), hidden until the rule applies.</summary>
    public List<string> ShowItemIds { get; set; } = new();
    public bool RequirePhoto { get; set; }
    public bool RequireComment { get; set; }
    /// <summary>Users to notify (once per inspection).</summary>
    public List<Guid> NotifyUserIds { get; set; } = new();
    /// <summary>Roles to notify, among the users of the inspection's site: QcManager, Inspector, Management.</summary>
    public List<string> NotifyRoles { get; set; } = new();
    /// <summary>Later sections to skip (hidden, not required, not counted).</summary>
    public List<string> SkipSectionIds { get; set; } = new();
}

public static class RuleConditions
{
    public const string Fail = "Fail";
    public const string Pass = "Pass";
    public const string NotApplicable = "NotApplicable";
    public const string Choice = "Choice";
    public const string Below = "Below";
    public const string Above = "Above";
    public const string Outside = "Outside";

    public static readonly string[] All = { Fail, Pass, NotApplicable, Choice, Below, Above, Outside };
}

public static class ItemTypes
{
    public const string PassFail = "PassFail";
    public const string YesNo = "YesNo";
    public const string Measurement = "Measurement";
    public const string Number = "Number";
    public const string Counter = "Counter";
    public const string Rating = "Rating";
    public const string Scale = "Scale";
    public const string Slider = "Slider";
    public const string Text = "Text";
    public const string Date = "Date";
    public const string Time = "Time";
    public const string SingleChoice = "SingleChoice";
    public const string MultiChoice = "MultiChoice";
    public const string Signature = "Signature";
    /// <summary>Information or photo documentation: no answer of its own (Release 4).</summary>
    public const string Info = "Info";
    /// <summary>Before Release 4 only; read as <see cref="Info"/> (TemplateContent.Normalize).</summary>
    public const string Photo = "Photo";

    /// <summary>The types a checklist can use (Photo is no longer one).</summary>
    public static readonly string[] All = { PassFail, YesNo, Measurement, Number, Counter, Rating, Scale, Slider, Text, Date, Time, SingleChoice, MultiChoice, Signature, Info };

    /// <summary>Answered with a number.</summary>
    public static bool IsNumeric(string type) => type is Measurement or Number or Counter or Rating or Scale or Slider;

    /// <summary>Answered by choosing options.</summary>
    public static bool IsChoice(string type) => type is SingleChoice or MultiChoice or YesNo;

    /// <summary>Graded on a scale (score in proportion to the value).</summary>
    public static bool IsGraded(string type) => type is Rating or Scale or Slider;

    /// <summary>Has a right or wrong answer, so it can earn points.</summary>
    public static bool IsScored(string type) => type is PassFail or YesNo or Measurement or Number or Counter or Rating or Scale or Slider or SingleChoice or MultiChoice;

    /// <summary>The value range of a graded item.</summary>
    public static (decimal Min, decimal Max) Range(TemplateItem item) => item.Type switch
    {
        Rating => (1, item.ScaleMax ?? 5),
        Scale => (item.ScaleMin ?? 1, item.ScaleMax ?? 10),
        Slider => (item.ScaleMin ?? 0, item.ScaleMax ?? 10),
        _ => (0, 0)
    };
}
