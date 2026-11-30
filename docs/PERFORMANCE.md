# Performance (Release 4, batch E: E1)

Measured on 2026-11-30 in the build container. The test site (dafaquality.runasp.net) cannot be
reached from there, so everything was measured locally. Numbers are medians of 5 cold loads (empty
cache) in headless Chromium driven by Playwright.

- **Desktop**: 1440 × 900, 40 ms round trip, 10 Mbit/s, normal CPU.
- **Phone**: 390 × 844, 150 ms round trip, 1.6 Mbit/s down, CPU slowed 4× (Lighthouse's mobile
  profile).
- **LCP**: largest contentful paint. **TBT**: total blocking time, the sum over 50 ms of every
  long task after the first paint.
- **KB**: bytes over the wire.

Scripts: `perf.cjs`, `boot.cjs`, `stub.cjs` and `smoke.cjs` in the session scratchpad. They are
not part of the repository. The bundle budget below is the guard that stays.

## Production build: first load

The production build talks to the .NET API, which cannot run in the container. So the real-mode
build was served by a small stub that answers like a signed-out API: the first screen is the
sign-in page. This is the cost of starting the app at all, which every page pays on a cold load.

"Before" is `main` at PR #12, served as App Service on Linux served it: no compression.

| Phone (4× CPU, 1.6 Mbit/s) | First paint | LCP | Transferred |
| --- | ---: | ---: | ---: |
| Before | 4.19 s | 4.58 s | 942 KB |
| After, without compression | 3.28 s | 3.69 s | 744 KB |
| **After, with compression** | **1.41 s** | **1.80 s** | **368 KB** |

| Desktop | First paint | LCP | Transferred |
| --- | ---: | ---: | ---: |
| Before | 0.73 s | 0.84 s | 942 KB |
| **After, with compression** | **0.28 s** | **0.38 s** | **368 KB** |

TBT was 0 ms in every run. Starting the app has no long tasks; the time goes on downloading.

## Production bundle: what the browser loads before the first screen

These are the files named in `dist/index.html` (the entry script, its module preloads and the
style sheet), in kB.

| | Raw | gzip |
| --- | ---: | ---: |
| JavaScript, before: `index` 296 + `components` 390 | 686 | 203 |
| JavaScript, after: `index` 75 + `components` 110 + `vendor` 298 | 483 | **145** |
| CSS (unchanged) | 90 | 17 |

Where the 200 kB went:

- The Danish, Polish and Italian texts (66–69 kB each, 20 kB gzip) are now separate chunks.
  Only the user's language is loaded. English, the fallback, stays in the main bundle.
- React, React Router and React Query are now in one `vendor` chunk. It is the same size as
  before. It changes only when a dependency is upgraded, so browsers keep it across releases.

## Page chunks (loaded when a page is opened)

| Chunk | Before (raw / gzip) | After (raw / gzip) |
| --- | ---: | ---: |
| Settings (whole page) | 174 / 43 kB | 7 / 2 kB shell, plus the opened section |
| Settings › General (default section) | (in Settings) | 8 / 3 kB |
| Settings › Documents (list; detail and dialogs on demand) | (in Settings) | 7 / 3 kB |
| Settings › Reference sections | (in Settings) | 22 / 6 kB |
| Inspection page (`InspectionRun`) | 44 / 12 kB | 44 / 12 kB |
| Barcode reader (`@zxing`, scanner only) | 436 / 115 kB | 436 / 115 kB |

## Demo build (mock API), per page

The demo build carries the mock API and its seed data in a 364 kB chunk (110 kB gzip). The mock
writes notifications in every recipient's language, so it loads all four dictionaries. The
language split therefore does not show in the demo. Splitting Settings does. `vite preview`
compresses with gzip.

| Page | Desktop LCP before → after | Phone LCP before → after | Phone KB before → after |
| --- | ---: | ---: | ---: |
| My work | 1.07 → 1.07 s | 3.16 → 3.18 s | 520 → 524 |
| Inspections register (All) | 1.07 → 1.06 s | 3.52 → 3.62 s | 525 → 530 |
| Dashboards | 1.28 → 1.29 s | 3.57 → 3.56 s | 530 → 534 |
| Inspection page | 1.27 → 1.27 s | 4.04 → 4.02 s | 621 → 626 |
| Settings | 1.25 → 1.26 s | **4.10 → 3.75 s** | **571 → 530** |

TBT on the phone profile was 10–80 ms before and 18–50 ms after, on every page. The longest task
was about 200 ms on both: the mock API building its demo data, which the production build does not
have. No console errors either way.

## API (code review)

There is no .NET SDK in the container, so the API was reviewed by reading the code. CI compiles
and tests it.

What was already in good shape:

- Reads use `AsNoTracking`.
- Registers are paged on the server (50 rows by default, at most 500). Look-ups for a page are
  batched (sites, suppliers, users, defect counts).
- Dashboards load narrow projections for a period of at most 24 months. They add up in memory on
  purpose, because SQLite cannot sum decimals.
- Most common filters already had an index: site + status, supplier, order number, created date,
  number.
- Photos and the logo are cached privately for a day.

What changed:

| Finding | Change |
| --- | --- |
| No response compression. App Service on Linux does not compress, and the scripts went out at full size. | Brotli or gzip (fastest level) for scripts, styles, JSON, CSV and SVG (`Hosting/PerformanceSupport.cs`). |
| Hashed files under `/assets` had no `Cache-Control`, so browsers guessed (heuristic caching). Unhashed files (`theme-init.js`, icons, manifest) were the same. | `/assets/*`: `public, max-age=31536000, immutable`. Everything else of the web app: `no-cache`, so it is checked again with a 304. API: `no-store`, as before. |
| The badge summary (`/api/approvals/summary`) is polled every minute by every open app. It ran four full register queries with page size 1, each with its look-ups: about 25 queries. | New `CountAsync` on inspections, concessions and NCRs. It uses the same filter as the register, without the page or look-ups: 4 count queries. |
| The supplier portal's NCR list ran 2 queries per row (site code, inspection number). | Two batched queries per page. |
| Supplier scorecard, inspector workload and reporting supplier scores counted in memory over all rows for every supplier or inspector: O(suppliers × rows). | The rows are grouped once (`ToLookup`). The results are the same. |
| Reporting CAPA dataset searched the actions again for every CAPA: O(CAPAs × actions). | Grouped once. |
| No index on `Inspections.ApprovedAt`, the period filter of the dashboards, the scorecard and the supplier scores. | Index added. |
| No index on `Defects.DefectTypeId`, used by the register filter, the gallery and "is this type used?". | Index added. |
| No index on `AuditEvents.Action`, used by the audit filter and its list of actions. | Index added. |

Left as it was, on purpose:

- **Output caching.** Every answer depends on the user, the site and the role. Caching them
  safely costs more than it would save at this size.
- **Photo thumbnails.** Phone photos are shrunk to 1600 px (about 300 KB) before upload. They are
  loaded lazily (`loading="lazy"`) and cached for a day. Thumbnails made on the server would need
  an image library and a second file per photo. Revisit when inspections regularly carry more
  than about 20 photos.
- **Dashboards in memory.** The design is deliberate (SQLite). When production runs SQL Server
  only, the KPIs could be summed in SQL. Measure first: the period is capped at 24 months and the
  rows are narrow.

## Seen during the smoke test, not changed

- The inspections register with **All** at 1440 px is wider than the page: 105 px, or 15 px
  after a search. The table has many columns. It is the same on `main` before E1, and it is a
  layout matter rather than performance. Every other page checked at 1440 and 390 px has no
  sideways scroll and no console errors.

## Web: other changes

- Search boxes that query the server wait 250 ms after the last key
  (`lib/useDebouncedValue.ts`): one request for "PO-1234" instead of seven. This covers the
  inspections, defects, CAPA, NCR, concessions, complaints, self-inspections, gallery, documents,
  items, audit log, the supplier lists and the order search on New inspection. Before, it was
  `useDeferredValue`, which does not reduce requests.
- Settings opens with its menu at once. The section shows a short skeleton while its chunk loads.
- Language: the provider waits for the user's language before the first screen, so no English
  text flashes. On a change of language (My settings), the old language stays until the new texts
  are loaded. The language last used in the browser starts loading together with the first API
  calls.

## Guard: bundle budget

`npm run build` and `npm run build:demo` end with `node scripts/bundleBudget.mjs`. CI runs it in
the web job. The build fails when:

- the first-load JavaScript (entry plus preloads, gzip) is over **165 kB** (now 145 kB);
- the first-load CSS is over **22 kB** (now 17 kB);
- any chunk loaded on demand is over **130 kB** (the largest is the barcode reader, 110 kB).

The `main` build before E1 (203 kB) fails it. `scripts/bundleBudget.test.ts` tests the check
itself. Raise a budget only on purpose, and write why here.

## For production

- **Indexes.** `Inspections.ApprovedAt`, `Defects.DefectTypeId` and `AuditEvents.Action` are in
  the EF model. No migrations exist yet, so the initial migration (RUNBOOK section 4) creates them
  with everything else. A database made before that needs the migration. The test site recreates
  its database on the model change, as with earlier batches.
- **Compression.** Kestrel compresses (Brotli or gzip). On IIS (the test site), IIS does not
  compress an answer that is already compressed. Azure Front Door or a CDN, if one is added
  later, can take over compression.
- **Measure again** on the test site from an office PC and a phone over 4G. These numbers are from
  a local stub.

## Lighthouse round (live test site, Lighthouse 13.5)

Baseline, measured on the live test site (signed in, Danish UI):

| | Perf | A11y | Best practices | SEO | FCP | LCP | TBT | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 100 | 100 | 100 | 91 | 0.4 s | 0.5 s | 0 | 0.036 |
| Mobile | 96 | 100 | 100 | 91 | 2.0 s | 2.4 s | 0 | 0.039 |

What the reports pointed at, and what was done:

| Audit | Cause | Change |
| --- | --- | --- |
| meta-description (the whole SEO loss) | No `<meta name="description">`. | Added to `index.html`. |
| Six Inter files (about 180 kB, from about 550 ms) | `@fontsource/inter/latin-400.css` and `latin-ext-*.css` have no `unicode-range`, so both subsets, in every used weight, load on every page, Polish letters or not. | `src/styles/fonts.css`: the variable Inter files (`@fontsource-variable/inter`) with the subsets' `unicode-range`. The `latin` file (48 kB, all weights) loads on every page and is preloaded from `index.html` by a small Vite plugin (the hash is taken from the build). `latin-ext` (85 kB) loads only when the page shows a character in its range (Polish: ą ć ę ł ń ś ź ż). The `@fontsource/inter` dependency is removed. |
| label-content-name-mismatch | The top bar avatar button (`topbar__avatar`) shows the initials ("SD"), its `aria-label` was "Sara Dahl. …". | The label now starts with the initials: "SD Sara Dahl. …" (`AppShell.tsx`, one line; a test in `pages/shell.test.tsx`). The sidebar user card was not flagged and is unchanged. |
| unsized-images | The logo `<img>` had no `width`/`height`. | `width`/`height` in `Brand.tsx`: 176 × 40 for the menu logo and 120 × 28 for the top bar logo (the CSS maxima). The CSS keeps width/height auto, so the attributes only give an aspect-ratio hint until the file loads. |
| cache-insight | The logo is cached for 1 day although its address carries `?v=`. | A versioned logo address gets `public, max-age=31536000, immutable` (`PerformanceSupport.LogoCacheControl`, used by `BrandingController`); without `?v=` it stays at one day. |
| unminified-javascript (60 kB) | All listed files are `chrome-extension://` scripts of the tester's browser (an ad blocker). Our own scripts (`theme-init.js` 552 B, `boot-guard.js` 1.1 kB) are not listed. | None. |
| render-blocking-insight | The style sheet (150 ms on mobile) and the two tiny scripts. | None: the style sheet is needed for the first paint. `theme-init.js` must run before the first paint (no theme flash) and the CSP (`script-src 'self'`) forbids inlining it. `boot-guard.js` costs one parallel request. |
| network-dependency-tree | HTML, then style sheet, then fonts (the longest chain, 623 ms). | The font is now one file and preloaded, so it no longer waits for the style sheet. The language chunk and the first API calls are already started in parallel with the first render. |

Left alone, on purpose:

- **image-delivery-insight** (the logo is a 2136 × 739 px PNG shown at 81 × 28). Resizing needs an
  image library on the server, or converting at upload; it is a separate feature. The logo is now
  cached for a year, so it costs one download per version. Tip: upload a logo about 300 px wide.
- **unused-javascript** (vendor chunk, about 50 kB: React and the router, used partly) and
  **unused-css-rules** (19 kB: the style sheet covers every page): fixing these means
  restructuring the bundle or the CSS, not a cheap win.
- Compression, HTTP/2 and the first-byte time are the host's (IIS on runasp.net).

Local numbers (not the live site): `vite preview` of the demo build, Lighthouse 13 with Chrome
headless, 3 runs, medians. The demo build resets its sign-in on every navigation, so these runs
measure the sign-in page, not the signed-in home page, and the local SEO score has an extra
point lost to `robots.txt` (the preview server answers it with HTML). Compare before and after
only with each other, not with the live numbers above.

| Local, sign-in page | Before | After |
| --- | ---: | ---: |
| Mobile: performance | 98 | 99 |
| Mobile: SEO | 82 | 91 |
| Mobile: FCP / LCP | 0.90 / 1.39 s | 0.91 / 1.41 s |
| Mobile: TBT | 162 ms | 133 ms |
| Desktop: performance / SEO | 99 / 82 | 99 / 91 |
| First (cold) mobile run: requests / transferred | 27 / 531 KB | 23 / 483 KB |

The sign-in page shows Polish demo names, so it loads `latin-ext` too (that is the on-demand
behaviour working). A signed-in Danish or English page with no Polish text loads the one `latin`
file; in a local check after signing in as a Danish user no `latin-ext` letter was on the page.
Measure the live site again after deploying. The expected gain there is about 130 kB less data
and 5 fewer requests in the first 600 ms, plus SEO 100.
