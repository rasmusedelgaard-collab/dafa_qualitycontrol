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
                        new TemplateItem { Id = "photo", Type = ItemTypes.Photo, Text = T("Photo of the packed goods", "Foto af de pakkede varer", "Zdjęcie zapakowanego towaru", "Foto della merce imballata"), Severity = "Minor", Required = false },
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
            Make("In-line check", TypeInLine, null, SamplingMethod.Fixed, inLine, 5));
        await _db.SaveChangesAsync(cancellationToken);
    }
}
