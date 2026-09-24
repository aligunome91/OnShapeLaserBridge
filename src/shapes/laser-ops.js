// What the laser does with a line (its "op", short for operation), written as a short text.
//
//   cut              Vector cut: goes all the way through
//   score            Vector engrave: a light line on the surface
//   pen-<id>         one of the shop's own extra line types, set up in Setup (for example "pen-t1")
//   ignore           Skip: not lasered at all
//   hole             the inside edge of a raster engraving (the middle of an "O"), left clear
//   engrave          Raster engrave: fill the shape in. It can carry a darkness and an edge line:
//                      engrave            100% black, no edge line
//                      engrave:60         60% black
//                      engrave+score      with a vector-engraved line around it
//                      engrave:60+cut     60% black, with a cut line around it

/**
 * Splits an op into its parts.
 * @param {string} op for example "engrave:60+cut"
 * @returns {{base: string, shade: number, edge: string|null}} for example
 *   { base: 'engrave', shade: 60, edge: 'cut' }. shade is percent black (100 when not given).
 */
export function parseOp(op) {
  const [head, edge = null] = op.split('+');
  const [base, shade] = head.split(':');
  return { base, shade: shade === undefined ? 100 : parseFloat(shade), edge };
}

/** Puts an op back together from its parts (the opposite of parseOp). */
export function makeOp({ base, shade = 100, edge = null }) {
  if (base !== 'engrave') return base;
  const darkness = shade < 100 ? `:${Math.round(shade)}` : '';
  const edgeLine = edge ? `+${edge}` : '';
  return `engrave${darkness}${edgeLine}`;
}
