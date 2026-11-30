// Bundle size budget (Release 4, E1). Run after `vite build` (the build scripts do): it reads
// dist/index.html, adds up the compressed size of what the browser must load before the first
// screen (the entry script, its module preloads and the style sheet) and fails the build when
// that grows past the budget. A chunk loaded later on demand has its own, larger ceiling.
// Raise a budget only on purpose, and say why in docs/PERFORMANCE.md.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const BUDGETS = {
  /** Entry script plus its module preloads, gzip, in kB. Measured 150 kB after E1. */
  initialJsKb: 165,
  /** The style sheet(s) linked from index.html, gzip, in kB. Measured 17.5 kB. */
  initialCssKb: 22,
  /** Any single chunk loaded on demand, gzip, in kB (the barcode reader is the largest, 115 kB). */
  lazyChunkKb: 130,
};

const gz = (buf) => gzipSync(buf, { level: 9 }).length / 1024;

/** Sizes of the first-load files and of the largest lazy chunk, and the budgets they break. */
export function checkBundle(distDir, budgets = BUDGETS) {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const refs = (re) => [...html.matchAll(re)].map((m) => m[1]).filter((u) => u.startsWith('/assets/'));
  const initialJs = [...new Set([...refs(/<script[^>]+src="([^"]+)"/g), ...refs(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g)])];
  const initialCss = refs(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g);
  const size = (u) => gz(readFileSync(join(distDir, u)));
  const jsKb = initialJs.reduce((a, u) => a + size(u), 0);
  const cssKb = initialCss.reduce((a, u) => a + size(u), 0);
  const first = new Set(initialJs.map((u) => u.replace('/assets/', '')));
  const lazy = readdirSync(join(distDir, 'assets'))
    .filter((f) => f.endsWith('.js') && !first.has(f))
    .map((f) => ({ file: f, kb: gz(readFileSync(join(distDir, 'assets', f))) }))
    .sort((a, b) => b.kb - a.kb);
  const largest = lazy[0] ?? { file: '-', kb: 0 };
  const errors = [];
  if (jsKb > budgets.initialJsKb) errors.push(`First-load JavaScript is ${jsKb.toFixed(1)} kB gzip, over the budget of ${budgets.initialJsKb} kB (${initialJs.join(', ')}).`);
  if (cssKb > budgets.initialCssKb) errors.push(`First-load CSS is ${cssKb.toFixed(1)} kB gzip, over the budget of ${budgets.initialCssKb} kB.`);
  for (const c of lazy.filter((c) => c.kb > budgets.lazyChunkKb)) errors.push(`Chunk ${c.file} is ${c.kb.toFixed(1)} kB gzip, over the budget of ${budgets.lazyChunkKb} kB for one chunk.`);
  return { jsKb, cssKb, initialJs, largest, errors };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = checkBundle(process.argv[2] ?? 'dist');
  console.log(`Bundle budget: first-load JS ${r.jsKb.toFixed(1)}/${BUDGETS.initialJsKb} kB, CSS ${r.cssKb.toFixed(1)}/${BUDGETS.initialCssKb} kB, largest lazy chunk ${r.largest.file} ${r.largest.kb.toFixed(1)}/${BUDGETS.lazyChunkKb} kB (gzip).`);
  if (r.errors.length) {
    for (const e of r.errors) console.error(e);
    process.exit(1);
  }
}
