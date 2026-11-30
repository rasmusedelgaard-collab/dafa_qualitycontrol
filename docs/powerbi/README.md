# Power BI on the DAFA Quality reporting API

Release 4, batch I (P11). This folder has what IT needs to build the Power BI template (`.pbit`)
for DAFA Quality. The template file is not in the repository: it is a binary that is built and
checked in Power BI Desktop against a running app. These files were written without Power BI at
hand, so build them once against the test site and fix anything Power BI reports.

| File | What it is |
|---|---|
| `Parameters.pq` | The parameters `BaseUrl`, `FromDate`, `ToDate`, `Site` and `PageSize` |
| `fnGetDataset.pq` | The function that reads every page of a dataset |
| `Inspections.pq`, `Defects.pq`, `CAPAs.pq`, `NCRs.pq`, `Complaints.pq`, `SelfInspections.pq`, `SupplierScores.pq`, `Sites.pq`, `Suppliers.pq`, `Customers.pq` | One query per table, with column types |
| `Measures.dax` | The Date table and the measures, with the app's formulas |

## 1. The API

- Address: `https://<app>/api/reporting/v1/<dataset>`. `GET https://<app>/api/reporting/v1` lists
  the datasets and their columns for the key used.
- **Read-only.** Every request needs an **API key**. An administrator makes keys under
  **Settings › Reporting API**. The whole key is shown once, when it is made. A key reads only the
  sites it was made for, or every site. Keys expire after 90 days to 2 years, as chosen, and can be
  revoked at once. The app keeps only a SHA-256 fingerprint of each key. Making, revoking and
  deleting a key is in the audit log, and the list shows when each key was last used.
- The key is sent in the header `X-Api-Key` (or `Authorization: Bearer <key>`), or as the query
  parameter `api_key`. Power BI uses the query parameter: the **Web API** credential sends it, so
  the key is not saved in the report file.
- Filters: `from` and `to` (`yyyy-MM-dd`, inclusive, on the dataset's date column), `site` (a site
  code the key may read; any other code is refused with 403), `page` (from 1) and `pageSize`
  (default 1000, at most 5000).
- Answer:
  `{"dataset": "...", "page": 1, "pageSize": 1000, "total": 1234, "nextPage": 2, "value": [ {...} ]}`.
  `nextPage` is null on the last page, and the header `X-Total-Count` carries the total.
- `format=csv` returns the same page as CSV: comma-separated, UTF-8 with BOM, protected against
  spreadsheet formulas.
- Values:
  - Times are UTC, as `yyyy-MM-ddTHH:mm:ssZ`. Dates are `yyyy-MM-dd`.
  - Ids are text (GUIDs).
  - Amounts are numbers. `costTotal` is in the site's currency, and `costDkk` uses the app's
    exchange rates.
- Limits: 600 requests per minute per address (`Reporting:RateLimit`). A wrong or expired key gets
  401, and a site the key may not read gets 403.

## 2. Tables

The dates in the table below are the column that `from` and `to` filter on. Each query also adds a
`date` column (that date, in UTC) for the relationship with the Date table.

| Table (dataset) | One row per | Date filter | Keys |
|---|---|---|---|
| Inspections (`inspections`) | inspection | `createdAt` | `id`; `siteCode`, `supplierNumber`, `originalInspectionId` (re-inspection) |
| Defects (`defects`) | registered defect | `createdAt` | `id`; `inspectionId`, `siteCode`, `supplierNumber` (the supplier the defect is attributed to) |
| CAPAs (`capas`) | CAPA | `createdAt` | `id`; `inspectionId`, `siteCode`, `supplierNumber` |
| NCRs (`ncrs`) | non-conformance report | `createdAt` | `id`; `inspectionId`, `capaId`, `siteCode`, `supplierNumber` |
| Complaints (`complaints`) | customer complaint | `receivedOn` | `id`; `ncrId`, `capaId`, `siteCode`, `supplierNumber`, `customerId` (empty when not linked to the customer list) |
| SelfInspections (`self-inspections`) | supplier self-inspection | `createdAt` | `id`; `usedByInspectionId`, `siteCode`, `supplierNumber` |
| SupplierScores (`supplier-scores`) | supplier and calendar month | `monthStart` | `supplierId`, `supplierNumber`, `month` |
| Sites (`sites`) | site the key may read | – | `code` |
| Suppliers (`suppliers`) | supplier | – | `number` |
| Customers (`customers`) | customer of a site (from the ERP) | – | `id`; `siteCode` (a customer number is unique within its site only) |

- **SupplierScores** is worked out by the app with the scorecard's formula for each calendar
  month:
  - Pass rate of the completed first inspections, minus 5 per critical defect, minus 5 per CAPA
    that was overdue at the month's end, kept within 0–100.
  - Rating: A from 90, B from 75, C from 60, D below that.
  - Without `from` and `to` you get the last 12 months, and at most 36 months.
  - A supplier has a row for a month when, in that month, a first inspection of it was completed
    (approved or closed) or a defect was attributed to it. Without a completed inspection the
    score is empty.
  - The app's dashboards count an inspection in the month it was approved. The Inspections table
    is related to the Date table by `createdAt`, so monthly figures built from it can differ
    slightly from the app's.
- The columns and their meaning are listed in the app under **Settings › Reporting API**: open a
  dataset there. They are also listed by `GET /api/reporting/v1`.
- Personal data: only names of DAFA users who did the work (`inspectorName`, `ownerName`). There
  are no e-mail addresses and no supplier user names.

## 3. Relationships (model view)

All relationships are one-to-many with a single filter direction, from the first table to the
second.

- `Sites[code]` → `siteCode` of Inspections, Defects, CAPAs, NCRs, Complaints and SelfInspections.
- `Suppliers[number]` → `supplierNumber` of Inspections, Defects, CAPAs, NCRs, Complaints,
  SelfInspections and SupplierScores.
- `Inspections[id]` → `Defects[inspectionId]`.
- `Customers[id]` → `Complaints[customerId]`. Complaints typed before the customer list existed
  and not matched to a customer have no `customerId`; their `customerName` is the typed text.
- `Date[Date]` → the `date` column of each fact table. Make Date the marked date table.
- Leave these relationships out, or add them as inactive ones for `USERELATIONSHIP`, so the model
  has no ambiguous paths:
  - `Inspections[id]` → `CAPAs[inspectionId]` and `NCRs[inspectionId]`.
  - `CAPAs[id]` → `NCRs[capaId]` and `Complaints[capaId]`.

## 4. Building the template (IT, once)

1. In Settings › Reporting API on the **test site**, make a key named "Power BI template build"
   for every site, valid for 90 days.
2. In Power BI Desktop, under **Get data › Blank query**, create the parameters in
   `Parameters.pq`:
   - Set `BaseUrl` to the test site's address.
   - Turn "Enable load" off for each parameter.
3. Make a blank query named `fnGetDataset` and paste `fnGetDataset.pq` into the Advanced editor.
4. Make one blank query per table file, named like the file without `.pq` (Inspections, Defects
   and so on), and paste the file's content.
5. On the first refresh, Power BI asks for credentials for `BaseUrl`:
   - Choose **Web API** and paste the key.
   - Set the privacy level to *Organizational*.
6. Close and apply. Add the Date table and the measures from `Measures.dax`, and set the
   relationships from section 3.
7. Build the report pages, for example:
   - Overview: pass rate, first-pass yield, defects per 100 units and cost of poor quality, by
     month.
   - Suppliers: latest score and rating, and the trend.
   - CAPA and NCR: open, overdue and by status.
   - Complaints: received, justified share and days to answer.
   - Self-inspections.
8. Save as **Power BI template** (`File › Export › Power BI template`). The `.pbit` holds no data
   and no key. Store it where DAFA keeps report templates.
9. Revoke the build key in Settings › Reporting API.

## 5. Publishing a report (each report owner)

1. Open the `.pbit`, enter `BaseUrl` (the production address) and, if wanted, `Site`, `FromDate`
   and `ToDate`. Sign in with a production key made for that report (**Web API**).
2. Publish to the workspace. In the Power BI service, open the semantic model's **Settings › Data
   source credentials**, choose **Web API**, paste the key and set the privacy level to
   Organizational.
3. **Scheduled refresh**:
   - The API is on the internet, so no gateway is needed.
   - Once or twice a day is plenty. Every table reads all its pages, so large date ranges take
     longer.
   - Use `FromDate`, or incremental refresh on the `date` column, to keep it fast.
4. When a key expires or is revoked, the refresh fails with 401. Make a new key and update the data
   source credential.

## 6. Security notes

- Use one key per report or tool, limited to the sites the report needs, so you can revoke one
  key without breaking the others.
- Prefer the header for tools other than Power BI.
- Query parameters can show up in logs:
  - The app's telemetry (OpenTelemetry for Azure Monitor) records request addresses with query
    values replaced by `Redacted` by default.
  - App Service HTTP logs, if someone switches them on, keep the full address.
  - Keep those logs off, or treat them as confidential.
- The key reads only flat reporting data and never changes anything. It cannot open the app, the
  normal `/api` or files (photos and documents).
