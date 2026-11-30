# Status and backlog

Build sessions: take the FIRST unticked task, finish it (definition of done in
`docs/BUILD_BRIEF.md` §8), tick it here with a one-line note, commit, push, then take the next.
Keep each commit green in CI. If a task is too big, split it here into sub-tasks first.

Working branch: `claude/project-thread-k3i8kx`. Pull request into `main` is merged by Rasmus.

## Backlog

### R0 Foundation
- [x] T01 Scaffold from dafa-contracts: solution `Dafa.Quality.sln`, Api/Core/Infrastructure/Tests projects renamed, contract domain removed, auth (Dev + Entra), access code, `/healthz`, EF Core with Sqlite/SqlServer, audit, outbox, background job host. CI and deploy-test workflows renamed to the new solution.
- [x] T02 Web scaffold from dafa-contracts: tokens, base CSS, components, shell (sidebar + phone tab bar, Inspect/Manage groups), sign-in flow, mock API skeleton, i18n framework with EN/DA/PL/IT files, PWA manifest + icons.

### R1 Core
- [x] T03 Domain + seed: sites, currencies, FX, hourly rates, users/roles/site scopes, product types, inspection types, suppliers, defect catalogue (demo data in 4 languages).
- [x] T04 Order source: `IOrderSource` Demo + Sql (per-site connection + query), sync job, orders API, order search/scan lookup.
- [x] T05 Checklist templates: model, versioning (draft/publish/retire), sampling incl. ISO 2859-1 AQL tables with unit tests, admin API.
- [x] T06 Template editor UI (Manage): sections, items, answer types, translations, sampling, publish.
- [x] T07 Inspections API: create from order, template matching, answers, result computation, submit, approve/return, numbering, access filter.
- [x] T08 Inspect UI (mobile-first): my inspections, start (search + barcode/QR scan), checklist step-through, auto-save, submit.
- [x] T09 Photos: upload via `IFileStore` (Local + AzureBlob), camera capture, annotation editor, flattened copy, timestamps.
- [x] T10 Defects: log defects with severity, disposition, photos and cost (hours × rate, materials) in Inspect; defect list in Manage.
- [x] T11 Approvals UI for QC managers + inspection register (filters, CSV export) + inspection detail.
- [x] T12 PDF report in EN/DA/PL/IT (MigraDoc) incl. annotated photos; generate on approval; download.
- [x] T13 Notifications: in-app bell + e-mail outbox, events per brief §4.
- [x] T14 Dashboards R1: pass rate / first-pass yield, defects per 100, Pareto, severity, lead time, workload; site/period/type filters; CSV export.
- [x] T15 Test deployment ready: deploy-test workflow green, `docs/DEPLOY_TEST.md` for monsterasp.net, demo walkthrough in README.

### R2 Follow-up
- [x] T16 CAPA model + API (actions, owners, due dates, statuses, escalation job, supplier escalation process text).
- [x] T17 CAPA UI (list, detail, from defect, my actions on phone; put CAPA back in the navigation).
- [ ] T18 Cost of poor quality analytics + supplier scorecard + advanced filters.

### R3 External and compliance
- [ ] T19 Supplier role: external users managed by Quality admins, invite flow (Dev mode: picker; prod: Entra External ID), release of inspections/CAPAs to suppliers, supplier-scoped access.
- [ ] T20 Retention rules + job + admin review/confirm, audit log UI and export.
- [ ] T21 Azure production Bicep (App Service, Azure SQL Entra-only, Blob, Key Vault, App Insights) + `docs/RUNBOOK.md`.
- [ ] T22 Final review pass: accessibility, phone layouts at 360px, translations complete, security review.

## Known gaps after Release 1

Checked against the R1 scope in `docs/BUILD_BRIEF.md` and the code at the end of T15.

- Dashboards: no product type or supplier filter, no on-time completion (inspections have no due
  date), no cost of poor quality on the dashboard (T18). The CSV export holds the monthly trend, the
  sites and the totals; Pareto, severity, results and workload are on screen only.
- No IndexedDB safety net for drafts (brief §6): answers save to the server item by item (text and
  numbers when the field is left); an answer given while the connection is down is not saved (the
  app shows an error).
- Drawing on photos has circle, arrow and pen; the brief also names rectangle and text.
- Audit log: sign-ins are not recorded (inspections, photos, signatures, defects, CAPAs,
  checklists, reference data and order sync are).
- Internal users: no screen to give roles and sites, and no mapping from Entra groups. With
  `Auth:Mode=Entra` only `Auth:BootstrapAdmins` get a role (Admin); everyone else is signed in with
  no access. Needed before go-live (with T21 at the latest).
- Language: sentences written by the API (validation messages in forms, conflict details) are in
  English for every user; the app's own texts on the Inspect side are translated. Sign-in screens
  other than the access code (Entra, "no access", start-up errors) are English. Admin screens
  (Settings, checklist editor) are English by decision.
- Production infrastructure (`infra/main.bicep`) is still the dafa-contracts skeleton (T21).

## Log
- 2026-11-30: T17 done. CAPA is back in the navigation (Manage › CAPA) with a badge: CAPAs waiting for verification for QC managers and admins, else the user's own open CAPAs and actions; on a phone CAPA is reached from My work (tile with the same count and a "My CAPAs" list), the tab bar keeps four tabs. Register `/capa`: search, filters site, status (default "Not closed"), severity, responsible (incl. "Mine"), overdue; table on desktop, cards on phones; CSV export; "New CAPA" for QC managers and admins (site, title, problem, severity, responsible of the site, due date, supplier). Detail `/capa/:id`: number, status, severity, overdue mark, problem and root cause, source inspection and defect, supplier, actions grouped as containment/corrective/preventive with add, edit, mark done (with note), reopen and delete, "before you can send it to verification" list, start / send to verification / close as effective / send back driven by the API's `can` block, edit dialog with responsible and due date for QC managers, supplier escalation (flag, their reference, the admin's process text in the reader's language with Copy), history in the reader's language, delete while open; 409 reloads with a message, 400 errors show at the fields. Raise CAPA from a defect: in the inspection's Defects card and defect dialog, and in Manage › Defects (new CAPA column); a defect with a CAPA links to it instead. Settings › CAPA: escalation text in four languages. All new texts in EN/DA/PL/IT. Demo: the DK CAPA is linked to a demo defect in the demo build, and each demo CAPA starts its history with "Created" (as on the server).
- 2026-11-29: T16 done (API and web API contract; screens follow in T17). CAPAs `CAPA-YYYY-NNNNN` raised by QC managers/admins from a defect (site, inspection, supplier, severity, title and problem prefilled), from an inspection or standalone; owner (internal responsible) and due date; root cause; containment/corrective/preventive actions each with owner and due date, done by the action owner, the CAPA owner or a QC manager; status Open → In progress → Verification (needs root cause, a corrective or preventive action, all actions done) → Closed by a QC manager of the site with a verification of effectiveness, or sent back with a comment; supplier escalation flag and reference with an admin-maintained process text in four languages; version concurrency (409); audit trail per CAPA (also returned in the detail) and "CAPA raised" on the inspection; list with filters (site, status, owner, mine, overdue, severity, supplier, inspection, defect, dates, search), CSV export; delete only while open. Notifications in the recipient's language, never to the actor: assigned, action assigned, sent to verification, sent back, closed; hourly "CAPA reminders" job: due within 3 days (owner, action owners) and overdue (owner plus the site's QC managers; action owner plus CAPA owner), once per due date. Five demo CAPAs in every status (linked to a demo defect when the history seed ran). Mock API mirrors all of it. Photo and signature add/delete (and drawing) are now audited. New tables Capas and CapaActions: the test site is recreated on the next deploy.
- 2026-11-29: T15 done. `docs/DEPLOY_TEST.md` (test site for the owner and the developer: what it is, secrets and variables, deploy and re-run, diagnostics incl. the Web Deploy endpoint mix-up and .NET 10/bitness, when test data is wiped, settings of note, files, go-live pointer). README describes Release 1, local run and a 15-minute demo walkthrough. My work lists the user's open inspections (in progress and returned) and, for QC managers, the number waiting for approval. Inspect side translated where it was not: the "before you can submit" list (worded in the browser from the inspection), toasts and error states, dialogs, photo colour, access-code form. CAPA left the navigation until T17. Outbox e-mails can be opened (HTML in a sandboxed frame or text). Known gaps listed above. Merging this branch recreates the test database (schema changes in T13/T14).
- 2026-11-29: T14 done. Manage › Dashboards (QC managers: their sites; Management and Admin: all): KPI tiles with change against the previous period of equal length and the good direction coloured (inspections completed, pass rate, first-pass yield, defects per 100 units, lead time, approval wait, open now), monthly trend (metric switch, table view), defect Pareto (top 10 + other, cumulative %), result and severity splits, site comparison, inspector workload; filters period (30/90 days, 6/12 months, year to date), site, inspection type; CSV export (trend + sites + totals). API `GET api/dashboards/quality` (+ `/export`) with the KPI maths as one pure function mirrored in TS with the same reference cases. New `Inspection.ReturnCount` (schema change: the test site is recreated). Demo history (~110 inspections over six months) in the demo build and, with `Seed:DemoHistory=true`, on the test site. Gaps: product type and supplier filters, on-time completion (no due dates yet) and cost of poor quality follow in T18.
- 2026-11-29: T13 done. Inspection notifications in-app and as outbox e-mails, in each recipient's language (EN/DA/PL/IT), never to the person who acted: submitted for approval (site QC managers), returned (inspector, with the comment), approved (inspector, with the result), failed (site QC managers other than the approver and the inspector; also on submit for types without approval). E-mails have a text body and an HTML alternative (order, item, site, type, supplier, inspector, result, comment, button to the inspection, approvals link), links from `App:BaseUrl` (deploy-test sets it from MONSTERASP_SITE_URL). Bell icons per kind, notifications refresh after submit/approve/return; demo mode behaves the same. CAPA events follow with T16.
- 2026-11-29: T12 done. PDF inspection report (A4, PDFsharp-MigraDoc 6.2, embedded Liberation Sans) in EN/DA/PL/IT, chosen per download (default: the reader's language): facts, result with AQL counts, checklist per section with answers by type, defects with cost and total, annotated photos two per row, signatures, page x of y, times in the site's time zone. Generated on request for any status; drafts are marked "Draft, not approved". Unreadable/WebP images are skipped. Download button with language choice on the inspection screen; demo mode returns a placeholder PDF.
- 2026-11-29: T11 done. Approvals page for QC managers (submitted inspections at their sites) with a badge in the navigation, refreshed every minute. Register: My open / All with filters (site, type, status, result, dates, search), CSV export (semicolon, UTF-8 BOM, formula-safe, max 10,000 rows), phone card list. The inspection screen doubles as the read-only detail.
- 2026-11-29: T10 done. Defects: log from a failed item or the inspection (catalogue type, own text, severity, quantity, disposition, hours × site rate + materials, live cost in site currency and DKK, photos on the defect); QC managers can still change them while approving. Manage › Defects list with filters and totals in DKK. Defects count toward the AQL result. Field "(optional)" now translated.
- 2026-11-29: T09 done. Photos on items and on the inspection (camera or file, shrunk to 1600 px, device and server time), viewer, drawing on photos (circle, arrow, pen; red/yellow; undo) stored as JSON plus flattened image, signature pad with name. Photo/Signature items and photo-on-fail are satisfied by these. API endpoints with access checks and tests; demo mode keeps files in memory.
- 2026-11-29: T08 done. Inspect screens: new inspection (type, order search or camera scan via BarcodeDetector/ZXing, entry by hand, checklist match, lot size), run screen (answers save per item, progress, limits, severity on fail, AQL counts and computed result, missing list, submit, approve with override/return for QC managers, delete), My open / All list. All screens in EN/DA/PL/IT. Photo and signature capture follow in T09.
- 2026-11-29: T07 done. Inspections API and demo mode: start from order or by hand, answers with per-type judging, AQL counts and result, missing list, submit/approve (override with comment)/return, version concurrency, QC-YYYY-NNNNN numbers. Critical AQL is zero-acceptance on the main sample.
- 2026-11-29: T06 done. Checklists list and editor (Manage): general, inspection/product types, sampling with live ISO preview, sections and items (8 answer types, limits, choices, help, photo on fail, severity), translations per text, publish/new version/copy/retire/delete draft. Read-only view for published versions.
- 2026-11-29: T05 done. Checklist templates: content model (8 answer types, 4 languages), draft/publish/new version/retire/copy, matching by inspection and product type, ISO 2859-1 single sampling (levels I-III, normal/tightened, AQL 0.010-10) in C# and TS with the same reference tests, demo checklists.
- 2026-11-29: T04 done. IOrderSource (Demo, Sql per site), sync job (15 min), orders search/scan lookup API, admin status and sync now (Settings > Orders), docs/ORDER_SOURCE.md. Deploy workflow logs the Web Deploy endpoint shape.
- 2026-11-29: T03 done. Quality domain model (orders, templates, inspections, answers, photos, signatures, defects, sequences), reference data API with admin audit, Settings screens (sites and rates, inspection types, product types, defect catalogue, suppliers, FX rates, system). API tests fixed to pass settings before host build.
- 2026-11-29: T01+T02 done. Backend foundation (auth Dev/Entra, sites, users, audit, outbox, notifications, jobs, Local/AzureBlob file store, schema fingerprint with test-site recreate). Web foundation (shell with Inspect/Manage, sign-in, i18n EN/DA/PL/IT, PWA manifest, system settings page, mock API). Feature pages are placeholders until their tasks.
- 2026-11-29: Scope agreed with Rasmus; brief written. GO given for full scope; test hosting on monsterasp.net.
