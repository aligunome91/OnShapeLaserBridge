# LaserBridge: Onshape DXF to Universal Laser (UCP) Prep Tool

Working name: LaserBridge. Status: draft v0.6 (the built tool has moved ahead of parts of this document; where they differ, the sections marked "as built" describe the tool).

Changes in v0.5 (from inspecting real Onshape exports, section 10.2): Onshape writes no units into its DXFs, so the tool assumes the shop's default unit (inches) with a one-click switch instead of prompting on every file; face and sketch exports of the same part share one coordinate system, so multi-face merge aligns automatically and moves into M4; Onshape's layer names are clean, so import keeps a short list of geometry layers and drops the rest for every file, not just drawings; spline conversion is exact for everything Onshape produced.

Changes in v0.4 (from the teacher's answers): first laser is a 40 W Universal with a 24 × 12 in bed; the tool must also serve coworkers with other lasers that share the red, blue, black convention, so the laser setup is editable in the app and shareable as a file, with no rebuild needed; the single HTML file is the primary way to run, including on the laser computer itself; SVG export is promoted to a first-class output because printing from Inkscape is already proven on this laser; engrave is black only unless shades are switched on; labels reduced to a simple on/off option; a custom text tool is a non-goal; a sheet-wide check for stacked lines is added as a blocking check because double lines are a fire risk; list of Onshape test files to prepare added.

Changes in v0.3 (from adversarial review): open profiles can no longer pass the checklist silently; new "Hole edge" state so engraved letters do not lose their counters; joining never moves geometry; assignments are keyed to source entities so they survive reprocessing; junction, intersection, and post-merge duplicate rules added; step zero expanded (asymmetric shape, kerf-safe measurement, compound fill, cut order, curve quality, stroke widths) and must be rerun with LaserBridge's own PDF writer; platform check added; checklist split into blocking, warnings, and notices; M4 trimmed; open questions reorganised.

## 1. Purpose

Replace a four-application workflow (Onshape → VCarve → Inkscape → UCP) with one browser-based tool. A student drops in DXF files exported from Onshape, the tool joins the geometry into continuous paths, assigns laser operations by color, lets the student review and arrange parts on a sheet, and exports a print-ready vector PDF for the Universal Control Panel (UCP) printer driver.

Current workflow being replaced:

1. Export face as DXF from Onshape.
2. Import into VCarve, join vectors into continuous paths, export DXF.
3. Import into Inkscape, set stroke width, color, and fill.
4. Print to UCP, then set material size and type there.

Target workflow:

1. Export face as DXF from Onshape.
2. Open LaserBridge, drop in the DXF(s), review, arrange, export PDF.
3. Open the PDF on the laser computer, print to UCP at actual size, set material in UCP.

## 2. Users and context

- Primary users: students, with a wide range of CAD and computer experience.
- Administrator: one teacher who sets up the laser profile (bed size, color mapping, material sheet sizes) and maintains the tool. The aim is build it once and leave it alone: no dependencies that expire, no server, nothing that needs updating to keep working.
- Other teachers with different lasers (mostly Universal, possibly Epilog) will also use the tool. Their machines follow the same convention (red and blue hairlines for vector cut and vector engrave, black for raster) but have different bed sizes. Each sets up their own laser profile in the app (section 7.11).
- First machine: a 40 W Universal laser with a 24 × 12 in (609.6 × 304.8 mm) bed, driven through UCP on a Windows computer.
- Students have individual school computers, and managed Chromebooks as a second option. No install or admin rights.
- File movement today: students save Onshape DXF exports to a shared Google Drive folder, which appears as a normal folder on the laser computer.
- The laser computer has admin rights, UCP, Inkscape, and a PDF viewer.

Where the tool runs:

- The LaserBridge HTML file is kept on the laser computer and in the shared Drive folder. Students may prepare their job at the laser computer directly, or at their own computer by opening the same file, then save the export (and the project file, section 7.12) to the shared folder.
- The PDF viewer validated in step zero is set as the default app for `.pdf` files on the laser computer, so a double-click never opens the PDF in a browser viewer with unverified scaling.

## 3. Step zero: validate the PDF path and the platform

The whole design assumes UCP handles a vector PDF correctly and that students can actually run the tool. Verify both before building features.

Already known from the current Inkscape workflow on this laser: only 0.001 in strokes are treated as vectors; RGB values must be exact (red 255,0,0 and blue 0,0,255 for vectors, black for raster); curves come out smooth; printing at actual size gives true scale; and UCP places the job at the top-left by default (it can be moved in UCP afterwards). These facts were established printing from Inkscape, Illustrator, and AutoCAD. What is not yet known is whether a PDF printed from a PDF viewer behaves the same way, and how gray fills, compound fills, and cut order behave. That is what the pattern below tests. Because printing an SVG from Inkscape is already proven, SVG export is a first-class output (section 7.10) and the project is not blocked if the PDF path disappoints.

Step zero runs twice:

- **M0a, by hand:** make the test PDF in Inkscape. Quick check that the approach is viable at all.
- **M0b, from code:** the first code written for LaserBridge is its PDF writer, emitting this same pattern. Rerun the test with that file. An Inkscape (cairo) PDF passing says little about a PDF written by different code.

### 3.0 The test card, as built

The step zero pattern below was replaced by a compact 6 × 4 in **laser test card** (`src/core/stepzero.js`), made to be worth cutting once per laser or material and keeping. It lands 5 mm from the top-left of the bed and is written through the same PDF and SVG writers as a real job, in the active line colours. It answers the same questions as the original pattern, plus calibration:

- The author's AG mark, top-left. It is the maker's mark on every card and is not explained anywhere in the tool.
- Inch and millimetre rulers scored on one baseline (5 in / 125 mm): true scale, unaffected by kerf. Kept uncluttered: quarter inches and 5 mm marks along the whole length, with sixteenths and single millimetres only inside the first inch and first 10 mm.
- A 1 in square that is cut out: 1.000 minus its measured size is the kerf.
- Fit test: a 0.250 in key and six slots in the card's edge, each 0.004 in narrower than the last (0 to 20 thousandths). The snug slot gives the press-fit allowance for that material.
- Grey steps 10 to 100% black and a smooth 256-level ramp (a one-pixel-tall picture): how the laser renders shades, which also calibrates the Darkness slider.
- Fine bars 1.0, 0.5, 0.25, 0.1 mm: smallest engraved detail.
- Lines at width 0, 0.001 in, 0.0035 in: which widths the driver treats as vectors.
- Nested squares A (inner first in the file) and B (outer first): whether file order is kept.
- Engraved circle with a scored outline, a ring whose centre must stay clear, a scored circle, and a dense wave.
- All labels are scored with a built-in single-stroke font (`src/core/strokefont.js`), so nothing is written as PDF text. The app shows a short "what to look for" guide next to the download buttons.

### 3.1 Test pattern (original design, superseded by 3.0)

Page set to the laser bed size, containing:

- A 100 mm × 100 mm square, red (255,0,0) stroke, 0.001 in width, no fill.
- Two parallel blue (0,0,255) score lines exactly 100 mm apart. This is the dimension check, measured centre to centre, so kerf does not affect it.
- An asymmetric mark near the top-left corner: the author's AG monogram, about 30 mm tall, drawn as single blue score strokes (traced from `Watermark-lettermarked-AG.png`). It doubles as a maker's mark. Every other shape here is symmetric and cannot reveal a mirrored or rotated output.
- A small cross at a known position (25 mm, 25 mm from the top-left of the page).
- A 20 mm circle, black (0,0,0) fill, no stroke.
- A 20 mm circle filled with 50% gray, no stroke.
- A 20 mm circle filled black with no stroke, plus a separate identical circle on top with a blue hairline stroke and no fill (the "outlined engrave" case).
- A filled ring written as one compound path with even-odd fill (20 mm outer circle, 10 mm inner circle). Section 7.3 depends on this working.
- Two pairs of nested red squares (30 mm inside 60 mm). In the first pair the inner square is written first in the file; in the second pair the outer square is written first. Watching which cuts first in each pair shows whether UCP follows file order or applies its own sorting.
- A 60 mm circle and an arc of 200 mm radius, blue score, written as Bézier curves. Check for visible faceting.
- A wavy blue polyline of about 2,000 segments of 0.05 mm each. Check the laser moves smoothly rather than stuttering.
- Three short blue lines with stroke widths 0, 0.072 pt (0.001 in), and 0.25 pt. Record which ones UCP treats as vectors.

### 3.2 Pass criteria

Print to UCP from Adobe Acrobat (confirm Acrobat or Acrobat Reader, and the version) with scaling set to "Actual size".

- Red and blue lines appear in UCP as vectors, not raster.
- Fills appear as raster, and the gray fill is visibly lighter than the black fill.
- The centre of the ring is not engraved.
- The outlined circle rasters first, then the blue outline runs as a vector.
- The two score lines measure 100.0 mm apart. (The cut square will measure slightly under 100 mm because of kerf. Record the difference; it is not a failure.)
- The AG mark reads correctly (A on the left, the G's bar on the right, apex up), not mirrored or rotated, and sits at the top-left.
- The cross lands 25 mm from the top and left of the bed.
- Curves are smooth and the dense polyline runs without stutter.

### 3.3 Record

- PDF viewer, edition, version, and every print dialog setting used, including any color management setting.
- Which stroke widths were treated as vectors.
- Whether UCP followed file order for the nested squares, and which UCP vector sorting or enhancement settings were on.
- How UCP renders gray: as a halftone dot pattern using the black settings, or as reduced power. This decides how shades are presented to students (section 7.3).
- Whether RGB values arrive in UCP exactly as written.

If the PDF test fails, the export format changes (fallback: SVG opened in Inkscape) but the rest of the spec stands.

### 3.4 Platform check

Open a trivial self-contained HTML file from the shared Drive folder (file:// protocol) on:

- The laser computer. This must work; it is the baseline way to run.
- A student school computer.
- A managed student Chromebook (nice to have; school policy can block local HTML files).

In each case confirm it loads, accepts a dropped file, and can download a file. Hosting at a URL is deferred: the school network blocks many hosts, so it would need testing and possibly a custom domain, and the local file makes it unnecessary for v1.

## 4. Non-goals for v1

- Kerf compensation. Students model their own offsets.
- Automatic nesting.
- Direct Onshape API integration.
- Printing directly to the UCP driver from the tool.
- Laser power, speed, or material settings. These stay in UCP.
- Photo preparation beyond the basics (dithering, cropping, tracing a picture into lines). Pictures can be placed and engraved, see section 7.1; how grey becomes dots or power is left to the laser software.
- User accounts, cloud storage, or any server component.
- A text tool for adding custom text. The only text the tool produces is the optional part-name label (section 7.7).
- Engraved (filled outline font) labels and automatic label placement.
- Exact-shape testing of whether two parts overlap or sit too close (v1 compares their bounding boxes). This is separate from stacked-line detection, which is in v1 and is exact (sections 7.2 and 7.9).
- Detection of thin walls between neighbouring cuts.

## 5. Platform and architecture

- Static, client-side single-page web app. No backend. No network requests after load.
- All file processing happens in the browser. Student files never leave the computer.
- Primary way to run: a single self-contained HTML file that works when opened from a local or shared folder (file:// protocol), with all scripts, fonts, and default config inlined. This one file is what gets handed to coworkers.
- The same build can also be hosted at a URL later. Nothing in the design may depend on being hosted.
- Target browsers: current Chrome and Edge, including ChromeOS. Firefox and Safari are nice to have.
- Suggested stack (implementer may substitute): TypeScript, Vite with a single-file build plugin, a small purpose-built PDF writer or pdf-lib's low-level operators (exact color, width, and fill-rule operators are required; high-level drawing APIs tend to hide them), SVG or Canvas for the preview.
- DXF parsing: expect to fork a parser or write one. Common JavaScript DXF libraries flatten curves to polylines or have incomplete SPLINE, ELLIPSE, and INSERT support, which conflicts with section 7.2. Budget for this.
- Because of file://, any background worker must be created from an inlined Blob, not a separate file.
- The geometry core (section 7.2) is a pure module with no DOM dependencies, developed test-first.
- All dependencies bundled. No CDN loads at runtime.

## 6. User flow

A single screen with four stages shown as a progress bar: Import, Review, Layout, Export.

1. **Import:** drag and drop one or more DXF files, or use a file picker. Check the measured size shown for each part.
2. **Review:** see each part with joined paths and auto-assigned operations. Fix gaps. Click paths to change operations.
3. **Layout:** choose a material sheet, drag and rotate parts, set quantities, toggle labels.
4. **Export:** the pre-export checklist runs. If it passes, download the PDF and see the print instructions.

Students can move back and forth between stages without losing work.

## 7. Functional requirements

### 7.1 Import

- Accept `.dxf` files (ASCII DXF; binary DXF is out of scope). Multiple files at once.
- Each file becomes one part, named from the filename.
- Supported entities: LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE (including bulges), POLYLINE, SPLINE. INSERT blocks are exploded with their full transform, including nesting, mirroring (which reverses arc direction), and non-uniform scale (which turns arcs into ellipses).
- Entity extrusion direction is honoured. An entity with extrusion (0,0,-1) has mirrored coordinates; ignoring this is a classic source of mirrored arcs.
- Ignored entities: TEXT, MTEXT, DIMENSION, HATCH, LEADER, POINT, and anything else. Show a notice listing what was ignored and how many.
- Units: Onshape does not write `$INSUNITS` (or, for part exports, `$MEASUREMENT`) into its DXFs, so the file itself cannot be trusted to say what unit it is in. The tool decides in this order: `$INSUNITS` if present (files from other software); otherwise the hint Onshape does leave, `$DIMSTYLE` of `ISO-25` for mm exports and `STANDARD` for inch exports; otherwise the default import unit from the laser setup (inches for this shop). There is no prompt. Instead every imported part shows a line such as "Read as inches: 3.94 × 2.36 in (100 × 60 mm). Wrong? Switch to mm", with a one-click switch per file. The `$DIMSTYLE` hint is an observation from sample files, not a documented guarantee, which is why the size is always shown and the switch is always there.
- The join tolerance and every other tolerance apply after conversion to millimeters. Internally, all geometry is stored in millimeters.
- Bounding boxes are computed from geometry. Onshape's `$EXTMIN` and `$EXTMAX` header values are placeholders.
- Layers: Onshape puts real geometry on `VISIBLE` (face and drawing exports) or `MODELSKETCH_VISIBLE` (sketch exports) and everything else on descriptive layers (`BORDER_FRAME`, `TITLE_BLOCK`, `CENTERMARKS`, `MODELSKETCH_CONSTRUCTION`, `HIDDEN`, and so on). For every import, geometry layers are on and all other layers are off by default. The layer list is only shown when a file has entities on a layer that was turned off, or on a layer the tool does not recognise (unrecognised layers default to on, so files from other CAD software still work).
- A face exported from the underside of a part comes out mirrored, because Onshape draws it as seen from that side. This is harmless for cutting. A "Mirror part" button in Layout covers the case where it matters (engraving on a chosen side).
- Every source entity gets a stable ID (file plus DXF handle, or file plus index when there is no handle). See section 7.2.1.

Other drawings and pictures (added after v1 proved out; DXF from Onshape remains the main path):

- **SVG** and **PDF** drawings can be dropped in alongside DXFs. They arrive at their own true size, so there is no unit switch. Supported: paths (all commands, including arcs), rectangles, circles, ellipses, lines, polylines, polygons, groups, transforms, `<use>`, and colours set by attributes, inline styles, or Illustrator-style class rules. PDF support reads the drawn paths of ordinary single-page artwork (compressed or not); text, placed objects, and clipping are skipped and reported. After import the geometry goes through exactly the same duplicate removal, joining, and nesting as a DXF.
- Colours in those files are read with the shop convention: red stroke = Cut, blue stroke = Score, dark fill = Engrave, fill plus red or blue stroke = Engrave with that edge, and the inside loops of a filled shape are left clear. A white backdrop is ignored. Anything else starts from the usual automatic choice. Every choice can still be changed by hand.
- A file written by LaserBridge reads back into LaserBridge with the same choices (tested for both SVG and PDF).
- **Pictures** (PNG, JPEG, GIF, WebP, BMP) can be placed for raster engraving. A picture is converted to 8-bit grey (see-through areas become white, so they are not engraved), limited to 3000 pixels on its long side, and starts 4 in wide. With the picture selected: width in inches (height follows), brightness, contrast, invert, and number of shades (smooth, or 2 to 8 levels; 2 is pure black and white). Pictures move, turn to any angle, copy, paste, and undo like parts. They are written first in the file, with the other raster work. In the PDF a picture is one DeviceGray image object (compressed); in the SVG it is an embedded PNG.
- No libraries were added for any of this; the whole tool is still one file under 100 KB.

Secondary input, drawing exports:

- A DXF exported from an Onshape drawing may be imported. The layer rule above removes the border, title block, centre marks, and annotations without the student doing anything.
- Show a prominent notice: "Drawing imports must be at 1:1 scale. Check the measured size below." along with the bounding box dimensions.
- If a drawing contains several disconnected parts, split them into separate parts by outer contour.

### 7.2 Geometry processing

Runs automatically on import, in this order. The result must be deterministic and must not depend on the order of entities in the file.

1. **Duplicate removal:** remove entities that are identical or fully overlapping within tolerance, including reversed duplicates, a line fully contained in another collinear line, and an arc lying on another arc or circle of the same centre and radius. Partially overlapping collinear lines are merged into one line. Report the count removed. This matters for safety, not just tidiness: two lines stacked on each other make the laser pass twice over the same spot, which can start a fire. A second, sheet-wide check for stacked lines runs at export (section 7.9). This step runs again whenever geometry is added to a part (section 7.5). When duplicates carry different operations, a manual assignment beats an automatic one; otherwise the geometry already in the part wins.
2. **Joining:** group endpoints that lie within the join tolerance into clusters (union-find, so grouping is transitive and order independent). Default tolerance 0.01 mm, adjustable by the student from 0.001 mm to 0.1 mm with a slider, reprocessing live. Automatic joining is kept this small on purpose; anything wider is the student's decision through gap flagging.
   - Joining never moves geometry. Ends within 0.01 mm of each other are treated as the same point. Ends further apart than that but within tolerance are connected by a short straight bridge segment. This keeps arcs as true arcs and keeps the accuracy guarantee true at any slider setting.
   - The two ends of one entity are never placed in the same cluster unless the entity is a genuine closed curve. An entity shorter than the tolerance is kept, not collapsed.
   - **Junctions:** where three or more ends meet, first set aside dangling branches (chains whose other end is free, such as a score line touching an outline). If exactly two ends remain, join them. Otherwise the paths end at the junction, a junction marker is shown, and the checklist raises a warning.
3. **Closure detection:** a path is closed if its ends meet within tolerance. Circles, full ellipses, closed polylines, and closed or periodic splines are closed by definition.
4. **Gap detection:** for each free end of an open path, find the nearest other free end within 0.5 mm. The path's own far end counts as a candidate only if the path is at least five times longer than the gap, so a nearly closed loop is caught but a short score tick is not flagged against itself. Each gap gets a visible marker with its distance and two actions: "Close this gap" (bridge with a straight segment) and "This is meant to be open". An unresolved gap marker blocks export. Open paths with no free end nearby are treated as intentional open paths, subject to the outline check in section 7.4. A free end that touches the middle of another path is shown with a "touches" marker for information only.
5. **Intersection check:** closed paths that cross themselves or cross another closed path are flagged. Fill operations are not allowed on them and the checklist raises a warning. Containment and even-odd fill are only defined for paths that do not cross.
6. **Containment tree:** for closed paths, compute which paths lie inside which. Each closed path gets a nesting depth (0 = outermost).

Curve handling:

- Arcs, circles, and ellipses are preserved as true curves and written to the PDF as Bézier curves with error under 0.005 mm.
- Splines: non-rational splines of degree 3 or lower are converted exactly to Bézier curves. Every spline in the sample Onshape exports is of this kind (degree 2 for text outlines, degree 3 for sketch splines). Rational splines and higher degrees are approximated by Bézier curves or polylines with a maximum deviation of 0.01 mm.
- Geometry is never simplified in a way that changes dimensions by more than 0.01 mm.

#### 7.2.1 Stable identity

Paths are derived data and are rebuilt whenever the tolerance changes or geometry is added. Student work must survive that.

- Operation assignments, shades, and outline flags are stored per source entity, not per path. A path's operation is derived from its entities. If reprocessing produces a path whose entities disagree, the path takes the operation covering the greater length and is flagged for review.
- Gap fixes and "meant to be open" dismissals are stored as pairs of entity-end IDs.
- A tolerance change is an undoable action like any other edit.

### 7.3 Operations and color mapping

Operations are defined in the laser setup (section 7.11). Defaults:

| Operation | Output style | RGB | Notes |
|---|---|---|---|
| Cut | Stroke, hairline, no fill | 255,0,0 | Vector cut |
| Score | Stroke, hairline, no fill | 0,0,255 | Vector engrave line |
| Engrave | Fill, no stroke | Black 0,0,0 | Raster. Black only by default. Optional gray shades, see rules below |
| Engrave + outline | Fill plus a separate Score path | Fill as above, outline 0,0,255 | Raster fill, then a blue vector pass around its edge to sharpen it |
| Engrave + cut edge | Fill plus a separate Cut path | Fill as above, edge 255,0,0 | Raster fill, then the shape is cut out along its edge. Inside edges are never cut automatically |
| Hole edge | Not exported as its own object | n/a | The edge of an unengraved area inside an engraved shape, such as the inside of an "O". Shown as a thin dashed line in preview |
| Ignore | Not exported | n/a | Shown dimmed in preview |

Rules:

- Hairline width defaults to 0.001 in (0.0254 mm) and is configurable. Step zero may show that width 0 is the better choice.
- Colors are written as exact DeviceRGB values with no color management or ICC profile.
- The shop convention is fixed: red cuts, blue vector engraves, black rasters. No other colors are written to the PDF.
- Shades (off by default): the shop currently engraves in black only. A shade is a gray fill instead of a black one, which the laser may engrave lighter, letting one job contain light and dark engraved areas. It is switched on in the laser setup only if step zero shows gray gives a useful, repeatable result on that machine. When on, students pick from a few named presets (for example Light 30%, Medium 60%, Dark 100%), written as equal R=G=B values; a free slider from 10% to 100% is a further option the teacher can enable. If UCP turns out to render gray as a halftone dot pattern rather than reduced power, the result depends on UCP's image settings and the teacher calibrates the presets against a material sample.
- Fill objects never have a stroke. This is enforced by construction, not left to the student.
- Fill operations are valid only on closed paths that do not cross themselves or other closed paths.
- Fill region: a filled path's area minus its direct child paths (even-odd behavior), so the inside of an "O" is not engraved. A child set to Ignore is the exception: it does not subtract, which is how a student says "fill straight over this".
- Children of an engraved path: when a path is set to Engrave, its direct children that still have their automatic assignment switch to Hole edge, so engraving a letter does not also cut its counter out. Children the student assigned by hand are left alone. The student may then set a child to Cut (a real hole inside an engraved area), Engrave (its own shade), or Ignore (fill over it). If the parent later leaves Engrave, Hole edge children return to their automatic assignment.
- Engrave + outline is written as two objects: the fill with no stroke, and a blue hairline stroke with no fill that traces the same path and its Hole edge children. Children with their own stroke operation are not duplicated, so the same geometry is never written in both red and blue. The outline is a checkbox on any Engrave selection, default off, with a teacher-configurable default.
- The teacher can hide options students should not use (for example the shade slider, leaving presets only).

### 7.4 Auto-assignment

Applied on import, always overridable:

- Closed paths at any nesting depth: Cut. (Outer profile and through-holes.)
- Open paths: Score.
- Nothing is auto-assigned to a fill. Because a pocket outline is indistinguishable from a through-hole in a face export, the student decides which inner loops are engraved.

Outline check: a part whose outermost geometry is not a closed Cut path will not be cut free of the sheet. This raises a checklist warning: "Nothing cuts this part out. Its outline is open or is not set to Cut." It catches the case where a broken outline, with a gap too large to be flagged, silently became a Score line.

Show a one-line hint in the Review stage: "Inner shapes are set to Cut by default. Click any shape that should be engraved instead."

### 7.5 Preview and editing

- Pan (drag or two-finger) and zoom (wheel or pinch), with a "fit to view" button.
- Paths drawn in their operation color at a screen-visible width (not true hairline). Fills drawn as filled. Every line is drawn solid in its own colour, the way the laser treats it (an earlier dashed style for vector engrave lines was removed).
- Click selects a line; clicking inside a part (not on a line) selects the part. Shift-click adds or removes. Dragging on empty space draws a selection box: a box around whole parts selects those parts, otherwise it selects the lines fully inside it. Shift + drag that starts on top of a part also draws a selection box and always selects lines (never whole parts), adding to the current selection; this is how several lines inside one part are picked. There is no separate selection tool or mode. Looking around is right-drag, middle-drag, or Space + drag; the wheel zooms.
- With parts selected: drag moves them together, arrow keys nudge (Shift for 10 mm), Ctrl+C and Ctrl+V copy and paste (no buttons and no separate duplicate command; copies keep their line choices and go to the next free spot, never on top of the original), Ctrl+A selects every part. The operation buttons then apply to every line of the selected parts.
- The parts list is collapsible, one compact row per part, with details (units, notes, layers) behind a "more" link.
- With paths selected, change operation from a panel or by keyboard: C cut, S score, E engrave, O toggle outline on an engrave, H hole edge, X ignore. If shades are switched on in the laser setup, the shade presets appear when an engrave is selected.
- A parts list sidebar shows each part, its dimensions, and counts per operation.
- Do not rely on color alone: the selection panel names the operation in text, and the legend is always visible.
- Undo and redo (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, and toolbar buttons) for every change: line choices, moving, turning, pasting, removing, gaps, units, layers, and the join slider (one step per slider drag). Up to 100 steps.
- Moving shapes inside a part is possible but deliberately hard to do by accident: it only works while the "Move shapes inside a part" checkbox in the side panel is ticked (there is no keyboard shortcut to turn it on, and the preview gets an orange frame while it is on). While on, dragging a line moves that shape within its part, arrow keys nudge it, a "Move by" box takes exact distances, and "Put shapes back" restores the original positions. Moves are stored per source entity like line choices, the rest of the part stays put on the bed, and stacked lines created by a move are removed by the normal duplicate step.
- Instructions are kept out of the way: shortcuts live in a "Mouse and keys" drop-down, the join slider is a single row with its explanation as a tooltip, and the download buttons are just "PDF" and "SVG" (the SVG works in Inkscape, Illustrator, or CorelDRAW).

Multi-face parts (features at different depths). A top-face export does not include features below it, such as a hole in a pocket floor. Two ways to get them, both confirmed with sample files:

- In Onshape: project every needed edge into one sketch and export the sketch. Nothing special is needed in the tool.
- In the tool: "Add another face to this part" imports a second DXF into an existing part. Onshape exports parallel faces of one part in the same coordinate system (the pocket floor export lands exactly inside the pocket of the top face export), so the added geometry is placed at its own coordinates with no alignment step. The student confirms the preview, or drags the group if it is wrong (no snapping in v1; exports from the underside are mirrored and will not line up until mirrored).
- On merge, duplicate removal runs again (the edge of a pocket floor is the same loop as the pocket outline on the top face, so duplicates are expected), then joining and the containment tree are rebuilt.

### 7.6 Sheet layout

- The page equals the bed size of the active laser profile (first machine: 24 × 12 in). The exported page is exactly this size so positions map 1:1 into UCP.
- The student picks a material sheet size from presets (defaults: 12 × 18 in and 12 × 24 in) or enters a custom size, which is expected to be common. Either orientation of the entered numbers is accepted and fitted to the bed. The sheet is drawn anchored at the bed's top-left origin. Area outside the sheet but inside the bed is shaded as unusable.
- Configurable edge margin (default 3 mm) and minimum part spacing (default 2 mm).
- Parts can be dragged, turned in 90° steps or to any angle (slider and typed value, turning about the part's centre), duplicated by quantity, and deleted.
- Optional snap to grid and snap to keep minimum spacing from neighbors.
- "Arrange in rows" button: a simple left-to-right, top-to-bottom placement by bounding box. This is a convenience, not true nesting.
- Live warnings: part off-sheet, part inside margin, parts overlapping or closer than minimum spacing (bounding-box test in v1).
- Display toggle between mm and inches.

### 7.7 Part labels

Low priority. One checkbox, automatic result.

- A checkbox "Engrave part names" (default off), applied per project.
- Label text is the filename without extension, editable in the parts list.
- Labels are Score only in v1, drawn with a bundled single-stroke font (for example a Hershey font) so text is lines. Text is never written as PDF text objects, so no fonts are needed on the laser computer.
- Placed automatically at the centre of the part's bounding box, 4 mm tall, shrunk to fit if the part is small. The student can drag it if it lands on a hole. No rotate or resize controls in v1.
- Warn if a label crosses a cut path or extends outside its part.

### 7.8 Cut order

Objects are written to the PDF in this order: raster fills, score lines (including engrave outlines), inner cuts (deepest nesting first), outer cuts last. Within each group, order by nearest-neighbor travel from the top-left.

All cuts share one color, so inner-before-outer depends entirely on file order surviving the PDF viewer, the print path, and UCP. Step zero (nested squares) establishes whether it does. The recommended UCP sorting settings are recorded there and repeated in the print instruction card.

### 7.9 Pre-export checklist

Runs when the student enters the Export stage. Shown as a list with a "show me" link that zooms to each problem. Three levels. Tick-to-proceed is kept for conditions that are rare and serious, because a box that must be ticked on every job stops being read.

Blocking (export disabled until resolved):

- Any path assigned Cut or a fill operation that is not closed.
- Any unresolved gap marker (neither closed nor marked "meant to be open").
- Stacked lines anywhere on the sheet: any two exported vector segments that lie on top of each other within tolerance, including between different parts, between copies of a part, and between a label and a path. Two parts placed so their edges coincide trigger this. Double passes are a fire risk, so this blocks rather than warns. The fix offered is "remove the extra line" (keep one, Cut beats Score) or move the part.
- Any fill on a path that crosses itself or another closed path.
- Any part or label outside the material sheet. (As built: a part hanging off the laser bed is a tick-to-proceed acknowledgement, "I know: anything past the edge of the bed will not be lasered", like the overlap acknowledgement, and it resets whenever anything changes.)
- Nothing to export.
- Any fill object with a stroke, or any stroke wider than hairline (should be impossible; verify anyway).

Warnings (student must tick "I checked this" to proceed):

- A part that nothing cuts out (section 7.4).
- Parts overlapping or closer than minimum spacing.
- Closed paths that cross each other.
- Unresolved junctions, and paths flagged for review after reprocessing (section 7.2.1).
- Imported from a drawing: reminder to confirm 1:1 scale, with measured dimensions shown.
- A part larger than the bed, or smaller than 5 mm, in either dimension (likely read in the wrong unit; the warning offers the unit switch).

Notices (shown, no tick required):

- Entities ignored during import.
- Parts inside the edge margin.
- Closed paths smaller than 1 mm in both dimensions (may burn away or fall through the bed).

### 7.10 Export

- Two outputs with identical geometry, order, and styling. The laser profile sets which one the Export button offers first.
  - PDF, printed from the PDF viewer. Preferred if step zero passes, because there is nothing to adjust between opening and printing.
  - SVG, opened in Inkscape and printed from there. This path is already proven on the first laser. The SVG declares its size in mm with a matching viewBox so Inkscape opens it at true scale regardless of Inkscape version, uses a 0.001 in stroke, and needs no edits before printing.
- PDF details:
  - Page size exactly equals the configured bed size.
  - 1:1 scale, origin top-left to match UCP. DXF and PDF are Y-up while the screen and UCP are Y-down; the conversion happens in exactly one function at export and is covered by an asymmetric-shape test.
  - Vector paths only, plus one grey image object per placed picture. No transparency, clipping masks, text objects, or embedded fonts.
  - DeviceRGB colors exactly as configured. Stroke width exactly as configured.
  - The PDF Info dictionary records the tool version, laser profile name and version, and bed size.
- Filename: `<project name>_<material>_<date>.pdf`. The project name is an editable field that defaults to the first imported filename.
- After download, show a print instruction card: open on the laser computer, print to the UCP printer, scaling "Actual size" (never "Fit"), auto-rotate and center off, then set the material in UCP. The card also shows the laser profile name and the bed size the file was made for, so a wrong setup is noticed at the laser. The exact wording comes from the laser setup so each teacher can match local software.
- The print instruction card has a version for each output (PDF viewer steps, Inkscape steps).

### 7.11 Laser setup (teacher presets)

As built: a **Setup** button in the header (always visible, showing the bed size) opens one small panel with everything that differs between shops:

- Bed size (width, height, presets). Default 24 × 12 in.
- Names, as built: the three operations are called **Vector cut**, **Vector engrave**, and **Raster engrave** everywhere in the tool (this document's older sections say Cut, Score, and Engrave for the same things). Shortcuts, as built: **X C V B**, four neighbouring keys on the bottom row under the left hand, in that order: skip, vector cut, vector engrave, raster engrave (B for black). They act on selected lines only, so they never collide with Ctrl+C and Ctrl+V, which copy and paste selected parts. R turns a part. S and E are free again for a shop's own line types.
- Line colours for Vector cut and Vector engrave are exact RGB values, set with a colour swatch (the browser's picker, with sliders) or by typing the numbers (`255, 0, 0`, `255 0 0`, or `#ff0000`). There are no named presets. Defaults: 255,0,0 and 0,0,255. The preview, the buttons, the exported files, and the test card all follow.
- **More line types.** A shop whose laser software is set up with extra pen colours can add up to six of its own line types, each with a name (for example "Deep engrave"), its own exact RGB colour (same swatch and number box), and a "cuts through" tick. Each appears as its own button next to Cut and Score, is drawn in its colour in the preview, and is written in that exact colour; what power and speed the colour means is set in the laser software, as always. Order in the file: line types that do not cut through go with the score lines, ones that do go with the cuts (inside shapes first). One colour has one meaning: a colour already used by another line type is refused with a note. A line type keeps its identity when its colour or name changes, so lines already using it follow; removing it returns them to the automatic choice (undoable). If a file of choices meets a copy of the tool without that line type, those lines fall back to an ordinary score line. Each line type may have a keyboard shortcut, chosen from a list that only offers keys not used for anything else (C, S, E, X, R and keys taken by other line types never appear), so a clash is impossible. Extra line types are part of the settings, so they travel in the settings file and in a saved copy of the tool.
- The unit assumed for DXF files that do not say (inches by default).
- Engraving stays greyscale: each engraved shape has a Darkness slider (10 to 100% black, written as equal R = G = B). Grey fills in imported SVG and PDF files keep their darkness.
- Three ways to keep a setup, in increasing reach: it is remembered on that computer automatically; **Save settings file** writes a small JSON file that loads with the Load button or by dropping it on the page; **Save my own copy** downloads a copy of LaserBridge itself with the settings built in as its defaults (`laserbridge-16x12.html`), which is what gets handed to a coworker or put on a laser computer. A built-in copy ignores settings remembered from a different copy, so handing out a new copy really does change the defaults.

The original design, kept for reference:

The tool ships with a built-in default laser profile (the first machine: Universal 40 W, 24 × 12 in bed, red cut, blue score, black engrave, 0.001 in hairline). Nobody needs to run a build command to use it on a different laser.

- A teacher-only "Laser setup" page (reached by a key combination or URL parameter, not shown to students) edits the profile.
- The edited profile is remembered in browser storage on that computer. On the laser computer this makes the setup stick for every student who uses it.
- "Export setup" downloads the profile as a small JSON file and "Import setup" loads one. A coworker receives the HTML file, opens Laser setup once, and enters their bed size, or imports a setup file someone else made. To use the tool on student computers with a non-default laser, keep the setup file next to the HTML file in the shared folder; the tool asks for it on first run on each computer.
- Bed size is the one setting that is not hidden: the header shows "Bed: 24 × 12 in" as a button. Clicking it opens width and height boxes (inches) and common presets (24 × 12, 16 × 12, 18 × 12, 24 × 18, 32 × 18). The default is 24 × 12. The choice is remembered on that computer, the preview and every exported page follow it immediately, and any part left hanging off the new bed blocks the download until it is moved. Because it is always visible, a student on a computer with the wrong bed sees it before exporting.

Contents:

- Profile name and version.
- Preferred output (PDF or SVG).
- Whether shades are offered, and as presets only or presets plus slider.
- Bed width and height.
- Material sheet presets (name, width, height), for example "Plywood 3 mm, 12 × 12 in".
- Operation table: name, type (stroke or fill), RGB, visible to students.
- Hairline width.
- Default join tolerance, margin, and spacing.
- Default import unit (inches for the first shop) and default display unit.
- Print instruction text, including the recommended UCP sorting settings.

Students cannot change the color mapping or hairline width.

### 7.12 Project save and load

- "Save project" downloads a `.laserbridge.json` file containing the project name, the original DXF contents, per-entity assignments, join tolerance, gap fixes, labels, layout, the processed geometry, and the tool version that wrote it.
- "Open project" restores from the stored processed geometry, so a later change to the joining algorithm cannot silently alter an old project. Geometry is only reprocessed when the student changes the tolerance or adds geometry.
- No server or browser storage is required; browser storage may be used only for crash recovery of the current session, and recovery is offered, never applied silently, since school computers are shared.
- Stretch goal: "Replace DXF" on a part re-imports a revised file and reapplies operation assignments by matching entities on relative position and length. Unmatched entities fall back to auto-assignment and are flagged for review.

## 8. Interface requirements

- Designed for first-time users. Plain language, no CAD or CAM jargon where avoidable ("Cut", "Score", "Engrave", not "vector" or "raster").
- Large drop zone on first load, with a short three-step explanation.
- Every warning says what is wrong, where, and how to fix it.
- Works on a 1366 × 768 Chromebook screen. Touchpad friendly.
- Keyboard accessible. Operation is never indicated by color alone.
- No login, no ads, no tracking, no analytics.

## 9. Non-functional requirements

- A DXF with 5,000 entities imports and joins in under 2 seconds on a typical Chromebook. Pan and zoom stay smooth.
- Dimensional accuracy: geometry in the exported PDF matches source geometry within 0.01 mm. (This is a property of the file. The printed result is further limited by the driver resolution and by kerf.)
- Works fully offline once loaded, and from a local file.
- Single-file build under 5 MB.
- Open-source license for the tool and all bundled fonts and libraries.

## 10. Acceptance tests

Provide a `test-files/` folder with real Onshape exports:

1. Simple rectangle with two holes. Expect 3 closed paths, all Cut, no warnings.
2. Part with arcs and a spline edge. Expect closed paths and curve deviation under 0.01 mm.
3. Part with a pocket. Student reassigns the pocket loop to Engrave. Expect fill with no stroke in the PDF. With the outline box ticked, expect an additional separate blue hairline path on the same geometry.
4. File with a deliberate 0.2 mm gap (flagging limit is 0.5 mm). Expect a gap marker, export blocked by the unresolved marker, and a working "Close this gap".
5. File with duplicated lines. Expect duplicates removed and reported.
6. Units. `plate-inch.dxf` and `plate-mm.dxf` with the default import unit set to inches: expect both to measure 100 × 60 mm with no prompt (the second through the `$DIMSTYLE` hint). With the hint removed by hand from `plate-mm.dxf`: expect it read as inches, the "smaller or larger than expected" sizes visible, and the one-click switch to correct it.
7. `Drawing.dxf`. Expect only the 7 entities on `VISIBLE` kept, measuring 80 × 50 mm, and a scale reminder.
8. Letter shapes such as "O" and "B" set to Engrave. Expect black fill (and, with shades switched on and 50% chosen, equal R=G=B gray values), counters left unfilled, counters switched to Hole edge automatically, and no red path anywhere in the PDF.
9. `pocket-top.dxf` plus `pocket-floor.dxf` added as another face. Expect the hole to land centred in the pocket with no manual alignment, and the shared pocket loop to appear once. Expect the same final geometry as `pocket-sketch.dxf`.
10. Layout with a part dragged off-sheet. Expect blocked export.
11. An asymmetric part (an "F" or similar). Expect the PDF to read correctly, not mirrored, with the top of the part toward the top of the page. Include a variant containing arcs with extrusion direction (0,0,-1).
12. An outline with a 1 mm gap (too large to be flagged as a gap). Expect the "nothing cuts this part out" warning.
13. Assign operations, then move the tolerance slider and move it back. Expect every assignment and gap fix intact, and a single undo step per change.
14. A score line whose end touches the corner of a rectangle. Expect the rectangle closed and Cut, the line open and Score, and no junction warning.
15. An entity shorter than the join tolerance between two longer ones. Expect it kept, not collapsed.

16. Two copies of a rectangle placed so one edge coincides. Expect export blocked for stacked lines, and "remove the extra line" to leave a single shared cut.
17. Change the bed size in Laser setup, export the setup, clear browser storage, import it. Expect the page size of the next export to match.

### 10.1 Onshape files to prepare

Export with Onshape's default DXF options unless stated, and note what the options were (version, units, any spline or polyline setting). All parts 3 mm thick.

| File | What to model | What to export |
|---|---|---|
| `plate-mm.dxf` | 100 × 60 mm rectangle with two 10 mm through holes | Top face, units mm |
| `plate-inch.dxf` | The same part | Top face, units inch |
| `curvy.dxf` | About 100 mm across. Filleted corners, one edge drawn with a sketch spline, one elliptical through hole | Top face, mm |
| `pocket-top.dxf` | 80 × 80 mm plate, a 40 × 20 mm pocket 1.5 mm deep, a 6 mm through hole inside the pocket floor, and an 8 mm through hole outside the pocket | Top face, mm |
| `pocket-floor.dxf` | The same part | The pocket floor face, mm |
| `pocket-sketch.dxf` | The same part. New sketch on the top face, Use (project) every edge including the hole in the pocket floor, and add one construction line | The sketch, mm |
| `letters.dxf` | 120 × 50 mm plate with the text "FOB" about 30 mm tall, extrude-cut 1 mm deep | Top face, mm |
| `asym-top.dxf` and `asym-bottom.dxf` | An "L" shaped part, about 80 × 50 mm, with one 6 mm hole near the end of the long leg | Top face and bottom face, mm |
| `Drawing.dxf` | Onshape drawing of the plate: top view at 1:1, two dimensions, default border and title block | The drawing, as DXF |
| `grid.dxf` | 150 × 100 mm plate with a living-hinge or grid pattern of at least 500 small slots or holes | Top face, mm |
| `box-side.dxf` | One side of a finger-jointed box, any real student project is ideal | Top face, mm |

Files with deliberate faults (a gap, duplicated lines, a mirrored-extrusion arc) are made by hand-editing copies of these, not in Onshape. A 5,000-entity performance file is made by tiling `grid.dxf`.

### 10.2 What the real exports showed

Files received: all of the above except `box-side.dxf`; the hinge file is `grid.dxf` (260 circles, 24 lines, 20 arcs) and the drawing is `Drawing.dxf`. Only `plate-mm.dxf` is in mm; the rest are in inches, which matches normal shop practice.

- Part and sketch exports are DXF version AC1012 (R13); the drawing export is AC1014 (R14). Plain ASCII.
- No file contains `$INSUNITS`. Part exports contain no `$MEASUREMENT`. The only unit trace is `$DIMSTYLE`: `ISO-25` in the mm export, `STANDARD` in inch exports.
- Entities are LINE, ARC, CIRCLE, ELLIPSE (full), and SPLINE. No polylines, no blocks, no non-default extrusion directions. These stay in the spec for files from other software, but they are not the priority.
- Entities arrive in no particular order and with arbitrary direction, and shared endpoints differ by around 1e-15. Joining is required, and the default tolerance is far more than enough.
- Splines are non-rational: degree 3 with 11 control points for a sketch spline, degree 2 with 3 control points (a single quadratic Bézier each) for text outlines.
- `pocket-top.dxf`, `pocket-floor.dxf`, and `pocket-sketch.dxf` share one coordinate system. The top face export omits the hole in the pocket floor, as expected. The sketch export contains exactly the wanted geometry on `MODELSKETCH_VISIBLE`; a `MODELSKETCH_CONSTRUCTION` layer exists for construction lines.
- `asym-bottom.dxf` is `asym-top.dxf` mirrored top to bottom.
- `letters.dxf` contains the plate outline and the outlines of F, O, and B, but not the islands inside O and B. Those islands are separate faces in Onshape, so a single-face export leaves them out. Engraved text therefore needs either "Add another face" (one per island) or a sketch export. Worth checking whether Onshape can export several selected faces to one DXF.
- `Drawing.dxf` is at 1:1 (the view measures 80 mm across) with part geometry on `VISIBLE` and everything else on `BORDER_FRAME`, `BORDER_ZONES`, `TITLE_BLOCK`, `CENTERMARKS`, and `ANNOTATION_TEXT`.

PDF verification is automated: unit tests parse the PDF content stream and assert page size, coordinates within 0.01 mm, exact RGB operators, stroke width, fill rule, no stroke on any fill, and object order per section 7.8. A manual look in a vector editor is a supplement, not the test.

Final physical test: export the step zero pattern from LaserBridge itself, print to UCP, and confirm the pass criteria in section 3.2.

## 11. Milestones

- **M0a:** Step zero by hand with an Inkscape PDF, plus the platform check (section 3.4). Record results and print settings.
- **M0b:** LaserBridge's PDF writer emits the step zero pattern. Rerun on the laser. Record results.
- **M1:** Import one DXF, join, remove duplicates, detect gaps, auto-assign, static preview, export PDF and SVG. Geometry core built test-first. Delivered as the single HTML file. Validate both outputs on the laser.
- **M2:** Interactive review: selection, reassignment, Hole edge behavior, gap closing, stable identity across tolerance changes, undo, pre-export checklist.
- **M3:** Sheet layout: multiple parts, drag, rotate, quantities, warnings, stacked-line check, material presets and custom sizes. Laser setup page with export and import, so coworkers can start using it.
- **M4:** Project save and load, drawing import, add another face to a part, part-name labels.
- **Later:** automatic nesting, Replace DXF matching, Onshape API import, kerf offset, engraved (filled font) labels, automatic label placement in the largest clear area, exact-shape part spacing tests, thin-wall detection between cuts, a custom text tool, hosting at a URL.

## 12. Open questions

Resolved:

- Colors: red 255,0,0 cut and blue 0,0,255 vector engrave, both at 0.001 in, the only width UCP treats as a vector; black raster engrave; optional blue outline around rasters. RGB values must be exact.
- First machine: Universal, 40 W, 24 × 12 in bed (exact model to be noted). Sheets are usually 12 × 18 in or 12 × 24 in, with custom sizes common.
- Files reach the laser computer through a shared Google Drive folder that appears as a normal Windows folder.
- Hosting is deferred. The single HTML file, opened locally, is the way to run. Students have individual computers if Chromebooks cannot open it.
- Shades are off by default; engrave is black.
- Labels: a simple on/off part-name option, Score only. No custom text tool.
- The teacher maintains the tool and wants no ongoing upkeep, so laser setup happens in the app, not through a build command.
- The v1 cuts are accepted. Removing stacked lines is not among them: it is in v1, within a part (section 7.2) and across the sheet (section 7.9).
- Onshape test files received and inspected (section 10.2). Shop practice is to export DXFs in inches. Multi-face parts are handled both ways (single sketch, or add another face), with automatic alignment.
- Coworkers' lasers are mostly Universal, possibly some Epilog. Epilog's driver follows the same convention (red and blue 0.001 in lines as vectors, black as raster), so the output format is unchanged; only the laser profile (bed size, print instruction wording) differs. Nothing in the export may depend on UCP-specific behavior. Step zero should be repeated once on an Epilog before a coworker relies on it.
- Construction lines are rarely used in the shop; the layer rule already drops them if they appear. `box-side.dxf` is skipped. `grid.dxf` is the realistic large file; a tiled copy serves as the 5,000-entity stress test.
- From printing out of Inkscape today: true scale at actual size, smooth curves, job placed top-left in UCP by default.

Still open, for the teacher:

1. Exact Acrobat edition and version on the laser computer (believed to be Adobe Acrobat). Note it when running step zero.
2. Bed sizes of coworkers' lasers, entered by each of them in Laser setup. No action needed now.

Still open, answered by step zero at the laser:

4. Does a PDF printed from the PDF viewer behave like a print from Inkscape: 0.001 in strokes as vectors, exact RGB, true scale, top-left placement?
5. Does UCP follow file order for same-color vectors, and which sorting settings are in use?
6. Is gray engraved lighter, and is it by reduced power or a halftone pattern? (Believed to be reduced power; unconfirmed.)
7. Does a shape with a hole in it, written as one object, engrave with the hole left clear? (The ring in the test pattern. This is what lets the letter "O" engrave without its centre being filled in.)
8. Does a dense polyline run without stutter?
