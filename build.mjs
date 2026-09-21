// Builds dist/laserbridge.html: one self-contained file that runs from a folder (file://).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const js = (await build({ entryPoints: ['src/ui/main.js'], bundle: true, format: 'iife', minify: true, target: 'es2019', write: false })).outputFiles[0].text;
const css = readFileSync('src/ui/style.css', 'utf8');
const html = readFileSync('src/ui/index.html', 'utf8')
  .replace('/*CSS*/', () => css)
  .replace('/*JS*/', () => js.replace(/<\/script/gi, '<\\/script'));
mkdirSync('dist', { recursive: true });
writeFileSync('dist/laserbridge.html', html);
console.log(`dist/laserbridge.html  ${(html.length / 1024).toFixed(0)} KB`);
