/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// API mode: `mock` (in-browser mock, default for `npm run dev`) or `real` (.NET API).
// In real mode the dev server proxies /api to the backend on :5080.
// The Vite mode picks it, so the npm scripts need no inline environment variables (which do
// not work in Windows shells) and no env files (the repository ignores `.env*`):
//   `vite --mode real` -> real, `vite build --mode demo` -> mock, `vite build` -> real.
// `VITE_API_MODE` still overrides all of these.
const MODE_DEFAULT: Record<string, 'mock' | 'real'> = { real: 'real', production: 'real', demo: 'mock' };

// Keep in sync with SecurityHeaders.ContentSecurityPolicy in the API.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// The first screen always needs the `latin` Inter file, but the browser only finds it after it has
// read the style sheet. This adds a preload for it to index.html (the file name has a hash, so it
// is taken from the build). The `latin-ext` file (Polish) is deliberately not preloaded.
function preloadLatinFont(): Plugin {
  return {
    name: 'preload-latin-font',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const file = Object.keys(ctx.bundle ?? {}).find((name) => /inter-latin-wght-normal-.*\.woff2$/.test(name));
        if (!file) return [];
        return [{ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `/${file}` }, injectTo: 'head-prepend' as const }];
      },
    },
  };
}

// The build's id, compiled into the bundle (__BUILD_ID__) and written to /version.json. The app
// compares the two to notice a deployment while it stays open, e.g. saved to an iPhone's home
// screen (src/lib/appUpdate.ts). The server sends version.json with `no-cache`, like index.html.
function versionFile(build: string): Plugin {
  return {
    name: 'version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify({ build })}\n` });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  const apiMode = env.VITE_API_MODE ?? MODE_DEFAULT[mode] ?? 'mock';
  // Build time to the second, API mode and, in CI, the commit: unique for every build.
  const commit = (env.GITHUB_SHA ?? '').slice(0, 7);
  const buildId = mode === 'test' ? 'test' : [`${new Date().toISOString().slice(0, 19)}Z`, apiMode, commit].filter(Boolean).join(' ');
  return {
    plugins: [react(), preloadLatinFont(), versionFile(buildId)],
    define: {
      __API_MODE__: JSON.stringify(apiMode),
      __BUILD_ID__: JSON.stringify(buildId),
    },
    // An explicit floor instead of Vite's moving default: iPads that no longer get updates stay
    // on Safari 14/15. Syntax and CSS are lowered to this; `src/polyfills.ts` adds the few newer
    // library functions the app uses. (No top-level await: see main.tsx.)
    build: {
      outDir: 'dist',
      sourcemap: false,
      target: ['es2020', 'safari14'],
      cssTarget: ['safari14'],
      // Release 4 (E1): React, the router and React Query in one vendor chunk. It changes only when
      // a dependency is upgraded, so browsers keep it in their cache across app releases. The
      // barcode reader (@zxing) stays out of it: it is loaded only when the scanner opens.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser|@tanstack[\\/][^\\/]+)[\\/]/ }],
          },
        },
      },
    },
    // `vite preview` sends the same Content-Security-Policy as the API (Hosting/SecurityHeaders.cs),
    // so a walk through the demo build shows any script or style the policy would block.
    preview: { headers: { 'Content-Security-Policy': CONTENT_SECURITY_POLICY } },
    server: {
      port: 5173,
      proxy: apiMode === 'real' ? { '/api': { target: 'http://localhost:5080', changeOrigin: true } } : undefined,
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
