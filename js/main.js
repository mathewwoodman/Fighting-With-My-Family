// Main application controller: wires loading, title, menu, character select, VS splash, fixed-timestep loop, HUD, and victory flow

import { GAME_CONFIG, FIGHTERS, STAGES } from './data.js?v=20270101b';
import { assets } from './sprites.js?v=20270101b';
import { sound } from './audio.js?v=20270101b';
import { InputManager } from './input.js?v=20270101b';
import { FightingEngine } from './engine.js?v=20270101b';
import { BUILD_SHA, RELEASE_REPO, APK_URL } from './build-info.js?v=20270101b';

const $ = (id) => document.getElementById(id);

const screens = {
  loading: $('screen-loading'),
  title: $('screen-title'),
  menu: $('screen-menu'),
  select: $('screen-select'),
  vs: $('screen-vs'),
  victory: $('screen-victory'),
};

const detectCoarsePointer = () => {
  try {
    const saved = localStorage.getItem('fwmf_touch_pad');
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Ignore storage errors in restricted WebViews
  }
  return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
};

const state = {
  screen: 'loading',
  mode: 'arcade',
  menuIdx: 0,
  p1Idx: 0,
  p2Idx: 1,
  p1Locked: false,
  p2Locked: false,
  stageIdx: 0,
  arcadeStep: 0,
  arcadeQueue: [],
  difficulty: 'normal',
  roundTime: 99,
  maxWins: 2,
  superMode: 'normal',
  vicIdx: 0,
  pauseIdx: 0,
  lastWinner: null,
  attractTimer: null,
  previewTick: 0,
  touchEnabled: detectCoarsePointer(),
};

const input = new InputManager();
const canvas = $('game-canvas');
const engine = new FightingEngine(canvas, input, {
  onMatchEnd: handleMatchEnd,
  onRumble: (slot, weak, strong, ms) => input.rumble(slot, weak, strong, ms),
});
input.onPadChange = (count, id) => {
  if (count > 0) console.log(`[Gamepad] ${count} connected (${id})`);
};

let clearVirtualInputs = () => {};
let syncTouchVisibility = () => {};

function showScreen(name) {
  state.screen = name;
  Object.entries(screens).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
  });
  const inFight = name === 'fight';
  $('viewport').classList.toggle('in-fight', inFight);
  $('fight-hud').classList.toggle('hidden', !inFight);
  $('training-panel').classList.toggle('hidden', !(inFight && state.mode === 'training'));
  if (!inFight || state.mode === 'demo') clearVirtualInputs();
  syncTouchVisibility();
}

function clearAttract() {
  if (state.attractTimer) {
    clearTimeout(state.attractTimer);
    state.attractTimer = null;
  }
}

function scheduleAttract() {
  clearAttract();
  state.attractTimer = setTimeout(() => {
    if (state.screen === 'title') {
      const i1 = Math.floor(Math.random() * FIGHTERS.length);
      let i2 = Math.floor(Math.random() * (FIGHTERS.length - 1));
      if (i2 >= i1) i2++;
      launchMatch('demo', FIGHTERS[i1].id, FIGHTERS[i2].id, STAGES[Math.floor(Math.random() * STAGES.length)].id);
    }
  }, 16000);
}

// ==================== PREVIEW CANVASES ====================
function drawPreviewSprite(ctx, fighterId, animKey, tick, fpsOverride = null) {
  const fAssets = assets.getFighterAssets(fighterId);
  if (!fAssets) return;
  const key = fAssets.images[animKey] ? animKey : 'idle';
  const img = fAssets.images[key];
  const meta = fAssets.manifest.animations[key];
  if (!img || !meta) return;
  const fps = fpsOverride || meta.fps || 8;
  const fi = meta.loop
    ? Math.floor(tick * fps) % meta.frames
    : Math.min(meta.frames - 1, Math.floor(tick * fps));
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false;
  const cw = meta.cellWidth || fAssets.manifest.cellWidth;
  const ch = meta.cellHeight || fAssets.manifest.cellHeight;
  const cols = meta.cols || meta.frames || 1;
  const safeFi = Math.min(Math.max(0, meta.frames - 1), Math.max(0, fi));
  const sx = (safeFi % cols) * cw;
  const sy = Math.floor(safeFi / cols) * ch;
  ctx.drawImage(
    img,
    sx,
    sy,
    cw,
    ch,
    0,
    0,
    ctx.canvas.width,
    ctx.canvas.height
  );
}

// ==================== TITLE & MENU ====================
function enterTitle() {
  engine.stopMatch();
  $('modal-pause').classList.add('hidden');
  showScreen('title');
  sound.startBgm('menu');
  scheduleAttract();
}

function enterMenu() {
  clearAttract();
  sound.unlock();
  sound.play('uiSelect');
  engine.stopMatch();
  $('modal-pause').classList.add('hidden');
  showScreen('menu');
  sound.startBgm('menu');
  updateMenuHighlight();
}

const menuBtns = Array.from(document.querySelectorAll('.menu-btn'));
function updateMenuHighlight() {
  menuBtns.forEach((b, i) => b.classList.toggle('active', i === state.menuIdx));
}

menuBtns.forEach((btn, i) => {
  btn.addEventListener('mouseenter', () => {
    state.menuIdx = i;
    updateMenuHighlight();
    sound.play('uiMove');
  });
  btn.addEventListener('click', () => {
    sound.unlock();
    if (btn.id === 'btn-menu-controls') {
      openControlsModal(false);
      return;
    }
    if (btn.id === 'btn-menu-update') {
      checkForAppUpdate();
      return;
    }
    const mode = btn.dataset.mode;
    sound.play('uiSelect');
    enterSelect(mode);
  });
});

let _updateBusy = false;
async function checkForAppUpdate() {
  if (_updateBusy) return;
  _updateBusy = true;
  const desc = $('update-desc');
  const setDesc = (msg) => { if (desc) desc.textContent = msg; };
  try {
    setDesc(`Checking GitHub (installed: ${BUILD_SHA})…`);
    const res = await fetch(`https://api.github.com/repos/${RELEASE_REPO}/releases/tags/latest`, {
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rel = await res.json();
    const match = (rel.name || '').match(/\(([0-9a-f]{6,40})\)/i);
    const remoteSha = match ? match[1].toLowerCase() : '';
    const apkAsset = (rel.assets || []).find((a) => a.name?.endsWith('.apk'));
    const downloadUrl = apkAsset?.browser_download_url || APK_URL;

    if (remoteSha && BUILD_SHA !== 'dev' && remoteSha === BUILD_SHA.toLowerCase()) {
      sound.play('uiSelect');
      setDesc(`Up to date (${BUILD_SHA})`);
      return;
    }

    const label = remoteSha || 'latest';
    const updater = window.Capacitor?.Plugins?.AppUpdater;
    if (updater && typeof updater.downloadAndInstall === 'function') {
      setDesc(`Downloading update (${label})… 0%`);
      let listener = null;
      try {
        if (typeof updater.addListener === 'function') {
          listener = await updater.addListener('progress', (ev) => {
            if (typeof ev?.percent === 'number') {
              setDesc(`Downloading update (${label})… ${ev.percent}%`);
            }
          });
        }
        const out = await updater.downloadAndInstall({ url: downloadUrl });
        if (out?.status === 'permission_required') {
          setDesc('Enable "Install unknown apps", then tap again');
        } else {
          setDesc(`Installer opened for ${label} — tap Update`);
        }
      } finally {
        listener?.remove?.();
      }
    } else {
      setDesc(`Update ${label} ready — opening APK download`);
      window.open(downloadUrl, '_blank', 'noopener');
    }
  } catch (err) {
    setDesc(`Offline or unreachable (${BUILD_SHA})`);
  } finally {
    _updateBusy = false;
  }
}

// ==================== CHARACTER SELECT ====================
let p1ConfirmTick = 0;
let p2ConfirmTick = 0;

function enterSelect(mode) {
  state.mode = mode;
  sound.startBgm('menu');
  const bothPick = mode === 'versus' || mode === 'demo' || mode === 'quick';
  state.p1Locked = false;
  state.p2Locked = !bothPick;
  state.p1Idx = 0;
  state.p2Idx = mode === 'demo' ? Math.min(2, FIGHTERS.length - 1) : 1;
  state.stageIdx = 0;
  p1ConfirmTick = 0;
  p2ConfirmTick = 0;

  const modeLabels = {
    quick: 'QUICK MATCH',
    arcade: 'ARCADE LADDER',
    versus: '2P VERSUS',
    training: 'TRAINING MODE',
    demo: 'CPU DEMO BATTLE',
  };
  $('select-mode-pill').textContent = modeLabels[mode] || 'VERSUS';
  $('badge-p1').textContent = mode === 'demo' ? 'CPU 1' : 'P1';
  $('badge-p2').textContent = mode === 'versus' ? 'P2' : mode === 'training' ? 'DUMMY' : mode === 'demo' ? 'CPU 2' : mode === 'arcade' ? 'LADDER' : 'CPU';
  $('opt-diff-wrap').style.display = (mode === 'arcade' || mode === 'quick') ? 'flex' : 'none';
  $('opt-time-wrap').style.display = mode === 'training' ? 'none' : 'flex';
  const rWrap = $('opt-rounds-wrap');
  if (rWrap) rWrap.style.display = mode === 'training' ? 'none' : 'flex';
  const sWrap = $('opt-supers-wrap');
  if (sWrap) sWrap.style.display = mode === 'training' ? 'none' : 'flex';
  const stagePicker = $('stage-picker');
  if (stagePicker) stagePicker.style.display = mode === 'arcade' ? 'none' : 'block';
  $('select-hint').textContent =
    mode === 'arcade'
      ? 'Arrows / D-pad (Up/Down/Left/Right) to pick your fighter, then start the ladder!'
      : mode === 'versus'
      ? 'P1: WASD + Enter • P2: Arrows + J • Arrows/L-R after lock pick Stage!'
      : mode === 'quick'
      ? 'Pick P1, then CPU opponent, then Stage & rules!'
      : mode === 'demo'
      ? 'Pick CPU 1 and CPU 2 from all 10 family fighters, choose a stage & watch!'
      : 'Use Up/Down/Left/Right or click portrait to lock in!';

  buildRosterAndStages();
  renderSelectUI();
  showScreen('select');
}

function buildRosterAndStages() {
  const grid = $('roster-grid');
  grid.innerHTML = '';
  FIGHTERS.forEach((f, idx) => {
    const card = document.createElement('button');
    card.className = 'roster-card';
    card.dataset.idx = idx;
    card.innerHTML = `
      <img src="${f.portraitSrc}" alt="${f.name}" />
      <span class="rc-label">${f.name}</span>
    `;
    card.addEventListener('click', () => {
      sound.unlock();
      const bothPick = state.mode === 'versus' || state.mode === 'demo' || state.mode === 'quick';
      if (!state.p1Locked) {
        state.p1Idx = idx;
        lockP1();
      } else if (bothPick && !state.p2Locked) {
        state.p2Idx = idx;
        lockP2();
      } else if (state.mode !== 'arcade') {
        // Allow quick re-pick for opponent in free-pick modes
        state.p2Idx = idx;
        p2ConfirmTick = state.previewTick;
        sound.play('uiMove');
      }
      renderSelectUI();
    });
    grid.appendChild(card);
  });

  // Show "Coming Soon" slot only when roster has fewer than 3 fighters
  if (FIGHTERS.length < 3) {
    const soon = document.createElement('div');
    soon.className = 'roster-card locked-slot';
    soon.innerHTML = `<div class="locked-plus">+</div><div class="locked-txt">MORE FAMILY<br/>SOON</div>`;
    grid.appendChild(soon);
  }

  const stageCards = $('stage-cards');
  stageCards.innerHTML = '';
  STAGES.forEach((st, idx) => {
    const el = document.createElement('button');
    el.className = 'stage-card';
    el.innerHTML = `<img src="${st.thumb || st.src}" alt="${st.name}" /><span>${st.name}</span>`;
    el.addEventListener('click', () => {
      sound.unlock();
      sound.play('uiMove');
      state.stageIdx = idx;
      renderSelectUI();
    });
    stageCards.appendChild(el);
  });
}

function lockP1() {
  state.p1Locked = true;
  p1ConfirmTick = state.previewTick;
  sound.play(FIGHTERS[state.p1Idx]?.id === 'dale' ? 'pintCheer' : FIGHTERS[state.p1Idx]?.id === 'janice' ? 'wineClink' : 'uiSelect');
  if (state.mode === 'arcade') {
    state.p2Idx = state.p1Idx === 0 ? 1 : 0;
    state.p2Locked = true;
    p2ConfirmTick = state.previewTick;
  } else if (state.mode === 'training') {
    state.p2Idx = state.p1Idx === 0 ? 1 : 0;
    state.p2Locked = true;
  }
}

function lockP2() {
  state.p2Locked = true;
  p2ConfirmTick = state.previewTick;
  sound.play(FIGHTERS[state.p2Idx]?.id === 'dale' ? 'pintCheer' : FIGHTERS[state.p2Idx]?.id === 'janice' ? 'wineClink' : 'uiSelect');
}

function renderStats(el, fighter) {
  const rows = [
    ['PWR', fighter.stats.power],
    ['SPD', fighter.stats.speed],
    ['RNG', fighter.stats.range],
    ['DEF', fighter.stats.defense],
  ];
  el.innerHTML = rows
    .map(
      ([lbl, val]) => `
      <div class="stat-row">
        <span>${lbl}</span>
        <div class="stat-bar"><div class="stat-fill" style="width:${val * 10}%"></div></div>
      </div>`
    )
    .join('');
}

function renderSelectUI() {
  const p1 = FIGHTERS[state.p1Idx];
  const p2 = FIGHTERS[state.p2Idx];
  // Lazy-load select preview animations on demand for hovered/selected fighters!
  assets.loadFighterPreview(p1.id);
  assets.loadFighterPreview(p2.id);

  $('name-p1').textContent = p1.name;
  $('epithet-p1').textContent = p1.archetype ? `${p1.archetype} • ${p1.epithet}` : p1.epithet;
  $('epithet-p1').style.color = p1.archetypeColor || '';
  renderStats($('stats-p1'), p1);
  $('status-p1').textContent = state.p1Locked ? 'READY!' : 'SELECTING…';
  $('preview-p1').classList.toggle('locked', state.p1Locked);

  $('name-p2').textContent = p2.name;
  $('epithet-p2').textContent = p2.archetype ? `${p2.archetype} • ${p2.epithet}` : p2.epithet;
  $('epithet-p2').style.color = p2.archetypeColor || '';
  renderStats($('stats-p2'), p2);
  const bothPick = state.mode === 'versus' || state.mode === 'demo' || state.mode === 'quick';
  $('status-p2').textContent = state.p2Locked ? 'READY!' : bothPick ? 'SELECTING…' : 'CPU';
  $('preview-p2').classList.toggle('locked', state.p2Locked);

  document.querySelectorAll('.roster-card:not(.locked-slot)').forEach((card, i) => {
    card.classList.remove('p1-sel', 'p2-sel', 'both-sel');
    card.querySelectorAll('.rc-tag').forEach((t) => t.remove());
    const isP1 = i === state.p1Idx;
    const isP2 = i === state.p2Idx;
    if (isP1 && isP2) card.classList.add('both-sel');
    else if (isP1) card.classList.add('p1-sel');
    else if (isP2) card.classList.add('p2-sel');

    if (isP1) {
      const t = document.createElement('span');
      t.className = 'rc-tag p1';
      t.textContent = state.mode === 'demo' ? 'CPU1' : 'P1';
      card.appendChild(t);
    }
    if (isP2) {
      const t = document.createElement('span');
      t.className = 'rc-tag p2';
      t.textContent = state.mode === 'versus' ? 'P2' : state.mode === 'demo' ? 'CPU2' : 'CPU';
      card.appendChild(t);
    }
  });

  document.querySelectorAll('.stage-card').forEach((c, i) => c.classList.toggle('active', i === state.stageIdx));

  const ready = state.p1Locked && state.p2Locked;
  const goBtn = $('btn-fight-go');
  goBtn.disabled = !ready;
  goBtn.textContent = ready
    ? (state.mode === 'demo' ? 'WATCH!' : 'FIGHT!')
    : state.p1Locked
    ? (state.mode === 'demo' ? 'LOCK IN CPU 2' : 'LOCK IN P2')
    : 'LOCK IN FIGHTERS';
}

$('btn-select-back').addEventListener('click', () => {
  sound.play('uiBack');
  enterMenu();
});
$('sel-difficulty').addEventListener('change', (e) => (state.difficulty = e.target.value));
$('sel-timer').addEventListener('change', (e) => (state.roundTime = parseInt(e.target.value, 10) || 99));
$('sel-rounds')?.addEventListener('change', (e) => (state.maxWins = parseInt(e.target.value, 10) || 2));
$('sel-supers')?.addEventListener('change', (e) => (state.superMode = e.target.value || 'normal'));
$('btn-fight-go').addEventListener('click', () => {
  if (!(state.p1Locked && state.p2Locked)) return;
  sound.unlock();
  sound.play('uiSelect');
  if (state.mode === 'arcade') {
    state.arcadeStep = 0;
    const self = FIGHTERS[state.p1Idx].id;
    const others = FIGHTERS.filter((f) => f.id !== self).map((f) => f.id);
    const ladderOpps = [...others, self];
    state.arcadeQueue = ladderOpps.map((oppId, idx) => ({
      p2Id: oppId,
      stageId: STAGES[idx % STAGES.length].id,
      diff: idx === ladderOpps.length - 1 ? 'hard' : (idx === 1 && state.difficulty === 'easy' ? 'normal' : state.difficulty),
    }));
    const match = state.arcadeQueue[0];
    launchMatch('arcade', self, match.p2Id, match.stageId, match.diff);
  } else {
    launchMatch(state.mode, FIGHTERS[state.p1Idx].id, FIGHTERS[state.p2Idx].id, STAGES[state.stageIdx].id, state.difficulty);
  }
});

// ==================== MATCH LAUNCH & VS SPLASH ====================
let _launchSeq = 0;
function launchMatch(mode, p1Id, p2Id, stageId, difficulty = state.difficulty) {
  clearAttract();
  const mySeq = ++_launchSeq;
  state.mode = mode;
  const p1Def = FIGHTERS.find((f) => f.id === p1Id) || FIGHTERS[0];
  const p2Def = FIGHTERS.find((f) => f.id === p2Id) || FIGHTERS[1];
  const stDef = STAGES.find((s) => s.id === stageId) || STAGES[0];

  const beginFight = () => {
    if (mySeq !== _launchSeq) return;
    engine.startMatch({
      mode,
      p1Id,
      p2Id,
      stageId,
      difficulty,
      roundTime: state.roundTime,
      maxWins: mode === 'arcade' ? 2 : state.maxWins,
      superMode: mode === 'training' ? 'normal' : state.superMode,
    });
    // Populate HUD portraits & names
    $('hud-p1-portrait').src = p1Def.portraitSrc;
    $('hud-p2-portrait').src = p2Def.portraitSrc;
    $('hud-p1-name').textContent = p1Def.name + (mode === 'demo' ? ' (CPU)' : '');
    $('hud-p2-name').textContent = p2Def.name + (mode === 'demo' ? ' (CPU)' : '');
    showScreen('fight');
  };

  // Lazy-load ONLY the 2 fighters + 1 stage needed for this match!
  const loadPromise = assets.loadMatch(p1Id, p2Id, stageId, (p) => {
    if (state.screen === 'loading') {
      const pct = Math.round(p * 100);
      $('loading-fill').style.width = `${pct}%`;
      $('loading-pct').textContent = `${pct}%`;
    }
  });

  if (mode === 'demo' || mode === 'training') {
    showScreen('loading');
    $('loading-fill').style.width = '0%';
    $('loading-pct').textContent = '0%';
    loadPromise.then(() => {
      $('loading-fill').style.width = '100%';
      $('loading-pct').textContent = '100%';
      if (mySeq === _launchSeq && state.screen === 'loading') beginFight();
    }).catch((err) => {
      console.error(err);
      $('loading-pct').textContent = `Load error: ${err.message}`;
    });
    return;
  }

  // Classic Street Fighter VS Splash Screen loads match assets in parallel during the 1.9s splash!
  $('vs-p1-img').src = p1Def.portraitSrc;
  $('vs-p2-img').src = p2Def.portraitSrc;
  $('vs-p1-name').textContent = p1Def.name;
  $('vs-p2-name').textContent = p2Def.name;
  $('vs-stage-name').textContent = stDef.name;
  showScreen('vs');
  sound.play('fightCall');
  const minDelay = new Promise((r) => setTimeout(r, 1750));
  Promise.all([loadPromise, minDelay]).then(() => {
    if (mySeq === _launchSeq && state.screen === 'vs') beginFight();
  }).catch((err) => {
    console.error(err);
  });
}

// ==================== VICTORY SCREEN ====================
function handleMatchEnd({ winner, loser, mode, stage }) {
  clearVirtualInputs();
  if (mode === 'demo') {
    setTimeout(() => {
      if (state.screen === 'fight' && state.mode === 'demo') {
        enterTitle();
      }
    }, 2400);
    return;
  }

  state.lastWinner = winner;
  state.vicIdx = 0;
  [$('btn-vic-primary'), $('btn-vic-select'), $('btn-vic-menu')].forEach((b, i) => b?.classList.toggle('ctrl-active', i === 0));
  const quote = winner.def.victoryQuotes[Math.floor(Math.random() * winner.def.victoryQuotes.length)];
  $('vic-portrait').src = winner.def.portraitSrc;
  $('vic-name').textContent = `${winner.def.name} WINS!`;
  $('vic-quote').textContent = quote;
  $('vic-score').textContent = `${engine.p1.wins} – ${engine.p2.wins} • ${stage.name}`;

  const primaryBtn = $('btn-vic-primary');
  if (mode === 'arcade' && winner.slot === 1 && state.arcadeStep < state.arcadeQueue.length - 1) {
    $('vic-kicker').textContent = `STAGE ${state.arcadeStep + 1} CLEARED!`;
    primaryBtn.textContent = 'NEXT CHALLENGER';
  } else if (mode === 'arcade' && winner.slot === 1) {
    $('vic-kicker').textContent = 'FAMILY CHAMPION!';
    primaryBtn.textContent = 'PLAY AGAIN';
  } else {
    $('vic-kicker').textContent = mode === 'versus' ? `PLAYER ${winner.slot} VICTORY` : 'DEFEAT';
    primaryBtn.textContent = 'REMATCH';
  }

  setTimeout(() => {
    if (state.screen === 'fight') showScreen('victory');
  }, 650);
}

$('btn-vic-primary').addEventListener('click', () => {
  sound.play('uiSelect');
  if (state.mode === 'arcade' && state.lastWinner?.slot === 1 && state.arcadeStep < state.arcadeQueue.length - 1) {
    state.arcadeStep++;
    const next = state.arcadeQueue[state.arcadeStep];
    launchMatch('arcade', FIGHTERS[state.p1Idx].id, next.p2Id, next.stageId, next.diff);
  } else if (state.mode === 'arcade') {
    state.arcadeStep = 0;
    const first = state.arcadeQueue[0];
    launchMatch('arcade', FIGHTERS[state.p1Idx].id, first.p2Id, first.stageId, first.diff);
  } else {
    launchMatch(state.mode, engine.p1.def.id, engine.p2.def.id, engine.stage.id, state.difficulty);
  }
});
$('btn-vic-select').addEventListener('click', () => {
  sound.play('uiBack');
  enterSelect(state.mode);
});
$('btn-vic-menu').addEventListener('click', enterMenu);

// ==================== HUD SYNC ====================
function syncHUD() {
  if (!engine.p1 || !engine.p2 || state.screen !== 'fight') return;

  for (const [f, key] of [[engine.p1, 'p1'], [engine.p2, 'p2']]) {
    const pct = Math.max(0, (f.hp / f.def.maxHp) * 100);
    const drainPct = Math.max(pct, (f.displayHp / f.def.maxHp) * 100);
    const hpEl = $(`hud-${key}-hp`);
    hpEl.style.width = `${pct}%`;
    hpEl.classList.toggle('danger', pct < 25);
    $(`hud-${key}-drain`).style.width = `${drainPct}%`;
    const guardPct = Math.max(0, (f.guard / GAME_CONFIG.maxGuard) * 100);
    const guardEl = $(`hud-${key}-guard`);
    const guardFrame = guardEl.parentElement;
    guardEl.style.width = `${guardPct}%`;
    guardEl.classList.toggle('warn', guardPct < 60 && guardPct >= 35);
    guardEl.classList.toggle('danger', guardPct < 35);
    guardFrame.classList.toggle('warn', guardPct < 60 && guardPct >= 35);
    guardFrame.classList.toggle('danger', guardPct < 35);

    const superPct = Math.min(100, (f.meter / GAME_CONFIG.maxSuper) * 100);
    const supEl = $(`hud-${key}-super`);
    supEl.style.width = `${superPct}%`;
    const isReady = f.meter >= GAME_CONFIG.maxSuper;
    const exStocks = Math.floor(f.meter / GAME_CONFIG.exCost);
    supEl.classList.toggle('ready', isReady);
    supEl.classList.toggle('ex-ready', !isReady && exStocks >= 1);
    const lblEl = $(`super-${key}-label`);
    lblEl.textContent = isReady
      ? 'SUPER READY!'
      : exStocks >= 2
        ? `EX ×2 • ${Math.floor(superPct)}%`
        : exStocks === 1
          ? `EX READY • ${Math.floor(superPct)}%`
          : `SUPER ${Math.floor(superPct)}%`;
    lblEl.classList.toggle('ready', isReady);
    lblEl.classList.toggle('ex-ready', !isReady && exStocks >= 1);

    const orbs = $(`hud-${key}-wins`).querySelectorAll('.win-orb');
    orbs.forEach((o, i) => o.classList.toggle('lit', i < f.wins));

    const cb = $(`combo-${key}`);
    if (f.comboCount >= 2) {
      cb.classList.remove('hidden');
      cb.querySelector('.combo-num').textContent = f.comboCount;
      cb.querySelector('.combo-dmg').textContent = `${f.comboDamage} DMG`;
    } else {
      cb.classList.add('hidden');
    }
  }

  $('hud-timer').textContent = state.mode === 'training' ? '∞' : String(engine.timeLeft).padStart(2, '0');
  $('hud-round-label').textContent = state.mode === 'training' ? 'TRAIN' : `RD ${engine.roundNumber}`;

  const ann = $('announcer');
  if (engine.bannerText) {
    const isKo = engine.bannerText === 'K.O.!';
    if (isKo && assets.koAnim) {
      ann.classList.add('hidden');
      ann.classList.remove('is-ko');
    } else {
      ann.classList.remove('hidden');
      const isVic = engine.phase === 'roundOver' || engine.phase === 'matchOver' || engine.bannerText.includes('WINS') || engine.bannerText.includes('PERFECT');
      ann.classList.toggle('is-victory', isVic);
      ann.classList.toggle('is-ko', isKo);
      const main = $('announcer-main');
      if (main.textContent !== engine.bannerText) {
        main.textContent = engine.bannerText;
        main.dataset.text = engine.bannerText;
        main.style.color = engine.bannerColor;
        main.style.animation = 'none';
        void main.offsetWidth;
        main.style.animation = '';
      }
      const sub = $('announcer-sub');
      sub.textContent = engine.bannerSub;
      sub.classList.toggle('hidden', !engine.bannerSub);
    }
  } else {
    ann.classList.add('hidden');
  }

  // Training live frame data
  if (state.mode === 'training') {
    const md = engine.training.lastMoveData;
    if (md) {
      const advStr = md.advantage >= 0 ? `+${md.advantage}` : `${md.advantage}`;
      $('tr-data').innerHTML =
        `${md.name} (${md.blocked ? 'BLOCK' : 'HIT'})<br/>` +
        `S:${md.startup} A:${md.active} R:${md.recovery} • ADV: ${advStr}F<br/>` +
        `LAST: ${engine.training.lastHitDmg} DMG • MAX COMBO: ${engine.training.maxCombo}`;
    }
  }
}

// ==================== CONTROLS / PAUSE MODAL ====================
function openControlsModal(isPause = true) {
  if (isPause && state.screen === 'fight') {
    engine.paused = true;
    input.captureGameKeys = false;
    clearVirtualInputs();
  }
  $('modal-title').textContent = isPause ? 'PAUSED • CONTROLS & MOVES' : 'CONTROLS & SPECIAL MOVES';
  $('pause-footer').style.display = isPause ? 'flex' : 'none';
  const strip = $('modal-moves');
  strip.innerHTML = FIGHTERS.map(
    (f) => `
    <div class="move-card">
      <h5>${f.name} — ${f.epithet}</h5>
      ${f.moveList.slice(0, 4).map((m) => `<div class="mv-line"><span>${m.name}</span><span class="mv-in">${m.input}</span></div>`).join('')}
    </div>`
  ).join('');
  $('modal-pause').classList.remove('hidden');
  syncTouchVisibility();
}

function closeControlsModal() {
  $('modal-pause').classList.add('hidden');
  if (state.screen === 'fight' && engine.paused) {
    engine.paused = false;
    input.captureGameKeys = state.mode !== 'demo';
  }
  syncTouchVisibility();
}

$('btn-pause').addEventListener('click', () => openControlsModal(true));
$('btn-modal-close').addEventListener('click', closeControlsModal);
$('btn-resume').addEventListener('click', closeControlsModal);
$('btn-pause-select').addEventListener('click', () => {
  closeControlsModal();
  engine.stopMatch();
  enterSelect(state.mode);
});
$('btn-pause-menu').addEventListener('click', () => {
  closeControlsModal();
  enterMenu();
});
canvas.addEventListener('pointerdown', () => {
  if (state.screen === 'fight' && state.mode === 'demo') {
    sound.unlock();
    enterMenu();
  }
});

// Training panel bindings
$('tr-dummy').addEventListener('change', (e) => (engine.training.dummyMode = e.target.value));
$('tr-hitbox').addEventListener('click', (e) => {
  engine.training.showHitboxes = !engine.training.showHitboxes;
  e.target.classList.toggle('on', engine.training.showHitboxes);
});
$('tr-inf-hp').addEventListener('click', (e) => {
  engine.training.infiniteHp = !engine.training.infiniteHp;
  e.target.classList.toggle('on', engine.training.infiniteHp);
});
$('tr-inf-super').addEventListener('click', (e) => {
  engine.training.infiniteSuper = !engine.training.infiniteSuper;
  e.target.classList.toggle('on', engine.training.infiniteSuper);
});

// Utility buttons
function syncMuteBtn(muted) {
  const b = $('btn-mute');
  b.textContent = muted ? 'OFF' : 'SFX';
  b.classList.toggle('muted', muted);
}
$('btn-mute').addEventListener('click', () => {
  sound.unlock();
  syncMuteBtn(sound.toggleMute());
});
$('btn-scanlines').addEventListener('click', () => $('scanlines').classList.toggle('off'));

// ==================== TOUCH CONTROLS (Android / Mobile / Optional Desktop Toggle) ====================
(function initTouchControls() {
  const viewport = $('viewport');
  const overlay = $('touch-controls');
  const dpad = $('touch-dpad');
  const toggleBtn = $('btn-touch');
  if (!viewport || !overlay || !dpad) return;

  const dpadDirEls = {
    up: dpad.querySelector('.dpad-up'),
    down: dpad.querySelector('.dpad-down'),
    left: dpad.querySelector('.dpad-left'),
    right: dpad.querySelector('.dpad-right'),
  };
  const actionBtns = Array.from(overlay.querySelectorAll('.touch-btn'));
  const dpadPointers = new Map(); // pointerId -> Set<codeStr>
  const btnPointers = new Map();  // pointerId -> { btn, code }
  const virtualDown = new Set();

  const applyVirtualState = () => {
    const next = new Set();
    for (const codes of dpadPointers.values()) {
      for (const c of codes) next.add(c);
    }
    for (const entry of btnPointers.values()) {
      next.add(entry.code);
    }

    for (const c of next) {
      if (!virtualDown.has(c)) {
        input.justPressed.add(c);
      }
      input.down.add(c);
    }
    for (const c of virtualDown) {
      if (!next.has(c)) {
        input.down.delete(c);
      }
    }
    virtualDown.clear();
    for (const c of next) virtualDown.add(c);

    // Visual pressed feedback
    dpadDirEls.up?.classList.toggle('pressed', next.has('KeyW'));
    dpadDirEls.down?.classList.toggle('pressed', next.has('KeyS'));
    dpadDirEls.left?.classList.toggle('pressed', next.has('KeyA'));
    dpadDirEls.right?.classList.toggle('pressed', next.has('KeyD'));

    const pressedBtns = new Set();
    for (const entry of btnPointers.values()) pressedBtns.add(entry.btn);
    for (const b of actionBtns) b.classList.toggle('pressed', pressedBtns.has(b));
  };

  clearVirtualInputs = () => {
    dpadPointers.clear();
    btnPointers.clear();
    for (const c of virtualDown) {
      input.down.delete(c);
    }
    virtualDown.clear();
    Object.values(dpadDirEls).forEach((el) => el?.classList.remove('pressed'));
    actionBtns.forEach((b) => b.classList.remove('pressed'));
  };

  syncTouchVisibility = () => {
    const modalOpen = !$('modal-pause').classList.contains('hidden');
    const showPad = state.touchEnabled && state.mode !== 'demo';
    viewport.classList.toggle('touch-on', showPad);
    viewport.classList.toggle('touch-paused', modalOpen);
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', state.touchEnabled);
      toggleBtn.setAttribute('aria-pressed', state.touchEnabled ? 'true' : 'false');
    }
    if (!showPad || modalOpen || state.screen !== 'fight') {
      clearVirtualInputs();
    }
  };

  const computeDpadCodes = (e) => {
    const rect = dpad.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const r = Math.max(1, Math.min(rect.width, rect.height) * 0.5);
    const dx = (e.clientX - cx) / r;
    const dy = (e.clientY - cy) / r;
    const mag = Math.hypot(dx, dy);
    const codes = new Set();
    if (mag >= 0.18) {
      const thresh = 0.28;
      if (dx < -thresh) codes.add('KeyA');
      else if (dx > thresh) codes.add('KeyD');
      if (dy < -thresh) codes.add('KeyW');
      else if (dy > thresh) codes.add('KeyS');
      if (codes.size === 0) {
        if (Math.abs(dx) >= Math.abs(dy)) codes.add(dx < 0 ? 'KeyA' : 'KeyD');
        else codes.add(dy < 0 ? 'KeyW' : 'KeyS');
      }
    }
    return codes;
  };

  overlay.addEventListener('contextmenu', (e) => e.preventDefault());

  dpad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sound.unlock();
    try { dpad.setPointerCapture(e.pointerId); } catch {}
    dpadPointers.set(e.pointerId, computeDpadCodes(e));
    applyVirtualState();
  });
  dpad.addEventListener('pointermove', (e) => {
    if (!dpadPointers.has(e.pointerId)) return;
    e.preventDefault();
    dpadPointers.set(e.pointerId, computeDpadCodes(e));
    applyVirtualState();
  });
  const releaseDpad = (e) => {
    if (!dpadPointers.has(e.pointerId)) return;
    dpadPointers.delete(e.pointerId);
    applyVirtualState();
  };
  dpad.addEventListener('pointerup', releaseDpad);
  dpad.addEventListener('pointercancel', releaseDpad);
  dpad.addEventListener('lostpointercapture', releaseDpad);
  dpad.addEventListener('pointerleave', (e) => {
    // Only clear on leave if pointer capture isn't actively held
    if (dpad.hasPointerCapture?.(e.pointerId)) return;
    releaseDpad(e);
  });

  for (const btn of actionBtns) {
    const code = btn.dataset.code;
    if (!code) continue;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      sound.unlock();
      btnPointers.set(e.pointerId, { btn, code });
      applyVirtualState();
    });
    const releaseBtn = (e) => {
      const entry = btnPointers.get(e.pointerId);
      if (!entry || entry.btn !== btn) return;
      btnPointers.delete(e.pointerId);
      applyVirtualState();
    };
    btn.addEventListener('pointerup', releaseBtn);
    btn.addEventListener('pointercancel', releaseBtn);
    btn.addEventListener('pointerleave', releaseBtn);
    btn.addEventListener('lostpointercapture', releaseBtn);
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      sound.unlock();
      state.touchEnabled = !state.touchEnabled;
      try { localStorage.setItem('fwmf_touch_pad', state.touchEnabled ? '1' : '0'); } catch {}
      syncTouchVisibility();
    });
  }

  window.addEventListener('blur', clearVirtualInputs);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearVirtualInputs();
  });

  syncTouchVisibility();
})();

window.addEventListener('pointerdown', () => sound.unlock(), { passive: true });
$('btn-start').addEventListener('click', enterMenu);

// ==================== GLOBAL KEYBOARD SHORTCUTS ====================
window.addEventListener('keydown', (e) => {
  sound.unlock();
  if (e.code === 'KeyM') {
    syncMuteBtn(sound.toggleMute());
    return;
  }

  if (state.screen === 'fight' && state.mode === 'demo' && !e.repeat) {
    enterMenu();
    return;
  }

  if (e.code === 'Escape') {
    if (!$('modal-pause').classList.contains('hidden')) {
      closeControlsModal();
    } else if (state.screen === 'fight') {
      openControlsModal(true);
    } else if (state.screen === 'select') {
      enterMenu();
    } else if (state.screen === 'menu') {
      enterTitle();
    }
    return;
  }

  if (state.screen === 'fight' && state.mode === 'training' && e.code === 'Tab') {
    e.preventDefault();
    engine.training.showHitboxes = !engine.training.showHitboxes;
    $('tr-hitbox').classList.toggle('on', engine.training.showHitboxes);
    return;
  }

  if (state.screen === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
    e.preventDefault();
    enterMenu();
    return;
  }

  if (state.screen === 'menu' && $('modal-pause').classList.contains('hidden')) {
    if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      state.menuIdx = (state.menuIdx + menuBtns.length - 1) % menuBtns.length;
      updateMenuHighlight();
      sound.play('uiMove');
    } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      state.menuIdx = (state.menuIdx + 1) % menuBtns.length;
      updateMenuHighlight();
      sound.play('uiMove');
    } else if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      menuBtns[state.menuIdx].click();
    }
    return;
  }

  const getRosterCols = () => {
    const grid = $('roster-grid');
    if (!grid) return 5;
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
    return cols > 0 ? cols : 5;
  };
  const moveGrid = (idx, dx, dy, total) => {
    const cols = getRosterCols();
    const rows = Math.max(1, Math.ceil(total / cols));
    let r = Math.floor(idx / cols);
    let c = idx % cols;
    if (dx !== 0) {
      c = (c + dx + cols) % cols;
      if (r * cols + c >= total) c = dx > 0 ? 0 : (total - 1) % cols;
    }
    if (dy !== 0) {
      r = (r + dy + rows) % rows;
      while (r * cols + c >= total) r = (r + dy + rows) % rows;
    }
    return r * cols + c;
  };
  const vicBtns = () => [$('btn-vic-primary'), $('btn-vic-select'), $('btn-vic-menu')].filter(Boolean);
  const pauseBtns = () => [$('btn-modal-close'), $('btn-pause-select'), $('btn-pause-menu')].filter(Boolean);
  const syncFocusRing = (list, idx) => list.forEach((b, i) => b.classList.toggle('ctrl-active', i === idx));

  if (state.screen === 'victory') {
    const vb = vicBtns();
    if (vb.length) {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowUp' || e.code === 'KeyA' || e.code === 'KeyW') {
        state.vicIdx = (state.vicIdx + vb.length - 1) % vb.length;
        syncFocusRing(vb, state.vicIdx);
        sound.play('uiMove');
        return;
      }
      if (e.code === 'ArrowRight' || e.code === 'ArrowDown' || e.code === 'KeyD' || e.code === 'KeyS') {
        state.vicIdx = (state.vicIdx + 1) % vb.length;
        syncFocusRing(vb, state.vicIdx);
        sound.play('uiMove');
        return;
      }
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        vb[state.vicIdx]?.click();
        return;
      }
    }
  }

  if (state.screen === 'select') {
    const bothPick = state.mode === 'versus' || state.mode === 'demo' || state.mode === 'quick';
    const stepP1 = (dx, dy) => { state.p1Idx = moveGrid(state.p1Idx, dx, dy, FIGHTERS.length); sound.play('uiMove'); renderSelectUI(); };
    const stepP2 = (dx, dy) => { state.p2Idx = moveGrid(state.p2Idx, dx, dy, FIGHTERS.length); sound.play('uiMove'); renderSelectUI(); };
    const stepStage = (dx) => {
      if (state.mode === 'arcade') return;
      state.stageIdx = (state.stageIdx + dx + STAGES.length) % STAGES.length;
      sound.play('uiMove'); renderSelectUI();
    };
    // P1 WASD (2D grid!)
    if (e.code === 'KeyA' && !state.p1Locked) stepP1(-1, 0);
    else if (e.code === 'KeyD' && !state.p1Locked) stepP1(1, 0);
    else if (e.code === 'KeyW' && !state.p1Locked) stepP1(0, -1);
    else if (e.code === 'KeyS' && !state.p1Locked) stepP1(0, 1);
    // Arrows (2D grid for active picker, or Stage after both locked!)
    else if (e.code === 'ArrowLeft') {
      if (bothPick && state.p1Locked && !state.p2Locked) stepP2(-1, 0);
      else if (!state.p1Locked) stepP1(-1, 0);
      else stepStage(-1);
    } else if (e.code === 'ArrowRight') {
      if (bothPick && state.p1Locked && !state.p2Locked) stepP2(1, 0);
      else if (!state.p1Locked) stepP1(1, 0);
      else stepStage(1);
    } else if (e.code === 'ArrowUp') {
      if (bothPick && state.p1Locked && !state.p2Locked) stepP2(0, -1);
      else if (!state.p1Locked) stepP1(0, -1);
    } else if (e.code === 'ArrowDown') {
      if (bothPick && state.p1Locked && !state.p2Locked) stepP2(0, 1);
      else if (!state.p1Locked) stepP1(0, 1);
    } else if (e.code === 'KeyJ' && bothPick && !state.p2Locked) {
      lockP2();
      renderSelectUI();
    } else if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      if (!state.p1Locked) {
        lockP1();
        renderSelectUI();
      } else if (bothPick && !state.p2Locked) {
        lockP2();
        renderSelectUI();
      } else {
        $('btn-fight-go').click();
      }
    }
  }
});

// ==================== MAIN 60Hz LOOP ====================
let lastTime = 0;
let accum = 0;
const titleP1Ctx = $('title-p1-canvas').getContext('2d');
const titleP2Ctx = $('title-p2-canvas').getContext('2d');
const selP1Ctx = $('sel-p1-canvas').getContext('2d');
const selP2Ctx = $('sel-p2-canvas').getContext('2d');

function loop(now) {
  if (!lastTime) lastTime = now;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  state.previewTick += dt;

  if (state.screen === 'title') {
    drawPreviewSprite(titleP1Ctx, 'mat', 'idle', state.previewTick);
    drawPreviewSprite(titleP2Ctx, 'britt', 'idle', state.previewTick);
  } else if (state.screen === 'select') {
    const p1 = FIGHTERS[state.p1Idx];
    const p2 = FIGHTERS[state.p2Idx];
    const p1Idle = assets.getFighterAssets(p1.id)?.images.selectIdle ? 'selectIdle' : 'idle';
    const p2Idle = assets.getFighterAssets(p2.id)?.images.selectIdle ? 'selectIdle' : 'idle';
    const bothPick = state.mode === 'versus' || state.mode === 'demo' || state.mode === 'quick';
    drawPreviewSprite(selP1Ctx, p1.id, state.p1Locked ? 'selectConfirm' : p1Idle, state.p1Locked ? state.previewTick - p1ConfirmTick : state.previewTick);
    drawPreviewSprite(selP2Ctx, p2.id, state.p2Locked && bothPick ? 'selectConfirm' : p2Idle, state.p2Locked ? state.previewTick - p2ConfirmTick : state.previewTick);
  } else if (state.screen === 'fight') {
    accum += dt * (GAME_CONFIG.timeScale || 1);
    while (accum >= GAME_CONFIG.fixedDt) {
      engine.step();
      accum -= GAME_CONFIG.fixedDt;
    }
    engine.render();
    syncHUD();
  }

  // Full Xbox controller navigation across Title / Menu / Select / Pause / Victory!
  const pauseModal = $('modal-pause');
  const modalOpen = pauseModal && !pauseModal.classList.contains('hidden');
  if (state.screen === 'fight' && !modalOpen) {
    if (input.pollStartPauseToggle()) {
      state.pauseIdx = 0;
      openControlsModal(true);
    }
  } else {
    const nav = input.pollMenuNav();
    const getCols = () => {
      const grid = $('roster-grid');
      if (!grid) return 5;
      const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
      return cols > 0 ? cols : 5;
    };
    const moveGridGp = (idx, dx, dy, total) => {
      const cols = getCols();
      const rows = Math.max(1, Math.ceil(total / cols));
      let r = Math.floor(idx / cols);
      let c = idx % cols;
      if (dx !== 0) {
        c = (c + dx + cols) % cols;
        if (r * cols + c >= total) c = dx > 0 ? 0 : (total - 1) % cols;
      }
      if (dy !== 0) {
        r = (r + dy + rows) % rows;
        while (r * cols + c >= total) r = (r + dy + rows) % rows;
      }
      return r * cols + c;
    };
    const setRing = (list, idx) => list.forEach((b, i) => b.classList.toggle('ctrl-active', i === idx));

    if (modalOpen) {
      const pb = [$('btn-modal-close'), $('btn-pause-select'), $('btn-pause-menu')].filter(Boolean);
      setRing(pb, state.pauseIdx);
      if (nav && pb.length) {
        if (nav.left || nav.up) { state.pauseIdx = (state.pauseIdx + pb.length - 1) % pb.length; setRing(pb, state.pauseIdx); sound.play('uiMove'); }
        else if (nav.right || nav.down) { state.pauseIdx = (state.pauseIdx + 1) % pb.length; setRing(pb, state.pauseIdx); sound.play('uiMove'); }
        else if (nav.confirm) { pb[state.pauseIdx]?.click(); }
        else if (nav.back || nav.start) { $('btn-modal-close')?.click(); }
      }
    } else if (state.screen === 'victory') {
      const vb = [$('btn-vic-primary'), $('btn-vic-select'), $('btn-vic-menu')].filter(Boolean);
      setRing(vb, state.vicIdx);
      if (nav && vb.length) {
        if (nav.left || nav.up) { state.vicIdx = (state.vicIdx + vb.length - 1) % vb.length; setRing(vb, state.vicIdx); sound.play('uiMove'); }
        else if (nav.right || nav.down) { state.vicIdx = (state.vicIdx + 1) % vb.length; setRing(vb, state.vicIdx); sound.play('uiMove'); }
        else if (nav.confirm || nav.start) { vb[state.vicIdx]?.click(); }
        else if (nav.back) { $('btn-vic-menu')?.click(); }
      }
    } else if (nav) {
      if (state.screen === 'title') {
        if (nav.confirm || nav.start) $('btn-start')?.click();
      } else if (state.screen === 'menu') {
        const menuBtns = Array.from(document.querySelectorAll('#screen-menu .menu-btn'));
        if (menuBtns.length) {
          if (nav.up) { state.menuIdx = (state.menuIdx + menuBtns.length - 1) % menuBtns.length; updateMenuHighlight(); sound.play('uiMove'); }
          else if (nav.down) { state.menuIdx = (state.menuIdx + 1) % menuBtns.length; updateMenuHighlight(); sound.play('uiMove'); }
          else if (nav.confirm || nav.start) menuBtns[state.menuIdx].click();
          else if (nav.back) enterTitle();
        }
      } else if (state.screen === 'select') {
        const bothPick = state.mode === 'versus' || state.mode === 'demo' || state.mode === 'quick';
        const dx = nav.left ? -1 : nav.right ? 1 : 0;
        const dy = nav.up ? -1 : nav.down ? 1 : 0;
        if (!state.p1Locked && (dx || dy)) {
          state.p1Idx = moveGridGp(state.p1Idx, dx, dy, FIGHTERS.length);
          sound.play('uiMove'); renderSelectUI();
        } else if (bothPick && state.p1Locked && !state.p2Locked && (dx || dy)) {
          state.p2Idx = moveGridGp(state.p2Idx, dx, dy, FIGHTERS.length);
          sound.play('uiMove'); renderSelectUI();
        } else if (state.p1Locked && state.p2Locked && state.mode !== 'arcade' && dx) {
          state.stageIdx = (state.stageIdx + dx + STAGES.length) % STAGES.length;
          sound.play('uiMove'); renderSelectUI();
        } else if (nav.confirm || nav.start) {
          if (!state.p1Locked) { lockP1(); renderSelectUI(); }
          else if (bothPick && !state.p2Locked) { lockP2(); renderSelectUI(); }
          else $('btn-fight-go')?.click();
        } else if (nav.back) {
          if (bothPick && state.p2Locked) { state.p2Locked = false; renderSelectUI(); }
          else if (state.p1Locked) { state.p1Locked = false; renderSelectUI(); }
          else $('btn-select-back')?.click();
        }
      }
    }
  }

  requestAnimationFrame(loop);
}

// ==================== BOOT ====================
async function boot() {
  try {
    sound.preloadSamples();
    await assets.loadBoot((p) => {
      const pct = Math.round(p * 100);
      $('loading-fill').style.width = `${pct}%`;
      $('loading-pct').textContent = `${pct}%`;
    });
    enterTitle();
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    $('loading-pct').textContent = `Error: ${err.message}`;
  }
}

boot();
