// Pure hexagonal tactical pathfinding, multi-weapon ammo/reload, directional cover hit penalties, and combat engine

import { HERO_CLASSES, WEAPON_TYPES, TERRAINS, GRID_COLS, GRID_ROWS } from './data.js';
import { hexDistance, getHexNeighbors } from './hex.js';
import { computeCoverPenalty } from './fog.js';

export function manhattan(ax, ay, bx, by) {
  return hexDistance(ax, ay, bx, by);
}

export function getUnitAt(units, x, y) {
  return units.find((u) => u.alive && u.x === x && u.y === y) || null;
}

export function getTerrainAt(level, x, y) {
  if (x < 0 || x >= GRID_COLS || y < 0 || y >= GRID_ROWS) return null;
  return TERRAINS[level.grid[y][x]];
}

export function getEffectiveMove(unit, level) {
  const cls = HERO_CLASSES[unit.classId];
  let mov = cls.mov;
  const startTile = level.grid[unit.y]?.[unit.x];
  if (level.mutator?.id === 'tailwind' && startTile === 'road') mov += 1;
  return mov;
}

export function getMoveCost(unit, terrainId) {
  const cls = HERO_CLASSES[unit.classId];
  const terrain = TERRAINS[terrainId];
  if (!terrain || !terrain.passable) return 99;
  return terrain.costs[cls.moveType] ?? 1;
}

// Weapon & Ammo helpers
export function hasWeaponAmmo(w) {
  return w && (w.maxAmmo === null || w.ammo > 0);
}

export function needsReload(unit) {
  return unit.weapons?.some((w) => w.maxAmmo !== null && w.ammo < w.maxAmmo) || false;
}

export function reloadUnitWeapons(unit) {
  let reloadedCount = 0;
  for (const w of unit.weapons || []) {
    if (w.maxAmmo !== null && w.ammo < w.maxAmmo) {
      w.ammo = w.maxAmmo;
      reloadedCount += 1;
    }
  }
  return reloadedCount;
}

export function getUsableWeaponsForDist(unit, dist) {
  const out = [];
  (unit.weapons || []).forEach((w, idx) => {
    if (dist >= w.minRange && dist <= w.maxRange) {
      out.push({ weapon: w, index: idx, usable: hasWeaponAmmo(w) });
    }
  });
  return out;
}

export function getMaxWeaponRange(unit) {
  let minR = 99;
  let maxR = 1;
  let anyAmmo = false;
  for (const w of unit.weapons || []) {
    if (!hasWeaponAmmo(w)) continue;
    anyAmmo = true;
    minR = Math.min(minR, w.minRange);
    maxR = Math.max(maxR, w.maxRange);
  }
  if (!anyAmmo) return { minRange: 0, maxRange: 0, anyAmmo: false };
  return { minRange: minR, maxRange: maxR, anyAmmo: true };
}

export function getBestCounterWeaponIndex(defender, dist) {
  const opts = getUsableWeaponsForDist(defender, dist).filter((o) => o.usable);
  if (!opts.length) return -1;
  opts.sort((a, b) => (b.weapon.dmgMod + b.weapon.hitMod * 0.1) - (a.weapon.dmgMod + a.weapon.hitMod * 0.1));
  return opts[0].index;
}

// Returns Map<"x,y", { x, y, cost, path }> of reachable hexes
export function getReachableTiles(unit, units, level) {
  const maxMov = getEffectiveMove(unit, level);
  const startKey = `${unit.x},${unit.y}`;
  const visited = new Map();
  visited.set(startKey, { x: unit.x, y: unit.y, cost: 0, path: [{ x: unit.x, y: unit.y }] });

  const pq = [{ x: unit.x, y: unit.y, cost: 0, path: [{ x: unit.x, y: unit.y }] }];

  while (pq.length > 0) {
    pq.sort((a, b) => a.cost - b.cost);
    const cur = pq.shift();

    for (const n of getHexNeighbors(cur.x, cur.y)) {
      const occupant = getUnitAt(units, n.x, n.y);
      if (occupant && occupant.team !== unit.team) continue;

      const stepCost = getMoveCost(unit, level.grid[n.y][n.x]);
      const newCost = cur.cost + stepCost;
      if (newCost > maxMov) continue;

      const key = `${n.x},${n.y}`;
      const prev = visited.get(key);
      if (!prev || newCost < prev.cost) {
        const entry = {
          x: n.x,
          y: n.y,
          cost: newCost,
          path: [...cur.path, { x: n.x, y: n.y }],
        };
        visited.set(key, entry);
        pq.push(entry);
      }
    }
  }

  const stoppable = new Map();
  for (const [key, val] of visited.entries()) {
    const occ = getUnitAt(units, val.x, val.y);
    if (!occ || occ.id === unit.id) {
      stoppable.set(key, val);
    }
  }
  return stoppable;
}

// Compute all attackable hex coords from (x, y) using any loaded weapon on unit
export function getAttackCoordsFrom(unit, x, y, forcedWeaponIdx = null) {
  const weapons = forcedWeaponIdx !== null
    ? (unit.weapons?.[forcedWeaponIdx] ? [unit.weapons[forcedWeaponIdx]] : [])
    : (unit.weapons || []).filter(hasWeaponAmmo);
  if (!weapons.length) return [];

  const coords = [];
  for (let ty = 0; ty < GRID_ROWS; ty++) {
    for (let tx = 0; tx < GRID_COLS; tx++) {
      const d = hexDistance(x, y, tx, ty);
      if (d === 0) continue;
      if (weapons.some((w) => d >= w.minRange && d <= w.maxRange)) {
        coords.push({ x: tx, y: ty });
      }
    }
  }
  return coords;
}

export function getHealCoordsFrom(unit, x, y) {
  const cls = HERO_CLASSES[unit.classId];
  if (!cls.healRange) return [];
  const coords = [];
  for (let ty = 0; ty < GRID_ROWS; ty++) {
    for (let tx = 0; tx < GRID_COLS; tx++) {
      const d = hexDistance(x, y, tx, ty);
      if (d >= 1 && d <= cls.healRange) {
        coords.push({ x: tx, y: ty });
      }
    }
  }
  return coords;
}

export function getThreatSet(unit, units, level) {
  const reachable = getReachableTiles(unit, units, level);
  const threats = new Set();
  for (const pos of reachable.values()) {
    for (const c of getAttackCoordsFrom(unit, pos.x, pos.y)) {
      threats.add(`${c.x},${c.y}`);
    }
  }
  return threats;
}

export function getTeamDangerZone(team, units, level, visibleSet = null) {
  const danger = new Set();
  for (const u of units) {
    if (!u.alive || u.team !== team) continue;
    if (visibleSet && !visibleSet.has(`${u.x},${u.y}`)) continue;
    const t = getThreatSet(u, units, level);
    for (const k of t) {
      if (!visibleSet || visibleSet.has(k)) danger.add(k);
    }
  }
  return danger;
}

export function getTriangleRelation(atkWeaponType, defWeaponType) {
  const wA = WEAPON_TYPES[atkWeaponType];
  if (wA?.beats === defWeaponType) return 1;
  if (wA?.losesTo === defWeaponType) return -1;
  return 0;
}

export function getTileAvoidBonus(terrainId, level) {
  const t = TERRAINS[terrainId];
  let avo = t ? t.avo : 0;
  if (level.mutator?.id === 'mist' && terrainId === 'forest') avo += 10;
  return avo;
}

function calcStrike(attacker, defender, atkWeapon, defWeapon, atkPos, defPos, level, isInitiating, movedDist) {
  const aCls = HERO_CLASSES[attacker.classId];
  const dCls = HERO_CLASSES[defender.classId];
  const wA = WEAPON_TYPES[atkWeapon.type];
  const aTerrainId = level.grid[atkPos.y][atkPos.x];
  const dTerrainId = level.grid[defPos.y][defPos.x];
  const aTerrain = TERRAINS[aTerrainId];
  const dTerrain = TERRAINS[dTerrainId];
  const dist = hexDistance(atkPos.x, atkPos.y, defPos.x, defPos.y);

  const tri = defWeapon ? getTriangleRelation(atkWeapon.type, defWeapon.type) : 0;
  const triHit = tri * 20;
  const triDmg = tri * 2;

  let dmgBonus = (aTerrain.atkBonus || 0) + (atkWeapon.dmgMod || 0);
  if (level.mutator?.id === 'valor' && aTerrainId === 'hill') dmgBonus += 2;
  if (aCls.id === 'halberdier' && isInitiating) dmgBonus += 3;
  if (aCls.id === 'vanguard' && !isInitiating) dmgBonus += 2;
  if (aCls.id === 'lancer' && isInitiating && movedDist >= 3) dmgBonus += 2;
  if (aCls.id === 'pyromancer' && aTerrainId === 'hill') dmgBonus += 2;

  let dmgReduce = dTerrain.def || 0;
  if (dCls.id === 'bulwark' && (dTerrainId === 'forest' || dTerrainId === 'fort' || dTerrainId === 'hill' || dTerrainId === 'ruin' || dTerrainId === 'shrine')) {
    dmgReduce += 3;
  }

  const defStatVal = wA.defStat === 'res' ? defender.res : defender.def;
  const dmg = Math.max(1, attacker.atk + triDmg + dmgBonus - defStatVal - dmgReduce);

  // Directional line-of-fire cover penalty when shooting OVER vehicles, barriers, or high cover!
  const cover = computeCoverPenalty(level, atkPos.x, atkPos.y, defPos.x, defPos.y);
  const targetAvo = defender.spd * 2 + Math.floor(defender.lck / 2) + getTileAvoidBonus(dTerrainId, level);
  const hit = Math.max(
    25,
    Math.min(100, wA.baseHit + (atkWeapon.hitMod || 0) + attacker.skl * 2 + triHit - targetAvo - cover.penalty)
  );

  let crit = wA.baseCrit + (atkWeapon.critMod || 0) + Math.floor(attacker.skl / 2) - Math.floor(defender.lck / 2);
  if (aCls.id === 'archer' && dist >= 2) crit += 15;
  if (aCls.id === 'assassin') crit += 18;
  if (level.mutator?.id === 'bloodmoon') crit += 10;
  crit = Math.max(0, Math.min(65, crit));

  return { dmg, hit, crit, tri, dmgType: wA.defStat === 'res' ? 'Psi' : 'Kin', cover };
}

export function computeBattleForecast(attacker, defender, atkPos, level, movedDist = 0, forcedAtkWeaponIdx = null) {
  const defPos = { x: defender.x, y: defender.y };
  const dist = hexDistance(atkPos.x, atkPos.y, defPos.x, defPos.y);

  // Choose attacker weapon: forced index if valid & in range & has ammo, else best usable
  let atkWeaponIdx = forcedAtkWeaponIdx;
  const candidates = getUsableWeaponsForDist(attacker, dist);
  if (atkWeaponIdx === null || !candidates.some((c) => c.index === atkWeaponIdx && c.usable)) {
    const firstUsable = candidates.find((c) => c.usable);
    atkWeaponIdx = firstUsable ? firstUsable.index : (candidates[0]?.index ?? 0);
  }
  const atkWeapon = attacker.weapons[atkWeaponIdx];
  const defWeaponIdx = getBestCounterWeaponIndex(defender, dist);
  const defWeapon = defWeaponIdx >= 0 ? defender.weapons[defWeaponIdx] : null;
  const canCounter = Boolean(defWeapon);

  const atkStrike = calcStrike(attacker, defender, atkWeapon, defWeapon, atkPos, defPos, level, true, movedDist);
  const defStrike = canCounter
    ? calcStrike(defender, attacker, defWeapon, atkWeapon, defPos, atkPos, level, false, 0)
    : null;

  const atkDoubles = attacker.spd >= defender.spd + 4;
  const defDoubles = canCounter && defender.spd >= attacker.spd + 4;

  let projDefHp = Math.max(0, defender.hp - atkStrike.dmg);
  let projAtkHp = attacker.hp;
  if (canCounter && projDefHp > 0) projAtkHp = Math.max(0, projAtkHp - defStrike.dmg);
  if (atkDoubles && projAtkHp > 0 && projDefHp > 0) projDefHp = Math.max(0, projDefHp - atkStrike.dmg);
  else if (defDoubles && projAtkHp > 0 && projDefHp > 0) projAtkHp = Math.max(0, projAtkHp - defStrike.dmg);

  return {
    attacker,
    defender,
    atkWeaponIdx,
    atkWeapon,
    defWeaponIdx,
    defWeapon,
    dist,
    atk: { ...atkStrike, hits: atkDoubles ? 2 : 1 },
    def: defStrike ? { ...defStrike, hits: defDoubles ? 2 : 1 } : null,
    canCounter,
    projAtkHp,
    projDefHp,
    lethal: projDefHp <= 0,
    atkTerrain: TERRAINS[level.grid[atkPos.y][atkPos.x]],
    defTerrain: TERRAINS[level.grid[defPos.y][defPos.x]],
  };
}

export function resolveCombat(forecast) {
  const events = [];
  let atkHp = forecast.attacker.hp;
  let defHp = forecast.defender.hp;

  // Spend 1 ammo per engagement on finite weapons
  if (forecast.atkWeapon && forecast.atkWeapon.maxAmmo !== null && forecast.atkWeapon.ammo > 0) {
    forecast.atkWeapon.ammo -= 1;
  }

  const executeStrike = (side, strike) => {
    const isHit = Math.random() * 100 < strike.hit;
    let isCrit = false;
    let dealt = 0;
    if (isHit) {
      isCrit = Math.random() * 100 < strike.crit;
      dealt = isCrit ? Math.round(strike.dmg * 2.5) : strike.dmg;
    }
    if (side === 'atk') defHp = Math.max(0, defHp - dealt);
    else atkHp = Math.max(0, atkHp - dealt);
    events.push({ side, isHit, isCrit, dmg: dealt, atkHpAfter: atkHp, defHpAfter: defHp });
  };

  executeStrike('atk', forecast.atk);
  if (defHp > 0 && forecast.canCounter) {
    if (forecast.defWeapon && forecast.defWeapon.maxAmmo !== null && forecast.defWeapon.ammo > 0) {
      forecast.defWeapon.ammo -= 1;
    }
    executeStrike('def', forecast.def);
  }
  if (atkHp > 0 && defHp > 0 && forecast.atk.hits === 2) executeStrike('atk', forecast.atk);
  else if (atkHp > 0 && defHp > 0 && forecast.canCounter && forecast.def.hits === 2) executeStrike('def', forecast.def);

  return {
    events,
    atkHpFinal: atkHp,
    defHpFinal: defHp,
    atkDefeated: atkHp <= 0,
    defDefeated: defHp <= 0,
  };
}

export function getHealAmount(healer, target) {
  const cls = HERO_CLASSES[healer.classId];
  const base = (cls.healPower || 12) + Math.max(0, healer.level - 1);
  return Math.min(target.maxHp - target.hp, base);
}

export function applyLevelUpIfReady(unit, xpGain) {
  if (!unit.alive) return null;
  unit.xp += xpGain;
  if (unit.xp >= 100) {
    unit.xp -= 100;
    unit.level += 1;
    unit.maxHp += 2;
    unit.hp = Math.min(unit.maxHp, unit.hp + 2);
    unit.atk += 1;
    unit.skl += 1;
    if (unit.level % 2 === 0) { unit.spd += 1; unit.def += 1; }
    else { unit.res += 1; unit.lck += 1; }
    return unit.level;
  }
  return null;
}
