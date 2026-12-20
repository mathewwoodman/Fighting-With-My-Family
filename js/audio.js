// Procedural Web Audio API arcade sound synthesizer & gentle chip-rock battle BGM

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.bgmPlaying = false;
    this.master = null;
    this.bgmGain = null;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      this.master.connect(this.ctx.destination);

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = 0.16;
      this.bgmGain.connect(this.master);
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  noiseBuffer(dur = 0.12) {
    const sr = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(sr * dur));
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  playTone(freq, endFreq, dur, type = 'square', vol = 0.3, delay = 0, target = null) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    }
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(target || this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  playNoise(dur, filterFreq, vol = 0.35, q = 1.2, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer(dur);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, t);
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  play(name) {
    if (!this.ctx || this.muted) return;
    switch (name) {
      case 'uiMove':
        this.playTone(620, 740, 0.045, 'triangle', 0.16);
        break;
      case 'uiSelect':
        this.playTone(520, 880, 0.09, 'square', 0.18);
        this.playTone(1040, 1320, 0.12, 'triangle', 0.16, 0.055);
        break;
      case 'uiBack':
        this.playTone(420, 260, 0.08, 'triangle', 0.18);
        break;
      case 'roundBell':
        this.playTone(880, 870, 0.45, 'triangle', 0.28);
        this.playTone(1320, 1300, 0.42, 'sine', 0.18);
        break;
      case 'fightCall':
        this.playTone(330, 520, 0.1, 'sawtooth', 0.24);
        this.playTone(520, 780, 0.18, 'square', 0.22, 0.06);
        this.playNoise(0.14, 1600, 0.2, 0.8, 0.02);
        break;
      case 'whiff':
        this.playNoise(0.08, 1200, 0.18, 1.5);
        this.playTone(260, 110, 0.07, 'triangle', 0.1);
        break;
      case 'whiffHeavy':
        this.playNoise(0.13, 720, 0.24, 1.1);
        this.playTone(190, 75, 0.11, 'triangle', 0.14);
        break;
      case 'punchLight':
        this.playNoise(0.07, 1900, 0.34, 1.0);
        this.playTone(210, 75, 0.08, 'square', 0.22);
        break;
      case 'punchHeavy':
        this.playNoise(0.12, 1100, 0.46, 0.8);
        this.playTone(165, 48, 0.15, 'sawtooth', 0.32);
        this.playTone(90, 38, 0.16, 'sine', 0.35);
        break;
      case 'kickLight':
        this.playNoise(0.08, 1600, 0.3, 1.2);
        this.playTone(185, 68, 0.09, 'triangle', 0.26);
        break;
      case 'kickHeavy':
      case 'sweep':
        this.playNoise(0.14, 900, 0.48, 0.9);
        this.playTone(140, 42, 0.18, 'sawtooth', 0.34);
        this.playTone(85, 32, 0.2, 'sine', 0.38);
        break;
      case 'block':
        this.playTone(460, 290, 0.08, 'square', 0.22);
        this.playNoise(0.05, 2800, 0.24, 2.2);
        break;
      case 'guardBreak':
        this.playNoise(0.28, 1800, 0.5, 0.7);
        this.playTone(380, 90, 0.3, 'sawtooth', 0.34);
        this.playTone(620, 180, 0.2, 'square', 0.2, 0.03);
        break;
      case 'throw':
        this.playNoise(0.16, 700, 0.42, 0.8);
        this.playTone(260, 62, 0.22, 'sawtooth', 0.3);
        break;
      case 'saber':
        this.playTone(140, 260, 0.22, 'sawtooth', 0.24);
        this.playTone(280, 120, 0.28, 'sawtooth', 0.2, 0.06);
        this.playNoise(0.22, 2200, 0.22, 2.8);
        break;
      case 'saberSuper':
        this.playTone(120, 420, 0.18, 'sawtooth', 0.3);
        this.playTone(420, 90, 0.45, 'sawtooth', 0.28, 0.12);
        this.playNoise(0.4, 2600, 0.34, 1.8, 0.08);
        break;
      case 'pokeball':
        this.playTone(360, 820, 0.1, 'triangle', 0.24);
        this.playTone(820, 520, 0.09, 'square', 0.16, 0.06);
        break;
      case 'anchor':
        this.playTone(220, 120, 0.22, 'triangle', 0.28);
        this.playTone(940, 440, 0.16, 'sine', 0.16, 0.02);
        this.playNoise(0.18, 1300, 0.28, 1.6);
        break;
      case 'starBlast':
        this.playTone(480, 1200, 0.12, 'sine', 0.22);
        this.playTone(720, 320, 0.16, 'triangle', 0.2, 0.06);
        break;
      case 'starSuper':
        this.playTone(260, 1320, 0.24, 'sawtooth', 0.26);
        this.playTone(520, 1760, 0.34, 'triangle', 0.22, 0.06);
        this.playNoise(0.32, 2200, 0.28, 1.1, 0.05);
        break;
      case 'superFlash':
        this.playTone(180, 1240, 0.36, 'sawtooth', 0.28);
        this.playTone(360, 880, 0.36, 'square', 0.18);
        this.playNoise(0.28, 3200, 0.24, 1.4);
        break;
      case 'ko':
        this.playNoise(0.45, 520, 0.52, 0.6);
        this.playTone(190, 34, 0.55, 'sawtooth', 0.4);
        this.playTone(98, 28, 0.65, 'sine', 0.44);
        break;
      case 'victory': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((n, i) => {
          this.playTone(n, n, 0.18, 'square', 0.18, i * 0.11);
          this.playTone(n / 2, n / 2, 0.18, 'triangle', 0.16, i * 0.11);
        });
        break;
      }
      case 'land':
        this.playTone(110, 58, 0.06, 'sine', 0.14);
        break;
      case 'jump':
        this.playTone(190, 410, 0.1, 'triangle', 0.14);
        break;
      case 'dash':
        this.playNoise(0.11, 1400, 0.2, 1.5);
        break;
    }
  }

  startBgm(mode = 'battle') {
    this.stopBgm();
    this.bgmPlaying = true;
    this.bgmStep = 0;
    const bpm = mode === 'battle' ? 142 : 112;
    const stepMs = (60 / bpm / 2) * 1000;

    // Punchy classic arcade chord/bass pattern (E minor / G / A / C)
    const bassBattle = [82.4, 82.4, 98, 82.4, 110, 110, 98, 73.4, 65.4, 65.4, 73.4, 82.4, 98, 110, 123.5, 98];
    const leadBattle = [329.6, 0, 392, 0, 440, 392, 329.6, 0, 261.6, 0, 329.6, 392, 493.9, 440, 392, 329.6];
    const bassMenu   = [130.8, 0, 146.8, 0, 164.8, 0, 146.8, 0];

    this.bgmTimer = setInterval(() => {
      if (!this.bgmPlaying || !this.ctx || this.muted || this.ctx.state !== 'running') return;
      if (mode === 'battle') {
        const i = this.bgmStep % bassBattle.length;
        this.playTone(bassBattle[i], bassBattle[i], 0.12, 'sawtooth', 0.28, 0, this.bgmGain);
        if (leadBattle[i]) {
          this.playTone(leadBattle[i], leadBattle[i], 0.11, 'square', 0.12, 0, this.bgmGain);
        }
        if (i % 2 === 0) {
          this.playNoise(0.03, 5500, 0.08, 2.0); // soft hi-hat pulse
        }
      } else {
        const i = this.bgmStep % bassMenu.length;
        if (bassMenu[i]) {
          this.playTone(bassMenu[i], bassMenu[i], 0.2, 'triangle', 0.22, 0, this.bgmGain);
        }
      }
      this.bgmStep++;
    }, stepMs);
  }

  stopBgm() {
    this.bgmPlaying = false;
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }
}

export const sound = new SoundEngine();
