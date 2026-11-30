// SelfInspections: Supplier self-inspections before shipment.
// Query name in Power BI: SelfInspections. Columns and types follow GET /api/reporting/v1/self-inspections.
// The FromDate/ToDate parameters filter on createdAt.
let
    Source = fnGetDataset("self-inspections", {"id", "number", "siteCode", "supplierNumber", "supplierName", "orderNo", "itemNo", "itemName", "quantity", "unit", "checklist", "status", "result", "relief", "dueDate", "shipDate", "overdue", "usedByInspectionId", "createdAt", "submittedAt", "reviewedAt"}, FromDate, ToDate),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"number", type text},
        {"siteCode", type text},
        {"supplierNumber", type text},
        {"supplierName", type text},
        {"orderNo", type text},
        {"itemNo", type text},
        {"itemName", type text},
        {"quantity", type number},
        {"unit", type text},
        {"checklist", type text},
        {"status", type text},
        {"result", type text},
        {"relief", type text},
        {"dueDate", type date},
        {"shipDate", type date},
        {"overdue", type logical},
        {"usedByInspectionId", type text},
        {"createdAt", type datetimezone},
        {"submittedAt", type datetimezone},
        {"reviewedAt", type datetimezone}
    }, "en-US"),
    // A date column (UTC) for the relationship with the Date table.
    WithDate = Table.AddColumn(Typed, "date", each if [createdAt] = null then null else Date.From(DateTimeZone.RemoveZone(DateTimeZone.SwitchZone([createdAt], 0))), type date)
in
    WithDate
