# Acceptance: requirements trace

Every requirement in `docs/BUILD_BRIEF.md`, checked against the code at the end of T22 (final
review). Status:

- **Done**: built and covered by tests or a walkthrough on the demo build.
- **Partly**: built, but a part is missing or it has not been tried against the real service.
- **Not done**: not built.
- **Changed by decision**: built differently from the brief, recorded in `docs/DECISIONS.md`.

"Tests" means the xUnit API tests (`tests/Dafa.Quality.Tests`, run in CI) or the web unit tests
(`src/web`, Vitest). Screens are named as in the English menu.

## Summary

| Status | Count |
|---|---|
| Done | 81 |
| Partly | 13 |
| Not done | 2 |
| Changed by decision | 5 |
| **Total** | **101** |

Partly and Not done, by importance for go-live:

1. **Production on Azure** (Partly): prepared, compiles and has unit tests, never deployed. No EF Core
   migration exists yet (go-live prerequisite).
2. **Entra ID sign-in**, **Entra group mapping** and **Entra External ID for suppliers** (three
   rows, Partly; the R3 supplier sign-in row counts it again): built and unit tested, not tried
   against a real tenant.
3. **SQL order source** (Partly): built and tested with SQLite, not tried against a site ERP; the
   network path from Azure to the ERP databases is not in the template.
4. **E-mail via SMTP or Graph** (Partly): built, not tried against a mailbox.
5. **IndexedDB safety net for drafts** (Not done): an answer given while the connection is down is
   not saved (the app says so).
6. **API sentences in four languages** (Partly): validation messages, conflict details, CAPA history
   details and automatic problem texts written by the API are English.
7. **On-time completion KPI** (Not done): inspections have no due date.
8. **Inspection status Closed** (Partly): the status exists and counts as finished everywhere, but
   nothing sets it; approved inspections stay Approved.
9. **Accessibility** (Partly): checked by hand on every screen (keyboard, focus, contrast tokens,
   44 px targets, 360 px); no automated audit (axe) and no screen-reader test.
10. **Installable PWA** (Partly): manifest and icons, no service worker.
11. **Checklist name in four languages** (Partly): item and section texts are translated; the
    checklist's own name has one language.
12. **Supplier record** (Partly): one contact e-mail, no site links (suppliers are group-wide).

Changed by decision: UI strings in typed TS files instead of JSON; admin screens in English; PDF made
on request instead of stored on approval; no PDF or CSV for suppliers; production schema by EF Core
migrations instead of EnsureCreated.

## 1. Repo layout and environment

| Requirement | Status | Where | Note |
|---|---|---|---|
| Solution layout `src/web`, `src/api/*`, `tests`, `infra`, `.github/workflows`, `docs` | Done | repository root | `Dafa.Quality.sln` at the root. |
| Reuse the dafa-contracts baseline, no contract domain | Done | whole repo | T22 removed the last contract leftovers (date helpers for notice periods, theme switch, `.gitignore` path, unused CSS). The design reference `docs/design/*.dc.html` still shows the contracts app; it is reference material only. |
| Frontend passes lint, test and build before a push; backend compiles and tests in CI | Done | `.github/workflows/ci.yml` | CI also lints the Bicep and reports vulnerable NuGet packages. |

## 2. Architecture

| Requirement | Status | Where | Note |
|---|---|---|---|
| Backend-for-frontend, cookie session, SPA served by the API with fallback | Done | `Program.cs` | Unknown `api/` paths answer 404 (tested), other paths serve the SPA. |
| Dev sign-in: demo-user picker + shared access code | Done | sign-in screen, `api/dev/*` | Code of at least 12 characters outside Development; rate limited; refused with production settings (T22). |
| Entra sign-in (Microsoft.Identity.Web OIDC + cookie) | Partly | `Auth/EntraAuthExtensions.cs` | Built, group/app-role mapping tested; not tried against DAFA's tenant. |
| Supplier sign-in with Entra External ID | Partly | `Auth/`, `/invite` | Invitation and binding rules tested; not tried against an External ID tenant. |
| `IOrderSource` Demo | Done | Settings › Orders | Seeded orders per site. |
| `IOrderSource` Sql, one read-only connection and query per site | Partly | `docs/ORDER_SOURCE.md` | Built and tested with SQLite; not tried against a site ERP. |
| `IFileStore` Local and AzureBlob (managed identity) | Done | `Providers/` | Path checks keep Local inside its root; AzureBlob unit-tested, not run against Azure. |
| `IEmailSender` Outbox | Done | Settings › System › E-mail outbox | Sandboxed preview. |
| `IEmailSender` Smtp or Graph | Partly | `SmtpEmailSender`, `GraphEmailSender` | Built; not tried against a mailbox. |
| `IReportRenderer` with PDFsharp-MigraDoc | Done | `Reports/` | |
| EF Core with Sqlite and SqlServer, portable model | Done | `Infrastructure/Data` | Decimal sums in memory for SQLite. |
| EnsureCreated + idempotent demo seed, only with Dev auth | Done | `Seed/` | Production uses migrations instead (see §9). |
| Background jobs hourly + "Run jobs now" | Done | Settings › System | Order sync every 15 min, others hourly or daily. |
| Audit of creates, updates, submit, approval, defects, CAPA, retention, sign-in, user changes | Done | Settings › Audit log | Append-only, before/after values, tests. |
| UI and PDF in EN/DA/PL/IT | Done | all Inspect and Manage screens, PDF | Admin screens English by decision (below). |
| UI strings in `i18n/*.json` | Changed by decision | `src/web/src/i18n/*.ts` | Typed TS dictionaries so a missing key fails the build. |
| Language chosen in the profile, default from the browser | Done | My settings | Numbers and dates follow the language (T22). |
| Admin texts (checklist items, defect names) per language with English fallback | Done | Checklists, Defect catalogue | |
| API sentences in the user's language | Partly | API problem details | Validation messages, conflict details, CAPA history details are English. |
| Admin screens translated | Changed by decision | Settings | English by decision; names users see are entered in four languages. |

## 3. Users, roles and access

| Requirement | Status | Where | Note |
|---|---|---|---|
| Sites DK, PL, IT, CN with legal entity, currency, time zone, order source key | Done | Settings › Sites and rates | |
| Roles Inspector, ProductionUser, QcManager, Admin, Management, Supplier; several per user | Done | Settings › Users | Flags enum. |
| Internal users scoped to sites; Management and Admin see all | Done | access service | IDOR tests per area. |
| Enforced server-side in one access service | Done | `AccessProfile`, `Guard`, supplier middleware | T22 review found no endpoint that filters only in the browser. |
| Internal users from Entra groups in production | Partly | `Auth:Entra:RoleMappings` | Tested with mapping rules; no real tenant. |
| External users maintained by Quality admins | Done | Settings › Users › Invite supplier user | |

## 4. Domain

| Requirement | Status | Where | Note |
|---|---|---|---|
| Site fields | Done | Settings › Sites and rates | |
| ProductType in 4 languages | Done | Settings › Product types | |
| Four built-in inspection types, non-deletable, plus admin types | Done | Settings › Inspection types | |
| Inspection type: needs approval, retention rule, linked order kind | Done | Settings › Inspection types, Data retention | |
| Production and purchase orders, read-only, synced | Done | New inspection › Order | |
| Manual order entry when not found | Done | New inspection | |
| Supplier: name, number, site links, contact e-mail(s), internal responsible | Partly | Settings › Suppliers | One e-mail field; site links are not modelled (suppliers are group-wide). |
| Checklist template: types, product types, Draft/Published/Retired, versions, snapshot | Done | Checklists | |
| Eight answer types incl. measurement with automatic pass/fail | Done | Checklist editor, inspection | |
| Item flags: required, photo on fail, help, criticality; texts per language | Done | Checklist editor | |
| Template name per language | Partly | Checklists | Item and section texts are translated; the checklist name has one language. |
| Sampling None, Fixed, Percent, 100 %, AQL (ISO 2859-1, levels I-III, normal/tightened, per severity) | Done | Checklist › Sampling | Same reference tests in C# and TS. |
| Inspection number `QC-YYYY-NNNNN` | Done | | |
| Inspection fields (type, site, order, snapshot, lot, sample, inspector, timestamps) | Done | inspection screen | |
| Status Draft → InProgress → Submitted → Approved/Returned | Done | inspection screen, Approvals | |
| Status Closed | Partly | | The status exists and counts as finished everywhere, but no action sets it. |
| Result Pass/Fail/ConditionalPass computed, override with comment | Done | Approvals | |
| Comments on inspections | Done | inspection screen | Return comment, override reason, item notes. |
| Photo: server + device time, uploader, link to answer or defect | Done | Photos | |
| Photo annotation: arrow, circle, rectangle, free draw, text; flattened copy | Done | Draw on photo | Rectangle and text added in T22. |
| Time stamp in the report image caption | Done | PDF | Server time and uploader under each photo. |
| Defect catalogue: category → type (code, names, default severity) | Done | Settings › Defect catalogue | |
| Defect: type, severity, quantity, description, photos, disposition | Done | Log defect | |
| Cost of poor quality: hours × site rate + materials (qty × price or amount), site currency + DKK | Done | Log defect, Settings › Exchange rates | |
| CAPA from a defect or inspection | Done | Defects, inspection, CAPA › New | Also standalone. |
| CAPA fields, actions with owner and due date, statuses Open → InProgress → Verification → Closed | Done | CAPA | |
| Supplier escalation with admin process text | Done | CAPA, Settings › CAPA | |
| Overdue CAPAs escalate to the QC manager | Done | CAPA reminders job | |
| Notifications in-app + e-mail: submitted, returned, failed, CAPA assigned, due in 3 days, overdue | Done | bell, outbox | Also "approved", supplier events. |
| RetentionRule per inspection type, N years, ReviewThenDelete/DeleteAutomatically/Keep | Done | Settings › Data retention | Master switch off by default. |
| Retention job lists due items, admin confirms, removes photos, keeps an audit stub | Done | Settings › Data retention | PDFs are not stored, so nothing to remove for them. |
| AuditEvent, OutboxMessage, AppUser with language, sites, roles, internal/external | Done | | |

## 5. Reports and dashboards

| Requirement | Status | Where | Note |
|---|---|---|---|
| Inspection PDF in EN/DA/PL/IT | Done | inspection › Report (PDF) | |
| PDF generated on approval / on submit | Changed by decision | inspection › Report (PDF) | Generated on request from the stored inspection; the same for an approved inspection, marked "Draft" before. |
| PDF content: brand header, order and lot, result, sampling, answers, defects with annotated photos, signatures, approver | Done | PDF | WebP photos are left out of the PDF. |
| PDF internal only | Done | | Suppliers cannot download it. |
| Dashboard filters: site, period, inspection type, product type, supplier | Done | Dashboards | In the URL. |
| First-pass yield and pass rate | Done | Dashboards › Quality | |
| Defects per 100 inspected units | Done | Dashboards › Quality | |
| Top-defect Pareto, defects by severity | Done | Dashboards › Quality | |
| Cost of poor quality by site, supplier, product | Done | Dashboards › Cost of poor quality | |
| Inspection lead time | Done | Dashboards › Quality | Plus approval wait. |
| On-time completion | Not done | | Inspections have no due date; needs a planned date per inspection or order. |
| Open/overdue CAPAs | Done | Dashboards › Quality (CAPAs card) | |
| Inspector workload | Done | Dashboards › Quality | |
| Supplier scorecard | Done | Dashboards › Suppliers | |
| Every chart exports CSV; register to Excel-compatible CSV | Done | Export CSV buttons | Semicolon, UTF-8 BOM, formula-safe. |
| Power BI reads the SQL database; readable names | Done | database | Plain table and column names; RUNBOOK step 4 describes a read-only group. |

## 6. Frontend

| Requirement | Status | Where | Note |
|---|---|---|---|
| dafa-contracts tokens, components and shell, primary `#00456c`, sidebar, tab bar under 720 px | Done | `src/web/src/styles`, shell | |
| Installable PWA | Partly | `manifest.webmanifest` | Manifest and icons; no service worker, so no offline start screen. |
| Inspect: My work, start by scan or search, step-through checklist, large targets | Done | My work, New inspection | |
| Camera capture | Done | Add photo | Opens the camera directly; on iOS and Android the same button cannot pick from the gallery (known gap). |
| Photo annotation, defect logging, signature, submit | Done | inspection screen | |
| Drafts auto-save to the server on every change | Done | inspection screen | Text and numbers when the field is left. |
| Drafts to IndexedDB as a safety net | Not done | | An answer given while offline is not saved; the app shows an error. |
| Manage: dashboards, register, approvals, CAPA, templates, defect catalogue, sites and rates, users, retention, audit log, outbox | Done | Manage, Settings | |
| Barcode/QR via `BarcodeDetector`, fallback `@zxing/browser` | Done | New inspection › Scan | |
| Full in-browser mock API | Done | `npm run build:demo` | |
| Keyboard accessible, visible focus, 4.5:1 contrast, skeletons, empty states | Partly | all screens | Checked by hand in T22 (EN/DA/PL, 1440/390/360 px); no automated or screen-reader audit. |
| Responsive down to 360 px, 44 px touch targets in Inspect | Done | all screens | No horizontal scroll found at 360 and 390 px in T22. |

## 7. Releases

| Requirement | Status | Where | Note |
|---|---|---|---|
| R1 Core | Done | T01–T15 | Gaps above (IndexedDB, Closed, on-time). |
| R2 Follow-up: CAPA, COPQ analytics, scorecard, advanced filters and exports | Done | T16–T18 | |
| R3 Supplier role and external sign-in | Partly | T19 | No real External ID tenant tried. |
| R3 Release of results to suppliers | Done | inspection › Share with supplier, CAPA escalation | |
| Supplier PDF/CSV | Changed by decision | | No PDF or CSV for suppliers: the report carries costs and other suppliers' data. |
| R3 Retention rules and job | Done | T20 | |
| R3 Audit reports | Done | Settings › Audit log, CSV | |
| R3 Azure Bicep for production | Done | `infra/main.bicep` | Compiles and lints in CI. |
| R4 batch F: re-inspection, AQL switching, second approvals, concessions, NCR | Done | Inspection › Follow-up, Suppliers › Sampling level, Approvals, NCR, Concessions, Settings › Approvals / Sampling switching / NCR board | Concession expiry is shown, not enforced; a discontinued supplier is a warning, not a block. Settings screens in English. |
| Test deployment on monsterasp.net | Done | `deploy-test.yml`, `docs/DEPLOY_TEST.md` | |

## 8. Production readiness (from T21)

| Requirement | Status | Where | Note |
|---|---|---|---|
| Production deployed to Azure | Partly | `deploy-prod.yml`, `docs/RUNBOOK.md` | Not deployed; the workflow skips until configured. |
| Production schema with EF Core migrations | Changed by decision | `Database:Schema=Migrate` | Brief says EnsureCreated; production refuses to start without migrations. The initial migration is a go-live prerequisite (needs the .NET SDK). |
| Security review | Done | `docs/SECURITY_REVIEW.md` | T22. |
