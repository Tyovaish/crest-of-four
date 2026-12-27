// Tactical AI opponent for Solo vs AI mode
// Evaluates weapon triangle, lethal kills, expected counter damage, terrain defense, healing, and shrine control

import { HERO_CLASSES, TERRAINS } from './data.js';
import {
  getReachableTiles,
  getAttackCoordsFrom,
  getHealCoordsFrom,
  getUnitAt,
  computeBattleForecast,
  getHealAmount,
  manhattan,
} from './combat.js';

export function chooseAiAction(unit, units, level) {
  const enemies = units.filter((u) => u.alive && u.team !== unit.team);
  const allies = units.filter((u) => u.alive && u.team === unit.team && u.id !== unit.id);
  const reachable = getReachableTiles(unit, units, level);
  const cls = HERO_CLASSES[unit.classId];

  let best = {
    score: -99999,
    action: 'wait',
    dest: { x: unit.x, y: unit.y },
    path: [{ x: unit.x, y: unit.y }],
    target: null,
  };

  for (const pos of reachable.values()) {
    const terrainId = level.grid[pos.y][pos.x];
    const terrain = TERRAINS[terrainId];
    const movedDist = pos.path.length - 1;

    // 1. Evaluate Attacks
    const atkCoords = getAttackCoordsFrom(unit, pos.x, pos.y);
    for (const c of atkCoords) {
      const target = getUnitAt(units, c.x, c.y);
      if (!target || target.team === unit.team) continue;

      const fc = computeBattleForecast(unit, target, pos, level, movedDist);
      const expectedDmg = (fc.atk.dmg * fc.atk.hits * fc.atk.hit) / 100;
      const expectedCounter = fc.canCounter && !fc.lethal
        ? (fc.def.dmg * fc.def.hits * fc.def.hit) / 100
        : 0;

      let score = 40 + expectedDmg * 3.1 - expectedCounter * 2.4;

      if (fc.lethal) score += 90;
      if (fc.projAtkHp <= 0) score -= 95;
      if (fc.atk.tri === 1) score += 16;
      if (fc.atk.tri === -1) score -= 14;
      if (!fc.canCounter) score += 18; // Free poke!
      score += (terrain.def * 4) + (terrain.avo * 0.25);
      if (terrainId === 'shrine') score += 18;
      if (terrainId === 'fort' && unit.hp < unit.maxHp * 0.8) score += 12;

      if (score > best.score) {
        best = { score, action: 'attack', dest: { x: pos.x, y: pos.y }, path: pos.path, target };
      }
    }

    // 2. Evaluate Healing (Cleric)
    if (cls.healRange) {
      const healCoords = getHealCoordsFrom(unit, pos.x, pos.y);
      for (const c of healCoords) {
        const ally = getUnitAt(units, c.x, c.y);
        if (!ally || ally.team !== unit.team || ally.id === unit.id) continue;
        const missing = ally.maxHp - ally.hp;
        if (missing < 4) continue;

        const amt = getHealAmount(unit, ally);
        let score = 48 + amt * 3.2 + (ally.hp < ally.maxHp * 0.45 ? 35 : 0);
        // Prefer safer tiles for healer
        score += terrain.def * 4 + terrain.avo * 0.2;
        if (enemies.length) {
          const minEnemyDist = Math.min(...enemies.map((e) => manhattan(pos.x, pos.y, e.x, e.y)));
          score += Math.min(4, minEnemyDist) * 3;
        }
        if (score > best.score) {
          best = { score, action: 'heal', dest: { x: pos.x, y: pos.y }, path: pos.path, target: ally };
        }
      }
    }

    // 3. Evaluate Positioning / Advance / Shrine Control
    let posScore = terrain.def * 3.5 + terrain.avo * 0.2;
    if (terrainId === 'shrine') posScore += 28;
    if (terrainId === 'fort' && unit.hp < unit.maxHp * 0.75) posScore += 22;

    if (enemies.length) {
      const nearestEnemy = enemies.reduce((bestE, e) => {
        const d = manhattan(pos.x, pos.y, e.x, e.y);
        return d < bestE.d ? { e, d } : bestE;
      }, { e: null, d: 999 });

      const idealDist = cls.id === 'archer' ? 2.5 : cls.id === 'pyromancer' ? 2 : 1;
      posScore += Math.max(0, 14 - Math.abs(nearestEnemy.d - idealDist)) * 2.2;
      // Avoid parking fragile ranged units right beside melee enemies
      if ((cls.id === 'archer' || cls.id === 'cleric') && nearestEnemy.d === 1) {
        posScore -= 18;
      }
    }

    // Also pull toward nearest shrine slightly
    const nearestShrine = Math.min(...level.shrines.map((s) => manhattan(pos.x, pos.y, s.x, s.y)));
    posScore += Math.max(0, 8 - nearestShrine) * 1.4;

    if (cls.id === 'cleric' && allies.length) {
      const injured = allies.filter((a) => a.hp < a.maxHp);
      if (injured.length) {
        const d = Math.min(...injured.map((a) => manhattan(pos.x, pos.y, a.x, a.y)));
        posScore += Math.max(0, 8 - d) * 3.0;
      }
    }

    // Mild preference for advancing instead of idling
    if (pos.x !== unit.x || pos.y !== unit.y) posScore += 1.5;

    if (posScore > best.score) {
      best = { score: posScore, action: 'wait', dest: { x: pos.x, y: pos.y }, path: pos.path, target: null };
    }
  }

  return best;
}
