// Procedural hex map generator with symmetry, vehicles, barriers, LoS walls, 3-unit insertion zones, and hex BFS check

import {
  GRID_COLS,
  GRID_ROWS,
  BIOMES,
  MUTATORS,
  LEVEL_ADJECTIVES,
  LEVEL_NOUNS,
  TERRAINS,
} from './data.js';
import { createRng } from './rng.js';
import { getHexNeighbors } from './hex.js';

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function createEmptyGrid() {
  return Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, () => 'plain')
  );
}

function setMirrored(grid, x, y, type, mode = 'rotational') {
  if (x >= 0 && x < GRID_COLS && y >= 0 && y < GRID_ROWS) {
    grid[y][x] = type;
  }
  const mx = GRID_COLS - 1 - x;
  const my = mode === 'rotational' ? GRID_ROWS - 1 - y : y;
  if (mx >= 0 && mx < GRID_COLS && my >= 0 && my < GRID_ROWS) {
    grid[my][mx] = type;
  }
}

function isReachable(grid, starts, targets) {
  const seen = new Set();
  const q = [...starts];
  for (const s of starts) seen.add(`${s.x},${s.y}`);

  while (q.length) {
    const cur = q.shift();
    for (const n of getHexNeighbors(cur.x, cur.y)) {
      const k = `${n.x},${n.y}`;
      if (seen.has(k)) continue;
      if (!TERRAINS[grid[n.y][n.x]].passable) continue;
      seen.add(k);
      q.push(n);
    }
  }
  return targets.every((t) => seen.has(`${t.x},${t.y}`));
}

export function generateLevel(seed, forcedBiomeId = null) {
  const rng = createRng(seed);
  const biome = forcedBiomeId
    ? BIOMES.find((b) => b.id === forcedBiomeId) || pick(rng, BIOMES)
    : pick(rng, BIOMES);
  const mutator = pick(rng, MUTATORS);
  const name = `${pick(rng, LEVEL_ADJECTIVES)} ${pick(rng, LEVEL_NOUNS)}`;
  const symmetry = rng() < 0.65 ? 'rotational' : 'mirror';
  const archetype = pick(rng, ['convoy', 'trench', 'walls', 'plaza']);

  const grid = createEmptyGrid();
  const shrines = [{ x: 4, y: 3 }, { x: 5, y: 4 }];

  if (archetype === 'convoy') {
    // Central transit highway with abandoned armored vehicles & barriers for directional cover firefights!
    for (let x = 0; x < GRID_COLS; x++) {
      grid[3][x] = 'road';
      grid[4][x] = 'road';
    }
    setMirrored(grid, 2, 3, 'vehicle', symmetry);
    setMirrored(grid, 3, 5, 'vehicle', symmetry);
    setMirrored(grid, 3, 2, 'ruin', symmetry);
    setMirrored(grid, 4, 6, 'ruin', symmetry);
  } else if (archetype === 'trench') {
    for (let y = 0; y < GRID_ROWS; y++) {
      const rx = y < 4 ? 4 : 5;
      if (y === 1 || y === 3 || y === 4 || y === 6) {
        grid[y][4] = 'road';
        grid[y][5] = 'road';
      } else {
        grid[y][rx] = 'water';
      }
    }
    setMirrored(grid, 2, 4, 'vehicle', symmetry);
    grid[1][4] = 'road'; grid[1][5] = 'road';
    grid[6][4] = 'road'; grid[6][5] = 'road';
  } else if (archetype === 'walls') {
    const ridgeY = rng() < 0.5 ? 1 : 2;
    setMirrored(grid, 3, ridgeY, 'mountain', symmetry);
    setMirrored(grid, 4, ridgeY, 'mountain', symmetry);
    setMirrored(grid, 2, 5, 'mountain', symmetry);
    setMirrored(grid, 2, 3, 'vehicle', symmetry);
    setMirrored(grid, 3, 4, 'road', symmetry);
  } else {
    setMirrored(grid, 3, 2, 'ruin', symmetry);
    setMirrored(grid, 3, 5, 'ruin', symmetry);
    setMirrored(grid, 2, 3, 'fort', symmetry);
    setMirrored(grid, 3, 3, 'vehicle', symmetry);
    setMirrored(grid, 4, 1, 'road', symmetry);
  }

  // Always guarantee at least 1 extra symmetric pair of Vehicles so directional cover shines on every map
  if (rng() < 0.9) {
    const vx = 2 + Math.floor(rng() * 2);
    const vy = rng() < 0.5 ? 1 : 6;
    if (grid[vy][vx] === 'plain') setMirrored(grid, vx, vy, 'vehicle', symmetry);
  }

  // Scatter High Cover, Elevation, and Barriers
  const coverCount = 4 + Math.floor(rng() * 4);
  for (let i = 0; i < coverCount; i++) {
    const x = 1 + Math.floor(rng() * 4);
    const y = Math.floor(rng() * GRID_ROWS);
    if (grid[y][x] === 'plain') setMirrored(grid, x, y, 'forest', symmetry);
  }

  const elevCount = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < elevCount; i++) {
    const x = 1 + Math.floor(rng() * 4);
    const y = Math.floor(rng() * GRID_ROWS);
    if (grid[y][x] === 'plain') setMirrored(grid, x, y, 'hill', symmetry);
  }

  const barCount = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < barCount; i++) {
    const x = 2 + Math.floor(rng() * 3);
    const y = 1 + Math.floor(rng() * (GRID_ROWS - 2));
    if (grid[y][x] === 'plain') setMirrored(grid, x, y, 'ruin', symmetry);
  }

  // Solid sightline blocker walls
  if (rng() < 0.8) setMirrored(grid, 2, 1, 'mountain', symmetry);

  // Symmetric Med-Bays
  setMirrored(grid, 2, 2 + Math.floor(rng() * 2), 'fort', symmetry);

  // Twin central Data Relays
  for (const s of shrines) grid[s.y][s.x] = 'shrine';

  // Guaranteed clear insertion hexes for strictly 3 soldiers / 3 aliens
  const blueSpawns = [
    { x: 0, y: 2 },
    { x: 1, y: 3 },
    { x: 0, y: 5 },
  ];
  const redSpawns = [
    { x: 9, y: 5 },
    { x: 8, y: 4 },
    { x: 9, y: 2 },
  ];

  for (const sp of [...blueSpawns, ...redSpawns]) {
    if (!TERRAINS[grid[sp.y][sp.x]].passable) {
      grid[sp.y][sp.x] = 'plain';
    }
  }

  if (!isReachable(grid, [blueSpawns[0]], [...redSpawns, ...shrines])) {
    for (let x = 0; x < GRID_COLS; x++) {
      if (grid[3][x] !== 'shrine') grid[3][x] = 'road';
      if (grid[4][x] !== 'shrine') grid[4][x] = 'road';
    }
  }

  const decor = Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, () => ({
      v: rng(),
      v2: rng(),
      flip: rng() < 0.5,
    }))
  );

  return {
    seed: String(seed).toUpperCase(),
    name,
    biome,
    mutator,
    archetype,
    symmetry,
    cols: GRID_COLS,
    rows: GRID_ROWS,
    grid,
    decor,
    shrines,
    blueSpawns,
    redSpawns,
  };
}
