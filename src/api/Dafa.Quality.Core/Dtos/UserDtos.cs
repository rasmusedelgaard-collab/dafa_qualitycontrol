namespace Dafa.Quality.Core.Dtos;

// User administration (T19). Mirrors src/web/src/api/types.ts.

public sealed class AdminUserDto
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string Initials { get; set; } = "";
    public string? JobTitle { get; set; }
    public List<string> Roles { get; set; } = new();
    public List<Guid> SiteIds { get; set; } = new();
    public bool IsActive { get; set; }
    public bool IsExternal { get; set; }
    public Guid? SupplierId { get; set; }
    public string? SupplierName { get; set; }
    public string Language { get; set; } = "en";
    public DateTime? LastSignInAt { get; set; }
    public DateTime CreatedAt { get; set; }
    /// <summary>Roles and sites are set from Entra groups at each sign-in and cannot be changed here.</summary>
    public bool RolesFromDirectory { get; set; }
    /// <summary>Supplier users: None, Pending, Expired or Accepted.</summary>
    public string Invitation { get; set; } = "None";
    public DateTime? InvitedAt { get; set; }
    public DateTime? InvitationExpiresAt { get; set; }
    /// <summary>Name and e-mail were replaced by "Former user N" (cannot be undone).</summary>
    public bool Anonymised { get; set; }
    public DateTime? AnonymisedAt { get; set; }
}

public sealed class CreateInternalUserInput
{
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string? JobTitle { get; set; }
    public List<string> Roles { get; set; } = new();
    public List<Guid> SiteIds { get; set; } = new();
    public string? Language { get; set; }
}

public sealed class InviteSupplierUserInput
{
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public Guid? SupplierId { get; set; }
    public string? Language { get; set; }
}

/// <summary>Fields left null are not changed. Roles and sites apply to internal users only.</summary>
public sealed class UpdateUserInput
{
    public string? Name { get; set; }
    public string? JobTitle { get; set; }
    public List<string>? Roles { get; set; }
    public List<Guid>? SiteIds { get; set; }
    public string? Language { get; set; }
    /// <summary>Supplier users only.</summary>
    public Guid? SupplierId { get; set; }
}

public sealed class InvitationTokenInput
{
    public string Token { get; set; } = "";
    public string? AccessCode { get; set; }
}

/// <summary>What the invitation screen may show. Invalid, used and expired links all answer Valid = false.</summary>
public sealed class InvitationInfoDto
{
    public bool Valid { get; set; }
    public string? Name { get; set; }
    public string? Email { get; set; }
    public string? SupplierName { get; set; }
    public string? Language { get; set; }
}
