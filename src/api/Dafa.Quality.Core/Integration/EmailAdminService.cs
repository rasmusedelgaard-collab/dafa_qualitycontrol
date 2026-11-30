using System.Net;
using System.Net.Mail;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Core.Integration;

/// <summary>
/// Release 4 (P03): Settings › E-mail for administrators: how e-mail is set up on the server
/// (Microsoft Graph, SMTP or test mode; never a secret), the outbox counts, a test e-mail and
/// sending failed e-mails again. The settings themselves are server settings (docs/RUNBOOK.md).
/// </summary>
public sealed class EmailAdminService
{
    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly IEmailSender _sender;
    private readonly EmailSetup _setup;
    private readonly AuditService _audit;
    private readonly IClock _clock;
    private readonly ILogger<EmailAdminService> _logger;

    public EmailAdminService(IAppDbContext db, ICurrentUser currentUser, IEmailSender sender, EmailSetup setup, AuditService audit, IClock clock, ILogger<EmailAdminService> logger)
    {
        _db = db;
        _currentUser = currentUser;
        _sender = sender;
        _setup = setup;
        _audit = audit;
        _clock = clock;
        _logger = logger;
    }

    private async Task<AccessProfile> AdminAsync(CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(profile.IsAdmin, "Only administrators can do this.");
        return profile;
    }

    private bool TestMode => string.Equals(_sender.Name, "Outbox", StringComparison.OrdinalIgnoreCase);

    public async Task<EmailStatusDto> StatusAsync(CancellationToken ct)
    {
        await AdminAsync(ct);
        var now = _clock.UtcNow;
        var max = OutboxDispatchJob.MaxAttempts;
        var weekAgo = now.AddDays(-7);
        var unsent = _db.Outbox.AsNoTracking().Where(m => m.SentAt == null);
        var lastFailed = await _db.Outbox.AsNoTracking().Where(m => m.SentAt == null && m.LastError != null)
            .OrderByDescending(m => m.CreatedAt).Select(m => new { m.LastError, m.CreatedAt }).FirstOrDefaultAsync(ct);
        var job = await _db.JobStates.AsNoTracking().FirstOrDefaultAsync(j => j.Name == OutboxDispatchJob.JobName, ct);
        return new EmailStatusDto
        {
            Provider = _setup.Provider,
            Sender = _setup.Sender,
            Authentication = _setup.Authentication,
            TenantId = _setup.TenantId,
            ClientId = _setup.ClientId,
            SecretConfigured = _setup.SecretConfigured,
            SaveToSentItems = _setup.SaveToSentItems,
            Problems = _setup.Problems.ToList(),
            Waiting = await unsent.CountAsync(m => m.Attempts == 0, ct),
            Retrying = await unsent.CountAsync(m => m.Attempts > 0 && m.Attempts < max, ct),
            Failed = await unsent.CountAsync(m => m.Attempts >= max, ct),
            SentLast7Days = await _db.Outbox.AsNoTracking().CountAsync(m => m.SentAt != null && m.SentAt >= weekAgo, ct),
            LastSentAt = await _db.Outbox.AsNoTracking().Where(m => m.SentAt != null).MaxAsync(m => m.SentAt, ct),
            LastError = lastFailed?.LastError,
            LastErrorAt = lastFailed?.CreatedAt,
            MaxAttempts = max,
            RetryMinutes = OutboxDispatchJob.RetryDelays.Select(d => (int)d.TotalMinutes).ToList(),
            JobLastRunAt = job?.LastRunAt,
            JobLastResult = job?.LastResult
        };
    }

    /// <summary>
    /// A test e-mail to the given address (default: the administrator's own). With a real sender it
    /// is sent at once and the answer says whether it worked; in test mode it stays in the outbox.
    /// A failed test e-mail is not tried again.
    /// </summary>
    public async Task<EmailTestResultDto> SendTestAsync(EmailTestInput input, CancellationToken ct)
    {
        var profile = await AdminAsync(ct);
        var to = string.IsNullOrWhiteSpace(input.To) ? profile.Email : input.To.Trim();
        var v = new Validator();
        v.Require(IsAddress(to), "to", string.IsNullOrWhiteSpace(input.To) ? "Your user has no e-mail address; type one." : "Type one valid e-mail address.");
        v.ThrowIfInvalid();

        var now = _clock.UtcNow;
        var mode = TestMode ? "test mode (outbox only)" : _setup.Provider == "Graph" ? "Microsoft Graph" : _setup.Provider;
        var text = $"This is a test e-mail from DAFA Quality, sent by {profile.Name} on {now:yyyy-MM-dd HH:mm} UTC through {mode}.\n\n"
            + "If you can read this, e-mail notifications reach this address. Nothing else needs to be done.";
        var html = "<!doctype html><html><body style=\"font-family:Arial,sans-serif;font-size:14px;color:#1f2937\">"
            + "<p><strong>DAFA Quality: test e-mail</strong></p>"
            + "<p>" + WebUtility.HtmlEncode($"Sent by {profile.Name} on {now:yyyy-MM-dd HH:mm} UTC through {mode}.") + "</p>"
            + "<p>If you can read this, e-mail notifications reach this address. Nothing else needs to be done.</p></body></html>";
        var message = new OutboxMessage
        {
            Id = Guid.NewGuid(),
            CreatedAt = now,
            To = to,
            Subject = "DAFA Quality: test e-mail",
            Body = text,
            HtmlBody = html
        };
        _db.Outbox.Add(message);

        var result = new EmailTestResultDto { OutboxId = message.Id };
        if (TestMode)
        {
            result.Queued = true;
            result.Message = "Test mode: the e-mail is in the outbox and is not sent. Set up Microsoft Graph on the server to send e-mails (see the runbook).";
        }
        else
        {
            message.Attempts = 1;
            try
            {
                await _sender.SendAsync(message, ct);
                OutboxDispatchJob.Record(message, null, _clock.UtcNow);
                result.Sent = true;
                result.Message = $"Sent to {to} through {mode}. Check the inbox (and the junk folder).";
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                OutboxDispatchJob.Record(message, ex, _clock.UtcNow);
                // A test is not tried again: the administrator sees the error now.
                message.Attempts = OutboxDispatchJob.MaxAttempts;
                message.NextAttemptAt = null;
                _logger.LogWarning(ex, "Test e-mail failed: message {MessageId}", message.Id);
                result.Message = "Not sent: " + message.LastError;
            }
        }
        _audit.Record("System", null, "Test e-mail",
            result.Sent ? $"Test e-mail sent to {to} ({mode})." : result.Queued ? $"Test e-mail to {to} kept in the outbox (test mode)." : $"Test e-mail to {to} failed: {message.LastError}",
            Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        return result;
    }

    /// <summary>Sends one failed or waiting e-mail again on the next run of the e-mail job.</summary>
    public async Task<EmailRetryResultDto> RetryAsync(Guid id, CancellationToken ct)
    {
        await AdminAsync(ct);
        RequireSender();
        var message = await _db.Outbox.FirstOrDefaultAsync(m => m.Id == id, ct) ?? throw new NotFoundException("The e-mail was not found.");
        if (message.SentAt is not null)
        {
            throw new ConflictException("This e-mail was sent already.");
        }
        Reset(message);
        _audit.Record("System", null, "E-mail retry", $"E-mail \"{message.Subject}\" queued to be sent again.", Array.Empty<AuditChange>());
        await _db.SaveChangesAsync(ct);
        return new EmailRetryResultDto { Count = 1 };
    }

    /// <summary>Every e-mail that was given up is tried again (e.g. after the Graph permission was fixed).</summary>
    public async Task<EmailRetryResultDto> RetryFailedAsync(CancellationToken ct)
    {
        await AdminAsync(ct);
        RequireSender();
        var max = OutboxDispatchJob.MaxAttempts;
        var failed = await _db.Outbox.Where(m => m.SentAt == null && m.Attempts >= max).OrderBy(m => m.CreatedAt).Take(1000).ToListAsync(ct);
        foreach (var message in failed)
        {
            Reset(message);
        }
        if (failed.Count > 0)
        {
            _audit.Record("System", null, "E-mail retry", $"{failed.Count} failed e-mail(s) queued to be sent again.", Array.Empty<AuditChange>());
            await _db.SaveChangesAsync(ct);
        }
        return new EmailRetryResultDto { Count = failed.Count };
    }

    private void RequireSender()
    {
        if (TestMode)
        {
            throw new ConflictException("Test mode: e-mails stay in the outbox and are never sent, so there is nothing to send again.");
        }
    }

    private static void Reset(OutboxMessage message)
    {
        message.Attempts = 0;
        message.NextAttemptAt = null;
    }

    public static bool IsAddress(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > 320 || value.Contains(',') || value.Contains(';') || value.Contains(' '))
        {
            return false;
        }
        try
        {
            var address = new MailAddress(value);
            return address.Address == value && value.Contains('@') && value.IndexOf('.', value.IndexOf('@')) > 0;
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
