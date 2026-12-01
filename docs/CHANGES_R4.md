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

- [x] B1 Sites settings: company registration number.
- [x] B2 General system settings: upload company logo (transparent PNG/SVG must work, in light and dark theme, and in PDF reports); set maximum upload size.
- [x] B3 Settings › Items: item list as a subpage, synced from ERP (server configuration) or Power BI.
- [x] B4 Settings › Product types: synced from ERP or Power BI the same way; a product type that has never been used can be deleted when sync is not active.
- [x] B5 Settings › Power BI: connection setup subpage (used by Items, Product types, Suppliers).
- [x] B6 Defect catalogue: a single category or type can be deleted if never used, otherwise set inactive.
- [x] B7 Supplier list: company registration number; synced from Power BI or SQL database.
- [x] B8 Checklists: a checklist that has never been used can be deleted (besides retire and new version).
- [x] B9 Audit log: the screen shows the last 30 days; older entries stay in the database (and in CSV export by date range).
- [x] B10 System settings: E-mail outbox becomes its own subpage.
- [x] B11 My settings: each user manages their own notification preferences (only the notifications that concern them); the other notifications are set up in general settings.

## Batch C: checklist answer types and photos

- [x] C1 Photos can be attached to each question/answer or to the checklist as documentation, but "Photo" is no longer an answer type.
- [x] C2 New answer types: star rating, number scale, and a colour-coded slider from worst to best; plus a few more useful types (see QarmaInspect). Must look good and be quick to use on a phone.


## Batch C additions (approved 2026-11-30)

- [x] P05 Specifications per product type (not per item): limits, nominal, tolerances and critical-to-quality flags on the product type; a product-type checklist measurement item takes the limits from the inspected item's product type.
- [x] P10 Conditional logic in checklists: rules on an answer (fail, a choice, a value outside a range) show follow-up questions, require a photo or note, notify someone, or skip a section.
- [x] P13 Weighted scoring: points per item and section with weights, a score (%) per inspection with a pass threshold, next to or instead of AQL.

## Batch F: inspection flow (2026-11-30)

- [x] P01 Re-inspection after rework or sorting: **Re-inspect** on a completed inspection that failed or has defects on hold, rework or sorting creates a linked re-inspection (same order and lot, same checklist version, a new sample under today's sampling rules). The original lists its re-inspections and their result; the re-inspection names its original. Pass rate, first-pass yield and the supplier score count the original; the dashboard shows re-inspections and their pass rate apart. Register filter "Re-inspections".
- [x] P06 AQL switching (ISO 2859-1): normal, tightened or reduced inspection per supplier, product type and inspection type with the standard's rules; shown and used when an inspection starts and copied onto it; history per supplier on the supplier page; admin override with a reason (audited); Settings › Sampling switching per inspection type (on for incoming goods by default).
- [x] P22 Multi-level approvals and concessions: Settings › Approvals rules; a second approver by rule; status "Waiting for second approval"; both approvals in the history and the PDF; concessions with the same approval mechanism and their own register; notifications.
- [x] P14 NCR with hold review: Open → In review → Decided → Closed; review board per site; final disposition (use as is needs an approved concession, rework and sorting offer a re-inspection); optional CAPA; register under Manage with filters and CSV; notifications; the supplier sees an NCR only when it is shared; My work shows NCRs waiting for my review.

## Batch G: instruction documents (2026-11-30)

- [x] D1 Instruction documents with version control, as in the approved mockup:
  - [x] Library (Settings › Documents): KPIs (approved, waiting for approval, review due, read by inspectors), search and filters (linked to, status, owner, site, waiting for me), 50 rows per page, CSV export. QC managers and Management reach it without the rest of Settings.
  - [x] Numbers `DOC-<site>-####`, revisions A, B, C…; kinds work instruction, photo guide, drawing, other; a site or group document, also used at other sites.
  - [x] Files: PDF, Word (docx), Excel (xlsx), JPG, PNG, HEIC, recognised by their content; Office files are downloaded, PDFs and images open in the browser. An English master file is required; Danish, Polish, Italian and Chinese copies are optional, with English as fallback. Stored in the file store under `documents/`.
  - [x] Workflow: draft → in review → approved → effective (on approval or a chosen date) → superseded; one approver (the site's QC manager, or an administrator or group QC for every site), nobody approves their own upload; send back with a comment; drafts can be deleted.
  - [x] Detail page: workflow stepper, approvals, versions, compare (change notes between two revisions), links, readers with reminder and CSV, details, history (every action audited).
  - [x] Upload dialog: files with a language each, revision, effective date, kind of change (content: read again; correction: reads still count) and change note.
  - [x] Links to product types (per inspection type), inspection types and items; an item lists what it inherits and can hide an inherited document. Shown on the product type, inspection type and item editors with Link existing and Upload new.
  - [x] Inspection: an **Instructions** card with the documents that apply, the change note of a new revision and **I have read this** for work instructions; an unread work instruction blocks submit (not start) and is listed under what is missing. The revisions that applied are recorded at start and at submit.
  - [x] "How to check" on a checklist item points to a document and page.
  - [x] Periodic review every 24 months with a reminder to the owner 30 days before; notifications for approval waiting, decided, read requested and review due (per-user preferences).
  - [x] Suppliers see only current revisions of documents shared with them (Documents in the supplier portal); sharing is off by default.
  - [x] Superseded revisions are removed by data retention after 10 years when no inspection refers to them.
  - [x] Mock and demo data (nine documents in every state, readers, how-to-check links).

## Batch H: 8D, customer complaints, supplier self-inspection, defect photo gallery (2026-11-30)

- [x] P07 8D report on a CAPA: optional; D1–D8 each with a responsible person, a due date, a status and a text; D1–D7 done before verification, D8 before closing; the new owner of a discipline is notified; the 8D is in the new CAPA PDF (four languages).
- [x] P18 Customer complaints: register under Manage (customer, item, order, lot, quantity, defect type, severity, photos, owner, answer due date); Open → Investigating → Answered → Closed with "justified" recorded with the answer; links to inspections, an NCR and a CAPA (by number or raised from the complaint); filters, CSV, notifications and a dashboard tile; logged from an inspection too.
- [x] P15 Supplier self-inspection before shipment: QC managers assign a checklist for a purchase order; the supplier performs it in the portal with the documents shared with suppliers, adds photos and submits; QC accepts, sends back or rejects; a rule in Settings › Self-inspection reduces (or replaces) the incoming inspection of the same order; the supplier scorecard shows self-inspections apart from the score.
- [x] P12 Defect photo gallery: filters for site, supplier, item, product type, defect type, severity and date; a photo leads to its inspection; internal users by site, supplier users only their shared inspections. Removed again in round 3, batch A (the photos stay on their inspection, defect and order).
- [x] Mock and demo data (complaints, the 8D, self-inspections in every state, defect photos); API and web tests.

## Batch I: e-mail through Microsoft Graph, reporting API for Power BI, AI assistance (2026-11-30)

- [x] P03 E-mail through Microsoft Graph (not Teams).
  - Sign-in with an Entra app registration (client credentials, Mail.Send for one mailbox) or the
    managed identity. The ids and the secret are server settings and secrets.
  - Settings › E-mail shows the status and has **Send test e-mail**.
  - Outbox retries wait longer each time (5, 15, 60 and 240 minutes, or Graph's Retry-After). An
    e-mail refused for good is not retried.
  - **Send failed e-mails again**, for all or one by one, with a status column in the outbox.
  - Test mode (outbox only) without configuration. The runbook has the app registration steps
    for the IT partner.
- [x] P11 Reporting API for Power BI.
  - Read-only, with API keys managed in Settings › Reporting API (sites, expiry, shown once,
    revoke).
  - Flat datasets: inspections, defects, CAPAs, NCRs, complaints, self-inspections, monthly
    supplier scores, sites and suppliers. Date filters and paging, JSON or CSV.
  - Power Query (M) files, DAX measures and the model description in `docs/powerbi/`, so IT can
    build the `.pbit`.
- [x] P24 AI assistance, off until configured.
  - Azure OpenAI or Anthropic. The endpoint and key are server settings.
  - Settings › AI assistance has on/off, a switch per suggestion type, the status and a test.
  - Defect type suggestions in the defect dialog.
  - A 5-why chain, root cause and actions on a CAPA (and its 8D).
  - Suggestions are proposals. Accepting one is audited.
  - Hidden, and nothing is sent, without configuration. The demo provider is marked "Demo" (test
    site only).
- [x] Batch H loose ends.
  - Complaints and self-inspections in the global search, scoped by role, site and supplier.
  - Complaints and self-inspections in data retention (10 years each, set in Settings).
  - Supplier on/off choices for the self-inspection assigned and reviewed notifications on My
    settings.
- [x] Mock and demo data: e-mail test mode, two reporting keys, AI with the demo provider switched
  on in the demo build. API tests (Graph and AI with fakes, no network) and web tests.

## Approved additions: full list, defaults and build order

Source: go/no-go page and approval of the instruction-documents mockup.

## Go (to build)
- P01 Re-inspection after rework or sorting
- P03 E-mail notifications through Microsoft Graph (owner note: NOT Teams; set up Graph so the system sends notification e-mails to users)
- P05 Specifications per product type (owner note: not per item for now; limits live on the product type, which each item links to)
- P06 AQL switching rules (normal, tightened, reduced)
- P07 8D report on a CAPA
- P10 Conditional logic in checklists
- P11 Power BI template and reporting API
- P12 Defect photo gallery
- P13 Weighted scoring on checklists
- P14 Non-conformance report (NCR) with hold review
- P15 Supplier self-inspection before shipment
- P18 Customer complaints
- P22 Multi-level approvals and concessions
- P24 AI assistance (defect and root-cause suggestions)
- D1 Instruction documents with version control (as in the mockup)

## Later: P02 planning calendar, P19 process audits (LPA, 5S), P21 gauge register
## No: P04 cost recovery, P08 Bluetooth gauges, P09 certificates (kept in the document and contract system), P16 offline, P17 SPC, P20 training records, P23 video/voice notes, P25 regulated e-signatures

## Defaults for the instruction documents (owner can change any)
1. Approval: one approver, the site QC manager; admins and group QC can approve for every site.
2. "I have read this": required for documents marked as work instructions; it must be confirmed before the inspection can be submitted (it does not block starting).
3. Who reads: internal inspectors of the linked sites. Suppliers only see documents explicitly marked "Share with supplier" (used for supplier self-inspection).
4. Files: PDF, Word, Excel, JPG, PNG, HEIC; size limit = the system upload setting (default 25 MB).
5. Languages: one master file (English) required; Danish, Polish, Italian and Chinese copies optional per revision.
6. Numbering: DOC-<site>-#### generated, revisions A, B, C. No import of existing documents now.
7. Review cycle: every 24 months, with a reminder to the document owner 30 days before.
8. Retention: superseded versions kept as long as the inspections that used them (10 years); drafts can be deleted.
9. Source: files are uploaded here (no SharePoint link for now).
10. Suppliers: per-document "Share with supplier" flag, off by default.

## Build order (each batch merged and deployed when CI is green)
1. Batch B (in progress): settings, master data, ERP/Power BI sync.
2. Batch C: checklist engine: photos per question, new answer types (C1, C2), plus P05 product-type specifications, P10 conditional logic, P13 weighted scoring.
3. Batch F: inspection flow: P01 re-inspection, P06 AQL switching, P22 multi-level approvals and concessions, P14 NCR with hold review.
4. Batch G: D1 instruction documents.
5. Batch H: P07 8D report, P18 customer complaints, P15 supplier self-inspection, P12 defect photo gallery.
6. Batch I: P03 Graph e-mail set-up, P11 Power BI template and reporting API, P24 AI assistance (off until configured).
7. Batch E: performance (last).

## Batch D: proposals (no implementation)

- [ ] D1 Mockup: instruction documents (PDF, Word, photos) on product type, inspection type or item, with version tracking. Mockup only.
- [ ] D2 Research of other QC/inspection systems: proposed features as a go/no-go list.

## Batch E: performance (last)

- [x] E1 Measure and optimise site performance (numbers before and after in `docs/PERFORMANCE.md`).

## Round 3, batch A: owner change list (2026-11-30)

- [x] R3A1 The "Defect photos" gallery page is gone (page, menu entries, API and mock). Photos stay on their inspection and defect, and the new order page shows the photos of the order's inspections.
- [x] R3A2 Search like dafa-contracts. The top-bar search is grouped, works with the keyboard and on a phone, and ends with "See all results". "Show all" per group opens the full results view `/search` (group tabs with counts, one group paged). New groups: items (item number or name, with how many orders), customers (named on the orders) and NCRs, besides orders, suppliers, inspections, defects, CAPAs, complaints and self-inspections. An item opens all its orders (`/orders?item=`), a customer their orders (`/orders?customer=`), and an order opens `/orders/:id` with its inspections, defects, NCRs, complaints and photos (and Start inspection for inspectors). Every group is read through the service that owns the register, so the scoping is the register's own. Manage › Orders lists every visible order.
- [x] R3A3 Clear filters: a shared `ClearFilters` button (shown only while a filter differs from the default; it resets everything) on Inspections, Defects, NCR, Concessions, CAPA, Self-inspections, Documents, Audit log and Orders. The Suppliers page lives in `pages/dashboards`, which another branch owns, so its change is ready as a patch for after that merge.
- [x] R3A4 New inspection on a phone: Scan has its own full-width row above the order search. The inspection types are distinct cards with a radio mark (at least 48 px high, one per row under 480 px, two per row above).
- [x] R3A5 Settings: plain-language section titles, a one-line description of each section, the group as an eyebrow above the title, and five translated groups in the menu (EN/DA/PL/IT).
- [x] R3A6 Settings › Users: next to each role checkbox, what the role sees and can do, plus a compact overview of all roles. Both are derived from the app's permission rules, so they cannot drift (EN/DA/PL/IT).
- [x] R3A7 The desktop sidebar can be collapsed to icons (toggle with aria-expanded; tooltips and screen-reader names on the icons). The content area gets the width. The choice is remembered in this browser. Phones keep the tab bar.

## Change list round 3, batch B: customers, complaint files, complaints and NCRs on the dashboards (2026-11-30)

- [x] Customers as master data: one list per site, synced from the ERP (one query with a site column or one query per site) or Power BI like items and suppliers; read only under Settings › Customers; demo customers on the test site. A complaint picks its customer from its site's list (searchable); complaints typed before are linked by name when exactly one customer of the site matches, at start-up and after each sync, and the rest show "Not in customer list" until the customer is chosen.
- [x] Complaint files: several at once or a photo from the camera; PDF, images (JPEG, PNG, WebP, GIF, HEIC), Word, Excel, PowerPoint, e-mails (.eml, .msg) and text (.txt, .csv), recognised by their content, never HTML, SVG or scripts; images show as thumbnails with a viewer, PDFs open in a new tab, every file downloads with its name; removing follows the edit rule.
- [x] The supplier on the complaint form is a searchable list (number and name).
- [x] Dashboards: customer and item filters (searchable, like the others), a visible Clear filters button, a suppliers table (sortable, a row opens the supplier) and sections for complaints and NCRs: KPIs with the period before, trend by month, open now by status and age (0–30, 31–90, over 90 days), and the largest customers, suppliers, defect categories or defect types; every figure opens the register with the same filters; one CSV of both. The supplier page shows its NCRs and complaints (tiles and the open ones) with links to the registers; the scorecard has NCR and complaint columns.
- [x] The complaint and NCR registers keep their filters in the address (drill-down), with customer, "not in customer list", defect category, item and dates on complaints and defect type, item and dates on NCRs.
- [x] Test site: a change that only adds tables, columns or indexes is applied in place, so the test data survives this deploy; anything else still recreates.
- [x] After merging batch A: Settings › Master data › Customers (plain title and one line, 4 languages); the shared Clear filters button on the dashboards, the supplier pages (it also puts the period back, e.g. a month picked on the supplier page) and the complaint register; the global search finds customers in the customer list by number or name, per site: a result opens that customer's orders at its site and shows its complaints with a link to the complaint register filtered to the customer; the order page shows the complaint's customer as number and name.
- [x] Fixes: the customer picker on the complaint form takes the whole row and the inputs of a row line up when a label wraps (360 px); "Open now by status and age" never breaks a status mid-word (EN, DA, PL, IT); on a complaint the workflow buttons sit under the heading on a wide screen and, on a phone, the bar sits above the measured tab bar, so the Files card and its add buttons are never covered; file thumbnails keep their size on a phone.

## Round 5: mobile UX (2026-12-01)

- [x] R5-1 No zoom on a phone: every field has 16px text on phones and touch screens (iOS zooms into smaller fields), the viewport meta turns scaling off (`maximum-scale=1, user-scalable=no`; `viewport-fit=cover` left out, as the app only pads the bottom safe area), the page allows panning only (`touch-action: pan-x pan-y`, no double-tap zoom) and Safari's pinch gestures are cancelled (`lib/noZoom.ts`). Signature, photo annotation and sliders keep their own `touch-action: none`. Checked at 375 and 390 px: no page scrolls sideways on load.
- [x] R5-2 Back is an outlined button with a chevron (44 px high on a phone) and every detail page uses the shared `BackButton`: inspection, new inspection, CAPA, NCR, concession, complaint, self-inspection, order, supplier, checklist, document and the supplier portal's inspection, CAPA, NCR and self-inspection pages. It goes back in the app's history, else to the register.
- [x] R5-3 Destructive actions sit on the row of Back, on the right (`PageTopBar`), no longer beside submit or approve: Delete inspection, Delete CAPA, Withdraw (concession), Cancel the request (self-inspection), Delete draft and Delete checklist (checklist editor), Delete draft (document). Confirmations and permissions are unchanged. The inspection's bar at the bottom of a phone keeps only submit or the approval buttons.
- [x] R5-4 Filters behind "Show all filters" (`FilterBar`): the search field (or the period on a dashboard) stays in view, the other filters fold away; folded, the button counts the filters that are set and "Clear filters" stays in view. Folded by default; opened or folded is remembered in this browser. Inspections, defects, CAPA, NCR, concessions, complaints, self-inspections, orders, documents, audit log, dashboards (quality, cost of poor quality), suppliers and the supplier page. Rows with a single filter (supplier portal lists, the supplier cards' sort) stay as they are.
- [x] R5-5 Second approval: "Return" is "Send back" and "Give second approval" is "Submit approval" (EN/DA/PL/IT), with the hints, the decision label, the inspection status name, My work's empty text, the notification titles (also "CAPA sent back") and the e-mail and PDF report texts of the API. The dialogs open with the comment first and focused; on a phone every dialog is a bottom sheet of at most 85% of the screen that follows the visible part of the screen, so the comment and the pinned buttons stay above the keyboard. The concession and self-inspection decision dialogs also put the comment first.
