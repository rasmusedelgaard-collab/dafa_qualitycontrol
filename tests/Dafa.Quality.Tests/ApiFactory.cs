using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Dafa.Quality.Tests;

/// <summary>Runs the API in Dev mode against a fresh Sqlite file with demo data.</summary>
public class ApiFactory : WebApplicationFactory<Program>
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "dafa-quality-tests", Guid.NewGuid().ToString("N"));

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        Directory.CreateDirectory(_dir);
        builder.UseEnvironment("Development");
        // UseSetting, not ConfigureAppConfiguration: Program.cs reads Auth:Mode before Build(), and
        // only host settings reach it that early. They are per factory, so tests can run in parallel.
        var settings = new Dictionary<string, string>
        {
            ["Auth:Mode"] = "Dev",
            ["Seed:DemoData"] = "true",
            ["Database:Provider"] = "Sqlite",
            ["ConnectionStrings:Default"] = "Data Source=" + Path.Combine(_dir, "test.db"),
            ["Files:Provider"] = "Local",
            ["Files:LocalPath"] = Path.Combine(_dir, "files"),
            ["Email:Provider"] = "Outbox",
            ["DataProtection:KeysPath"] = Path.Combine(_dir, "keys"),
            ["Jobs:Enabled"] = "false",
            // Tests sign in hundreds of times from one address; RateLimitTests uses its own low limit.
            ["Auth:SignInRateLimit"] = "100000",
            ["Ai:RateLimit"] = "100000",
            ["Reporting:RateLimit"] = "100000"
        };
        AddSettings(settings);
        foreach (var (key, value) in settings) builder.UseSetting(key, value);
    }

    /// <summary>Extra settings for a derived factory.</summary>
    protected virtual void AddSettings(Dictionary<string, string> settings)
    {
    }

    /// <summary>A client signed in as the demo user with the given name.</summary>
    public async Task<HttpClient> SignInAsync(string name)
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
        client.DefaultRequestHeaders.Add("X-Requested-With", "dafa-quality");
        var users = await client.GetFromJsonAsync<List<DevUserDto>>("/api/dev/users");
        var user = users!.Single(u => u.Name == name);
        var response = await client.PostAsJsonAsync("/api/dev/login", new DevLoginInput { UserId = user.Id });
        response.EnsureSuccessStatusCode();
        return client;
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        try
        {
            Directory.Delete(_dir, true);
        }
        catch (IOException)
        {
            // Sqlite may still hold the file on some platforms; the temp folder is cleaned by the OS.
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
