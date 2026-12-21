// Asset loader & cache for fighter sprite strips, portraits, manifests, and stages

import { FIGHTERS, STAGES } from './data.js';

class AssetManager {
  constructor() {
    this.fighters = {}; // id -> { manifest, images: { animKey: HTMLImageElement }, portrait }
    this.stages = {};   // id -> HTMLImageElement
    this.stageLayers = {}; // id -> { bg: HTMLImageElement[], mg: HTMLImageElement[], fg: HTMLImageElement[] }
    this.sfxImages = {}; // key -> HTMLImageElement
    this.titleBg = null;
    this.loaded = false;
  }

  loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load ${src}`));
      img.src = src;
    });
  }

  async loadAll(onProgress) {
    if (this.loaded) {
      onProgress?.(1);
      return;
    }

    // Fetch fighter manifests first
    const manifests = {};
    const sfxList = [
      ['hwTwinMill', 'assets/sfx/hw_twin_mill.png'],
      ['hwBoneShaker', 'assets/sfx/hw_bone_shaker.png'],
      ['hwMonster', 'assets/sfx/hw_monster_firetruck.png'],
    ];
    let total = STAGES.length + 1 + FIGHTERS.length + sfxList.length; // stages + title + portraits + sfx
    for (const st of STAGES) {
      if (st.layers) {
        total += (st.layers.bg?.length || 0) + (st.layers.mg?.length || 0) + (st.layers.fg?.length || 0);
      }
    }
    for (const f of FIGHTERS) {
      const res = await fetch(f.manifestSrc);
      const manifest = await res.json();
      manifests[f.id] = manifest;
      total += Object.keys(manifest.animations).length;
    }

    let done = 0;
    const tick = () => {
      done++;
      onProgress?.(Math.min(1, done / total));
    };

    const promises = [];

    // Title backdrop
    promises.push(
      this.loadImage('assets/stages/title_bg.jpg').then((img) => {
        this.titleBg = img;
        tick();
      })
    );

    // Hot Wheels & super prop sprites
    for (const [key, src] of sfxList) {
      promises.push(
        this.loadImage(src).then((img) => {
          this.sfxImages[key] = img;
          tick();
        })
      );
    }

    // Stages (plus animated parallax layer frames when present)
    for (const st of STAGES) {
      promises.push(
        this.loadImage(st.src).then((img) => {
          this.stages[st.id] = img;
          tick();
        })
      );
      if (st.layers) {
        const entry = { bg: [], mg: [], fg: [] };
        this.stageLayers[st.id] = entry;
        for (const key of ['bg', 'mg', 'fg']) {
          const srcs = st.layers[key] || [];
          srcs.forEach((src, i) => {
            promises.push(
              this.loadImage(src).then((img) => {
                entry[key][i] = img;
                tick();
              })
            );
          });
        }
      }
    }

    // Fighter sheets & portraits
    for (const f of FIGHTERS) {
      const manifest = manifests[f.id];
      const entry = { manifest, images: {}, portrait: null };
      this.fighters[f.id] = entry;

      promises.push(
        this.loadImage(manifest.portrait).then((img) => {
          entry.portrait = img;
          tick();
        })
      );

      for (const [animKey, meta] of Object.entries(manifest.animations)) {
        promises.push(
          this.loadImage(meta.src).then((img) => {
            entry.images[animKey] = img;
            tick();
          })
        );
      }
    }

    await Promise.all(promises);
    this.loaded = true;
    onProgress?.(1);
  }

  getFighterAssets(id) {
    return this.fighters[id];
  }

  getStageImage(id) {
    return this.stages[id] || this.stages[STAGES[0].id];
  }

  getStageLayers(id) {
    return this.stageLayers[id] || null;
  }

  getSfxImage(key) {
    return this.sfxImages[key] || null;
  }
}

export const assets = new AssetManager();
