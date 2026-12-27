// Crest of Four — Main Application Controller
// Manages screens, 4-hero drafting, tactical battle loop, combat animations, AI, Local 2P, Async Turn Code, and PWA lifecycle

import {
  MAX_HEROES,
  HERO_CLASSES,
  CLASS_ORDER,
  WEAPON_TYPES,
  WEAPON_SVG,
  TERRAINS,
  DEFAULT_SQUADS,
  createHeroInstance,
} from './data.js';
import { randomSeedCode, encodeStateCode, decodeStateCode } from './rng.js';
import { generateLevel } from './mapGen.js';
import {
  getUnitAt,
  getTerrainAt,
  getReachableTiles,
  getAttackCoordsFrom,
  getHealCoordsFrom,
  getTeamDangerZone,
  computeBattleForecast,
  resolveCombat,
  getHealAmount,
  getUsableWeaponsForDist,
  hasWeaponAmmo,
  needsReload,
  reloadUnitWeapons,
  applyLevelUpIfReady,
  manhattan,
} from './combat.js';
import { computeTeamVision, isEnemyVisible } from './fog.js';
import { chooseAiAction } from './ai.js';
import { sfx } from './audio.js';
import { TacticalRenderer } from './renderer.js';

const $ = (id) => document.getElementById(id);

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

const app = {
  screen: 'title',
  mode: 'ai', // 'local' | 'ai' | 'code'
  seed: randomSeedCode(),
  forcedBiome: '',
  level: null,

  // Squad loadout state (strictly 3 soldiers per side)
  draftTurn: 'blue',
  draftBlue: [...DEFAULT_SQUADS.blue],
  draftRed: [...DEFAULT_SQUADS.red],

  // Battle state
  units: [],
  currentTeam: 'blue',
  viewerTeam: 'blue',
  visibleTiles: new Set(),
  exploredByTeam: { blue: new Set(), red: new Set() },
  exploredTiles: new Set(),
  spottedEnemyIds: new Set(),
  turn: 1,
  phase: 'idle', // 'idle' | 'selected' | 'action' | 'animating' | 'gameover'
  selectedUnit: null,
  origPos: null,
  movedDist: 0,
  reachableTiles: null,
  attackPreviewTiles: null,
  healPreviewTiles: null,
  previewPath: null,
  hoverTile: null,
  showDanger: false,
  dangerZone: new Set(),
  pendingForecast: null,
  pendingHealMode: false,

  // Telemetry for Victory screen
  damageDealt: {},
  kos: {},
  toastTimer: null,
  deferredInstallPrompt: null,
  renderer: null,
  lastFrame: 0,
};

// ========== INIT ==========
function init() {
  const canvas = $('battle-canvas');
  app.renderer = new TacticalRenderer(canvas);

  const handleResize = () => app.renderer.resize();
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', () => setTimeout(handleResize, 120));
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleResize);
  }

  bindUiEvents();
  bindCanvasEvents(canvas);
  bindKeyboardEvents();
  registerPwa();

  // Check if launched via shared Online Turn Code link (#code=...)
  if (location.hash && location.hash.includes('code=')) {
    const decoded = decodeStateCode(location.hash);
    if (decoded && (decoded.v === 1 || decoded.v === 2 || decoded.v === 3)) {
      loadTurnCodePayload(decoded);
      history.replaceState(null, '', location.pathname + location.search);
    }
  }

  app.lastFrame = performance.now();
  requestAnimationFrame(loop);
}

function loop(now) {
  const dt = Math.min(0.05, (now - app.lastFrame) / 1000);
  app.lastFrame = now;
  app.renderer.update(dt);
  if (app.screen === 'battle') {
    app.renderer.render(app);
  }
  requestAnimationFrame(loop);
}

function showScreen(name) {
  app.screen = name;
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  $(`screen-${name}`).classList.add('active');
  if (name === 'battle') {
    requestAnimationFrame(() => {
      app.renderer.resize();
      requestAnimationFrame(() => app.renderer.resize());
    });
  }
}

// ========== PWA ==========
function registerPwa() {
  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let refreshed = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !refreshed) {
        refreshed = true;
        location.reload();
      }
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    app.deferredInstallPrompt = e;
    $('btn-install-pwa').classList.remove('hidden');
  });
  $('btn-install-pwa').addEventListener('click', async () => {
    if (!app.deferredInstallPrompt) return;
    app.deferredInstallPrompt.prompt();
    await app.deferredInstallPrompt.userChoice;
    app.deferredInstallPrompt = null;
    $('btn-install-pwa').classList.add('hidden');
  });
}

// ========== UI EVENTS ==========
function bindUiEvents() {
  $('btn-mode-local').addEventListener('click', () => startDraft('local'));
  $('btn-mode-ai').addEventListener('click', () => startDraft('ai'));
  $('btn-mode-code').addEventListener('click', () => startDraft('code'));

  $('btn-title-mute').addEventListener('click', () => {
    const m = sfx.toggleMute();
    $('btn-title-mute').textContent = `Sound: ${m ? 'Off' : 'On'}`;
    $('btn-mute').textContent = m ? 'Muted' : 'Sound';
  });

  $('btn-open-load-code').addEventListener('click', () => openCodeModal('load'));

  // Draft controls
  $('btn-draft-back').addEventListener('click', () => showScreen('title'));
  $('btn-reroll-map').addEventListener('click', () => {
    sfx.select();
    app.seed = randomSeedCode();
    app.level = generateLevel(app.seed, app.forcedBiome || null);
    renderDraftLevelStrip();
  });
  $('select-biome').addEventListener('change', (e) => {
    app.forcedBiome = e.target.value;
    app.level = generateLevel(app.seed, app.forcedBiome || null);
    renderDraftLevelStrip();
  });
  $('btn-draft-random').addEventListener('click', () => {
    sfx.select();
    const pool = [...CLASS_ORDER].sort(() => Math.random() - 0.5).slice(0, MAX_HEROES);
    if (app.draftTurn === 'blue') app.draftBlue = pool;
    else app.draftRed = pool;
    renderDraft();
  });
  $('btn-draft-clear').addEventListener('click', () => {
    sfx.cancel();
    if (app.draftTurn === 'blue') app.draftBlue = [];
    else app.draftRed = [];
    renderDraft();
  });
  $('btn-draft-confirm').addEventListener('click', () => {
    sfx.select();
    const current = app.draftTurn === 'blue' ? app.draftBlue : app.draftRed;
    if (current.length !== MAX_HEROES) return;

    if ((app.mode === 'local' || app.mode === 'code') && app.draftTurn === 'blue') {
      app.draftTurn = 'red';
      renderDraft();
      return;
    }

    if (app.mode === 'ai') {
      // Pick balanced 4-hero AI squad
      const shuffled = [...CLASS_ORDER].sort(() => Math.random() - 0.5);
      const picks = ['cleric'];
      for (const id of shuffled) {
        if (picks.length >= MAX_HEROES) break;
        if (!picks.includes(id)) picks.push(id);
      }
      app.draftRed = picks.slice(0, MAX_HEROES);
    }

    startNewBattle(true);
  });

  // Battle HUD
  $('btn-battle-menu').addEventListener('click', () => {
    sfx.cancel();
    showScreen('title');
  });
  $('btn-close-inspector').addEventListener('click', () => {
    sfx.cancel();
    closeInspector();
  });
  $('btn-danger').addEventListener('click', toggleDangerZone);
  $('btn-mute').addEventListener('click', () => {
    const m = sfx.toggleMute();
    $('btn-mute').textContent = m ? 'Muted' : 'Sound';
    $('btn-title-mute').textContent = `Sound: ${m ? 'Off' : 'On'}`;
  });
  $('btn-end-turn').addEventListener('click', () => {
    if (app.phase === 'animating' || app.phase === 'gameover') return;
    if (app.mode === 'ai' && app.currentTeam === 'red') return;
    endCurrentTurn();
  });
  $('btn-sync-code').addEventListener('click', () => openCodeModal('share'));

  // Action Menu
  $('btn-act-attack').addEventListener('click', () => {
    if (!app.selectedUnit) return;
    sfx.select();
    app.pendingHealMode = false;
    const coords = getAttackCoordsFrom(app.selectedUnit, app.selectedUnit.x, app.selectedUnit.y);
    app.attackPreviewTiles = coords;
    app.healPreviewTiles = null;
    showToast('Tap a spotted alien target to fire.');
  });
  $('btn-act-heal').addEventListener('click', () => {
    if (!app.selectedUnit) return;
    sfx.select();
    app.pendingHealMode = true;
    app.healPreviewTiles = getHealCoordsFrom(app.selectedUnit, app.selectedUnit.x, app.selectedUnit.y);
    app.attackPreviewTiles = null;
    showToast('Tap an injured ally to restore HP.');
  });
  $('btn-act-reload').addEventListener('click', async () => {
    if (!app.selectedUnit) return;
    await executeReload(app.selectedUnit);
  });
  $('btn-act-wait').addEventListener('click', () => {
    if (!app.selectedUnit) return;
    sfx.select();
    finishUnitAction(app.selectedUnit);
  });
  $('btn-act-undo').addEventListener('click', () => undoMove());

  // Forecast Modal
  $('btn-fc-cancel').addEventListener('click', () => {
    sfx.cancel();
    $('modal-forecast').classList.add('hidden');
    app.pendingForecast = null;
  });
  $('btn-fc-confirm').addEventListener('click', async () => {
    if (!app.pendingForecast) return;
    const fc = app.pendingForecast;
    $('modal-forecast').classList.add('hidden');
    app.pendingForecast = null;
    await executeCombatSequence(fc);
  });

  // Handoff Modal
  $('btn-handoff-ready').addEventListener('click', () => {
    $('modal-handoff').classList.add('hidden');
    triggerTurnBanner();
  });

  // Result Modal
  $('btn-next-level').addEventListener('click', () => {
    sfx.select();
    $('modal-result').classList.add('hidden');
    app.seed = randomSeedCode();
    app.level = generateLevel(app.seed, app.forcedBiome || null);
    startNewBattle(false); // Preserve veteran levels!
  });
  $('btn-rematch-draft').addEventListener('click', () => {
    sfx.select();
    $('modal-result').classList.add('hidden');
    startDraft(app.mode);
  });
  $('btn-result-title').addEventListener('click', () => {
    sfx.cancel();
    $('modal-result').classList.add('hidden');
    showScreen('title');
  });

  // Turn Code Modal
  $('btn-code-copy').addEventListener('click', async () => {
    const text = $('code-textarea').value;
    try {
      await navigator.clipboard.writeText(text);
      $('code-feedback').textContent = 'Copied to clipboard!';
    } catch {
      $('code-textarea').select();
      $('code-feedback').textContent = 'Selected — press Ctrl/Cmd+C to copy.';
    }
  });
  $('btn-code-load').addEventListener('click', () => {
    const raw = $('code-textarea').value;
    const payload = decodeStateCode(raw);
    if (!payload || ![1, 2, 3].includes(payload.v)) {
      $('code-feedback').style.color = '#a63232';
      $('code-feedback').textContent = 'Invalid turn code. Please check and try again.';
      return;
    }
    $('modal-code').classList.add('hidden');
    loadTurnCodePayload(payload);
  });
  $('btn-code-close').addEventListener('click', () => {
    $('modal-code').classList.add('hidden');
  });
}

// ========== DRAFT ==========
function startDraft(mode) {
  sfx.select();
  app.mode = mode;
  app.draftTurn = 'blue';
  app.seed = randomSeedCode();
  app.level = generateLevel(app.seed, app.forcedBiome || null);
  app.draftBlue = [...DEFAULT_SQUADS.blue];
  app.draftRed = [...DEFAULT_SQUADS.red];
  renderDraft();
  showScreen('draft');
}

function renderDraftLevelStrip() {
  const lv = app.level;
  $('draft-map-name').textContent = lv.name;
  $('draft-map-biome').textContent = lv.biome.name;
  $('draft-map-seed').textContent = `#${lv.seed}`;
  $('draft-map-mutator').textContent = `${lv.mutator.name} — ${lv.mutator.desc}`;
}

function renderDraft() {
  renderDraftLevelStrip();
  const isBlue = app.draftTurn === 'blue';
  const squad = isBlue ? app.draftBlue : app.draftRed;
  $('draft-heading').textContent = isBlue
    ? 'Alpha Squad — Select 3 Soldiers'
    : 'Hostile Squad — Select 3 Soldiers';
  $('draft-subheading').textContent =
    app.mode === 'ai'
      ? 'Strictly 3 operatives deploy per sector. AI will counter-deploy.'
      : isBlue
      ? 'Player 1 picks 3 soldiers. Next, Player 2 deploys.'
      : 'Player 2 picks 3 soldiers for the sector.';
  $('draft-count').textContent = squad.length;

  const confirmBtn = $('btn-draft-confirm');
  confirmBtn.disabled = squad.length !== MAX_HEROES;
  if ((app.mode === 'local' || app.mode === 'code') && isBlue) {
    confirmBtn.textContent = 'Lock P1 & Pick P2';
  } else {
    confirmBtn.textContent = 'Deploy Squad';
  }

  // Render 3 Squad Slots
  const slotsEl = $('draft-slots');
  slotsEl.innerHTML = '';
  for (let i = 0; i < MAX_HEROES; i++) {
    const classId = squad[i];
    const slot = document.createElement('div');
    slot.className = `squad-slot ${classId ? 'filled' : ''}`;
    if (classId) {
      const cls = HERO_CLASSES[classId];
      slot.innerHTML = `
        <div>
          <div class="slot-name">${cls.name}</div>
          <div class="slot-role">${WEAPON_TYPES[cls.weapon].label} &middot; ${cls.role}</div>
        </div>
        <span class="slot-remove" title="Remove soldier">&times;</span>
      `;
      slot.addEventListener('click', () => {
        sfx.cancel();
        squad.splice(i, 1);
        renderDraft();
      });
    } else {
      slot.innerHTML = `<span class="slot-empty-label">Slot ${i + 1} &mdash; Empty</span>`;
    }
    slotsEl.appendChild(slot);
  }

  // Render 8 Operative Class Cards
  const rosterEl = $('draft-roster');
  rosterEl.innerHTML = '';
  for (const id of CLASS_ORDER) {
    const cls = HERO_CLASSES[id];
    const countSelected = squad.filter((x) => x === id).length;
    const card = document.createElement('div');
    card.className = 'hero-card' + (countSelected > 0 ? (isBlue ? ' selected' : ' selected-red') : '');
    const rngStr = cls.minRange === cls.maxRange ? `${cls.maxRange}` : `${cls.minRange}–${cls.maxRange}`;
    card.innerHTML = `
      <div class="hc-top">
        <div>
          <div class="hc-name">${cls.name}${countSelected > 1 ? ` ×${countSelected}` : ''}</div>
          <div class="hc-role">${cls.role} &middot; Mov ${cls.mov} &middot; Rng ${rngStr} &middot; Vis ${cls.vision}</div>
        </div>
        <span class="weapon-chip">${WEAPON_SVG[cls.weapon]} ${WEAPON_TYPES[cls.weapon].label}</span>
      </div>
      <div class="hc-stats">
        <div><span>HP</span><strong>${cls.hp}</strong></div>
        <div><span>ATK</span><strong>${cls.atk}</strong></div>
        <div><span>SPD</span><strong>${cls.spd}</strong></div>
        <div><span>DEF</span><strong>${cls.def}</strong></div>
      </div>
      <div class="hc-trait"><strong>${cls.trait}:</strong> ${cls.traitDesc}</div>
    `;
    card.addEventListener('click', () => {
      if (squad.length >= MAX_HEROES) {
        sfx.cancel();
        return;
      }
      sfx.select();
      squad.push(id);
      renderDraft();
    });
    rosterEl.appendChild(card);
  }
}

// ========== BATTLE SETUP ==========
function startNewBattle(resetLevels = true) {
  const prevBlueLevels = {};
  const prevRedLevels = {};
  if (!resetLevels) {
    app.units.forEach((u) => {
      if (u.team === 'blue') prevBlueLevels[u.slotIndex] = u.level;
      else prevRedLevels[u.slotIndex] = u.level;
    });
  }

  app.units = [];
  // Strictly enforce MAX_HEROES = 3 soldiers per side
  app.draftBlue.slice(0, MAX_HEROES).forEach((classId, idx) => {
    const h = createHeroInstance(classId, 'blue', idx, null, resetLevels ? 1 : (prevBlueLevels[idx] || 1));
    h.x = app.level.blueSpawns[idx].x;
    h.y = app.level.blueSpawns[idx].y;
    app.units.push(h);
  });
  app.draftRed.slice(0, MAX_HEROES).forEach((classId, idx) => {
    const h = createHeroInstance(classId, 'red', idx, null, resetLevels ? 1 : (prevRedLevels[idx] || 1));
    h.x = app.level.redSpawns[idx].x;
    h.y = app.level.redSpawns[idx].y;
    app.units.push(h);
  });

  app.currentTeam = 'blue';
  app.viewerTeam = 'blue';
  app.exploredByTeam = { blue: new Set(), red: new Set() };
  app.spottedEnemyIds = new Set();
  app.turn = 1;
  app.phase = 'idle';
  app.selectedUnit = null;
  app.reachableTiles = null;
  app.attackPreviewTiles = null;
  app.healPreviewTiles = null;
  app.previewPath = null;
  app.showDanger = false;
  app.damageDealt = {};
  app.kos = {};

  $('btn-danger').setAttribute('aria-pressed', 'false');
  $('btn-sync-code').classList.toggle('hidden', app.mode !== 'code');
  closeInspector();

  updateVision(false);
  updateHud();
  updateDangerZone();
  showScreen('battle');
  requestAnimationFrame(() => {
    centerCameraOnTeam(app.currentTeam);
  });
  triggerTurnBanner();
}

function updateVision(notifyContacts = true) {
  app.viewerTeam = app.mode === 'ai' ? 'blue' : app.currentTeam;
  app.visibleTiles = computeTeamVision(app.viewerTeam, app.units, app.level);
  const explored = app.exploredByTeam[app.viewerTeam];
  for (const k of app.visibleTiles) explored.add(k);
  app.exploredTiles = explored;

  if (notifyContacts) {
    let newlySpotted = 0;
    for (const u of app.units) {
      if (!u.alive || u.team === app.viewerTeam) continue;
      if (app.visibleTiles.has(`${u.x},${u.y}`) && !app.spottedEnemyIds.has(u.id)) {
        app.spottedEnemyIds.add(u.id);
        newlySpotted += 1;
        app.renderer.addFloater(u.x, u.y, 'CONTACT!', '#fbbf24', true);
      }
    }
    if (newlySpotted > 0) {
      sfx.contact();
      showToast(newlySpotted > 1 ? `CONTACT! ${newlySpotted} hostiles spotted.` : 'CONTACT! Hostile spotted.');
    }
  } else {
    for (const u of app.units) {
      if (u.alive && u.team !== app.viewerTeam && app.visibleTiles.has(`${u.x},${u.y}`)) {
        app.spottedEnemyIds.add(u.id);
      }
    }
  }
}

function centerCameraOnTeam(team) {
  const alive = app.units.filter((u) => u.alive && u.team === team);
  if (!alive.length) return;
  const avgX = alive.reduce((s, u) => s + u.x, 0) / alive.length;
  const avgY = alive.reduce((s, u) => s + u.y, 0) / alive.length;
  app.renderer.centerOnTile(avgX, avgY);
}

function openInspector(terrainOnly = false) {
  const panel = $('inspector-panel');
  panel.classList.add('is-open');
  panel.classList.toggle('is-terrain-only', terrainOnly);
}

function closeInspector() {
  const panel = $('inspector-panel');
  panel.classList.remove('is-open', 'is-terrain-only');
}

function updateHud() {
  const lv = app.level;
  $('hud-map-name').textContent = lv.name;
  $('hud-map-detail').textContent = `Turn ${app.turn} · ${lv.biome.name} · #${lv.seed}`;
  $('mutator-title').textContent = lv.mutator.name;
  $('mutator-desc').textContent = lv.mutator.desc;

  const blueAlive = app.units.filter((u) => u.alive && u.team === 'blue').length;
  const redAlive = app.units.filter((u) => u.alive && u.team === 'red').length;

  const pill = $('hud-turn-pill');
  pill.className = `turn-indicator ${app.currentTeam === 'blue' ? 'turn-blue' : 'turn-red'}`;
  $('hud-turn-label').textContent = app.currentTeam === 'blue' ? 'Alpha Turn' : 'Hostile Turn';
  $('hud-alive-counts').textContent = `${blueAlive} vs ${redAlive}`;

  // Data Relay status line
  const holders = app.units.filter((u) => u.alive && u.shrineTurns > 0);
  if (holders.length) {
    $('shrine-status').textContent = holders
      .map((h) => `${h.name} hacking Relay (${h.shrineTurns}/2)`)
      .join(' · ');
  } else {
    $('shrine-status').textContent = 'Data Relay: Unsecured';
  }
}

function updateUnitInspector(unit) {
  if (!unit) {
    $('unit-card-empty').classList.remove('hidden');
    $('unit-card-body').classList.add('hidden');
    return;
  }
  const cls = HERO_CLASSES[unit.classId];
  const prim = unit.weapons?.[0];
  const ammoLabel = prim && prim.maxAmmo !== null ? ` · ${prim.ammo}/${prim.maxAmmo}` : '';
  $('unit-card-empty').classList.add('hidden');
  $('unit-card-body').classList.remove('hidden');
  $('uc-name').textContent = unit.name;
  $('uc-class').textContent = `${unit.displayClass || cls.name} · R${unit.level}${ammoLabel}${unit.acted ? ' · Done' : ''}`;
  const badge = $('uc-team-badge');
  badge.textContent = unit.team === 'blue' ? 'Alpha' : 'Alien';
  badge.className = `team-badge ${unit.team === 'blue' ? 'badge-blue' : 'badge-red'}`;

  $('uc-hp-text').textContent = `${unit.hp} / ${unit.maxHp}`;
  const fill = $('uc-hp-fill');
  fill.style.width = `${Math.max(0, (unit.hp / unit.maxHp) * 100)}%`;
  fill.style.background = unit.team === 'blue' ? '#38bdf8' : '#4ade80';

  $('uc-atk').textContent = unit.atk;
  $('uc-skl').textContent = unit.skl;
  $('uc-spd').textContent = unit.spd;
  $('uc-def').textContent = unit.def;
  $('uc-res').textContent = unit.res;
  $('uc-mov').textContent = cls.mov;

  $('uc-weapon-icon').innerHTML = `${WEAPON_SVG[prim?.type || cls.weapon]} ${prim?.name || WEAPON_TYPES[cls.weapon].label}`;
  $('uc-trait-name').textContent = cls.trait;
  $('uc-trait-desc').textContent = cls.traitDesc;
}

function updateTerrainInspector(x, y) {
  const t = getTerrainAt(app.level, x, y);
  if (!t) return;
  $('tc-name').textContent = t.name;
  $('tc-coords').textContent = `${x}, ${y}`;
  $('tc-def').textContent = `+${t.def}`;
  const avo = t.avo + (app.level.mutator?.id === 'mist' && t.id === 'forest' ? 10 : 0);
  $('tc-avo').textContent = `+${avo}%`;
  const extra = [];
  if (t.coverPenalty > 0) extra.push(`Cover -${t.coverPenalty}%`);
  if (t.heal > 0) extra.push(`Heal +${t.heal + (app.level.mutator?.id === 'blessed' ? 3 : 0)}`);
  if (t.atkBonus > 0) extra.push(`Atk +${t.atkBonus}`);
  if (t.opaque) extra.push('Blocks LoS');
  if (t.id === 'shrine') extra.push('Hack 2t');
  $('tc-extra').textContent = extra.join(' · ');
}

function updateDangerZone() {
  const enemy = app.currentTeam === 'blue' ? 'red' : 'blue';
  app.dangerZone = getTeamDangerZone(enemy, app.units, app.level, app.visibleTiles);
}

function toggleDangerZone() {
  sfx.select();
  app.showDanger = !app.showDanger;
  $('btn-danger').setAttribute('aria-pressed', String(app.showDanger));
  if (app.showDanger) updateDangerZone();
}

function showToast(msg, ms = 2200) {
  const el = $('battle-toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(app.toastTimer);
  app.toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function triggerTurnBanner() {
  const banner = $('turn-banner');
  banner.classList.remove('hidden', 'is-red');
  if (app.currentTeam === 'red') banner.classList.add('is-red');
  $('turn-banner-text').textContent = app.currentTeam === 'blue' ? 'ALPHA TURN' : 'HOSTILE TURN';
  $('turn-banner-sub').textContent = `Turn ${app.turn}`;
  banner.style.animation = 'none';
  banner.offsetHeight;
  banner.style.animation = '';
  sfx.turnBanner(app.currentTeam === 'blue');
  setTimeout(() => banner.classList.add('hidden'), 1250);
}

// ========== INPUT HANDLING ==========
function bindCanvasEvents(canvas) {
  const pointers = new Map(); // pointerId -> { x, y }
  let startX = 0;
  let startY = 0;
  let isDragging = false;
  let hadPinch = false;
  let lastPinchDist = 0;
  const DRAG_THRESHOLD = 8;

  canvas.addEventListener('pointerdown', (e) => {
    if (app.screen !== 'battle' || e.button === 2) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      startX = e.clientX;
      startY = e.clientY;
      isDragging = false;
      hadPinch = false;
    } else if (pointers.size === 2) {
      hadPinch = true;
      isDragging = true;
      const [p1, p2] = [...pointers.values()];
      lastPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (app.screen !== 'battle') return;

    if (pointers.has(e.pointerId)) {
      const prev = pointers.get(e.pointerId);
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // 2-finger pinch-to-zoom
      if (pointers.size === 2) {
        const [p1, p2] = [...pointers.values()];
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        if (lastPinchDist > 8 && dist > 8) {
          app.renderer.zoomBy(dist / lastPinchDist, midX, midY);
        }
        lastPinchDist = dist;
        return;
      }

      // 1-finger drag-to-pan
      if (pointers.size === 1 && !hadPinch) {
        const movedTotal = Math.hypot(e.clientX - startX, e.clientY - startY);
        if (!isDragging && movedTotal > DRAG_THRESHOLD && app.renderer.canPan()) {
          isDragging = true;
          try { canvas.setPointerCapture(e.pointerId); } catch {}
        }
        if (isDragging) {
          app.renderer.panBy(dx, dy);
          return;
        }
      }
    }

    if (e.pointerType === 'touch') return;
    const tile = app.renderer.screenToTile(e.clientX, e.clientY);
    if (!tile) {
      app.hoverTile = null;
      app.previewPath = null;
      return;
    }
    const changed = !app.hoverTile || app.hoverTile.x !== tile.x || app.hoverTile.y !== tile.y;
    app.hoverTile = tile;
    if (changed) {
      updateTerrainInspector(tile.x, tile.y);
      const occ = getUnitAt(app.units, tile.x, tile.y);
      if (occ && isEnemyVisible(occ, app.viewerTeam, app.visibleTiles)) {
        updateUnitInspector(occ);
      } else if (app.selectedUnit) {
        updateUnitInspector(app.selectedUnit);
      }

      if (app.phase === 'selected' && app.reachableTiles) {
        const entry = app.reachableTiles.get(`${tile.x},${tile.y}`);
        app.previewPath = entry ? entry.path : null;
      } else {
        app.previewPath = null;
      }
    }
  });

  const finishPointer = (e, cancelled = false) => {
    if (!pointers.has(e.pointerId)) return;
    const wasMulti = pointers.size > 1 || hadPinch;
    const wasDrag = isDragging;
    pointers.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch {}

    if (pointers.size === 0) {
      isDragging = false;
      hadPinch = false;
      lastPinchDist = 0;
    } else if (pointers.size === 1) {
      const [rem] = [...pointers.values()];
      startX = rem.x;
      startY = rem.y;
      lastPinchDist = 0;
    }

    if (cancelled || wasDrag || wasMulti || app.screen !== 'battle') return;
    if (app.phase === 'animating' || app.phase === 'gameover') return;
    if (app.mode === 'ai' && app.currentTeam === 'red') return;
    const tile = app.renderer.screenToTile(e.clientX, e.clientY);
    if (!tile) return;
    app.hoverTile = tile;
    updateTerrainInspector(tile.x, tile.y);
    handleTileClick(tile.x, tile.y);
  };

  canvas.addEventListener('pointerup', (e) => finishPointer(e, false));
  canvas.addEventListener('pointercancel', (e) => finishPointer(e, true));

  // Mouse wheel / trackpad pinch zooms smoothly (scrolling back/down zooms out to full map)
  canvas.addEventListener('wheel', (e) => {
    if (app.screen !== 'battle') return;
    e.preventDefault();
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2 && app.renderer.canPan()) {
      app.renderer.panBy(-e.deltaX, 0);
      return;
    }
    const factor = Math.exp(-e.deltaY * 0.0022);
    app.renderer.zoomBy(factor, e.clientX, e.clientY);
  }, { passive: false });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (app.phase === 'action') undoMove();
    else if (app.phase === 'selected') deselectUnit();
  });
}

function bindKeyboardEvents() {
  window.addEventListener('keydown', (e) => {
    if (app.screen !== 'battle') return;
    if (e.key === 'd' || e.key === 'D') toggleDangerZone();
    if (e.key === 'Escape') {
      if (!$('modal-forecast').classList.contains('hidden')) {
        $('modal-forecast').classList.add('hidden');
        app.pendingForecast = null;
      } else if (app.phase === 'action') {
        undoMove();
      } else if (app.phase === 'selected') {
        deselectUnit();
      }
    }
  });
}

async function handleTileClick(x, y) {
  const rawUnit = getUnitAt(app.units, x, y);
  const clickedUnit = rawUnit && isEnemyVisible(rawUnit, app.viewerTeam, app.visibleTiles) ? rawUnit : null;

  if (app.phase === 'idle') {
    if (clickedUnit && clickedUnit.team === app.currentTeam && !clickedUnit.acted) {
      selectUnit(clickedUnit);
    } else if (clickedUnit) {
      sfx.hover();
      updateUnitInspector(clickedUnit);
      openInspector(false, clickedUnit.y);
    } else {
      sfx.hover();
      updateUnitInspector(null);
      updateTerrainInspector(x, y);
      openInspector(true, y);
    }
    return;
  }

  if (app.phase === 'selected') {
    const unit = app.selectedUnit;
    // Clicking another unacted friendly unit switches selection
    if (clickedUnit && clickedUnit.team === app.currentTeam && !clickedUnit.acted && clickedUnit.id !== unit.id) {
      selectUnit(clickedUnit);
      return;
    }

    // Quick-Attack: clicking a spotted enemy reachable from current position or reachable tile
    if (clickedUnit && clickedUnit.team !== app.currentTeam) {
      const attackTile = findBestAttackTile(unit, clickedUnit);
      if (attackTile) {
        await moveUnitAlongPath(unit, attackTile.path);
        app.movedDist = attackTile.path.length - 1;
        enterActionPhase(unit);
        openForecast(unit, clickedUnit);
        return;
      }
    }

    // Clicking a reachable movement tile moves soldier & updates Fog of War
    const moveEntry = app.reachableTiles?.get(`${x},${y}`);
    if (moveEntry) {
      await moveUnitAlongPath(unit, moveEntry.path);
      app.movedDist = moveEntry.path.length - 1;
      enterActionPhase(unit);
      return;
    }

    deselectUnit();
    return;
  }

  if (app.phase === 'action') {
    const unit = app.selectedUnit;
    if (clickedUnit && clickedUnit.team !== app.currentTeam) {
      const inAtk = getAttackCoordsFrom(unit, unit.x, unit.y).some((c) => c.x === x && c.y === y);
      if (inAtk) {
        openForecast(unit, clickedUnit);
        return;
      }
    }
    if (clickedUnit && clickedUnit.team === app.currentTeam && clickedUnit.id !== unit.id) {
      const cls = HERO_CLASSES[unit.classId];
      if (cls.healRange && clickedUnit.hp < clickedUnit.maxHp) {
        const d = manhattan(unit.x, unit.y, clickedUnit.x, clickedUnit.y);
        if (d >= 1 && d <= cls.healRange) {
          await executeHeal(unit, clickedUnit);
          return;
        }
      }
    }
    if (x === unit.x && y === unit.y) {
      sfx.select();
      finishUnitAction(unit);
      return;
    }
  }
}

function selectUnit(unit) {
  sfx.select();
  app.selectedUnit = unit;
  app.origPos = { x: unit.x, y: unit.y };
  app.movedDist = 0;
  app.phase = 'selected';
  app.pendingHealMode = false;
  app.reachableTiles = getReachableTiles(unit, app.units, app.level);
  const atkSet = new Set();
  for (const pos of app.reachableTiles.values()) {
    for (const c of getAttackCoordsFrom(unit, pos.x, pos.y)) {
      const k = `${c.x},${c.y}`;
      if (app.reachableTiles.has(k)) continue;
      const t = TERRAINS[app.level.grid[c.y][c.x]];
      if (!t || !t.passable) continue;
      const occ = getUnitAt(app.units, c.x, c.y);
      if (occ && occ.team === unit.team) continue;
      atkSet.add(k);
    }
  }
  app.attackPreviewTiles = [...atkSet].map((k) => {
    const [x, y] = k.split(',').map(Number);
    return { x, y };
  });
  app.healPreviewTiles = null;
  app.previewPath = null;
  $('unit-action-menu').classList.add('hidden');
  updateUnitInspector(unit);
  openInspector(false, unit.y);
}

function deselectUnit() {
  sfx.cancel();
  app.selectedUnit = null;
  app.origPos = null;
  app.reachableTiles = null;
  app.attackPreviewTiles = null;
  app.healPreviewTiles = null;
  app.previewPath = null;
  app.phase = 'idle';
  $('unit-action-menu').classList.add('hidden');
  closeInspector();
}

function findBestAttackTile(unit, enemy) {
  if (!app.reachableTiles) return null;
  const cls = HERO_CLASSES[unit.classId];
  let best = null;
  let bestScore = -999;
  for (const pos of app.reachableTiles.values()) {
    const d = manhattan(pos.x, pos.y, enemy.x, enemy.y);
    const usable = getUsableWeaponsForDist(unit, d).some((o) => o.usable);
    if (!usable) continue;
    const t = TERRAINS[app.level.grid[pos.y][pos.x]];
    const stayBonus = pos.x === unit.x && pos.y === unit.y ? 2 : 0;
    const score = t.def * 3 + t.avo * 0.2 + stayBonus + (cls.id === 'lancer' && pos.path.length - 1 >= 3 ? 3 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = pos;
    }
  }
  return best;
}

function enterActionPhase(unit) {
  app.phase = 'action';
  app.reachableTiles = null;
  app.previewPath = null;
  closeInspector();

  const atkCoords = getAttackCoordsFrom(unit, unit.x, unit.y);
  const enemiesInRange = atkCoords.filter((c) => {
    const occ = getUnitAt(app.units, c.x, c.y);
    return occ && occ.team !== unit.team && isEnemyVisible(occ, app.viewerTeam, app.visibleTiles);
  });

  const cls = HERO_CLASSES[unit.classId];
  const healCoords = cls.healRange ? getHealCoordsFrom(unit, unit.x, unit.y) : [];
  const injuredAllies = healCoords.filter((c) => {
    const occ = getUnitAt(app.units, c.x, c.y);
    return occ && occ.team === unit.team && occ.id !== unit.id && occ.hp < occ.maxHp;
  });

  const canReload = needsReload(unit);
  app.attackPreviewTiles = enemiesInRange.length ? atkCoords : null;
  app.healPreviewTiles = injuredAllies.length ? healCoords : null;

  $('btn-act-attack').classList.toggle('hidden', enemiesInRange.length === 0);
  $('btn-act-heal').classList.toggle('hidden', injuredAllies.length === 0);
  $('btn-act-reload').classList.toggle('hidden', !canReload);
  $('unit-action-menu').classList.remove('hidden');
  updateUnitInspector(unit);
}

function undoMove() {
  if (!app.selectedUnit || !app.origPos) return;
  sfx.cancel();
  app.selectedUnit.x = app.origPos.x;
  app.selectedUnit.y = app.origPos.y;
  updateVision(false);
  selectUnit(app.selectedUnit);
}

async function moveUnitAlongPath(unit, path) {
  if (!path || path.length <= 1) return;
  app.phase = 'animating';
  sfx.move();
  for (let i = 1; i < path.length; i++) {
    unit.x = path[i].x;
    unit.y = path[i].y;
    updateVision(true);
    await sleep(65);
  }
}

// ========== COMBAT & HEAL ==========
function updateForecastBar(prefix, unit, projHp) {
  const maxHp = Math.max(1, unit.maxHp);
  const beforePct = Math.max(0, Math.min(100, (unit.hp / maxHp) * 100));
  const afterPct = Math.max(0, Math.min(beforePct, (projHp / maxHp) * 100));
  const lossPct = Math.max(0, beforePct - afterPct);

  const remainEl = $(`${prefix}-hp-remain`);
  const lossEl = $(`${prefix}-hp-loss`);
  const afterEl = $(`${prefix}-hp-after`);

  remainEl.style.width = `${afterPct}%`;
  remainEl.classList.toggle('is-red', unit.team === 'red');

  lossEl.style.left = `${afterPct}%`;
  lossEl.style.width = `${lossPct}%`;
  lossEl.classList.toggle('is-lethal', projHp <= 0 && lossPct > 0);

  afterEl.classList.toggle('is-lethal', projHp <= 0);
}

function openForecast(attacker, defender, forcedWeaponIdx = null) {
  const fc = computeBattleForecast(
    attacker,
    defender,
    { x: attacker.x, y: attacker.y },
    app.level,
    app.movedDist,
    forcedWeaponIdx
  );
  app.pendingForecast = fc;

  $('fc-range-pill').textContent = `Rng ${fc.dist}`;
  const coverBadge = $('fc-cover-badge');
  if (fc.atk.cover && fc.atk.cover.penalty > 0) {
    coverBadge.textContent = fc.atk.cover.label;
    coverBadge.classList.remove('hidden');
  } else {
    coverBadge.classList.add('hidden');
  }

  // Render interactive Weapon Selector strip (switch weapons live!)
  const picker = $('fc-weapon-picker');
  picker.innerHTML = '';
  const allWeapons = attacker.weapons || [];
  allWeapons.forEach((w, idx) => {
    const inRange = fc.dist >= w.minRange && fc.dist <= w.maxRange;
    const hasAmmo = hasWeaponAmmo(w);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `weapon-opt-btn${idx === fc.atkWeaponIdx ? ' active' : ''}`;
    btn.disabled = !inRange || !hasAmmo;
    const ammoStr = w.maxAmmo === null ? '∞' : `${w.ammo}/${w.maxAmmo}`;
    btn.innerHTML = `
      <span>${w.name}</span>
      <span class="weapon-opt-ammo${!hasAmmo ? ' is-empty' : ''}">${!hasAmmo ? 'EMPTY' : !inRange ? `R${w.minRange}-${w.maxRange}` : ammoStr}</span>
    `;
    btn.addEventListener('click', () => {
      sfx.select();
      openForecast(attacker, defender, idx);
    });
    picker.appendChild(btn);
  });

  // Disable Fire confirm button if selected weapon has no ammo
  $('btn-fc-confirm').disabled = !hasWeaponAmmo(fc.atkWeapon);

  $('fc-atk-team').textContent = attacker.isAlien ? 'Alien' : 'Alpha Squad';
  $('fc-atk-name').textContent = attacker.name;
  $('fc-atk-class').textContent = `${fc.atkWeapon?.name || attacker.displayClass} (${fc.atk.dmgType})`;
  $('fc-atk-hp-before').textContent = attacker.hp;
  $('fc-atk-hp-after').textContent = fc.projAtkHp;
  updateForecastBar('fc-atk', attacker, fc.projAtkHp);
  $('fc-atk-dmg').textContent = `${fc.atk.dmg}${fc.atk.hits === 2 ? ' ×2' : ''}`;
  $('fc-atk-hit').textContent = `${fc.atk.hit}%`;
  $('fc-atk-crit').textContent = `${fc.atk.crit}%`;
  $('fc-atk-tri').innerHTML =
    fc.atk.tri === 1 ? '<span class="tri-adv">▲ Advantage</span>' :
    fc.atk.tri === -1 ? '<span class="tri-dis">▼ Disadvantage</span>' : '';

  $('fc-def-team').textContent = defender.isAlien ? 'Alien' : 'Alpha Squad';
  $('fc-def-name').textContent = defender.name;
  $('fc-def-class').textContent = `${defender.displayClass || HERO_CLASSES[defender.classId].name}`;
  $('fc-def-hp-before').textContent = defender.hp;
  $('fc-def-hp-after').textContent = fc.projDefHp;
  updateForecastBar('fc-def', defender, fc.projDefHp);

  if (fc.canCounter) {
    $('fc-def-metrics').classList.remove('hidden');
    $('fc-no-counter').classList.add('hidden');
    $('fc-def-dmg').textContent = `${fc.def.dmg}${fc.def.hits === 2 ? ' ×2' : ''}`;
    $('fc-def-hit').textContent = `${fc.def.hit}%`;
    $('fc-def-crit').textContent = `${fc.def.crit}%`;
    $('fc-def-tri').innerHTML =
      fc.def.tri === 1 ? '<span class="tri-adv">▲ Advantage</span>' :
      fc.def.tri === -1 ? '<span class="tri-dis">▼ Disadvantage</span>' : '';
  } else {
    $('fc-def-metrics').classList.add('hidden');
    $('fc-no-counter').classList.remove('hidden');
    $('fc-def-tri').innerHTML = '';
  }

  $('fc-lethal-banner').classList.toggle('hidden', !fc.lethal);
  $('modal-forecast').classList.remove('hidden');
}

async function executeReload(unit) {
  app.phase = 'animating';
  $('unit-action-menu').classList.add('hidden');
  app.attackPreviewTiles = null;
  app.healPreviewTiles = null;
  sfx.reload();
  reloadUnitWeapons(unit);
  app.renderer.spawnBurst(unit.x, unit.y, '#fbbf24', 10);
  app.renderer.addFloater(unit.x, unit.y, 'RELOADED', '#fde68a', false);
  await sleep(320);
  finishUnitAction(unit);
}

async function executeCombatSequence(fc) {
  app.phase = 'animating';
  $('unit-action-menu').classList.add('hidden');
  app.attackPreviewTiles = null;
  app.healPreviewTiles = null;

  const { attacker, defender } = fc;
  const result = resolveCombat(fc);

  for (const ev of result.events) {
    const actor = ev.side === 'atk' ? attacker : defender;
    const victim = ev.side === 'atk' ? defender : attacker;
    const usedWep = ev.side === 'atk' ? fc.atkWeapon : fc.defWeapon;
    const wepType = usedWep?.type || HERO_CLASSES[actor.classId].weapon;

    const dx = victim.x - actor.x;
    const dy = victim.y - actor.y;
    const len = Math.hypot(dx, dy) || 1;

    if (wepType === 'sword') {
      app.renderer.setUnitOffset(actor.id, (dx / len) * 18, (dy / len) * 18, 0);
      await sleep(110);
      app.renderer.clearUnitOffset(actor.id);
    } else {
      app.renderer.projectiles.push({
        ax: app.renderer.tileCenter(actor.x, actor.y).x,
        ay: app.renderer.tileCenter(actor.x, actor.y).y,
        bx: app.renderer.tileCenter(victim.x, victim.y).x,
        by: app.renderer.tileCenter(victim.x, victim.y).y,
        type: wepType,
        isAlien: actor.isAlien,
        t: 0,
        duration: 0.19,
      });
      await sleep(180);
    }

    if (ev.isHit) {
      sfx.hit(wepType, ev.isCrit);
      app.renderer.setUnitOffset(victim.id, (dx / len) * 6, (dy / len) * 6, 0.75);
      app.renderer.shake(ev.isCrit ? 10 : 4, ev.isCrit ? 0.28 : 0.14);
      app.renderer.spawnBurst(victim.x, victim.y, ev.isCrit ? '#facc15' : '#ef4444', ev.isCrit ? 20 : 10);
      app.renderer.addFloater(
        victim.x,
        victim.y,
        ev.isCrit ? `CRIT ${ev.dmg}!` : `-${ev.dmg}`,
        ev.isCrit ? '#fde047' : '#fff5f0',
        ev.isCrit
      );
      app.damageDealt[actor.id] = (app.damageDealt[actor.id] || 0) + ev.dmg;
    } else {
      sfx.miss();
      app.renderer.addFloater(victim.x, victim.y, 'MISS', '#cbd5e1', false);
    }

    attacker.hp = ev.atkHpAfter;
    defender.hp = ev.defHpAfter;
    updateUnitInspector(attacker);
    await sleep(180);
    app.renderer.clearUnitOffset(victim.id);
    await sleep(160);
  }

  // Handle defeats + XP
  if (result.defDefeated) {
    defender.alive = false;
    defender.shrineTurns = 0;
    app.kos[attacker.id] = (app.kos[attacker.id] || 0) + 1;
    app.renderer.spawnBurst(defender.x, defender.y, '#e2e8f0', 18);
    app.renderer.addFloater(defender.x, defender.y, 'DEFEATED', '#fca5a5', true);
    const lvl = applyLevelUpIfReady(attacker, 65);
    if (lvl) {
      app.renderer.addFloater(attacker.x, attacker.y, `LVL ${lvl}!`, '#fde047', true);
    }
    await sleep(260);
  } else {
    applyLevelUpIfReady(attacker, 25);
  }

  if (result.atkDefeated) {
    attacker.alive = false;
    attacker.shrineTurns = 0;
    app.kos[defender.id] = (app.kos[defender.id] || 0) + 1;
    app.renderer.spawnBurst(attacker.x, attacker.y, '#e2e8f0', 18);
    app.renderer.addFloater(attacker.x, attacker.y, 'DEFEATED', '#fca5a5', true);
    await sleep(260);
  }

  updateDangerZone();
  if (checkVictory()) return;
  finishUnitAction(attacker);
}

async function executeHeal(healer, target) {
  app.phase = 'animating';
  $('unit-action-menu').classList.add('hidden');
  app.attackPreviewTiles = null;
  app.healPreviewTiles = null;

  const amt = getHealAmount(healer, target);
  app.renderer.spawnProjectile(healer, target, 'staff', 0.24);
  await sleep(200);
  sfx.heal();
  target.hp = Math.min(target.maxHp, target.hp + amt);
  app.renderer.spawnBurst(target.x, target.y, '#86efac', 14);
  app.renderer.addFloater(target.x, target.y, `+${amt}`, '#bbf7d0', true);
  const lvl = applyLevelUpIfReady(healer, 40);
  if (lvl) app.renderer.addFloater(healer.x, healer.y, `LVL ${lvl}!`, '#fde047', true);
  await sleep(280);
  finishUnitAction(healer);
}

function finishUnitAction(unit) {
  unit.acted = true;
  // Reset shrine progress if a unit stepped off a shrine
  const tId = app.level.grid[unit.y][unit.x];
  if (tId !== 'shrine') unit.shrineTurns = 0;

  app.selectedUnit = null;
  app.origPos = null;
  app.reachableTiles = null;
  app.attackPreviewTiles = null;
  app.healPreviewTiles = null;
  app.previewPath = null;
  app.phase = 'idle';
  $('unit-action-menu').classList.add('hidden');
  updateHud();
  updateDangerZone();

  const remaining = app.units.filter((u) => u.alive && u.team === app.currentTeam && !u.acted);
  if (remaining.length === 0) {
    setTimeout(() => {
      if (app.phase !== 'gameover' && app.screen === 'battle') {
        endCurrentTurn();
      }
    }, 340);
  }
}

// ========== TURN MANAGEMENT ==========
function endCurrentTurn() {
  if (app.phase === 'gameover') return;
  deselectUnit();

  app.currentTeam = app.currentTeam === 'blue' ? 'red' : 'blue';
  if (app.currentTeam === 'blue') app.turn += 1;

  // Refresh units of incoming team & process Fort/Shrine turn-start effects
  let shrineWinner = null;
  for (const u of app.units) {
    if (!u.alive || u.team !== app.currentTeam) continue;
    u.acted = false;
    const tId = app.level.grid[u.y][u.x];
    const t = TERRAINS[tId];

    // Fort / Shrine healing
    if (t.heal > 0 && u.hp < u.maxHp) {
      const healAmt = Math.min(u.maxHp - u.hp, t.heal + (app.level.mutator?.id === 'blessed' ? 3 : 0));
      u.hp += healAmt;
      app.renderer.addFloater(u.x, u.y, `+${healAmt}`, '#86efac', false);
    }

    // Shrine capture timer (hold for 2 turn starts)
    if (tId === 'shrine') {
      u.shrineTurns += 1;
      if (u.shrineTurns >= 2) {
        shrineWinner = app.currentTeam;
      } else {
        showToast(`${u.name} hacking Data Relay (${u.shrineTurns}/2)! Hold next turn to win.`);
      }
    } else {
      u.shrineTurns = 0;
    }
  }

  updateVision(false);
  updateHud();
  updateDangerZone();

  if (shrineWinner) {
    showVictory(shrineWinner, 'Data Relay secured for 2 consecutive turns!');
    return;
  }

  // Handle mode-specific turn transition
  if (app.mode === 'local') {
    const crest = $('handoff-crest');
    crest.className = `handoff-crest ${app.currentTeam === 'red' ? 'is-red' : ''}`;
    $('handoff-title').textContent = app.currentTeam === 'blue' ? 'Alpha Squad Turn' : 'Hostile Squad Turn';
    $('handoff-sub').textContent = `Pass the device to ${app.currentTeam === 'blue' ? 'Player 1' : 'Player 2'} before revealing their Fog of War.`;
    $('modal-handoff').classList.remove('hidden');
    centerCameraOnTeam(app.currentTeam);
  } else if (app.mode === 'code') {
    triggerTurnBanner();
    openCodeModal('share', 'Turn complete! Send this link or code to your opponent.');
  } else if (app.mode === 'ai' && app.currentTeam === 'red') {
    triggerTurnBanner();
    setTimeout(() => runAiTurn(), 650);
  } else {
    centerCameraOnTeam(app.currentTeam);
    triggerTurnBanner();
  }
}

async function runAiTurn() {
  if (app.screen !== 'battle' || app.phase === 'gameover') return;
  const aiUnits = app.units.filter((u) => u.alive && u.team === 'red');

  for (const unit of aiUnits) {
    if (!unit.alive || app.phase === 'gameover') continue;
    app.selectedUnit = unit;
    // Only pan camera to AI soldier if it is currently spotted in player Fog of War
    if (isEnemyVisible(unit, app.viewerTeam, app.visibleTiles)) {
      app.renderer.centerOnTile(unit.x, unit.y);
      updateUnitInspector(unit);
    }
    await sleep(220);

    const decision = chooseAiAction(unit, app.units, app.level);
    await moveUnitAlongPath(unit, decision.path);
    app.movedDist = decision.path.length - 1;

    if (decision.action === 'attack' && decision.target && decision.target.alive) {
      app.renderer.centerOnTile(decision.target.x, decision.target.y);
      const fc = computeBattleForecast(
        unit,
        decision.target,
        { x: unit.x, y: unit.y },
        app.level,
        app.movedDist,
        decision.weaponIdx
      );
      await executeCombatSequence(fc);
    } else if (decision.action === 'heal' && decision.target && decision.target.alive) {
      await executeHeal(unit, decision.target);
    } else if (decision.action === 'reload') {
      await executeReload(unit);
    } else {
      finishUnitAction(unit);
    }

    if (app.phase === 'gameover') return;
    await sleep(220);
  }
}

// ========== VICTORY ==========
function checkVictory() {
  const blueAlive = app.units.filter((u) => u.alive && u.team === 'blue').length;
  const redAlive = app.units.filter((u) => u.alive && u.team === 'red').length;
  if (redAlive === 0) {
    showVictory('blue', 'All 3 alien contacts neutralized!');
    return true;
  }
  if (blueAlive === 0) {
    showVictory('red', 'All 3 Alpha soldiers lost in action.');
    return true;
  }
  return false;
}

function showVictory(winner, reason) {
  app.phase = 'gameover';
  const blueWon = winner === 'blue';
  if (blueWon || app.mode === 'local' || app.mode === 'code') sfx.victory();
  else sfx.defeat();

  $('result-badge').textContent = app.mode === 'ai' ? (blueWon ? 'Mission Complete' : 'Squad Lost') : 'Match Complete';
  $('result-title').textContent = blueWon ? 'Alpha Squad Prevails!' : 'Aliens Overrun Sector!';
  $('result-reason').textContent = reason;

  let mvp = app.units.find((u) => u.team === winner) || app.units[0];
  let topScore = -1;
  for (const u of app.units) {
    const score = (app.kos[u.id] || 0) * 100 + (app.damageDealt[u.id] || 0);
    if (score > topScore) {
      topScore = score;
      mvp = u;
    }
  }
  const survivors = app.units.filter((u) => u.alive && u.team === winner).length;
  $('result-stats').innerHTML = `
    <div class="res-stat"><strong>${app.turn}</strong><span>Turns</span></div>
    <div class="res-stat"><strong>${survivors} / ${MAX_HEROES}</strong><span>Survivors</span></div>
    <div class="res-stat"><strong>${mvp ? mvp.name : '—'}</strong><span>MVP</span></div>
  `;
  $('modal-result').classList.remove('hidden');
}

// ========== ONLINE TURN CODE (ASYNC 2P) ==========
function exportTurnCodePayload() {
  return {
    v: 3,
    seed: app.seed,
    biome: app.level.biome.id,
    team: app.currentTeam,
    turn: app.turn,
    units: app.units.map((u) => ({
      c: u.classId,
      t: u.team,
      i: u.slotIndex,
      l: u.level,
      hp: u.hp,
      x: u.x,
      y: u.y,
      a: u.alive ? 1 : 0,
      st: u.shrineTurns || 0,
      am: (u.weapons || []).map((w) => w.ammo),
    })),
  };
}

function loadTurnCodePayload(p) {
  app.mode = 'code';
  app.seed = p.seed;
  app.level = generateLevel(p.seed, p.biome || null);
  app.currentTeam = p.team === 'red' ? 'red' : 'blue';
  app.viewerTeam = app.currentTeam;
  app.exploredByTeam = { blue: new Set(), red: new Set() };
  app.spottedEnemyIds = new Set();
  app.turn = p.turn || 1;
  app.units = p.units.slice(0, MAX_HEROES * 2).map((u) => {
    const h = createHeroInstance(u.c, u.t, u.i, null, u.l || 1);
    h.hp = Math.max(0, Math.min(h.maxHp, u.hp));
    h.x = u.x;
    h.y = u.y;
    h.alive = u.a === 1 && h.hp > 0;
    h.shrineTurns = u.st || 0;
    h.acted = false;
    if (Array.isArray(u.am)) {
      h.weapons.forEach((w, idx) => {
        if (w.maxAmmo !== null && typeof u.am[idx] === 'number') {
          w.ammo = Math.max(0, Math.min(w.maxAmmo, u.am[idx]));
        }
      });
    }
    return h;
  });
  app.phase = 'idle';
  app.selectedUnit = null;
  $('btn-sync-code').classList.remove('hidden');
  updateVision(false);
  updateHud();
  updateDangerZone();
  showScreen('battle');
  requestAnimationFrame(() => centerCameraOnTeam(app.currentTeam));
  triggerTurnBanner();
}

function openCodeModal(kind = 'share', customDesc = null) {
  $('code-feedback').textContent = '';
  $('code-feedback').style.color = '#34d399';
  if (kind === 'share') {
    const code = encodeStateCode(exportTurnCodePayload());
    const url = `${location.origin}${location.pathname}#code=${code}`;
    $('code-modal-title').textContent = `Share ${app.currentTeam === 'blue' ? 'Alpha' : 'Hostile'} Turn Link`;
    $('code-modal-desc').textContent = customDesc || 'Send this link to your opponent. Opening it continues the exact randomized sector.';
    $('code-textarea').value = url;
    $('btn-code-copy').classList.remove('hidden');
    $('btn-code-load').classList.add('hidden');
  } else {
    $('code-modal-title').textContent = 'Paste Turn Code or Link';
    $('code-modal-desc').textContent = 'Paste the link or code your opponent sent you to load your turn.';
    $('code-textarea').value = '';
    $('btn-code-copy').classList.add('hidden');
    $('btn-code-load').classList.remove('hidden');
  }
  $('modal-code').classList.remove('hidden');
}

// Start!
init();
