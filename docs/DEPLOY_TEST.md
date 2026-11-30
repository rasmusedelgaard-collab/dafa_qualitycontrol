# Test site on monsterasp.net

Operations note for the DAFA Quality **test site**: <https://dafaquality.runasp.net>.
Part 1 is for the owner; part 2 is for whoever maintains the deployment.

## Part 1: for the owner

### What the test site is

- A place to try DAFA Quality with **demo data only**: four sites (DK, PL, IT, CN), nine demo users,
  demo orders, four published checklists and about six months of finished inspections so the
  dashboards have something to show.
- Sign-in is **Dev mode**: anyone who knows the shared **access code** can pick any demo user. There is
  no real authentication, so the site is protected only by that code.
- E-mails are **not sent**. They are kept in an outbox that administrators can read under
  **Settings › System › E-mail outbox**.

### What it is not

- Not production. Never enter real inspection results, real photos of customer goods, personal
  data or anything confidential. Treat everything on it as visible to anyone with the code.
- Not permanent. The database is **wiped and refilled with demo data** whenever a new version
  changes the data model (see "When test data is wiped" below). Anything you typed in is then gone.
- Not connected to any ERP system. Orders are generated demo orders.

### How a new version reaches the test site

1. A pull request is merged into `main` on GitHub (this is the only step a person does).
2. GitHub Actions runs **CI** on `main`: web app lint, tests and build, API build and tests, then it
   packs API and web app together.
3. When CI succeeds, the **Deploy test** workflow starts by itself, copies the package to
   monsterasp.net with Web Deploy and opens `/healthz` on the site until it answers (up to about three
   minutes, because the first start after a data model change rebuilds the database).
4. Green tick on Deploy test = the new version is live. Open the site and sign in.

Pull requests and other branches never deploy. Only `main` reaches the test site.

### When test data is wiped

The deploy sets `Database:RecreateOnModelChange=true`. When the app starts it compares a fingerprint
of its data model with the one stored in the database. If they differ, it drops all tables, creates
them again and fills in the demo data. Releases that add or change stored fields do this (for
example Release 1 adds fields compared with the foundation release, so the first deploy of Release 1
wipes the test database). After such a deploy everyone sees the demo-user picker again.

Versions that do not change the data model keep the test data.

## Part 2: for the developer

### GitHub secrets and variables

Set under **GitHub › repository › Settings › Secrets and variables › Actions**. Values never go in
the repository. The panel names below are as monsterasp.net shows them at the time of writing;
see also monsterasp.net's own guide: <https://help.monsterasp.net/websites/git-deploy/github-actions>.

**Secrets** (all required; without them the deploy is skipped, see "Diagnostics"):

| Secret | What it is | Where to find the value |
|---|---|---|
| `MONSTERASP_WEBDEPLOY_URL` | The **Web Deploy publishing server**, of the form `https://siteNNNNN.siteasp.net:8172` (the full `…/msdeploy.axd?site=siteNNNNN` also works). **Not** the website address. | Control panel › the website › Web Deploy (publishing) details: the server/host and port 8172. |
| `MONSTERASP_WEBDEPLOY_SITE` | The site name on the host, `siteNNNNN`. | Same Web Deploy details: site name. |
| `MONSTERASP_WEBDEPLOY_USERNAME` | Web Deploy login. | Same Web Deploy details: login. |
| `MONSTERASP_WEBDEPLOY_PASSWORD` | Web Deploy password. | Same Web Deploy details: password (can be reset there). |
| `MONSTERASP_DB_CONNECTION_STRING` | SQL Server connection string of the site's MSSQL database. | Control panel › Databases › the MSSQL database: server, database name, login; use the connection string the panel offers and fill in the database password. |
| `MONSTERASP_DEV_ACCESS_CODE` | The shared access code people type before picking a demo user. **At least 12 characters**, or the app refuses to start (the workflow then skips the deploy). | Chosen by you. Change it here and re-deploy to lock people out. |

**Variables** (optional):

| Variable | Default | What it does |
|---|---|---|
| `MONSTERASP_SITE_URL` | not set | The public address, `https://dafaquality.runasp.net`. Used for the health check after deploy and for links in e-mails (`App:BaseUrl`). Without it the health check is skipped. |
| `MONSTERASP_ALLOW_UNTRUSTED_CERT` | `true` | Web Deploy accepts the host's certificate without checking it, as in monsterasp.net's documented command. Set `false` to require a trusted certificate. |
| `PUBLISH_RUNTIME` | `win-x86` | Used by CI when packing. monsterasp.net app pools are 32-bit by default. If the site is switched to 64-bit, set `win-x64`; the two must match. |
| `PUBLISH_SELF_CONTAINED` | `false` | `false` uses the .NET 10 runtime installed on the host. Set `true` if the host has no .NET 10: the package then carries its own runtime (larger, slower deploy). |

### Re-running a deploy

- **Same version again** (after fixing a secret, or the host was down): open the failed run under
  **Actions › Deploy test** and choose **Re-run jobs**.
- **Deploy without a new merge**: **Actions › Deploy test › Run workflow**, branch `main`. Leave
  `ci_run_id` empty to deploy the latest successful CI run on `main`, or enter the ID of a CI run (the
  number in its URL) to deploy that one, e.g. to roll back. "Run workflow" only appears for workflow
  files that exist on `main`.

### Diagnostics

The workflow explains itself; read the run's **Summary** and the log of the step that failed.

| What you see | Meaning and fix |
|---|---|
| Run is green but the summary says **Deploy skipped** | One or more secrets are missing, or the access code is shorter than 12 characters. Nothing was deployed. Add or fix the secret, then Run workflow. |
| Step *Locate Web Deploy* logs `host is runasp.net (the website address, wrong for Web Deploy)` and a warning | `MONSTERASP_WEBDEPLOY_URL` holds the website address. Use the Web Deploy server `siteNNNNN.siteasp.net:8172` from the panel. This is the most common mistake. |
| Same step logs `host is other host` | Check the server name in the panel; it normally ends in `.siteasp.net` and uses port 8172. |
| *Deploy with Web Deploy* fails with `ERROR_USER_UNAUTHORIZED` / 401 | Wrong login, password or site name. Compare with the panel; reset the Web Deploy password if needed. |
| *Deploy with Web Deploy* fails with a connection or timeout error | Wrong server or port, or the host is down. Retry later; check the panel. |
| *Verify /healthz* fails, site shows **HTTP Error 500.30** | The app started and stopped. Usual causes: wrong or unreachable database connection string, or the access code. Check the website's logs in the control panel. |
| Site shows **HTTP Error 500.31** | The host has no .NET 10 runtime. Set the variable `PUBLISH_SELF_CONTAINED` to `true`, merge or re-run CI on `main`, deploy again. |
| Site shows **HTTP Error 500.32** | 32/64-bit mismatch between the package and the site. Make `PUBLISH_RUNTIME` (`win-x86` or `win-x64`) match the site's bitness setting. |
| *Verify /healthz* retries for three minutes, then fails, no error page | First start after a data model change can be slow on shared hosting. Open `/healthz` yourself after a minute; if it answers `Healthy`, re-run the job to get a green tick. |

`/healthz` only says the app is running. It is reached after the database has been created and
seeded, because the app does that before it starts answering.

### What the deploy writes on the host

The package from CI (API plus the built web app in `wwwroot`) is synchronised to the site with the
site taken offline during the copy (`app_offline.htm`). The workflow writes
`appsettings.Production.json` into the package with the test-mode settings below; it is never
committed. Two folders survive every deploy because Web Deploy skips them:

- `App_Data` – uploaded photos and signatures (`App_Data/files`) and the keys that sign the
  sign-in cookie (`App_Data/keys`, so a deploy does not sign people out).
- `.well-known` – the host's HTTPS certificate renewal.

When the database is recreated, photo files of the old inspections stay in `App_Data/files` but are
no longer referenced. They are harmless; delete the folder's contents through the panel's file
manager if space matters.

### Settings of note

Set by the workflow in `appsettings.Production.json` (environment variables in the control panel,
if set, override them; use `__` for `:`, e.g. `Seed__DemoHistory`):

| Setting | Test site | Notes |
|---|---|---|
| `Auth:Mode` | `Dev` | Demo-user picker. Production uses `Entra`. |
| `Auth:Dev:AccessCode` | from the secret | At least 12 characters outside Development. Ten wrong codes from one address block it for ten minutes. |
| `Database:Provider` | `SqlServer` | Local development uses `Sqlite`. |
| `ConnectionStrings:Default` | from the secret | |
| `Database:RecreateOnModelChange` | `true` | **Test site only.** Drops and recreates all tables when the data model changes, unless the change only adds tables, columns or indexes: those are added in place and the data is kept. Refused at start-up unless `Auth:Mode=Dev`; production uses migrations (RUNBOOK §4). |
| `Seed:DemoData` | `true` | Demo users (also the two supplier users Katarzyna Zielińska and Tomas Petrauskas), suppliers and checklists (and, with `Orders:Provider=Demo`, demo orders; sites, types and the defect catalogue are always seeded). Only works with `Auth:Mode=Dev`. Each part is seeded only into an empty table; nothing is overwritten. |
| `Seed:DemoHistory` | `true` | About 110 finished inspections over six months across the four sites (results, defects, overrides, returns, some open work) for the dashboards. Needs `Seed:DemoData`; only seeded while there are no inspections at all. Also shares the latest approved inspections with the two demo suppliers and escalates a CAPA to Vistula Foam. |
| `App:BaseUrl` | from `MONSTERASP_SITE_URL` | Makes links in e-mails absolute. |

Defaults from `appsettings.json` that the test site keeps:

| Setting | Test site | Notes |
|---|---|---|
| `Email:Provider` | `Outbox` | E-mails are only stored (Settings › System › E-mail outbox; click one to read it). `Smtp` with `Email:Smtp:Host`, `Port`, `User`, `Password`, `From`, `EnableSsl` sends them through the "Send e-mails" job every 5 minutes. Keep `Outbox` on the test site: demo users have `example.com` addresses. |
| `Orders:Provider` | `Demo` | Generated orders per site. `Sql` reads each site's ERP database read-only; the connection per site goes in `Orders:Sources:<site code>` (`ConnectionString`, `ProductionQuery`, `PurchaseQuery`). See [`ORDER_SOURCE.md`](ORDER_SOURCE.md). Keep `Demo` on the test site. |
| `Orders:SyncMinutes` | `15` | Order sync interval. Settings › Orders › Sync now runs it at once. |
| `Files:Provider` | `Local` | Photos and signatures under `App_Data/files` on the host. |
| `Jobs:Enabled`, `Jobs:TickMinutes` | `true`, `5` | Background jobs (order sync, e-mail). On shared hosting the app may sleep when nobody uses it; jobs then run when it wakes. Settings › System › Run jobs now runs them at once. |
| `DataProtection:KeysPath` | `App_Data/keys` | |
| `Auth:SignInRateLimit` | `20` | Sign-in, invitation and access-code requests per minute per address; more get 429. |

### Sign-in at go-live: Microsoft Entra ID and External ID

With `Auth:Mode=Entra` DAFA staff sign in with Microsoft Entra ID and suppliers with Microsoft
Entra External ID. The values below are placeholders; put the real ones in Key Vault or App
Service settings (see RUNBOOK.md), never in the repository.

```json
"AzureAd": {
  "Instance": "https://login.microsoftonline.com/",
  "TenantId": "<DAFA tenant id>",
  "ClientId": "<app registration client id>",
  "ClientSecret": "<from Key Vault>"
},
"ExternalId": {
  "Authority": "https://<external tenant>.ciamlogin.com/<external tenant id>/v2.0",
  "ClientId": "<External ID app client id>",
  "ClientSecret": "<from Key Vault>",
  "CallbackPath": "/signin-supplier"
},
"Auth": {
  "Mode": "Entra",
  "BootstrapAdmins": [ "<first admin's e-mail or UPN>" ],
  "SignInRateLimit": 20,
  "Entra": {
    "RoleMappings": [
      { "Group": "<object id of the DK quality group>", "Roles": [ "Inspector", "QcManager" ], "Sites": [ "DK" ] },
      { "Group": "<object id of the PL inspector group>", "Roles": "Inspector", "Sites": "PL" },
      { "AppRole": "Quality.Admin", "Roles": [ "Admin" ], "Sites": [ "*" ] }
    ]
  }
}
```

- **Internal users.** Each entry of `Auth:Entra:RoleMappings` names an Entra group (its object id, as
  sent in the `groups` claim) or an app role value (the `roles` claim), the roles it gives
  (`Inspector`, `QcManager`, `Production`, `Management`, `Admin`; an array or one string separated
  by commas) and the sites (site codes, or `*` for all). The mapping is applied at every sign-in and
  all matching entries add up. Users matched by a mapping show their roles read-only in Settings ›
  Users; someone who leaves all mapped groups loses the roles at the next sign-in. Users in no mapped
  group keep the roles an admin gave them in Settings › Users. `Supplier` is never given by a
  mapping. Without any mapping, roles come only from Settings › Users and `Auth:BootstrapAdmins`
  (always Admin).
- **Groups in the token.** In the app registration, emit group ids in the ID token (security groups
  or "groups assigned to the application"). A user in too many groups gets no group list (groups
  overage); the app then leaves the roles as they are and logs a warning. Use app roles for such
  users, or assign only the relevant groups to the application.
- **Suppliers.** Create an External ID (external) tenant with an e-mail + password user flow
  (sign-up allowed only from the invitation, self-service password reset on) and an app registration
  with the redirect URI `https://<site>/signin-supplier` and the `openid profile email` scopes. The
  `ExternalId` section turns on "Supplier sign-in" on the sign-in page. An admin invites a supplier
  user in Settings › Users; the e-mail link (`/invite?token=…`, valid 7 days, once) leads to External
  ID, and the first sign-in binds the External ID account to the user when its verified e-mail is the
  invited one. Passwords, resets and lockout are External ID's; the app keeps none.

### Files: test site versus go-live

On the test site files are plain files in `App_Data/files` on the monsterasp.net host (kept across
deploys, not backed up by us). At go-live `Files:Provider=AzureBlob` stores them in Azure Blob
Storage (`Files:AzureBlob:ServiceUri`, `Files:AzureBlob:Container`, default `quality`), reached with
the App Service's managed identity. Nothing is migrated from the test site.

### Go-live on Azure (pointer)

Production is described in [`RUNBOOK.md`](RUNBOOK.md): Azure App Service (Linux), Azure SQL with
Entra-only sign-in, Blob Storage, Key Vault and Application Insights from `infra/main.bicep`,
`Auth:Mode=Entra`, `Files:Provider=AzureBlob`, `Orders:Provider=Sql`, `Email:Provider=Graph`, no demo
data and EF Core migrations (`Database:Schema=Migrate`) instead of recreate. The app refuses
`Database:RecreateOnModelChange` outside `Auth:Mode=Dev`, so the recreate switch of this test site
can never drop a production database. The test site keeps running as it is.
