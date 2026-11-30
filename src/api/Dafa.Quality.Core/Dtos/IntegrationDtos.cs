namespace Dafa.Quality.Core.Dtos;

// Release 4, batch I: e-mail through Microsoft Graph (P03), the reporting API for Power BI (P11) and
// AI assistance (P24). Mirrors src/web/src/api/types.ts.

// ----- E-mail (Settings › E-mail) -----

public sealed class EmailStatusDto
{
    /// <summary>Outbox (test mode), Smtp or Graph.</summary>
    public string Provider { get; set; } = "Outbox";
    public string? Sender { get; set; }
    public string? Authentication { get; set; }
    public string? TenantId { get; set; }
    public string? ClientId { get; set; }
    public bool SecretConfigured { get; set; }
    public bool SaveToSentItems { get; set; }
    public List<string> Problems { get; set; } = new();
    /// <summary>Not sent and not tried yet.</summary>
    public int Waiting { get; set; }
    /// <summary>Failed at least once; tried again later.</summary>
    public int Retrying { get; set; }
    /// <summary>Given up after the last attempt (or refused for good).</summary>
    public int Failed { get; set; }
    public int SentLast7Days { get; set; }
    public DateTime? LastSentAt { get; set; }
    public string? LastError { get; set; }
    public DateTime? LastErrorAt { get; set; }
    public int MaxAttempts { get; set; }
    /// <summary>Minutes waited after the 1st, 2nd, … failed attempt.</summary>
    public List<int> RetryMinutes { get; set; } = new();
    public DateTime? JobLastRunAt { get; set; }
    public string? JobLastResult { get; set; }
}

public sealed class EmailTestInput
{
    /// <summary>Empty: the administrator's own address.</summary>
    public string? To { get; set; }
}

public sealed class EmailTestResultDto
{
    public bool Sent { get; set; }
    /// <summary>Test mode: the e-mail is in the outbox only.</summary>
    public bool Queued { get; set; }
    public string Message { get; set; } = "";
    public Guid OutboxId { get; set; }
}

public sealed class EmailRetryResultDto
{
    public int Count { get; set; }
}

// ----- Reporting API (Settings › Reporting API) -----

public sealed class ReportingKeyDto
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string Prefix { get; set; } = "";
    /// <summary>Empty: every site.</summary>
    public List<Guid> SiteIds { get; set; } = new();
    public List<string> SiteCodes { get; set; } = new();
    public DateTime CreatedAt { get; set; }
    public string CreatedByName { get; set; } = "";
    public DateTime? ExpiresAt { get; set; }
    public DateTime? RevokedAt { get; set; }
    public DateTime? LastUsedAt { get; set; }
    /// <summary>Active, Expired or Revoked.</summary>
    public string Status { get; set; } = "Active";
}

public sealed class ReportingKeyInput
{
    public string Name { get; set; } = "";
    /// <summary>Empty: every site.</summary>
    public List<Guid>? SiteIds { get; set; }
    /// <summary>1–730 days; null = never expires.</summary>
    public int? ExpiresInDays { get; set; } = 365;
}

public sealed class ReportingKeyCreatedDto
{
    public ReportingKeyDto Key { get; set; } = new();
    /// <summary>The whole key, shown once and never again.</summary>
    public string Secret { get; set; } = "";
}

public sealed class ReportingDatasetDto
{
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    /// <summary>The column the from/to filter applies to (null: no date filter).</summary>
    public string? DateColumn { get; set; }
    public List<ReportingColumnDto> Columns { get; set; } = new();
}

public sealed class ReportingColumnDto
{
    public string Name { get; set; } = "";
    /// <summary>text, number, integer, boolean, date or datetime.</summary>
    public string Type { get; set; } = "text";
    public string Description { get; set; } = "";
}

public sealed class ReportingOverviewDto
{
    /// <summary>The API's address relative to the app, e.g. /api/reporting/v1.</summary>
    public string BasePath { get; set; } = "";
    public int DefaultPageSize { get; set; }
    public int MaxPageSize { get; set; }
    public List<ReportingDatasetDto> Datasets { get; set; } = new();
    public List<ReportingKeyDto> Keys { get; set; } = new();
}

public sealed class ReportingQuery
{
    /// <summary>yyyy-MM-dd, inclusive, on the dataset's date column.</summary>
    public DateOnly? From { get; set; }
    /// <summary>yyyy-MM-dd, inclusive.</summary>
    public DateOnly? To { get; set; }
    /// <summary>A site code; must be one the key may read.</summary>
    public string? Site { get; set; }
    public int Page { get; set; } = 1;
    public int? PageSize { get; set; }
    /// <summary>json (default) or csv.</summary>
    public string? Format { get; set; }
}

public sealed class ReportingPageDto
{
    public string Dataset { get; set; } = "";
    public int Page { get; set; }
    public int PageSize { get; set; }
    public int Total { get; set; }
    /// <summary>The next page number, or null on the last page.</summary>
    public int? NextPage { get; set; }
    public List<Dictionary<string, object?>> Value { get; set; } = new();
}

// ----- AI assistance -----

/// <summary>What a signed-in DAFA user needs to know: whether suggestions are offered at all.</summary>
public sealed class AiStatusDto
{
    public bool Enabled { get; set; }
    public bool DefectSuggestions { get; set; }
    public bool RootCauseSuggestions { get; set; }
    /// <summary>The canned demo provider: suggestions are examples, not AI.</summary>
    public bool Demo { get; set; }
}

public sealed class AiAdminDto
{
    /// <summary>None, AzureOpenAI, Anthropic or Demo.</summary>
    public string Provider { get; set; } = "None";
    public bool Configured { get; set; }
    public bool Demo { get; set; }
    /// <summary>The service's host name (never the key).</summary>
    public string? Endpoint { get; set; }
    /// <summary>The deployment (Azure OpenAI) or model name the server settings give.</summary>
    public string? Model { get; set; }
    public bool KeyConfigured { get; set; }
    public List<string> Problems { get; set; } = new();
    public bool Enabled { get; set; }
    public bool DefectSuggestions { get; set; }
    public bool RootCauseSuggestions { get; set; }
    /// <summary>Accepted suggestions in the last 30 days (from the audit log).</summary>
    public int AcceptedLast30Days { get; set; }
}

public sealed class AiSettingsInput
{
    public bool Enabled { get; set; }
    public bool DefectSuggestions { get; set; } = true;
    public bool RootCauseSuggestions { get; set; } = true;
}

public sealed class AiTestResultDto
{
    public bool Ok { get; set; }
    public string Message { get; set; } = "";
    public long Milliseconds { get; set; }
}

public sealed class DefectSuggestionInput
{
    public Guid InspectionId { get; set; }
    /// <summary>The checklist item the defect is logged on, for context.</summary>
    public string? ItemId { get; set; }
    /// <summary>What the inspector wrote: the defect description, notes or what the photo shows.</summary>
    public string Text { get; set; } = "";
}

public sealed class DefectSuggestionDto
{
    public List<DefectTypeSuggestionDto> Suggestions { get; set; } = new();
    public bool Demo { get; set; }
}

public sealed class DefectTypeSuggestionDto
{
    public Guid DefectTypeId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string CategoryName { get; set; } = "";
    /// <summary>Critical, Major or Minor (the type's default unless the suggestion gives one).</summary>
    public string Severity { get; set; } = "Major";
    public string Reason { get; set; } = "";
}

public sealed class RootCauseSuggestionInput
{
    /// <summary>Optional extra facts the user adds before asking.</summary>
    public string? Notes { get; set; }
}

public sealed class RootCauseSuggestionDto
{
    /// <summary>Why 1 … Why 5 (fewer when the chain ends earlier).</summary>
    public List<string> Whys { get; set; } = new();
    public string RootCause { get; set; } = "";
    public List<ActionSuggestionDto> Actions { get; set; } = new();
    public bool Demo { get; set; }
}

public sealed class ActionSuggestionDto
{
    /// <summary>Containment, Corrective or Preventive.</summary>
    public string Kind { get; set; } = "Corrective";
    public string Description { get; set; } = "";
}

public sealed class AiAcceptInput
{
    /// <summary>defectType, rootCause or action.</summary>
    public string Kind { get; set; } = "";
    /// <summary>Inspection or Capa.</summary>
    public string EntityType { get; set; } = "";
    public Guid EntityId { get; set; }
    /// <summary>What was accepted, as saved (at most 500 characters are kept).</summary>
    public string Text { get; set; } = "";
    /// <summary>The user changed the suggestion before saving it.</summary>
    public bool Edited { get; set; }
}
