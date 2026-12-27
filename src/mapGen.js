// Procedural tactical map generator with symmetry, landmarks, 3-soldier insertion zones, and reachability guarantees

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

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function createEmptyGrid() {
  return Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, () => 'plain')
  );
}

// Enforce rotational (180°) or horizontal symmetry for fair multiplayer tactics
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

  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (q.length) {
    const cur = q.shift();
    for (const [dx, dy] of dirs) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const k = `${nx},${ny}`;
      if (nx < 0 || nx >= GRID_COLS || ny < 0 || ny >= GRID_ROWS || seen.has(k)) continue;
      if (!TERRAINS[grid[ny][nx]].passable) continue;
      seen.add(k);
      q.push({ x: nx, y: ny });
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
  const symmetry = rng() < 0.6 ? 'rotational' : 'mirror';
  const archetype = pick(rng, ['trench', 'walls', 'plaza', 'compound']);

  const grid = createEmptyGrid();
  const shrines = [{ x: 4, y: 3 }, { x: 5, y: 4 }];

  if (archetype === 'trench') {
    const bridgeRows = new Set([1, 6]);
    if (rng() < 0.7) bridgeRows.add(rng() < 0.5 ? 3 : 4);
    for (let y = 0; y < GRID_ROWS; y++) {
      const rx = y < 4 ? 4 : 5;
      if (y === 3 || y === 4 || bridgeRows.has(y)) {
        grid[y][4] = 'road';
        grid[y][5] = 'road';
      } else {
        grid[y][rx] = 'water';
      }
    }
    if (rng() < 0.65) {
      setMirrored(grid, 4, 2, 'water', symmetry);
      setMirrored(grid, 3, 2, 'plain', symmetry);
    }
    grid[1][4] = 'road'; grid[1][5] = 'road';
    grid[6][4] = 'road'; grid[6][5] = 'road';
  } else if (archetype === 'walls') {
    // Solid LoS-blocking concrete walls forming tactical ambush lanes
    const ridgeY = rng() < 0.5 ? 1 : 2;
    setMirrored(grid, 3, ridgeY, 'mountain', symmetry);
    setMirrored(grid, 4, ridgeY, 'mountain', symmetry);
    setMirrored(grid, 2, 5, 'mountain', symmetry);
    setMirrored(grid, 3, 4, 'road', symmetry);
    setMirrored(grid, 2, 3, 'road', symmetry);
    setMirrored(grid, 4, 0, 'road', symmetry);
  } else if (archetype === 'plaza') {
    setMirrored(grid, 3, 2, 'ruin', symmetry);
    setMirrored(grid, 3, 5, 'ruin', symmetry);
    setMirrored(grid, 2, 3, 'fort', symmetry);
    setMirrored(grid, 4, 1, 'road', symmetry);
    setMirrored(grid, 3, 3, 'road', symmetry);
    setMirrored(grid, 4, 3, 'road', symmetry);
  } else {
    setMirrored(grid, 3, 1, 'water', symmetry);
    setMirrored(grid, 4, 6, 'hill', symmetry);
    setMirrored(grid, 2, 2, 'forest', symmetry);
    setMirrored(grid, 2, 5, 'forest', symmetry);
    setMirrored(grid, 3, 4, 'road', symmetry);
    setMirrored(grid, 3, 3, 'mountain', symmetry);
  }

  // Scatter tactical cover blocks, elevation platforms, and barricades
  const coverCount = 5 + Math.floor(rng() * 5);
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

  // Extra solid sightline blockers for exciting Fog of War flanking
  if (rng() < 0.85) setMirrored(grid, 2, 1, 'mountain', symmetry);
  if (rng() < 0.65 && archetype !== 'trench') setMirrored(grid, 3, 6, 'mountain', symmetry);

  // Symmetric Med-Bays
  setMirrored(grid, 2, 2 + Math.floor(rng() * 2), 'fort', symmetry);
  if (rng() < 0.55) setMirrored(grid, 3, 5, 'fort', symmetry);

  // Twin central Data Relay objectives
  for (const s of shrines) grid[s.y][s.x] = 'shrine';

  // Guaranteed clear insertion points for strictly 3 soldiers per side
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

  // Verify reachability across all spawns and relays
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
