# Release 4: owner feedback after testing (2026-11-30)

Source: Rasmus's change list after testing the test site. Each item has an id; batches are built in order.
Status is ticked in this file by the builder of each batch.

## Batch A: navigation, layout, dashboards, theme

- [x] A1 Suppliers get their own page under Manage (the supplier scorecard and supplier detail move out of Dashboards).
- [x] A2 Dashboards improved, using dafa-contracts as the reference (`docs/design/*.dc.html`): filters are searchable (type to filter inside the dropdown), visuals, charts and tables can be drilled into (click a bar or row to filter or open the underlying records), table headings can filter as well as sort.
- [x] A3 Custom date range filter on Dashboards (from/to), in addition to the presets.
- [x] A4 Global search at the top of the app (inspections, CAPAs, defects, orders, items, suppliers, checklists; scoped by role, site and supplier).
- [x] A5 Every table: 50 rows per page by default, with paging and a small page-size dropdown (50, 100, 250, 500).
- [x] A6 Pages scroll, tables do not (no inner scroll areas on tables).
- [x] A7 My work order: New inspection first and most obvious; then what to work on next (Approvals, CAPA); Dashboards and inspections last.
- [x] A8 New inspection: Order number must not say "optional" (an inspection cannot be started without it).
- [x] A9 Light and dark theme, similar to how dafa-contracts implements it (theme switch, system default, no flash on load).

## Batch B: settings, master data and sync

- [ ] B1 Sites settings: company registration number.
- [ ] B2 General system settings: upload company logo (transparent PNG/SVG must work, in light and dark theme, and in PDF reports); set maximum upload size.
- [ ] B3 Settings › Items: item list as a subpage, synced from ERP (server configuration) or Power BI.
- [ ] B4 Settings › Product types: synced from ERP or Power BI the same way; a product type that has never been used can be deleted when sync is not active.
- [ ] B5 Settings › Power BI: connection setup subpage (used by Items, Product types, Suppliers).
- [ ] B6 Defect catalogue: a single category or type can be deleted if never used, otherwise set inactive.
- [ ] B7 Supplier list: company registration number; synced from Power BI or SQL database.
- [ ] B8 Checklists: a checklist that has never been used can be deleted (besides retire and new version).
- [ ] B9 Audit log: the screen shows the last 30 days; older entries stay in the database (and in CSV export by date range).
- [ ] B10 System settings: E-mail outbox becomes its own subpage.
- [ ] B11 My settings: each user manages their own notification preferences (only the notifications that concern them); the other notifications are set up in general settings.

## Batch C: checklist answer types and photos

- [ ] C1 Photos can be attached to each question/answer or to the checklist as documentation, but "Photo" is no longer an answer type.
- [ ] C2 New answer types: star rating, number scale, and a colour-coded slider from worst to best; plus a few more useful types (see QarmaInspect). Must look good and be quick to use on a phone.

## Batch D: proposals (no implementation)

- [ ] D1 Mockup: instruction documents (PDF, Word, photos) on product type, inspection type or item, with version tracking. Mockup only.
- [ ] D2 Research of other QC/inspection systems: proposed features as a go/no-go list.

## Batch E: performance (last)

- [ ] E1 Measure and optimise site performance.
