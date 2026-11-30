// Suppliers: Every supplier (a dimension).
// Query name in Power BI: Suppliers. Columns and types follow GET /api/reporting/v1/suppliers.
// A dimension: no date filter.
let
    Source = fnGetDataset("suppliers", {"id", "number", "name", "country", "registrationNumber", "isActive"}, null, null),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"number", type text},
        {"name", type text},
        {"country", type text},
        {"registrationNumber", type text},
        {"isActive", type logical}
    }, "en-US")
in
    Typed
