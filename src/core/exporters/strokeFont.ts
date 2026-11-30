/**
 * Minimal single-stroke (centre-line) font for laser engraving part codes.
 * Glyphs live on a 4 × 6 grid (x right, y up); each glyph is a list of polylines.
 * Single strokes engrave as one pass — unlike outline fonts, which would be cut as closed shapes.
 */

type Glyph = [number, number][][];

const P = (s: string): [number, number][] =>
  s
    .trim()
    .split(/\s+/)
    .map((xy) => xy.split(',').map(Number) as [number, number]);

const G: Record<string, Glyph> = {
  '0': [P('0,0 4,0 4,6 0,6 0,0'), P('0,0 4,6')],
  '1': [P('1,5 2,6 2,0'), P('1,0 3,0')],
  '2': [P('0,5 1,6 3,6 4,5 4,4 0,0 4,0')],
  '3': [P('0,6 4,6 2,3.5 3.5,3 4,1.5 3,0 1,0 0,1')],
  '4': [P('3,0 3,6 0,2 4,2')],
  '5': [P('4,6 0,6 0,3.5 3,3.5 4,2.5 4,1 3,0 0,0')],
  '6': [P('3.5,6 1,6 0,4.5 0,1 1,0 3,0 4,1 4,2.5 3,3.5 0,3.5')],
  '7': [P('0,6 4,6 1.5,0')],
  '8': [P('1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3 1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3')],
  '9': [P('4,2.5 1,2.5 0,3.5 0,5 1,6 3,6 4,5 4,1 3,0 0.5,0')],
  A: [P('0,0 0,4 2,6 4,4 4,0'), P('0,3 4,3')],
  B: [P('0,0 0,6 3,6 4,5 4,4 3,3 0,3'), P('3,3 4,2 4,1 3,0 0,0')],
  C: [P('4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1')],
  D: [P('0,0 0,6 2.5,6 4,4.5 4,1.5 2.5,0 0,0')],
  E: [P('4,6 0,6 0,0 4,0'), P('0,3 3,3')],
  F: [P('4,6 0,6 0,0'), P('0,3 3,3')],
  G: [P('4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2.5,3')],
  H: [P('0,0 0,6'), P('4,0 4,6'), P('0,3 4,3')],
  I: [P('1,6 3,6'), P('2,6 2,0'), P('1,0 3,0')],
  J: [P('4,6 4,1 3,0 1,0 0,1')],
  K: [P('0,0 0,6'), P('4,6 0,2'), P('1.3,3.3 4,0')],
  L: [P('0,6 0,0 4,0')],
  M: [P('0,0 0,6 2,3.5 4,6 4,0')],
  N: [P('0,0 0,6 4,0 4,6')],
  O: [P('1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0')],
  P: [P('0,0 0,6 3,6 4,5 4,4 3,3 0,3')],
  Q: [P('1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0'), P('2.5,1.5 4,0')],
  R: [P('0,0 0,6 3,6 4,5 4,4 3,3 0,3'), P('2,3 4,0')],
  S: [P('4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1')],
  T: [P('0,6 4,6'), P('2,6 2,0')],
  U: [P('0,6 0,1 1,0 3,0 4,1 4,6')],
  V: [P('0,6 2,0 4,6')],
  W: [P('0,6 1,0 2,3 3,0 4,6')],
  X: [P('0,0 4,6'), P('0,6 4,0')],
  Y: [P('0,6 2,3 4,6'), P('2,3 2,0')],
  Z: [P('0,6 4,6 0,0 4,0')],
  '-': [P('1,3 3,3')],
  '.': [P('2,0 2,0.4')],
};

const ADVANCE = 5.5; // glyph width 4 + spacing, in grid units

/** Width of a string in grid units (×height/6 for mm). */
export function strokeTextWidth(text: string): number {
  return Math.max(0, text.length * ADVANCE - (ADVANCE - 4));
}

/**
 * Polylines for `text`, `heightMm` tall, with its bottom-left at (x, y) in a y-down sheet frame.
 */
export function strokeText(text: string, x: number, y: number, heightMm: number): [number, number][][] {
  const k = heightMm / 6;
  const out: [number, number][][] = [];
  [...text.toUpperCase()].forEach((ch, i) => {
    const g = G[ch];
    if (!g) return;
    const ox = x + i * ADVANCE * k;
    for (const line of g) out.push(line.map(([gx, gy]) => [ox + gx * k, y - gy * k]));
  });
  return out;
}
