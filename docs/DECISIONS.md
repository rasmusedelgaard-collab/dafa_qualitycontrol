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

## Supplier access and users (2026-11-30, T19)
- **Sign-in for suppliers**: Microsoft Entra External ID as a second OpenID Connect scheme (`ExternalId`, code + PKCE) next to the internal Entra scheme; both end in the same app cookie. The app stores no passwords: setting a password, "forgot password", e-mail verification and lockout are External ID's own pages. The set/forgot password screens of the brief are therefore External ID's; the app's sign-in page offers "Supplier sign-in" with a short help text and shows one failure message for every refused supplier sign-in.
- **Invitations**: an admin invites a supplier user (name, e-mail, supplier, language). The link carries a token of 32 random bytes (base64url, 43 characters); only its SHA-256 hash is stored and it is compared with a fixed-time comparison. It is valid 7 days and works once; a new invitation and a deactivation revoke the open ones. The first External ID sign-in through the link binds the External ID subject to the user, only when the token is valid and the verified e-mail from External ID is the invited address. Later sign-ins find the user by the bound subject only. Every refusal (unknown, used, expired, revoked, wrong e-mail, inactive) looks the same to the caller and is audited as "Sign-in failed" with its reason.
- **Dev mode**: supplier users appear in the demo picker. An invitation can also be accepted at `/invite?token=` with the access code (`POST api/dev/invitations/accept`), so the invite flow can be tried on the test site. Not available in Entra mode.
- **Demo supplier users** (seeded only with `Seed:DemoData` and `Auth:Mode=Dev`, like the other demo users, no password): Katarzyna Zielińska (Vistula Foam, S-1004) and Tomas Petrauskas (Baltic Rubber Compounds, S-1002). With the demo history their latest 8 approved inspections are shared, and the worst defect of Vistula Foam's shared inspections gets an escalated open CAPA (the demo CAPA already on that defect is escalated, otherwise a new one is raised).
- **Release of inspections**: per inspection, "Share with supplier" on Approved or Closed inspections that have a supplier, by QC managers of the site and admins; it can be withdrawn; both are audited and sharing notifies the supplier's users. Nothing is shared automatically: DAFA decides what leaves the company. Concurrency with the inspection's version (409).
- **Release of CAPAs**: the supplier escalation (T16) is the release. A CAPA is visible to its supplier while it is escalated and has that supplier; changing the supplier moves it and resets the escalation date.
- **What a supplier sees**: shared inspections of their supplier (number, order, item, type, site, result, AQL counts, checklist answers, their defects and their photos, CAPAs of the inspection that are escalated to them); their defects of shared inspections; their escalated CAPAs with the problem, root cause, status, due date and actions (no history), and the CAPA owner as contact (name and e-mail). Not shown: costs and hours, inspector, approver and other DAFA names (DAFA's actions show no owner), other suppliers' defects and photos (also when they are on the same inspection), internal comments, the audit trail.
- **What a supplier does**: on an escalated CAPA that is Open or In progress: write their reference (e.g. their 8D number) and their response, add actions (containment, corrective, preventive) and edit, complete, reopen and delete their own actions. DAFA's actions are read-only for them (403). They never start, send to verification, verify, close or delete a CAPA. Their changes are in the CAPA's history and notify the CAPA owner ("supplier update").
- **"CAPAs to answer"** (My work tile and navigation badge) = escalated CAPAs that are Open or In progress and have no supplier response yet.
- **No PDF or CSV for suppliers** in T19: the PDF report contains costs, names and every supplier's defects; a supplier-specific report is a separate piece of work. "Reports for what they can see" are the portal screens (printable from the browser).
- **Enforcement**: a middleware answers 403 to external users on every endpoint outside `api/supplier`, `api/me`, notifications, lookups and sign-in. Supplier endpoints scope every query by the user's supplier and answer 404 (not 403) for anything outside it, so ids cannot be probed. Photo files go through `api/supplier/inspections/{id}/photos/{photoId}` with the same check. Lookups for suppliers have no sites, users or exchange rates and only their own supplier. Cross-supplier tests cover inspections, photos, defects, CAPAs and CAPA actions, in xUnit (`SupplierTests`) and against the mock.
- **Same URLs** (`/inspections/:id`, `/capa/:id`) for both audiences, so links in notifications and e-mails work for everyone; the app renders the supplier screens when the user is external.
- **Users screen** (Settings › Users, admins only): DAFA / Suppliers / Inactive lists; new internal user (name, e-mail, roles, sites; matched to the Entra account at its first sign-in by e-mail); invite supplier user and resend the invitation; roles and sites for internal users; deactivate and reactivate. An admin cannot deactivate themself or remove their own Admin role, and the last active admin cannot lose the role; Supplier cannot be given to an internal user and internal roles cannot be given to a supplier user. Every change is audited with before → after.
- **Entra group mapping**: `Auth:Entra:RoleMappings` maps group object ids or app role values to roles and sites (codes or `*`), applied at every sign-in; all matching entries add up; Supplier is never granted. A user matched by a mapping is marked "roles from directory" and the Users screen shows the roles read-only; a user who leaves all mapped groups loses the roles. Users in no mapped group keep what admins set in the app. When the token has too many groups to list (groups overage), roles are left unchanged and a warning is logged (map app roles instead). `Auth:BootstrapAdmins` still always gives Admin.
- **Sign-in audit**: "Signed in" with the method (test site, Microsoft Entra, External ID) and "Sign-in failed" with the method and reason (wrong access code with the address, unknown or deactivated user, invalid invitation, no user for the account); "Invited" and "Invitation accepted" on the user.
- **Rate limit**: sign-in, invitation check/accept and supplier sign-in start are limited per IP address (`Auth:SignInRateLimit`, default 20 per minute, 429 with Retry-After). The access-code lockout (ten wrong codes, ten minutes) stays.
- **Notifications to suppliers** (in-app and e-mail in the user's language): inspection shared, CAPA escalated. The invitation e-mail is in the language chosen when inviting.

## Data retention, personal data and audit log (2026-11-30, T20)
- **Periods** (defaults, changeable in Settings › Data retention): inspections 10 years after approval or closure, with their defects, photos, drawings and signatures; CAPAs 10 years after closure, with their actions; audit log 10 years and never shorter than the longest record period (the save refuses a shorter one); notifications 12 months; sent e-mails in the outbox 90 days (also failed ones after five attempts; in Outbox test mode every message older than the period); invitations 7 days after they were used, withdrawn or expired.
- **Per inspection type** (brief §4 RetentionRule): years (empty = the general period) and an action: *Review, then delete* (default: listed under "Waiting for review" and removed only when an admin confirms them), *Delete automatically* (removed by the daily run) or *Keep* (never removed).
- **One switch, off by default**: while "Delete records when their period has passed" is off, nothing is removed by the job, "Run now" or the review list; the screen still shows what would be removed. Switching it on asks for confirmation and is audited.
- **Never removed**: open or unfinished inspections and CAPAs; an inspection that any CAPA refers to (it waits until the CAPA is removed); audit entries of records that still exist.
- **Order and traces**: the run removes old audit entries first, then records, so the trail of a record removed today goes in a later run when it is old enough. Each removed inspection or CAPA leaves one audit entry "Deleted by retention" (number, type, site, completion date) and each run one "Retention run" entry with counts per kind. Files are deleted from the file store before the database rows; if a file cannot be deleted, that inspection is skipped and tried again next time.
- **Batches**: 50 inspections, 200 CAPAs or 500 other rows per batch, at most 40 batches per kind and run. A second run removes only what is left (idempotent).
- **Generated PDFs** are not stored (they are made on request), so retention has nothing to delete for them.
- **Anonymising a user** (GDPR request): only admins, only a deactivated user, never yourself. The name becomes "Former user N" (a running number), the e-mail, job title and directory link are cleared; invitations, the user's own notifications and outbox messages to the address are deleted; the name and e-mail (and earlier names found in the audit log) are replaced in audit entries, notifications, outbox messages and signatures. This is the one exception to the append-only audit log. Inspections, defects, CAPAs, signature images and the audit trail stay, under the pseudonym. An anonymised user cannot be reactivated or changed; asking again changes nothing. The pseudonym is in English in every language. Names shorter than three characters are not searched for in free text.
- **Audit log is append-only**: no endpoint changes, adds or deletes events; the database context throws when an audit event is modified or deleted, except inside the retention run and anonymisation.
- **Before/after values** are recorded automatically when an audited update changes an inspection, CAPA, template, user, site, supplier, product type, inspection type, defect category or defect type (technical fields such as versions, JSON content and tokens are left out). Each event carries the site of its inspection, CAPA or site, so the log filters by site.
- **Audit export**: CSV with semicolons, UTF-8 with BOM (Excel in Danish, Polish and Italian locales), times in UTC, at most 10,000 rows; cells starting with = + - @ get a leading apostrophe. The export itself is audited with its filters. The screen shows local time and the UTC time in the detail.
- **Admin screens** (Audit log, Data retention, Users) are English, like the other admin screens.

## Azure production (2026-11-30, T21)
- **One application database for all sites.** The code has one `AppDbContext` and sites are rows; access per site is enforced by the access service. The template therefore creates one Azure SQL database, not one per site. "One database per site" applies to the ERP order sources (`Orders:Sources:<site>`), which stay separate and read-only. Splitting per site would need a tenant-aware data layer and is not planned.
- **Linux App Service, P0v3, staging slot on by default**: the smallest plan with slots, so a deploy can be checked before users see it and rolled back by swapping. B1 without slot is a documented cheaper option. Background jobs are off in the staging slot (sticky `Jobs__Enabled`), because both slots share the database.
- **A second CI package** `api-publish-linux` (linux-x64, framework-dependent). The test-site package is win-x86 and carries Windows-only SQL client and SQLite parts, so it cannot run on Linux. The deploy workflow deploys this package of a chosen green CI run on main without rebuilding.
- **Schema in production: EF Core migrations (`Database:Schema=Migrate`), never EnsureCreated/recreate.** Recreate is refused unless `Auth:Mode=Dev`; a schema mismatch outside the test site stops the start; migrate mode refuses to start while the build has no migrations. The initial migration could not be generated without the .NET SDK and is a go-live prerequisite (RUNBOOK §4). The app identity gets `db_ddladmin` so it can migrate at start-up.
- **E-mail: Microsoft Graph with the managed identity** (`Email:Provider=Graph`) as the production default: no password, and Exchange Online is retiring basic authentication for SMTP AUTH. SMTP stays as an option (also usable with Azure Communication Services' SMTP endpoint). The permission `Mail.Send` must be restricted to the sender mailbox with an application access policy.
- **Secrets**: only the two app-registration client secrets, ERP connection strings with SQL logins and an SMTP password remain; they live in Key Vault and reach the app as Key Vault references listed in the `keyVaultReferences` parameter. Everything Azure-internal uses the managed identity (SQL, Blob without account keys, Key Vault, Graph).
- **The template owns all app settings**; manual portal settings are overwritten on the next deployment. Extra settings go in `extraAppSettings`.
- **Cookie keys** in Blob Storage (`dataprotection/keys.xml`) wrapped by a Key Vault key, so instances and slots share them and a swap or restart does not sign people out.
- **Telemetry** with the Azure Monitor OpenTelemetry distribution, switched on only when `APPLICATIONINSIGHTS_CONNECTION_STRING` is set (never on the test site or in tests).
- **Health**: `/healthz` stays a liveness check (App Service health check; a database outage must not make App Service replace instances); `/healthz/ready` also checks the database and is used by the availability test and the deploy check. Neither shows details.
- **Alerts on jobs and e-mail** use fixed log lines ("Background job failed: …", "E-mail sending gave up: …"), logged without the exception object so they land in `AppTraces`; the stack trace follows as a separate warning. Recipients' addresses are not logged.
- **Backups**: point-in-time restore 35 days; long-term retention weekly 5 weeks, monthly 12 months, yearly 10 years to match the 10-year record retention; geo-redundant. Owner decision, because deleted or anonymised records live on in backups until they expire. Blob versions are removed after 90 days so retention deletions take effect.
- **Region** West Europe by default (the brief names no region; the dafa-contracts skeleton used Sweden Central). Parameter.
- **Not in the template** (documented manual steps): SQL users for the identities, app registrations, External ID tenant, Key Vault secret values, Graph permission, custom domain/certificate, deploy identity and federated credential, private networking and the network path to the ERP databases.
- **Deploy workflow**: manual `workflow_dispatch` only, from main, GitHub environment `production` (reviewers set there), OIDC with `azure/login`; it skips with a summary while the variables are missing. Rollback: swap back (automatic when the production check fails) or redeploy an earlier CI run ID.


## Final review (2026-11-30, T22)
- **Numbers and dates follow the UI language**: English en-GB (decimal point), Danish da-DK, Polish pl-PL and Italian it-IT (decimal comma, local grouping), for display and for typing. The separate number-format setting inherited from dafa-contracts is gone. Found in the walkthrough: a Danish inspector typing `12,6` got 126.
- **Danish result terms** are Bestået / Betinget bestået / Ikke bestået in the app, the PDF and e-mails ("Godkendt" is kept for a QC manager's approval, so the two no longer read alike); "lokationer" became "fabrikker".
- **One word per language for an inspection**: Polish "kontrola" (not "inspekcja"), Italian "ispezione"/"ispettore" (not "controllo"), so menus, buttons and messages use the same word.
- **Content-Security-Policy** without inline or foreign scripts and with `frame-ancestors 'none'`; inline style attributes stay allowed because the e-mail preview (a sandboxed `srcdoc` frame that inherits the policy) is written with inline styles. Kept identical in `Hosting/SecurityHeaders.cs` and `vite.config.ts` (preview). HSTS without `includeSubDomains`, because the test site lives under a shared host domain.
- **Dev sign-in is refused with production settings** (`Database:Schema=Migrate`, `Files:Provider=AzureBlob` or `DataProtection:BlobUri`), on top of the access-code rule, so a configuration mistake cannot put demo sign-in on Azure.
- **Vulnerable NuGet packages are reported, not blocking**: CI lists them in the summary with a warning; transitive advisories are fixed by pinning the patched version in the project that uses it (removed again once the parent package catches up).
- **Home shows a Dashboards tile** for users who can see dashboards, because the phone tab bar has four tabs and no Dashboards tab.
- **Rectangle and text** join circle, arrow and pen for drawing on photos (brief §4). Text is up to 60 characters, bold with a dark outline so it reads on any photo, placed by tapping the photo after typing.
- **Dead code from dafa-contracts removed with its tests**: the contract date helpers (notice deadlines, reminders, term lengths) and their unit tests went together; they tested code the app no longer has. The theme switch, unused CSS and unused i18n keys went too.
- **Diagnostics lines on the sign-in help** (cookie, https, server answer) stay English like log output; their headings and explanations are translated.

## Release 4, batch A: navigation, layout, dashboards, theme (2026-11-30)
- **Suppliers** is its own Manage entry (`/suppliers`, `/suppliers/:id`) for the roles that see dashboards; the scorecard maths, rating bands and CSV are unchanged (the API keeps `dashboards/suppliers`). Old `/dashboards/suppliers…` links redirect with their filters. Dashboards keeps two tabs: Quality and Cost of poor quality.
- **One select for every filter**: `SearchSelect` (a button that opens a list) replaces the native selects of the filters. A search box appears from 7 options and ignores case and accents; arrows, Home/End, Enter and Escape work; a value the list does not know (a link with several statuses) shows as "N selected". `ChipSelect` now wraps it, so every register and dashboard filter uses it. The `icon` variant is the filter button in a table heading.
- **Drill-down** opens the register with the same filters and period, and compares dates the same way the dashboards do: `basis=completed` makes `from`/`to` mean "approved in the period" (inspections: approved or closed with `ApprovedAt` in range; defects: their inspection's `ApprovedAt`), so the register shows exactly the records a figure counts. Without `basis` the registers keep their old meaning (started / logged). A Pareto or cost bar opens Defects by type, category or disposition; KPI tiles open the inspections or defects behind them; "Open now" opens the open statuses (no period); a site row or bar, or a product type bar, narrows the dashboard instead; a month column narrows the period to that month (custom range). New list filters for this: inspections by supplier, product type, inspector and date basis; defects by category, inspection type, product type and date basis.
- **Registers keep their filters in the address** (Inspections, Defects), so drill-downs, global search and shared links open the same view; typing in the search box does not add history entries. CAPA keeps its filters in the page and reads `?q=` (a search looks in every status).
- **Heading filters**: in-memory tables (dashboard tables, supplier scorecard, checklists) sort and filter in the headings (`useTableView`); server registers (Inspections, Defects, CAPA) filter in the headings with the same parameters as the filter chips (the API sorts them newest first, so their headings do not sort).
- **Custom period**: `from`/`to` in the address next to the presets, at most 732 days (two years and leap days), `from` not after `to`; the comparison period is the same length just before. The API already took `from`/`to`.
- **Global search**: one endpoint, `GET /api/search?q=` (2–100 characters), five hits per group plus the group's total, groups without hits left out. It calls the owning services (inspections, CAPA, defects, orders, templates; the supplier portal for supplier users), so scoping is exactly that of the registers: sites and roles for DAFA users, only what was shared with their own supplier for supplier users (inspections, CAPAs and defects only). Orders link to "start an inspection from this order" (`/inspect/new?order=`) for users who can inspect, otherwise to the register; suppliers link to the supplier page for QC managers, management and admins, otherwise to the inspections of the supplier; checklists are searched for checklist admins only. Ctrl/Cmd+K focuses it from anywhere; on a phone it is the search button in the top bar. `/api/search` is on the supplier boundary's allow list (like `/api/lookups`), because the service itself answers supplier users from the supplier portal only.
- **Paging**: every table shows 50 rows by default, with 100, 250 and 500 to choose; the choice is remembered per table in the browser (`localStorage`, ignored when blocked). The pager is hidden up to 50 rows. List endpoints accept `pageSize` up to 500 (was 100 or 200). In-memory tables page in the browser.
- **No scroll areas in tables**: tables wrap their cells; below 1280 px wide (a tablet beside the sidebar) and on phones each row becomes a card with the column names as labels; between 1280 and 1400 px a few secondary columns (defects count, inspector, site of a defect, open actions) give way. Inspections show order and item in one column, defects their item under the description. Segmented controls wrap instead of scrolling sideways; long bar labels are cut with an ellipsis instead of widening the card.
- **My work** is the same order for every role: the big "New inspection" action (for those who inspect), then "What to work on next" (approvals waiting, CAPAs to verify or open for you, my open and returned inspections, my CAPAs), then "Go to" tiles (inspections, defects, dashboards, suppliers). Supplier users get the same shape: CAPAs to answer first, then latest inspections, then the registers.
- **Order number is required** when an order is entered by hand, in the API (`orderNo`: "Give the order number.") and on the page (no "optional", checked before sending). Item number and name stay optional.
- **Theme**: Light, Dark or System (default), chosen in the user menu and on My settings, stored per user on the server (`Users.Theme`, `PUT /api/me/theme`) and in the browser so the first paint has the right colours (`theme-init.js` runs before the app; no flash). The PDF report is not themed. The dark palette is the existing token set (`tokens.css`), so every screen and chart uses it.

## Release 4, batch B: settings, master data and sync (2026-11-30)
- **Settings navigation** is grouped (Organisation, Master data, Quality, System) in a menu beside the page; on a phone it is one select. New subpages: General, Items, Data sync, Power BI and E-mail outbox (the outbox left Settings › System, which is now "Background jobs"). `/settings` opens General. Admin screens stay English (as before); everything a normal user sees is in the four languages.
- **Registration numbers** are free text (up to 64 characters) on sites and suppliers, because the format differs per country (CVR, KRS/NIP, P. IVA, USCC). The site's legal entity and number are printed in the PDF footer. The seed leaves the real sites' numbers empty rather than inventing them.
- **Logo**: PNG, JPEG or SVG, recognised by their first bytes (not the file name or the browser's type). SVG is sanitised on the server with an allow-list of elements and attributes (no scripts, event handlers, `foreignObject`, external `href`s or `url()`s, DTDs refused) and is served only as an image, with its own `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, so even a file that slipped through could not run. The PDF library cannot draw SVG, so the admin's browser draws the cleaned SVG on a canvas at upload and sends a PNG copy with it (`raster`); the PDF uses that copy (PNG and JPEG logos are used as they are). The dark-mode logo is optional and falls back to the normal one, both in the app and at `GET /api/branding/logo?theme=dark`. Logo and branding are anonymous (the sign-in page shows the logo) and cached for a day with a version in the address. Files live in the file store under `branding/`.
- **Largest upload** (Settings › General, default 15 MB) applies to photos and logos and is checked by the server with the message "The photo is too large (at most N MB)." The setting can be at most 25 MB, the request limit of the API (the hosting limit is about 30 MB). The app checks the size before sending and says it in the user's language.
- **Items** are a new table (number, name, product type code, unit, active, source, synced at), with the demo item master seeded by hand. The order sync still carries item number and name on the order itself; the item list is the reference for the product type and unit.
- **Sync source per list** (items, product types, suppliers): None (kept by hand), ERP SQL or Power BI, with one schedule (on demand, 1, 6, 12, 24 hours or weekly; checked by the "Sync master data" job every 15 minutes) and "Sync now" per list or for all. A run reads every row, then adds and updates by key (item number, product type code, supplier number) and never deletes: a row the source no longer returns is set inactive, whatever its source (a hand-made row that the ERP does not know is set inactive too, because the ERP is the master once chosen). A run that returns no rows changes nothing and is reported as an error (an empty view is far more likely a fault than a real empty list); more than 200,000 rows are refused. Optional columns (names in other languages, e-mail, country, registration number) are only changed when the source has the column. Each run is audited with its counts ("Items from ERP SQL: 4 read, 2 new, 1 updated, 1 marked inactive, 1 skipped"), and the last status and error are shown per list.
- **While a list is synced** it cannot be added to by hand (409 with a message), so the app and the source cannot disagree about which rows exist. Product types and suppliers can still be edited (e.g. set inactive, responsible person, sort order); items are read-only. Product types cannot be deleted while product types are synced.
- **ERP SQL** follows the order source pattern: connection string and one query per list are server configuration (`MasterData:Sql:*`, the connection string in Key Vault), never stored in the database or shown. Column names are matched case-insensitively, with a few aliases (see the runbook).
- **Power BI**: the REST `executeQueries` API (DAX) on one dataset, signed in with the client-credentials flow as an Entra app registration (service principal). Tenant, client, workspace and dataset ids and the DAX query or table name per list are settings in the app (Settings › Power BI). The **client secret is never stored in the database or returned by the API**: it is the server setting `MasterData:PowerBi:ClientSecret`, in production a Key Vault reference, like every other secret. The page shows only whether it is set and the setting's name. A table name becomes `EVALUATE 'Table'`; "Table[Column]" names in the result are reduced to "Column". "Test connection" runs `EVALUATE ROW("Ok", 1)`. Login and API addresses can be overridden in configuration (tests use a stub handler). Each test and save is audited without the secret.
- **Deleting reference data** (product types, defect categories and defect types) is allowed only when nothing uses them (items, checklist versions or inspections for a product type; logged defects for defect types; a category goes with its unused types). The editor asks the API (`GET …/{kind}/{id}/usage`) and shows the reason when delete is not available ("It is used by 2 items, 1 checklist version. Set it inactive instead."); delete asks for confirmation and is audited.
- **Checklists**: a checklist that no inspection ever used (any version) can be deleted with all its versions (`DELETE /api/templates/{id}/all`), after a confirmation; otherwise only unused drafts can be deleted and published versions retired. Deleting a draft now also asks first.
- **Audit log screen** shows today and the 30 days before. The server enforces it (an earlier "from" is moved up), so the window is not only a UI default; the date picker cannot go further back. The CSV export takes any date range (and the other filters), in a small dialog. Nothing is deleted: retention rules are unchanged.
- **Notification preferences**: each user chooses in the app and/or by e-mail per notification type, and only for the types that concern them (by role, and for failed results also when an admin added them as a recipient). Types group kinds (e.g. "CAPA or action due soon"). The default is both. Switching both off means no notification at all; when only the app is off and the event has a reminder key, a hidden row keeps the key so reminders are not sent again. Stored as JSON on the user. Invitations and other e-mails that are not notifications are not affected.
- **System notifications** (Settings › General): failed results go to the site's QC managers (switch, on by default) and to up to 20 extra internal users (e.g. Management); overdue CAPAs are escalated to the site's QC managers (switch) and extra users; the CAPA owner is always told. No daily digest was added.

## Release 4, batch C: checklist engine (2026-11-30)
- **Photos (C1)**: "Photo" is no longer an answer type. Every item has **Add photo**, and the checklist has general photos (the former "Other photos"). An item can be marked **Photo required** (always) next to "Photo required when failed". Old content is migrated when it is read (`TemplateContent.Normalize`, also in the web's `normalizeContent`): a Photo item becomes an **information item** (`Info`, no answer of its own, answered by having a photo, no points) and its "required" becomes "photo required". Stored JSON is not rewritten, so published versions and snapshots stay as they were; the API refuses new Photo items with a sentence that says what to do instead.
- **Answer types (C2)**: Yes/No/N.A. (fixed ids `yes`/`no`; by default No fails, the editor can choose "Yes fails" or "Neither"), counter (whole numbers ≥ 0, limits like a number), star rating (3–10 stars, value 1…N), number scale (from 0 or 1, at most 11 buttons), slider (range within ±1000, a step that divides it into at most 100 steps, end labels in four languages), date (`yyyy-MM-dd`) and time (`HH:mm`). Each maps to Pass/Fail: ratings, scales and sliders fail below their **pass mark** (`passThreshold`, optional); counters by their limits; choices by "fails the item"; dates, times and text pass when filled. So counts, AQL and the result work as before. The API checks values (a whole count, a value on the scale and on a step, a real date or time). Controls are at least 44 px high, the slider has `role="slider"` with arrow, Page Up/Down, Home and End keys, snaps to its steps and can be tapped at any step; colours come from theme tokens, so they work in light and dark.
- **Answers as text** (`Reports/AnswerText`, web `lib/answerText`): the PDF, the CSV, notifications and the supplier view write ratings, scales and sliders as "4 of 5" (the PDF font has no star glyph), dates in the reader's short date format and choices by their text.
- **Specifications (P05)** live on the product type (`SpecificationsJson`, `SpecRevision`, `SpecUpdatedAt/ById`), edited in Settings › Product types › Specifications by admins (internal users can read them). A characteristic has a key (A–Z, 0–9, - and _; what checklists bind to), name, nominal, lower and upper limit (at least one), unit, critical-to-quality and a drawing reference. Saving with a changed list raises the revision (optimistic check: a stale revision is a conflict) and is audited; saving the same list changes nothing. A measurement item can name a **spec key**; when an inspection starts, the product type comes from the order or, for a typed-in item number, from the item master, and the characteristic's limits, nominal and unit are **copied into the inspection's snapshot** with the revision (`snapshot.specification`, shown as "Limits from the PROFILE specification, revision 1"). Without a matching characteristic the checklist's own (fallback) limits apply. A critical-to-quality characteristic makes the item's severity Critical. Later revisions never change inspections already started.
- **Conditional logic (P10)**: up to 10 rules per item. Conditions: fails, passes, N/A, one of the chosen answers, below / above a value, outside a range (offered only where they fit the answer type). Actions: show follow-up items, require a photo, require a comment, notify roles of the site (QC managers, inspectors, management) and/or up to 20 named internal users, skip later sections. **Rules can only point forward** (follow-ups after the item, skipped sections after its section), checked on save, so the state is found in one pass in document order and cannot loop. An item that some rule shows is hidden until a rule shows it. Hidden items and skipped sections are not required, not counted (defects, AQL, score) and not shown in the PDF or to suppliers; their answers are kept, so going back restores them. The API returns the hidden items and sections and which items need a photo or comment now; submit is refused with plain sentences until they are given. **Notifications** go through the existing notifier and each person's preferences (new type "Checklist alerts"), in the reader's language, never to the person who answered, and **once per inspection, item and rule** (a dedup key), even when the answer goes back and forth; each sending is audited.
- **Weighted scoring (P13)**: each scored item has points (default 1; information, text, date, time and signature items have none) and each section a weight (default 1, 0 leaves it out). An answered visible item earns all its points when it passes, none when it fails, and for ratings, scales and sliders the share of the range ((value − min) / (max − min)). N/A and unanswered items are left out. Section percentage = earned / possible; the score is the weighted mean of the sections that have something to score, rounded to one decimal (half away from zero). The checklist's **result rule** is *Defects* (as before, the default for existing checklists), *Score* (pass when the score reaches the pass mark, else fail) or *Both* (fail when either fails; otherwise the defects decide between pass and conditional pass). The score is stored on the inspection (`Inspection.Score`) so the register, the CSV ("Score (%)"), the PDF and the dashboard's **Average score** tile (mean of the scored inspections completed in the period, next to the previous period; computed in memory because SQLite cannot sum decimals) can use it.
- **The web mock** mirrors the rules in one place (`src/lib/checklist.ts`), also used by the inspection screen for the hints; the API's lists stay the source of truth. The demo has PROFILE and TAPE specifications, the *Outgoing delivery – visual and packing audit* checklist (every new type, three rules, scoring "Both" with 80 %, two bound measurements) and, in the demo build, scored audits over the last months plus one open audit in Denmark.
- **Left as before**: a checklist editor in English (admin screen); no rule chains across items beyond "show" (a shown item's own rules then apply); no per-choice points (a choice item passes or fails).


## Release 4, batch F: inspection flow (2026-11-30)
- **Re-inspection (P01)**: offered on an approved or closed inspection that failed or has a defect on hold, rework or sorting, to inspectors, production users, QC managers and admins of the site; one open re-inspection at a time (409 otherwise). It copies order, item, supplier, lot size and the original's checklist **snapshot** (same version, even if a newer one is published) and draws a new sample under the switching state of today. It is linked both ways (`OriginalInspectionId`). **KPIs**: pass rate, first-pass yield and the supplier score count only originals, so a lot that failed and passed after rework stays a failure there; the dashboard adds "Re-inspections" (completed in the period, passed = Pass or Conditional pass, pass rate). Re-inspections never count as lots for switching. The re-inspect button is hidden once the latest re-inspection passed.
- **AQL switching (P06)**, ISO 2859-1:1999 clause 9, one state per supplier × product type × inspection type, only for AQL sampling and inspection types switched on in Settings (default: incoming goods):
  - Normal → **Tightened** when 2 of the last 5 lots (or fewer, at the start) are not accepted. A lot is not accepted when the computed or approved result is Fail.
  - Tightened → **Normal** after 5 consecutive accepted lots. **Discontinue** after 5 lots not accepted (cumulative) while on tightened: a warning on new inspections and on the supplier page; inspections are not blocked (the decision to stop accepting material is a person's).
  - Normal → **Reduced** when the switching score reaches 30, reduced inspection is allowed for the inspection type and production has had no gap longer than the limit (default 90 days). Score: +3 for an accepted lot when the plan has Ac ≥ 2 and the lot would also be accepted at one AQL step tighter, +2 when Ac is 0 or 1 and the lot is accepted, otherwise reset to 0 (the lowest over the major and minor plans). Reduced is off for every type by default.
  - Reduced → **Normal** on a lot not accepted, a gap longer than the limit, or when reduced is no longer allowed. (The 1999 edition has no "between Ac and Re" case on reduced: Re = Ac + 1.)
  - Plans: tightened from Table II-B, reduced = the normal plan two code letters lower (Table II-C), reported under the lot's letter unless an arrow moves it. The state is copied onto the inspection when it starts (`SamplingSeverity`) and does not change it later. Only Ac/Re and n change; a lot of 500 keeps n 50 on tightened with lower acceptance numbers.
  - **Override**: admins only, with a reason; the counters restart at the chosen level; audited and shown in the supplier's history.
- **Approval rules (P22)**, Settings › Approvals, defaults: second approval when the approver changes the result **to a better one** (on), when the inspection has a **critical defect** (off, so existing behaviour stays unless chosen), when a defect is **used as is** (on), and for every **concession** (on). Second approvers: by role (default QC managers of the site; or Management, or Admin, both for every site) or named people. The first approver is never eligible; administrators always are. The second approver confirms the first approver's result or returns the inspection (the result goes back to the computed one). Both steps are kept as `ApprovalRecord`s, shown on the inspection and in the PDF; superseded steps are kept for the audit trail. Notifications: "Second approvals" and "Concessions to approve" concern QC managers, management and admins.
- **Concessions (P22)**: number `CON-yyyy-nnnnn`, from an inspection, a defect, an NCR or by hand; a deviation, a reason and a validity (a date, a quantity or both, required); customer approval flag and reference. Requested → (Waiting for second approval) → Approved / Rejected; the requester or a QC manager of the site can withdraw it while it waits. The first decision is a QC manager of the site (or admin). Expiry is shown, not enforced. Own register under Manage with filters and CSV.
- **NCR (P14)**: number `NCR-yyyy-nnnnn`, raised from a defect on hold (one NCR per defect), an inspection or by hand, by inspectors, production users, QC managers and admins. **Board** per site (Settings › NCR board, roles Quality, Production, Purchasing); without a board the site's QC managers review. Open → **In review** (board members are asked and notified; each gives a recommendation with a comment) → **Decided** by a QC manager of the site (use as is, rework, sort, scrap, return to supplier; use as is needs an approved concession linked to the NCR) → **Closed** with what was done. Rework and sorting offer a re-inspection of the inspection the NCR came from. A CAPA can be raised from the NCR. **Suppliers** see an NCR only when a QC manager shares it (no costs, no names), through their own read-only endpoints.
- **Seed and demo**: the demo (and the API with demo history) has a re-inspection pair, Baltic Rubber (S-1002) on tightened inspection for incoming goods, one inspection waiting for a second approval, an approved and an open concession, and one NCR in each status (one shared with Vistula Foam). The admin screens are in English like the rest of Settings.

## Release 4, batch G: instruction documents (2026-11-30)
- **Defaults** are the owner's defaults in `CHANGES_R4.md`; all can be changed later.
- **Who sees what**: the library is for QC managers (their sites), Management and administrators (all sites); only QC managers of the site and administrators (and group QC for group documents) create, change, link and approve. Inspectors and production users never see the library; they get the approved revisions that apply on their inspections. **Readers** of a document are the active inspectors and production users (who do in-line checks) of its site and of the sites it is also used at (all sites for a group document).
- **Approval**: one step. The approvers are the QC managers of the document's site; administrators and group QC managers can approve for every site. Nobody approves a revision they uploaded. The upload dialog states this rule instead of letting the uploader pick people (the mockup showed named approvers).
- **Effective date**: on approval, or a later date; a scheduled revision is brought into force by the hourly *Document reviews* job (and when a document is read), which supersedes the previous revision. A content change asks the readers to read again; a correction keeps their earlier confirmations.
- **Read confirmation**: required for work instructions only. It blocks **submit**, not start (owner default), so the mockup's disabled "Continue to checklist" button is not used; the missing-list says which document and revision to confirm. The revision that applied is recorded when the inspection starts and again at submit, and the inspection keeps showing those revisions afterwards.
- **Compare** is a text view: the change notes of every revision between the two chosen, plus the page counts. There is no visual page-by-page diff; both revisions can be opened side by side. Page thumbnails are drawn placeholders, not renders of the file.
- **Links belong to the document**, not to a revision, so a new revision keeps them (the dialog says so; there is no "keep links" switch). Product-type links can be limited to inspection types; an item can hide an inherited document (a hidden link) and show it again.
- **Files** are recognised by their first bytes (PDF, JPEG, PNG, HEIC, and Office Open XML zips with Word or Excel parts; macro-enabled files are refused); the file name and the browser's type are ignored. They are served with their own content type, `nosniff`, never as HTML or a script, inline only for PDFs and images, Office files as attachments, never cached publicly. The size limit is the system upload setting.
- **Languages**: one English master file is required to send a revision for approval; Danish, Polish, Italian and Chinese copies are optional. A reader gets their own language when it exists, otherwise English.
- **Retention**: superseded revisions are kept 10 years after they were superseded and then removed by the retention run (files first), unless an inspection still refers to them. Drafts can be deleted at any time; deleting the only draft of a document that never had an approved revision deletes the document.
- **Suppliers** see only the current revision of documents marked "Share with supplier", through their own read-only endpoints (`/api/supplier/documents`), without owners, readers or history.
- **Language and layout**: the library, the detail page and its dialogs, the Instructions card and "How to check" are translated (en/da/pl/it), because QC managers, Management and inspectors use them. The document sections of the product type, inspection type and item editors and the "How to check" field of the checklist editor are admin screens and stay in English like the rest of Settings. The Instructions card sits at the top of the single-column inspection screen on phone and PC (the mockup put it in a right column on a PC). The library follows the Release 4 table rules: 50 rows per page, rows become cards on a phone, no sideways scrolling.

## Release 4, batch H: 8D, customer complaints, supplier self-inspection, defect photo gallery (2026-11-30)
- **8D report (P07)** is optional per CAPA. The CAPA's owner, a QC manager of the site or an administrator starts it while the CAPA is open or in progress; it adds the eight disciplines D1 Team … D8 Recognise the team, each with a responsible person (default: the CAPA owner), a due date (D1–D3 within days, D4 within 14 days, D5–D8 the CAPA's due date, never after it), a status (not started, in progress, done) and a text. D2 starts from the CAPA's problem and D4 from its root cause. Only a QC manager or administrator removes the 8D again, and only while no discipline is done.
  - Text and status: the CAPA's owner, the discipline's owner, QC managers of the site and administrators, while the CAPA is open or in progress, and D8 also while it waits for verification. Owner, due date and the D1 team: those who may change the CAPA. Leaving the text out keeps it; an empty text clears it. The disciplines have no version check of their own (each change is audited); the CAPA's version changes with them.
  - Gates: with an 8D, **D1–D7 must be done before verification** and **D8 before closing** (400 with the missing steps). A new owner of a discipline is notified (kind `CapaDisciplineAssigned`, under the "Actions assigned to me" preference).
  - The **CAPA PDF** is new (it did not exist before): problem, root cause, actions, supplier escalation, the 8D (when used) and the history, in English, Danish, Polish or Italian, for everyone who can read the CAPA.
- **Customer complaints (P18)**: number `CC-yyyy-nnnnn`, per site, internal only (suppliers have no access). Inspectors, production users, QC managers and administrators log them, by hand or from an inspection (which fills site, order, item, customer and supplier and links the inspection). Fields: customer, customer's reference, received date, order, item, lot, quantity, defect type (sets the severity when none is chosen), severity, description, supplier (when a purchased part is the cause), owner (default: the person logging it) and answer due date (default **14 days** after receipt), and photos.
  - Statuses: **Open → Investigating → Answered → Closed**. "Justified" (yes, no or not decided) is recorded with the answer, not as a status. The owner or a QC manager of the site starts the investigation and records the answer; only a QC manager of the site (or an administrator) closes and reopens (reopen needs a comment). Overdue = not answered by the due date.
  - Links: inspections (several, by number), one NCR and one CAPA, by number or raised from the complaint. Raising a CAPA is for QC managers and administrators (the CAPA rule); raising an NCR asks for the quantity and where the goods are held. Inspections show the complaints that point at them.
  - Notifications: a new complaint to the site's QC managers ("New customer complaints"), a new owner ("Complaints assigned to you"). The dashboard has a complaints tile (received in the period and the period before, not closed, overdue, justified share of the answered ones, average days to answer) with links into the register.
  - Not in this batch: complaints are not in the global search and not in data retention yet (kept like CAPAs until a rule is decided).
- **Supplier self-inspection (P15)** is its own record (`SupplierInspection`, number `SSI-yyyy-nnnnn`), not an inspection: a QC manager of the receiving site (or an administrator) asks a supplier to inspect a purchase order before shipment with a published checklist (a snapshot is taken, as for inspections). Signatures are not asked from suppliers and checklist rules notify nobody. The answers use the checklist engine (required items, hidden follow-ups, photos when an item asks for one); the result is Pass or Fail from the answers (no AQL sample, no defects, no score).
  - The supplier's users see and do it in the portal (Self-inspections), with the documents shared with suppliers that apply to the item; they submit with "performed by" and a comment. QC **accepts**, **sends back** for correction (comment required; back to in progress) or **rejects** (comment required). The QC manager can cancel while it is not reviewed. Supplier users are notified when one is assigned and when it is reviewed (these kinds have no preference type; suppliers keep the defaults); QC managers get "Supplier self-inspections to review".
  - **Relief rule** (Settings › Self-inspection, admin, English): default **Reduced**; rules per supplier, per product type or both (the most specific wins); **valid 30 days** after acceptance. When an incoming (purchase) inspection of the same supplier, order and item starts, it takes the latest accepted, unused self-inspection: with relief, AQL sampling and the supplier not on tightened inspection, the lot is sampled on **reduced inspection** and is **not counted in switching**. A failed self-inspection is accepted for information only and gives no relief; a rejected one never does.
  - **Replace** marks the lot as released on the self-inspection; the app does not stop anyone from starting an incoming inspection, and if one starts anyway it is sampled as reduced.
  - The supplier scorecard shows the self-inspections **apart from the score** (accepted of reviewed in the period, and how many accepted ones then failed at incoming inspection); the score formula is unchanged.
- **Defect photo gallery (P12)**: the photos linked to a registered defect only (not item or general photos), newest first, 50 per page, with filters for site, supplier, item, product type, defect type, severity and date (upload time). A photo opens large and leads to its inspection. Internal users see the inspections of their sites (all sites for administrators and management); supplier users see the photos of inspections shared with their supplier and of defects that are theirs or not tied to a supplier, without site codes (`/api/supplier/gallery`).
- **Demo data**: defect photos (drawn placeholders) for the gallery, five complaints in every status (DK, PL, IT), the 8D on the DK demo CAPA (D1–D4 done, D5 in progress), and seven self-inspections in every state for Vistula Foam (S-1004) and Baltic Rubber (S-1002). User-facing screens are in English, Danish, Polish and Italian; Settings › Self-inspection is an admin screen in English.

## Release 4, batch I: e-mail through Microsoft Graph, reporting API for Power BI, AI assistance (2026-11-30)
- **E-mail through Microsoft Graph (P03)**: e-mail only, not Teams.
  - Graph signs in either with an **Entra app registration** (client credentials) or with the
    App Service **managed identity**, which was already there. When `Email:Graph:TenantId`,
    `ClientId` and `ClientSecret` are all set, the app registration is used. With none of them
    set, the managed identity is used. A partial set stops the app at start-up, naming what is
    missing.
  - Tenant id, client id and the sender mailbox are server settings. The secret is a Key Vault
    reference (`Email--Graph--ClientSecret`). Nothing is in the repository or the database.
  - Without a provider the app stays in **test mode**: e-mails are kept in the outbox and never
    sent. The test site stays in test mode.
- **Outbox retries**:
  - An e-mail is tried up to 5 times. The waits between tries are 5, 15, 60 and 240 minutes
    (about five hours in all). When Graph's `Retry-After` asks for longer (429/503), that wait is
    used instead.
  - Graph's 400 (for example an invalid recipient) is permanent: the e-mail is marked failed at
    once and not tried again.
  - 401, 403, 404 and 5xx are retried, because IT can fix them (a permission, the mailbox).
  - New column `Outbox.NextAttemptAt`. The outbox list shows the status: Waiting, Retrying,
    Failed or Sent.
- **Settings › E-mail** (admin, English):
  - Shows how the server sends: provider, sender, sign-in method, app registration ids, whether
    the secret is set (never the secret itself) and setting problems.
  - Shows the outbox counts, the last error and the retry rules.
  - **Send test e-mail** goes to one address, by default the administrator's own. With a real
    sender it is sent at once and the result is shown; a failed test is not retried. In test mode
    it only goes into the outbox.
  - **Send failed e-mails again**, for all or one in the outbox, resets the attempts. It is
    refused (409) in test mode. Tests and resends are audited (System).
  - This replaces the SQL step in RUNBOOK 9.8.
- **Reporting API (P11)**: read-only, at `/api/reporting/v1/{dataset}`, outside the app's cookie
  sign-in.
  - **API keys** are made by administrators in **Settings › Reporting API**:
    - A key has a name, its sites (none ticked = every site) and an expiry of 90 days to 2 years,
      or none (not recommended).
    - The whole key `dqr_<8 characters>_<43 characters>` is shown once. The database keeps the
      prefix and the SHA-256 hash, and keys are compared in constant time.
    - At most 50 active keys. Revoke works at once. Only a revoked or expired key can be deleted
      from the list.
    - Created, revoked and deleted are audited. The last use is stored at most every 15 minutes.
  - **Why keys and not Entra tokens**: Power BI's Web connector cannot get an app-only Entra token
    for a custom API. A "Web API" credential sends a key as the `api_key` query parameter and
    keeps it out of the `.pbix`. The header `X-Api-Key` (or `Authorization: Bearer`) also works,
    for other tools.
  - **Datasets**: inspections, defects, capas, ncrs, complaints, self-inspections,
    supplier-scores, and the dimensions sites and suppliers. Columns are flat and fixed (a test
    checks every row). Times are UTC and ids are text.
  - **Filters**: `from` and `to` on each dataset's date column (complaints: received date;
    supplier scores: month), `site` (a code; a site outside the key's scope is 403), `page` and
    `pageSize` (1000 by default, at most 5000), and `format=csv`.
  - **Supplier scores** are worked out per calendar month with the scorecard's formula. CAPAs
    count as overdue at the month's end. The default is the last 12 months, and at most 36 months.
  - Rate limit: 600 requests per minute per address (`Reporting:RateLimit`).
  - No personal data beyond the names of DAFA users who did the work. There are no e-mail
    addresses and no supplier user names.
  - The Power Query files, the DAX measures and the model description are in `docs/powerbi/`.
    The `.pbit` itself is built by IT in Power BI Desktop, which was not available in the build
    sessions.
- **AI assistance (P24)**: off until configured, and off by default even then.
  - Providers: **Azure OpenAI** (endpoint, deployment, key) or **Anthropic** (model, key; endpoint
    `https://api.anthropic.com` unless set). Endpoints must be https. Keys are Key Vault
    references (`Ai--ApiKey`). No model name is written in the code; it comes from the server
    settings.
  - With `Ai:Provider=None` (the default) nothing is shown and nothing is sent.
  - The **Demo** provider gives canned examples made in the app, and nothing is sent. It is
    allowed only with `Auth:Mode=Dev` (the test site, where it is set but stays off until an
    administrator switches it on). Users see its suggestions marked "Demo".
  - **Settings › AI assistance** (admin, English): status, the on/off switch, switches for defect
    type suggestions and root-cause suggestions, and a connection test. It also shows the count of
    accepted suggestions in the last 30 days.
  - **Defect type**: in the defect dialog, from the inspector's description. The defect dialog
    has no photo analysis; a description of the photo can be typed. The request holds the defect
    catalogue (code, category, name, severity), the item, the checklist question and the text. At
    most 3 suggestions come back, only codes from the catalogue, with a reason in the user's
    language.
  - **Root cause** on a CAPA (shown on the CAPA, which also carries the 8D): a 5-why chain, a
    root cause and containment, corrective and preventive actions. It is for those who may change
    the CAPA. The request holds the title, problem, defect type, item, severity, the existing root
    cause, D2 when there is an 8D, the existing actions and optional extra notes.
  - **No personal data is sent**: no user names or e-mail addresses. The request content is not
    logged.
  - **Suggestions are proposals**:
    - Nothing is filled in until the user picks a suggestion, and the user can change it before
      saving.
    - After the record is saved, the app writes an audit event "AI suggestion accepted" on the
      inspection or CAPA. It says what was accepted, whether it was edited, and whether it was a
      demo suggestion or which provider gave it.
    - Supplier users never see AI assistance (the API returns 403).
  - Rate limit: 30 suggestion requests per minute per address (`Ai:RateLimit`). Timeout: 30
    seconds. An AI service that does not answer gives a 502 with a plain message, and the form
    works as before.
- **Batch H loose ends**:
  - **Global search** now has complaints (internal users, by site) and self-inspections. Internal
    users see them by site. Supplier users see their own self-inspections without the supplier
    name or DAFA's site, and never complaints. "Show all" opens the register with the search text
    and every status.
  - **Data retention**:
    - Closed complaints (with photos) are removed after **10 years** from closure.
    - Reviewed or cancelled self-inspections (with answers and photos) are removed after **10
      years** from review. One is kept while an inspection still uses it.
    - The audit trails of existing complaints and self-inspections are kept.
    - The periods are set in Settings › Data retention. An older client that leaves them out
      keeps the current value.
  - **My settings**: supplier users can choose in-app and e-mail for "Self-inspections to do"
    and "Reviewed self-inspections" (four languages).
- **Schema**: the new table `ReportingApiKeys` and the column `Outbox.NextAttemptAt`. The test site
  recreates its database. Production needs a migration (RUNBOOK section 4).

## Release 4, batch E: performance (2026-11-30, E1)
- **Measured first** (`docs/PERFORMANCE.md`). The test site cannot be reached from the build
  container, so everything was measured locally with Playwright on a desktop profile and a slowed
  phone profile. Starting the app had no long tasks. The time went on bytes: about 940 KB
  uncompressed for the sign-in screen.
- **Compression in the app** (Brotli or gzip, fastest level; `Hosting/PerformanceSupport.cs`).
  App Service on Linux does not compress. With compression and the bundle split, the phone's
  first load went from 4.6 s to 1.8 s.
  - It is on for https. A page on another site cannot read or time compressed answers (BREACH):
    the session cookie is `SameSite=Lax`, so cross-site sub-requests carry no session, and changes
    need the `X-Requested-With` header.
  - Images, PDFs and Office files are already compressed and are left alone.
- **Cache headers**:
  - Vite's hashed files under `/assets` are cached for a year (`immutable`).
  - Everything else of the web app is `no-cache`. That now includes `theme-init.js`,
    `boot-guard.js`, the icons and the manifest, which before had no header and were cached by
    the browser's guess. A deployment is seen on the next load.
  - API answers stay `no-store` unless the action sets its own policy.
- **Only the user's language** is in the bundle with English. The Danish, Polish and Italian
  texts are chunks loaded on demand, and the first screen waits for them (no English flash).
  - The demo build's mock API loads all four, because it writes notifications in each
    recipient's language.
  - The tests load all four up front.
- **One vendor chunk** (React, React Router, React Query) that changes only when dependencies
  change. **Settings sections** are loaded one at a time.
- **Server-side searches are debounced** (250 ms). `useDeferredValue` did not reduce requests.
- **Badge counts** (`/api/approvals/summary`, polled every minute) count with the register's
  filter and no longer build a page. The supplier NCR list batches its look-ups.
- **In-memory groupings**:
  - The scorecard, the inspector workload and the reporting datasets group their rows once.
  - The dashboards still add up in memory (SQLite cannot sum decimals), over narrow rows for at
    most 24 months.
- **New indexes**: `Inspections.ApprovedAt`, `Defects.DefectTypeId` and `AuditEvents.Action`.
  No migrations exist yet, so the initial production migration includes them. The test site
  recreates its database.
- **Not done**:
  - Output caching: every answer depends on the user, the role and the site.
  - Server-made photo thumbnails: photos are already shrunk to 1600 px, loaded lazily and cached
    for a day.
  - Both are in `docs/PERFORMANCE.md` with when to revisit.
- **Guard**: a bundle budget at the end of `npm run build` and `npm run build:demo`
  (`scripts/bundleBudget.mjs`). First-load JavaScript is at most 165 kB gzip (145 kB now; `main`
  before E1 was 203 kB). CSS is at most 22 kB. No lazy chunk is over 130 kB.

## Round 3, batch A: owner change list (2026-11-30)
- The defect photo gallery is removed at the owner's request. Photos are found on their inspection, their defect and the order page; no separate photo register.
- Items and customers in the search come from the orders the user can see (`Orders.ItemNo/ItemName`, `Orders.CustomerName`), grouped. They are not taken from the item master or a customer register. An item opens all its orders, a customer their orders. When customer master data arrives, the customer link can point to it instead.
- The order page reads its inspections, NCRs and complaints through the services that own those registers (scoping unchanged). An inspection belongs to an order when it is linked to it, or when it was typed in with the same order number at the order's site. NCRs and complaints match on the order number at the order's site. The page is for internal users only, like the NCR and complaint registers; supplier search is unchanged.
- The full results view pages one group (at most 100 per page, 25 in the app). The other groups keep their first five, so the tabs still show every count in one request.
- Clear filters is one component (`ClearFilters`, props `active`, `onClear`, optional `label` and `className`). It shows only while a filter differs from the page's default, and it resets to the default (for example CAPA back to "Not closed"), not to empty.
- Role descriptions are derived from `permissions()` in the app (the mirror of the API's AccessProfile and guards), not written by hand, so they follow any change in the rules.
- The collapsed sidebar is a per-browser preference (local storage, safe when storage is blocked), not stored with the user: it is about the screen, not the person.
