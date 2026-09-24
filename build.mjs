// Builds dist/laserbridge.html: the whole program in one self-contained file that works when
// opened straight from a folder, uploaded to a web host, or wrapped in a SCORM package.
//
// It takes the page layout (src/page/index.html), puts the stylesheet (src/page/style.css) and
// all the code (src/app/main.js and everything it uses, bundled by esbuild) inside it.
//
// Run it with: npm run build
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const bundle = await build({
  entryPoints: ['src/app/main.js'],
  bundle: true, // pull every imported file into one
  format: 'iife', // wrapped so none of its names clash with anything else on the page
  minify: true, // smaller file; the readable version is src/
  target: 'es2019', // runs in browsers a few years old
  loader: { '.woff': 'binary' }, // font files are built in as bytes (see src/app/fonts.js)
  // License notices that must travel with every copy (full texts: THIRD-PARTY-LICENSES.md).
  banner: { js: readFileSync('src/page/notices.txt', 'utf8') },
  write: false,
});
const code = bundle.outputFiles[0].text;
const css = readFileSync('src/page/style.css', 'utf8');

// index.html has two placeholders, /*CSS*/ and /*JS*/, where the stylesheet and code go.
// A "</script" inside the code would end the script tag early, so it is escaped.
const html = readFileSync('src/page/index.html', 'utf8')
  .replace('/*CSS*/', () => css)
  .replace('/*JS*/', () => code.replace(/<\/script/gi, '<\\/script'));

mkdirSync('dist', { recursive: true });
writeFileSync('dist/laserbridge.html', html);
console.log(`dist/laserbridge.html  ${(html.length / 1024).toFixed(0)} KB`);
