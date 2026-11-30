using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Dafa.Quality.Infrastructure.Data;

/// <summary>
/// Used only by the EF Core command-line tools (dotnet ef migrations add ...), never at run time.
/// Migrations are generated for SQL Server, the production provider (Azure SQL). The connection
/// string is a placeholder: generating a migration does not connect to a database. To apply
/// migrations to a real database from a workstation, pass the connection string as the first
/// argument after "--" (see docs/RUNBOOK.md, "Database schema").
/// </summary>
public sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<AppDbContext>
{
    public AppDbContext CreateDbContext(string[] args)
    {
        var connectionString = args.Length > 0 && !string.IsNullOrWhiteSpace(args[0])
            ? args[0]
            : "Server=localhost;Database=DafaQualityDesign;Integrated Security=true;TrustServerCertificate=true";
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlServer(connectionString)
            .Options;
        return new AppDbContext(options);
    }
}
