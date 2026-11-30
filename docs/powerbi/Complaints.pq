// Complaints: Customer complaints.
// Query name in Power BI: Complaints. Columns and types follow GET /api/reporting/v1/complaints.
// The FromDate/ToDate parameters filter on receivedOn.
let
    Source = fnGetDataset("complaints", {"id", "number", "siteCode", "customerId", "customerNumber", "customerName", "customerReference", "receivedOn", "orderNo", "itemNo", "itemName", "lotNo", "quantity", "unit", "defectTypeCode", "defectTypeName", "severity", "supplierNumber", "supplierName", "status", "justified", "ownerName", "responseDue", "overdue", "daysToAnswer", "ncrId", "capaId", "respondedAt", "closedAt", "createdAt"}, FromDate, ToDate),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"number", type text},
        {"siteCode", type text},
        {"customerId", type text},
        {"customerNumber", type text},
        {"customerName", type text},
        {"customerReference", type text},
        {"receivedOn", type date},
        {"orderNo", type text},
        {"itemNo", type text},
        {"itemName", type text},
        {"lotNo", type text},
        {"quantity", type number},
        {"unit", type text},
        {"defectTypeCode", type text},
        {"defectTypeName", type text},
        {"severity", type text},
        {"supplierNumber", type text},
        {"supplierName", type text},
        {"status", type text},
        {"justified", type logical},
        {"ownerName", type text},
        {"responseDue", type date},
        {"overdue", type logical},
        {"daysToAnswer", type number},
        {"ncrId", type text},
        {"capaId", type text},
        {"respondedAt", type datetimezone},
        {"closedAt", type datetimezone},
        {"createdAt", type datetimezone}
    }, "en-US"),
    WithDate = Table.AddColumn(Typed, "date", each [receivedOn], type date)
in
    WithDate
