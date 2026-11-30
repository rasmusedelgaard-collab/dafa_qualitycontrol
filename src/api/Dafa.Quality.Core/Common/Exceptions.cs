namespace Dafa.Quality.Core.Common;

/// <summary>Base for errors that become RFC 7807 problem responses (see ApiExceptionMiddleware).</summary>
public class AppException : Exception
{
    public AppException(int statusCode, string title, string message, string? problemType = null) : base(message)
    {
        StatusCode = statusCode;
        Title = title;
        ProblemType = problemType;
    }

    public int StatusCode { get; }
    public string Title { get; }
    public string? ProblemType { get; }
    public Dictionary<string, object?>? Extensions { get; init; }
}

public sealed class NotFoundException : AppException
{
    public NotFoundException(string message) : base(404, "Not found", message)
    {
    }
}

public sealed class ForbiddenException : AppException
{
    public ForbiddenException(string message = "You do not have access to this.") : base(403, "Forbidden", message)
    {
    }
}

public sealed class UnauthorizedException : AppException
{
    public UnauthorizedException(string message) : base(401, "Unauthorized", message)
    {
    }
}

public sealed class ConflictException : AppException
{
    public ConflictException(string message, string? problemType = null) : base(409, "Conflict", message, problemType)
    {
    }
}

/// <summary>400 with field-level errors (field name in camelCase → messages).</summary>
public sealed class InputValidationException : AppException
{
    public InputValidationException(IDictionary<string, string[]> errors, string message = "Some fields are missing or invalid.")
        : base(400, "Validation failed", message)
    {
        Errors = errors;
    }

    public InputValidationException(string field, string error)
        : this(new Dictionary<string, string[]> { [field] = new[] { error } }, error)
    {
    }

    public IDictionary<string, string[]> Errors { get; }
}

public static class ProblemTypes
{
    public const string Stale = "https://dafa.dk/problems/stale";
    /// <summary>The defect already has a CAPA that is not closed.</summary>
    public const string CapaExists = "https://dafa.dk/problems/capa-exists";
    /// <summary>Release 4 (P01): the lot already has a re-inspection that is not completed.</summary>
    public const string ReinspectionExists = "https://dafa.dk/problems/reinspection-exists";
    /// <summary>Release 4 (P14): the defect already has an NCR that is not closed.</summary>
    public const string NcrExists = "https://dafa.dk/problems/ncr-exists";
}

/// <summary>Collects field errors and throws one <see cref="InputValidationException"/>.</summary>
public sealed class Validator
{
    private readonly Dictionary<string, List<string>> _errors = new(StringComparer.Ordinal);

    public Validator Require(bool condition, string field, string message)
    {
        if (!condition)
        {
            Add(field, message);
        }
        return this;
    }

    public Validator RequireText(string? value, string field, string label, int maxLength = 200)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            Add(field, label + " is required.");
        }
        else if (value.Trim().Length > maxLength)
        {
            Add(field, label + " can be at most " + maxLength + " characters.");
        }
        return this;
    }

    public void Add(string field, string message)
    {
        if (!_errors.TryGetValue(field, out var list))
        {
            list = new List<string>();
            _errors[field] = list;
        }
        list.Add(message);
    }

    public bool HasErrors => _errors.Count > 0;

    public void ThrowIfInvalid()
    {
        if (_errors.Count > 0)
        {
            throw new InputValidationException(_errors.ToDictionary(pair => pair.Key, pair => pair.Value.ToArray()));
        }
    }
}
