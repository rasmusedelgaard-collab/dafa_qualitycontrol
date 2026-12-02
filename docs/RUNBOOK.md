# DAFA Quality: production runbook (Azure)

For DAFA's IT partner, who sets up and runs production, and for the owner, who takes the decisions
listed at the end. The test site on monsterasp.net is described separately in
[`DEPLOY_TEST.md`](DEPLOY_TEST.md) and keeps running as it is.

> **Status.** Nothing has been deployed to Azure yet. The template (`infra/main.bicep`) is
> compiled and linted in CI, and the production code paths are covered by unit tests. Nothing
> has been run against a real subscription, Entra tenant, External ID tenant or mailbox. Plan
> the first deployment as a trial: deploy, test against the checklist below, then go live.

Contents

1. [Architecture](#1-architecture)
2. [What is in the repository](#2-what-is-in-the-repository)
3. [Prerequisites](#3-prerequisites)
4. [Database schema (go-live prerequisite)](#4-database-schema-go-live-prerequisite)
5. [First deployment, step by step](#5-first-deployment-step-by-step)
6. [Configuration reference](#6-configuration-reference)
7. [Data from the test site](#7-data-from-the-test-site)
8. [Go-live checklist](#8-go-live-checklist)
9. [Operations](#9-operations)
10. [Security notes](#10-security-notes)
11. [Data retention](#11-data-retention)
12. [Monthly cost (estimate)](#12-monthly-cost-estimate)
13. [Decisions the owner must take before go-live](#13-decisions-the-owner-must-take-before-go-live)
14. [What has and has not been verified](#14-what-has-and-has-not-been-verified)

---

## 1. Architecture

One web app serves the browser app (React, installable on phones) and its API (.NET 10). It runs on
Azure App Service (Linux) in **West Europe** by default. All four sites (DK, PL, IT, CN) share
**one application database**; a site is a row in that database, and the app enforces who sees which
site. Each site's **ERP database** is a separate, read-only source of production and purchase
orders.

```mermaid
flowchart LR
  subgraph Users
    staff["DAFA staff<br/>(browser, phone)"]
    sup["Supplier users<br/>(browser)"]
  end

  subgraph Identity["Microsoft identity"]
    entra["Microsoft Entra ID<br/>DAFA tenant<br/>(groups → roles, sites)"]
    extid["Entra External ID<br/>supplier tenant<br/>(invited users, own passwords)"]
  end

  subgraph RG["Azure resource group (West Europe)"]
    app["App Service (Linux, .NET 10)<br/>web app + API + background jobs<br/>managed identity"]
    slot["staging slot<br/>(same app, jobs off)"]
    sql[("Azure SQL<br/>one database, all sites<br/>Entra-only sign-in<br/>PITR + long-term backups")]
    blob[("Storage account<br/>private containers:<br/>quality (photos, signatures)<br/>dataprotection (cookie keys)")]
    kv["Key Vault<br/>few secrets + cookie key"]
    mon["Application Insights<br/>+ Log Analytics<br/>alerts → e-mail"]
  end

  erp[("Site ERP databases<br/>DK · PL · IT · CN<br/>read-only views")]
  graph["Microsoft Graph<br/>sendMail (Exchange Online)"]
  gh["GitHub Actions<br/>CI + manual deploy<br/>(OIDC, environment 'production')"]
  pbi["Power BI (optional)<br/>read-only"]

  staff -->|HTTPS| app
  sup -->|HTTPS| app
  app -. sign-in .-> entra
  app -. sign-in .-> extid
  app -->|managed identity| sql
  app -->|managed identity| blob
  app -->|managed identity| kv
  app -->|managed identity| graph
  app -->|read-only SQL| erp
  app --> mon
  gh -->|zip deploy| slot
  slot -->|swap| app
  pbi -.-> sql
```

Key points:

- **No passwords between Azure services.** The app reaches SQL, Blob Storage, Key Vault and Microsoft
  Graph with its system-assigned managed identity. Storage account keys are switched off; SQL accepts
  only Entra identities.
- **What still needs a secret** (kept in Key Vault, referenced from app settings): the client secret
  of the internal app registration, the client secret of the External ID app registration, the ERP
  connection strings if they use SQL logins, and the SMTP password if SMTP is chosen instead of Graph.
- **Background jobs** (order sync every 15 minutes, e-mail every 5 minutes, CAPA reminders, data
  retention daily) run inside the production web app. The staging slot has them switched off so
  nothing runs twice.

## 2. What is in the repository

| Path | What it is |
|---|---|
| `infra/main.bicep` | Everything in the resource group (section 1). One file, parameters with defaults. |
| `infra/main.example.bicepparam` | Example parameters with placeholders. Copy to `infra/main.bicepparam` (git-ignored). |
| `.github/workflows/ci.yml` | Builds and tests on every push; publishes `api-publish` (test site, Windows) and `api-publish-linux` (Azure). Job `infra` compiles and lints the Bicep. |
| `.github/workflows/deploy-prod.yml` | Manual production deploy (section 9.4). Does nothing until configured. |
| `.github/scripts/check_deployment.sh` | Health and version check used by the deploy. |
| `.github/workflows/deploy-test.yml` | Test site only; unchanged by production. |

## 3. Prerequisites

**People and access**

- An Azure subscription for DAFA (EU billing). The person deploying needs **Owner** (or Contributor +
  User Access Administrator) on the resource group, because the template creates role assignments.
- In the DAFA Entra tenant: rights to create security groups and app registrations, and a **Global
  Administrator or Privileged Role Administrator** once, to grant the Graph `Mail.Send` permission
  (step 7) and admin consent.
- An Exchange Online administrator once, for the mailbox restriction (step 7).
- Admin rights on the GitHub repository (environments, variables).
- If suppliers sign in at go-live: rights to create an **External ID (external) tenant** linked to the
  subscription.

**Tools on the admin's machine**: Azure CLI 2.60 or later (`az bicep install`), the .NET 10 SDK and
`dotnet-ef` (only for section 4), and a SQL client that supports Entra sign-in (Azure Data Studio,
SQL Server Management Studio 20+, `sqlcmd` (Go) or the Azure portal's Query editor).

**Decisions** in section 13 should be taken first; several are parameters.

## 4. Database schema (go-live prerequisite)

The test site creates its tables with `EnsureCreated` and, when the data model changes, **drops and
recreates them** (`Database:RecreateOnModelChange=true`). That is acceptable for demo data and
never for production. Since round 3, batch B a change that only **adds** tables, columns or indexes
is applied in place on the test site and its data is kept (`SchemaUpgrader`); any other change
still recreates. The app now protects production in three ways:

1. `Database:RecreateOnModelChange=true` is **refused at start-up** unless `Auth:Mode=Dev` (the test
   site). Production runs `Auth:Mode=Entra`, so the app stops instead of dropping anything. The drop
   routine itself refuses again outside the test site.
2. With `EnsureCreated` outside the test site, a database whose schema does not match the app makes
   the app **refuse to start** (it never changes or drops existing tables).
3. Production uses `Database:Schema=Migrate` (the template's default): the app applies **EF Core
   migrations** at start-up. If the build contains **no migrations**, the app refuses to start and
   changes nothing.

**The repository contains no migrations yet** (the build sessions had no .NET SDK). Creating the
initial migration is therefore a **go-live prerequisite**, done once by a developer with the .NET 10
SDK, on a branch, merged through a pull request:

```bash
dotnet tool install --global dotnet-ef --version 10.0.0   # or: dotnet tool update --global dotnet-ef
git switch -c db/initial-migration

dotnet ef migrations add InitialCreate \
  --project src/api/Dafa.Quality.Infrastructure \
  --startup-project src/api/Dafa.Quality.Api \
  --output-dir Data/Migrations

dotnet build Dafa.Quality.sln && dotnet test Dafa.Quality.sln
git add src/api/Dafa.Quality.Infrastructure/Data/Migrations
git commit -m "Initial EF Core migration (SQL Server)"
```

- Migrations are generated for **SQL Server** by `Data/DesignTimeDbContextFactory.cs`; generating
  needs no database. The test site (EnsureCreated) and local Sqlite are not affected.
- Review the generated SQL once: `dotnet ef migrations script --idempotent -p src/api/Dafa.Quality.Infrastructure -s src/api/Dafa.Quality.Api -o initial.sql`.
- **Every later change to the data model** needs a new migration in the same pull request
  (`dotnet ef migrations add <Name> ...` as above). Without it, production keeps the old schema:
  EF Core then fails on the new columns. A developer checklist item: "model changed → migration
  added".
- Do **not** create the production database with `EnsureCreated` and switch to migrations later:
  the first migration would try to create tables that already exist. If it ever happened, mark the
  initial migration as applied (`INSERT INTO __EFMigrationsHistory (MigrationId, ProductVersion)
  VALUES ('<id>_InitialCreate', '10.0.0')`) after checking the schema is identical.
- The app's identity needs `db_ddladmin` to apply migrations at start-up (step 4). To remove that
  right later, apply migrations from the pipeline or by hand with
  `dotnet ef database update -p ... -s ... -- "<connection string>"` and drop the role membership.

`Database:Schema=EnsureCreated` remains available for a **trial** deployment on an empty database
before the migration exists. Delete that trial database before go-live (section 7).

## 5. First deployment, step by step

Placeholders: `<rg>` resource group, `<sub>` subscription, `<app>` the web app name from the outputs.

### Step 1. Groups and resource group

Create in Entra ID (security groups):

| Group | Purpose |
|---|---|
| `sg-dafa-quality-sql-admins` | Entra administrators of the SQL server (IT partner, 1-2 DAFA people). |
| `sg-dafa-quality-keyvault-admins` | May set Key Vault secrets (IT partner). |
| Quality groups per site and role (e.g. `sg-qc-dk-managers`, `sg-qc-pl-inspectors`, `sg-group-management`) | Mapped to app roles and sites in step 5. Existing groups can be reused. |

```bash
az login
az account set --subscription <sub>
az group create --name <rg> --location westeurope --tags application=dafa-quality environment=prod
```

### Step 2. Parameters

```bash
cp infra/main.example.bicepparam infra/main.bicepparam   # git-ignored, never commit it
```

Fill in at least `sqlAdminGroupName`, `sqlAdminGroupObjectId`, `keyVaultAdminGroupObjectId`,
`alertEmails` and `bootstrapAdmins`. Leave `entraClientId`, `externalIdAuthority`,
`externalIdClientId` and `publicHostName` empty on the first run if the registrations and the domain do
not exist yet; they are filled in later and the template is deployed again. Every parameter is
described in `infra/main.bicep`.

### Step 3. Deploy the template

```bash
az deployment group what-if  -g <rg> -f infra/main.bicep -p infra/main.bicepparam
az deployment group create   -g <rg> -f infra/main.bicep -p infra/main.bicepparam --name dafa-quality
az deployment group show -g <rg> -n dafa-quality --query properties.outputs
```

Note the outputs: `webAppName`, `webAppDefaultHostName`, `stagingSlotHostName`, `sqlServerFqdn`,
`sqlDatabaseName`, `keyVaultName`, `storageAccountName` and `sqlGrantScript`.

The template can be deployed again at any time (idempotent). **It owns all app settings**: settings
added by hand in the portal are removed by the next deployment. Add them to `extraAppSettings` or
`keyVaultReferences` instead.

### Step 4. SQL access for the app

The template makes the server Entra-only, but a database user for the app's identity can only be
created with T-SQL by an Entra administrator.

1. Allow your own address for the session: portal › SQL server › Networking › Add your client IPv4
   address (remove it afterwards), or `az sql server firewall-rule create -g <rg> -s <sql server>
   -n admin-tmp --start-ip-address <ip> --end-ip-address <ip>`.
2. Connect to **the application database** (not `master`) as a member of `sg-dafa-quality-sql-admins`
   with "Microsoft Entra MFA".
3. Run the `sqlGrantScript` output. For the default names it is:

```sql
CREATE USER [app-dafaquality-prod-xxxxxx] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [app-dafaquality-prod-xxxxxx];
ALTER ROLE db_datawriter ADD MEMBER [app-dafaquality-prod-xxxxxx];
ALTER ROLE db_ddladmin  ADD MEMBER [app-dafaquality-prod-xxxxxx];   -- applies migrations at start-up
-- staging slot (if enableStagingSlot=true): its own identity
CREATE USER [app-dafaquality-prod-xxxxxx/slots/staging] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [app-dafaquality-prod-xxxxxx/slots/staging];
ALTER ROLE db_datawriter ADD MEMBER [app-dafaquality-prod-xxxxxx/slots/staging];
ALTER ROLE db_ddladmin  ADD MEMBER [app-dafaquality-prod-xxxxxx/slots/staging];
```

Optional, for Power BI (brief §5): a read-only group.

```sql
CREATE USER [sg-dafa-quality-powerbi-readers] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [sg-dafa-quality-powerbi-readers];
```

4. Remove your temporary firewall rule.

### Step 5. Sign-in for DAFA staff (Microsoft Entra ID)

1. Entra admin center › App registrations › New registration: name "DAFA Quality", single tenant,
   redirect URI (Web) `https://<public host>/signin-oidc`. Add the default host
   `https://<app>.azurewebsites.net/signin-oidc` too until the custom domain exists. Front-channel
   logout URL `https://<public host>/signout-oidc`.
2. Certificates & secrets › New client secret (12 or 24 months; note the expiry for section 9.6).
   Store it in Key Vault:
   ```bash
   az keyvault secret set --vault-name <key vault> --name AzureAd--ClientSecret --value '<secret>'
   ```
3. Token configuration › Add groups claim: **Security groups** (or "Groups assigned to the
   application"), ID token, "Group ID". Users in more than about 200 groups get no group list
   (overage); assign only the relevant groups to the application (Enterprise applications › Users
   and groups, needs Entra ID P1) or use app roles for them.
4. Optional app roles (App roles › Create): e.g. value `Quality.Admin` for the QC department.
5. Enterprise applications › DAFA Quality › Properties: "Assignment required" = Yes, then assign the
   Quality groups, so only intended people can sign in.
6. Map groups and app roles to app roles and sites in the parameter `entraRoleMappings`:

   | Mapping | Roles | Sites |
   |---|---|---|
   | group `sg-qc-dk-managers` | `QcManager,Inspector` | `DK` |
   | group `sg-qc-pl-inspectors` | `Inspector` | `PL` |
   | group `sg-production-it` | `ProductionUser` | `IT` |
   | group `sg-group-management` | `Management` | `*` |
   | app role `Quality.Admin` | `Admin` | `*` |

   Roles: `Inspector`, `ProductionUser`, `QcManager`, `Management`, `Admin`. Sites: `DK`, `PL`, `IT`,
   `CN` or `*`. All matching entries add up and are applied at every sign-in; users matched by a
   mapping see their roles read-only in Settings › Users. `Supplier` is never given by a mapping.
   People in no mapped group keep the roles an admin gives them in Settings › Users. The addresses
   in `bootstrapAdmins` are always Admin (the first administrators; keep the list short).
7. Set `entraClientId` (application id) in `infra/main.bicepparam` and deploy the template again.

### Step 6. Sign-in for suppliers (Microsoft Entra External ID), optional at go-live

1. Create an External ID (external) tenant for DAFA suppliers (Entra admin center › Manage tenants ›
   Create › External). Link it to the subscription for billing (first 50,000 monthly active users are
   free).
2. In that tenant: user flow "Sign up and sign in" with **Email with password**, attributes e-mail and
   display name; self-service password reset on. The app only lets invited people in (it binds the
   External ID account to the invited user at the first sign-in when the verified e-mail matches).
3. App registration in the external tenant: redirect URI (Web) `https://<public host>/signin-supplier`,
   front-channel logout `https://<public host>/signout-callback-supplier`, client secret, add the
   application to the user flow.
4. ```bash
   az keyvault secret set --vault-name <key vault> --name ExternalId--ClientSecret --value '<secret>'
   ```
5. Parameters: `externalIdAuthority = 'https://<tenant subdomain>.ciamlogin.com/<external tenant id>/v2.0'`,
   `externalIdClientId = '<client id>'`, and add `ExternalId__ClientSecret: 'ExternalId--ClientSecret'`
   to `keyVaultReferences`. Deploy the template again. The sign-in page then shows "Supplier sign-in".
6. Optional branding of the External ID pages (DAFA logo, colours) in the external tenant.

Without step 6 the app runs for DAFA staff only; supplier users cannot be invited usefully.

### Step 7. E-mail (Microsoft Graph)

The app writes every e-mail to its outbox table. The "Send e-mails" job sends them every five
minutes. A failed e-mail is tried again after 5, 15, 60 and 240 minutes (5 attempts in all), or
later when Microsoft Graph asks for it with `Retry-After`. An e-mail that Graph refuses for good
(400, for example an invalid address) is not tried again. Settings › E-mail shows how the server
sends, the outbox counts and the last error. Its **Send test e-mail** button checks the set-up at
once. With `emailProvider = 'Outbox'`, or no provider, the app is in **test mode**: e-mails stay in
the outbox and are never sent.

Graph can sign in in two ways. Pick one:

- **A. Entra app registration with a client secret.** IT manages it like other integrations, and
  it works outside Azure too.
- **B. The App Service managed identity.** There is no secret to rotate, but it needs PowerShell
  for the permission.

Both send as **one** mailbox, with the Graph *application* permission `Mail.Send` restricted to
that mailbox.

**Common to A and B: the mailbox**

1. Create or pick the mailbox to send from. A shared mailbox such as `quality-noreply@<domain>`
   needs no licence.
2. Set the template parameter `emailSender` to that mailbox (setting `Email:Graph:Sender`).
3. Set `emailProvider` to `'Graph'`.

**A. Entra app registration (for the IT partner)**

1. **Register the app.** Entra admin center › App registrations › New registration:
   - Name: `DAFA Quality mail`.
   - Supported account types: *Accounts in this organizational directory only*.
   - No redirect URI.
   - Note the **Application (client) id** and the **Directory (tenant) id**.
2. **Add the permission.** API permissions › Add a permission › Microsoft Graph › **Application
   permissions** › `Mail.Send` › Add. Then **Grant admin consent for <tenant>** (needs Global,
   Privileged Role or Cloud Application Administrator). Do not add delegated permissions; none are
   needed.
3. **Make a secret.** Certificates & secrets › New client secret:
   - Description: `DAFA Quality`. Expiry: 12 or 24 months, as DAFA's policy says.
   - Copy the **value** at once. It is shown only once.
   - Put it in the app's Key Vault as the secret **`Email--Graph--ClientSecret`**:
     `az keyvault secret set --vault-name <kv> --name Email--Graph--ClientSecret --value '<value>'`.
     It is never put in the repository, a parameter file or the app's database.
4. **Restrict the permission to the one mailbox.** Without this, `Mail.Send` allows sending as any
   mailbox in the tenant. In Exchange Online PowerShell, use either RBAC for Applications
   (recommended by Microsoft) or an application access policy.
   - RBAC for Applications:
     ```powershell
     Connect-ExchangeOnline
     New-ServicePrincipal -AppId <client id> -ObjectId <enterprise application object id> -DisplayName "DAFA Quality mail"
     New-ManagementScope -Name "DAFA Quality sender" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'quality-noreply@<domain>'"
     New-ManagementRoleAssignment -App <client id> -Role "Application Mail.Send" -CustomResourceScope "DAFA Quality sender"
     Test-ServicePrincipalAuthorization -Identity <client id> -Resource quality-noreply@<domain>
     ```
     With RBAC for Applications the Entra consent from step 2 is not needed. If both are present,
     the Entra consent wins and allows every mailbox, so remove it in that case.
   - Application access policy, the older way:
     ```powershell
     New-DistributionGroup -Name "DAFA Quality senders" -Type Security -Members quality-noreply@<domain>
     New-ApplicationAccessPolicy -AppId <client id> -PolicyScopeGroupId "DAFA Quality senders" -AccessRight RestrictAccess -Description "DAFA Quality may send only as quality-noreply"
     Test-ApplicationAccessPolicy -Identity quality-noreply@<domain> -AppId <client id>
     ```
5. **Configure the app.**
   - In the template parameters, put the ids in `extraAppSettings`:
     `Email__Graph__TenantId: '<tenant id>'` and `Email__Graph__ClientId: '<client id>'`.
   - Put the secret in `keyVaultReferences`:
     `Email__Graph__ClientSecret: 'Email--Graph--ClientSecret'`.
   - Deploy the template again (step 3).
   - Set all three or none: with only some of them, the app refuses to start and names what is
     missing.
   - `Email__Graph__AuthorityHost` is needed only for a national cloud.
6. **Test.** Open Settings › E-mail as an administrator:
   - It should say *Microsoft Graph*, *App registration (client secret)*, the client id and
     *Client secret: Set on the server*.
   - Press **Send test e-mail**. You get "Sent to … through Microsoft Graph", or the error from
     Graph. A failed test is not tried again.
   - Check the inbox, and the junk folder.
7. **Secret rotation.** Add a new client secret before the old one expires and update the Key
   Vault secret. The app reads it at the next start, so restart the app or swap the slots. Then
   delete the old secret (section 9.6). Put the expiry date in DAFA's calendar.

**B. Managed identity (no secret)**

1. Leave `Email__Graph__TenantId`, `ClientId` and `ClientSecret` unset.
2. Grant the app's managed identity the Graph **application** permission `Mail.Send`. This is done
   once, as Global or Privileged Role Administrator:
   ```powershell
   Connect-MgGraph -Scopes "AppRoleAssignment.ReadWrite.All","Application.Read.All"
   $mi    = Get-MgServicePrincipal -Filter "displayName eq '<app>'"
   $graph = Get-MgServicePrincipal -Filter "appId eq '00000003-0000-0000-c000-000000000000'"
   $role  = $graph.AppRoles | Where-Object { $_.Value -eq 'Mail.Send' -and $_.AllowedMemberTypes -contains 'Application' }
   New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $mi.Id -PrincipalId $mi.Id -ResourceId $graph.Id -AppRoleId $role.Id
   ```
   - `00000003-0000-0000-c000-000000000000` is Microsoft Graph's public application id.
   - Repeat this for the slot identity `<app>/slots/staging` only if you want the staging slot to
     send. It normally does not, because jobs are off there.
3. Restrict it to the one mailbox as in A.4, using the managed identity's application id. You
   find it under Entra › Enterprise applications, with the filter "Managed identities".
4. Test as in A.6. Settings › E-mail says *Managed identity*.

**Notes**

- Copies are not saved in Sent Items (`Email:Graph:SaveToSentItems=false`). The outbox keeps sent
  e-mails 90 days (data retention).
- **When sending fails**, Settings › E-mail and the outbox show the error. After the cause is
  fixed, press **Send failed e-mails again** (Settings › E-mail), or **Send again** on one e-mail
  in the outbox. See section 9.8.

**Alternative: SMTP** (`emailProvider = 'Smtp'`)

- Settings in `extraAppSettings`: `Email__Smtp__Host`, `Email__Smtp__Port` (587),
  `Email__Smtp__EnableSsl` (`true`), `Email__Smtp__User` and `Email__Smtp__From`.
- The password is the Key Vault secret `Email--Smtp--Password`, referenced as
  `Email__Smtp__Password`.
- Microsoft is retiring basic authentication for SMTP AUTH in Exchange Online. Use a relay that
  supports it, or use Graph. Azure Communication Services Email offers an SMTP endpoint and works
  with this option too.

### Step 8. Orders from the ERP databases

See [`ORDER_SOURCE.md`](ORDER_SOURCE.md) for the views and columns. Per site:

- Queries (not secret) in `extraAppSettings`: `Orders__Sources__DK__ProductionQuery`,
  `Orders__Sources__DK__PurchaseQuery`, optionally `Orders__Sources__DK__CommandTimeoutSeconds`.
- Connection string (secret) in Key Vault, e.g. `Orders--Sources--DK--ConnectionString`, referenced
  in `keyVaultReferences` as `Orders__Sources__DK__ConnectionString`. Use a login with `SELECT` on the
  two views only, `ApplicationIntent=ReadOnly;Encrypt=True`.
- **Network:** the ERP databases must be reachable from App Service. If they are on premises or in
  another network, this needs App Service **VNet integration** with a VPN / ExpressRoute, or an App
  Service **Hybrid Connection**. Neither is in the template, because the network design is not known.
  Sites without a configured source are skipped; inspections can be started with a manual order entry
  meanwhile.

### Step 8a. Items, product types, suppliers and customers from the ERP or Power BI (optional)

Release 4. Items, product types and suppliers can be kept by hand in the app, or synced from the ERP
(SQL) or from a Power BI dataset. The admin chooses the source per list under **Settings › Data
sync** (with the schedule) and enters the Power BI ids under **Settings › Power BI**. Secrets and
connection strings are server settings only; the app never stores or shows them. A sync adds and
updates rows by key and never deletes: rows the source no longer returns are set inactive. Each run
is in the audit log with its counts; the last status and error are on Settings › Data sync.

**Columns.** Names are matched without regard to case; the first name found is used. Power BI
results named `Table[Column]` count as `Column`. Missing optional columns leave the app's value alone.

| List (key) | Required | Optional |
|---|---|---|
| Items (item number) | `ItemNo` (or `ItemNumber`, `Number`) | `ItemName`/`Name`/`Description`, `ProductTypeCode`/`ProductType`, `Unit`/`UnitOfMeasure` (default `pcs`), `IsActive`/`Active` |
| Product types (code) | `ProductTypeCode` (or `Code`) | `Name`/`NameEn`/`ProductTypeName`/`Description`, `NameDa`, `NamePl`, `NameIt`, `IsActive`/`Active` |
| Suppliers (supplier number) | `SupplierNumber` (or `SupplierNo`, `Number`) | `SupplierName`/`Name`, `Email`, `Country`, `RegistrationNumber`/`VatNumber`/`CompanyRegistrationNumber`, `IsActive`/`Active` |
| Customers (site and customer number) | `CustomerNo` (or `CustomerNumber`, `CustomerId`, `Number`) and `SiteCode` (or `Site`, `Company`: the site code or its order source key) | `CustomerName`/`Name` (default the number), `Country`, `IsActive`/`Active` |

**Customers** (round 3, batch B) belong to a site: the same number at two sites is two customers.
Complaints pick their customer from their site's list (Settings › Customers shows it, read only).
A run sets inactive only the customers of the sites it returned rows for, so a site whose query
returns nothing keeps its list. After each customer run, and at start-up, complaints logged with a
typed customer name are linked to the customer of their site with the same name (case, full stops,
commas and extra spaces ignored), when exactly one active customer matches; the rest keep their
text and show "Not in customer list" until someone chooses the customer. The run's audit entry
says how many were linked.

`IsActive` may be a bit, a boolean or text; `0`, `false`, `no`, `inactive`, `blocked` and `closed`
mean inactive, anything else (or no column) active. Rows without a key are skipped and counted. A
result with no rows changes nothing and is reported as an error; more than 200,000 rows are refused.

**ERP SQL** (same pattern as the order source):

- Queries (not secret) in `extraAppSettings`: `MasterData__Sql__ItemsQuery`,
  `MasterData__Sql__ProductTypesQuery`, `MasterData__Sql__SuppliersQuery`,
  `MasterData__Sql__CustomersQuery` (only the lists that will be synced), optionally
  `MasterData__Sql__CommandTimeoutSeconds` (default 120). Best a `SELECT` from a view per list, e.g.
  `SELECT ItemNo, ItemName, ProductTypeCode, Unit, IsActive FROM qc.v_items`.
- Customers are in each site's ERP. Either one `CustomersQuery` that returns a `SiteCode` column,
  or one query per site: `MasterData__Sql__Sites__DK__CustomersQuery` (and `PL`, `IT`, `CN`), whose
  rows get that site code. A site whose customers are in another database also gets
  `MasterData--Sql--Sites--DK--ConnectionString` in Key Vault (default: the master data connection).
  Example: `SELECT CustomerNo, CustomerName, Country, CASE WHEN Blocked = 1 THEN 0 ELSE 1 END AS IsActive FROM qc.v_customers`.
- Connection string (secret) in Key Vault as `MasterData--Sql--ConnectionString`, referenced in
  `keyVaultReferences` as `MasterData__Sql__ConnectionString`. A login with `SELECT` on the views
  only, `ApplicationIntent=ReadOnly;Encrypt=True`. `MasterData__Sql__Provider` stays `SqlServer`
  (the default). The network path is the same as for the order source (step 8).
- **Settings › Data sync › Test connection** runs `SELECT 1` with it.

**Power BI** (REST `executeQueries`, DAX, signed in as a service principal):

1. Entra ID › App registrations › New registration, e.g. "DAFA Quality – Power BI read". No redirect
   URI, no API permissions are needed (Power BI checks the workspace access, not delegated
   permissions). Note the **Directory (tenant) id** and **Application (client) id**. Under
   *Certificates & secrets* create a client secret and note its expiry.
2. Put the secret in Key Vault as `MasterData--PowerBi--ClientSecret` and reference it in
   `keyVaultReferences` as `MasterData__PowerBi__ClientSecret`. Deploy. It is never typed into the
   app; Settings › Power BI only says whether the server has it.
3. Power BI admin portal › Tenant settings › Developer settings: enable **Service principals can use
   Fabric/Power BI APIs** for a security group, and add the app's service principal to that group.
   Also under Integration settings, **Dataset Execute Queries REST API** must be enabled (it is by
   default).
4. In the workspace that holds the dataset: *Manage access* › add the app as **Viewer** (or
   Contributor/Member). The dataset must allow the app to read it (Viewer workspace access plus
   **Build** permission on the semantic model, or Contributor). Datasets with row-level security
   cannot be queried by a service principal through this API; use a model without RLS for the lists.
5. Note the **workspace id** and **dataset id** from the dataset's address in Power BI
   (`…/groups/<workspace id>/datasets/<dataset id>/…`).
6. In the app, Settings › Power BI: tenant id (or the tenant's domain), client id, workspace id,
   dataset id, and per list either a table name (becomes `EVALUATE 'Table'`) or a full DAX query
   (starting with `EVALUATE` or `DEFINE`). Save, then **Test connection** (runs
   `EVALUATE ROW("Ok", 1)`). Then choose Power BI as the source under Settings › Data sync and press
   **Sync now** once to check the counts. The API returns at most 100,000 rows (and 1,000,000 values)
   per query; split or filter the query if a list is larger.
7. Rotate the secret before it expires (section 9.6). An expired secret shows as a failed run with
   the sign-in error (e.g. `AADSTS7000222`) on Settings › Data sync and in the audit log.

### Step 8b. Reporting API for Power BI (optional)

Release 4, batch I. The app has a read-only reporting API with flat datasets: inspections,
defects, CAPAs, NCRs, complaints, self-inspections, monthly supplier scores, sites and suppliers.
It is at `https://<app>/api/reporting/v1/<dataset>`. Nothing needs to be set up on the server; the
API works as soon as the app runs.

1. An administrator makes an **API key** per report or tool under **Settings › Reporting API**,
   with its sites (none ticked means all sites) and an expiry. The key is shown once. Revoke it
   there when it is no longer needed.
2. IT builds the Power BI template once from [`docs/powerbi/`](powerbi/README.md). That folder
   has the Power Query files, the DAX measures, the relationships and the steps.
3. In the Power BI service, the semantic model's data source credential is **Web API** with the
   key. No gateway is needed, because the API is on the internet.
4. Limits: 600 requests per minute per client address (`Reporting:RateLimit`) and 5000 rows per
   page.
5. Power BI sends the key as the `api_key` query parameter. The app's telemetry redacts query
   values, but App Service HTTP logs would keep them, so leave those logs off (App Service's
   default; the template does not switch them on). Other tools should send the `X-Api-Key` header.

### Step 8c. AI assistance (optional, off until set up)

Release 4, batch I. AI assistance suggests a defect type from the inspector's description, and a
5-why chain, root cause and actions on a CAPA. It stays hidden, and nothing is sent anywhere, until
an AI service is set up here **and** an administrator switches it on under **Settings › AI
assistance**. Requests hold only the text needed: the description, the item, the defect catalogue
or the CAPA's facts. They never hold user names or e-mail addresses, and their content is not
logged. Suggestions are proposals, and each accepted suggestion is in the audit log.

**Option 1: Azure OpenAI (recommended: data stays in DAFA's Azure tenant and region)**

1. Create an **Azure OpenAI** resource (Azure AI Foundry) in DAFA's subscription, in an EU region.
2. Deploy a chat model as a **deployment** and note the deployment name, for example
   `qc-suggestions`. A small, fast model is enough.
3. Settings:
   - `extraAppSettings`: `Ai__Provider: 'AzureOpenAI'`,
     `Ai__Endpoint: 'https://<resource>.openai.azure.com'` and `Ai__Deployment: '<deployment>'`.
   - Optionally `Ai__ApiVersion`, which defaults to a GA version built into the app.
   - Put the resource's key in Key Vault as **`Ai--ApiKey`** and reference it in
     `keyVaultReferences` as `Ai__ApiKey: 'Ai--ApiKey'`.
4. Check DAFA's data processing terms for the service. By default Azure OpenAI does not use
   prompts for training.

**Option 2: Anthropic API**

1. Get an API key for DAFA's Anthropic organisation and choose the model.
2. Settings:
   - `extraAppSettings`: `Ai__Provider: 'Anthropic'` and `Ai__Model: '<model name>'`.
   - `Ai__Endpoint` is optional and defaults to `https://api.anthropic.com`.
   - The key goes in Key Vault as `Ai--ApiKey`, referenced as `Ai__ApiKey`.
3. Allow outbound HTTPS to the endpoint, if outbound traffic is restricted.

**Then**

- Restart or swap the app.
- In **Settings › AI assistance**:
  - The status should show the service, the endpoint host, the model or deployment and *API key:
    Set on the server*, with no problems listed.
  - Press **Test the AI service**.
  - Switch on **Offer AI suggestions to DAFA users**, and the suggestion types you want.
- Optional settings: `Ai:TimeoutSeconds` (30) and `Ai:RateLimit` (30 suggestion requests per
  minute per address).
- To stop AI assistance, switch it off in Settings, or set `Ai__Provider` to `None`.
- `Ai:Provider=Demo` gives canned examples without any AI service. The app refuses it outside the
  test site (`Auth:Mode=Dev`).

### Step 9. GitHub environment and OIDC (deploys without stored secrets)

1. Create an identity for deployments, either an app registration ("DAFA Quality deploy") or a
   user-assigned managed identity. Add a **federated credential**: GitHub Actions, organisation
   `rasmusedelgaard-collab`, repository `dafa_qualitycontrol`, entity type **Environment**, name
   `production` (subject `repo:rasmusedelgaard-collab/dafa_qualitycontrol:environment:production`).
2. Give that identity **Website Contributor** on the web app (or Contributor on `<rg>`); nothing else.
3. GitHub › Settings › Environments › New environment `production`:
   - **Required reviewers**: the owner and/or the IT partner. Every production deploy waits for one.
   - Deployment branches: **Selected branches** › `main`.
   - Environment variables: `AZURE_CLIENT_ID` (the deploy identity), `AZURE_TENANT_ID`,
     `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP`, `AZURE_WEBAPP_NAME` (output `webAppName`),
     `AZURE_STAGING_SLOT` (`staging`, or leave out when there is no slot), `PRODUCTION_SITE_URL`
     (`https://<public host>`, optional).
   These are identifiers, not secrets. Until they exist, "Deploy production" only reports
   "Deploy skipped".

### Step 10. Custom domain and certificate

1. Choose the address (decision), e.g. `quality.<domain>`.
2. DNS: `CNAME quality → <app>.azurewebsites.net` and `TXT asuid.quality → <custom domain
   verification id>` (portal › Web App › Custom domains shows the id).
3. Portal › Web App › Custom domains › Add custom domain › App Service Managed Certificate (free,
   renewed automatically) or import DAFA's own certificate into Key Vault and bind it. TLS 1.2 minimum
   is set by the template.
4. Set `publicHostName` in the parameters and deploy the template again (this sets `App:BaseUrl` for
   links in e-mails and the availability test address). Update both app registrations' redirect URIs
   to the new host; remove the azurewebsites.net ones when the domain works.

### Step 11. First application deploy and smoke test

1. The initial migration (section 4) is merged to `main` and CI on `main` is green.
2. GitHub › Actions › **Deploy production** › Run workflow (branch `main`), approve the environment.
3. The run deploys to the staging slot, waits for `/healthz`, `/healthz/ready` and the expected commit
   in `/build-info.json`, swaps, and checks production again.
4. Sign in as a bootstrap admin and work through the go-live checklist (section 8).

## 6. Configuration reference

App settings use `__` for `:` (`Auth__Mode` = `Auth:Mode`). "Template" = set by `infra/main.bicep`
from the parameter named; "KV" = Key Vault reference; "default" = `appsettings.json`.

| Setting | What it does | Production value | Where it lives |
|---|---|---|---|
| `ASPNETCORE_ENVIRONMENT` | .NET environment | `Production` | Template |
| `ASPNETCORE_FORWARDEDHEADERS_ENABLED` | App sees https and the client's address behind App Service | `true` | Template |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | Telemetry to Application Insights (off when empty) | from App Insights | Template |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | No build on the server; CI built it | `false` | Template |
| `App:BaseUrl` | Absolute links in e-mails | `https://<public host>` | Template (`publicHostName`) |
| `Auth:Mode` | `Entra` (production) or `Dev` (test site only) | `Entra` | Template |
| `Auth:BootstrapAdmins` | E-mails/UPNs that are always Admin | comma list | Template (`bootstrapAdmins`) |
| `Auth:Entra:RoleMappings:N:Group / AppRole / Roles / Sites` | Group/app role → roles and sites | see step 5 | Template (`entraRoleMappings`) |
| `Auth:Entra:AutoProvision` | Create an app user at first Entra sign-in | `true` (default) | default |
| `Auth:SignInRateLimit` | Sign-in requests per minute per address | `20` (default) | default / `extraAppSettings` |
| `AzureAd:Instance`, `TenantId`, `ClientId`, `CallbackPath` | Internal sign-in | login.microsoftonline.com, tenant, client id, `/signin-oidc` | Template |
| `AzureAd:ClientSecret` | Internal app registration secret | secret `AzureAd--ClientSecret` | KV (`keyVaultReferences`) |
| `ExternalId:Authority`, `ClientId`, `CallbackPath` | Supplier sign-in (off when empty) | ciamlogin.com authority, client id, `/signin-supplier` | Template |
| `ExternalId:ClientSecret` | External ID app secret | secret `ExternalId--ClientSecret` | KV |
| `Database:Provider` | `SqlServer` or `Sqlite` | `SqlServer` | Template |
| `Database:Schema` | `Migrate` (production) or `EnsureCreated` | `Migrate` | Template (`databaseSchemaMode`) |
| `Database:RecreateOnModelChange` | Test site only; refused elsewhere | not set | never in production |
| `ConnectionStrings:Default` | Application database, managed identity, no password | `Server=tcp:<sql>.database.windows.net…;Authentication=Active Directory Managed Identity` | Template |
| `Seed:DemoData`, `Seed:DemoHistory` | Demo users and data (only with `Auth:Mode=Dev`) | `false` | Template |
| `Files:Provider` | `AzureBlob` or `Local` | `AzureBlob` | Template |
| `Files:AzureBlob:ServiceUri`, `Container` | Blob endpoint (managed identity), container | storage endpoint, `quality` | Template |
| `DataProtection:BlobUri` | Where the sign-in cookie keys are kept (shared by instances and slots) | `…/dataprotection/keys.xml` | Template |
| `DataProtection:KeyVaultKeyId` | Key Vault key wrapping the cookie keys | key `dataprotection` | Template |
| `Azure:ManagedIdentityClientId` | Only for a user-assigned identity | not set | `extraAppSettings` |
| `Email:Provider` | `Graph`, `Smtp` or `Outbox` | `Graph` | Template (`emailProvider`) |
| `Email:Graph:Sender` | Mailbox e-mails are sent as | e.g. `quality-noreply@<domain>` | Template (`emailSender`) |
| `Email:Graph:SaveToSentItems` | Keep a copy in Sent Items | `false` (default) | `extraAppSettings` |
| `Email:Graph:TenantId`, `ClientId` | Entra app registration for Graph (step 7 A); empty = managed identity | tenant id, client id | `extraAppSettings` |
| `Email:Graph:ClientSecret` | Secret of that app registration (all three or none) | secret `Email--Graph--ClientSecret` | KV |
| `Email:Graph:AuthorityHost` | Only for a national cloud | not set | `extraAppSettings` |
| `Email:Smtp:Host`, `Port`, `EnableSsl`, `User`, `From` | SMTP option | — | `extraAppSettings` |
| `Email:Smtp:Password` | SMTP option | secret `Email--Smtp--Password` | KV |
| `Orders:Provider` | `Sql` (ERP) or `Demo` | `Sql` | Template (`ordersProvider`) |
| `Orders:SyncMinutes` | Order sync interval | `15` (default) | default |
| `Orders:Sources:<site>:ProductionQuery`, `PurchaseQuery`, `CommandTimeoutSeconds` | ERP views per site | per site | `extraAppSettings` |
| `Orders:Sources:<site>:ConnectionString` | ERP database per site | per site | KV |
| `MasterData:Sql:ItemsQuery`, `ProductTypesQuery`, `SuppliersQuery`, `CustomersQuery`, `CommandTimeoutSeconds` | ERP queries for the master data sync (step 8a) | per list, only if used | `extraAppSettings` |
| `MasterData:Sql:Sites:<site>:CustomersQuery` | Customer query of one site's ERP (instead of one `CustomersQuery` with a `SiteCode` column) | per site, only if used | `extraAppSettings` |
| `MasterData:Sql:Sites:<site>:ConnectionString` | That site's ERP database, when not the master data one | read-only login | KV |
| `MasterData:Sql:ConnectionString` | ERP database for the master data sync | read-only login | KV |
| `MasterData:Sql:Provider` | `SqlServer` (default) or `Sqlite` (tests) | `SqlServer` | default |
| `MasterData:PowerBi:ClientSecret` | Secret of the Power BI app registration (never stored in the database or shown) | secret `MasterData--PowerBi--ClientSecret` | KV |
| `MasterData:PowerBi:AuthorityUrl`, `ApiUrl` | Sign-in and Power BI addresses (tests point them at a stub) | `https://login.microsoftonline.com`, `https://api.powerbi.com` (default) | default |
| `Reporting:RateLimit` | Reporting API requests per minute per address (step 8b) | `600` (default) | default |
| `Ai:Provider` | `None` (default, hidden), `AzureOpenAI`, `Anthropic`; `Demo` only on the test site | `None` until set up | `extraAppSettings` |
| `Ai:Endpoint`, `Deployment`, `ApiVersion`, `Model` | AI service (step 8c): Azure OpenAI endpoint and deployment, or the Anthropic model | per service | `extraAppSettings` |
| `Ai:ApiKey` | Key of the AI service (never stored in the database or shown) | secret `Ai--ApiKey` | KV |
| `Ai:TimeoutSeconds`, `Ai:RateLimit` | Timeout per request; suggestion requests per minute per address | `30`, `30` (default) | default |
| `Jobs:Enabled` | Background jobs in this slot | `true` production, `false` staging (sticky) | Template |
| `Jobs:TickMinutes`, `Jobs:StartupDelaySeconds` | Scheduler tick, delay after start | `5`, `30` (default) | default |
| `Logging:LogLevel:*` | Log levels | defaults | default / `extraAppSettings` |

Retention periods, the deletion switch, hourly rates, FX rates, checklists and texts are **data**,
changed in the app (Settings), not app settings. So are (Release 4) the logo, the largest upload
(Settings › General, default 15 MB, at most 25 MB because the API refuses bigger requests), the
system notification recipients, the sync source per list and schedule, and the Power BI tenant,
client, workspace and dataset ids and queries (not the secret). Batch I: the reporting API keys
(only their hash is stored) and the AI assistance switches are data too; the AI service and its
key are app settings.

**Instruction documents** (Release 4 batch G) are stored in the same storage account and container
as photos, under `documents/<document id>/`; the database keeps only the key, type, size and
language. The largest upload (Settings › General) also limits document files, so a 20 MB PDF needs
that setting at 20 MB or more (at most 25 MB). Files are served by the API with their own content
type, inline only for PDFs and images, and `Cache-Control: private, no-store`; there is no public
blob access. The hourly *Document reviews* job brings scheduled revisions into force and reminds
owners 30 days before a periodic review; superseded revisions are removed by the retention run after
10 years when no inspection refers to them.

**Complaint and self-inspection photos** (Release 4 batch H) are stored in the same container under
`complaints/<id>/` and `self-inspections/<id>/`, with the same upload limit, and are served by the
API only to users who may see the record. The supplier self-inspection relief rule (Settings ›
Self-inspection: default reduced inspection, valid 30 days) is data, not an app setting. Since
batch I, data retention removes closed complaints and reviewed or cancelled self-inspections after
10 years (Settings › Data retention), with their photos. Batch H adds tables and columns, so a
production database needs a migration before deploying it ([section 4](#4-database-schema-go-live-prerequisite)).
Batch I adds the table `ReportingApiKeys` and the column `Outbox.NextAttemptAt`: the same applies.
Batch E (performance) adds three indexes. They are `Inspections.ApprovedAt`, `Defects.DefectTypeId`
and `AuditEvents.Action`, and the same applies to them. The app now compresses its answers
(Brotli or gzip) and caches the hashed files under `/assets` for a year. Nothing has to be set up
for either; see `docs/PERFORMANCE.md`.

## 7. Data from the test site

The test site holds **demo data only** (fictional users, orders, inspections and suppliers). It is
**not migrated**. Production starts with an empty database; the app then creates:

- the four sites (DK, PL, IT, CN with legal entity, currency, time zone),
- the four standard inspection types, example product types and an example defect catalogue in four
  languages, example hourly rates per site and FX rates.

These are starting points: Quality (admins) reviews and corrects them before go-live (section 8).
Demo users, demo orders, demo checklists and demo history are never created in production
(`Seed:DemoData=false` and `Auth:Mode=Entra`).

If Quality builds real checklists on the test site before go-live and wants them in production, that
needs a decision and a one-off export/import (not built; the alternative is to re-create them in
production, which takes minutes per checklist with "Copy").

A trial database created with `EnsureCreated` (section 4) must be deleted and created again empty
before go-live: `az sql db delete` and redeploy the template, then rerun step 4.

## 8. Go-live checklist

Prerequisites

- [ ] Owner decisions in section 13 taken.
- [ ] Initial EF Core migration merged to `main`; CI green (section 4).
- [ ] Template deployed with final parameters; outputs recorded.
- [ ] SQL grants run for the app and the staging slot (step 4); temporary firewall rule removed.
- [ ] Internal app registration, secret in Key Vault, groups claim, assignment required, role mappings (step 5).
- [ ] External ID tenant and app registration if suppliers go live now (step 6).
- [ ] Graph `Mail.Send` granted and restricted to the sender mailbox, or SMTP configured (step 7).
- [ ] ERP views, logins, network path and secrets per site (step 8).
- [ ] GitHub environment `production` with required reviewers, branch rule and variables (step 9).
- [ ] Custom domain, certificate, `publicHostName`, redirect URIs updated (step 10).
- [ ] Alert recipients receive a test notification (portal › Monitor › Action groups › Test).

Verification on production

- [ ] `https://<public host>/healthz` and `/healthz/ready` answer `Healthy`; `/build-info.json` shows the deployed commit.
- [ ] Sign-in as a bootstrap admin; a user from each mapped group gets the expected roles and sites.
- [ ] A person outside the assigned groups cannot sign in.
- [ ] Settings › Orders: each site syncs (or is intentionally not configured).
- [ ] Create an inspection with photos and a signature; open the photo again after an app restart (Blob Storage works).
- [ ] Approve it; the PDF downloads in all four languages.
- [ ] An e-mail arrives from the sender mailbox (Settings › E-mail outbox shows it sent).
- [ ] Sign out and in again after a deploy/swap: still signed in (cookie keys shared).
- [ ] Settings › Background jobs › Run jobs now: every job reports a result, none "Failed".
- [ ] Supplier: invite a test supplier user, accept, see only the shared inspection (if External ID is live).
- [ ] Reference data reviewed: product types, defect catalogue, hourly rates, FX rates, inspection types and retention rules.
- [ ] Data retention: periods confirmed; the deletion switch stays **off** until Quality decides.
- [ ] Restore drill done once on the empty production database (section 9.3).
- [ ] Old test-site address communicated as "test only".

## 9. Operations

### 9.1 Monitoring

- **Application Insights** (`appi-…`): requests, failures, dependencies (SQL, Blob, Graph), logs.
  Logs › `AppTraces`, `AppExceptions`, `AppRequests`.
- **App Service** › Log stream for live console logs; Diagnose and solve problems.
- **In the app**: Settings › Background jobs runs the jobs and shows their result; Settings › E-mail
  outbox the e-mails (attempts and last error); Settings › Orders the sync status per site; Settings ›
  Data sync the last master data run per list; Settings › Audit log every change and sign-in (the
  screen shows the last 30 days; export a CSV for older entries).
- **SQL auditing** (sign-ins, permission and schema changes) goes to the Log Analytics workspace
  (`SQLSecurityAuditEvents`); Key Vault access to `AuditEvent`.

### 9.2 Alerts (e-mail to `alertEmails`)

| Alert | Fires when | First things to check |
|---|---|---|
| unavailable (sev 1) | `/healthz/ready` fails from 2 of 3 European test locations for 15 min | App Service status, Log stream, SQL database status; a recent deploy (roll back). |
| health-check (sev 1) | App Service health check reports unhealthy instances | Log stream: start-up errors (schema mismatch, missing migration, Key Vault reference not resolved). |
| http-5xx (sev 2) | More than `http5xxThreshold` (10) server errors in 15 min | App Insights › Failures, the exception and the endpoint. |
| sql-cpu (sev 3) | Database above 90 % CPU for 30 min | Query Performance Insight; consider the next SKU. |
| job-failed (sev 2) | A background job threw ("Background job failed: …") | Settings › Background jobs; section 9.7. |
| email-failed (sev 2) | An e-mail failed 5 times and is no longer retried | Settings › E-mail outbox; section 9.8. |

Log alerts query the workspace every 15 minutes (e-mail: hourly); they do not resolve themselves
(`autoMitigate=false`): close them in Monitor › Alerts after handling.

### 9.3 Backups and restore drill

- **Point-in-time restore**: any moment of the last `sqlPointInTimeRestoreDays` (35) days.
- **Long-term retention**: weekly backups 5 weeks, monthly 12 months, yearly 10 years (parameters;
  owner decision, section 13). Backups are geo-redundant (`sqlBackupRedundancy=Geo`).
- **Files**: Blob soft delete 30 days (blobs and containers) and versioning (earlier versions removed
  after 90 days). Blob Storage has no point-in-time backup in this template; GRS keeps a copy in the
  paired region. Azure Backup for blobs can be added if the owner wants vaulted backups.

**Restore drill (twice a year, and once before go-live):**

```bash
az sql db restore -g <rg> -s <sql server> -n <database> \
  --dest-name <database>-restore-test --time "2026-12-01T08:00:00Z"
```

Connect to the copy as an SQL admin, check row counts (`SELECT COUNT(*) FROM Inspections`), then
delete it (`az sql db delete`). A real restore: restore to a new name, stop the app, rename the
damaged database out of the way and the restored copy to the original name (`ALTER DATABASE … MODIFY
NAME` in `master`), check that the app's database users exist in the copy (they are restored with it),
start the app. Long-term
backups: portal › SQL server › Backups › Available LTR backups › Restore.

A restored database brings back records that the retention job or an anonymisation had removed
after the backup was taken: run "Data retention › Run now" and repeat any anonymisation done since.

### 9.4 Deploying a new version

1. Pull request into `main`, reviewed and merged. CI runs on `main`; the test site deploys itself.
2. Check the change on the test site.
3. GitHub › Actions › **Deploy production** › Run workflow, branch `main`, `ci_run_id` empty (latest
   green CI on `main`) or a specific run ID. A reviewer approves the `production` environment.
4. The workflow deploys the same `api-publish-linux` package CI built (no rebuild), checks staging,
   swaps, checks production and swaps back automatically if production is not healthy.

Database changes: the new version applies its migrations when it starts in the **staging slot**,
while the old version still serves production on the same database. Migrations must therefore be
backwards compatible for one version (add columns and tables; rename or drop in a later release).
For a breaking migration, deploy outside working hours and accept a short interruption.

**How a new version reaches phones and tablets.** Saved to the home screen, the app has no reload
button, and iOS resumes the page that was already loaded instead of loading it again. There is no
service worker. Each build writes its id into the bundle and into `/version.json`, which the server
sends with `no-cache` (like `index.html`). The app reads `/version.json` when it is opened again or
gets the focus, on a page change and every 15 minutes, at most once a minute. When the id differs it
reloads at once if nothing can be lost (no text field in use, no dialog open, no save running, no
editor with unsaved changes; inspection answers save themselves). Otherwise it shows "A new version
is available" with **Update now** and reloads at the next page change or the next time the app is
opened. It reloads by itself at most once per new version and once a minute, so a cache that keeps
serving the old files cannot make it loop. Nothing has to be done after a deploy. Exception: a
device that still runs a version from before this check (the first release with
`/version.json`) needs to be closed once in the app switcher and opened again.

### 9.5 Rollback

- **Right after a swap**: the previous version is now in the staging slot. Swap back:
  `az webapp deployment slot swap -g <rg> -n <app> --slot staging --target-slot production`
  (portal › Deployment slots › Swap). The workflow does this itself when the production check fails.
- **Later, or without a slot**: run Deploy production with the `ci_run_id` of the previous version
  (shown in the summary of each deploy as "Before", and in `/build-info.json`). CI packages are kept
  90 days; re-run CI on that commit if it is older.
- **Database**: migrations are not rolled back automatically. If a migration damaged data, restore
  (section 9.3). Down-migrations are possible with `dotnet ef database update <previous migration>`
  but must be tested first.

### 9.6 Rotating secrets

| Secret | Where | When |
|---|---|---|
| Internal app registration secret | Key Vault `AzureAd--ClientSecret` | Before expiry (12/24 months). |
| External ID app secret | Key Vault `ExternalId--ClientSecret` | Before expiry. |
| ERP logins | Key Vault `Orders--Sources--<site>--ConnectionString` | Per DAFA policy. |
| SMTP password (if used) | Key Vault `Email--Smtp--Password` | Per policy. |
| Power BI app registration secret (if used) | Key Vault `MasterData--PowerBi--ClientSecret` | Before expiry. |
| ERP login for the master data sync (if used) | Key Vault `MasterData--Sql--ConnectionString` | Per DAFA policy. |
| Graph mail app registration secret (if used, step 7 A) | Key Vault `Email--Graph--ClientSecret` | Before expiry; then Send test e-mail. |
| AI service key (if used, step 8c) | Key Vault `Ai--ApiKey` | Per policy; then Test the AI service. |
| Reporting API keys | Made in Settings › Reporting API (not in Key Vault) | They expire by themselves; make a new key, update the Power BI credential, revoke the old one. |

Procedure: create the new secret in the app registration (keep the old one), `az keyvault secret set`
the new value, restart the app (`az webapp restart -g <rg> -n <app>`, and the slot), check sign-in,
then delete the old secret in the app registration. App Service picks up the latest version of a
Key Vault reference within 24 hours by itself; the restart makes it immediate. The managed
identities, the cookie key and the SQL access have nothing to rotate.

### 9.7 Background job failures

Jobs: order sync (15 min), send e-mails (5 min), CAPA reminders, data retention (daily), master data
sync (checked every 15 min, each list on the schedule set under Settings › Data sync), and others
listed in Settings › Background jobs. A failure is logged as "Background job failed: <job>. <reason>" and the
job runs again at its next interval.

- Settings › Background jobs shows the last result per job; "Run jobs now" repeats all at once.
- Master data sync: a failed list keeps its data as it was and shows the error on Settings › Data sync
  (and in the audit log, action "Sync failed"); the next scheduled run tries again. Typical causes:
  expired Power BI secret, the service principal lost workspace access, a renamed view or column,
  or an empty result.
- Order sync per site: a failing site is reported in its result and in Settings › Orders without
  stopping the others (ERP down, network path, changed view, expired password).
- Retention: the run is idempotent; it continues where it stopped.
- Jobs run only in the production slot; with more than one instance each instance runs the scheduler,
  which is safe for these jobs but wastes work. Keep one instance unless load requires more.

### 9.8 E-mail (outbox) failures

- Each e-mail is tried up to 5 times, waiting 5, 15, 60 and 240 minutes between tries, or longer
  when Graph sends `Retry-After`.
- After the fifth failure it stays in the outbox as **Failed**, with its last error, and the
  "e-mail failed" alert fires.
- Graph's 400 (for example an invalid recipient) is marked failed at once.
- Settings › E-mail shows the counts (waiting, being retried, failed) and the last error.

Common causes:

- Graph `403 ErrorAccessDenied`:
  - `Mail.Send` is not granted, or admin consent is missing.
  - Or the RBAC scope or application access policy does not include the sender mailbox.
- Graph `404`: the sender address is not a mailbox.
- `401`, or token errors:
  - The client secret expired or is wrong (app registration). Renew it (step 7 A.7).
  - Or the managed identity is disabled, or the app was recreated. A new identity must be
    granted again.
- SMTP: authentication disabled for the tenant, wrong host or port, or the password expired.

After fixing the cause, press **Send failed e-mails again** in Settings › E-mail, or **Send again**
on one e-mail in the outbox. The e-mails are sent on the next run, within 5 minutes. Use **Send
test e-mail** first to check the fix. The SQL update of older releases is no longer needed.

### 9.9 Adding a site

A site is data in the one application database, not new infrastructure.

1. Create the site in the app (Settings › Sites: code, legal entity, currency, time zone, hourly rate)
   and an FX rate for a new currency.
2. Add Entra groups for its people and entries in `entraRoleMappings` with the new site code.
3. ERP: views, login, network path, `Orders__Sources__<code>__…` settings and Key Vault secret (step 8).
4. Deploy the template again. Checklists and retention rules apply by inspection type and are shared.

### 9.10 Scaling and cost control

- Slow under load: scale up the App Service plan (P1v3) or the database (S2/S3, or vCore serverless),
  both parameters. Scale out (`appServicePlanCapacity`) only if needed (see 9.7 on jobs).
- Log Analytics cost grows with log volume: lower `Logging:LogLevel:Default` to `Warning` or set a
  daily cap on the workspace.

## 10. Security notes

- Sign-in: Entra ID (staff) and External ID (suppliers) with OpenID Connect; the app keeps no
  passwords. Session cookie: HTTP-only, Secure, protected with keys stored in Blob Storage and wrapped
  by a Key Vault key. CSRF protection via a required request header; sign-in endpoints are rate
  limited per address; access to data is enforced server-side per site and per supplier.
- Use **Conditional Access** in the DAFA tenant (MFA, compliant device for admins) and MFA in the
  External ID user flow for suppliers if desired. Admin roles in the app follow the `Quality.Admin`
  app role or groups; review membership regularly.
- Production refuses Dev sign-in mode, demo data and the recreate switch.
- Azure: managed identities everywhere, SQL Entra-only, storage without account keys and without public
  blob access, Key Vault with RBAC and purge protection, HTTPS only, TLS 1.2, FTP and basic publishing
  credentials disabled, deploys via OIDC with environment approval.
- Network: public endpoints protected by identity (SQL firewall allows only Azure services). Private
  endpoints and VNet integration are a later hardening step (decision; they add cost and need a VNet).
- Consider Microsoft Defender for Cloud (App Service, SQL, Storage, Key Vault plans) per DAFA's
  security policy; not in the template because of cost.
- Do not commit `infra/main.bicepparam`, tenant, subscription or object ids, or any secret.

## 11. Data retention

How long records are kept, how deletion works, anonymisation and the audit log: README "Data
retention and personal data", [`DECISIONS.md`](DECISIONS.md) (T20) and Settings › Data retention.
Infrastructure aspects:

- Records are kept 10 years after closure by default; the database long-term retention keeps yearly
  backups 10 years. Records deleted by the retention job or anonymised therefore remain in older
  backups until those backups expire (up to the LTR period). This is the usual approach (backups are
  not edited) and should be stated in DAFA's privacy notice; shorter LTR is a parameter.
- Files deleted by retention go to blob soft delete (30 days) and old versions are removed after 90
  days, so photos are fully gone after at most about 90 days.
- Log Analytics keeps logs 90 days (`logRetentionDays`); logs contain user ids and request paths, not
  inspection content. E-mail addresses are not logged by the outbox.

## 12. Monthly cost (estimate)

**Estimate only, to be verified in the Azure pricing calculator** (<https://azure.microsoft.com/pricing/calculator/>)
for West Europe in EUR before the decision. List prices change and DAFA's agreement may differ.
Assumptions: one region, one instance, about 50–150 users, a few hundred inspections per month with
photos (roughly 1–3 GB of new photos per month), low log volume, External ID under 50,000 monthly
active users, e-mail via an existing Microsoft 365 tenant.

| Item | Default in the template | Rough EUR / month | Cheaper / bigger option |
|---|---|---|---|
| App Service plan | P0v3 Linux, 1 instance, staging slot included | 55–70 | B1 ≈ 12–15 (no slot, no swap); P1v3 ≈ 110–130 |
| Azure SQL database | S1 (20 DTU), 50 GB max | 25–32 | S0 ≈ 13–16; S2 ≈ 60–75 |
| SQL backups | PITR 35 days (mostly included), LTR weekly/monthly/yearly | 1–10 (grows with database size and years) | shorter LTR |
| Storage (GRS) | photos, versions, cookie keys | 1–5 year 1, rising to ~15–30 after 10 years | LRS ≈ half |
| Key Vault | standard, a few secrets and one key | < 1 | |
| Log Analytics + App Insights | 90 days, first 5 GB/month free | 0–15 | daily cap |
| Availability test + alerts | 1 standard test, 3 locations; 4 metric + 2 log alerts | 3–8 | |
| Entra External ID | suppliers | 0 (under 50,000 MAU) | |
| Microsoft Graph e-mail | shared mailbox | 0 | |
| **Total** | | **≈ 90–140** | minimum set-up (B1, S0, LRS, no slot) **≈ 35–55**; larger (P1v3, S2, 2 instances) **≈ 250–350** |

Not included: networking (VPN gateway ≈ 130+/month or Hybrid Connections), Defender for Cloud plans,
Entra ID P1 licences (needed for group-based app assignment, often already part of DAFA's Microsoft
365 licences), the IT partner's time, and data egress (negligible at this scale). A 1- or 3-year
App Service reservation or savings plan lowers the App Service line.

## 13. Decisions the owner must take before go-live

1. **Go-live scope and date**, and the IT partner responsible for the subscription and on-call.
2. **Subscription and region**: West Europe (default) or another EU region. The China site reaches
   West Europe over the public internet; test speed and sign-in from Tianjin before go-live.
3. **Cost level**: default (P0v3 + staging slot + S1, ≈ 90–140 EUR/month) or minimum (B1, no slot, S0).
4. **Backups**: point-in-time window (35 days) and long-term retention (weekly 5 weeks, monthly 12
   months, yearly 10 years), and the privacy statement that deleted records live on in backups until
   they expire.
5. **Public address** (custom domain) and certificate (free managed certificate or DAFA's own).
6. **E-mail**: Graph with a shared sender mailbox (recommended) or SMTP; the sender address.
7. **Who gets which role**: the Entra groups per site and role, the first administrators
   (`bootstrapAdmins`), whether "Assignment required" restricts sign-in to those groups.
8. **Suppliers at go-live or later**: creating the External ID tenant, branding, MFA for suppliers.
9. **ERP connection per site**: who builds the views and logins, and the network path from Azure to
   each ERP database (VPN / Hybrid Connection), or start with manual order entry.
10. **Test-site content**: confirm that nothing is migrated (default), or decide on a one-off transfer of
    real checklists built on the test site.
11. **Data retention**: confirm the periods and when Quality may switch deletion on (off at go-live).
12. **Private networking** now (private endpoints, VNet; more cost and set-up) or later.
13. **Deploy approvals**: who are the required reviewers of the `production` environment, and who
    receives the alerts.
14. **Power BI**: whether reports read the production database directly (read-only group, step 4).
15. **Defender for Cloud** plans per DAFA security policy.

## 14. What has and has not been verified

Verified in this repository:

- `infra/main.bicep` and the example parameters compile, and the Bicep linter reports no warnings
  (CI job `infra`; also run locally with Bicep CLI 0.49).
- Production code paths have unit tests in CI without Azure: the schema start-up refuses to drop
  or recreate outside the test site and refuses migrate mode without migrations; Azure Blob store
  selection, configuration and blob key rules; Microsoft Graph e-mail request (address, token,
  body); unknown providers refused; `/healthz/ready`.
- CI produces the Linux package `api-publish-linux` that the deploy workflow consumes.
- The deploy workflow does nothing (and stays green) while it is not configured.

Not verified (needs Azure and the tenants; part of the trial deployment):

- An actual `az deployment group create` (resource name availability, regional SKU availability,
  role-assignment timing on the first run; re-running the deployment fixes the latter).
- The app on Linux App Service with .NET 10: start-up command, managed-identity sign-in to SQL,
  Blob Storage, Key Vault and Graph, Data Protection keys in Blob + Key Vault, telemetry.
- Entra and External ID sign-in against real tenants, groups claim and the role mapping.
- The OIDC deploy, slot swap and automatic swap-back; the availability test and alert queries.
- EF Core migrations: none exist yet (section 4).
