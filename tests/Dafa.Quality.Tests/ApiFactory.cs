using System.Net.Http.Json;
using Dafa.Quality.Core.Dtos;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Tests;

/// <summary>Runs the API in Dev mode against a fresh Sqlite file with demo data.</summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "dafa-quality-tests", Guid.NewGuid().ToString("N"));

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        Directory.CreateDirectory(_dir);
        builder.UseEnvironment("Development");
        builder.UseContentRoot(_dir);
        builder.ConfigureAppConfiguration((_, config) =>
        {
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Auth:Mode"] = "Dev",
                ["Seed:DemoData"] = "true",
                ["Database:Provider"] = "Sqlite",
                ["ConnectionStrings:Default"] = "Data Source=" + Path.Combine(_dir, "test.db"),
                ["Files:LocalPath"] = Path.Combine(_dir, "files"),
                ["DataProtection:KeysPath"] = Path.Combine(_dir, "keys"),
                ["Jobs:Enabled"] = "false"
            });
        });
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
