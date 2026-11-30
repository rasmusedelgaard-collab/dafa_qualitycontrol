using Dafa.Quality.Core.Abstractions;
using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Orders;
using Dafa.Quality.Infrastructure.Providers;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Infrastructure.Seed;

public sealed partial class DatabaseInitializer
{
    public static readonly Guid TypeIncoming = new("1b000000-0000-4000-8000-000000000001");
    public static readonly Guid TypeInLine = new("1b000000-0000-4000-8000-000000000002");
    public static readonly Guid TypeFinal = new("1b000000-0000-4000-8000-000000000003");
    public static readonly Guid TypeOutgoing = new("1b000000-0000-4000-8000-000000000004");

    partial void SeedDomainReferencePartial(List<Func<CancellationToken, Task>> steps)
    {
        steps.Add(SeedInspectionTypesAsync);
        steps.Add(SeedProductTypesAsync);
        steps.Add(SeedDefectCatalogueAsync);
    }

    partial void SeedDomainDemoPartial(List<Func<CancellationToken, Task>> steps)
    {
        steps.Add(SeedSuppliersAsync);
        steps.Add(SeedDemoItemsAsync);
        steps.Add(SeedDemoOrdersAsync);
        steps.Add(SeedDemoSpecificationsAsync);
        steps.Add(SeedDemoTemplatesAsync);
        steps.Add(SeedDemoHistoryAsync);
        steps.Add(SeedDemoCapasAsync);
        steps.Add(SeedDemoFlowAsync);
        steps.Add(SeedDemoDocumentsAsync);
        steps.Add(SeedDemoSupplierUsersAsync);
        steps.Add(SeedDemoCustomersAsync);
        steps.Add(SeedDemoRecordsAsync);
    }

    /// <summary>
    /// Demo orders right away, so the app is usable before the first sync job runs (and in tests,
    /// where jobs are off). Only with the Demo order source.
    /// </summary>
    private async Task SeedDemoOrdersAsync(CancellationToken cancellationToken)
    {
        var provider = (_configuration["Orders:Provider"] ?? "Demo").Trim();
        if (!string.Equals(provider, "Demo", StringComparison.OrdinalIgnoreCase) || await _db.Orders.AnyAsync(cancellationToken))
        {
            return;
        }
        var clock = new SystemClock();
        await new OrderSyncService(_db, new DemoOrderSource(clock), clock).SyncAsync(cancellationToken);
    }

    /// <summary>The item master of the demo orders (Release 4), as if typed in by hand.</summary>
    private async Task SeedDemoItemsAsync(CancellationToken cancellationToken)
    {
        if (await _db.Items.AnyAsync(cancellationToken))
        {
            return;
        }
        foreach (var item in DemoOrderSource.Items)
        {
            _db.Items.Add(new Item { Id = Guid.NewGuid(), Number = item.ItemNo, Name = item.Name, ProductTypeCode = item.Type, Unit = item.Unit });
        }
        foreach (var purchase in DemoOrderSource.Purchases)
        {
            _db.Items.Add(new Item { Id = Guid.NewGuid(), Number = purchase.ItemNo, Name = purchase.ItemName, Unit = purchase.Unit });
        }
        await _db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedInspectionTypesAsync(CancellationToken cancellationToken)
    {
        if (await _db.InspectionTypes.AnyAsync(cancellationToken))
        {
            return;
        }
        _db.InspectionTypes.AddRange(
            new InspectionType { Id = TypeIncoming, Code = "Incoming", Name = "Incoming goods", NameDa = "Varemodtagelse", NamePl = "Kontrola dostaw", NameIt = "Controllo in accettazione", IsSystem = true, RequiresApproval = true, OrderKind = OrderKind.Purchase, SortOrder = 1 },
            new InspectionType { Id = TypeInLine, Code = "InLine", Name = "In-line", NameDa = "Proceskontrol", NamePl = "Kontrola międzyoperacyjna", NameIt = "Controllo in linea", IsSystem = true, RequiresApproval = false, OrderKind = OrderKind.Production, SortOrder = 2 },
            new InspectionType { Id = TypeFinal, Code = "Final", Name = "Final inspection", NameDa = "Slutkontrol", NamePl = "Kontrola końcowa", NameIt = "Controllo finale", IsSystem = true, RequiresApproval = true, OrderKind = OrderKind.Production, SortOrder = 3 },
            new InspectionType { Id = TypeOutgoing, Code = "Outgoing", Name = "Outgoing delivery", NameDa = "Udlevering", NamePl = "Kontrola wysyłki", NameIt = "Controllo spedizione", IsSystem = true, RequiresApproval = true, OrderKind = OrderKind.Production, SortOrder = 4 });
        await _db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedProductTypesAsync(CancellationToken cancellationToken)
    {
        if (await _db.ProductTypes.AnyAsync(cancellationToken))
        {
            return;
        }
        var types = new (string Code, string En, string Da, string Pl, string It)[]
        {
            ("PROFILE", "Extruded profiles", "Ekstruderede profiler", "Profile ekstrudowane", "Profili estrusi"),
            ("TAPE", "Foam tapes", "Skumtape", "Taśmy piankowe", "Nastri in schiuma"),
            ("GASKET", "Die-cut gaskets", "Stansede pakninger", "Uszczelki wykrawane", "Guarnizioni fustellate"),
            ("MEMBRANE", "Membranes", "Membraner", "Membrany", "Membrane"),
            ("MOULDED", "Moulded parts", "Støbte emner", "Części formowane", "Parti stampate")
        };
        var order = 1;
        foreach (var t in types)
        {
            _db.ProductTypes.Add(new ProductType { Id = Guid.NewGuid(), Code = t.Code, Name = t.En, NameDa = t.Da, NamePl = t.Pl, NameIt = t.It, SortOrder = order++ });
        }
        await _db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Release 4 (P05): demo specifications, so the spec-bound measurements of the demo checklist have limits.</summary>
    private async Task SeedDemoSpecificationsAsync(CancellationToken cancellationToken)
    {
        if (await _db.ProductTypes.AnyAsync(p => p.SpecificationsJson != null, cancellationToken))
        {
            return;
        }
        var specs = new Dictionary<string, Core.MasterData.SpecCharacteristicDto[]>
        {
            ["PROFILE"] = new[]
            {
                new Core.MasterData.SpecCharacteristicDto { Key = "WIDTH", Name = "Profile width", Nominal = 12, Lower = 11.7m, Upper = 12.3m, Unit = "mm", DrawingRef = "DWG-P-1042 rev C" },
                new Core.MasterData.SpecCharacteristicDto { Key = "HEIGHT", Name = "Profile height", Nominal = 8, Lower = 7.8m, Upper = 8.2m, Unit = "mm", DrawingRef = "DWG-P-1042 rev C" },
                new Core.MasterData.SpecCharacteristicDto { Key = "WALL", Name = "Wall thickness", Nominal = 2, Lower = 1.85m, Upper = 2.15m, Unit = "mm", CriticalToQuality = true, DrawingRef = "DWG-P-1042 rev C" }
            },
            ["TAPE"] = new[]
            {
                new Core.MasterData.SpecCharacteristicDto { Key = "WIDTH", Name = "Tape width", Nominal = 19, Lower = 18.5m, Upper = 19.5m, Unit = "mm" },
                new Core.MasterData.SpecCharacteristicDto { Key = "WALL", Name = "Tape thickness", Nominal = 3, Lower = 2.8m, Upper = 3.2m, Unit = "mm", CriticalToQuality = true }
            }
        };
        var json = new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web);
        var codes = specs.Keys.ToList();
        foreach (var type in await _db.ProductTypes.Where(p => codes.Contains(p.Code)).ToListAsync(cancellationToken))
        {
            type.SpecificationsJson = System.Text.Json.JsonSerializer.Serialize(specs[type.Code], json);
            type.SpecRevision = 1;
            type.SpecUpdatedAt = DateTime.UtcNow;
        }
        await _db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedDefectCatalogueAsync(CancellationToken cancellationToken)
    {
        if (await _db.DefectCategories.AnyAsync(cancellationToken))
        {
            return;
        }
        var catalogue = new (string En, string Da, string Pl, string It, (string Code, string En, string Da, string Pl, string It, Severity Sev)[] Types)[]
        {
            ("Dimensions", "Dimensioner", "Wymiary", "Dimensioni", new[]
            {
                ("DIM-01", "Out of tolerance", "Uden for tolerance", "Poza tolerancją", "Fuori tolleranza", Severity.Major),
                ("DIM-02", "Wrong length", "Forkert længde", "Niewłaściwa długość", "Lunghezza errata", Severity.Major),
                ("DIM-03", "Wrong profile shape", "Forkert profilform", "Niewłaściwy kształt profilu", "Forma del profilo errata", Severity.Critical)
            }),
            ("Surface and appearance", "Overflade og udseende", "Powierzchnia i wygląd", "Superficie e aspetto", new[]
            {
                ("SUR-01", "Scratches or marks", "Ridser eller mærker", "Rysy lub ślady", "Graffi o segni", Severity.Minor),
                ("SUR-02", "Bubbles or porosity", "Bobler eller porøsitet", "Pęcherze lub porowatość", "Bolle o porosità", Severity.Major),
                ("SUR-03", "Contamination", "Forurening", "Zanieczyszczenie", "Contaminazione", Severity.Major),
                ("SUR-04", "Wrong colour", "Forkert farve", "Niewłaściwy kolor", "Colore errato", Severity.Minor)
            }),
            ("Material and function", "Materiale og funktion", "Materiał i funkcja", "Materiale e funzione", new[]
            {
                ("MAT-01", "Wrong material", "Forkert materiale", "Niewłaściwy materiał", "Materiale errato", Severity.Critical),
                ("MAT-02", "Poor adhesion", "Dårlig vedhæftning", "Słaba przyczepność", "Scarsa adesione", Severity.Major),
                ("MAT-03", "Hardness out of specification", "Hårdhed uden for specifikation", "Twardość poza specyfikacją", "Durezza fuori specifica", Severity.Major)
            }),
            ("Packaging and labelling", "Emballage og mærkning", "Pakowanie i etykietowanie", "Imballaggio ed etichettatura", new[]
            {
                ("PAC-01", "Damaged packaging", "Beskadiget emballage", "Uszkodzone opakowanie", "Imballaggio danneggiato", Severity.Minor),
                ("PAC-02", "Wrong or missing label", "Forkert eller manglende etiket", "Błędna lub brak etykiety", "Etichetta errata o mancante", Severity.Major),
                ("PAC-03", "Wrong quantity", "Forkert antal", "Niewłaściwa ilość", "Quantità errata", Severity.Major)
            })
        };
        var categoryOrder = 1;
        foreach (var category in catalogue)
        {
            var categoryId = Guid.NewGuid();
            _db.DefectCategories.Add(new DefectCategory { Id = categoryId, Name = category.En, NameDa = category.Da, NamePl = category.Pl, NameIt = category.It, SortOrder = categoryOrder++ });
            var typeOrder = 1;
            foreach (var t in category.Types)
            {
                _db.DefectTypes.Add(new DefectType
                {
                    Id = Guid.NewGuid(),
                    CategoryId = categoryId,
                    Code = t.Code,
                    Name = t.En,
                    NameDa = t.Da,
                    NamePl = t.Pl,
                    NameIt = t.It,
                    DefaultSeverity = t.Sev,
                    SortOrder = typeOrder++
                });
            }
        }
        await _db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedSuppliersAsync(CancellationToken cancellationToken)
    {
        if (await _db.Suppliers.AnyAsync(cancellationToken))
        {
            return;
        }
        var responsible = await _db.Users.Where(u => u.Email == "mette.holm@example.com").Select(u => (Guid?)u.Id).FirstOrDefaultAsync(cancellationToken);
        var suppliers = new (string Number, string Name, string Country)[]
        {
            ("S-1001", "Nordic Polymer Supply ApS", "Denmark"),
            ("S-1002", "Baltic Rubber Compounds", "Lithuania"),
            ("S-1003", "Adhesive Coatings GmbH", "Germany"),
            ("S-1004", "Vistula Foam sp. z o.o.", "Poland"),
            ("S-1005", "Po Valley Packaging S.r.l.", "Italy"),
            ("S-1006", "Tianjin Elastomer Materials Co.", "China")
        };
        foreach (var s in suppliers)
        {
            _db.Suppliers.Add(new Supplier
            {
                Id = Guid.NewGuid(),
                Number = s.Number,
                Name = s.Name,
                Country = s.Country,
                Email = "quality@" + s.Number.ToLowerInvariant() + ".example.com",
                ResponsibleUserId = responsible
            });
        }
        await _db.SaveChangesAsync(cancellationToken);
    }
}
