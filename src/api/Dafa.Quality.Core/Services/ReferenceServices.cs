using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.Services;

public static class TextMapping
{
    public static TextDto ToText(ITranslated t) => new() { En = t.Name, Da = t.NameDa, Pl = t.NamePl, It = t.NameIt };

    public static string Pick(ITranslated t, Language language) => LanguageCodes.Pick(language, t.Name, t.NameDa, t.NamePl, t.NameIt);

    public static string? Clean(string? value, int max = 200)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }
        var trimmed = value.Trim();
        return trimmed.Length > max ? trimmed.Substring(0, max) : trimmed;
    }

    public static void ValidateText(Validator v, TextDto? text, string field, string label)
    {
        v.RequireText(text?.En, field + ".en", label + " (English)");
    }

    public static ProductTypeDto ToDto(ProductType p) => new() { Id = p.Id, Code = p.Code, Name = ToText(p), IsActive = p.IsActive, SortOrder = p.SortOrder };

    public static InspectionTypeDto ToDto(InspectionType t) => new()
    {
        Id = t.Id,
        Code = t.Code,
        Name = ToText(t),
        IsSystem = t.IsSystem,
        RequiresApproval = t.RequiresApproval,
        OrderKind = t.OrderKind.ToString(),
        IsActive = t.IsActive,
        SortOrder = t.SortOrder
    };

    public static DefectTypeDto ToDto(DefectType t) => new()
    {
        Id = t.Id,
        CategoryId = t.CategoryId,
        Code = t.Code,
        Name = ToText(t),
        DefaultSeverity = t.DefaultSeverity.ToString(),
        IsActive = t.IsActive,
        SortOrder = t.SortOrder
    };
}

public sealed class LookupService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;

    public LookupService(IAppDbContext db, ICurrentUser currentUser)
    {
        _db = db;
        _currentUser = currentUser;
    }

    public async Task<LookupsDto> GetAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        var sites = await _db.Sites.AsNoTracking().OrderBy(s => s.SortOrder).ToListAsync(cancellationToken);
        var users = await _db.Users.AsNoTracking().Where(u => u.IsActive && !u.IsExternal).OrderBy(u => u.Name).ToListAsync(cancellationToken);
        var userSites = await _db.UserSites.AsNoTracking().ToListAsync(cancellationToken);
        var categories = await _db.DefectCategories.AsNoTracking().OrderBy(c => c.SortOrder).ToListAsync(cancellationToken);
        var defectTypes = await _db.DefectTypes.AsNoTracking().OrderBy(t => t.SortOrder).ToListAsync(cancellationToken);
        var suppliers = await _db.Suppliers.AsNoTracking().OrderBy(s => s.Name).ToListAsync(cancellationToken);
        var names = users.ToDictionary(u => u.Id, u => u.Name);
        if (profile.IsExternal)
        {
            suppliers = suppliers.Where(s => s.Id == profile.SupplierId).ToList();
            users = new List<AppUser>();
            userSites = new List<UserSite>();
        }
        return new LookupsDto
        {
            Sites = sites.Where(s => profile.CanSeeSite(s.Id)).Select(MeService.ToDto).ToList(),
            InspectionTypes = (await _db.InspectionTypes.AsNoTracking().OrderBy(t => t.SortOrder).ToListAsync(cancellationToken)).Select(TextMapping.ToDto).ToList(),
            ProductTypes = (await _db.ProductTypes.AsNoTracking().OrderBy(t => t.SortOrder).ToListAsync(cancellationToken)).Select(TextMapping.ToDto).ToList(),
            Suppliers = suppliers.Select(s => new SupplierDto
            {
                Id = s.Id,
                Number = s.Number,
                Name = s.Name,
                Email = s.Email,
                Country = s.Country,
                ResponsibleUserId = s.ResponsibleUserId,
                ResponsibleName = s.ResponsibleUserId is Guid rid && names.TryGetValue(rid, out var n) ? n : null,
                IsActive = s.IsActive
            }).ToList(),
            DefectCategories = categories.Select(c => new DefectCategoryDto
            {
                Id = c.Id,
                Name = TextMapping.ToText(c),
                IsActive = c.IsActive,
                SortOrder = c.SortOrder,
                Types = defectTypes.Where(t => t.CategoryId == c.Id).Select(TextMapping.ToDto).ToList()
            }).ToList(),
            // Suppliers see no costs, so no exchange rates either.
            FxRates = profile.IsExternal
                ? new List<FxRateDto>()
                : (await _db.FxRates.AsNoTracking().OrderBy(f => f.Currency).ToListAsync(cancellationToken))
                    .Select(f => new FxRateDto { Currency = f.Currency, RateToDkk = f.RateToDkk }).ToList(),
            Users = users.Select(u => new UserRefDto
            {
                Id = u.Id,
                Name = u.Name,
                Initials = u.Initials,
                Roles = u.Roles.ToNames(),
                SiteIds = userSites.Where(s => s.UserId == u.Id).Select(s => s.SiteId).ToList()
            }).ToList()
        };
    }

    /// <summary>Rate from a currency to DKK (1 when unknown).</summary>
    public static async Task<decimal> RateToDkkAsync(IAppDbContext db, string currency, CancellationToken cancellationToken)
    {
        var rate = await db.FxRates.AsNoTracking().Where(f => f.Currency == currency).Select(f => (decimal?)f.RateToDkk).FirstOrDefaultAsync(cancellationToken);
        return rate ?? 1m;
    }
}

/// <summary>Admin maintenance of reference data (QC department).</summary>
public sealed class ReferenceAdminService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditService _audit;

    public ReferenceAdminService(IAppDbContext db, ICurrentUser currentUser, AuditService audit)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
    }

    private async Task RequireAdminAsync(CancellationToken cancellationToken)
    {
        var profile = await _currentUser.GetProfileAsync(cancellationToken);
        Guard.Require(profile.IsAdmin, "Only administrators can change reference data.");
    }

    private static void Apply(ITranslatedWritable target, TextDto text)
    {
        target.Name = text.En.Trim();
        target.NameDa = TextMapping.Clean(text.Da);
        target.NamePl = TextMapping.Clean(text.Pl);
        target.NameIt = TextMapping.Clean(text.It);
    }

    private interface ITranslatedWritable
    {
        string Name { set; }
        string? NameDa { set; }
        string? NamePl { set; }
        string? NameIt { set; }
    }

    private sealed class Writer : ITranslatedWritable
    {
        private readonly Action<string> _en;
        private readonly Action<string?> _da;
        private readonly Action<string?> _pl;
        private readonly Action<string?> _it;

        public Writer(Action<string> en, Action<string?> da, Action<string?> pl, Action<string?> it)
        {
            _en = en;
            _da = da;
            _pl = pl;
            _it = it;
        }

        public string Name { set => _en(value); }
        public string? NameDa { set => _da(value); }
        public string? NamePl { set => _pl(value); }
        public string? NameIt { set => _it(value); }
    }

    private static Writer For(ProductType x) => new(v => x.Name = v, v => x.NameDa = v, v => x.NamePl = v, v => x.NameIt = v);
    private static Writer For(InspectionType x) => new(v => x.Name = v, v => x.NameDa = v, v => x.NamePl = v, v => x.NameIt = v);
    private static Writer For(DefectCategory x) => new(v => x.Name = v, v => x.NameDa = v, v => x.NamePl = v, v => x.NameIt = v);
    private static Writer For(DefectType x) => new(v => x.Name = v, v => x.NameDa = v, v => x.NamePl = v, v => x.NameIt = v);

    private static string NormalizeCode(string? code) => (code ?? "").Trim().ToUpperInvariant();

    // ----- Product types -----

    public async Task<ProductTypeDto> SaveProductTypeAsync(Guid? id, ProductTypeInput input, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var v = new Validator();
        v.RequireText(input.Code, "code", "Code", 32);
        TextMapping.ValidateText(v, input.Name, "name", "Name");
        v.ThrowIfInvalid();
        var code = NormalizeCode(input.Code);
        if (await _db.ProductTypes.AnyAsync(p => p.Code == code && p.Id != (id ?? Guid.Empty), cancellationToken))
        {
            throw new InputValidationException("code", "Another product type already uses this code.");
        }
        ProductType entity;
        if (id is null)
        {
            entity = new ProductType { Id = Guid.NewGuid() };
            _db.ProductTypes.Add(entity);
        }
        else
        {
            entity = await _db.ProductTypes.FirstOrDefaultAsync(p => p.Id == id, cancellationToken) ?? throw new NotFoundException("Product type not found.");
        }
        entity.Code = code;
        Apply(For(entity), input.Name);
        entity.IsActive = input.IsActive;
        entity.SortOrder = input.SortOrder;
        _audit.Record("ProductType", entity.Id, id is null ? "Created" : "Updated", entity.Code + " " + entity.Name);
        await _db.SaveChangesAsync(cancellationToken);
        return TextMapping.ToDto(entity);
    }

    // ----- Inspection types -----

    public async Task<InspectionTypeDto> SaveInspectionTypeAsync(Guid? id, InspectionTypeInput input, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var v = new Validator();
        TextMapping.ValidateText(v, input.Name, "name", "Name");
        if (!Enum.TryParse<OrderKind>(input.OrderKind, true, out var kind))
        {
            v.Add("orderKind", "Order kind must be Production, Purchase or None.");
        }
        if (id is null)
        {
            v.RequireText(input.Code, "code", "Code", 32);
        }
        v.ThrowIfInvalid();
        InspectionType entity;
        if (id is null)
        {
            var code = input.Code.Trim();
            if (await _db.InspectionTypes.AnyAsync(t => t.Code == code, cancellationToken))
            {
                throw new InputValidationException("code", "Another inspection type already uses this code.");
            }
            entity = new InspectionType { Id = Guid.NewGuid(), Code = code, IsSystem = false };
            _db.InspectionTypes.Add(entity);
        }
        else
        {
            entity = await _db.InspectionTypes.FirstOrDefaultAsync(t => t.Id == id, cancellationToken) ?? throw new NotFoundException("Inspection type not found.");
        }
        Apply(For(entity), input.Name);
        entity.RequiresApproval = input.RequiresApproval;
        entity.OrderKind = kind;
        entity.IsActive = entity.IsSystem || input.IsActive;
        entity.SortOrder = input.SortOrder;
        _audit.Record("InspectionType", entity.Id, id is null ? "Created" : "Updated", entity.Name);
        await _db.SaveChangesAsync(cancellationToken);
        return TextMapping.ToDto(entity);
    }

    // ----- Suppliers -----

    public async Task<SupplierDto> SaveSupplierAsync(Guid? id, SupplierInput input, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var v = new Validator();
        v.RequireText(input.Number, "number", "Supplier number", 32);
        v.RequireText(input.Name, "name", "Name");
        if (!string.IsNullOrWhiteSpace(input.Email) && !input.Email.Contains('@'))
        {
            v.Add("email", "Enter a valid e-mail address.");
        }
        v.ThrowIfInvalid();
        var number = input.Number.Trim();
        if (await _db.Suppliers.AnyAsync(s => s.Number == number && s.Id != (id ?? Guid.Empty), cancellationToken))
        {
            throw new InputValidationException("number", "Another supplier already uses this number.");
        }
        if (input.ResponsibleUserId is Guid rid && !await _db.Users.AnyAsync(u => u.Id == rid && u.IsActive && !u.IsExternal, cancellationToken))
        {
            throw new InputValidationException("responsibleUserId", "Choose an active internal user.");
        }
        Supplier entity;
        if (id is null)
        {
            entity = new Supplier { Id = Guid.NewGuid() };
            _db.Suppliers.Add(entity);
        }
        else
        {
            entity = await _db.Suppliers.FirstOrDefaultAsync(s => s.Id == id, cancellationToken) ?? throw new NotFoundException("Supplier not found.");
        }
        entity.Number = number;
        entity.Name = input.Name.Trim();
        entity.Email = TextMapping.Clean(input.Email, 320);
        entity.Country = TextMapping.Clean(input.Country, 64);
        entity.ResponsibleUserId = input.ResponsibleUserId;
        entity.IsActive = input.IsActive;
        _audit.Record("Supplier", entity.Id, id is null ? "Created" : "Updated", entity.Number + " " + entity.Name);
        await _db.SaveChangesAsync(cancellationToken);
        return new SupplierDto
        {
            Id = entity.Id,
            Number = entity.Number,
            Name = entity.Name,
            Email = entity.Email,
            Country = entity.Country,
            ResponsibleUserId = entity.ResponsibleUserId,
            IsActive = entity.IsActive
        };
    }

    // ----- Defect catalogue -----

    public async Task<DefectCategoryDto> SaveDefectCategoryAsync(Guid? id, DefectCategoryInput input, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var v = new Validator();
        TextMapping.ValidateText(v, input.Name, "name", "Name");
        v.ThrowIfInvalid();
        DefectCategory entity;
        if (id is null)
        {
            entity = new DefectCategory { Id = Guid.NewGuid() };
            _db.DefectCategories.Add(entity);
        }
        else
        {
            entity = await _db.DefectCategories.FirstOrDefaultAsync(c => c.Id == id, cancellationToken) ?? throw new NotFoundException("Defect category not found.");
        }
        Apply(For(entity), input.Name);
        entity.IsActive = input.IsActive;
        entity.SortOrder = input.SortOrder;
        _audit.Record("DefectCategory", entity.Id, id is null ? "Created" : "Updated", entity.Name);
        await _db.SaveChangesAsync(cancellationToken);
        return new DefectCategoryDto { Id = entity.Id, Name = TextMapping.ToText(entity), IsActive = entity.IsActive, SortOrder = entity.SortOrder };
    }

    public async Task<DefectTypeDto> SaveDefectTypeAsync(Guid? id, DefectTypeInput input, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var v = new Validator();
        v.RequireText(input.Code, "code", "Code", 32);
        TextMapping.ValidateText(v, input.Name, "name", "Name");
        if (!Enum.TryParse<Severity>(input.DefaultSeverity, true, out var severity))
        {
            v.Add("defaultSeverity", "Severity must be Critical, Major or Minor.");
        }
        v.ThrowIfInvalid();
        if (!await _db.DefectCategories.AnyAsync(c => c.Id == input.CategoryId, cancellationToken))
        {
            throw new InputValidationException("categoryId", "Choose a category.");
        }
        var code = NormalizeCode(input.Code);
        if (await _db.DefectTypes.AnyAsync(t => t.Code == code && t.Id != (id ?? Guid.Empty), cancellationToken))
        {
            throw new InputValidationException("code", "Another defect type already uses this code.");
        }
        DefectType entity;
        if (id is null)
        {
            entity = new DefectType { Id = Guid.NewGuid() };
            _db.DefectTypes.Add(entity);
        }
        else
        {
            entity = await _db.DefectTypes.FirstOrDefaultAsync(t => t.Id == id, cancellationToken) ?? throw new NotFoundException("Defect type not found.");
        }
        entity.CategoryId = input.CategoryId;
        entity.Code = code;
        Apply(For(entity), input.Name);
        entity.DefaultSeverity = severity;
        entity.IsActive = input.IsActive;
        entity.SortOrder = input.SortOrder;
        _audit.Record("DefectType", entity.Id, id is null ? "Created" : "Updated", entity.Code + " " + entity.Name);
        await _db.SaveChangesAsync(cancellationToken);
        return TextMapping.ToDto(entity);
    }

    // ----- Sites and rates -----

    public async Task<SiteDto> UpdateSiteAsync(Guid id, SiteInput input, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var v = new Validator();
        v.RequireText(input.Name, "name", "Name");
        v.RequireText(input.LegalEntity, "legalEntity", "Legal entity");
        v.Require(!string.IsNullOrWhiteSpace(input.Currency) && input.Currency.Trim().Length == 3, "currency", "Currency must be a 3-letter code.");
        v.Require(input.HourlyRate >= 0, "hourlyRate", "Hourly rate cannot be negative.");
        v.ThrowIfInvalid();
        var site = await _db.Sites.FirstOrDefaultAsync(s => s.Id == id, cancellationToken) ?? throw new NotFoundException("Site not found.");
        site.Name = input.Name.Trim();
        site.LegalEntity = input.LegalEntity.Trim();
        site.Currency = input.Currency.Trim().ToUpperInvariant();
        site.HourlyRate = input.HourlyRate;
        site.IsActive = input.IsActive;
        _audit.Record("Site", site.Id, "Updated", site.Code + ": rate " + site.HourlyRate + " " + site.Currency);
        await _db.SaveChangesAsync(cancellationToken);
        return MeService.ToDto(site);
    }

    public async Task<List<FxRateDto>> SaveFxRatesAsync(FxRatesInput input, CancellationToken cancellationToken)
    {
        await RequireAdminAsync(cancellationToken);
        var v = new Validator();
        for (var i = 0; i < input.Rates.Count; i++)
        {
            var r = input.Rates[i];
            v.Require(!string.IsNullOrWhiteSpace(r.Currency) && r.Currency.Trim().Length == 3, $"rates[{i}].currency", "Currency must be a 3-letter code.");
            v.Require(r.RateToDkk > 0, $"rates[{i}].rateToDkk", "Rate must be above zero.");
        }
        v.ThrowIfInvalid();
        var existing = await _db.FxRates.ToListAsync(cancellationToken);
        var changes = new List<AuditChange>();
        foreach (var r in input.Rates)
        {
            var currency = r.Currency.Trim().ToUpperInvariant();
            var row = existing.FirstOrDefault(x => x.Currency == currency);
            var before = row is null ? null : AuditChange.Format(row.RateToDkk);
            if (row is null)
            {
                row = new FxRate { Id = Guid.NewGuid(), Currency = currency };
                _db.FxRates.Add(row);
                existing.Add(row);
            }
            row.RateToDkk = currency == "DKK" ? 1m : r.RateToDkk;
            row.UpdatedAt = DateTime.UtcNow;
            var after = AuditChange.Format(row.RateToDkk);
            if (before != after)
            {
                changes.Add(new AuditChange(currency + " to DKK", before, after));
            }
        }
        _audit.Record("Settings", null, "FxRates", string.Join(", ", input.Rates.Select(r => r.Currency + "=" + r.RateToDkk)), changes);
        await _db.SaveChangesAsync(cancellationToken);
        return existing.OrderBy(x => x.Currency).Select(x => new FxRateDto { Currency = x.Currency, RateToDkk = x.RateToDkk }).ToList();
    }
}
