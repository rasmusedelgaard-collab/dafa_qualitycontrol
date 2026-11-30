# Decisions (append-only, one line per decision)

## Scope (2026-11-29, with Rasmus)
- Build instead of buy: SaaS judged too expensive; no system today (Word, PDF, Excel).
- Stack reused from dafa-contracts: React 19 + Vite SPA, ASP.NET Core .NET 10, EF Core, Sqlite/SQL Server; Azure App Service + Azure SQL + Blob + Entra ID in production.
- Test hosting on monsterasp.net with Dev sign-in and test data only; Azure later.
- Always online at the sites: no offline mode; drafts auto-save to the server and IndexedDB as a safety net.
- One app with two areas: Inspect (mobile-first) and Manage (desktop-first).
- Inspections link to production orders (incoming goods: purchase orders), read-only from one SQL database per site; no ERP write-back.
- Languages: UI and PDFs in English, Danish, Polish, Italian.
- PDFs are internal only; customers get no login.
- Suppliers get external login (R3); recommended Entra External ID instead of a home-built password store.
- Admins = QC department; internal users maintained by IT, external users by Quality.
- PDF library: PDFsharp-MigraDoc (MIT) instead of QuestPDF (commercial licence required above USD 1m revenue).
- Delivery in three releases R1/R2/R3, all in scope; DK is the first site to test.

## Foundation (2026-11-29)
- UI strings live in typed TS dictionaries `src/web/src/i18n/{en,da,pl,it}.ts` (not JSON) so a missing or misspelled key fails the type check; English is the fallback.
- Test site schema: EnsureCreated + a stored fingerprint of the create script. With `Database:RecreateOnModelChange=true` (set only by deploy-test) all tables are dropped and recreated when the model changes, so test data is reset on such deploys. Production needs real migrations (T21).
- Roles are a flags enum stored as int; a new Entra user gets no roles until IT/admin assigns them.
- Supplier users and site scope are part of AppUser from the start (IsExternal, SupplierId, UserSites) so R3 needs no reshaping.

## Reference data (2026-11-29, T03)
- The admin Settings screens are in English only for now; names that users see (inspection types, product types, defects) are entered in all four languages and fall back to English. Translating the admin screens is a T22 item if Quality asks for it.
- Lookups (sites, types, suppliers, defect catalogue, FX, users) load once per session and refresh after each admin save, so inspection screens do not refetch them.

## Checklists and sampling (2026-11-29, T05)
- A checklist family has at most one draft and one published version; publishing retires the previous version. Inspections keep a copy of the version they used.
- AQL sampling follows ISO 2859-1 single sampling (Table I, II-A normal, II-B tightened) for AQL 0.010 to 10. One sample per inspection: the largest sample size of the major/minor plans; each is judged on its own accept/reject numbers. Critical nonconformities are zero-acceptance (Ac 0, Re 1) on that sample, so a small critical AQL does not multiply the sample size; a critical-only template uses the critical plan's sample. Switching rules (normal/tightened/reduced) are not automated; the template chooses normal or tightened. The QC department should spot-check the plans against their copy of the standard before go-live.

## Inspections, photos and signatures (2026-11-29, T07–T09)
- "Can submit" is a permission; readiness is the `missing` list. The Submit button is disabled while anything is missing.
- Photos are shrunk in the browser to at most 1600 px (JPEG) before upload: phone photos drop from 3–8 MB to ~300 KB, which matters on weak warehouse Wi-Fi. The server accepts JPEG, PNG and WebP by their first bytes, max 15 MB, max 200 per inspection.
- Two time stamps per photo: the device time (as the browser reports it) and the server upload time. Only the server time is trusted.
- Drawing on a photo never changes the original. The drawing is kept as JSON (so it can be edited) plus a flattened JPEG for reports.
- One signature per signature item; signing again replaces it. The signer's name defaults to the signed-in user and can be changed (e.g. a supplier's driver signing on the inspector's phone).
- A Photo or Signature item is answered by having a photo or signature; removing the last one un-answers it.

## Defects and cost (2026-11-29, T10)
- Cost of poor quality per defect = hours × the site's hourly rate + materials (quantity × unit price, or an amount). The rate is fixed when the defect is logged, so later rate changes do not rewrite history.
- Amounts are kept in the site currency and in DKK (FX from Settings at the time of saving). A currency without an FX rate gives DKK 0 until an admin adds it.
- A logged defect replaces the implicit count of the failed item it belongs to (no double counting).
- The inspector changes defects while the inspection is open; the QC manager can still change them (e.g. the disposition) while approving. Deleting a defect keeps its photos on the inspection.

## Register and approvals (2026-11-29, T11)
- CSV export is semicolon-separated UTF-8 with BOM so Excel in Denmark, Poland and Italy opens it without the import wizard. Cells starting with = + - @ are prefixed with ' (formula injection). Max 10,000 rows per export; times in UTC.
- A QC manager can approve inspections they performed themselves. Segregation of duties can be switched on later if audit requires it.

## PDF reports (2026-11-29, T12)
- Reports are generated on request from the stored inspection, not stored as files: an approved inspection can no longer change, so its report is always the same, and a report of an inspection that is not approved yet is clearly marked "Draft, not approved". (The brief's "generate on approval" is met by this: the approved report is available at any time.)
- Any of the four languages can be chosen per download; the default is the reader's own language.
- The font Liberation Sans (SIL OFL 1.1) is embedded, so the PDF looks the same on Windows hosting, Azure and Linux and covers Danish, Polish and Italian characters. PDFsharp's font resolver is global and resolves every family to it.
- Photos use the annotated (drawn-on) version when there is one; at most 60 photos per report. Unsupported (WebP) or unreadable images are left out instead of failing the report; if rendering with images still fails, the report is rendered without images.
- Times in the report are shown in the site's time zone (named in the footer), UTC if the zone is unknown on the host.

## Notifications and e-mail (2026-11-29, T13)
- Events (brief §4, R1 part): submitted for approval → the site's QC managers; returned → the inspector; failed → the site's QC managers. Added "approved" → the inspector (not in §4, but the inspector otherwise never learns the outcome). CAPA events (assigned, due in 3 days, overdue) come with T16 as their own notifier on the same NotificationService.
- The person who acted is never notified. A failed result is not sent separately to the inspector, who already gets the approval with the result. Management and admins without a site are not notified (dashboards cover them).
- "Failed" means the final result is Fail: on approval as Fail, or on submit for a type without approval. A submitted Fail waiting for approval is only the approval request (it states the result).
- Texts are written per recipient in their profile language; result names and labels reuse the PDF report wording (ReportTexts). No per-user e-mail switch: §4 does not ask for one.
- E-mails are plain HTML with inline styles plus a text body (SMTP sends both as alternatives); no attachments. Links are absolute when `App:BaseUrl` is set (deploy-test sets it from MONSTERASP_SITE_URL), else relative. Adding `Outbox.HtmlBody` changes the schema, so the test site is recreated on that deploy.
- E-mails stay in the outbox in test mode; the existing "Send e-mails" job sends them with Smtp. No new infrastructure.

## Dashboards (2026-11-29, T14)
- Scope: who sees what follows the inspection rules. QC managers, Management and Admin open dashboards; QC managers see only their sites (asking for another site is 403); inspectors and production users get 403.
- Period: whole UTC days, both ends inclusive, default the last 90 days, at most 24 months (732 days). The previous period is the same number of days immediately before; the tiles compare against it. Rows are loaded with a narrow projection and aggregated in memory (SQLite cannot sum decimals).
- **Completed inspection**: status Approved (or Closed) with an approval time. The date that places it in a period or month is the approval time (`ApprovedAt`); for types without approval this is the submit time. Drafts, in-progress, submitted and returned inspections are never in the KPIs, only in the workload.
- **Inspections completed** = number of completed inspections in the period.
- **Pass rate** = completed with final result Pass or Conditional pass ÷ completed × 100, one decimal. The final result includes a QC manager's override.
- **First-pass yield** = completed with final result Pass that were never returned (`ReturnCount` = 0) ÷ completed × 100. Conditional pass is not first-pass (it needed a deviation).
- **Defects per 100 units** = sum of defect quantity ÷ units inspected × 100, two decimals, over completed inspections that have units. Units inspected = sample size, or lot size when the checklist has no sampling; inspections with neither (no sampling, lot size 0) are left out of both numerator and denominator. Failed checklist items without a logged defect are not counted (they have no quantity).
- **Lead time** = mean hours from start (`CreatedAt`) to completion, over completed inspections. Shown in hours, or days from 48 h.
- **Approval wait** = mean hours from the last submission (`SubmittedAt`, overwritten by a resubmit) to approval, over completed inspections a QC manager approved (types without approval are left out, so they do not pull the mean to zero).
- **Open now** (not limited to the period, but to the site and type filters): Draft/In progress, Submitted (waiting for approval), Returned.
- **Trend**: the same KPIs per calendar month (UTC) of the approval date; months at the edges hold only the days inside the period.
- **Pareto, severity, results**: defects of the inspections completed in the period. Pareto ranks defect types by quantity (then count), shows the top 10 and sums the rest as "Other types"; defects without a catalogue type form one "Not in catalogue" row. Cumulative % is of the total quantity; the bars of the types that start before 80 % are highlighted.
- No data gives null ("–"), never 0 %. Rates and averages are rounded half away from zero; C# (`DashboardMath`) and TypeScript (`lib/kpi.ts`) share the same reference test cases.
- Whether an inspection was returned did not survive a resubmit (the return comment is cleared), so `Inspection.ReturnCount` was added and is incremented by every return. This is a schema change: the test site's database is recreated on the next deploy (`Database:RecreateOnModelChange`). Inspections returned before this change cannot be told apart, which only matters on the test site.
- CSV export: same conventions as the register (semicolon, UTF-8 with BOM, formula-safe, invariant numbers). One table with a `Table` column (Month, Site, Total, Previous period) so it filters in Excel; Pareto and splits are on screen only.
- Charts are plain HTML/CSS bars with the values as text (and a table view for the trend), no chart library; status colours only for results and severity. Trend shows one metric at a time (no dual axes).
- Demo history: the demo build and, with the new setting `Seed:DemoHistory=true` (set by the deploy-test workflow; off in appsettings and in tests), the API seed six months of finished inspections (about 110 across the four sites, with defects, overrides, returns and some open work) while the inspection table is empty. Numbers continue the yearly sequence.
- Not in R1: product type and supplier filters, on-time completion (inspections have no due date yet), open/overdue CAPAs (T16–T17), cost of poor quality and supplier scorecard (T18).


## Release 1 wrap-up (2026-11-29, T15)
- My work shows the user's own open inspections (in progress and returned, latest five) and, for QC managers, the number waiting for approval, reusing the register and Approvals-badge queries. No new API.
- The "before you can submit" lines are worded in the browser, in the user's language, from the inspection (same rules as `InspectionRules.Missing`). The API's English list stays the source of truth for whether Submit is enabled; if the two disagree, the API's lines are shown.
- Fixed error sentences of the app (offline, stale, throttled, session ended, generic) are translated where the toast is raised; sentences written by the API stay English (translating them needs message codes in the API; a T22 item if inspectors ask for it).
- CAPA is removed from the navigation until T17 builds it; `/capa` keeps a translated placeholder so old links do not break.
- Admins can open an outbox e-mail: the HTML version in a sandboxed iframe (no scripts, forms or navigation), or the text version.

## CAPA (2026-11-29, T16)
- Statuses follow the brief: Open → InProgress → Verification → Closed. Verification can send a CAPA back to InProgress with a comment (kept as `ReturnComment`). There is no "cancelled" status: a CAPA raised by mistake can be deleted while it is Open and no action is done (QC manager; the audit keeps a stub). Closed is final (no reopen); a recurrence gets a new CAPA.
- Containment, corrective and preventive actions are one list of actions with a kind, each with its own owner and due date (brief: "each with owner and due date"); the root cause is one text on the CAPA. Sending to verification needs a root cause, at least one corrective or preventive action, and every action done.
- Who does what: QC managers and admins of the site raise CAPAs, change the owner and due date, verify and close, and delete open ones. The owner edits the content (title, problem, root cause, severity, supplier fields), manages actions, starts and sends to verification. An action's owner can mark their own action done. Everyone internal who can see the site can read its CAPAs (same visibility as inspections); suppliers get no access until R3.
- Owners (of a CAPA or an action) must be active internal users who work at the site, or Admin/Management (who see all sites). Defaults: owner = the creator, due date = 30 days ahead, action owner and due date = the CAPA's. A new or changed due date cannot be in the past and at most two years ahead.
- Raised from a defect: site, inspection, supplier and severity are taken from the defect, title defaults to the defect text and the problem to the inspection, order, item and defect. From an inspection: site and supplier. The inspection's audit log gets "CAPA raised".
- Numbers `CAPA-YYYY-NNNNN` from the same number sequence table as inspections (own key per year).
- Concurrency: CAPA updates and status changes carry the version (409 when stale), like inspections. Action changes do not need it but change the CAPA's version.
- Overdue = not closed and the due date (a date, no time) is before today in UTC; the same for actions. Site time zones are not used for this.
- Notifications (in-app and outbox e-mail, recipient's language, never the actor): assigned → new owner; action assigned → action owner; sent to verification → site QC managers; sent back → owner; closed → owner and the person who raised it. Hourly job "CAPA reminders": due within 3 days → owner (not while in verification) and owners of open actions; overdue → owner plus the site's QC managers (the brief's escalation), and for actions → action owner plus the CAPA owner. Each reminder is sent once per due date (dedup key), so moving the due date restarts them. The job writes "Overdue escalated" to the CAPA's audit trail.
- Supplier escalation: the owner marks the CAPA as escalated (needs a supplier) and can note the supplier's reference (e.g. their 8D number). The escalation process text is one admin setting with English plus Danish, Polish and Italian (English fallback), with a built-in default until an admin saves one. Nothing is sent to the supplier by the app (supplier access is R3).
- CSV export of the CAPA list with the register's conventions (semicolon, UTF-8 BOM, formula-safe), although the brief does not name it; the list is a register too.
- The CAPA detail returns its own audit trail (`history`), so the CAPA screen can show it to everyone who can see the CAPA, while the general audit log stays admin-only.
- Demo data: five CAPAs (one due soon, one overdue, one waiting for verification, one closed, one in progress) in the API seed and the mock; the DK one is linked to a defect of the demo history when that ran.
- Photos and signatures: adding, drawing on and removing a photo, and signing and removing a signature now write audit events on the inspection (Release 1 gap).

## CAPA screens (2026-11-30, T17)
- The CAPA screens follow the API's `can` block only. One derived rule: an action's owner may mark their own action done or open it again while the CAPA is open or in progress (the API allows it; `can` has no per-action flag).
- An open CAPA shows "Start work" only; "Send to verification" appears once it is in progress (the API would allow both, but two big buttons on a phone for one step is noise). The "before you can send it to verification" list is worded in the browser from the CAPA (root cause, a corrective or preventive action, every action done); the API stays the judge.
- One CAPA per defect in the UI: where a defect already has a CAPA (looked up with `getCapas({ defectId })` or by the inspection's CAPAs) the app links to it instead of offering "Raise CAPA". The API forbids a second open one since T18 (409). Manage › Defects marks defects from one list of up to 200 CAPAs (of the chosen site); the raise dialog checks the single defect again, so a CAPA outside that list is still found before a second one is made.
- Navigation: CAPA is under Manage for every internal user. The badge counts what waits for the user: CAPAs in verification for QC managers and admins (they verify), otherwise the user's open CAPAs and CAPAs with an open action of theirs. The phone tab bar keeps four tabs (a fifth does not fit in Danish and Polish at 360-390 px); on a phone CAPA is reached from My work, which has a CAPA tile with the same count and a "My CAPAs" list (open and in progress, latest five).
- The register opens with the "Not closed" filter (open, in progress, verification), sorted as the API sorts (open first, by due date).
- History: the step names (Raised, Sent back, ...) are shown in the reader's language; the details are the API's English audit texts (same as the other API sentences, T22 if needed).
- The supplier escalation process is shown on CAPAs with a supplier, open by default until the CAPA is escalated, with a Copy button (clipboard; a message asks to copy by hand where the browser refuses). The admin edits it under Settings › CAPA (English screen, like the other settings).
- Danish and Polish name the containment group with an adjective like the other two ("Midlertidige", "Natychmiastowe") so the three kinds fit side by side on a phone.

## Cost of poor quality and supplier scorecard (2026-11-30, T18)
- **Which defects**: cost of poor quality (COPQ) covers the defects of the inspections completed in the period (same completion date as the T14 KPIs), so COPQ, pass rate and Pareto describe the same inspections. Defects of open inspections are not counted until the inspection is completed.
- **Currency**: with one site selected, amounts are in the site's currency (`CostTotal` of each defect); otherwise in DKK (`CostDkk`, converted with the rate stored on the defect when it was saved). Nothing is reconverted at today's rate, so a past month does not change when rates move.
- **Labour and material**: labour = hours × the hourly rate stored on the defect, capped at the defect's total and never below 0; material = total − labour. In DKK the labour share of the local total is applied to `CostDkk` (labour DKK = CostDkk × labour ÷ total, rounded to 2 decimals) and material is the rest, so labour + material = total in both currencies. Rounding half away from zero, as everywhere.
- **Cost per inspection** = COPQ ÷ inspections completed in the period (also those without defects).
- **Breakdowns**: by site, defect category, defect type (ranked by cost or by quantity, top 10 + "Other types", cumulative %), disposition, supplier and product type; each with share of the total. Defects without a catalogue type, supplier or product type form their own row.
- **Supplier filter**: inspection figures use the inspection's supplier (incoming orders); defect figures (COPQ, Pareto, severity, the scorecard's defect counts) use the defect's supplier, which can also be set on defects found in production; CAPA counts use the CAPA's supplier. Type and product type filters reach CAPAs through the CAPA's inspection (standalone CAPAs are only filtered by site and supplier).
- **CAPA counts** on the dashboards are "now" (open = not closed, overdue, waiting for verification); only "average days to close" uses the period (CAPAs closed in it, created → closed).
- **Supplier rating**: score = pass rate − 5 points per critical defect record − 5 points per overdue CAPA, kept within 0–100, one decimal; rating A from 90, B from 75, C from 60, D below. A supplier without completed inspections has no score ("–"). Pass rate rather than first-pass yield, because a return is an internal step of DAFA's approval and says little about the supplier. Critical defects count as records (not quantity), so one bad lot does not wipe out a score. The formula and the bands are shown on the scorecard and the supplier page. The scorecard lists suppliers with inspections, defects or open CAPAs in scope; the API sorts by name and the page sorts (default lowest score first).
- **CSV export**: the quality export takes `?table=summary|pareto|severity|results|workload` (summary is the T14 file, unchanged); the COPQ export is one table with a `Table` column (Month, Site, Category, Defect type, Disposition, Supplier, Product type, Total, Previous period) and the currency per row; the scorecard exports one row per supplier. Same conventions as before (semicolon, UTF-8 BOM, formula-safe, invariant numbers, UTC dates).
- **One open CAPA per defect** is now enforced by the API: raising a CAPA from a defect that has a CAPA that is not closed returns 409 with problem type `capa-exists` and the CAPA's number. After a CAPA is closed a new one can be raised (recurrence). The raise dialog reloads and links to the existing CAPA on 409. Raising from an inspection (without a defect) is offered on the inspection's CAPAs card.
- **Dashboard navigation**: three sections as tabs on one Dashboards entry; the filters live in the URL (`p`, `site`, `type`, `product`, `supplier`) so tabs, the supplier drill-in and its back link keep them. The supplier page hides the supplier filter (the page is the filter).
- **Demo history**: a second random generator adds material costs (always on Reject, 60 % of Rework, 12 % of others) and a supplier on 30 % of production defects, and gives supplier S-1002 extra major defects, so the scorecard has a spread of ratings; the first generator's draws, and so the T14 numbers, are unchanged. The mock also weights which supplier an incoming order has; the API seed does not, so demo numbers differ slightly between the demo build and the test site.
