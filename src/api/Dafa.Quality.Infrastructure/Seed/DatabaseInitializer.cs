using System.Security.Cryptography;
using System.Text;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>
/// Creates the schema (EnsureCreated) and seeds reference data. Demo data (users, orders,
/// inspections) only when Seed:DemoData=true and Auth:Mode=Dev.
/// </summary>
public static class SchemaModes
{
    public const string EnsureCreated = "EnsureCreated";
    public const string Migrate = "Migrate";
}

public sealed partial class DatabaseInitializer
{
    private readonly AppDbContext _db;
    private readonly IConfiguration _configuration;
    private readonly ILogger<DatabaseInitializer> _logger;
    /// <summary>Release 4 (D1): the demo instruction documents store their files here.</summary>
    private readonly Core.Abstractions.IFileStore? _files;

    public DatabaseInitializer(AppDbContext db, IConfiguration configuration, ILogger<DatabaseInitializer> logger, Core.Abstractions.IFileStore? files = null)
    {
        _files = files;
        _db = db;
        _configuration = configuration;
        _logger = logger;
    }

    public bool DemoDataEnabled =>
        _configuration.GetValue("Seed:DemoData", false)
        && string.Equals((_configuration["Auth:Mode"] ?? "").Trim(), "Dev", StringComparison.OrdinalIgnoreCase);

    public async Task InitializeAsync(CancellationToken cancellationToken = default)
    {
        await EnsureSchemaAsync(cancellationToken);
        await SeedReferenceAsync(cancellationToken);
        if (DemoDataEnabled)
        {
            await SeedDemoAsync(cancellationToken);
        }
        // Round 3, batch B: complaints typed before the customer list existed are linked by name.
        var linked = await Core.MasterData.CustomerLinks.LinkComplaintsAsync(_db, cancellationToken);
        if (linked > 0)
        {
            _logger.LogInformation("Linked {Count} complaint(s) to the customer list by name", linked);
        }
    }

    private const string SchemaKey = "schema.hash";

    /// <summary>Database:Schema = EnsureCreated (default; test site and local) or Migrate (production).</summary>
    public string SchemaMode
    {
        get
        {
            var value = (_configuration["Database:Schema"] ?? "").Trim();
            if (value.Length == 0 || string.Equals(value, SchemaModes.EnsureCreated, StringComparison.OrdinalIgnoreCase))
            {
                return SchemaModes.EnsureCreated;
            }
            if (string.Equals(value, SchemaModes.Migrate, StringComparison.OrdinalIgnoreCase))
            {
                return SchemaModes.Migrate;
            }
            throw new InvalidOperationException("Database:Schema must be EnsureCreated or Migrate (found '" + value + "').");
        }
    }

    /// <summary>
    /// The only place where tables may be dropped is the test site: Auth:Mode=Dev (demo users behind
    /// an access code). With any other sign-in mode the app treats the database as real data.
    /// </summary>
    public bool IsTestSite => string.Equals((_configuration["Auth:Mode"] ?? "").Trim(), "Dev", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Checks the schema settings before anything touches the database. Refuses to start when
    /// Database:RecreateOnModelChange is set outside the test site, so production data can never be
    /// dropped by a configuration mistake.
    /// </summary>
    public void EnsureSafeConfiguration()
    {
        var recreate = _configuration.GetValue("Database:RecreateOnModelChange", false);
        if (recreate && !IsTestSite)
        {
            throw new InvalidOperationException("Database:RecreateOnModelChange=true is only allowed on the test site (Auth:Mode=Dev). "
                + "It would drop every table. Remove the setting; production uses Database:Schema=Migrate (docs/RUNBOOK.md).");
        }
        if (recreate && SchemaMode == SchemaModes.Migrate)
        {
            throw new InvalidOperationException("Database:RecreateOnModelChange cannot be combined with Database:Schema=Migrate.");
        }
    }

    /// <summary>
    /// Creates or upgrades the schema.
    /// Migrate: applies the EF Core migrations of this build (production). Refuses to start when the
    /// build has none, rather than creating a schema that later versions cannot upgrade.
    /// EnsureCreated: creates the tables when the database is empty. The build was still adding
    /// tables, and EnsureCreated never changes an existing database, so the schema's fingerprint
    /// (hash of the create script) is stored. When it differs and Database:RecreateOnModelChange=true
    /// (TEST SITE ONLY: all data is lost), every table is dropped and created again. On a mismatch
    /// outside the test site the app refuses to start; it never drops anything there.
    /// </summary>
    private async Task EnsureSchemaAsync(CancellationToken cancellationToken)
    {
        EnsureSafeConfiguration();
        if (SchemaMode == SchemaModes.Migrate)
        {
            await MigrateAsync(cancellationToken);
            return;
        }

        var script = _db.Database.GenerateCreateScript();
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(script)));
        var created = await _db.Database.EnsureCreatedAsync(cancellationToken);
        if (!created)
        {
            string? stored = null;
            try
            {
                stored = (await _db.Settings.AsNoTracking().FirstOrDefaultAsync(x => x.Key == SchemaKey, cancellationToken))?.Value;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // The Settings table does not exist yet: an older schema.
            }
            if (stored == hash)
            {
                return;
            }
            // Round 3, batch B: on the test site an additive change (new tables, columns, indexes)
            // is applied in place, so its data survives the deploy. Anything else falls through.
            if (IsTestSite && stored is not null && await SchemaUpgrader.TryUpgradeAsync(_db, _logger, cancellationToken))
            {
                await StoreSchemaHashAsync(hash, cancellationToken);
                return;
            }
            if (!_configuration.GetValue("Database:RecreateOnModelChange", false))
            {
                if (!IsTestSite)
                {
                    throw new InvalidOperationException("The database schema does not match this version of the app. "
                        + "The app does not change or drop an existing database outside the test site. "
                        + "Use Database:Schema=Migrate with EF Core migrations (docs/RUNBOOK.md, \"Database schema\").");
                }
                _logger.LogError("The database schema does not match this version of the app. Upgrade the database before using it.");
                return;
            }
            _logger.LogWarning("The data model changed: dropping and recreating all tables (Database:RecreateOnModelChange=true).");
            await DropAllTablesAsync(cancellationToken);
            await _db.Database.EnsureCreatedAsync(cancellationToken);
        }
        await StoreSchemaHashAsync(hash, cancellationToken);
    }

    private async Task StoreSchemaHashAsync(string hash, CancellationToken cancellationToken)
    {
        var row = await _db.Settings.FirstOrDefaultAsync(x => x.Key == SchemaKey, cancellationToken);
        if (row is null)
        {
            _db.Settings.Add(new AppSetting { Id = Guid.NewGuid(), Key = SchemaKey, Value = hash });
        }
        else
        {
            row.Value = hash;
        }
        await _db.SaveChangesAsync(cancellationToken);
    }

    private async Task MigrateAsync(CancellationToken cancellationToken)
    {
        if (_db.ProviderName != "SqlServer")
        {
            throw new InvalidOperationException("Database:Schema=Migrate is for SQL Server (the migrations are generated for it). Use EnsureCreated with Sqlite.");
        }
        if (!_db.Database.GetMigrations().Any())
        {
            throw new InvalidOperationException("Database:Schema=Migrate, but this build contains no EF Core migrations. "
                + "Create the initial migration first (docs/RUNBOOK.md, \"Database schema\"). Nothing was changed in the database.");
        }
        var pending = (await _db.Database.GetPendingMigrationsAsync(cancellationToken)).ToList();
        if (pending.Count > 0)
        {
            _logger.LogWarning("Applying {Count} database migration(s): {Migrations}", pending.Count, string.Join(", ", pending));
            await _db.Database.MigrateAsync(cancellationToken);
        }
    }

    private async Task DropAllTablesAsync(CancellationToken cancellationToken)
    {
        // Second line of defence: never drop outside the test site, whatever the caller decided.
        if (!IsTestSite)
        {
            throw new InvalidOperationException("Refusing to drop tables outside the test site (Auth:Mode=Dev).");
        }
        if (_db.ProviderName == "Sqlite")
        {
            await _db.Database.EnsureDeletedAsync(cancellationToken);
            return;
        }
        // No foreign keys in this model, so the order does not matter. Shared hosting does not allow
        // dropping the database itself, only its tables.
        const string sql = @"DECLARE @sql NVARCHAR(MAX) = N'';
SELECT @sql = @sql + N'DROP TABLE ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) + N';'
FROM sys.tables t JOIN sys.schemas s ON t.schema_id = s.schema_id WHERE t.is_ms_shipped = 0;
EXEC sp_executesql @sql;";
        await _db.Database.ExecuteSqlRawAsync(sql, cancellationToken);
        _db.DiscardChanges();
    }

    // Fixed ids so demo data and tests can refer to them.
    public static readonly Guid SiteDk = new("5a000000-0000-4000-8000-000000000001");
    public static readonly Guid SitePl = new("5a000000-0000-4000-8000-000000000002");
    public static readonly Guid SiteIt = new("5a000000-0000-4000-8000-000000000003");
    public static readonly Guid SiteCn = new("5a000000-0000-4000-8000-000000000004");

    private async Task SeedReferenceAsync(CancellationToken cancellationToken)
    {
        if (!await _db.Sites.AnyAsync(cancellationToken))
        {
            _db.Sites.AddRange(
                new Site { Id = SiteDk, Code = "DK", Name = "Denmark", LegalEntity = "DAFA A/S", Country = "Denmark", Currency = "DKK", TimeZone = "Europe/Copenhagen", OrderSourceKey = "DK", HourlyRate = 450m, SortOrder = 1 },
                new Site { Id = SitePl, Code = "PL", Name = "Poland", LegalEntity = "DAFA Polska sp. z o.o.", Country = "Poland", Currency = "PLN", TimeZone = "Europe/Warsaw", OrderSourceKey = "PL", HourlyRate = 120m, SortOrder = 2 },
                new Site { Id = SiteIt, Code = "IT", Name = "Italy", LegalEntity = "DAFA Italia S.r.l.", Country = "Italy", Currency = "EUR", TimeZone = "Europe/Rome", OrderSourceKey = "IT", HourlyRate = 42m, SortOrder = 3 },
                new Site { Id = SiteCn, Code = "CN", Name = "China", LegalEntity = "DAFA Sealing Technology (Tianjin) Co., Ltd.", Country = "China", Currency = "CNY", TimeZone = "Asia/Shanghai", OrderSourceKey = "CN", HourlyRate = 160m, SortOrder = 4 });
        }
        if (!await _db.FxRates.AnyAsync(cancellationToken))
        {
            _db.FxRates.AddRange(
                new FxRate { Id = Guid.NewGuid(), Currency = "DKK", RateToDkk = 1m },
                new FxRate { Id = Guid.NewGuid(), Currency = "EUR", RateToDkk = 7.46m },
                new FxRate { Id = Guid.NewGuid(), Currency = "PLN", RateToDkk = 1.74m },
                new FxRate { Id = Guid.NewGuid(), Currency = "CNY", RateToDkk = 0.95m });
        }
        await _db.SaveChangesAsync(cancellationToken);
        await SeedDomainReferenceAsync(cancellationToken);
    }

    private async Task SeedDemoAsync(CancellationToken cancellationToken)
    {
        if (!await _db.Users.AnyAsync(cancellationToken))
        {
            var users = new (string Name, string Email, string Title, AppRole Roles, Guid[] Sites, Language Lang)[]
            {
                ("Mette Holm", "mette.holm@example.com", "QC manager, Denmark", AppRole.QcManager | AppRole.Inspector, new[] { SiteDk }, Language.Da),
                ("Jonas Berg", "jonas.berg@example.com", "QC inspector, Denmark", AppRole.Inspector, new[] { SiteDk }, Language.Da),
                ("Freja Lund", "freja.lund@example.com", "Production operator, Denmark", AppRole.ProductionUser, new[] { SiteDk }, Language.Da),
                ("Anna Kowalska", "anna.kowalska@example.com", "QC manager, Poland", AppRole.QcManager | AppRole.Inspector, new[] { SitePl }, Language.Pl),
                ("Piotr Nowak", "piotr.nowak@example.com", "QC inspector, Poland", AppRole.Inspector, new[] { SitePl }, Language.Pl),
                ("Giulia Rossi", "giulia.rossi@example.com", "QC inspector, Italy", AppRole.Inspector | AppRole.QcManager, new[] { SiteIt }, Language.It),
                ("Li Wei", "li.wei@example.com", "QC inspector, China", AppRole.Inspector | AppRole.QcManager, new[] { SiteCn }, Language.En),
                ("Sara Dahl", "sara.dahl@example.com", "Group quality manager (admin)", AppRole.Admin | AppRole.QcManager, Array.Empty<Guid>(), Language.En),
                ("Henrik Vang", "henrik.vang@example.com", "Group management", AppRole.Management, Array.Empty<Guid>(), Language.En)
            };
            foreach (var u in users)
            {
                var id = Guid.NewGuid();
                _db.Users.Add(new AppUser
                {
                    Id = id,
                    Name = u.Name,
                    Email = u.Email,
                    Initials = Core.Services.AccessProfileLoader.MakeInitials(u.Name),
                    JobTitle = u.Title,
                    Roles = u.Roles,
                    Language = u.Lang,
                    IsActive = true
                });
                foreach (var site in u.Sites)
                {
                    _db.UserSites.Add(new UserSite { Id = Guid.NewGuid(), UserId = id, SiteId = site });
                }
            }
            await _db.SaveChangesAsync(cancellationToken);
            _logger.LogInformation("Seeded demo users");
        }
        await SeedDomainDemoAsync(cancellationToken);
    }

    /// <summary>Reference data of the domain features (inspection types, defect catalogue ...).</summary>
    partial void SeedDomainReferencePartial(List<Func<CancellationToken, Task>> steps);

    /// <summary>Demo data of the domain features (orders, templates, inspections ...).</summary>
    partial void SeedDomainDemoPartial(List<Func<CancellationToken, Task>> steps);

    private async Task SeedDomainReferenceAsync(CancellationToken cancellationToken)
    {
        var steps = new List<Func<CancellationToken, Task>>();
        SeedDomainReferencePartial(steps);
        foreach (var step in steps)
        {
            await step(cancellationToken);
        }
    }

    private async Task SeedDomainDemoAsync(CancellationToken cancellationToken)
    {
        var steps = new List<Func<CancellationToken, Task>>();
        SeedDomainDemoPartial(steps);
        foreach (var step in steps)
        {
            await step(cancellationToken);
        }
    }
}
