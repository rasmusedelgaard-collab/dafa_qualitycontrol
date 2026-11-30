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
    public string AuthMode { get; set; } = "Dev";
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

public sealed class AuditEventDto
{
    public DateTime At { get; set; }
    public string UserName { get; set; } = "";
    public string EntityType { get; set; } = "";
    public Guid? EntityId { get; set; }
    public string Action { get; set; } = "";
    public string Text { get; set; } = "";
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
