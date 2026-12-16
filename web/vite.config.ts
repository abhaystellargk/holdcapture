import { defineConfig, type Plugin } from 'vite';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const LATEST = resolve(ROOT, 'deployments/latest.json');
const WASM = resolve(ROOT, 'wasm/hold_capture.wasm');

// Serves the demo's deployments/latest.json and the committed WASM, in dev and in vite preview, read at request time.
function repoFiles(): Plugin {
  const mw = (req: any, res: any, next: any) => {
    if (req.url === '/latest.json') {
      if (!existsSync(LATEST)) { res.statusCode = 404; res.end('{"error":"no deployments/latest.json yet: run node demo.mjs"}'); return; }
      res.setHeader('content-type', 'application/json');
      res.end(readFileSync(LATEST));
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
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'hold_capture.wasm', source: readFileSync(WASM) }); },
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
  plugins: [repoFiles(), csp()],
  resolve: { dedupe: ['@stellar/stellar-sdk', 'buffer'] },
  server: { fs: { allow: [ROOT] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
