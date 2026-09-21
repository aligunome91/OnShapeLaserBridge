# LaserBridge

Turns Onshape DXF exports (and SVG or PDF drawings, and pictures) into a laser-ready PDF or SVG (red cut, blue score, 0.001 in lines, black engrave). See `spec.md`.

- **Use it:** open `dist/laserbridge.html` in Chrome or Edge. It is one self-contained file; copy it anywhere.
- **Change it:** edit `src/`, then `npm install` (first time), `npm test`, `npm run build`.

`src/core/` is the geometry and file writing (no browser needed, covered by tests against the real exports in `test-files/`). `src/ui/` is the page.
