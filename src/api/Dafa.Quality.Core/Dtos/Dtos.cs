namespace Dafa.Quality.Core.Dtos;

// JSON is camelCase; enums as strings; dates ISO. Mirrors src/web/src/api/types.ts.

public sealed class MeDto
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string Initials { get; set; } = "";
    public List<string> Roles { get; set; } = new();
    public List<Guid> SiteIds { get; set; } = new();
    public bool SeesAllSites { get; set; }
    public bool IsExternal { get; set; }
    /// <summary>Supplier users: the supplier whose data they see.</summary>
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string Language { get; set; } = "en";
    /// <summary>light, dark or system (follow the device).</summary>
    public string Theme { get; set; } = Themes.System;
    public string AuthMode { get; set; } = "Dev";
}

public static class Themes
{
    public const string Light = "light";
    public const string Dark = "dark";
    public const string System = "system";

    public static string Normalize(string? value) => value switch { Light => Light, Dark => Dark, _ => System };

    public static bool IsValid(string? value) => value is Light or Dark or System;
}

public sealed class ThemeInput
{
    public string Theme { get; set; } = Themes.System;
}

public sealed class DevConfigDto
{
    public string AuthMode { get; set; } = "Dev";
    public bool AccessCodeRequired { get; set; }
    public bool HttpsRequired { get; set; }
    /// <summary>Entra mode: suppliers can sign in with their external account (Microsoft Entra External ID is configured).</summary>
    public bool SupplierSignIn { get; set; }
}

public sealed class DevUserDto
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string Initials { get; set; } = "";
    public string Title { get; set; } = "";
    public List<string> Roles { get; set; } = new();
    public string Access { get; set; } = "";
}

public sealed class DevLoginInput
{
    public Guid? UserId { get; set; }
    public string? AccessCode { get; set; }
}

public sealed class SiteDto
{
    public Guid Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string LegalEntity { get; set; } = "";
    public string? RegistrationNumber { get; set; }
    public string Country { get; set; } = "";
    public string Currency { get; set; } = "";
    public decimal HourlyRate { get; set; }
    public bool IsActive { get; set; }
}

public sealed class NotificationDto
{
    public Guid Id { get; set; }
    public DateTime CreatedAt { get; set; }
    public string Kind { get; set; } = "";
    public string Title { get; set; } = "";
    public string Text { get; set; } = "";
    public string Link { get; set; } = "";
    public bool Read { get; set; }
}

public sealed class NotificationListDto
{
    public int Unread { get; set; }
    public List<NotificationDto> Items { get; set; } = new();
}


public sealed class OutboxMessageDto
{
    public Guid Id { get; set; }
    public DateTime CreatedAt { get; set; }
    public string To { get; set; } = "";
    public string Subject { get; set; } = "";
    public string Body { get; set; } = "";
    public string? HtmlBody { get; set; }
    public DateTime? SentAt { get; set; }
    public string? LastError { get; set; }
    /// <summary>Release 4 (P03): attempts so far, the next attempt and Sent, Waiting, Retrying or Failed.</summary>
    public int Attempts { get; set; }
    public DateTime? NextAttemptAt { get; set; }
    public string Status { get; set; } = "Waiting";
}

/// <summary>Paging limits of every list endpoint (Release 4: tables offer 50, 100, 250 and 500 rows per page).</summary>
public static class Paging
{
    public const int MaxPageSize = 500;
}

public sealed class Paged<T>
{
    public List<T> Items { get; set; } = new();
    public int Total { get; set; }
    public int Page { get; set; }
    public int PageSize { get; set; }
}

public sealed class LanguageInput
{
    public string Language { get; set; } = "en";
}

/// <summary>
/// Global search: results grouped by kind (items, orders, inspections, defects, NCRs, CAPAs,
/// complaints, self-inspections, suppliers, customers, checklists).
/// </summary>
public sealed class SearchResultDto
{
    public string Q { get; set; } = "";
    public List<SearchGroupDto> Groups { get; set; } = new();
}

/// <summary>
/// Round 3, batch A: the full results view pages through one kind; every other group keeps its
/// first few hits, so the view can still show each group's count.
/// </summary>
public sealed class SearchQuery
{
    public string? Q { get; set; }
    public string? Kind { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
}

public sealed class SearchGroupDto
{
    public string Kind { get; set; } = "";
    /// <summary>All matches the user can see; Items holds the first few, or the asked page of the asked kind.</summary>
    public int Total { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; }
    public List<SearchHitDto> Items { get; set; } = new();
}

public sealed class SearchHitDto
{
    public Guid Id { get; set; }
    public string Title { get; set; } = "";
    public string? Subtitle { get; set; }
    /// <summary>Status, severity or order kind as a code; the app translates it.</summary>
    public string? Status { get; set; }
    public string? SiteCode { get; set; }
    /// <summary>Round 3, batch A: items and customers: how many orders they have.</summary>
    public int? Orders { get; set; }
    /// <summary>Round 3, batch B: customers: how many complaints they have, and the complaints register filtered to them.</summary>
    public int? Complaints { get; set; }
    public string? ComplaintsLink { get; set; }
    /// <summary>Where the result opens in the app.</summary>
    public string Link { get; set; } = "";
}
