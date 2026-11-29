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
