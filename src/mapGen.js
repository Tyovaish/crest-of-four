// Procedural tactical map generator with symmetry, landmarks, and reachability guarantees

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
  const archetype = pick(rng, ['river', 'pass', 'bastion', 'grove']);

  const grid = createEmptyGrid();

  // Center shrine objective (pick 1 tile centered at x=4 or 5, y=3 or 4)
  const shrine = { x: rng() < 0.5 ? 4 : 5, y: rng() < 0.5 ? 3 : 4 };
  // Also make its mirrored partner a fort or shrine? Actually keep a single clear center pair or single shrine!
  // For exact fairness, place TWO shrines OR a single central shrine on road/courtyard.
  // Let's place ONE central high-ground shrine plateau with symmetric approaches!
  const shrinePos = { x: 4, y: 3 };
  const shrineAlt = { x: 5, y: 4 };
  // Wait: making both (4,3) & (5,4) fortified flagstones around a single center marker, OR
  // picking a single capture point at (4,3) or (5,4) keeps objective crystal clear. Better:
  // Two symmetric capture-bonus tiles? Actually single central Shrine at (4,3) or (5,4) — wait,
  // with 10x8 grid, distance from spawn (0,3)/(1,4) to (4,3) is 4 vs from (9,4)/(8,3) is 5!
  // Solution: Place two twin **Shrines**? No — even cleaner: **Capture Forts** + **Central Sacred Tiles (4,3) & (5,4)** both count as Shrine!
  // Both teams have EXACT same distance (3 tiles) to their nearest Shrine tile!
  const shrines = [shrinePos, shrineAlt];

  if (archetype === 'river') {
    // Winding river down the middle with 2–3 bridges
    const bridgeRows = new Set([1, 6]);
    if (rng() < 0.7) bridgeRows.add(rng() < 0.5 ? 3 : 4);
    for (let y = 0; y < GRID_ROWS; y++) {
      const rx = y < 4 ? 4 : 5;
      if (y === 3 || y === 4) {
        grid[y][rx] = 'road';
      } else if (bridgeRows.has(y)) {
        grid[y][rx] = 'road';
        if (rx === 4) grid[y][5] = 'road';
        else grid[y][4] = 'road';
      } else {
        grid[y][rx] = 'water';
      }
    }
    // Slight river meander
    if (rng() < 0.65) {
      setMirrored(grid, 4, 2, 'water', symmetry);
      setMirrored(grid, 3, 2, 'plain', symmetry);
    }
    // Ensure a road crosses to both flanks
    grid[1][4] = 'road'; grid[1][5] = 'road';
    grid[6][4] = 'road'; grid[6][5] = 'road';
  } else if (archetype === 'pass') {
    // Mountain ridges forming top, mid, bottom tactical passes
    const ridgeY = rng() < 0.5 ? 1 : 2;
    setMirrored(grid, 3, ridgeY, 'mountain', symmetry);
    setMirrored(grid, 4, ridgeY, 'mountain', symmetry);
    if (rng() < 0.5) setMirrored(grid, 2, 0, 'mountain', symmetry);
    // Flanking roads
    setMirrored(grid, 3, 4, 'road', symmetry);
    setMirrored(grid, 2, 3, 'road', symmetry);
    setMirrored(grid, 4, 0, 'road', symmetry);
  } else if (archetype === 'bastion') {
    // Ruined fortress courtyard in the middle with defensive pillars & forts
    setMirrored(grid, 3, 2, 'ruin', symmetry);
    setMirrored(grid, 3, 5, 'ruin', symmetry);
    setMirrored(grid, 2, 3, 'fort', symmetry);
    setMirrored(grid, 4, 1, 'road', symmetry);
    setMirrored(grid, 3, 3, 'road', symmetry);
    setMirrored(grid, 4, 3, 'road', symmetry);
  } else {
    // Grove valley with small ponds & highlands
    setMirrored(grid, 3, 1, 'water', symmetry);
    setMirrored(grid, 4, 6, 'hill', symmetry);
    setMirrored(grid, 2, 2, 'forest', symmetry);
    setMirrored(grid, 2, 5, 'forest', symmetry);
    setMirrored(grid, 3, 4, 'road', symmetry);
  }

  // Scatter natural cover: forests, hills, ruins (mirrored for fair play)
  const forestCount = 5 + Math.floor(rng() * 5);
  for (let i = 0; i < forestCount; i++) {
    const x = 1 + Math.floor(rng() * 4);
    const y = Math.floor(rng() * GRID_ROWS);
    if (grid[y][x] === 'plain') setMirrored(grid, x, y, 'forest', symmetry);
  }

  const hillCount = 2 + Math.floor(rng() * 4);
  for (let i = 0; i < hillCount; i++) {
    const x = 1 + Math.floor(rng() * 4);
    const y = Math.floor(rng() * GRID_ROWS);
    if (grid[y][x] === 'plain') setMirrored(grid, x, y, 'hill', symmetry);
  }

  const ruinCount = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < ruinCount; i++) {
    const x = 2 + Math.floor(rng() * 3);
    const y = 1 + Math.floor(rng() * (GRID_ROWS - 2));
    if (grid[y][x] === 'plain') setMirrored(grid, x, y, 'ruin', symmetry);
  }

  // Optional 1-2 extra mountains on edges for framing
  if (rng() < 0.7) {
    setMirrored(grid, 2, 0, 'mountain', symmetry);
  }
  if (rng() < 0.5 && archetype !== 'river') {
    setMirrored(grid, 3, 6, 'mountain', symmetry);
  }

  // Symmetric tactical Forts (healing bastions on flanks)
  setMirrored(grid, 2, 2 + Math.floor(rng() * 2), 'fort', symmetry);
  if (rng() < 0.65) {
    setMirrored(grid, 3, 6, 'fort', symmetry);
  }

  // Stamp twin central Shrines so both sides have symmetric distance to the objective!
  for (const s of shrines) {
    grid[s.y][s.x] = 'shrine';
  }

  // Guaranteed clear spawn formations for strictly 4 heroes per side
  const blueSpawns = [
    { x: 1, y: 2 },
    { x: 0, y: 3 },
    { x: 1, y: 4 },
    { x: 0, y: 5 },
  ];
  const redSpawns = [
    { x: 8, y: 5 },
    { x: 9, y: 4 },
    { x: 8, y: 3 },
    { x: 9, y: 2 },
  ];

  for (const sp of [...blueSpawns, ...redSpawns]) {
    if (!TERRAINS[grid[sp.y][sp.x]].passable) {
      grid[sp.y][sp.x] = 'plain';
    }
    // Keep immediate spawn tiles uncluttered
    if (grid[sp.y][sp.x] === 'mountain' || grid[sp.y][sp.x] === 'water') {
      grid[sp.y][sp.x] = 'plain';
    }
  }

  // Ensure spawns can reach each other and both shrines (BFS carve fallback if blocked)
  const mustReach = [...redSpawns, ...shrines];
  if (!isReachable(grid, [blueSpawns[0]], mustReach)) {
    // Carve clean horizontal stone road bridges across y=3 and y=4
    for (let x = 0; x < GRID_COLS; x++) {
      if (grid[3][x] !== 'shrine') grid[3][x] = 'road';
      if (grid[4][x] !== 'shrine') grid[4][x] = 'road';
    }
  }

  // Decorative variation matrix (stable per tile for trees/stones/flowers)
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
