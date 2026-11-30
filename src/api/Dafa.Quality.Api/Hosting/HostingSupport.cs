using System.Security.Claims;
using Dafa.Quality.Api.Auth;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Services;
using Dafa.Quality.Infrastructure.Data;
using Dafa.Quality.Infrastructure.Providers;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Api.Hosting;

/// <summary>Turns application exceptions into RFC 7807 problem responses.</summary>
public sealed class ApiExceptionMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<ApiExceptionMiddleware> _logger;
    private readonly IHostEnvironment _environment;

    public ApiExceptionMiddleware(RequestDelegate next, ILogger<ApiExceptionMiddleware> logger, IHostEnvironment environment)
    {
        _next = next;
        _logger = logger;
        _environment = environment;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await _next(context);
        }
        catch (InputValidationException ex)
        {
            var problem = new ValidationProblemDetails(ex.Errors)
            {
                Status = ex.StatusCode,
                Title = ex.Title,
                Detail = ex.Message,
                Type = "https://tools.ietf.org/html/rfc9110#section-15.5.1"
            };
            await WriteAsync(context, problem);
        }
        catch (AppException ex)
        {
            var problem = new ProblemDetails
            {
                Status = ex.StatusCode,
                Title = ex.Title,
                Detail = ex.Message
            };
            if (ex.ProblemType is not null)
            {
                problem.Type = ex.ProblemType;
            }
            if (ex.Extensions is not null)
            {
                foreach (var pair in ex.Extensions)
                {
                    problem.Extensions[pair.Key] = pair.Value;
                }
            }
            await WriteAsync(context, problem);
        }
        catch (DbUpdateConcurrencyException ex)
        {
            // Optimistic concurrency (M1): the row was changed by someone else after it was read.
            _logger.LogInformation(ex, "Concurrency conflict for {Method} {Path}", context.Request.Method, context.Request.Path);
            await WriteAsync(context, new ProblemDetails
            {
                Status = 409,
                Title = "Conflict",
                Type = ProblemTypes.Stale,
                Detail = "This was changed by someone else at the same time. Reload and try again."
            });
        }
        catch (FileNotFoundException ex)
        {
            _logger.LogWarning(ex, "A stored file is missing");
            await WriteAsync(context, new ProblemDetails
            {
                Status = 404,
                Title = "File missing",
                Detail = "The file could not be found. It may have been deleted by a retention rule."
            });
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            // The client went away; nothing to answer.
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unhandled error for {Method} {Path}", context.Request.Method, context.Request.Path);
            var problem = new ProblemDetails
            {
                Status = 500,
                Title = "Unexpected error",
                Detail = _environment.IsDevelopment() ? ex.ToString() : "Something went wrong. Try again, and contact IT if it keeps happening."
            };
            await WriteAsync(context, problem);
        }
    }

    public static async Task WriteAsync(HttpContext context, ProblemDetails problem, bool keepHeaders = false)
    {
        if (context.Response.HasStarted)
        {
            return;
        }
        if (keepHeaders)
        {
            // Keep headers set for this answer (Retry-After); Clear() would remove them.
            var retryAfter = context.Response.Headers["Retry-After"].ToString();
            context.Response.Clear();
            if (retryAfter.Length > 0)
            {
                context.Response.Headers["Retry-After"] = retryAfter;
            }
        }
        else
        {
            context.Response.Clear();
        }
        context.Response.StatusCode = problem.Status ?? 500;
        await context.Response.WriteAsJsonAsync(problem, problem.GetType(), options: null, contentType: "application/problem+json");
    }
}

/// <summary>
/// Checks every Jobs:TickMinutes (default 5) which jobs are due and runs them through JobRunner.
/// </summary>
public sealed class JobsHostedService : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IConfiguration _configuration;
    private readonly ILogger<JobsHostedService> _logger;

    public JobsHostedService(IServiceScopeFactory scopeFactory, IConfiguration configuration, ILogger<JobsHostedService> logger)
    {
        _scopeFactory = scopeFactory;
        _configuration = configuration;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_configuration.GetValue("Jobs:Enabled", true))
        {
            _logger.LogInformation("Background jobs are disabled (Jobs:Enabled=false)");
            return;
        }
        var interval = TimeSpan.FromMinutes(Math.Max(1, _configuration.GetValue("Jobs:TickMinutes", 5)));
        var startupDelay = TimeSpan.FromSeconds(Math.Max(0, _configuration.GetValue("Jobs:StartupDelaySeconds", 30)));

        try
        {
            await Task.Delay(startupDelay, stoppingToken);
            using var timer = new PeriodicTimer(interval);
            do
            {
                await RunOnceAsync(stoppingToken);
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException)
        {
            // Shutting down.
        }
    }

    private async Task RunOnceAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var runner = scope.ServiceProvider.GetRequiredService<JobRunner>();
            var ran = await runner.RunDueAsync(stoppingToken);
            if (ran > 0)
            {
                _logger.LogInformation("Scheduler ran {Count} due jobs", ran);
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "The background job run failed");
        }
    }
}

/// <summary>Readiness: the application database answers. No detail leaves the app.</summary>
public sealed class DatabaseHealthCheck : IHealthCheck
{
    private readonly AppDbContext _db;

    public DatabaseHealthCheck(AppDbContext db)
    {
        _db = db;
    }

    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        try
        {
            return await _db.Database.CanConnectAsync(cancellationToken)
                ? HealthCheckResult.Healthy()
                : HealthCheckResult.Unhealthy("The database cannot be reached.");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return HealthCheckResult.Unhealthy("The database cannot be reached.", ex);
        }
    }
}

public static class DataProtectionSetup
{
    /// <summary>
    /// Persists the Data Protection keys (which sign the session cookie) so a redeploy or restart does
    /// not sign users out. Production (Azure): DataProtection:BlobUri (a blob in the private storage
    /// account, reached with the managed identity) so every instance and both deployment slots share
    /// the keys, optionally wrapped with the Key Vault key DataProtection:KeyVaultKeyId. Otherwise the
    /// folder DataProtection:KeysPath (default App_Data/keys under the content root).
    /// Returns a warning text when the folder cannot be used; keys are then kept in memory only.
    /// </summary>
    public static string? AddDafaDataProtection(this IServiceCollection services, IConfiguration configuration, IHostEnvironment environment)
    {
        var builder = services.AddDataProtection().SetApplicationName("Dafa.Quality");

        var blobUri = configuration["DataProtection:BlobUri"];
        if (!string.IsNullOrWhiteSpace(blobUri))
        {
            var credential = AzureCredentials.Create(configuration);
            builder.PersistKeysToAzureBlobStorage(new Uri(blobUri.Trim()), credential);
            var keyId = configuration["DataProtection:KeyVaultKeyId"];
            if (!string.IsNullOrWhiteSpace(keyId))
            {
                builder.ProtectKeysWithAzureKeyVault(new Uri(keyId.Trim()), credential);
            }
            return null;
        }

        var path = configuration["DataProtection:KeysPath"];
        if (string.IsNullOrWhiteSpace(path))
        {
            path = Path.Combine("App_Data", "keys");
        }
        if (!Path.IsPathRooted(path))
        {
            path = Path.GetFullPath(Path.Combine(environment.ContentRootPath, path));
        }

        try
        {
            Directory.CreateDirectory(path);
            var probe = Path.Combine(path, ".write-test-" + Guid.NewGuid().ToString("N"));
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            builder.PersistKeysToFileSystem(new DirectoryInfo(path));
            return null;
        }
        catch (Exception ex)
        {
            return "Data Protection keys cannot be stored in '" + path + "' (" + ex.Message
                + "). Keys are kept in memory, so users are signed out when the app restarts.";
        }
    }
}

/// <summary>
/// CSRF protection for the cookie session: every state-changing API request must carry the header
/// X-Requested-With: dafa-quality. A browser cannot add a custom header to a cross-site form post
/// or a no-preflight request, so another site cannot ride on the user's cookie. Applies to every
/// /api request that is not GET or HEAD, with no exceptions (login and logout included).
/// </summary>
public sealed class RequestedWithMiddleware
{
    public const string HeaderName = "X-Requested-With";
    public const string HeaderValue = "dafa-quality";

    private readonly RequestDelegate _next;

    public RequestedWithMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public static bool IsExempt(string method) => HttpMethods.IsGet(method) || HttpMethods.IsHead(method);

    public async Task InvokeAsync(HttpContext context)
    {
        if (context.Request.Path.StartsWithSegments("/api") && !IsExempt(context.Request.Method))
        {
            var value = context.Request.Headers[HeaderName].ToString();
            if (!string.Equals(value, HeaderValue, StringComparison.Ordinal))
            {
                await ApiExceptionMiddleware.WriteAsync(context, new ProblemDetails
                {
                    Status = StatusCodes.Status400BadRequest,
                    Title = "Missing request header",
                    Detail = "Requests that change data must send the header " + HeaderName + ": " + HeaderValue + "."
                });
                return;
            }
        }
        await _next(context);
    }
}

/// <summary>
/// M10, Dev mode: a session cookie that no longer maps to a known, active user (deactivated, deleted,
/// or issued under another access code) is treated as no session at all. The API then answers 401,
/// the user picker is shown again, and such a cookie can never stand in for the access code.
/// In Entra mode the principal is kept and the default authorization policy answers 403.
/// </summary>
public sealed class AppUserGateMiddleware
{
    private readonly RequestDelegate _next;
    private readonly AuthSettings _settings;

    public AppUserGateMiddleware(RequestDelegate next, AuthSettings settings)
    {
        _next = next;
        _settings = settings;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        if (_settings.IsDev
            && context.User.Identity?.IsAuthenticated == true
            && context.User.FindFirst(AppClaims.AppUserId) is null)
        {
            context.User = new ClaimsPrincipal(new ClaimsIdentity());
        }
        await _next(context);
    }
}

/// <summary>
/// In-memory limit on wrong dev access codes (L6): after <see cref="MaxFailures"/> wrong codes from one
/// client address within <see cref="Window"/>, further attempts from it are refused until the window
/// has passed. Per app instance; a restart clears it.
/// </summary>
public sealed class AccessCodeThrottle
{
    public const int MaxFailures = 10;
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(10);

    private sealed class Entry
    {
        public DateTime WindowStart;
        public int Failures;
    }

    private readonly object _lock = new();
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);
    private readonly Func<DateTime> _utcNow;

    public AccessCodeThrottle() : this(() => DateTime.UtcNow)
    {
    }

    public AccessCodeThrottle(Func<DateTime> utcNow)
    {
        _utcNow = utcNow;
    }

    public bool IsBlocked(string client)
    {
        lock (_lock)
        {
            return _entries.TryGetValue(client, out var entry)
                && _utcNow() - entry.WindowStart < Window
                && entry.Failures >= MaxFailures;
        }
    }

    public void RecordFailure(string client)
    {
        lock (_lock)
        {
            var now = _utcNow();
            if (_entries.Count > 10000)
            {
                // Forget expired entries so the table cannot grow without bound.
                foreach (var key in _entries.Where(pair => now - pair.Value.WindowStart >= Window).Select(pair => pair.Key).ToList())
                {
                    _entries.Remove(key);
                }
            }
            if (!_entries.TryGetValue(client, out var entry) || now - entry.WindowStart >= Window)
            {
                entry = new Entry { WindowStart = now, Failures = 0 };
                _entries[client] = entry;
            }
            entry.Failures++;
        }
    }
}

/// <summary>
/// Rate limit on sign-in endpoints (dev login, invitation check and accept, Entra and supplier
/// sign-in starts): Auth:SignInRateLimit requests per minute per client address (default 20).
/// Wrong access codes are also throttled separately (<see cref="AccessCodeThrottle"/>), and
/// External ID applies its own lockout to passwords.
/// </summary>
public static class SignInRateLimit
{
    public const string Policy = "signin";

    public static IServiceCollection AddSignInRateLimit(this IServiceCollection services, IConfiguration configuration)
    {
        var permits = Math.Max(1, configuration.GetValue("Auth:SignInRateLimit", 20));
        var aiPermits = Math.Max(1, configuration.GetValue("Ai:RateLimit", 30));
        var reportingPermits = Math.Max(1, configuration.GetValue("Reporting:RateLimit", 600));
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (context, cancellationToken) =>
            {
                context.HttpContext.Response.Headers["Retry-After"] = "60";
                var path = context.HttpContext.Request.Path;
                var detail = path.StartsWithSegments("/api/ai") ? "Too many suggestions asked for. Wait a minute and try again."
                    : path.StartsWithSegments("/api/reporting") ? "Too many reporting requests. Wait a minute and try again."
                    : "Too many sign-in attempts. Wait a minute and try again.";
                await ApiExceptionMiddleware.WriteAsync(context.HttpContext, new ProblemDetails
                {
                    Status = StatusCodes.Status429TooManyRequests,
                    Title = "Too many attempts",
                    Detail = detail
                }, keepHeaders: true);
            };
            options.AddPolicy(Policy, context => PerAddress(context, permits));
            // Release 4, batch I: AI suggestions (each costs a call to the AI service) and the reporting API.
            options.AddPolicy(ApiRateLimits.Ai, context => PerAddress(context, aiPermits));
            options.AddPolicy(ApiRateLimits.Reporting, context => PerAddress(context, reportingPermits));
        });
        return services;
    }

    private static System.Threading.RateLimiting.RateLimitPartition<string> PerAddress(HttpContext context, int permits) =>
        System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions
            {
                PermitLimit = permits,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            });
}

/// <summary>Release 4, batch I: rate-limit policies per client address (Ai:RateLimit, Reporting:RateLimit per minute).</summary>
public static class ApiRateLimits
{
    public const string Ai = "ai";
    public const string Reporting = "reporting";
}

/// <summary>
/// The supplier boundary (R3): a supplier user's session reaches only the API routes made for
/// suppliers (api/supplier), their own profile and notifications, the reference look-ups (already
/// cut down to their supplier), global search (which answers supplier users from the supplier
/// portal only) and sign-in. Everything else answers 403, whatever the service
/// behind it would do, so a new internal endpoint is closed to suppliers by default.
/// </summary>
public sealed class SupplierBoundaryMiddleware
{
    private static readonly string[] Allowed =
    {
        "/api/me", "/api/notifications", "/api/supplier", "/api/lookups", "/api/search", "/api/auth", "/api/dev", "/api/branding"
    };

    private readonly RequestDelegate _next;

    public SupplierBoundaryMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public static bool IsAllowed(PathString path) => Allowed.Any(prefix => path.StartsWithSegments(prefix, StringComparison.OrdinalIgnoreCase));

    public async Task InvokeAsync(HttpContext context)
    {
        var path = context.Request.Path;
        if (path.StartsWithSegments("/api")
            && context.User.HasClaim(AppClaims.External, "1")
            && !IsAllowed(path))
        {
            await ApiExceptionMiddleware.WriteAsync(context, new ProblemDetails
            {
                Status = StatusCodes.Status403Forbidden,
                Title = "Forbidden",
                Detail = "Supplier users cannot open this."
            });
            return;
        }
        await _next(context);
    }
}
