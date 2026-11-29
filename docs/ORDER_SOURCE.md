# Order source

Inspections link to a production order (in-line, final, outgoing) or a purchase order (incoming goods).
Orders are **read only** from each site's ERP database and copied into the app every
`Orders:SyncMinutes` (default 15). Nothing is written back. Admins see the status per site and can
sync now under **Settings → Orders**.

## Providers

| `Orders:Provider` | Use |
|---|---|
| `Demo` (default) | Fictional orders for every site: one production order per day and a purchase order every other day, from two weeks back to ten days ahead. Test site. |
| `Sql` | One SQL Server database per site, read with the queries below. Sites without a configured source are skipped. |

## Configuration for `Sql`

The section name is the site's order source key, or its code (`DK`, `PL`, `IT`, `CN`) when no key is set.
Set these as App Service settings (double underscores in Azure: `Orders__Sources__DK__ConnectionString`).

```json
"Orders": {
  "Provider": "Sql",
  "SyncMinutes": 15,
  "Sources": {
    "DK": {
      "ConnectionString": "Server=...;Database=...;User Id=qc_reader;Password=...;ApplicationIntent=ReadOnly;Encrypt=True",
      "ProductionQuery": "SELECT ... FROM dbo.vw_QcProductionOrders",
      "PurchaseQuery": "SELECT ... FROM dbo.vw_QcPurchaseOrders",
      "CommandTimeoutSeconds": 60
    }
  }
}
```

Recommendation: IT creates two views per site database and a login with `SELECT` on those views only.
Each view should return open orders plus roughly the last 90 days (at most 50,000 rows per query).

## Columns (by name, case-insensitive)

| Column | Required | Notes |
|---|---|---|
| `OrderNo` | yes | Unique per site and kind; this is what barcodes/QR codes on order papers should contain. |
| `ItemNo`, `ItemName` | recommended | |
| `ProductTypeCode` | recommended | Matches a product type code in Settings; selects the checklist. |
| `Quantity`, `Unit` | recommended | Lot size for sampling. Unit defaults to `pcs`. |
| `CustomerName` | optional | Production orders. |
| `SupplierNumber`, `SupplierName` | optional | Purchase orders; the number matches the supplier number in Settings. |
| `PlannedStart`, `PlannedEnd` | optional | Date or datetime. For purchase orders, `PlannedEnd` is the expected receipt date. |
| `Status` | optional | Shown as is. |

Orders that disappear from a view are kept in the app, because inspections refer to them.
A failing site does not stop the others; the result shows in Settings → System (job log).
