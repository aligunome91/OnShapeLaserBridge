# LaserBridge

Turns Onshape DXF exports (and SVG or PDF drawings, and pictures) into a laser-ready PDF or SVG (red cut, blue score, 0.001 in lines, black engrave). See `spec.md`.

- **Use it:** open `dist/laserbridge.html` in Chrome or Edge. It is one self-contained file; copy it anywhere.
- **Change it:** edit `src/`, then `npm install` (first time), `npm run check`, `npm run build`. The build puts everything in `src/` into that one file.

`src/README.md` is a map of the code: which file does what, and the words the code uses. In short, `src/read/` reads files, `src/shapes/` cleans up and joins the lines, `src/write/` makes the PDF or SVG (these three need no browser and are covered by tests against the real exports in `test-files/`), `src/app/` is what the page does, and `src/page/` is its layout and look.

## Versions and looks

Plain copies you can open directly live in `releases/`:

- `laserbridge-v1.2.html`: current and final. Same as 1.1 with tidied code, reworded drop zone steps, and no tagline.
- `laserbridge-v1.1.html`: new layout (pinned Download, inch ruler, Advanced fold) with the Wikipedia-style look.
- `laserbridge-look-bluebar.html`: the same layout with the 2005 "blue bar" look (git tag `look-bluebar`).
- `laserbridge-v1.0.html`: the original working tool.

The whole look lives in `src/page/style.css`; colors and fonts are the tokens at the top of that file.
- `laserbridge-v1.2-scorm.zip`: the same page wrapped as a SCORM package, for uploading to Schoology or another LMS (Add Materials → Add Package). Rebuild it by zipping `dist/laserbridge.html` as `index.html` next to the `imsmanifest.xml` inside.
