// Customers: The customers of the sites the key may read (a dimension).
// Query name in Power BI: Customers. Columns and types follow GET /api/reporting/v1/customers.
// A dimension: no date filter. A customer number is unique within its site, so the key is id.
let
    Source = fnGetDataset("customers", {"id", "siteCode", "number", "name", "country", "isActive", "syncedAt"}, null, null),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"siteCode", type text},
        {"number", type text},
        {"name", type text},
        {"country", type text},
        {"isActive", type logical},
        {"syncedAt", type datetimezone}
    }, "en-US")
in
    Typed
