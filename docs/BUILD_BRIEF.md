# DAFA Quality Control — build brief (source of truth for every build session)

Quality control and inspection web app for DAFA Group production sites (DK, PL, IT, CN).
Browser app that works well on desktop PC and on phones/tablets. First deployment is a
**TEST environment with test data only** on monsterasp.net (ASP.NET Core + MSSQL). Production
later moves to Azure (App Service, Azure SQL, Blob Storage, Entra ID).

Read this file, `docs/STATUS.md` and `docs/DECISIONS.md` before writing code. Record every
deviation from this brief in `docs/DECISIONS.md` (append-only, one line per decision).

The technical baseline (stack, auth modes, CI, test deployment, design tokens and components) is
reused from the sibling repo `rasmusedelgaard-collab/dafa-contracts` (public). Copy and adapt
from it rather than reinventing; do not copy its contract domain.

## 1. Repo layout

```
/src/web                        React 19 + TypeScript + Vite SPA (installable PWA)
/src/api/Dafa.Quality.Api       ASP.NET Core .NET 10 host: API + serves the SPA from wwwroot
/src/api/Dafa.Quality.Core      domain, application services, interfaces
/src/api/Dafa.Quality.Infrastructure  EF Core, providers (test and production implementations)
/tests/Dafa.Quality.Tests       xUnit tests
/infra                          Bicep for Azure production (later)
/.github/workflows              CI + deploy to the monsterasp.net test site
/docs                           brief, decisions, status, runbook, design reference
Dafa.Quality.sln                at repo root
```

Environment limit: build sessions have Node 22 but usually NO .NET SDK. GitHub Actions compiles
and tests the backend. Write conservative, idiomatic C#, re-read files to check usings and
signatures, use well-known packages with explicit versions, and check CI results after pushing.
The frontend must pass `npm run lint`, `npm test` and `npm run build` locally before a push.

## 2. Architecture

- Backend-for-frontend: the browser talks only to the .NET API (cookie session). SPA served by
  the API with SPA fallback.
- Every external dependency sits behind an interface in Core with a test and a production
  implementation chosen by configuration:

| Concern | Interface | Test mode (default) | Production mode |
|---|---|---|---|
| Sign-in, internal | auth scheme | `Auth:Mode=Dev` demo-user picker + shared access code | `Entra` (Microsoft.Identity.Web OIDC + cookie) |
| Sign-in, external suppliers (R3) | auth scheme | Dev picker | Microsoft Entra External ID (invite by e-mail, user sets password) |
| Production and purchase orders | `IOrderSource` | `Demo`: seeded orders per site | `Sql`: one read-only SQL connection per site, configurable query/view per site |
| Files (photos, PDFs) | `IFileStore` | `Local`: `App_Data/files` | `AzureBlob` (managed identity) |
| E-mail | `IEmailSender` | `Outbox`: rows in DB, visible to admins | `Smtp` or `Graph` |
| PDF | `IReportRenderer` | PDFsharp-MigraDoc (MIT) in both modes | same |

- Database: EF Core, `Database:Provider` = `Sqlite` (local) or `SqlServer` (monsterasp MSSQL,
  Azure SQL). `EnsureCreated` + idempotent demo seeder guarded by `Seed:DemoData=true` (only in
  Dev auth mode). Keep the model portable across both providers (same rules as dafa-contracts:
  Guid FKs without navigation cascades, decimals summed in memory where Sqlite cannot).
- Background jobs (order sync, notifications, CAPA overdue escalation, retention) run in a
  `BackgroundService` hourly plus an admin "run jobs now" action.
- Audit: every create, update, submit, approval, defect, CAPA change, retention action, sign-in
  and user change writes an `AuditEvent`.
- Localization: UI and PDF reports in English, Danish, Polish and Italian. UI strings in
  `src/web/src/i18n/{en,da,pl,it}.json`; user picks the language in the profile (default from
  browser). Admin-maintained texts (checklist items, defect names) have per-language fields with
  English as the fallback.

## 3. Users, roles and access

Sites (seed): Denmark (DAFA A/S), Poland (DAFA Polska sp. z o.o.), Italy (DAFA Italia S.r.l.),
China (DAFA Sealing Technology (Tianjin) Co., Ltd.). Each site has its own local currency
(DKK, PLN, EUR, CNY) and its own order source connection.

Roles (a user can hold several):
- `Inspector` — performs inspections at their sites.
- `ProductionUser` — performs in-line checks, views results for their sites.
- `QcManager` — approves inspections, owns CAPAs, sees all data for their sites.
- `Admin` — the QC department: templates, defect catalogue, sites, rates, retention, external users.
- `Management` — read-only dashboards and reports across sites.
- `Supplier` (R3, external) — sees only inspections, defects and CAPAs released to their supplier.

Access: internal users are scoped to one or more sites; everything inside a site is visible.
`Management` and `Admin` see all sites. Enforced server-side in one access service; never filter
only in the frontend. Internal users are maintained by IT (Entra groups mapped to roles/sites in
production); external users are maintained by Quality (admins) in the app.

## 4. Domain

- **Site**: name, code, legal entity, country, currency, timezone, order source key.
- **ProductType** (admin): name (4 languages), code.
- **InspectionType**: Incoming goods, In-line, Final, Outgoing/dispatch (seeded, non-deletable)
  plus admin-defined types (e.g. First article, Audit). Each type has: needs approval (bool),
  default retention rule, linked order kind (Production order | Purchase order | None).
- **ProductionOrder / PurchaseOrder** (read-only, synced by `IOrderSource`): orderNo, siteId,
  itemNo, itemName, productTypeCode?, quantity, unit, customerName? / supplierName?, plannedStart,
  plannedEnd / expectedDate, status. Inspections link to an order; manual entry allowed if not found.
- **Supplier**: name, number, site links, contact e-mail(s), internal responsible user.
- **ChecklistTemplate** (admin): name, inspection type(s), product type(s) (null = any), status
  Draft | Published | Retired, version number. Publishing freezes a version; inspections keep a
  snapshot of the version they used. Sections → items. Item answer types: `PassFail`
  (+ not applicable), `Measurement` (nominal, min, max, unit → automatic pass/fail), `Number`,
  `Text`, `SingleChoice`, `MultiChoice`, `Photo`, `Signature`. Item flags: required, photo
  required on fail, help text, criticality. Texts per language.
- **Sampling** per template: `None`, `Fixed n`, `Percent`, `Hundred percent`, `AQL`
  (ISO 2859-1 single sampling, inspection level I/II/III, normal or tightened, AQL value per
  severity Critical/Major/Minor). Sample size and accept/reject numbers computed from lot size.
- **Inspection**: number `QC-YYYY-NNNNN`, type, site, order link, template version snapshot,
  lot size, sample size, inspector, started/submitted/approved timestamps, status
  `Draft → InProgress → Submitted → (Approved | Returned) → Closed`, result `Pass | Fail |
  ConditionalPass` (computed from answers and defects vs. AQL; QC manager may override with
  comment), answers, photos, defects, signatures, comments.
- **Photo**: file key, taken at (server timestamp + device timestamp), uploader, linked
  answer/defect, annotations (JSON shapes: arrow, circle, rectangle, free draw, text) and a
  flattened annotated copy for reports. Time stamp burnt into the report image caption.
- **DefectCatalogue** (admin): category → defect type (code, name per language, default severity).
- **Defect** (on an inspection): type, severity Critical/Major/Minor, quantity, description,
  photos, disposition `Accept | Rework | Hold | Reject | Scrap | ReturnToSupplier`, cost of poor
  quality: hours × site hourly rate (admin maintains rate per site) + materials (quantity × unit
  price or a direct amount), in site currency with DKK conversion (admin FX table).
- **CAPA** (R2): created from a defect or inspection; title, problem, root cause, containment,
  corrective and preventive actions (each with owner and due date), status
  `Open → InProgress → Verification → Closed`, internal responsible, optional supplier
  escalation (internal responsible escalates; process text maintained by admin and shown in the
  app). Overdue CAPAs escalate to the QC manager.
- **Notifications**: in-app (bell) and e-mail for: inspection submitted for approval, inspection
  returned, inspection failed, CAPA assigned, CAPA due in 3 days, CAPA overdue.
- **RetentionRule** (R3): per inspection type, keep N years after close, action
  `ReviewThenDelete | DeleteAutomatically | Keep`; job lists due items, admin confirms; deletion
  removes photos and PDFs and keeps an audit stub.
- **AuditEvent**, **OutboxMessage**, **AppUser** (internal/external, language, sites, roles).

## 5. Reports and dashboards

- Inspection PDF (generated on approval, or on submit for types without approval), in the
  language chosen when generating (EN/DA/PL/IT): header with DAFA brand, order and lot data,
  result, sampling, checklist answers, defects with photos (annotated copy + timestamp),
  signatures, approver. Internal distribution only.
- Built-in dashboards (filters: site, period, inspection type, product type, supplier):
  first-pass yield and pass rate, defects per 100 inspected units, top-defect Pareto, defects by
  severity, cost of poor quality (hours, materials, total DKK) by site/supplier/product, inspection
  lead time and on-time completion, open/overdue CAPAs, inspector workload, supplier scorecard.
  Every chart exports to CSV; the inspection list exports to Excel-compatible CSV.
- Power BI reads the SQL database directly; keep table and column names readable.

## 6. Frontend

- Reuse dafa-contracts tokens, base CSS and components (`src/web/src/styles`, `components`,
  `shell`). Same look: primary `#00456c`, light sidebar on desktop, bottom tab bar under 720px.
- Two areas in one app:
  - **Inspect** (mobile-first, also works on desktop): My inspections, start inspection (scan
    barcode/QR of order or search), step-through checklist with large touch targets, camera
    capture, photo annotation, defect logging, signature, submit. Drafts auto-save to the server
    on every change and to IndexedDB as a safety net.
  - **Manage** (desktop-first): dashboards, inspection register, approvals, CAPAs, templates
    editor, defect catalogue, sites and rates, users (external), retention, audit log, outbox.
- Barcode/QR scanning via the browser camera (`BarcodeDetector` where available, fallback
  library `@zxing/browser`).
- Full in-browser mock API (`VITE_API_MODE=mock`) so the UI is demoable without backend, same as
  dafa-contracts.
- Quality bar: keyboard accessible, visible focus, 4.5:1 contrast, skeletons, empty states,
  responsive down to 360px, touch targets at least 44px in Inspect.

## 7. Releases (build order; all in scope)

- **R1 Core**: scaffold, auth (Dev/Entra), sites, order source (Demo + Sql), inspection types,
  product types, checklist templates with versioning and sampling incl. AQL, inspections end to
  end on mobile, photos with annotation, defects with cost, approval by QC manager, PDF in 4
  languages, notifications (in-app + e-mail outbox), core dashboards, audit, test deployment.
- **R2 Follow-up**: CAPA workflow and escalation, cost of poor quality analytics, supplier
  scorecard, advanced dashboard filters and exports.
- **R3 External and compliance**: supplier role and external sign-in (Entra External ID; Dev
  picker in test), release of results to suppliers, retention rules and job, audit reports,
  Azure Bicep for production.

## 8. Definition of done per task

Code complete, self-reviewed, frontend lint/test/build green locally, backend compiles and tests
green in CI, `docs/STATUS.md` updated (task ticked, what was built, known gaps), decisions logged.
