// Pure tactical pathfinding, range calculation, weapon triangle, and Fire Emblem combat engine

import { HERO_CLASSES, WEAPON_TYPES, TERRAINS, GRID_COLS, GRID_ROWS } from './data.js';

export function manhattan(ax, ay, bx, by) {
  return Math.abs(ax - bx) + Math.abs(ay - by);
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
  if (level.mutator?.id === 'tailwind' && startTile === 'road') {
    mov += 1;
  }
  return mov;
}

export function getMoveCost(unit, terrainId) {
  const cls = HERO_CLASSES[unit.classId];
  const terrain = TERRAINS[terrainId];
  if (!terrain || !terrain.passable) return 99;
  return terrain.costs[cls.moveType] ?? 1;
}

// Returns Map<"x,y", { x, y, cost, path: [{x,y}, ...] }> of reachable empty tiles (plus unit's own tile)
export function getReachableTiles(unit, units, level) {
  const maxMov = getEffectiveMove(unit, level);
  const startKey = `${unit.x},${unit.y}`;
  const visited = new Map();
  visited.set(startKey, { x: unit.x, y: unit.y, cost: 0, path: [{ x: unit.x, y: unit.y }] });

  const pq = [{ x: unit.x, y: unit.y, cost: 0, path: [{ x: unit.x, y: unit.y }] }];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  while (pq.length > 0) {
    pq.sort((a, b) => a.cost - b.cost);
    const cur = pq.shift();

    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || nx >= GRID_COLS || ny < 0 || ny >= GRID_ROWS) continue;

      const occupant = getUnitAt(units, nx, ny);
      // Cannot move through enemy units
      if (occupant && occupant.team !== unit.team) continue;

      const stepCost = getMoveCost(unit, level.grid[ny][nx]);
      const newCost = cur.cost + stepCost;
      if (newCost > maxMov) continue;

      const key = `${nx},${ny}`;
      const prev = visited.get(key);
      if (!prev || newCost < prev.cost) {
        const entry = {
          x: nx,
          y: ny,
          cost: newCost,
          path: [...cur.path, { x: nx, y: ny }],
        };
        visited.set(key, entry);
        pq.push(entry);
      }
    }
  }

  // Filter out tiles occupied by OTHER allies as final stopping spots
  const stoppable = new Map();
  for (const [key, val] of visited.entries()) {
    const occ = getUnitAt(units, val.x, val.y);
    if (!occ || occ.id === unit.id) {
      stoppable.set(key, val);
    }
  }
  return stoppable;
}

// Compute all attackable tile coords from a specific position (x, y)
export function getAttackCoordsFrom(unit, x, y) {
  const cls = HERO_CLASSES[unit.classId];
  const coords = [];
  for (let dy = -cls.maxRange; dy <= cls.maxRange; dy++) {
    for (let dx = -cls.maxRange; dx <= cls.maxRange; dx++) {
      const d = Math.abs(dx) + Math.abs(dy);
      if (d < cls.minRange || d > cls.maxRange) continue;
      const tx = x + dx;
      const ty = y + dy;
      if (tx >= 0 && tx < GRID_COLS && ty >= 0 && ty < GRID_ROWS) {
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
  for (let dy = -cls.healRange; dy <= cls.healRange; dy++) {
    for (let dx = -cls.healRange; dx <= cls.healRange; dx++) {
      const d = Math.abs(dx) + Math.abs(dy);
      if (d < 1 || d > cls.healRange) continue;
      const tx = x + dx;
      const ty = y + dy;
      if (tx >= 0 && tx < GRID_COLS && ty >= 0 && ty < GRID_ROWS) {
        coords.push({ x: tx, y: ty });
      }
    }
  }
  return coords;
}

// Compute combined threat zone (attack range from all reachable tiles) for a unit or team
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

export function getTriangleRelation(atkWeaponId, defWeaponId) {
  const wA = WEAPON_TYPES[atkWeaponId];
  if (wA.beats === defWeaponId) return 1;      // Advantage
  if (wA.losesTo === defWeaponId) return -1;   // Disadvantage
  return 0;                                    // Neutral
}

export function getTileAvoidBonus(terrainId, level) {
  const t = TERRAINS[terrainId];
  let avo = t ? t.avo : 0;
  if (level.mutator?.id === 'mist' && terrainId === 'forest') {
    avo += 10;
  }
  return avo;
}

function calcStrike(attacker, defender, atkPos, defPos, level, isInitiating, movedDist) {
  const aCls = HERO_CLASSES[attacker.classId];
  const dCls = HERO_CLASSES[defender.classId];
  const wA = WEAPON_TYPES[aCls.weapon];
  const aTerrainId = level.grid[atkPos.y][atkPos.x];
  const dTerrainId = level.grid[defPos.y][defPos.x];
  const aTerrain = TERRAINS[aTerrainId];
  const dTerrain = TERRAINS[dTerrainId];
  const dist = manhattan(atkPos.x, atkPos.y, defPos.x, defPos.y);

  const tri = getTriangleRelation(aCls.weapon, dCls.weapon);
  const triHit = tri * 20;
  const triDmg = tri * 2;

  let dmgBonus = aTerrain.atkBonus || 0;
  if (level.mutator?.id === 'valor' && aTerrainId === 'hill') dmgBonus += 2;
  if (aCls.id === 'halberdier' && isInitiating) dmgBonus += 3; // Cleave
  if (aCls.id === 'vanguard' && !isInitiating) dmgBonus += 2;  // Riposte
  if (aCls.id === 'lancer' && isInitiating && movedDist >= 3) dmgBonus += 2; // Charge
  if (aCls.id === 'pyromancer' && aTerrainId === 'hill') dmgBonus += 2; // Arcane high ground

  let dmgReduce = dTerrain.def || 0;
  if (dCls.id === 'bulwark' && (dTerrainId === 'forest' || dTerrainId === 'fort' || dTerrainId === 'hill' || dTerrainId === 'ruin' || dTerrainId === 'shrine')) {
    dmgReduce += 3; // Bastion
  }

  const defStatVal = wA.defStat === 'res' ? defender.res : defender.def;
  const rawDmg = attacker.atk + triDmg + dmgBonus - defStatVal - dmgReduce;
  const dmg = Math.max(1, rawDmg);

  const targetAvo = defender.spd * 2 + Math.floor(defender.lck / 2) + getTileAvoidBonus(dTerrainId, level);
  const hit = Math.max(45, Math.min(100, wA.baseHit + attacker.skl * 2 + triHit - targetAvo));

  let crit = wA.baseCrit + Math.floor(attacker.skl / 2) - Math.floor(defender.lck / 2);
  if (aCls.id === 'archer' && dist === 2) crit += 15; // Deadeye
  if (aCls.id === 'assassin') crit += 18; // Shadowstep
  if (level.mutator?.id === 'bloodmoon') crit += 10;
  crit = Math.max(0, Math.min(60, crit));

  return { dmg, hit, crit, tri, dmgType: wA.defStat === 'res' ? 'Mag' : 'Phys' };
}

export function computeBattleForecast(attacker, defender, atkPos, level, movedDist = 0) {
  const defPos = { x: defender.x, y: defender.y };
  const dist = manhattan(atkPos.x, atkPos.y, defPos.x, defPos.y);
  const dCls = HERO_CLASSES[defender.classId];

  const atkStrike = calcStrike(attacker, defender, atkPos, defPos, level, true, movedDist);
  const canCounter = dist >= dCls.minRange && dist <= dCls.maxRange;
  const defStrike = canCounter
    ? calcStrike(defender, attacker, defPos, atkPos, level, false, 0)
    : null;

  const atkDoubles = attacker.spd >= defender.spd + 4;
  const defDoubles = canCounter && defender.spd >= attacker.spd + 4;

  // Deterministic expected HP after (assuming non-crit hits land for preview clarity)
  let projDefHp = Math.max(0, defender.hp - atkStrike.dmg);
  let projAtkHp = attacker.hp;
  if (canCounter && projDefHp > 0) {
    projAtkHp = Math.max(0, projAtkHp - defStrike.dmg);
  }
  if (atkDoubles && projAtkHp > 0 && projDefHp > 0) {
    projDefHp = Math.max(0, projDefHp - atkStrike.dmg);
  } else if (defDoubles && projAtkHp > 0 && projDefHp > 0) {
    projAtkHp = Math.max(0, projAtkHp - defStrike.dmg);
  }

  return {
    attacker,
    defender,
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

// Resolve combat into an ordered sequence of strike events for animation
export function resolveCombat(forecast) {
  const events = [];
  let atkHp = forecast.attacker.hp;
  let defHp = forecast.defender.hp;

  const executeStrike = (side, strike) => {
    const rollHit = Math.random() * 100;
    const isHit = rollHit < strike.hit;
    let isCrit = false;
    let dealt = 0;

    if (isHit) {
      isCrit = Math.random() * 100 < strike.crit;
      dealt = isCrit ? Math.round(strike.dmg * 2.5) : strike.dmg;
    }

    if (side === 'atk') {
      defHp = Math.max(0, defHp - dealt);
    } else {
      atkHp = Math.max(0, atkHp - dealt);
    }

    events.push({
      side, // 'atk' | 'def'
      isHit,
      isCrit,
      dmg: dealt,
      atkHpAfter: atkHp,
      defHpAfter: defHp,
    });
  };

  // Classic Fire Emblem strike order: Atk -> (Def counter) -> (Atk follow-up) -> (Def follow-up)
  executeStrike('atk', forecast.atk);
  if (defHp > 0 && forecast.canCounter) {
    executeStrike('def', forecast.def);
  }
  if (atkHp > 0 && defHp > 0 && forecast.atk.hits === 2) {
    executeStrike('atk', forecast.atk);
  } else if (atkHp > 0 && defHp > 0 && forecast.canCounter && forecast.def.hits === 2) {
    executeStrike('def', forecast.def);
  }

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
    if (unit.level % 2 === 0) {
      unit.spd += 1;
      unit.def += 1;
    } else {
      unit.res += 1;
      unit.lck += 1;
    }
    return unit.level;
  }
  return null;
}
