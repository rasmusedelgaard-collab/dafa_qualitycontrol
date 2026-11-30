namespace Dafa.Quality.Core.Dtos;

/// <summary>An admin-maintained text in the four languages (English required).</summary>
public sealed class TextDto
{
    public string En { get; set; } = "";
    public string? Da { get; set; }
    public string? Pl { get; set; }
    public string? It { get; set; }
}

public sealed class ProductTypeDto
{
    public Guid Id { get; set; }
    public string Code { get; set; } = "";
    public TextDto Name { get; set; } = new();
    public bool IsActive { get; set; }
    public int SortOrder { get; set; }
    /// <summary>Manual, Sql or PowerBi (Release 4).</summary>
    public string Source { get; set; } = "Manual";
}

public sealed class InspectionTypeDto
{
    public Guid Id { get; set; }
    public string Code { get; set; } = "";
    public TextDto Name { get; set; } = new();
    public bool IsSystem { get; set; }
    public bool RequiresApproval { get; set; }
    public string OrderKind { get; set; } = "Production";
    public bool IsActive { get; set; }
    public int SortOrder { get; set; }
}

public sealed class SupplierDto
{
    public Guid Id { get; set; }
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Email { get; set; }
    public string? Country { get; set; }
    public string? RegistrationNumber { get; set; }
    public Guid? ResponsibleUserId { get; set; }
    public string? ResponsibleName { get; set; }
    public bool IsActive { get; set; }
    /// <summary>Manual, Sql or PowerBi (Release 4).</summary>
    public string Source { get; set; } = "Manual";
}

public sealed class DefectTypeDto
{
    public Guid Id { get; set; }
    public Guid CategoryId { get; set; }
    public string Code { get; set; } = "";
    public TextDto Name { get; set; } = new();
    public string DefaultSeverity { get; set; } = "Major";
    public bool IsActive { get; set; }
    public int SortOrder { get; set; }
}

public sealed class DefectCategoryDto
{
    public Guid Id { get; set; }
    public TextDto Name { get; set; } = new();
    public bool IsActive { get; set; }
    public int SortOrder { get; set; }
    public List<DefectTypeDto> Types { get; set; } = new();
}

public sealed class FxRateDto
{
    public string Currency { get; set; } = "";
    public decimal RateToDkk { get; set; }
}

public sealed class UserRefDto
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string Initials { get; set; } = "";
    public List<string> Roles { get; set; } = new();
    public List<Guid> SiteIds { get; set; } = new();
}

/// <summary>Reference data every signed-in user needs (GET lookups).</summary>
public sealed class LookupsDto
{
    public List<SiteDto> Sites { get; set; } = new();
    public List<InspectionTypeDto> InspectionTypes { get; set; } = new();
    public List<ProductTypeDto> ProductTypes { get; set; } = new();
    public List<SupplierDto> Suppliers { get; set; } = new();
    public List<DefectCategoryDto> DefectCategories { get; set; } = new();
    public List<FxRateDto> FxRates { get; set; } = new();
    public List<UserRefDto> Users { get; set; } = new();
}

// ----- Admin inputs -----

public sealed class ProductTypeInput
{
    public string Code { get; set; } = "";
    public TextDto Name { get; set; } = new();
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

public sealed class InspectionTypeInput
{
    public string Code { get; set; } = "";
    public TextDto Name { get; set; } = new();
    public bool RequiresApproval { get; set; } = true;
    public string OrderKind { get; set; } = "Production";
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

public sealed class SupplierInput
{
    public string Number { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Email { get; set; }
    public string? Country { get; set; }
    public string? RegistrationNumber { get; set; }
    public Guid? ResponsibleUserId { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class DefectCategoryInput
{
    public TextDto Name { get; set; } = new();
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

public sealed class DefectTypeInput
{
    public Guid CategoryId { get; set; }
    public string Code { get; set; } = "";
    public TextDto Name { get; set; } = new();
    public string DefaultSeverity { get; set; } = "Major";
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

public sealed class SiteInput
{
    public string Name { get; set; } = "";
    public string LegalEntity { get; set; } = "";
    public string? RegistrationNumber { get; set; }
    public string Currency { get; set; } = "DKK";
    public decimal HourlyRate { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class FxRatesInput
{
    public List<FxRateDto> Rates { get; set; } = new();
}
