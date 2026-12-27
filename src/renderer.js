// High-DPI Canvas XCOM tactical renderer with Fog of War, LoS walls, sci-fi soldier sprites,
// cover blocks, holographic Data Relays, pan/zoom camera, projectiles, and flashing HP previews

import { GRID_COLS, GRID_ROWS, HERO_CLASSES } from './data.js';

export class TacticalRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tileSize = 64;
    this.baseTileSize = 64;
    this.fitTileSize = 36;
    this.zoom = 1;
    this.minZoom = 0.4;
    this.maxZoom = 1.6;
    this.offsetX = 0;
    this.offsetY = 0;
    this.width = 640;
    this.height = 512;
    this.dpr = window.devicePixelRatio || 1;
    this.time = 0;

    // VFX state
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

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const prevTileSize = this.tileSize;
    const prevCenterTileX = prevTileSize > 0 ? (this.width / 2 - this.offsetX) / prevTileSize : GRID_COLS / 2;
    const prevCenterTileY = prevTileSize > 0 ? (this.height / 2 - this.offsetY) / prevTileSize : GRID_ROWS / 2;
    const hadLayout = this._hasLayout;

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
    const pad = isPortraitOrNarrow ? 4 : Math.min(18, Math.floor(Math.min(w, h) * 0.03));
    const tsW = (w - pad * 2) / GRID_COLS;
    const tsH = (h - pad * 2) / GRID_ROWS;

    this.fitTileSize = Math.max(20, Math.min(tsW, tsH));
    if (isPortraitOrNarrow) {
      this.baseTileSize = Math.max(58, Math.min(92, tsH));
    } else {
      this.baseTileSize = this.fitTileSize;
    }

    this.minZoom = Math.min(1, this.fitTileSize / this.baseTileSize);
    this.maxZoom = isPortraitOrNarrow ? 1.5 : 2.0;
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom));
    this.tileSize = this.baseTileSize * this.zoom;

    this._pad = pad;
    if (hadLayout) {
      this.offsetX = w / 2 - prevCenterTileX * this.tileSize;
      this.offsetY = h / 2 - prevCenterTileY * this.tileSize;
    } else {
      this.offsetX = (w - this.tileSize * GRID_COLS) / 2;
      this.offsetY = (h - this.tileSize * GRID_ROWS) / 2;
      this._hasLayout = true;
    }
    this.clampCamera();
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

    const tileX = (pivotX - this.offsetX) / this.tileSize;
    const tileY = (pivotY - this.offsetY) / this.tileSize;

    this.zoom = clamped;
    this.tileSize = this.baseTileSize * this.zoom;

    this.offsetX = pivotX - tileX * this.tileSize;
    this.offsetY = pivotY - tileY * this.tileSize;
    this.clampCamera();
  }

  zoomBy(factor, clientX = null, clientY = null) {
    this.setZoom(this.zoom * factor, clientX, clientY);
  }

  canPan() {
    const bw = this.tileSize * GRID_COLS;
    const bh = this.tileSize * GRID_ROWS;
    return bw > this.width + 1 || bh > this.height + 1;
  }

  clampCamera() {
    const pad = this._pad ?? 4;
    const bw = this.tileSize * GRID_COLS;
    const bh = this.tileSize * GRID_ROWS;

    if (bw <= this.width - pad * 2) {
      this.offsetX = (this.width - bw) / 2;
    } else {
      const minX = this.width - bw - pad;
      const maxX = pad;
      this.offsetX = Math.max(minX, Math.min(maxX, this.offsetX));
    }

    if (bh <= this.height - pad * 2) {
      this.offsetY = (this.height - bh) / 2;
    } else {
      const minY = this.height - bh - pad;
      const maxY = pad;
      this.offsetY = Math.max(minY, Math.min(maxY, this.offsetY));
    }
  }

  panBy(dx, dy) {
    this.offsetX += dx;
    this.offsetY += dy;
    this.clampCamera();
  }

  centerOnTile(tx, ty) {
    this.offsetX = this.width / 2 - (tx + 0.5) * this.tileSize;
    this.offsetY = this.height / 2 - (ty + 0.5) * this.tileSize;
    this.clampCamera();
  }

  screenToTile(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return null;
    if (Math.abs(rect.width - this.width) > 1 || Math.abs(rect.height - this.height) > 1) {
      this.resize();
    }
    const scaleX = this.width / rect.width;
    const scaleY = this.height / rect.height;
    const px = (clientX - rect.left) * scaleX - this.offsetX;
    const py = (clientY - rect.top) * scaleY - this.offsetY;
    const x = Math.floor(px / this.tileSize);
    const y = Math.floor(py / this.tileSize);
    if (x < 0 || x >= GRID_COLS || y < 0 || y >= GRID_ROWS) return null;
    return { x, y };
  }

  tileCenter(x, y) {
    return {
      x: this.offsetX + (x + 0.5) * this.tileSize,
      y: this.offsetY + (y + 0.5) * this.tileSize,
    };
  }

  addFloater(tileX, tileY, text, color = '#f8fafc', big = false) {
    const c = this.tileCenter(tileX, tileY);
    this.floaters.push({
      x: c.x,
      y: c.y - this.tileSize * 0.36,
      vy: -38,
      text,
      color,
      big,
      life: 1.2,
      maxLife: 1.2,
    });
  }

  spawnBurst(tileX, tileY, color = '#38bdf8', count = 12) {
    const c = this.tileCenter(tileX, tileY);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 45 + Math.random() * 95;
      this.particles.push({
        x: c.x,
        y: c.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 2 + Math.random() * 3,
        color,
        life: 0.4 + Math.random() * 0.25,
        maxLife: 0.65,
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
    const sxRatio = this.canvas.width / this.width;
    const syRatio = this.canvas.height / this.height;
    ctx.setTransform(sxRatio, 0, 0, syRatio, 0, 0);

    // Orbital tactical viewport background
    ctx.fillStyle = '#0b1118';
    ctx.fillRect(0, 0, this.width, this.height);

    if (this.shakeTime > 0) {
      const sx = (Math.random() - 0.5) * 2 * this.shakeAmp;
      const sy = (Math.random() - 0.5) * 2 * this.shakeAmp;
      ctx.translate(sx, sy);
    }

    if (!state.level) {
      ctx.restore();
      return;
    }

    const ts = this.tileSize;
    const bw = ts * GRID_COLS;
    const bh = ts * GRID_ROWS;
    const framePad = this.width < 640 ? 3 : 6;
    const visibleSet = state.visibleTiles || null;
    const exploredSet = state.exploredTiles || null;
    const viewerTeam = state.viewerTeam || state.currentTeam;

    // Tactical steel map bezel
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 20;
    ctx.fillStyle = '#18222e';
    ctx.fillRect(this.offsetX - framePad, this.offsetY - framePad, bw + framePad * 2, bh + framePad * 2);
    ctx.restore();

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = this.width < 640 ? 1.5 : 2;
    ctx.strokeRect(this.offsetX - (framePad - 1), this.offsetY - (framePad - 1), bw + (framePad - 1) * 2, bh + (framePad - 1) * 2);

    // 1. Draw Terrain Tiles
    const biome = state.level.biome;
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        this.drawTile(x, y, state.level.grid[y][x], state.level.decor[y][x], biome, state.level.grid);
      }
    }

    // 2. Crisp tactical grid overlay
    ctx.strokeStyle = 'rgba(148, 197, 232, 0.14)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= GRID_COLS; x++) {
      const px = this.offsetX + x * ts + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, this.offsetY);
      ctx.lineTo(px, this.offsetY + bh);
      ctx.stroke();
    }
    for (let y = 0; y <= GRID_ROWS; y++) {
      const py = this.offsetY + y * ts + 0.5;
      ctx.beginPath();
      ctx.moveTo(this.offsetX, py);
      ctx.lineTo(this.offsetX + bw, py);
      ctx.stroke();
    }

    // 3. Danger Zone Overlay (only spotted enemies)
    if (state.showDanger && state.dangerZone) {
      ctx.save();
      for (const k of state.dangerZone) {
        if (visibleSet && !visibleSet.has(k)) continue;
        const [x, y] = k.split(',').map(Number);
        const px = this.offsetX + x * ts;
        const py = this.offsetY + y * ts;
        ctx.fillStyle = 'rgba(220, 38, 38, 0.24)';
        ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.58)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px + 4, py + ts - 4);
        ctx.lineTo(px + ts - 4, py + 4);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Tactical Movement (Cyan), Attack (Crimson), Heal (Emerald) Overlays
    if (state.reachableTiles && state.phase === 'selected') {
      for (const pos of state.reachableTiles.values()) {
        this.drawOverlayTile(pos.x, pos.y, 'rgba(14, 165, 233, 0.28)', 'rgba(56, 189, 248, 0.78)');
      }
    }
    if (state.attackPreviewTiles && (state.phase === 'selected' || state.phase === 'action')) {
      for (const c of state.attackPreviewTiles) {
        this.drawOverlayTile(c.x, c.y, 'rgba(220, 38, 38, 0.30)', 'rgba(248, 113, 113, 0.82)');
      }
    }
    if (state.healPreviewTiles && (state.phase === 'selected' || state.phase === 'action')) {
      for (const c of state.healPreviewTiles) {
        this.drawOverlayTile(c.x, c.y, 'rgba(16, 185, 129, 0.32)', 'rgba(52, 211, 153, 0.88)');
      }
    }

    // 5. Movement Path Arrow
    if (state.previewPath && state.previewPath.length > 1) {
      this.drawPathArrow(state.previewPath);
    }

    // 6. Hover Tile Reticle
    if (state.hoverTile) {
      const { x, y } = state.hoverTile;
      const px = this.offsetX + x * ts;
      const py = this.offsetY + y * ts;
      const cl = Math.max(6, ts * 0.22);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      // XCOM-style corner brackets reticle
      ctx.moveTo(px + 2, py + 2 + cl); ctx.lineTo(px + 2, py + 2); ctx.lineTo(px + 2 + cl, py + 2);
      ctx.moveTo(px + ts - 2 - cl, py + 2); ctx.lineTo(px + ts - 2, py + 2); ctx.lineTo(px + ts - 2, py + 2 + cl);
      ctx.moveTo(px + 2, py + ts - 2 - cl); ctx.lineTo(px + 2, py + ts - 2); ctx.lineTo(px + 2 + cl, py + ts - 2);
      ctx.moveTo(px + ts - 2 - cl, py + ts - 2); ctx.lineTo(px + ts - 2, py + ts - 2); ctx.lineTo(px + ts - 2, py + ts - 2 - cl);
      ctx.stroke();
    }

    // 7. Fog of War Layer (before visible units so spotted soldiers pop cleanly!)
    if (visibleSet) {
      this.drawFogOfWar(visibleSet, exploredSet, state.level.shrines);
    }

    // 8. Selected Unit Ring
    if (state.selectedUnit && state.selectedUnit.alive) {
      const su = state.selectedUnit;
      const isVis = !visibleSet || su.team === viewerTeam || visibleSet.has(`${su.x},${su.y}`);
      if (isVis) {
        const c = this.tileCenter(su.x, su.y);
        const pulse = 0.65 + 0.35 * Math.sin(this.time * 5.5);
        ctx.save();
        ctx.strokeStyle = `rgba(251, 191, 36, ${pulse})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(c.x, c.y + ts * 0.24, ts * 0.36, ts * 0.16, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 9. Draw Alive Visible Units (HIDE enemies concealed in fog!)
    const aliveUnits = state.units.filter((u) => u.alive).sort((a, b) => a.y - b.y);
    const fc = state.pendingForecast;
    for (const unit of aliveUnits) {
      if (visibleSet && unit.team !== viewerTeam && !visibleSet.has(`${unit.x},${unit.y}`)) {
        continue; // Concealed in Fog of War!
      }
      let previewHp = null;
      if (fc) {
        if (fc.attacker.id === unit.id) previewHp = fc.projAtkHp;
        else if (fc.defender.id === unit.id) previewHp = fc.projDefHp;
      }
      this.drawUnit(unit, state.currentTeam, state.selectedUnit?.id === unit.id, previewHp);
    }

    // 10. Projectiles
    for (const pr of this.projectiles) this.drawProjectile(pr);

    // 11. Particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 12. Floating Combat Numbers
    for (const f of this.floaters) {
      const alpha = Math.min(1, (f.life / f.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `700 ${f.big ? Math.round(ts * 0.38) : Math.round(ts * 0.27)}px "Chakra Petch", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(8, 12, 18, 0.94)';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // 13. Subtle biome wash
    ctx.fillStyle = biome.ambient;
    ctx.fillRect(this.offsetX, this.offsetY, bw, bh);

    // 14. Scrollbar indicator when zoomed in
    const pad = this._pad ?? 4;
    if (bw > this.width - pad * 2 + 1) {
      const trackW = this.width - 24;
      const trackX = 12;
      const trackY = this.height - 7;
      const thumbW = Math.max(36, trackW * (this.width / bw));
      const maxScroll = bw + pad * 2 - this.width;
      const scrollRatio = Math.max(0, Math.min(1, (pad - this.offsetX) / Math.max(1, maxScroll)));
      ctx.fillStyle = 'rgba(8, 12, 18, 0.55)';
      ctx.beginPath();
      ctx.roundRect(trackX, trackY, trackW, 4, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.beginPath();
      ctx.roundRect(trackX + (trackW - thumbW) * scrollRatio, trackY, thumbW, 4, 2);
      ctx.fill();
    }

    ctx.restore();
  }

  drawFogOfWar(visibleSet, exploredSet, shrines) {
    const ctx = this.ctx;
    const ts = this.tileSize;
    const shrineKeys = new Set((shrines || []).map((s) => `${s.x},${s.y}`));

    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        const k = `${x},${y}`;
        if (visibleSet.has(k)) continue;

        const px = this.offsetX + x * ts;
        const py = this.offsetY + y * ts;
        const explored = exploredSet && exploredSet.has(k);

        if (explored) {
          // Remembered terrain shrouded in cool slate tactical fog
          ctx.fillStyle = 'rgba(9, 15, 24, 0.56)';
          ctx.fillRect(px, py, ts, ts);
        } else {
          // Unexplored deep radar blackout with subtle scanlines
          ctx.fillStyle = 'rgba(7, 11, 17, 0.86)';
          ctx.fillRect(px, py, ts, ts);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, py + ts * 0.5);
          ctx.lineTo(px + ts, py + ts * 0.5);
          ctx.stroke();
        }

        // Data Relay beacon always softly pings through the fog!
        if (shrineKeys.has(k)) {
          const pulse = (this.time * 0.9) % 1;
          const cx = px + ts * 0.5;
          const cy = py + ts * 0.5;
          ctx.save();
          ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - pulse) * 0.85})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, ts * (0.14 + pulse * 0.28), 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(251, 191, 36, 0.85)';
          ctx.beginPath();
          ctx.arc(cx, cy, ts * 0.09, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }

  drawOverlayTile(x, y, fill, stroke) {
    const ctx = this.ctx;
    const ts = this.tileSize;
    const px = this.offsetX + x * ts;
    const py = this.offsetY + y * ts;
    ctx.fillStyle = fill;
    ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 2.5, py + 2.5, ts - 5, ts - 5);
  }

  drawTile(x, y, type, decor, biome, grid) {
    const ctx = this.ctx;
    const ts = this.tileSize;
    const px = this.offsetX + x * ts;
    const py = this.offsetY + y * ts;
    const alt = (x + y) % 2 === 0;

    if (type === 'water') {
      // Hazard Trench / Coolant Channel
      ctx.fillStyle = biome.water[0];
      ctx.fillRect(px, py, ts, ts);
      const pulse = Math.sin(this.time * 2.4 + x * 1.1 + y * 0.8) * 3;
      ctx.strokeStyle = biome.water[2];
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.16 + pulse, py + ts * 0.34);
      ctx.lineTo(px + ts * 0.62 + pulse, py + ts * 0.34);
      ctx.moveTo(px + ts * 0.32 - pulse, py + ts * 0.68);
      ctx.lineTo(px + ts * 0.78 - pulse, py + ts * 0.68);
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }

    // Concrete / Deck base
    ctx.fillStyle = alt ? biome.plain[0] : biome.plain[1];
    ctx.fillRect(px, py, ts, ts);

    if (type === 'plain' && decor.v > 0.55) {
      // Subtle floor plate rivet / grate mark
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.fillRect(px + ts * 0.2, py + ts * 0.2, ts * 0.12, 2);
      ctx.fillRect(px + ts * 0.68, py + ts * 0.78, ts * 0.12, 2);
    }

    if (type === 'road') {
      const overWater =
        (y > 0 && grid[y - 1][x] === 'water') ||
        (y < GRID_ROWS - 1 && grid[y + 1][x] === 'water');
      ctx.fillStyle = overWater ? '#4a5568' : (alt ? biome.road[0] : biome.road[1]);
      ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
      if (overWater) {
        // Steel skybridge grating
        ctx.strokeStyle = 'rgba(148, 197, 232, 0.28)';
        ctx.lineWidth = 1.5;
        for (let i = 1; i <= 3; i++) {
          const bx = px + (ts * i) / 4;
          ctx.beginPath();
          ctx.moveTo(bx, py + 3);
          ctx.lineTo(bx, py + ts - 3);
          ctx.stroke();
        }
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(px + 2, py + 2, ts - 4, 2);
        ctx.fillRect(px + 2, py + ts - 4, ts - 4, 2);
      } else {
        // Transit lane striping
        ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
        ctx.fillRect(px + ts * 0.22, py + ts * 0.48, ts * 0.56, 2);
      }
      return;
    }

    if (type === 'forest') {
      // High Cover: Tactical crates / concrete pillars / overgrowth
      ctx.fillStyle = biome.forest[0];
      ctx.fillRect(px, py, ts, ts);
      const isOvergrown = biome.id === 'overgrown';
      if (isOvergrown) {
        const sway = Math.sin(this.time * 1.4 + x + y) * 1;
        for (const tr of [
          { cx: px + ts * 0.32, cy: py + ts * 0.42, r: ts * 0.2 },
          { cx: px + ts * 0.68, cy: py + ts * 0.5, r: ts * 0.19 },
          { cx: px + ts * 0.48, cy: py + ts * 0.68, r: ts * 0.2 },
        ]) {
          ctx.fillStyle = biome.forest[2];
          ctx.beginPath();
          ctx.arc(tr.cx + sway, tr.cy, tr.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = biome.forest[1];
          ctx.beginPath();
          ctx.arc(tr.cx + sway - 2, tr.cy - 2, tr.r * 0.68, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Stacked supply crates / armored cover blocks
        ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
        ctx.fillRect(px + ts * 0.18, py + ts * 0.24, ts * 0.3, ts * 0.54);
        ctx.fillRect(px + ts * 0.54, py + ts * 0.34, ts * 0.3, ts * 0.44);
        ctx.fillStyle = biome.forest[1];
        ctx.fillRect(px + ts * 0.15, py + ts * 0.2, ts * 0.3, ts * 0.54);
        ctx.fillRect(px + ts * 0.51, py + ts * 0.3, ts * 0.3, ts * 0.44);
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(px + ts * 0.15, py + ts * 0.2, ts * 0.3, ts * 0.54);
        ctx.strokeRect(px + ts * 0.51, py + ts * 0.3, ts * 0.3, ts * 0.44);
        // Subtle shield chevron badge indicating High Cover
        ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.fillRect(px + ts * 0.24, py + ts * 0.3, ts * 0.12, 3);
      }
      return;
    }

    if (type === 'hill') {
      // Elevation platform (+1 Def, +2 Atk, +1 Vision!)
      ctx.fillStyle = biome.hill[2];
      ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
      ctx.fillStyle = biome.hill[1];
      ctx.fillRect(px + ts * 0.1, py + ts * 0.1, ts * 0.8, ts * 0.8);
      ctx.fillStyle = biome.hill[0];
      ctx.fillRect(px + ts * 0.18, py + ts * 0.18, ts * 0.64, ts * 0.64);
      // Up-chevron marker for high ground
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.34, py + ts * 0.58);
      ctx.lineTo(px + ts * 0.5, py + ts * 0.4);
      ctx.lineTo(px + ts * 0.66, py + ts * 0.58);
      ctx.stroke();
      return;
    }

    if (type === 'mountain') {
      // Solid monolithic concrete wall (BLOCKS Line of Sight!)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(px + 2, py + ts * 0.18, ts - 4, ts * 0.78);
      ctx.fillStyle = biome.mountain[1];
      ctx.fillRect(px + 2, py + 3, ts - 4, ts - 6);
      ctx.fillStyle = biome.mountain[0];
      ctx.fillRect(px + 4, py + 5, ts - 8, ts * 0.56);
      // Beveled roof ridge
      ctx.fillStyle = biome.mountain[2];
      ctx.fillRect(px + 6, py + 7, ts - 12, 4);
      // Hazard diagonal stripe hint
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.2, py + ts * 0.76);
      ctx.lineTo(px + ts * 0.8, py + ts * 0.76);
      ctx.stroke();
      return;
    }

    if (type === 'ruin') {
      // Half-cover concrete jersey barricade
      ctx.fillStyle = biome.ruin[1];
      ctx.fillRect(px + ts * 0.14, py + ts * 0.38, ts * 0.72, ts * 0.36);
      ctx.fillStyle = biome.ruin[0];
      ctx.fillRect(px + ts * 0.16, py + ts * 0.32, ts * 0.68, ts * 0.32);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.45)';
      ctx.fillRect(px + ts * 0.2, py + ts * 0.42, ts * 0.16, 3);
      ctx.fillRect(px + ts * 0.64, py + ts * 0.42, ts * 0.16, 3);
      return;
    }

    if (type === 'fort') {
      // Field Med-Bay pad (+5 HP/turn)
      ctx.fillStyle = biome.fort[1];
      ctx.fillRect(px + ts * 0.1, py + ts * 0.1, ts * 0.8, ts * 0.8);
      ctx.fillStyle = biome.fort[0];
      ctx.fillRect(px + ts * 0.16, py + ts * 0.16, ts * 0.68, ts * 0.68);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(px + ts * 0.16, py + ts * 0.16, ts * 0.68, ts * 0.68);
      // Glowing emerald med-cross
      ctx.fillStyle = '#34d399';
      ctx.fillRect(px + ts * 0.45, py + ts * 0.3, ts * 0.1, ts * 0.4);
      ctx.fillRect(px + ts * 0.3, py + ts * 0.45, ts * 0.4, ts * 0.1);
      return;
    }

    if (type === 'shrine') {
      // Holographic Data Relay objective!
      const glow = 0.25 + 0.2 * Math.sin(this.time * 3.5);
      ctx.fillStyle = biome.shrine[0];
      ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
      ctx.strokeStyle = biome.shrine[1];
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 4, py + 4, ts - 8, ts - 8);

      ctx.save();
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.55 + glow})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px + ts * 0.5, py + ts * 0.5, ts * 0.28, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = `rgba(251, 191, 36, ${0.65 + glow})`;
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.5, py + ts * 0.26);
      ctx.lineTo(px + ts * 0.72, py + ts * 0.5);
      ctx.lineTo(px + ts * 0.5, py + ts * 0.74);
      ctx.lineTo(px + ts * 0.28, py + ts * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  drawPathArrow(path) {
    const ctx = this.ctx;
    const ts = this.tileSize;
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = Math.max(3.5, ts * 0.1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([ts * 0.16, ts * 0.08]);
    ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
    ctx.shadowBlur = 8;

    ctx.beginPath();
    path.forEach((p, idx) => {
      const c = this.tileCenter(p.x, p.y);
      if (idx === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    const last = path[path.length - 1];
    const prev = path[path.length - 2];
    const cL = this.tileCenter(last.x, last.y);
    const cP = this.tileCenter(prev.x, prev.y);
    const ang = Math.atan2(cL.y - cP.y, cL.x - cP.x);
    const len = ts * 0.22;
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(cL.x + Math.cos(ang) * 4, cL.y + Math.sin(ang) * 4);
    ctx.lineTo(cL.x - Math.cos(ang - 0.6) * len, cL.y - Math.sin(ang - 0.6) * len);
    ctx.lineTo(cL.x - Math.cos(ang + 0.6) * len, cL.y - Math.sin(ang + 0.6) * len);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawUnit(unit, currentTeam, isSelected, previewHp = null) {
    const ctx = this.ctx;
    const ts = this.tileSize;
    const cls = HERO_CLASSES[unit.classId];
    const off = this.unitVisualOffsets.get(unit.id) || { x: 0, y: 0, flash: 0 };
    const bob = unit.acted ? 0 : Math.sin(this.time * 3.8 + unit.slotIndex * 1.7) * (isSelected ? 2.2 : 1.1);

    const cx = this.offsetX + (unit.x + 0.5) * ts + off.x;
    const cy = this.offsetY + (unit.y + 0.5) * ts + off.y + bob;

    const isBlue = unit.team === 'blue';
    const armor = isBlue ? '#1e3a52' : '#4a1d1f';
    const accent = isBlue ? '#38bdf8' : '#f87171';
    const visor = isBlue ? '#7dd3fc' : '#fbbf24';
    const plate = unit.classId === 'bulwark' ? '#64748b' : (isBlue ? '#334e68' : '#63282b');

    ctx.save();
    if (unit.acted) {
      ctx.filter = 'grayscale(0.68) brightness(0.75)';
    }

    // Ground shadow & squad base ring
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ts * 0.28 - bob * 0.5, ts * 0.27, ts * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = armor;
    ctx.beginPath();
    ctx.ellipse(cx, cy + ts * 0.24, ts * 0.24, ts * 0.095, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Backpack / Jet rig hint
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(cx - ts * 0.16, cy - ts * 0.06, ts * 0.32, ts * 0.2);

    // Armored torso & shoulder pauldrons
    const bodyW = unit.classId === 'bulwark' ? ts * 0.34 : ts * 0.25;
    ctx.fillStyle = plate;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(cx - bodyW / 2, cy - ts * 0.08, bodyW, ts * 0.3, 4);
    ctx.fill();
    ctx.stroke();

    // Chest glow core / tactical rig strip
    ctx.fillStyle = accent;
    ctx.fillRect(cx - bodyW * 0.28, cy + ts * 0.01, bodyW * 0.56, Math.max(2, ts * 0.045));

    // Sci-fi Helmet
    ctx.fillStyle = armor;
    ctx.beginPath();
    ctx.arc(cx, cy - ts * 0.19, ts * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    // Glowing Tactical Visor (facing opponent!)
    const lookX = isBlue ? ts * 0.035 : -ts * 0.035;
    ctx.fillStyle = unit.classId === 'pyromancer' ? '#fbbf24' : unit.classId === 'cleric' ? '#34d399' : visor;
    ctx.beginPath();
    ctx.roundRect(cx + lookX - ts * 0.085, cy - ts * 0.22, ts * 0.17, Math.max(3, ts * 0.065), 2);
    ctx.fill();

    // Class-distinct helmet trim
    if (unit.classId === 'archer') {
      // Sniper optic dot
      ctx.fillStyle = '#a3e635';
      ctx.beginPath();
      ctx.arc(cx + lookX + (isBlue ? 4 : -4), cy - ts * 0.19, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (unit.classId === 'cleric') {
      // Med antenna
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - (isBlue ? ts * 0.1 : -ts * 0.1), cy - ts * 0.26);
      ctx.lineTo(cx - (isBlue ? ts * 0.12 : -ts * 0.12), cy - ts * 0.42);
      ctx.stroke();
    }

    // Sci-fi Weapons
    const dir = isBlue ? 1 : -1;
    const wx = cx + dir * ts * 0.21;
    const wy = cy + ts * 0.04;
    if (cls.weapon === 'sword') {
      // Glowing arc blade
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(wx, wy + 3);
      ctx.lineTo(wx + dir * ts * 0.12, wy - ts * 0.28);
      ctx.stroke();
    } else if (cls.weapon === 'lance') {
      // Strike Carbine
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(wx - (isBlue ? 3 : ts * 0.18), wy - 3, ts * 0.2, 5);
      ctx.fillStyle = accent;
      ctx.fillRect(wx + (isBlue ? ts * 0.12 : -ts * 0.16), wy - 2, 4, 3);
    } else if (cls.weapon === 'axe') {
      // Heavy Breach Shotgun
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(wx - (isBlue ? 4 : ts * 0.19), wy - 4, ts * 0.22, 7);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(wx + (isBlue ? ts * 0.1 : -ts * 0.14), wy - 3, 5, 4);
    } else if (cls.weapon === 'bow') {
      // Long Rail Sniper barrel
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(wx - (isBlue ? 4 : ts * 0.26), wy - 2, ts * 0.3, 3.5);
      ctx.fillStyle = '#84cc16';
      ctx.fillRect(wx + (isBlue ? ts * 0.18 : -ts * 0.22), wy - 2, 5, 3.5);
    } else if (cls.weapon === 'tome') {
      // Floating Psionic Orb
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(wx, wy - ts * 0.08, ts * 0.075 + Math.sin(this.time * 6) * 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.arc(wx, wy - ts * 0.08, ts * 0.035, 0, Math.PI * 2);
      ctx.fill();
    } else if (cls.weapon === 'staff') {
      // Nanite Med Drone
      ctx.fillStyle = '#34d399';
      ctx.fillRect(wx - 4, wy - ts * 0.12, 8, 8);
      ctx.fillStyle = '#064e3b';
      ctx.fillRect(wx - 1, wy - ts * 0.1, 2, 4);
    }

    // Riot Ballistic Shield on Juggernaut
    if (unit.classId === 'bulwark') {
      const sx = cx - dir * ts * 0.2;
      ctx.fillStyle = '#475569';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(sx - ts * 0.09, cy - ts * 0.1, ts * 0.18, ts * 0.3, 3);
      ctx.fill();
      ctx.stroke();
    }

    if (off.flash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${off.flash})`;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.filter = 'none';

    // Tactical HP Bar with flashing damage preview support
    const barW = ts * 0.72;
    const barH = Math.max(5, Math.round(ts * 0.09));
    const bx = cx - barW / 2;
    const by = this.offsetY + (unit.y + 1) * ts - barH - 4;
    const ratio = Math.max(0, unit.hp / unit.maxHp);

    ctx.fillStyle = 'rgba(8, 12, 18, 0.9)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    if (previewHp !== null && previewHp < unit.hp) {
      const remainRatio = Math.max(0, Math.min(ratio, previewHp / unit.maxHp));
      ctx.fillStyle = isBlue ? '#38bdf8' : '#f87171';
      ctx.fillRect(bx, by, barW * remainRatio, barH);
      const pulse = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(this.time * 10));
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = previewHp <= 0 ? '#fef08a' : '#fbbf24';
      ctx.fillRect(bx + barW * remainRatio, by, barW * (ratio - remainRatio), barH);
      ctx.restore();
    } else {
      ctx.fillStyle = ratio > 0.5 ? (isBlue ? '#38bdf8' : '#f87171') : ratio > 0.25 ? '#fbbf24' : '#ef4444';
      ctx.fillRect(bx, by, barW * ratio, barH);
    }

    // Active ready-pip dot
    if (unit.team === currentTeam && !unit.acted) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(bx - 4, by + barH / 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (unit.level > 1) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = `700 ${Math.round(ts * 0.19)}px "Chakra Petch", sans-serif`;
      ctx.textAlign = 'right';
      ctx.strokeStyle = '#0b1118';
      ctx.lineWidth = 2.5;
      ctx.strokeText(`R${unit.level}`, bx + barW + 2, this.offsetY + unit.y * ts + ts * 0.2);
      ctx.fillText(`R${unit.level}`, bx + barW + 2, this.offsetY + unit.y * ts + ts * 0.2);
    }

    ctx.restore();
  }

  drawProjectile(pr) {
    const ctx = this.ctx;
    const x = pr.ax + (pr.bx - pr.ax) * pr.t;
    const y = pr.ay + (pr.by - pr.ay) * pr.t;
    const ang = Math.atan2(pr.by - pr.ay, pr.bx - pr.ax);

    ctx.save();
    if (pr.type === 'tome') {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    } else if (pr.type === 'staff') {
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Glowing laser / railgun tracer bolt
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.strokeStyle = pr.type === 'bow' ? '#a3e635' : '#38bdf8';
      ctx.lineWidth = pr.type === 'bow' ? 3 : 2.5;
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(10, 0);
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(10, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
