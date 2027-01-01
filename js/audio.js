// Procedural Web Audio API arcade sound synthesizer with bassy Capcom-style punch impacts,
// soft saturation bus, dynamics compression, camera flash shutter, and chip-rock battle BGM.

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.bgmPlaying = false;
    this.master = null;
    this.comp = null;
    this.sfxBus = null;
    this.bgmGain = null;
    this.bgmPresenceDip = null;
    this._bgmMenuGain = 0.28;   // -11 dB below -16 LUFS MP3 -> warm lobby vibe
    this._bgmBattleGain = 0.21; // -13.5 dB below -16 LUFS MP3 -> sits cleanly underneath SFX/VFX/voices!
    this._bgmBaseGain = this._bgmMenuGain;
    this._bgmDuckUntil = 0;
    this._musicTrack = null;
    this._pendingMusic = null;
    this._musicEl = null;
    this._musicSource = null;
    this.musicUrls = {
      menu: 'assets/music/menu.mp3',
      dunham_croft: 'assets/music/dunham_croft.mp3',
      princess_cays: 'assets/music/princess_cays.mp3',
      sheringham: 'assets/music/sheringham.mp3',
      sheringham_fc: 'assets/music/sheringham.mp3',
    };
    this.noiseCache = {};
    this.sampleUrls = {
      cameraFlash: 'assets/sfx/camera_flash.mp3',
      lightsaber: 'assets/sfx/lightsaber.mp3',
      hwRevStart: 'assets/sfx/hw_rev_start.mp3',
      hwEnginePop: 'assets/sfx/hw_engine_pop.mp3',
      hwTireScreech: 'assets/sfx/hw_tire_screech.mp3',
      hwF1Pass: 'assets/sfx/hw_f1_pass.mp3',
      hwMuscleTruck: 'assets/sfx/hw_muscle_truck.mp3',
      hwMonsterRoar: 'assets/sfx/hw_monster_roar.mp3',
      hwFireHorn: 'assets/sfx/hw_fire_horn.mp3',
      hwCrash1: 'assets/sfx/hw_crash_1.mp3',
      hwCrashHeavy: 'assets/sfx/hw_crash_heavy.mp3',
      hwSputter: 'assets/sfx/hw_sputter.mp3',
      millChant: 'assets/sfx/mill_chant.mp3',
      millChantSuper: 'assets/sfx/mill_chant_super.mp3',
      brittSuper: 'assets/sfx/britt_super.mp3',
      matSuper: 'assets/sfx/mat_super.mp3',
      // Universal combat & impacts
      punchLight: 'assets/sfx/sfx_punch_light.mp3',
      punchHeavy: 'assets/sfx/sfx_punch_heavy.mp3',
      kickLight: 'assets/sfx/sfx_kick_light.mp3',
      kickHeavy: 'assets/sfx/sfx_kick_heavy.mp3',
      strongImpact: 'assets/sfx/sfx_strong_impact.mp3',
      shockwave: 'assets/sfx/sfx_shockwave.mp3',
      chargedImpact: 'assets/sfx/sfx_charged_impact.mp3',
      auraBurst: 'assets/sfx/sfx_aura_burst.mp3',
      swooshLight: 'assets/sfx/sfx_swoosh_light.mp3',
      swooshHeavy: 'assets/sfx/sfx_swoosh_heavy.mp3',
      arcadeShot: 'assets/sfx/sfx_arcade_shot.mp3',
      explosion: 'assets/sfx/sfx_explosion.mp3',
      metalCrash: 'assets/sfx/sfx_metal_crash.mp3',
      // Announcer & KO
      round1: 'assets/sfx/sfx_round_1.mp3',
      round2: 'assets/sfx/sfx_round_2.mp3',
      round3: 'assets/sfx/sfx_round_3.mp3',
      koSfx: 'assets/sfx/sfx_ko.mp3',
      // Fighter-specific real SFX
      matGear2: 'assets/sfx/sfx_mat_gear2.mp3',
      brittAnchor: 'assets/sfx/sfx_britt_anchor.mp3',
      slideTackle: 'assets/sfx/sfx_slide_tackle.mp3',
      janiceVacuum: 'assets/sfx/sfx_janice_vacuum.mp3',
      janiceBoulder: 'assets/sfx/sfx_janice_boulder.mp3',
      andrewLego: 'assets/sfx/sfx_andrew_lego.mp3',
      andrewBeamUp: 'assets/sfx/sfx_andrew_beam_up.mp3',
      andrewAlert: 'assets/sfx/sfx_andrew_alert.mp3',
      andrewPhoton: 'assets/sfx/sfx_andrew_photon.mp3',
      andrewWarpHum: 'assets/sfx/sfx_andrew_warp_hum.mp3',
      andrewWarpJump: 'assets/sfx/sfx_andrew_warp_jump.mp3',
      paulBigBoot: 'assets/sfx/sfx_paul_big_boot.mp3',
      cathBoxBox: 'assets/sfx/sfx_cath_box_box.mp3',
      cathF1Startup: 'assets/sfx/sfx_cath_f1_startup.mp3',
      cathAirDrill: 'assets/sfx/sfx_cath_air_drill.mp3',
      cathF1DriveBy: 'assets/sfx/sfx_cath_f1_driveby.mp3',
      cathF1Start: 'assets/sfx/sfx_cath_f1_start.mp3',
      sebGolfSwing: 'assets/sfx/sfx_seb_golf_swing.mp3',
      sebPutt: 'assets/sfx/sfx_seb_putt.mp3',
      sebRicochet: 'assets/sfx/sfx_seb_ricochet.mp3',
      sebBarrage: 'assets/sfx/sfx_seb_barrage.mp3',
      sebGolfClap: 'assets/sfx/sfx_seb_golf_clap.mp3',
      ameliaBlender: 'assets/sfx/sfx_amelia_blender.mp3',
      ameliaTornado: 'assets/sfx/sfx_amelia_tornado.mp3',
      ameliaCakeFall: 'assets/sfx/sfx_amelia_cake_fall.mp3',
    };
    this.rawSamples = {};
    this.samples = {};
    this.loadingSamples = false;
  }

  async preloadSamples() {
    if (this.loadingSamples) return;
    this.loadingSamples = true;
    await Promise.all(
      Object.entries(this.sampleUrls).map(async ([key, url]) => {
        if (this.rawSamples[key] || this.samples[key]) return;
        try {
          const busted = url.includes('?') ? url : `${url}?v=20270101a`;
          const res = await fetch(busted);
          if (!res.ok) return;
          this.rawSamples[key] = await res.arrayBuffer();
        } catch {
          // Graceful fallback to procedural synth SFX
        }
      })
    );
    if (this.ctx) {
      await this.decodeSamples();
    }
  }

  async decodeSamples() {
    if (!this.ctx) return;
    await Promise.all(
      Object.entries(this.rawSamples).map(async ([key, buf]) => {
        if (this.samples[key] || !buf) return;
        try {
          // Clone buffer since decodeAudioData detaches the original
          const copy = buf.slice(0);
          this.samples[key] = await this.ctx.decodeAudioData(copy);
        } catch {
          // Fallback to synth
        }
      })
    );
  }

  getReverbNode() {
    if (!this.ctx) return null;
    if (this._reverbNode) return this._reverbNode;
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * 2.1);
    const ir = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Lush smooth arena/stadium hall decay with crisp initial reflections
        const env = Math.pow(1 - t, 2.35) * (i < 420 ? (i / 420) : 1);
        data[i] = (Math.random() * 2 - 1) * env * 0.82;
      }
    }
    const conv = this.ctx.createConvolver();
    conv.buffer = ir;
    this._reverbNode = conv;
    return conv;
  }

  playSample(key, { vol = 0.9, rate = 1.0, maxDur = null, delay = 0, fadeOut = 0, bypassScale = false, reverb = 0 } = {}) {
    if (!this.ctx || this.muted) return false;
    const buf = this.samples[key];
    if (!buf) {
      // If fetched into rawSamples but still decoding (e.g. Round 1 fired right after first click!),
      // decode immediately and play once ready instead of silently dropping it!
      const raw = this.rawSamples[key];
      if (raw && !this._pendingPlayKeys?.has(key)) {
        this._pendingPlayKeys = this._pendingPlayKeys || new Set();
        this._pendingPlayKeys.add(key);
        this.ctx.decodeAudioData(raw.slice(0))
          .then((decoded) => {
            this.samples[key] = decoded;
            this._pendingPlayKeys.delete(key);
            this.playSample(key, { vol, rate, maxDur, delay: Math.max(0, delay), fadeOut, bypassScale, reverb });
          })
          .catch(() => { this._pendingPlayKeys.delete(key); });
        return true;
      }
      return false;
    }
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, t);
    const url = this.sampleUrls[key] || '';
    const isNewSfx = url.includes('/sfx_');
    const adjVol = (isNewSfx && !bypassScale) ? vol * 0.56 : vol;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(adjVol, t);
    src.connect(g);
    g.connect(this.sampleBus || this.master);
    if (reverb > 0) {
      const conv = this.getReverbNode();
      if (conv) {
        const wg = this.ctx.createGain();
        wg.gain.setValueAtTime(adjVol * reverb, t);
        src.connect(conv);
        conv.connect(wg);
        wg.connect(this.sampleBus || this.master);
      }
    }
    src.start(t);
    if (maxDur) {
      if (fadeOut > 0) {
        const fs = Math.max(t, t + maxDur - fadeOut);
        g.gain.setValueAtTime(adjVol, fs);
        g.gain.exponentialRampToValueAtTime(0.001, t + maxDur);
      }
      src.stop(t + maxDur);
    } else if (fadeOut > 0) {
      const estDur = buf.duration / Math.max(0.1, rate);
      const fs = Math.max(t, t + estDur - fadeOut);
      g.gain.setValueAtTime(adjVol, fs);
      g.gain.exponentialRampToValueAtTime(0.001, t + estDur);
    }
    return true;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();

      // Master bus with warm low-end shelf + soft limiter/compressor so punches thump hard without clipping
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.78;

      const lowShelf = this.ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 125;
      lowShelf.gain.value = 7.5; // Thick arcade bass punch

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 12;
      comp.ratio.value = 4.5;
      comp.attack.value = 0.003;
      comp.release.value = 0.14;
      this.comp = comp;

      lowShelf.connect(comp);
      comp.connect(this.master);
      this.master.connect(this.ctx.destination);

      // Dedicated sample bus into the compressor so layered MP3s stay even and clean
      this.sampleBus = this.ctx.createGain();
      this.sampleBus.gain.value = 0.72;
      this.sampleBus.connect(comp);

      // Subtle soft-clip saturation waveshaper on SFX bus for meaty CPS2/arcade crunch
      this.sfxBus = this.ctx.createWaveShaper();
      this.sfxBus.curve = this.makeSaturationCurve(22);
      this.sfxBus.oversample = '2x';
      const sfxTrim = this.ctx.createGain();
      sfxTrim.gain.value = 0.72;
      this.sfxBus.connect(sfxTrim);
      sfxTrim.connect(lowShelf);

      this.bgmPresenceDip = this.ctx.createBiquadFilter();
      this.bgmPresenceDip.type = 'peaking';
      this.bgmPresenceDip.frequency.value = 2200;
      this.bgmPresenceDip.Q.value = 1.05;
      this.bgmPresenceDip.gain.value = 0;

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this._bgmBaseGain;
      this.bgmPresenceDip.connect(this.bgmGain);
      this.bgmGain.connect(this.master);

      this.decodeSamples();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this._pendingMusic) {
      const next = this._pendingMusic;
      this._pendingMusic = null;
      this.startBgm(next);
    } else if (this.bgmPlaying && this._musicEl && this._musicEl.paused && !this.muted) {
      this._musicEl.play().catch(() => {});
    }
  }

  duckBgm(holdSec = 4.5, fadeSec = 0.55, duckLevel = 0.02) {
    if (!this.ctx || !this.bgmGain || this.muted) return;
    const now = this.ctx.currentTime;
    const baseGain = this._bgmBaseGain ?? this._bgmBattleGain;
    const holdEnd = Math.max(this._bgmDuckUntil || 0, now + Math.max(0.2, holdSec));
    this._bgmDuckUntil = holdEnd;
    const g = this.bgmGain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.001, g.value), now);
    g.linearRampToValueAtTime(duckLevel, now + 0.06);
    g.setValueAtTime(duckLevel, holdEnd);
    g.linearRampToValueAtTime(baseGain, holdEnd + Math.max(0.08, fadeSec));
  }

  makeSaturationCurve(amount = 20) {
    const n = 256;
    const curve = new Float32Array(n);
    const k = amount;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.78, this.ctx.currentTime, 0.02);
    }
    if (this._musicEl) {
      this._musicEl.muted = this.muted;
    }
    return this.muted;
  }

  noiseBuffer(dur = 0.18) {
    const key = dur.toFixed(2);
    if (this.noiseCache[key]) return this.noiseCache[key];
    const sr = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(sr * dur));
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseCache[key] = buf;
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
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(target || this.sfxBus || this.master);
    osc.start(t);
    osc.stop(t + dur + 0.025);
  }

  playNoise(dur, filterFreq, vol = 0.35, q = 1.0, delay = 0, filterType = 'bandpass', endFreq = null, target = null) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer(Math.max(dur, 0.05));
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(Math.max(40, filterFreq), t);
    if (endFreq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t + dur);
    }
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(target || this.sfxBus || this.master);
    src.start(t);
    src.stop(t + dur + 0.025);
  }

  // Multi-layered bassy fighting game impact synth!
  playImpact({ subStart, subEnd, subDur, bodyStart, bodyEnd, bodyDur, crackFreq, crackDur, vol = 1.0, reverbEcho = false }) {
    // 1. Sub-bass chest thump
    this.playTone(subStart, subEnd, subDur, 'sine', 0.82 * vol);
    // 2. Meaty low-mid punch slap (triangle + grit)
    this.playTone(bodyStart, bodyEnd, bodyDur, 'triangle', 0.56 * vol);
    this.playTone(bodyStart * 0.72, bodyEnd * 0.7, bodyDur * 0.85, 'sawtooth', 0.24 * vol);
    // 3. Low-pass bass punch burst
    this.playNoise(bodyDur * 1.15, 420, 0.62 * vol, 0.75, 0, 'lowpass', 95);
    // 4. Crisp arcade impact snap crack
    this.playNoise(crackDur, crackFreq, 0.44 * vol, 1.1, 0, 'bandpass', crackFreq * 0.42);
    if (reverbEcho) {
      this.playTone(subStart * 0.78, 30, subDur * 1.4, 'sine', 0.42 * vol, 0.08);
      this.playNoise(0.24, 340, 0.26 * vol, 0.7, 0.09, 'lowpass', 80);
    }
  }

  play(name) {
    if (!this.ctx || this.muted) return;
    switch (name) {
      case 'uiMove':
        this.playTone(540, 690, 0.045, 'triangle', 0.2);
        break;
      case 'uiSelect':
        this.playTone(392, 587, 0.08, 'square', 0.2);
        this.playTone(784, 1046, 0.14, 'triangle', 0.24, 0.045);
        this.playTone(130, 80, 0.1, 'sine', 0.35);
        break;
      case 'uiBack':
        this.playTone(380, 210, 0.09, 'triangle', 0.22);
        break;
      case 'chargeTick':
        this.playTone(320, 480, 0.07, 'triangle', 0.14);
        break;
      case 'chargeRelease':
        if (!this.playSample('chargedImpact', { vol: 0.90, maxDur: 1.2, fadeOut: 0.22 })) {
          this.playImpact({
            subStart: 165, subEnd: 28, subDur: 0.34,
            bodyStart: 250, bodyEnd: 60, bodyDur: 0.24,
            crackFreq: 1950, crackDur: 0.16, vol: 0.92,
            reverbEcho: true,
          });
          this.playTone(220, 520, 0.14, 'sawtooth', 0.22);
        } else {
          this.playTone(135, 36, 0.26, 'sine', 0.34);
        }
        break;
      case 'forceDrone': {
        // Deep menacing Star Wars-style low Force hold drone + phase-2 telekinetic pull swell (no saber!)
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const fBus = ctx.createGain();
        fBus.gain.setValueAtTime(0.001, now);
        fBus.gain.linearRampToValueAtTime(0.85, now + 0.08);
        fBus.gain.setValueAtTime(0.92, now + 0.42);
        fBus.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(160, now);
        lp.frequency.exponentialRampToValueAtTime(340, now + 0.34); // Eerie pull sweep as Mat flips target
        lp.frequency.exponentialRampToValueAtTime(95, now + 1.0);
        lp.Q.value = 3.2;
        fBus.connect(lp);
        lp.connect(this.sampleBus || this.master);
        // Dual detuned sub-bass hum + warm resonant drone
        [[56, 46, 'sine', 0.58], [58.5, 48, 'sine', 0.42], [112, 92, 'sawtooth', 0.28], [168, 138, 'triangle', 0.14]].forEach(([f0, f1, type, vol]) => {
          const osc = ctx.createOscillator();
          osc.type = type;
          osc.frequency.setValueAtTime(f0, now);
          osc.frequency.exponentialRampToValueAtTime(f1, now + 0.98);
          const og = ctx.createGain();
          og.gain.value = vol;
          osc.connect(og);
          og.connect(fBus);
          osc.start(now);
          osc.stop(now + 1.08);
        });
        // Deep low-pass air pressure whoosh on the Force toss release
        this.playNoise(0.36, 260, 0.34, 1.1, 0.26, 'lowpass', 72);
        break;
      }
      case 'roundBell':
        // Classic boxing/arcade brass gong bell
        this.playTone(660, 650, 0.6, 'triangle', 0.35);
        this.playTone(992, 980, 0.52, 'sine', 0.26);
        this.playTone(1480, 1465, 0.45, 'sine', 0.14);
        this.playTone(165, 70, 0.24, 'sine', 0.48);
        break;
      case 'fightCall':
        // Punchy arcade fanfare sting
        this.playTone(146.8, 70, 0.22, 'sine', 0.65);
        this.playTone(293.6, 440, 0.12, 'sawtooth', 0.3);
        this.playTone(440, 587.3, 0.18, 'square', 0.22, 0.05);
        this.playTone(587.3, 880, 0.24, 'sawtooth', 0.22, 0.1);
        this.playNoise(0.16, 1100, 0.26, 0.9, 0.02);
        break;
      case 'whiff':
        if (!this.playSample('swooshLight', { vol: 0.48, rate: 0.94 + Math.random() * 0.14 })) {
          this.playNoise(0.09, 1300, 0.28, 1.3, 0, 'bandpass', 380);
          this.playTone(210, 95, 0.07, 'triangle', 0.14);
        }
        break;
      case 'whiffHeavy':
        if (!this.playSample('swooshHeavy', { vol: 0.58, rate: 0.94 + Math.random() * 0.12 })) {
          this.playNoise(0.15, 860, 0.42, 1.0, 0, 'bandpass', 200);
          this.playTone(160, 62, 0.12, 'triangle', 0.22);
        }
        break;
      case 'punchLight':
        if (!this.playSample('punchLight', { vol: 0.72, rate: 0.95 + Math.random() * 0.12 })) {
          this.playImpact({
            subStart: 220, subEnd: 62, subDur: 0.11,
            bodyStart: 320, bodyEnd: 95, bodyDur: 0.09,
            crackFreq: 1950, crackDur: 0.055, vol: 0.92,
          });
        }
        break;
      case 'punchHeavy':
        if (!this.playSample('punchHeavy', { vol: 0.84, rate: 0.96 + Math.random() * 0.08 })) {
          this.playImpact({
            subStart: 175, subEnd: 36, subDur: 0.22,
            bodyStart: 250, bodyEnd: 58, bodyDur: 0.16,
            crackFreq: 1450, crackDur: 0.095, vol: 1.02,
          });
        } else {
          this.playTone(130, 38, 0.14, 'sine', 0.22);
        }
        break;
      case 'kickLight':
        if (!this.playSample('kickLight', { vol: 0.76, rate: 0.95 + Math.random() * 0.12 })) {
          this.playImpact({
            subStart: 195, subEnd: 54, subDur: 0.13,
            bodyStart: 280, bodyEnd: 78, bodyDur: 0.11,
            crackFreq: 1650, crackDur: 0.065, vol: 0.94,
          });
        }
        break;
      case 'kickHeavy':
      case 'sweep':
        if (!this.playSample('kickHeavy', { vol: 0.84, rate: 0.95 + Math.random() * 0.10 })) {
          this.playImpact({
            subStart: 155, subEnd: 32, subDur: 0.25,
            bodyStart: 215, bodyEnd: 50, bodyDur: 0.19,
            crackFreq: 1180, crackDur: 0.11, vol: 1.06,
            reverbEcho: true,
          });
        } else {
          this.playTone(125, 34, 0.16, 'sine', 0.24);
        }
        break;
      case 'block':
        // Thick arcade guard clack + muted low bump
        this.playTone(150, 58, 0.1, 'sine', 0.54);
        this.playTone(540, 290, 0.07, 'square', 0.24);
        this.playNoise(0.065, 2200, 0.34, 1.9);
        break;
      case 'guardBreak':
        if (!this.playSample('shockwave', { vol: 0.88, maxDur: 1.0, fadeOut: 0.24 })) {
          this.playImpact({
            subStart: 185, subEnd: 28, subDur: 0.36,
            bodyStart: 420, bodyEnd: 75, bodyDur: 0.28,
            crackFreq: 2400, crackDur: 0.18, vol: 1.04,
            reverbEcho: true,
          });
        }
        this.playTone(880, 220, 0.26, 'sawtooth', 0.20, 0.02);
        break;
      case 'throw':
        if (!this.playSample('strongImpact', { vol: 0.82, maxDur: 0.85, fadeOut: 0.20 })) {
          this.playNoise(0.18, 620, 0.44, 0.85, 0, 'bandpass', 180);
          this.playImpact({
            subStart: 160, subEnd: 34, subDur: 0.28,
            bodyStart: 210, bodyEnd: 52, bodyDur: 0.2,
            crackFreq: 980, crackDur: 0.1, vol: 1.02,
          });
        }
        break;
      case 'cameraFlash':
        if (this.playSample('cameraFlash', { vol: 0.82 })) {
          // Subtle bass thump underneath for arcade punch
          this.playTone(135, 48, 0.14, 'sine', 0.28);
        } else {
          // Fallback: crisp twin shutter click + bright pop flash
          this.playNoise(0.018, 3600, 0.42, 2.2, 0, 'bandpass');
          this.playNoise(0.022, 2800, 0.36, 2.0, 0.028, 'bandpass');
          this.playTone(165, 52, 0.16, 'sine', 0.48, 0.04);
          this.playNoise(0.18, 4200, 0.38, 0.8, 0.04, 'highpass', 1200);
          this.playTone(1800, 2850, 0.24, 'sine', 0.07, 0.07);
        }
        break;
      case 'saber':
        if (this.playSample('lightsaber', { vol: 0.78, rate: 1.0 })) {
          this.playTone(110, 42, 0.18, 'sine', 0.26);
        } else {
          this.playTone(95, 165, 0.18, 'sawtooth', 0.28);
          this.playTone(190, 88, 0.28, 'sawtooth', 0.22, 0.05);
          this.playTone(110, 44, 0.22, 'sine', 0.42, 0.02);
          this.playNoise(0.24, 1850, 0.22, 2.4, 0.02, 'bandpass', 560);
        }
        break;
      case 'saberSuper':
        if (this.playSample('lightsaber', { vol: 0.96, rate: 0.88 })) {
          this.playImpact({
            subStart: 130, subEnd: 26, subDur: 0.48,
            bodyStart: 220, bodyEnd: 60, bodyDur: 0.3,
            crackFreq: 1900, crackDur: 0.18, vol: 0.88,
            reverbEcho: true,
          });
        } else {
          this.playImpact({
            subStart: 130, subEnd: 26, subDur: 0.48,
            bodyStart: 260, bodyEnd: 70, bodyDur: 0.38,
            crackFreq: 2100, crackDur: 0.26, vol: 1.04,
            reverbEcho: true,
          });
          this.playTone(115, 340, 0.22, 'sawtooth', 0.32);
          this.playTone(340, 75, 0.46, 'sawtooth', 0.30, 0.12);
        }
        break;
      case 'pokeball':
        this.playTone(290, 740, 0.09, 'triangle', 0.32);
        this.playTone(740, 380, 0.11, 'square', 0.18, 0.055);
        this.playNoise(0.11, 1400, 0.28, 1.3, 0, 'bandpass', 480);
        break;
      case 'footballKick':
        // Hollow leather boot thump + snappy whoosh!
        this.playTone(210, 68, 0.14, 'sine', 0.72);
        this.playTone(320, 110, 0.09, 'triangle', 0.44);
        this.playNoise(0.12, 980, 0.38, 1.1, 0, 'bandpass', 320);
        break;
      case 'slideTackle':
        if (!this.playSample('slideTackle', { vol: 0.82, maxDur: 1.05, fadeOut: 0.18 })) {
          this.playNoise(0.32, 1650, 0.42, 0.9, 0, 'bandpass', 480);
          this.playNoise(0.28, 620, 0.36, 0.8, 0.02, 'lowpass', 180);
          this.playTone(160, 58, 0.22, 'sine', 0.42);
        }
        break;
      case 'anchor':
        if (!this.playSample('brittAnchor', { vol: 0.82 })) {
          this.playTone(145, 58, 0.24, 'sine', 0.65);
          this.playTone(510, 290, 0.24, 'triangle', 0.34);
          this.playTone(1040, 710, 0.2, 'sine', 0.22, 0.01);
          this.playNoise(0.2, 1150, 0.36, 1.4, 0, 'bandpass', 320);
        }
        break;
      case 'duelOfFates': {
        // Dramatic loud orchestral-synth duel fanfare (Em -> F/E -> Em -> C -> B -> Em) + crisp lightsabers!
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;

        // Duck battle BGM cleanly so the orchestra commands the entire mix
        this.duckBgm(4.2, 0.65);

        // Orchestral brass/choir bus routed cleanly into the compressor with controlled headroom
        const orchBus = ctx.createGain();
        orchBus.gain.setValueAtTime(0.88, now);
        const orchFilter = ctx.createBiquadFilter();
        orchFilter.type = 'lowpass';
        orchFilter.frequency.setValueAtTime(1400, now);
        orchFilter.frequency.exponentialRampToValueAtTime(4600, now + 0.22);
        orchFilter.frequency.exponentialRampToValueAtTime(3400, now + 2.05);
        orchFilter.frequency.exponentialRampToValueAtTime(800, now + 2.95);
        orchFilter.Q.value = 1.2;
        orchBus.connect(orchFilter);
        orchFilter.connect(this.comp || this.master);

        const playBrassChord = (freqs, start, dur, peakVol) => {
          const t0 = now + start;
          const chordGain = ctx.createGain();
          chordGain.gain.setValueAtTime(0.001, t0);
          chordGain.gain.linearRampToValueAtTime(peakVol, t0 + 0.045);
          chordGain.gain.setValueAtTime(peakVol * 0.90, t0 + Math.max(0.08, dur - 0.14));
          chordGain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
          chordGain.connect(orchBus);
          freqs.forEach((f) => {
            // Dual detuned sawtooth oscillators for wide symphonic horn/choir roar
            [-8, 8].forEach((cents) => {
              const osc = ctx.createOscillator();
              osc.type = 'sawtooth';
              osc.frequency.setValueAtTime(f, t0);
              osc.detune.setValueAtTime(cents, t0);
              osc.connect(chordGain);
              osc.start(t0);
              osc.stop(t0 + dur + 0.05);
            });
          });
        };

        // User's recorded Mat super move audio commanding the mix over sabers & subtle brass backing!
        const hasMatSuper = this.playSample('matSuper', { vol: 0.94, fadeOut: 0.70 });
        if (!hasMatSuper) {
          playBrassChord([164.81, 246.94, 329.63, 392.00], 0.00, 0.46, 0.24);
          playBrassChord([164.81, 174.61, 220.00, 261.63, 349.23], 0.44, 0.44, 0.25);
          playBrassChord([164.81, 246.94, 329.63, 392.00, 493.88], 0.86, 0.44, 0.27);
          playBrassChord([130.81, 196.00, 261.63, 329.63, 392.00], 1.28, 0.44, 0.28);
          playBrassChord([123.47, 185.00, 246.94, 311.13, 369.99], 1.70, 0.42, 0.30);
          playBrassChord([82.41, 123.47, 164.81, 246.94, 329.63, 392.00, 493.88], 2.08, 0.90, 0.30);
          const leadNotes = [
            [329.63, 0.00, 0.40], [349.23, 0.44, 0.40], [392.00, 0.86, 0.40],
            [523.25, 1.28, 0.40], [493.88, 1.70, 0.38], [659.25, 2.08, 0.86],
          ];
          leadNotes.forEach(([f, dt, dur]) => {
            this.playTone(f, f * 1.002, dur, 'sawtooth', 0.22, dt, orchBus);
            this.playTone(f * 0.5, f * 0.5, dur, 'triangle', 0.18, dt, orchBus);
          });
          const ostinato = [82.41, 82.41, 98.00, 82.41, 87.31, 82.41, 123.47, 82.41, 82.41, 98.00, 130.81, 130.81, 123.47, 123.47];
          ostinato.forEach((f, i) => {
            const dt = i * 0.148;
            this.playTone(f, f * 0.99, 0.14, 'sawtooth', 0.28, dt, orchBus);
            if (i % 2 === 0 || i >= 12) {
              this.playTone(f * 0.65, 38, 0.22, 'sine', 0.48, dt, this.sampleBus || this.master);
            }
          });
        } else {
          // Subtle timpani accents to lock the visual saber flurries straight onto the track!
          [0.02, 0.56, 1.12, 1.68].forEach((dt) => {
            this.playTone(108, 36, 0.34, 'sine', 0.36, dt, this.sampleBus || this.master);
          });
        }
        // Final huge timpani boom on the closing flourish
        this.playTone(110, 36, 0.55, 'sine', 0.56, 2.08, this.sampleBus || this.master);

        // Staggered real lightsabers cleanly layered under Mat's super audio
        this.playSample('lightsaber', { vol: 0.54, rate: 0.85, fadeOut: 0.35 });
        this.playSample('lightsaber', { vol: 0.46, rate: 1.08, delay: 0.34, fadeOut: 0.35 });
        this.playSample('lightsaber', { vol: 0.50, rate: 0.94, delay: 0.84, fadeOut: 0.4 });
        this.playImpact({
          subStart: 130, subEnd: 28, subDur: 0.34,
          bodyStart: 220, bodyEnd: 65, bodyDur: 0.22,
          crackFreq: 1850, crackDur: 0.14, vol: 0.50,
        });
        break;
      }
      case 'erasEncore': {
        // Britt's recorded super move audio + stadium crowd cheer swell + shimmering sparkle chord!
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        this.duckBgm(5.9, 0.58);
        // 1. User's recorded Britt super move track — looped twice across her extended 4-Act encore!
        this.playSample('brittSuper', { vol: 0.96, fadeOut: 0.18 });
        this.playSample('brittSuper', { vol: 0.96, delay: 2.66, fadeOut: 0.52 });

        // 2. Massive stadium crowd cheer swell (layered warm roar + bright cheering formants + rhythmic applause)
        const cheerBus = ctx.createGain();
        cheerBus.gain.setValueAtTime(0.001, now);
        cheerBus.gain.linearRampToValueAtTime(0.55, now + 0.22);
        cheerBus.gain.setValueAtTime(0.62, now + 4.2);
        cheerBus.gain.exponentialRampToValueAtTime(0.001, now + 5.55);
        cheerBus.connect(this.sampleBus || this.master);

        const spawnCheerLayer = (freq1, freq2, q, dur, vol, delay = 0) => {
          const t0 = now + delay;
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer(dur);
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(freq1, t0);
          bp.frequency.exponentialRampToValueAtTime(freq2, t0 + dur * 0.6);
          bp.Q.value = q;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(vol, t0 + 0.16);
          g.gain.setValueAtTime(vol * 0.9, t0 + dur * 0.65);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
          src.connect(bp);
          bp.connect(g);
          g.connect(cheerBus);
          src.start(t0);
          src.stop(t0 + dur + 0.05);
        };
        spawnCheerLayer(680, 1180, 0.75, 2.85, 0.42, 0.0);    // Deep stadium roar bed
        spawnCheerLayer(1450, 2150, 1.35, 2.75, 0.34, 0.04);  // Crowd "WHOAAA / YEA!" vowel formant
        spawnCheerLayer(2800, 3400, 1.10, 2.55, 0.16, 0.12);  // Sparkling applause sizzle
        // Subtle cheering burst accents synced to wave swells
        [0.45, 0.95, 1.48].forEach((dt) => {
          spawnCheerLayer(1750, 2400, 1.8, 0.42, 0.24, dt);
        });

        // 3. Subtle sparkling major-7 chime flourish underneath
        const chord = [369.99, 554.37, 739.99, 1108.73];
        chord.forEach((f, i) => {
          this.playTone(f, f * 1.004, 0.45, 'triangle', 0.11, i * 0.07);
        });
        this.playTone(96, 42, 0.48, 'sine', 0.42, 0.04);
        break;
      }
      case 'thunderBolt': {
        // Crisp crackling electric lightning strike + cascading thunder rumble!
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        // High-voltage snap crack!
        this.playNoise(0.09, 4600, 0.55, 0.8, 0, 'highpass', 1800);
        this.playTone(1850, 210, 0.12, 'sawtooth', 0.28);
        // Sizzling electric whip down-sweep
        this.playNoise(0.28, 2800, 0.42, 1.35, 0.02, 'bandpass', 580);
        // Deep booming stadium thunder roll
        this.playImpact({
          subStart: 128, subEnd: 24, subDur: 0.48,
          bodyStart: 185, bodyEnd: 46, bodyDur: 0.36,
          crackFreq: 2100, crackDur: 0.18, vol: 0.68,
          reverbEcho: true,
        });
        this.playNoise(0.65, 320, 0.36, 0.7, 0.06, 'lowpass', 72);
        break;
      }
      case 'hotWheelsStampede': {
        // Aggressive rev start -> ignition pop -> screeching tire launch + subtle race lights!
        this.duckBgm(5.2, 0.60);
        const hasRev = this.playSample('hwRevStart', { vol: 0.86, rate: 1.0 });
        this.playSample('hwEnginePop', { vol: 0.58, rate: 1.12, delay: 0.06 });
        this.playSample('hwTireScreech', { vol: 0.76, rate: 1.02, delay: 0.28 });
        this.playTone(440, 440, 0.08, 'square', 0.14, 0);
        this.playTone(440, 440, 0.08, 'square', 0.14, 0.16);
        this.playTone(880, 910, 0.20, 'square', 0.16, 0.32);
        if (!hasRev) {
          this.playTone(78, 168, 0.45, 'sawtooth', 0.28, 0.26);
          this.playNoise(0.55, 1100, 0.32, 0.85, 0.28, 'bandpass', 260);
        }
        break;
      }
      case 'hwTwinMillPass':
        if (!this.playSample('hwF1Pass', { vol: 0.86, rate: 1.12 })) {
          this.playTone(190, 74, 0.32, 'sawtooth', 0.28);
        }
        this.playSample('hwTireScreech', { vol: 0.50, rate: 1.24, delay: 0.04, maxDur: 1.0 });
        break;
      case 'hwBoneShakerPass':
        if (!this.playSample('hwMuscleTruck', { vol: 0.74, rate: 1.08, maxDur: 1.5 })) {
          this.playTone(130, 58, 0.38, 'sawtooth', 0.28);
        }
        this.playSample('hwEnginePop', { vol: 0.62, rate: 0.88, maxDur: 1.0 });
        break;
      case 'hwMonsterHorn':
        // Buzzing fire engine horn (from 5s mark, unmuffled, smooth fade-out) leading the mix!
        this.playSample('hwFireHorn', { vol: 0.95, rate: 1.0, fadeOut: 1.4 });
        this.playSample('hwMuscleTruck', { vol: 0.42, rate: 0.80, maxDur: 2.2, fadeOut: 0.7 });
        this.playSample('hwMonsterRoar', { vol: 0.36, rate: 0.92, delay: 0.10, maxDur: 1.6, fadeOut: 0.55 });
        this.playImpact({
          subStart: 120, subEnd: 24, subDur: 0.44,
          bodyStart: 175, bodyEnd: 46, bodyDur: 0.34,
          crackFreq: 1450, crackDur: 0.22, vol: 0.56,
        });
        break;
      case 'hwCrashLight':
        if (this.playSample('metalCrash', { vol: 0.86, rate: 1.04, maxDur: 1.1, fadeOut: 0.20 })) {
          this.playTone(140, 34, 0.20, 'sine', 0.34);
        } else {
          this.playSample('hwCrash1', { vol: 0.80, rate: 1.05, maxDur: 1.25 });
          this.playSample('hwTireScreech', { vol: 0.40, rate: 1.32, delay: 0.03, maxDur: 0.65 });
          this.playImpact({
            subStart: 155, subEnd: 32, subDur: 0.26,
            bodyStart: 220, bodyEnd: 58, bodyDur: 0.18,
            crackFreq: 1400, crackDur: 0.12, vol: 0.72,
          });
        }
        break;
      case 'hwCrashHeavy':
        // Huge real metal crash wreckage + deep sub punch + engine sputter tail!
        if (this.playSample('metalCrash', { vol: 0.96, rate: 0.90, maxDur: 1.25, fadeOut: 0.22 })) {
          this.playSample('hwCrashHeavy', { vol: 0.56, rate: 0.96, delay: 0.03, maxDur: 1.45 });
          this.playTone(125, 24, 0.38, 'sine', 0.46);
        } else {
          this.playSample('hwCrashHeavy', { vol: 0.92, rate: 0.96, maxDur: 1.75 });
          this.playSample('hwCrash1', { vol: 0.70, rate: 0.82, delay: 0.05, maxDur: 1.2 });
          this.playSample('hwSputter', { vol: 0.50, rate: 0.96, delay: 0.55, maxDur: 1.2 });
          this.playImpact({
            subStart: 135, subEnd: 22, subDur: 0.48,
            bodyStart: 185, bodyEnd: 44, bodyDur: 0.36,
            crackFreq: 1650, crackDur: 0.24, vol: 0.94,
            reverbEcho: true,
          });
        }
        break;
      case 'hwCarPass':
        if (!this.playSample('hwF1Pass', { vol: 0.85, rate: 1.0 })) {
          this.playTone(190, 74, 0.32, 'sawtooth', 0.30);
          this.playNoise(0.32, 1650, 0.38, 0.95, 0, 'bandpass', 360);
        }
        break;
      case 'superFlash':
        if (!this.playSample('shockwave', { vol: 0.90 })) {
          this.playTone(140, 32, 0.42, 'sine', 0.78);
          this.playTone(220, 440, 0.34, 'sawtooth', 0.26);
          this.playTone(329.6, 659.2, 0.34, 'sawtooth', 0.22);
          this.playTone(440, 880, 0.36, 'square', 0.18);
          this.playNoise(0.3, 2800, 0.26, 1.5, 0, 'bandpass', 800);
        } else {
          this.playTone(140, 36, 0.32, 'sine', 0.38);
        }
        break;
      case 'exFlash':
        if (!this.playSample('auraBurst', { vol: 0.78, maxDur: 0.95, fadeOut: 0.22 })) {
          this.playTone(523.25, 1046.5, 0.14, 'triangle', 0.34);
          this.playTone(784, 1568, 0.18, 'sine', 0.26, 0.02);
          this.playTone(180, 62, 0.16, 'sine', 0.45);
          this.playNoise(0.12, 3200, 0.20, 1.8, 0, 'bandpass', 1400);
        }
        break;
      case 'parry':
        // Crisp metallic Street Fighter III Just-Parry ring!
        this.playTone(1174.7, 1760, 0.16, 'sine', 0.42);
        this.playTone(2349.3, 2280, 0.22, 'triangle', 0.28, 0.01);
        this.playTone(260, 110, 0.12, 'sine', 0.38);
        this.playNoise(0.08, 4200, 0.22, 2.2, 0, 'bandpass', 2000);
        break;
      case 'pintCheer':
        // Crisp glass pint clink & slosh splash!
        this.playTone(2480, 2460, 0.18, 'sine', 0.18);
        this.playTone(3720, 3680, 0.12, 'sine', 0.10, 0.01);
        this.playNoise(0.14, 1800, 0.10, 1.4, 0.04, 'bandpass', 900);
        break;
      case 'netScoop':
        // Whoosh of landing net + meaty canvas thud + toss arc!
        this.playNoise(0.18, 920, 0.28, 1.1, 0, 'bandpass', 380);
        this.playImpact({
          subStart: 130, subEnd: 32, subDur: 0.28,
          bodyStart: 180, bodyEnd: 55, bodyDur: 0.20,
          crackFreq: 1100, crackDur: 0.12, vol: 0.85,
        });
        break;
      case 'rodCast':
        // Whipping fishing rod zing & spinning reel zip!
        this.playNoise(0.24, 2400, 0.26, 2.0, 0, 'bandpass', 720);
        this.playTone(580, 1480, 0.16, 'triangle', 0.20, 0.02);
        this.playTone(1240, 620, 0.14, 'sine', 0.12, 0.12);
        break;
      case 'rodHook':
        // Sharp metallic snag ding + fast taut reel crank + heavy yank slam!
        this.playTone(1180, 1760, 0.12, 'square', 0.22);
        this.playTone(2360, 2320, 0.22, 'triangle', 0.18, 0.02);
        for (let k = 0; k < 5; k++) {
          this.playTone(620 + k * 75, 420 + k * 60, 0.045, 'sawtooth', 0.16, 0.08 + k * 0.055);
        }
        this.playImpact({
          subStart: 145, subEnd: 30, subDur: 0.32,
          bodyStart: 195, bodyEnd: 52, bodyDur: 0.24,
          crackFreq: 1450, crackDur: 0.14, vol: 0.90,
        });
        break;
      case 'millRoar': {
        // User-recorded Millwall chant with gentle BGM duck + punchy sub thump!
        this.duckBgm(0.95, 0.40, 0.05);
        if (!this.playSample('millChant', { vol: 0.94, maxDur: 1.05, fadeOut: 0.28 })) {
          this.playTone(146.83, 138, 0.44, 'sawtooth', 0.26, 0.02);
          this.playTone(220.0, 208, 0.42, 'sawtooth', 0.20, 0.02);
          this.playNoise(0.46, 1350, 0.34, 0.75, 0.02, 'bandpass', 260);
        }
        this.playImpact({
          subStart: 118, subEnd: 28, subDur: 0.38,
          bodyStart: 175, bodyEnd: 58, bodyDur: 0.28,
          crackFreq: 1400, crackDur: 0.16, vol: 0.62,
        });
        break;
      }
      case 'daleSuper': {
        // Massive stadium Millwall climax chant + low horn swell + triple bass booms!
        this.duckBgm(3.6, 0.60);
        if (!this.playSample('millChantSuper', { vol: 0.96, fadeOut: 0.65 })) {
          this.playNoise(1.25, 1650, 0.34, 0.65, 0.02, 'bandpass', 420);
        }
        [110, 164.81, 220].forEach((f) => {
          this.playTone(f, f * 0.99, 0.75, 'sawtooth', 0.11, 0.02);
        });
        [0.02, 0.24, 0.48].forEach((d, i) => {
          this.playTone(130 - i * 12, 26, 0.42, 'sine', 0.66, d, this.sampleBus || this.master);
        });
        break;
      }
      case 'wineClink':
        // Bright crystal wine-glass toast chime for Janice!
        this.playTone(1760, 1745, 0.42, 'sine', 0.24, 0);
        this.playTone(2637, 2615, 0.34, 'sine', 0.14, 0.01);
        this.playTone(2093, 2080, 0.38, 'triangle', 0.11, 0.04);
        break;
      case 'vacuumRoar':
        if (!this.playSample('janiceVacuum', { vol: 0.72, maxDur: 1.25, fadeOut: 0.24 })) {
          this.playTone(210, 420, 0.18, 'sawtooth', 0.22, 0);
          this.playTone(420, 260, 0.26, 'sawtooth', 0.18, 0.18);
          this.playNoise(0.38, 1250, 0.34, 1.3, 0, 'bandpass', 480);
        }
        break;
      case 'skiWhoosh':
        // Crisp carving snow spray + icy snowball toss whoosh
        this.playNoise(0.28, 2800, 0.34, 0.9, 0, 'bandpass', 920);
        this.playTone(620, 240, 0.16, 'triangle', 0.18, 0.04);
        break;
      case 'toolboxSlam':
        // Real metallic toolbox crash + punchy low thud for Andrew!
        if (this.playSample('metalCrash', { vol: 0.84, rate: 1.08, maxDur: 1.05, fadeOut: 0.18 })) {
          this.playTone(130, 32, 0.22, 'sine', 0.36);
        } else {
          this.playImpact({ subStart: 135, subEnd: 30, subDur: 0.34, bodyStart: 220, bodyEnd: 65, bodyDur: 0.22, crackFreq: 1650, crackDur: 0.16, vol: 0.85 });
          this.playTone(540, 380, 0.14, 'square', 0.12, 0);
          this.playTone(820, 620, 0.12, 'triangle', 0.14, 0.02);
        }
        break;
      case 'cricketBowl':
        // Whipping leather seam release + wooden bat crack pop!
        this.playNoise(0.16, 1750, 0.28, 1.2, 0, 'bandpass', 520);
        this.playTone(340, 140, 0.11, 'triangle', 0.28, 0.02);
        break;
      case 'golfSwing':
        if (!this.playSample('sebGolfSwing', { vol: 0.82 })) {
          this.playNoise(0.20, 2200, 0.32, 1.6, 0, 'bandpass', 640);
          this.playImpact({ subStart: 145, subEnd: 34, subDur: 0.32, bodyStart: 240, bodyEnd: 72, bodyDur: 0.20, crackFreq: 1900, crackDur: 0.14, vol: 0.82 });
          this.playTone(1180, 880, 0.12, 'sine', 0.16, 0.06);
        }
        break;
      case 'golfPutt':
        if (!this.playSample('sebPutt', { vol: 0.82 })) {
          this.playTone(340, 110, 0.10, 'triangle', 0.38);
        }
        break;
      case 'golfRicochet':
        if (!this.playSample('sebRicochet', { vol: 0.88, maxDur: 2.5, fadeOut: 0.35 })) {
          this.playNoise(0.8, 2200, 0.3, 1.4, 0, 'bandpass', 880);
        }
        break;
      case 'sebBarrage':
        if (!this.playSample('sebBarrage', { vol: 0.82, maxDur: 2.8, fadeOut: 0.14, bypassScale: true })) {
          this.playSample('sebRicochet', { vol: 0.88, maxDur: 2.5, fadeOut: 0.35 });
        }
        break;
      case 'golfClap':
        this.playSample('sebGolfClap', { vol: 0.82, maxDur: 2.2, fadeOut: 0.38 });
        break;
      case 'rangefinderLock':
        // Classic short digital rangefinder laser beep-beep-LOCK chime
        this.playTone(1046.5, 1046.5, 0.055, 'sine', 0.18, 0.0);
        this.playTone(1567.98, 1567.98, 0.055, 'sine', 0.20, 0.07);
        this.playTone(2093.0, 2093.0, 0.20, 'sine', 0.18, 0.14);
        this.playTone(3135.96, 3135.96, 0.14, 'triangle', 0.06, 0.145);
        break;
      case 'briefcaseThud':
        // Heavy leather briefcase launch whoosh + latch snap
        this.playNoise(0.20, 980, 0.30, 1.1, 0, 'bandpass', 280);
        this.playTone(220, 90, 0.16, 'triangle', 0.34, 0.02);
        break;
      case 'beamTransporter': {
        if (this.playSample('andrewBeamUp', { vol: 0.80, maxDur: 1.55, fadeOut: 0.28 })) break;
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.55, now + 0.08);
        bus.gain.setValueAtTime(0.45, now + 0.42);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
        bus.connect(this.sampleBus || this.master);
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
          const osc = ctx.createOscillator();
          osc.type = i % 2 === 0 ? 'sine' : 'triangle';
          osc.frequency.setValueAtTime(f * (1 + (i % 2 ? 0.015 : -0.01)), now);
          osc.frequency.exponentialRampToValueAtTime(f * 1.12, now + 0.85);
          const og = ctx.createGain();
          og.gain.value = 0.22;
          osc.connect(og); og.connect(bus);
          osc.start(now); osc.stop(now + 0.95);
        });
        this.playNoise(0.65, 3600, 0.26, 2.0, 0.02, 'bandpass', 1400);
        break;
      }
      case 'laserBlast':
        // Exact pre-photon laser sweep synth for Sebastian's rangefinder shot!
        this.playTone(880, 140, 0.55, 'sawtooth', 0.34, 0);
        this.playTone(440, 68, 0.65, 'square', 0.24, 0.04);
        this.playNoise(0.75, 2200, 0.42, 0.8, 0, 'bandpass', 420);
        this.playImpact({ subStart: 165, subEnd: 28, subDur: 0.45, bodyStart: 220, bodyEnd: 60, bodyDur: 0.30, crackFreq: 1900, crackDur: 0.20, vol: 0.95 });
        break;
      case 'phaserBlast':
        if (!this.playSample('andrewPhoton', { vol: 0.86, maxDur: 1.45, fadeOut: 0.25 })) {
          this.playTone(880, 140, 0.55, 'sawtooth', 0.34, 0);
          this.playTone(440, 68, 0.65, 'square', 0.24, 0.04);
          this.playNoise(0.75, 2200, 0.42, 0.8, 0, 'bandpass', 420);
          this.playImpact({ subStart: 165, subEnd: 28, subDur: 0.45, bodyStart: 220, bodyEnd: 60, bodyDur: 0.30, crackFreq: 1900, crackDur: 0.20, vol: 0.95 });
        }
        break;
      case 'warpCharge': {
        if (this.playSample('andrewWarpHum', { vol: 0.78, maxDur: 2.0, fadeOut: 0.38 })) break;
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.62, now + 0.14);
        bus.gain.linearRampToValueAtTime(0.9, now + 0.46);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(340, now);
        lp.frequency.exponentialRampToValueAtTime(2800, now + 0.50);
        lp.Q.value = 3.0;
        bus.connect(lp);
        lp.connect(this.sampleBus || this.master);
        [[110, 440, 'sawtooth', 0.34], [114, 452, 'sawtooth', 0.26], [220, 880, 'triangle', 0.24], [55, 196, 'sine', 0.44]].forEach(([f0, f1, type, vol]) => {
          const osc = ctx.createOscillator();
          osc.type = type;
          osc.frequency.setValueAtTime(f0, now);
          osc.frequency.exponentialRampToValueAtTime(f1, now + 0.50);
          const og = ctx.createGain();
          og.gain.value = vol;
          osc.connect(og); og.connect(bus);
          osc.start(now); osc.stop(now + 0.58);
        });
        this.playNoise(0.50, 2600, 0.24, 1.8, 0.02, 'bandpass', 620);
        break;
      }
      case 'warpSnap': {
        const hasWarp = this.playSample('andrewWarpJump', { vol: 0.90, maxDur: 1.25, fadeOut: 0.24 });
        const hasLego = this.playSample('andrewLego', { vol: 0.78, delay: 0.12, maxDur: 1.25, fadeOut: 0.22 });
        if (!hasWarp) {
          this.playImpact({ subStart: 220, subEnd: 26, subDur: 0.42, bodyStart: 620, bodyEnd: 95, bodyDur: 0.22, crackFreq: 3200, crackDur: 0.16, vol: 0.96, reverbEcho: true });
          this.playTone(1760, 140, 0.18, 'sawtooth', 0.34, 0);
          this.playNoise(0.22, 4200, 0.34, 1.1, 0, 'highpass', 1800);
        }
        if (!hasLego) {
          for (let i = 0; i < 14; i++) {
            const delay = 0.06 + i * 0.036 + Math.random() * 0.024;
            const freq = 950 + Math.random() * 1650;
            this.playTone(freq, freq * 0.65, 0.028, 'triangle', 0.11 + Math.random() * 0.07, delay);
            if (i % 2 === 0) {
              this.playNoise(0.022, 2400 + Math.random() * 1800, 0.12, 2.2, delay, 'bandpass');
            }
          }
        }
        break;
      }
      case 'legoSpill':
        if (!this.playSample('andrewLego', { vol: 0.80, maxDur: 1.15, fadeOut: 0.20 })) {
          this.playImpact({ subStart: 135, subEnd: 30, subDur: 0.24, bodyStart: 240, bodyEnd: 65, bodyDur: 0.18, crackFreq: 1950, crackDur: 0.14, vol: 0.72 });
        }
        break;
      case 'gear2':
        if (!this.playSample('matGear2', { vol: 0.86 })) {
          this.playNoise(0.22, 1650, 0.34, 1.2, 0, 'bandpass', 620);
          this.playTone(180, 440, 0.18, 'sawtooth', 0.22);
        }
        break;
      case 'bigBoot':
        if (!this.playSample('paulBigBoot', { vol: 0.88 })) {
          this.playImpact({ subStart: 165, subEnd: 32, subDur: 0.28, bodyStart: 240, bodyEnd: 58, bodyDur: 0.18, crackFreq: 1550, crackDur: 0.12, vol: 0.96 });
        }
        break;
      case 'arcadeShot':
        if (!this.playSample('arcadeShot', { vol: 0.74 })) {
          this.playTone(620, 220, 0.14, 'square', 0.22);
        }
        break;
      case 'explosion':
        if (!this.playSample('explosion', { vol: 0.88, maxDur: 1.85, fadeOut: 0.42 })) {
          this.playImpact({ subStart: 150, subEnd: 24, subDur: 0.55, bodyStart: 220, bodyEnd: 46, bodyDur: 0.38, crackFreq: 1850, crackDur: 0.24, vol: 1.0, reverbEcho: true });
        }
        break;
      case 'ameliaBlender':
        if (!this.playSample('ameliaBlender', { vol: 0.78, maxDur: 1.65, fadeOut: 0.26 })) {
          this.playTone(210, 420, 0.30, 'sawtooth', 0.20, 0);
        }
        break;
      case 'ameliaCakeFall':
        if (!this.playSample('ameliaCakeFall', { vol: 0.84 })) {
          this.playTone(720, 140, 0.75, 'sine', 0.24);
        }
        break;
      case 'round1':
        this.duckBgm(1.3, 0.45, 0.06);
        this.playSample('round1', { vol: 1.0, delay: 0.14, bypassScale: true, reverb: 0.24 });
        break;
      case 'round2':
        this.duckBgm(1.8, 0.45, 0.06);
        this.playSample('round2', { vol: 1.0, delay: 0.14, maxDur: 2.35, fadeOut: 0.28, bypassScale: true, reverb: 0.24 });
        break;
      case 'round3':
        this.duckBgm(1.4, 0.45, 0.06);
        this.playSample('round3', { vol: 1.0, delay: 0.14, bypassScale: true, reverb: 0.24 });
        break;
      case 'f1Startup':
        if (!this.playSample('cathF1Startup', { vol: 0.82, maxDur: 2.0, fadeOut: 0.32 })) {
          this.playSample('hwRevStart', { vol: 0.60, rate: 1.2 });
        }
        break;
      case 'f1AirDrill':
        this.playSample('cathAirDrill', { vol: 0.84 });
        this.playSample('cathAirDrill', { vol: 0.76, delay: 0.34, rate: 1.06 });
        break;
      case 'f1DriveBy':
        if (!this.playSample('cathF1DriveBy', { vol: 0.88, maxDur: 1.35, fadeOut: 0.24 })) {
          this.playSample('hwF1Pass', { vol: 0.72, rate: 1.08 });
        }
        break;
      case 'f1RaceStart':
        if (!this.playSample('cathF1Start', { vol: 0.88, maxDur: 1.9, fadeOut: 0.30 })) {
          this.playSample('hwF1Pass', { vol: 0.76, rate: 1.12 });
        }
        break;
      case 'avalancheRoll':
        // Short whoosh/rumble per pass (main boulder bed starts in ultimateJanice!)
        this.playNoise(0.85, 420, 0.34, 0.7, 0, 'lowpass', 180);
        this.playNoise(0.80, 1650, 0.20, 1.4, 0.04, 'bandpass', 620);
        this.playTone(108, 48, 0.65, 'sine', 0.34, 0);
        break;
      case 'snowBurst':
        // Huge powdery snowball explosion!
        this.playNoise(0.45, 2600, 0.44, 0.85, 0, 'bandpass', 540);
        this.playImpact({ subStart: 130, subEnd: 32, subDur: 0.32, bodyStart: 190, bodyEnd: 60, bodyDur: 0.22, crackFreq: 2100, crackDur: 0.16, vol: 0.72 });
        break;
      case 'blenderTornado':
        if (!this.playSample('ameliaTornado', { vol: 0.82, maxDur: 3.65, fadeOut: 0.45 })) {
          this.playTone(185, 310, 0.24, 'sawtooth', 0.20, 0);
          this.playTone(310, 220, 0.56, 'sawtooth', 0.15, 0.24);
          this.playTone(110, 68, 0.78, 'triangle', 0.24, 0);
          this.playNoise(0.82, 1650, 0.36, 1.1, 0, 'bandpass', 420);
          this.playNoise(0.70, 620, 0.32, 0.8, 0.05, 'lowpass', 240);
        }
        break;
      case 'ultimateJanice': {
        this.duckBgm(8.8, 0.65);
        if (this.playSample('janiceBoulder', { vol: 0.84, maxDur: 5.2, fadeOut: 0.55 })) {
          break;
        }
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.9, now + 0.08);
        bus.gain.setValueAtTime(0.82, now + 1.4);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 2.45);
        bus.connect(this.sampleBus || this.comp || this.master);
        this.playNoise(1.85, 680, 0.34, 1.5, 0.0, 'bandpass', 2450, bus);
        this.playNoise(1.65, 2200, 0.20, 1.1, 0.22, 'highpass', 920, bus);
        this.playNoise(1.95, 360, 0.48, 0.75, 0.06, 'lowpass', 95, bus);
        this.playTone(92, 36, 1.35, 'sine', 0.48, 0.08, bus);
        this.playTone(138, 52, 0.95, 'triangle', 0.20, 0.14, bus);
        [[1174.66, 0.02], [1479.98, 0.09], [1760.00, 0.16], [2349.32, 0.24]].forEach(([f, dt], i) => {
          this.playTone(f, f * 0.996, 0.95, 'sine', 0.22 - i * 0.025, dt, bus);
          this.playTone(f * 2.01, f * 1.995, 0.42, 'triangle', 0.065, dt, bus);
        });
        break;
      }
      case 'ultimateAndrew': {
        this.duckBgm(5.2, 0.60);
        if (this.playSample('andrewAlert', { vol: 0.78, maxDur: 1.8, fadeOut: 0.25 })) {
          break;
        }
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.88, now + 0.06);
        bus.gain.setValueAtTime(0.76, now + 1.5);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 2.35);
        bus.connect(this.sampleBus || this.comp || this.master);
        const klaxLp = ctx.createBiquadFilter();
        klaxLp.type = 'lowpass';
        klaxLp.frequency.setValueAtTime(1650, now);
        klaxLp.Q.value = 1.6;
        klaxLp.connect(bus);
        [0.0, 0.44].forEach((dt) => {
          this.playTone(698.46, 523.25, 0.24, 'sawtooth', 0.19, dt, klaxLp);
          this.playTone(702.0, 526.0, 0.24, 'triangle', 0.14, dt, klaxLp);
        });
        const coreLp = ctx.createBiquadFilter();
        coreLp.type = 'lowpass';
        coreLp.frequency.setValueAtTime(170, now);
        coreLp.frequency.exponentialRampToValueAtTime(560, now + 0.85);
        coreLp.frequency.exponentialRampToValueAtTime(220, now + 1.95);
        coreLp.Q.value = 2.4;
        coreLp.connect(bus);
        [[55, 58, 'sine', 0.48], [110, 114, 'sawtooth', 0.22], [164.81, 168, 'triangle', 0.16]].forEach(([f0, f1, type, vol]) => {
          this.playTone(f0, f1, 1.9, type, vol, 0.02, coreLp);
        });
        [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98].forEach((f, i) => {
          const dt = 0.26 + i * 0.095;
          this.playTone(f, f * 1.03, 0.42, 'sine', 0.17, dt, bus);
          this.playTone(f * 2, f * 2.02, 0.26, 'triangle', 0.06, dt + 0.015, bus);
        });
        this.playNoise(1.05, 3400, 0.20, 2.0, 0.24, 'bandpass', 1550, bus);
        break;
      }
      case 'ultimatePaul': {
        // Warm airport departure ding-dong chime + punchy brassy stadium swell + luggage whoosh
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        this.duckBgm(5.0, 0.60);
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.92, now + 0.04);
        bus.gain.setValueAtTime(0.84, now + 1.35);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 2.35);
        bus.connect(this.sampleBus || this.comp || this.master);
        // Classic warm airport terminal 3-note chime (G5 -> E5 -> C5)
        [[783.99, 0.0], [659.25, 0.22], [523.25, 0.44]].forEach(([f, dt]) => {
          this.playTone(f, f * 0.998, 0.72, 'sine', 0.28, dt, bus);
          this.playTone(f * 2, f * 1.996, 0.34, 'triangle', 0.11, dt, bus);
          this.playTone(f * 0.5, f * 0.5, 0.58, 'triangle', 0.10, dt, bus);
        });
        // Luggage zip / swoosh
        this.playNoise(0.28, 720, 0.30, 1.3, 0.26, 'bandpass', 2600, bus);
        // Punchy brassy stadium swell (F major warm horn chord)
        const brassLp = ctx.createBiquadFilter();
        brassLp.type = 'lowpass';
        brassLp.frequency.setValueAtTime(750, now + 0.48);
        brassLp.frequency.exponentialRampToValueAtTime(3000, now + 0.72);
        brassLp.frequency.exponentialRampToValueAtTime(1100, now + 1.9);
        brassLp.Q.value = 1.1;
        brassLp.connect(bus);
        [174.61, 220.00, 261.63, 349.23, 523.25].forEach((f) => {
          this.playTone(f, f * 1.003, 1.25, 'sawtooth', 0.10, 0.52, brassLp);
          this.playTone(f * 0.996, f, 1.25, 'sawtooth', 0.08, 0.52, brassLp);
        });
        this.playTone(116, 42, 0.48, 'sine', 0.52, 0.52, bus);
        break;
      }
      case 'ultimateCatherine': {
        this.duckBgm(5.8, 0.60);
        // Real F1 pit-radio "Box, box!" callout (pit crew wheelgun & engine passes fire on exact frames in engine.js)
        if (this.playSample('cathBoxBox', { vol: 0.90, maxDur: 2.15, fadeOut: 0.25 })) {
          break;
        }
        // Fallback: Crisp F1 pit-radio double-beep + wheelgun bursts + high-rev engine scream
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.90, now + 0.03);
        bus.gain.setValueAtTime(0.82, now + 1.35);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 2.2);
        bus.connect(this.sampleBus || this.comp || this.master);
        // Pit-radio double-beep (distinctive team-radio chirp)
        [0.0, 0.10].forEach((dt) => {
          this.playTone(1340, 1340, 0.065, 'sine', 0.24, dt, bus);
          this.playTone(2680, 2680, 0.05, 'triangle', 0.07, dt, bus);
        });
        this.playNoise(0.04, 2400, 0.16, 2.2, 0.18, 'bandpass', 1200, bus);
        // Dual pneumatic wheelgun bursts
        [0.24, 0.46].forEach((dt) => {
          this.playTone(920, 1480, 0.12, 'sawtooth', 0.14, dt, bus);
          this.playNoise(0.14, 2800, 0.22, 1.8, dt, 'bandpass', 1800, bus);
        });
        // High-rev F1 engine scream layered from MP3 bank with tasteful volume
        const hasRev = this.playSample('hwRevStart', { vol: 0.60, rate: 1.20, maxDur: 1.5, fadeOut: 0.45 });
        this.playSample('hwF1Pass', { vol: 0.62, rate: 1.08, delay: 0.26, fadeOut: 0.4 });
        if (!hasRev) {
          this.playTone(210, 690, 0.85, 'sawtooth', 0.18, 0.18, bus);
          this.playTone(420, 1380, 0.72, 'triangle', 0.12, 0.24, bus);
          this.playNoise(0.95, 1900, 0.24, 1.2, 0.20, 'bandpass', 720, bus);
        }
        break;
      }
      case 'ultimateSebastian': {
        // Crisp digital rangefinder lock chime + sharp driver whoosh + muted fairway crowd "ooh!" swell
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        this.duckBgm(5.0, 0.60);
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.92, now + 0.03);
        bus.gain.setValueAtTime(0.84, now + 1.2);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 2.05);
        bus.connect(this.sampleBus || this.comp || this.master);
        // Digital rangefinder laser lock beep-beep-LOCK
        this.playTone(1046.5, 1046.5, 0.055, 'sine', 0.20, 0.0, bus);
        this.playTone(1567.98, 1567.98, 0.055, 'sine', 0.22, 0.075, bus);
        this.playTone(2093.0, 2093.0, 0.24, 'sine', 0.20, 0.15, bus);
        this.playTone(3135.96, 3135.96, 0.18, 'triangle', 0.08, 0.155, bus);
        // Sharp carbon driver whoosh + pure titanium tee-crack
        this.playNoise(0.22, 2600, 0.34, 1.4, 0.26, 'bandpass', 480, bus);
        this.playTone(195, 58, 0.18, 'sine', 0.44, 0.36, bus);
        this.playTone(1480, 920, 0.09, 'triangle', 0.24, 0.36, bus);
        this.playNoise(0.06, 3600, 0.30, 1.8, 0.36, 'bandpass', 1400, bus);
        // Muted fairway gallery "ooh!" swell
        this.playNoise(1.25, 580, 0.24, 1.4, 0.42, 'bandpass', 1020, bus);
        this.playNoise(1.15, 1180, 0.16, 1.8, 0.48, 'bandpass', 1580, bus);
        break;
      }
      case 'ultimateAmelia': {
        // Swirling mixer/wind-tunnel rising crescendo + sparkling glockenspiel/pastry chime chord
        // (ameliaBlender fires at mf=24 and real ameliaTornado plays at mf=48 in engine.js)
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        this.duckBgm(7.0, 0.65);
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.84, now + 0.06);
        bus.gain.setValueAtTime(0.76, now + 1.35);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 2.15);
        bus.connect(this.sampleBus || this.comp || this.master);
        // Sparkling glockenspiel / pastry chime chord (C6 major-9th celesta cascade)
        [1046.5, 1318.51, 1567.98, 1975.53, 2349.32, 3135.96].forEach((f, i) => {
          const dt = 0.06 + i * 0.085;
          this.playTone(f, f * 1.002, 0.58, 'sine', 0.16 - i * 0.012, dt, bus);
          this.playTone(f * 2.0, f * 1.995, 0.28, 'triangle', 0.055, dt, bus);
        });
        if (!this.samples.ameliaTornado) {
          // Synth fallback vortex crescendo when real MP3 isn't loaded
          const mixLp = ctx.createBiquadFilter();
          mixLp.type = 'lowpass';
          mixLp.frequency.setValueAtTime(420, now);
          mixLp.frequency.exponentialRampToValueAtTime(2800, now + 1.35);
          mixLp.frequency.exponentialRampToValueAtTime(900, now + 2.2);
          mixLp.Q.value = 2.0;
          mixLp.connect(bus);
          this.playTone(165, 520, 1.35, 'sawtooth', 0.18, 0.0, mixLp);
          this.playTone(330, 1040, 1.25, 'triangle', 0.12, 0.05, mixLp);
          this.playNoise(1.65, 620, 0.34, 1.15, 0.0, 'bandpass', 2500, bus);
          this.playNoise(1.05, 1900, 0.22, 1.0, 0.55, 'highpass', 880, bus);
          this.playTone(118, 44, 0.44, 'sine', 0.42, 1.18, bus);
        }
        break;
      }
      case 'dogBark': {
        // Organic, playful layered Poochon "woof-yap!" (formant-filtered saw + breath puff + chest bump)
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const bark = (delay, f0, fPeak, fEnd, formant, vol) => {
          const t0 = now + delay;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(formant, t0);
          bp.frequency.exponentialRampToValueAtTime(formant * 0.68, t0 + 0.11);
          bp.Q.value = 2.6;
          const out = ctx.createGain();
          out.gain.setValueAtTime(0.001, t0);
          out.gain.linearRampToValueAtTime(vol, t0 + 0.016);
          out.gain.exponentialRampToValueAtTime(0.001, t0 + 0.125);
          bp.connect(out);
          out.connect(this.sampleBus || this.comp || this.master);
          // Vocal chord saw + subtle chest triangle
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f0, t0);
          osc.frequency.exponentialRampToValueAtTime(fPeak, t0 + 0.028);
          osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + 0.11);
          osc.connect(bp);
          osc.start(t0);
          osc.stop(t0 + 0.14);
          // Subtle chest thump + breathy snout puff
          this.playTone(f0 * 0.52, fEnd * 0.42, 0.09, 'sine', vol * 0.42, delay, this.sampleBus || this.master);
          this.playNoise(0.065, formant * 1.15, vol * 0.34, 1.3, delay, 'bandpass', formant * 0.58, this.sampleBus || this.master);
        };
        bark(0.0, 390, 620, 290, 1080, 0.56);
        bark(0.16, 440, 690, 310, 1220, 0.48);
        break;
      }
      case 'footstep': {
        // Soft, subtle grounded step tap with slight natural pitch variation
        const pitch = 0.88 + Math.random() * 0.26;
        const target = this.sampleBus || this.comp || this.master;
        this.playNoise(0.048, 340 * pitch, 0.095, 0.9, 0, 'lowpass', 140 * pitch, target);
        this.playNoise(0.028, 1250 * pitch, 0.045, 1.4, 0, 'bandpass', 620 * pitch, target);
        this.playTone(92 * pitch, 48 * pitch, 0.042, 'sine', 0.08, 0, target);
        break;
      }
      case 'suitcaseFling':
        // Snappy cartoon whip-zip as Paul flings random Easter eggs over his shoulder!
        this.playTone(280, 820, 0.07, 'triangle', 0.20, 0);
        this.playNoise(0.09, 2100, 0.22, 1.4, 0, 'bandpass', 920);
        break;
      case 'ko': {
        this.duckBgm(2.2, 0.45, 0.03);
        // LOUD echoing arena K.O. finisher (bypasses new-SFX reduction + stereo stadium reverb!)
        if (this.playSample('koSfx', { vol: 1.0, maxDur: 2.1, fadeOut: 0.25, bypassScale: true, reverb: 0.56 })) {
          this.playTone(112, 26, 0.72, 'sine', 0.56, 0.0, this.sampleBus || this.master);
          break;
        }
        // Fallback: Dramatic heroic arcade K.O. finisher
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        this.playImpact({
          subStart: 155, subEnd: 28, subDur: 0.65,
          bodyStart: 210, bodyEnd: 46, bodyDur: 0.48,
          crackFreq: 1450, crackDur: 0.24, vol: 1.06,
          reverbEcho: true,
        });
        // Resonant arcade gong/bell ring (bright triumphant metallic shimmer)
        [261.63, 392.00, 523.25, 659.25].forEach((f, i) => {
          this.playTone(f, f * 0.996, 1.35, 'triangle', 0.22 - i * 0.02, 0.02, this.sampleBus || this.master);
          this.playTone(f * 2.01, f * 1.99, 0.95, 'sine', 0.09, 0.02, this.sampleBus || this.master);
        });
        // Punchy heroic brass hit (warm lowpass sawtooth chord)
        const koBus = ctx.createGain();
        koBus.gain.setValueAtTime(0.001, now);
        koBus.gain.linearRampToValueAtTime(0.58, now + 0.03);
        koBus.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
        const koLp = ctx.createBiquadFilter();
        koLp.type = 'lowpass';
        koLp.frequency.setValueAtTime(2800, now);
        koLp.frequency.exponentialRampToValueAtTime(750, now + 1.1);
        koBus.connect(koLp);
        koLp.connect(this.sampleBus || this.master);
        [130.81, 196.00, 261.63, 329.63].forEach((f) => {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f, now);
          osc.connect(koBus);
          osc.start(now);
          osc.stop(now + 1.2);
        });
        // Subtle stadium roar swell behind the bell
        this.playNoise(0.95, 1900, 0.24, 0.65, 0.04, 'bandpass', 720);
        this.playTone(98, 28, 0.72, 'sine', 0.62, 0.03, this.sampleBus || this.master);
        break;
      }
      case 'victory': {
        // Warm triumphant brass/bell victory fanfare with chord progression and shimmering harmonic tail
        const ctx = this.ctx;
        if (!ctx || this.muted) break;
        const now = ctx.currentTime;
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.001, now);
        bus.gain.linearRampToValueAtTime(0.76, now + 0.03);
        bus.gain.setValueAtTime(0.68, now + 1.05);
        bus.gain.exponentialRampToValueAtTime(0.001, now + 2.15);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2900, now);
        lp.frequency.exponentialRampToValueAtTime(1600, now + 2.0);
        bus.connect(lp);
        lp.connect(this.sampleBus || this.comp || this.master);
        // Pickup fanfare -> C -> F -> G -> ringing Cmaj9
        const hits = [
          [0.00, 0.14, [392.00, 493.88, 587.33]],
          [0.14, 0.20, [523.25, 659.25]],
          [0.34, 0.20, [587.33, 783.99]],
          [0.54, 0.22, [698.46, 880.00]],
          [0.76, 1.32, [261.63, 392.00, 523.25, 659.25, 783.99, 1046.5, 1174.66]],
        ];
        hits.forEach(([dt, dur, freqs], idx) => {
          const isFinal = idx === hits.length - 1;
          freqs.forEach((f, j) => {
            this.playTone(f, f * 1.001, dur, 'triangle', (isFinal ? 0.11 : 0.14), dt, bus);
            if (j < 3) this.playTone(f * 0.5, f * 0.5, dur * 0.92, 'sawtooth', (isFinal ? 0.055 : 0.07), dt, bus);
          });
          // Harmonic bell sparkle on the sustained closing chord
          if (isFinal) {
            this.playTone(1567.98, 1564.0, 1.15, 'sine', 0.09, dt + 0.02, bus);
            this.playTone(2093.0, 2088.0, 0.95, 'sine', 0.06, dt + 0.05, bus);
          }
        });
        this.playTone(130.81, 65.41, 0.52, 'sine', 0.42, 0.76, bus);
        this.playNoise(0.95, 2200, 0.12, 0.9, 0.72, 'bandpass', 1400, bus);
        break;
      }
      case 'land':
        this.playTone(105, 42, 0.09, 'sine', 0.36);
        this.playNoise(0.06, 260, 0.22, 0.8, 0, 'lowpass');
        break;
      case 'knockdownSlam':
        if (this.playSample('strongImpact', { vol: 0.78, rate: 0.88, maxDur: 0.72, fadeOut: 0.22 })) {
          break;
        }
        this.playImpact({
          subStart: 135, subEnd: 28, subDur: 0.28,
          bodyStart: 160, bodyEnd: 42, bodyDur: 0.18,
          crackFreq: 520, crackDur: 0.11, vol: 0.98,
        });
        break;
      case 'jump':
        this.playTone(150, 340, 0.1, 'triangle', 0.22);
        this.playNoise(0.07, 900, 0.14, 1.4, 0, 'bandpass', 1800);
        break;
      case 'dash':
        if (this.playSample('swooshHeavy', { vol: 0.62, rate: 1.06, maxDur: 0.42, fadeOut: 0.12 })) {
          break;
        }
        this.playNoise(0.13, 1250, 0.32, 1.3, 0, 'bandpass', 360);
        this.playTone(130, 58, 0.09, 'sine', 0.32);
        break;
    }
  }

  startBgm(track = 'menu') {
    const resolved = this.musicUrls[track] ? track : (track === 'battle' ? 'dunham_croft' : 'menu');
    const url = this.musicUrls[resolved];
    const isMenu = resolved === 'menu';
    const targetGain = isMenu ? this._bgmMenuGain : this._bgmBattleGain;

    // Keep the active track playing smoothly without restarting (e.g., Title -> Menu -> Select!)
    if (this.bgmPlaying && this._musicTrack === resolved && this._musicEl) {
      if (this._musicEl.paused && this.ctx?.state === 'running' && !this.muted) {
        this._musicEl.play().catch(() => {});
      }
      return;
    }

    this._musicTrack = resolved;
    this._bgmBaseGain = targetGain;
    this._bgmDuckUntil = 0;

    if (!this.ctx) {
      this._pendingMusic = resolved;
      this.bgmPlaying = true;
      return;
    }

    const busted = `${url}?v=20270101a`;
    if (!this._musicEl) {
      const el = new Audio();
      el.loop = true;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.muted = this.muted;
      this._musicEl = el;
      try {
        this._musicSource = this.ctx.createMediaElementSource(el);
        this._musicSource.connect(this.bgmPresenceDip || this.bgmGain || this.master);
      } catch {
        this._musicSource = null;
      }
    }

    if (this.bgmPresenceDip) {
      // Gentle -2.5 dB midrange pocket during battles so punches/voices cut straight through!
      this.bgmPresenceDip.gain.setTargetAtTime(isMenu ? 0 : -2.5, this.ctx.currentTime, 0.12);
    }

    const el = this._musicEl;
    el.muted = this.muted;
    if (this._musicSource) {
      el.volume = 1.0; // Gain controlled cleanly by Web Audio GainNode (works on iOS too!)
    } else {
      el.volume = this.muted ? 0 : targetGain;
    }

    if (el.src.indexOf(busted) === -1) {
      el.pause();
      el.src = busted;
      el.currentTime = 0;
    }

    this.bgmPlaying = true;
    const now = this.ctx.currentTime;
    if (this.bgmGain) {
      this.bgmGain.gain.cancelScheduledValues(now);
      this.bgmGain.gain.setValueAtTime(0.001, now);
      this.bgmGain.gain.linearRampToValueAtTime(targetGain, now + 0.38);
    }

    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Browser autoplay blocked until first user gesture — resume seamlessly on unlock()
        this._pendingMusic = resolved;
      });
    }
  }

  stopBgm(fadeSec = 0.25) {
    this.bgmPlaying = false;
    this._pendingMusic = null;
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    if (this.ctx && this.bgmGain && fadeSec > 0) {
      const now = this.ctx.currentTime;
      this.bgmGain.gain.cancelScheduledValues(now);
      this.bgmGain.gain.setValueAtTime(Math.max(0.001, this.bgmGain.gain.value), now);
      this.bgmGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
    }
    const el = this._musicEl;
    const trackAtStop = this._musicTrack;
    if (el) {
      if (fadeSec > 0) {
        setTimeout(() => {
          if (!this.bgmPlaying && this._musicEl === el && this._musicTrack === trackAtStop) {
            el.pause();
          }
        }, Math.round(fadeSec * 1000) + 40);
      } else {
        el.pause();
      }
    }
    this._musicTrack = null;
  }
}

export const sound = new SoundEngine();
