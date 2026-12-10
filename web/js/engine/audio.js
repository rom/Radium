// Sound: every effect and the music are synthesised with WebAudio, so the
// game ships no audio files.

export class Audio {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.muted = false;
    this.music = null;
    this.noiseBuf = null;
    this.last = {};
  }

  // Must be called from a user gesture (browsers block audio until then).
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.ratio.value = 4;
    this.master = ctx.createGain();
    this.sfx = ctx.createGain();
    this.mus = ctx.createGain();
    this.sfx.connect(this.master);
    this.mus.connect(this.master);
    this.master.connect(this.comp);
    this.comp.connect(ctx.destination);
    // short stereo-ish reverb for space ambience
    this.verb = ctx.createConvolver();
    this.verb.buffer = this.impulse(1.8);
    this.verbGain = ctx.createGain();
    this.verbGain.gain.value = 0.22;
    this.verb.connect(this.verbGain);
    this.verbGain.connect(this.master);
    const n = ctx.sampleRate * 1.5;
    this.noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
  }

  impulse(sec) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return b;
  }

  applyVolumes() {
    if (!this.ctx) return;
    const s = this.settings;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : s.masterVolume, t, 0.03);
    this.sfx.gain.setTargetAtTime(s.sfxVolume, t, 0.03);
    this.mus.gain.setTargetAtTime(s.musicVolume * 0.6, t, 0.03);
  }

  toggleMute() { this.muted = !this.muted; this.applyVolumes(); return this.muted; }

  // rate limit identical sounds (dozens of hits in one frame would clip)
  gate(name, ms) {
    const now = performance.now();
    if (this.last[name] && now - this.last[name] < ms) return false;
    this.last[name] = now;
    return true;
  }

  env(g, t, a, peak, d, end = 0.0001) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(end, t + a + d);
  }

  tone({ type = 'square', f0 = 440, f1 = f0, dur = 0.15, vol = 0.2, attack = 0.005, pan = 0, filter = 0, q = 1, verb = 0, delay = 0 }) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    this.env(g, t, attack, vol, dur);
    let node = o;
    if (filter) {
      const bq = ctx.createBiquadFilter();
      bq.type = 'lowpass';
      bq.frequency.value = filter;
      bq.Q.value = q;
      node.connect(bq);
      node = bq;
    }
    node.connect(g);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(this.sfx); } else g.connect(this.sfx);
    if (verb) { const vg = ctx.createGain(); vg.gain.value = verb; g.connect(vg); vg.connect(this.verb); }
    o.start(t);
    o.stop(t + attack + dur + 0.05);
  }

  noise({ dur = 0.3, vol = 0.3, f0 = 2000, f1 = 200, type = 'lowpass', q = 1, pan = 0, attack = 0.003, verb = 0.3, delay = 0 }) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const bq = ctx.createBiquadFilter();
    bq.type = type;
    bq.Q.value = q;
    bq.frequency.setValueAtTime(f0, t);
    bq.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    this.env(g, t, attack, vol, dur);
    src.connect(bq);
    bq.connect(g);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); p.connect(this.sfx); } else g.connect(this.sfx);
    if (verb) { const vg = ctx.createGain(); vg.gain.value = verb; g.connect(vg); vg.connect(this.verb); }
    src.start(t, Math.random() * 0.5);
    src.stop(t + attack + dur + 0.05);
  }

  play(name, pan = 0) {
    if (!this.ctx || this.muted) return;
    switch (name) {
      case 'laser':
        if (!this.gate(name, 45)) return;
        this.tone({ type: 'sawtooth', f0: 2400, f1: 520, dur: 0.09, vol: 0.07, filter: 5000, pan });
        this.tone({ type: 'square', f0: 1200, f1: 300, dur: 0.06, vol: 0.03, pan });
        break;
      case 'hit':
        if (!this.gate(name, 30)) return;
        this.noise({ dur: 0.06, vol: 0.12, f0: 6000, f1: 2000, type: 'bandpass', q: 2, pan, verb: 0 });
        break;
      case 'clink':
        if (!this.gate(name, 40)) return;
        this.tone({ type: 'triangle', f0: 1800, f1: 1400, dur: 0.05, vol: 0.05, pan });
        break;
      case 'boom':
        if (!this.gate(name, 40)) return;
        this.noise({ dur: 0.55, vol: 0.38, f0: 2400, f1: 90, pan, verb: 0.35 });
        this.tone({ type: 'sine', f0: 140, f1: 38, dur: 0.4, vol: 0.35, pan });
        break;
      case 'bigboom':
        this.noise({ dur: 1.6, vol: 0.55, f0: 1600, f1: 40, pan, verb: 0.6 });
        this.tone({ type: 'sine', f0: 90, f1: 24, dur: 1.2, vol: 0.5 });
        this.tone({ type: 'sawtooth', f0: 70, f1: 30, dur: 0.9, vol: 0.12, filter: 300 });
        break;
      case 'core':
        this.noise({ dur: 0.9, vol: 0.4, f0: 3000, f1: 80, pan, verb: 0.6 });
        [523, 659, 784, 1046].forEach((f, i) => this.tone({ type: 'triangle', f0: f, dur: 0.25, vol: 0.09, delay: i * 0.06, verb: 0.5, pan }));
        break;
      case 'die':
        this.noise({ dur: 1.4, vol: 0.55, f0: 3000, f1: 60, verb: 0.6 });
        this.tone({ type: 'sawtooth', f0: 600, f1: 40, dur: 1.2, vol: 0.2, filter: 1600 });
        break;
      case 'flip':
        this.noise({ dur: 0.45, vol: 0.14, f0: 300, f1: 3200, type: 'bandpass', q: 3, verb: 0.2 });
        this.tone({ type: 'sine', f0: 220, f1: 660, dur: 0.4, vol: 0.06 });
        break;
      case 'bank':
        if (!this.gate(name, 200)) return;
        this.noise({ dur: 0.22, vol: 0.07, f0: 800, f1: 2400, type: 'bandpass', q: 4, verb: 0 });
        break;
      case 'mine':
        if (!this.gate(name, 120)) return;
        this.tone({ type: 'square', f0: 220, f1: 880, dur: 0.18, vol: 0.05, filter: 2000, pan });
        break;
      case 'enemyShot':
        if (!this.gate(name, 70)) return;
        this.tone({ type: 'square', f0: 700, f1: 300, dur: 0.12, vol: 0.04, filter: 2500, pan });
        break;
      case 'wave':
        this.tone({ type: 'triangle', f0: 880, dur: 0.08, vol: 0.06 });
        this.tone({ type: 'triangle', f0: 1320, dur: 0.12, vol: 0.06, delay: 0.08 });
        break;
      case 'waveBonus':
        [784, 988, 1175, 1568].forEach((f, i) => this.tone({ type: 'square', f0: f, dur: 0.09, vol: 0.05, filter: 4000, delay: i * 0.05 }));
        break;
      case 'alarm':
        for (let i = 0; i < 3; i++) {
          this.tone({ type: 'square', f0: 880, dur: 0.16, vol: 0.07, filter: 3000, delay: i * 0.36 });
          this.tone({ type: 'square', f0: 660, dur: 0.16, vol: 0.07, filter: 3000, delay: i * 0.36 + 0.18 });
        }
        break;
      case 'land':
        [880, 740, 587, 440].forEach((f, i) => this.tone({ type: 'triangle', f0: f, dur: 0.22, vol: 0.08, delay: i * 0.12, verb: 0.4 }));
        this.noise({ dur: 1.2, vol: 0.1, f0: 1200, f1: 200, verb: 0.3 });
        break;
      case 'tick':
        this.tone({ type: 'square', f0: 1500, dur: 0.025, vol: 0.035, filter: 5000 });
        break;
      case 'bonus':
        [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone({ type: 'square', f0: f, dur: 0.14, vol: 0.06, filter: 5000, delay: i * 0.07, verb: 0.4 }));
        break;
      case 'nobonus':
        this.tone({ type: 'sawtooth', f0: 220, f1: 110, dur: 0.45, vol: 0.1, filter: 900 });
        break;
      case 'life':
        [659, 784, 988, 1318, 988, 1318].forEach((f, i) => this.tone({ type: 'triangle', f0: f, dur: 0.12, vol: 0.08, delay: i * 0.08, verb: 0.4 }));
        break;
      case 'menu':
        if (!this.gate(name, 40)) return;
        this.tone({ type: 'triangle', f0: 1200, f1: 1400, dur: 0.05, vol: 0.05 });
        break;
      case 'select':
        this.tone({ type: 'triangle', f0: 880, f1: 1760, dur: 0.12, vol: 0.07 });
        break;
      case 'back':
        this.tone({ type: 'triangle', f0: 900, f1: 500, dur: 0.1, vol: 0.06 });
        break;
      case 'start':
        [392, 523, 659, 784].forEach((f, i) => this.tone({ type: 'sawtooth', f0: f, dur: 0.3, vol: 0.06, filter: 2400, delay: i * 0.09, verb: 0.5 }));
        break;
      case 'gameover':
        [392, 330, 262, 196].forEach((f, i) => this.tone({ type: 'sawtooth', f0: f, dur: 0.45, vol: 0.08, filter: 1400, delay: i * 0.3, verb: 0.6 }));
        break;
      case 'warn':
        if (!this.gate(name, 400)) return;
        this.tone({ type: 'square', f0: 1100, dur: 0.05, vol: 0.04, filter: 3000 });
        break;
    }
  }

  // ---- music ---------------------------------------------------------------
  // A small step sequencer: kick, hat, bass and an arpeggio, scheduled ahead
  // of time from a timer. Each level picks a root note and pattern variant.

  startMusic(variant = 0, intensity = 1) {
    if (!this.ctx) return;
    this.stopMusic();
    const root = [45, 43, 41, 47, 44, 46, 40, 42, 48, 39, 45, 38][variant % 12];
    const m = {
      variant, root, bpm: 124 + (variant % 4) * 4, step: 0, next: this.ctx.currentTime + 0.08, intensity,
      timer: null,
    };
    // natural minor progression i - VI - III - VII (in semitones from root)
    const progs = [[0, 8, 3, 10], [0, 5, 8, 7], [0, 3, 8, 10], [0, 10, 8, 7]];
    m.prog = progs[variant % progs.length];
    m.arp = [[0, 7, 12, 15], [0, 3, 7, 12], [0, 12, 7, 15], [0, 7, 3, 10]][(variant >> 1) % 4];
    this.music = m;
    const tick = () => {
      if (this.music !== m) return;
      while (m.next < this.ctx.currentTime + 0.15) {
        this.musicStep(m, m.next);
        m.next += 60 / m.bpm / 4;
        m.step++;
      }
      m.timer = setTimeout(tick, 40);
    };
    tick();
  }

  setIntensity(v) { if (this.music) this.music.intensity = v; }

  stopMusic() {
    if (this.music && this.music.timer) clearTimeout(this.music.timer);
    this.music = null;
  }

  musicStep(m, t) {
    const ctx = this.ctx;
    const s = m.step % 16;
    const bar = Math.floor(m.step / 16) % 4;
    const chord = m.root + m.prog[bar];
    const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
    const out = this.mus;
    const voice = (type, freq, dur, vol, cutoff, at = t) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(cutoff, at);
      f.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff * 0.25), at + dur);
      f.Q.value = 6;
      const g = ctx.createGain();
      this.env(g, at, 0.004, vol, dur);
      o.connect(f); f.connect(g); g.connect(out);
      o.start(at); o.stop(at + dur + 0.05);
      return g;
    };
    // kick on beats
    if (s % 4 === 0) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      this.env(g, t, 0.002, 0.55, 0.22);
      o.connect(g); g.connect(out);
      o.start(t); o.stop(t + 0.3);
    }
    // snare-ish clap on 4 and 12
    if (m.intensity > 0.4 && (s === 4 || s === 12)) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.8;
      const g = ctx.createGain();
      this.env(g, t, 0.002, 0.16, 0.14);
      src.connect(f); f.connect(g); g.connect(out);
      const vg = ctx.createGain(); vg.gain.value = 0.5; g.connect(vg); vg.connect(this.verb);
      src.start(t, Math.random()); src.stop(t + 0.2);
    }
    // hats on off-beats
    if (s % 2 === 1 || (m.intensity > 0.8 && s % 1 === 0)) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = 'highpass'; f.frequency.value = 7000;
      const g = ctx.createGain();
      this.env(g, t, 0.001, s % 2 ? 0.07 : 0.03, 0.04);
      src.connect(f); f.connect(g); g.connect(out);
      src.start(t, Math.random()); src.stop(t + 0.08);
    }
    // bass: driving eighths with octave jumps
    if (s % 2 === 0) {
      const n = chord - 12 + (s % 8 === 6 ? 12 : 0);
      voice('sawtooth', hz(n), 0.18, 0.16, 900 + 500 * m.intensity);
    }
    // arpeggio
    if (m.intensity > 0.25) {
      const n = chord + 12 + m.arp[s % 4] + (s >= 8 && m.variant % 2 ? 12 : 0);
      const g = voice('square', hz(n), 0.11, 0.035 + 0.02 * m.intensity, 2600 + 1800 * m.intensity);
      const vg = ctx.createGain(); vg.gain.value = 0.6; g.connect(vg); vg.connect(this.verb);
    }
    // pad on bar start
    if (s === 0) {
      for (const iv of [0, 3, 7]) {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = hz(chord + iv);
        o.detune.value = (Math.random() - 0.5) * 12;
        const g = ctx.createGain();
        const dur = 60 / m.bpm * 4;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.03, t + 0.4);
        g.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(out);
        const vg = ctx.createGain(); vg.gain.value = 0.8; g.connect(vg); vg.connect(this.verb);
        o.start(t); o.stop(t + dur + 0.05);
      }
    }
  }
}
