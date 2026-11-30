// SupplierScores: Supplier score per calendar month, with the scorecard's formula (pass rate − 5 per critical defect − 5 per CAPA overdue at the month's end). Without from/to: the last 12 months; at most 36 months.
// Query name in Power BI: SupplierScores. Columns and types follow GET /api/reporting/v1/supplier-scores.
// The FromDate/ToDate parameters filter on monthStart.
let
    Source = fnGetDataset("supplier-scores", {"month", "monthStart", "supplierId", "supplierNumber", "supplierName", "inspections", "passed", "passRate", "firstPassYield", "unitsInspected", "defectQuantity", "defectsPer100", "criticalDefects", "majorDefects", "minorDefects", "overdueCapas", "score", "rating"}, FromDate, ToDate),
    Typed = Table.TransformColumnTypes(Source, {
        {"month", type text},
        {"monthStart", type date},
        {"supplierId", type text},
        {"supplierNumber", type text},
        {"supplierName", type text},
        {"inspections", Int64.Type},
        {"passed", Int64.Type},
        {"passRate", type number},
        {"firstPassYield", type number},
        {"unitsInspected", type number},
        {"defectQuantity", type number},
        {"defectsPer100", type number},
        {"criticalDefects", Int64.Type},
        {"majorDefects", Int64.Type},
        {"minorDefects", Int64.Type},
        {"overdueCapas", Int64.Type},
        {"score", type number},
        {"rating", type text}
    }, "en-US"),
    WithDate = Table.AddColumn(Typed, "date", each [monthStart], type date)
in
    WithDate
