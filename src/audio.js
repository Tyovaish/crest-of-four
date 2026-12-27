// Synthesized Web Audio sci-fi XCOM tactical sound effects (no external audio files required)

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

  tone(freq, dur = 0.08, type = 'triangle', vol = 0.09, freqEnd = null, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur = 0.1, vol = 0.08, delay = 0, freq = 1400) {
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
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t0);
  }

  select() {
    this.tone(740, 0.045, 'square', 0.035, 980);
  }

  move() {
    this.tone(180, 0.05, 'triangle', 0.06, 95, 0);
    this.tone(150, 0.05, 'triangle', 0.05, 85, 0.08);
  }

  hover() {
    this.tone(920, 0.022, 'sine', 0.02, 1080);
  }

  cancel() {
    this.tone(420, 0.055, 'triangle', 0.05, 220);
  }

  // Crisp XCOM enemy spotted radar alert!
  contact() {
    this.tone(660, 0.09, 'sawtooth', 0.06, 660, 0);
    this.tone(880, 0.14, 'sawtooth', 0.07, 880, 0.09);
    this.tone(1320, 0.18, 'sine', 0.05, 990, 0.18);
  }

  // Mechanical magazine eject + lock reload SFX
  reload() {
    this.tone(320, 0.05, 'square', 0.05, 190, 0);
    this.noise(0.04, 0.05, 0.07, 2100);
    this.tone(540, 0.06, 'square', 0.055, 720, 0.14);
  }

  hit(weapon = 'sword', isCrit = false) {
    if (weapon === 'tome' || weapon === 'staff') {
      // Psionic blast
      this.tone(520, 0.22, 'sawtooth', 0.07, 160);
      this.tone(980, 0.18, 'sine', 0.06, 360, 0.03);
    } else if (weapon === 'bow') {
      // Railgun sniper crack
      this.noise(0.12, 0.14, 0, 2200);
      this.tone(920, 0.18, 'sawtooth', 0.09, 110);
    } else if (weapon === 'axe') {
      // Heavy breach shotgun boom
      this.noise(0.18, 0.16, 0, 620);
      this.tone(140, 0.2, 'sawtooth', 0.12, 42);
    } else if (weapon === 'lance') {
      // Tactical carbine 2-round burst
      this.noise(0.06, 0.1, 0, 1900);
      this.tone(360, 0.06, 'square', 0.05, 110, 0);
      this.noise(0.06, 0.1, 0.075, 1900);
      this.tone(360, 0.06, 'square', 0.05, 110, 0.075);
    } else {
      // Arc shockblade slash
      this.tone(1100, 0.1, 'sawtooth', 0.07, 220);
      this.noise(0.09, 0.09, 0.02, 2600);
    }
    if (isCrit) {
      this.tone(95, 0.3, 'sawtooth', 0.14, 38, 0.02);
      this.tone(1180, 0.22, 'triangle', 0.08, 1680, 0.03);
    }
  }

  miss() {
    this.noise(0.08, 0.04, 0, 1600);
    this.tone(300, 0.08, 'sine', 0.04, 150);
  }

  heal() {
    const notes = [587.33, 739.99, 880, 1174.66];
    notes.forEach((n, i) => {
      this.tone(n, 0.2, 'sine', 0.055, null, i * 0.055);
    });
  }

  turnBanner(isBlue) {
    const base = isBlue ? 329.63 : 246.94;
    this.tone(base, 0.15, 'sawtooth', 0.045, null, 0);
    this.tone(base * 1.25, 0.18, 'triangle', 0.06, null, 0.1);
    this.tone(base * 1.5, 0.3, 'triangle', 0.065, null, 0.2);
  }

  victory() {
    const notes = [392, 493.88, 587.33, 783.99];
    notes.forEach((n, i) => {
      this.tone(n, 0.32, 'triangle', 0.075, null, i * 0.1);
    });
  }

  defeat() {
    const notes = [293.66, 261.63, 220, 174.61];
    notes.forEach((n, i) => {
      this.tone(n, 0.34, 'sawtooth', 0.045, null, i * 0.13);
    });
  }
}

export const sfx = new SoundEngine();
