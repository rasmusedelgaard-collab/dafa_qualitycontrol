# DAFA Quality

Quality control and inspection app for the DAFA production sites in Denmark, Poland, Italy and
China. One browser app (installable on phones) with two areas:

- **Inspect** (phone first): start an inspection from a production or purchase order (search or scan
  the barcode/QR code), step through the checklist, take photos and draw on them, log defects with
  their cost, sign and submit.
- **Manage** (desktop first): approvals for QC managers, the inspection register with CSV export,
  defects, CAPA, dashboards, checklists and settings.

## What is built

All three releases of `docs/BUILD_BRIEF.md` (T01–T22). Release 1:

- Checklists with versions (draft, publish, retire), eight answer types, four languages and
  sampling, including ISO 2859-1 AQL plans.
- Orders read from each site's ERP database (read-only), or demo orders on the test site.
- Inspections end to end: start from an order, answers saved item by item, photos with drawing
  (circle, rectangle, arrow, pen, text), signatures, defects with severity, disposition and cost of poor quality (hours × site rate +
  materials, in site currency and DKK), computed result, submit, approve (with override) or return.
- PDF report in English, Danish, Polish or Italian with the annotated photos.
- Notifications in the app (bell) and as e-mails (kept in an outbox on the test site).
- Dashboards: pass rate, first-pass yield, defects per 100 units, lead time, approval wait, top
  defects, severity and results, sites compared, inspector workload, CSV export.
- Sign-in with demo users and an access code (test site) or Microsoft Entra ID (production).

Release 2 adds CAPA, raised from a defect or on its own, with containment, corrective and
preventive actions (owner and due date each), root cause, verification of effectiveness by the QC
manager, supplier escalation, reminders and overdue escalation, and a register with CSV export; cost
of poor quality analytics (labour and material, by type, disposition, supplier, product type and
site); and a supplier scorecard with a rating, with product type and supplier filters on every
dashboard.

Release 3 adds supplier access (Entra External ID), data retention, anonymisation and the audit log,
and prepares production on Azure (`infra/main.bicep`, manual deploy workflow, `docs/RUNBOOK.md`; not
deployed yet).

Release 4 batch A adds a **Suppliers** page under Manage, global search in the top bar (Ctrl/Cmd+K),
dashboards with searchable filters, a custom period and drill-down into the registers, heading
filters, 50 rows per page with a page-size choice on every table, tables that turn into cards
instead of scrolling sideways, a reordered My work, and a light/dark/system theme per user.

Release 4 batch B reworks Settings: a company logo (light and dark, also on PDF reports), the largest
upload, company registration numbers for sites and suppliers, an item list, and syncing items,
product types and suppliers from the ERP (SQL) or a Power BI dataset (upsert by key, never deleting).
Never-used product types, defects and checklists can be deleted. The audit screen shows the last 30
days (the export any range), the e-mail outbox has its own page, and every user chooses in-app and
e-mail per notification type under My settings.

Release 4 batch C reworks the checklist: every question and the checklist itself take photos (Photo
is no longer an answer type), new answer types made for a phone (star rating, number scale,
red-to-green slider, counter, date, time, yes/no/N.A.), specifications per product type that bound
measurements copy at the start of an inspection, conditional rules (follow-up questions, required
photo or comment, notifications, skipped sections) and a weighted score with a pass mark, next to or
instead of AQL.

Release 4 batch F adds the inspection flow after a result: a linked **re-inspection** after rework
or sorting (kept out of first-time KPIs), **AQL switching** between normal, tightened and reduced
inspection per supplier by the ISO 2859-1 rules, **second approvals** by rule (Settings › Approvals),
**concessions** with their own register, and **NCRs** for material on hold with a review board per
site, a final disposition, CSV export and optional sharing with the supplier.

Release 4 batch G adds **instruction documents** with version control (Settings › Documents): work
instructions, photo guides and drawings as PDF, Word, Excel or photos, numbered `DOC-<site>-####`
with revisions A, B, C, an approval by the site's QC manager, an effective date, a periodic review,
links to product types, inspection types and items, and an **Instructions** card on the inspection
where the inspector confirms **I have read this** before submitting. Checklist items can point to a
page (**How to check**), and suppliers see the documents shared with them.

Release 4 batch H adds an optional **8D report** on a CAPA (D1–D8 with owners, due dates and status,
gating verification and closing) and a CAPA PDF, a **customer complaint** register (Manage ›
Complaints) linked to inspections, NCRs and CAPAs with a dashboard tile, **supplier self-inspection**
before shipment in the supplier portal, reviewed by QC, with a rule (Settings › Self-inspection) that
reduces the incoming inspection. (Its defect photo gallery was removed again in round 3: a photo
is found on its inspection, and through search on the order and the item.)

Release 4 batch I sets up **e-mail through Microsoft Graph** (an Entra app registration or the
managed identity; Settings › E-mail with a test e-mail and **Send failed e-mails again**; test mode
when nothing is set up). It also adds a read-only **reporting API for Power BI**, with API keys per
report and site under Settings › Reporting API and the Power Query files in
[`docs/powerbi/`](docs/powerbi/README.md). And it adds **AI assistance**, off until an AI service
(Azure OpenAI or Anthropic) is set up and an administrator switches it on: defect type suggestions
and a 5-why root cause with actions on a CAPA. The suggestions are proposals, and each accepted one
is in the audit log. Complaints and self-inspections are now in the global search and in data
retention.

Release 4 batch E makes the site faster. A phone's first load goes from 4.6 s to 1.8 s on a slow
connection, because the server now compresses its answers and the main bundle shrank from 203 kB to
145 kB (gzip). Only the user's language is loaded, Settings loads one section at a time, searches
wait for the typing to stop, and a few queries and indexes were improved. A bundle budget in the
build keeps it that way. The numbers are in [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md).

The final review (T22) added browser security headers and a guard against demo sign-in with
production settings, updated vulnerable packages, made numbers and dates follow the user's language
(decimal comma in Danish, Polish and Italian), and translated the remaining sign-in and start-up
screens. What is done and what is not, requirement by requirement: [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md).
Known gaps and open decisions for go-live: [`docs/STATUS.md`](docs/STATUS.md#known-gaps-and-open-decisions).

## Data retention and personal data

DAFA Quality keeps inspections (with their defects, photos and signatures) and CAPAs for 10 years
after they are finished, closed customer complaints and reviewed supplier self-inspections for 10
years, notifications for 12 months and copies of sent e-mails for 90 days. The
audit log, which records every change, approval and sign-in, is kept at least as long as the
records. Administrators can change these periods and choose per inspection type whether old
inspections are reviewed before deletion, deleted automatically or kept, under Settings › Data
retention. Nothing is deleted until an administrator switches deletion on; open work is never
deleted.

When someone leaves and asks to be forgotten, an administrator deactivates them and then chooses
Anonymise: their name and e-mail are replaced by "Former user" and a number everywhere, while their
inspections and the audit trail stay. Administrators can search the last 30 days of the audit log
under Settings › Audit log and export any period as CSV; nobody can change it, and only the
retention rules remove old entries.

## Documents

- [`docs/BUILD_BRIEF.md`](docs/BUILD_BRIEF.md): scope and architecture.
- [`docs/STATUS.md`](docs/STATUS.md): backlog, progress log, known gaps and open decisions.
- [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md): every requirement of the brief with its status and where it is.
- [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md): security findings, what was fixed, package versions.
- [`docs/DECISIONS.md`](docs/DECISIONS.md): decisions and how the numbers are calculated.
- [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md): load times and bundle sizes before and after Release 4 batch E, and the bundle budget.
- [`docs/DEPLOY_TEST.md`](docs/DEPLOY_TEST.md): the monsterasp.net test site (deploys, secrets, troubleshooting).
- [`docs/ORDER_SOURCE.md`](docs/ORDER_SOURCE.md): connecting each site's ERP orders.
- [`docs/RUNBOOK.md`](docs/RUNBOOK.md): production on Azure for the IT partner and the owner (set-up, go-live checklist, operations, cost, decisions).
- `docs/design/`: the visual reference inherited from dafa-contracts (it shows the contracts app; only the look applies).

## Run it locally

Needs Node 22; for the API also the .NET 10 SDK.

**Web app only, demo data in the browser** (no server needed):

```bash
cd src/web
npm ci
npm run dev            # http://localhost:5173, demo users and data live in the browser tab
```

**API and web app together:**

```bash
dotnet run --project src/api/Dafa.Quality.Api     # http://localhost:5080, SQLite in App_Data, demo users
cd src/web && npm run dev:real                     # http://localhost:5173, /api goes to :5080
```

In Development the API signs in with demo users without an access code and seeds demo data. For the
six months of dashboard history as well, start it with `Seed__DemoHistory=true` on an empty database.

Checks before a push: `npm run lint`, `npm test`, `npm run build` in `src/web`; `dotnet test` at the
repository root (CI runs both).

## Demo walkthrough (test site, about 25 minutes)

Open <https://dafaquality.runasp.net> (phone or PC). Test data only: do not enter real data.

**Demo users**

| User | Role | Sites | Language |
|---|---|---|---|
| Jonas Berg | QC inspector | Denmark | Danish |
| Mette Holm | QC manager (also inspects) | Denmark | Danish |
| Piotr Nowak / Anna Kowalska | QC inspector / QC manager | Poland | Polish |
| Giulia Rossi, Li Wei | Inspector and QC manager | Italy, China | Italian, English |
| Freja Lund | Production operator | Denmark | Danish |
| Sara Dahl | Group quality manager (administrator) | All | English |
| Henrik Vang | Group management (dashboards, read only) | All | English |
| Katarzyna Zielińska / Tomas Petrauskas | Supplier users | Vistula Foam / Baltic Rubber | English |

Jonas and Mette work in Danish. The button names below are the English ones; to follow along in
English, open the avatar › **My settings** › Language. Switch back later to see Danish screens.

**1. Sign in (1 min).** Enter the access code, then pick **Jonas Berg**. You land on **My work**:
his open inspections (in progress or returned) and the tiles to start one.

**2. Inspect as Jonas (6 min).**
1. **New inspection** › inspection type **Final inspection**.
2. Under **Order**, type part of an item name (for example `profile`) and pick a production order,
   or tap **Scan** and point the camera at a barcode with the order number.
3. The **Checklist** is chosen from the product type (*Final inspection – extruded profiles*) and the
   **Lot size** comes from the order. **Start inspection**. The top shows how many units to inspect
   (from the AQL plan) and the progress.
4. **Width** (limits 11.7–12.3 mm): enter `12.6` (in Danish, Polish or Italian with a decimal
   comma: `12,6`; numbers and dates always follow the language). The item turns red as a Major failure and asks to
   **Add photo**. Take or choose a photo, tap it, **Draw on photo**, circle the fault (or mark it with a rectangle or a few words of text), **Save**.
5. **Log defect** under the item: defect type *Out of tolerance*, quantity, disposition (for example
   *Rework*), **Hours** `1.5` (in Danish `1,5`; costed at the Danish rate of DKK 450 per hour) and material if any.
   The total cost shows in DKK. **Save**. The **Result** card shows the defects found against the
   accept and reject numbers and the **Computed result**.
6. Answer the rest: Height `8.0`, Profile shape **Pass**, Surface *Smooth, no marks*, Packed **Pass**.
   At **Inspector signature** tap **Sign**, sign with your finger or mouse, **Save**.
7. The **Before you can submit** list disappears. **Submit for approval**.

**3. Approve as Mette (3 min).** Avatar › **Switch demo user** › **Mette Holm**.
1. The bell shows a new notification for Jonas's inspection; **Approvals** shows a badge, and My work
   shows how many inspections are waiting for her approval.
2. Open the inspection from the bell or **Approvals**. Either **Approve** (keep the computed result, or
   choose another and give the reason) or **Return** with what should be changed. A returned
   inspection appears on Jonas's My work with Mette's comment; Jonas gets a notification and an e-mail.
3. **Report (PDF)**: choose a **Report language** (for example Polski) and **Download report (PDF)**.
   The report includes the annotated photo and the defect cost. Before approval it is marked
   "Draft, not approved".
4. **Inspections** › **All**: filter by type, status, result or dates, then **Export CSV** (opens in
   Excel).

**4. Follow up with a CAPA as Mette (4 min).**
1. **Manage › Defects** (or the **Defects** card of an inspection): **Raise CAPA** on a defect. Title,
   severity, site and supplier come from the defect; choose the responsible and the due date. The new
   CAPA opens.
2. **Describe the root cause**, then add a **corrective** action (owner and due date per action).
   **Start work**; **Mark done** on each action. The "before you can send it to verification" list
   empties; **Send to verification**.
3. As the site's QC manager Mette can then **Close as effective** (with how she checked) or **Send
   back**. The history at the side shows every step. Open *Foam hardness below specification* as
   **Anna Kowalska** to see a CAPA escalated to the supplier, with the escalation process to copy.
4. **My work** shows the CAPA tile (waiting for verification, or your open CAPAs) and **My CAPAs**;
   the **CAPA** register filters by site, status, severity, responsible and overdue, and exports CSV.

**5. Look around as Sara (5 min).** Switch to **Sara Dahl**.
1. **Dashboards**: six months of demo history. Change the **Period** (for example *12 months*, or
   **Custom** with your own dates), the site and the inspection type (type in the list to narrow it);
   switch the trend metric; **Show as table**; **Export CSV**. Click a bar in **Top defects** to
   open those defects, a tile to open its inspections, a month to look at that month only, a site
   row to show that site. The **CAPAs** card links into the register.
2. **Cost of poor quality**: total, labour and material against the previous period; rank defect
   types **by cost** or **by quantity**; pick one **Site** to see its own currency. Click a supplier
   in **By supplier**.
3. **Suppliers** (under Manage): the scorecard, lowest score first (the formula is under the title).
   Sort by a column or filter in a heading, open a supplier for its trend, top defects and open
   CAPAs, and **Export CSV**.
4. **Search** (top bar, or Ctrl/Cmd+K): type an order, item or inspection number, a supplier or a
   word from a CAPA; arrows and Enter open a hit. **Theme** (user menu): Light, Dark or System.
5. **Checklists**: open *Final inspection – extruded profiles*. Under **Sampling**, **Try a lot size**
   (for example 500, then 5,000) to see the sample size and the accept/reject numbers per severity.
   **New version** would create a draft to edit and publish.
6. **Settings** (grouped menu; a select on a phone): **General** (company logo for light and dark
   mode, largest upload, who gets failed results and overdue CAPAs), **Sites and rates** (hourly rate,
   currency and company registration number per site), **Items**, **Product types** and
   **Suppliers** (kept by hand or synced from the ERP or Power BI under **Data sync** and
   **Power BI**; never-used product types and defect types can be deleted), **Defect catalogue**
   (names in four languages), **Orders** (order source per site, **Sync now**), **Exchange rates**,
   **CAPA** (the supplier escalation text in four languages), **Audit log** (last 30 days on screen,
   CSV export for any range), **E-mail outbox** (click an e-mail to read what Mette and Jonas were
   sent) and **Background jobs** (**Run jobs now**).
7. **My settings** (avatar menu): language, theme and, per notification type, whether it comes in
   the app, by e-mail, both or not at all.

**6. The supplier's side (4 min).**
1. As **Sara Dahl**, open an approved inspection of an incoming order (for example from the register,
   type *Incoming goods*). The **Supplier** card says whether the supplier can see it; **Share with
   supplier** releases it (and **Stop sharing** withdraws it). **Settings › Users** lists DAFA and
   supplier users; **Invite supplier user** sends an invitation (read it in the e-mail outbox).
2. Switch to **Katarzyna Zielińska** (Vistula Foam). She sees only **My work**, **Inspections**,
   **Defects** and **CAPA** of her company: no costs, no DAFA names, no other suppliers.
3. Open the CAPA marked **Not answered**: **Write your answer** (her reference, e.g. an 8D number,
   and the response), then **Add action** and **Mark done** on it. DAFA's actions are read-only for
   her, and she cannot verify or close the CAPA. The answer shows on the CAPA for DAFA, and the CAPA's
   responsible (her contact on the page) gets a notification.

**7. The new checklist engine (5 min).**
1. As **Jonas Berg** (switch to English in My settings if you like), open the in-progress
   *Outgoing delivery* audit on **My work**. The top says **Limits from the PROFILE specification,
   revision 1**; the **Score** card shows the weighted score against the pass mark of 80 %.
2. **Is the delivery complete…?** › **No**: a follow-up question appears (marked *Follow-up*), the
   item asks for a photo, and Mette (the site's QC manager) gets a *checklist alert* in Danish.
3. Overall appearance has 2 of 5 stars, below the pass mark, so *What did you see?* is shown and a
   comment is required. Try the counter (− / +), **Today** for the date, the red-to-green
   **slider** (drag, tap a number or use the arrow keys) and the 1–10 **scale**.
4. **Wall thickness** is bound to the specification: limits 1.85–2.15 mm, *Critical to quality*.
   Enter `1.82` and the result turns to Fail with a critical nonconformity. Answer **Does the
   customer collect…?** with **Yes** and the *Transport* section is skipped.
5. As **Sara Dahl**: **Checklists** › the outgoing audit › **New version** shows the editor: answer
   types, *Photo required*, points and section weights, **Result and score** (defects, score or
   both) and **Conditional logic** per item. **Settings › Product types › Specifications** keeps the
   characteristics per product type; saving makes a new revision, and inspections already started
   keep the limits they copied. The register shows the score under the result, and the quality
   dashboard has an **Average score** tile.

**8. After the result: re-inspection, switching, approvals, concessions and NCRs (6 min).**
1. As **Sara Dahl**, **Approvals** lists what waits for her: inspections to approve, **Second
   approvals** and **Concessions waiting for you**. Open the inspection under Second approvals: the
   banner says Mette changed the result to a better one. **Give second approval** (or **Return**);
   the **Approvals** card and the PDF show both steps. **Settings › Approvals** sets when a second
   approval is needed and who gives it.
2. **Inspections** › **All** › filter **Re-inspections: Only re-inspections**. Open one: the
   **Follow-up** card links its original (a failed incoming inspection), whose card lists the
   re-inspection and its result. **Re-inspect** on a failed inspection starts one with the same
   checklist version and a new sample. **Dashboards** shows re-inspections in their own tile; pass
   rate and first-pass yield count the original.
3. **Suppliers** › *Baltic Rubber Compounds* (pick **12 months**, or open it from search): the
   **Sampling level** card shows **Tightened inspection** for incoming goods, the lots behind it and
   the history. **Set by hand** (admins) changes it with a reason. A new incoming inspection for
   Baltic shows the level next to its status and uses the tightened acceptance numbers. **Settings ›
   Sampling switching** chooses the inspection types and where reduced inspection is allowed.
4. **NCR** (under Manage): material on hold in every status. Open the one **In review**: the review
   board's recommendations, **Decide** (use as is needs an approved concession: **Request
   concession**), **Raise CAPA**, and **Share with supplier**. A decided NCR is closed with what was
   done. **Concessions** has its own register; a concession needs a first and, by default, a second
   approval. As **Katarzyna Zielińska**, **NCR** on My work shows the NCR shared with Vistula Foam,
   read-only.

**9. Instruction documents (5 min).**
1. As **Sara Dahl**, open **Settings › Documents** (QC managers such as **Mette Holm** and Management
   see only this part of Settings, for their sites). The tiles count approved documents, those
   waiting for approval (one for Sara), reviews due and how many inspectors have read the current
   versions. Filter by **Linked to**, **Status**, **Owner** or **Site**, search, or **Export CSV**.
2. Open *Incoming goods: foam roll checks*: Rev C became effective five days ago, so the **Read by
   inspectors** card shows who has not read it yet (**Remind**). **Versions** lists B and C;
   **Compare** shows what changed. **Upload new version** opens the dialog: drop a PDF (and a copy
   per language if you have one), choose **Changes how to inspect** or **Correction only**, write the
   change note and **Send for approval**. Nobody approves their own upload: the approver is the
   site's QC manager, or an administrator or group QC manager.
3. Open *Thickness and grammage of breathable membranes*: Giulia's first issue waits for approval;
   **Approve** it (or **Send back** with a comment). *Visual and dimensional check of die-cut
   gaskets* shows Rev D in review while Rev C stays in force.
4. As **Jonas Berg**, start an **Incoming goods** inspection. The **Instructions** card shows the foam
   roll document with *What changed in Rev C*; **Open** or **Download** it and press **I have read
   this**. Until then the inspection cannot be submitted (it says which document to confirm). On the
   *Packaging* question, **How to check** opens page 3.
5. As **Sara Dahl**, **Settings › Product types** › *Extruded profiles* (or an inspection type or an
   item) shows **Instruction documents** with **Link existing** and **Upload new**; an item lists
   what it inherits and can **Hide here**. **Checklists** › an item's **How to check** chooses the
   document and page. As **Katarzyna Zielińska**, **Documents** lists the foam roll checks shared
   with suppliers.

**10. E-mail, Power BI and AI assistance (4 min).**
1. As **Sara Dahl**, open **Settings › E-mail**. The test site is in **test mode**: e-mails stay in
   the outbox. **Send test e-mail** puts one there; the **E-mail outbox** shows its status. In
   production the same page shows Microsoft Graph, the sender mailbox and the app registration,
   and failed e-mails can be sent again.
2. **Settings › Reporting API**: **New key**, tick a site and **Make key**. The key is shown once.
   Open a dataset (for example *supplier-scores*) to see its columns. **Revoke** stops the key at
   once.
3. **Settings › AI assistance** shows the **demo provider**: canned examples made in the app, and
   nothing is sent anywhere. It is on in the demo.
4. As **Li Wei**, log a defect, type *Deep scratches on the face* in the description and press
   **Suggest defect type**. The suggestions are marked **Demo**; **Use** fills the type and severity
   in, and **Save** records the accepted suggestion in the audit log.
5. As **Mette Holm**, open a CAPA. The **Root-cause suggestion** card gives five whys, a root cause
   and three actions. **Use as root cause** and **Add as action** only fill the forms in; nothing is
   saved until you press Save.

Henrik Vang (management) sees the dashboards and the register for all sites but cannot inspect or
approve. Freja Lund (production) can run in-line checks.
