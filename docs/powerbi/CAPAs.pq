// CAPAs: Corrective and preventive actions (CAPA), one row per CAPA.
// Query name in Power BI: CAPAs. Columns and types follow GET /api/reporting/v1/capas.
// The FromDate/ToDate parameters filter on createdAt.
let
    Source = fnGetDataset("capas", {"id", "number", "siteCode", "title", "severity", "status", "ownerName", "supplierNumber", "supplierName", "inspectionId", "eightD", "supplierEscalated", "actions", "openActions", "dueDate", "overdue", "createdAt", "startedAt", "submittedAt", "closedAt"}, FromDate, ToDate),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"number", type text},
        {"siteCode", type text},
        {"title", type text},
        {"severity", type text},
        {"status", type text},
        {"ownerName", type text},
        {"supplierNumber", type text},
        {"supplierName", type text},
        {"inspectionId", type text},
        {"eightD", type logical},
        {"supplierEscalated", type logical},
        {"actions", Int64.Type},
        {"openActions", Int64.Type},
        {"dueDate", type date},
        {"overdue", type logical},
        {"createdAt", type datetimezone},
        {"startedAt", type datetimezone},
        {"submittedAt", type datetimezone},
        {"closedAt", type datetimezone}
    }, "en-US"),
    // A date column (UTC) for the relationship with the Date table.
    WithDate = Table.AddColumn(Typed, "date", each if [createdAt] = null then null else Date.From(DateTimeZone.RemoveZone(DateTimeZone.SwitchZone([createdAt], 0))), type date)
in
    WithDate
