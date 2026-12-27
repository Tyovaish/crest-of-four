// High-DPI Hexagonal Canvas XCOM Tactical Renderer
// Features odd-r pointy-top hexes, armored vehicles, alien species sprites, Fog of War, LoS walls,
// directional cover line-of-fire tracer, pan/pinch/wheel zoom, ammo pips, and flashing HP previews

import { GRID_COLS, GRID_ROWS, HERO_CLASSES } from './data.js';
import {
  SQRT3,
  hexToLocalPixel,
  localPixelToHex,
  getHexBoardUnitBounds,
  traceHexPath,
} from './hex.js';

export class TacticalRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.hexSize = 36;
    this.baseHexSize = 36;
    this.fitHexSize = 24;
    this.zoom = 1;
    this.minZoom = 0.4;
    this.maxZoom = 1.65;
    this.offsetX = 0; // screen X of hex (0,0) center
    this.offsetY = 0; // screen Y of hex (0,0) center
    this.width = 640;
    this.height = 512;
    this.dpr = window.devicePixelRatio || 1;
    this.time = 0;
    this._bounds = getHexBoardUnitBounds();
    this._hasLayout = false;

    this.floaters = [];
    this.particles = [];
    this.projectiles = [];
    this.shakeTime = 0;
    this.shakeAmp = 0;
    this.unitVisualOffsets = new Map();

    this.resize();
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(this.canvas.parentElement);
    }
  }

  // Backward-compatible alias used by camera math
  get tileSize() {
    return this.hexSize * SQRT3;
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    // Remember which hex coordinate is currently at screen center
    const prevHex = this.hexSize || 30;
    const prevCenterLocalX = this._hasLayout ? (this.width / 2 - this.offsetX) / prevHex : this._bounds.w / 2 + this._bounds.minX;
    const prevCenterLocalY = this._hasLayout ? (this.height / 2 - this.offsetY) / prevHex : this._bounds.h / 2 + this._bounds.minY;

    const w = rect.width;
    const h = rect.height;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const backingW = Math.max(1, Math.round(w * this.dpr));
    const backingH = Math.max(1, Math.round(h * this.dpr));
    if (this.canvas.width !== backingW || this.canvas.height !== backingH) {
      this.canvas.width = backingW;
      this.canvas.height = backingH;
    }
    this.width = w;
    this.height = h;

    const isPortraitOrNarrow = w < 640 || h > w * 1.05;
    const pad = isPortraitOrNarrow ? 6 : 18;
    const fitW = (w - pad * 2) / this._bounds.w;
    const fitH = (h - pad * 2) / this._bounds.h;
    this.fitHexSize = Math.max(14, Math.min(fitW, fitH));

    if (isPortraitOrNarrow) {
      // Fill screen height generously so hexes are large & scrollable horizontally
      this.baseHexSize = Math.max(36, Math.min(54, fitH));
    } else {
      this.baseHexSize = this.fitHexSize;
    }

    this.minZoom = Math.min(1, this.fitHexSize / this.baseHexSize);
    this.maxZoom = isPortraitOrNarrow ? 1.55 : 2.0;
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom));
    this.hexSize = this.baseHexSize * this.zoom;
    this._pad = pad;

    if (this._hasLayout) {
      this.offsetX = w / 2 - prevCenterLocalX * this.hexSize;
      this.offsetY = h / 2 - prevCenterLocalY * this.hexSize;
    } else {
      this.centerBoard();
      this._hasLayout = true;
    }
    this.clampCamera();
  }

  centerBoard() {
    const b = this._bounds;
    this.offsetX = (this.width - b.w * this.hexSize) / 2 - b.minX * this.hexSize;
    this.offsetY = (this.height - b.h * this.hexSize) / 2 - b.minY * this.hexSize;
  }

  setZoom(nextZoom, clientX = null, clientY = null) {
    const clamped = Math.max(this.minZoom, Math.min(this.maxZoom, nextZoom));
    if (Math.abs(clamped - this.zoom) < 0.0005) return;

    const rect = this.canvas.getBoundingClientRect();
    let pivotX = this.width / 2;
    let pivotY = this.height / 2;
    if (clientX !== null && clientY !== null && rect.width > 0 && rect.height > 0) {
      pivotX = (clientX - rect.left) * (this.width / rect.width);
      pivotY = (clientY - rect.top) * (this.height / rect.height);
    }

    const localX = (pivotX - this.offsetX) / this.hexSize;
    const localY = (pivotY - this.offsetY) / this.hexSize;

    this.zoom = clamped;
    this.hexSize = this.baseHexSize * this.zoom;

    this.offsetX = pivotX - localX * this.hexSize;
    this.offsetY = pivotY - localY * this.hexSize;
    this.clampCamera();
  }

  zoomBy(factor, clientX = null, clientY = null) {
    this.setZoom(this.zoom * factor, clientX, clientY);
  }

  canPan() {
    const b = this._bounds;
    return b.w * this.hexSize > this.width + 1 || b.h * this.hexSize > this.height + 1;
  }

  clampCamera() {
    const pad = this._pad ?? 6;
    const b = this._bounds;
    const bw = b.w * this.hexSize;
    const bh = b.h * this.hexSize;

    if (bw <= this.width - pad * 2) {
      this.offsetX = (this.width - bw) / 2 - b.minX * this.hexSize;
    } else {
      const maxOffX = pad - b.minX * this.hexSize;
      const minOffX = this.width - pad - (b.minX + b.w) * this.hexSize;
      this.offsetX = Math.max(minOffX, Math.min(maxOffX, this.offsetX));
    }

    if (bh <= this.height - pad * 2) {
      this.offsetY = (this.height - bh) / 2 - b.minY * this.hexSize;
    } else {
      const maxOffY = pad - b.minY * this.hexSize;
      const minOffY = this.height - pad - (b.minY + b.h) * this.hexSize;
      this.offsetY = Math.max(minOffY, Math.min(maxOffY, this.offsetY));
    }
  }

  panBy(dx, dy) {
    this.offsetX += dx;
    this.offsetY += dy;
    this.clampCamera();
  }

  centerOnTile(tx, ty) {
    const loc = hexToLocalPixel(tx, ty, this.hexSize);
    this.offsetX = this.width / 2 - loc.x;
    this.offsetY = this.height / 2 - loc.y;
    this.clampCamera();
  }

  tileCenter(x, y) {
    const loc = hexToLocalPixel(x, y, this.hexSize);
    return { x: this.offsetX + loc.x, y: this.offsetY + loc.y };
  }

  screenToTile(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return null;
    if (Math.abs(rect.width - this.width) > 1 || Math.abs(rect.height - this.height) > 1) {
      this.resize();
    }
    const lx = (clientX - rect.left) * (this.width / rect.width) - this.offsetX;
    const ly = (clientY - rect.top) * (this.height / rect.height) - this.offsetY;
    return localPixelToHex(lx, ly, this.hexSize);
  }

  addFloater(tileX, tileY, text, color = '#f8fafc', big = false) {
    const c = this.tileCenter(tileX, tileY);
    this.floaters.push({
      x: c.x, y: c.y - this.hexSize * 0.65, vy: -38, text, color, big, life: 1.2, maxLife: 1.2,
    });
  }

  spawnBurst(tileX, tileY, color = '#38bdf8', count = 12) {
    const c = this.tileCenter(tileX, tileY);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 45 + Math.random() * 90;
      this.particles.push({
        x: c.x, y: c.y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        r: 2 + Math.random() * 3, color, life: 0.4 + Math.random() * 0.25, maxLife: 0.65,
      });
    }
  }

  spawnProjectile(fromTile, toTile, type = 'lance', duration = 0.18) {
    const a = this.tileCenter(fromTile.x, fromTile.y);
    const b = this.tileCenter(toTile.x, toTile.y);
    this.projectiles.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, type, t: 0, duration });
  }

  shake(amp = 6, dur = 0.22) {
    this.shakeAmp = Math.max(this.shakeAmp, amp);
    this.shakeTime = Math.max(this.shakeTime, dur);
  }

  setUnitOffset(unitId, ox, oy, flash = 0) {
    this.unitVisualOffsets.set(unitId, { x: ox, y: oy, flash });
  }

  clearUnitOffset(unitId) {
    this.unitVisualOffsets.delete(unitId);
  }

  update(dt) {
    this.time += dt;
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      if (this.shakeTime === 0) this.shakeAmp = 0;
    }
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.life -= dt;
      f.y += f.vy * dt;
      f.vy *= 0.94;
      if (f.life <= 0) this.floaters.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.t += dt / pr.duration;
      if (pr.t >= 1) this.projectiles.splice(i, 1);
    }
  }

  render(state) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.canvas.width / this.width, 0, 0, this.canvas.height / this.height, 0, 0);

    ctx.fillStyle = '#0b1118';
    ctx.fillRect(0, 0, this.width, this.height);

    if (this.shakeTime > 0) {
      ctx.translate((Math.random() - 0.5) * 2 * this.shakeAmp, (Math.random() - 0.5) * 2 * this.shakeAmp);
    }

    if (!state.level) {
      ctx.restore();
      return;
    }

    const r = this.hexSize;
    const biome = state.level.biome;
    const visibleSet = state.visibleTiles || null;
    const exploredSet = state.exploredTiles || null;
    const viewerTeam = state.viewerTeam || state.currentTeam;

    // 1. Draw Hex Terrain Tiles
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        this.drawHexTile(x, y, state.level.grid[y][x], state.level.decor[y][x], biome, state.level.grid, r);
      }
    }

    // 2. Danger Zone Overlay (only spotted aliens)
    if (state.showDanger && state.dangerZone) {
      for (const k of state.dangerZone) {
        if (visibleSet && !visibleSet.has(k)) continue;
        const [x, y] = k.split(',').map(Number);
        this.drawOverlayHex(x, y, 'rgba(220, 38, 38, 0.25)', 'rgba(248, 113, 113, 0.6)', r - 1.5);
      }
    }

    // 3. Tactical Reach / Attack / Heal Hex Overlays
    if (state.reachableTiles && state.phase === 'selected') {
      for (const pos of state.reachableTiles.values()) {
        this.drawOverlayHex(pos.x, pos.y, 'rgba(14, 165, 233, 0.28)', 'rgba(56, 189, 248, 0.8)', r - 1.5);
      }
    }
    if (state.attackPreviewTiles && (state.phase === 'selected' || state.phase === 'action')) {
      for (const c of state.attackPreviewTiles) {
        this.drawOverlayHex(c.x, c.y, 'rgba(220, 38, 38, 0.30)', 'rgba(248, 113, 113, 0.82)', r - 1.5);
      }
    }
    if (state.healPreviewTiles && (state.phase === 'selected' || state.phase === 'action')) {
      for (const c of state.healPreviewTiles) {
        this.drawOverlayHex(c.x, c.y, 'rgba(16, 185, 129, 0.32)', 'rgba(52, 211, 153, 0.88)', r - 1.5);
      }
    }

    // 4. Movement Path Line
    if (state.previewPath && state.previewPath.length > 1) {
      this.drawPathArrow(state.previewPath, r);
    }

    // 5. Line-of-Fire Cover Tracer when Shot Forecast is open
    if (state.pendingForecast) {
      const a = this.tileCenter(state.pendingForecast.attacker.x, state.pendingForecast.attacker.y);
      const b = this.tileCenter(state.pendingForecast.defender.x, state.pendingForecast.defender.y);
      const hasCover = state.pendingForecast.atk.cover?.penalty > 0;
      ctx.save();
      ctx.strokeStyle = hasCover ? 'rgba(251, 191, 36, 0.85)' : 'rgba(248, 113, 113, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Hover Hex Highlight
    if (state.hoverTile) {
      const c = this.tileCenter(state.hoverTile.x, state.hoverTile.y);
      traceHexPath(ctx, c.x, c.y, r - 1.5);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    // 7. Fog of War Hex Layer
    if (visibleSet) {
      this.drawFogOfWar(visibleSet, exploredSet, state.level.shrines, r);
    }

    // 8. Selected Unit Ring
    if (state.selectedUnit && state.selectedUnit.alive) {
      const su = state.selectedUnit;
      const isVis = !visibleSet || su.team === viewerTeam || visibleSet.has(`${su.x},${su.y}`);
      if (isVis) {
        const c = this.tileCenter(su.x, su.y);
        const pulse = 0.65 + 0.35 * Math.sin(this.time * 5.5);
        traceHexPath(ctx, c.x, c.y, r - 2.5);
        ctx.strokeStyle = `rgba(251, 191, 36, ${pulse})`;
        ctx.lineWidth = 2.8;
        ctx.stroke();
      }
    }

    // 9. Draw Alive Visible Units (hide concealed aliens!)
    const aliveUnits = state.units.filter((u) => u.alive).sort((a, b) => a.y - b.y);
    const fc = state.pendingForecast;
    for (const unit of aliveUnits) {
      if (visibleSet && unit.team !== viewerTeam && !visibleSet.has(`${unit.x},${unit.y}`)) continue;
      let previewHp = null;
      if (fc) {
        if (fc.attacker.id === unit.id) previewHp = fc.projAtkHp;
        else if (fc.defender.id === unit.id) previewHp = fc.projDefHp;
      }
      this.drawUnit(unit, state.currentTeam, state.selectedUnit?.id === unit.id, previewHp);
    }

    // 10. Projectiles, Particles, Floaters
    for (const pr of this.projectiles) this.drawProjectile(pr);

    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const f of this.floaters) {
      const alpha = Math.min(1, (f.life / f.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `700 ${f.big ? Math.round(r * 0.56) : Math.round(r * 0.42)}px "Chakra Petch", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(8, 12, 18, 0.94)';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // 11. Subtle scroll indicator when zoomed in
    const pad = this._pad ?? 6;
    const bw = this._bounds.w * r;
    if (bw > this.width - pad * 2 + 1) {
      const trackW = this.width - 24;
      const thumbW = Math.max(36, trackW * (this.width / bw));
      const maxOffX = pad - this._bounds.minX * r;
      const minOffX = this.width - pad - (this._bounds.minX + this._bounds.w) * r;
      const scrollRatio = Math.max(0, Math.min(1, (maxOffX - this.offsetX) / Math.max(1, maxOffX - minOffX)));
      ctx.fillStyle = 'rgba(8, 12, 18, 0.55)';
      ctx.beginPath();
      ctx.roundRect(12, this.height - 7, trackW, 4, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.beginPath();
      ctx.roundRect(12 + (trackW - thumbW) * scrollRatio, this.height - 7, thumbW, 4, 2);
      ctx.fill();
    }

    ctx.restore();
  }

  drawFogOfWar(visibleSet, exploredSet, shrines, r) {
    const ctx = this.ctx;
    const shrineKeys = new Set((shrines || []).map((s) => `${s.x},${s.y}`));

    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        const k = `${x},${y}`;
        if (visibleSet.has(k)) continue;
        const c = this.tileCenter(x, y);
        const explored = exploredSet && exploredSet.has(k);

        traceHexPath(ctx, c.x, c.y, r + 0.5);
        ctx.fillStyle = explored ? 'rgba(9, 15, 24, 0.54)' : 'rgba(7, 11, 17, 0.85)';
        ctx.fill();
        if (!explored) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        if (shrineKeys.has(k)) {
          const pulse = (this.time * 0.9) % 1;
          ctx.save();
          ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - pulse) * 0.9})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(c.x, c.y, r * (0.2 + pulse * 0.45), 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
          ctx.beginPath();
          ctx.arc(c.x, c.y, r * 0.14, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }

  drawOverlayHex(x, y, fill, stroke, r) {
    const ctx = this.ctx;
    const c = this.tileCenter(x, y);
    traceHexPath(ctx, c.x, c.y, r);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  drawHexTile(x, y, type, decor, biome, grid, r) {
    const ctx = this.ctx;
    const c = this.tileCenter(x, y);
    const alt = (x + y) % 2 === 0;

    traceHexPath(ctx, c.x, c.y, r - 0.5);
    if (type === 'water') ctx.fillStyle = biome.water[0];
    else if (type === 'road') ctx.fillStyle = alt ? biome.road[0] : biome.road[1];
    else if (type === 'forest') ctx.fillStyle = biome.forest[0];
    else if (type === 'hill') ctx.fillStyle = biome.hill[1];
    else if (type === 'shrine') ctx.fillStyle = biome.shrine[0];
    else ctx.fillStyle = alt ? biome.plain[0] : biome.plain[1];
    ctx.fill();

    ctx.strokeStyle = 'rgba(148, 197, 232, 0.17)';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (type === 'water') {
      const wave = Math.sin(this.time * 2.4 + x + y) * 2.5;
      ctx.strokeStyle = biome.water[2];
      ctx.globalAlpha = 0.36;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(c.x - r * 0.38 + wave, c.y - r * 0.15);
      ctx.lineTo(c.x + r * 0.25 + wave, c.y - r * 0.15);
      ctx.moveTo(c.x - r * 0.2 - wave, c.y + r * 0.22);
      ctx.lineTo(c.x + r * 0.38 - wave, c.y + r * 0.22);
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (type === 'road') {
      ctx.fillStyle = 'rgba(251, 191, 36, 0.26)';
      ctx.fillRect(c.x - r * 0.32, c.y - 1.5, r * 0.64, 3);
    } else if (type === 'forest') {
      // High Cover crates / overgrown cover
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(c.x - r * 0.36, c.y - r * 0.26, r * 0.34, r * 0.56);
      ctx.fillRect(c.x + r * 0.06, c.y - r * 0.1, r * 0.32, r * 0.42);
      ctx.fillStyle = biome.forest[1];
      ctx.fillRect(c.x - r * 0.4, c.y - r * 0.32, r * 0.34, r * 0.56);
      ctx.fillRect(c.x + r * 0.02, c.y - r * 0.16, r * 0.32, r * 0.42);
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(c.x - r * 0.4, c.y - r * 0.32, r * 0.34, r * 0.56);
      ctx.strokeRect(c.x + r * 0.02, c.y - r * 0.16, r * 0.32, r * 0.42);
    } else if (type === 'vehicle') {
      // Abandoned armored tactical APC / Vehicle (-25% Hit directional cover!)
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath();
      ctx.roundRect(-r * 0.54, -r * 0.28 + 3, r * 1.08, r * 0.58, 5);
      ctx.fill();
      // Tires
      ctx.fillStyle = '#0f172a';
      for (const tx of [-r * 0.36, r * 0.16]) {
        ctx.fillRect(tx, -r * 0.34, r * 0.2, r * 0.12);
        ctx.fillRect(tx, r * 0.22, r * 0.2, r * 0.12);
      }
      // Chassis
      ctx.fillStyle = '#475569';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(-r * 0.52, -r * 0.28, r * 1.04, r * 0.56, 5);
      ctx.fill();
      ctx.stroke();
      // Windshield + roof hatch
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(r * 0.16, -r * 0.2, r * 0.2, r * 0.4);
      ctx.fillStyle = '#64748b';
      ctx.fillRect(-r * 0.32, -r * 0.18, r * 0.4, r * 0.36);
      // Hazard light blink
      ctx.fillStyle = Math.sin(this.time * 4 + x) > 0 ? '#fbbf24' : '#78350f';
      ctx.fillRect(-r * 0.5, -r * 0.14, 3, r * 0.28);
      ctx.restore();
    } else if (type === 'hill') {
      traceHexPath(ctx, c.x, c.y, r * 0.68);
      ctx.fillStyle = biome.hill[0];
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(c.x - r * 0.24, c.y + r * 0.1);
      ctx.lineTo(c.x, c.y - r * 0.18);
      ctx.lineTo(c.x + r * 0.24, c.y + r * 0.1);
      ctx.stroke();
    } else if (type === 'mountain') {
      // Solid LoS-blocking concrete monolith wall
      traceHexPath(ctx, c.x, c.y + 2, r * 0.86);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fill();
      traceHexPath(ctx, c.x, c.y - 1, r * 0.84);
      ctx.fillStyle = biome.mountain[1];
      ctx.fill();
      traceHexPath(ctx, c.x, c.y - 4, r * 0.62);
      ctx.fillStyle = biome.mountain[0];
      ctx.fill();
      ctx.strokeStyle = biome.mountain[2];
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else if (type === 'ruin') {
      // Concrete barrier (-15% Hit cover!)
      ctx.fillStyle = biome.ruin[1];
      ctx.fillRect(c.x - r * 0.46, c.y - r * 0.08, r * 0.92, r * 0.36);
      ctx.fillStyle = biome.ruin[0];
      ctx.fillRect(c.x - r * 0.44, c.y - r * 0.16, r * 0.88, r * 0.28);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(c.x - r * 0.36, c.y - r * 0.06, r * 0.22, 3);
      ctx.fillRect(c.x + r * 0.14, c.y - r * 0.06, r * 0.22, 3);
    } else if (type === 'fort') {
      // Field Med-Bay (+5 HP/turn)
      traceHexPath(ctx, c.x, c.y, r * 0.72);
      ctx.fillStyle = biome.fort[0];
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.7)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = '#34d399';
      ctx.fillRect(c.x - r * 0.08, c.y - r * 0.3, r * 0.16, r * 0.6);
      ctx.fillRect(c.x - r * 0.3, c.y - r * 0.08, r * 0.6, r * 0.16);
    } else if (type === 'shrine') {
      const glow = 0.25 + 0.2 * Math.sin(this.time * 3.5);
      traceHexPath(ctx, c.x, c.y, r * 0.84);
      ctx.strokeStyle = biome.shrine[1];
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = `rgba(251, 191, 36, ${0.65 + glow})`;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - r * 0.38);
      ctx.lineTo(c.x + r * 0.34, c.y);
      ctx.lineTo(c.x, c.y + r * 0.38);
      ctx.lineTo(c.x - r * 0.34, c.y);
      ctx.closePath();
      ctx.fill();
    }
  }

  drawPathArrow(path, r) {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = Math.max(3.5, r * 0.14);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([r * 0.25, r * 0.12]);
    ctx.beginPath();
    path.forEach((p, idx) => {
      const c = this.tileCenter(p.x, p.y);
      if (idx === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    const last = this.tileCenter(path[path.length - 1].x, path[path.length - 1].y);
    const prev = this.tileCenter(path[path.length - 2].x, path[path.length - 2].y);
    const ang = Math.atan2(last.y - prev.y, last.x - prev.x);
    const len = r * 0.34;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(last.x + Math.cos(ang) * 3, last.y + Math.sin(ang) * 3);
    ctx.lineTo(last.x - Math.cos(ang - 0.6) * len, last.y - Math.sin(ang - 0.6) * len);
    ctx.lineTo(last.x - Math.cos(ang + 0.6) * len, last.y - Math.sin(ang + 0.6) * len);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawUnit(unit, currentTeam, isSelected, previewHp = null) {
    const ctx = this.ctx;
    const r = this.hexSize;
    const off = this.unitVisualOffsets.get(unit.id) || { x: 0, y: 0, flash: 0 };
    const bob = unit.acted ? 0 : Math.sin(this.time * 3.8 + unit.slotIndex * 1.7) * (isSelected ? 2.1 : 1.0);
    const base = this.tileCenter(unit.x, unit.y);
    const cx = base.x + off.x;
    const cy = base.y + off.y + bob;

    ctx.save();
    if (unit.acted) ctx.filter = 'grayscale(0.68) brightness(0.75)';

    if (unit.isAlien) this.drawAlienSprite(ctx, unit, cx, cy, r);
    else this.drawSoldierSprite(ctx, unit, cx, cy, r);

    if (off.flash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${off.flash})`;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.filter = 'none';

    // HP Bar beneath unit
    const barW = r * 1.15;
    const barH = Math.max(4.5, Math.round(r * 0.14));
    const bx = cx - barW / 2;
    const by = base.y + r * 0.5;
    const ratio = Math.max(0, unit.hp / unit.maxHp);
    const isBlue = !unit.isAlien;

    ctx.fillStyle = 'rgba(8, 12, 18, 0.9)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    if (previewHp !== null && previewHp < unit.hp) {
      const remainRatio = Math.max(0, Math.min(ratio, previewHp / unit.maxHp));
      ctx.fillStyle = isBlue ? '#38bdf8' : '#a855f7';
      ctx.fillRect(bx, by, barW * remainRatio, barH);
      const pulse = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(this.time * 10));
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = previewHp <= 0 ? '#fef08a' : '#fbbf24';
      ctx.fillRect(bx + barW * remainRatio, by, barW * (ratio - remainRatio), barH);
      ctx.restore();
    } else {
      ctx.fillStyle = ratio > 0.5 ? (isBlue ? '#38bdf8' : '#4ade80') : ratio > 0.25 ? '#fbbf24' : '#ef4444';
      ctx.fillRect(bx, by, barW * ratio, barH);
    }

    // Tiny Ammo pips for primary ranged weapon underneath HP bar
    const prim = unit.weapons?.[0];
    if (prim && prim.maxAmmo !== null) {
      const pipCount = Math.min(6, prim.maxAmmo);
      const pipW = Math.max(3, (barW - (pipCount - 1) * 1.5) / pipCount);
      for (let i = 0; i < pipCount; i++) {
        ctx.fillStyle = i < prim.ammo ? '#fbbf24' : 'rgba(148,163,184,0.28)';
        ctx.fillRect(bx + i * (pipW + 1.5), by + barH + 2, pipW, 2.2);
      }
    }

    if (unit.team === currentTeam && !unit.acted) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(bx - 4, by + barH / 2, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  drawSoldierSprite(ctx, unit, cx, cy, r) {
    const cls = HERO_CLASSES[unit.classId];
    const armor = '#1e3a52';
    const accent = '#38bdf8';
    const plate = unit.classId === 'bulwark' ? '#64748b' : '#334e68';

    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.42, r * 0.44, r * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = armor;
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.36, r * 0.38, r * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const bodyW = unit.classId === 'bulwark' ? r * 0.56 : r * 0.42;
    ctx.fillStyle = plate;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(cx - bodyW / 2, cy - r * 0.14, bodyW, r * 0.48, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.fillRect(cx - bodyW * 0.28, cy + r * 0.02, bodyW * 0.56, Math.max(2, r * 0.08));

    ctx.fillStyle = armor;
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.28, r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing cyan visor
    ctx.fillStyle = unit.classId === 'pyromancer' ? '#fbbf24' : unit.classId === 'cleric' ? '#34d399' : '#7dd3fc';
    ctx.beginPath();
    ctx.roundRect(cx - r * 0.09, cy - r * 0.33, r * 0.27, Math.max(3, r * 0.1), 2);
    ctx.fill();

    // Primary Weapon silhouette
    const wx = cx + r * 0.32;
    const wy = cy + r * 0.05;
    if (cls.weapon === 'sword') {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.moveTo(wx, wy + 2); ctx.lineTo(wx + r * 0.2, wy - r * 0.42); ctx.stroke();
    } else if (cls.weapon === 'bow') {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(wx - 4, wy - 2, r * 0.46, 3.5);
      ctx.fillStyle = '#84cc16';
      ctx.fillRect(wx + r * 0.26, wy - 2, 5, 3.5);
    } else {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(wx - 4, wy - 3, r * 0.34, 5);
      ctx.fillStyle = cls.weapon === 'axe' ? '#f97316' : cls.weapon === 'staff' ? '#34d399' : '#38bdf8';
      ctx.fillRect(wx + r * 0.18, wy - 2, 4, 3);
    }
  }

  // Distinct XCOM Alien Species Sprites!
  drawAlienSprite(ctx, unit, cx, cy, r) {
    ctx.fillStyle = 'rgba(0,0,0,0.48)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.42, r * 0.45, r * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.36, r * 0.38, r * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const cid = unit.classId;
    if (cid === 'pyromancer') {
      // SECTOID: Slender grey alien with classic bulbous cranium & huge black glowing eyes
      ctx.fillStyle = '#9ca3af';
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(cx - r * 0.18, cy - r * 0.08, r * 0.36, r * 0.42, 6);
      ctx.fill(); ctx.stroke();
      // Bulbous alien head
      ctx.fillStyle = '#a3b18a';
      ctx.beginPath();
      ctx.ellipse(cx, cy - r * 0.3, r * 0.28, r * 0.24, 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      // Huge dark almond alien eyes
      ctx.fillStyle = '#09090b';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.13, cy - r * 0.26, r * 0.09, r * 0.06, -0.35, 0, Math.PI * 2);
      ctx.ellipse(cx + r * 0.05, cy - r * 0.26, r * 0.09, r * 0.06, 0.35, 0, Math.PI * 2);
      ctx.fill();
      // Psi glow orb
      ctx.fillStyle = '#c084fc';
      ctx.beginPath();
      ctx.arc(cx - r * 0.34, cy - r * 0.06, r * 0.12 + Math.sin(this.time * 6) * 1.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (cid === 'halberdier' || cid === 'bulwark') {
      // MUTON / BERSERKER: Massive hunched armored alien brute with glowing emerald vents & tusks
      ctx.fillStyle = '#3f6212';
      ctx.strokeStyle = '#1a2e05';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(cx - r * 0.34, cy - r * 0.2, r * 0.68, r * 0.56, 7);
      ctx.fill(); ctx.stroke();
      // Armored chest plate
      ctx.fillStyle = '#52525b';
      ctx.fillRect(cx - r * 0.26, cy - r * 0.05, r * 0.52, r * 0.22);
      // Small fierce alien head & glowing amber visor
      ctx.fillStyle = '#65a30d';
      ctx.beginPath();
      ctx.arc(cx, cy - r * 0.3, r * 0.18, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#facc15';
      ctx.fillRect(cx - r * 0.14, cy - r * 0.32, r * 0.22, 4);
      // Heavy Plasma Cannon
      ctx.fillStyle = '#18181b';
      ctx.fillRect(cx - r * 0.52, cy - r * 0.02, r * 0.38, 6);
      ctx.fillStyle = '#4ade80';
      ctx.fillRect(cx - r * 0.52, cy - r * 0.02, 5, 6);
    } else if (cid === 'lancer') {
      // VIPER: Hooded serpentine alien with glowing eyes & coiled tail
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = r * 0.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + r * 0.26, cy + r * 0.32);
      ctx.quadraticCurveTo(cx - r * 0.08, cy + r * 0.25, cx, cy - r * 0.08);
      ctx.stroke();
      // Cobra hood
      ctx.fillStyle = '#166534';
      ctx.beginPath();
      ctx.ellipse(cx, cy - r * 0.28, r * 0.3, r * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#86efac';
      ctx.beginPath();
      ctx.arc(cx - r * 0.12, cy - r * 0.3, 3, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.04, cy - r * 0.3, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (cid === 'cleric') {
      // BIO-DRONE: Hovering alien repair sphere with emerald eye & fins
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy - r * 0.08, r * 0.3, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(cx - r * 0.1, cy - r * 0.08, r * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#dcfce7';
      ctx.beginPath();
      ctx.arc(cx - r * 0.12, cy - r * 0.1, r * 0.04, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // STALKER / HUNTER / WRAITH: Sleek clawed insectoid xeno silhouette
      ctx.fillStyle = '#1f2937';
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.48);
      ctx.lineTo(cx + r * 0.26, cy - r * 0.12);
      ctx.lineTo(cx + r * 0.2, cy + r * 0.32);
      ctx.lineTo(cx - r * 0.2, cy + r * 0.32);
      ctx.lineTo(cx - r * 0.26, cy - r * 0.12);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      // Glowing alien eyes
      ctx.fillStyle = cid === 'archer' ? '#a3e635' : '#fb923c';
      ctx.beginPath();
      ctx.arc(cx - r * 0.1, cy - r * 0.18, 3, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.04, cy - r * 0.18, 3, 0, Math.PI * 2);
      ctx.fill();
      // Scythe claw
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(cx - r * 0.22, cy + 2); ctx.lineTo(cx - r * 0.44, cy - r * 0.32); ctx.stroke();
    }
  }

  drawProjectile(pr) {
    const ctx = this.ctx;
    const x = pr.ax + (pr.bx - pr.ax) * pr.t;
    const y = pr.ay + (pr.by - pr.ay) * pr.t;
    const ang = Math.atan2(pr.by - pr.ay, pr.bx - pr.ax);
    ctx.save();
    if (pr.type === 'tome' || pr.type === 'staff') {
      ctx.fillStyle = pr.type === 'staff' ? '#34d399' : '#c084fc';
      ctx.beginPath();
      ctx.arc(x, y, 7.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.strokeStyle = pr.isAlien ? '#4ade80' : (pr.type === 'bow' ? '#a3e635' : '#38bdf8');
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(10, 0); ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath(); ctx.arc(10, 0, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}
