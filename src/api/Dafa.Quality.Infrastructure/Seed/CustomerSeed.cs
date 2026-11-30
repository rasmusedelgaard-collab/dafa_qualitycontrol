using Dafa.Quality.Core.Domain;
using Dafa.Quality.Infrastructure.Providers;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Infrastructure.Seed;

public sealed partial class DatabaseInitializer
{
    /// <summary>
    /// Round 3, batch B: the customer list of each demo site, as if synced from the ERP: the
    /// customers of the demo orders plus a few local ones. Numbers follow the site (DK 1xxxx,
    /// PL 2xxxx, IT 3xxxx, CN 4xxxx).
    /// </summary>
    private async Task SeedDemoCustomersAsync(CancellationToken cancellationToken)
    {
        if (await _db.Customers.AnyAsync(cancellationToken))
        {
            return;
        }
        var now = DateTime.UtcNow;
        var sites = new (Guid Site, int Prefix, string Country, string[] Local)[]
        {
            (SiteDk, 1, "Denmark", new[] { "Jysk Kabine ApS", "Fyn Industri A/S", "Aarhus Vindue & Dør ApS" }),
            (SitePl, 2, "Poland", new[] { "Okna Wrocław Sp. z o.o.", "Polbus S.A." }),
            (SiteIt, 3, "Italy", new[] { "Serramenti Veneti S.r.l.", "Frigo Lombardia S.p.A." }),
            (SiteCn, 4, "China", new[] { "Tianjin HVAC Co., Ltd.", "Shenzhen Door Systems Co., Ltd." })
        };
        var groupCountries = new[] { "Denmark", "Germany", "Sweden", "Italy", "Lithuania", "United Kingdom" };
        foreach (var (site, prefix, country, local) in sites)
        {
            var n = 0;
            for (var i = 0; i < DemoOrderSource.Customers.Length; i++)
            {
                n++;
                AddCustomer(site, $"{prefix}{n:0000}", DemoOrderSource.Customers[i], groupCountries[i % groupCountries.Length], true);
            }
            foreach (var name in local)
            {
                n++;
                AddCustomer(site, $"{prefix}{n:0000}", name, country, true);
            }
            // One customer the ERP has blocked: listed, but not offered in the picker.
            n++;
            AddCustomer(site, $"{prefix}{n:0000}", "Closed Account " + prefix, country, false);
        }
        await _db.SaveChangesAsync(cancellationToken);

        void AddCustomer(Guid site, string number, string name, string country, bool active) =>
            _db.Customers.Add(new Customer
            {
                Id = Guid.NewGuid(),
                SiteId = site,
                Number = number,
                Name = name,
                Country = country,
                IsActive = active,
                Source = MasterDataSource.Demo,
                SyncedAt = now,
                UpdatedAt = now
            });
    }
}
