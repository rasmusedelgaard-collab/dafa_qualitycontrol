using System.Data;
using System.Globalization;
using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Orders;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;

namespace Dafa.Quality.Infrastructure.Providers;

/// <summary>
/// Orders:Provider = Demo. Fictional production and purchase orders for every site, with dates
/// around today, so the test site can be used without an ERP connection. The same site and day
/// always give the same orders.
/// </summary>
public sealed class DemoOrderSource : IOrderSource
{
    internal static readonly (string ItemNo, string Name, string Type, string Unit, int MinQty, int MaxQty)[] Items =
    {
        ("10-2041", "EPDM door seal profile 12x8 mm", "PROFILE", "m", 500, 5000),
        ("10-2177", "Silicone window gasket profile D-shape", "PROFILE", "m", 300, 3000),
        ("20-3310", "PE foam tape 19x3 mm, single-sided", "TAPE", "roll", 50, 400),
        ("20-3455", "PU foam tape 25x6 mm, acrylic adhesive", "TAPE", "roll", 40, 300),
        ("30-1108", "Die-cut EPDM gasket 120x80 mm", "GASKET", "pcs", 1000, 20000),
        ("30-1290", "Die-cut cellular rubber gasket, ring 65 mm", "GASKET", "pcs", 2000, 30000),
        ("40-0712", "Vapour barrier membrane 0.2 mm", "MEMBRANE", "m2", 200, 2000),
        ("50-0855", "Moulded NBR grommet 22 mm", "MOULDED", "pcs", 1000, 15000)
    };

    internal static readonly string[] Customers =
    {
        "Nordic Ventilation A/S", "Euro Window Systems GmbH", "Scandi Appliances AB", "Alpine Doors S.p.A.", "Baltic Bus Bodies", "Harbour Marine Ltd."
    };

    internal static readonly (string Number, string Name, string ItemNo, string ItemName, string Unit)[] Purchases =
    {
        ("S-1001", "Nordic Polymer Supply ApS", "R-100", "EPDM compound 70 Shore A", "kg"),
        ("S-1002", "Baltic Rubber Compounds", "R-210", "Silicone compound 60 Shore A", "kg"),
        ("S-1003", "Adhesive Coatings GmbH", "R-330", "Acrylic adhesive transfer film", "m2"),
        ("S-1004", "Vistula Foam sp. z o.o.", "R-410", "PE foam sheet 3 mm", "m2"),
        ("S-1005", "Po Valley Packaging S.r.l.", "R-520", "Cardboard box 400x300x200", "pcs"),
        ("S-1006", "Tianjin Elastomer Materials Co.", "R-610", "NBR compound 65 Shore A", "kg")
    };

    private readonly IClock _clock;

    public DemoOrderSource(IClock clock)
    {
        _clock = clock;
    }

    public string Name => "Demo";

    public bool IsConfigured(Site site) => true;

    public Task<IReadOnlyList<OrderRecord>> FetchAsync(Site site, CancellationToken cancellationToken)
    {
        // One production order per day and a purchase order every other day, from two weeks back
        // to ten days ahead. Each order depends only on its site and day, so it never changes
        // between syncs; only the status moves on as the days pass.
        var today = DateOnly.FromDateTime(_clock.UtcNow);
        var siteSeed = site.Code.Aggregate(17, (h, c) => unchecked(h * 31 + c));
        var prefix = site.Code.ToUpperInvariant();
        var list = new List<OrderRecord>();
        for (var offset = -14; offset <= 10; offset++)
        {
            var day = today.AddDays(offset);
            var random = new Random(unchecked(siteSeed * 397 + day.DayNumber));
            var item = Items[random.Next(Items.Length)];
            list.Add(new OrderRecord
            {
                Kind = OrderKind.Production,
                OrderNo = $"{prefix}-MO-{day.DayNumber % 100000:D5}",
                ItemNo = item.ItemNo,
                ItemName = item.Name,
                ProductTypeCode = item.Type,
                Quantity = Round(random.Next(item.MinQty, item.MaxQty), item.Unit),
                Unit = item.Unit,
                CustomerName = Customers[random.Next(Customers.Length)],
                PlannedStart = day,
                PlannedEnd = day.AddDays(2 + random.Next(4)),
                Status = day < today.AddDays(-5) ? "Finished" : day <= today ? "In progress" : "Released"
            });
            if (day.DayNumber % 2 != 0)
            {
                continue;
            }
            var p = Purchases[random.Next(Purchases.Length)];
            list.Add(new OrderRecord
            {
                Kind = OrderKind.Purchase,
                OrderNo = $"{prefix}-PU-{day.DayNumber % 100000:D5}",
                ItemNo = p.ItemNo,
                ItemName = p.ItemName,
                Quantity = Round(random.Next(100, 5000), p.Unit),
                Unit = p.Unit,
                SupplierNumber = p.Number,
                SupplierName = p.Name,
                PlannedStart = day.AddDays(-14),
                PlannedEnd = day,
                Status = day < today ? "Received" : "Ordered"
            });
        }
        return Task.FromResult<IReadOnlyList<OrderRecord>>(list);
    }

    private static decimal Round(int value, string unit) => unit == "pcs" ? value / 100 * 100 : value / 10 * 10;
}

/// <summary>
/// Orders:Provider = Sql. Each site reads its own SQL Server database, read only, with the queries
/// in Orders:Sources:&lt;key&gt; (the key is the site's order source key, or its code when that is
/// empty). The queries return columns by name, see docs/ORDER_SOURCE.md.
/// </summary>
public sealed class SqlOrderSource : IOrderSource
{
    private const int MaxRows = 50000;
    private readonly IConfiguration _configuration;

    public SqlOrderSource(IConfiguration configuration)
    {
        _configuration = configuration;
    }

    public string Name => "Sql";

    private IConfigurationSection Section(Site site) =>
        _configuration.GetSection("Orders:Sources:" + (string.IsNullOrWhiteSpace(site.OrderSourceKey) ? site.Code : site.OrderSourceKey.Trim()));

    public bool IsConfigured(Site site)
    {
        var s = Section(site);
        return !string.IsNullOrWhiteSpace(s["ConnectionString"])
            && (!string.IsNullOrWhiteSpace(s["ProductionQuery"]) || !string.IsNullOrWhiteSpace(s["PurchaseQuery"]));
    }

    public async Task<IReadOnlyList<OrderRecord>> FetchAsync(Site site, CancellationToken cancellationToken)
    {
        var s = Section(site);
        var timeout = int.TryParse(s["CommandTimeoutSeconds"], out var t) && t > 0 ? t : 60;
        var list = new List<OrderRecord>();
        await using var connection = new SqlConnection(s["ConnectionString"]);
        await connection.OpenAsync(cancellationToken);
        foreach (var (kind, query) in new[] { (OrderKind.Production, s["ProductionQuery"]), (OrderKind.Purchase, s["PurchaseQuery"]) })
        {
            if (string.IsNullOrWhiteSpace(query))
            {
                continue;
            }
            await using var command = new SqlCommand(query, connection) { CommandTimeout = timeout, CommandType = CommandType.Text };
            await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken);
            var columns = Enumerable.Range(0, reader.FieldCount).ToDictionary(reader.GetName, i => i, StringComparer.OrdinalIgnoreCase);
            if (!columns.ContainsKey("OrderNo"))
            {
                throw new InvalidOperationException($"The {kind.ToString().ToLowerInvariant()} query must return an OrderNo column.");
            }
            var rows = 0;
            while (await reader.ReadAsync(cancellationToken) && rows++ < MaxRows)
            {
                var values = new object[reader.FieldCount];
                reader.GetValues(values);
                list.Add(new OrderRecord
                {
                    Kind = kind,
                    OrderNo = Text(values, columns, "OrderNo") ?? "",
                    ItemNo = Text(values, columns, "ItemNo") ?? "",
                    ItemName = Text(values, columns, "ItemName") ?? "",
                    ProductTypeCode = Text(values, columns, "ProductTypeCode"),
                    Quantity = Number(values, columns, "Quantity"),
                    Unit = Text(values, columns, "Unit") ?? "pcs",
                    CustomerName = Text(values, columns, "CustomerName"),
                    SupplierNumber = Text(values, columns, "SupplierNumber"),
                    SupplierName = Text(values, columns, "SupplierName"),
                    PlannedStart = Date(values, columns, "PlannedStart"),
                    PlannedEnd = Date(values, columns, "PlannedEnd"),
                    Status = Text(values, columns, "Status")
                });
            }
        }
        return list;
    }

    private static object? Value(object[] values, Dictionary<string, int> columns, string name) =>
        columns.TryGetValue(name, out var i) && values[i] is not DBNull ? values[i] : null;

    private static string? Text(object[] values, Dictionary<string, int> columns, string name) =>
        Value(values, columns, name) is { } v ? Convert.ToString(v, CultureInfo.InvariantCulture)?.Trim() : null;

    private static decimal Number(object[] values, Dictionary<string, int> columns, string name) =>
        Value(values, columns, name) is { } v ? Convert.ToDecimal(v, CultureInfo.InvariantCulture) : 0m;

    private static DateOnly? Date(object[] values, Dictionary<string, int> columns, string name) => Value(values, columns, name) switch
    {
        DateTime d => DateOnly.FromDateTime(d),
        DateTimeOffset o => DateOnly.FromDateTime(o.DateTime),
        DateOnly d => d,
        string text when DateOnly.TryParse(text, CultureInfo.InvariantCulture, out var d) => d,
        _ => null
    };
}
