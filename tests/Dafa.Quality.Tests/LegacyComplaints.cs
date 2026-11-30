using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Dafa.Quality.Tests;

/// <summary>
/// Round 3, batch B: a complaint as the app stored it before the customer list existed: a typed
/// customer name, no customer id or number. The API no longer accepts that at a site with a
/// customer list, so the tests write it to the database directly (the demo complaints are only
/// seeded with Seed:DemoHistory, which the test factories do not turn on).
/// </summary>
internal static class LegacyComplaints
{
    private static int _next;

    public static async Task<Guid> AddAsync<TProgram>(WebApplicationFactory<TProgram> factory, Guid siteId, string customerName) where TProgram : class
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
        var owner = await db.Users.Where(u => u.Email == "jonas.berg@example.com").Select(u => u.Id).SingleAsync();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var complaint = new Complaint
        {
            Id = Guid.NewGuid(),
            Number = $"CC-1999-{Interlocked.Increment(ref _next):D5}",
            SiteId = siteId,
            CustomerName = customerName,
            ReceivedOn = today.AddDays(-25),
            ItemNo = "10-2041",
            ItemName = "EPDM door seal profile 12x8 mm",
            Description = "Labels on two cartons show the wrong item number.",
            Severity = Severity.Minor,
            Status = ComplaintStatus.Open,
            OwnerId = owner,
            ResponseDue = today.AddDays(5),
            CreatedById = owner
        };
        db.Complaints.Add(complaint);
        await db.SaveChangesAsync();
        return complaint.Id;
    }
}
