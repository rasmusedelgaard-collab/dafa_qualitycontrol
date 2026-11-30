using System.Globalization;
using System.Text;
using Dafa.Quality.Core.Common;
using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Dashboards;

/// <summary>
/// CSV exports of the dashboards: semicolon-separated UTF-8 with BOM, formula-safe, invariant
/// numbers, dates in UTC (same conventions as the inspection register).
/// </summary>
public sealed partial class DashboardService
{
    /// <summary>Tables of the quality dashboard that export on their own (summary is the default).</summary>
    public static readonly string[] QualityTables = { "summary", "pareto", "severity", "results", "workload" };

    /// <summary>
    /// One table of the quality dashboard: the summary (monthly trend, sites, total and previous
    /// period in one table with a Table column), or the Pareto, severity, results or workload.
    /// </summary>
    public async Task<(byte[] Content, string FileName)> ExportCsvAsync(DashboardQuery query, string? table, CancellationToken ct)
    {
        var name = string.IsNullOrWhiteSpace(table) ? "summary" : table.Trim().ToLowerInvariant();
        var v = new Validator();
        v.Require(QualityTables.Contains(name), "table", "Choose summary, pareto, severity, results or workload.");
        v.ThrowIfInvalid();
        var d = await GetAsync(query, ct);
        var sb = new StringBuilder();
        switch (name)
        {
            case "pareto":
                CsvRow(sb, "Rank", "Code", "Defect type", "Defects", "Quantity", "Share (%)", "Cumulative (%)");
                var rank = 0;
                foreach (var p in d.Pareto)
                {
                    rank++;
                    CsvRow(sb, p.IsOther ? "" : rank.ToString(CultureInfo.InvariantCulture), Cell(p.Code), Cell(p.IsOther ? "Other types" : p.Name?.En ?? "Not in catalogue"),
                        Int(p.Count), Num(p.Quantity), Num(p.Percent), Num(p.CumulativePercent));
                }
                break;
            case "severity":
                CsvRow(sb, "Severity", "Defects", "Quantity");
                foreach (var s in d.Severity)
                {
                    CsvRow(sb, s.Severity, Int(s.Count), Num(s.Quantity));
                }
                break;
            case "results":
                CsvRow(sb, "Result", "Inspections");
                CsvRow(sb, "Pass", Int(d.Results.Pass));
                CsvRow(sb, "ConditionalPass", Int(d.Results.ConditionalPass));
                CsvRow(sb, "Fail", Int(d.Results.Fail));
                break;
            case "workload":
                CsvRow(sb, "Inspector", "In progress", "Waiting approval", "Returned", "Completed");
                foreach (var w in d.Inspectors)
                {
                    CsvRow(sb, Cell(w.Name), Int(w.InProgress), Int(w.WaitingApproval), Int(w.Returned), Int(w.Completed));
                }
                break;
            default:
                CsvRow(sb, "Table", "Month or site", "Inspections completed", "Pass rate (%)", "First-pass yield (%)", "Defects per 100 units", "Units inspected", "Defect quantity",
                    "Avg lead time (h)", "Avg approval wait (h)", "Open now");
                void Line(string kind, string key, KpiSetDto k, int? openNow) => CsvRow(sb, kind, Cell(key), Int(k.Completed), Num(k.PassRate), Num(k.FirstPassYield), Num(k.DefectsPer100),
                    Num(k.UnitsInspected), Num(k.DefectQuantity), Num(k.AvgLeadTimeHours), Num(k.AvgApprovalWaitHours), openNow?.ToString(CultureInfo.InvariantCulture) ?? "");
                foreach (var p in d.Trend)
                {
                    Line("Month", p.Month, p.Kpis, null);
                }
                foreach (var s in d.Sites)
                {
                    Line("Site", s.SiteCode, s.Kpis, s.Open.Total);
                }
                Line("Total", PeriodText(d.From, d.To), d.Current, d.Open.Total);
                Line("Previous period", PeriodText(d.PreviousFrom, d.PreviousTo), d.Previous, null);
                break;
        }
        var file = name == "summary" ? "quality-dashboard" : "quality-" + name;
        return (Bytes(sb), $"{file}-{d.From:yyyy-MM-dd}-{d.To:yyyy-MM-dd}.csv");
    }

    /// <summary>Cost of poor quality as one table with a Table column (month, site, category, type, disposition, supplier, product type, total).</summary>
    public async Task<(byte[] Content, string FileName)> ExportCopqCsvAsync(DashboardQuery query, CancellationToken ct)
    {
        var d = await GetCopqAsync(query, ct);
        var sb = new StringBuilder();
        CsvRow(sb, "Table", "Code", "Name", "Defects", "Quantity", "Hours", "Labour", "Material", "Total", "Share (%)", "Currency");
        void Line(string kind, string? code, string name, CopqSetDto c, double? share) => CsvRow(sb, kind, Cell(code), Cell(name), Int(c.Defects), Num(c.Quantity), Num(c.Hours),
            Num(c.Labour), Num(c.Material), Num(c.Total), Num(share), d.Currency);
        void Lines(string kind, IEnumerable<CopqRowDto> rows, string none)
        {
            foreach (var r in rows)
            {
                Line(kind, r.Code, r.IsOther ? "Other" : r.Name?.En ?? (r.Code is null ? none : ""), r.Copq, r.Percent);
            }
        }
        foreach (var p in d.Trend)
        {
            Line("Month", p.Month, "", p.Copq, null);
        }
        Lines("Site", d.Sites, "");
        Lines("Category", d.Categories, "Not in catalogue");
        Lines("Defect type", d.TypesByCost, "Not in catalogue");
        Lines("Disposition", d.Dispositions, "");
        Lines("Supplier", d.Suppliers, "No supplier");
        Lines("Product type", d.ProductTypes, "No product type");
        Line("Total", null, PeriodText(d.From, d.To), d.Current, null);
        Line("Previous period", null, PeriodText(d.PreviousFrom, d.PreviousTo), d.Previous, null);
        return (Bytes(sb), $"cost-of-poor-quality-{d.From:yyyy-MM-dd}-{d.To:yyyy-MM-dd}.csv");
    }

    public async Task<(byte[] Content, string FileName)> ExportSuppliersCsvAsync(DashboardQuery query, CancellationToken ct)
    {
        var d = await GetSuppliersAsync(query, ct);
        var sb = new StringBuilder();
        CsvRow(sb, "Supplier number", "Supplier", "Inspections completed", "Pass rate (%)", "First-pass yield (%)", "Defects per 100 units", "Critical defects", "Major defects",
            "Minor defects", "Defect quantity", "Cost of poor quality", "Currency", "Open CAPAs", "Overdue CAPAs", "Score", "Rating");
        foreach (var s in d.Suppliers)
        {
            CsvRow(sb, Cell(s.Number), Cell(s.Name), Int(s.Kpis.Completed), Num(s.Kpis.PassRate), Num(s.Kpis.FirstPassYield), Num(s.Kpis.DefectsPer100), Int(s.Critical), Int(s.Major),
                Int(s.Minor), Num(s.DefectQuantity), Num(s.Copq), d.Currency, Int(s.OpenCapas), Int(s.OverdueCapas), Num(s.Score), s.Rating ?? "");
        }
        return (Bytes(sb), $"supplier-scorecard-{d.From:yyyy-MM-dd}-{d.To:yyyy-MM-dd}.csv");
    }

    private static void CsvRow(StringBuilder sb, params string[] cells) => sb.AppendLine(string.Join(';', cells));

    private static byte[] Bytes(StringBuilder sb) => Encoding.UTF8.GetPreamble().Concat(Encoding.UTF8.GetBytes(sb.ToString())).ToArray();

    private static string PeriodText(DateOnly from, DateOnly to) => $"{from:yyyy-MM-dd} to {to:yyyy-MM-dd}";

    private static string Cell(string? v)
    {
        v ??= "";
        if (v.Length > 0 && "=+-@\t\r".Contains(v[0]))
        {
            v = "'" + v;
        }
        return v.IndexOfAny(new[] { ';', '"', '\n', '\r' }) >= 0 ? "\"" + v.Replace("\"", "\"\"") + "\"" : v;
    }

    private static string Int(int v) => v.ToString(CultureInfo.InvariantCulture);

    private static string Num(double? v) => v?.ToString("0.##", CultureInfo.InvariantCulture) ?? "";

    private static string Num(decimal v) => v.ToString("0.##", CultureInfo.InvariantCulture);
}
