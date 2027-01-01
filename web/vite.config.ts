import { defineConfig, type Plugin } from 'vite';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const LATEST = resolve(ROOT, 'deployments/latest.json');
const HOSTED = resolve(ROOT, 'web/hosted/latest.json'); // saved demo run for the published page, written by scripts/hosted-snapshot.mjs
const WASM = resolve(ROOT, 'wasm/hold_capture.wasm');

// Serves the demo's deployments/latest.json and the committed WASM, in dev and in vite preview, read at request time.
function repoFiles(): Plugin {
  const mw = (req: any, res: any, next: any) => {
    if (req.url === '/latest.json') {
      res.setHeader('content-type', 'application/json');
      res.end(readFileSync(existsSync(LATEST) ? LATEST : HOSTED)); // your own last run, else the saved one
      return;
    }
    if (req.url === '/hold_capture.wasm') {
      res.setHeader('content-type', 'application/wasm');
      res.end(readFileSync(WASM));
      return;
    }
    next();
  };
  return {
    name: 'holdcapture-repo-files',
    configureServer(s) { s.middlewares.use(mw); },
    configurePreviewServer(s) { s.middlewares.use(mw); },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'latest.json', source: readFileSync(HOSTED) });
      this.emitFile({ type: 'asset', fileName: 'hold_capture.wasm', source: readFileSync(WASM) });
      this.emitFile({ type: 'asset', fileName: 'demo.mp4', source: readFileSync(resolve(ROOT, 'docs/holdcapture-demo.mp4')) });
    },
  };
}

// The x402 modules are written for Node. In the page, their HTTP layer is replaced by calls inside the tab (src/tab-http.ts).
function x402InTab(): Plugin {
  const src = (f: string) => resolve(ROOT, 'web/src', f).replaceAll('\\', '/'); // Vite's module ids use /, also on Windows
  return {
    name: 'holdcapture-x402-in-tab',
    enforce: 'pre',
    resolveId(id, importer) {
      if (!importer || !/[\\/]x402[\\/][^\\/]+\.mjs$/.test(importer.split('?')[0])) return null;
      if (id === './http.mjs') return src('tab-http.ts');
      if (id === 'node:crypto') return src('tab-crypto.ts');
      return null;
    },
  };
}

// Strict Content-Security-Policy in the built page: only this origin and the public Stellar testnet endpoints.
function csp(): Plugin {
  const policy = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self' https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org https://friendbot.stellar.org",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'holdcapture-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n    <meta http-equiv="Content-Security-Policy" content="' + policy + '">');
    },
  };
}

export default defineConfig({
  base: './', // relative URLs, so the build also works under https://<user>.github.io/<repo>/
  plugins: [x402InTab(), repoFiles(), csp()],
  resolve: { dedupe: ['@stellar/stellar-sdk', 'buffer'] },
  server: { fs: { allow: [ROOT] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
