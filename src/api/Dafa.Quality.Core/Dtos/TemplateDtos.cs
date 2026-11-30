using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Core.Dtos;

public sealed class SamplingSettingsDto
{
    /// <summary>None, Fixed, Percent, Hundred or Aql.</summary>
    public string Method { get; set; } = "None";
    public int? FixedSampleSize { get; set; }
    public decimal? SamplePercent { get; set; }
    /// <summary>ISO 2859-1 general inspection level: I, II or III.</summary>
    public string AqlLevel { get; set; } = "II";
    public bool AqlTightened { get; set; }
    public decimal? AqlCritical { get; set; }
    public decimal? AqlMajor { get; set; }
    public decimal? AqlMinor { get; set; }
}

public sealed class TemplateSummaryDto
{
    public Guid Id { get; set; }
    public Guid FamilyId { get; set; }
    public int Version { get; set; }
    public string Status { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public List<Guid> InspectionTypeIds { get; set; } = new();
    /// <summary>Empty = every product type.</summary>
    public List<Guid> ProductTypeIds { get; set; } = new();
    public string Sampling { get; set; } = "";
    public int ItemCount { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? PublishedAt { get; set; }
    public string? PublishedByName { get; set; }
    /// <summary>Inspections made with any version of this checklist (Release 4: 0 means it can be deleted).</summary>
    public int InspectionCount { get; set; }
}

public sealed class TemplateDto
{
    public Guid Id { get; set; }
    public Guid FamilyId { get; set; }
    public int Version { get; set; }
    public string Status { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public List<Guid> InspectionTypeIds { get; set; } = new();
    public List<Guid> ProductTypeIds { get; set; } = new();
    public SamplingSettingsDto Sampling { get; set; } = new();
    public TemplateContent Content { get; set; } = new();
    public DateTime CreatedAt { get; set; }
    public DateTime? PublishedAt { get; set; }
    public string? PublishedByName { get; set; }
}

public sealed class TemplateInput
{
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public List<Guid> InspectionTypeIds { get; set; } = new();
    public List<Guid> ProductTypeIds { get; set; } = new();
    public SamplingSettingsDto Sampling { get; set; } = new();
    public TemplateContent Content { get; set; } = new();
}

public sealed class SamplingPlanDto
{
    public string Severity { get; set; } = "";
    public decimal Aql { get; set; }
    public string CodeLetter { get; set; } = "";
    public int SampleSize { get; set; }
    public int Accept { get; set; }
    public int Reject { get; set; }
}

/// <summary>What to inspect for a lot: the sample size and, for AQL, the plan per severity.</summary>
public sealed class SamplingResultDto
{
    public string Method { get; set; } = "None";
    public int LotSize { get; set; }
    /// <summary>Null when the template does not sample (method None).</summary>
    public int? SampleSize { get; set; }
    public List<SamplingPlanDto> Plans { get; set; } = new();
    /// <summary>AQL only: Normal, Tightened or Reduced (Release 4, P06).</summary>
    public string? Severity { get; set; }
    /// <summary>The severity came from the supplier's switching state (not the checklist's fixed choice).</summary>
    public bool Switching { get; set; }
}

public sealed class SamplingPreviewQuery
{
    public int LotSize { get; set; }
    public string Method { get; set; } = "Aql";
    public int? FixedSampleSize { get; set; }
    public decimal? SamplePercent { get; set; }
    public string AqlLevel { get; set; } = "II";
    public bool AqlTightened { get; set; }
    public decimal? AqlCritical { get; set; }
    public decimal? AqlMajor { get; set; }
    public decimal? AqlMinor { get; set; }
}
