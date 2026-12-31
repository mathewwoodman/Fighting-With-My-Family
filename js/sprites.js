// Tiered lazy asset loader & cache for fighter sprite strips, portraits, manifests, and stages
// Fast boot: loads only title assets, manifests, portraits, and title preview idles.
// Select screen: lazy-loads selectIdle / selectConfirm per hovered fighter.
// Match launch: loads only the 2 selected fighters, 1 selected stage, and needed super props.

import { FIGHTERS, STAGES } from './data.js?v=20261231c';

const HW_SFX_IMAGES = [
  ['hwTwinMill', 'assets/sfx/hw_twin_mill.png'],
  ['hwBoneShaker', 'assets/sfx/hw_bone_shaker.png'],
  ['hwMonster', 'assets/sfx/hw_monster_firetruck.png'],
];

const ANDREW_SFX_IMAGES = [
  ['legoEnterprise', 'assets/sfx/ultimates/lego_enterprise.webp'],
  ['poochonDog', 'assets/sfx/ultimates/poochon_dog.webp'],
  ['andrewEntAssembly', 'assets/sfx/ultimates/andrew_ent_assembly.webp'],
  ['andrewPhaserBeam', 'assets/sfx/ultimates/andrew_phaser_beam.webp'],
  ['andrewWarpStreak', 'assets/sfx/ultimates/andrew_warp_streak.webp'],
  ['andrewLegoEruption', 'assets/sfx/ultimates/andrew_lego_eruption.webp'],
];

const PAUL_SFX_IMAGES = [
  ['paulSportsCluster', 'assets/sfx/ultimates/paul_sports_cluster.webp'],
  ['paulSportsArc', 'assets/sfx/ultimates/paul_sports_arc.webp'],
  ['paulNostalgiaCluster', 'assets/sfx/ultimates/paul_nostalgia_cluster.webp'],
  ['paulNostalgiaArc', 'assets/sfx/ultimates/paul_nostalgia_arc.webp'],
  ['paulBeerBarrel', 'assets/sfx/ultimates/paul_beer_barrel.webp'],
  ['paulFlingSwoosh', 'assets/sfx/ultimates/paul_fling_swoosh.webp'],
  ['paulBarrelImpact', 'assets/sfx/ultimates/paul_barrel_impact.webp'],
  ['paulItems', 'assets/sfx/ultimates/paul_items.webp'],
];

const MAT_SFX_IMAGES = [
  ['matIgnitionFlare', 'assets/sfx/ultimates/mat_ignition_flare.webp'],
  ['matSaberRibbons', 'assets/sfx/ultimates/mat_saber_ribbons.webp'],
  ['matDiveStreaks', 'assets/sfx/ultimates/mat_dive_streaks.webp'],
  ['matSpinningSaber', 'assets/sfx/ultimates/mat_spinning_saber.webp'],
  ['matDeactSmoke', 'assets/sfx/ultimates/mat_deact_smoke.webp'],
];

const CATHERINE_SFX_IMAGES = [
  ['cathHaloShield', 'assets/sfx/fighters/cathHaloShield.webp'],
  ['cathHarveyBunny', 'assets/sfx/fighters/cathHarveyBunny.webp'],
  ['cathSoapWave', 'assets/sfx/fighters/cathSoapWave.webp'],
  ['cathF1CarSide', 'assets/sfx/fighters/cathF1CarSide.webp'],
  ['cathPitCrew', 'assets/sfx/fighters/cathPitCrew.webp'],
  ['cathF1Tyre', 'assets/sfx/fighters/cathF1Tyre.webp'],
  ['cathPitVfx', 'assets/sfx/fighters/cathPitVfx.webp'],
];

const SEBASTIAN_SFX_IMAGES = [
  ['sebSandBlast', 'assets/sfx/fighters/sebSandBlast.webp'],
  ['sebGolfBall', 'assets/sfx/fighters/sebGolfBall.webp'],
  ['sebLaser', 'assets/sfx/fighters/sebLaser.webp'],
  ['sebUltLaser', 'assets/sfx/fighters/sebUltLaser.webp'],
  ['sebBallVolley', 'assets/sfx/fighters/sebBallVolley.webp'],
  ['sebUltAura', 'assets/sfx/fighters/sebUltAura.webp'],
  ['sebGolfBuggy', 'assets/sfx/fighters/sebGolfBuggy.webp'],
  ['sebTurfDust', 'assets/sfx/fighters/sebTurfDust.webp'],
];

const AMELIA_SFX_IMAGES = [
  ['ameliaSlipTrap', 'assets/sfx/fighters/ameliaSlipTrap.webp'],
  ['ameliaFlourBurst', 'assets/sfx/fighters/ameliaFlourBurst.webp'],
  ['ameliaFlourBag', 'assets/sfx/fighters/ameliaFlourBag.webp'],
  ['ameliaHairdryerWind', 'assets/sfx/fighters/ameliaHairdryerWind.webp'],
  ['ameliaBlender', 'assets/sfx/fighters/ameliaBlender.webp'],
  ['ameliaTornado', 'assets/sfx/fighters/ameliaTornado.webp'],
  ['ameliaCakeComet', 'assets/sfx/fighters/ameliaCakeComet.webp'],
  ['ameliaCreamBlast', 'assets/sfx/fighters/ameliaCreamBlast.webp'],
];

const GLOBAL_VFX_IMAGES = [
  ['saberBarrageSlash', 'assets/sfx/vfx/saber_barrage_slash.webp'],
  ['powerAuraBurst', 'assets/sfx/vfx/power_aura_burst.webp'],
  ['sonicBoomWave', 'assets/sfx/vfx/sonic_boom_wave.webp'],
];

// Optional shared VFX keys produced by Flow Studio v2 (`vfx-pack`).
// NEVER fetched unless explicitly registered via loadOptionalVfx(key, src) or registerOptionalVfx(key, src).
const OPTIONAL_VFX_KEYS = new Set([
  'clashBurst',
  'parryFlash',
  'burstRing',
  'pushblockWave',
  'koBurst',
  'superFlashBanner',
  'menuEmber',
  'hitSparkLight',
  'hitSparkHeavy',
  'lowHpPulse',
]);

class AssetManager {
  constructor() {
    this.fighters = {};       // id -> { manifest, images: { animKey: HTMLImageElement }, portrait, vnPortraits?, cutIn?, fullLoaded }
    this.stages = {};         // id -> HTMLImageElement
    this.stageLayers = {};    // id -> { bg: [], far: [], mg: [], fg: [], props: {}, destructibles: {}, reactionProps: {} }
    this.sfxImages = {};      // key -> HTMLImageElement
    this.optionalVfxManifest = new Map(); // key -> src (only registered when actually present)
    this.titleBg = null;
    this.titleLogo = null;
    this.koAnim = null;
    this.booted = false;
    this.loaded = false;
    this._inFlight = new Map();
    this._previewPromises = new Map();
    this._fighterPromises = new Map();
    this._stagePromises = new Map();
    this._lruFighters = [];
    this._maxCachedFighters = 2;
    this._hwLoaded = false;
    this._andrewLoaded = false;
    this._paulLoaded = false;
    this._matLoaded = false;
    this._cathLoaded = false;
    this._sebLoaded = false;
    this._ameliaLoaded = false;
    this._globalVfxLoaded = false;
  }

  _touchFighter(id) {
    if (!id) return;
    this._lruFighters = this._lruFighters.filter((x) => x !== id);
    this._lruFighters.push(id);
  }

  // Release decoded animation strip images for fighters outside the active/MRU 2-fighter window.
  // Manifests and portraits always stay resident; title-screen idle strips for mat/britt stay resident.
  evictUnusedFighters(keepIds = []) {
    const keepSet = new Set(keepIds.filter(Boolean));
    for (const id of keepSet) this._touchFighter(id);
    const mruKeep = new Set(keepSet);
    for (let i = this._lruFighters.length - 1; i >= 0 && mruKeep.size < this._maxCachedFighters; i--) {
      mruKeep.add(this._lruFighters[i]);
    }
    const titleIdleIds = new Set(['mat', 'britt']);
    let evictedAny = false;
    for (const [id, entry] of Object.entries(this.fighters)) {
      if (mruKeep.has(id) || !entry) continue;
      const keepIdle = titleIdleIds.has(id);
      const animKeys = Object.keys(entry.images || {});
      let fighterEvicted = false;
      for (const animKey of animKeys) {
        if (keepIdle && animKey === 'idle') continue;
        const src = entry.manifest?.animations?.[animKey]?.src;
        if (src) this._inFlight.delete(src);
        delete entry.images[animKey];
        fighterEvicted = true;
      }
      if (entry.vnPortraits) {
        for (const [expr, src] of Object.entries(entry.manifest?.vnPortraits || {})) {
          if (src) this._inFlight.delete(src);
          delete entry.vnPortraits[expr];
        }
      }
      if (entry.cutIn) {
        const cutInSrc = typeof entry.manifest?.cutIn === 'string' ? entry.manifest.cutIn : entry.manifest?.cutIn?.src;
        if (cutInSrc) this._inFlight.delete(cutInSrc);
        entry.cutIn = null;
      }
      if (entry.fullLoaded) {
        entry.fullLoaded = false;
        fighterEvicted = true;
      }
      if (fighterEvicted) {
        entry._gen = (entry._gen || 0) + 1;
        evictedAny = true;
      }
      this._lruFighters = this._lruFighters.filter((x) => x !== id);
    }
    if (evictedAny) this.loaded = false;
  }

  loadImage(src) {
    if (this._inFlight.has(src)) return this._inFlight.get(src);
    const p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const dec = img.decode?.().catch(() => {}) || Promise.resolve();
        dec.then(() => resolve(img));
      };
      img.onerror = () => {
        this._inFlight.delete(src);
        reject(new Error(`Failed to load ${src}`));
      };
      img.src = src.includes('?') ? src : `${src}?v=20261231c`;
    }).finally(() => {
      this._inFlight.delete(src);
    });
    this._inFlight.set(src, p);
    return p;
  }

  // Tier 1: ultra-fast boot assets (title + manifests + portraits + Mat/Britt idle for title screen)
  async loadBoot(onProgress) {
    if (this.booted) {
      onProgress?.(1);
      return;
    }

    let done = 0;
    const estTotal = FIGHTERS.length + 2 + FIGHTERS.length + 2; // manifests + title + portraits + 2 idles
    onProgress?.(0);
    const manifests = await Promise.all(
      FIGHTERS.map(async (f) => {
        const res = await fetch(`${f.manifestSrc}?v=20261231c`, { cache: 'no-store' });
        const manifest = await res.json();
        done++;
        onProgress?.(Math.min(1, done / estTotal));
        return [f.id, manifest];
      })
    );
    for (const [id, manifest] of manifests) {
      if (!this.fighters[id]) {
        this.fighters[id] = { manifest, images: {}, portrait: null, fullLoaded: false, _gen: 0 };
      } else {
        this.fighters[id].manifest = manifest;
      }
    }

    const tasks = [];
    // Title backdrop & logo
    tasks.push(() => this.loadImage('assets/stages/title_bg.jpg').then((img) => (this.titleBg = img)));
    tasks.push(() => this.loadImage('assets/ui/title_logo.webp').then((img) => (this.titleLogo = img)));
    tasks.push(() => this.loadImage('assets/ui/ko_anim.webp').then((img) => (this.koAnim = img)));

    // Fighter portraits (tiny thumbnails for instant roster & HUD)
    for (const f of FIGHTERS) {
      const entry = this.fighters[f.id];
      tasks.push(() => this.loadImage(entry.manifest.portrait).then((img) => (entry.portrait = img)));
    }

    // Mat & Britt idle strips for the live animated Title Screen duel
    for (const id of ['mat', 'britt']) {
      const entry = this.fighters[id];
      const idleMeta = entry?.manifest?.animations?.idle;
      if (idleMeta && !entry.images.idle) {
        tasks.push(() => this.loadImage(idleMeta.src).then((img) => (entry.images.idle = img)));
      }
    }

    const total = Math.max(1, done + tasks.length);
    await Promise.all(
      tasks.map((fn) =>
        fn().then(() => {
          done++;
          onProgress?.(Math.min(1, done / total));
        })
      )
    );

    this.booted = true;
    onProgress?.(1);
  }

  // Tier 2: lazy-load select preview animations for one fighter
  loadFighterPreview(id) {
    const entry = this.fighters[id];
    if (!entry) return Promise.resolve();
    const keys = ['idle', 'selectIdle', 'selectConfirm'].filter(
      (k) => entry.manifest.animations[k] && !entry.images[k]
    );
    if (!keys.length) return Promise.resolve();
    if (this._previewPromises.has(id)) return this._previewPromises.get(id);

    const gen = entry._gen || 0;
    const p = Promise.all(
      keys.map((k) =>
        this.loadImage(entry.manifest.animations[k].src)
          .then((img) => {
            if ((entry._gen || 0) === gen) {
              entry.images[k] = img;
            }
          })
          .catch(() => {})
      )
    ).finally(() => this._previewPromises.delete(id));
    this._previewPromises.set(id, p);
    return p;
  }

  // Tier 3a: load ALL animation strips for one fighter (kept within LRU cache window)
  loadFighter(id, onStep) {
    const entry = this.fighters[id];
    if (!entry) return Promise.resolve();
    this._touchFighter(id);
    if (entry.fullLoaded) return Promise.resolve();
    if (this._fighterPromises.has(id)) return this._fighterPromises.get(id);

    const gen = entry._gen || 0;
    const animEntries = Object.entries(entry.manifest.animations);
    const p = Promise.all(
      animEntries.map(([animKey, meta]) => {
        if (entry.images[animKey]) {
          onStep?.();
          return Promise.resolve();
        }
        return this.loadImage(meta.src).then((img) => {
          if ((entry._gen || 0) === gen) {
            entry.images[animKey] = img;
          }
          onStep?.();
        });
      })
    ).then(() => {
      const cutInSrc = typeof entry.manifest?.cutIn === 'string'
        ? entry.manifest.cutIn
        : entry.manifest?.cutIn?.src;
      if (cutInSrc && !entry.cutIn && (entry._gen || 0) === gen) {
        this.loadImage(cutInSrc)
          .then((img) => {
            if ((entry._gen || 0) === gen) entry.cutIn = img;
          })
          .catch(() => {});
      }
      if ((entry._gen || 0) === gen) {
        entry.fullLoaded = true;
      }
    }).finally(() => this._fighterPromises.delete(id));

    this._fighterPromises.set(id, p);
    return p;
  }

  // Tier 3b: load one stage (+ animated parallax layers and optional destructibles/reactionProps if present)
  loadStage(id, onStep) {
    const st = STAGES.find((s) => s.id === id);
    if (!st) return Promise.resolve();
    const hasOptProps = (st.destructibles?.length || 0) > 0 || (st.reactionProps?.length || 0) > 0;
    const needsLayers = !!(st.layers || hasOptProps);
    if (this.stages[id] && (!needsLayers || this.stageLayers[id]?.ready)) return Promise.resolve();
    if (this._stagePromises.has(id)) return this._stagePromises.get(id);

    const promises = [];
    if (!this.stages[id]) {
      promises.push(
        this.loadImage(st.src).then((img) => {
          this.stages[id] = img;
          onStep?.();
        })
      );
    }
    if (needsLayers) {
      if (!this.stageLayers[id]) {
        this.stageLayers[id] = { bg: [], far: [], mg: [], fg: [], props: {}, destructibles: {}, reactionProps: {}, ready: false };
      }
      const entry = this.stageLayers[id];
      if (!entry.far) entry.far = [];
      if (!entry.props) entry.props = {};
      if (!entry.destructibles) entry.destructibles = {};
      if (!entry.reactionProps) entry.reactionProps = {};
      if (st.layers) {
        for (const key of ['bg', 'far', 'mg', 'fg']) {
          const srcs = st.layers[key] || [];
          srcs.forEach((src, i) => {
            if (entry[key][i]) return;
            promises.push(
              this.loadImage(src).then((img) => {
                entry[key][i] = img;
                onStep?.();
              })
            );
          });
        }
        if (st.layers.props) {
          Object.entries(st.layers.props).forEach(([pkey, src]) => {
            if (entry.props[pkey]) return;
            promises.push(
              this.loadImage(src).then((img) => {
                entry.props[pkey] = img;
                onStep?.();
              })
            );
          });
        }
      }
      if (Array.isArray(st.destructibles) && st.destructibles.length) {
        for (const d of st.destructibles) {
          if (!d?.id) continue;
          if (!entry.destructibles[d.id]) entry.destructibles[d.id] = { intact: null, cracked: null, debris: null };
          const bucket = entry.destructibles[d.id];
          for (const [stateKey, srcKey] of [['intact', 'intactSrc'], ['cracked', 'crackedSrc'], ['debris', 'debrisSrc']]) {
            const src = d[srcKey];
            if (!src || bucket[stateKey]) continue;
            promises.push(
              this.loadImage(src)
                .then((img) => {
                  bucket[stateKey] = img;
                  onStep?.();
                })
                .catch(() => { onStep?.(); })
            );
          }
        }
      }
      if (Array.isArray(st.reactionProps) && st.reactionProps.length) {
        for (const rp of st.reactionProps) {
          if (!rp?.id || !rp.src || entry.reactionProps[rp.id]) continue;
          promises.push(
            this.loadImage(rp.src)
              .then((img) => {
                entry.reactionProps[rp.id] = img;
                onStep?.();
              })
              .catch(() => { onStep?.(); })
          );
        }
      }
    }

    const p = Promise.all(promises)
      .then(() => {
        if (needsLayers && this.stageLayers[id]) this.stageLayers[id].ready = true;
      })
      .finally(() => this._stagePromises.delete(id));

    this._stagePromises.set(id, p);
    return p;
  }

  loadHotWheelsProps(onStep) {
    if (this._hwLoaded) return Promise.resolve();
    return Promise.all(
      HW_SFX_IMAGES.map(([key, src]) => {
        if (this.sfxImages[key]) {
          onStep?.();
          return Promise.resolve();
        }
        return this.loadImage(src).then((img) => {
          this.sfxImages[key] = img;
          onStep?.();
        });
      })
    ).then(() => {
      this._hwLoaded = true;
    });
  }

  loadAndrewProps(onStep) {
    if (this._andrewLoaded) return Promise.resolve();
    return Promise.all(
      ANDREW_SFX_IMAGES.map(([key, src]) => {
        if (this.sfxImages[key]) {
          onStep?.();
          return Promise.resolve();
        }
        return this.loadImage(src).then((img) => {
          this.sfxImages[key] = img;
          onStep?.();
        });
      })
    ).then(() => {
      this._andrewLoaded = true;
    });
  }

  loadPaulProps(onStep) {
    if (this._paulLoaded) return Promise.resolve();
    return Promise.all(
      PAUL_SFX_IMAGES.map(([key, src]) => {
        if (this.sfxImages[key]) {
          onStep?.();
          return Promise.resolve();
        }
        return this.loadImage(src).then((img) => {
          this.sfxImages[key] = img;
          onStep?.();
        });
      })
    ).then(() => {
      this._paulLoaded = true;
    });
  }

  loadMatProps(onStep) {
    if (this._matLoaded) return Promise.resolve();
    return Promise.all(
      MAT_SFX_IMAGES.map(([key, src]) => {
        if (this.sfxImages[key]) {
          onStep?.();
          return Promise.resolve();
        }
        return this.loadImage(src).then((img) => {
          this.sfxImages[key] = img;
          onStep?.();
        });
      })
    ).then(() => {
      this._matLoaded = true;
    });
  }

  loadGlobalVfx(onStep) {
    if (this._globalVfxLoaded) return Promise.resolve();
    return Promise.all(
      GLOBAL_VFX_IMAGES.map(([key, src]) => {
        if (this.sfxImages[key]) {
          onStep?.();
          return Promise.resolve();
        }
        return this.loadImage(src).then((img) => {
          this.sfxImages[key] = img;
          onStep?.();
        });
      })
    ).then(() => {
      this._globalVfxLoaded = true;
    });
  }

  // Register an optional shared VFX asset path without fetching immediately.
  registerOptionalVfx(key, src) {
    if (!key || !src) return;
    this.optionalVfxManifest.set(key, src);
  }

  // Lazy-load an optional shared VFX image ONLY if registered or explicitly given a src.
  // Never guesses paths and never throws/spams 404s when absent.
  loadOptionalVfx(key, src) {
    if (!key) return Promise.resolve(null);
    if (this.sfxImages[key]) return Promise.resolve(this.sfxImages[key]);
    if (src) this.optionalVfxManifest.set(key, src);
    const target = src || this.optionalVfxManifest.get(key);
    if (!target) return Promise.resolve(null);
    return this.loadImage(target)
      .then((img) => {
        this.sfxImages[key] = img;
        return img;
      })
      .catch(() => null);
  }

  loadPack(flag, list, onStep) {
    if (this[flag]) {
      list.forEach(() => onStep?.());
      return Promise.resolve();
    }
    return Promise.all(
      list.map(([key, src]) => {
        if (this.sfxImages[key]) {
          onStep?.();
          return Promise.resolve();
        }
        return this.loadImage(src).then((img) => {
          this.sfxImages[key] = img;
          onStep?.();
        });
      })
    ).then(() => {
      this[flag] = true;
    });
  }

  // Load ONLY what the upcoming match needs (huge speedup over loading entire roster + stages!)
  async loadMatch(p1Id, p2Id, stageId, onProgress) {
    await this.loadBoot();
    const fIds = [...new Set([p1Id, p2Id])];
    this.evictUnusedFighters(fIds);
    const needHW = fIds.includes('robin');
    const needAndrew = fIds.includes('andrew');
    const needPaul = fIds.includes('paul');
    const needMat = fIds.includes('mat');
    const needCath = fIds.includes('catherine');
    const needSeb = fIds.includes('sebastian');
    const needAmelia = fIds.includes('amelia');
    const st = STAGES.find((s) => s.id === stageId);

    let total = 0;
    for (const id of fIds) {
      const e = this.fighters[id];
      if (e && !e.fullLoaded) {
        total += Object.keys(e.manifest.animations).filter((k) => !e.images[k]).length;
      }
    }
    if (st) {
      if (!this.stages[st.id]) total += 1;
      const hasOptProps = (st.destructibles?.length || 0) > 0 || (st.reactionProps?.length || 0) > 0;
      if ((st.layers || hasOptProps) && !this.stageLayers[st.id]?.ready) {
        if (st.layers) {
          total += (st.layers.bg?.length || 0)
            + (st.layers.far?.length || 0)
            + (st.layers.mg?.length || 0)
            + (st.layers.fg?.length || 0)
            + Object.keys(st.layers.props || {}).length;
        }
        for (const d of st.destructibles || []) {
          if (d?.intactSrc) total++;
          if (d?.crackedSrc) total++;
          if (d?.debrisSrc) total++;
        }
        for (const rp of st.reactionProps || []) {
          if (rp?.src) total++;
        }
      }
    }
    if (needHW && !this._hwLoaded) total += HW_SFX_IMAGES.length;
    if (needAndrew && !this._andrewLoaded) total += ANDREW_SFX_IMAGES.length;
    if (needPaul && !this._paulLoaded) total += PAUL_SFX_IMAGES.length;
    if (needMat && !this._matLoaded) total += MAT_SFX_IMAGES.length;
    if (needCath && !this._cathLoaded) total += CATHERINE_SFX_IMAGES.length;
    if (needSeb && !this._sebLoaded) total += SEBASTIAN_SFX_IMAGES.length;
    if (needAmelia && !this._ameliaLoaded) total += AMELIA_SFX_IMAGES.length;
    if (!this._globalVfxLoaded) total += GLOBAL_VFX_IMAGES.length;

    if (total === 0) {
      onProgress?.(1);
      return;
    }

    let done = 0;
    const step = () => {
      done++;
      onProgress?.(Math.min(1, done / total));
    };

    const jobs = fIds.map((id) => this.loadFighter(id, step));
    jobs.push(this.loadStage(stageId, step));
    if (needHW) jobs.push(this.loadHotWheelsProps(step));
    if (needAndrew) jobs.push(this.loadAndrewProps(step));
    if (needPaul) jobs.push(this.loadPaulProps(step));
    if (needMat) jobs.push(this.loadMatProps(step));
    if (needCath) jobs.push(this.loadPack('_cathLoaded', CATHERINE_SFX_IMAGES, step));
    if (needSeb) jobs.push(this.loadPack('_sebLoaded', SEBASTIAN_SFX_IMAGES, step));
    if (needAmelia) jobs.push(this.loadPack('_ameliaLoaded', AMELIA_SFX_IMAGES, step));
    if (!this._globalVfxLoaded) jobs.push(this.loadGlobalVfx(step));
    await Promise.all(jobs);
    onProgress?.(1);
  }

  // Full preload kept for test harnesses or offline caching
  async loadAll(onProgress) {
    if (this.loaded) {
      onProgress?.(1);
      return;
    }
    await this.loadBoot();
    const jobs = [
      ...FIGHTERS.map((f) => this.loadFighter(f.id)),
      ...STAGES.map((st) => this.loadStage(st.id)),
      this.loadHotWheelsProps(),
      this.loadAndrewProps(),
      this.loadPaulProps(),
      this.loadMatProps(),
      this.loadPack('_cathLoaded', CATHERINE_SFX_IMAGES),
      this.loadPack('_sebLoaded', SEBASTIAN_SFX_IMAGES),
      this.loadPack('_ameliaLoaded', AMELIA_SFX_IMAGES),
      this.loadGlobalVfx(),
    ];
    await Promise.all(jobs);
    this.loaded = true;
    onProgress?.(1);
  }

  getFighterAssets(id) {
    return this.fighters[id];
  }

  // Optional lazy-loaded visual-novel portrait bust (`manifest.vnPortraits[expr]`).
  // Strictly returns null and NEVER fetches if absent from manifest.json!
  getFighterVnPortrait(id, expr = 'neutral') {
    const entry = this.fighters[id];
    if (!entry) return null;
    const src = entry.manifest?.vnPortraits?.[expr];
    if (!src) return null;
    if (!entry.vnPortraits) entry.vnPortraits = {};
    if (entry.vnPortraits[expr]) return entry.vnPortraits[expr];
    if (!this._inFlight.has(src)) {
      const gen = entry._gen || 0;
      this.loadImage(src)
        .then((img) => {
          if ((entry._gen || 0) === gen) {
            if (!entry.vnPortraits) entry.vnPortraits = {};
            entry.vnPortraits[expr] = img;
          }
        })
        .catch(() => {});
    }
    return null;
  }

  // Optional lazy-loaded heavy-hit / super cut-in portrait (`manifest.cutIn`).
  // Strictly returns null and NEVER fetches if absent from manifest.json!
  getFighterCutIn(id) {
    const entry = this.fighters[id];
    if (!entry) return null;
    const src = typeof entry.manifest?.cutIn === 'string'
      ? entry.manifest.cutIn
      : entry.manifest?.cutIn?.src;
    if (!src) return null;
    if (entry.cutIn) return entry.cutIn;
    if (!this._inFlight.has(src)) {
      const gen = entry._gen || 0;
      this.loadImage(src)
        .then((img) => {
          if ((entry._gen || 0) === gen) entry.cutIn = img;
        })
        .catch(() => {});
    }
    return null;
  }

  getStageImage(id) {
    return this.stages[id] || this.stages[STAGES[0].id];
  }

  getStageLayers(id) {
    return this.stageLayers[id] || null;
  }

  getSfxImage(key) {
    if (this.sfxImages[key]) return this.sfxImages[key];
    // Manifest-aware lazy fetch ONLY for explicitly registered optional VFX keys
    if (OPTIONAL_VFX_KEYS.has(key) && this.optionalVfxManifest.has(key)) {
      const src = this.optionalVfxManifest.get(key);
      if (src && !this._inFlight.has(src)) {
        this.loadOptionalVfx(key, src);
      }
    }
    return null;
  }
}

export const assets = new AssetManager();
