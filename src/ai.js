// Alien AI opponent (hex distance, Fog of War awareness, weapon selection, and tactical Reload when dry)

import { HERO_CLASSES, TERRAINS } from './data.js';
import {
  getReachableTiles,
  getAttackCoordsFrom,
  getHealCoordsFrom,
  getUnitAt,
  computeBattleForecast,
  getHealAmount,
  getUsableWeaponsForDist,
  needsReload,
  hasWeaponAmmo,
  manhattan,
} from './combat.js';
import { computeTeamVision } from './fog.js';

export function chooseAiAction(unit, units, level) {
  const aiVision = computeTeamVision(unit.team, units, level);
  const visibleEnemies = units.filter(
    (u) => u.alive && u.team !== unit.team && aiVision.has(`${u.x},${u.y}`)
  );
  const allies = units.filter((u) => u.alive && u.team === unit.team && u.id !== unit.id);
  const reachable = getReachableTiles(unit, units, level);
  const cls = HERO_CLASSES[unit.classId];

  // If ALL weapons are empty, reload immediately!
  const hasAnyAmmo = (unit.weapons || []).some(hasWeaponAmmo);
  if (!hasAnyAmmo && needsReload(unit)) {
    return {
      score: 100,
      action: 'reload',
      dest: { x: unit.x, y: unit.y },
      path: [{ x: unit.x, y: unit.y }],
      target: null,
      weaponIdx: null,
    };
  }

  let best = {
    score: -99999,
    action: 'wait',
    dest: { x: unit.x, y: unit.y },
    path: [{ x: unit.x, y: unit.y }],
    target: null,
    weaponIdx: null,
  };

  for (const pos of reachable.values()) {
    const terrainId = level.grid[pos.y][pos.x];
    const terrain = TERRAINS[terrainId];
    const movedDist = pos.path.length - 1;

    // 1. Evaluate Attacks across all loaded weapons
    const atkCoords = getAttackCoordsFrom(unit, pos.x, pos.y);
    for (const c of atkCoords) {
      const target = getUnitAt(units, c.x, c.y);
      if (!target || target.team === unit.team) continue;
      if (!aiVision.has(`${target.x},${target.y}`)) continue;

      const dist = manhattan(pos.x, pos.y, target.x, target.y);
      const wOpts = getUsableWeaponsForDist(unit, dist).filter((o) => o.usable);

      for (const opt of wOpts) {
        const fc = computeBattleForecast(unit, target, pos, level, movedDist, opt.index);
        const expectedDmg = (fc.atk.dmg * fc.atk.hits * fc.atk.hit) / 100;
        const expectedCounter = fc.canCounter && !fc.lethal
          ? (fc.def.dmg * fc.def.hits * fc.def.hit) / 100
          : 0;

        let score = 40 + expectedDmg * 3.1 - expectedCounter * 2.4;
        if (fc.lethal) score += 90;
        if (fc.projAtkHp <= 0) score -= 95;
        if (fc.atk.tri === 1) score += 16;
        if (fc.atk.tri === -1) score -= 14;
        if (!fc.canCounter) score += 18;
        if (fc.atk.cover?.penalty > 0) score -= fc.atk.cover.penalty * 0.4;
        score += (terrain.def * 4) + (terrain.avo * 0.25);
        if (terrainId === 'shrine') score += 18;
        if (terrainId === 'fort' && unit.hp < unit.maxHp * 0.8) score += 12;

        if (score > best.score) {
          best = { score, action: 'attack', dest: { x: pos.x, y: pos.y }, path: pos.path, target, weaponIdx: opt.index };
        }
      }
    }

    // 2. Evaluate Healing (Bio-Drone)
    if (cls.healRange) {
      const healCoords = getHealCoordsFrom(unit, pos.x, pos.y);
      for (const c of healCoords) {
        const ally = getUnitAt(units, c.x, c.y);
        if (!ally || ally.team !== unit.team || ally.id === unit.id) continue;
        if (ally.maxHp - ally.hp < 4) continue;
        const amt = getHealAmount(unit, ally);
        let score = 48 + amt * 3.2 + (ally.hp < ally.maxHp * 0.45 ? 35 : 0);
        score += terrain.def * 4 + terrain.avo * 0.2;
        if (score > best.score) {
          best = { score, action: 'heal', dest: { x: pos.x, y: pos.y }, path: pos.path, target: ally, weaponIdx: null };
        }
      }
    }

    // 3. Reload if primary is dry and no great attack exists
    if (needsReload(unit) && unit.weapons[0].ammo === 0 && best.score < 52) {
      let rScore = 50 + terrain.def * 4 + terrain.avo * 0.25;
      if (rScore > best.score) {
        best = { score: rScore, action: 'reload', dest: { x: pos.x, y: pos.y }, path: pos.path, target: null, weaponIdx: null };
      }
    }

    // 4. Advance toward spotted foes or Data Relay
    let posScore = terrain.def * 3.8 + terrain.avo * 0.22;
    if (terrainId === 'shrine') posScore += 32;
    if (terrainId === 'fort' && unit.hp < unit.maxHp * 0.75) posScore += 22;

    if (visibleEnemies.length) {
      const nearestEnemy = visibleEnemies.reduce((bestE, e) => {
        const d = manhattan(pos.x, pos.y, e.x, e.y);
        return d < bestE.d ? { e, d } : bestE;
      }, { e: null, d: 999 });
      const idealDist = cls.id === 'archer' ? 2.5 : cls.id === 'pyromancer' ? 2 : 1;
      posScore += Math.max(0, 14 - Math.abs(nearestEnemy.d - idealDist)) * 2.2;
    } else {
      const nearestShrine = Math.min(...level.shrines.map((s) => manhattan(pos.x, pos.y, s.x, s.y)));
      posScore += Math.max(0, 10 - nearestShrine) * 4.0;
    }

    if (cls.id === 'cleric' && allies.length) {
      const injured = allies.filter((a) => a.hp < a.maxHp);
      if (injured.length) {
        const d = Math.min(...injured.map((a) => manhattan(pos.x, pos.y, a.x, a.y)));
        posScore += Math.max(0, 8 - d) * 3.0;
      }
    }

    if (pos.x !== unit.x || pos.y !== unit.y) posScore += 2;
    if (posScore > best.score) {
      best = { score: posScore, action: 'wait', dest: { x: pos.x, y: pos.y }, path: pos.path, target: null, weaponIdx: null };
    }
  }

  return best;
}
