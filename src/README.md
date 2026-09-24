# How the LaserBridge code is organized

LaserBridge is written in plain JavaScript. There is no framework and nothing to install for the
page itself. The build (`npm run build`) bundles everything in this folder into one file,
`dist/laserbridge.html`, which is what students open and what goes in the SCORM package.

## The path a drawing takes

```
  a file ──► read/ ──► shapes/ ──► write/ ──► a PDF or SVG for the laser
                           ▲
                          app/  (the page: what the user clicks, drags, and chooses)
```

1. **`read/`** reads a DXF, SVG, or PDF and turns it into *prims*: plain lines, arcs, ellipses, and
   curves (see "Words used in the code" below).
2. **`shapes/`** cleans those up and works out the *part*. It removes lines stacked on top of each
   other, joins ends that meet into shapes, finds gaps, works out which shapes sit inside which,
   and decides what the laser does with each line.
3. **`write/`** places the parts on the bed, puts everything in a safe cutting order (engraving
   first, inside cuts before outside cuts), and writes the PDF or SVG.
4. **`app/`** is the page. It runs steps 1 to 3 whenever the user drops a file or changes
   something, then redraws the screen.
5. **`page/`** is the layout (`index.html`) and the look (`style.css`).

The build also puts in the fonts and the font reader (opentype.js); their licenses are in `THIRD-PARTY-LICENSES.md` and a short notice in `page/notices.txt` goes at the top of the built file.

`read/`, `shapes/`, and `write/` never touch the page, so the tests in `test/` can check them
without a browser.

## Which file does what

### read/: reading files

| File | What it does |
|---|---|
| `read-file.js` | Start here. Works out what kind of file it is and hands it to the right reader. |
| `dxf.js` | Reads DXF files (what Onshape exports). |
| `svg.js` | Reads SVG files, and what their colors mean (red = cut, blue = engrave). |
| `pdf.js` | Reads the drawn lines in a PDF. |
| `spline.js` | Turns DXF spline curves into ordinary curves. |
| `units.js` | Guesses whether a DXF is in inches or millimeters, and which layers to show. |
| `text.js` | Turns typed words into letter shapes (for Add text), as if they had been read from a drawing. |
| `font-file.js` | Reads a font file from the computer (handed over by Chrome), including one font out of a Mac font collection (.ttc). |

### shapes/: working out the part

| File | What it does |
|---|---|
| `process-part.js` | Start here. Runs the steps below in order to turn a file into a part. |
| `geometry.js` | The basics everything uses: points, distances, transforms (moving, turning, flipping). |
| `remove-duplicates.js` | Removes lines drawn on top of each other. The laser would pass twice there, which is a fire risk. |
| `join-lines.js` | Joins lines whose ends meet into shapes, and finds gaps. |
| `paths.js` | Small tools for joined shapes: reversing, moving, area, "is this point inside". |
| `laser-ops.js` | How a line type is written in the code, such as `engrave:40+cut`. |

### write/: making the laser file

| File | What it does |
|---|---|
| `build-job.js` | Places each part on the bed (turned, at its spot) and collects everything to be lasered. |
| `cut-order.js` | Puts it in a safe order: engraving, then vector engraving, then cuts from the inside out. |
| `kerf.js` | Fit per material: moves cut lines half the kerf so pieces and holes come out the size they were drawn. |
| `nesting.js` | Finds parts placed inside other parts (a name on a tag), so they are cut first and don't count as overlapping. |
| `write-pdf.js` | Writes the PDF. |
| `write-svg.js` | Writes the SVG. |
| `test-card.js` | The laser test card in Advanced. |
| `stroke-font.js` | The simple letters used on the test card. |

### app/: the page

| File | What it does |
|---|---|
| `main.js` | **Start here.** Connects everything when the page opens. |
| `state.js` | Everything LaserBridge keeps track of: the parts on the bed, what is picked, the setup. |
| `constants.js` | Fixed values: version number, line type names, keyboard shortcuts. |
| `open-files.js` | Opening dropped files. |
| `parts.js` | Making a new part, copying one, finding room for it on the bed. |
| `pictures.js` | Pictures for raster engraving: turning them gray, brightness, contrast. |
| `text-parts.js` | Add text: making a text part and changing its words, font, and size. |
| `fonts.js` | The fonts Add text offers: five built in, plus common fonts found on the computer (real letter shapes in Chrome, a picture elsewhere). |
| `line-types.js` | Setting lines to Vector cut, Vector engrave, Raster engrave, or Skip. |
| `arrange.js` | Turning, mirroring, lining up, spacing out, grouping, nudging, removing, copying, and pasting parts. |
| `groups.js` | Groups: parts that stick together. Which parts go with which, and the box around them. |
| `move-shapes.js` | Moving one shape inside a part (in Advanced). |
| `selection.js` | Which lines or parts are picked. |
| `history.js` | Undo and redo, and what happens after every change. |
| `render.js` | Redraws the whole page after a change. |
| `side-panel.js` | The left side of the page. Each section has its own file: `selection-card.js`, `gaps.js`, `parts-list.js`, `download-checks.js`. |
| `preview.js` | The drawing of the bed on the right, with its ruler and gap markers. |
| `zoom.js` | Zooming in and out, Fit parts, and Whole bed. |
| `mouse.js` | Clicking and dragging in the preview. |
| `keyboard.js` | Keyboard shortcuts. |
| `controls.js` | Connects the other buttons and sliders to what they do. |
| `advanced.js` | The Advanced section: join distance, moving shapes. |
| `downloads.js` | The Download buttons and the test card buttons. |
| `settings.js` | The laser setup: loading, saving, and remembering it. |
| `setup-panel.js` | The Setup box in the top-right corner. |
| `page-helpers.js`, `text.js` | Small helpers: making page elements, formatting numbers. |

## Words used in the code

- **prim** (primitive): one piece of drawing exactly as it came from the file: a line, an arc, an
  ellipse, or a curve.
- **seg** (segment): the smallest drawable piece: a straight line or one Bézier curve.
- **path**: prims joined end to end into one shape. It is **closed** if it comes back to where it
  started (a circle, a rectangle) and **open** otherwise.
- **sub** (subpath): the drawing of one path as a starting point plus segs, ready to write to a PDF.
- **part**: everything that came from one file, worked out and ready to place.
- **entry**: a part on the bed, together with the choices made for it (where it is, how it is
  turned, which lines are cut). See `app/state.js`.
- **op** (operation): the line type, meaning what the laser does with a line: `cut` (Vector cut),
  `score` (Vector engrave), `engrave` (Raster engrave), `ignore` (Skip), or `pen-…` (one of the
  shop's own line types).
- **transform**: six numbers that move, turn, flip, or resize a drawing. See `shapes/geometry.js`.
- **render**: draw on the screen.
- **mm**: everything inside the code is in millimeters. The page shows inches.

## Making a change

1. The first time only: install Node.js (nodejs.org), open a terminal in the project folder, and
   run `npm install`.
2. Change a file in `src/`.
3. Run `npm run check`. It runs the tests (`npm test`), looks for common mistakes (`npm run
   lint`), and checks the formatting.
4. Run `npm run build`, then open `dist/laserbridge.html` in Chrome to try it.
5. `npm run format` tidies the spacing of every file if the check complains about formatting.
