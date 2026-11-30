// Inspections: Every inspection (not deleted ones), one row each.
// Query name in Power BI: Inspections. Columns and types follow GET /api/reporting/v1/inspections.
// The FromDate/ToDate parameters filter on createdAt.
let
    Source = fnGetDataset("inspections", {"id", "number", "siteCode", "inspectionTypeCode", "inspectionTypeName", "orderKind", "orderNo", "itemNo", "itemName", "productTypeCode", "supplierNumber", "supplierName", "customerName", "lotSize", "sampleSize", "samplingSeverity", "status", "result", "score", "isReinspection", "originalInspectionId", "inspectorName", "returnCount", "defects", "defectQuantity", "criticalDefects", "majorDefects", "minorDefects", "sharedWithSupplier", "createdAt", "submittedAt", "approvedAt", "closedAt"}, FromDate, ToDate),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"number", type text},
        {"siteCode", type text},
        {"inspectionTypeCode", type text},
        {"inspectionTypeName", type text},
        {"orderKind", type text},
        {"orderNo", type text},
        {"itemNo", type text},
        {"itemName", type text},
        {"productTypeCode", type text},
        {"supplierNumber", type text},
        {"supplierName", type text},
        {"customerName", type text},
        {"lotSize", type number},
        {"sampleSize", Int64.Type},
        {"samplingSeverity", type text},
        {"status", type text},
        {"result", type text},
        {"score", type number},
        {"isReinspection", type logical},
        {"originalInspectionId", type text},
        {"inspectorName", type text},
        {"returnCount", Int64.Type},
        {"defects", Int64.Type},
        {"defectQuantity", type number},
        {"criticalDefects", Int64.Type},
        {"majorDefects", Int64.Type},
        {"minorDefects", Int64.Type},
        {"sharedWithSupplier", type logical},
        {"createdAt", type datetimezone},
        {"submittedAt", type datetimezone},
        {"approvedAt", type datetimezone},
        {"closedAt", type datetimezone}
    }, "en-US"),
    // A date column (UTC) for the relationship with the Date table.
    WithDate = Table.AddColumn(Typed, "date", each if [createdAt] = null then null else Date.From(DateTimeZone.RemoveZone(DateTimeZone.SwitchZone([createdAt], 0))), type date)
in
    WithDate
