using Dafa.Quality.Core.Domain;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Templates;
using Microsoft.EntityFrameworkCore;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>Demo checklists (published) so inspections can be tried on the test site.</summary>
public sealed partial class DatabaseInitializer
{
    private static TextDto T(string en, string da, string pl, string it) => new() { En = en, Da = da, Pl = pl, It = it };

    private static TemplateItem PassFail(string id, TextDto text, string severity = "Major", bool photo = true) =>
        new() { Id = id, Type = ItemTypes.PassFail, Text = text, Severity = severity, PhotoOnFail = photo };

    private async Task SeedDemoTemplatesAsync(CancellationToken cancellationToken)
    {
        if (await _db.Templates.AnyAsync(cancellationToken))
        {
            return;
        }
        var profile = await _db.ProductTypes.Where(p => p.Code == "PROFILE").Select(p => p.Id).FirstOrDefaultAsync(cancellationToken);
        var admin = await _db.Users.Where(u => u.Email == "sara.dahl@example.com").Select(u => (Guid?)u.Id).FirstOrDefaultAsync(cancellationToken);
        var now = DateTime.UtcNow;

        var incoming = new TemplateContent
        {
            Sections =
            {
                new TemplateSection
                {
                    Id = "docs", Title = T("Documents and labels", "Dokumenter og etiketter", "Dokumenty i etykiety", "Documenti ed etichette"),
                    Items =
                    {
                        PassFail("coa", T("Certificate of analysis received and matches the order", "Analysecertifikat modtaget og svarer til ordren", "Otrzymano świadectwo analizy zgodne z zamówieniem", "Certificato di analisi ricevuto e conforme all'ordine"), "Major", false),
                        PassFail("label", T("Labels show item number, batch and date", "Etiketter viser varenummer, batch og dato", "Etykiety zawierają numer, partię i datę", "Le etichette riportano codice, lotto e data"), "Minor")
                    }
                },
                new TemplateSection
                {
                    Id = "goods", Title = T("Goods", "Varer", "Towar", "Merce"),
                    Items =
                    {
                        PassFail("packaging", T("Packaging undamaged and dry", "Emballage ubeskadiget og tør", "Opakowanie nieuszkodzone i suche", "Imballo integro e asciutto")),
                        new TemplateItem { Id = "hardness", Type = ItemTypes.Measurement, Text = T("Hardness", "Hårdhed", "Twardość", "Durezza"), Nominal = 70, Min = 65, Max = 75, Unit = "Shore A", Severity = "Major" },
                        new TemplateItem { Id = "qty", Type = ItemTypes.Number, Text = T("Quantity received", "Modtaget antal", "Ilość przyjęta", "Quantità ricevuta"), Severity = "Minor", Required = false }
                    }
                }
            }
        };
        var final = new TemplateContent
        {
            Sections =
            {
                new TemplateSection
                {
                    Id = "dims", Title = T("Dimensions", "Dimensioner", "Wymiary", "Dimensioni"),
                    Items =
                    {
                        new TemplateItem { Id = "width", Type = ItemTypes.Measurement, Text = T("Width", "Bredde", "Szerokość", "Larghezza"), Nominal = 12, Min = 11.7m, Max = 12.3m, Unit = "mm", Severity = "Major", PhotoOnFail = true },
                        new TemplateItem { Id = "height", Type = ItemTypes.Measurement, Text = T("Height", "Højde", "Wysokość", "Altezza"), Nominal = 8, Min = 7.8m, Max = 8.2m, Unit = "mm", Severity = "Major", PhotoOnFail = true },
                        PassFail("shape", T("Profile shape matches the drawing", "Profilform svarer til tegningen", "Kształt profilu zgodny z rysunkiem", "Forma del profilo conforme al disegno"), "Critical")
                    }
                },
                new TemplateSection
                {
                    Id = "surface", Title = T("Surface and packing", "Overflade og pakning", "Powierzchnia i pakowanie", "Superficie e imballo"),
                    Items =
                    {
                        new TemplateItem
                        {
                            Id = "surface", Type = ItemTypes.SingleChoice, Text = T("Surface", "Overflade", "Powierzchnia", "Superficie"), Severity = "Minor", PhotoOnFail = true,
                            Choices =
                            {
                                new TemplateChoice { Id = "ok", Text = T("Smooth, no marks", "Glat, ingen mærker", "Gładka, bez śladów", "Liscia, senza segni") },
                                new TemplateChoice { Id = "minor", Text = T("Small marks within limit sample", "Små mærker inden for grænseprøve", "Drobne ślady w granicach wzorca", "Piccoli segni entro il campione limite") },
                                new TemplateChoice { Id = "nok", Text = T("Scratches, bubbles or contamination", "Ridser, bobler eller urenheder", "Rysy, pęcherze lub zanieczyszczenia", "Graffi, bolle o contaminazione"), IsFail = true }
                            }
                        },
                        PassFail("pack", T("Packed and labelled as specified", "Pakket og mærket som specificeret", "Zapakowane i oznaczone zgodnie ze specyfikacją", "Imballato ed etichettato come specificato"), "Minor"),
                        new TemplateItem { Id = "photo", Type = ItemTypes.Info, Text = T("Photo of the packed goods", "Foto af de pakkede varer", "Zdjęcie zapakowanego towaru", "Foto della merce imballata"), Severity = "Minor", Required = false, Points = 0 },
                        new TemplateItem { Id = "sign", Type = ItemTypes.Signature, Text = T("Inspector signature", "Inspektørens underskrift", "Podpis kontrolera", "Firma del controllore"), Severity = "Minor" }
                    }
                }
            }
        };
        var inLine = new TemplateContent
        {
            Sections =
            {
                new TemplateSection
                {
                    Id = "check", Title = T("Line check", "Linjekontrol", "Kontrola linii", "Controllo linea"),
                    Items =
                    {
                        PassFail("setup", T("Machine set-up sheet followed", "Opstillingsark fulgt", "Przestrzegano karty ustawień", "Scheda di attrezzaggio rispettata"), "Major", false),
                        new TemplateItem { Id = "temp", Type = ItemTypes.Measurement, Text = T("Vulcanisation temperature", "Vulkaniseringstemperatur", "Temperatura wulkanizacji", "Temperatura di vulcanizzazione"), Nominal = 200, Min = 190, Max = 210, Unit = "°C", Severity = "Major" },
                        new TemplateItem { Id = "note", Type = ItemTypes.Text, Text = T("Remarks", "Bemærkninger", "Uwagi", "Note"), Severity = "Minor", Required = false }
                    }
                }
            }
        };

        var outgoing = OutgoingShowcase();

        ChecklistTemplate Make(string name, Guid typeId, Guid? productTypeId, SamplingMethod method, TemplateContent content, int? fixedN = null) => new()
        {
            Id = Guid.NewGuid(),
            FamilyId = Guid.NewGuid(),
            Version = 1,
            Status = TemplateStatus.Published,
            Name = name,
            InspectionTypeIds = TemplateService.Join(new[] { typeId }),
            ProductTypeIds = productTypeId is Guid p && p != Guid.Empty ? TemplateService.Join(new[] { p }) : "|",
            Sampling = method,
            FixedSampleSize = fixedN,
            AqlLevel = "II",
            AqlCritical = method == SamplingMethod.Aql ? 0.065m : null,
            AqlMajor = method == SamplingMethod.Aql ? 2.5m : null,
            AqlMinor = method == SamplingMethod.Aql ? 4.0m : null,
            ContentJson = content.ToJson(),
            CreatedAt = now,
            CreatedById = admin,
            PublishedAt = now,
            PublishedById = admin
        };

        _db.Templates.AddRange(
            Make("Incoming goods – raw materials", TypeIncoming, null, SamplingMethod.Aql, incoming),
            Make("Final inspection – extruded profiles", TypeFinal, profile, SamplingMethod.Aql, final),
            Make("Final inspection – general", TypeFinal, null, SamplingMethod.Aql, final),
            Make("In-line check", TypeInLine, null, SamplingMethod.Fixed, inLine, 5),
            Make("Outgoing delivery – visual and packing audit", TypeOutgoing, null, SamplingMethod.Fixed, outgoing, 5));
        await _db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>
    /// Release 4 (C2, P05, P10, P13): a checklist that shows the newer answer types, a conditional
    /// follow-up, a skipped section, a measurement bound to the product type's specification and a
    /// weighted score (same as the web app's demo seed).
    /// </summary>
    internal static TemplateContent OutgoingShowcase()
    {
        TemplateChoice Choice(string id, TextDto text, bool fail = false) => new() { Id = id, Text = text, IsFail = fail };
        return new TemplateContent
        {
            Scoring = new TemplateScoring { Rule = ResultRules.Both, PassPercent = 80 },
            Sections =
            {
                new TemplateSection
                {
                    Id = "delivery", Title = T("Delivery", "Levering", "Dostawa", "Consegna"), Weight = 1,
                    Items =
                    {
                        new TemplateItem
                        {
                            Id = "complete", Type = ItemTypes.YesNo, Severity = "Major",
                            Text = T("Is the delivery complete according to the packing list?", "Er leveringen komplet i henhold til pakkelisten?", "Czy dostawa jest kompletna zgodnie z listą pakowania?", "La consegna è completa secondo la packing list?"),
                            Choices = { Choice("yes", T("Yes", "Ja", "Tak", "Sì")), Choice("no", T("No", "Nej", "Nie", "No"), true) },
                            Rules = { new ItemRule { Id = "r-missing", When = RuleConditions.Choice, ChoiceIds = { "no" }, ShowItemIds = { "missing" }, RequirePhoto = true, NotifyRoles = { "QcManager" } } }
                        },
                        new TemplateItem
                        {
                            Id = "missing", Type = ItemTypes.Text, Severity = "Minor", Points = 0,
                            Text = T("Which items or quantities are missing?", "Hvilke varer eller mængder mangler?", "Jakich pozycji lub ilości brakuje?", "Quali articoli o quantità mancano?")
                        },
                        new TemplateItem { Id = "pallets", Type = ItemTypes.Counter, Severity = "Minor", Min = 1, Max = 40, Unit = "pal.", Text = T("Number of pallets", "Antal paller", "Liczba palet", "Numero di pallet") },
                        new TemplateItem { Id = "proddate", Type = ItemTypes.Date, Severity = "Minor", Points = 0, Text = T("Production date on the label", "Produktionsdato på etiketten", "Data produkcji na etykiecie", "Data di produzione sull'etichetta") },
                        new TemplateItem
                        {
                            Id = "pickup", Type = ItemTypes.YesNo, Severity = "Minor", Points = 0,
                            Text = T("Does the customer collect the goods themselves?", "Henter kunden selv varerne?", "Czy klient odbiera towar sam?", "Il cliente ritira la merce da sé?"),
                            Choices = { Choice("yes", T("Yes", "Ja", "Tak", "Sì")), Choice("no", T("No", "Nej", "Nie", "No")) },
                            Rules = { new ItemRule { Id = "r-pickup", When = RuleConditions.Choice, ChoiceIds = { "yes" }, SkipSectionIds = { "transport" } } }
                        }
                    }
                },
                new TemplateSection
                {
                    Id = "appearance", Title = T("Appearance", "Udseende", "Wygląd", "Aspetto"), Weight = 2,
                    Items =
                    {
                        new TemplateItem
                        {
                            Id = "overall", Type = ItemTypes.Rating, Severity = "Major", ScaleMin = 1, ScaleMax = 5, PassThreshold = 3,
                            Text = T("Overall appearance", "Samlet udseende", "Ogólny wygląd", "Aspetto generale"),
                            Rules = { new ItemRule { Id = "r-overall", When = RuleConditions.Below, Value = 3, ShowItemIds = { "seen" }, RequireComment = true } }
                        },
                        new TemplateItem
                        {
                            Id = "seen", Type = ItemTypes.MultiChoice, Severity = "Minor", Points = 0,
                            Text = T("What did you see?", "Hvad så du?", "Co zauważono?", "Cosa hai notato?"),
                            Choices =
                            {
                                Choice("scratch", T("Scratches", "Ridser", "Rysy", "Graffi")),
                                Choice("dent", T("Dents or deformation", "Buler eller deformation", "Wgniecenia lub odkształcenia", "Ammaccature o deformazioni")),
                                Choice("dirt", T("Dirt or dust", "Snavs eller støv", "Brud lub kurz", "Sporco o polvere")),
                                Choice("colour", T("Colour deviation", "Farveafvigelse", "Odchylenie koloru", "Differenza di colore"))
                            }
                        },
                        new TemplateItem
                        {
                            Id = "clean", Type = ItemTypes.Slider, Severity = "Minor", ScaleMin = 0, ScaleMax = 10, Step = 1, PassThreshold = 6,
                            Text = T("Cleanliness of the goods", "Varernes renhed", "Czystość towaru", "Pulizia della merce"),
                            LowLabel = T("Dirty", "Snavset", "Brudny", "Sporco"), HighLabel = T("Clean", "Ren", "Czysty", "Pulito")
                        },
                        new TemplateItem
                        {
                            Id = "labels", Type = ItemTypes.Scale, Severity = "Minor", ScaleMin = 1, ScaleMax = 10, PassThreshold = 6,
                            Text = T("Print quality of the labels", "Etiketternes printkvalitet", "Jakość nadruku etykiet", "Qualità di stampa delle etichette"),
                            LowLabel = T("Unreadable", "Ulæselig", "Nieczytelna", "Illeggibile"), HighLabel = T("Perfect", "Perfekt", "Doskonała", "Perfetta")
                        }
                    }
                },
                new TemplateSection
                {
                    Id = "dims", Title = T("Dimensions", "Dimensioner", "Wymiary", "Dimensioni"), Weight = 2,
                    Items =
                    {
                        new TemplateItem { Id = "width", Type = ItemTypes.Measurement, SpecKey = "WIDTH", Severity = "Major", PhotoOnFail = true, Nominal = 12, Min = 11.7m, Max = 12.3m, Unit = "mm", Text = T("Width", "Bredde", "Szerokość", "Larghezza") },
                        new TemplateItem { Id = "wall", Type = ItemTypes.Measurement, SpecKey = "WALL", Severity = "Major", PhotoOnFail = true, Nominal = 2, Min = 1.8m, Max = 2.2m, Unit = "mm", Text = T("Wall thickness", "Godstykkelse", "Grubość ścianki", "Spessore della parete") }
                    }
                },
                new TemplateSection
                {
                    Id = "transport", Title = T("Transport", "Transport", "Transport", "Trasporto"), Weight = 1,
                    Items =
                    {
                        PassFail("truck", T("Truck clean, dry and without odour", "Lastbil ren, tør og uden lugt", "Ciężarówka czysta, sucha i bez zapachu", "Camion pulito, asciutto e senza odori"), "Major", false),
                        new TemplateItem { Id = "loadtime", Type = ItemTypes.Time, Severity = "Minor", Required = false, Points = 0, Text = T("Loading started at", "Læsning startede kl.", "Załadunek rozpoczęto o", "Carico iniziato alle") }
                    }
                },
                new TemplateSection
                {
                    Id = "docs", Title = T("Documentation", "Dokumentation", "Dokumentacja", "Documentazione"), Weight = 0,
                    Items =
                    {
                        new TemplateItem
                        {
                            Id = "overview", Type = ItemTypes.Info, Severity = "Minor", Required = false, PhotoRequired = true, Points = 0,
                            Text = T("Overview photo of the loaded goods", "Oversigtsfoto af de læssede varer", "Zdjęcie poglądowe załadowanego towaru", "Foto d'insieme della merce caricata"),
                            Help = T("Take it from the back of the truck when loading is finished.", "Tag det fra lastbilens bagende, når læsningen er færdig.", "Zrób je od tyłu ciężarówki po zakończeniu załadunku.", "Scattala dal retro del camion a carico finito.")
                        }
                    }
                }
            }
        };
    }
}
