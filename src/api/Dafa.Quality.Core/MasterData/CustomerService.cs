using System.Text;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Core.MasterData;

/// <summary>
/// Round 3, batch B: the customer list (read only; the ERP is the master). Settings › Customers for
/// admins, and the customer picker of the complaint form and the dashboards for internal users,
/// each limited to the sites the user may see.
/// </summary>
public sealed class CustomerService
{
    /// <summary>Most customers a picker receives for one request.</summary>
    public const int MaxLookup = 5000;

    private readonly IAppDbContext _db;
    private readonly ICurrentUser _currentUser;

    public CustomerService(IAppDbContext db, ICurrentUser currentUser)
    {
        _db = db;
        _currentUser = currentUser;
    }

    private async Task<(AccessProfile Profile, IQueryable<Customer> Query)> VisibleAsync(Guid? siteId, CancellationToken ct)
    {
        var profile = await _currentUser.GetProfileAsync(ct);
        Guard.Require(!profile.IsExternal, "Customers are internal.");
        IQueryable<Customer> q = _db.Customers.AsNoTracking();
        if (!profile.SeesAllSites)
        {
            var ids = profile.SiteIds.ToList();
            q = q.Where(c => ids.Contains(c.SiteId));
        }
        if (siteId is Guid site)
        {
            Guard.Require(profile.CanSeeSite(site), "You do not have access to this site.");
            q = q.Where(c => c.SiteId == site);
        }
        return (profile, q);
    }

    public async Task<Paged<CustomerDto>> ListAsync(CustomerQuery query, CancellationToken ct)
    {
        var (_, q) = await VisibleAsync(query.SiteId, ct);
        var text = (query.Q ?? "").Trim();
        if (text.Length > 0)
        {
            // Lower-case both sides: SQLite's LIKE ignores case for ASCII only.
            var lower = text.ToLowerInvariant();
            q = q.Where(c => c.Number.ToLower().Contains(lower) || c.Name.ToLower().Contains(lower));
        }
        if (query.Active is bool active)
        {
            q = q.Where(c => c.IsActive == active);
        }
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderBy(c => c.Name).ThenBy(c => c.Number).Skip((page - 1) * size).Take(size).ToListAsync(ct);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        return new Paged<CustomerDto>
        {
            Page = page,
            PageSize = size,
            Total = total,
            Items = rows.Select(c => new CustomerDto
            {
                Id = c.Id,
                SiteId = c.SiteId,
                SiteCode = sites.GetValueOrDefault(c.SiteId, ""),
                Number = c.Number,
                Name = c.Name,
                Country = c.Country,
                IsActive = c.IsActive,
                Source = c.Source.ToString(),
                SyncedAt = c.SyncedAt
            }).ToList()
        };
    }

    /// <summary>The active customers of one site (or of every visible site) for a searchable picker.</summary>
    public async Task<List<CustomerRefDto>> LookupAsync(Guid? siteId, CancellationToken ct)
    {
        var (_, q) = await VisibleAsync(siteId, ct);
        return await q.Where(c => c.IsActive)
            .OrderBy(c => c.Name).ThenBy(c => c.Number)
            .Take(MaxLookup)
            .Select(c => new CustomerRefDto { Id = c.Id, SiteId = c.SiteId, Number = c.Number, Name = c.Name, Country = c.Country })
            .ToListAsync(ct);
    }

    /// <summary>
    /// Round 3, batch B: the global search's customers. Customers of the visible sites whose number
    /// or name contains the text, active ones first, each with its orders at that site (orders carry
    /// the customer's name) and its complaints (linked by id). Null when the visible sites have no
    /// customers yet, so the search can fall back to the names on the orders.
    /// </summary>
    public async Task<Paged<CustomerSearchRow>?> SearchAsync(string text, int page, int pageSize, CancellationToken ct)
    {
        var (_, visible) = await VisibleAsync(null, ct);
        if (!await visible.AnyAsync(ct))
        {
            return null;
        }
        var lower = text.Trim().ToLowerInvariant();
        var q = visible.Where(c => c.Number.ToLower().Contains(lower) || c.Name.ToLower().Contains(lower));
        var p = Math.Max(1, page);
        var size = Math.Clamp(pageSize, 1, Paging.MaxPageSize);
        var total = await q.CountAsync(ct);
        var rows = await q.OrderByDescending(c => c.IsActive).ThenBy(c => c.Name).ThenBy(c => c.Number)
            .Skip((p - 1) * size).Take(size).ToListAsync(ct);
        var ids = rows.Select(c => c.Id).ToList();
        var siteIds = rows.Select(c => c.SiteId).Distinct().ToList();
        var names = rows.Select(c => c.Name).Distinct().ToList();
        var complaints = await _db.Complaints.AsNoTracking()
            .Where(c => c.CustomerId != null && ids.Contains(c.CustomerId.Value))
            .GroupBy(c => c.CustomerId!.Value)
            .Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.Key, x => x.Count, ct);
        var orders = (await _db.Orders.AsNoTracking()
                .Where(o => siteIds.Contains(o.SiteId) && o.CustomerName != null && names.Contains(o.CustomerName!))
                .GroupBy(o => new { o.SiteId, o.CustomerName })
                .Select(g => new { g.Key.SiteId, Name = g.Key.CustomerName!, Count = g.Count() })
                .ToListAsync(ct))
            .ToDictionary(x => (x.SiteId, x.Name), x => x.Count);
        var sites = await _db.Sites.AsNoTracking().ToDictionaryAsync(s => s.Id, s => s.Code, ct);
        return new Paged<CustomerSearchRow>
        {
            Page = p,
            PageSize = size,
            Total = total,
            Items = rows.Select(c => new CustomerSearchRow(
                c.Id, c.SiteId, sites.GetValueOrDefault(c.SiteId, ""), c.Number, c.Name, c.IsActive,
                orders.GetValueOrDefault((c.SiteId, c.Name)), complaints.GetValueOrDefault(c.Id))).ToList()
        };
    }
}

/// <summary>One customer found by the global search, with its order and complaint counts.</summary>
public sealed record CustomerSearchRow(Guid Id, Guid SiteId, string SiteCode, string Number, string Name, bool IsActive, int Orders, int Complaints);

/// <summary>
/// Round 3, batch B: complaints logged with a typed customer name are linked to the customer list
/// once the customer exists: same site and the same name (case, spaces and full stops or commas
/// ignored), and only when exactly one customer of the site has that name. Runs at start-up and
/// after each customer sync; complaints that cannot be matched keep their text and show "not linked".
/// </summary>
public static class CustomerLinks
{
    /// <summary>"Harbour  Marine Ltd." and "harbour marine ltd" give the same key.</summary>
    public static string NameKey(string name)
    {
        var sb = new StringBuilder(name.Length);
        var space = false;
        foreach (var ch in name.Trim().ToLowerInvariant())
        {
            if (ch is '.' or ',')
            {
                continue;
            }
            if (char.IsWhiteSpace(ch))
            {
                space = sb.Length > 0;
                continue;
            }
            if (space)
            {
                sb.Append(' ');
                space = false;
            }
            sb.Append(ch);
        }
        return sb.ToString();
    }

    /// <summary>The one active customer of the site with this name, or null.</summary>
    public static async Task<Customer?> MatchAsync(IAppDbContext db, Guid siteId, string? name, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return null;
        }
        var key = NameKey(name);
        var candidates = await db.Customers.AsNoTracking().Where(c => c.SiteId == siteId && c.IsActive).ToListAsync(ct);
        var matches = candidates.Where(c => NameKey(c.Name) == key).Take(2).ToList();
        return matches.Count == 1 ? matches[0] : null;
    }

    /// <summary>Links the unlinked complaints that match a customer by name; returns how many. Saves.</summary>
    public static async Task<int> LinkComplaintsAsync(IAppDbContext db, CancellationToken ct)
    {
        var open = await db.Complaints.Where(c => c.CustomerId == null && c.CustomerName != "").ToListAsync(ct);
        if (open.Count == 0)
        {
            return 0;
        }
        var siteIds = open.Select(c => c.SiteId).Distinct().ToList();
        var customers = await db.Customers.AsNoTracking().Where(c => siteIds.Contains(c.SiteId)).ToListAsync(ct);
        // Active customers first: an inactive one is used only when no active one has the name.
        var bySiteName = customers
            .GroupBy(c => (c.SiteId, Key: NameKey(c.Name)))
            .Select(g => (g.Key, Hits: g.Any(c => c.IsActive) ? g.Where(c => c.IsActive).ToList() : g.ToList()))
            .Where(x => x.Hits.Count == 1)
            .ToDictionary(x => x.Key, x => x.Hits[0]);
        var linked = 0;
        foreach (var complaint in open)
        {
            if (bySiteName.TryGetValue((complaint.SiteId, NameKey(complaint.CustomerName)), out var customer))
            {
                complaint.CustomerId = customer.Id;
                complaint.CustomerNo = customer.Number;
                complaint.CustomerName = customer.Name;
                linked++;
            }
        }
        if (linked > 0)
        {
            await db.SaveChangesAsync(ct);
        }
        return linked;
    }
}
