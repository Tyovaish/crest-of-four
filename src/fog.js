// Hexagonal Fog of War, Bresenham/cube Line-of-Sight, and directional cover penalties (shooting over vehicles/barriers)

import { GRID_COLS, GRID_ROWS, HERO_CLASSES, TERRAINS } from './data.js';
import { hexDistance, getHexLine } from './hex.js';

export function hasLineOfSight(level, x0, y0, x1, y1) {
  const line = getHexLine(x0, y0, x1, y1);
  for (let i = 1; i < line.length - 1; i++) {
    const p = line[i];
    const tId = level.grid[p.y]?.[p.x];
    if (tId && TERRAINS[tId]?.opaque) {
      return false;
    }
  }
  return true;
}

export function getUnitVisionRadius(unit, level) {
  const cls = HERO_CLASSES[unit.classId];
  let vision = cls.vision || 4;
  if (level.grid[unit.y]?.[unit.x] === 'hill') vision += 1;
  return vision;
}

export function computeTeamVision(team, units, level) {
  const visible = new Set();
  for (const u of units) {
    if (!u.alive || u.team !== team) continue;
    const r = getUnitVisionRadius(u, level);
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        if (hexDistance(u.x, u.y, x, y) <= r && hasLineOfSight(level, u.x, u.y, x, y)) {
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

// Compute directional cover hit penalty when shooting over Vehicles, Barriers, or High Cover
// Firing over intermediate vehicles/barriers OR into a fortified tile reduces Hit %!
export function computeCoverPenalty(level, ax, ay, dx, dy) {
  const dist = hexDistance(ax, ay, dx, dy);
  if (dist <= 1) {
    // Point-blank melee/close-quarters shots bypass intervening cover!
    return { penalty: 0, label: 'Point-Blank', source: null };
  }

  const line = getHexLine(ax, ay, dx, dy);
  let bestPenalty = 0;
  let bestLabel = null;
  let bestSource = null;

  // Check intermediate hexes along the line of fire (excluding attacker and defender tiles)
  for (let i = 1; i < line.length - 1; i++) {
    const p = line[i];
    const tId = level.grid[p.y]?.[p.x];
    const t = tId ? TERRAINS[tId] : null;
    if (t && t.coverPenalty > bestPenalty) {
      bestPenalty = t.coverPenalty;
      bestSource = t.id;
      bestLabel = t.id === 'vehicle'
        ? `Vehicle -${t.coverPenalty}%`
        : t.id === 'ruin'
        ? `Barrier -${t.coverPenalty}%`
        : t.id === 'forest'
        ? `Cover -${t.coverPenalty}%`
        : `${t.name} -${t.coverPenalty}%`;
    }
  }

  return {
    penalty: bestPenalty,
    label: bestLabel || 'Clear Line',
    source: bestSource,
  };
}
