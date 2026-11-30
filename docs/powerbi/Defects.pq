// Defects: Every registered defect with its inspection, type and cost.
// Query name in Power BI: Defects. Columns and types follow GET /api/reporting/v1/defects.
// The FromDate/ToDate parameters filter on createdAt.
let
    Source = fnGetDataset("defects", {"id", "inspectionId", "inspectionNumber", "siteCode", "itemNo", "itemName", "productTypeCode", "supplierNumber", "supplierName", "categoryName", "defectTypeCode", "defectTypeName", "severity", "quantity", "disposition", "description", "hours", "costTotal", "currency", "costDkk", "createdAt", "inspectionApprovedAt"}, FromDate, ToDate),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"inspectionId", type text},
        {"inspectionNumber", type text},
        {"siteCode", type text},
        {"itemNo", type text},
        {"itemName", type text},
        {"productTypeCode", type text},
        {"supplierNumber", type text},
        {"supplierName", type text},
        {"categoryName", type text},
        {"defectTypeCode", type text},
        {"defectTypeName", type text},
        {"severity", type text},
        {"quantity", type number},
        {"disposition", type text},
        {"description", type text},
        {"hours", type number},
        {"costTotal", type number},
        {"currency", type text},
        {"costDkk", type number},
        {"createdAt", type datetimezone},
        {"inspectionApprovedAt", type datetimezone}
    }, "en-US"),
    // A date column (UTC) for the relationship with the Date table.
    WithDate = Table.AddColumn(Typed, "date", each if [createdAt] = null then null else Date.From(DateTimeZone.RemoveZone(DateTimeZone.SwitchZone([createdAt], 0))), type date)
in
    WithDate
