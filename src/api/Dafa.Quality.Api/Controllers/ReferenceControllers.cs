using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.AspNetCore.Mvc;

namespace Dafa.Quality.Api.Controllers;

[Route("api/lookups")]
public class LookupsController : ApiControllerBase
{
    private readonly LookupService _service;

    public LookupsController(LookupService service)
    {
        _service = service;
    }

    [HttpGet]
    public Task<LookupsDto> Get(CancellationToken cancellationToken) => _service.GetAsync(cancellationToken);
}

/// <summary>Release 4 (P05): specifications per product type.</summary>
[Route("api/product-types")]
public class SpecificationsController : ApiControllerBase
{
    private readonly Dafa.Quality.Core.MasterData.SpecificationService _service;

    public SpecificationsController(Dafa.Quality.Core.MasterData.SpecificationService service)
    {
        _service = service;
    }

    [HttpGet("{id:guid}/specifications")]
    public Task<Dafa.Quality.Core.MasterData.ProductSpecificationsDto> Get(Guid id, CancellationToken ct) => _service.GetAsync(id, ct);

    [HttpPut("{id:guid}/specifications")]
    public Task<Dafa.Quality.Core.MasterData.ProductSpecificationsDto> Save(Guid id, [FromBody] Dafa.Quality.Core.MasterData.ProductSpecificationsInput input, CancellationToken ct) => _service.SaveAsync(id, input, ct);

    [HttpGet("specification-keys")]
    public Task<List<Dafa.Quality.Core.MasterData.SpecKeyDto>> Keys(CancellationToken ct) => _service.KeysAsync(ct);
}

[Route("api/admin/reference")]
public class ReferenceAdminController : ApiControllerBase
{
    private readonly ReferenceAdminService _service;

    public ReferenceAdminController(ReferenceAdminService service)
    {
        _service = service;
    }

    [HttpPost("product-types")]
    public Task<ProductTypeDto> CreateProductType([FromBody] ProductTypeInput input, CancellationToken ct) => _service.SaveProductTypeAsync(null, input, ct);

    [HttpPut("product-types/{id:guid}")]
    public Task<ProductTypeDto> UpdateProductType(Guid id, [FromBody] ProductTypeInput input, CancellationToken ct) => _service.SaveProductTypeAsync(id, input, ct);

    [HttpPost("inspection-types")]
    public Task<InspectionTypeDto> CreateInspectionType([FromBody] InspectionTypeInput input, CancellationToken ct) => _service.SaveInspectionTypeAsync(null, input, ct);

    [HttpPut("inspection-types/{id:guid}")]
    public Task<InspectionTypeDto> UpdateInspectionType(Guid id, [FromBody] InspectionTypeInput input, CancellationToken ct) => _service.SaveInspectionTypeAsync(id, input, ct);

    [HttpPost("suppliers")]
    public Task<SupplierDto> CreateSupplier([FromBody] SupplierInput input, CancellationToken ct) => _service.SaveSupplierAsync(null, input, ct);

    [HttpPut("suppliers/{id:guid}")]
    public Task<SupplierDto> UpdateSupplier(Guid id, [FromBody] SupplierInput input, CancellationToken ct) => _service.SaveSupplierAsync(id, input, ct);

    [HttpPost("defect-categories")]
    public Task<DefectCategoryDto> CreateDefectCategory([FromBody] DefectCategoryInput input, CancellationToken ct) => _service.SaveDefectCategoryAsync(null, input, ct);

    [HttpPut("defect-categories/{id:guid}")]
    public Task<DefectCategoryDto> UpdateDefectCategory(Guid id, [FromBody] DefectCategoryInput input, CancellationToken ct) => _service.SaveDefectCategoryAsync(id, input, ct);

    [HttpPost("defect-types")]
    public Task<DefectTypeDto> CreateDefectType([FromBody] DefectTypeInput input, CancellationToken ct) => _service.SaveDefectTypeAsync(null, input, ct);

    [HttpPut("defect-types/{id:guid}")]
    public Task<DefectTypeDto> UpdateDefectType(Guid id, [FromBody] DefectTypeInput input, CancellationToken ct) => _service.SaveDefectTypeAsync(id, input, ct);

    [HttpPut("sites/{id:guid}")]
    public Task<SiteDto> UpdateSite(Guid id, [FromBody] SiteInput input, CancellationToken ct) => _service.UpdateSiteAsync(id, input, ct);

    /// <summary>Whether a product type, defect category or defect type can be deleted (never used), and why not.</summary>
    [HttpGet("{kind}/{id:guid}/usage")]
    public Task<UsageDto> Usage(string kind, Guid id, CancellationToken ct) => _service.UsageAsync(kind, id, ct);

    [HttpDelete("product-types/{id:guid}")]
    public async Task<IActionResult> DeleteProductType(Guid id, CancellationToken ct)
    {
        await _service.DeleteProductTypeAsync(id, ct);
        return NoContent();
    }

    [HttpDelete("defect-categories/{id:guid}")]
    public async Task<IActionResult> DeleteDefectCategory(Guid id, CancellationToken ct)
    {
        await _service.DeleteDefectCategoryAsync(id, ct);
        return NoContent();
    }

    [HttpDelete("defect-types/{id:guid}")]
    public async Task<IActionResult> DeleteDefectType(Guid id, CancellationToken ct)
    {
        await _service.DeleteDefectTypeAsync(id, ct);
        return NoContent();
    }

    [HttpPut("fx-rates")]
    public Task<List<FxRateDto>> SaveFxRates([FromBody] FxRatesInput input, CancellationToken ct) => _service.SaveFxRatesAsync(input, ct);
}
