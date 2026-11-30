// NCRs: Non-conformance reports (NCR) with hold and disposition.
// Query name in Power BI: NCRs. Columns and types follow GET /api/reporting/v1/ncrs.
// The FromDate/ToDate parameters filter on createdAt.
let
    Source = fnGetDataset("ncrs", {"id", "number", "siteCode", "status", "disposition", "orderNo", "itemNo", "itemName", "quantity", "unit", "location", "heldSince", "supplierNumber", "supplierName", "inspectionId", "capaId", "sharedWithSupplier", "createdAt", "decidedAt", "closedAt"}, FromDate, ToDate),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"number", type text},
        {"siteCode", type text},
        {"status", type text},
        {"disposition", type text},
        {"orderNo", type text},
        {"itemNo", type text},
        {"itemName", type text},
        {"quantity", type number},
        {"unit", type text},
        {"location", type text},
        {"heldSince", type date},
        {"supplierNumber", type text},
        {"supplierName", type text},
        {"inspectionId", type text},
        {"capaId", type text},
        {"sharedWithSupplier", type logical},
        {"createdAt", type datetimezone},
        {"decidedAt", type datetimezone},
        {"closedAt", type datetimezone}
    }, "en-US"),
    // A date column (UTC) for the relationship with the Date table.
    WithDate = Table.AddColumn(Typed, "date", each if [createdAt] = null then null else Date.From(DateTimeZone.RemoveZone(DateTimeZone.SwitchZone([createdAt], 0))), type date)
in
    WithDate
