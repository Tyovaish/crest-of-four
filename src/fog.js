// Fog of War & Line-of-Sight raycaster (Bresenham check against opaque Wall tiles)

import { GRID_COLS, GRID_ROWS, HERO_CLASSES, TERRAINS } from './data.js';

export function hasLineOfSight(level, x0, y0, x1, y1) {
  let dx = Math.abs(x1 - x0);
  let dy = Math.abs(y1 - y0);
  let sx = x0 < x1 ? 1 : -1;
  let sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  let cx = x0;
  let cy = y0;

  while (true) {
    if (cx === x1 && cy === y1) return true;
    // Skip checking the viewer's own tile; intermediate opaque walls block sight
    if (!(cx === x0 && cy === y0)) {
      const tId = level.grid[cy]?.[cx];
      if (tId && TERRAINS[tId]?.opaque) {
        return false;
      }
    }
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; cx += sx; }
    if (e2 < dx)  { err += dx; cy += sy; }
  }
}

export function getUnitVisionRadius(unit, level) {
  const cls = HERO_CLASSES[unit.classId];
  let vision = cls.vision || 4;
  // Standing on Elevation grants +1 sight radius!
  if (level.grid[unit.y]?.[unit.x] === 'hill') {
    vision += 1;
  }
  return vision;
}

export function computeTeamVision(team, units, level) {
  const visible = new Set();
  for (const u of units) {
    if (!u.alive || u.team !== team) continue;
    const r = getUnitVisionRadius(u, level);
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        const dist = Math.hypot(x - u.x, y - u.y);
        if (dist <= r + 0.35 && hasLineOfSight(level, u.x, u.y, x, y)) {
          visible.add(`${x},${y}`);
        }
      }
    }
  }
  return visible;
}

export function isEnemyVisible(unit, viewerTeam, visibleSet) {
  if (!unit || !unit.alive) return false;
  if (unit.team === viewerTeam) return true;
  if (!visibleSet) return true;
  return visibleSet.has(`${unit.x},${unit.y}`);
}
