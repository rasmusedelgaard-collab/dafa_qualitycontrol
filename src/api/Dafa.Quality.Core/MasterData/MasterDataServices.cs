using System.Text.Json;
using System.Text.Json.Serialization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.MasterData;

/// <summary>Reads and writes the sync setup and the last run per entity (two AppSetting rows).</summary>
public sealed class MasterDataStore
{
    public const string SettingsKey = "masterdata.settings";
    public const string StatusKey = "masterdata.status";

    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly IAppDbContext _db;

    public MasterDataStore(IAppDbContext db)
    {
        _db = db;
    }

    public async Task<MasterDataSettings> SettingsAsync(CancellationToken ct) =>
        Read<MasterDataSettings>(await ValueAsync(SettingsKey, ct)) ?? new MasterDataSettings();

    public async Task<Dictionary<MasterDataEntity, MasterDataRunStatus>> StatusAsync(CancellationToken ct) =>
        Read<Dictionary<MasterDataEntity, MasterDataRunStatus>>(await ValueAsync(StatusKey, ct)) ?? new Dictionary<MasterDataEntity, MasterDataRunStatus>();

    public Task SaveSettingsAsync(MasterDataSettings settings, CancellationToken ct) => WriteAsync(SettingsKey, settings, ct);

    public Task SaveStatusAsync(Dictionary<MasterDataEntity, MasterDataRunStatus> status, CancellationToken ct) => WriteAsync(StatusKey, status, ct);

    /// <summary>True when the entity is synced from a source (then rows are maintained there, not by hand).</summary>
    public async Task<bool> SyncActiveAsync(MasterDataEntity entity, CancellationToken ct) =>
        (await SettingsAsync(ct)).SourceOf(entity) != SyncSourceKind.None;

    private async Task<string?> ValueAsync(string key, CancellationToken ct) =>
        await _db.Settings.AsNoTracking().Where(s => s.Key == key).Select(s => s.Value).FirstOrDefaultAsync(ct);

    private static T? Read<T>(string? value) where T : class
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }
        try
        {
            return JsonSerializer.Deserialize<T>(value, Json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private async Task WriteAsync<T>(string key, T value, CancellationToken ct)
    {
        var row = _db.Settings.Local.FirstOrDefault(s => s.Key == key) ?? await _db.Settings.FirstOrDefaultAsync(s => s.Key == key, ct);
        if (row is null)
        {
            row = new AppSetting { Id = Guid.NewGuid(), Key = key };
            _db.Settings.Add(row);
        }
        row.Value = JsonSerializer.Serialize(value, Json);
    }
}

/// <summary>
/// Copies items, product types, suppliers and customers from the chosen source (ERP SQL or Power BI)
/// into the app. Upsert by key (item number, product type code, supplier number, site and customer
/// number); nothing is ever deleted:
/// rows the source no longer returns are marked inactive. A source that returns no rows changes
/// nothing (an empty answer is far more likely a broken view than an empty master). Each run is
/// audited with its counts and its result is kept for Settings › Data sync.
/// </summary>
public sealed class MasterDataSyncService
{
    public const int MaxRows = 200_000;

    private readonly IAppDbContext _db;
    private readonly IEnumerable<IMasterDataSource> _sources;
    private readonly MasterDataStore _store;
    private readonly AuditService _audit;
    private readonly IClock _clock;

    public MasterDataSyncService(IAppDbContext db, IEnumerable<IMasterDataSource> sources, MasterDataStore store, AuditService audit, IClock clock)
    {
        _db = db;
        _sources = sources;
        _store = store;
        _audit = audit;
        _clock = clock;
    }

    public IMasterDataSource? Source(SyncSourceKind kind) => _sources.FirstOrDefault(s => s.Kind == kind);

    /// <summary>Syncs one entity from its configured source. Returns the run status (also stored and audited).</summary>
    public async Task<MasterDataRunStatus> SyncAsync(MasterDataEntity entity, string triggeredBy, CancellationToken ct)
    {
        var settings = await _store.SettingsAsync(ct);
        var kind = settings.SourceOf(entity);
        var status = new MasterDataRunStatus { LastRunAt = _clock.UtcNow, Source = kind, TriggeredBy = triggeredBy };
        try
        {
            var source = kind == SyncSourceKind.None ? null : Source(kind);
            if (source is null)
            {
                throw new InvalidOperationException(kind == SyncSourceKind.None ? "No sync source is chosen." : "The source is not available on this server.");
            }
            var reason = source.NotConfiguredReason(entity, settings);
            if (reason is not null)
            {
                throw new InvalidOperationException(reason);
            }
            var rows = await source.FetchAsync(entity, settings, ct);
            if (rows.Count == 0)
            {
                throw new InvalidOperationException("The source returned no rows, so nothing was changed.");
            }
            if (rows.Count > MaxRows)
            {
                throw new InvalidOperationException($"The source returned more than {MaxRows:N0} rows; narrow the query or view.");
            }
            var source2 = kind == SyncSourceKind.Sql ? MasterDataSource.Sql : MasterDataSource.PowerBi;
            switch (entity)
            {
                case MasterDataEntity.Items:
                    await UpsertItemsAsync(rows, source2, status, ct);
                    break;
                case MasterDataEntity.ProductTypes:
                    await UpsertProductTypesAsync(rows, source2, status, ct);
                    break;
                case MasterDataEntity.Customers:
                    await UpsertCustomersAsync(rows, source2, status, ct);
                    break;
                default:
                    await UpsertSuppliersAsync(rows, source2, status, ct);
                    break;
            }
            if (entity == MasterDataEntity.Customers)
            {
                // Complaints logged before their customer was synced are linked by name now.
                await _db.SaveChangesAsync(ct);
                status.Linked = await CustomerLinks.LinkComplaintsAsync(_db, ct);
            }
            status.Ok = true;
            _audit.Record("MasterData", null, "Sync", $"{Label(entity)} from {SourceLabel(kind)}: {status.Read} read, {status.Added} new, {status.Updated} updated, {status.Deactivated} marked inactive{(status.Skipped > 0 ? $", {status.Skipped} skipped without key" : "")}{(status.Linked > 0 ? $", {status.Linked} complaint(s) linked by name" : "")}.", Array.Empty<AuditChange>());
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _db.DiscardChanges();
            status.Ok = false;
            status.Error = Cut(ex.Message, 500);
            _audit.Record("MasterData", null, "Sync failed", $"{Label(entity)} from {SourceLabel(kind)}: {status.Error}", Array.Empty<AuditChange>());
        }
        var all = await _store.StatusAsync(ct);
        all[entity] = status;
        await _store.SaveStatusAsync(all, ct);
        await _db.SaveChangesAsync(ct);
        return status;
    }

    public static string Label(MasterDataEntity entity) => entity switch
    {
        MasterDataEntity.Items => "Items",
        MasterDataEntity.ProductTypes => "Product types",
        MasterDataEntity.Customers => "Customers",
        _ => "Suppliers"
    };

    public static string SourceLabel(SyncSourceKind kind) => kind switch
    {
        SyncSourceKind.Sql => "ERP SQL",
        SyncSourceKind.PowerBi => "Power BI",
        _ => "no source"
    };

    private async Task UpsertItemsAsync(IReadOnlyList<MasterDataRow> rows, MasterDataSource source, MasterDataRunStatus status, CancellationToken ct)
    {
        var existing = await _db.Items.ToListAsync(ct);
        var byKey = existing.ToDictionary(i => i.Number, StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var now = _clock.UtcNow;
        foreach (var row in rows)
        {
            status.Read++;
            var number = Clip(row.Text("ItemNo", "ItemNumber", "Number"), 64);
            if (number is null)
            {
                status.Skipped++;
                continue;
            }
            seen.Add(number);
            var name = Clip(row.Text("ItemName", "Name", "Description"), 300) ?? number;
            var productType = row.Has("ProductTypeCode", "ProductType") ? Clip(row.Text("ProductTypeCode", "ProductType"), 32)?.ToUpperInvariant() : null;
            var unit = Clip(row.Text("Unit", "UnitOfMeasure"), 16) ?? "pcs";
            var active = row.Active("IsActive", "Active");
            if (!byKey.TryGetValue(number, out var item))
            {
                item = new Item { Id = Guid.NewGuid(), Number = number };
                _db.Items.Add(item);
                byKey[number] = item;
                status.Added++;
            }
            else if (item.Name != name || item.ProductTypeCode != productType || item.Unit != unit || item.IsActive != active || item.Source != source)
            {
                status.Updated++;
            }
            else
            {
                item.SyncedAt = now;
                continue;
            }
            item.Name = name;
            item.ProductTypeCode = productType;
            item.Unit = unit;
            item.IsActive = active;
            item.Source = source;
            item.SyncedAt = now;
            item.UpdatedAt = now;
        }
        foreach (var item in existing.Where(i => i.IsActive && !seen.Contains(i.Number)))
        {
            item.IsActive = false;
            item.UpdatedAt = now;
            status.Deactivated++;
        }
    }

    private async Task UpsertProductTypesAsync(IReadOnlyList<MasterDataRow> rows, MasterDataSource source, MasterDataRunStatus status, CancellationToken ct)
    {
        var existing = await _db.ProductTypes.ToListAsync(ct);
        var byKey = existing.ToDictionary(p => p.Code, StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var nextSort = existing.Count == 0 ? 1 : existing.Max(p => p.SortOrder) + 1;
        var now = _clock.UtcNow;
        foreach (var row in rows)
        {
            status.Read++;
            var code = Clip(row.Text("ProductTypeCode", "Code"), 32)?.ToUpperInvariant();
            if (code is null)
            {
                status.Skipped++;
                continue;
            }
            seen.Add(code);
            var name = Clip(row.Text("Name", "NameEn", "ProductTypeName", "Description"), 200) ?? code;
            var active = row.Active("IsActive", "Active");
            // Translations only when the source has the column; otherwise the ones typed in the app stay.
            var da = row.Has("NameDa") ? Clip(row.Text("NameDa"), 200) : null;
            var pl = row.Has("NamePl") ? Clip(row.Text("NamePl"), 200) : null;
            var it = row.Has("NameIt") ? Clip(row.Text("NameIt"), 200) : null;
            if (!byKey.TryGetValue(code, out var type))
            {
                type = new ProductType { Id = Guid.NewGuid(), Code = code, SortOrder = nextSort++ };
                _db.ProductTypes.Add(type);
                byKey[code] = type;
                status.Added++;
            }
            else if (type.Name != name || type.IsActive != active || type.Source != source
                || (row.Has("NameDa") && type.NameDa != da) || (row.Has("NamePl") && type.NamePl != pl) || (row.Has("NameIt") && type.NameIt != it))
            {
                status.Updated++;
            }
            else
            {
                type.SyncedAt = now;
                continue;
            }
            type.Name = name;
            if (row.Has("NameDa"))
            {
                type.NameDa = da;
            }
            if (row.Has("NamePl"))
            {
                type.NamePl = pl;
            }
            if (row.Has("NameIt"))
            {
                type.NameIt = it;
            }
            type.IsActive = active;
            type.Source = source;
            type.SyncedAt = now;
        }
        foreach (var type in existing.Where(p => p.IsActive && !seen.Contains(p.Code)))
        {
            type.IsActive = false;
            status.Deactivated++;
        }
    }

    private async Task UpsertSuppliersAsync(IReadOnlyList<MasterDataRow> rows, MasterDataSource source, MasterDataRunStatus status, CancellationToken ct)
    {
        var existing = await _db.Suppliers.ToListAsync(ct);
        var byKey = existing.ToDictionary(s => s.Number, StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var now = _clock.UtcNow;
        foreach (var row in rows)
        {
            status.Read++;
            var number = Clip(row.Text("SupplierNumber", "SupplierNo", "Number"), 32);
            if (number is null)
            {
                status.Skipped++;
                continue;
            }
            seen.Add(number);
            var name = Clip(row.Text("SupplierName", "Name"), 200) ?? number;
            var active = row.Active("IsActive", "Active");
            var hasEmail = row.Has("Email");
            var email = Clip(row.Text("Email"), 320);
            if (email is not null && !email.Contains('@'))
            {
                email = null;
            }
            var hasCountry = row.Has("Country");
            var country = Clip(row.Text("Country"), 64);
            var hasReg = row.Has("RegistrationNumber", "VatNumber", "CompanyRegistrationNumber");
            var reg = Clip(row.Text("RegistrationNumber", "VatNumber", "CompanyRegistrationNumber"), 64);
            if (!byKey.TryGetValue(number, out var supplier))
            {
                supplier = new Supplier { Id = Guid.NewGuid(), Number = number };
                _db.Suppliers.Add(supplier);
                byKey[number] = supplier;
                status.Added++;
            }
            else if (supplier.Name != name || supplier.IsActive != active || supplier.Source != source
                || (hasEmail && supplier.Email != email) || (hasCountry && supplier.Country != country) || (hasReg && supplier.RegistrationNumber != reg))
            {
                status.Updated++;
            }
            else
            {
                supplier.SyncedAt = now;
                continue;
            }
            supplier.Name = name;
            if (hasEmail)
            {
                supplier.Email = email;
            }
            if (hasCountry)
            {
                supplier.Country = country;
            }
            if (hasReg)
            {
                supplier.RegistrationNumber = reg;
            }
            supplier.IsActive = active;
            supplier.Source = source;
            supplier.SyncedAt = now;
        }
        foreach (var supplier in existing.Where(s => s.IsActive && !seen.Contains(s.Number)))
        {
            supplier.IsActive = false;
            status.Deactivated++;
        }
    }

    /// <summary>
    /// Customers per site: the site comes from a SiteCode column (the site's code or its order source
    /// key); a per-site SQL query fills it in. Rows of an unknown site are skipped. Only sites the run
    /// returned rows for are checked for customers that disappeared, so a site whose ERP is not
    /// connected yet keeps its list.
    /// </summary>
    private async Task UpsertCustomersAsync(IReadOnlyList<MasterDataRow> rows, MasterDataSource source, MasterDataRunStatus status, CancellationToken ct)
    {
        var sites = await _db.Sites.AsNoTracking().ToListAsync(ct);
        var siteBy = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase);
        foreach (var site in sites)
        {
            siteBy[site.Code] = site.Id;
            if (!string.IsNullOrWhiteSpace(site.OrderSourceKey))
            {
                siteBy.TryAdd(site.OrderSourceKey.Trim(), site.Id);
            }
        }
        var existing = await _db.Customers.ToListAsync(ct);
        var byKey = existing.ToDictionary(c => CustomerKey(c.SiteId, c.Number), StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var sitesSeen = new HashSet<Guid>();
        var now = _clock.UtcNow;
        foreach (var row in rows)
        {
            status.Read++;
            var number = Clip(row.Text("CustomerNo", "CustomerNumber", "CustomerId", "Number"), 32);
            var siteCode = row.Text("SiteCode", "Site", "Company");
            if (number is null || siteCode is null || !siteBy.TryGetValue(siteCode, out var siteId))
            {
                status.Skipped++;
                continue;
            }
            var key = CustomerKey(siteId, number);
            seen.Add(key);
            sitesSeen.Add(siteId);
            var name = Clip(row.Text("CustomerName", "Name"), 200) ?? number;
            var active = row.Active("IsActive", "Active");
            var hasCountry = row.Has("Country");
            var country = Clip(row.Text("Country"), 64);
            if (!byKey.TryGetValue(key, out var customer))
            {
                customer = new Customer { Id = Guid.NewGuid(), SiteId = siteId, Number = number };
                _db.Customers.Add(customer);
                byKey[key] = customer;
                status.Added++;
            }
            else if (customer.Name != name || customer.IsActive != active || customer.Source != source || (hasCountry && customer.Country != country))
            {
                status.Updated++;
            }
            else
            {
                customer.SyncedAt = now;
                continue;
            }
            customer.Name = name;
            if (hasCountry)
            {
                customer.Country = country;
            }
            customer.IsActive = active;
            customer.Source = source;
            customer.SyncedAt = now;
            customer.UpdatedAt = now;
        }
        foreach (var customer in existing.Where(c => c.IsActive && sitesSeen.Contains(c.SiteId) && !seen.Contains(CustomerKey(c.SiteId, c.Number))))
        {
            customer.IsActive = false;
            customer.UpdatedAt = now;
            status.Deactivated++;
        }
    }

    private static string CustomerKey(Guid siteId, string number) => siteId.ToString("N") + "|" + number;

    private static string? Clip(string? value, int max)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }
        var v = value.Trim();
        return v.Length > max ? v.Substring(0, max) : v;
    }

    private static string Cut(string value, int max) => value.Length > max ? value.Substring(0, max) : value;
}

/// <summary>
/// Background job: syncs every entity that has a source, when its last run is older than the
/// schedule (Settings › Data sync, default every 24 hours; 0 = only on demand).
/// </summary>
public sealed class MasterDataSyncJob : IJob
{
    private readonly MasterDataSyncService _sync;
    private readonly MasterDataStore _store;
    private readonly IClock _clock;

    public MasterDataSyncJob(MasterDataSyncService sync, MasterDataStore store, IClock clock)
    {
        _sync = sync;
        _store = store;
        _clock = clock;
    }

    public string Name => "Sync master data";
    public TimeSpan Interval => TimeSpan.FromMinutes(15);

    public async Task<string> RunAsync(CancellationToken cancellationToken)
    {
        var settings = await _store.SettingsAsync(cancellationToken);
        var parts = new List<string>();
        foreach (var entity in Enum.GetValues<MasterDataEntity>())
        {
            if (settings.SourceOf(entity) == SyncSourceKind.None)
            {
                continue;
            }
            var status = await _store.StatusAsync(cancellationToken);
            var next = MasterDataService.NextRun(settings, status.GetValueOrDefault(entity));
            if (next is null || next > _clock.UtcNow)
            {
                continue;
            }
            var result = await _sync.SyncAsync(entity, "schedule", cancellationToken);
            parts.Add(MasterDataSyncService.Label(entity) + ": " + (result.Ok ? $"{result.Added} new, {result.Updated} updated, {result.Deactivated} inactive" : "failed (" + result.Error + ")"));
        }
        if (parts.Count == 0)
        {
            return settings.ScheduleHours == 0 ? "Only on demand." : "Nothing due.";
        }
        return string.Join("; ", parts) + ".";
    }
}

/// <summary>Settings › Data sync and Settings › Power BI (admins).</summary>
public sealed class MasterDataService
{
    /// <summary>Server setting with the Power BI client secret (an App Service setting or Key Vault reference).</summary>
    public const string PowerBiSecretSetting = "MasterData:PowerBi:ClientSecret";

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly MasterDataStore _store;
    private readonly MasterDataSyncService _sync;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly IMasterDataSourceInfo _info;

    public MasterDataService(IAppDbContext db, ICurrentUser currentUser, MasterDataStore store, MasterDataSyncService sync, AuditService audit, IClock clock, IMasterDataSourceInfo info)
    {
        _db = db;
        _currentUser = currentUser;
        _store = store;
        _sync = sync;
        _audit = audit;
        _clock = clock;
        _info = info;
    }

    private async Task<AccessProfile> AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can set up the data sync.");
        return profile;
    }

    /// <summary>When the entity is due next (null when it never runs by itself).</summary>
    public static DateTime? NextRun(MasterDataSettings settings, MasterDataRunStatus? status)
    {
        if (settings.ScheduleHours <= 0)
        {
            return null;
        }
        return status?.LastRunAt is DateTime last ? last.AddHours(settings.ScheduleHours) : DateTime.MinValue;
    }

    public async Task<MasterDataSyncDto> GetAsync(CancellationToken ct)
    {
        await AdminAsync(ct);
        return await ToDtoAsync(ct);
    }

    private async Task<MasterDataSyncDto> ToDtoAsync(CancellationToken ct)
    {
        var settings = await _store.SettingsAsync(ct);
        var status = await _store.StatusAsync(ct);
        var pb = settings.PowerBi;
        return new MasterDataSyncDto
        {
            Items = settings.Items.ToString(),
            ProductTypes = settings.ProductTypes.ToString(),
            Suppliers = settings.Suppliers.ToString(),
            Customers = settings.Customers.ToString(),
            ScheduleHours = settings.ScheduleHours,
            ScheduleChoices = MasterDataSettings.ScheduleChoices.ToList(),
            PowerBi = new PowerBiSettingsDto
            {
                TenantId = pb.TenantId,
                ClientId = pb.ClientId,
                WorkspaceId = pb.WorkspaceId,
                DatasetId = pb.DatasetId,
                ItemsQuery = pb.ItemsQuery,
                ProductTypesQuery = pb.ProductTypesQuery,
                SuppliersQuery = pb.SuppliersQuery,
                CustomersQuery = pb.CustomersQuery,
                ClientSecretConfigured = _info.PowerBiSecretConfigured,
                ClientSecretSetting = PowerBiSecretSetting
            },
            Sql = new SqlSourceInfoDto
            {
                ConnectionConfigured = _info.SqlConnectionConfigured,
                ItemsQuery = _info.SqlQueryConfigured(MasterDataEntity.Items),
                ProductTypesQuery = _info.SqlQueryConfigured(MasterDataEntity.ProductTypes),
                SuppliersQuery = _info.SqlQueryConfigured(MasterDataEntity.Suppliers),
                CustomersQuery = _info.SqlQueryConfigured(MasterDataEntity.Customers),
                CustomerSites = _info.SqlCustomerSites.ToList()
            },
            Status = Enum.GetValues<MasterDataEntity>().Select(entity =>
            {
                var kind = settings.SourceOf(entity);
                var s = status.GetValueOrDefault(entity);
                var source = kind == SyncSourceKind.None ? null : _sync.Source(kind);
                return new MasterDataStatusDto
                {
                    Entity = entity.ToString(),
                    Source = kind.ToString(),
                    NotConfigured = kind == SyncSourceKind.None ? null : source is null ? "The source is not available on this server." : source.NotConfiguredReason(entity, settings),
                    LastRunAt = s?.LastRunAt,
                    Ok = s?.LastRunAt is null ? (bool?)null : s.Ok,
                    LastSource = s?.LastRunAt is null ? null : s.Source.ToString(),
                    Read = s?.Read ?? 0,
                    Added = s?.Added ?? 0,
                    Updated = s?.Updated ?? 0,
                    Deactivated = s?.Deactivated ?? 0,
                    Skipped = s?.Skipped ?? 0,
                    Linked = s?.Linked ?? 0,
                    Error = s?.Error,
                    NextRunAt = kind == SyncSourceKind.None ? (DateTime?)null : NextRun(settings, s) is DateTime next ? (next < _clock.UtcNow ? _clock.UtcNow : next) : (DateTime?)null
                };
            }).ToList()
        };
    }

    private static SyncSourceKind ParseSource(Validator v, string? value, string field)
    {
        if (Enum.TryParse<SyncSourceKind>((value ?? "").Trim(), true, out var kind) && Enum.IsDefined(kind))
        {
            return kind;
        }
        v.Add(field, "Choose None, Sql or PowerBi.");
        return SyncSourceKind.None;
    }

    public async Task<MasterDataSyncDto> SaveSyncAsync(MasterDataSyncInput input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var v = new Validator();
        var items = ParseSource(v, input.Items, "items");
        var productTypes = ParseSource(v, input.ProductTypes, "productTypes");
        var suppliers = ParseSource(v, input.Suppliers, "suppliers");
        var customers = ParseSource(v, input.Customers, "customers");
        v.Require(MasterDataSettings.ScheduleChoices.Contains(input.ScheduleHours), "scheduleHours", "Choose one of the offered schedules.");
        v.ThrowIfInvalid();
        var settings = await _store.SettingsAsync(ct);
        string Describe() => $"items {settings.Items}, product types {settings.ProductTypes}, suppliers {settings.Suppliers}, customers {settings.Customers}, every {settings.ScheduleHours} h";
        var before = Describe();
        settings.Items = items;
        settings.ProductTypes = productTypes;
        settings.Suppliers = suppliers;
        settings.Customers = customers;
        settings.ScheduleHours = input.ScheduleHours;
        var after = Describe();
        await _store.SaveSettingsAsync(settings, ct);
        _audit.Record("Settings", null, "Data sync", "Data sync set up: " + after + ".", before == after ? Array.Empty<AuditChange>() : new[] { new AuditChange("Data sync", before, after) });
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(ct);
    }

    public async Task<MasterDataSyncDto> SavePowerBiAsync(PowerBiSettingsInput input, CancellationToken ct)
    {
        await AdminAsync(ct);
        var v = new Validator();
        string Clean(string? s, string field, string label, int max)
        {
            var value = (s ?? "").Trim();
            v.Require(value.Length <= max, field, $"{label} can be at most {max} characters.");
            return value;
        }
        var tenant = Clean(input.TenantId, "tenantId", "Tenant", 100);
        var client = Clean(input.ClientId, "clientId", "Client id", 100);
        var workspace = Clean(input.WorkspaceId, "workspaceId", "Workspace id", 100);
        var dataset = Clean(input.DatasetId, "datasetId", "Dataset id", 100);
        v.Require(tenant.Length == 0 || Guid.TryParse(tenant, out _) || System.Text.RegularExpressions.Regex.IsMatch(tenant, "^[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$"), "tenantId", "Enter the tenant id (a GUID) or the tenant's domain.");
        v.Require(client.Length == 0 || Guid.TryParse(client, out _), "clientId", "The client id is a GUID.");
        v.Require(workspace.Length == 0 || Guid.TryParse(workspace, out _), "workspaceId", "The workspace id is a GUID (from the workspace's address in Power BI).");
        v.Require(dataset.Length == 0 || Guid.TryParse(dataset, out _), "datasetId", "The dataset id is a GUID (from the dataset's address in Power BI).");
        var items = Clean(input.ItemsQuery, "itemsQuery", "The items query", 4000);
        var productTypes = Clean(input.ProductTypesQuery, "productTypesQuery", "The product types query", 4000);
        var suppliers = Clean(input.SuppliersQuery, "suppliersQuery", "The suppliers query", 4000);
        var customers = Clean(input.CustomersQuery, "customersQuery", "The customers query", 4000);
        v.ThrowIfInvalid();
        var settings = await _store.SettingsAsync(ct);
        settings.PowerBi = new PowerBiSettings
        {
            TenantId = tenant,
            ClientId = client,
            WorkspaceId = workspace,
            DatasetId = dataset,
            ItemsQuery = items,
            ProductTypesQuery = productTypes,
            SuppliersQuery = suppliers,
            CustomersQuery = customers
        };
        await _store.SaveSettingsAsync(settings, ct);
        _audit.Record("Settings", null, "Power BI", $"Power BI connection saved (tenant {Show(tenant)}, client {Show(client)}, workspace {Show(workspace)}, dataset {Show(dataset)}).", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        return await ToDtoAsync(ct);
    }

    private static string Show(string value) => value.Length == 0 ? "–" : value;

    public async Task<ConnectionTestDto> TestAsync(SyncSourceKind kind, CancellationToken ct)
    {
        await AdminAsync(ct);
        var settings = await _store.SettingsAsync(ct);
        var source = _sync.Source(kind);
        if (source is null || kind == SyncSourceKind.None)
        {
            return new ConnectionTestDto { Ok = false, Message = "This source is not available on this server." };
        }
        ConnectionTestDto result;
        try
        {
            result = new ConnectionTestDto { Ok = true, Message = await source.TestAsync(settings, ct) };
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            result = new ConnectionTestDto { Ok = false, Message = ex.Message.Length > 500 ? ex.Message.Substring(0, 500) : ex.Message };
        }
        _audit.Record("Settings", null, "Connection test", $"{MasterDataSyncService.SourceLabel(kind)} connection test: {(result.Ok ? "OK" : "failed")}. {result.Message}", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        return result;
    }

    /// <summary>"Sync now" for one entity, or for every entity with a source when <paramref name="entity"/> is null.</summary>
    public async Task<MasterDataSyncDto> SyncNowAsync(string? entity, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var settings = await _store.SettingsAsync(ct);
        List<MasterDataEntity> entities;
        if (string.IsNullOrWhiteSpace(entity))
        {
            entities = Enum.GetValues<MasterDataEntity>().Where(e => settings.SourceOf(e) != SyncSourceKind.None).ToList();
        }
        else if (Enum.TryParse<MasterDataEntity>(entity.Trim(), true, out var one) && Enum.IsDefined(one))
        {
            if (settings.SourceOf(one) == SyncSourceKind.None)
            {
                throw new ConflictException("Choose a sync source for " + MasterDataSyncService.Label(one).ToLowerInvariant() + " first.");
            }
            entities = new List<MasterDataEntity> { one };
        }
        else
        {
            throw new InputValidationException("entity", "Entity must be Items, ProductTypes, Suppliers or Customers.");
        }
        if (entities.Count == 0)
        {
            throw new ConflictException("No entity has a sync source yet.");
        }
        foreach (var e in entities)
        {
            await _sync.SyncAsync(e, profile.Name, ct);
        }
        return await ToDtoAsync(ct);
    }
}

/// <summary>What the server configuration holds for the sources (never the values of secrets).</summary>
public interface IMasterDataSourceInfo
{
    bool PowerBiSecretConfigured { get; }
    bool SqlConnectionConfigured { get; }
    bool SqlQueryConfigured(MasterDataEntity entity);
    /// <summary>Site codes with their own customer query (MasterData:Sql:Sites:&lt;code&gt;:CustomersQuery).</summary>
    IReadOnlyList<string> SqlCustomerSites { get; }
}

/// <summary>Settings › Items (admins): the item master with search and paging; typed by hand only while items are not synced.</summary>
public sealed class ItemService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly MasterDataStore _store;
    private readonly AuditService _audit;
    private readonly IClock _clock;

    public ItemService(IAppDbContext db, ICurrentUser currentUser, MasterDataStore store, AuditService audit, IClock clock)
    {
        _db = db;
        _currentUser = currentUser;
        _store = store;
        _audit = audit;
        _clock = clock;
    }

    private async Task AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can maintain items.");
    }

    public async Task<Paged<ItemDto>> ListAsync(ItemQuery query, CancellationToken ct)
    {
        await AdminAsync(ct);
        IQueryable<Item> items = _db.Items.AsNoTracking();
        var q = (query.Q ?? "").Trim();
        if (q.Length > 0)
        {
            // Lower-case both sides: SQLite's LIKE ignores case for ASCII only, SQL Server's collation usually does.
            var lower = q.ToLowerInvariant();
            items = items.Where(i => i.Number.ToLower().Contains(lower) || i.Name.ToLower().Contains(lower));
        }
        if (!string.IsNullOrWhiteSpace(query.ProductTypeCode))
        {
            var code = query.ProductTypeCode.Trim().ToUpperInvariant();
            items = code == "-" ? items.Where(i => i.ProductTypeCode == null) : items.Where(i => i.ProductTypeCode == code);
        }
        if (query.Active is bool active)
        {
            items = items.Where(i => i.IsActive == active);
        }
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await items.CountAsync(ct);
        var rows = await items.OrderBy(i => i.Number).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        return new Paged<ItemDto> { Items = rows.Select(ToDto).ToList(), Total = total, Page = page, PageSize = size };
    }

    public async Task<ItemDto> SaveAsync(Guid? id, ItemInput input, CancellationToken ct)
    {
        await AdminAsync(ct);
        if (await _store.SyncActiveAsync(MasterDataEntity.Items, ct))
        {
            throw new ConflictException("Items are synced from the ERP or Power BI. Change them there, or switch the sync off under Settings › Data sync.");
        }
        var v = new Validator();
        v.RequireText(input.Number, "number", "Item number", 64);
        v.RequireText(input.Name, "name", "Name", 300);
        v.Require((input.Unit ?? "").Trim().Length is > 0 and <= 16, "unit", "Unit is required (at most 16 characters).");
        v.ThrowIfInvalid();
        var number = input.Number.Trim();
        if (await _db.Items.AnyAsync(i => i.Number == number && i.Id != (id ?? Guid.Empty), ct))
        {
            throw new InputValidationException("number", "Another item already uses this number.");
        }
        var productType = string.IsNullOrWhiteSpace(input.ProductTypeCode) ? null : input.ProductTypeCode.Trim().ToUpperInvariant();
        if (productType is not null && !await _db.ProductTypes.AnyAsync(p => p.Code == productType, ct))
        {
            throw new InputValidationException("productTypeCode", "Choose a product type.");
        }
        Item item;
        if (id is null)
        {
            item = new Item { Id = Guid.NewGuid(), Source = MasterDataSource.Manual };
            _db.Items.Add(item);
        }
        else
        {
            item = await _db.Items.FirstOrDefaultAsync(i => i.Id == id, ct) ?? throw new NotFoundException("Item not found.");
        }
        item.Number = number;
        item.Name = input.Name.Trim();
        item.ProductTypeCode = productType;
        item.Unit = input.Unit!.Trim();
        item.IsActive = input.IsActive;
        item.UpdatedAt = _clock.UtcNow;
        _audit.Record("Item", item.Id, id is null ? "Created" : "Updated", item.Number + " " + item.Name);
        await _db.SaveChangesAsync(ct);
        return ToDto(item);
    }

    public static ItemDto ToDto(Item i) => new()
    {
        Id = i.Id,
        Number = i.Number,
        Name = i.Name,
        ProductTypeCode = i.ProductTypeCode,
        Unit = i.Unit,
        IsActive = i.IsActive,
        Source = i.Source.ToString(),
        SyncedAt = i.SyncedAt
    };
}
