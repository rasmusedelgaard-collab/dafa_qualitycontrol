// Sites: The sites the key may read (a dimension).
// Query name in Power BI: Sites. Columns and types follow GET /api/reporting/v1/sites.
// A dimension: no date filter.
let
    Source = fnGetDataset("sites", {"id", "code", "name", "country", "currency", "isActive"}, null, null),
    Typed = Table.TransformColumnTypes(Source, {
        {"id", type text},
        {"code", type text},
        {"name", type text},
        {"country", type text},
        {"currency", type text},
        {"isActive", type logical}
    }, "en-US")
in
    Typed
