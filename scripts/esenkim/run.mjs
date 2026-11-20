#!/usr/bin/env node
// Esenkim CLI çalıştırıcı: scripts/esenkim/cli.ts'yi uygulama servisleriyle birlikte (esbuild, '@' → src)
// Node için paketler ve çalıştırır. VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY .env'den okunur
// (bunlar herkese açık anon değerlerdir). Kimlik ESENKIM_API_KEY ortam değişkenindedir.
import { build } from 'esbuild';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = {};
for (const f of ['.env', '.env.local']) {
  const p = join(root, f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*(VITE_[A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const outDir = join(root, 'node_modules', '.cache', 'esenkim');
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, 'cli.mjs');

await build({
  entryPoints: [join(root, 'scripts', 'esenkim', 'cli.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  alias: { '@': join(root, 'src') },
  define: {
    'import.meta.env': JSON.stringify({ ...env, MODE: 'cli', DEV: false, PROD: true }),
  },
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: 'error',
});

await import(pathToFileURL(outfile).href);
