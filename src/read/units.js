// Units and layers for DXF files: works out whether a DXF is in inches or millimeters, and which
// of its layers hold real part geometry (and so start switched on).

// The DXF $INSUNITS header code -> [unit name, millimeters per unit].
const INSUNITS_CODES = { 1: ['in', 25.4], 2: ['ft', 304.8], 4: ['mm', 1], 5: ['cm', 10], 6: ['m', 1000] };

/** Millimeters in one of each unit. Everything inside LaserBridge is in millimeters. */
export const UNIT_SCALE = { in: 25.4, mm: 1, ft: 304.8, cm: 10, m: 1000 };

/**
 * Decides what unit a DXF's numbers are in.
 *
 * Onshape does not write $INSUNITS. The only trace it leaves is the dimension style name:
 * ISO-25 for millimeter exports, STANDARD for inch exports. That was found by looking at real
 * files, not from any documentation, so the page always shows the measured size and offers
 * a switch in case the guess is wrong.
 *
 * @param {object} header the DXF header variables, as read by parseDxf
 * @param {string} [defaultUnit] the unit to use when the file gives no clue
 * @returns {{ unit: string, source: 'file' | 'hint' | 'default' }} the unit, and how sure we are
 */
export function decideUnits(header, defaultUnit = 'in') {
  // 1. The file says outright.
  const declared = header.$INSUNITS && INSUNITS_CODES[parseInt(header.$INSUNITS[70], 10)];
  if (declared) return { unit: declared[0], source: 'file' };

  // 2. Onshape's dimension style name.
  const styleName = ((header.$DIMSTYLE && header.$DIMSTYLE[2]) || '').toUpperCase();
  if (styleName.startsWith('ISO')) return { unit: 'mm', source: 'hint' };
  if (styleName === 'STANDARD') return { unit: 'in', source: 'hint' };

  // 3. The drawing's metric/imperial setting (1 = metric, 0 = imperial).
  const measurement = header.$MEASUREMENT && header.$MEASUREMENT[70];
  if (measurement === '1') return { unit: 'mm', source: 'hint' };
  if (measurement === '0') return { unit: 'in', source: 'hint' };

  return { unit: defaultUnit, source: 'default' };
}

// Layers that always hold part geometry.
const GEOMETRY_LAYERS = new Set(['0', 'VISIBLE', 'MODELSKETCH_VISIBLE', 'SKETCHED_GEOMETRY']);
// Onshape's own layers for everything that is not part geometry (notes, borders, hidden lines...).
const ONSHAPE_OTHER_LAYERS =
  /^(ANNOTATION_|BLIND_THREAD|BREAK_LINES|CENTERLINES|CENTERMARKS|DETAIL_VIEW|EXPLODE_LINES|HIDDEN|IMAGES|INVISIBLE_LINES|MODELSKETCH_|PATTERN_CENTERLINES|REGION_ASSOC|SECTION_|SHEETMETAL_|SIDE_THREAD|SURFACE_THREAD|TABLES|TANGENT_|TEXT|VIEW_HATCHES|VIRTUAL_SHARPS|BORDER_|TITLE_BLOCK)/;
// Layer names from other CAD programs that sound like notes rather than parts.
const LOOKS_LIKE_ANNOTATION = /border|title|dimension|^dims?$|annot|hidden|construction|centerline|hatch/i;

/**
 * Whether a layer starts switched on. Real part geometry is on; borders, title blocks,
 * center marks, and the like are off. Layers the tool does not recognize start on, so files
 * from other CAD programs still work.
 * @param {string} name the layer name
 */
export function layerDefaultOn(name) {
  const upperName = name.toUpperCase();
  if (GEOMETRY_LAYERS.has(upperName)) return true;
  if (ONSHAPE_OTHER_LAYERS.test(upperName)) return false;
  return !LOOKS_LIKE_ANNOTATION.test(name);
}
