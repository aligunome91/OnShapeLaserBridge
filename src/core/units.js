// Units and layer defaults for imported DXFs.

const INSUNITS = { 1: ['in', 25.4], 2: ['ft', 304.8], 4: ['mm', 1], 5: ['cm', 10], 6: ['m', 1000] };
export const UNIT_SCALE = { in: 25.4, mm: 1, ft: 304.8, cm: 10, m: 1000 };

// Onshape writes no $INSUNITS. The only trace it leaves is the dimension style name:
// ISO-25 for mm exports, STANDARD for inch exports. Observed, not documented, so the
// UI always shows the measured size and offers a switch.
export function decideUnits(header, defaultUnit = 'in') {
  const ins = header.$INSUNITS && INSUNITS[parseInt(header.$INSUNITS[70], 10)];
  if (ins) return { unit: ins[0], source: 'file' };
  const style = ((header.$DIMSTYLE && header.$DIMSTYLE[2]) || '').toUpperCase();
  if (style.startsWith('ISO')) return { unit: 'mm', source: 'hint' };
  if (style === 'STANDARD') return { unit: 'in', source: 'hint' };
  const meas = header.$MEASUREMENT && header.$MEASUREMENT[70];
  if (meas === '1') return { unit: 'mm', source: 'hint' };
  if (meas === '0') return { unit: 'in', source: 'hint' };
  return { unit: defaultUnit, source: 'default' };
}

const GEOMETRY_LAYERS = new Set(['0', 'VISIBLE', 'MODELSKETCH_VISIBLE', 'SKETCHED_GEOMETRY']);
const ONSHAPE_OTHER = /^(ANNOTATION_|BLIND_THREAD|BREAK_LINES|CENTERLINES|CENTERMARKS|DETAIL_VIEW|EXPLODE_LINES|HIDDEN|IMAGES|INVISIBLE_LINES|MODELSKETCH_|PATTERN_CENTERLINES|REGION_ASSOC|SECTION_|SHEETMETAL_|SIDE_THREAD|SURFACE_THREAD|TABLES|TANGENT_|TEXT|VIEW_HATCHES|VIRTUAL_SHARPS|BORDER_|TITLE_BLOCK)/;
const LOOKS_LIKE_ANNOTATION = /border|title|dimension|^dims?$|annot|hidden|construction|centerline|hatch/i;

// Real part geometry on; borders, title blocks, center marks and the like off.
// Layers the tool does not recognize default to on so other CAD software still works.
export function layerDefaultOn(name) {
  const n = name.toUpperCase();
  if (GEOMETRY_LAYERS.has(n)) return true;
  if (ONSHAPE_OTHER.test(n)) return false;
  return !LOOKS_LIKE_ANNOTATION.test(name);
}
