import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'server.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: path.join(distDir, 'server.mjs'),
  packages: 'external',
  sourcemap: false,
  logLevel: 'info',
});

const uiBundle = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'ui', 'app.ts')],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  minify: true,
  write: false,
  logLevel: 'info',
});

const jsCode = uiBundle.outputFiles[0].text;
const cssCode = fs.readFileSync(path.join(rootDir, 'src', 'ui', 'styles.css'), 'utf8');
const htmlTemplate = fs.readFileSync(path.join(rootDir, 'src', 'ui', 'index.html'), 'utf8');

const safeJs = jsCode.replace(/<\/script>/gi, '<\\/script>');
const finalHtml = htmlTemplate
  .replace('/* __INLINE_STYLES__ */', () => cssCode)
  .replace('/* __INLINE_SCRIPT__ */', () => safeJs);

const outHtmlPath = path.join(distDir, 'ui.html');
fs.writeFileSync(outHtmlPath, finalHtml, 'utf8');

const sizeKb = (Buffer.byteLength(finalHtml, 'utf8') / 1024).toFixed(1);
console.log(`Built dist/server.mjs and dist/ui.html (${sizeKb} KiB)`);
