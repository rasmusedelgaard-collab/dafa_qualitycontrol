using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Dafa.Quality.Core.Services;

/// <summary>One changed field of an audit event: the value before and after the change.</summary>
public sealed class AuditChange
{
    public AuditChange()
    {
    }

    public AuditChange(string field, string? before, string? after)
    {
        Field = field;
        Before = before;
        After = after;
    }

    public string Field { get; set; } = "";
    public string? Before { get; set; }
    public string? After { get; set; }

    private const int MaxValue = 300;

    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        // Names and texts stay readable in the database (and searchable for anonymisation).
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public static string Serialize(IEnumerable<AuditChange> changes) => JsonSerializer.Serialize(changes.ToList(), Json);

    /// <summary>The changes stored on an event, or an empty list (also for unreadable JSON).</summary>
    public static List<AuditChange> Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new List<AuditChange>();
        }
        try
        {
            return JsonSerializer.Deserialize<List<AuditChange>>(json, Json) ?? new List<AuditChange>();
        }
        catch (JsonException)
        {
            return new List<AuditChange>();
        }
    }

    /// <summary>A stored value as text: dates in UTC, numbers invariant, long texts cut.</summary>
    public static string? Format(object? value)
    {
        string? text = value switch
        {
            null => null,
            DateTime t => t.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) + " UTC",
            DateOnly d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            decimal m => m.ToString("0.####", CultureInfo.InvariantCulture),
            double f => f.ToString(CultureInfo.InvariantCulture),
            bool b => b ? "Yes" : "No",
            IFormattable f => f.ToString(null, CultureInfo.InvariantCulture),
            _ => value.ToString()
        };
        if (text is not null && text.Length > MaxValue)
        {
            text = text.Substring(0, MaxValue - 1) + "…";
        }
        return text;
    }

    /// <summary>"HourlyRate" → "Hourly rate".</summary>
    public static string Label(string propertyName)
    {
        var sb = new StringBuilder(propertyName.Length + 4);
        for (var i = 0; i < propertyName.Length; i++)
        {
            var c = propertyName[i];
            if (i > 0 && char.IsUpper(c) && !char.IsUpper(propertyName[i - 1]))
            {
                sb.Append(' ').Append(char.ToLowerInvariant(c));
            }
            else
            {
                sb.Append(c);
            }
        }
        return sb.ToString();
    }
}
