using System.Globalization;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Reports;
using Microsoft.Extensions.Logging;
using MigraDoc.DocumentObjectModel;
using MigraDoc.DocumentObjectModel.Tables;
using MigraDoc.Rendering;

namespace Dafa.Quality.Infrastructure.Reports;

/// <summary>
/// Release 4 (P07): the CAPA report as an A4 PDF (facts, problem, root cause, actions and, when the
/// CAPA is worked as an 8D report, the eight disciplines with owner, due date, status and text).
/// Same look as the inspection report (Liberation Sans, navy headings, company logo).
/// </summary>
public sealed class MigraDocCapaReportRenderer : ICapaReportRenderer
{
    private const double ContentWidthCm = 17.8;

    private static readonly Color Navy = Color.FromRgb(0x00, 0x45, 0x6C);
    private static readonly Color HeadShade = Color.FromRgb(0xE6, 0xEE, 0xF3);
    private static readonly Color Line = Color.FromRgb(0xB8, 0xC4, 0xCC);
    private static readonly Color Muted = Color.FromRgb(0x5B, 0x67, 0x70);
    private static readonly Color Green = Color.FromRgb(0x1E, 0x7B, 0x34);
    private static readonly Color Amber = Color.FromRgb(0xA8, 0x5F, 0x00);
    private static readonly Color Red = Color.FromRgb(0xB4, 0x23, 0x18);

    private readonly ILogger<MigraDocCapaReportRenderer> _logger;

    public MigraDocCapaReportRenderer(ILogger<MigraDocCapaReportRenderer> logger)
    {
        _logger = logger;
        LiberationFontResolver.Install();
    }

    public byte[] Render(CapaReportModel model)
    {
        LiberationFontResolver.Install();
        try
        {
            return RenderDocument(model, includeLogo: true);
        }
        catch (Exception ex) when (model.Logo is not null)
        {
            _logger.LogWarning(ex, "CAPA report {Number}: rendering with the logo failed; rendering without it.", model.Capa.Number);
            return RenderDocument(model, includeLogo: false);
        }
    }

    private static byte[] RenderDocument(CapaReportModel model, bool includeLogo)
    {
        var document = new Builder(model, includeLogo).Build();
        var renderer = new PdfDocumentRenderer { Document = document };
        renderer.RenderDocument();
        using var output = new MemoryStream();
        renderer.PdfDocument.Save(output, false);
        return output.ToArray();
    }

    private sealed class Builder
    {
        private readonly CapaReportModel _model;
        private readonly CapaDto _c;
        private readonly string _lang;
        private readonly TimeZoneInfo _zone;
        private readonly bool _logo;
        private Section _section = null!;

        public Builder(CapaReportModel model, bool logo)
        {
            _model = model;
            _c = model.Capa;
            _lang = ReportTexts.Normalize(model.Language) ?? "en";
            _zone = FindZone(model.TimeZoneId);
            _logo = logo;
        }

        private string T(string key) => CapaReportTexts.Get(_lang, key);

        private string F(string key, params object?[] args) => CapaReportTexts.Format(_lang, key, args);

        private static TimeZoneInfo FindZone(string id)
        {
            try
            {
                return TimeZoneInfo.FindSystemTimeZoneById(id);
            }
            catch (Exception)
            {
                return TimeZoneInfo.Utc;
            }
        }

        private string Time(DateTime? utc)
        {
            if (utc is not DateTime value)
            {
                return "";
            }
            var local = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(value, DateTimeKind.Utc), _zone);
            return local.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
        }

        private static string Day(DateOnly? date) => date?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "";

        public Document Build()
        {
            var document = new Document();
            document.Info.Title = T(_c.EightD ? "title8d" : "title") + " " + _c.Number;
            document.Info.Author = "DAFA Quality";
            var normal = document.Styles[StyleNames.Normal]!;
            normal.Font.Name = LiberationFontResolver.FamilyName;
            normal.Font.Size = 9;

            _section = document.AddSection();
            var setup = _section.PageSetup;
            setup.PageFormat = PageFormat.A4;
            setup.TopMargin = Unit.FromCentimeter(1.6);
            setup.BottomMargin = Unit.FromCentimeter(1.8);
            setup.LeftMargin = Unit.FromCentimeter(1.6);
            setup.RightMargin = Unit.FromCentimeter(1.6);
            setup.HeaderDistance = Unit.FromCentimeter(0.7);
            setup.FooterDistance = Unit.FromCentimeter(0.8);

            AddHeaderAndFooter();
            AddTitle();
            AddFacts();
            AddText(T("problem"), _c.Problem);
            AddText(T("rootCause"), _c.RootCause);
            if (_c.EightD)
            {
                AddEightD();
            }
            AddActions();
            if (!string.IsNullOrWhiteSpace(_c.SupplierResponse))
            {
                AddText(T("supplierResponse"), _c.SupplierResponse);
            }
            if (!string.IsNullOrWhiteSpace(_c.ClosureComment))
            {
                AddText(T("verification"), _c.ClosureComment);
            }
            return document;
        }

        private void AddHeaderAndFooter()
        {
            var header = _section.Headers.Primary.AddParagraph("DAFA Quality · " + _c.Number);
            header.Format.Alignment = ParagraphAlignment.Right;
            header.Format.Font.Size = 7.5;
            header.Format.Font.Color = Muted;

            var company = string.Join(" · ", new[]
            {
                _model.LegalEntity,
                string.IsNullOrWhiteSpace(_model.RegistrationNumber) ? "" : F("regNo", _model.RegistrationNumber)
            }.Where(x => !string.IsNullOrWhiteSpace(x)));
            if (company.Length > 0)
            {
                var line = _section.Footers.Primary.AddParagraph(company);
                line.Format.Font.Size = 7.5;
                line.Format.Font.Color = Muted;
            }
            var footer = _section.Footers.Primary.AddParagraph();
            footer.Format.Font.Size = 7.5;
            footer.Format.Font.Color = Muted;
            footer.Format.AddTabStop(Unit.FromCentimeter(ContentWidthCm), TabAlignment.Right);
            footer.AddText(F("generated", Time(_model.GeneratedAt)) + " · " + _zone.Id);
            footer.AddTab();
            footer.AddText(T("page") + " ");
            footer.AddPageField();
            footer.AddText(" " + T("of") + " ");
            footer.AddNumPagesField();
        }

        private void AddTitle()
        {
            var table = _section.AddTable();
            table.Borders.Visible = false;
            table.AddColumn(Unit.FromCentimeter(11.8));
            table.AddColumn(Unit.FromCentimeter(6.0));
            var row = table.AddRow();
            var left = row.Cells[0];
            var size = _logo && _model.Logo is { } logo ? MigraDocInspectionReportRenderer.Probe(logo) : null;
            if (size is { } s && _model.Logo is { } bytes)
            {
                var p = left.AddParagraph();
                p.Format.SpaceAfter = Unit.FromPoint(4);
                var image = p.AddImage("base64:" + Convert.ToBase64String(bytes));
                var aspect = (double)s.Height / s.Width;
                var width = 5.0;
                var height = width * aspect;
                if (height > 1.3)
                {
                    height = 1.3;
                    width = height / aspect;
                }
                image.LockAspectRatio = false;
                image.Width = Unit.FromCentimeter(width);
                image.Height = Unit.FromCentimeter(height);
            }
            else
            {
                var brand = left.AddParagraph("DAFA Quality");
                brand.Format.Font.Bold = true;
                brand.Format.Font.Color = Navy;
            }
            var title = left.AddParagraph(T(_c.EightD ? "title8d" : "title"));
            title.Format.Font.Size = 18;
            title.Format.Font.Bold = true;
            title.Format.Font.Color = Navy;
            left.AddParagraph(_c.Number + " · " + _c.Title).Format.Font.Size = 11;

            var right = row.Cells[1];
            right.VerticalAlignment = VerticalAlignment.Center;
            var label = right.AddParagraph(T("status"));
            label.Format.Alignment = ParagraphAlignment.Right;
            label.Format.Font.Color = Muted;
            var status = right.AddParagraph(T("status." + _c.Status));
            status.Format.Alignment = ParagraphAlignment.Right;
            status.Format.Font.Size = 15;
            status.Format.Font.Bold = true;
            status.Format.Font.Color = _c.Status == "Closed" ? Green : _c.Overdue ? Red : Amber;

            var rule = _section.AddParagraph();
            rule.Format.SpaceBefore = Unit.FromPoint(4);
            rule.Format.SpaceAfter = Unit.FromPoint(6);
            rule.Format.Borders.Bottom.Width = 1.5;
            rule.Format.Borders.Bottom.Color = Navy;
        }

        private void AddFacts()
        {
            var facts = new List<(string, string)>
            {
                (T("site"), string.IsNullOrWhiteSpace(_model.SiteName) ? _c.SiteCode : $"{_model.SiteName} ({_c.SiteCode})"),
                (T("severity"), T("sev." + _c.Severity)),
                (T("owner"), _c.OwnerName),
                (T("due"), Day(_c.DueDate)),
                (T("created"), Time(_c.CreatedAt) + " · " + _c.CreatedByName)
            };
            if (_c.ClosedAt is not null)
            {
                facts.Add((T("closed"), Time(_c.ClosedAt) + (_c.ClosedByName is null ? "" : " · " + _c.ClosedByName)));
            }
            if (!string.IsNullOrWhiteSpace(_c.SupplierName))
            {
                facts.Add((T("supplier"), _c.SupplierName!));
            }
            if (!string.IsNullOrWhiteSpace(_c.InspectionNumber))
            {
                facts.Add((T("inspection"), _c.InspectionNumber!));
            }
            if (!string.IsNullOrWhiteSpace(_c.DefectDescription))
            {
                facts.Add((T("defect"), _c.DefectDescription!));
            }
            var table = NewTable(3.0, 5.9, 3.0, 5.9);
            for (var i = 0; i < facts.Count; i += 2)
            {
                var row = table.AddRow();
                Fact(row, 0, facts[i]);
                if (i + 1 < facts.Count)
                {
                    Fact(row, 2, facts[i + 1]);
                }
            }
        }

        private static void Fact(Row row, int index, (string Label, string Value) fact)
        {
            row.Cells[index].Shading.Color = HeadShade;
            row.Cells[index].AddParagraph(fact.Label).Format.Font.Bold = true;
            row.Cells[index + 1].AddParagraph(fact.Value);
        }

        private void AddText(string heading, string? text)
        {
            Heading(heading);
            var p = _section.AddParagraph(string.IsNullOrWhiteSpace(text) ? T("notWritten") : text.Trim());
            if (string.IsNullOrWhiteSpace(text))
            {
                p.Format.Font.Color = Muted;
            }
        }

        private void AddEightD()
        {
            Heading(T("title8d"));
            var table = NewTable(4.2, 9.4, 4.2);
            HeaderRow(table, T("discipline"), T("title8d"), T("owner") + " · " + T("due"));
            foreach (var d in _c.Disciplines.OrderBy(d => d.Step))
            {
                var row = table.AddRow();
                var name = row.Cells[0].AddParagraph(T("d" + d.Step));
                name.Format.Font.Bold = true;
                var status = row.Cells[0].AddParagraph(T("ds." + d.Status));
                status.Format.Font.Color = d.Status == "Done" ? Green : d.Overdue ? Red : Muted;
                var body = row.Cells[1];
                if (d.Step == 1 && d.TeamNames.Count > 0)
                {
                    var team = body.AddParagraph(T("team") + ": " + string.Join(", ", d.TeamNames));
                    team.Format.SpaceAfter = Unit.FromPoint(2);
                }
                var text = body.AddParagraph(string.IsNullOrWhiteSpace(d.Text) ? T("notWritten") : d.Text!.Trim());
                if (string.IsNullOrWhiteSpace(d.Text))
                {
                    text.Format.Font.Color = Muted;
                }
                row.Cells[2].AddParagraph(d.OwnerName ?? "–");
                row.Cells[2].AddParagraph(Day(d.DueDate)).Format.Font.Color = d.Overdue ? Red : Muted;
                if (d.CompletedAt is not null)
                {
                    row.Cells[2].AddParagraph(F("completed", Time(d.CompletedAt), d.CompletedByName ?? "")).Format.Font.Color = Muted;
                }
            }
        }

        private void AddActions()
        {
            Heading(T("actions"));
            if (_c.Actions.Count == 0)
            {
                _section.AddParagraph(T("noActions")).Format.Font.Color = Muted;
                return;
            }
            var table = NewTable(2.8, 8.4, 3.6, 3.0);
            HeaderRow(table, T("kind"), T("action"), T("owner"), T("due"));
            foreach (var a in _c.Actions)
            {
                var row = table.AddRow();
                row.Cells[0].AddParagraph(T("kind." + a.Kind));
                row.Cells[1].AddParagraph(a.Description);
                if (!string.IsNullOrWhiteSpace(a.CompletionNote))
                {
                    row.Cells[1].AddParagraph(a.CompletionNote!).Format.Font.Color = Muted;
                }
                row.Cells[2].AddParagraph(a.OwnerName);
                var due = row.Cells[3].AddParagraph(Day(a.DueDate));
                var state = row.Cells[3].AddParagraph(a.Done ? T("done") : T("open"));
                state.Format.Font.Color = a.Done ? Green : a.Overdue ? Red : Muted;
                due.Format.Font.Color = a.Overdue ? Red : Colors.Black;
            }
        }

        private void Heading(string text)
        {
            var heading = _section.AddParagraph(text);
            heading.Format.Font.Size = 12;
            heading.Format.Font.Bold = true;
            heading.Format.Font.Color = Navy;
            heading.Format.SpaceBefore = Unit.FromPoint(12);
            heading.Format.SpaceAfter = Unit.FromPoint(4);
            heading.Format.KeepWithNext = true;
        }

        private Table NewTable(params double[] widthsCm)
        {
            var table = _section.AddTable();
            table.Borders.Width = 0.5;
            table.Borders.Color = Line;
            table.TopPadding = Unit.FromPoint(2);
            table.BottomPadding = Unit.FromPoint(2);
            table.LeftPadding = Unit.FromPoint(4);
            table.RightPadding = Unit.FromPoint(4);
            foreach (var width in widthsCm)
            {
                table.AddColumn(Unit.FromCentimeter(width));
            }
            return table;
        }

        private static void HeaderRow(Table table, params string[] labels)
        {
            var row = table.AddRow();
            row.HeadingFormat = true;
            row.Shading.Color = HeadShade;
            row.Format.Font.Bold = true;
            row.Format.Font.Color = Navy;
            for (var n = 0; n < labels.Length; n++)
            {
                row.Cells[n].AddParagraph(labels[n]);
            }
        }
    }
}
