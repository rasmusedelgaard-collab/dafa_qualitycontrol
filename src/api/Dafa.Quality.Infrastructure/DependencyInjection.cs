using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.MasterData;
using Dafa.Quality.Core.Notifications;
using Dafa.Quality.Core.Orders;
using Dafa.Quality.Infrastructure.Data;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Infrastructure.Providers;
using Dafa.Quality.Infrastructure.Reports;
using Dafa.Quality.Infrastructure.Seed;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Infrastructure;

public static class DependencyInjection
{
    /// <summary>
    /// Database and providers, chosen by configuration:
    /// Database:Provider (Sqlite | SqlServer), Files:Provider (Local | AzureBlob),
    /// Email:Provider (Outbox | Smtp | Graph), Orders:Provider (Demo | Sql).
    /// </summary>
    public static IServiceCollection AddDafaInfrastructure(this IServiceCollection services, IConfiguration configuration, string contentRoot)
    {
        var provider = (configuration["Database:Provider"] ?? "Sqlite").Trim();
        var connectionString = configuration.GetConnectionString("Default");
        services.AddDbContext<AppDbContext>(options =>
        {
            if (string.Equals(provider, "SqlServer", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrWhiteSpace(connectionString))
                {
                    throw new InvalidOperationException("Database:Provider=SqlServer requires ConnectionStrings:Default.");
                }
                options.UseSqlServer(connectionString, sql => sql.EnableRetryOnFailure(3));
            }
            else if (string.Equals(provider, "Sqlite", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrWhiteSpace(connectionString))
                {
                    var dataDir = Path.Combine(contentRoot, "App_Data");
                    Directory.CreateDirectory(dataDir);
                    connectionString = "Data Source=" + Path.Combine(dataDir, "quality.db");
                }
                options.UseSqlite(connectionString);
            }
            else
            {
                throw new InvalidOperationException("Database:Provider must be Sqlite or SqlServer (found '" + provider + "').");
            }
        });
        services.AddScoped<IAppDbContext>(sp => sp.GetRequiredService<AppDbContext>());

        var emailProvider = (configuration["Email:Provider"] ?? "Outbox").Trim();
        if (string.Equals(emailProvider, "Smtp", StringComparison.OrdinalIgnoreCase))
        {
            services.AddSingleton<IEmailSender, SmtpEmailSender>();
            services.AddSingleton(SmtpEmailSender.Describe(configuration));
        }
        else if (string.Equals(emailProvider, "Graph", StringComparison.OrdinalIgnoreCase))
        {
            // Release 4 (P03): a half-set app registration stops the start, naming what is missing
            // (all three set: the app registration; none: the managed identity).
            GraphCredentials.AppRegistration(configuration, out var graphProblem);
            if (graphProblem is not null)
            {
                throw new InvalidOperationException(graphProblem + " Set all three for an app registration, or none for the managed identity.");
            }
            services.AddHttpClient(GraphEmailSender.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(60));
            services.AddSingleton<IEmailSender, GraphEmailSender>();
            services.AddSingleton(GraphEmailSender.Describe(configuration));
        }
        else if (emailProvider.Length == 0 || string.Equals(emailProvider, "Outbox", StringComparison.OrdinalIgnoreCase))
        {
            // Release 4 (P03): without a provider the app stays in test mode: e-mails are kept in the outbox.
            services.AddSingleton<IEmailSender, OutboxEmailSender>();
            services.AddSingleton(new EmailSetup { Provider = "Outbox" });
        }
        else
        {
            throw new InvalidOperationException("Email:Provider must be Outbox, Smtp or Graph (found '" + emailProvider + "').");
        }

        var filesProvider = (configuration["Files:Provider"] ?? "Local").Trim();
        if (string.Equals(filesProvider, "AzureBlob", StringComparison.OrdinalIgnoreCase))
        {
            services.AddSingleton<IFileStore>(_ => new AzureBlobFileStore(configuration));
        }
        else if (filesProvider.Length > 0 && !string.Equals(filesProvider, "Local", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("Files:Provider must be Local or AzureBlob (found '" + filesProvider + "').");
        }
        else
        {
            var localPath = configuration["Files:LocalPath"];
            if (string.IsNullOrWhiteSpace(localPath))
            {
                localPath = Path.Combine("App_Data", "files");
            }
            if (!Path.IsPathRooted(localPath))
            {
                localPath = Path.Combine(contentRoot, localPath);
            }
            services.AddSingleton<IFileStore>(_ => new LocalFileStore(localPath));
        }

        services.AddScoped<DatabaseInitializer>();
        AddDomainProviders(services, configuration);
        return services;
    }

    /// <summary>Providers of the domain features (orders, PDF renderer) register here.</summary>
    private static void AddDomainProviders(IServiceCollection services, IConfiguration configuration)
    {
        var orders = (configuration["Orders:Provider"] ?? "Demo").Trim();
        if (string.Equals(orders, "Sql", StringComparison.OrdinalIgnoreCase))
        {
            services.AddSingleton<IOrderSource, SqlOrderSource>();
        }
        else if (string.Equals(orders, "Demo", StringComparison.OrdinalIgnoreCase))
        {
            services.AddSingleton<IOrderSource, DemoOrderSource>();
        }
        else
        {
            throw new InvalidOperationException("Orders:Provider must be Demo or Sql (found '" + orders + "').");
        }
        var minutes = int.TryParse(configuration["Orders:SyncMinutes"], out var m) && m > 0 ? m : 15;
        services.AddSingleton(new OrderSyncOptions { SyncMinutes = minutes });
        // Links in e-mails: App:BaseUrl (e.g. the test site address); empty keeps links relative.
        services.AddSingleton(AppLinkOptions.From(configuration["App:BaseUrl"]));

        services.AddSingleton<IInspectionReportRenderer, MigraDocInspectionReportRenderer>();
        services.AddSingleton<ICapaReportRenderer, MigraDocCapaReportRenderer>();

        // Master data sync (Release 4): ERP SQL and Power BI, chosen per entity in Settings › Data sync.
        services.AddHttpClient(PowerBiMasterDataSource.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(120));
        services.AddSingleton<SqlMasterDataSource>();
        services.AddSingleton<PowerBiMasterDataSource>();
        services.AddSingleton<IMasterDataSource>(sp => sp.GetRequiredService<SqlMasterDataSource>());
        services.AddSingleton<IMasterDataSource>(sp => sp.GetRequiredService<PowerBiMasterDataSource>());
        services.AddSingleton<IMasterDataSourceInfo, MasterDataSourceInfo>();

        // Release 4 (P24): AI assistance, off until Ai:Provider is set (docs/RUNBOOK.md, step 8c).
        var aiSetup = AiProviders.Describe(configuration);
        services.AddSingleton(aiSetup);
        var aiTimeout = int.TryParse(configuration["Ai:TimeoutSeconds"], out var t) && t is > 0 and <= 120 ? t : 30;
        services.AddHttpClient(AiProviders.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(aiTimeout));
        services.AddSingleton<IAiProvider>(sp => AiProviders.Create(aiSetup, configuration, sp.GetRequiredService<IHttpClientFactory>()));
    }
}
