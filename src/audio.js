// Synthesized Web Audio tactical sound effects (no external audio files required)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  tone(freq, dur = 0.08, type = 'triangle', vol = 0.1, freqEnd = null, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur = 0.1, vol = 0.08, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const bufSize = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t0);
  }

  select() {
    this.tone(520, 0.06, 'triangle', 0.08, 660);
  }

  move() {
    this.tone(170, 0.055, 'sine', 0.08, 110, 0);
    this.tone(190, 0.055, 'sine', 0.06, 120, 0.09);
  }

  hover() {
    this.tone(680, 0.028, 'sine', 0.025, 740);
  }

  cancel() {
    this.tone(360, 0.07, 'triangle', 0.06, 240);
  }

  hit(weapon = 'sword', isCrit = false) {
    if (weapon === 'tome' || weapon === 'staff') {
      this.tone(420, 0.18, 'sawtooth', 0.08, 880);
      this.tone(640, 0.22, 'triangle', 0.07, 320, 0.06);
    } else if (weapon === 'bow') {
      this.tone(340, 0.12, 'triangle', 0.1, 120);
      this.noise(0.06, 0.07, 0.05);
    } else if (weapon === 'axe') {
      this.noise(0.14, 0.14);
      this.tone(150, 0.18, 'sawtooth', 0.12, 55);
    } else {
      this.noise(0.09, 0.1);
      this.tone(520, 0.11, 'square', 0.06, 140);
    }
    if (isCrit) {
      this.tone(110, 0.28, 'sawtooth', 0.14, 45, 0.02);
      this.tone(880, 0.25, 'triangle', 0.09, 1320, 0.03);
    }
  }

  miss() {
    this.noise(0.09, 0.05);
    this.tone(320, 0.08, 'sine', 0.04, 180);
  }

  heal() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.tone(n, 0.22, 'sine', 0.06, null, i * 0.06);
    });
  }

  turnBanner(isBlue) {
    const base = isBlue ? 392 : 329.63;
    this.tone(base, 0.18, 'triangle', 0.08, null, 0);
    this.tone(base * 1.25, 0.22, 'triangle', 0.08, null, 0.11);
    this.tone(base * 1.5, 0.34, 'triangle', 0.09, null, 0.22);
  }

  victory() {
    const notes = [392, 493.88, 587.33, 783.99];
    notes.forEach((n, i) => {
      this.tone(n, 0.35, 'triangle', 0.09, null, i * 0.11);
    });
  }

  defeat() {
    const notes = [329.63, 293.66, 261.63, 196];
    notes.forEach((n, i) => {
      this.tone(n, 0.36, 'sawtooth', 0.05, null, i * 0.14);
    });
  }
}

export const sfx = new SoundEngine();
