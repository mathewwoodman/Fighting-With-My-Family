// Unified Smash-style Keyboard + Xbox Web Gamepad API Input Manager
// Xbox layout:
//   D-Pad / Left Stick : Move / Aim (Tap-Jump OFF so Up+B / Up+Y feel clean!)
//   A (btn 0)          : Jump
//   B (btn 1)          : Physical Attack (hold + dir = Charged)
//   Y (btn 3)          : Special Attack (+ dir = directional specials)
//   X (btn 2)          : Shield / Block (timed Perfect Shield + Shield HP)
//                        + Down  = Spot Dodge
//                        + L/R   = Roll Dodge (ground) / Air Dodge (air)
//   LB (4) or RB (5)   : Throw
//   LB + RB (chord)    : Ultimate (Super) — 5-frame chord tolerance!
//   LT (6) or RT (7)   : EX modifier (hold + Y)
//   Start / Menu (9)   : Start / Pause / Rematch
//   View / Back (8)    : Taunt

export const P1_KEYS = {
  up: ['KeyW'],
  down: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  jump: ['Space'],
  atk: ['Digit1', 'KeyF'],
  s1: ['Digit2', 'KeyH'],
  shield: ['ShiftLeft', 'KeyC', 'KeyK'],
  throw: ['Digit3', 'KeyE'],
  super: ['KeyV', 'KeyQ'],
  ex: ['KeyX', 'KeyZ'],
  taunt: ['KeyT'],
};

export const P2_KEYS = {
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  jump: ['Numpad0', 'KeyM'],
  atk: ['Numpad1', 'KeyJ'],
  s1: ['Numpad2', 'KeyL'],
  shield: ['ShiftRight', 'KeyU'],
  throw: ['Numpad3', 'KeyN'],
  super: ['KeyP', 'Slash'],
  ex: ['NumpadAdd', 'KeyO'],
  taunt: ['Backslash'],
};

// In 1P modes (Arcade / Training), P1 can use either WASD or Arrow keys seamlessly!
export const SOLO_P1_KEYS = {
  up: [...P1_KEYS.up, ...P2_KEYS.up],
  down: [...P1_KEYS.down, ...P2_KEYS.down],
  left: [...P1_KEYS.left, ...P2_KEYS.left],
  right: [...P1_KEYS.right, ...P2_KEYS.right],
  jump: [...P1_KEYS.jump, ...P2_KEYS.jump],
  atk: [...P1_KEYS.atk, ...P2_KEYS.atk],
  s1: [...P1_KEYS.s1, ...P2_KEYS.s1],
  shield: [...P1_KEYS.shield, ...P2_KEYS.shield],
  throw: [...P1_KEYS.throw, ...P2_KEYS.throw],
  super: [...P1_KEYS.super, ...P2_KEYS.super],
  ex: [...P1_KEYS.ex, ...P2_KEYS.ex],
  taunt: [...P1_KEYS.taunt, ...P2_KEYS.taunt],
};

const ACTIONS = ['atk', 's1', 'super', 'throw', 'jump'];
const STICK_DZ = 0.35;
const TRIGGER_THRESH = 0.35;
const CHORD_WAIT_FRAMES = 3; // Wait up to 3 frames on single LB/RB press to catch LB+RB Ultimate chord cleanly

function readGamepadState(gp) {
  if (!gp || !gp.connected) return null;
  const b = gp.buttons || [];
  const ax = gp.axes || [];
  const btn = (i) => !!(b[i] && (b[i].pressed || b[i].value > 0.5));
  const trig = (i) => !!(b[i] && (b[i].pressed || b[i].value > TRIGGER_THRESH));

  const lx = ax[0] || 0;
  const ly = ax[1] || 0;

  return {
    up: btn(12) || ly < -STICK_DZ,
    down: btn(13) || ly > STICK_DZ,
    left: btn(14) || lx < -STICK_DZ,
    right: btn(15) || lx > STICK_DZ,
    jump: btn(0),         // A
    atk: btn(1),          // B
    shield: btn(2),       // X
    s1: btn(3),           // Y
    lb: btn(4),           // LB
    rb: btn(5),           // RB
    ex: trig(6) || trig(7), // LT / RT
    superBtn: false,
    back: btn(8),         // View / Back
    start: btn(9),        // Menu / Start
  };
}

export class PlayerInput {
  constructor() {
    this.held = { up: false, down: false, left: false, right: false };
    this.prevHeld = { up: false, down: false, left: false, right: false };
    this.pressed = {};
    this.exHeld = false;
    this.shieldHeld = false;
    this.prevShieldHeld = false;
    this.shieldJustPressed = false;
    this.tauntHeld = false;
    this.prevTauntHeld = false;
    this.tauntJustPressed = false;
    this.downJustPressed = false;
    this.leftJustPressed = false;
    this.rightJustPressed = false;
    this.jumpJustPressed = false;
    this.upJustPressed = false;
    this.buffer = []; // [{ action, ttl }]
    this.dirHistory = []; // [{ dir: 1-9 numpad notation relative to facing, frame }]
    this.tapTimes = { left: [], right: [] };
    this.dashBuffer = 0; // +1 forward, -1 back
    this.dashTTL = 0;
    this.frame = 0;
    // LB/RB chord resolver so LB+RB cleanly fires Ultimate instead of single-bumper Throw
    this.prevLb = false;
    this.prevRb = false;
    this.bumperPending = 0;
  }

  sampleFromCombined(downSet, mapping, facing, justPressedSet = null, gpState = null) {
    this.frame++;
    this.prevHeld = { ...this.held };
    this.prevShieldHeld = this.shieldHeld;
    this.prevTauntHeld = this.tauntHeld;

    const next = {
      up: mapping.up.some((c) => downSet.has(c)) || !!gpState?.up,
      down: mapping.down.some((c) => downSet.has(c)) || !!gpState?.down,
      left: mapping.left.some((c) => downSet.has(c)) || !!gpState?.left,
      right: mapping.right.some((c) => downSet.has(c)) || !!gpState?.right,
    };
    this.held = next;
    this.upJustPressed = next.up && !this.prevHeld.up;
    this.downJustPressed = next.down && !this.prevHeld.down;
    this.leftJustPressed = next.left && !this.prevHeld.left;
    this.rightJustPressed = next.right && !this.prevHeld.right;

    this.exHeld = !!(mapping.ex && mapping.ex.some((c) => downSet.has(c))) || !!gpState?.ex;
    this.shieldHeld = !!(mapping.shield && mapping.shield.some((c) => downSet.has(c))) || !!gpState?.shield;
    this.shieldJustPressed = this.shieldHeld && !this.prevShieldHeld;
    const kbTauntDown = !!(mapping.taunt && mapping.taunt.some((c) => downSet.has(c)));
    const kbTauntTap = !!(justPressedSet && mapping.taunt && mapping.taunt.some((c) => justPressedSet.has(c)));
    this.tauntHeld = kbTauntDown || !!gpState?.back;
    this.tauntJustPressed = (this.tauntHeld && !this.prevTauntHeld) || kbTauntTap;

    // Double-tap dash detection (only when NOT holding shield so Shield+L/R strictly rolls!)
    if (!this.shieldHeld) {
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

    // Gamepad LB + RB chord detection -> Ultimate (super), single LB/RB -> Throw!
    let gpThrowTap = false;
    let gpSuperTap = false;
    if (gpState) {
      const lb = !!gpState.lb;
      const rb = !!gpState.rb;
      const lbTap = lb && !this.prevLb;
      const rbTap = rb && !this.prevRb;
      if (lb && rb && (lbTap || rbTap)) {
        gpSuperTap = true;
        this.bumperPending = 0;
      } else if (lbTap || rbTap) {
        this.bumperPending = CHORD_WAIT_FRAMES;
      } else if (this.bumperPending > 0) {
        if (lb && rb) {
          gpSuperTap = true;
          this.bumperPending = 0;
        } else {
          this.bumperPending--;
          if (this.bumperPending === 0) {
            gpThrowTap = true;
          }
        }
      }
      this.prevLb = lb;
      this.prevRb = rb;
    } else {
      this.prevLb = false;
      this.prevRb = false;
      this.bumperPending = 0;
    }

    // Push newly pressed actions into 12-frame input buffer
    for (const act of ACTIONS) {
      const kbDown = mapping[act] ? mapping[act].some((c) => downSet.has(c)) : false;
      const kbTap = justPressedSet && mapping[act] ? mapping[act].some((c) => justPressedSet.has(c)) : false;
      const gpDown = act === 'atk' ? !!gpState?.atk
        : act === 's1' ? !!gpState?.s1
        : act === 'jump' ? !!gpState?.jump
        : false;
      const isDown = kbDown || gpDown;
      const wasDown = !!this.pressed[act];
      this.pressed[act] = isDown;

      const fresh = (isDown && !wasDown) || kbTap || (act === 'throw' && gpThrowTap) || (act === 'super' && gpSuperTap);
      if (fresh) {
        this.buffer.push({ action: act, ttl: 12 });
        if (act === 'jump') this.jumpJustPressed = true;
      } else if (act === 'jump' && !isDown) {
        this.jumpJustPressed = false;
      }
    }
  }

  sampleFromKeys(downSet, mapping, facing, justPressedSet = null) {
    this.sampleFromCombined(downSet, mapping, facing, justPressedSet, null);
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
    this.shieldHeld = false;
    this.prevShieldHeld = false;
    this.shieldJustPressed = false;
    this.tauntHeld = false;
    this.prevTauntHeld = false;
    this.tauntJustPressed = false;
    this.downJustPressed = false;
    this.leftJustPressed = false;
    this.rightJustPressed = false;
    this.jumpJustPressed = false;
    this.upJustPressed = false;
    this.buffer = [];
    this.dashBuffer = 0;
    this.dashTTL = 0;
    this.prevLb = false;
    this.prevRb = false;
    this.bumperPending = 0;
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
    this.onGamepadConnected = (e) => {
      this.connectedPads = this.getActiveGamepads();
      if (this.onPadChange) this.onPadChange(this.connectedPads.length, e.gamepad?.id || 'Controller');
    };
    this.onGamepadDisconnected = () => {
      this.connectedPads = this.getActiveGamepads();
      if (this.onPadChange) this.onPadChange(this.connectedPads.length, '');
    };
    this.onPadChange = null;
    this.connectedPads = [];
    this.captureGameKeys = false;
    this._prevMenu = { up: false, down: false, left: false, right: false, a: false, b: false, start: false };
    this._menuRepeatTimer = 0;
    this._prevPausePressed = false;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('gamepadconnected', this.onGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.onGamepadDisconnected);
  }

  getActiveGamepads() {
    if (!navigator.getGamepads) return [];
    const list = [];
    for (const gp of navigator.getGamepads()) {
      if (gp && gp.connected) list.push(gp);
    }
    return list;
  }

  getGamepadForSlot(slot) {
    const pads = this.getActiveGamepads();
    return pads[slot - 1] || null;
  }

  getConnectedCount() {
    return this.getActiveGamepads().length;
  }

  // Edge-triggered Xbox menu navigation helper (Title / Menu / Character Select / Stage Select / Victory)
  pollMenuNav() {
    const gp = this.getGamepadForSlot(1);
    const s = readGamepadState(gp);
    if (!s) {
      this._prevMenu = { up: false, down: false, left: false, right: false, a: false, b: false, start: false };
      this._menuRepeatTimer = 0;
      return null;
    }
    const nav = {
      up: s.up && !this._prevMenu.up,
      down: s.down && !this._prevMenu.down,
      left: s.left && !this._prevMenu.left,
      right: s.right && !this._prevMenu.right,
      confirm: s.jump && !this._prevMenu.a, // A confirms
      back: s.atk && !this._prevMenu.b,     // B cancels/backs
      start: s.start && !this._prevMenu.start,
    };
    const anyDir = s.up || s.down || s.left || s.right;
    if (anyDir && !nav.up && !nav.down && !nav.left && !nav.right) {
      this._menuRepeatTimer++;
      if (this._menuRepeatTimer > 22 && this._menuRepeatTimer % 7 === 0) {
        if (s.up) nav.up = true;
        else if (s.down) nav.down = true;
        else if (s.left) nav.left = true;
        else if (s.right) nav.right = true;
      }
    } else if (!anyDir) {
      this._menuRepeatTimer = 0;
    } else {
      this._menuRepeatTimer = 0;
    }
    this._prevMenu = { up: s.up, down: s.down, left: s.left, right: s.right, a: s.jump, b: s.atk, start: s.start };
    if (nav.up || nav.down || nav.left || nav.right || nav.confirm || nav.back || nav.start) return nav;
    return null;
  }

  pollStartPauseToggle() {
    const p1 = readGamepadState(this.getGamepadForSlot(1));
    const p2 = readGamepadState(this.getGamepadForSlot(2));
    const now = !!(p1?.start || p2?.start);
    const pressed = now && !this._prevPausePressed;
    this._prevPausePressed = now;
    return pressed;
  }

  rumble(slot = 1, weak = 0.4, strong = 0.7, durationMs = 110) {
    const gp = this.getGamepadForSlot(slot);
    const act = gp?.vibrationActuator;
    if (act && typeof act.playEffect === 'function') {
      act.playEffect('dual-rumble', {
        startDelay: 0,
        duration: Math.max(25, Math.min(600, Math.round(durationMs))),
        weakMagnitude: Math.max(0, Math.min(1, weak)),
        strongMagnitude: Math.max(0, Math.min(1, strong)),
      }).catch(() => {});
    }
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
    const gp1 = readGamepadState(this.getGamepadForSlot(1));
    const gp2 = readGamepadState(this.getGamepadForSlot(2));
    this.p1.sampleFromCombined(this.down, isTwoPlayer ? P1_KEYS : SOLO_P1_KEYS, p1Facing, this.justPressed, gp1);
    if (isTwoPlayer) {
      this.p2.sampleFromCombined(this.down, P2_KEYS, p2Facing, this.justPressed, gp2);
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
    window.removeEventListener('gamepadconnected', this.onGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected);
  }
}
