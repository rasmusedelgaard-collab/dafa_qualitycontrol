using System.Text.Json;
using System.Text.RegularExpressions;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Inspections;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.MasterData;

/// <summary>A characteristic of a product type's specification (Release 4, P05).</summary>
public sealed class SpecCharacteristicDto
{
    /// <summary>The key checklists bind to (e.g. WIDTH): upper case letters, digits, - and _.</summary>
    public string Key { get; set; } = "";
    public string Name { get; set; } = "";
    public decimal? Nominal { get; set; }
    public decimal? Lower { get; set; }
    public decimal? Upper { get; set; }
    public string? Unit { get; set; }
    /// <summary>Critical to quality: a failed measurement counts as a critical nonconformity.</summary>
    public bool CriticalToQuality { get; set; }
    /// <summary>Drawing number or reference (free text).</summary>
    public string? DrawingRef { get; set; }
}

public sealed class ProductSpecificationsDto
{
    public Guid ProductTypeId { get; set; }
    public string ProductTypeCode { get; set; } = "";
    /// <summary>Raised on every saved change; 0 when nothing was saved yet.</summary>
    public int Revision { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public string? UpdatedByName { get; set; }
    public List<SpecCharacteristicDto> Characteristics { get; set; } = new();
}

public sealed class ProductSpecificationsInput
{
    /// <summary>The revision the change was made on (a newer one on the server is a conflict).</summary>
    public int Revision { get; set; }
    public List<SpecCharacteristicDto> Characteristics { get; set; } = new();
}

/// <summary>A characteristic key in use, for binding checklist measurements in the editor.</summary>
public sealed class SpecKeyDto
{
    public string Key { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Unit { get; set; }
    public List<string> ProductTypeCodes { get; set; } = new();
}

/// <summary>
/// Release 4 (P05): specifications per product type (not per item). Admins keep them in Settings ›
/// Product types; a checklist measurement bound to a characteristic key takes its limits from the
/// inspected item's product type when an inspection starts, and keeps a copy of them.
/// </summary>
public sealed partial class SpecificationService
{
    public const int MaxCharacteristics = 100;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;
    private readonly IClock _clock;

    public SpecificationService(IAppDbContext db, ICurrentUser currentUser, AuditService audit, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
        _clock = clock;
    }

    [GeneratedRegex("^[A-Z0-9][A-Z0-9_-]{0,31}$")]
    private static partial Regex KeyPattern();

    public static List<SpecCharacteristicDto> Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new List<SpecCharacteristicDto>();
        }
        try
        {
            return JsonSerializer.Deserialize<List<SpecCharacteristicDto>>(json, Json) ?? new List<SpecCharacteristicDto>();
        }
        catch (JsonException)
        {
            return new List<SpecCharacteristicDto>();
        }
    }

    public async Task<ProductSpecificationsDto> GetAsync(Guid productTypeId, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Specifications are internal.");
        var type = await _db.ProductTypes.AsNoTracking().FirstOrDefaultAsync(p => p.Id == productTypeId, ct) ?? throw new NotFoundException("Product type not found.");
        return await ToDtoAsync(type, ct);
    }

    public async Task<ProductSpecificationsDto> SaveAsync(Guid productTypeId, ProductSpecificationsInput input, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can change specifications.");
        var type = await _db.ProductTypes.FirstOrDefaultAsync(p => p.Id == productTypeId, ct) ?? throw new NotFoundException("Product type not found.");
        if (input.Revision != type.SpecRevision)
        {
            throw new ConflictException("Someone else changed this specification. Reload to see the latest revision.", ProblemTypes.Stale);
        }
        var v = new Validator();
        var rows = input.Characteristics ?? new List<SpecCharacteristicDto>();
        v.Require(rows.Count <= MaxCharacteristics, "characteristics", $"A specification can have at most {MaxCharacteristics} characteristics.");
        var clean = new List<SpecCharacteristicDto>();
        var keys = new HashSet<string>(StringComparer.Ordinal);
        for (var n = 0; n < rows.Count && n < MaxCharacteristics; n++)
        {
            var r = rows[n];
            var f = $"characteristics.{n}";
            var key = (r.Key ?? "").Trim().ToUpperInvariant();
            v.Require(KeyPattern().IsMatch(key), f + ".key", "Key: 1–32 letters, digits, - or _ (e.g. WIDTH).");
            v.Require(keys.Add(key), f + ".key", "Each key can be used once.");
            v.RequireText(r.Name, f + ".name", "Name", 100);
            v.Require(r.Lower is not null || r.Upper is not null, f + ".lower", "Give a lower or an upper limit.");
            v.Require(r.Lower is null || r.Upper is null || r.Lower <= r.Upper, f + ".upper", "The upper limit must be at least the lower limit.");
            v.Require((r.Unit ?? "").Trim().Length <= 16, f + ".unit", "Unit can be at most 16 characters.");
            v.Require((r.DrawingRef ?? "").Trim().Length <= 100, f + ".drawingRef", "Drawing reference can be at most 100 characters.");
            clean.Add(new SpecCharacteristicDto
            {
                Key = key,
                Name = (r.Name ?? "").Trim(),
                Nominal = r.Nominal,
                Lower = r.Lower,
                Upper = r.Upper,
                Unit = string.IsNullOrWhiteSpace(r.Unit) ? null : r.Unit.Trim(),
                CriticalToQuality = r.CriticalToQuality,
                DrawingRef = string.IsNullOrWhiteSpace(r.DrawingRef) ? null : r.DrawingRef.Trim()
            });
        }
        v.ThrowIfInvalid();
        var json = JsonSerializer.Serialize(clean, Json);
        if (json != (type.SpecificationsJson ?? JsonSerializer.Serialize(new List<SpecCharacteristicDto>(), Json)))
        {
            type.SpecificationsJson = json;
            type.SpecRevision++;
            type.SpecUpdatedAt = _clock.UtcNow;
            type.SpecUpdatedById = profile.UserId;
            var ctq = clean.Count(c => c.CriticalToQuality);
            _audit.Record("ProductType", type.Id, "Specification saved",
                $"Specification of {type.Code} saved as revision {type.SpecRevision}: {clean.Count} characteristic(s){(ctq > 0 ? $", {ctq} critical to quality" : "")}.");
            await _db.SaveChangesAsync(ct);
        }
        return await ToDtoAsync(type, ct);
    }

    public async Task<List<SpecKeyDto>> KeysAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Specifications are internal.");
        var types = await _db.ProductTypes.AsNoTracking().Where(p => p.SpecificationsJson != null).OrderBy(p => p.SortOrder).ToListAsync(ct);
        var keys = new Dictionary<string, SpecKeyDto>(StringComparer.Ordinal);
        foreach (var type in types)
        {
            foreach (var c in Parse(type.SpecificationsJson))
            {
                if (!keys.TryGetValue(c.Key, out var dto))
                {
                    keys[c.Key] = dto = new SpecKeyDto { Key = c.Key, Name = c.Name, Unit = c.Unit };
                }
                dto.ProductTypeCodes.Add(type.Code);
            }
        }
        return keys.Values.OrderBy(k => k.Key, StringComparer.Ordinal).ToList();
    }

    private async Task<ProductSpecificationsDto> ToDtoAsync(ProductType type, CancellationToken ct)
    {
        var name = type.SpecUpdatedById is Guid uid ? await _db.Users.AsNoTracking().Where(u => u.Id == uid).Select(u => u.Name).FirstOrDefaultAsync(ct) : null;
        return new ProductSpecificationsDto
        {
            ProductTypeId = type.Id,
            ProductTypeCode = type.Code,
            Revision = type.SpecRevision,
            UpdatedAt = type.SpecUpdatedAt,
            UpdatedByName = name,
            Characteristics = Parse(type.SpecificationsJson)
        };
    }

    /// <summary>
    /// Copies the product type's limits into the measurements of an inspection's checklist that are
    /// bound to a characteristic. A bound measurement without a matching characteristic keeps the
    /// checklist's own limits. A critical-to-quality characteristic makes a failed measurement a
    /// critical nonconformity. Returns the revision used, or null when nothing was taken over.
    /// </summary>
    public static SnapshotSpecification? Apply(TemplateContent content, ProductType? type, DateTime now)
    {
        if (type is null || string.IsNullOrWhiteSpace(type.SpecificationsJson))
        {
            return null;
        }
        var characteristics = Parse(type.SpecificationsJson).ToDictionary(c => c.Key, StringComparer.OrdinalIgnoreCase);
        var applied = false;
        foreach (var item in content.AllItems)
        {
            if (item.Type != ItemTypes.Measurement || string.IsNullOrWhiteSpace(item.SpecKey) || !characteristics.TryGetValue(item.SpecKey.Trim(), out var c))
            {
                continue;
            }
            item.Min = c.Lower;
            item.Max = c.Upper;
            item.Nominal = c.Nominal;
            if (!string.IsNullOrWhiteSpace(c.Unit))
            {
                item.Unit = c.Unit;
            }
            if (c.CriticalToQuality)
            {
                item.Severity = "Critical";
            }
            item.Spec = new AppliedSpec { ProductTypeCode = type.Code, Revision = type.SpecRevision, Characteristic = c.Name, CriticalToQuality = c.CriticalToQuality, DrawingRef = c.DrawingRef };
            applied = true;
        }
        return applied
            ? new SnapshotSpecification { ProductTypeId = type.Id, ProductTypeCode = type.Code, Revision = type.SpecRevision, RevisionDate = type.SpecUpdatedAt, CopiedAt = now }
            : null;
    }
}
