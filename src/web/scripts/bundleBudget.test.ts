import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
// @ts-expect-error: a plain ES module script without type declarations
import { checkBundle } from './bundleBudget.mjs';

// Random bytes do not compress, so the gzip size is about the file size.
function dist(files: Record<string, number>, html: string) {
  const dir = mkdtempSync(join(tmpdir(), 'budget-'));
  mkdirSync(join(dir, 'assets'));
  for (const [name, kb] of Object.entries(files)) writeFileSync(join(dir, 'assets', name), randomBytes(kb * 1024));
  writeFileSync(join(dir, 'index.html'), html);
  return dir;
}

const HTML = `<script type="module" crossorigin src="/assets/index.js"></script>
<link rel="modulepreload" crossorigin href="/assets/vendor.js">
<link rel="stylesheet" crossorigin href="/assets/index.css">`;
const BUDGETS = { initialJsKb: 50, initialCssKb: 10, lazyChunkKb: 30 };

describe('bundle budget', () => {
  it('adds the entry script and its preloads, and passes within the budget', () => {
    const dir = dist({ 'index.js': 20, 'vendor.js': 20, 'index.css': 5, 'Page.js': 10 }, HTML);
    try {
      const r = checkBundle(dir, BUDGETS);
      expect(r.initialJs).toEqual(['/assets/index.js', '/assets/vendor.js']);
      expect(r.jsKb).toBeGreaterThan(39);
      expect(r.jsKb).toBeLessThan(42);
      expect(r.largest.file).toBe('Page.js');
      expect(r.errors).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('fails when the first load or one lazy chunk grows past its budget', () => {
    const dir = dist({ 'index.js': 40, 'vendor.js': 20, 'index.css': 12, 'Big.js': 40 }, HTML);
    try {
      const r = checkBundle(dir, BUDGETS);
      expect(r.errors).toHaveLength(3);
      expect(r.errors[0]).toMatch(/First-load JavaScript/);
      expect(r.errors[1]).toMatch(/First-load CSS/);
      expect(r.errors[2]).toMatch(/Big\.js/);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
