using System.Text.Json;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Templates;

/// <summary>The checklist of a template version: sections with items. Stored as JSON (ContentJson)
/// and copied into each inspection, so a published version never changes under an inspection.</summary>
public sealed class TemplateContent
{
    public List<TemplateSection> Sections { get; set; } = new();

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static TemplateContent Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new TemplateContent();
        }
        return JsonSerializer.Deserialize<TemplateContent>(json, Json) ?? new TemplateContent();
    }

    public string ToJson() => JsonSerializer.Serialize(this, Json);

    public IEnumerable<TemplateItem> AllItems => Sections.SelectMany(s => s.Items);
}

public sealed class TemplateSection
{
    public string Id { get; set; } = "";
    public TextDto Title { get; set; } = new();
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
    /// <summary>Severity of the defect a failed answer suggests: Critical, Major or Minor.</summary>
    public string Severity { get; set; } = "Major";
    // Measurement
    public decimal? Nominal { get; set; }
    public decimal? Min { get; set; }
    public decimal? Max { get; set; }
    public string? Unit { get; set; }
    // SingleChoice / MultiChoice
    public List<TemplateChoice> Choices { get; set; } = new();
}

public sealed class TemplateChoice
{
    public string Id { get; set; } = "";
    public TextDto Text { get; set; } = new();
    /// <summary>Choosing this option fails the item.</summary>
    public bool IsFail { get; set; }
}

public static class ItemTypes
{
    public const string PassFail = "PassFail";
    public const string Measurement = "Measurement";
    public const string Number = "Number";
    public const string Text = "Text";
    public const string SingleChoice = "SingleChoice";
    public const string MultiChoice = "MultiChoice";
    public const string Photo = "Photo";
    public const string Signature = "Signature";

    public static readonly string[] All = { PassFail, Measurement, Number, Text, SingleChoice, MultiChoice, Photo, Signature };
}
