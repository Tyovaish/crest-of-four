// Pure pointy-top odd-r hexagonal grid geometry, cube distance, line drawing, and pixel hit-testing

import { GRID_COLS, GRID_ROWS } from './data.js';

export const SQRT3 = Math.sqrt(3);

export function isValidHex(x, y) {
  return x >= 0 && x < GRID_COLS && y >= 0 && y < GRID_ROWS;
}

// Convert odd-r offset (col x, row y) -> cube (q, r, s) where q + r + s = 0
export function offsetToCube(x, y) {
  const q = x - ((y - (y & 1)) >> 1);
  const r = y;
  return { q, r, s: -q - r };
}

export function cubeToOffset(q, r) {
  const x = q + ((r - (r & 1)) >> 1);
  const y = r;
  return { x, y };
}

export function hexDistance(x1, y1, x2, y2) {
  const a = offsetToCube(x1, y1);
  const b = offsetToCube(x2, y2);
  return Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.s - b.s));
}

// Exact 6 neighbor offsets for pointy-top odd-r hexes
export function getHexNeighbors(x, y) {
  const isOdd = (y & 1) === 1;
  const dirs = isOdd
    ? [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]]
    : [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
  const out = [];
  for (const [dx, dy] of dirs) {
    const nx = x + dx;
    const ny = y + dy;
    if (isValidHex(nx, ny)) out.push({ x: nx, y: ny });
  }
  return out;
}

function cubeRound(fq, fr, fs) {
  let rq = Math.round(fq);
  let rr = Math.round(fr);
  let rs = Math.round(fs);
  const dq = Math.abs(rq - fq);
  const dr = Math.abs(rr - fr);
  const ds = Math.abs(rs - fs);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  else rs = -rq - rr;
  return { q: rq, r: rr, s: rs };
}

// Returns ordered array of hex coordinates {x, y} along straight line from (x0,y0) to (x1,y1)
export function getHexLine(x0, y0, x1, y1) {
  const a = offsetToCube(x0, y0);
  const b = offsetToCube(x1, y1);
  const n = Math.max(1, Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.s - b.s)));
  const results = [];
  const seen = new Set();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    // Tiny epsilon nudge avoids ambiguous edge ties symmetrically
    const fq = a.q + (b.q - a.q) * t + 1e-6;
    const fr = a.r + (b.r - a.r) * t + 1e-6;
    const fs = a.s + (b.s - a.s) * t - 2e-6;
    const c = cubeRound(fq, fr, fs);
    const off = cubeToOffset(c.q, c.r);
    const k = `${off.x},${off.y}`;
    if (!seen.has(k) && isValidHex(off.x, off.y)) {
      seen.add(k);
      results.push(off);
    }
  }
  return results;
}

// Pixel center of hex (x, y) in un-offset grid space where hex radius = size
export function hexToLocalPixel(x, y, size) {
  const px = size * SQRT3 * (x + 0.5 * (y & 1));
  const py = size * 1.5 * y;
  return { x: px, y: py };
}

// Un-offset bounding dimensions of the full GRID_COLS x GRID_ROWS hex board (radius = 1)
export function getHexBoardUnitBounds() {
  const w = SQRT3 * (GRID_COLS + 0.5);
  const h = 1.5 * (GRID_ROWS - 1) + 2;
  return { w, h, minX: -SQRT3 / 2, minY: -1 };
}

// Exact axial pixel -> odd-r hex { x, y } given pixel relative to hex (0,0) center
export function localPixelToHex(px, py, size) {
  const fq = ((SQRT3 / 3) * px - (1 / 3) * py) / size;
  const fr = ((2 / 3) * py) / size;
  const fs = -fq - fr;
  const c = cubeRound(fq, fr, fs);
  const off = cubeToOffset(c.q, c.r);
  if (!isValidHex(off.x, off.y)) return null;
  return off;
}

// Build pointy-top hex polygon path centered at (cx, cy) with outer radius r
export function traceHexPath(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const ang = (Math.PI / 180) * (60 * i - 30);
    const vx = cx + r * Math.cos(ang);
    const vy = cy + r * Math.sin(ang);
    if (i === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
}
