// High-DPI Canvas tactical renderer with sunlit cartography tiles, multi-part hero sprites,
// tactical overlays, path arrows, projectiles, particles, and floating combat numbers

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
    this.unitVisualOffsets = new Map(); // unit.id -> { x, y, flash, scale }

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

    // On portrait/narrow screens, size tiles to fill the vertical height generously so the map is large & scrollable
    const isPortraitOrNarrow = w < 640 || h > w * 1.05;
    const pad = isPortraitOrNarrow ? 4 : Math.min(18, Math.floor(Math.min(w, h) * 0.03));
    const tsW = (w - pad * 2) / GRID_COLS;
    const tsH = (h - pad * 2) / GRID_ROWS;

    this.fitTileSize = Math.max(20, Math.min(tsW, tsH));
    if (isPortraitOrNarrow) {
      // Fill screen height cleanly (up to 92px tiles) so players pan horizontally across the 10 columns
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
    // Re-sync if container layout changed since last resize (mobile address bar / rotation / sheet)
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

  addFloater(tileX, tileY, text, color = '#fff7ed', big = false) {
    const c = this.tileCenter(tileX, tileY);
    this.floaters.push({
      x: c.x,
      y: c.y - this.tileSize * 0.35,
      vy: -36,
      text,
      color,
      big,
      life: 1.15,
      maxLife: 1.15,
    });
  }

  spawnBurst(tileX, tileY, color = '#f59e0b', count = 12) {
    const c = this.tileCenter(tileX, tileY);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 40 + Math.random() * 90;
      this.particles.push({
        x: c.x,
        y: c.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 2 + Math.random() * 3.5,
        color,
        life: 0.42 + Math.random() * 0.25,
        maxLife: 0.65,
      });
    }
  }

  spawnProjectile(fromTile, toTile, type = 'arrow', duration = 0.22) {
    const a = this.tileCenter(fromTile.x, fromTile.y);
    const b = this.tileCenter(toTile.x, toTile.y);
    this.projectiles.push({
      ax: a.x, ay: a.y, bx: b.x, by: b.y,
      type,
      t: 0,
      duration,
    });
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

    // Clear with warm cartography table margin
    ctx.fillStyle = '#2d241b';
    ctx.fillRect(0, 0, this.width, this.height);

    // Apply micro screen shake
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

    // Carved wooden & brass map frame shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#4a3826';
    ctx.fillRect(this.offsetX - framePad, this.offsetY - framePad, bw + framePad * 2, bh + framePad * 2);
    ctx.restore();

    // Brass inlaid border
    ctx.strokeStyle = '#b08a3e';
    ctx.lineWidth = this.width < 640 ? 1.5 : 2;
    ctx.strokeRect(this.offsetX - (framePad - 1), this.offsetY - (framePad - 1), bw + (framePad - 1) * 2, bh + (framePad - 1) * 2);

    // 1. Draw Terrain Tiles
    const biome = state.level.biome;
    for (let y = 0; y < GRID_ROWS; y++) {
      for (let x = 0; x < GRID_COLS; x++) {
        this.drawTile(x, y, state.level.grid[y][x], state.level.decor[y][x], biome, state.level.grid);
      }
    }

    // 2. Subtle grid lines
    ctx.strokeStyle = 'rgba(43, 33, 24, 0.16)';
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

    // 3. Danger Zone Overlay
    if (state.showDanger && state.dangerZone) {
      ctx.save();
      for (const k of state.dangerZone) {
        const [x, y] = k.split(',').map(Number);
        const px = this.offsetX + x * ts;
        const py = this.offsetY + y * ts;
        ctx.fillStyle = 'rgba(166, 50, 50, 0.24)';
        ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
        ctx.strokeStyle = 'rgba(166, 50, 50, 0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px + 4, py + ts - 4);
        ctx.lineTo(px + ts - 4, py + 4);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Tactical Movement, Attack, and Heal Range Overlays
    if (state.reachableTiles && state.phase === 'selected') {
      for (const pos of state.reachableTiles.values()) {
        this.drawOverlayTile(pos.x, pos.y, 'rgba(38, 108, 188, 0.34)', 'rgba(130, 190, 255, 0.72)');
      }
    }
    if (state.attackPreviewTiles && (state.phase === 'selected' || state.phase === 'action')) {
      for (const c of state.attackPreviewTiles) {
        this.drawOverlayTile(c.x, c.y, 'rgba(190, 48, 48, 0.34)', 'rgba(255, 130, 130, 0.78)');
      }
    }
    if (state.healPreviewTiles && (state.phase === 'selected' || state.phase === 'action')) {
      for (const c of state.healPreviewTiles) {
        this.drawOverlayTile(c.x, c.y, 'rgba(65, 152, 78, 0.36)', 'rgba(145, 235, 155, 0.85)');
      }
    }

    // 5. Movement Path Arrow
    if (state.previewPath && state.previewPath.length > 1) {
      this.drawPathArrow(state.previewPath);
    }

    // 6. Hover Tile Highlight
    if (state.hoverTile) {
      const { x, y } = state.hoverTile;
      const px = this.offsetX + x * ts;
      const py = this.offsetY + y * ts;
      ctx.strokeStyle = '#f8e6b4';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(px + 2, py + 2, ts - 4, ts - 4);
    }

    // 7. Selected Unit Glow Ring
    if (state.selectedUnit && state.selectedUnit.alive) {
      const su = state.selectedUnit;
      const c = this.tileCenter(su.x, su.y);
      const pulse = 0.75 + 0.25 * Math.sin(this.time * 5);
      ctx.save();
      ctx.strokeStyle = `rgba(248, 212, 108, ${pulse})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y + ts * 0.24, ts * 0.36, ts * 0.16, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 8. Draw Alive Units (sorted by Y for natural overlap)
    const aliveUnits = state.units.filter((u) => u.alive).sort((a, b) => a.y - b.y);
    const fc = state.pendingForecast;
    for (const unit of aliveUnits) {
      let previewHp = null;
      if (fc) {
        if (fc.attacker.id === unit.id) previewHp = fc.projAtkHp;
        else if (fc.defender.id === unit.id) previewHp = fc.projDefHp;
      }
      this.drawUnit(unit, state.currentTeam, state.selectedUnit?.id === unit.id, previewHp);
    }

    // 9. Draw Projectiles
    for (const pr of this.projectiles) {
      this.drawProjectile(pr);
    }

    // 10. Draw Particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 11. Draw Floating Numbers
    for (const f of this.floaters) {
      const alpha = Math.min(1, (f.life / f.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `700 ${f.big ? Math.round(ts * 0.38) : Math.round(ts * 0.28)}px Cinzel, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(28, 20, 14, 0.9)';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // 12. Subtle biome sunlit wash
    ctx.fillStyle = biome.ambient;
    ctx.fillRect(this.offsetX, this.offsetY, bw, bh);

    // 13. Subtle scroll indicator bar when map overflows viewport (mobile pan cue)
    const pad = this._pad ?? 4;
    if (bw > this.width - pad * 2 + 1) {
      const trackW = this.width - 24;
      const trackX = 12;
      const trackY = this.height - 7;
      const thumbW = Math.max(36, trackW * (this.width / bw));
      const maxScroll = bw + pad * 2 - this.width;
      const scrollRatio = Math.max(0, Math.min(1, (pad - this.offsetX) / Math.max(1, maxScroll)));
      ctx.fillStyle = 'rgba(20, 14, 10, 0.42)';
      ctx.beginPath();
      ctx.roundRect(trackX, trackY, trackW, 4, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(232, 198, 112, 0.85)';
      ctx.beginPath();
      ctx.roundRect(trackX + (trackW - thumbW) * scrollRatio, trackY, thumbW, 4, 2);
      ctx.fill();
    }

    ctx.restore();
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

    // Base fill
    if (type === 'water') {
      ctx.fillStyle = biome.water[0];
      ctx.fillRect(px, py, ts, ts);
      // Animated water shimmer ripples
      const wave = Math.sin(this.time * 2 + x * 1.1 + y * 0.8) * 3;
      ctx.strokeStyle = biome.water[2];
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.18 + wave, py + ts * 0.34);
      ctx.quadraticCurveTo(px + ts * 0.42 + wave, py + ts * 0.27, px + ts * 0.62 + wave, py + ts * 0.34);
      ctx.moveTo(px + ts * 0.32 - wave, py + ts * 0.68);
      ctx.quadraticCurveTo(px + ts * 0.55 - wave, py + ts * 0.61, px + ts * 0.78 - wave, py + ts * 0.68);
      ctx.stroke();
      ctx.globalAlpha = 1;
      // Soft shoreline highlight if adjacent to land
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      if (y > 0 && grid[y - 1][x] !== 'water') ctx.fillRect(px, py, ts, 4);
      return;
    }

    // Standard land base
    const baseColors = biome.plain;
    ctx.fillStyle = alt ? baseColors[0] : baseColors[1];
    ctx.fillRect(px, py, ts, ts);

    // Subtle grass tufts / pebbles on plains
    if (type === 'plain' && decor.v > 0.45) {
      ctx.strokeStyle = 'rgba(43, 55, 25, 0.22)';
      ctx.lineWidth = 1.2;
      const gx = px + (0.2 + decor.v2 * 0.6) * ts;
      const gy = py + (0.25 + decor.v * 0.5) * ts;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx - 2.5, gy - 5);
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + 2, gy - 6);
      ctx.stroke();
    }

    if (type === 'road') {
      const overWater =
        (y > 0 && grid[y - 1][x] === 'water') ||
        (y < GRID_ROWS - 1 && grid[y + 1][x] === 'water');
      ctx.fillStyle = overWater ? '#a68255' : (alt ? biome.road[0] : biome.road[1]);
      ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
      if (overWater) {
        // Wooden bridge planks & railings
        ctx.strokeStyle = '#6e4e2a';
        ctx.lineWidth = 1.5;
        for (let i = 1; i <= 3; i++) {
          const bx = px + (ts * i) / 4;
          ctx.beginPath();
          ctx.moveTo(bx, py + 3);
          ctx.lineTo(bx, py + ts - 3);
          ctx.stroke();
        }
        ctx.fillStyle = '#5c3f1e';
        ctx.fillRect(px, py + 1, ts, 4);
        ctx.fillRect(px, py + ts - 5, ts, 4);
      } else {
        // Cobblestone specks
        ctx.fillStyle = 'rgba(85, 68, 45, 0.16)';
        ctx.fillRect(px + ts * 0.22, py + ts * 0.28, ts * 0.18, ts * 0.12);
        ctx.fillRect(px + ts * 0.56, py + ts * 0.58, ts * 0.2, ts * 0.14);
      }
      return;
    }



    if (type === 'forest') {
      ctx.fillStyle = biome.forest[0];
      ctx.fillRect(px, py, ts, ts);
      const sway = Math.sin(this.time * 1.4 + x * 0.9 + y * 1.3) * 1.1;
      const trees = [
        { cx: px + ts * 0.3, cy: py + ts * 0.44, r: ts * 0.22 },
        { cx: px + ts * 0.7, cy: py + ts * 0.48, r: ts * 0.21 },
        { cx: px + ts * 0.5, cy: py + ts * 0.68, r: ts * 0.23 },
      ];
      const isPine = biome.id === 'frost' || biome.id === 'moor';
      for (const tr of trees) {
        ctx.fillStyle = 'rgba(18, 26, 16, 0.26)';
        ctx.beginPath();
        ctx.ellipse(tr.cx + 1.5, tr.cy + tr.r * 0.64, tr.r * 0.85, tr.r * 0.32, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#5a402a';
        ctx.fillRect(tr.cx - 2, tr.cy + 1, 4, tr.r * 0.56);

        if (isPine) {
          // Layered evergreen pine
          for (let tier = 0; tier < 2; tier++) {
            const topY = tr.cy - tr.r * (1.35 - tier * 0.42);
            const botY = tr.cy + tr.r * (0.28 - tier * 0.32);
            const w = tr.r * (1.05 - tier * 0.2);
            ctx.fillStyle = tier === 0 ? biome.forest[2] : biome.forest[1];
            ctx.beginPath();
            ctx.moveTo(tr.cx + sway, topY);
            ctx.lineTo(tr.cx + w + sway * 0.5, botY);
            ctx.lineTo(tr.cx - w + sway * 0.5, botY);
            ctx.closePath();
            ctx.fill();
          }
          if (biome.id === 'frost') {
            // Snow-dusted tip
            ctx.fillStyle = 'rgba(240, 248, 255, 0.82)';
            ctx.beginPath();
            ctx.moveTo(tr.cx + sway, tr.cy - tr.r * 1.35);
            ctx.lineTo(tr.cx + tr.r * 0.36 + sway * 0.6, tr.cy - tr.r * 0.82);
            ctx.lineTo(tr.cx - tr.r * 0.36 + sway * 0.6, tr.cy - tr.r * 0.82);
            ctx.closePath();
            ctx.fill();
          }
        } else {
          // Sunlit oak canopy
          ctx.fillStyle = biome.forest[2];
          ctx.beginPath();
          ctx.arc(tr.cx + sway, tr.cy - 2, tr.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = biome.forest[1];
          ctx.beginPath();
          ctx.arc(tr.cx + sway - tr.r * 0.2, tr.cy - tr.r * 0.24, tr.r * 0.72, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(255, 248, 200, 0.16)';
          ctx.beginPath();
          ctx.arc(tr.cx + sway - tr.r * 0.32, tr.cy - tr.r * 0.36, tr.r * 0.36, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      return;
    }

    if (type === 'hill') {
      ctx.fillStyle = biome.hill[0];
      ctx.fillRect(px, py, ts, ts);
      // Layered sunlit plateau ridge
      ctx.fillStyle = biome.hill[2];
      ctx.beginPath();
      ctx.ellipse(px + ts * 0.5, py + ts * 0.66, ts * 0.42, ts * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = biome.hill[1];
      ctx.beginPath();
      ctx.ellipse(px + ts * 0.5, py + ts * 0.54, ts * 0.36, ts * 0.19, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = biome.hill[0];
      ctx.beginPath();
      ctx.ellipse(px + ts * 0.48, py + ts * 0.44, ts * 0.26, ts * 0.13, 0, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (type === 'mountain') {
      // Twin craggy peaks
      ctx.fillStyle = 'rgba(20, 18, 15, 0.25)';
      ctx.beginPath();
      ctx.ellipse(px + ts * 0.5, py + ts * 0.84, ts * 0.44, ts * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = biome.mountain[1];
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.08, py + ts * 0.85);
      ctx.lineTo(px + ts * 0.42, py + ts * 0.14);
      ctx.lineTo(px + ts * 0.9, py + ts * 0.85);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = biome.mountain[0];
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.42, py + ts * 0.14);
      ctx.lineTo(px + ts * 0.9, py + ts * 0.85);
      ctx.lineTo(px + ts * 0.52, py + ts * 0.85);
      ctx.closePath();
      ctx.fill();

      // Snow/sun cap
      ctx.fillStyle = biome.mountain[2];
      ctx.beginPath();
      ctx.moveTo(px + ts * 0.42, py + ts * 0.14);
      ctx.lineTo(px + ts * 0.29, py + ts * 0.4);
      ctx.lineTo(px + ts * 0.44, py + ts * 0.35);
      ctx.lineTo(px + ts * 0.56, py + ts * 0.42);
      ctx.closePath();
      ctx.fill();
      return;
    }

    if (type === 'ruin') {
      ctx.fillStyle = biome.ruin[1];
      ctx.fillRect(px + ts * 0.12, py + ts * 0.14, ts * 0.76, ts * 0.72);
      ctx.fillStyle = biome.ruin[0];
      ctx.fillRect(px + ts * 0.18, py + ts * 0.18, ts * 0.64, ts * 0.64);
      // Cracked stone pillars
      ctx.fillStyle = '#6f6556';
      ctx.fillRect(px + ts * 0.22, py + ts * 0.2, ts * 0.14, ts * 0.34);
      ctx.fillRect(px + ts * 0.64, py + ts * 0.26, ts * 0.14, ts * 0.28);
      ctx.fillStyle = '#dfd7c6';
      ctx.fillRect(px + ts * 0.22, py + ts * 0.18, ts * 0.14, ts * 0.08);
      ctx.fillRect(px + ts * 0.64, py + ts * 0.24, ts * 0.14, ts * 0.08);
      return;
    }

    if (type === 'fort') {
      // Stone bastion keep (heals +5 HP)
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(px + ts * 0.14, py + ts * 0.22, ts * 0.76, ts * 0.68);
      ctx.fillStyle = biome.fort[1];
      ctx.fillRect(px + ts * 0.12, py + ts * 0.18, ts * 0.76, ts * 0.66);
      ctx.fillStyle = biome.fort[0];
      ctx.fillRect(px + ts * 0.18, py + ts * 0.24, ts * 0.64, ts * 0.54);
      // Battlements
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = '#ebe2cf';
        ctx.fillRect(px + ts * (0.14 + i * 0.28), py + ts * 0.12, ts * 0.16, ts * 0.14);
      }
      // Arched doorway
      ctx.fillStyle = '#473c2f';
      ctx.beginPath();
      ctx.arc(px + ts * 0.5, py + ts * 0.7, ts * 0.14, Math.PI, 0);
      ctx.lineTo(px + ts * 0.64, py + ts * 0.84);
      ctx.lineTo(px + ts * 0.36, py + ts * 0.84);
      ctx.closePath();
      ctx.fill();
      // Subtle healing cross indicator
      ctx.fillStyle = '#5c9445';
      ctx.fillRect(px + ts * 0.46, py + ts * 0.34, ts * 0.08, ts * 0.22);
      ctx.fillRect(px + ts * 0.39, py + ts * 0.41, ts * 0.22, ts * 0.08);
      return;
    }

    if (type === 'shrine') {
      // Sacred capture shrine tile!
      const glow = 0.25 + 0.15 * Math.sin(this.time * 3);
      ctx.fillStyle = biome.shrine[0];
      ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
      ctx.strokeStyle = biome.shrine[1];
      ctx.lineWidth = 2.5;
      ctx.strokeRect(px + 5, py + 5, ts - 10, ts - 10);

      // Glowing golden rune circle
      ctx.save();
      ctx.strokeStyle = `rgba(217, 155, 38, ${0.65 + glow})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px + ts * 0.5, py + ts * 0.5, ts * 0.28, 0, Math.PI * 2);
      ctx.stroke();

      // Inner diamond crest
      ctx.fillStyle = `rgba(245, 200, 75, ${0.55 + glow})`;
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
    ctx.strokeStyle = '#f8e08e';
    ctx.lineWidth = Math.max(4, ts * 0.12);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(40, 26, 8, 0.55)';
    ctx.shadowBlur = 6;

    ctx.beginPath();
    path.forEach((p, idx) => {
      const c = this.tileCenter(p.x, p.y);
      if (idx === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    ctx.stroke();

    // Arrowhead at destination
    const last = path[path.length - 1];
    const prev = path[path.length - 2];
    const cL = this.tileCenter(last.x, last.y);
    const cP = this.tileCenter(prev.x, prev.y);
    const ang = Math.atan2(cL.y - cP.y, cL.x - cP.x);
    const len = ts * 0.22;
    ctx.fillStyle = '#f8e08e';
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
    const bob = unit.acted ? 0 : Math.sin(this.time * 3.8 + unit.slotIndex * 1.7) * (isSelected ? 2.4 : 1.3);

    const cx = this.offsetX + (unit.x + 0.5) * ts + off.x;
    const cy = this.offsetY + (unit.y + 0.5) * ts + off.y + bob;

    const isBlue = unit.team === 'blue';
    const primary = isBlue ? '#265d9c' : '#a63232';
    const light = isBlue ? '#5b94d6' : '#d9635a';
    const trim = isBlue ? '#e5c165' : '#f0c97a';
    const skin = '#f2cfa8';

    ctx.save();
    if (unit.acted) {
      ctx.filter = 'grayscale(0.62) brightness(0.84)';
    }

    // Ground contact shadow
    ctx.fillStyle = 'rgba(22, 16, 10, 0.36)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ts * 0.28 - bob * 0.5, ts * 0.28, ts * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();

    // Team base medallion ring
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.ellipse(cx, cy + ts * 0.24, ts * 0.25, ts * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = trim;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Subtle cape / mount silhouette
    if (unit.classId === 'lancer') {
      // Warhorse body hint
      ctx.fillStyle = isBlue ? '#6e5847' : '#3d332d';
      ctx.beginPath();
      ctx.ellipse(cx - ts * 0.04, cy + ts * 0.12, ts * 0.22, ts * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Flowing cloak
      ctx.fillStyle = primary;
      ctx.beginPath();
      ctx.moveTo(cx - ts * 0.16, cy - ts * 0.04);
      ctx.lineTo(cx + ts * 0.16, cy - ts * 0.04);
      ctx.lineTo(cx + ts * 0.22, cy + ts * 0.22);
      ctx.lineTo(cx - ts * 0.22, cy + ts * 0.22);
      ctx.closePath();
      ctx.fill();
    }

    // Torso / Armor
    const bodyW = unit.classId === 'bulwark' ? ts * 0.34 : ts * 0.24;
    ctx.fillStyle = unit.classId === 'bulwark' ? '#8c949c' : light;
    ctx.strokeStyle = '#241b13';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(cx - bodyW / 2, cy - ts * 0.08, bodyW, ts * 0.3, 5);
    ctx.fill();
    ctx.stroke();

    // Trim belt/emblem
    ctx.fillStyle = trim;
    ctx.fillRect(cx - bodyW * 0.36, cy + ts * 0.04, bodyW * 0.72, ts * 0.06);

    // Head
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(cx, cy - ts * 0.19, ts * 0.135, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Expressive eyes facing opponent (Blue faces right, Red faces left)
    const lookX = isBlue ? ts * 0.025 : -ts * 0.025;
    if (unit.classId === 'bulwark') {
      ctx.fillStyle = '#2b3036';
      ctx.fillRect(cx + lookX - ts * 0.07, cy - ts * 0.185, ts * 0.14, Math.max(2, ts * 0.04));
    } else {
      ctx.fillStyle = '#241b13';
      const er = Math.max(1.3, ts * 0.022);
      ctx.beginPath();
      ctx.arc(cx + lookX - ts * 0.042, cy - ts * 0.165, er, 0, Math.PI * 2);
      ctx.arc(cx + lookX + ts * 0.042, cy - ts * 0.165, er, 0, Math.PI * 2);
      ctx.fill();
    }

    // Class-distinct headgear
    if (unit.classId === 'vanguard') {
      ctx.fillStyle = trim;
      ctx.beginPath();
      ctx.arc(cx, cy - ts * 0.23, ts * 0.13, Math.PI, 0);
      ctx.fill();
      // Plume
      ctx.fillStyle = primary;
      ctx.beginPath();
      ctx.ellipse(cx + ts * 0.04, cy - ts * 0.35, ts * 0.11, ts * 0.05, -0.3, 0, Math.PI * 2);
      ctx.fill();
    } else if (unit.classId === 'bulwark' || unit.classId === 'lancer') {
      ctx.fillStyle = '#aeb6bd';
      ctx.beginPath();
      ctx.arc(cx, cy - ts * 0.22, ts * 0.145, Math.PI * 0.9, Math.PI * 0.1);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = light;
      ctx.fillRect(cx - ts * 0.03, cy - ts * 0.4, ts * 0.06, ts * 0.12);
    } else if (unit.classId === 'pyromancer') {
      // Wizard hood
      ctx.fillStyle = primary;
      ctx.beginPath();
      ctx.moveTo(cx - ts * 0.18, cy - ts * 0.18);
      ctx.lineTo(cx, cy - ts * 0.44);
      ctx.lineTo(cx + ts * 0.18, cy - ts * 0.18);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (unit.classId === 'cleric') {
      // Sunlit mitre halo
      ctx.fillStyle = '#f8f0d8';
      ctx.beginPath();
      ctx.arc(cx, cy - ts * 0.25, ts * 0.13, Math.PI, 0);
      ctx.fill();
      ctx.strokeStyle = '#d9a429';
      ctx.stroke();
    } else if (unit.classId === 'archer' || unit.classId === 'assassin') {
      ctx.fillStyle = unit.classId === 'archer' ? '#3f5f34' : '#2a2e33';
      ctx.beginPath();
      ctx.arc(cx, cy - ts * 0.21, ts * 0.145, Math.PI * 0.95, Math.PI * 0.05);
      ctx.fill();
      ctx.stroke();
    } else if (unit.classId === 'halberdier') {
      ctx.fillStyle = '#6e655e';
      ctx.beginPath();
      ctx.arc(cx, cy - ts * 0.23, ts * 0.14, Math.PI, 0);
      ctx.fill();
      // Small horns
      ctx.strokeStyle = '#efe6d5';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx - ts * 0.12, cy - ts * 0.24);
      ctx.lineTo(cx - ts * 0.22, cy - ts * 0.36);
      ctx.moveTo(cx + ts * 0.12, cy - ts * 0.24);
      ctx.lineTo(cx + ts * 0.22, cy - ts * 0.36);
      ctx.stroke();
    }

    // Class weapon drawn prominently on right side (left for Red team symmetry)
    const dir = isBlue ? 1 : -1;
    const wx = cx + dir * ts * 0.22;
    const wy = cy + ts * 0.02;
    ctx.strokeStyle = '#241b13';
    ctx.lineWidth = 1.6;
    if (cls.weapon === 'sword') {
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(wx, wy + ts * 0.06);
      ctx.lineTo(wx + dir * ts * 0.09, wy - ts * 0.28);
      ctx.lineTo(wx + dir * ts * 0.03, wy - ts * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = trim;
      ctx.fillRect(wx - 4, wy + 1, 8, 3);
    } else if (cls.weapon === 'lance') {
      ctx.strokeStyle = '#6e4e2a';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(wx - dir * ts * 0.05, wy + ts * 0.22);
      ctx.lineTo(wx + dir * ts * 0.1, wy - ts * 0.34);
      ctx.stroke();
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(wx + dir * ts * 0.12, wy - ts * 0.4);
      ctx.lineTo(wx + dir * ts * 0.04, wy - ts * 0.24);
      ctx.lineTo(wx + dir * ts * 0.14, wy - ts * 0.23);
      ctx.closePath();
      ctx.fill();
    } else if (cls.weapon === 'axe') {
      ctx.strokeStyle = '#5d4026';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(wx - dir * 3, wy + ts * 0.2);
      ctx.lineTo(wx + dir * 5, wy - ts * 0.26);
      ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath();
      ctx.arc(wx + dir * 6, wy - ts * 0.22, ts * 0.11, -Math.PI * 0.6, Math.PI * 0.6);
      ctx.fill();
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (cls.weapon === 'bow') {
      ctx.strokeStyle = '#7c4d25';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(wx, wy, ts * 0.2, isBlue ? -1.1 : Math.PI - 1.1, isBlue ? 1.1 : Math.PI + 1.1);
      ctx.stroke();
    } else if (cls.weapon === 'tome') {
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(wx, wy - ts * 0.08, ts * 0.08 + Math.sin(this.time * 6) * 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(wx, wy - ts * 0.08, ts * 0.04, 0, Math.PI * 2);
      ctx.fill();
    } else if (cls.weapon === 'staff') {
      ctx.strokeStyle = '#b08a3e';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(wx, wy + ts * 0.2);
      ctx.lineTo(wx, wy - ts * 0.28);
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(wx, wy - ts * 0.3, ts * 0.075, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bulwark extra tower shield
    if (unit.classId === 'bulwark') {
      const sx = cx - dir * ts * 0.2;
      ctx.fillStyle = primary;
      ctx.strokeStyle = trim;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(sx - ts * 0.09, cy - ts * 0.08, ts * 0.18, ts * 0.28, 3);
      ctx.fill();
      ctx.stroke();
    }

    // Hit flash overlay
    if (off.flash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${off.flash})`;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.filter = 'none';

    // HP Bar beneath hero
    const barW = ts * 0.72;
    const barH = Math.max(5, Math.round(ts * 0.09));
    const bx = cx - barW / 2;
    const by = this.offsetY + (unit.y + 1) * ts - barH - 4;
    const ratio = Math.max(0, unit.hp / unit.maxHp);

    ctx.fillStyle = 'rgba(20, 14, 10, 0.85)';
    ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
    if (previewHp !== null && previewHp < unit.hp) {
      const remainRatio = Math.max(0, Math.min(ratio, previewHp / unit.maxHp));
      ctx.fillStyle = isBlue ? '#4e9be6' : '#d9534f';
      ctx.fillRect(bx, by, barW * remainRatio, barH);
      const pulse = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(this.time * 10));
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = previewHp <= 0 ? '#fef08a' : '#facc15';
      ctx.fillRect(bx + barW * remainRatio, by, barW * (ratio - remainRatio), barH);
      ctx.restore();
    } else {
      ctx.fillStyle = ratio > 0.5 ? (isBlue ? '#4e9be6' : '#d9534f') : ratio > 0.25 ? '#eab308' : '#ef4444';
      ctx.fillRect(bx, by, barW * ratio, barH);
    }

    // Subtle ready-dot on active team heroes
    if (unit.team === currentTeam && !unit.acted) {
      ctx.fillStyle = '#f8e08e';
      ctx.beginPath();
      ctx.arc(bx - 4, by + barH / 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Level star badge if veteran (Lvl >= 2)
    if (unit.level > 1) {
      ctx.fillStyle = '#f5c542';
      ctx.font = `700 ${Math.round(ts * 0.19)}px Inter, sans-serif`;
      ctx.textAlign = 'right';
      ctx.strokeStyle = '#1f160e';
      ctx.lineWidth = 2.5;
      ctx.strokeText(`L${unit.level}`, bx + barW + 2, this.offsetY + unit.y * ts + ts * 0.2);
      ctx.fillText(`L${unit.level}`, bx + barW + 2, this.offsetY + unit.y * ts + ts * 0.2);
    }

    ctx.restore();
  }

  drawProjectile(pr) {
    const ctx = this.ctx;
    const x = pr.ax + (pr.bx - pr.ax) * pr.t;
    const arc = pr.type === 'arrow' ? Math.sin(pr.t * Math.PI) * -22 : 0;
    const y = pr.ay + (pr.by - pr.ay) * pr.t + arc;
    const ang = Math.atan2(pr.by - pr.ay, pr.bx - pr.ax);

    ctx.save();
    if (pr.type === 'tome') {
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (pr.type === 'staff') {
      ctx.fillStyle = '#86efac';
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.strokeStyle = '#4a3520';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-10, 0);
      ctx.lineTo(10, 0);
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(6, -3.5);
      ctx.lineTo(6, 3.5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}
