# Security review (T22)

A review of the API and the web app at the end of the build, before go-live. It covers code and
configuration in this repository. It is not a penetration test, and the production set-up (Azure,
Entra, External ID) has not run yet (`docs/RUNBOOK.md`).

Severity: **High** = exploitable by an outsider or across sites/suppliers; **Medium** = makes another
attack easier or weakens a safeguard; **Low** = small exposure or hardening; **Info** = for the record.

## Findings

| # | Finding | Severity | Outcome | Test |
|---|---|---|---|---|
| 1 | No browser security headers: no Content-Security-Policy, no framing protection, no `nosniff`, no Referrer-Policy. A future HTML-injection bug would have run scripts; the app could be framed (clickjacking); invitation links with their token could leak in the `Referer` header. | Medium | **Fixed.** `Hosting/SecurityHeaders.cs` adds a strict CSP (scripts, styles, fonts and connections only from the app; no plugins; `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy` (camera only for the app), `Cross-Origin-Opener-Policy`, and HSTS (one year) on https when the cookie is https-only. Headers are added when the answer starts, so error answers carry them too. `vite preview` sends the same CSP, so the demo build shows anything the policy would block (none found in the walkthroughs). | `SecurityTests` (headers on 200, 401, 403, 404; CSP shape; HSTS only on https) |
| 2 | Dev sign-in (demo users, shared access code) could be switched on together with production settings by a configuration mistake. | Medium | **Fixed.** `AuthSettings.EnsureDevIsNotProduction` stops the start when `Auth:Mode=Dev` is combined with `Database:Schema=Migrate`, `Files:Provider=AzureBlob` or `DataProtection:BlobUri`, the markers of the Azure set-up. The test site (SQL Server, recreate, local files, outbox) is not affected. Demo data was already guarded (seeded only with Dev auth) and recreate-on-change was already refused outside Dev. | `SecurityTests` (refused for each marker; allowed with the test-site settings; Entra unaffected) |
| 3 | Transitive NuGet packages with known advisories: `SQLitePCLRaw.lib.e_sqlite3` 2.1.11 (High, via EF Core Sqlite), `System.Security.Cryptography.Pkcs` 9.0.4 (High and Moderate, via the SQL client and Identity Web), `System.Security.Cryptography.Xml` 9.0.0 (High, test host), `OpenTelemetry.Api` 1.12.0 (Moderate, via Azure Monitor). | High (package advisories) | **Fixed.** Pinned `SQLitePCLRaw.bundle_e_sqlite3` 2.1.14 and `System.Security.Cryptography.Pkcs`/`.Xml` 10.0.15; `Azure.Monitor.OpenTelemetry.AspNetCore` 1.3.0 → 1.6.0 (brings OpenTelemetry 1.15.3). SQLite is used only locally and in tests; the others reach production. | CI step "Vulnerable packages (report)" lists none |
| 4 | No check for vulnerable NuGet packages in CI (`npm audit` had no equivalent for the API). | Info | **Fixed.** CI runs `dotnet list package --vulnerable --include-transitive` after restore, writes the list to the run summary and raises a warning annotation. It does not fail the build: an advisory published overnight should not block an urgent fix; read the warning. | CI |
| 5 | Model-binding errors (400 for a malformed JSON body) name .NET types and JSON paths. | Low | Accepted. Only signed-in users with the CSRF header reach model binding; the text reveals the framework, not data or secrets. Unhandled errors already answer with a fixed sentence outside Development. | – |
| 6 | The invitation token is in the link's query string, so it can appear in web-server logs of the host. | Low | Accepted. The token is single-use, valid 7 days, stored only as a SHA-256 hash, revoked by a new invitation or deactivation, and accepting it still needs the External ID sign-in with the same e-mail. Referrer-Policy (finding 1) stops it leaving the site. | Existing invitation tests |
| 7 | Photos and signatures are sent with `Cache-Control: private, max-age=86400`, so a shared phone keeps them in the browser cache for a day after sign-out. | Low | Accepted. Needed so the inspection screen does not reload every photo on each step over weak Wi-Fi. Sign-out clears the session; the cache is per browser profile. | – |
| 8 | Signing out of the app does not sign the user out of Microsoft Entra (single sign-on). | Low | Accepted by design: Entra sessions belong to IT's set-up. Tell users of shared devices to sign out of Microsoft as well (go-live briefing). | – |
| 9 | Only sign-in, the invitation check/accept and supplier sign-in start are rate limited. | Low | Accepted. Every other endpoint needs a signed-in user; uploads have size limits. App Service front-end limits apply in production. | `SignInRateLimitTests` |
| 10 | The defect search does not escape `%` and `_`, so they act as wildcards. | Info | Accepted: not a security issue (parameterised query, results still filtered by the access service); a search for a literal `%` is unlikely. | – |
| 11 | An annotated WebP photo's flattened copy is served as `image/jpeg`. | Info | Accepted: the app's canvas always uploads the copy as JPEG; a hand-made WebP upload would still only be shown as an image (image types never run as script, and `nosniff` stops other uses). | – |
| 12 | The four CSV export helpers (register, CAPA, dashboards, audit) each have their own cell-escaping function. | Info | Accepted: each is tested for formula injection; merging them is a refactor, not a fix. | `AuditLogTests`, register and dashboard export tests |

## Checked and found in order

| Area | What was checked | Result |
|---|---|---|
| Authorization and IDOR | Every controller: services check the caller's `AccessProfile` (site scope, roles) through `Guard.Require`, `CanSeeSite` and the `InternalAsync`/`FindVisibleAsync` look-ups before reading or changing a record; ids from another site or supplier answer 404 or 403. External users are stopped by a middleware outside `api/supplier`, `api/me`, notifications, lookups and sign-in; supplier queries are scoped by the user's supplier. | No gaps found. Existing IDOR tests per area (inspections, media, defects, CAPA, dashboards, supplier boundary). |
| CSRF | Every non-GET API call needs `X-Requested-With: dafa-quality` (a cross-site form cannot set it); cookie `SameSite=Lax`. | In order; tested. |
| Cookie | `HttpOnly`, `SameSite=Lax`, `Secure` (except plain-http local development), 12 h sliding; 401/403 instead of redirects for the API. | In order. |
| Uploads | Size limits per endpoint (photos 15 MB, request limit), type by the file's first bytes (JPEG, PNG, WebP), not by name or declared type; signatures PNG only. | In order; tested. |
| File store paths | Keys are generated by the server; `LocalFileStore` resolves every path and refuses anything outside its root. | In order; tested. |
| CSV formula injection | Cells starting with `=`, `+`, `-`, `@`, tab or carriage return get a leading apostrophe in every export. | In order; tested. |
| HTML in e-mails | Every value is HTML-encoded in the HTML body; the outbox preview is an iframe with an empty `sandbox` (no scripts, forms, navigation). | In order. |
| PDF text | MigraDoc writes text as text (no markup is interpreted); images are decoded by PDFsharp and skipped when unreadable. | In order. |
| Open redirects | Sign-in `returnUrl` is accepted only when `Url.IsLocalUrl`, else `/`. | In order. |
| Error responses | Unhandled errors log the exception and answer "Something went wrong" (details only in Development); conflict and validation answers are fixed sentences. | In order (finding 5 accepted). |
| Secrets in the repository | No secrets in tracked files (`appsettings*.json` have empty values; `.gitignore` covers `.env*`, `App_Data`, publish folders); the deploy workflows read secrets from GitHub and mask the access code; Bicep uses Key Vault references and example parameters only. | In order. |
| Dev sign-in and demo seed in production | Dev mode needs a code of at least 12 characters outside Development and is refused with production settings (finding 2); demo data only with Dev auth; recreate-on-change only with Dev auth. | Fixed (finding 2). |
| Forwarded headers | Bicep sets `ASPNETCORE_FORWARDEDHEADERS_ENABLED=true`, so rate limits and redirect URIs see the client's address and https behind App Service. | In order. |

## Dependencies

**npm** (`npm audit --omit=dev` in `src/web`, T22): 0 vulnerabilities.

**NuGet** (direct references after T22; the CI step lists transitive advisories on every run):

| Package | Version | Project |
|---|---|---|
| Azure.Extensions.AspNetCore.DataProtection.Blobs | 1.3.4 | Api |
| Azure.Extensions.AspNetCore.DataProtection.Keys | 1.2.4 | Api |
| Azure.Monitor.OpenTelemetry.AspNetCore | 1.6.0 | Api |
| Microsoft.Identity.Web | 3.14.1 | Api |
| Microsoft.EntityFrameworkCore.Design | 10.0.0 | Api (tools only) |
| Microsoft.EntityFrameworkCore | 10.0.0 | Core, Infrastructure |
| Microsoft.EntityFrameworkCore.Sqlite | 10.0.0 | Infrastructure |
| Microsoft.EntityFrameworkCore.SqlServer | 10.0.0 | Infrastructure |
| Azure.Storage.Blobs | 12.24.0 | Infrastructure |
| PDFsharp-MigraDoc | 6.2.0 | Infrastructure |
| SQLitePCLRaw.bundle_e_sqlite3 | 2.1.14 | Infrastructure (security pin) |
| System.Security.Cryptography.Pkcs | 10.0.15 | Infrastructure (security pin) |
| System.Security.Cryptography.Xml | 10.0.15 | Infrastructure, Tests (security pin) |
| Microsoft.AspNetCore.Mvc.Testing | 10.0.0 | Tests |
| Microsoft.NET.Test.Sdk | 17.12.0 | Tests |
| xunit | 2.9.2 | Tests |
| xunit.runner.visualstudio | 2.8.2 | Tests |

**What to do when CI warns about a vulnerable package**: open the advisory link in the run summary.
If a direct reference is affected, update it. If a transitive one is, update the package that brings
it, or add a pin like the ones above in the project that uses it. Remove a pin once the parent
package depends on a fixed version.

## Before go-live

- Run the review's checks again against the deployed production site: response headers
  (securityheaders.com or the browser's network tab), sign-in with a real Entra and External ID
  tenant, and that `Auth:Mode` is `Entra`.
- Consider a penetration test once production runs with real data.
