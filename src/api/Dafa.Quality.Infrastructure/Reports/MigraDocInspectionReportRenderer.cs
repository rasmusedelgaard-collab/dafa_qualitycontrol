using System.Globalization;
using Dafa.Quality.Core.Dtos;
using Dafa.Quality.Core.Reports;
using Dafa.Quality.Core.Templates;
using Microsoft.Extensions.Logging;
using MigraDoc.DocumentObjectModel;
using MigraDoc.DocumentObjectModel.Tables;
using MigraDoc.Rendering;
using PdfSharp.Drawing;

namespace Dafa.Quality.Infrastructure.Reports;

/// <summary>
/// The inspection report as an A4 PDF, built with PDFsharp-MigraDoc (MIT). Fonts are embedded
/// (Liberation Sans). Photos and signatures that PDFsharp cannot read (e.g. WebP, corrupt files)
/// are left out rather than failing the report.
/// </summary>
public sealed class MigraDocInspectionReportRenderer : IInspectionReportRenderer
{
    private const double ContentWidthCm = 17.8; // A4 21 cm minus 2 x 1.6 cm margins
    private const double PhotoMaxWidthCm = 8.3;
    private const double PhotoMaxHeightCm = 7.0;
    private const double SignatureMaxWidthCm = 6.0;
    private const double SignatureMaxHeightCm = 2.5;

    private static readonly Color Navy = Color.FromRgb(0x00, 0x45, 0x6C);
    private static readonly Color HeadShade = Color.FromRgb(0xE6, 0xEE, 0xF3);
    private static readonly Color Line = Color.FromRgb(0xB8, 0xC4, 0xCC);
    private static readonly Color Muted = Color.FromRgb(0x5B, 0x67, 0x70);
    private static readonly Color Green = Color.FromRgb(0x1E, 0x7B, 0x34);
    private static readonly Color Amber = Color.FromRgb(0xA8, 0x5F, 0x00);
    private static readonly Color Red = Color.FromRgb(0xB4, 0x23, 0x18);

    private readonly ILogger<MigraDocInspectionReportRenderer> _logger;

    public MigraDocInspectionReportRenderer(ILogger<MigraDocInspectionReportRenderer> logger)
    {
        _logger = logger;
        LiberationFontResolver.Install();
    }

    public byte[] Render(InspectionReportModel model)
    {
        LiberationFontResolver.Install();
        try
        {
            return RenderDocument(model, includeImages: true);
        }
        catch (Exception ex) when (model.Photos.Count > 0 || model.Signatures.Count > 0)
        {
            // An image that passed the check can still fail while rendering; the report without images beats no report.
            _logger.LogWarning(ex, "Report {Number}: rendering with images failed; rendering without images.", model.Inspection.Number);
            return RenderDocument(model, includeImages: false);
        }
    }

    private byte[] RenderDocument(InspectionReportModel model, bool includeImages)
    {
        var builder = new Builder(model, includeImages, _logger);
        var document = builder.Build();
        var renderer = new PdfDocumentRenderer { Document = document };
        renderer.RenderDocument();
        using var output = new MemoryStream();
        renderer.PdfDocument.Save(output, false);
        return output.ToArray();
    }

    /// <summary>Width and height in pixels when PDFsharp can read the image, else null.</summary>
    internal static (int Width, int Height)? Probe(byte[] bytes)
    {
        try
        {
            using var stream = new MemoryStream(bytes, writable: false);
            using var image = XImage.FromStream(stream);
            var width = image.PixelWidth;
            var height = image.PixelHeight;
            return width > 0 && height > 0 ? (width, height) : null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private sealed class Builder
    {
        private readonly InspectionReportModel _model;
        private readonly InspectionDto _i;
        private readonly string _lang;
        private readonly CultureInfo _culture;
        private readonly TimeZoneInfo _zone;
        private readonly bool _images;
        private readonly ILogger _logger;
        private readonly Dictionary<string, TemplateItem> _items;
        private Section _section = null!;

        public Builder(InspectionReportModel model, bool images, ILogger logger)
        {
            _model = model;
            _i = model.Inspection;
            _lang = ReportTexts.Normalize(model.Language) ?? "en";
            _culture = ReportTexts.Culture(_lang);
            _zone = FindZone(model.TimeZoneId);
            _images = images;
            _logger = logger;
            _items = new Dictionary<string, TemplateItem>();
            foreach (var item in _i.Content.AllItems)
            {
                _items.TryAdd(item.Id, item);
            }
        }

        private string T(string key) => ReportTexts.Get(_lang, key);

        private string F(string key, params object?[] args) => ReportTexts.Format(_lang, key, args);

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

        private string Num(decimal value) => value.ToString("#,0.###", _culture);

        private string Money(decimal value, string currency) => value.ToString("N2", _culture) + " " + currency;

        public Document Build()
        {
            var document = new Document();
            document.Info.Title = T("title") + " " + _i.Number;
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

            AddPageHeaderAndFooter();
            AddTitle();
            AddFacts();
            AddResult();
            AddChecklist();
            AddDefects();
            AddPhotos();
            AddSignatures();
            return document;
        }

        // ----- Page header and footer -----

        private void AddPageHeaderAndFooter()
        {
            var header = _section.Headers.Primary.AddParagraph();
            header.Format.Alignment = ParagraphAlignment.Right;
            header.Format.Font.Size = 7.5;
            header.Format.Font.Color = Muted;
            header.AddText("DAFA Quality · " + _i.Number);
            if (_i.Status != "Approved")
            {
                header.AddText(" · ");
                header.AddFormattedText(T("draft"), TextFormat.Bold).Color = Red;
            }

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
                line.Format.SpaceAfter = Unit.FromPoint(1);
            }
            var footer = _section.Footers.Primary.AddParagraph();
            footer.Format.Font.Size = 7.5;
            footer.Format.Font.Color = Muted;
            footer.Format.AddTabStop(Unit.FromCentimeter(ContentWidthCm), TabAlignment.Right);
            footer.AddText(F("generated", Time(_model.GeneratedAt)) + " · " + F("timeZone", _zone.Id));
            footer.AddTab();
            footer.AddText(T("page") + " ");
            footer.AddPageField();
            footer.AddText(" " + T("of") + " ");
            footer.AddNumPagesField();
        }

        // ----- Title block -----

        private void AddTitle()
        {
            var table = _section.AddTable();
            table.Borders.Visible = false;
            table.AddColumn(Unit.FromCentimeter(11.8));
            table.AddColumn(Unit.FromCentimeter(6.0));
            var row = table.AddRow();

            var left = row.Cells[0];
            var logoSize = _images && _model.Logo is { } logo ? Probe(logo) : null;
            if (logoSize is { } size && _model.Logo is { } logoBytes)
            {
                // The company logo (Settings › General) at most 5 x 1.3 cm, keeping its proportions.
                var logoParagraph = left.AddParagraph();
                logoParagraph.Format.SpaceAfter = Unit.FromPoint(4);
                var image = logoParagraph.AddImage("base64:" + Convert.ToBase64String(logoBytes));
                var aspect = (double)size.Height / size.Width;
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
                brand.Format.Font.Size = 9;
                brand.Format.Font.Bold = true;
                brand.Format.Font.Color = Navy;
            }
            var title = left.AddParagraph(T("title"));
            title.Format.Font.Size = 18;
            title.Format.Font.Bold = true;
            title.Format.Font.Color = Navy;
            var number = left.AddParagraph(_i.Number);
            number.Format.Font.Size = 12;

            var right = row.Cells[1];
            right.VerticalAlignment = VerticalAlignment.Center;
            var resultLabel = right.AddParagraph(T("result"));
            resultLabel.Format.Alignment = ParagraphAlignment.Right;
            resultLabel.Format.Font.Color = Muted;
            var result = right.AddParagraph(T("result." + Known(_i.Result, "None")));
            result.Format.Alignment = ParagraphAlignment.Right;
            result.Format.Font.Size = 15;
            result.Format.Font.Bold = true;
            result.Format.Font.Color = ResultColor(_i.Result);
            var status = right.AddParagraph(T("status") + ": " + T("status." + Known(_i.Status, "Draft")));
            status.Format.Alignment = ParagraphAlignment.Right;

            var rule = _section.AddParagraph();
            rule.Format.SpaceBefore = Unit.FromPoint(4);
            rule.Format.SpaceAfter = Unit.FromPoint(6);
            rule.Format.Borders.Bottom.Width = 1.5;
            rule.Format.Borders.Bottom.Color = Navy;

            if (_i.Status != "Approved")
            {
                var draft = _section.AddParagraph(T("draft") + " (" + T("status." + Known(_i.Status, "Draft")) + ")");
                draft.Format.Font.Bold = true;
                draft.Format.Font.Size = 11;
                draft.Format.Font.Color = Red;
                draft.Format.SpaceAfter = Unit.FromPoint(6);
            }
        }

        private static string Known(string value, string fallback) => string.IsNullOrWhiteSpace(value) ? fallback : value;

        private static Color ResultColor(string result) => result switch
        {
            "Pass" => Green,
            "ConditionalPass" => Amber,
            "Fail" => Red,
            _ => Muted
        };

        // ----- Facts -----

        private void AddFacts()
        {
            var facts = new List<(string Label, string Value)>
            {
                (T("site"), string.IsNullOrWhiteSpace(_model.SiteName) ? _i.SiteCode : $"{_model.SiteName} ({_i.SiteCode})"),
                (T("type"), _model.InspectionTypeName),
                (T("order"), _i.OrderNo),
                (T("item"), string.Join(" · ", new[] { _i.ItemNo, _i.ItemName }.Where(s => !string.IsNullOrWhiteSpace(s)))),
            };
            if (!string.IsNullOrWhiteSpace(_i.SupplierName))
            {
                facts.Add((T("supplier"), _i.SupplierName!));
            }
            if (!string.IsNullOrWhiteSpace(_i.CustomerName))
            {
                facts.Add((T("customer"), _i.CustomerName!));
            }
            facts.Add((T("checklist"), $"{_i.TemplateName}, {F("version", _i.TemplateVersion)}"));
            facts.Add((T("lotSize"), Num(_i.LotSize)));
            var method = T("sampling." + Known(_i.Sampling.Method, "None"));
            facts.Add((T("sampleSize"), _i.SampleSize > 0 ? $"{Num(_i.SampleSize)} · {method}" : method));
            if (!string.IsNullOrEmpty(_i.SamplingSeverity))
            {
                facts.Add((T("samplingSeverity"), T("aqlSeverity." + _i.SamplingSeverity)));
            }
            if (_i.Original is { } original)
            {
                facts.Add((T("reinspectionOf"), $"{original.Number} · {T("result." + Known(original.Result, "None"))}"));
            }
            if (_i.Reinspections.Count > 0)
            {
                facts.Add((T("reinspections"), string.Join(", ", _i.Reinspections.Select(r => $"{r.Number} ({(r.Result == "None" ? T("status." + Known(r.Status, "InProgress")) : T("result." + Known(r.Result, "None"))) })"))));
            }
            if (_i.Specification is { } spec)
            {
                facts.Add((T("specification"), F("specRevision", spec.ProductTypeCode, spec.Revision)));
            }
            if (_i.Score is { } score)
            {
                facts.Add((T("score"), ScoreText(score)));
            }
            facts.Add((T("inspector"), _i.InspectorName));
            facts.Add((T("created"), Time(_i.CreatedAt)));
            if (_i.SubmittedAt is not null)
            {
                facts.Add((T("submitted"), Time(_i.SubmittedAt)));
            }
            // Release 4 (P22): each approval step with name and time; without steps (types without
            // approval, older data) the approval time as before.
            var steps = _i.Approvals.Where(a => a.Decision == "Approved").ToList();
            if (steps.Count > 0)
            {
                foreach (var a in steps)
                {
                    facts.Add((T(a.Level == 2 ? "approval2" : "approval1"), F("approvedBy", Time(a.At), a.UserName)));
                }
            }
            else if (_i.ApprovedAt is not null)
            {
                facts.Add((T("approved"), string.IsNullOrWhiteSpace(_i.ApprovedByName) ? Time(_i.ApprovedAt) : F("approvedBy", Time(_i.ApprovedAt), _i.ApprovedByName)));
            }

            var table = NewTable(3.0, 5.9, 3.0, 5.9);
            for (var n = 0; n < facts.Count; n += 2)
            {
                var row = table.AddRow();
                FactCells(row, 0, facts[n]);
                if (n + 1 < facts.Count)
                {
                    FactCells(row, 2, facts[n + 1]);
                }
            }
            if (!string.IsNullOrWhiteSpace(_i.OverrideComment))
            {
                WideFact(table, T("overrideComment"), _i.OverrideComment!);
            }
            foreach (var a in steps.Where(a => a.Level == 2 && !string.IsNullOrWhiteSpace(a.Comment)))
            {
                WideFact(table, T("approval2"), a.Comment!);
            }
            if (!string.IsNullOrWhiteSpace(_i.Comment))
            {
                WideFact(table, T("comment"), _i.Comment!);
            }
            // Release 4 (D1): the instruction revisions that applied to the inspection.
            if (_i.Instructions.Count > 0)
            {
                WideFact(table, T("instructions"), string.Join("; ", _i.Instructions.Select(d => $"{d.Number} Rev {d.Revision} {d.Title}")));
            }
        }

        private static void FactCells(Row row, int index, (string Label, string Value) fact)
        {
            row.Cells[index].Shading.Color = HeadShade;
            row.Cells[index].AddParagraph(fact.Label).Format.Font.Bold = true;
            row.Cells[index + 1].AddParagraph(fact.Value ?? "");
        }

        private static void WideFact(Table table, string label, string value)
        {
            var row = table.AddRow();
            row.Cells[0].Shading.Color = HeadShade;
            row.Cells[0].AddParagraph(label).Format.Font.Bold = true;
            row.Cells[1].MergeRight = 2;
            row.Cells[1].AddParagraph(value);
        }

        // ----- Result and counts -----

        private void AddResult()
        {
            Heading(T("result"));
            var line = _section.AddParagraph();
            line.Format.SpaceAfter = Unit.FromPoint(4);
            line.AddFormattedText(T("result") + ": ", TextFormat.Bold);
            line.AddFormattedText(T("result." + Known(_i.Result, "None")), TextFormat.Bold).Color = ResultColor(_i.Result);
            if (!string.IsNullOrWhiteSpace(_i.ComputedResult) && _i.ComputedResult != _i.Result && _i.ComputedResult != "None")
            {
                line.AddText("   (" + T("computedResult") + ": " + T("result." + _i.ComputedResult) + ")");
            }

            if (_i.Score is { } score)
            {
                var scoreLine = _section.AddParagraph();
                scoreLine.Format.SpaceAfter = Unit.FromPoint(4);
                scoreLine.AddFormattedText(T("score") + ": ", TextFormat.Bold);
                scoreLine.AddFormattedText(ScoreText(score), TextFormat.Bold).Color = score.Passed ? Green : Red;
                if (score.PassPercent is not null)
                {
                    scoreLine.AddText("   (" + T("scoreResult." + (score.Passed ? "Pass" : "Fail")) + ")");
                }
            }

            var table = NewTable(4.0, 2.6, 2.6, 2.6);
            HeaderRow(table, T("severity"), T("found"), T("accept"), T("reject"));
            foreach (var count in _i.Counts)
            {
                var row = table.AddRow();
                row.Cells[0].AddParagraph(T("severity." + count.Severity));
                Right(row.Cells[1], Num(count.Found));
                Right(row.Cells[2], count.Accept?.ToString(_culture) ?? "–");
                Right(row.Cells[3], count.Reject?.ToString(_culture) ?? "–");
                if (count.Reject is int reject && count.Found >= reject || count.Severity == "Critical" && count.Found > 0 && count.Reject is null)
                {
                    row.Cells[1].Format.Font.Bold = true;
                    row.Cells[1].Format.Font.Color = Red;
                }
            }
        }

        // ----- Checklist -----

        private void AddChecklist()
        {
            Heading(T("checklist"));
            var answers = new Dictionary<string, AnswerDto>();
            foreach (var answer in _i.Answers)
            {
                answers[answer.ItemId] = answer;
            }
            var hidden = _i.HiddenItemIds.ToHashSet(StringComparer.Ordinal);
            foreach (var section in _i.Content.Sections)
            {
                // Release 4 (P10): items and sections the checklist's rules left out are not printed.
                if (_i.HiddenSectionIds.Contains(section.Id) || section.Items.All(x => hidden.Contains(x.Id)))
                {
                    continue;
                }
                var sectionScore = _i.Score?.Sections.FirstOrDefault(x => x.SectionId == section.Id);
                var title = _section.AddParagraph(ReportTexts.Pick(section.Title, _lang) + (sectionScore is null ? "" : " · " + T("score") + " " + Num(sectionScore.Percent) + " %"));
                title.Format.Font.Bold = true;
                title.Format.Font.Size = 10;
                title.Format.Font.Color = Navy;
                title.Format.SpaceBefore = Unit.FromPoint(6);
                title.Format.SpaceAfter = Unit.FromPoint(3);
                title.Format.KeepWithNext = true;

                var table = NewTable(6.2, 5.0, 2.0, 4.6);
                HeaderRow(table, T("check"), T("answer"), T("outcome"), T("comment"));
                foreach (var item in section.Items.Where(x => !hidden.Contains(x.Id)))
                {
                    answers.TryGetValue(item.Id, out var answer);
                    var row = table.AddRow();
                    row.Cells[0].AddParagraph(ReportTexts.Pick(item.Text, _lang));
                    if (item.Spec is { } applied)
                    {
                        var parts = new List<string> { applied.Characteristic };
                        if (applied.CriticalToQuality)
                        {
                            parts.Add(T("ctq"));
                        }
                        if (!string.IsNullOrWhiteSpace(applied.DrawingRef))
                        {
                            parts.Add(F("drawing", applied.DrawingRef));
                        }
                        var specLine = row.Cells[0].AddParagraph(string.Join(" · ", parts));
                        specLine.Format.Font.Size = 7.5;
                        specLine.Format.Font.Color = applied.CriticalToQuality ? Red : Muted;
                    }
                    AnswerCell(row.Cells[1], item, answer);
                    var outcome = answer?.Outcome ?? "None";
                    if (outcome is "Pass" or "Fail" or "NotApplicable")
                    {
                        var p = row.Cells[2].AddParagraph(T("answer." + outcome));
                        p.Format.Font.Bold = outcome == "Fail";
                        p.Format.Font.Color = outcome switch { "Pass" => Green, "Fail" => Red, _ => Muted };
                    }
                    row.Cells[3].AddParagraph(answer?.Comment ?? "");
                }
            }
        }

        private void AnswerCell(Cell cell, TemplateItem item, AnswerDto? answer)
        {
            var text = AnswerText.Format(item, answer, _lang,
                _i.Photos.Count(p => p.ItemId == item.Id),
                _i.Signatures.Where(s => s.ItemId == item.Id).Select(s => s.Name));
            if (item.Type is ItemTypes.Info && text.Length == 0)
            {
                // Information without photos has nothing to show.
                return;
            }
            var hasAnswer = text.Length > 0 || answer is not null && answer.Outcome is "Pass" or "Fail" or "NotApplicable";
            if (!hasAnswer)
            {
                var none = cell.AddParagraph(T("notAnswered"));
                none.Format.Font.Italic = true;
                none.Format.Font.Color = Muted;
            }
            else if (text.Length > 0)
            {
                cell.AddParagraph(text);
            }

            if (item.Type is ItemTypes.Measurement or ItemTypes.Number or ItemTypes.Counter && (item.Min is not null || item.Max is not null || item.Nominal is not null))
            {
                var parts = new List<string>();
                if (item.Nominal is decimal nominal)
                {
                    parts.Add(T("nominal") + " " + WithUnit(Num(nominal), item.Unit));
                }
                if (item.Min is not null || item.Max is not null)
                {
                    var min = item.Min is decimal lo ? Num(lo) : "…";
                    var max = item.Max is decimal hi ? Num(hi) : "…";
                    parts.Add(T("limits") + " " + WithUnit(min + " – " + max, item.Unit));
                }
                var limits = cell.AddParagraph(string.Join(" · ", parts));
                limits.Format.Font.Size = 7.5;
                limits.Format.Font.Color = Muted;
            }
        }

        private static string WithUnit(string value, string? unit) => AnswerText.WithUnit(value, unit);

        private string ScoreText(ScoreDto score) => score.PassPercent is decimal mark
            ? F("scoreLine", Num(score.Percent), Num(mark))
            : F("scoreNoMark", Num(score.Percent));

        // ----- Defects -----

        private void AddDefects()
        {
            Heading(T("defects"));
            if (_i.Defects.Count == 0)
            {
                _section.AddParagraph(T("noDefects"));
                return;
            }
            var table = NewTable(6.2, 2.2, 1.8, 3.4, 4.2);
            HeaderRow(table, T("defect"), T("severity"), T("quantity"), T("disposition"), T("cost"));
            table.Rows[0].Cells[2].Format.Alignment = ParagraphAlignment.Right;
            table.Rows[0].Cells[4].Format.Alignment = ParagraphAlignment.Right;
            foreach (var defect in _i.Defects)
            {
                var row = table.AddRow();
                var name = defect.DefectTypeId is Guid typeId && _model.DefectTypeNames.TryGetValue(typeId, out var typeName) ? typeName : "";
                var cell = row.Cells[0];
                if (name.Length > 0)
                {
                    cell.AddParagraph(name).Format.Font.Bold = true;
                }
                if (!string.IsNullOrWhiteSpace(defect.Description) && !string.Equals(defect.Description.Trim(), name, StringComparison.OrdinalIgnoreCase))
                {
                    cell.AddParagraph(defect.Description);
                }
                if (defect.ItemId is not null && _items.TryGetValue(defect.ItemId, out var item))
                {
                    var on = cell.AddParagraph(ReportTexts.Pick(item.Text, _lang));
                    on.Format.Font.Size = 7.5;
                    on.Format.Font.Color = Muted;
                }
                row.Cells[1].AddParagraph(T("severity." + defect.Severity));
                Right(row.Cells[2], Num(defect.Quantity));
                row.Cells[3].AddParagraph(T("disposition." + defect.Disposition));
                Right(row.Cells[4], Money(defect.CostTotal, string.IsNullOrWhiteSpace(defect.Currency) ? _i.Currency : defect.Currency));
            }
            var total = table.AddRow();
            total.Format.Font.Bold = true;
            total.Shading.Color = HeadShade;
            total.Cells[0].AddParagraph(T("total"));
            Right(total.Cells[2], Num(_i.Defects.Sum(d => d.Quantity)));
            total.Cells[3].MergeRight = 1;
            Right(total.Cells[3], Money(_i.Defects.Sum(d => d.CostTotal), _i.Currency));
        }

        // ----- Photos -----

        private void AddPhotos()
        {
            var files = _model.Photos.ToDictionary(p => p.Id, p => p.Bytes);
            var photos = new List<(PhotoDto Photo, byte[] Bytes, (int Width, int Height) Size)>();
            if (_images)
            {
                foreach (var photo in _i.Photos)
                {
                    if (files.TryGetValue(photo.Id, out var bytes) && Probe(bytes) is { } size)
                    {
                        photos.Add((photo, bytes, size));
                    }
                    else if (files.ContainsKey(photo.Id))
                    {
                        _logger.LogInformation("Report {Number}: photo {PhotoId} is not a format PDFsharp can read; left out.", _i.Number, photo.Id);
                    }
                }
            }
            if (photos.Count == 0)
            {
                return;
            }
            Heading(T("photos"));
            if (_i.Photos.Count > InspectionReportService.MaxPhotos)
            {
                _section.AddParagraph(F("photosLimited", InspectionReportService.MaxPhotos)).Format.Font.Color = Muted;
            }
            var table = _section.AddTable();
            table.Borders.Visible = false;
            table.TopPadding = Unit.FromPoint(4);
            table.BottomPadding = Unit.FromPoint(6);
            table.AddColumn(Unit.FromCentimeter(ContentWidthCm / 2));
            table.AddColumn(Unit.FromCentimeter(ContentWidthCm / 2));
            Row? row = null;
            for (var n = 0; n < photos.Count; n++)
            {
                if (n % 2 == 0)
                {
                    row = table.AddRow();
                }
                var (photo, bytes, size) = photos[n];
                var cell = row!.Cells[n % 2];
                AddImage(cell, bytes, size, PhotoMaxWidthCm, PhotoMaxHeightCm);
                var caption = cell.AddParagraph();
                caption.Format.SpaceBefore = Unit.FromPoint(2);
                caption.Format.Font.Size = 8;
                var label = photo.ItemId is not null && _items.TryGetValue(photo.ItemId, out var item) ? ReportTexts.Pick(item.Text, _lang)
                    : photo.DefectId is not null ? T("defect") : T("generalPhotos");
                caption.AddFormattedText(label, TextFormat.Bold);
                if (!string.IsNullOrWhiteSpace(photo.Caption))
                {
                    caption.AddLineBreak();
                    caption.AddText(photo.Caption!);
                }
                caption.AddLineBreak();
                caption.AddFormattedText(F("uploaded", Time(photo.UploadedAt)) + (string.IsNullOrWhiteSpace(photo.UploadedByName) ? "" : " · " + photo.UploadedByName)).Color = Muted;
            }
        }

        // ----- Signatures -----

        private void AddSignatures()
        {
            if (_i.Signatures.Count == 0)
            {
                return;
            }
            var files = _model.Signatures.ToDictionary(s => s.Id, s => s.Bytes);
            Heading(T("signatures"));
            var table = _section.AddTable();
            table.Borders.Visible = false;
            table.TopPadding = Unit.FromPoint(4);
            table.BottomPadding = Unit.FromPoint(6);
            table.AddColumn(Unit.FromCentimeter(ContentWidthCm / 2));
            table.AddColumn(Unit.FromCentimeter(ContentWidthCm / 2));
            Row? row = null;
            for (var n = 0; n < _i.Signatures.Count; n++)
            {
                if (n % 2 == 0)
                {
                    row = table.AddRow();
                }
                var signature = _i.Signatures[n];
                var cell = row!.Cells[n % 2];
                if (_images && files.TryGetValue(signature.Id, out var bytes) && Probe(bytes) is { } size)
                {
                    AddImage(cell, bytes, size, SignatureMaxWidthCm, SignatureMaxHeightCm);
                }
                var caption = cell.AddParagraph();
                caption.Format.Borders.Top.Width = 0.5;
                caption.Format.Borders.Top.Color = Line;
                caption.Format.Font.Size = 8;
                caption.AddFormattedText(F("signedBy", signature.Name), TextFormat.Bold);
                caption.AddText(", " + Time(signature.SignedAt));
                if (signature.ItemId is not null && _items.TryGetValue(signature.ItemId, out var item))
                {
                    caption.AddLineBreak();
                    caption.AddFormattedText(ReportTexts.Pick(item.Text, _lang)).Color = Muted;
                }
            }
        }

        // ----- Helpers -----

        private static void AddImage(Cell cell, byte[] bytes, (int Width, int Height) size, double maxWidthCm, double maxHeightCm)
        {
            var aspect = (double)size.Height / size.Width;
            var width = maxWidthCm;
            var height = width * aspect;
            if (height > maxHeightCm)
            {
                height = maxHeightCm;
                width = height / aspect;
            }
            var image = cell.AddImage("base64:" + Convert.ToBase64String(bytes));
            image.LockAspectRatio = false;
            image.Width = Unit.FromCentimeter(width);
            image.Height = Unit.FromCentimeter(height);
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

        private static void Right(Cell cell, string text)
        {
            cell.AddParagraph(text).Format.Alignment = ParagraphAlignment.Right;
        }
    }
}
