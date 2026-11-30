using Dafa.Quality.Core.Dtos;

namespace Dafa.Quality.Core.Integration;

/// <summary>
/// Release 4 (P11): the flat datasets of the reporting API, their columns and the column each date
/// filter applies to. The Power Query files under docs/powerbi/ and the web app's Settings ›
/// Reporting API list the same names; a test checks that every row has exactly these columns.
/// </summary>
public static class ReportingDatasets
{
    public const string BasePath = "/api/reporting/v1";
    public const int DefaultPageSize = 1000;
    public const int MaxPageSize = 5000;

    public sealed record Column(string Name, string Type, string Description);

    public sealed record Dataset(string Name, string Description, string? DateColumn, IReadOnlyList<Column> Columns)
    {
        public ReportingDatasetDto ToDto() => new()
        {
            Name = Name,
            Description = Description,
            DateColumn = DateColumn,
            Columns = Columns.Select(c => new ReportingColumnDto { Name = c.Name, Type = c.Type, Description = c.Description }).ToList()
        };
    }

    private static Column T(string name, string description = "") => new(name, "text", description);
    private static Column N(string name, string description = "") => new(name, "number", description);
    private static Column I(string name, string description = "") => new(name, "integer", description);
    private static Column B(string name, string description = "") => new(name, "boolean", description);
    private static Column D(string name, string description = "") => new(name, "date", description);
    private static Column DT(string name, string description = "") => new(name, "datetime", description + (description.Length > 0 ? " " : "") + "(UTC)");

    public static readonly Dataset Inspections = new("inspections", "Every inspection (not deleted ones), one row each.", "createdAt", new[]
    {
        T("id"), T("number"), T("siteCode"), T("inspectionTypeCode"), T("inspectionTypeName"), T("orderKind", "Production or Purchase"),
        T("orderNo"), T("itemNo"), T("itemName"), T("productTypeCode"), T("supplierNumber"), T("supplierName"), T("customerName"),
        N("lotSize"), I("sampleSize"), T("samplingSeverity", "Normal, Tightened or Reduced (AQL switching)"),
        T("status", "Draft, InProgress, Submitted, SecondApproval, Returned, Approved, Closed"), T("result", "None, Pass, ConditionalPass, Fail"),
        N("score", "Weighted checklist score in %"), B("isReinspection"), T("originalInspectionId"), T("inspectorName"),
        I("returnCount"), I("defects", "Defects registered"), N("defectQuantity"), I("criticalDefects"), I("majorDefects"), I("minorDefects"),
        B("sharedWithSupplier"), DT("createdAt"), DT("submittedAt"), DT("approvedAt"), DT("closedAt")
    });

    public static readonly Dataset Defects = new("defects", "Every registered defect with its inspection, type and cost.", "createdAt", new[]
    {
        T("id"), T("inspectionId"), T("inspectionNumber"), T("siteCode"), T("itemNo"), T("itemName"), T("productTypeCode"),
        T("supplierNumber", "The supplier the defect is attributed to"), T("supplierName"), T("categoryName"), T("defectTypeCode"), T("defectTypeName"),
        T("severity", "Critical, Major or Minor"), N("quantity"), T("disposition"), T("description"), N("hours"), N("costTotal", "In the site currency"),
        T("currency"), N("costDkk"), DT("createdAt"), DT("inspectionApprovedAt")
    });

    public static readonly Dataset Capas = new("capas", "Corrective and preventive actions (CAPA), one row per CAPA.", "createdAt", new[]
    {
        T("id"), T("number"), T("siteCode"), T("title"), T("severity"), T("status", "Open, InProgress, Verification, Closed"), T("ownerName"),
        T("supplierNumber"), T("supplierName"), T("inspectionId"), B("eightD", "Has an 8D report"), B("supplierEscalated"), I("actions"), I("openActions"),
        D("dueDate"), B("overdue", "Not closed and past its due date today"), DT("createdAt"), DT("startedAt"), DT("submittedAt"), DT("closedAt")
    });

    public static readonly Dataset Ncrs = new("ncrs", "Non-conformance reports (NCR) with hold and disposition.", "createdAt", new[]
    {
        T("id"), T("number"), T("siteCode"), T("status", "Open, InReview, Decided, Closed"), T("disposition"), T("orderNo"), T("itemNo"), T("itemName"),
        N("quantity"), T("unit"), T("location"), D("heldSince"), T("supplierNumber"), T("supplierName"), T("inspectionId"), T("capaId"),
        B("sharedWithSupplier"), DT("createdAt"), DT("decidedAt"), DT("closedAt")
    });

    public static readonly Dataset Complaints = new("complaints", "Customer complaints.", "receivedOn", new[]
    {
        T("id"), T("number"), T("siteCode"), T("customerId", "The customer (customers dataset); empty when the complaint is not linked to the customer list"),
        T("customerNumber", "ERP customer number"), T("customerName"), T("customerReference"), D("receivedOn"), T("orderNo"), T("itemNo"), T("itemName"),
        T("lotNo"), N("quantity"), T("unit"), T("defectTypeCode"), T("defectTypeName"), T("severity"), T("supplierNumber"), T("supplierName"),
        T("status", "Open, Investigating, Responded (answered), Closed"), B("justified", "Recorded with the answer; empty while undecided"), T("ownerName"),
        D("responseDue"), B("overdue"), N("daysToAnswer"), T("ncrId"), T("capaId"), DT("respondedAt"), DT("closedAt"), DT("createdAt")
    });

    public static readonly Dataset SelfInspections = new("self-inspections", "Supplier self-inspections before shipment.", "createdAt", new[]
    {
        T("id"), T("number"), T("siteCode"), T("supplierNumber"), T("supplierName"), T("orderNo"), T("itemNo"), T("itemName"), N("quantity"), T("unit"),
        T("checklist"), T("status", "Assigned, InProgress, Submitted, Accepted, Rejected, Cancelled"), T("result", "None, Pass, Fail"),
        T("relief", "None, Reduced, Replace"), D("dueDate"), D("shipDate"), B("overdue"), T("usedByInspectionId"), DT("createdAt"), DT("submittedAt"), DT("reviewedAt")
    });

    public static readonly Dataset SupplierScores = new("supplier-scores",
        "Supplier score per calendar month, with the scorecard's formula (pass rate − 5 per critical defect − 5 per CAPA overdue at the month's end). Without from/to: the last 12 months; at most 36 months.",
        "monthStart", new[]
        {
            T("month", "yyyy-MM"), D("monthStart"), T("supplierId"), T("supplierNumber"), T("supplierName"), I("inspections", "Completed first inspections (re-inspections not counted)"),
            I("passed"), N("passRate"), N("firstPassYield"), N("unitsInspected"), N("defectQuantity"), N("defectsPer100"), I("criticalDefects"), I("majorDefects"),
            I("minorDefects"), I("overdueCapas"), N("score"), T("rating", "A, B, C or D")
        });

    public static readonly Dataset Sites = new("sites", "The sites the key may read (a dimension).", null, new[]
    {
        T("id"), T("code"), T("name"), T("country"), T("currency"), B("isActive")
    });

    public static readonly Dataset Suppliers = new("suppliers", "Every supplier (a dimension).", null, new[]
    {
        T("id"), T("number"), T("name"), T("country"), T("registrationNumber"), B("isActive")
    });

    public static readonly Dataset Customers = new("customers", "The customers of the sites the key may read, from the ERP (a dimension; round 3, batch B).", null, new[]
    {
        T("id"), T("siteCode"), T("number", "ERP customer number"), T("name"), T("country"), B("isActive"), DT("syncedAt")
    });

    public static readonly IReadOnlyList<Dataset> All = new[] { Inspections, Defects, Capas, Ncrs, Complaints, SelfInspections, SupplierScores, Sites, Suppliers, Customers };

    public static Dataset? Find(string? name) => All.FirstOrDefault(d => string.Equals(d.Name, name, StringComparison.OrdinalIgnoreCase));
}
