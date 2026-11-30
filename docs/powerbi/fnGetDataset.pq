// fnGetDataset: reads every page of one dataset of the DAFA Quality reporting API.
// Create it as a blank query named fnGetDataset (Home › New source › Blank query › Advanced editor).
//
// The API key is NOT in this file or in the report. Web.Contents sends it as the api_key query
// parameter from the data source credential: on the first refresh Power BI asks for credentials for
// BaseUrl; choose "Web API" and paste the key. In the Power BI service set the same under the semantic
// model's Settings › Data source credentials. BaseUrl stays the static part of the address and the
// rest goes in RelativePath and Query, so the service can refresh the model without a gateway.
//
//   dataset   e.g. "inspections" (see README.md for the list)
//   columns   the dataset's column names, so an empty result still has every column
//   from, to  optional dates (yyyy-MM-dd is sent), inclusive, on the dataset's date column
(dataset as text, columns as list, optional from as nullable date, optional to as nullable date) as table =>
let
    BaseQuery =
        [pageSize = Text.From(PageSize)]
        & (if from = null then [] else [from = Date.ToText(from, "yyyy-MM-dd")])
        & (if to = null then [] else [to = Date.ToText(to, "yyyy-MM-dd")])
        & (if Site = null or Site = "" then [] else [site = Site]),
    GetPage = (page as number) as record =>
        Json.Document(
            Web.Contents(
                BaseUrl,
                [
                    RelativePath = "api/reporting/v1/" & dataset,
                    Query = BaseQuery & [page = Text.From(page)],
                    ApiKeyName = "api_key",
                    Headers = [Accept = "application/json"],
                    // 400/403 explain what is wrong with the filter or the key's sites.
                    ManualStatusHandling = {400, 401, 403}
                ]
            )
        ),
    Pages = List.Generate(
        () => GetPage(1),
        each _ <> null,
        each if Record.FieldOrDefault(_, "nextPage", null) = null then null else GetPage(_[nextPage]),
        each
            if Record.HasFields(_, "value") then _[value]
            else error Error.Record("DAFA Quality reporting API", Record.FieldOrDefault(_, "detail", Record.FieldOrDefault(_, "title", "The request was refused.")))
    ),
    Rows = List.Combine(Pages),
    Result = Table.FromRecords(Rows, columns, MissingField.UseNull)
in
    Result
