using System.Net;
using System.Net.Mail;
using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Infrastructure.Providers;

/// <summary>Test mode: e-mails stay in the outbox table, visible to admins.</summary>
public sealed class OutboxEmailSender : IEmailSender
{
    public string Name => "Outbox";

    public Task SendAsync(OutboxMessage message, CancellationToken cancellationToken) => Task.CompletedTask;
}

/// <summary>Plain SMTP (Email:Smtp:Host, Port, User, Password, From, EnableSsl).</summary>
public sealed class SmtpEmailSender : IEmailSender
{
    private readonly IConfiguration _configuration;

    public SmtpEmailSender(IConfiguration configuration)
    {
        _configuration = configuration;
    }

    public string Name => "Smtp";

    /// <summary>What Settings › E-mail shows about this set-up (never the password).</summary>
    public static EmailSetup Describe(IConfiguration configuration)
    {
        var section = configuration.GetSection("Email:Smtp");
        var problems = new List<string>();
        if (string.IsNullOrWhiteSpace(section["Host"]))
        {
            problems.Add("Email:Smtp:Host is not set.");
        }
        if (string.IsNullOrWhiteSpace(section["From"]))
        {
            problems.Add("Email:Smtp:From is not set.");
        }
        var user = section["User"];
        return new EmailSetup
        {
            Provider = "Smtp",
            Sender = string.IsNullOrWhiteSpace(section["From"]) ? null : section["From"]!.Trim(),
            Authentication = string.IsNullOrWhiteSpace(user) ? "None" : "User name and password",
            SecretConfigured = !string.IsNullOrWhiteSpace(section["Password"]),
            Problems = problems
        };
    }

    public async Task SendAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        var section = _configuration.GetSection("Email:Smtp");
        var host = section["Host"];
        var from = section["From"];
        if (string.IsNullOrWhiteSpace(host) || string.IsNullOrWhiteSpace(from))
        {
            throw new InvalidOperationException("Email:Smtp:Host and Email:Smtp:From must be set.");
        }
        using var client = new SmtpClient(host, section.GetValue("Port", 587))
        {
            EnableSsl = section.GetValue("EnableSsl", true)
        };
        var user = section["User"];
        if (!string.IsNullOrWhiteSpace(user))
        {
            client.Credentials = new NetworkCredential(user, section["Password"]);
        }
        using var mail = new MailMessage(from, message.To, message.Subject, message.Body)
        {
            SubjectEncoding = Encoding.UTF8,
            BodyEncoding = Encoding.UTF8,
            IsBodyHtml = false
        };
        if (!string.IsNullOrWhiteSpace(message.HtmlBody))
        {
            // The text body is the first alternative; the HTML view follows, and mail clients show
            // the last alternative they can render.
            mail.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(message.HtmlBody, Encoding.UTF8, "text/html"));
        }
        await client.SendMailAsync(mail, cancellationToken);
    }
}

/// <summary>Files on disk under Files:LocalPath (default App_Data/files). Keys are relative paths.</summary>
public sealed class LocalFileStore : IFileStore
{
    private readonly string _root;

    public LocalFileStore(string root)
    {
        _root = Path.GetFullPath(root);
        Directory.CreateDirectory(_root);
    }

    public string Name => "Local";

    public async Task<string> SaveAsync(string folder, string fileName, string contentType, Stream content, CancellationToken cancellationToken)
    {
        var safeFolder = Sanitize(folder);
        var extension = Path.GetExtension(fileName);
        if (extension.Length > 10 || extension.Any(c => !char.IsLetterOrDigit(c) && c != '.'))
        {
            extension = "";
        }
        var key = safeFolder + "/" + Guid.NewGuid().ToString("N") + extension.ToLowerInvariant();
        var path = Resolve(key);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var file = File.Create(path);
        await content.CopyToAsync(file, cancellationToken);
        return key;
    }

    public Task<Stream> OpenAsync(string key, CancellationToken cancellationToken)
    {
        var path = Resolve(key);
        if (!File.Exists(path))
        {
            throw new FileNotFoundException("Stored file is missing.", key);
        }
        return Task.FromResult<Stream>(File.OpenRead(path));
    }

    public Task DeleteAsync(string key, CancellationToken cancellationToken)
    {
        var path = Resolve(key);
        if (File.Exists(path))
        {
            File.Delete(path);
        }
        return Task.CompletedTask;
    }

    private string Resolve(string key)
    {
        var path = Path.GetFullPath(Path.Combine(_root, key.Replace('/', Path.DirectorySeparatorChar)));
        if (!path.StartsWith(_root + Path.DirectorySeparatorChar, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("Invalid file key.");
        }
        return path;
    }

    private static string Sanitize(string folder)
    {
        var parts = folder.Split('/', StringSplitOptions.RemoveEmptyEntries)
            .Select(p => new string(p.Where(c => char.IsLetterOrDigit(c) || c == '-' || c == '_').ToArray()))
            .Where(p => p.Length > 0);
        var result = string.Join("/", parts);
        return result.Length == 0 ? "misc" : result;
    }
}
