namespace Dafa.Quality.Core.Dtos;

// Release 4, batch B: general settings (logo, upload size), notification settings, item master,
// master data sync (ERP SQL and Power BI), usage checks for deleting reference data.

/// <summary>What every page needs about the branding (anonymous: also the sign-in page).</summary>
public sealed class BrandingDto
{
    public bool HasLogo { get; set; }
    public bool HasDarkLogo { get; set; }
    /// <summary>Changes with every upload, so the browser does not show a cached old logo.</summary>
    public string? LogoVersion { get; set; }
    /// <summary>Largest photo or logo upload in MB (server-enforced).</summary>
    public int MaxUploadMb { get; set; }
}

/// <summary>Settings › General (admins).</summary>
public sealed class GeneralSettingsDto
{
    public int MaxUploadMb { get; set; }
    /// <summary>The highest value an admin may choose.</summary>
    public int MaxUploadCeilingMb { get; set; }
    public LogoInfoDto? Logo { get; set; }
    public LogoInfoDto? DarkLogo { get; set; }
    public NotificationAdminSettingsDto Notifications { get; set; } = new();
}

public sealed class LogoInfoDto
{
    public string ContentType { get; set; } = "";
    public long Size { get; set; }
    public DateTime UploadedAt { get; set; }
    /// <summary>SVG logos: whether a PNG copy for the PDF report was stored.</summary>
    public bool HasReportImage { get; set; }
}

public sealed class GeneralSettingsInput
{
    public int MaxUploadMb { get; set; }
}

public sealed class NotificationAdminSettingsDto
{
    public bool FailedToSiteManagers { get; set; } = true;
    public List<Guid> FailedExtraUserIds { get; set; } = new();
    public bool OverdueToSiteManagers { get; set; } = true;
    public List<Guid> OverdueExtraUserIds { get; set; } = new();
}

/// <summary>One notification type on My settings: in-app and/or e-mail.</summary>
public sealed class NotificationPreferenceDto
{
    public string Type { get; set; } = "";
    public bool InApp { get; set; } = true;
    public bool Email { get; set; } = true;
}

public sealed class NotificationPreferencesInput
{
    public List<NotificationPreferenceDto> Preferences { get; set; } = new();
}

// ----- Items -----

public sealed class ItemDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? ProductTypeCode { get; set; }
    public string Unit { get; set; } = "pcs";
    public bool IsActive { get; set; }
    /// <summary>Manual, Sql or PowerBi.</summary>
    public string Source { get; set; } = "Manual";
    public DateTime? SyncedAt { get; set; }
}

public sealed class ItemQuery
{
    public string? Q { get; set; }
    public string? ProductTypeCode { get; set; }
    /// <summary>true = active only, false = inactive only, null = both.</summary>
    public bool? Active { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

// ----- Customers (round 3, batch B) -----

public sealed class CustomerDto
{
    public Guid Id { get; set; }
    public Guid SiteId { get; set; }
    public string SiteCode { get; set; } = "";
    /// <summary>The ERP customer number.</summary>
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Country { get; set; }
    public bool IsActive { get; set; }
    /// <summary>Sql, PowerBi or Demo.</summary>
    public string Source { get; set; } = "Sql";
    public DateTime? SyncedAt { get; set; }
}

/// <summary>A customer as a picker shows it.</summary>
public sealed class CustomerRefDto
{
    public Guid Id { get; set; }
    public Guid SiteId { get; set; }
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Country { get; set; }
}

public sealed class CustomerQuery
{
    public string? Q { get; set; }
    public Guid? SiteId { get; set; }
    /// <summary>true = active only, false = inactive only, null = both.</summary>
    public bool? Active { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 50;
}

public sealed class ItemInput
{
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? ProductTypeCode { get; set; }
    public string Unit { get; set; } = "pcs";
    public bool IsActive { get; set; } = true;
}

// ----- Master data sync -----

public sealed class MasterDataSyncDto
{
    /// <summary>Source per entity: None, Sql or PowerBi.</summary>
    public string Items { get; set; } = "None";
    public string ProductTypes { get; set; } = "None";
    public string Suppliers { get; set; } = "None";
    public string Customers { get; set; } = "None";
    public int ScheduleHours { get; set; }
    public List<int> ScheduleChoices { get; set; } = new();
    public PowerBiSettingsDto PowerBi { get; set; } = new();
    public SqlSourceInfoDto Sql { get; set; } = new();
    public List<MasterDataStatusDto> Status { get; set; } = new();
}

public sealed class MasterDataSyncInput
{
    public string Items { get; set; } = "None";
    public string ProductTypes { get; set; } = "None";
    public string Suppliers { get; set; } = "None";
    public string Customers { get; set; } = "None";
    public int ScheduleHours { get; set; } = 24;
}

/// <summary>The Power BI connection as admins see it. The client secret is never returned, only whether it is set.</summary>
public sealed class PowerBiSettingsDto
{
    public string TenantId { get; set; } = "";
    public string ClientId { get; set; } = "";
    public string WorkspaceId { get; set; } = "";
    public string DatasetId { get; set; } = "";
    public string ItemsQuery { get; set; } = "";
    public string ProductTypesQuery { get; set; } = "";
    public string SuppliersQuery { get; set; } = "";
    public string CustomersQuery { get; set; } = "";
    public bool ClientSecretConfigured { get; set; }
    /// <summary>Name of the server setting that holds the secret (for IT).</summary>
    public string ClientSecretSetting { get; set; } = "";
}

public sealed class PowerBiSettingsInput
{
    public string TenantId { get; set; } = "";
    public string ClientId { get; set; } = "";
    public string WorkspaceId { get; set; } = "";
    public string DatasetId { get; set; } = "";
    public string ItemsQuery { get; set; } = "";
    public string ProductTypesQuery { get; set; } = "";
    public string SuppliersQuery { get; set; } = "";
    public string CustomersQuery { get; set; } = "";
}

/// <summary>The ERP SQL source is configured on the server only; admins see whether each query is there.</summary>
public sealed class SqlSourceInfoDto
{
    public bool ConnectionConfigured { get; set; }
    public bool ItemsQuery { get; set; }
    public bool ProductTypesQuery { get; set; }
    public bool SuppliersQuery { get; set; }
    /// <summary>A customer query for every site (MasterData:Sql:CustomersQuery) or for some sites (MasterData:Sql:Sites:&lt;code&gt;:CustomersQuery).</summary>
    public bool CustomersQuery { get; set; }
    /// <summary>The site codes with their own customer query.</summary>
    public List<string> CustomerSites { get; set; } = new();
}

public sealed class MasterDataStatusDto
{
    /// <summary>Items, ProductTypes, Suppliers or Customers.</summary>
    public string Entity { get; set; } = "";
    public string Source { get; set; } = "None";
    /// <summary>Why the chosen source cannot run, when it cannot.</summary>
    public string? NotConfigured { get; set; }
    public DateTime? LastRunAt { get; set; }
    public bool? Ok { get; set; }
    public string? LastSource { get; set; }
    public int Read { get; set; }
    public int Added { get; set; }
    public int Updated { get; set; }
    public int Deactivated { get; set; }
    public int Skipped { get; set; }
    /// <summary>Customers: complaints the last run linked to a customer by name.</summary>
    public int Linked { get; set; }
    public string? Error { get; set; }
    public DateTime? NextRunAt { get; set; }
}

public sealed class ConnectionTestDto
{
    public bool Ok { get; set; }
    public string Message { get; set; } = "";
}

// ----- Usage (may a reference row be deleted?) -----

public sealed class UsageDto
{
    public bool CanDelete { get; set; }
    /// <summary>Why it cannot be deleted (it is in use, or sync is on); null when it can.</summary>
    public string? Reason { get; set; }
}
