// Keyboard input manager with shared 2P bindings, 12-frame input buffer, motion detection & double-tap dash

export const P1_KEYS = {
  up: ['KeyW'],
  down: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  lp: ['KeyF'],
  hp: ['KeyG'],
  lk: ['KeyR'],
  hk: ['KeyT'],
  s1: ['KeyH'],
  s2: ['KeyY'],
  super: ['KeyV', 'KeyQ'],
  throw: ['KeyE'],
  ex: ['ShiftLeft', 'KeyX'],
};

export const P2_KEYS = {
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  lp: ['KeyJ', 'Numpad1'],
  hp: ['KeyK', 'Numpad2'],
  lk: ['KeyU', 'Numpad4'],
  hk: ['KeyI', 'Numpad5'],
  s1: ['KeyL', 'Numpad3'],
  s2: ['KeyO', 'Numpad6'],
  super: ['KeyP', 'Numpad0', 'Slash'],
  throw: ['KeyN', 'NumpadDecimal', 'Semicolon'],
  ex: ['ShiftRight', 'KeyM', 'NumpadAdd'],
};

// In 1P modes (Arcade / Training), P1 can use EITHER WASD or Arrow keys seamlessly!
export const SOLO_P1_KEYS = {
  up: [...P1_KEYS.up, ...P2_KEYS.up],
  down: [...P1_KEYS.down, ...P2_KEYS.down],
  left: [...P1_KEYS.left, ...P2_KEYS.left],
  right: [...P1_KEYS.right, ...P2_KEYS.right],
  lp: [...P1_KEYS.lp, ...P2_KEYS.lp],
  hp: [...P1_KEYS.hp, ...P2_KEYS.hp],
  lk: [...P1_KEYS.lk, ...P2_KEYS.lk],
  hk: [...P1_KEYS.hk, ...P2_KEYS.hk],
  s1: [...P1_KEYS.s1, ...P2_KEYS.s1],
  s2: [...P1_KEYS.s2, ...P2_KEYS.s2],
  super: [...P1_KEYS.super, ...P2_KEYS.super],
  throw: [...P1_KEYS.throw, ...P2_KEYS.throw],
  ex: [...P1_KEYS.ex, ...P2_KEYS.ex],
};

const ACTIONS = ['lp', 'hp', 'lk', 'hk', 's1', 's2', 'super', 'throw'];

export class PlayerInput {
  constructor() {
    this.held = { up: false, down: false, left: false, right: false };
    this.prevHeld = { up: false, down: false, left: false, right: false };
    this.pressed = {};
    this.buffer = []; // [{ action, ttl }]
    this.dirHistory = []; // [{ dir: 1-9 numpad notation relative to facing, frame }]
    this.tapTimes = { left: [], right: [] };
    this.dashBuffer = 0; // +1 forward, -1 back
    this.dashTTL = 0;
    this.frame = 0;
  }

  sampleFromKeys(downSet, mapping, facing, justPressedSet = null) {
    this.frame++;
    this.prevHeld = { ...this.held };
    const next = {
      up: mapping.up.some((c) => downSet.has(c)),
      down: mapping.down.some((c) => downSet.has(c)),
      left: mapping.left.some((c) => downSet.has(c)),
      right: mapping.right.some((c) => downSet.has(c)),
    };
    this.held = next;
    this.exHeld = !!(mapping.ex && mapping.ex.some((c) => downSet.has(c)));

    // Double-tap dash detection
    for (const side of ['left', 'right']) {
      if (next[side] && !this.prevHeld[side]) {
        const arr = this.tapTimes[side];
        arr.push(this.frame);
        while (arr.length > 0 && this.frame - arr[0] > 18) arr.shift();
        if (arr.length >= 2) {
          const worldDir = side === 'right' ? 1 : -1;
          this.dashBuffer = worldDir === facing ? 1 : -1;
          this.dashTTL = 8;
          arr.length = 0;
        }
      }
    }
    if (this.dashTTL > 0) {
      this.dashTTL--;
      if (this.dashTTL === 0) this.dashBuffer = 0;
    }

    // Track relative numpad direction history (6 = forward, 4 = back, 2 = down, 3 = df, 1 = db)
    const fwd = facing === 1 ? next.right : next.left;
    const back = facing === 1 ? next.left : next.right;
    let d = 5;
    if (next.down) d = fwd ? 3 : back ? 1 : 2;
    else if (next.up) d = fwd ? 9 : back ? 7 : 8;
    else d = fwd ? 6 : back ? 4 : 5;

    const last = this.dirHistory[this.dirHistory.length - 1];
    if (!last || last.dir !== d) {
      this.dirHistory.push({ dir: d, frame: this.frame });
    }
    while (this.dirHistory.length > 0 && this.frame - this.dirHistory[0].frame > 28) {
      this.dirHistory.shift();
    }

    // Tick down existing buffer
    for (const item of this.buffer) item.ttl--;
    this.buffer = this.buffer.filter((item) => item.ttl > 0);

    // Push newly pressed buttons into 12-frame input buffer (including ultra-fast taps!)
    for (const act of ACTIONS) {
      const isDown = mapping[act].some((c) => downSet.has(c));
      const wasTapped = justPressedSet && mapping[act].some((c) => justPressedSet.has(c));
      const wasDown = !!this.pressed[act];
      this.pressed[act] = isDown;
      if ((isDown && !wasDown) || wasTapped) {
        // Motion shortcut check: QCF (2 -> 3 -> 6) or QCB (2 -> 1 -> 4)
        if ((act === 'lp' || act === 'hp' || act === 'lk' || act === 'hk') && this.hasMotion([2, 3, 6], 20)) {
          this.buffer.push({ action: 's2', ttl: 12 });
        } else if ((act === 'lp' || act === 'hp' || act === 'lk' || act === 'hk') && this.hasMotion([2, 1, 4], 20)) {
          this.buffer.push({ action: 's1', ttl: 12 });
        } else {
          this.buffer.push({ action: act, ttl: 12 });
        }
      }
    }
  }

  hasMotion(seq, maxFrames = 20) {
    let si = 0;
    const minFrame = this.frame - maxFrames;
    for (const h of this.dirHistory) {
      if (h.frame < minFrame) continue;
      if (h.dir === seq[si]) {
        si++;
        if (si === seq.length) return true;
      }
    }
    return false;
  }

  peek(action) {
    return this.buffer.some((b) => b.action === action);
  }

  consume(action) {
    const idx = this.buffer.findIndex((b) => b.action === action);
    if (idx !== -1) {
      this.buffer.splice(idx, 1);
      return true;
    }
    return false;
  }

  consumeDash() {
    if (this.dashTTL > 0 && this.dashBuffer !== 0) {
      const d = this.dashBuffer;
      this.dashBuffer = 0;
      this.dashTTL = 0;
      return d;
    }
    return 0;
  }

  getRelativeDirs(facing) {
    return {
      up: this.held.up,
      down: this.held.down,
      forward: facing === 1 ? this.held.right : this.held.left,
      back: facing === 1 ? this.held.left : this.held.right,
    };
  }

  clear() {
    this.held = { up: false, down: false, left: false, right: false };
    this.prevHeld = { ...this.held };
    this.pressed = {};
    this.exHeld = false;
    this.buffer = [];
    this.dashBuffer = 0;
    this.dashTTL = 0;
  }
}

export class InputManager {
  constructor() {
    this.down = new Set();
    this.justPressed = new Set();
    this.p1 = new PlayerInput();
    this.p2 = new PlayerInput();
    this.onKeyDown = this.handleKeyDown.bind(this);
    this.onKeyUp = this.handleKeyUp.bind(this);
    this.onBlur = () => {
      this.down.clear();
      this.justPressed.clear();
    };
    this.captureGameKeys = false;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  handleKeyDown(e) {
    if (this.captureGameKeys && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (!e.repeat && !this.down.has(e.code)) {
      this.justPressed.add(e.code);
    }
    this.down.add(e.code);
  }

  handleKeyUp(e) {
    this.down.delete(e.code);
  }

  update(isTwoPlayer, p1Facing, p2Facing) {
    this.p1.sampleFromKeys(this.down, isTwoPlayer ? P1_KEYS : SOLO_P1_KEYS, p1Facing, this.justPressed);
    if (isTwoPlayer) {
      this.p2.sampleFromKeys(this.down, P2_KEYS, p2Facing, this.justPressed);
    } else {
      this.p2.clear();
    }
    this.justPressed.clear();
  }

  clearAll() {
    this.justPressed.clear();
    this.p1.clear();
    this.p2.clear();
  }

  destroy() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
