// npm run build: writes dist/, which is what the server runs. No build is needed on the VPS.
import { build } from 'esbuild'; import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist/public', { recursive: true });
await build({ entryPoints: ['server/index.js'], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: 'dist/server.mjs', logLevel: 'error', legalComments: 'none',
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" } });
await build({ entryPoints: { app: 'web/main.jsx' }, bundle: true, minify: true, format: 'esm', target: 'safari15', jsx: 'automatic', outdir: 'dist/public', logLevel: 'error', legalComments: 'none', define: { 'process.env.NODE_ENV': '"production"' }, external: ['*.woff2'] });
for (const f of ['index.html', 'icon.svg', 'app.webmanifest', 'icon-180.png', 'sw.js']) if (fs.existsSync('web/' + f)) fs.copyFileSync('web/' + f, 'dist/public/' + f);
const F = 'node_modules/@fontsource-variable/';
fs.copyFileSync(F + 'instrument-sans/files/instrument-sans-latin-wght-normal.woff2', 'dist/public/sans.woff2');
fs.copyFileSync(F + 'instrument-sans/files/instrument-sans-latin-ext-wght-normal.woff2', 'dist/public/sans-ext.woff2');
fs.copyFileSync(F + 'noto-sans-bengali/files/noto-sans-bengali-bengali-wght-normal.woff2', 'dist/public/bengali.woff2');
console.log(fs.readdirSync('dist/public').map((f) => `${f} ${Math.round(fs.statSync('dist/public/' + f).size / 1024)} KB`).join('\n'));
