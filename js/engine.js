// Deterministic 60Hz Street Fighter combat engine & Canvas renderer

import { GAME_CONFIG, STAGES, FIGHTERS, getMoveData, getExMoveData, getDirectionalSpecialKey, getChargeFlavor } from './data.js?v=20270101c';
import { assets } from './sprites.js?v=20270101c';
import { sound } from './audio.js?v=20270101c';
import { FighterAI } from './ai.js?v=20270101c';

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

const CHARGEABLE_KEYS = new Set([
  'lightPunch', 'lightKick', 'heavyPunch', 'heavyKick', 'crouchPunch', 'crouchKick',
  'jabCombo', 'sideTilt', 'upTilt', 'downTilt',
]);

function hexToRgb(hex) {
  if (!hex || typeof hex !== 'string') return [255, 255, 255];
  const h = hex.replace('#', '');
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16) || 255, parseInt(h[1] + h[1], 16) || 255, parseInt(h[2] + h[2], 16) || 255];
  }
  if (h.length >= 6) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return [Number.isFinite(r) ? r : 255, Number.isFinite(g) ? g : 255, Number.isFinite(b) ? b : 255];
  }
  return [255, 255, 255];
}

class Fighter {
  constructor(def, slot, x, facing, isCpu, isMirror) {
    this.def = def;
    this.slot = slot; // 1 or 2
    this.x = x;
    this.y = GAME_CONFIG.floorY;
    this.vx = 0;
    this.vy = 0;
    this.facing = facing; // +1 right, -1 left
    this.isCpu = isCpu;
    this.isMirror = isMirror;
    this.hp = def.maxHp;
    this.displayHp = def.maxHp; // trailing yellow damage bar!
    this.meter = 0;
    this.guard = GAME_CONFIG.maxGuard;
    this.wins = 0;

    this.state = 'idle'; // idle | walkForward | walkBack | crouch | jump | dashForward | dashBack | attack | block | hit | guardBreak | knockdown | wakeup | victory | intro
    this.grounded = true;
    this.crouching = false;
    this.jumpType = 'neutral'; // neutral | forward | back
    this.anim = 'idle';
    this.animFrame = 0;
    this.animTimer = 0;
    this.animLocked = false;

    this.currentMoveKey = null;
    this.currentMove = null;
    this.moveFrame = 0;
    this.hasHitCurrentMove = false;
    this.spawnedProjectile = false;

    this.stunTimer = 0;
    this.knockdownTimer = 0;
    this.dashTimer = 0;
    this.invulnTimer = 0;
    this.flashTimer = 0;
    this.flashMax = 6;
    this.flashColor = '#ffffff';
    this.comboCount = 0;
    this.comboTimer = 0;
    this.comboDamage = 0;
    this.lastHitFrame = -99;
    this.isBlocking = false;
    this.blockLow = false;
    this.chargeFrames = 0;
    this.chargeLevel = 0;
    this.isCharging = false;
    this.holdHeavy = false;
    this.spiralTimer = 0;
    this.spiralAngle = 0;
    this.spiralMode = null;
    this.otgHitUsed = false;
    this.projCooldown = 0;
    this.projLastKind = null;
    this.projSpamCount = 0;
    this.projSpamDecayTimer = 0;
    this.guardRegenDelay = 0;
    this.dodgeSpamCount = 0;
    this.dodgeDecayTimer = 0;
    this.recentMoves = [];
    this.avalancheCamX = null;
    this.avalancheCapturedOpp = false;
    this.avalancheTickCount = 0;
    this.avalancheLastTickFrame = -999;
    this.snowCaptured = false;
    this.snowCapturer = null;
    this.snowRollAngle = 0;
    this.snowRollScale = 1;
    this.snowRollOffsetX = 0;
    this.snowRollOffsetY = 0;
    this.jumpSquatTimer = 0;
    this.jumpSquatDirs = null;
    this.fastFalling = false;
    this.tauntTimer = 0;
    this.throwTechWindow = 0;
    this.burstAvailable = true;
    this.pushblockCooldown = 0;
    this._airMoveDir = null;
  }

  get isAttacking() {
    return this.state === 'attack';
  }

  get canAct() {
    return this.state === 'idle' || this.state === 'walkForward' || this.state === 'walkBack' || this.state === 'crouch';
  }

  setAnim(key, restart = false) {
    const fAssets = assets.getFighterAssets(this.def.id);
    const chosen = fAssets?.images[key] ? key : this.fallbackAnim(key);
    if (this.anim !== chosen || restart) {
      this.anim = chosen;
      this.animFrame = 0;
      this.animTimer = 0;
    }
  }

  fallbackAnim(key) {
    const fallbacks = {
      intro: 'idle',
      dashForward: 'walkForward',
      dashBack: 'walkBack',
      guardBreak: 'hitStand',
      ko: 'knockdown',
      wakeup: 'crouch',
      throw: 'heavyPunch',
      hitAirFront: 'hitAir',
      hitAirBack: 'hitAir',
      airKickBack: 'airKickForward',
      airPunch: 'airKickForward',
      selectConfirm: 'victory',
      spotDodge: 'crouch',
      rollDodge: 'dashForward',
      airDodge: 'dashForward',
      // Optional Flow Studio v2 animations (plug in automatically once present in manifest.json)
      parry: 'block',
      parryLow: 'crouchBlock',
      taunt: 'selectConfirm',
      wakeupAttack: 'crouchKick',
      airBlock: 'block',
      pushblock: 'block',
      burst: 'victory',
      run: 'dashForward',
      land: 'crouch',
      turnAround: 'idle',
      otgStomp: 'crouchKick',
      special2_part2: 'special2',
      // Smash V2 <-> legacy bidirectional aliases (so rebuilt V2 fighters use new sheets automatically!)
      lightPunch: 'jabCombo',
      heavyPunch: 'sideTilt',
      lightKick: 'sideTilt',
      heavyKick: 'dashAttack',
      crouchPunch: 'downTilt',
      crouchKick: 'downTilt',
      airPunch: 'neutralAir',
      airAttack: 'forwardAir',
      airKickForward: 'forwardAir',
      airKickBack: 'backAir',
      special1: 'specialNeutral',
      special2: 'specialSide',
      dashForward: 'run',
      crouchBlock: 'block',
      hitCrouch: 'hitStand',
      hitAirFront: 'hitAir',
      hitAirBack: 'hitAir',
      selectIdle: 'idle',
      throw: 'forwardThrow',
      jabCombo: 'lightPunch',
      dashAttack: 'heavyKick',
      sideTilt: 'lightKick',
      upTilt: 'heavyPunch',
      downTilt: 'crouchKick',
      neutralAir: 'airPunch',
      forwardAir: 'airKickForward',
      backAir: 'airKickBack',
      upAir: 'airPunch',
      downAir: 'airKickForward',
      airSpecialNeutral: 'specialNeutral',
      airSpecialSide: 'specialSide',
      airSpecialUp: 'specialUp',
      airSpecialDown: 'specialDown',
      doubleJump: 'flipForward',
      fastFall: 'jump',
      grab: 'throw',
      shieldGrab: 'grab',
      pummel: 'jabCombo',
      forwardThrow: 'throw',
      backThrow: 'throw',
      upThrow: 'throw',
      downThrow: 'throw',
      grabbed: 'hitAir',
      dizzy: 'guardBreak',
      tripped: 'knockdown',
      groundBounce: 'knockdown',
      wallBounce: 'hitAir',
    };
    const imgs = assets.getFighterAssets(this.def.id)?.images;
    const seen = new Set([key]);
    let next = fallbacks[key];
    while (next && !seen.has(next)) {
      if (imgs?.[next]) return next;
      seen.add(next);
      next = fallbacks[next];
    }
    return 'idle';
  }

  getPushbox() {
    const w = this.def.pushboxW || 78;
    const baseH = this.def.pushboxH || 260;
    const h = this.crouching ? Math.round(baseH * 0.64) : this.grounded ? baseH : Math.round(baseH * 0.81);
    return { x: this.x - w / 2, y: this.y - h, w, h };
  }

  getHurtbox(allowOTG = false, ignoreOtgCap = false) {
    if (this.state === 'thrown' || this.invulnTimer > 0) return null;
    if (this.state === 'attack' && this.currentMove?.uninterruptible) return null;
    const hw = this.def.hurtboxW || 104;
    if (this.state === 'knockdown') {
      if (allowOTG && (ignoreOtgCap || !this.otgHitUsed) && this.hp > 0) {
        return { x: this.x - hw * 0.65, y: this.y - 82, w: hw * 1.3, h: 82 };
      }
      return null;
    }
    const standH = this.def.hurtboxH || 318;
    const crouchH = this.def.hurtboxCrouchH || 210;
    if (this.crouching) {
      return { x: this.x - (hw + 4) / 2, y: this.y - crouchH, w: hw + 4, h: crouchH };
    }
    if (!this.grounded) {
      const airH = Math.round(standH * 0.72);
      return { x: this.x - (hw - 6) / 2, y: this.y - Math.round(standH * 0.88), w: hw - 6, h: airH };
    }
    return { x: this.x - hw / 2, y: this.y - standH, w: hw, h: standH };
  }

  getHitbox() {
    if (this.state !== 'attack' || !this.currentMove) return null;
    const m = this.currentMove;
    let hb = m.hitbox || (m.meleeHitbox && this.moveFrame < m.startup + 6 ? m.meleeHitbox : null);
    if (m.type === 'multiSuper' && Array.isArray(m.hitSchedule) && Array.isArray(m.hitboxes)) {
      let activeIdx = -1;
      const win = m.hitWindow ? m.hitWindow - 1 : 5;
      for (let i = 0; i < m.hitSchedule.length; i++) {
        if (this.moveFrame >= m.hitSchedule[i] && this.moveFrame <= m.hitSchedule[i] + win) {
          activeIdx = i;
          break;
        }
      }
      if (activeIdx === -1) return null;
      hb = m.hitboxes[activeIdx] || m.hitbox;
    }
    if (!hb) return null;
    if (this.moveFrame < m.startup || this.moveFrame >= m.startup + m.active) return null;
    if (CHARGEABLE_KEYS.has(this.currentMoveKey) && this.chargeLevel >= 0.35) {
      hb = {
        x: hb.x - 20,
        y: hb.y - 40,
        w: hb.w + 115,
        h: hb.h + 95,
      };
    }
    const x = this.facing === 1 ? this.x + hb.x : this.x - hb.x - hb.w;
    return { x, y: this.y + hb.y, w: hb.w, h: hb.h };
  }

  startMove(moveKey, isEX = false, chargeDir = 'fwd') {
    const isSpecialKey = ['special1', 'special2', 'specialUp', 'specialDown'].includes(moveKey);
    const canEX = isEX && isSpecialKey && this.meter >= GAME_CONFIG.exCost;
    const move = canEX ? getExMoveData(this.def, moveKey) : getMoveData(this.def, moveKey);
    if (!move) return false;
    if (moveKey === 'super' && (this.superMode === 'off' || this.meter < GAME_CONFIG.maxSuper)) return false;

    if (moveKey === 'super') {
      this.meter = 0;
    } else if (canEX) {
      this.meter = Math.max(0, this.meter - GAME_CONFIG.exCost);
      this.flashTimer = 8;
      this.flashMax = 8;
      this.flashColor = '#fde047';
      sound.play('exFlash');
    }

    this.state = 'attack';
    this.currentMoveKey = moveKey;
    this.currentMove = move;
    this.moveFrame = 0;
    this.hasHitCurrentMove = false;
    this.armorHitsUsed = 0;
    this.counterTriggered = false;
    this.spawnedProjectile = false;
    this.spawnedProjectile2 = false;
    this.spawnedHazard = false;
    this.gear2Triggered = false;
    this.cannonballPhase2 = false;
    this.cannonballSplashed = false;
    this.bigBootTriggered = false;
    this.passportStamped = false;
    this.chargeFrames = 0;
    this.chargeHoldFrames = 0;
    this.chargeLevel = 0;
    this.chargeDir = chargeDir || 'fwd';
    this.isCharging = false;
    this._chargeLungeActive = false;
    this._chargeReleased = false;
    this.superHitsDone = new Set();
    this.multiHitsDone = new Set();
    this.spawnedVehicles = new Set();
    this.saberTrail = [];
    this.afterImages = [];
    this.hideOffscreen = false;
    this._superPaceTick = 0;
    this.snowRollAngle = 0;
    this.snowScale = 1;
    this.inCockpit = false;
    if (move.invulnFrames) {
      this.invulnTimer = Math.max(this.invulnTimer, move.invulnFrames);
    }

    // Use custom specialUp/specialDown sprites automatically once uploaded; fall back cleanly until then!
    let animKey = move.anim;
    const fAssets = assets.getFighterAssets(this.def.id);
    if (move.fallbackAnim && !fAssets?.manifest?.animations?.[animKey]) {
      animKey = move.fallbackAnim;
    }
    if (moveKey === 'airAttack') {
      animKey = (this._airMoveDir === 'back' || (!this._airMoveDir && this.jumpType === 'back'))
        ? 'airKickBack'
        : 'airKickForward';
    } else if (moveKey === 'airPunch' && !fAssets?.images?.airPunch) {
      animKey = 'airKickForward';
    }
    this.setAnim(animKey, true);

    if (move.riseVelY) {
      this.vy = move.riseVelY;
      this.grounded = false;
      this.crouching = false;
    }
    if (move.lungeX) {
      this.vx = this.facing * move.lungeX;
    } else if (this.grounded) {
      this.vx = 0;
    }

    if (move.type === 'attack' && !isSpecialKey && !move.riseVelY) {
      sound.play(moveKey === 'heavyPunch' || moveKey === 'heavyKick' || moveKey === 'crouchKick' ? 'whiffHeavy' : 'whiff');
    }
    const deferSpecialSfx = move.type === 'projectile' || move.type === 'superProjectile' || move.id === 'bogeyTantrum' || move.id === 'passportStamp' || move.id === 'millRoar';
    if ((isSpecialKey || moveKey === 'super') && !deferSpecialSfx) {
      sound.play(move.sound || 'whiffHeavy');
    }
    return true;
  }

  tickAnim(dt) {
    const fAssets = assets.getFighterAssets(this.def.id);
    const meta = fAssets?.manifest?.animations?.[this.anim];
    if (!meta) return;

    // For attacks, map anim progress directly to startup / active / recovery phases so contact frames snap cleanly!
    if (this.state === 'attack' && this.currentMove) {
      if (this.isCharging) return;
      const startup = Math.max(0, this.currentMove.startup || 0);
      const active = Math.max(1, this.currentMove.active || 1);
      const recovery = Math.max(0, this.currentMove.recovery || 0);
      const total = Math.max(1, startup + active + recovery);
      if (this._chargeReleased && meta.frames > 6) {
        const pct = Math.min(0.999, Math.max(0, (this.moveFrame - 2) / Math.max(1, total - 2)));
        this.animFrame = 6 + Math.floor(pct * (meta.frames - 6));
        return;
      }
      const n = meta.frames;
      if (n <= 3 || this.currentMove.superKind) {
        const pct = Math.min(0.999, this.moveFrame / total);
        this.animFrame = Math.floor(pct * n);
        return;
      }
      // Phase-synced keyframe mapping:
      // startup -> early windup frames [0 .. sEnd-1]
      // active  -> contact/peak extension frames [sEnd .. aEnd-1]
      // recovery -> follow-through frames [aEnd .. n-1]
      const sEnd = Math.max(1, Math.min(n - 2, Math.round(n * 0.28)));
      const aEnd = Math.max(sEnd + 1, Math.min(n - 1, Math.round(n * 0.62)));
      if (this.moveFrame < startup && startup > 0) {
        const p = Math.min(0.999, this.moveFrame / startup);
        this.animFrame = Math.floor(p * sEnd);
      } else if (this.moveFrame < startup + active) {
        const p = Math.min(0.999, (this.moveFrame - startup) / active);
        this.animFrame = sEnd + Math.floor(p * (aEnd - sEnd));
      } else {
        const p = recovery > 0 ? Math.min(0.999, (this.moveFrame - startup - active) / recovery) : 0.999;
        this.animFrame = Math.min(n - 1, aEnd + Math.floor(p * (n - aEnd)));
      }
      return;
    }

    this.animTimer += dt;
    let fps = meta.fps || 10;
    if (this.state === 'knockdown') {
      fps = this.hp <= 0 ? 16 : 30; // Punchy readable knockdown slam; dramatic slow-mo on K.O.
    } else if (this.anim === 'wakeup') {
      fps = 22;
    } else if (this.anim === 'hitAir' || this.anim === 'hitAirFront') {
      fps = 18;
    } else {
      fps = Math.min(fps, 14);
    }
    const frameDur = 1 / fps;
    while (this.animTimer >= frameDur) {
      this.animTimer -= frameDur;
      if (this.animFrame < meta.frames - 1) {
        this.animFrame++;
      } else if (meta.loop) {
        this.animFrame = 0;
      }
    }
  }
}

export class FightingEngine {
  constructor(canvas, inputManager, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.input = inputManager;
    this.cb = callbacks; // { onPhaseChange, onMatchEnd, onHudUpdate, onPause }

    this.mode = 'arcade'; // 'arcade' | 'versus' | 'training' | 'demo'
    this.difficulty = 'normal';
    this.stage = STAGES[0];
    this.roundNumber = 1;
    this.roundTime = GAME_CONFIG.roundTime;
    this.timeAccum = 0;

    this.phase = 'idle'; // 'idle' | 'intro' | 'roundCall' | 'fight' | 'koSlow' | 'roundOver' | 'matchOver'
    this.phaseTimer = 0;
    this.bannerText = '';
    this.bannerSub = '';
    this.bannerColor = '#ffd43b';
    this.firstHitClaimed = false;

    this.p1 = null;
    this.p2 = null;
    this.ai1 = new FighterAI('demo');
    this.ai2 = new FighterAI('normal');

    this.projectiles = [];
    this.sebBalls = [];
    this.hazards = [];
    this.hwVehicles = [];
    this.superEffects = [];
    this.particles = [];
    this.callouts = [];
    this.ambient = [];
    this.destructibles = [];
    this.reactionProps = [];

    this.hitstop = 0;
    this.superFlashTimer = 0;
    this.superFlashOwner = null;
    this.heavyCutIn = null;
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.cameraZoom = 1;
    this.cameraX = GAME_CONFIG.width / 2;
    this.slowMoCounter = 0;

    // Training Mode options
    this.training = {
      showHitboxes: true,
      infiniteHp: true,
      infiniteSuper: false,
      dummyMode: 'stand', // 'stand' | 'crouch' | 'block' | 'jump' | 'cpu'
      lastMoveData: null,
      lastHitDmg: 0,
      maxCombo: 0,
    };

    this.paused = false;
    this.frameCount = 0;
  }

  get worldWidth() {
    return this.stage?.worldWidth || GAME_CONFIG.width;
  }

  get stageLeft() {
    return this.stage?.stageLeft ?? GAME_CONFIG.stageLeft;
  }

  get stageRight() {
    return this.stage?.stageRight ?? GAME_CONFIG.stageRight;
  }

  get stageCenterX() {
    return this.stage?.centerX ?? this.worldWidth / 2;
  }

  getAvalancheMeta(m) {
    const rollStart = m?.rollStart ?? 48;
    const rollEnd = m?.rollEnd ?? 466;
    const totalF = m ? ((m.startup || 0) + (m.active || 0) + (m.recovery || 0)) : 538;
    return { rollStart, rollEnd, totalF };
  }

  isInAvalancheRoll(f) {
    if (!f || f.state !== 'attack' || f.currentMove?.superKind !== 'avalancheDisaster') return false;
    const { rollStart, rollEnd } = this.getAvalancheMeta(f.currentMove);
    return f.moveFrame >= rollStart && f.moveFrame < rollEnd;
  }

  canCastNormalProjectile(f, moveKey, wantEX) {
    const isSpecialKey = ['special1', 'special2', 'specialUp', 'specialDown'].includes(moveKey);
    if (!isSpecialKey) return true;
    const willEX = wantEX && f.meter >= GAME_CONFIG.exCost;
    if (willEX) return true; // EX projectiles bypass normal cap & cooldown
    const move = getMoveData(f.def, moveKey);
    if (!move || move.type !== 'projectile' || !move.projectile) return true;
    if ((f.projCooldown || 0) > 0) return false;
    const hasActiveNormal = this.projectiles.some((pr) =>
      pr.owner === f.slot &&
      !pr.reflected &&
      !pr.def?.isEX &&
      !pr.def?.isSuperProp &&
      pr.kind !== 'paniniSticker' &&
      pr.kind !== 'superStar' &&
      pr.kind !== 'paulItem'
    );
    return !hasActiveNormal;
  }

  applyNormalProjExitCooldown(pr) {
    if (!pr || pr.reflected || pr.def?.isEX || pr.def?.isSuperProp) return;
    if (pr.kind === 'paniniSticker' || pr.kind === 'superStar' || pr.kind === 'paulItem') return;
    const ownerF = pr.owner === 1 ? this.p1 : this.p2;
    if (ownerF) ownerF.projCooldown = Math.max(ownerF.projCooldown || 0, 18);
  }

  releaseSnowCaptured(opp, attacker, launchDir, isKO = false) {
    if (!opp || !opp.snowCaptured) return;
    opp.snowCaptured = false;
    opp.snowCapturer = null;
    opp.hideOffscreen = false;
    opp.throwData = null;
    opp.snowRollAngle = 0;
    opp.snowRollScale = 1;
    opp.snowRollOffsetX = 0;
    opp.snowRollOffsetY = 0;
    const dir = launchDir || (attacker ? (opp.x >= attacker.x ? 1 : -1) : 1);
    const minX = this.stageLeft + 90;
    const maxX = this.stageRight - 90;
    let outX = opp.x;
    if (attacker && Math.abs(outX - attacker.x) < 120) {
      outX = attacker.x + dir * 130;
    }
    opp.x = Math.max(minX, Math.min(maxX, outX));
    opp.y = this.stage.floorY - 95;
    opp.grounded = false;
    opp.state = isKO ? 'knockdown' : 'hit';
    opp.stunTimer = isKO ? 0 : 48;
    opp.knockdownTimer = isKO ? 90 : 0;
    opp.vx = dir * 480;
    opp.vy = isKO ? -620 : -720;
    opp.invulnTimer = 0;
    if (attacker) {
      opp.facing = opp.x <= attacker.x ? 1 : -1;
      attacker.avalancheCapturedOpp = false;
    }
    opp.setAnim(isKO ? 'ko' : 'hitAir', true);
  }

  startMatch({ mode, p1Id, p2Id, stageId, difficulty = 'normal', roundTime = 99, maxWins = GAME_CONFIG.maxWins, superMode = 'normal' }) {
    this.mode = mode;
    this.difficulty = difficulty;
    this.roundTime = roundTime;
    this.maxWins = Math.max(1, Math.min(5, Number(maxWins) || GAME_CONFIG.maxWins));
    this.superMode = superMode === 'infinite' || superMode === 'off' ? superMode : 'normal';
    this.stage = STAGES.find((s) => s.id === stageId) || STAGES[0];
    const p1Def = FIGHTERS.find((f) => f.id === p1Id) || FIGHTERS[0];
    const p2Def = FIGHTERS.find((f) => f.id === p2Id) || FIGHTERS[1];
    const isMirror = p1Def.id === p2Def.id;

    this.p1 = new Fighter(p1Def, 1, 370, 1, mode === 'demo', false);
    this.p2 = new Fighter(p2Def, 2, 910, -1, mode !== 'versus', isMirror);
    this.p1.superMode = this.superMode;
    this.p2.superMode = this.superMode;
    this.ai1 = new FighterAI('demo');
    this.ai2 = new FighterAI(mode === 'demo' ? 'demo' : difficulty);

    this.roundNumber = 1;
    this.initAmbient();
    this.startRound(true);
    this.paused = false;
    this.input.captureGameKeys = mode !== 'demo';
    sound.startBgm(this.stage.id);
  }

  stopMatch() {
    this.phase = 'idle';
    this.input.captureGameKeys = false;
  }

  initAmbient() {
    this.ambient = [];
    for (let i = 0; i < 24; i++) {
      this.ambient.push({
        x: Math.random() * GAME_CONFIG.width,
        y: Math.random() * GAME_CONFIG.height,
        r: 1.5 + Math.random() * 2.5,
        vy: -12 - Math.random() * 28,
        vx: -8 + Math.random() * 16,
        a: 0.15 + Math.random() * 0.35,
      });
    }
  }

  startRound(first = false) {
    const floor = this.stage.floorY;
    const cx = this.stageCenterX;
    for (const [f, x, dir] of [[this.p1, cx - 260, 1], [this.p2, cx + 260, -1]]) {
      f.x = x;
      f.y = floor;
      f.vx = 0;
      f.vy = 0;
      f.facing = dir;
      f.stageLeft = this.stageLeft;
      f.stageRight = this.stageRight;
      f.hp = f.def.maxHp;
      f.displayHp = f.def.maxHp;
      f.guard = GAME_CONFIG.maxGuard;
      if (first) f.meter = this.mode === 'training' && this.training.infiniteSuper ? GAME_CONFIG.maxSuper : 0;
      f.grounded = true;
      f.crouching = false;
      f.state = first ? 'intro' : 'idle';
      f.setAnim(first ? 'intro' : 'idle', true);
      f.stunTimer = 0;
      f.knockdownTimer = 0;
      f.invulnTimer = 0;
      f.comboCount = 0;
      f.comboTimer = 0;
      f.comboDamage = 0;
      f.currentMove = null;
      f.currentMoveKey = null;
      f.hasHitCurrentMove = false;
      f.spawnedProjectile = false;
      f.spawnedProjectile2 = false;
      f.justBlockTimer = 0;
      f.prevBackHeld = false;
      f.pendingWallBounce = false;
      f.wallBounceUsed = false;
      f.airJumpsLeft = f.def.doubleJump ? 1 : 0;
      f.airDashLeft = f.def.airDash ? 1 : 0;
      f.upGraceTimer = 0;
      f.slowTimer = 0;
      f.gear2Timer = 0;
      f.gear2Max = 360;
      f.gear2Triggered = false;
      f.bigBootTriggered = false;
      f.chargeHoldFrames = 0;
      f.spiralMode = null;
      f.multiHitsDone = new Set();
      f.paniniQueue = null;
      f.throwData = null;
      f.heldBomb = null;
      f.holdData = null;
      f.grabbedBy = null;
      f.saberTrail = [];
      f.afterImages = [];
      f.hideOffscreen = false;
      f.hiddenForBakedThrow = false;
      f._superPaceTick = 0;
      f.superHitsDone = null;
      f.spawnedVehicles = null;
      f.otgHitUsed = false;
      f.beamAlpha = 1;
      f.projCooldown = 0;
      f.projLastKind = null;
      f.projSpamCount = 0;
      f.projSpamDecayTimer = 0;
      f.guardRegenDelay = 0;
      f.dodgeSpamCount = 0;
      f.dodgeDecayTimer = 0;
      f.wakeupDelayUsed = 0;
      f.recentMoves = [];
      f.avalancheCamX = null;
      f.avalancheCapturedOpp = false;
      f.avalancheTickCount = 0;
      f.avalancheLastTickFrame = -999;
      f.avalancheOppDmg = 0;
      f.snowCaptured = false;
      f.snowCapturer = null;
      f.snowRollAngle = 0;
      f.snowRollScale = 1;
      f.snowRollOffsetX = 0;
      f.snowRollOffsetY = 0;
      f.jumpSquatTimer = 0;
      f.jumpSquatDirs = null;
      f.fastFalling = false;
      f.tauntTimer = 0;
      f.throwTechWindow = 0;
      f.burstAvailable = true;
      f.pushblockCooldown = 0;
      f._airMoveDir = null;
    }

    this.projectiles = [];
    this.sebBalls = [];
    this.hazards = [];
    this.hwVehicles = [];
    this.superEffects = [];
    this.particles = [];
    this.callouts = [];
    this.hitstop = 0;
    this.superFlashTimer = 0;
    this.heavyCutIn = null;
    this.destructibles = (this.stage?.destructibles || []).map((d) => ({
      ...d,
      hp: d.hp ?? 2,
      maxHp: d.hp ?? 2,
      state: 0,
      shakeTimer: 0,
    }));
    this.reactionProps = (this.stage?.reactionProps || []).map((rp) => ({
      ...rp,
      rattleTimer: 0,
      rattleAmp: 0,
    }));
    this.shakeTimer = 0;
    this.shakeMaxTimer = 1;
    this.shakeIntensity = 0;
    this.cameraZoom = this.stage.baseZoom || 1;
    this.cameraX = cx;
    this.timeLeft = this.roundTime;
    this.timeAccum = 0;
    this.firstHitClaimed = false;
    this.input.clearAll();
    this.ai1.reset();
    this.ai2.reset();

    if (this.mode === 'training') {
      this.phase = 'fight';
      this.bannerText = '';
      this.bannerSub = '';
      this.p1.state = 'idle';
      this.p2.state = 'idle';
      this.p1.setAnim('idle', true);
      this.p2.setAnim('idle', true);
      return;
    }

    this.phase = 'roundCall';
    this.phaseTimer = first ? 78 : 66;
    const targetWins = this.maxWins || GAME_CONFIG.maxWins;
    const isFinal = this.p1.wins === targetWins - 1 && this.p2.wins === targetWins - 1;
    this.bannerText = isFinal ? 'FINAL ROUND' : `ROUND ${this.roundNumber}`;
    this.bannerSub = this.stage.name;
    this.bannerColor = '#ffd43b';
    {
      const roundKey = `round${Math.max(1, Math.min(3, this.roundNumber))}`;
      sound.play('roundBell');
      sound.play(roundKey);
    }
  }

  step() {
    if (this.phase === 'idle' || this.paused) return;
    this.frameCount++;

    // Update ambient stage particles always
    for (const a of this.ambient) {
      a.x += a.vx * GAME_CONFIG.fixedDt;
      a.y += a.vy * GAME_CONFIG.fixedDt;
      if (a.y < -10) {
        a.y = GAME_CONFIG.height + 10;
        a.x = Math.random() * GAME_CONFIG.width;
      }
      if (a.x < -10) a.x = GAME_CONFIG.width + 10;
      if (a.x > GAME_CONFIG.width + 10) a.x = -10;
    }

    // Tick optional heavy-hit cut-in & stage prop visual timers (zero-cost when inactive/empty)
    if (this.heavyCutIn) {
      this.heavyCutIn.timer--;
      if (this.heavyCutIn.timer <= 0) this.heavyCutIn = null;
    }
    for (const d of this.destructibles) {
      if (d.shakeTimer > 0) d.shakeTimer--;
    }
    if (this.pitchCheerTimer > 0) this.pitchCheerTimer--;
    for (const rp of this.reactionProps) {
      if (rp.rattleTimer > 0) {
        rp.rattleTimer--;
        if (rp.rattleTimer === 0) rp.rattleAmp = 0;
      }
    }

    // Sample keyboard & gamepad every frame even during hitstop/superFlash so inputs are never dropped
    if (this.phase === 'fight') {
      const twoP = this.mode === 'versus';
      this.input.update(twoP, this.p1.facing, this.p2.facing);
    }

    // Super flash cinematic freeze
    if (this.superFlashTimer > 0) {
      this.superFlashTimer--;
      this.updateParticles();
      return;
    }

    // KO slow-motion cadence (wait for airborne/thrown loser to land cleanly before ending round!)
    if (this.phase === 'koSlow') {
      this.slowMoCounter++;
      this.phaseTimer--;
      const loser = this.p1.hp <= 0 ? this.p1 : this.p2;
      if (this.phaseTimer <= 0 && (!loser.grounded || loser.state === 'thrown') && this.slowMoCounter < 240) {
        this.phaseTimer = 1;
      }
      this.koAge = (this.koAge || 0) + 1;
      const baseZ = this.stage.baseZoom || 1;
      this.cameraZoom += (baseZ * 1.13 - this.cameraZoom) * 0.06;
      const p1Av = this.isInAvalancheRoll(this.p1) && this.p1.avalancheCamX != null;
      const p2Av = this.isInAvalancheRoll(this.p2) && this.p2.avalancheCamX != null;
      const rawMidX = p1Av && p2Av
        ? (this.p1.avalancheCamX + this.p2.avalancheCamX) * 0.5
        : p1Av
          ? this.p1.avalancheCamX
          : p2Av
            ? this.p2.avalancheCamX
            : ((this.p1.hideOffscreen && this.p1.avalancheCamX != null ? this.p1.avalancheCamX : this.p1.x)
               + (this.p2.hideOffscreen && this.p2.avalancheCamX != null ? this.p2.avalancheCamX : this.p2.x)) * 0.5;
      const W = GAME_CONFIG.width;
      const midX = this.worldWidth > W
        ? Math.max(W / 2 / baseZ, Math.min(this.worldWidth - W / 2 / baseZ, rawMidX))
        : Math.max(540, Math.min(740, rawMidX));
      this.cameraX += (midX - this.cameraX) * 0.08;
      if (this.slowMoCounter % 3 !== 0 && this.phaseTimer > 0) {
        this.updateParticles();
        return;
      }
      if (this.phaseTimer <= 0) {
        this.finishRound();
      }
    } else {
      const baseZ = this.stage.baseZoom || 1;
      this.cameraZoom += (baseZ - this.cameraZoom) * 0.1;
      const p1Av = this.isInAvalancheRoll(this.p1);
      const p2Av = this.isInAvalancheRoll(this.p2);
      const midX = p1Av && p2Av
        ? ((this.p1.avalancheCamX ?? this.p1.x) + (this.p2.avalancheCamX ?? this.p2.x)) * 0.5
        : p1Av
          ? (this.p1.avalancheCamX ?? this.p2.x)
          : p2Av
            ? (this.p2.avalancheCamX ?? this.p1.x)
            : (this.p1.x + this.p2.x) * 0.5;
      const W = GAME_CONFIG.width;
      const targetCam = this.worldWidth > W
        ? Math.max(W / 2, Math.min(this.worldWidth - W / 2, midX))
        : Math.max(540, Math.min(740, midX));
      this.cameraX += (targetCam - this.cameraX) * 0.14;
    }

    // Hitstop freeze frames (classic punchy impact!)
    if (this.hitstop > 0) {
      this.hitstop--;
      if (this.shakeTimer > 0) {
        this.shakeTimer--;
        if (this.shakeTimer === 0) this.shakeIntensity = 0;
      }
      this.updateParticles();
      return;
    }

    if (this.shakeTimer > 0) {
      this.shakeTimer--;
      if (this.shakeTimer === 0) this.shakeIntensity = 0;
    }

    // Phase timers
    if (this.phase === 'roundCall') {
      this.phaseTimer--;
      this.p1.tickAnim(GAME_CONFIG.fixedDt);
      this.p2.tickAnim(GAME_CONFIG.fixedDt);
      if (this.phaseTimer === 24) {
        this.bannerText = 'FIGHT!';
        this.bannerSub = '';
        this.bannerColor = '#ff6b6b';
        sound.play('fightCall');
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'fight';
        this.bannerText = '';
        this.bannerSub = '';
        this.p1.state = 'idle';
        this.p2.state = 'idle';
        this.p1.setAnim('idle');
        this.p2.setAnim('idle');
      }
      this.updateParticles();
      return;
    }

    const tickBrittVictoryFlash = (f) => {
      if (f.def.id === 'britt' && f.state === 'victory' && f.anim === 'victory') {
        if (f.animFrame === 2 && !f._brittFlashPlayed) {
          f._brittFlashPlayed = true;
          sound.play('cameraFlash');
          this.spawnSpark(f.x + f.facing * 26, f.y - 210, 'flash');
        } else if (f.animFrame !== 2) {
          f._brittFlashPlayed = false;
        }
      }
    };

    if (this.phase === 'roundOver') {
      this.phaseTimer--;
      for (const f of [this.p1, this.p2]) {
        if (f.state === 'victory' && Math.abs(f.vx) > 20) {
          f.vx *= 0.94;
          if (this.frameCount % 3 === 0) this.spawnDust(f.x - f.facing * 12, f.y, 1);
        }
      }
      this.updateFighterPhysics(this.p1);
      this.updateFighterPhysics(this.p2);
      for (const f of [this.p1, this.p2]) {
        if (f.flashTimer > 0) f.flashTimer--;
        if (f.afterImages && f.afterImages.length) {
          for (let ai = f.afterImages.length - 1; ai >= 0; ai--) {
            f.afterImages[ai].life--;
            if (f.afterImages[ai].life <= 0) f.afterImages.splice(ai, 1);
          }
        }
      }
      this.p1.tickAnim(GAME_CONFIG.fixedDt);
      this.p2.tickAnim(GAME_CONFIG.fixedDt);
      tickBrittVictoryFlash(this.p1);
      tickBrittVictoryFlash(this.p2);
      this.updateParticles();
      if (this.phaseTimer <= 0) {
        const targetWins = this.maxWins || GAME_CONFIG.maxWins;
        if (this.p1.wins >= targetWins || this.p2.wins >= targetWins) {
          this.phase = 'matchOver';
          const winner = this.p1.wins >= targetWins ? this.p1 : this.p2;
          const loser = winner === this.p1 ? this.p2 : this.p1;
          if (this.mode !== 'demo') {
            sound.stopBgm();
            sound.play('victory');
            if (winner.def.id === 'sebastian') sound.play('golfClap');
          }
          this.cb.onMatchEnd?.({ winner, loser, mode: this.mode, stage: this.stage });
        } else {
          this.roundNumber++;
          this.startRound(false);
        }
      }
      return;
    }

    if (this.phase === 'matchOver') {
      this.p1.tickAnim(GAME_CONFIG.fixedDt);
      this.p2.tickAnim(GAME_CONFIG.fixedDt);
      tickBrittVictoryFlash(this.p1);
      tickBrittVictoryFlash(this.p2);
      this.updateParticles();
      return;
    }

    // Active fighting! (Inputs already sampled before hitstop/superFlash early returns)

    // Match super rule (normal | infinite | off)
    if (this.superMode === 'infinite') {
      this.p1.meter = GAME_CONFIG.maxSuper;
      this.p2.meter = GAME_CONFIG.maxSuper;
    } else if (this.superMode === 'off') {
      this.p1.meter = 0;
      this.p2.meter = 0;
    }

    // Training auto-heal & infinite super
    if (this.mode === 'training') {
      if (this.training.infiniteHp) {
        if (this.p1.state === 'idle' && this.p1.hp < this.p1.def.maxHp) {
          this.p1.hp = Math.min(this.p1.def.maxHp, this.p1.hp + 20);
        }
        if (this.p2.state === 'idle' && this.p2.hp < this.p2.def.maxHp) {
          this.p2.hp = Math.min(this.p2.def.maxHp, this.p2.hp + 25);
        }
      }
      if (this.training.infiniteSuper) {
        this.p1.meter = GAME_CONFIG.maxSuper;
      }
    }

    // Round countdown timer (infinite in training)
    if (this.phase === 'fight' && this.mode !== 'training') {
      this.timeAccum += GAME_CONFIG.fixedDt;
      if (this.timeAccum >= 1) {
        this.timeAccum -= 1;
        this.timeLeft = Math.max(0, this.timeLeft - 1);
        if (this.timeLeft <= 0) {
          this.resolveTimeOver();
          return;
        }
      }
    }

    // Update fighter facings when grounded and neutral
    this.updateFacing(this.p1, this.p2);
    this.updateFacing(this.p2, this.p1);

    // Control fighters
    if (this.phase === 'fight') {
      const p1Ctrl = this.p1.isCpu ? this.ai1.think(this.p1, this.p2, this.projectiles, null, this.hazards) : this.readHuman(this.input.p1, this.p1);
      const p2Ctrl = this.p2.isCpu
        ? this.ai2.think(this.p2, this.p1, this.projectiles, this.mode === 'training' ? this.training.dummyMode : null, this.hazards)
        : this.readHuman(this.input.p2, this.p2);

      this.applyControl(this.p1, this.p2, p1Ctrl);
      this.applyControl(this.p2, this.p1, p2Ctrl);
    }

    // Update state machines & physics
    this.updateFighterState(this.p1, this.p2);
    this.updateFighterState(this.p2, this.p1);
    this.updateFighterPhysics(this.p1);
    this.updateFighterPhysics(this.p2);
    this.resolvePushboxes();

    // Update projectiles, ricocheting golf-ball barrage, Hot Wheels stampede vehicles & collisions
    this.updateProjectiles();
    this.updateSebBalls();
    this.updateHazards();
    this.updateHotWheels();
    for (let i = this.superEffects.length - 1; i >= 0; i--) {
      const fx = this.superEffects[i];
      fx.life--;
      if (fx.trackFighter) {
        fx.facing = fx.trackFighter.facing;
        fx.x = fx.trackFighter.x + fx.facing * (fx.offX || 0);
        fx.y = fx.trackFighter.y + (fx.offY || 0);
      } else {
        if (fx.vx) fx.x += fx.vx * GAME_CONFIG.fixedDt;
        if (fx.vy) fx.y += fx.vy * GAME_CONFIG.fixedDt;
      }
      if (fx.life <= 0) this.superEffects.splice(i, 1);
    }
    if (!this.checkAttackClash(this.p1, this.p2)) {
      this.checkMeleeHits(this.p1, this.p2);
      this.checkMeleeHits(this.p2, this.p1);
    }

    // Animations & trailing HP bars
    for (const f of [this.p1, this.p2]) {
      if (f.pushblockCooldown > 0) f.pushblockCooldown--;
      if (!f.currentMove?.superSequence && f.currentMove?.superKind !== 'packingLight' && f.currentMove?.superKind !== 'phasersToBrick' && f.currentMove?.superKind !== 'boxBoxPitStop' && f.currentMove?.superKind !== 'foreBuggyBlitz' && f.currentMove?.superKind !== 'batterBlitzComet' && f.currentMove?.superKind !== 'biggerRodSuper') {
        f.tickAnim(GAME_CONFIG.fixedDt);
      }
      if (f.displayHp > f.hp) {
        f.displayHp = Math.max(f.hp, f.displayHp - 5.5);
      } else {
        f.displayHp = f.hp;
      }
      if (f.flashTimer > 0) f.flashTimer--;
      if (f.afterImages && f.afterImages.length) {
        for (let ai = f.afterImages.length - 1; ai >= 0; ai--) {
          f.afterImages[ai].life--;
          if (f.afterImages[ai].life <= 0) f.afterImages.splice(ai, 1);
        }
      }
      if (f.invulnTimer > 0) f.invulnTimer--;
      if (f.comboTimer > 0) {
        f.comboTimer--;
        if (f.comboTimer === 0) {
          f.comboCount = 0;
          f.comboDamage = 0;
        }
      }
      if (f.dodgeDecayTimer > 0) {
        f.dodgeDecayTimer--;
        if (f.dodgeDecayTimer === 0) f.dodgeSpamCount = 0;
      }
      if (f.guardRegenDelay > 0) f.guardRegenDelay--;
      if (f.shieldActive && f.state === 'block' && f.grounded) {
        f.guard = Math.max(0, f.guard - 0.36);
        f.guardRegenDelay = Math.max(f.guardRegenDelay, 75);
        if (f.guard <= 0) {
          f.shieldActive = false;
          f.isBlocking = false;
          f.state = 'guardBreak';
          f.stunTimer = 58;
          f.setAnim('guardBreak', true);
          this.spawnCallout(f.x, f.y - 240, 'SHIELD BREAK!', '#ef4444', 1.15);
          sound.play('guardBreak');
          this.cb.onRumble?.(f.slot, 0.9, 1.0, 260);
        }
      } else if (f.state !== 'block' && f.guardRegenDelay === 0 && f.guard < GAME_CONFIG.maxGuard) {
        f.guard = Math.min(GAME_CONFIG.maxGuard, f.guard + 0.15);
      }
    }

    this.updateParticles();

    // Check KO
    if (this.phase === 'fight' && (this.p1.hp <= 0 || this.p2.hp <= 0)) {
      this.triggerKO();
    }
  }

  readHuman(inp, f) {
    const dirs = inp.getRelativeDirs(f.facing);
    const dash = inp.consumeDash();
    const canJumpNow = (f.canAct && f.grounded) || (!f.grounded && f.def.doubleJump && f.airJumpsLeft > 0 && f.state !== 'hit' && f.state !== 'thrown' && f.state !== 'attack');
    const jumpTap = canJumpNow ? inp.consume('jump') : false;
    let action = null;

    // Smash controls: LB+RB = Super, Y = Special (hold/LT/RT = EX), LB/RB = Throw, B = Attack (dir mix, hold = Charge!)
    const tryList = ['super', 's1', 'throw', 'atk'];
    for (const a of tryList) {
      if (inp.peek(a)) {
        const airborneOk = a === 'atk' || a === 's1';
        const canBufferNow = f.canAct || (f.isAttacking && f.hasHitCurrentMove) || (!f.grounded && airborneOk);
        if (canBufferNow) {
          inp.consume(a);
          action = a;
          break;
        }
      }
    }
    return {
      dirs,
      action,
      dash,
      holdHeavy: !!inp.pressed.atk,
      holdSpecial: !!inp.pressed.s1,
      ex: !!inp.exHeld,
      shield: !!inp.shieldHeld,
      shieldTap: !!inp.shieldJustPressed,
      jumpTap,
      downTap: !!inp.downJustPressed,
      leftTap: !!inp.leftJustPressed,
      rightTap: !!inp.rightJustPressed,
      upTap: !!inp.upJustPressed,
      tauntTap: !!inp?.tauntJustPressed,
      fromHuman: true,
    };
  }

  updateFacing(f, opp) {
    if (f.grounded && f.canAct) {
      f.facing = opp.x >= f.x ? 1 : -1;
    }
  }

  resolveActionKey(f, action, dirs) {
    if (!action) return null;
    if (action === 'super') return 'super';
    if (action === 's1') return getDirectionalSpecialKey(f.def, dirs);
    if (action === 's2') return 'special2'; // Internal AI fallback alias if ever passed
    if (action === 'throw') return 'throw';
    if (!f.grounded) {
      if (action === 'atk') {
        if (dirs.up) { f._airMoveDir = 'up'; return 'upAir'; }
        if (dirs.down) { f._airMoveDir = 'down'; return 'downAir'; }
        if (dirs.back) { f._airMoveDir = 'back'; return 'backAir'; }
        if (dirs.forward) { f._airMoveDir = 'forward'; return 'forwardAir'; }
        f._airMoveDir = 'neutral';
        return 'neutralAir';
      }
      return 'airAttack';
    }
    if (action === 'atk') {
      // Running Dash Attack when attacking mid-sprint!
      if (f.state === 'dashForward') return 'dashAttack';
      const chaining = f.state === 'attack' && f.hasHitCurrentMove;
      if (dirs.up) return 'upTilt';
      if (dirs.down) {
        return (chaining && f.currentMoveKey === 'downTilt') ? 'crouchKick' : 'downTilt';
      }
      if (dirs.forward || dirs.back) {
        return (chaining && f.currentMoveKey === 'sideTilt') ? 'heavyKick' : 'sideTilt';
      }
      // Smash 3-hit neutral jab -> combo into tilt finisher!
      if (chaining) {
        if (f.currentMoveKey === 'jabCombo' || f.currentMoveKey === 'lightPunch') return 'sideTilt';
        if (f.currentMoveKey === 'sideTilt' || f.currentMoveKey === 'lightKick') return 'upTilt';
        if (f.currentMoveKey === 'heavyPunch') return 'heavyKick';
      }
      return 'jabCombo';
    }
    if (dirs.down) {
      if (action === 'lp' || action === 'hp') return 'crouchPunch';
      if (action === 'lk' || action === 'hk') return 'crouchKick';
    }
    if (action === 'lp') return 'lightPunch';
    if (action === 'hp') return 'heavyPunch';
    if (action === 'lk') return 'lightKick';
    if (action === 'hk') return 'heavyKick';
    return action;
  }

  applyControl(f, opp, ctrl) {
    const { dirs, action, dash } = ctrl;
    const wantEX = !!ctrl.ex;
    const chargeDir = dirs.up ? 'up' : dirs.down ? 'down' : (dirs.forward || dirs.back) ? 'fwd' : 'neutral';
    f.holdHeavy = !!ctrl.holdHeavy;
    f._fromHuman = !!ctrl.fromHuman;
    f._liveChargeDir = chargeDir;
    f.isBlocking = false;
    f.blockLow = false;
    f.shieldActive = false;

    const humanInp = ctrl.fromHuman ? (f.slot === 1 ? this.input.p1 : this.input.p2) : null;

    // Interactive Grab: locked while held, or steer hold/pummel/4-way throw while holding!
    if (f.state === 'grabbed') return;
    if (f.state === 'holding') {
      this.updateGrabHold(f, opp, ctrl);
      return;
    }

    // Once-per-round Burst / Combo Breaker: Throw during grounded or airborne hitstun (0 HP cost!)
    if (f.state === 'hit' && f.burstAvailable && f.hp > 0 && ctrl.fromHuman && humanInp?.peek?.('throw')) {
      humanInp.consume('throw');
      f.burstAvailable = false;
      f.stunTimer = 0;
      f.spiralTimer = 0;
      f.spiralAngle = 0;
      f.spiralMode = null;
      f.fastFalling = false;
      f.pendingWallBounce = false;
      f.invulnTimer = 28;
      f.state = f.grounded ? 'idle' : 'jump';
      if (!f.grounded) f.vy = Math.min(f.vy, -320);
      f.vx = 0;
      if (assets.getFighterAssets(f.def.id)?.images?.burst) {
        f.setAnim('burst', true);
      } else {
        f.setAnim(f.grounded ? 'idle' : 'jump', true);
      }
      if (opp && Math.abs(opp.x - f.x) <= 360 && opp.hp > 0) {
        const pushDir = opp.x >= f.x ? 1 : -1;
        opp.vx = pushDir * 780;
        opp.vy = -420;
        opp.grounded = false;
        if (!(opp.state === 'attack' && opp.currentMove?.uninterruptible)) {
          opp.state = 'hit';
          opp.currentMove = null;
          opp.currentMoveKey = null;
          opp.stunTimer = 28;
          opp.setAnim('hitAir', true);
        }
      }
      this.hitstop = 10;
      this.triggerShake(12, 14);
      this.spawnOptionalVfx('burstRing', f.x, f.y - 150, { size: 320, life: 20, grow: true });
      this.particles.push({ kind: 'ring', x: f.x, y: f.y - 150, r: 44, vr: 26, life: 20, maxLife: 20, color: '#38bdf8' });
      this.particles.push({ kind: 'ring', x: f.x, y: f.y - 150, r: 28, vr: 18, life: 16, maxLife: 16, color: '#ffffff' });
      for (let i = 0; i < 14; i++) {
        const ang = (Math.PI * 2 * i) / 14;
        this.particles.push({
          x: f.x,
          y: f.y - 150,
          vx: Math.cos(ang) * (240 + Math.random() * 180),
          vy: Math.sin(ang) * (200 + Math.random() * 160),
          r: 5 + Math.random() * 4,
          life: 18,
          maxLife: 18,
          color: i % 2 === 0 ? '#38bdf8' : '#fef08a',
          streak: true,
        });
      }
      this.spawnCallout(f.x, f.y - 295, 'BURST!', '#38bdf8', 1.32);
      sound.play('exFlash');
      if (ctrl.fromHuman) this.cb.onRumble?.(f.slot, 0.7, 0.85, 160);
      return;
    }

    // Late-frame taunt cancel so players stay responsive
    if (f.state === 'taunt' && f.tauntTimer <= 12 && (action || ctrl.jumpTap || ctrl.shield || dash !== 0 || dirs.forward || dirs.back || dirs.down)) {
      f.tauntTimer = 0;
      f.state = 'idle';
      f.setAnim('idle');
    }

    // Tap-only height-matched Parry window (physical strikes only): 8F on fresh Shield tap for humans, 6F Back tap for CPU!
    if (f.parryCooldown > 0) f.parryCooldown--;
    const parryTap = ctrl.fromHuman ? !!ctrl.shieldTap : (dirs.back && !f.prevBackHeld);
    if (parryTap && !f.parryCooldown) {
      f.justBlockTimer = ctrl.fromHuman ? 8 : 6;
      f.blockLow = !!dirs.down;
      f.parryCooldown = 14;
    } else if (f.justBlockTimer > 0) {
      f.justBlockTimer--;
    }
    f.prevBackHeld = !!dirs.back;

    // Handle combo cancel windows during an attack that already connected!
    if (f.state === 'attack' && f.hasHitCurrentMove && action) {
      const moveKey = this.resolveActionKey(f, action, dirs);
      const canCancel = f.currentMove?.canCancelInto || [];
      const isDirSpecial = moveKey === 'specialUp' || moveKey === 'specialDown';
      const allowCancel = canCancel.includes(moveKey) || (isDirSpecial && (canCancel.includes('special1') || canCancel.includes('special2')));
      if (moveKey && allowCancel) {
        if (this.canCastNormalProjectile(f, moveKey, wantEX) && f.startMove(moveKey, wantEX, chargeDir)) {
          if (moveKey === 'super') this.triggerSuperFlash(f);
          else if (f.currentMove?.isEX) this.triggerExBurst(f);
          return;
        }
      }
    }

    // Exclusive Air Mobility + Smash Air Dodge (X + Left/Right in air, 1 per jump!) + Mid-Air Blocking + Fast-Fall
    if (!f.grounded && f.state !== 'hit' && f.state !== 'thrown' && f.state !== 'knockdown' && f.state !== 'attack' && f.state !== 'airDodge') {
      if (ctrl.shield && (f.airDodgeLeft ?? 1) > 0 && (dirs.forward || dirs.back)) {
        const dodgeWorldDir = dirs.forward ? f.facing : -f.facing;
        const airStale = Math.min(3, f.dodgeSpamCount || 0);
        f.dodgeSpamCount = Math.min(4, (f.dodgeSpamCount || 0) + 1);
        f.dodgeDecayTimer = 120;
        f.airDodgeLeft = 0;
        f.fastFalling = false;
        f.state = 'airDodge';
        f.dodgeKind = 'airDodge';
        f.dodgeTimer = 22 + airStale * 4;
        f.dodgeMax = 22 + airStale * 4;
        f.dodgeDir = dodgeWorldDir;
        f.vx = dodgeWorldDir * 1020;
        f.vy = Math.min(f.vy * 0.25, 0);
        f.invulnTimer = Math.max(5, 15 - airStale * 3);
        f.setAnim('airDodge', true);
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 110, r: 34, vr: 11, life: 12, maxLife: 12, color: '#67e8f9' });
        sound.play('dash');
        if (ctrl.fromHuman) this.cb.onRumble?.(f.slot, 0.25, 0.15, 70);
        return;
      }
      // Mid-air blocking (hold Shield neutrally in the air, or after air dodge is spent)
      if (ctrl.shield && f.guard > 0) {
        f.isBlocking = true;
        f.shieldActive = true;
        f.blockLow = false;
        if (assets.getFighterAssets(f.def.id)?.images?.airBlock) {
          f.setAnim('airBlock');
        }
      }
      // Fast-fall: tap Down while falling for a crisp heavier descent
      if (f.state === 'jump' && f.vy > 0 && ctrl.downTap && !f.fastFalling) {
        f.fastFalling = true;
        f.vy = Math.max(f.vy, 760);
        if (assets.getFighterAssets(f.def.id)?.images?.fastFall) f.setAnim('fastFall', true);
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 80, r: 22, vr: 9, life: 9, maxLife: 9, color: '#e2e8f0' });
      }
      const airJumpPressed = !!(ctrl.jumpTap || ctrl.upTap);
      if (f.def.doubleJump && f.airJumpsLeft > 0 && airJumpPressed) {
        f.airJumpsLeft--;
        f.fastFalling = false;
        f.vy = f.def.id === 'robin' ? -880 : -820;
        const hasDJ = !!assets.getFighterAssets(f.def.id)?.images?.doubleJump;
        if (dirs.forward) { f.vx = f.facing * f.def.jumpSpeedX * 0.96; f.jumpType = 'forward'; f.setAnim(hasDJ ? 'doubleJump' : 'flipForward', true); }
        else if (dirs.back) { f.vx = -f.facing * f.def.jumpSpeedX * 0.85; f.jumpType = 'back'; f.setAnim(hasDJ ? 'doubleJump' : 'flipBack', true); }
        else { f.jumpType = 'neutral'; f.setAnim(hasDJ ? 'doubleJump' : 'jump', true); }
        f.state = 'jump';
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 20, r: 34, vr: 10, life: 12, maxLife: 12, color: '#7dd3fc' });
        this.spawnCallout(f.x, f.y - 220, '2× JUMP!', '#7dd3fc', 0.88);
        sound.play('jump');
        return;
      }
      if (f.def.airDash && f.airDashLeft > 0 && dash !== 0) {
        f.airDashLeft--;
        f.fastFalling = false;
        f.state = dash > 0 ? 'dashForward' : 'dashBack';
        f.dashTimer = 11;
        f.vx = f.facing * dash * 820;
        f.vy = Math.min(f.vy, -85);
        f.setAnim(dash > 0 ? 'dashForward' : 'dashBack', true);
        if (dash < 0) f.invulnTimer = Math.max(f.invulnTimer, 6);
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 120, r: 38, vr: 11, life: 13, maxLife: 13, color: '#f43f5e' });
        this.spawnCallout(f.x, f.y - 245, 'AIR DASH!', '#f43f5e', 0.88);
        sound.play('dash');
        return;
      }
    }

    // All 5 Smash V2 Air Attacks + All 4 Air Specials with authentic stage movement!
    if (!f.grounded && f.state === 'jump' && action && action !== 'throw') {
      // Mat's Young Link-style holdable Pokéball bomb (throw anytime or pull neutral special mid-air!)
      if (f.def.id === 'mat' && f.heldBomb && (action === 'atk' || action === 's1')) {
        this.throwPokeBomb(f, dirs);
        return;
      }
      if (f.def.id === 'mat' && action === 's1' && !wantEX && !f.heldBomb && !dirs.up && !dirs.down && !dirs.forward && !dirs.back) {
        this.pullPokeBomb(f);
        return;
      }
      const moveKey = this.resolveActionKey(f, action, dirs);
      const isAirNormal = ['neutralAir', 'forwardAir', 'backAir', 'upAir', 'downAir', 'airAttack', 'airPunch'].includes(moveKey);
      if (isAirNormal) {
        f.startMove(moveKey);
        return;
      }
      if (action === 's1' && moveKey && this.canCastNormalProjectile(f, moveKey, wantEX) && f.startMove(moveKey, wantEX, chargeDir)) {
        const airKey = dirs.up ? 'airSpecialUp' : dirs.down ? 'airSpecialDown' : (dirs.forward || dirs.back) ? 'airSpecialSide' : 'airSpecialNeutral';
        if (assets.getFighterAssets(f.def.id)?.images?.[airKey]) f.setAnim(airKey, true);
        // Authentic fighter-specific mid-air movement physics!
        if (f.def.id === 'mat' && dirs.up) { f.vy = -720; f.vx = f.facing * 240; }
        else if (f.def.id === 'britt' && (dirs.forward || dirs.back)) { f.vy = Math.min(f.vy, 18); f.vx *= 0.35; } // Camera Flash floating stall!
        else if (f.def.id === 'britt' && dirs.up) { f.vy = -760; f.vx = -f.facing * 210; } // Glitter scarf retreat tornado!
        else if (f.def.id === 'dale' && dirs.down) { f.vy = 980; f.vx = 0; } // Bowser-style instant meteor belly-slam!
        else if (f.def.id === 'janice' && dirs.up) { f.vy = -660; f.vx = -f.facing * 260; } // Champagne-rocket cork lift!
        else if (f.def.id === 'amelia' && (dirs.forward || dirs.back)) { f.vx = f.facing * 680; f.vy = -120; } // Hairdryer jetpack glide!
        else if (f.def.id === 'amelia' && dirs.up) { f.vy = -620; f.vx = (dirs.forward ? f.facing : dirs.back ? -f.facing : 0) * 320; } // Steerable helicopter mixer!
        else if (f.def.id === 'robin' && (dirs.forward || dirs.back)) { f.vx = f.facing * 620; f.vy = 320; } // Diving air slide tackle!
        if (f.currentMove?.isEX) this.triggerExBurst(f);
        return;
      }
      return;
    }

    // Running Dash Attack directly out of a forward sprint (or toss held Pokéball bomb!)
    if (f.grounded && f.state === 'dashForward' && action === 'atk') {
      if (f.def.id === 'mat' && f.heldBomb) {
        this.throwPokeBomb(f, dirs);
        return;
      }
      f.startMove('dashAttack');
      f.vx = f.facing * 380;
      return;
    }

    if (!f.canAct) {
      if (f.state === 'block' && (ctrl.shield || (!ctrl.fromHuman && dirs.back))) {
        f.isBlocking = true;
        f.shieldActive = !!ctrl.shield;
        f.blockLow = dirs.down;
        // Pushblock: tapping Attack while blocking a hit pushes the attacker back strongly for 12 guard cost!
        if (f.grounded && f.stunTimer > 0 && !f.pushblockCooldown && f.guard > 12 && ctrl.fromHuman && humanInp?.peek?.('atk')) {
          humanInp.consume('atk');
          f.guard = Math.max(0, f.guard - 12);
          f.guardRegenDelay = Math.max(f.guardRegenDelay, 90);
          f.pushblockCooldown = 14;
          const away = opp.x >= f.x ? 1 : -1;
          opp.vx = away * 680;
          f.setAnim('pushblock', true);
          this.particles.push({ kind: 'ring', x: f.x + away * 54, y: f.y - 155, r: 30, vr: 18, life: 14, maxLife: 14, color: '#67e8f9' });
          this.spawnSpark(f.x + away * 58, f.y - 155, 'block');
          this.spawnOptionalVfx('pushblockWave', f.x + away * 54, f.y - 155, { facing: away, size: 200, life: 14, grow: true });
          this.spawnCallout(f.x, f.y - 275, 'PUSH!', '#67e8f9', 1.12);
          this.triggerShake(6, 7);
          sound.play('parry');
        } else if (
          f.grounded &&
          f.shieldActive &&
          f.stunTimer <= 0 &&
          ctrl.fromHuman &&
          humanInp?.peek?.('atk') &&
          opp &&
          opp.grounded &&
          opp.state !== 'knockdown' &&
          opp.state !== 'grabbed' &&
          opp.state !== 'thrown' &&
          opp.invulnTimer === 0 &&
          Math.abs(opp.x - f.x) <= 124
        ) {
          // Shield-Grab (X + B): snatch an opponent out of shield without dropping guard first!
          humanInp.consume('atk');
          this.startGrabHold(f, opp, true);
        }
      } else if (f.state === 'block' && ctrl.fromHuman && !ctrl.shield) {
        // Released X cleanly out of active shield (no stuck block!)
        if (!f.stunTimer) {
          f.state = 'idle';
          f.setAnim('idle');
        }
      }
      return;
    }

    // Reset combo-once wall bounce & air mobility when grounded and neutral
    if (f.grounded && f.state !== 'hit' && f.state !== 'knockdown') {
      f.pendingWallBounce = false;
      f.wallBounceUsed = false;
      f.fastFalling = false;
      f.airJumpsLeft = f.def.doubleJump ? 1 : 0;
      f.airDashLeft = f.def.airDash ? 1 : 0;
      f.airDodgeLeft = 1;
    }

    // Taunt action (36F showoff, cancelable out of last 12F, awards +8 meter if completed cleanly!)
    if (ctrl.tauntTap && f.grounded) {
      const fAssetsT = assets.getFighterAssets(f.def.id);
      const tAnim = fAssetsT?.images?.taunt
        ? 'taunt'
        : (['selectConfirm', 'victory', 'intro'].find((k) => fAssetsT?.images?.[k]) || 'idle');
      f.state = 'taunt';
      f.tauntTimer = 36;
      f.vx = 0;
      f.crouching = false;
      f.setAnim(tAnim, true);
      sound.play(f.def.id === 'sebastian' ? 'golfClap' : 'dash');
      this.particles.push({ kind: 'ring', x: f.x, y: f.y - 165, r: 24, vr: 7, life: 12, maxLife: 12, color: '#fde047' });
      return;
    }

    // Smash Human Shield (X) & Dodges (X+Down = Spot Dodge, X+Left/Right = Roll Dodge!)
    if (ctrl.shield && f.grounded) {
      const freshDown = !!ctrl.downTap;
      const freshSide = !!(ctrl.leftTap || ctrl.rightTap);
      const wantSpot = dirs.down && (freshDown || ctrl.shieldTap);
      const wantRoll = (dirs.forward || dirs.back) && (freshSide || ctrl.shieldTap);
      if (wantSpot) {
        const spotStale = Math.min(3, f.dodgeSpamCount || 0);
        f.dodgeSpamCount = Math.min(4, (f.dodgeSpamCount || 0) + 1);
        f.dodgeDecayTimer = 120;
        f.state = 'spotDodge';
        f.dodgeKind = 'spotDodge';
        f.dodgeTimer = 18 + spotStale * 4;
        f.dodgeMax = 18 + spotStale * 4;
        f.dodgeDir = 0;
        f.vx = 0;
        f.crouching = false;
        f.invulnTimer = Math.max(5, 13 - spotStale * 3);
        f.setAnim('spotDodge', true);
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 110, r: 28, vr: 9, life: 10, maxLife: 10, color: '#67e8f9' });
        sound.play('dash');
        if (ctrl.fromHuman) this.cb.onRumble?.(f.slot, 0.2, 0.1, 60);
        return;
      }
      if (wantRoll) {
        const rollStale = Math.min(3, f.dodgeSpamCount || 0);
        f.dodgeSpamCount = Math.min(4, (f.dodgeSpamCount || 0) + 1);
        f.dodgeDecayTimer = 120;
        const dodgeWorldDir = dirs.forward ? f.facing : -f.facing;
        f.state = 'rollDodge';
        f.dodgeKind = 'rollDodge';
        f.dodgeTimer = 24 + rollStale * 4;
        f.dodgeMax = 24 + rollStale * 4;
        f.dodgeDir = dodgeWorldDir;
        f.vx = dodgeWorldDir * 1080;
        f.crouching = false;
        f.invulnTimer = Math.max(6, 17 - rollStale * 3);
        f.setAnim('rollDodge', true);
        this.spawnDust(f.x, f.y, 4);
        sound.play('dash');
        if (ctrl.fromHuman) this.cb.onRumble?.(f.slot, 0.25, 0.15, 75);
        return;
      }
      // Hold Shield on ground -> height-matched block (Down + Shield = low, standing Shield = high/mid)
      if (
        ctrl.fromHuman &&
        humanInp?.peek?.('atk') &&
        opp &&
        opp.grounded &&
        opp.state !== 'knockdown' &&
        opp.state !== 'grabbed' &&
        opp.state !== 'thrown' &&
        opp.invulnTimer === 0 &&
        Math.abs(opp.x - f.x) <= 124
      ) {
        humanInp.consume('atk');
        this.startGrabHold(f, opp, true);
        return;
      }
      f.vx = 0;
      f.crouching = !!dirs.down;
      f.isBlocking = true;
      f.shieldActive = true;
      f.blockLow = !!dirs.down;
      if (f.state !== 'block') {
        f.state = 'block';
        f.setAnim(f.blockLow ? 'crouchBlock' : 'block', true);
      }
      return;
    }

    // CPU blocking readiness when holding back (attacks, incoming projectiles, or nearby enemy ground hazards)
    if (
      !ctrl.fromHuman &&
      dirs.back &&
      (opp.isAttacking ||
        this.projectiles.some((pr) => pr.owner !== f.slot && Math.abs(pr.x - f.x) < 420) ||
        this.hazards.some((h) => h.owner !== f.slot && h.life > 0 && Math.abs(h.x - f.x) < (h.w || 140) * 0.55 + 140))
    ) {
      f.isBlocking = true;
      f.blockLow = dirs.down;
    }

    // Double-tap Dash / Backdash!
    if (dash !== 0 && f.grounded) {
      f.upGraceTimer = 0;
      f.state = dash > 0 ? 'dashForward' : 'dashBack';
      f.dashTimer = 14;
      const dashSpd = f.gear2Timer > 0 ? Math.round(690 * 1.25) : 690;
      f.vx = f.facing * dash * dashSpd;
      f.setAnim(dash > 0 ? 'dashForward' : 'dashBack', true);
      if (dash < 0) f.invulnTimer = 8;
      this.spawnDust(f.x, f.y, 5);
      sound.play('dash');
      return;
    }

    // Attack inputs (checked BEFORE Jump so Up+B or Up+Y never accidentally jumps!)
    if (action) {
      f.upGraceTimer = 0;
      // Mat's Young Link-style holdable Pokéball bomb: throw anytime or pull on neutral Special!
      if (f.def.id === 'mat' && f.heldBomb && (action === 'atk' || action === 's1')) {
        this.throwPokeBomb(f, dirs);
        return;
      }
      if (f.def.id === 'mat' && action === 's1' && !wantEX && !f.heldBomb && !dirs.up && !dirs.down && !dirs.forward && !dirs.back) {
        this.pullPokeBomb(f);
        return;
      }
      const moveKey = this.resolveActionKey(f, action, dirs);
      if (moveKey === 'throw') {
        const dist = Math.abs(opp.x - f.x);
        if (
          dist <= (getMoveData(f.def, 'throw').range || 116) &&
          opp.grounded &&
          opp.state !== 'knockdown' &&
          opp.state !== 'grabbed' &&
          opp.state !== 'thrown' &&
          opp.invulnTimer === 0
        ) {
          this.startGrabHold(f, opp, false);
          return;
        } else {
          f.startMove('lightPunch');
          return;
        }
      }
      if (moveKey && this.canCastNormalProjectile(f, moveKey, wantEX) && f.startMove(moveKey, wantEX, chargeDir)) {
        if (moveKey === 'super') {
          this.triggerSuperFlash(f);
        } else if (f.currentMove?.isEX) {
          this.triggerExBurst(f);
        }
        return;
      }
    }

    // Jump: Smash dedicated button (A / Space) for humans — Tap-Jump OFF so Up+B / Up+Y feel razor clean!
    const wantJump = ctrl.fromHuman ? !!ctrl.jumpTap : !!(ctrl.jumpTap || dirs.up);
    if (wantJump && f.grounded) {
      if (!ctrl.fromHuman && !ctrl.jumpTap) {
        f.upGraceTimer = (f.upGraceTimer || 0) + 1;
        if (f.upGraceTimer < 4 && !ctrl.skipUpGrace) {
          return;
        }
      }
      f.upGraceTimer = 0;
      // 3-frame jump-squat push-off before liftoff for crisp Smash/SF jump weight
      f.state = 'jumpSquat';
      f.jumpSquatTimer = 3;
      f.jumpSquatDirs = { forward: !!dirs.forward, back: !!dirs.back };
      f.crouching = true;
      f.vx = 0;
      f.setAnim('crouch', true);
      return;
    } else {
      f.upGraceTimer = 0;
    }

    // Crouch
    if (dirs.down) {
      f.crouching = true;
      f.vx = 0;
      f.state = 'crouch';
      f.setAnim('crouch');
      return;
    }
    f.crouching = false;

    // Walk forward / back (boosted +15% during Gear 2, slowed 24% after stepping on LEGO!)
    const g2Spd = f.gear2Timer > 0 ? 1.25 : 1;
    const slowMult = f.slowTimer > 0 ? 0.76 : 1;
    if (dirs.forward) {
      f.vx = f.facing * f.def.walkForwardSpeed * g2Spd * slowMult;
      f.state = 'walkForward';
      f.setAnim('walkForward');
      f._footstepCooldown = (f._footstepCooldown || 0) - 1;
      if (f.grounded && f._footstepCooldown <= 0) {
        sound.play('footstep');
        f._footstepCooldown = 22;
      }
    } else if (dirs.back) {
      f.vx = -f.facing * f.def.walkBackSpeed * g2Spd * slowMult;
      f.state = 'walkBack';
      f.setAnim('walkBack');
      f._footstepCooldown = (f._footstepCooldown || 0) - 1;
      if (f.grounded && f._footstepCooldown <= 0) {
        sound.play('footstep');
        f._footstepCooldown = 24;
      }
    } else {
      f.vx = 0;
      f.state = 'idle';
      f.setAnim('idle');
      f._footstepCooldown = 6;
    }
  }

  pullPokeBomb(f) {
    if (!f || f.heldBomb) return;
    f.heldBomb = { fuse: 300, maxFuse: 300 };
    sound.play('pokeball');
    this.particles.push({ kind: 'ring', x: f.x + f.facing * 26, y: f.y - 165, r: 16, vr: 11, life: 12, maxLife: 12, color: '#ef4444' });
    this.spawnCallout(f.x, f.y - 285, 'POKÉBOMB!', '#f87171', 1.05);
  }

  throwPokeBomb(f, dirs = {}) {
    if (!f || !f.heldBomb) return;
    const remFuse = Math.max(24, f.heldBomb.fuse);
    f.heldBomb = null;
    let vx = f.facing * 820;
    let vy = -240;
    if (dirs.up) { vx = f.facing * 260; vy = -880; }
    else if (dirs.down) { vx = f.facing * 120; vy = 420; }
    else if (dirs.back) { vx = -f.facing * 640; vy = -260; }
    const pDef = {
      name: 'POKÉBOMB',
      kind: 'pokeball',
      isBomb: true,
      gravity: 920,
      damage: 112,
      chip: 12,
      hitstun: 30,
      blockstun: 16,
      hitstop: 8,
      knockback: 560,
      launchY: -540,
      guardDmg: 22,
      knockdown: true,
      meterGain: 10,
      maxHits: 1,
      radius: 26,
      offsetX: 44,
      offsetY: -175,
      vx: vx / (f.facing || 1),
      vy,
      life: remFuse + 40,
    };
    this.projectiles.push({
      owner: f.slot,
      def: pDef,
      kind: 'pokeball',
      isBomb: true,
      x: f.x + f.facing * 44,
      y: f.y - 175,
      vx,
      vy,
      facing: f.facing,
      radius: 26,
      life: remFuse + 40,
      maxLife: 340,
      fuseLeft: remFuse,
      rot: 0,
      hitsLeft: 1,
      hitCooldown: 0,
      returning: false,
      spamMult: 1,
    });
    if (f.grounded && f.canAct) {
      f.setAnim(assets.getFighterAssets(f.def.id)?.images?.specialNeutral ? 'specialNeutral' : 'special2', true);
    }
    sound.play('throw');
    this.spawnDust(f.x + f.facing * 36, f.y - 165, 3);
  }

  detonatePokeBomb(x, y, ownerSlot, includeOwner = false, skipDirectSlot = null) {
    // Crisp zap + smoke explosion burst!
    this.particles.push({ kind: 'ring', x, y, r: 28, vr: 24, life: 18, maxLife: 18, color: '#fde047' });
    this.particles.push({ kind: 'ring', x, y, r: 16, vr: 16, life: 14, maxLife: 14, color: '#ef4444' });
    for (let i = 0; i < 16; i++) {
      const ang = (Math.PI * 2 * i) / 16 + Math.random() * 0.25;
      const spd = 190 + Math.random() * 290;
      this.particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        r: i % 3 === 0 ? 12 : 6 + Math.random() * 5,
        life: 20 + Math.floor(Math.random() * 10),
        maxLife: 30,
        color: i % 3 === 0 ? 'rgba(241,245,249,0.88)' : i % 2 === 0 ? '#fde047' : '#fb923c',
        streak: i % 3 !== 0,
      });
    }
    this.spawnSpark(x, y, 'heavy');
    this.triggerShake(13, 14);
    this.spawnCallout(x, y - 75, 'BOOM!', '#fde047', 1.24);
    sound.play('toolboxSlam');

    const owner = ownerSlot === 1 ? this.p1 : this.p2;
    const blastMove = {
      name: 'POKÉBOMB',
      kind: 'pokeball',
      isBomb: true,
      damage: 112,
      chip: 12,
      hitstun: 30,
      blockstun: 16,
      hitstop: 8,
      knockback: 560,
      launchY: -560,
      guardDmg: 22,
      knockdown: true,
      meterGain: 10,
      otg: true,
    };
    for (const target of [this.p1, this.p2]) {
      if (!target || target.hp <= 0) continue;
      if (target.slot === skipDirectSlot) continue;
      if (!includeOwner && target.slot === ownerSlot) continue;
      const dist = Math.hypot(target.x - x, (target.y - 140) - y);
      if (dist <= 185) {
        if (target.slot === ownerSlot) {
          // Small self-blast recoil if Mat forgets the fuse!
          target.heldBomb = null;
          if (target.invulnTimer === 0) {
            if (target.state === 'holding') this.releaseGrabHold(target, target.holdData?.defender);
            if (target.state === 'grabbed') this.releaseGrabHold(target.grabbedBy, target);
            this.applyDamage(owner, target, 42, 6, false, 'OOPS!');
            target.state = 'hit';
            target.stunTimer = 18;
            target.vx = (target.x >= x ? 1 : -1) * 260;
            target.vy = -440;
            target.grounded = false;
            target.setAnim('hitAir', true);
          }
        } else {
          this.resolveHit(owner, target, blastMove, x, y, 'heavy');
        }
      }
    }
  }

  releaseGrabHold(attacker, defender) {
    if (attacker) {
      attacker.holdData = null;
      if (attacker.state === 'holding') {
        attacker.state = 'idle';
        attacker.vx = 0;
        attacker.setAnim('idle', true);
      }
    }
    if (defender) {
      defender.grabbedBy = null;
      if (defender.state === 'grabbed') {
        defender.state = 'idle';
        defender.vx = 0;
        defender.vy = 0;
        defender.grounded = true;
        defender.setAnim('idle', true);
      }
    }
  }

  startGrabHold(attacker, defender, fromShieldGrab = false) {
    if (!attacker || !defender || defender.hp <= 0 || attacker.hp <= 0) return;
    if (!defender.isCpu) {
      const defInp = defender.slot === 1 ? this.input.p1 : this.input.p2;
      if (defInp?.peek?.('throw')) {
        defInp.consume('throw');
        this.breakThrow(attacker, defender, null);
        return;
      }
    }
    const clampX = (x) => Math.max(this.stageLeft + 24, Math.min(this.stageRight - 24, x));
    attacker.state = 'holding';
    attacker.vx = 0;
    attacker.crouching = false;
    attacker.isBlocking = false;
    attacker.shieldActive = false;
    attacker.currentMove = null;
    attacker.currentMoveKey = null;
    attacker.holdData = {
      defender,
      timer: 108,
      maxTimer: 108,
      pummels: 0,
      pummelCd: 8,
      frame: 0,
      fromShieldGrab,
    };
    const attImgs = assets.getFighterAssets(attacker.def.id)?.images;
    attacker.setAnim(fromShieldGrab && attImgs?.shieldGrab ? 'shieldGrab' : (attImgs?.grab ? 'grab' : 'idle'), true);

    defender.state = 'grabbed';
    defender.grabbedBy = attacker;
    defender.currentMove = null;
    defender.currentMoveKey = null;
    defender.isBlocking = false;
    defender.shieldActive = false;
    defender.crouching = false;
    defender.fastFalling = false;
    defender.vx = 0;
    defender.vy = 0;
    defender.grounded = true;
    defender.x = clampX(attacker.x + attacker.facing * 88);
    defender.y = this.stage.floorY;
    defender.facing = -attacker.facing;
    const defImgs = assets.getFighterAssets(defender.def.id)?.images;
    defender.setAnim(defImgs?.grabbed ? 'grabbed' : 'hitAir', true);

    const mx = (attacker.x + defender.x) * 0.5;
    this.spawnSpark(mx, this.stage.floorY - 165, 'block');
    this.spawnCallout(attacker.x, attacker.y - 290, fromShieldGrab ? 'SHIELD GRAB!' : 'HOLD!', '#67e8f9', 1.12);
    sound.play(attacker.def.id === 'andrew' ? 'beamTransporter' : 'dash');
    if (attacker._fromHuman) this.cb.onRumble?.(attacker.slot, 0.25, 0.15, 70);
  }

  updateGrabHold(attacker, opp, ctrl) {
    const hd = attacker.holdData;
    const defender = hd?.defender || opp;
    if (!hd || !defender || defender.state !== 'grabbed' || defender.hp <= 0 || attacker.hp <= 0) {
      this.releaseGrabHold(attacker, defender);
      return;
    }
    const clampX = (x) => Math.max(this.stageLeft + 24, Math.min(this.stageRight - 24, x));
    hd.frame++;
    hd.timer--;
    if (hd.pummelCd > 0) hd.pummelCd--;

    // Keep defender snugly locked in grab position
    attacker.vx = 0;
    defender.vx = 0;
    defender.vy = 0;
    defender.x = clampX(attacker.x + attacker.facing * 88);
    defender.y = this.stage.floorY;
    defender.facing = -attacker.facing;

    // Early 10-frame throw-break tech window for human defenders
    if (hd.frame <= 10 && !defender.isCpu && !hd.fromShieldGrab) {
      const defInp = defender.slot === 1 ? this.input.p1 : this.input.p2;
      if (defInp?.peek?.('throw')) {
        defInp.consume('throw');
        this.releaseGrabHold(attacker, defender);
        this.breakThrow(attacker, defender, null);
        return;
      }
    }

    // Human grabber: B = pummel (up to 3x), any direction after frame 6 = directional throw!
    if (ctrl.fromHuman) {
      if (ctrl.action === 'atk' && hd.pummelCd <= 0 && hd.pummels < 3) {
        hd.pummels++;
        hd.pummelCd = 16;
        hd.timer = Math.min(hd.maxTimer, hd.timer + 10);
        const attImgs = assets.getFighterAssets(attacker.def.id)?.images;
        attacker.setAnim(attImgs?.pummel ? 'pummel' : 'jabCombo', true);
        this.applyDamage(attacker, defender, 24, 3, true, 'PUMMEL!');
        this.hitstop = 3;
        this.spawnSpark(defender.x, defender.y - 165, 'light');
        sound.play('kickLight');
        this.cb.onRumble?.(attacker.slot, 0.25, 0.15, 50);
        return;
      }
      if (hd.frame >= 6) {
        if (ctrl.dirs.up) { this.executeDirectionalThrow(attacker, defender, 'up'); return; }
        if (ctrl.dirs.down) { this.executeDirectionalThrow(attacker, defender, 'down'); return; }
        if (ctrl.dirs.back) { this.executeDirectionalThrow(attacker, defender, 'back'); return; }
        if (ctrl.dirs.forward) { this.executeDirectionalThrow(attacker, defender, 'forward'); return; }
      }
      if (hd.timer <= 0) {
        this.executeDirectionalThrow(attacker, defender, 'forward');
      }
      return;
    }

    // CPU smart grabber: pummel once around frame 14, then pick a smart directional throw!
    if (hd.frame >= 14 && hd.pummels < 1 && hd.pummelCd <= 0) {
      hd.pummels++;
      hd.pummelCd = 16;
      const attImgs = assets.getFighterAssets(attacker.def.id)?.images;
      attacker.setAnim(attImgs?.pummel ? 'pummel' : 'jabCombo', true);
      this.applyDamage(attacker, defender, 24, 3, true, 'PUMMEL!');
      this.hitstop = 3;
      this.spawnSpark(defender.x, defender.y - 165, 'light');
      sound.play('kickLight');
      return;
    }
    if (hd.frame >= 26 || hd.timer <= 0) {
      const nearLeft = attacker.x < this.stageLeft + 260;
      const nearRight = attacker.x > this.stageRight - 260;
      const backToCorner = (attacker.facing === 1 && nearLeft) || (attacker.facing === -1 && nearRight);
      const lowHp = defender.hp < defender.def.maxHp * 0.45;
      const dirKey = backToCorner ? 'back' : lowHp ? (Math.random() < 0.5 ? 'up' : 'down') : 'forward';
      this.executeDirectionalThrow(attacker, defender, dirKey);
    }
  }

  executeDirectionalThrow(attacker, defender, dirKey = 'forward') {
    const hd = attacker.holdData;
    const fromShieldGrab = !!hd?.fromShieldGrab;
    attacker.holdData = null;
    defender.grabbedBy = null;

    // For legacy fighters without bespoke forwardThrow art (incl. Andrew's Beam Me Up!), run their signature forward throw!
    const attImgs = assets.getFighterAssets(attacker.def.id)?.images;
    if (dirKey === 'forward' && !attImgs?.forwardThrow) {
      this.executeThrow(attacker, defender, fromShieldGrab);
      return;
    }

    const oldFacing = attacker.facing;
    const specMap = {
      forward: { anim: 'forwardThrow', label: 'FWD THROW!', dmg: 115, vx: oldFacing * 740, vy: -380, stun: 34 },
      back: { anim: 'backThrow', label: 'BACK THROW!', dmg: 125, vx: -oldFacing * 760, vy: -440, stun: 36, pivot: true },
      up: { anim: 'upThrow', label: 'UP THROW!', dmg: 105, vx: oldFacing * 120, vy: -880, stun: 38 },
      down: { anim: 'downThrow', label: 'DOWN THROW!', dmg: 98, vx: oldFacing * 260, vy: -560, stun: 32, bounce: true },
    };
    const spec = specMap[dirKey] || specMap.forward;

    attacker.state = 'attack';
    attacker.currentMoveKey = 'throw';
    attacker.currentMove = { ...getMoveData(attacker.def, 'throw'), startup: 4, active: 6, recovery: 18, type: 'throw', anim: spec.anim };
    attacker.moveFrame = 0;
    attacker.hasHitCurrentMove = true;
    attacker.vx = 0;
    if (spec.pivot) attacker.facing = -oldFacing;
    attacker.setAnim(attImgs?.[spec.anim] ? spec.anim : 'throw', true);

    const hpMissingRatio = Math.max(0, Math.min(1, 1 - (defender.hp / Math.max(1, defender.def.maxHp))));
    const kbScale = 1 + hpMissingRatio * 0.34;
    defender.state = 'hit';
    defender.throwData = null;
    defender.grounded = false;
    defender.crouching = false;
    defender.isBlocking = false;
    defender.fastFalling = false;
    defender.stunTimer = spec.stun;
    defender.vx = spec.vx * kbScale;
    defender.vy = spec.vy * (dirKey === 'up' ? Math.min(1.15, kbScale) : 1);
    if (spec.bounce) {
      defender.y = this.stage.floorY - 12;
      this.spawnDust(defender.x, this.stage.floorY, 9);
    }
    const defImgs = assets.getFighterAssets(defender.def.id)?.images;
    defender.setAnim(defImgs?.hitAir ? 'hitAir' : 'hitStand', true);

    this.applyDamage(attacker, defender, spec.dmg, 0, true, spec.label);
    this.spawnSpark(defender.x, defender.y - 140, 'heavy');
    this.particles.push({ kind: 'ring', x: defender.x, y: defender.y - 140, r: 30, vr: 16, life: 13, maxLife: 13, color: dirKey === 'back' ? '#f97316' : dirKey === 'up' ? '#38bdf8' : '#fde047' });
    this.hitstop = 7;
    this.triggerShake(9, 10);
    sound.play('throw');
    if (attacker._fromHuman) this.cb.onRumble?.(attacker.slot, 0.55, 0.45, 110);
  }

  breakThrow(attacker, defender, refundHp = null) {
    if (defender.throwData && refundHp !== null) {
      defender.hp = Math.min(defender.def.maxHp, Math.max(defender.hp, refundHp));
      defender.displayHp = Math.max(defender.displayHp, defender.hp);
    }
    const dir = defender.x >= attacker.x ? 1 : -1;
    attacker.holdData = null;
    attacker.state = 'idle';
    attacker.currentMove = null;
    attacker.currentMoveKey = null;
    attacker.vx = -dir * 420;
    attacker.vy = 0;
    attacker.grounded = true;
    attacker.beamAlpha = 1;
    attacker.invulnTimer = Math.max(attacker.invulnTimer, 10);
    attacker.setAnim('idle', true);

    defender.grabbedBy = null;
    defender.state = 'idle';
    defender.throwData = null;
    defender.throwTechWindow = 0;
    defender.hiddenForBakedThrow = false;
    defender.beamAlpha = 1;
    defender.stunTimer = 0;
    defender.vx = dir * 420;
    defender.vy = 0;
    defender.grounded = true;
    defender.invulnTimer = Math.max(defender.invulnTimer, 14);
    defender.setAnim('idle', true);

    const mx = (attacker.x + defender.x) * 0.5;
    const my = this.stage.floorY - 155;
    this.hitstop = 8;
    this.triggerShake(8, 9);
    this.spawnSpark(mx, my, 'flash');
    this.particles.push({ kind: 'ring', x: mx, y: my, r: 36, vr: 18, life: 15, maxLife: 15, color: '#fde047' });
    this.spawnCallout(mx, my - 110, 'BREAK!', '#fde047', 1.28);
    sound.play('parry');
  }

  executeThrow(attacker, defender, isCommandGrab = false) {
    const preHp = defender.hp;
    if (!isCommandGrab && !defender.isCpu) {
      const defInp = defender.slot === 1 ? this.input.p1 : this.input.p2;
      if (defInp?.peek?.('throw')) {
        defInp.consume('throw');
        this.breakThrow(attacker, defender, preHp);
        return;
      }
    }
    const move = getMoveData(attacker.def, 'throw');
    const oldFacing = attacker.facing;
    attacker.state = 'attack';
    attacker.currentMoveKey = 'throw';
    attacker.currentMove = move;
    attacker.moveFrame = 0;
    attacker.hasHitCurrentMove = true;
    attacker.vx = 0;
    attacker.setAnim(move.anim, true);

    const wallPad = 165;
    if (oldFacing === 1 && attacker.x < this.stageLeft + wallPad) {
      attacker.x = this.stageLeft + wallPad;
    } else if (oldFacing === -1 && attacker.x > this.stageRight - wallPad) {
      attacker.x = this.stageRight - wallPad;
    }

    defender.state = 'thrown';
    defender.grounded = false;
    defender.crouching = false;
    defender.isBlocking = false;
    defender.fastFalling = false;
    defender.throwTechWindow = isCommandGrab ? 0 : 8;
    defender.stunTimer = Math.max(move.hitstun, 42);
    defender.vx = 0;
    defender.vy = 0;
    defender.hiddenForBakedThrow = false;
    const defImgs = assets.getFighterAssets(defender.def.id)?.images;
    defender.setAnim(defImgs?.grabbed ? 'grabbed' : 'hitAir', true);

    const clampX = (x) => Math.max(this.stageLeft + 24, Math.min(this.stageRight - 24, x));
    let throwLabel;

    if (attacker.def.id === 'mat') {
      // Darth Vader Force Hold: zero touching — levitate in front -> turn -> Force-pull overhead to new side!
      defender.throwData = {
        kind: 'forceHold',
        attacker,
        oldFacing,
        frame: 0,
        liftFrames: 14,
        duration: 30,
        startX: clampX(attacker.x + oldFacing * 180),
        startY: this.stage.floorY - 12,
        holdY: this.stage.floorY - 155,
        endX: clampX(attacker.x - oldFacing * 180),
        peakY: this.stage.floorY - 255,
        endY: this.stage.floorY - 140,
        launchVx: -oldFacing * 430,
        launchVy: -240,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'FORCE HOLD!';
      sound.play('forceDrone');
      this.spawnSpark(defender.x, this.stage.floorY - 130, 'block');
    } else if (attacker.def.id === 'britt') {
      // Britt Jumping Spinning Bear Hug: pull tight -> leap up spinning -> huge high-arching throw behind!
      defender.throwData = {
        kind: 'bearHug',
        attacker,
        oldFacing,
        frame: 0,
        hugFrames: 10,
        duration: 24,
        startX: clampX(attacker.x + oldFacing * 36),
        startY: this.stage.floorY - 18,
        endX: clampX(attacker.x - oldFacing * 96),
        peakY: this.stage.floorY - 210,
        endY: this.stage.floorY - 185,
        launchVx: -oldFacing * 670,
        launchVy: -680, // High-arching soaring throw kept cleanly below the HUD bar!
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'BEAR HUG!';
      this.spawnSpark(attacker.x + oldFacing * 38, this.stage.floorY - 165, 'heavy');
      sound.play('throw');
    } else if (attacker.def.id === 'dale') {
      // Grandad Dale Net Scoop & Yeet: scoop into mesh -> ground slam -> heave over shoulder across stage!
      defender.throwData = {
        kind: 'netScoop',
        attacker,
        oldFacing,
        frame: 0,
        scoopFrames: 12,
        slamFrames: 18,
        duration: 32,
        startX: clampX(attacker.x + oldFacing * 115),
        startY: this.stage.floorY - 26,
        slamX: clampX(attacker.x + oldFacing * 86),
        endX: clampX(attacker.x - oldFacing * 165),
        peakY: this.stage.floorY - 275,
        endY: this.stage.floorY - 155,
        launchVx: -oldFacing * 640,
        launchVy: -520,
        slammed: false,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'NET SCOOP!';
      this.spawnSpark(attacker.x + oldFacing * 92, this.stage.floorY - 120, 'heavy');
      sound.play('netScoop');
    } else if (attacker.def.id === 'andrew') {
      // Star Trek "BEAM ME UP!": matching cyan/violet transporter beams engulf BOTH fighters,
      // swap their positions instantly, and rematerialize the opponent HIGH in the sky to slam down!
      const attStartX = clampX(attacker.x);
      const defStartX = clampX(defender.x);
      defender.throwData = {
        kind: 'beamMeUp',
        attacker,
        oldFacing,
        frame: 0,
        swapFrame: 12,
        duration: 28,
        attStartX,
        defStartX,
        startX: defStartX,
        startY: this.stage.floorY,
        endX: attStartX,
        endY: this.stage.floorY - 340, // Rematerialize HIGH in the sky!
        swapped: false,
        launchVx: -oldFacing * 110,
        launchVy: 40, // Immediately drops heavily straight down!
      };
      defender.x = defStartX;
      defender.y = this.stage.floorY;
      defender.beamAlpha = 1;
      attacker.beamAlpha = 1;
      throwLabel = 'BEAM ME UP!';
      sound.play('beamTransporter');
      this.superEffects.push({
        kind: 'transporterBeam', x: defStartX, y: this.stage.floorY, life: 16, maxLife: 16, tall: false,
      });
      this.superEffects.push({
        kind: 'transporterBeam', x: attStartX, y: this.stage.floorY, life: 28, maxLife: 28, tall: true,
      });
    } else if (attacker.def.id === 'janice') {
      // Janice Tidy Toss: new solo 12-frame 360° spinning whip-toss (no baked-in dummy!) —
      // keep the live defender visible as she whips them around and releases forward on F8!
      defender.throwData = {
        kind: 'tidyToss',
        attacker,
        oldFacing,
        frame: 0,
        duration: 28,
        startX: clampX(attacker.x + oldFacing * 64),
        startY: this.stage.floorY - 40,
        peakX: clampX(attacker.x - oldFacing * 64),
        peakY: this.stage.floorY - 245,
        endX: clampX(attacker.x + oldFacing * 165),
        endY: this.stage.floorY - 42,
        launchVx: oldFacing * (move.knockback * 0.80),
        launchVy: -380,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'TIDY TOSS!';
      this.spawnSpark(attacker.x + oldFacing * 56, this.stage.floorY - 150, 'heavy');
      sound.play('throw');
    } else if (attacker.def.id === 'paul') {
      // Paul Holiday Heave: synced to his custom 12-frame throw.webp (F0-F5 hoist back over shoulder -> F6-F8 whip-slam forward into the floor)!
      defender.throwData = {
        kind: 'holidayHeave',
        attacker,
        oldFacing,
        frame: 0,
        duration: 30,
        startX: clampX(attacker.x + oldFacing * 68),
        startY: this.stage.floorY - 38,
        peakX: clampX(attacker.x - oldFacing * 58),
        peakY: this.stage.floorY - 275,
        endX: clampX(attacker.x + oldFacing * 172),
        endY: this.stage.floorY - 22,
        launchVx: oldFacing * 360,
        launchVy: -300,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'HOLIDAY HEAVE!';
      this.spawnSpark(attacker.x + oldFacing * 72, this.stage.floorY - 155, 'heavy');
      sound.play('throw');
    } else if (attacker.def.id === 'catherine') {
      // Catherine Express Delivery: crisp pit-lane low-arc toss behind!
      defender.throwData = {
        kind: 'expressDelivery',
        attacker,
        oldFacing,
        frame: 0,
        duration: 15,
        startX: clampX(attacker.x + oldFacing * 62),
        startY: this.stage.floorY - 36,
        endX: clampX(attacker.x - oldFacing * 132),
        peakY: this.stage.floorY - 225,
        endY: this.stage.floorY - 120,
        launchVx: -oldFacing * (move.knockback * 0.75),
        launchVy: -380,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'EXPRESS DELIVERY!';
      this.spawnSpark(attacker.x + oldFacing * 48, this.stage.floorY - 160, 'heavy');
      sound.play('throw');
    } else if (attacker.def.id === 'sebastian') {
      // Sebastian Sand Wedge Flip: crisp high wedge chip toss behind with turf dust!
      defender.throwData = {
        kind: 'sandWedgeFlip',
        attacker,
        oldFacing,
        frame: 0,
        duration: 16,
        startX: clampX(attacker.x + oldFacing * 62),
        startY: this.stage.floorY - 34,
        endX: clampX(attacker.x - oldFacing * 124),
        peakY: this.stage.floorY - 255,
        endY: this.stage.floorY - 140,
        launchVx: -oldFacing * (move.knockback * 0.70),
        launchVy: -440,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'SAND WEDGE FLIP!';
      this.spawnSpark(attacker.x + oldFacing * 48, this.stage.floorY - 160, 'heavy');
      this.spawnDust(attacker.x + oldFacing * 56, this.stage.floorY, 6);
      sound.play('golfSwing');
    } else if (attacker.def.id === 'amelia') {
      // Amelia Pastry Toss: airy spinning toss with pastel sprinkles!
      defender.throwData = {
        kind: 'pastryToss',
        attacker,
        oldFacing,
        frame: 0,
        duration: 15,
        startX: clampX(attacker.x + oldFacing * 60),
        startY: this.stage.floorY - 38,
        endX: clampX(attacker.x - oldFacing * 124),
        peakY: this.stage.floorY - 245,
        endY: this.stage.floorY - 135,
        launchVx: -oldFacing * (move.knockback * 0.70),
        launchVy: -410,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'PASTRY TOSS!';
      this.spawnSpark(attacker.x + oldFacing * 48, this.stage.floorY - 165, 'flash');
      sound.play('throw');
    } else {
      // Robin Monkey Flip: fast low duck-under overhead boot toss!
      defender.throwData = {
        kind: 'monkeyFlip',
        attacker,
        oldFacing,
        frame: 0,
        duration: 14,
        startX: clampX(attacker.x + oldFacing * 68),
        startY: this.stage.floorY - 40,
        endX: clampX(attacker.x - oldFacing * 118),
        peakY: this.stage.floorY - 265,
        endY: this.stage.floorY - 120,
        launchVx: -oldFacing * (move.knockback * 0.72),
        launchVy: -360,
      };
      defender.x = defender.throwData.startX;
      defender.y = defender.throwData.startY;
      throwLabel = 'MONKEY FLIP!';
      this.spawnSpark(attacker.x + oldFacing * 48, this.stage.floorY - 175, 'heavy');
      sound.play('throw');
    }

    if (defender.throwData) {
      defender.throwData.preHp = preHp;
      defender.throwData.isCommandGrab = isCommandGrab;
    }
    this.applyDamage(attacker, defender, move.damage, 0, true, throwLabel);
    this.hitstop = attacker.def.id === 'mat' ? 5 : move.hitstop;
    this.triggerShake(10, 12);
  }

  triggerSuperFlash(f) {
    this.superFlashTimer = 26;
    this.superFlashOwner = f;
    this.spawnCallout(f.x, f.y - 310, f.currentMove.name, '#ffd43b', 1.35);
    this.triggerShake(8, 10);
    sound.play('superFlash');
  }

  triggerExBurst(f) {
    this.spawnCallout(f.x, f.y - 318, `EX!`, '#fde047', 1.25);
    this.particles.push({
      kind: 'ring', x: f.x, y: f.y - 160, r: 48,
      vr: 13, life: 15, maxLife: 15, color: '#fde047',
    });
    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI * 2 * i) / 10;
      this.particles.push({
        x: f.x, y: f.y - 160,
        vx: Math.cos(ang) * (160 + Math.random() * 140),
        vy: Math.sin(ang) * (140 + Math.random() * 120),
        r: 4 + Math.random() * 4, life: 16, maxLife: 16, color: i % 2 === 0 ? '#fde047' : '#ffffff',
      });
    }
    this.triggerShake(5, 6);
  }

  updateFighterState(f, opp) {
    // Tick Mat's Young Link-style held Pokéball bomb fuse even while moving, jumping, dodging, or blocking!
    if (f.heldBomb) {
      f.heldBomb.fuse--;
      if (f.heldBomb.fuse <= 72 && f.heldBomb.fuse > 0 && f.heldBomb.fuse % 6 === 0) {
        this.particles.push({
          x: f.x + f.facing * 32 + (Math.random() - 0.5) * 14,
          y: f.y - 190 + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 90,
          vy: -80 - Math.random() * 80,
          r: 4 + Math.random() * 2.5,
          life: 10,
          maxLife: 10,
          color: f.heldBomb.fuse % 12 === 0 ? '#fde047' : '#fb923c',
        });
      }
      if (f.heldBomb.fuse <= 0) {
        f.heldBomb = null;
        this.detonatePokeBomb(f.x + f.facing * 26, f.y - 165, f.slot, true);
      }
    }
    // Safety guard: never leave a fighter stuck in grabbed if the grabber was interrupted
    if (f.state === 'grabbed' && (!f.grabbedBy || f.grabbedBy.state !== 'holding' || f.grabbedBy.hp <= 0)) {
      this.releaseGrabHold(f.grabbedBy, f);
    }
    // Guarantee charge VFX/state NEVER lingers after being hit, thrown, knocked down, cancelled, or KO'd!
    if (f.isCharging && (f.state !== 'attack' || !CHARGEABLE_KEYS.has(f.currentMoveKey))) {
      f.isCharging = false;
      f.chargeFrames = 0;
      f.chargeHoldFrames = 0;
      f.chargeLevel = 0;
      f.usingBespokeChargeAnim = false;
      f._chargeLungeActive = false;
    }
    if (f.slowTimer > 0) {
      f.slowTimer--;
    }
    if (f.projCooldown > 0) {
      f.projCooldown--;
    }
    if (f.projSpamDecayTimer > 0) {
      f.projSpamDecayTimer--;
      if (f.projSpamDecayTimer === 0) {
        f.projSpamCount = 0;
        f.projLastKind = null;
      }
    }
    if (f.gear2Timer > 0) {
      f.gear2Timer--;
      if (this.frameCount % 4 === 0) {
        this.particles.push({
          x: f.x + (Math.random() - 0.5) * 62,
          y: f.y - 80 - Math.random() * 145,
          vx: (Math.random() - 0.5) * 48,
          vy: -120 - Math.random() * 90,
          r: 8 + Math.random() * 9,
          life: 24,
          maxLife: 24,
          color: Math.random() < 0.72 ? 'rgba(255,255,255,0.82)' : 'rgba(251,113,133,0.45)',
        });
      }
    }
    // Paul Up Charge: staggered 4-sticker Panini Swap Fling ("GOT!, GOT!, NEED!, SWAP!")
    if (f.paniniQueue && f.paniniQueue.length > 0) {
      for (let i = f.paniniQueue.length - 1; i >= 0; i--) {
        const entry = f.paniniQueue[i];
        entry.delay--;
        if (entry.delay <= 0) {
          f.paniniQueue.splice(i, 1);
          const lblColor = entry.label === 'NEED!' ? '#38bdf8' : entry.label === 'SWAP!' ? '#f472b6' : '#facc15';
          this.spawnProjectile(f, {
            name: entry.label,
            kind: 'paniniSticker',
            stickerLabel: entry.label,
            stickerColor: entry.cardColor,
            height: 'high',
            vx: entry.vx,
            vy: entry.vy,
            gravity: 1380,
            radius: 15,
            damage: 20,
            chip: 4,
            hitstun: 16,
            blockstun: 8,
            hitstop: 3,
            knockback: 140,
            guardDmg: 6,
            offsetX: -12,
            offsetY: -225,
            life: 92,
            maxHits: 1,
            otg: false,
          });
          sound.play('dash');
          for (let s = 0; s < 4; s++) {
            this.particles.push({
              x: f.x - f.facing * 12,
              y: f.y - 220,
              vx: f.facing * (80 + Math.random() * 140),
              vy: -200 - Math.random() * 140,
              r: 3 + Math.random() * 3,
              life: 16,
              maxLife: 16,
              color: s % 2 === 0 ? '#fde047' : lblColor,
            });
          }
        }
      }
    }
    if (f.state === 'jumpSquat') {
      f.jumpSquatTimer = (f.jumpSquatTimer || 1) - 1;
      f.vx = 0;
      if (f.jumpSquatTimer <= 0) {
        const jDirs = f.jumpSquatDirs || {};
        f.jumpSquatDirs = null;
        f.grounded = false;
        f.crouching = false;
        f.fastFalling = false;
        const jInp = f.isCpu ? null : (f.slot === 1 ? this.input.p1 : this.input.p2);
        const isShortHop = !f.isCpu && jInp && !jInp.pressed.jump;
        f.vy = isShortHop ? Math.round(f.def.jumpVel * 0.72) : f.def.jumpVel;
        if (jDirs.forward) {
          f.vx = f.facing * f.def.jumpSpeedX;
          f.jumpType = 'forward';
          f.setAnim('flipForward', true);
        } else if (jDirs.back) {
          f.vx = -f.facing * (f.def.jumpSpeedX * 0.88);
          f.jumpType = 'back';
          f.setAnim('flipBack', true);
        } else {
          f.vx = 0;
          f.jumpType = 'neutral';
          f.setAnim('jump', true);
        }
        f.state = 'jump';
        this.spawnDust(f.x, f.y, 6);
        sound.play('jump');
      }
      return;
    }

    if (f.state === 'taunt') {
      f.tauntTimer = (f.tauntTimer || 1) - 1;
      f.vx = 0;
      if (f.tauntTimer <= 0) {
        f.meter = Math.min(GAME_CONFIG.maxSuper, f.meter + 8);
        this.spawnCallout(f.x, f.y - 290, '+8 METER!', '#fde047', 1.05);
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 165, r: 34, vr: 11, life: 14, maxLife: 14, color: '#fde047' });
        sound.play('exFlash');
        f.state = 'idle';
        f.setAnim('idle');
      }
      return;
    }

    if (f.state === 'spotDodge' || f.state === 'rollDodge' || f.state === 'airDodge') {
      f.dodgeTimer = (f.dodgeTimer || 1) - 1;
      const tot = f.dodgeMax || 20;
      const prog = Math.max(0, Math.min(1, 1 - f.dodgeTimer / tot));
      // Sync dodge strip smoothly across the dodge window using the sheet's actual frame count!
      if (f.anim === f.dodgeKind) {
        const dMeta = assets.getFighterAssets(f.def.id)?.manifest?.animations?.[f.dodgeKind];
        const maxFi = Math.max(0, (dMeta?.frames || 6) - 1);
        f.animFrame = Math.min(maxFi, Math.floor(prog * (maxFi + 0.99)));
      }

      if (f.state === 'rollDodge') {
        f.vx *= prog > 0.72 ? 0.76 : 0.955;
      } else if (f.state === 'airDodge') {
        f.vx *= prog > 0.68 ? 0.82 : 0.97;
        if (f.dodgeTimer > 8) f.vy = Math.min(f.vy, 60);
      } else {
        f.vx = 0;
      }
      if (f.dodgeTimer <= 0 || (f.state === 'airDodge' && f.grounded)) {
        if ((f.state === 'rollDodge' || f.state === 'airDodge') && f.dodgeDir) {
          const opp = f === this.p1 ? this.p2 : this.p1;
          const myBox = f.getPushbox();
          const oppBox = opp?.getPushbox?.();
          if (oppBox && rectsOverlap(myBox, oppBox)) {
            const minSep = (myBox.w + oppBox.w) * 0.5 + 2;
            const targetX = opp.x + f.dodgeDir * minSep;
            f.x = Math.max(this.stageLeft, Math.min(this.stageRight, targetX));
          }
        }
        f.vx = 0;
        f.invulnTimer = Math.min(f.invulnTimer, 0);
        f.state = f.grounded ? 'idle' : 'jump';
        f.setAnim(f.grounded ? 'idle' : 'jump');
      }
      return;
    }

    if (f.state === 'dashForward' || f.state === 'dashBack') {
      f.dashTimer--;
      f.vx *= 0.92;
      if (f.dashTimer <= 0) {
        f.vx = 0;
        f.state = 'idle';
        f.setAnim('idle');
      }
      return;
    }

    if (f.state === 'attack' && f.currentMove) {
      const m = f.currentMove;
      // Seamless Charged Attack on ANY grounded normal (Hold Button 1 + Neutral/Forward/Up/Down!)
      const isChargeable = CHARGEABLE_KEYS.has(f.currentMoveKey) && f.grounded;
      if (isChargeable && f.moveFrame === 2 && f.holdHeavy && f.chargeFrames < 54) {
        if (!f.isCharging && f._fromHuman) {
          f.chargeHoldFrames = (f.chargeHoldFrames || 0) + 1;
          if (f._liveChargeDir) f.chargeDir = f._liveChargeDir;
          if (f.chargeHoldFrames < 7) {
            return; // Wait ~115ms before committing to charge so quick taps stay crisp!
          }
        }
        if (!f.isCharging) {
          const fAssetsC = assets.getFighterAssets(f.def.id);
          const manAnims = fAssetsC?.manifest?.animations || {};
          if (f._liveChargeDir && f._fromHuman) f.chargeDir = f._liveChargeDir;
          const cKey = f.chargeDir === 'up' ? 'chargeUp'
            : f.chargeDir === 'down' ? 'chargeDown'
            : (f.chargeDir === 'fwd' ? (manAnims.chargeFwd ? 'chargeFwd' : 'chargeNeutral') : (manAnims.chargeNeutral ? 'chargeNeutral' : 'chargeFwd'));
          if (manAnims[cKey] && fAssetsC?.images?.[cKey]) {
            f.setAnim(cKey, true);
            f.usingBespokeChargeAnim = true;
          } else {
            f.usingBespokeChargeAnim = false;
          }
        }
        f.isCharging = true;
        f.chargeFrames++;
        f.chargeLevel = Math.min(1, f.chargeFrames / 54);
        if (f.usingBespokeChargeAnim) {
          f.animFrame = Math.min(5, Math.floor(f.chargeLevel * 5.99));
        }
        // Subtle edge-feather mask while holding Janice/Britt fwd/neutral charge sheets (keeps cropped beam edge soft)
        if ((f.def.id === 'janice' || f.def.id === 'britt') && (f.chargeDir === 'fwd' || f.chargeDir === 'neutral') && f.chargeFrames % 6 === 1) {
          const isJaniceC = f.def.id === 'janice';
          this.superEffects.push({
            kind: 'sonicBoomWave',
            trackFighter: f,
            offX: isJaniceC ? 168 : 162,
            offY: isJaniceC ? -156 : -148,
            x: f.x + f.facing * (isJaniceC ? 168 : 162),
            y: f.y + (isJaniceC ? -156 : -148),
            facing: f.facing,
            size: 320 + Math.round(f.chargeLevel * 60),
            hue: isJaniceC ? 340 : 315,
            alphaScale: 0.26,
            life: 8, maxLife: 8,
          });
        }
        if (f.chargeFrames % 12 === 0) sound.play('chargeTick');
        const col = f.chargeLevel >= 0.85 ? '#f97316' : (f.chargeLevel >= 0.5 ? '#facc15' : '#fde047');
        if (f.chargeFrames % 2 === 0) {
          // Energy sparks pulled INWARD toward the fighter's poised windup!
          const ang = Math.random() * Math.PI * 2;
          const dist = 95 + f.chargeLevel * 55;
          const px = f.x + Math.cos(ang) * dist;
          const py = f.y - 140 + Math.sin(ang) * dist * 0.85;
          this.particles.push({
            x: px,
            y: py,
            vx: -Math.cos(ang) * (240 + f.chargeLevel * 180),
            vy: -Math.sin(ang) * (220 + f.chargeLevel * 160),
            r: 4 + f.chargeLevel * 4.5,
            streak: true,
            life: 12,
            maxLife: 12,
            color: f.chargeLevel >= 0.85 && Math.random() < 0.35 ? '#ffffff' : col,
          });
        }
        if (f.chargeFrames % 3 === 0 && f.chargeLevel >= 0.2) {
          this.particles.push({
            x: f.x + (Math.random() - 0.5) * (95 + f.chargeLevel * 45),
            y: f.y - 12 - Math.random() * 140,
            vx: (Math.random() - 0.5) * 45,
            vy: -190 - Math.random() * (140 + f.chargeLevel * 120),
            r: 3.5 + Math.random() * (3.5 + f.chargeLevel * 2.5),
            streak: true,
            life: 16, maxLife: 16,
            color: f.chargeLevel >= 0.85 && Math.random() < 0.4 ? '#ffffff' : col,
          });
        }
        return; // Stay poised in windup pose until released or auto-max!
      }
      if (f.isCharging) {
        f.isCharging = false;
        f.chargeHoldFrames = 0;
        if (f.usingBespokeChargeAnim) {
          const cMeta = assets.getFighterAssets(f.def.id)?.manifest?.animations?.[f.anim];
          const maxF = cMeta?.frames || 12;
          f.animFrame = Math.min(maxF - 1, 6); // Snap straight into the explosive release frames (6..end)!
          f._chargeReleased = true;
          f.usingBespokeChargeAnim = false;
        }
        if (f.chargeLevel >= 0.35) {
          const isMax = f.chargeLevel >= 0.85;
          const relCol = isMax ? '#f97316' : '#fde047';
          f.flashTimer = 5;
          f.flashMax = 5;
          f.flashColor = relCol;
          f.vx = f.facing * (isMax ? 540 : 420);
          f._chargeLungeActive = true;
          // Upgrade light/crouch charge starts to full heavy-charge potency (Down Charge stays low!)
          const hpRef = getMoveData(f.def, 'heavyPunch');
          const upgraded = {
            ...m,
            damage: Math.max(m.damage || 0, hpRef?.damage || 95),
            chip: Math.max(m.chip || 0, hpRef?.chip || 12),
            hitstun: Math.max(m.hitstun || 0, hpRef?.hitstun || 24),
            blockstun: Math.max(m.blockstun || 0, hpRef?.blockstun || 16),
            guardDmg: Math.max(m.guardDmg || 0, hpRef?.guardDmg || 15),
            hitstop: Math.max(m.hitstop || 0, hpRef?.hitstop || 7),
            height: f.chargeDir === 'down' ? 'low' : (m.height || 'mid'),
            spark: 'heavy',
            ...(isMax && !m.armorFrames ? { armorFrames: [0, 14] } : {}),
          };
          f.currentMove = upgraded;
          this.triggerShake(isMax ? 10 : 6, isMax ? 10 : 7);
          // Over-the-top snappy release shockwave rings + forward blast streaks!
          this.particles.push({
            kind: 'ring', x: f.x + f.facing * 24, y: f.y - 140,
            r: 34, vr: isMax ? 17 : 12, life: 16, maxLife: 16, color: relCol,
          });
          this.particles.push({
            kind: 'ring', x: f.x + f.facing * 24, y: f.y - 140,
            r: 18, vr: isMax ? 11 : 8, life: 14, maxLife: 14, color: '#ffffff',
          });
          const streakCount = isMax ? 14 : 9;
          for (let s = 0; s < streakCount; s++) {
            const spread = (Math.random() - 0.5) * 260;
            this.particles.push({
              x: f.x + f.facing * (12 + Math.random() * 28),
              y: f.y - 140 + (Math.random() - 0.5) * 110,
              vx: f.facing * (540 + Math.random() * 480),
              vy: spread,
              r: isMax ? 7 : 5,
              streak: true,
              life: 13, maxLife: 13,
              color: s % 3 === 0 ? '#ffffff' : relCol,
            });
          }
          const isBrittChg = f.def.id === 'britt';
          const isJaniceChg = f.def.id === 'janice';
          const maskOffX = isJaniceChg ? 158 : isBrittChg ? 152 : 48;
          const maskOffY = isJaniceChg ? -150 : isBrittChg ? -148 : -152;
          const maskSize = (isBrittChg || isJaniceChg) ? (isMax ? 430 : 365) : (isMax ? 430 : 340);
          const maskHue = f.def.id === 'dale' ? 205 : isBrittChg ? 315 : isJaniceChg ? 335 : f.def.id === 'mat' ? 130 : f.def.id === 'paul' ? 40 : 195;
          this.superEffects.push({
            kind: 'powerAuraBurst',
            trackFighter: f,
            offX: maskOffX, offY: maskOffY,
            x: f.x + f.facing * maskOffX, y: f.y + maskOffY,
            facing: f.facing,
            size: maskSize,
            hue: maskHue,
            alphaScale: (isBrittChg || isJaniceChg) ? 0.62 : 0.9,
            life: (isBrittChg || isJaniceChg) ? 22 : 18,
            maxLife: (isBrittChg || isJaniceChg) ? 22 : 18,
          });
          // Unclipped additive sonic boom overlay masks feathered right-edge crops on Britt & Janice charge sheets!
          if (isBrittChg || isJaniceChg) {
            this.superEffects.push({
              kind: 'sonicBoomWave',
              trackFighter: f,
              offX: isJaniceChg ? 168 : 162,
              offY: isJaniceChg ? -156 : -148,
              x: f.x + f.facing * (isJaniceChg ? 168 : 162),
              y: f.y + (isJaniceChg ? -156 : -148),
              facing: f.facing,
              size: isMax ? 420 : 350,
              hue: isJaniceChg ? 340 : 315,
              alphaScale: 0.65,
              life: 22, maxLife: 22,
            });
          }
          if (true) {
            sound.play('chargeRelease');
            if (f.def.id === 'paul' && f.chargeDir === 'up') {
              this.spawnCallout(f.x, f.y - 340, 'PANINI SWAP!', '#facc15', 1.12);
            } else {
              this.spawnCallout(f.x, f.y - 290, isMax ? 'MAX POWER!' : 'POWER!', relCol, isMax ? 1.24 : 1.12);
            }
          }
          if (f.def.id === 'paul' && f.chargeDir === 'up') {
            f.paniniQueue = [
              { delay: 1,  label: 'GOT!',  cardColor: '#ef4444', vx: 185, vy: -610 },
              { delay: 8,  label: 'GOT!',  cardColor: '#2563eb', vx: 315, vy: -650 },
              { delay: 15, label: 'NEED!', cardColor: '#16a34a', vx: 445, vy: -555 },
              { delay: 22, label: 'SWAP!', cardColor: '#7c3aed', vx: 565, vy: -495 },
            ];
          }
          if (f.chargeDir === 'down' && (f.def.id === 'paul' || f.def.id === 'dale')) {
            const gx = f.x + f.facing * (f.def.id === 'paul' ? 116 : 108);
            this.spawnImpactPlume(gx, this.stage.floorY, isMax ? 1.6 : 1.32, f.def.id === 'paul' ? '#f59e0b' : '#3b82f6', f.def.id === 'paul');
          }
        }
      }
      // Gentle cinematic pacing (~20% slower, zero desync on hardcoded triggers!) for super sequences
      if (f.currentMoveKey === 'super' && m.superKind !== 'avalancheDisaster' && m.superKind !== 'erasEncore' && m.superKind !== 'biggerRodSuper' && m.superKind !== 'phasersToBrick' && m.superKind !== 'duelOfFates' && m.superKind !== 'packingLight' && m.superKind !== 'boxBoxPitStop' && m.superKind !== 'foreBuggyBlitz' && m.superKind !== 'batterBlitzComet') {
        f._superPaceTick = (f._superPaceTick || 0) + 1;
        if (f._superPaceTick % 5 === 0) {
          f.vx = 0;
          return;
        }
      }
      f.moveFrame++;
      // Variable-length multi-sheet custom super sequence playback!
      if (Array.isArray(m.superSequence) && Array.isArray(m.superSeqSplits) && m.superKind !== 'avalancheDisaster' && m.superKind !== 'phasersToBrick' && m.superKind !== 'boxBoxPitStop' && m.superKind !== 'foreBuggyBlitz' && m.superKind !== 'batterBlitzComet' && m.superKind !== 'biggerRodSuper') {
        const splits = m.superSeqSplits;
        let sIdx = 0;
        for (let i = 0; i < m.superSequence.length; i++) {
          if (f.moveFrame >= splits[i]) sIdx = i;
        }
        const segStart = splits[sIdx];
        const segEnd = splits[sIdx + 1] ?? (m.startup + m.active + m.recovery);
        const segT = Math.max(0, Math.min(0.9999, (f.moveFrame - segStart) / Math.max(1, segEnd - segStart)));
        f.anim = m.superSequence[sIdx];
        const fMeta = assets.getFighterAssets(f.def.id)?.manifest?.animations?.[f.anim];
        const nf = fMeta?.frames || 16;
        f.animFrame = Math.min(nf - 1, Math.floor(segT * nf));
      }
      // Spawn projectile at exact frame
      if ((m.type === 'projectile' || m.type === 'superProjectile') && !f.spawnedProjectile && f.moveFrame >= (m.spawnFrame || m.startup)) {
        f.spawnedProjectile = true;
        this.spawnProjectile(f, m.projectile);
        if (m.sound) sound.play(m.sound);
      }
      // Spawn floor traps / hazards (Andrew LEGO Spill, Paul Luggage Drop, Amelia Pantry Slip)
      if (m.spawnHazard && !f.spawnedHazard && f.moveFrame >= (m.startup || 10)) {
        f.spawnedHazard = true;
        this.spawnHazard(f, m.spawnHazard, f.x + f.facing * (m.spawnHazard === 'luggage' ? 120 : m.spawnHazard === 'pantrySlip' ? 180 : 195), m.hazardDuration || 240, m.isEX);
      }
      // Custom fighter special VFX strip overlays (Catherine, Sebastian, Amelia)
      if (m.id === 'marigoldSoapBlitz' && f.moveFrame === Math.max(1, m.startup - 1)) {
        this.superEffects.push({
          kind: 'cathSoapWave', trackFighter: f, offX: 112, offY: -135,
          facing: f.facing, life: 22, maxLife: 22,
        });
      }
      if (m.id === 'blessedGuard' && f.moveFrame === 2) {
        this.superEffects.push({
          kind: 'cathHaloShield', trackFighter: f, offX: 0, offY: -155,
          facing: f.facing, life: 28, maxLife: 28, behind: true,
        });
      }
      if (m.id === 'rangefinderLaser' && f.moveFrame === Math.max(1, m.startup - 1)) {
        this.superEffects.push({
          kind: 'sebLaser', x: f.x + f.facing * 35, y: f.y - 311,
          facing: f.facing, life: 20, maxLife: 20,
        });
      }
      if (m.id === 'sandBunkerBlast' && f.moveFrame === Math.max(1, m.startup - 1)) {
        this.superEffects.push({
          kind: 'sebSandBlast', x: f.x + f.facing * 150, y: this.stage.floorY - 82,
          facing: f.facing, life: 24, maxLife: 24,
        });
      }
      if (m.id === 'hairdryerBlast' && f.moveFrame === Math.max(1, m.startup - 2)) {
        this.superEffects.push({
          kind: 'ameliaHairdryerWind', trackFighter: f, offX: 114, offY: -264,
          facing: f.facing, life: 26, maxLife: 26,
        });
      }
      // Mat 2S Gear 2! Steam Pump install buff (+15% speed, +8% damage, billowing steam!)
      if (m.buffDuration && !f.gear2Triggered && f.moveFrame >= (m.startup || 10)) {
        f.gear2Triggered = true;
        f.gear2Timer = m.buffDuration;
        f.gear2Max = m.buffDuration;
        f.flashTimer = 10;
        f.flashMax = 10;
        f.flashColor = '#fb7185';
        this.spawnCallout(f.x, m.isEX ? f.y - 258 : f.y - 295, m.isEX ? 'EX GEAR 2!' : 'GEAR 2!', '#fb7185', 1.15);
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 140, r: 44, vr: 18, life: 20, maxLife: 20, color: '#ffffff' });
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 140, r: 28, vr: 14, life: 16, maxLife: 16, color: '#fb7185' });
        for (let s = 0; s < 18; s++) {
          const ang = (Math.PI * 2 * s) / 18;
          const spd = 110 + Math.random() * 190;
          this.particles.push({
            x: f.x + Math.cos(ang) * 18,
            y: f.y - 120 + Math.sin(ang) * 32,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 90,
            r: 10 + Math.random() * 11,
            life: 28,
            maxLife: 28,
            color: s % 3 === 0 ? 'rgba(251,113,133,0.65)' : 'rgba(255,255,255,0.88)',
          });
        }
        this.triggerShake(m.isEX ? 9 : 6, m.isEX ? 10 : 7);
      }
      // Paul 2S Bogey Tantrum! Massive golf-bag ground slam synced to exact bag-impact frame (mf 20)!
      if (m.id === 'bogeyTantrum' && !f.spawnedHazard && f.moveFrame >= 20) {
        f.spawnedHazard = true;
        const gx = f.x + f.facing * 124;
        const gy = this.stage.floorY;
        this.spawnImpactPlume(gx, gy, m.isEX ? 1.65 : 1.38, m.isEX ? '#fde047' : '#f59e0b', true);
        this.triggerShake(m.isEX ? 11 : 9, m.isEX ? 12 : 10);
        if (m.sound) sound.play(m.sound);
      }
      // Paul Hulkamania Big Boot! Flaming powerup pop (mf 5..11 -> Hit 1) into dash-forward flying boot (mf 20..29 -> Hit 2)!
      if (m.id === 'hulkamaniaBigBoot' && f.anim === 'special1') {
        const mfB = f.moveFrame;
        if (mfB < 5) f.animFrame = 0;
        else if (mfB < 10) f.animFrame = 1;
        else if (mfB < 14) f.animFrame = 2;
        else if (mfB < 17) f.animFrame = 3;
        else if (mfB < 19) f.animFrame = 4;
        else if (mfB < 21) f.animFrame = 5;
        else if (mfB < 23) f.animFrame = 6;
        else if (mfB < 27) f.animFrame = 7;
        else if (mfB < 32) f.animFrame = 8;
        else if (mfB < 38) f.animFrame = 9;
        else if (mfB < 44) f.animFrame = 10;
        else f.animFrame = 11;
      }
      if (m.id === 'hulkamaniaBigBoot' && !f.bigBootTriggered && f.moveFrame >= 5) {
        f.bigBootTriggered = true;
        f.flashTimer = 8;
        f.flashMax = 8;
        f.flashColor = '#fde047';
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 160, r: 36, vr: 18, life: 16, maxLife: 16, color: '#facc15' });
        this.particles.push({ kind: 'ring', x: f.x, y: f.y - 160, r: 22, vr: 12, life: 14, maxLife: 14, color: '#ef4444' });
        for (let b = 0; b < 14; b++) {
          const ang = (Math.PI * 2 * b) / 14;
          this.particles.push({
            x: f.x,
            y: f.y - 165,
            vx: Math.cos(ang) * (180 + Math.random() * 150),
            vy: Math.sin(ang) * (160 + Math.random() * 130) - 40,
            r: 4 + Math.random() * 4,
            life: 16,
            maxLife: 16,
            color: b % 2 === 0 ? '#fde047' : '#dc2626',
          });
        }
      }
      if (m.id === 'hulkamaniaBigBoot' && !f.spawnedHazard && f.moveFrame >= 21) {
        f.spawnedHazard = true;
        this.superEffects.push({
          kind: 'fighterFxStrip',
          fighterId: 'paul',
          animKey: 'fx_bigBoot',
          trackFighter: f,
          offX: 192,
          offY: -162,
          x: f.x + f.facing * 192,
          y: f.y - 162,
          facing: f.facing,
          scale: m.isEX ? 1.05 : 0.92,
          additive: false,
          alpha: 0.98,
          life: 28,
          maxLife: 28,
        });
      }
      if (m.id === 'hulkamaniaBigBoot' && f.moveFrame >= 11 && f.moveFrame <= 24) {
        f.vx = f.facing * (m.isEX ? 580 : 440);
        if (f.moveFrame % 2 === 0) {
          f.afterImages.push({
            x: f.x, y: f.y, facing: f.facing,
            anim: f.anim, animFrame: f.animFrame,
            life: 10, maxLife: 10, color: '#fde047',
          });
        }
        if (f.moveFrame % 3 === 0) {
          this.spawnDust(f.x - f.facing * 20, this.stage.floorY, 2);
        }
      }
      // Paul 8S European Cup Lift! Starlight shockwave burst upward around/over the trophy at peak lift (F4)!
      if (m.id === 'europeanCupLift' && f.anim === 'specialUp') {
        const mfU = f.moveFrame;
        if (mfU < 3) f.animFrame = 0;
        else if (mfU < 5) f.animFrame = 1;
        else if (mfU < 8) f.animFrame = 2;
        else if (mfU < 10) f.animFrame = 3;
        else if (mfU < 14) f.animFrame = 4;
        else if (mfU < 18) f.animFrame = 5;
        else if (mfU < 22) f.animFrame = 6;
        else if (mfU < 26) f.animFrame = 7;
        else if (mfU < 30) f.animFrame = 8;
        else if (mfU < 34) f.animFrame = 9;
        else if (mfU < 38) f.animFrame = 10;
        else f.animFrame = 11;
      }
      if (m.id === 'europeanCupLift' && !f.spawnedHazard && f.moveFrame >= 10) {
        f.spawnedHazard = true;
        this.superEffects.push({
          kind: 'fighterFxStrip',
          fighterId: 'paul',
          animKey: 'fx_cupLift',
          trackFighter: f,
          offX: 16,
          offY: -10,
          x: f.x + f.facing * 16,
          y: f.y - 10,
          facing: f.facing,
          scale: m.isEX ? 1.18 : 1.02,
          additive: false,
          alpha: 0.96,
          life: 32,
          maxLife: 32,
        });
      }
      // Dale 5S 'MILL!!!' Roar — custom electric-blue sonic shockwave rings!
      if (m.id === 'millRoar' && !f.bigBootTriggered && f.moveFrame >= 8) {
        f.bigBootTriggered = true;
        const scR = m.isEX ? 1.18 : 1.0;
        this.superEffects.push({
          kind: 'fighterFxStrip',
          fighterId: 'dale',
          animKey: 'fx_roarRings',
          trackFighter: f,
          offX: 210,
          offY: -68,
          x: f.x + f.facing * 210,
          y: f.y - 68,
          facing: f.facing,
          scale: scR,
          additive: false,
          alpha: 0.96,
          life: 26,
          maxLife: 26,
        });
      }
      // Dale 8S Pint Uppercut — custom electric-blue armored vortex wrapping around Dale!
      if (m.id === 'pintUppercut' && !f.bigBootTriggered && f.moveFrame >= 2) {
        f.bigBootTriggered = true;
        this.superEffects.push({
          kind: 'fighterFxStrip',
          fighterId: 'dale',
          animKey: 'fx_armorAura',
          trackFighter: f,
          offX: 0,
          offY: 16,
          x: f.x,
          y: f.y + 16,
          facing: f.facing,
          scale: m.isEX ? 1.18 : 1.02,
          additive: false,
          alpha: 0.95,
          life: 26,
          maxLife: 26,
        });
      }
      // Janice Turbo Vacuum (special1) — unclipped pink vortex & sonic wave blends cleanly over feathered tornado edge!
      if (m.id === 'dysonSweep' && (f.moveFrame === 6 || f.moveFrame === 10)) {
        this.superEffects.push({
          kind: 'sonicBoomWave',
          trackFighter: f,
          offX: 148, offY: -175,
          x: f.x + f.facing * 148, y: f.y - 175,
          facing: f.facing,
          size: m.isEX ? 430 : 390,
          hue: 340,
          alphaScale: 0.55,
          life: 20, maxLife: 20,
        });
        this.superEffects.push({
          kind: 'powerAuraBurst',
          trackFighter: f,
          offX: 142, offY: -188,
          x: f.x + f.facing * 142, y: f.y - 188,
          facing: f.facing,
          size: m.isEX ? 380 : 340,
          hue: 340,
          alphaScale: 0.5,
          life: 18, maxLife: 18,
        });
      }
      // Paul 5S Passport Stamp! Giant BOARDED! / DELAYED! (EX: DENIED!) circular ink seal!
      if (m.id === 'passportStamp' && !f.passportStamped && f.moveFrame >= (m.startup || 10)) {
        f.passportStamped = true;
        f._stampToggle = !f._stampToggle;
        const label = m.isEX ? 'DENIED!' : (f._stampToggle ? 'BOARDED!' : 'DELAYED!');
        const inkCol = m.isEX ? '#dc2626' : (f._stampToggle ? '#16a34a' : '#dc2626');
        const sx = f.x + f.facing * 162;
        const sy = f.y - 165;
        this.superEffects.push({
          kind: 'passportStamp',
          x: sx,
          y: sy,
          label,
          color: inkCol,
          isEX: !!m.isEX,
          angle: (Math.random() - 0.5) * 0.22 - 0.08 * f.facing,
          life: 44,
          maxLife: 44,
        });
        this.particles.push({ kind: 'ring', x: sx, y: sy, r: 42, vr: m.isEX ? 16 : 11, life: 16, maxLife: 16, color: m.isEX ? '#fde047' : inkCol });
        for (let k = 0; k < (m.isEX ? 16 : 11); k++) {
          const ang = (Math.PI * 2 * k) / (m.isEX ? 16 : 11) + Math.random() * 0.3;
          const spd = 120 + Math.random() * 200;
          this.particles.push({
            x: sx, y: sy,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            r: 4 + Math.random() * 4.5,
            life: 18, maxLife: 18,
            color: (m.isEX && k % 3 === 0) ? '#fde047' : inkCol,
          });
        }
        this.triggerShake(m.isEX ? 10 : 7, m.isEX ? 9 : 7);
        if (m.sound) sound.play(m.sound);
      }
      // Dale 2S Cannonball Dive! 2-hit leap up -> pool cannonball crash down! (Landing splash triggers in updateFighterPhysics!)
      if (m.id === 'cannonballDive') {
        if (!f.grounded && f.vy > 35 && !f.cannonballPhase2) {
          f.cannonballPhase2 = true;
          f.hasHitCurrentMove = false; // Second hit! Cannonball crash impact!
          f.vy = 620;
        }
        if (f.cannonballPhase2 && !f.grounded) {
          f.vy += 42; // Crisp cannonball pool-dive acceleration!
        }
      }
      // Golden Overdrive ghost after-image echoes during EX specials!
      if (m.isEX && f.moveFrame % 3 === 0) {
        if (!f.afterImages) f.afterImages = [];
        f.afterImages.push({
          x: f.x, y: f.y, facing: f.facing,
          anim: f.anim, animFrame: f.animFrame,
          life: 12, maxLife: 12, color: '#fde047',
        });
      }
      // Spawn Hot Wheels Stampede vehicles when Robin waves the checkered flag!
      if (m.type === 'hotWheelsSuper' && Array.isArray(m.vehicleSpawns)) {
        if (!f.spawnedVehicles) f.spawnedVehicles = new Set();
        m.vehicleSpawns.forEach((vDef, idx) => {
          if (!f.spawnedVehicles.has(idx) && f.moveFrame >= vDef.frame) {
            f.spawnedVehicles.add(idx);
            this.spawnHotWheelsVehicle(f, vDef);
            this.triggerShake(vDef.unavoidable ? 12 : 6, vDef.unavoidable ? 14 : 8);
            if (vDef.sound) sound.play(vDef.sound);
          }
        });
        // Exhaust fire/speed sparks off Robin's flag while waving!
        if (f.moveFrame >= 24 && f.moveFrame <= 88 && f.moveFrame % 2 === 0) {
          this.particles.push({
            x: f.x + f.facing * (45 + Math.random() * 65),
            y: f.y - 120 - Math.random() * 90,
            vx: f.facing * (280 + Math.random() * 240),
            vy: (Math.random() - 0.5) * 90,
            r: 5 + Math.random() * 5,
            life: 14,
            maxLife: 14,
            color: Math.random() < 0.5 ? '#fb923c' : '#fde047',
          });
        }
      }
      // ========= JANICE: AVALANCHE DISASTER (538F slower readable passes + unblocked-only snowball capture!) =========
      if (m.superKind === 'avalancheDisaster') {
        const av = this.getAvalancheMeta(m);
        const camBase = f.avalancheCamX ?? this.cameraX;
        const leftEdge = Math.max(this.stageLeft + 24, camBase - GAME_CONFIG.width * 0.56);
        const rightEdge = Math.min(this.stageRight - 24, camBase + GAME_CONFIG.width * 0.56);
        if (f.moveFrame === 1) {
          f.avalancheStartX = f.x;
          f.avalancheStartDir = f.facing;
          f.avalancheCamX = this.cameraX;
          f.avalancheHits = new Set();
          f.avalancheCapturedOpp = false;
          f.avalancheTickCount = 0;
          f.avalancheLastTickFrame = -999;
          f.avalancheOppDmg = 0;
          f.hideOffscreen = false;
          // Clear any stray snowball projectile so strictly ONE snowball exists on screen!
          this.projectiles = this.projectiles.filter((pr) => pr.kind !== 'snowball');
        }
        // Opening trip into snowball (0..48)
        if (f.moveFrame < av.rollStart) {
          f.anim = 'super_1';
          f.animFrame = Math.min(15, Math.floor((f.moveFrame / av.rollStart) * 16));
          f.hideOffscreen = false;
          f.snowRollAngle = 0;
          f.snowScale = 1;
        }
        // 4 strictly sequential slower passes with 14-frame off-screen pauses between each pass:
        // P0 (48..131, 84F):  rolls +baseDir (super_2 F0..7, spin 0.062)
        // Gap (132..145, 14F): hidden off-screen
        // P1 (146..237, 92F): rolls -baseDir (+bushes & street sign! super_2 F8..15, spin 0.068)
        // Gap (238..251, 14F): hidden off-screen
        // P2 (252..347, 96F): rolls +baseDir (+fluffy white Poochon! super_3 F0..7, spin 0.074)
        // Gap (348..361, 14F): hidden off-screen
        // P3 (362..465, 104F): COLOSSAL boulder rolls -baseDir (super_3 F8..15, spin 0.080)
        // Finale (466..537, 72F): super_4 dizzy explosion & Poochon recovery!
        const baseDir = f.avalancheStartDir || 1;
        const passes = [
          { idx: 0, s: 48,  e: 132, dir: baseDir,  anim: 'super_2', fStart: 0, fCount: 8, halfW: 132, halfH: 185, spin: 0.062, scale: 0.98 },
          { idx: 1, s: 146, e: 238, dir: -baseDir, anim: 'super_2', fStart: 8, fCount: 8, halfW: 162, halfH: 235, spin: 0.068, scale: 1.02 },
          { idx: 2, s: 252, e: 348, dir: baseDir,  anim: 'super_3', fStart: 0, fCount: 8, halfW: 192, halfH: 295, spin: 0.074, scale: 1.07 },
          { idx: 3, s: 362, e: 466, dir: -baseDir, anim: 'super_3', fStart: 8, fCount: 8, halfW: 265, halfH: 500, spin: 0.080, scale: 1.12 },
        ];
        let inAnyPass = false;
        for (const p of passes) {
          if (f.moveFrame >= p.s && f.moveFrame < p.e) {
            inAnyPass = true;
            f.hideOffscreen = false;
            const pt = (f.moveFrame - p.s) / (p.e - p.s);
            // Constant acceleration across each pass: starts slow (0.67x avg) and reaches 2x starting speed (1.33x avg) at the far side!
            const easedPt = (2 * pt + pt * pt) / 3;
            const fromX = p.dir > 0 ? leftEdge - 120 : rightEdge + 120;
            const toX = p.dir > 0 ? rightEdge + 120 : leftEdge - 120;
            f.x = p.idx === 0
              ? f.avalancheStartX + (toX - f.avalancheStartX) * easedPt
              : fromX + (toX - fromX) * easedPt;
            f.y = this.stage.floorY;
            f.facing = p.dir;
            f.anim = p.anim;
            f.animFrame = p.fStart + Math.min(p.fCount - 1, Math.floor(easedPt * p.fCount));
            // Physically grounded accelerating spin matched to instantaneous speed (1x -> 2x)
            f.snowRollAngle = (f.snowRollAngle || 0) + p.spin * (1 + pt) * 0.72;
            f.snowScale = p.scale;
            if (f.moveFrame === p.s) {
              this.triggerShake(8 + p.idx * 3, 10 + p.idx * 2);
              sound.play('avalancheRoll');
            }
            if (f.moveFrame === p.s + 6) {
              if (p.idx === 1) this.spawnCallout(f.avalancheCamX ?? this.cameraX, 220, 'PASS 2!', '#f0f9ff', 1.32, 68);
              if (p.idx === 2) {
                sound.play('dogBark');
                this.spawnCallout(f.avalancheCamX ?? this.cameraX, 220, 'WOOF! POOCHON!', '#fef08a', 1.25);
              }
              if (p.idx === 3) this.spawnCallout(f.avalancheCamX ?? this.cameraX, 195, 'AVALANCHE!!!', '#38bdf8', 1.45);
            }
            // Snow spray & bush debris trail!
            if (f.moveFrame % 2 === 0) {
              this.particles.push({
                x: f.x - p.dir * (45 + p.idx * 20),
                y: f.y - 25 - Math.random() * (85 + p.idx * 35),
                vx: -p.dir * (180 + Math.random() * 200),
                vy: -80 - Math.random() * 140,
                r: 6 + p.idx * 2 + Math.random() * 5,
                life: 18, maxLife: 18,
                color: Math.random() < 0.18 && p.idx >= 1 ? '#15803d' : '#f0f9ff',
              });
            }
            // Sync captured opponent directly onto the rolling snowball rim + periodic crunch ticks!
            if (opp && opp.snowCaptured && f.avalancheCapturedOpp) {
              const isTallOpp = opp.def.id === 'paul' || opp.def.id === 'dale';
              opp.hideOffscreen = false;
              opp.x = f.x;
              opp.y = f.y;
              opp.facing = f.facing;
              opp.snowRollAngle = f.snowRollAngle;
              opp.snowRollScale = 0.80 + p.idx * 0.03;
              opp.snowRollOffsetX = (isTallOpp ? 34 : 52) + p.idx * 8;
              opp.snowRollOffsetY = -8;
              f.comboTimer = Math.max(f.comboTimer || 0, 90);
              // Periodic crunch tick every 28F while visible on-screen (capped at 8 ticks, total <= 320, hitstop = 0!)
              const onScreen = f.x > leftEdge + 20 && f.x < rightEdge - 20;
              if (onScreen && (f.avalancheTickCount || 0) < 8 && (f.moveFrame - (f.avalancheLastTickFrame ?? -999)) >= 28 && opp.hp > 0) {
                f.avalancheTickCount = (f.avalancheTickCount || 0) + 1;
                f.avalancheLastTickFrame = f.moveFrame;
                f.comboCount++;
                f.comboTimer = 90;
                const scale = Math.max(0.45, 1 - (f.comboCount - 1) * 0.1);
                const remCap = Math.max(0, 320 - (f.avalancheOppDmg || 0));
                const tickDmg = Math.min(Math.round(36 * scale), remCap);
                if (tickDmg > 0) {
                  f.avalancheOppDmg = (f.avalancheOppDmg || 0) + tickDmg;
                  f.comboDamage += tickDmg;
                  opp.meter = Math.min(GAME_CONFIG.maxSuper, opp.meter + 1);
                  this.applyDamage(f, opp, tickDmg, 0, false);
                }
                this.spawnSpark(f.x, f.y - 125, 'light');
                this.triggerShake(5, 5);
                sound.play('punchLight');
                if (opp.hp <= 0) {
                  this.releaseSnowCaptured(opp, f, p.dir, true);
                }
              }
            } else if (opp && !f.avalancheCapturedOpp && !f.avalancheHits.has(p.idx)) {
              // Unblocked-only capture trigger (blocked/parried passes deal chip & guard dmg without capturing!)
              const hurt = opp.getHurtbox(true, f.avalancheHits.size > 0);
              const box = { x: f.x - p.halfW, y: f.y - p.halfH, w: p.halfW * 2, h: p.halfH };
              if (hurt && rectsOverlap(box, hurt)) {
                f.avalancheHits.add(p.idx);
                f.hasHitCurrentMove = true;
                const oppCanBlock =
                  opp.grounded &&
                  (opp.isBlocking || opp.state === 'walkBack') &&
                  opp.state !== 'attack' &&
                  opp.state !== 'hit' &&
                  opp.state !== 'guardBreak' &&
                  opp.state !== 'knockdown';
                const oppBlocksLow = oppCanBlock && opp.blockLow;
                const oppUninterruptible = opp.state === 'attack' && opp.currentMove?.uninterruptible;
                const hpBeforeAv = opp.hp;
                if (oppBlocksLow || oppUninterruptible) {
                  this.resolveHit(f, opp, {
                    ...m,
                    damage: 40,
                    meterGain: 0,
                    hitstun: 36,
                    knockback: 70,
                    launchY: -220,
                    knockdown: false,
                    sound: 'punchHeavy',
                    hitstop: 0,
                  }, opp.x, opp.y - 120, 'heavy');
                  f.avalancheOppDmg = (f.avalancheOppDmg || 0) + Math.max(0, hpBeforeAv - opp.hp);
                } else {
                  // Clean unblocked hit -> capture opponent into the snowball!
                  this.resolveHit(f, opp, {
                    ...m,
                    damage: 40,
                    meterGain: 0,
                    hitstun: 76,
                    knockback: 0,
                    launchY: 0,
                    knockdown: false,
                    sound: 'punchHeavy',
                    hitstop: 0,
                  }, opp.x, opp.y - 120, 'heavy');
                  f.avalancheOppDmg = (f.avalancheOppDmg || 0) + Math.max(0, hpBeforeAv - opp.hp);
                  if (opp.hp > 0 && opp.state !== 'block' && opp.state !== 'guardBreak') {
                    const isTallOpp = opp.def.id === 'paul' || opp.def.id === 'dale';
                    f.avalancheCapturedOpp = true;
                    f.avalancheLastTickFrame = f.moveFrame;
                    opp.snowCaptured = true;
                    opp.snowCapturer = f;
                    opp.state = 'thrown';
                    opp.throwData = { kind: 'avalancheSnowball', attacker: f, frame: 0, duration: 9999 };
                    opp.grounded = false;
                    opp.vx = 0;
                    opp.vy = 0;
                    opp.stunTimer = 0;
                    opp.isCharging = false;
                    opp.chargeLevel = 0;
                    opp.spiralTimer = 0;
                    opp.spiralAngle = 0;
                    opp.spiralMode = null;
                    opp.invulnTimer = 0;
                    opp.x = f.x;
                    opp.y = f.y;
                    opp.facing = f.facing;
                    opp.snowRollAngle = f.snowRollAngle;
                    opp.snowRollScale = 0.80 + p.idx * 0.03;
                    opp.snowRollOffsetX = (isTallOpp ? 34 : 52) + p.idx * 8;
                    opp.snowRollOffsetY = -8;
                    opp.setAnim('hitAir', true);
                    this.spawnCallout(opp.x, opp.y - 268, 'SWEPT UP!', '#7dd3fc', 1.25);
                  }
                }
                this.triggerShake(10, 12);
              }
            }
          }
        }
        // Strictly hide Janice (and captured opponent!) during the 14F off-screen pause gaps!
        if (!inAnyPass && f.moveFrame >= av.rollStart && f.moveFrame < av.rollEnd) {
          f.hideOffscreen = true;
          f.x = (f.avalancheCamX ?? this.cameraX) + (f.avalancheStartDir || 1) * GAME_CONFIG.width * 1.4;
          if (opp && opp.snowCaptured) {
            opp.hideOffscreen = true;
            opp.x = f.x;
          }
        }
        // Return Janice center-stage for her hilarious dizzy explosion & Poochon wag close (super_4)!
        if (f.moveFrame >= av.rollEnd) {
          f.hideOffscreen = false;
          f.anim = 'super_4';
          f.animFrame = Math.min(15, Math.floor(((f.moveFrame - av.rollEnd) / Math.max(1, av.totalF - av.rollEnd)) * 16));
        }
        if (f.moveFrame === av.rollEnd) {
          const finalDir = -baseDir; // Matches Pass 3 travel direction for exact R/L symmetry!
          f.snowRollAngle = 0;
          f.snowScale = 1;
          f.x = Math.max(this.stageLeft + 110, Math.min(this.stageRight - 110, f.avalancheStartX || f.avalancheCamX || this.cameraX));
          if (opp && opp.snowCaptured) {
            // Finale Ejection Slam (105 * 0.85 = 89 scaled w/ isSuperFinisher, meterGain: 0, capped at 320 total!)
            f.comboCount++;
            f.comboTimer = 90;
            const slamScale = Math.max(0.85, 1 - (f.comboCount - 1) * 0.1);
            const remCap = Math.max(0, 320 - (f.avalancheOppDmg || 0));
            const slamDmg = Math.min(Math.round(105 * slamScale), remCap);
            if (slamDmg > 0) {
              f.avalancheOppDmg = (f.avalancheOppDmg || 0) + slamDmg;
              f.comboDamage += slamDmg;
              this.applyDamage(f, opp, slamDmg, 0, false);
            }
            this.releaseSnowCaptured(opp, f, finalDir, opp.hp <= 0);
          }
          f.facing = opp && opp.x >= f.x ? 1 : -1;
          this.spawnDust(f.x, this.stage.floorY, 24);
          sound.play('snowBurst');
          this.triggerShake(18, 20);
          for (let k = 0; k < 28; k++) {
            this.particles.push({
              x: f.x + (Math.random() - 0.5) * 140,
              y: f.y - 80 - Math.random() * 140,
              vx: (Math.random() - 0.5) * 520,
              vy: -160 - Math.random() * 340,
              r: 6 + Math.random() * 8,
              life: 32, maxLife: 32,
              color: Math.random() < 0.14 ? '#166534' : '#ffffff',
            });
          }
        }
        if (f.moveFrame === av.rollEnd + 30) {
          sound.play('dogBark');
        }
      }
      // ========= ANDREW: BEAM ME UP, BLOCKY! (6 MAIN strips = 1b -> 2a -> 2b -> 4a -> 4b -> 5, custom deliberate holds!) =========
      if (m.superKind === 'phasersToBrick') {
        const mf = f.moveFrame;
        const shipBaseX = Math.max(this.cameraX - 280, Math.min(this.cameraX + 280, f.x + f.facing * 24));
        const shipBaseY = 212;

        // Custom non-linear frame pacing: crisp build-up, dramatic holds on iconic poses (especially ENGAGE!)
        if (mf < 32) {
          // super_1b F0..8: pick up & hoist box overhead
          f.anim = 'super_1b';
          f.animFrame = Math.min(8, Math.floor((mf / 32) * 9));
        } else if (mf < 62) {
          // super_1b F9..15: hang longer on lid burst & brick eruption!
          f.anim = 'super_1b';
          f.animFrame = 9 + Math.min(6, Math.floor(((mf - 32) / 30) * 7));
        } else if (mf < 98) {
          // super_2a F0..10: dramatic arms-wide sky command (hang extra on F5!)
          f.anim = 'super_2a';
          const t = (mf - 62) / 36;
          f.animFrame = t < 0.35 ? Math.floor((t / 0.35) * 5) : (t < 0.62 ? 5 : 6 + Math.min(4, Math.floor(((t - 0.62) / 0.38) * 5)));
        } else if (mf < 116) {
          // super_2b F0..5: braced wind-up as Enterprise bow charges
          f.anim = 'super_2b';
          f.animFrame = Math.min(5, Math.floor(((mf - 98) / 18) * 6));
        } else if (mf < 150) {
          // super_4a F0..7: signal to SHOOT! (linger on glowing forward point F1..F4!)
          f.anim = 'super_4a';
          const t = (mf - 116) / 34;
          f.animFrame = t < 0.14 ? 0 : (t < 0.72 ? (1 + Math.min(3, Math.floor(((t - 0.14) / 0.58) * 4))) : (5 + Math.min(2, Math.floor(((t - 0.72) / 0.28) * 3))));
        } else if (mf < 176) {
          // super_4a F8..15: bright flash recoil & raise arm to shield eyes
          f.anim = 'super_4a';
          f.animFrame = 8 + Math.min(7, Math.floor(((mf - 150) / 26) * 8));
        } else if (mf < 232) {
          // super_4b F0..9: LONG dramatic ENGAGE! hold (jacket whipping in warp wind whilst firing & warping!)
          f.anim = 'super_4b';
          const t = (mf - 176) / 56;
          f.animFrame = t < 0.22 ? Math.floor((t / 0.22) * 3) : (t < 0.80 ? (3 + Math.min(4, Math.floor(((t - 0.22) / 0.58) * 5))) : (8 + Math.min(1, Math.floor(((t - 0.80) / 0.20) * 2))));
        } else {
          // super_5 F0..15: recover, dust jacket, hang on cap-tip (F9..10) & crossed arms (F12..15)!
          f.anim = 'super_5';
          const t = Math.min(0.9999, (mf - 232) / 68);
          f.animFrame = t < 0.45 ? Math.floor((t / 0.45) * 8) : (t < 0.74 ? (8 + Math.min(3, Math.floor(((t - 0.45) / 0.29) * 4))) : (12 + Math.min(3, Math.floor(((t - 0.74) / 0.26) * 4))));
        }

        if (mf === 12) {
          this.spawnCallout(f.x, f.y - 295, 'BEAM ME UP, BLOCKY!', '#38bdf8', 1.24);
          sound.play('beamTransporter');
        }
        // SUPP 06: LEGO Enterprise Assembly — spawns right as bricks burst out of box lid (mf = 40)!
        if (mf === 40) {
          f.entX = shipBaseX;
          f.entY = shipBaseY;
          this.superEffects.push({
            kind: 'andrewEntAssembly',
            owner: f,
            x: shipBaseX,
            y: shipBaseY,
            facing: f.facing,
            life: 170,   // synced cleanly from mf 40 -> 202 (cleared right into Warp Streak!)
            maxLife: 170,
          });
          sound.play('beamTransporter');
        }
        // SUPP 07: Orbital Phaser Beam — fires as Andrew signals to shoot on super_4a (mf = 122)!
        if (mf === 122) {
          sound.play('phaserBlast');
          this.triggerShake(14, 34);
          this.spawnCallout(f.x + f.facing * 250, 210, 'PHASERS TO BRICK!', '#fbbf24', 1.32);
        }
        if (mf >= 122 && mf <= 174) {
          const t = (mf - 122) / 52;
          const beamTargetX = opp ? (opp.x + (Math.sin(t * Math.PI * 2) * 30)) : (f.x + f.facing * (180 + t * 440));
          const sx = (f.entX ?? shipBaseX) + f.facing * 124;
          const sy = (f.entY ?? shipBaseY) - 6;
          if (mf <= 164 && (mf - 122) % 14 === 0) {
            this.superEffects.push({
              kind: 'andrewPhaserBeam',
              x: sx,
              y: sy,
              ex: beamTargetX,
              ey: this.stage.floorY - 40,
              life: 16,
              maxLife: 16,
            });
          }
          if (mf % 3 === 0) {
            const brickCols = ['#ef4444', '#facc15', '#2563eb', '#22c55e', '#f97316', '#ffffff'];
            for (let b = 0; b < 2; b++) {
              this.particles.push({
                kind: 'lego',
                x: beamTargetX + (Math.random() - 0.5) * 90,
                y: this.stage.floorY - 18,
                vx: (Math.random() - 0.5) * 420,
                vy: -250 - Math.random() * 340,
                grav: 880,
                r: 8 + Math.random() * 5,
                life: 36, maxLife: 36,
                color: brickCols[Math.floor(Math.random() * brickCols.length)],
              });
            }
            this.spawnDust(beamTargetX, this.stage.floorY, 2);
          }
        }
        // Warp charge-up hum & shaking cyan rings during the LONG super_4b brace!
        if (mf === 176) {
          this.superEffects = this.superEffects.filter((e) => e.kind !== 'andrewPhaserBeam');
          sound.play('warpCharge');
          this.triggerShake(12, 34);
          this.spawnCallout(f.entX ?? shipBaseX, 240, 'WARP SPEED!', '#38bdf8', 1.38);
        }
        if (mf >= 176 && mf < 202 && mf % 4 === 0) {
          const sx = f.entX ?? shipBaseX;
          const sy = f.entY ?? shipBaseY;
          this.particles.push({
            kind: 'ring', x: sx, y: sy, r: 42, vr: 15, life: 16, maxLife: 16, color: '#38bdf8',
          });
        }
        // SUPP 08: Directed Warp Speed Streak Flash — rockets straight from Enterprise into the opponent (mf = 202)!
        if (mf === 202) {
          f.legoErupted = false;
          this.superEffects = this.superEffects.filter((e) => e.kind !== 'andrewPhaserBeam' && e.kind !== 'andrewEntAssembly');
          const sx = f.entX ?? shipBaseX;
          const sy = f.entY ?? shipBaseY;
          const tx = opp ? opp.x : (f.x + f.facing * 420);
          const ty = opp ? Math.max(this.stage.floorY - 260, Math.min(this.stage.floorY - 120, opp.y - 140)) : (this.stage.floorY - 150);
          f.warpTargetX = tx;
          f.warpTargetY = ty;
          sound.play('warpSnap');
          this.triggerShake(26, 26);
          this.spawnCallout(this.cameraX, 168, 'ENGAGE!', '#e0f2fe', 1.62);
          this.superEffects.push({
            kind: 'andrewWarpStreak',
            x: sx,
            y: sy,
            ex: tx,
            ey: ty,
            facing: f.facing,
            life: 12,
            maxLife: 12,
          });
        }
        // SUPP 09: LEGO Cloud Eruption — explodes directly on the opponent at exact warp impact (hitSchedule[5] = mf 206)!
        if (mf >= 206 && !f.legoErupted) {
          f.legoErupted = true;
          const tx = opp ? opp.x : (f.warpTargetX ?? (f.x + f.facing * 420));
          const ty = opp ? Math.max(this.stage.floorY - 260, Math.min(this.stage.floorY - 120, opp.y - 140)) : (f.warpTargetY ?? (this.stage.floorY - 150));
          f.warpTargetX = tx;
          f.warpTargetY = ty;
          for (const e of this.superEffects) {
            if (e.kind === 'andrewWarpStreak') {
              e.ex = tx;
              e.ey = ty;
            }
          }
          this.superEffects.push({
            kind: 'andrewLegoEruption',
            x: tx,
            y: ty,
            facing: f.facing,
            life: 50,
            maxLife: 50,
          });
          this.triggerShake(18, 20);
          const brickCols = ['#ef4444', '#facc15', '#2563eb', '#22c55e', '#f97316', '#ffffff', '#cbd5e1', '#38bdf8'];
          for (let b = 0; b < 44; b++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 160 + Math.random() * 640;
            this.particles.push({
              kind: 'lego',
              x: tx + (Math.random() - 0.5) * 140,
              y: ty + (Math.random() - 0.5) * 90,
              vx: Math.cos(ang) * spd + f.facing * 120,
              vy: Math.sin(ang) * spd * 0.85 - 120,
              grav: 720,
              r: 7 + Math.random() * 7,
              life: 54 + Math.floor(Math.random() * 24),
              maxLife: 78,
              color: brickCols[b % brickCols.length],
            });
          }
        }
        // Poochon beams in beside Andrew as he dusts off his jacket!
        if (mf === 246) {
          const dogX = Math.max(this.stageLeft + 40, Math.min(this.stageRight - 40, f.x + f.facing * 128));
          sound.play('beamTransporter');
          this.superEffects.push({
            kind: 'transporterBeam', x: dogX, y: this.stage.floorY, life: 22, maxLife: 22, tall: false,
          });
          this.superEffects.push({
            kind: 'poochonPopup', x: dogX, y: this.stage.floorY, facing: f.facing, life: 56, maxLife: 56,
          });
        }
        if (mf === 260) {
          sound.play('dogBark');
          this.spawnCallout(f.x + f.facing * 128, this.stage.floorY - 190, 'WOOF!', '#38bdf8', 1.1);
        }
      }
      // ========= PAUL: TRAVELLING LIGHT! (5 MAIN sheets = 80F + 7 SUPP prop/barrel/VFX sheets!) =========
      if (m.superKind === 'packingLight') {
        const mf = f.moveFrame;
        // Open suitcase cavity matched to normalized super_2..4 (scales dynamically if manifest drawScale changes!)
        const paulSupDs = assets.getFighterAssets(f.def.id)?.manifest?.animations?.super_1?.drawScale || 1;
        const suitX = f.x - f.facing * Math.round(119 * paulSupDs);
        const suitY = f.y - Math.round(66 * paulSupDs);

        // Deliberate comedic non-linear pacing: fast frantic rummaging, slower dramatic grip/barrel heave & cheeky finish!
        if (mf < 64) {
          f.anim = 'super_1';
          f.animFrame = Math.min(15, Math.floor((mf / 64) * 16));
        } else if (mf < 116) {
          f.anim = 'super_2';
          f.animFrame = Math.min(15, Math.floor(((mf - 64) / 52) * 16));
        } else if (mf < 144) {
          // Blazing fast multi-arm overdrive blur (frames 0..7)
          f.anim = 'super_3';
          f.animFrame = Math.min(7, Math.floor(((mf - 116) / 28) * 8));
        } else if (mf < 182) {
          // Slow dramatic freeze, plunge deep & heavy barrel grip/strain (frames 8..15)
          f.anim = 'super_3';
          f.animFrame = 8 + Math.min(7, Math.floor(((mf - 144) / 38) * 8));
        } else if (mf < 204) {
          // Heavy lifting up out of suitcase overhead (frames 0..6)
          f.anim = 'super_4';
          f.animFrame = Math.min(6, Math.floor(((mf - 182) / 22) * 7));
        } else if (mf < 216) {
          // Explosive backward launch heave (frames 7..8)
          f.anim = 'super_4';
          f.animFrame = mf < 210 ? 7 : 8;
        } else if (mf < 236) {
          // Stumble onto one knee panting & suitcase dust puffs (frames 9..15)
          f.anim = 'super_4';
          f.animFrame = 9 + Math.min(6, Math.floor(((mf - 216) / 20) * 7));
        } else {
          // Slow comedic payoff: shake empty suitcase upside down, kick shut, fix Villa scarf, smug shrug!
          f.anim = 'super_5';
          f.animFrame = Math.min(15, Math.floor(((mf - 236) / 56) * 16));
        }

        if (mf === 8) {
          this.spawnCallout(f.x, f.y - 295, 'TRAVELLING LIGHT!', '#fde047', 1.28);
        }
        if (mf === 32) sound.play('suitcaseFling');

        // Speed-blur after-images strictly during supersonic rummaging (Sheet 02 & Sheet 03 overdrive)!
        if (mf >= 66 && mf < 144 && mf % 4 === 0) {
          if (!f.afterImages) f.afterImages = [];
          f.afterImages.push({
            x: f.x, y: f.y, facing: f.facing,
            anim: f.anim, animFrame: f.animFrame,
            life: 10, maxLife: 10,
            color: mf % 8 === 0 ? '#7f1d1d' : '#38bdf8',
          });
        }

        // SUPP 09: Fling Swoosh & Dust Vortex — Sheet 02 Frame 01 (mf 64) & Sheet 03 Frame 01 (mf 116)
        if (mf === 64 || mf === 116) {
          this.superEffects.push({
            kind: 'paulFlingSwoosh',
            x: f.x - f.facing * 24,
            y: f.y - 165,
            facing: f.facing,
            life: 32,
            maxLife: 32,
          });
        }

        // SUPP 06b/07b: Quick burst flashes right at suitcase mouth as the relentless stream erupts
        if (mf === 66 || mf === 116) {
          sound.play('suitcaseFling');
          this.superEffects.push({
            kind: mf === 66 ? 'paulSportsArc' : 'paulNostalgiaArc',
            x: suitX + f.facing * 52,
            y: suitY - 96,
            facing: f.facing,
            life: 24,
            maxLife: 24,
          });
        }

        // REAL-WORLD READABLE BARRAGE: individual spinning items scaled to Paul's height (188px) & slowed down so every prop reads cleanly!
        // Sports wave (mf 66..111, every 5F = 10 items from indices 0..8)
        // Nostalgia wave (mf 116..151, every 5F = 8 items from indices 9..15)
        const inSportsWave = mf >= 66 && mf <= 111 && (mf - 66) % 5 === 0;
        const inNostalgiaWave = mf >= 116 && mf <= 151 && (mf - 116) % 5 === 0;
        if (inSportsWave || inNostalgiaWave) {
          const PAUL_ITEM_SIZES = [
            48,  // 0: Football
            48,  // 1: Running shoe
            86,  // 2: Aston Villa jersey
            62,  // 3: Teal pickleball paddle
            62,  // 4: Pink/teal pickleball paddle
            50,  // 5: Medals
            82,  // 6: Trophy
            186, // 7: Full-size Bicycle!
            128, // 8: Full-size Golf club + ball!
            64,  // 9: Football sticker album
            74,  // 10: Open sticker book
            68,  // 11: Vinyl record
            42,  // 12: Dog food tin
            154, // 13: Full-size Acoustic guitar!
            46,  // 14: Ticket
            46,  // 15: Football stickers
          ];
          const waveIdx = inSportsWave ? Math.floor((mf - 66) / 5) : Math.floor((mf - 116) / 5);
          const itemIdx = inSportsWave ? (waveIdx % 9) : (9 + (waveIdx % 7));
          const sz = PAUL_ITEM_SIZES[itemIdx] || 64;
          const isBig = sz >= 120;
          // Vertical fan spread so low/mid/high items clearly sail across without clumping!
          const lane = waveIdx % 3; // 0 = low, 1 = mid, 2 = high
          const spawnY = suitY - 12 - lane * 30;
          const speedBase = inSportsWave ? 520 : 570;
          const speed = speedBase + (waveIdx % 3) * 45 + (isBig ? -40 : 15);
          const targetY = opp
            ? (opp.grounded ? (opp.y - 95 - lane * 36) : Math.min(this.stage.floorY - 75, opp.y - 95 - (lane - 1) * 24))
            : (this.stage.floorY - 100 - lane * 36);
          const dxEst = opp ? Math.max(220, Math.abs(opp.x - (suitX + f.facing * 20))) : 560;
          const estT = Math.max(0.32, Math.min(1.15, dxEst / speed));
          const grav = 155 + (waveIdx % 3) * 35;
          const aimVy = Math.max(-360, Math.min(160, (targetY - spawnY - 0.5 * grav * estT * estT) / estT));
          if (waveIdx % 2 === 0) sound.play('suitcaseFling');
          this.projectiles.push({
            owner: f.slot,
            def: {
              name: 'SUITCASE BARRAGE', kind: 'paulItem', propKind: 'paulItem',
              isSuperProp: true, meterGain: 0,
              height: lane === 0 ? 'low' : 'mid', gravity: grav,
              damage: isBig ? 22 : 14, chip: 2, hitstun: 24, blockstun: 8, hitstop: 2,
              knockback: isBig ? 54 : 28, launchY: -220, guardDmg: isBig ? 5 : 3, otg: true,
            },
            kind: 'paulItem', propKind: 'paulItem', itemIdx, itemSize: sz,
            x: suitX + f.facing * 20, y: spawnY,
            vx: f.facing * speed,
            vy: aimVy,
            facing: f.facing, radius: Math.max(24, Math.min(64, Math.round(sz * 0.36))), life: 260, maxLife: 260,
            rot: (Math.random() - 0.5) * 0.7,
            spinVel: (inSportsWave ? 1 : -1) * (isBig ? 0.055 : 0.11 + (waveIdx % 3) * 0.03),
            hitsLeft: 1, hitCooldown: 0, returning: false,
          });
        }

        // Dramatic heavy barrel grip rumble (mf 152) & synchronized overhead held barrel (mf 152..203)!
        if (mf === 152) {
          this.triggerShake(8, 22);
          sound.play('toolboxSlam');
          this.spawnCallout(suitX + f.facing * 40, f.y - 230, 'UNF... HEAVY!!', '#fb923c', 1.18);
          this.superEffects.push({
            kind: 'paulHeldBarrel',
            owner: f,
            x: suitX,
            y: suitY - 20,
            facing: f.facing,
            life: 90,    // stays locked overhead through slower cinematic pacing until explicitly released at mf === 204!
            maxLife: 90,
          });
        }
        // SUPP 08: EXACT BALLISTIC INTERCEPT launch of the Giant Oak Beer Barrel straight at the opponent (mf 204)!
        if (mf === 204) {
          this.superEffects = this.superEffects.filter((e) => e.kind !== 'paulHeldBarrel');
          this.triggerShake(14, 14);
          sound.play('toolboxSlam');
          this.spawnCallout(f.x + f.facing * 90, f.y - 310, 'LAST CALL!!', '#fb923c', 1.38);
          const launchX = f.x + f.facing * 26;
          const launchY = f.y - 275;
          const gravity = 820;
          if (opp && opp.state === 'knockdown') {
            opp.knockdownTimer = Math.max(opp.knockdownTimer, 42);
          }
          const rawTargetX = opp ? (opp.x + (opp.vx || 0) * 0.12) : (f.x + f.facing * 520);
          const targetY = opp
            ? (opp.state === 'knockdown'
                ? opp.y - 52
                : (opp.grounded ? opp.y - 120 : Math.min(this.stage.floorY - 85, Math.max(this.stage.floorY - 340, opp.y - 105))))
            : (this.stage.floorY - 120);
          const dx = rawTargetX - launchX;
          const dist = Math.max(110, Math.abs(dx));
          const flightT = Math.max(0.20, Math.min(0.48, dist / 1280));
          const flightVx = Math.max(-1550, Math.min(1550, dx / flightT));
          const flightVy = (targetY - launchY - 0.5 * gravity * flightT * flightT) / flightT;
          this.projectiles.push({
            owner: f.slot,
            def: {
              name: 'GIANT BEER BARREL!', kind: 'paulSpriteProp', propKind: 'beerBarrelSprite',
              isSuperProp: true, isSuperFinisher: true, meterGain: 0,
              height: 'mid', gravity,
              damage: 112, chip: 18, hitstun: 38, blockstun: 18, hitstop: 12,
              knockback: 740, launchY: -680, knockdown: true, guardDmg: 30, otg: true,
            },
            kind: 'paulSpriteProp', propKind: 'beerBarrelSprite',
            x: launchX, y: launchY,
            vx: flightVx,
            vy: flightVy,
            facing: flightVx >= 0 ? 1 : -1, radius: 78, life: 160, maxLife: 160,
            rot: 0, hitsLeft: 1, hitCooldown: 0, returning: false,
          });
        }
        // Cheeky punchline callout on Paul's smug palms-up shrug (05[8..10])!
        if (mf === 264) {
          this.spawnCallout(f.x, f.y - 355, 'PACKED LIGHT!', '#fde047', 1.18);
        }
      }
      // ========= CATHERINE: BOX, BOX! PIT STOP! (5 MAIN sheets = 390F + full-size side-profile Mercedes F1 car, full-scale 330px pit crew, 6 tyres & 3 alternating-direction rocket passes!) =========
      if (m.superKind === 'boxBoxPitStop') {
        const mf = f.moveFrame;
        const opp = f.slot === 1 ? this.p2 : this.p1;
        f.vx = 0;
        if (mf === 1) {
          f.pitX = f.x;
          f.pitStartFacing = f.facing;
          f.inCockpit = false;
          f.cockpitBlend = 0;
          f.pitLaunchHit = false;
          f.pitPassHits = new Set();
          f.hideOffscreen = false;
        }
        const pitX = f.pitX ?? f.x;
        const dir = f.pitStartFacing ?? f.facing;
        const seg = (start, end, sheet) => {
          f.anim = sheet;
          const t = Math.max(0, Math.min(0.9999, (mf - start) / Math.max(1, end - start)));
          f.animFrame = Math.min(15, Math.floor(t * 16));
        };
        if (mf < 54) seg(0, 54, 'super_1');
        else if (mf < 96) seg(54, 96, 'super_2');
        else if (mf < 164) seg(96, 164, 'super_3');
        else if (mf < 328) {
          f.anim = 'super_4';
          if (mf < 194) f.animFrame = Math.min(5, Math.floor(((mf - 164) / 30) * 6));
          else f.animFrame = 6 + (Math.floor((mf - 194) / 4) % 7);
        } else {
          f.anim = 'super_5';
          f.animFrame = Math.min(15, Math.floor(((mf - 328) / 62) * 16));
        }

        if (mf === 1) {
          this.spawnCallout(pitX, this.stage.floorY - 340, 'BOX, BOX!', '#00d2be', 1.38);
          this.superEffects.push({
            kind: 'cathF1Car', owner: f, pitX, x: pitX - dir * 820, y: this.stage.floorY,
            facing: dir, life: 328, maxLife: 328, behind: true,
          });
          sound.play('hwCarPass');
        }
        // Full-scale jump-in! Only transition into cockpit-fit scale as she drops into the seat on super_2 (mf 54..68)!
        if (mf >= 28 && mf < 54) {
          const lt = (mf - 28) / 26;
          f.y = this.stage.floorY - Math.sin(lt * Math.PI) * 118;
          f.vy = 0;
          f.grounded = false;
          f.inCockpit = false;
          f.cockpitBlend = 0;
        } else if (mf >= 54 && mf < 328) {
          // Smoothly drop from full 1.0x standing/helmet-pull into crisp 0.72x seated cockpit scale!
          f.inCockpit = true;
          f.cockpitBlend = Math.min(1, (mf - 54) / 14);
          f.y = this.stage.floorY;
          f.vy = 0;
          f.grounded = false;
        } else {
          f.inCockpit = false;
          f.cockpitBlend = 0;
        }

        // Arrival brake skid pushes opponent cleanly into pit-lane distance!
        if (mf === 32 && opp && Math.abs(opp.x - pitX) < 580) {
          this.resolveHit(f, opp, {
            id: 'pitSkid', damage: 36, chip: 5, hitstun: 36, blockstun: 14, hitstop: 5,
            knockback: 260, launchY: -360, guardDmg: 10, otg: true, isSuperProp: true, sound: 'hwCrashLight',
          }, opp.x, opp.y - 120, 'heavy');
          this.triggerShake(12, 12);
        }

        // 2x FULL-SCALE adult Mercedes pit crew mechanics (330x330) kneeling accurately at REAR (-397px) and FRONT (+301px) tyres!
        if (mf === 94) {
          this.superEffects.push({
            kind: 'cathPitCrew', x: pitX - dir * 397, y: this.stage.floorY + 2,
            facing: dir, life: 70, maxLife: 70,
          });
          this.superEffects.push({
            kind: 'cathPitCrew', x: pitX + dir * 301, y: this.stage.floorY + 2,
            facing: -dir, life: 70, maxLife: 70,
          });
          sound.play('f1AirDrill');
          this.spawnCallout(pitX, this.stage.floorY - 275, 'FRESH TYRES!', '#fde047', 1.18);
        }

        // Launch 6x bouncing discarded F1 tyres eastward from the FRONT wheel (+195px) with varied speed & bounce arcs!
        if (mf >= 106 && mf <= 156 && (mf - 106) % 10 === 0) {
          const idx = Math.floor((mf - 106) / 10);
          const tyreVx = dir * (660 + (idx % 3) * 115 + (idx === 5 ? 90 : 0));
          const tyreVy = -(330 + (idx % 2) * 115);
          this.projectiles.push({
            owner: f.slot,
            def: {
              name: 'OLD TYRE', kind: 'cathF1Tyre', height: 'low', gravity: 1360,
              damage: 18, chip: 3, hitstun: 34, blockstun: 11, hitstop: 3,
              knockback: 72, launchY: -470, guardDmg: 4, otg: true, isSuperProp: true,
              sound: 'knockdownSlam',
            },
            kind: 'cathF1Tyre',
            x: pitX + dir * 195,
            y: this.stage.floorY - 64,
            vx: tyreVx,
            vy: tyreVy,
            facing: dir,
            radius: 40,
            life: 120,
            maxLife: 120,
            rot: 0,
            hitsLeft: 1,
            hitCooldown: 0,
            returning: false,
          });
          sound.play('dash');
        }

        // Burnout charge!
        if (mf === 166) {
          sound.play('f1Startup');
          this.triggerShake(6, 26);
        }

        // 3 ALTERNATING-DIRECTION F1 ROCKET PASSES (East -> West -> East finisher!)
        const carFx = this.superEffects.find((e) => e.kind === 'cathF1Car' && e.owner === f);
        const passes = [
          { idx: 1, start: 194, end: 232, pDir: dir,  fromX: pitX,                     toX: this.cameraX + dir * 940,  dmg: 52, final: false, label: 'LIGHTS OUT!' },
          { idx: 2, start: 242, end: 280, pDir: -dir, fromX: this.cameraX + dir * 940, toX: this.cameraX - dir * 940,  dmg: 52, final: false, label: 'DRS OPEN!' },
          { idx: 3, start: 290, end: 328, pDir: dir,  fromX: this.cameraX - dir * 940, toX: this.cameraX + dir * 980,  dmg: 88, final: true,  label: 'CHECKERED FLAG!' },
        ];
        const activePass = passes.find((ps) => mf >= ps.start && mf < ps.end);
        const inHairpinGap = (mf >= 232 && mf < 242) || (mf >= 280 && mf < 290);

        if (activePass) {
          f.hideOffscreen = false;
          f.facing = activePass.pDir;
          if (carFx) carFx.facing = activePass.pDir;
          if (mf === activePass.start) {
            sound.play(activePass.idx === 1 ? 'f1RaceStart' : 'f1DriveBy');
            this.triggerShake(activePass.final ? 22 : 14, activePass.final ? 18 : 12);
            this.spawnCallout(this.cameraX, 168, activePass.label, activePass.final ? '#fde047' : '#00d2be', activePass.final ? 1.56 : 1.42);
          }
          const wt = Math.min(1, (mf - activePass.start) / Math.max(1, activePass.end - activePass.start - 2));
          const launchX = activePass.fromX + (activePass.toX - activePass.fromX) * wt;
          f.x = launchX;
          if (carFx) {
            carFx.x = launchX;
            carFx.hide = false;
          }
          if (!f.pitPassHits.has(activePass.idx) && opp && Math.abs(opp.x - (launchX + activePass.pDir * 140)) < 250) {
            f.pitPassHits.add(activePass.idx);
            this.resolveHit(f, opp, {
              id: `pitPass${activePass.idx}`,
              damage: activePass.dmg,
              chip: activePass.final ? 14 : 8,
              hitstun: activePass.final ? 46 : 62,
              blockstun: 16,
              hitstop: activePass.final ? 10 : 6,
              knockback: activePass.final ? 680 : 120,
              launchY: activePass.final ? -680 : -650,
              knockdown: activePass.final,
              wallBounce: activePass.final,
              guardDmg: activePass.final ? 24 : 10,
              otg: true,
              isSuperProp: true,
              sound: activePass.final ? 'hwCrashHeavy' : 'hwCrashLight',
            }, opp.x, opp.y - 135, 'heavy');
            if (activePass.final && opp.state === 'hit' && opp.hp > 0) {
              opp.spiralMode = 'horizontal';
              opp.spiralTimer = 54;
              opp.spiralAngle = 0;
              opp.setAnim(assets.getFighterAssets(opp.def.id)?.images?.flyingSpiral ? 'flyingSpiral' : 'hitAir', true);
            }
            this.triggerShake(activePass.final ? 22 : 14, activePass.final ? 20 : 12);
          }
        } else if (inHairpinGap) {
          f.hideOffscreen = true;
          if (carFx) carFx.hide = true;
        } else if (mf < 194 && carFx) {
          carFx.hide = false;
          if (mf < 42) {
            const t = mf / 42;
            const ease = 1 - Math.pow(1 - t, 3);
            carFx.x = pitX + dir * (-820 * (1 - ease));
          } else {
            carFx.x = pitX;
          }
        }

        // Trophy spawn-in back at pit spot with crisp Petronas-teal/white flash & ease-in!
        if (mf === 328) {
          f.hideOffscreen = false;
          f.facing = dir;
          f.x = Math.max(this.stageLeft + 72, Math.min(this.stageRight - 72, pitX));
          f.y = this.stage.floorY;
          f.vy = 0;
          f.grounded = true;
          f.inCockpit = false;
          f.cockpitBlend = 0;
          f.pitExitFrames = 8;
          this.spawnDust(f.x, this.stage.floorY, 16);
          this.particles.push({ kind: 'ring', x: f.x, y: f.y - 155, r: 42, vr: 22, life: 16, maxLife: 16, color: '#00d2be' });
          this.particles.push({ kind: 'ring', x: f.x, y: f.y - 155, r: 24, vr: 18, life: 12, maxLife: 12, color: '#ffffff' });
          for (let k = 0; k < 14; k++) {
            const ang = (Math.PI * 2 * k) / 14;
            const spd = 160 + (k % 3) * 85;
            this.particles.push({
              x: f.x, y: f.y - 155,
              vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd * 0.85,
              r: 5 + (k % 3) * 2, life: 16, maxLife: 16,
              color: k % 2 === 0 ? '#00d2be' : '#fef08a',
            });
          }
          this.spawnCallout(f.x, f.y - 345, 'P1 FINISH!', '#fde047', 1.32);
          sound.play('cameraFlash');
        } else if (mf > 328) {
          f.hideOffscreen = false;
          f.facing = dir;
          f.x = Math.max(this.stageLeft + 72, Math.min(this.stageRight - 72, pitX));
          f.y = this.stage.floorY;
          f.grounded = true;
          f.inCockpit = false;
          f.cockpitBlend = 0;
          if (f.pitExitFrames > 0) f.pitExitFrames--;
        }
      }
      // ========= SEBASTIAN: FORE! BUGGY BLITZ (5 MAIN sheets = 318F — MP4-accurate lens laser, 34-ball ricochet barrage (25+ hits), mirrored buggy ride!) =========
      if (m.superKind === 'foreBuggyBlitz') {
        const mf = f.moveFrame;
        const opp = f.slot === 1 ? this.p2 : this.p1;
        f.vx = 0;
        if (mf === 1) {
          f.buggyHitDone = false;
          f.sebStartX = f.x;
          f.sebRideStartX = f.x;
          f.sebVaultStartX = f.x;
          f.sebVaultStartY = this.stage.floorY;
          this.sebBalls = this.sebBalls.filter((b) => b.owner !== f.slot);
        }

        if (mf < 56) {
          f.anim = 'super_1';
          f.animFrame = Math.min(11, Math.floor((mf / 56) * 12));
        } else if (mf < 112) {
          f.anim = 'super_2';
          f.animFrame = Math.min(11, Math.floor(((mf - 56) / 56) * 12));
        } else if (mf < 196) {
          // Rapid-fire Demon Golf Minigun driver swings looping F0..F9!
          f.anim = 'super_3';
          if (mf < 182) f.animFrame = Math.floor((mf - 112) / 2) % 10;
          else f.animFrame = 10 + Math.min(1, Math.floor(((mf - 182) / 14) * 2));
        } else if (mf < 268) {
          f.anim = 'super_4';
          if (mf < 218) f.animFrame = Math.min(4, Math.floor(((mf - 196) / 22) * 5));
          else f.animFrame = 5 + (Math.floor((mf - 218) / 4) % 7);
        } else {
          f.anim = 'super_5';
          f.animFrame = Math.min(11, Math.floor(((mf - 268) / 50) * 12));
        }

        // Exact eye-level rangefinder lens in super_1 (raw 169, 67 -> +53, -286)
        if (mf === 14) {
          const lx = f.x + f.facing * 53;
          const ly = f.y - 286;
          const tx = opp ? opp.x : (f.x + f.facing * 420);
          const ty = opp ? (opp.y - 205) : ly;
          this.superEffects.push({
            kind: 'sebUltLaser', x: lx, y: ly, tx, ty,
            facing: f.facing, life: 15, maxLife: 15,
          });
          sound.play('rangefinderLock');
          this.spawnCallout(f.x, f.y - 345, 'LOCKED!', '#ef4444', 1.24);
        }
        if (mf === 22 && opp) {
          this.resolveHit(f, opp, {
            id: 'sebLaserLock', damage: 28, chip: 4, hitstun: 36, blockstun: 14, hitstop: 5,
            knockback: 40, launchY: -220, guardDmg: 6, otg: true, isSuperProp: true, sound: 'punchLight',
          }, opp.x, Math.min(opp.y - 160, this.stage.floorY - 120), 'flash');
        }

        // Basket toss skyward -> deterministic symmetric fountain of 30 small crisp white golf balls!
        if (mf === 66) {
          const bx = f.x + f.facing * 64;
          const by = f.y - 328;
          for (let k = 0; k < 30; k++) {
            const sym = ((k % 15) / 14 - 0.5) * 0.85 * f.facing;
            const ang = -Math.PI * 0.5 + sym;
            const spd = 435 + (k % 5) * 65;
            this.sebBalls.push({
              owner: f.slot,
              kind: 'float',
              seedIdx: k,
              x: bx + ((k % 7) - 3) * 7 * f.facing,
              y: by + ((k % 5) - 2) * 5,
              vx: Math.cos(ang) * spd + f.facing * 50,
              vy: Math.sin(ang) * spd,
              r: 10 + (k % 3) * 0.8,
              life: 52 + (k % 12),
              maxLife: 64,
              bouncesLeft: 1,
              hitCooldown: 999,
              hitsLeft: 0,
              trail: [],
            });
          }
          sound.play('golfSwing');
        }
        if (mf === 74) {
          this.superEffects.push({
            kind: 'sebUltAura', trackFighter: f, offX: 0, offY: -155,
            facing: f.facing, life: 120, maxLife: 120, behind: true,
          });
          sound.play('chargeTick');
          this.spawnCallout(this.cameraX, 168, 'FORE!', '#10b981', 1.56);
        }

        // Machine-gun barrage: 34 deterministic symmetric ricocheting golf balls (EXACT equal dmg R/L!)
        if (mf >= 112 && mf <= 178 && (mf - 112) % 2 === 0) {
          const bIdx = Math.floor((mf - 112) / 2);
          const yPattern = [-24, -8, 12, 26, -18, 4, 18, -12, 0];
          const tPattern = [-30, 14, -18, 28, 0, -24, 22, -8, 10];
          const sx = f.x + f.facing * 72;
          const sy = f.y - 205 + yPattern[bIdx % yPattern.length];
          const tx = opp ? opp.x : (f.x + f.facing * 420);
          const ty = opp ? Math.min(this.stage.floorY - 68, Math.max(this.stage.floorY - 260, opp.y - 148 + tPattern[bIdx % tPattern.length])) : (this.stage.floorY - 155);
          const dx = tx - sx;
          const dy = ty - sy;
          const dist = Math.max(60, Math.hypot(dx, dy));
          const spd = 1140 + (bIdx % 4) * 58;
          this.sebBalls.push({
            owner: f.slot,
            kind: 'barrage',
            seedIdx: bIdx,
            x: sx,
            y: sy,
            vx: (dx / dist) * spd,
            vy: (dy / dist) * spd,
            r: 10.5,
            life: 135,
            maxLife: 135,
            bouncesLeft: 4,
            hitCooldown: 0,
            hitsLeft: 2, // Can strike again after ricocheting off floor/walls!
            trail: [{ x: sx, y: sy }],
            trailColor: (mf % 6 === 0) ? '#fde047' : (mf % 4 === 0) ? '#34d399' : '#fb923c',
          });
          if (mf === 112) sound.play('sebBarrage');
        }

        // Mirrored white Golf Buggy rushes in & Sebastian hangs right onto the back!
        if (mf === 196) {
          const startX = f.x - f.facing * 390;
          const dir = f.facing;
          this.superEffects.push({
            kind: 'sebGolfBuggy', owner: f, x: startX, y: this.stage.floorY,
            vx: dir * 820, facing: dir, life: 122, maxLife: 122, behind: true,
          });
          this.superEffects.push({
            kind: 'sebTurfDust', owner: f, x: startX - dir * 130, y: this.stage.floorY,
            vx: dir * 820, facing: dir, life: 122, maxLife: 122, behind: true,
          });
          sound.play('hwCarPass');
          this.triggerShake(12, 12);
        }
        const buggy = this.superEffects.find((e) => e.kind === 'sebGolfBuggy' && e.owner === f);
        const dust = this.superEffects.find((e) => e.kind === 'sebTurfDust' && e.owner === f);
        if (buggy && dust) {
          dust.x = buggy.x - buggy.facing * 175;
          dust.y = this.stage.floorY;
        }
        // Track Sebastian seamlessly locked onto the rear bar/footplate of the moving buggy (clamped visible near walls!)
        if (mf >= 208 && mf < 268 && buggy) {
          const rideT = Math.min(1, (mf - 208) / 12);
          const rawRideX = buggy.x - f.facing * 185;
          const targetRideX = Math.max(this.stageLeft + 44, Math.min(this.stageRight - 44, rawRideX));
          const targetRideY = this.stage.floorY - 12 + Math.sin(mf * 0.65) * 3;
          if (rideT < 1) {
            f.x = f.sebStartX + (targetRideX - f.sebStartX) * rideT;
            f.y = this.stage.floorY + (targetRideY - this.stage.floorY) * rideT - Math.sin(rideT * Math.PI) * 58;
          } else {
            f.x = targetRideX;
            f.y = targetRideY;
          }
          f.vy = 0;
          f.grounded = false;
          // Hit opponent cleanly as the buggy bumper drives through!
          if (!f.buggyHitDone && opp && Math.abs(opp.x - (buggy.x + f.facing * 95)) < 210) {
            f.buggyHitDone = true;
            this.resolveHit(f, opp, {
              id: 'sebBuggyHit', damage: 110, chip: 16, hitstun: 46, blockstun: 18, hitstop: 10,
              knockback: 690, launchY: -570, knockdown: true, wallBounce: true, guardDmg: 24,
              otg: true, isSuperProp: true, sound: 'hwCrashHeavy',
            }, opp.x, opp.y - 140, 'heavy');
            if (opp.state === 'hit' && opp.hp > 0) {
              opp.spiralMode = 'horizontal';
              opp.spiralTimer = 54;
              opp.spiralAngle = 0;
              opp.setAnim(assets.getFighterAssets(opp.def.id)?.images?.flyingSpiral ? 'flyingSpiral' : 'hitAir', true);
            }
            this.triggerShake(22, 20);
          }
        }
        // Vault gracefully off the moving buggy back down to stage floor!
        if (mf === 268) {
          f.sebVaultStartX = f.x;
          f.sebVaultStartY = f.y;
        }
        if (mf >= 268 && mf < 290) {
          const vt = (mf - 268) / 22;
          const landX = Math.max(this.stageLeft + 72, Math.min(this.stageRight - 72, f.sebVaultStartX - f.facing * 40));
          f.x = f.sebVaultStartX + (landX - f.sebVaultStartX) * vt;
          f.y = f.sebVaultStartY + (this.stage.floorY - f.sebVaultStartY) * vt - Math.sin(vt * Math.PI) * 145;
          f.vy = 0;
          f.grounded = false;
        } else if (mf >= 290) {
          f.x = Math.max(this.stageLeft + 72, Math.min(this.stageRight - 72, f.x));
          f.y = this.stage.floorY;
          f.vy = 0;
          f.grounded = true;
        }
        if (mf === 292) {
          this.spawnCallout(f.x, f.y - 345, 'EAGLE!', '#fde047', 1.32);
          sound.play('golfClap');
        }
      }
      // ========= AMELIA: BATTER BLITZ COMET (420F snappier 6-sheet choreography + stronger tornado suction!) =========
      if (m.superKind === 'batterBlitzComet') {
        const mf = f.moveFrame;
        const opp = f.slot === 1 ? this.p2 : this.p1;
        f.vx = 0;
        if (mf < 44) {
          f.anim = 'super_1';
          f.animFrame = Math.min(11, Math.floor((mf / 44) * 12));
        } else if (mf < 88) {
          f.anim = 'super_2';
          f.animFrame = Math.min(11, Math.floor(((mf - 44) / 44) * 12));
        } else if (mf < 264) {
          f.anim = 'super_3';
          if (mf < 236) {
            f.animFrame = Math.floor((mf - 88) / 6) % 10;
          } else {
            f.animFrame = 10 + Math.min(1, Math.floor(((mf - 236) / 28) * 2));
          }
        } else if (mf < 324) {
          f.anim = 'super_4';
          f.animFrame = Math.min(11, Math.floor(((mf - 264) / 60) * 12));
        } else if (mf < 372) {
          f.anim = 'super_5';
          f.animFrame = Math.min(11, Math.floor(((mf - 324) / 48) * 12));
        } else {
          f.anim = 'super_6';
          f.animFrame = Math.min(11, Math.floor(((mf - 372) / 48) * 12));
        }

        const blenderX = Math.max(this.stageLeft + 70, Math.min(this.stageRight - 70, f.x + f.facing * 136));
        if (mf === 24) {
          this.superEffects.push({
            kind: 'ameliaBlender', owner: f, startX: f.x + f.facing * 68, startY: f.y - 175,
            landX: blenderX, x: blenderX, y: this.stage.floorY,
            facing: -f.facing, tilt: 0, roaring: false, life: 240, maxLife: 240, behind: true,
          });
          sound.play('ameliaBlender');
        }
        if (mf === 36 && opp && Math.abs(opp.x - blenderX) < 165) {
          this.resolveHit(f, opp, {
            id: 'blenderSkid', damage: 28, chip: 4, hitstun: 32, blockstun: 10, hitstop: 4,
            knockback: 180, launchY: -340, guardDmg: 6, otg: true, isSuperProp: true, sound: 'briefcaseThud',
          }, opp.x, opp.y - 120, 'light');
          this.triggerShake(8, 8);
        }
        if (mf === 48) {
          f.tornadoX = blenderX;
          f.tornadoDir = f.facing;
          this.superEffects.push({
            kind: 'ameliaTornado', owner: f, x: f.tornadoX, y: this.stage.floorY,
            facing: f.facing, life: 212, maxLife: 212,
          });
          sound.play('blenderTornado');
          this.triggerShake(14, 16);
          this.spawnCallout(this.cameraX, 168, 'BATTER TORNADO!', '#f472b6', 1.48);
        }
        if (mf >= 48 && mf < 260) {
          const tFx = this.superEffects.find((e) => e.kind === 'ameliaTornado' && e.owner === f);
          const bFx = this.superEffects.find((e) => e.kind === 'ameliaBlender' && e.owner === f);
          if (tFx) {
            let curDir = f.tornadoDir || f.facing;
            let moving = false;
            if (mf >= 58 && mf < 248) {
              moving = true;
              const surge = 1.0 + 0.18 * Math.sin((mf - 58) * 0.13);
              const speed = 350 * surge * GAME_CONFIG.fixedDt;
              tFx.x += curDir * speed;
              const minTX = Math.max(this.stageLeft + 115, this.cameraX - GAME_CONFIG.width * 0.43);
              const maxTX = Math.min(this.stageRight - 115, this.cameraX + GAME_CONFIG.width * 0.43);
              if (tFx.x >= maxTX) {
                tFx.x = maxTX;
                f.tornadoDir = -1;
                curDir = -1;
                sound.play('vacuumRoar');
                this.triggerShake(8, 8);
              } else if (tFx.x <= minTX) {
                tFx.x = minTX;
                f.tornadoDir = 1;
                curDir = 1;
                sound.play('vacuumRoar');
                this.triggerShake(8, 8);
              }
              f.tornadoX = tFx.x;
            }
            if (bFx) {
              bFx.landX = tFx.x;
              bFx.x = tFx.x;
              bFx.facing = -curDir;
              bFx.tilt = moving ? curDir * 0.13 : 0;
              bFx.roaring = mf < 252;
            }
            if (mf % 6 === 0 && mf < 250) {
              this.triggerShake(moving ? 3.5 : 2.2, 6);
            }
            if (mf % 2 === 0) {
              const pCols = ['#f9a8d4', '#ffffff', '#fde047', '#38bdf8', '#f472b6', '#fb7185'];
              this.particles.push({
                x: tFx.x + (Math.random() - 0.5) * 210,
                y: this.stage.floorY - 120 - Math.random() * 420,
                vx: (Math.random() - 0.5) * 320 + curDir * 85,
                vy: -220 - Math.random() * 200,
                r: 4 + Math.random() * 6,
                life: 24 + Math.floor(Math.random() * 12), maxLife: 36,
                color: pCols[Math.floor(Math.random() * pCols.length)],
              });
              if (moving) {
                this.particles.push({
                  x: tFx.x - curDir * (18 + Math.random() * 28),
                  y: this.stage.floorY - 8 - Math.random() * 16,
                  vx: -curDir * (160 + Math.random() * 220),
                  vy: -70 - Math.random() * 140,
                  r: 3.5 + Math.random() * 4.5,
                  life: 16, maxLife: 16,
                  color: Math.random() < 0.5 ? '#fbcfe8' : '#fef08a',
                });
              }
            }
            // Stronger aerodynamic suction pulling nearby opponents toward the roaring vortex core!
            const oppSafe = opp && (opp.invulnTimer > 0 || (opp.state === 'attack' && opp.currentMove?.uninterruptible));
            if (opp && !oppSafe && Math.abs(opp.x - tFx.x) < 340 && Math.abs(opp.x - tFx.x) > 32 && mf < 248) {
              const oppBlk = opp.state === 'block' || opp.isBlocking || (opp.grounded && opp.state === 'walkBack');
              if (!oppBlk) {
                opp.x += (tFx.x - opp.x) * 0.055;
              }
            }
            // Snappier juggle multi-hits every 18F during the active tornado!
            if (mf >= 60 && mf <= 240 && (mf - 60) % 18 === 0 && opp) {
              const hurt = opp.getHurtbox(true, true);
              const inFunnel = hurt && Math.abs(opp.x - tFx.x) < 215 && opp.y > this.stage.floorY - 520;
              if (inFunnel) {
                const oppBlocking =
                  opp.grounded &&
                  (opp.isBlocking || opp.state === 'block' || opp.state === 'walkBack') &&
                  opp.state !== 'attack' &&
                  opp.state !== 'hit' &&
                  opp.state !== 'guardBreak' &&
                  opp.state !== 'knockdown';
                if (!oppBlocking) {
                  opp.x += (tFx.x - opp.x) * 0.48;
                }
                this.resolveHit(f, opp, {
                  id: 'batterTornadoTick', damage: 20, chip: 2, hitstun: 36, blockstun: 8, hitstop: 2,
                  knockback: 28, launchY: -535, guardDmg: 3, otg: true, isSuperProp: true, sound: 'snowBurst',
                }, opp.x, Math.min(opp.y - 120, this.stage.floorY - 120), 'flash');
                this.triggerShake(6, 5);
              }
            }
          }
        }
        // Colossal half-map cake comet plunges diagonally onto opponent!
        if (mf === 272) {
          const tx = opp ? opp.x : Math.max(this.stageLeft + 180, Math.min(this.stageRight - 180, f.x + f.facing * 360));
          f.cakeTargetX = tx;
          this.superEffects.push({
            kind: 'ameliaCakeComet',
            startX: tx + f.facing * 300,
            startY: -220,
            endX: tx,
            endY: this.stage.floorY - 140,
            x: tx + f.facing * 300,
            y: -220,
            facing: f.facing,
            life: 36,
            maxLife: 36,
          });
          sound.play('ameliaCakeFall');
          this.spawnCallout(this.cameraX, 168, 'CAKE COMET!!', '#fde047', 1.56);
        }
        if (mf === 302) {
          const tx = f.cakeTargetX ?? (opp ? opp.x : f.x + f.facing * 360);
          this.superEffects.push({
            kind: 'ameliaCreamBlast', x: tx, y: this.stage.floorY - 165,
            facing: f.facing, life: 42, maxLife: 42,
          });
          this.triggerShake(26, 24);
          sound.play('explosion');
          const cCols = ['#ffffff', '#fbcfe8', '#f472b6', '#fde047', '#ef4444'];
          for (let c = 0; c < 64; c++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 160 + Math.random() * 580;
            this.particles.push({
              x: tx + (Math.random() - 0.5) * 200,
              y: this.stage.floorY - 110 + (Math.random() - 0.5) * 110,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd * 0.72 - 260,
              r: 6 + Math.random() * 9,
              life: 44 + Math.floor(Math.random() * 28),
              maxLife: 72,
              color: cCols[c % cCols.length],
            });
          }
          if (opp) {
            if (Math.abs(opp.x - f.x) < 140) {
              const pushDir = f.facing || 1;
              opp.x = Math.max(this.stageLeft + 48, Math.min(this.stageRight - 48, f.x + pushDir * 145));
            }
            this.resolveHit(f, opp, {
              id: 'cakeCometFinish', damage: 112, chip: 16, hitstun: 46, blockstun: 18, hitstop: 10,
              knockback: 460, launchY: -590, knockdown: true, guardDmg: 22, otg: true, isSuperProp: true, isSuperFinisher: true, sound: 'explosion',
            }, opp.x, opp.y - 120, 'flash');
          }
        }
        if (mf === 342) {
          this.spawnCallout(f.x, f.y - 340, 'OOPS! HEHE!', '#f9a8d4', 1.28);
        }
      }
      // Relentless fast striding 6-stage east-heading choreography for Mat's Duel of the Fates!
      if (m.superKind === 'duelOfFates') {
        const mf = f.moveFrame;
        if (mf >= m.startup && mf < m.startup + m.active) {
          f.vx = f.facing * (m.steadyWalkX || 220);
        } else {
          f.vx *= 0.78;
        }
        // Opening crimson ignition flare right as both blades ignite in super_1!
        if (mf === 4) {
          this.superEffects.push({
            kind: 'matIgnitionFlare',
            trackFighter: f,
            offX: 16, offY: -172,
            x: f.x + f.facing * 16, y: f.y - 172,
            facing: f.facing,
            life: 24, maxLife: 24,
          });
          this.triggerShake(8, 8);
          sound.play('saber');
        }
        // Subtle overlapping crimson light-ribbon glow accentuating the loop transitions without obscuring Mat's hand-drawn art!
        if (mf === 22 || mf === 88) {
          this.superEffects.push({
            kind: 'matSaberRibbons',
            trackFighter: f,
            offX: 28, offY: -172,
            x: f.x + f.facing * 28, y: f.y - 172,
            facing: f.facing,
            alphaScale: 0.34,
            life: 24, maxLife: 24,
          });
        }
        // Subtle additive saber streaks layered lightly over the choreography for blistering speed!
        if (mf >= 22 && mf <= 150 && mf % 7 === 0) {
          this.superEffects.push({
            kind: 'saberBarrage',
            trackFighter: f,
            offX: 48, offY: -165,
            x: f.x + f.facing * 48, y: f.y - 165,
            facing: (mf % 14 === 0) ? f.facing : -f.facing,
            angle: ((mf * 0.67) % 1.1) - 0.55,
            size: 460 + (mf % 15) * 8,
            alphaScale: 0.26,
            life: 11, maxLife: 11,
          });
        }
        // Heavy leaping finale shockwave flash at mf=140!
        if (mf === 140) {
          this.superEffects.push({
            kind: 'powerAuraBurst',
            trackFighter: f,
            offX: 82, offY: -165,
            x: f.x + f.facing * 82, y: f.y - 165,
            facing: f.facing,
            size: 480,
            hue: 355,
            life: 20, maxLife: 20,
          });
          this.triggerShake(13, 12);
        }
      } else if (m.steadyWalkX && f.moveFrame >= m.startup && f.moveFrame < m.startup + m.active) {
        f.vx = f.facing * m.steadyWalkX;
      } else if (m.steadyWalkX) {
        f.vx *= 0.8;
      }
      // Dense crimson ghost after-image echoes for blinding speed!
      if (m.superKind === 'duelOfFates' && f.moveFrame >= 18 && f.moveFrame < 156) {
        if (!f.afterImages) f.afterImages = [];
        if (f.moveFrame % 2 === 0) {
          f.afterImages.push({
            x: f.x, y: f.y, facing: f.facing,
            anim: f.anim, animFrame: f.animFrame,
            life: 14, maxLife: 14, color: '#ef4444',
          });
        }
        for (let sp = 0; sp < 2; sp++) {
          this.particles.push({
            x: f.x + (Math.random() - 0.25) * f.facing * 170,
            y: f.y - 15 - Math.random() * 220,
            vx: -f.facing * (120 + Math.random() * 190),
            vy: -70 + (Math.random() - 0.5) * 140,
            r: 4 + Math.random() * 4.5,
            streak: true,
            life: 14,
            maxLife: 14,
            color: sp === 0 ? '#ffffff' : '#ef4444',
          });
        }
      }
      // Fade after-images smoothly
      if (f.afterImages && f.afterImages.length) {
        for (let ai = f.afterImages.length - 1; ai >= 0; ai--) {
          f.afterImages[ai].life--;
          if (f.afterImages[ai].life <= 0) f.afterImages.splice(ai, 1);
        }
      }
      // Spawn glittering Taylor Swift concert confetti, musical notes, diamond stars & pastel after-images (186F 4-Act medley)!
      if (m.superKind === 'erasEncore' && f.moveFrame >= 10 && f.moveFrame < m.startup + m.active + m.recovery) {
        const cols = ['#fde047', '#f472b6', '#c084fc', '#7dd3fc', '#ffffff', '#fb7185'];
        // Shimmering pastel aura after-images during Acts 1-3 flourishes!
        if (f.moveFrame >= 24 && f.moveFrame <= 144 && f.moveFrame % 4 === 0) {
          if (!f.afterImages) f.afterImages = [];
          f.afterImages.push({
            x: f.x, y: f.y, facing: f.facing,
            anim: f.anim, animFrame: f.animFrame,
            life: 16, maxLife: 16,
            color: f.moveFrame < 58 ? '#fde047' : f.moveFrame < 100 ? '#f472b6' : '#c084fc',
          });
        }
        // Rich cascading stadium confetti & foil ribbons (extra encore glitter rain in Act 4 mf 144..185!)
        const confettiCount = f.moveFrame >= 144 ? 6 : 4;
        for (let k = 0; k < confettiCount; k++) {
          this.particles.push({
            x: this.cameraX + (Math.random() - 0.5) * GAME_CONFIG.width * 1.12,
            y: -14 + Math.random() * 60,
            vx: (Math.random() - 0.5) * (f.moveFrame >= 144 ? 130 : 185),
            vy: (f.moveFrame >= 144 ? 65 : 85) + Math.random() * 190,
            r: 5 + Math.random() * 5,
            life: 68 + Math.floor(Math.random() * 38),
            maxLife: 106,
            kind: k === 0 ? 'star' : (k === 1 ? 'ribbon' : 'dot'),
            color: cols[Math.floor(Math.random() * cols.length)],
          });
        }
        // Floating music notes & sparkles around Britt through Act 4!
        if (f.moveFrame % 3 === 0) {
          this.superEffects.push({
            kind: 'musicNote',
            x: f.x + (Math.random() - 0.5) * 260,
            y: f.y - 60 - Math.random() * 150,
            vx: (Math.random() - 0.5) * 110 + f.facing * 55,
            vy: -90 - Math.random() * 90,
            glyph: Math.random() < 0.5 ? '♪' : (Math.random() < 0.7 ? '♫' : '✦'),
            color: cols[Math.floor(Math.random() * cols.length)],
            size: 28 + Math.floor(Math.random() * 18),
            life: 32,
            maxLife: 32,
          });
        }
        // Act 3 stage pyro fountain spark plumes erupting symmetrically at f.x ± 240 (clamped inside stage!)
        if (f.moveFrame >= 98 && f.moveFrame <= 142 && f.moveFrame % 2 === 0) {
          for (const side of [-1, 1]) {
            const px = Math.max(this.stageLeft + 40, Math.min(this.stageRight - 40, f.x + side * 240));
            for (let sp = 0; sp < 3; sp++) {
              this.particles.push({
                x: px + (Math.random() - 0.5) * 24,
                y: this.stage.floorY - 6,
                vx: (Math.random() - 0.5) * 140,
                vy: -360 - Math.random() * 320,
                r: 4 + Math.random() * 4,
                life: 24 + Math.floor(Math.random() * 12),
                maxLife: 36,
                kind: sp === 0 ? 'star' : 'dot',
                color: sp % 2 === 0 ? '#fde047' : '#ffffff',
              });
            }
          }
        }
        // Choreographed vertical + angled outward guitar lightning synced to hitSchedule [24, 42, 58, 68, 98, 112, 124]!
        const gx = f.x + f.facing * 95;
        const gxBack = f.x - f.facing * 95;
        const gy = f.y - 180;
        if (f.moveFrame === 22) {
          this.spawnTaylorLightning(f.x + f.facing * 260, this.stage.floorY, 0);
          sound.play('thunderBolt');
        } else if (f.moveFrame === 40) {
          this.spawnTaylorLightning(f.x + f.facing * 320, this.stage.floorY, 1);
          sound.play('thunderBolt');
        } else if (f.moveFrame === 56) {
          this.triggerShake(8, 10);
          sound.play('cameraFlash');
        } else if (f.moveFrame === 96) {
          this.spawnGuitarBolt(gx, gy, f.facing, -0.35, 0);
          this.spawnGuitarBolt(gx, gy, f.facing, 0.12, 1);
          sound.play('thunderBolt');
        } else if (f.moveFrame === 110) {
          this.spawnGuitarBolt(gx, gy, f.facing, -0.52, 1);
          this.spawnGuitarBolt(gx, gy, f.facing, 0.05, 0);
          this.spawnGuitarBolt(gxBack, gy, -f.facing, -0.40, 2);
          this.triggerShake(12, 14);
          sound.play('thunderBolt');
        } else if (f.moveFrame === 122) {
          const tx = opp ? opp.x : (f.x + f.facing * 280);
          this.spawnTaylorLightning(tx, this.stage.floorY, 2);
          this.spawnGuitarBolt(gx, gy, f.facing, -0.25, 2);
          this.spawnGuitarBolt(gxBack, gy, -f.facing, -0.25, 0);
          this.triggerShake(16, 18);
          sound.play('thunderBolt');
        } else if (f.moveFrame === 148) {
          this.spawnCallout(f.x, f.y - 310, 'ENCORE!', '#fde047', 1.42);
        }
      }
      // Trigger Dale's Millwall chant right as he starts roaring (fires hit OR whiff!)
      if (m.id === 'millRoar' && f.moveFrame === 6) {
        sound.play('millRoar');
      }
      // Clean 'MILL!!!' callout paired with Dale's custom fx_roarRings sonic wave!
      if (m.id === 'millRoar' && f.moveFrame === 12) {
        this.spawnCallout(f.x + f.facing * 95, f.y - 295, 'MILL!!!', '#38bdf8', 1.18);
      }
      if (m.superKind === 'biggerRodSuper') {
        const mf = f.moveFrame;
        const opp = f.slot === 1 ? this.p2 : this.p1;
        const fDir = f.facing;
        const clampX = (val) => Math.max(this.stageLeft + 110, Math.min(this.stageRight - 110, val));

        // Direct reliable hit helper (zero whiffing, zero meterGain, respects finisher floor!)
        const sharkHit = (dmg, launchY, kb, opts = {}) => {
          if (!opp || opp.hp <= 0) return;
          if (opp.invulnTimer > 0 && !opts.ignoreInvuln) return;
          f.hasHitCurrentMove = true;
          const isFin = !!opts.isFinal;
          const hitMove = {
            ...m,
            damage: dmg,
            chip: 5,
            hitstun: isFin ? 58 : 48,
            blockstun: 16,
            hitstop: isFin ? 12 : 4,
            knockback: kb,
            launchY,
            knockdown: isFin,
            isSuperFinisher: isFin,
            meterGain: 0,
            sound: opts.sound || (isFin ? 'explosion' : 'punchHeavy'),
            spark: 'heavy',
            unblockable: !!opts.unblockable,
            otg: true,
          };
          const ix = opp.x;
          const iy = Math.min(this.stage.floorY - 80, opp.y - 135);
          this.resolveHit(f, opp, hitMove, ix, iy, 'heavy');
          if (opts.callout) {
            this.spawnCallout(ix, Math.max(150, iy - 95), opts.callout, opts.color || '#38bdf8', opts.cScale || 1.05);
          }
          if (opts.shake) this.triggerShake(opts.shake, opts.shakeF || 12);
        };

        // Initialize locked shark target spot under the opponent on frame 1
        if (mf === 1) {
          f._sharkState = null;
          f._sharkLine = null;
          f._sharkStartX = f.x;
          f._sharkTargetX = clampX(opp ? opp.x : f.x + fDir * 340);
          f._sharkSplash = null;
        }
        // Keep target smoothly tracking opponent during cast windup so it ALWAYS breaches right underneath them!
        if (mf < 52 && opp) {
          const desired = clampX(opp.x);
          f._sharkTargetX += (desired - f._sharkTargetX) * 0.22;
        }
        const tx = f._sharkTargetX ?? clampX(f.x + fDir * 340);

        // Reset overlays cleanly each frame before setting current act's single shark part
        f._sharkState = null;
        f._sharkSplash = null;
        f._sharkLine = null;

        // === ACT 1 (mf 0..55): super_1 — Cast rod & violent underwater tug ===
        if (mf <= 55) {
          f.setAnim('super_1', mf === 1);
          f.animFrame = Math.min(11, Math.floor((mf / 56) * 12));
          f.y = this.stage.floorY; f.grounded = true; f.vx = 0;
          if (mf === 26) {
            sound.play('rodCast');
            this.spawnCallout(f.x + fDir * 55, f.y - 280, 'CAST!', '#7dd3fc', 0.96);
          }
          if (mf >= 28) {
            f._sharkLine = { x1: f.x + fDir * 95, y1: f.y - 190, x2: tx, y2: this.stage.floorY - 12, t: mf };
          }
          if (mf === 42) {
            sound.play('rodHook');
            this.spawnCallout(tx, this.stage.floorY - 220, 'BITE!!', '#fde047', 1.15);
            this.particles.push({ kind: 'ring', x: tx, y: this.stage.floorY - 12, r: 95, vr: 14, life: 16, maxLife: 16, color: '#38bdf8' });
            this.triggerShake(8, 12);
          }
        }
        // === ACT 2 (mf 56..127): super_2 — Giant Shark Head breach swallows rod + launches opponent! ===
        else if (mf <= 127) {
          f.setAnim('super_2', mf === 56);
          f.animFrame = Math.min(11, Math.floor(((mf - 56) / 72) * 12));
          f.y = this.stage.floorY; f.grounded = true; f.vx = 0;
          // Splash crown erupts right underneath opponent
          if (mf <= 104) {
            f._sharkSplash = {
              x: tx, y: this.stage.floorY + 14,
              frame: Math.min(10, Math.floor(((mf - 56) / 48) * 11)),
              scale: 2.35, alpha: mf > 94 ? Math.max(0, 1 - (mf - 94) / 10) : 1.0,
            };
          }
          // ONLY Shark Head visible during Act 2!
          const hp = (mf - 58) / 68;
          if (hp >= 0 && hp <= 1) {
            f._sharkState = {
              part: 'sharkHead',
              frame: Math.min(11, Math.floor(hp * 12)),
              x: tx,
              y: this.stage.floorY + 34,
              facing: -fDir, // faces toward Dale to bite his fishing rod!
              scale: 2.15,
              alpha: 1,
              behind: false,
            };
          }
          if (mf === 60) {
            sound.play('explosion');
            this.spawnDust(tx, this.stage.floorY, 14);
          }
          if (mf === 64) {
            sharkHit(32, -710, 18, { callout: 'JAWS!!', color: '#7dd3fc', cScale: 1.25, shake: 14, shakeF: 16 });
          }
          if (mf === 82) {
            sharkHit(24, -520, 16, { callout: 'CHOMP!', color: '#f87171', cScale: 1.2, shake: 12, shakeF: 14, sound: 'punchHeavy' });
            this.spawnSpark(tx, this.stage.floorY - 190, 'heavy');
          }
          if (mf === 106) {
            this.spawnCallout(f.x, f.y - 290, 'MY ROD!!', '#fde047', 1.05);
          }
        }
        // === ACT 3 (mf 128..263): super_3 — Bare-Knuckle Flurry right beside shark, alternating Fin & Head! ===
        else if (mf <= 263) {
          f.setAnim('super_3', mf === 128);
          // Stay low right beside the shark & opponent (NOT high overhead!)
          const brawlX = clampX(tx - fDir * 86);
          if (mf < 146) {
            const p = (mf - 128) / 18;
            f.x += (brawlX - f.x) * 0.22;
            f.y = this.stage.floorY - Math.sin(p * Math.PI * 0.5) * 34;
          } else {
            f.x += (clampX((opp ? opp.x : tx) - fDir * 78) - f.x) * 0.12;
            f.y = this.stage.floorY - (26 + Math.abs(Math.sin((mf - 146) * 0.14)) * 26);
          }
          f.grounded = false; f.vx = 0; f.vy = 0;
          // Tight looping bare-knuckle punch combo (hooks, uppercuts, haymakers)!
          const punchLoop = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14];
          f.animFrame = punchLoop[Math.floor((mf - 128) / 3) % punchLoop.length];

          // Subtle cyan speed after-images during Dale's flurry!
          if (mf % 5 === 0) {
            f.afterImages = f.afterImages || [];
            f.afterImages.push({ x: f.x, y: f.y, facing: f.facing, anim: f.anim, animFrame: f.animFrame, life: 8, maxLife: 8, color: '#38bdf8' });
          }

          // Alternate 1 shark part at a time: Fin -> Head+Splash -> Fin -> Head+Splash -> Tail Whip!
          if (mf <= 159) {
            // Fin pass 1
            const sub = (mf - 128) / 31;
            const finX = clampX(tx - fDir * 240 + fDir * 480 * sub);
            f._sharkState = {
              part: 'sharkFin',
              frame: Math.floor((mf - 128) * 0.42) % 12,
              x: finX,
              y: this.stage.floorY + 34,
              facing: fDir,
              scale: 1.75,
              alpha: 1,
              behind: true,
            };
          } else if (mf <= 191) {
            // Shark Head breach #1 right beside Dale's punches!
            const hp = (mf - 160) / 32;
            f._sharkState = {
              part: 'sharkHead',
              frame: Math.min(11, Math.floor(hp * 12)),
              x: clampX(tx + fDir * 12),
              y: this.stage.floorY + 30,
              facing: -fDir,
              scale: 1.95,
              alpha: 1,
              behind: false,
            };
            f._sharkSplash = {
              x: clampX(tx + fDir * 12),
              y: this.stage.floorY + 14,
              frame: Math.min(10, Math.floor(hp * 11)),
              scale: 2.05,
              alpha: hp > 0.78 ? Math.max(0, 1 - (hp - 0.78) / 0.22) : 0.95,
            };
          } else if (mf <= 217) {
            // Fin pass 2 (cruising back the opposite direction)
            const sub = (mf - 192) / 25;
            const finX = clampX(tx + fDir * 240 - fDir * 480 * sub);
            f._sharkState = {
              part: 'sharkFin',
              frame: Math.floor((mf - 192) * 0.45) % 12,
              x: finX,
              y: this.stage.floorY + 34,
              facing: -fDir,
              scale: 1.75,
              alpha: 1,
              behind: true,
            };
          } else if (mf <= 241) {
            // Shark Head breach #2 popping up right in front of Dale's uppercuts!
            const hp = (mf - 218) / 24;
            f._sharkState = {
              part: 'sharkHead',
              frame: Math.min(11, Math.floor(hp * 12)),
              x: clampX(tx + fDir * 8),
              y: this.stage.floorY + 30,
              facing: -fDir,
              scale: 2.0,
              alpha: 1,
              behind: false,
            };
            f._sharkSplash = {
              x: clampX(tx + fDir * 8),
              y: this.stage.floorY + 14,
              frame: Math.min(10, Math.floor(hp * 11)),
              scale: 2.1,
              alpha: hp > 0.78 ? Math.max(0, 1 - (hp - 0.78) / 0.22) : 0.95,
            };
          } else {
            // Closing Tail Whip sweep!
            const tp = (mf - 242) / 22;
            f._sharkState = {
              part: 'sharkTail',
              frame: Math.min(14, Math.floor(tp * 15)),
              x: clampX(tx + fDir * 48),
              y: this.stage.floorY + 34,
              facing: -fDir,
              scale: 2.15,
              alpha: 1,
              behind: false,
            };
          }

          if (mf === 142) sharkHit(18, -360, 14, { sound: 'punchLight' });
          if (mf === 168) sharkHit(22, -410, 12, { sound: 'punchHeavy', callout: 'BAM!', color: '#7dd3fc', cScale: 1.0, shake: 9, shakeF: 10 });
          if (mf === 198) sharkHit(18, -380, 10, { sound: 'punchLight' });
          if (mf === 224) sharkHit(24, -440, 12, { sound: 'punchHeavy', callout: 'UPPERCUT!', color: '#fde047', cScale: 1.08, shake: 10, shakeF: 12 });
          if (mf === 250) sharkHit(26, -480, -18, { sound: 'knockdownSlam', callout: 'TAIL WHIP!', color: '#38bdf8', cScale: 1.18, shake: 12, shakeF: 14 });
        }
        // === ACT 4 (mf 264..327): super_4 — Heavy landing hook & clamping both hands onto the shark ===
        else if (mf <= 327) {
          f.setAnim('super_4', mf === 264);
          f.animFrame = Math.min(11, Math.floor(((mf - 264) / 64) * 12));
          f.y = this.stage.floorY; f.grounded = true; f.vx = 0;
          if (mf === 264) {
            sound.play('knockdownSlam');
            this.spawnDust(f.x, this.stage.floorY, 10);
            this.triggerShake(10, 12);
          }
          if (mf === 268) {
            sharkHit(22, -490, 8, { sound: 'punchHeavy', callout: 'GOTCHA!', color: '#fde047', cScale: 1.1 });
          }
          // Pin opponent helplessly inside Dale's close-up haul slam zone right in front of him!
          if (opp && mf >= 280 && opp.hp > 0) {
            const haulX = clampX(f.x + fDir * 155);
            opp.x += (haulX - opp.x) * 0.18;
            opp.invulnTimer = 0;
            if (opp.state !== 'knockdown') {
              opp.state = 'hit';
              opp.stunTimer = Math.max(opp.stunTimer || 0, 26);
            }
          }
        }
        // === ACT 5 (mf 328..399): super_5 — THE GREAT WHITE HAUL & FLOOR SLAM FINISHER! ===
        else if (mf <= 399) {
          f.setAnim('super_5', mf === 328);
          const hp = (mf - 328) / 72;
          f.animFrame = Math.min(11, Math.floor(hp * 12));
          f.y = this.stage.floorY; f.grounded = true; f.vx = 0;
          const slamX = clampX(f.x + fDir * 155);

          // Keep opponent trapped beneath the crashing shark right until impact!
          if (opp && mf < 364 && opp.hp > 0) {
            opp.invulnTimer = 0;
            opp.x += (slamX - opp.x) * 0.2;
          }

          // ONLY Full Great White Shark body visible — close to Dale's hands!
          f._sharkState = {
            part: 'sharkHaul',
            frame: Math.min(11, Math.floor(hp * 12)),
            x: slamX,
            y: this.stage.floorY + 26,
            facing: -fDir,
            scale: 2.05,
            alpha: 1,
            behind: false,
          };
          if (mf >= 360) {
            f._sharkSplash = {
              x: slamX, y: this.stage.floorY + 14,
              frame: Math.min(10, Math.floor(((mf - 360) / 40) * 11)),
              scale: 2.3, alpha: mf > 390 ? Math.max(0, 1 - (mf - 390) / 10) : 1.0,
            };
          }
          if (mf === 364) {
            sharkHit(105, -640, 620, { isFinal: true, ignoreInvuln: true, sound: 'explosion', callout: 'BIGGER ROD!!', color: '#fde047', cScale: 1.38, shake: 20, shakeF: 24 });
            sound.play('knockdownSlam');
            this.spawnDust(slamX, this.stage.floorY, 24);
            this.particles.push({ kind: 'ring', x: slamX, y: this.stage.floorY - 24, r: 220, vr: 18, life: 22, maxLife: 22, color: '#38bdf8' });
            this.particles.push({ kind: 'ring', x: slamX, y: this.stage.floorY - 24, r: 150, vr: 14, life: 18, maxLife: 18, color: '#ffffff' });
          }
        }
        // === ACT 6 (mf 400..467): super_6 — Reclaims gleaming fishing rod from shark's mouth! ===
        else {
          f.setAnim('super_6', mf === 400);
          f.animFrame = Math.min(11, Math.floor(((mf - 400) / 68) * 12));
          f.y = this.stage.floorY; f.grounded = true; f.vx = 0;
          const slamX = clampX(f.x + fDir * 155);
          const fadeOut = mf > 442 ? Math.max(0, 1 - (mf - 442) / 25) : 1;
          if (fadeOut > 0.02) {
            f._sharkState = {
              part: 'sharkHaul',
              frame: 11,
              x: slamX,
              y: this.stage.floorY + 26,
              facing: -fDir,
              scale: 2.05,
              alpha: fadeOut,
              behind: true, // Dale stands close right in front reaching straight into its jaws!
            };
          }
          if (mf === 422) {
            sound.play('rodHook');
            this.spawnCallout(f.x + fDir * 60, f.y - 295, 'GOT IT BACK!', '#7dd3fc', 1.05);
            this.spawnSpark(f.x + fDir * 45, f.y - 210, 'block');
          }
          if (mf >= 467) {
            f._sharkState = null;
            f._sharkSplash = null;
            f._sharkLine = null;
          }
        }
      }
      // Friction on lunge moves (long slick slide for Robin's slide tackles & Janice's ski-skid!)
      if (f.grounded && m.lungeX) {
        f.vx *= (m.slideFriction || 0.87);
        if (m.slideFriction && f.moveFrame >= 2 && f.moveFrame % 2 === 0) {
          if (f.def.id === 'janice' && f.currentMoveKey === 'special2') {
            for (let s = 0; s < 3; s++) {
              this.particles.push({
                x: f.x - f.facing * (22 + Math.random() * 24),
                y: f.y - 6 - Math.random() * 24,
                vx: -f.facing * (140 + Math.random() * 220),
                vy: -45 - Math.random() * 140,
                r: 4 + Math.random() * 4.5,
                life: 16, maxLife: 16,
                color: Math.random() < 0.45 ? '#ffffff' : '#bae6fd',
              });
            }
          } else if (f.moveFrame >= 4) {
            this.spawnDust(f.x - f.facing * 18, f.y, 1);
          }
        }
      }
      // Friction on charged-attack forward release lunge so it snaps into range without sliding forever
      if (f._chargeLungeActive && f.grounded) {
        f.vx *= 0.86;
        if (Math.abs(f.vx) < 12) {
          f.vx = 0;
          f._chargeLungeActive = false;
        }
      }
      const total = m.startup + m.active + m.recovery;
      if (f.moveFrame >= total) {
        if (opp && opp.snowCaptured && f.avalancheCapturedOpp) {
          this.releaseSnowCaptured(opp, f, f.facing, opp.hp <= 0);
        }
        f.currentMove = null;
        f.currentMoveKey = null;
        f._chargeLungeActive = false;
        f.saberTrail = [];
        f.afterImages = [];
        f.hideOffscreen = false;
        f._superPaceTick = 0;
        f.avalancheCamX = null;
        f.avalancheCapturedOpp = false;
        f.vx = 0;
        if (f.grounded) {
          f.state = f.crouching ? 'crouch' : 'idle';
          f.setAnim(f.crouching ? 'crouch' : 'idle');
        } else {
          f.state = 'jump';
          f.setAnim('jump');
        }
      }
      return;
    }

    if (f.state === 'block') {
      f.stunTimer--;
      f.vx *= 0.84;
      if (f.stunTimer <= 0) {
        f.state = f.crouching ? 'crouch' : 'idle';
        f.setAnim(f.crouching ? 'crouch' : 'idle');
      }
      return;
    }

    if (f.state === 'guardBreak') {
      f.stunTimer--;
      f.vx *= 0.86;
      if (f.stunTimer <= 0) {
        f.guard = GAME_CONFIG.maxGuard * 0.5;
        f.state = 'idle';
        f.setAnim('idle');
      }
      return;
    }

    if (f.state === 'thrown' && f.throwData) {
      const td = f.throwData;
      // 8-frame grab-break (throw tech) window for normal throws!
      if ((f.throwTechWindow || 0) > 0 && !td.isCommandGrab && td.kind !== 'avalancheSnowball' && td.kind !== 'fishingHook') {
        f.throwTechWindow--;
        if (!f.isCpu && td.attacker) {
          const defInp = f.slot === 1 ? this.input.p1 : this.input.p2;
          if (defInp?.peek?.('throw')) {
            defInp.consume('throw');
            this.breakThrow(td.attacker, f, td.preHp ?? null);
            return;
          }
        }
      }
      td.frame++;
      if (td.kind === 'forceHold') {
        if (td.frame <= td.liftFrames) {
          // Phase 1: Floating straight UP in front of Mat (NOT touching!) with subtle telekinetic shake
          const lt = td.frame / td.liftFrames;
          const ease = 1 - Math.pow(1 - lt, 3);
          f.x = td.startX + Math.sin(td.frame * 1.9) * 3.5;
          f.y = td.startY + (td.holdY - td.startY) * ease;
        } else {
          // Phase 2: Mat turns 180° & Force-pulls them soaring overhead to his NEW facing direction!
          const t = Math.min(1, (td.frame - td.liftFrames) / (td.duration - td.liftFrames));
          const u = 1 - t;
          f.x = u * u * td.startX + 2 * u * t * td.attacker.x + t * t * td.endX;
          f.y = u * u * td.holdY + 2 * u * t * td.peakY + t * t * td.endY;
        }
      } else if (td.kind === 'bearHug') {
        // Britt leaps upward & spins 180° holding defender tightly before launching them HIGH behind her!
        const p = Math.min(1, td.frame / td.duration);
        const hop = td.frame >= 6 ? Math.sin(Math.min(1, (td.frame - 6) / 18) * Math.PI) * 82 : 0;
        if (td.frame <= td.hugFrames) {
          // Bear hug clinch tight against Britt
          f.x = td.attacker.x + td.oldFacing * (32 * (1 - td.frame / td.hugFrames));
          f.y = this.stage.floorY - 16 - hop;
        } else {
          // Spinning toss up toward the opposite side
          const st = Math.min(1, (td.frame - td.hugFrames) / (td.duration - td.hugFrames));
          f.x = td.attacker.x - td.oldFacing * (96 * st);
          f.y = this.stage.floorY - 16 - hop - 125 * st;
        }
        td.attacker.y = this.stage.floorY - hop;
        td.attacker.grounded = hop <= 1;
      } else if (td.kind === 'netScoop') {
        // Grandad Dale Net Scoop & Yeet: scoop into net -> slam onto ground -> heave over shoulder behind!
        if (td.frame <= td.scoopFrames) {
          const st = td.frame / td.scoopFrames;
          f.x = td.startX + (td.slamX - td.startX) * st;
          f.y = this.stage.floorY - 38 + Math.sin(st * Math.PI) * -32;
        } else if (td.frame <= td.slamFrames) {
          const slt = (td.frame - td.scoopFrames) / (td.slamFrames - td.scoopFrames);
          f.x = td.slamX;
          f.y = this.stage.floorY - 38 * (1 - slt) - 8 * slt;
          if (!td.slammed && slt >= 0.72) {
            td.slammed = true;
            this.spawnDust(f.x, this.stage.floorY, 10);
            this.spawnSpark(f.x, this.stage.floorY - 26, 'heavy');
            this.triggerShake(12, 12);
            sound.play('knockdownSlam');
          }
        } else {
          // Twist hips & heave over shoulder in a soaring spinning arc switching sides!
          const yt = Math.min(1, (td.frame - td.slamFrames) / (td.duration - td.slamFrames));
          const u = 1 - yt;
          f.x = u * u * td.slamX + 2 * u * yt * td.attacker.x + yt * yt * td.endX;
          f.y = u * u * (this.stage.floorY - 12) + 2 * u * yt * td.peakY + yt * yt * td.endY;
        }
      } else if (td.kind === 'fishingHook') {
        // Fishing Rod Hook & Slam: hold taut w/ HOOKED! badge -> yank in semicircular overhead arc -> slam behind!
        if (td.frame <= td.holdFrames) {
          f.x = td.startX + Math.sin(td.frame * 2.1) * 4;
          f.y = td.startY - Math.sin((td.frame / td.holdFrames) * Math.PI) * 18;
        } else {
          const yt = Math.min(1, (td.frame - td.holdFrames) / (td.duration - td.holdFrames));
          const u = 1 - yt;
          // Sweeping semicircular overhead arc right over Dale's head onto the floor behind him!
          f.x = u * u * td.startX + 2 * u * yt * td.attacker.x + yt * yt * td.endX;
          f.y = u * u * td.startY + 2 * u * yt * td.peakY + yt * yt * td.endY;
          if (td.frame % 2 === 0) {
            this.particles.push({
              x: f.x, y: f.y - 60, vx: (Math.random() - 0.5) * 90, vy: (Math.random() - 0.5) * 90,
              r: 5, life: 12, maxLife: 12, color: '#38bdf8',
            });
          }
        }
      } else if (td.kind === 'beamMeUp') {
        // Matching Star Trek cyan/violet dissolve -> instant swap -> opponent rematerializes HIGH in the sky & drops!
        if (td.frame <= td.swapFrame) {
          const dt = td.frame / td.swapFrame;
          f.x = td.defStartX;
          f.y = this.stage.floorY;
          f.beamAlpha = Math.max(0.08, 1 - dt * 0.92);
          td.attacker.x = td.attStartX;
          td.attacker.y = this.stage.floorY;
          td.attacker.beamAlpha = Math.max(0.08, 1 - dt * 0.92);
        } else {
          if (!td.swapped) {
            td.swapped = true;
            // SWAP PLACES! Opponent appears high in the sky over Andrew's old spot!
            td.attacker.x = td.defStartX;
            td.attacker.y = this.stage.floorY;
            td.attacker.facing = -td.oldFacing;
            f.x = td.attStartX;
            f.y = td.endY;
            this.superEffects.push({
              kind: 'transporterBeam', x: td.defStartX, y: this.stage.floorY, life: 16, maxLife: 16, tall: false,
            });
          }
          const rt = Math.min(1, (td.frame - td.swapFrame) / Math.max(1, td.duration - td.swapFrame));
          f.x = td.attStartX;
          f.y = td.endY;
          f.beamAlpha = Math.min(1, 0.1 + rt * 0.9);
          td.attacker.x = td.defStartX;
          td.attacker.y = this.stage.floorY;
          td.attacker.beamAlpha = Math.min(1, 0.1 + rt * 0.9);
        }
      } else if (td.kind === 'avalancheSnowball') {
        // Position/facing/angle are driven directly by Janice's rolling avalanche pass!
        if (!f.snowCaptured || !td.attacker || td.attacker.state !== 'attack' || td.attacker.currentMove?.superKind !== 'avalancheDisaster') {
          this.releaseSnowCaptured(f, td.attacker, td.attacker?.facing || 1, f.hp <= 0);
        }
        return;
      } else if (td.kind === 'tidyToss') {
        // Janice new solo 12-frame spinning throw (no baked-in dummy): keep defender VISIBLE the whole time,
        // whipping them behind/overhead during the spin before slamming forward on release!
        f.hiddenForBakedThrow = false;
        const t = Math.min(1, td.frame / td.duration);
        const px = td.peakX ?? (td.attacker.x - td.oldFacing * 60);
        if (t < 0.52) {
          const p = t / 0.52;
          const ease = 1 - (1 - p) * (1 - p);
          f.x = td.startX + (px - td.startX) * ease;
          f.y = td.startY + (td.peakY - td.startY) * Math.sin(p * Math.PI * 0.5);
        } else {
          const p = (t - 0.52) / 0.48;
          const ease = p * p;
          f.x = px + (td.endX - px) * p;
          f.y = td.peakY + (td.endY - td.peakY) * ease;
        }
      } else if (td.kind === 'holidayHeave') {
        // Paul Holiday Heave: F0-F5 hoist opponent up & back over his shoulder, F6-F8 whip-slam hard into the ground!
        const t = Math.min(1, td.frame / td.duration);
        const px = td.peakX ?? (td.attacker.x - td.oldFacing * 56);
        if (t < 0.58) {
          const p = t / 0.58;
          const ease = 1 - (1 - p) * (1 - p);
          f.x = td.startX + (px - td.startX) * ease;
          f.y = td.startY + (td.peakY - td.startY) * Math.sin(p * Math.PI * 0.5);
        } else {
          const p = (t - 0.58) / 0.42;
          const slamEase = p * p * (1.2 - 0.2 * p);
          f.x = px + (td.endX - px) * p;
          f.y = td.peakY + (td.endY - td.peakY) * Math.min(1, slamEase);
        }
      } else {
        // Quadratic overhead arc (Robin Monkey Flip, Catherine Express Delivery, Sebastian Sand Wedge Flip, Amelia Pastry Toss)
        const t = Math.min(1, td.frame / td.duration);
        const u = 1 - t;
        f.x = u * u * td.startX + 2 * u * t * td.attacker.x + t * t * td.endX;
        f.y = u * u * td.startY + 2 * u * t * td.peakY + t * t * td.endY;
      }
      f.x = Math.max(this.stageLeft + 18, Math.min(this.stageRight - 18, f.x));
      if (td.frame >= td.duration) {
        f.hiddenForBakedThrow = false;
        if (td.kind === 'bearHug') {
          td.attacker.y = this.stage.floorY;
          td.attacker.grounded = true;
          sound.play('jump');
          this.triggerShake(9, 10);
        } else if (td.kind === 'beamMeUp') {
          f.beamAlpha = 1;
          td.attacker.beamAlpha = 1;
          this.spawnCallout(f.x, f.y - 120, 'DROPPED!', '#38bdf8', 1.15);
          this.triggerShake(10, 12);
        } else if (td.kind === 'holidayHeave') {
          // Hard overhead shoulder-slam straight into the floor!
          this.spawnDust(f.x, this.stage.floorY, 18);
          this.spawnSpark(f.x, this.stage.floorY - 20, 'heavy');
          this.spawnCallout(f.x, this.stage.floorY - 140, 'SLAM!', '#facc15', 1.22);
          this.particles.push({
            kind: 'ring', x: f.x, y: this.stage.floorY - 10, r: 90,
            vx: 0, vy: 0, life: 15, maxLife: 15, color: '#facc15',
          });
          this.triggerShake(13, 14);
          this.triggerStagePropsImpact(f.x, 1.25, true);
          sound.play('knockdownSlam');
          f.otgHitUsed = false;
          f.knockdownTimer = f.hp <= 0 ? 90 : 38;
        } else if (td.kind === 'tidyToss') {
          this.spawnDust(f.x, this.stage.floorY, 10);
          this.spawnSpark(f.x, this.stage.floorY - 22, 'heavy');
          this.triggerShake(9, 10);
          this.triggerStagePropsImpact(f.x, 1.0, true);
          sound.play('knockdownSlam');
          f.otgHitUsed = false;
          f.knockdownTimer = f.hp <= 0 ? 90 : 34;
        } else if (td.kind === 'fishingHook') {
          // Brutal ground SLAM right behind Dale (crater shockwave, massive dust, low bounce!)
          this.spawnDust(f.x, this.stage.floorY, 20);
          this.spawnSpark(f.x, this.stage.floorY - 18, 'heavy');
          this.spawnCallout(f.x, this.stage.floorY - 140, 'SLAM!', '#38bdf8', 1.25);
          this.particles.push({
            kind: 'ring', x: f.x, y: this.stage.floorY - 10, r: 95,
            vx: 0, vy: 0, life: 16, maxLife: 16, color: '#38bdf8',
          });
          this.triggerShake(16, 16);
          this.triggerStagePropsImpact(f.x, 1.35, true);
          sound.play('knockdownSlam');
          // Prevent infinite re-hook loop: grant fair wakeup and short cast cooldown after slam!
          f.otgHitUsed = true;
          f.knockdownTimer = f.hp <= 0 ? 90 : 38;
          if (td.attacker) td.attacker.projCooldown = Math.max(td.attacker.projCooldown || 0, 56);
        }
        const forceKnockdown = td.kind === 'fishingHook' || td.kind === 'holidayHeave' || td.kind === 'tidyToss';
        f.state = (f.hp <= 0 || forceKnockdown) ? 'knockdown' : 'hit';
        f.vx = td.launchVx;
        f.vy = td.launchVy;
        f.grounded = false;
        f.throwData = null;
        this.spawnDust(f.x, this.stage.floorY, 6);
      }
      return;
    }

    if (f.state === 'hit') {
      f.stunTimer--;
      if (f.grounded) f.vx *= 0.86;
      if (f.stunTimer <= 0 && f.grounded) {
        f.state = f.crouching ? 'crouch' : 'idle';
        f.setAnim(f.crouching ? 'crouch' : 'idle');
      }
      return;
    }

    if (f.state === 'knockdown') {
      f.knockdownTimer--;
      f.vx *= 0.84;
      if (f.knockdownTimer <= 0 && this.phase === 'fight') {
        const inp = !f.isCpu ? (f.slot === 1 ? this.input.p1 : this.input.p2) : null;
        // Hold Down for delayed wake-up (up to 26 extra frames) to throw off opponent timing
        if (inp?.held?.down && (f.wakeupDelayUsed || 0) < 26) {
          f.knockdownTimer = 1;
          f.wakeupDelayUsed = (f.wakeupDelayUsed || 0) + 1;
          return;
        }
        f.wakeupDelayUsed = 0;
        f.otgHitUsed = false;
        // Press Attack on wake-up for a quick invincible get-up kick/sweep!
        if (inp?.peek?.('atk')) {
          inp.consume('atk');
          if (this.startWakeupAttack(f)) return;
        }
        // Hold Left/Right to roll left or right on wake-up (uses existing rollDodge animation)
        const rollDir = inp?.held?.right ? 1 : (inp?.held?.left ? -1 : 0);
        if (rollDir !== 0) {
          f.state = 'rollDodge';
          f.dodgeKind = 'rollDodge';
          f.dodgeTimer = 24;
          f.dodgeMax = 24;
          f.dodgeDir = rollDir;
          f.vx = rollDir * 980;
          f.invulnTimer = 18;
          f.crouching = false;
          f.setAnim('rollDodge', true);
          this.spawnDust(f.x, this.stage.floorY, 5);
          sound.play('dash');
          return;
        }
        f.state = 'wakeup';
        f.stunTimer = 24;
        f.invulnTimer = 30;
        f.setAnim('wakeup', true);
      }
      return;
    }

    if (f.state === 'wakeup') {
      f.stunTimer--;
      if (f.stunTimer <= 10 && !f.isCpu && this.phase === 'fight') {
        const inp = f.slot === 1 ? this.input.p1 : this.input.p2;
        if (inp?.peek?.('atk')) {
          inp.consume('atk');
          if (this.startWakeupAttack(f)) return;
        }
      }
      if (f.stunTimer <= 0) {
        f.state = 'idle';
        f.otgHitUsed = false;
        f.setAnim('idle');
      }
    }
  }

  startWakeupAttack(f) {
    const fAssets = assets.getFighterAssets(f.def.id);
    const key = fAssets?.images?.crouchKick ? 'crouchKick' : 'lightKick';
    const animKey = fAssets?.images?.wakeupAttack ? 'wakeupAttack' : key;
    const base = getMoveData(f.def, key) || getMoveData(f.def, 'lightKick');
    if (!base) return false;
    f.otgHitUsed = false;
    f.crouching = key === 'crouchKick';
    f.state = 'attack';
    f.currentMoveKey = key;
    f.currentMove = {
      ...base,
      name: 'GET-UP KICK!',
      anim: animKey,
      startup: 6,
      active: 7,
      recovery: 14,
      damage: 55,
      knockback: 520,
      launchY: -360,
      knockdown: false,
      invulnFrames: 18,
      uninterruptible: false,
      height: 'low',
      otg: false,
    };
    f.moveFrame = 0;
    f.hasHitCurrentMove = false;
    f.invulnTimer = 20;
    f.vx = f.facing * 120;
    f.setAnim(animKey, true);
    this.spawnDust(f.x, this.stage.floorY, 7);
    this.particles.push({ kind: 'ring', x: f.x, y: this.stage.floorY - 60, r: 26, vr: 14, life: 12, maxLife: 12, color: '#fde047' });
    this.spawnCallout(f.x, f.y - 255, 'GET-UP!', '#fde047', 1.0);
    sound.play('kickHeavy');
    return true;
  }

  canHitOTG(move, pr = null) {
    if (move?.otg || move?.height === 'low' || move?.anim === 'crouchKick') return true;
    if (pr && (pr.kind === 'football' || pr.kind === 'fishingHook')) return true;
    return false;
  }

  updateFighterPhysics(f) {
    if (f.state === 'thrown' || f.state === 'grabbed') return; // Driven cleanly by throw arc or active grab hold!
    const opp = f === this.p1 ? this.p2 : this.p1;
    if (opp && opp.state === 'thrown' && opp.throwData?.kind === 'bearHug' && opp.throwData.attacker === f) return;
    const dt = GAME_CONFIG.fixedDt;
    const inDaleSkyDive =
      f.state === 'attack' &&
      f.currentMove?.superKind === 'biggerRodSuper' &&
      f.moveFrame >= 128 &&
      f.moveFrame <= 263;
    f.x += f.vx * dt;
    if (!inDaleSkyDive) {
      f.y += f.vy * dt;

      // Gravity (heavier ~1.42x fall gravity for snappy weight, plus crisp fast-fall!)
      if (!f.grounded || f.vy < 0) {
        const fallMult = f.vy > 0 ? (f.fastFalling ? 2.05 : 1.42) : 1.0;
        f.vy += GAME_CONFIG.gravity * fallMult * dt;
      }
    }
    // Spiraling launch spin & wind-vortex trails (both horizontal bullet & vertical sky-rocket up/down!)
    if (f.spiralTimer > 0 && !f.grounded) {
      f.spiralTimer--;
      if (f.spiralMode === 'vertical') {
        f.spiralAngle += 0.68;
        const vdir = f.vy < 0 ? -1 : 1; // trailing below going UP, above spiraling DOWN!
        if (f.spiralTimer % 3 === 0) {
          this.particles.push({
            kind: 'ring', x: f.x, y: f.y - 135 - vdir * 42, r: 32 + (f.spiralTimer % 6) * 4,
            vr: 6, life: 11, maxLife: 11, color: '#38bdf8',
          });
        }
        if (f.spiralTimer % 2 === 0) {
          this.particles.push({
            x: f.x + (Math.random() - 0.5) * 64,
            y: f.y - 135 - vdir * (38 + Math.random() * 48),
            vx: (Math.random() - 0.5) * 85,
            vy: -f.vy * 0.28 + (Math.random() - 0.5) * 40,
            r: 5 + Math.random() * 3.5, streak: true,
            life: 11, maxLife: 11,
            color: Math.random() < 0.45 ? '#38bdf8' : '#fef08a',
          });
        }
      } else {
        f.spiralAngle += 0.56 * (f.vx >= 0 ? 1 : -1);
        const dir = f.vx >= 0 ? 1 : -1;
        if (f.spiralTimer % 3 === 0) {
          this.particles.push({
            kind: 'ring', x: f.x - dir * 24, y: f.y - 135, r: 28 + (f.spiralTimer % 6) * 4,
            vr: 7, life: 11, maxLife: 11, color: '#fef08a',
          });
        }
        if (f.spiralTimer % 2 === 0) {
          this.particles.push({
            x: f.x - dir * (40 + Math.random() * 55),
            y: f.y - 135 + (Math.random() - 0.5) * 68,
            vx: -f.vx * 0.35 + (Math.random() - 0.5) * 40,
            vy: (Math.random() - 0.5) * 60,
            r: 5 + Math.random() * 4, streak: true,
            life: 11, maxLife: 11,
            color: Math.random() < 0.45 ? '#f97316' : '#fef08a',
          });
        }
      }
    } else if (f.grounded && f.spiralTimer > 0) {
      f.spiralTimer = 0;
      f.spiralAngle = 0;
      f.spiralMode = null;
    }

    // Stage floor landing (skip while Dale is in his millwallSuper sky-launch/meteor-dive arc!)
    if (!inDaleSkyDive && f.y >= this.stage.floorY) {
      const wasAir = !f.grounded;
      f.y = this.stage.floorY;
      f.vy = 0;
      f.grounded = true;
      f.fastFalling = false;
      if (wasAir) {
        if (f.state === 'attack' && f.currentMove?.id === 'cannonballDive' && !f.cannonballSplashed) {
          f.cannonballSplashed = true;
          const isEX = !!f.currentMove.isEX;
          this.spawnDust(f.x, this.stage.floorY, 16);
          this.superEffects.push({
            kind: 'fighterFxStrip',
            fighterId: 'dale',
            animKey: 'fx_cannonSplash',
            x: f.x,
            y: this.stage.floorY + 12,
            facing: f.facing,
            scale: isEX ? 1.28 : 1.05,
            additive: false,
            alpha: 0.96,
            life: 30,
            maxLife: 30,
          });
          this.spawnCallout(f.x, this.stage.floorY - 255, isEX ? 'MEGA SPLASH!' : 'SPLASH!', '#38bdf8', 1.15);
          this.particles.push({ kind: 'ring', x: f.x, y: this.stage.floorY - 12, r: 44, vr: isEX ? 20 : 16, life: 20, maxLife: 20, color: '#38bdf8' });
          this.particles.push({ kind: 'ring', x: f.x, y: this.stage.floorY - 12, r: 28, vr: 12, life: 16, maxLife: 16, color: '#e0f2fe' });
          const waterCols = ['#38bdf8', '#7dd3fc', '#bae6fd', '#ffffff', '#0284c7'];
          for (let k = 0; k < (isEX ? 22 : 16); k++) {
            this.particles.push({
              x: f.x + (Math.random() - 0.5) * 64,
              y: this.stage.floorY - 10,
              vx: (Math.random() - 0.5) * 520,
              vy: -220 - Math.random() * 340,
              r: 5 + Math.random() * 6,
              life: 24 + Math.floor(Math.random() * 10),
              maxLife: 34,
              color: waterCols[k % waterCols.length],
            });
          }
          this.triggerShake(isEX ? 13 : 10, isEX ? 14 : 11);
          sound.play('knockdownSlam');
        }
        this.spawnDust(f.x, f.y, 6);
        if (f.state === 'hit' || (f.state === 'knockdown' && f.hp <= 0)) {
          const isKO = f.hp <= 0;
          f.state = 'knockdown';
          f.knockdownTimer = isKO ? 90 : 38;
          if (!isKO) {
            f.setAnim('knockdown', true);
            const kdMeta = assets.getFighterAssets(f.def.id)?.manifest?.animations?.[f.anim];
            f.animFrame = kdMeta ? Math.min(kdMeta.frames - 1, Math.floor(kdMeta.frames * 0.31)) : 2;
            this.triggerShake(10, 12);
            this.spawnDust(f.x, f.y, 10);
            this.triggerStagePropsImpact(f.x, 1.0, true);
            if (Math.min(f.x - this.stageLeft, this.stageRight - f.x) <= 140) {
              this.spawnStageBurst(f.x, f.y - 16, 14);
            }
            sound.play('knockdownSlam');
          } else {
            // If they finished falling in hitAir/hitAirFront, snap smoothly into the floor-impact KO frame (never back to standing!)
            if (f.anim !== 'ko') {
              f.setAnim('ko', true);
              const koMeta = assets.getFighterAssets(f.def.id)?.manifest?.animations?.[f.anim];
              f.animFrame = koMeta ? Math.min(koMeta.frames - 1, Math.floor(koMeta.frames * 0.65)) : 5;
            }
            this.triggerShake(12, 16);
            this.spawnDust(f.x, f.y, 14);
            this.triggerStagePropsImpact(f.x, 1.4, true);
            if (Math.min(f.x - this.stageLeft, this.stageRight - f.x) <= 140) {
              this.spawnStageBurst(f.x, f.y - 16, 18);
            }
            sound.play('knockdownSlam');
          }
        } else if ((f.state === 'attack' && !f.currentMove?.uninterruptible) || f.state === 'jump') {
          f.state = 'idle';
          f.currentMove = null;
          f.currentMoveKey = null;
          f.vx = 0;
          f.setAnim('idle');
          sound.play('land');
        }
      }
    }

    // Stage walls (left gravestones / right roadblock on Dunham Croft!)
    // Allow Janice (and her captured snowball victim!) to roll cleanly off-screen during Avalanche Disaster!
    const inAvalancheRoll = this.isInAvalancheRoll(f) || !!f.snowCaptured;
    const inPitLaunch = f.state === 'attack' && f.currentMove?.superKind === 'boxBoxPitStop' && f.moveFrame >= 194 && f.moveFrame < 328;
    const inBuggyRide = f.state === 'attack' && f.currentMove?.superKind === 'foreBuggyBlitz' && f.moveFrame >= 208 && f.moveFrame < 268;
    if (!inAvalancheRoll && !inPitLaunch && !inBuggyRide) {
      if (f.x < this.stageLeft) {
        if (f.state === 'hit' && f.pendingWallBounce && !f.wallBounceUsed && f.vx < -200 && f.hp > 0) {
          f.x = this.stageLeft + 2;
          f.vx = 350;
          f.vy = -590;
          f.grounded = false;
          f.stunTimer = Math.max(f.stunTimer, 44);
          f.pendingWallBounce = false;
          f.wallBounceUsed = true;
          f.spiralTimer = 0;
          f.spiralAngle = 0;
          f.spiralMode = null;
          f.setAnim('hitAir', true);
          this.spawnCallout(f.x + 64, f.y - 240, 'WALL BOUNCE!', '#fde047', 1.2);
          this.spawnDust(f.x, f.y - 110, 12);
          this.spawnStageBurst(f.x + 12, f.y - 110, 14);
          this.particles.push({ kind: 'ring', x: f.x, y: f.y - 150, r: 58, vr: 14, life: 16, maxLife: 16, color: '#fde047' });
          this.triggerShake(13, 15);
          sound.play('knockdownSlam');
        } else {
          f.x = this.stageLeft;
          if (f.vx < 0) f.vx = 0;
        }
      }
      if (f.x > this.stageRight) {
        if (f.state === 'hit' && f.pendingWallBounce && !f.wallBounceUsed && f.vx > 200 && f.hp > 0) {
          f.x = this.stageRight - 2;
          f.vx = -350;
          f.vy = -590;
          f.grounded = false;
          f.stunTimer = Math.max(f.stunTimer, 44);
          f.pendingWallBounce = false;
          f.wallBounceUsed = true;
          f.spiralTimer = 0;
          f.spiralAngle = 0;
          f.spiralMode = null;
          f.setAnim('hitAir', true);
          this.spawnCallout(f.x - 64, f.y - 240, 'WALL BOUNCE!', '#fde047', 1.2);
          this.spawnDust(f.x, f.y - 110, 12);
          this.spawnStageBurst(f.x - 12, f.y - 110, 14);
          this.particles.push({ kind: 'ring', x: f.x, y: f.y - 150, r: 58, vr: 14, life: 16, maxLife: 16, color: '#fde047' });
          this.triggerShake(13, 15);
          sound.play('knockdownSlam');
        } else {
          f.x = this.stageRight;
          if (f.vx > 0) f.vx = 0;
        }
      }
    }
  }

  resolvePushboxes() {
    if (this.isInAvalancheRoll(this.p1) || this.isInAvalancheRoll(this.p2)) return;
    // Keep both fighters cleanly inside the viewport on wide scrolling stages
    const maxSep = 980;
    const dx = this.p2.x - this.p1.x;
    if (Math.abs(dx) > maxSep) {
      const mid = (this.p1.x + this.p2.x) * 0.5;
      const sign = dx >= 0 ? 1 : -1;
      this.p1.x = mid - sign * (maxSep * 0.5);
      this.p2.x = mid + sign * (maxSep * 0.5);
    }

    if (
      this.p1.state === 'thrown' || this.p2.state === 'thrown' ||
      this.p1.state === 'rollDodge' || this.p2.state === 'rollDodge' ||
      this.p1.state === 'airDodge' || this.p2.state === 'airDodge'
    ) return;
    const a = this.p1.getPushbox();
    const b = this.p2.getPushbox();
    if (!rectsOverlap(a, b)) return;
    const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    if (overlapX <= 0) return;
    const half = overlapX / 2;
    if (this.p1.x <= this.p2.x) {
      this.p1.x -= half;
      this.p2.x += half;
    } else {
      this.p1.x += half;
      this.p2.x -= half;
    }
    // Re-clamp inside stage bounds
    this.p1.x = Math.max(this.stageLeft, Math.min(this.stageRight, this.p1.x));
    this.p2.x = Math.max(this.stageLeft, Math.min(this.stageRight, this.p2.x));
  }

  spawnProjectile(owner, pDef) {
    let spamMult = 1;
    if (!pDef.isEX && !pDef.isSuperProp && pDef.kind !== 'paniniSticker' && pDef.kind !== 'superStar' && pDef.kind !== 'paulItem') {
      if (owner.projLastKind === pDef.kind && (owner.projSpamDecayTimer || 0) > 0) {
        owner.projSpamCount = (owner.projSpamCount || 0) + 1;
      } else {
        owner.projSpamCount = 1;
        owner.projLastKind = pDef.kind;
      }
      owner.projSpamDecayTimer = 150;
      spamMult = Math.max(0.50, 1 - Math.max(0, owner.projSpamCount - 2) * 0.15);
    }
    this.projectiles.push({
      owner: owner.slot,
      def: pDef,
      kind: pDef.kind,
      x: owner.x + owner.facing * pDef.offsetX,
      y: owner.y + pDef.offsetY,
      vx: owner.facing * pDef.vx,
      vy: pDef.vy || 0,
      facing: owner.facing,
      radius: pDef.radius,
      life: pDef.life || 140,
      maxLife: pDef.life || 140,
      rot: 0,
      hitsLeft: pDef.maxHits || 1,
      hitCooldown: 0,
      returning: false,
      spamMult,
    });
  }

  updateProjectiles() {
    const dt = GAME_CONFIG.fixedDt;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life--;
      if (pr.isBomb) {
        pr.fuseLeft = (pr.fuseLeft ?? pr.life) - 1;
        if (pr.fuseLeft <= 72 && pr.fuseLeft > 0 && pr.fuseLeft % 6 === 0) {
          this.particles.push({
            x: pr.x + (Math.random() - 0.5) * 18,
            y: pr.y - 16 + (Math.random() - 0.5) * 12,
            vx: (Math.random() - 0.5) * 100,
            vy: -90 - Math.random() * 80,
            r: 4 + Math.random() * 2.5,
            life: 10,
            maxLife: 10,
            color: pr.fuseLeft % 12 === 0 ? '#fde047' : '#fb923c',
          });
        }
        if (pr.fuseLeft <= 0) {
          this.detonatePokeBomb(pr.x, pr.y, pr.owner, false);
          this.projectiles.splice(i, 1);
          continue;
        }
      }
      if (pr.hitCooldown > 0) pr.hitCooldown--;
      pr.rot += (pr.spinVel !== undefined ? pr.spinVel : 0.34) * pr.facing;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      if (pr.def.gravity) pr.vy += pr.def.gravity * dt;

      // Pokéball, Football, Cricket Ball, Harvey Bunny, Putt Shot, F1 Tyre & Stray Golf Ball lively ground bounce!
      if (!pr.def.noGroundBounce && (pr.kind === 'pokeball' || pr.kind === 'football' || pr.kind === 'cricketBall' || pr.kind === 'golfBall' || pr.kind === 'sebGolfBall' || pr.kind === 'cathBunny' || pr.kind === 'cathF1Tyre') && pr.y > this.stage.floorY - pr.radius) {
        pr.y = this.stage.floorY - pr.radius;
        if (pr.kind === 'sebGolfBall') {
          pr.vy = -Math.min(140, Math.abs(pr.vy) * 0.28);
        } else if (pr.kind === 'cathBunny') {
          pr.vy = -Math.max(320, Math.min(440, Math.abs(pr.vy) * 0.88));
        } else if (pr.kind === 'cathF1Tyre') {
          pr.vy = -Math.max(340, Math.min(490, Math.abs(pr.vy) * 0.82));
        } else {
          pr.vy = -Math.abs(pr.vy) * (pr.kind === 'football' ? 0.86 : pr.kind === 'golfBall' ? 0.78 : pr.kind === 'cricketBall' ? 0.62 : 0.68);
        }
        if (pr.kind === 'cricketBall') {
          // Real seam-bouncer skid: accelerates slightly off the pitch with a lower bounce!
          const maxSpd = 1090;
          pr.vx = Math.sign(pr.vx) * Math.min(maxSpd, Math.abs(pr.vx) * 1.04);
        }
        this.spawnDust(pr.x, this.stage.floorY, pr.kind === 'football' || pr.kind === 'cathF1Tyre' ? 6 : 4);
      } else if (pr.kind === 'ameliaFlourBag' && pr.y > this.stage.floorY - pr.radius) {
        // Flour bag bursts into a lingering white cloud on hitting the floor!
        this.superEffects.push({
          kind: 'ameliaFlourBurst', x: pr.x, y: this.stage.floorY - 90,
          facing: pr.facing, life: 42, maxLife: 42,
        });
        sound.play('snowBurst');
        this.spawnDust(pr.x, this.stage.floorY, 10);
        this.applyNormalProjExitCooldown(pr);
        this.projectiles.splice(i, 1);
        continue;
      } else if (pr.def.noGroundBounce && pr.y > this.stage.floorY - pr.radius) {
        this.spawnDust(pr.x, this.stage.floorY, 6);
        this.applyNormalProjExitCooldown(pr);
        this.projectiles.splice(i, 1);
        continue;
      }
      // Record glowing after-image trail & dynamically switch high/low block height for Robin's Football!
      if (pr.kind === 'football') {
        if (!pr.trail) pr.trail = [];
        pr.trail.push({ x: pr.x, y: pr.y, rot: pr.rot });
        if (pr.trail.length > 6) pr.trail.shift();
        if (pr.def.dynamicBounceHeight) {
          const distFromFloor = this.stage.floorY - pr.y;
          pr.dynamicHeight = distFromFloor >= 122 ? 'high' : (distFromFloor <= 62 ? 'low' : 'mid');
        }
      }

      // Britt's Anchor boomerang return
      if (pr.def.boomerang && pr.life < pr.maxLife * 0.45 && !pr.returning) {
        pr.returning = true;
        pr.vx = -pr.vx * 0.85;
      }

      // Trailing glow particles
      if (this.frameCount % 2 === 0 || pr.def.isEX) {
        const col = pr.def.isEX ? '#fde047' :
          pr.kind === 'pokeball' ? '#f87171' :
          pr.kind === 'football' ? '#fef08a' :
          pr.kind === 'snowball' ? '#e0f2fe' :
          pr.kind === 'cricketBall' ? '#ef4444' :
          pr.kind === 'briefcase' ? '#d97706' :
          pr.kind === 'paniniSticker' ? '#facc15' :
          pr.kind === 'vinyl' ? '#facc15' :
          pr.kind === 'anchor' ? '#94a3b8' :
          pr.kind === 'fishingHook' ? '#38bdf8' :
          '#fde047';
        this.particles.push({
          x: pr.x - pr.facing * 12,
          y: pr.y + (Math.random() - 0.5) * 20,
          vx: (Math.random() - 0.5) * 60,
          vy: (Math.random() - 0.5) * 60,
          r: pr.kind === 'superStar' ? 9 : pr.def.isEX ? 7 : pr.kind === 'fishingHook' ? 5 : 4,
          life: 14,
          maxLife: 14,
          color: col,
        });
      }

      // Projectile vs Projectile clash (Super cancels regular projectiles cleanly once)
      for (let j = i - 1; j >= 0; j--) {
        const o = this.projectiles[j];
        if (o.owner !== pr.owner && o.life > 0 && pr.life > 0 && Math.hypot(o.x - pr.x, o.y - pr.y) < o.radius + pr.radius) {
          const cx = (o.x + pr.x) / 2;
          const cy = (o.y + pr.y) / 2;
          this.spawnSpark(cx, cy, 'heavy');
          this.spawnOptionalVfx('clashBurst', cx, cy, { size: 180, life: 14, grow: true });
          this.spawnCallout(cx, cy - 40, 'CLASH!', '#38bdf8', 0.9);
          sound.play('block');
          if (pr.kind === 'superStar' && o.kind !== 'superStar') {
            o.life = 0;
          } else if (o.kind === 'superStar' && pr.kind !== 'superStar') {
            pr.life = 0;
          } else {
            pr.life = 0;
            o.life = 0;
          }
        }
      }

      // Check hit against defender with strict hitsLeft cap!
      const attacker = pr.owner === 1 ? this.p1 : this.p2;
      const defender = pr.owner === 1 ? this.p2 : this.p1;
      const allowOTG = this.canHitOTG(pr.def, pr);
      const isPaulSuperProp = pr.kind === 'paulItem' || pr.propKind === 'beerBarrelSprite';
      const defMove = defender.currentMove;
      const defDashProjInvuln =
        defender.state === 'dashForward' &&
        defender.grounded &&
        defender.dashTimer >= 4 &&
        defender.dashTimer <= 11;
      const defProjLowProfile =
        pr.kind !== 'fishingHook' &&
        pr.kind !== 'superStar' &&
        !isPaulSuperProp &&
        !pr.def.isSuperProp &&
        !pr.def.unavoidable &&
        ((defender.state === 'attack' &&
          defMove?.projInvulnFrames &&
          defender.moveFrame >= defMove.projInvulnFrames[0] &&
          defender.moveFrame <= defMove.projInvulnFrames[1]) ||
         defDashProjInvuln);
      const hurt = defProjLowProfile ? null : defender.getHurtbox(allowOTG, isPaulSuperProp);
      // Force Reflect / Jedi Pulse: reflects non-super enemy projectiles right back at the sender!
      const defCanReflect =
        pr.kind !== 'fishingHook' &&
        pr.kind !== 'superStar' &&
        !isPaulSuperProp &&
        !pr.def.isSuperProp &&
        !pr.def.unavoidable &&
        defender.state === 'attack' &&
        ((defMove?.reflectFrames && defender.moveFrame >= defMove.reflectFrames[0] && defender.moveFrame <= defMove.reflectFrames[1]) ||
         (defender.isCharging && defender.chargeDir === 'down' && defender.def.id === 'mat'));
      if (defCanReflect && !pr.reflected && Math.abs(pr.x - defender.x) < 150 && pr.y > defender.y - 300) {
        this.applyNormalProjExitCooldown(pr);
        pr.reflectedFrom = pr.owner;
        pr.owner = defender.slot;
        pr.facing = defender.facing;
        pr.vx = Math.abs(pr.vx) * 1.18 * defender.facing;
        pr.reflected = true;
        pr.returning = true;
        pr.def = { ...pr.def, boomerang: false, damage: Math.round((pr.def.damage || 80) * 0.75) };
        pr.life = Math.min(pr.life, 78);
        this.spawnSpark(pr.x, pr.y, 'flash');
        this.spawnCallout(defender.x, defender.y - 295, 'REFLECT!', '#67e8f9', 1.2);
        this.particles.push({ kind: 'ring', x: pr.x, y: pr.y, r: 42, vr: 12, life: 14, maxLife: 14, color: '#67e8f9' });
        this.triggerShake(7, 8);
        sound.play('parry');
        continue;
      }
      if (hurt && pr.hitsLeft > 0 && pr.hitCooldown <= 0 && pr.life > 0) {
        const prBox = { x: pr.x - pr.radius, y: pr.y - pr.radius, w: pr.radius * 2, h: pr.radius * 2 };
        if (rectsOverlap(prBox, hurt)) {
          const prevState = defender.state;
          const wasOTG = prevState === 'knockdown';
          const canBlockHook =
            (defender.grounded || (!defender.grounded && defender.shieldActive)) &&
            (defender.isBlocking || prevState === 'walkBack') &&
            prevState !== 'attack' &&
            prevState !== 'hit' &&
            prevState !== 'guardBreak' &&
            prevState !== 'knockdown';
          const wasBlocking = canBlockHook;
          const prMoveBase = pr.dynamicHeight ? { ...pr.def, _dynamicHeight: pr.dynamicHeight } : pr.def;
          const rawChip = prMoveBase.chip || 0;
          const rawGuardDmg = prMoveBase.guardDmg || 0;
          const prMove = pr.spamMult && pr.spamMult < 1
            ? {
                ...prMoveBase,
                damage: Math.max(1, Math.round((prMoveBase.damage || 50) * pr.spamMult)),
                chip: rawChip > 0 ? Math.max(1, Math.round(rawChip * pr.spamMult)) : 0,
                guardDmg: rawGuardDmg > 0 ? Math.max(1, Math.round(rawGuardDmg * pr.spamMult)) : 0,
              }
            : prMoveBase;
          if (pr.kind === 'fishingHook' && !canBlockHook && defender.invulnTimer <= 0 && defender.state !== 'thrown') {
            // Check 1-hit armor before hooking!
            const hookDefMove = defender.currentMove;
            const hasHookArmor =
              hookDefMove?.armorFrames &&
              defender.state === 'attack' &&
              defender.moveFrame >= hookDefMove.armorFrames[0] &&
              defender.moveFrame <= hookDefMove.armorFrames[1] &&
              !defender.armorHitsUsed &&
              !pr.def.isEX;
            if (hasHookArmor) {
              this.resolveHit(attacker, defender, prMove, pr.x, pr.y, 'heavy');
              pr.hitsLeft = 0;
              pr.life = 0;
            } else {
              // HOOKED! Lock defender, show stylized HOOKED! badge + reticle, switch Dale to slam part 2!
              if (wasOTG) {
                defender.otgHitUsed = true;
                this.spawnCallout(defender.x, defender.y - 105, 'OTG!', '#38bdf8', 1.0);
              }
              const oldFacing = attacker.facing;
              const clampX = (x) => Math.max(this.stageLeft + 24, Math.min(this.stageRight - 24, x));
              attacker.state = 'attack';
              attacker.currentMove = { ...getMoveData(attacker.def, 'special2'), startup: 0, active: 0, recovery: 30, type: 'hookYank' };
              attacker.moveFrame = 0;
              attacker.hasHitCurrentMove = true;
              attacker.setAnim('special2_part2', true);
              const hookGain = pr.def.isEX ? 0 : Math.max(0, Math.round((pr.def.meterGain ?? 10) * 0.50));
              if (hookGain > 0) attacker.meter = Math.min(GAME_CONFIG.maxSuper, attacker.meter + hookGain);
              attacker.comboCount++;
              attacker.comboTimer = 52;
              const hookScale = Math.max(0.45, 1 - (attacker.comboCount - 1) * 0.1);
              const hookDmg = Math.max(1, Math.round((prMove.damage || 74) * hookScale));
              attacker.comboDamage += hookDmg;
              defender.meter = Math.min(GAME_CONFIG.maxSuper, defender.meter + 4);
              defender.state = 'thrown';
              defender.grounded = false;
              defender.crouching = false;
              defender.isBlocking = false;
              defender.stunTimer = 46;
              defender.vx = 0;
              defender.vy = 0;
              defender.setAnim('hitAir', true);
              defender.throwData = {
                kind: 'fishingHook',
                attacker,
                oldFacing,
                frame: 0,
                holdFrames: 11,
                duration: 30,
                startX: clampX(defender.x),
                startY: Math.min(defender.y, this.stage.floorY - 12),
                endX: clampX(attacker.x - oldFacing * 145),
                peakY: this.stage.floorY - 355,
                endY: this.stage.floorY - 18,
                launchVx: -oldFacing * 150,
                launchVy: -240,
              };
              this.superEffects.push({
                kind: 'hookReticle',
                target: defender,
                x: defender.x,
                y: defender.y - 165,
                life: 24,
                maxLife: 24,
              });
              this.applyDamage(attacker, defender, hookDmg, 6, false, null);
              this.spawnSpark(defender.x, defender.y - 150, 'block');
              this.triggerShake(10, 12);
              sound.play('rodHook');
              pr.hitsLeft = 0;
              pr.life = 0;
            }
          } else {
            const hitResult = this.resolveHit(attacker, defender, prMove, pr.x, pr.y, pr.kind === 'superStar' ? 'flash' : 'heavy');
            if (pr.isBomb) {
              this.detonatePokeBomb(pr.x, pr.y, pr.owner, false, defender.slot);
              pr.hitsLeft = 0;
              pr.life = 0;
            } else if (pr.propKind === 'beerBarrelSprite') {
              this.superEffects.push({
                kind: 'paulBarrelImpact',
                x: pr.x,
                y: pr.y,
                facing: pr.facing,
                life: 36,
                maxLife: 36,
              });
              this.triggerShake(20, 18);
              sound.play('toolboxSlam');
            } else if (pr.kind === 'ameliaFlourBag') {
              this.superEffects.push({
                kind: 'ameliaFlourBurst',
                x: pr.x,
                y: pr.y,
                facing: pr.facing,
                life: 44,
                maxLife: 44,
              });
              if (pr.def.slowTimer && hitResult === 'hit') {
                defender.slowTimer = Math.max(defender.slowTimer || 0, pr.def.slowTimer);
                this.spawnCallout(defender.x, defender.y - 305, 'FLOUR!', '#f8fafc', 1.05);
              }
              sound.play('snowBurst');
            }
            pr.hitsLeft--;
            pr.hitCooldown = 10;
            if (pr.hitsLeft <= 0) {
              pr.life = 0;
            }
          }
        }
      }

      if (pr.life <= 0 || pr.x < this.cameraX - GAME_CONFIG.width * 0.7 || pr.x > this.cameraX + GAME_CONFIG.width * 0.7 || pr.x < -120 || pr.x > this.worldWidth + 120) {
        if (pr.isBomb && pr.hitsLeft > 0) {
          this.detonatePokeBomb(pr.x, pr.y, pr.owner, false);
        }
        this.applyNormalProjExitCooldown(pr);
        this.projectiles.splice(i, 1);
      }
    }
  }

  updateSebBalls() {
    if (!this.sebBalls || !this.sebBalls.length) return;
    const dt = GAME_CONFIG.fixedDt;
    const minX = Math.max(this.stageLeft + 14, this.cameraX - GAME_CONFIG.width * 0.49);
    const maxX = Math.min(this.stageRight - 14, this.cameraX + GAME_CONFIG.width * 0.49);
    const minY = 82;
    const maxY = this.stage.floorY - 10;

    for (let i = this.sebBalls.length - 1; i >= 0; i--) {
      const b = this.sebBalls[i];
      b.life--;
      if (b.hitCooldown > 0) b.hitCooldown--;

      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.kind === 'float') {
        b.vy += 980 * dt;
        if (b.y > maxY) {
          b.y = maxY;
          b.vy = -Math.abs(b.vy) * 0.52;
        }
      } else {
        b.vy += 220 * dt;
        // Record glowing after-image speed trail!
        b.trail.push({ x: b.x, y: b.y });
        if (b.trail.length > 14) b.trail.shift();

        // Ricochet off floor, ceiling, and camera/stage walls!
        let bounced = false;
        if (b.y > maxY) {
          b.y = maxY;
          b.vy = -Math.max(260, Math.abs(b.vy) * 0.86);
          bounced = true;
        } else if (b.y < minY) {
          b.y = minY;
          b.vy = Math.max(220, Math.abs(b.vy) * 0.82);
          bounced = true;
        }
        if (b.x > maxX) {
          b.x = maxX;
          b.vx = -Math.abs(b.vx) * 0.88;
          bounced = true;
        } else if (b.x < minX) {
          b.x = minX;
          b.vx = Math.abs(b.vx) * 0.88;
          bounced = true;
        }
        if (bounced) {
          if (b.bouncesLeft > 0) {
            b.bouncesLeft--;
            b.hitCooldown = 0;
            this.spawnDust(b.x, Math.min(this.stage.floorY, b.y + 8), 2);
          } else {
            b.life = 0;
          }
        }

        // Check crisp impact against opponent (respecting block/parry with reduced 1 chip!)
        const atk = b.owner === 1 ? this.p1 : this.p2;
        const def = b.owner === 1 ? this.p2 : this.p1;
        if (b.hitsLeft > 0 && b.hitCooldown <= 0 && atk && def && def.invulnTimer <= 0 && def.state !== 'thrown') {
          const hurt = def.getHurtbox(true, true);
          const prBox = { x: b.x - b.r - 4, y: b.y - b.r - 4, w: (b.r + 4) * 2, h: (b.r + 4) * 2 };
          if (hurt && rectsOverlap(prBox, hurt)) {
            b.hitsLeft--;
            b.hitCooldown = 10;
            // Deterministic symmetric ricochet mirrored cleanly by atk.facing (identical dmg R & L!)
            const rSeed = (b.seedIdx || 0) + (b.bouncesLeft || 0) * 3;
            const ricAngles = [-1.95, -1.15, -2.30, -0.85, -1.55, -2.10, -1.00];
            const ricSpeeds = [790, 860, 930, 820];
            const ricAng = ricAngles[rSeed % ricAngles.length];
            const ricSpd = ricSpeeds[rSeed % ricSpeeds.length];
            const sign = ((rSeed % 2 === 0) ? 1 : -1) * atk.facing;
            b.vx = Math.cos(ricAng) * ricSpd * sign;
            b.vy = Math.sin(ricAng) * ricSpd * 0.72 - 140;
            b.trailColor = b.trailColor === '#34d399' ? '#fde047' : '#34d399';
            b.life = Math.min(b.life, 46);

            const canBlockBall =
              def.grounded &&
              (def.isBlocking || def.state === 'walkBack') &&
              def.state !== 'attack' &&
              def.state !== 'hit' &&
              def.state !== 'guardBreak' &&
              def.state !== 'knockdown';
            if (canBlockBall) {
              const prevHitstop = this.hitstop;
              const pacedChip = ((b.seedIdx || 0) % 2 === 0) ? 1 : 0;
              const bRes = this.resolveHit(atk, def, {
                id: 'sebBall',
                name: 'GOLF BARRAGE',
                height: 'mid',
                isSuperProp: true,
                damage: 3,
                chip: pacedChip,
                guardDmg: 0.5,
                meterGain: 0,
                blockstun: 10,
                hitstop: 0,
                pushback: 0,
                sound: 'block',
              }, b.x, b.y, 'flash');
              if (bRes !== 'parry') {
                this.hitstop = prevHitstop;
              }
              continue;
            }

            // Apply lightweight non-scaling barrage hit (0 meter gain to attacker!)
            const dmg = 3;
            atk.comboCount++;
            atk.comboTimer = 58;
            atk.comboDamage += dmg;
            def.hp = Math.max(1, def.hp - dmg);
            def.flashTimer = 3;
            def.flashMax = 3;
            def.flashColor = '#ffffff';
            def.state = 'hit';
            def.spiralTimer = 0;
            def.spiralAngle = 0;
            def.spiralMode = null;
            def.stunTimer = Math.max(def.stunTimer || 0, 24);
            const defAssets = assets.getFighterAssets(def.def.id);
            const airPool = ['hitAir', 'hitAirFront', 'hitAirBack'].filter((k) => !!defAssets?.images?.[k]);
            const nextAir = airPool.length ? airPool[atk.comboCount % airPool.length] : 'hitAir';
            const airMeta = defAssets?.manifest?.animations?.[nextAir];
            const airTotal = Math.max(4, airMeta?.frames || 12);
            // Jump straight into active mid-air recoil frames (never upright frame 0 or recovery landing frame!)
            const minRecoilF = Math.min(airTotal - 3, Math.max(1, Math.floor(airTotal * 0.25)));
            const spanRecoilF = Math.max(1, Math.floor(airTotal * 0.45));
            const recoilFrame = Math.min(airTotal - 2, minRecoilF + ((atk.comboCount * 2) % spanRecoilF));

            if (def.grounded) {
              def.vx = atk.facing * 24;
              def.vy = -170;
              def.grounded = false;
            } else {
              def.vx = atk.facing * 20;
              def.vy = Math.min(def.vy, -195);
            }
            def.setAnim(nextAir, true);
            def.animFrame = recoilFrame;
            def.animTimer = 0;
            this.spawnSpark(b.x, b.y, 'light');
            this.triggerShake(3, 3);
          }
        }
      }

      if (b.life <= 0) this.sebBalls.splice(i, 1);
    }
  }

  drawSebBalls(ctx) {
    if (!this.sebBalls || !this.sebBalls.length) return;
    ctx.save();
    for (const b of this.sebBalls) {
      // Glowing tapering after-image speed trail!
      if (b.trail && b.trail.length > 1) {
        const col = b.trailColor || '#34d399';
        for (let t = 1; t < b.trail.length; t++) {
          const p0 = b.trail[t - 1];
          const p1 = b.trail[t];
          const frac = t / b.trail.length;
          // Soft outer neon ribbon
          ctx.strokeStyle = col;
          ctx.globalAlpha = frac * 0.55;
          ctx.lineWidth = Math.max(2, b.r * 1.45 * frac);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
          // Crisp white speed core
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = frac * 0.78;
          ctx.lineWidth = Math.max(1, b.r * 0.62 * frac);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Dimpled white arcade golf ball!
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.arc(b.x - 3, b.y - 2, 1.8, 0, Math.PI * 2);
      ctx.arc(b.x + 2.5, b.y - 3, 1.6, 0, Math.PI * 2);
      ctx.arc(b.x + 1, b.y + 2.8, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  spawnHotWheelsVehicle(owner, vDef) {
    const startX = owner.facing === 1
      ? Math.max(this.stageLeft - 240, this.cameraX - GAME_CONFIG.width * 0.62)
      : Math.min(this.stageRight + 240, this.cameraX + GAME_CONFIG.width * 0.62);
    this.hwVehicles.push({
      owner: owner.slot,
      def: vDef,
      kind: vDef.kind,
      x: startX,
      y: this.stage.floorY,
      baseY: this.stage.floorY,
      facing: owner.facing,
      vx: owner.facing * vDef.speed,
      t: 0,
      hasHit: false,
      tilt: 0,
      life: 210,
    });
  }

  spawnTaylorLightning(tx, floorY, idx = 0) {
    // Stylized multi-branch prismatic Eras Tour lightning strike from stadium rafters!
    const palette = idx === 0
      ? ['#fde047', '#fef08a', '#ffffff']
      : idx === 1
        ? ['#f472b6', '#fbcfe8', '#ffffff']
        : ['#c084fc', '#f472b6', '#fde047'];
    const pts = [];
    const branches = [];
    let cx = tx + (Math.random() - 0.5) * 34;
    const topY = -30;
    const steps = 10;
    for (let s = 0; s <= steps; s++) {
      const y = topY + ((floorY - 26 - topY) * s) / steps;
      const jitter = s === 0 || s === steps ? 0 : (s % 2 === 0 ? 1 : -1) * (24 + Math.random() * 28);
      const pt = { x: cx + jitter, y };
      pts.push(pt);
      // Spawn dramatic forked side-bolts mid-air!
      if (s === 3 || s === 6) {
        const bDir = s === 3 ? -1 : 1;
        branches.push([
          pt,
          { x: pt.x + bDir * (45 + Math.random() * 35), y: pt.y + 42 },
          { x: pt.x + bDir * (90 + Math.random() * 45), y: pt.y + 92 },
        ]);
      }
    }
    this.superEffects.push({
      kind: 'taylorBolt',
      x: tx,
      y: floorY - 125,
      pts,
      branches,
      colors: palette,
      big: idx === 2,
      life: idx === 2 ? 30 : 24,
      maxLife: idx === 2 ? 30 : 24,
    });
  }

  spawnGuitarBolt(x0, y0, dir = 1, angle = -0.35, idx = 0) {
    // Angled outward prismatic lightning bolt erupting from Britt's guitar (exact R===L mirror symmetry)!
    const palette = idx === 0
      ? ['#fde047', '#fef08a', '#ffffff']
      : idx === 1
        ? ['#f472b6', '#fbcfe8', '#ffffff']
        : ['#c084fc', '#f472b6', '#fde047'];
    const len = idx === 2 ? 780 : 620;
    const steps = 10;
    const ux = Math.cos(angle) * dir;
    const uy = Math.sin(angle);
    const nx = -uy;
    const ny = ux;
    const pts = [];
    const branches = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const jitter = s === 0 || s === steps ? 0 : (s % 2 === 0 ? 1 : -1) * (18 + Math.random() * 24);
      const pt = { x: x0 + ux * len * t + nx * jitter, y: y0 + uy * len * t + ny * jitter };
      pts.push(pt);
      if (s === 4 || s === 7) {
        const bSign = s === 4 ? 1 : -1;
        branches.push([
          pt,
          { x: pt.x + (ux * 50 + nx * bSign * 42), y: pt.y + (uy * 50 + ny * bSign * 42) },
          { x: pt.x + (ux * 95 + nx * bSign * 85), y: pt.y + (uy * 95 + ny * bSign * 85) },
        ]);
      }
    }
    this.superEffects.push({
      kind: 'taylorBolt',
      x: x0,
      y: y0,
      pts,
      branches,
      colors: palette,
      big: idx === 2,
      life: idx === 2 ? 26 : 20,
      maxLife: idx === 2 ? 26 : 20,
    });
  }

  spawnSaberSwoosh(x, y, ang = -0.55) {
    this.superEffects.push({
      kind: 'laserSwoosh',
      x, y, ang,
      r: 145 + Math.random() * 45,
      life: 14,
      maxLife: 14,
    });
  }

  updateHotWheels() {
    const dt = GAME_CONFIG.fixedDt;
    for (let i = this.hwVehicles.length - 1; i >= 0; i--) {
      const v = this.hwVehicles[i];
      v.t++;
      v.life--;
      v.x += v.vx * dt;

      // Dynamic jump lift for Bone Shaker synced smoothly to its stunt-jump 13-frame sheet!
      let curHeight = v.def.height || 'low';
      if (v.def.bounce) {
        const s = Math.abs(Math.sin(v.t * v.def.bounceFreq));
        const lift = s * v.def.bounceAmp;
        v.y = v.baseY - lift;
        v.tilt = 0; // Real Nano Banana Bone Shaker sheet already pitches nose-up/down!
        curHeight = lift > 32 ? 'mid' : 'low';
      } else {
        v.y = v.baseY;
        v.tilt = 0;
      }

      // Roaring exhaust flames, dust clouds, & fiery sparks!
      if (v.t % 2 === 0) {
        const hwW = v.def.hitW || v.def.w;
        const backX = v.x - v.facing * (hwW * 0.54);
        const exhaustY = v.kind === 'hwMonster' ? v.y - 235 : v.y - 42;
        this.particles.push({
          x: backX,
          y: exhaustY + (Math.random() - 0.5) * 14,
          vx: -v.facing * (220 + Math.random() * 190),
          vy: (v.kind === 'hwMonster' ? -130 : -30) + (Math.random() - 0.5) * 70,
          r: v.kind === 'hwMonster' ? 9 + Math.random() * 6 : 6 + Math.random() * 5,
          life: 14,
          maxLife: 14,
          color: Math.random() < 0.4 ? '#ef4444' : (Math.random() < 0.5 ? '#fb923c' : '#fde047'),
        });
        if (Math.abs(v.y - v.baseY) < 12) {
          this.spawnDust(v.x - v.facing * 50, v.baseY, 1);
        }
      }

      // Collision vs opposing fighter (unavoidable monster truck fills full vertical space!)
      const attacker = v.owner === 1 ? this.p1 : this.p2;
      const defender = v.owner === 1 ? this.p2 : this.p1;
      const hurt = defender.getHurtbox(this.canHitOTG(v.def));
      if (!v.hasHit && hurt) {
        const hitW = v.def.hitW || v.def.w * 0.85;
        const hitH = v.def.hitH || v.def.h * 0.45;
        const box = {
          x: v.x - hitW * 0.5,
          y: v.y - hitH,
          w: hitW,
          h: hitH,
        };
        if (rectsOverlap(box, hurt)) {
          v.hasHit = true;
          const ix = (Math.max(box.x, hurt.x) + Math.min(box.x + box.w, hurt.x + hurt.w)) * 0.5;
          const iy = (Math.max(box.y, hurt.y) + Math.min(box.y + box.h, hurt.y + hurt.h)) * 0.5;
          this.resolveHit(attacker, defender, {
            ...v.def,
            isSuperProp: true,
            meterGain: 0,
            height: curHeight,
            sound: v.def.hitSound || (v.def.unavoidable ? 'hwCrashHeavy' : 'hwCrashLight'),
            spark: 'heavy',
          }, ix, iy, 'heavy');
          this.triggerShake(v.def.unavoidable ? 15 : 8, v.def.unavoidable ? 16 : 9);
        }
      }

      const offLeft = v.x < this.cameraX - GAME_CONFIG.width * 0.85 && v.facing < 0;
      const offRight = v.x > this.cameraX + GAME_CONFIG.width * 0.85 && v.facing > 0;
      if (v.life <= 0 || offLeft || offRight) {
        this.hwVehicles.splice(i, 1);
      }
    }
  }

  spawnHazard(owner, kind, x, duration = 240, isEX = false) {
    const cx = Math.max(this.stageLeft + 48, Math.min(this.stageRight - 48, x));
    if (kind === 'pantrySlip') {
      const existing = this.hazards.filter((h) => h.owner === owner.slot && h.kind === 'pantrySlip');
      if (existing.length >= 2) {
        const dropIdx = this.hazards.indexOf(existing[0]);
        if (dropIdx >= 0) this.hazards.splice(dropIdx, 1);
      }
    }
    const w = kind === 'luggage' ? 86 : kind === 'pantrySlip' ? (isEX ? 198 : 156) : (isEX ? 210 : 158);
    let bricks = null;
    if (kind === 'lego') {
      const palette = ['#ef4444', '#facc15', '#3b82f6', '#22c55e', '#f8fafc', '#f97316'];
      const count = isEX ? 18 : 13;
      bricks = [];
      for (let k = 0; k < count; k++) {
        const t = count > 1 ? (k / (count - 1)) - 0.5 : 0;
        const studs = k % 3 === 0 ? 2 : 4;
        bricks.push({
          dx: t * (w - 22) + (Math.random() - 0.5) * 18,
          dy: (Math.random() - 0.5) * 12,
          bw: studs === 2 ? 14 : 22,
          bh: 9 + Math.floor(Math.random() * 3),
          studs: studs === 2 ? 2 : 3,
          rot: (Math.random() - 0.5) * 0.65,
          color: palette[(k + Math.floor(Math.random() * palette.length)) % palette.length],
        });
      }
      // Scatter pop particles as bricks hit the floor
      for (let p = 0; p < 10; p++) {
        this.particles.push({
          x: cx + (Math.random() - 0.5) * w * 0.7,
          y: this.stage.floorY - 6,
          vx: (Math.random() - 0.5) * 280,
          vy: -120 - Math.random() * 200,
          r: 5 + Math.random() * 3,
          life: 18,
          maxLife: 18,
          color: palette[p % palette.length],
          kind: 'lego',
        });
      }
    }
    this.hazards.push({
      owner: owner.slot,
      kind, // 'lego' | 'oil' | 'wine' | 'luggage'
      x: cx,
      y: this.stage.floorY,
      w,
      life: duration,
      maxLife: duration,
      cooldown: 0,
      isEX: !!isEX,
      bounceT: 0,
      bricks,
    });
    this.spawnDust(cx, this.stage.floorY, 8);
  }

  updateHazards() {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.life--;
      h.bounceT++;
      if (h.cooldown > 0) h.cooldown--;
      const opp = h.owner === 1 ? this.p2 : this.p1;
      const atk = h.owner === 1 ? this.p1 : this.p2;
      if (opp && opp.grounded && opp.invulnTimer <= 0 && opp.state !== 'knockdown' && opp.state !== 'thrown' && h.cooldown === 0) {
        if (Math.abs(opp.x - h.x) < h.w * 0.52) {
          h.cooldown = 36;
          const isLowHazard = h.kind === 'lego' || h.kind === 'pantrySlip' || h.kind === 'oil' || h.kind === 'wine';
          const canBlockHaz =
            opp.grounded &&
            (opp.isBlocking || opp.state === 'block' || opp.state === 'walkBack') &&
            opp.state !== 'attack' &&
            opp.state !== 'hit' &&
            opp.state !== 'guardBreak' &&
            opp.state !== 'knockdown';
          const blocksHazard = canBlockHaz && (isLowHazard ? !!opp.blockLow : true);
          if (blocksHazard) {
            const chip = h.isEX ? 6 : 4;
            const gd = h.isEX ? 9 : 6;
            opp.state = 'block';
            opp.stunTimer = h.kind === 'luggage' ? 12 : 10;
            opp.setAnim(opp.blockLow ? 'crouchBlock' : 'block', true);
            opp.hp = Math.max(1, opp.hp - chip);
            opp.guard = Math.max(0, opp.guard - gd);
            opp.vx = (opp.x >= h.x ? 1 : -1) * (h.kind === 'luggage' ? 180 : 120);
            this.spawnSpark(opp.x, opp.y - 60, 'block');
            sound.play('block');
            if (h.kind === 'pantrySlip') h.life = Math.min(h.life, 10);
            else if (h.kind === 'luggage') h.life = Math.min(h.life, 6);
            if (opp.guard <= 0) {
              opp.state = 'guardBreak';
              opp.stunTimer = 58;
              opp.setAnim('guardBreak', true);
              this.spawnCallout(opp.x, opp.y - 290, 'GUARD BREAK!', '#38bdf8', 1.25);
              this.triggerShake(10, 12);
              sound.play('guardBreak');
            }
          } else if (h.kind === 'lego') {
            // Dreaded stepping on a LEGO brick — straight upward agony hop!
            const dmg = h.isEX ? 42 : 28;
            this.applyDamage(atk, opp, dmg, 6, false, 'OW! LEGO!');
            opp.state = 'hit';
            opp.stunTimer = 30;
            opp.slowTimer = 105; // Sore foot slows walk speed for ~1.75s!
            opp.vx = (opp.x >= h.x ? 1 : -1) * 125;
            opp.vy = -560;
            opp.grounded = false;
            opp.setAnim('hitAir', true);
            const palette = ['#ef4444', '#facc15', '#3b82f6', '#22c55e', '#f97316'];
            for (let p = 0; p < 12; p++) {
              this.particles.push({
                x: opp.x + (Math.random() - 0.5) * 34,
                y: this.stage.floorY - 6,
                vx: (Math.random() - 0.5) * 340,
                vy: -200 - Math.random() * 260,
                r: 5 + Math.random() * 4,
                life: 24,
                maxLife: 24,
                color: palette[p % palette.length],
                kind: 'lego',
              });
            }
            this.triggerShake(5, 6);
            sound.play('punchLight');
          } else if (h.kind === 'pantrySlip') {
            // Eggs, butter & banana peel slip trap — launches opponent upward into juggle!
            const dmg = h.isEX ? 42 : 28;
            this.applyDamage(atk, opp, dmg, 6, false, 'SLIP!');
            opp.state = 'hit';
            opp.stunTimer = 38;
            opp.vx = (opp.x >= h.x ? 1 : -1) * 140;
            opp.vy = -640;
            opp.grounded = false;
            opp.setAnim('hitAir', true);
            this.spawnSpark(opp.x, opp.y - 60, 'flash');
            this.spawnDust(opp.x, this.stage.floorY, 8);
            this.triggerShake(6, 7);
            sound.play('sweep');
            h.life = Math.min(h.life, 10);
          } else if (h.kind === 'oil' || h.kind === 'wine') {
            // Slippery floor hazard trips rusher cleanly!
            const dmg = h.isEX ? 36 : 24;
            this.applyDamage(atk, opp, dmg, 4, false, 'SLIP!');
            opp.state = 'hit';
            opp.stunTimer = 28;
            opp.vx = (opp.x >= h.x ? 1 : -1) * 180;
            opp.vy = -420;
            opp.grounded = false;
            opp.setAnim('hitAir', true);
            this.spawnDust(opp.x, this.stage.floorY, 7);
            sound.play('sweep');
          } else if (h.kind === 'luggage') {
            const dmg = h.isEX ? 72 : 52;
            this.applyDamage(atk, opp, dmg, 6, false, 'BUMP!');
            opp.state = 'hit';
            opp.stunTimer = 26;
            opp.vx = atk.facing * 260;
            opp.vy = -480;
            opp.grounded = false;
            opp.setAnim('hitAir', true);
            h.life = Math.min(h.life, 6);
            this.triggerShake(8, 9);
            sound.play('briefcaseThud');
          }
        }
      }
      if (h.life <= 0) this.hazards.splice(i, 1);
    }
  }

  checkAttackClash(a, b) {
    if (!a || !b) return false;
    if (a.state !== 'attack' || b.state !== 'attack') return false;
    if (a.hasHitCurrentMove || b.hasHitCurrentMove) return false;
    const ma = a.currentMove;
    const mb = b.currentMove;
    if (!ma || !mb) return false;
    const isClashable = (m) =>
      !m.uninterruptible &&
      !m.superKind &&
      m.type !== 'commandGrab' &&
      m.type !== 'multiSuper' &&
      m.type !== 'hotWheelsSuper' &&
      m.type !== 'avalancheSuper' &&
      m.type !== 'superProjectile';
    if (!isClashable(ma) || !isClashable(mb)) return false;
    const ha = a.getHitbox();
    const hb = b.getHitbox();
    if (!ha || !hb || !rectsOverlap(ha, hb)) return false;

    a.hasHitCurrentMove = true;
    b.hasHitCurrentMove = true;
    const dir = b.x >= a.x ? 1 : -1;
    a.vx = -dir * 320;
    b.vx = dir * 320;
    const ix = (Math.max(ha.x, hb.x) + Math.min(ha.x + ha.w, hb.x + hb.w)) * 0.5;
    const iy = (Math.max(ha.y, hb.y) + Math.min(ha.y + ha.h, hb.y + hb.h)) * 0.5;
    this.hitstop = 10;
    this.triggerShake(9, 10);
    this.spawnSpark(ix, iy, 'flash');
    this.spawnOptionalVfx('clashBurst', ix, iy, { size: 220, life: 16, grow: true });
    this.particles.push({ kind: 'ring', x: ix, y: iy, r: 30, vr: 18, life: 14, maxLife: 14, color: '#fde047' });
    this.particles.push({ kind: 'ring', x: ix, y: iy, r: 18, vr: 12, life: 12, maxLife: 12, color: '#ffffff' });
    this.spawnCallout(ix, iy - 65, 'CLASH!', '#fde047', 1.25);
    sound.play('parry');
    return true;
  }

  checkMeleeHits(attacker, defender) {
    const m = attacker.currentMove;
    // Dale 2S Unblockable Landing Net Command Grab! (Beats blocking outright!)
    if (attacker.state === 'attack' && m?.type === 'commandGrab' && !attacker.hasHitCurrentMove) {
      if (attacker.moveFrame >= m.startup && attacker.moveFrame < m.startup + m.active) {
        const dist = Math.abs(defender.x - attacker.x);
        if (dist <= (m.range || 162) && defender.grounded && defender.state !== 'knockdown' && defender.state !== 'thrown' && defender.invulnTimer <= 0) {
          attacker.hasHitCurrentMove = true;
          this.executeThrow(attacker, defender, true);
          // Bonus command-grab power & callout!
          const bonus = Math.max(0, (m.damage || 168) - (getMoveData(attacker.def, 'throw').damage || 135));
          if (bonus > 0) this.applyDamage(attacker, defender, bonus, 0, true, 'NET GRAB!');
          this.spawnCallout(defender.x, defender.y - 315, 'UNBLOCKABLE!', '#38bdf8', 1.0);
          return;
        }
      }
      return;
    }
    if (attacker.state === 'attack' && m && m.type === 'multiSuper' && Array.isArray(m.hitSchedule)) {
      const continueSuper = !!(attacker.superHitsDone && attacker.superHitsDone.size > 0);
      const hurt = defender.getHurtbox(this.canHitOTG(m), continueSuper);
      if (!hurt) return;
      if (!attacker.superHitsDone) attacker.superHitsDone = new Set();
      for (let i = 0; i < m.hitSchedule.length; i++) {
        if (attacker.superHitsDone.has(i)) continue;
        const startF = m.hitSchedule[i];
        const win = m.hitWindow ? m.hitWindow - 1 : 5;
        if (attacker.moveFrame < startF || attacker.moveFrame > startF + win) continue;
        const hb = (m.hitboxes && m.hitboxes[i]) || m.hitbox;
        if (!hb) continue;
        const x = attacker.facing === 1 ? attacker.x + hb.x : attacker.x - hb.x - hb.w;
        const hit = { x, y: attacker.y + hb.y, w: hb.w, h: hb.h };
        if (rectsOverlap(hit, hurt)) {
          attacker.superHitsDone.add(i);
          attacker.hasHitCurrentMove = true;
          const isFinal = i === m.hitSchedule.length - 1;
          const perHitSound = m.superKind === 'duelOfFates'
            ? (isFinal ? 'saberSuper' : 'saber')
            : (m.superKind === 'erasEncore'
              ? (isFinal ? 'cameraFlash' : 'punchHeavy')
              : m.superKind === 'millwallSuper'
                ? (['punchLight', 'punchHeavy', 'knockdownSlam', 'millRoar'][i] || 'punchHeavy')
                : m.superKind === 'phasersToBrick'
                  ? (isFinal ? 'knockdownSlam' : 'punchHeavy')
                  : (m.sound || 'punchHeavy'));
          const stepDmg = Array.isArray(m.hitDamages) && m.hitDamages[i] !== undefined ? m.hitDamages[i] : m.damage;
          const hitMove = isFinal
            ? { ...m, damage: m.finalDamage ?? stepDmg, sound: perHitSound, knockback: m.finalKnockback ?? m.knockback, launchY: m.finalLaunchY ?? m.launchY, hitstop: 12, knockdown: true, isSuperFinisher: true }
            : { ...m, damage: stepDmg, sound: perHitSound, knockdown: false };
          const ix = (Math.max(hit.x, hurt.x) + Math.min(hit.x + hit.w, hurt.x + hurt.w)) * 0.5;
          const iy = (Math.max(hit.y, hurt.y) + Math.min(hit.y + hit.h, hurt.y + hurt.h)) * 0.5;
          this.resolveHit(attacker, defender, hitMove, ix, iy, m.spark || 'heavy');
          if (m.superKind === 'duelOfFates') {
            this.spawnSaberSwoosh(ix, iy, (i % 2 === 0 ? -0.55 : 0.45) * attacker.facing);
            if (isFinal) {
              sound.play('knockdownSlam');
              this.spawnSpark(ix, iy, 'flash');
              this.triggerShake(16, 18);
            }
          }
          if (m.superKind === 'erasEncore') {
            // Deduped: vertical/angled lightning spawns on choreographed musical cues only!
            this.spawnSpark(ix, iy, isFinal ? 'flash' : 'heavy');
            if (isFinal) {
              this.triggerShake(14, 18);
            }
          }
          break;
        }
      }
      return;
    }
    if (attacker.state === 'attack' && m && Array.isArray(m.multiHits)) {
      if (!attacker.multiHitsDone) attacker.multiHitsDone = new Set();
      const continueMulti = attacker.multiHitsDone.size > 0;
      const hurt = defender.getHurtbox(this.canHitOTG(m), continueMulti);
      if (!hurt) return;
      for (let i = 0; i < m.multiHits.length; i++) {
        if (attacker.multiHitsDone.has(i)) continue;
        const entry = m.multiHits[i];
        const [startF, endF] = entry.frames || [m.startup, m.startup + m.active];
        if (attacker.moveFrame < startF || attacker.moveFrame > endF) continue;
        const hb = entry.hitbox || m.hitbox;
        if (!hb) continue;
        const x = attacker.facing === 1 ? attacker.x + hb.x : attacker.x - hb.x - hb.w;
        const hit = { x, y: attacker.y + hb.y, w: hb.w, h: hb.h };
        if (rectsOverlap(hit, hurt)) {
          attacker.multiHitsDone.add(i);
          attacker.hasHitCurrentMove = true;
          const hitMove = { ...m, ...entry, multiHits: undefined };
          const ix = (Math.max(hit.x, hurt.x) + Math.min(hit.x + hit.w, hurt.x + hurt.w)) * 0.5;
          const iy = (Math.max(hit.y, hurt.y) + Math.min(hit.y + hit.h, hurt.y + hurt.h)) * 0.5;
          if (entry.callout && this.mode !== 'demo') {
            this.spawnCallout(ix, iy - 125, entry.callout, entry.calloutColor || '#fde047', i > 0 ? 1.18 : 1.04);
          }
          this.resolveHit(attacker, defender, hitMove, ix, iy, entry.spark || m.spark || 'heavy');
          break;
        }
      }
      return;
    }
    if (attacker.hasHitCurrentMove) return;
    const hit = attacker.getHitbox();
    const hurt = defender.getHurtbox(this.canHitOTG(attacker.currentMove));
    if (!hit || !hurt) return;
    if (rectsOverlap(hit, hurt)) {
      attacker.hasHitCurrentMove = true;
      const ix = (Math.max(hit.x, hurt.x) + Math.min(hit.x + hit.w, hurt.x + hurt.w)) * 0.5;
      const iy = (Math.max(hit.y, hurt.y) + Math.min(hit.y + hit.h, hurt.y + hurt.h)) * 0.5;
      this.resolveHit(attacker, defender, attacker.currentMove, ix, iy, attacker.currentMove.spark || 'light');
    }
  }

  resolveHit(attacker, defender, move, impactX, impactY, sparkType) {
    // Super / ultimate moves & props MUST grant 0 meter to the attacker (also fixes legacy `meterGain || 6` bug!)
    const isSuperMove = !!(
      move.isSuperProp ||
      move.superKind ||
      move.uninterruptible ||
      move.type === 'multiSuper' ||
      move.type === 'hotWheelsSuper' ||
      move.type === 'avalancheSuper' ||
      move.type === 'superProjectile' ||
      move.kind === 'superStar' ||
      move.propKind === 'beerBarrelSprite' ||
      move.propKind === 'sportsCluster' ||
      move.propKind === 'nostalgiaCluster' ||
      attacker.currentMoveKey === 'super'
    );
    const isExOrSuper = isSuperMove || !!move.isEX || !!attacker.currentMove?.isEX;
    const isRangefinderBeam = move.id === 'rangefinderLaser';
    const isProjectileHit = !isSuperMove && !move.type && !!move.kind;
    const rawGain = move.meterGain ?? 6;
    const atkLastStand = attacker.hp > 0 && attacker.hp <= attacker.def.maxHp * 0.25 ? 1.25 : 1.0;
    const defLastStand = defender.hp > 0 && defender.hp <= defender.def.maxHp * 0.25 ? 1.25 : 1.0;
    const fullAtkMeterGain = isExOrSuper ? 0 : (rawGain > 0 ? Math.max(1, Math.round(rawGain * 0.50 * atkLastStand)) : 0);

    // Check high/low blocking! (Supports dynamic bouncing football high/low mixups + mid-air Shield blocking!)
    const height = move._dynamicHeight || move.height || 'mid';
    const charge = attacker.chargeLevel >= 0.30 ? attacker.chargeLevel : 0;
    const isAirBlock = !defender.grounded && defender.shieldActive && defender.isBlocking && defender.guard > 0;
    const isPhysicalParryable = !isProjectileHit && !isRangefinderBeam && !move.isSuperProp && !move.propKind;
    const parryWindowActive = defender.grounded && defender.justBlockTimer > 0 && isPhysicalParryable;
    const canBlock =
      (defender.grounded || isAirBlock) &&
      (defender.isBlocking || (defender.grounded && defender.state === 'walkBack') || parryWindowActive) &&
      defender.state !== 'attack' &&
      defender.state !== 'hit' &&
      defender.state !== 'guardBreak' &&
      defender.state !== 'knockdown';

    const matchesHeight =
      isAirBlock ||
      (height === 'mid') ||
      (height === 'low' && defender.blockLow) ||
      (height === 'high' && !defender.blockLow);

    const blocksProperly = canBlock && matchesHeight;

    if (blocksProperly) {
      const isParry = parryWindowActive && matchesHeight;
      if (isParry) {
        // Height-matched physical Parry: 0 chip, +15 shield & meter, instant recovery, chain-parry ready, visible attacker stagger!
        defender.justBlockTimer = 0;
        defender.parryCooldown = 0;
        defender.guardRegenDelay = 0;
        defender.guard = Math.min(GAME_CONFIG.maxGuard, defender.guard + 15);
        defender.state = 'idle';
        defender.isBlocking = false;
        defender.shieldActive = false;
        defender.stunTimer = 0;
        defender.setAnim(defender.blockLow ? 'parryLow' : 'parry', true);
        defender.meter = Math.min(GAME_CONFIG.maxSuper, defender.meter + Math.round(15 * defLastStand));
        defender.flashTimer = 12;
        defender.flashMax = 12;
        defender.flashColor = '#fef08a';
        defender.vx = attacker.facing * ((move.pushback || 22) * 2.5);
        // Visually stagger non-super attackers wide open using their existing hitStand recoil animation!
        if (!isSuperMove && !isProjectileHit && attacker.state === 'attack' && !attacker.currentMove?.uninterruptible) {
          attacker.state = 'hit';
          attacker.currentMove = null;
          attacker.currentMoveKey = null;
          attacker.stunTimer = 18;
          attacker.vx = -attacker.facing * 180;
          attacker.setAnim('hitStand', true);
        }
        this.hitstop = Math.max(12, (move.hitstop || 5) + 6);
        this.spawnSpark(impactX, impactY, 'flash');
        this.spawnOptionalVfx('parryFlash', impactX, impactY, { size: 210, life: 16, grow: true });
        this.spawnCallout(defender.x, defender.y - 295, 'PARRY!', '#fde047', 1.35);
        this.particles.push({ kind: 'ring', x: impactX, y: impactY, r: 40, vr: 18, life: 16, maxLife: 16, color: '#ffffff' });
        this.particles.push({ kind: 'ring', x: impactX, y: impactY, r: 62, vr: 12, life: 20, maxLife: 20, color: '#fde047' });
        this.triggerShake(10, 10);
        sound.play('parry');
        if (this.mode === 'training') {
          this.training.lastMoveData = {
            name: `PARRY vs ${move.name || attacker.currentMoveKey || 'MOVE'}`,
            startup: move.startup || 0,
            active: move.active || 0,
            recovery: move.recovery || 0,
            advantage: Math.max(14, (move.recovery || 12)),
            blocked: true,
          };
        }
        return 'parry';
      }
      if (!isAirBlock) {
        defender.state = 'block';
        defender.setAnim(defender.blockLow ? 'crouchBlock' : 'block', true);
      } else if (assets.getFighterAssets(defender.def.id)?.images?.airBlock) {
        defender.setAnim('airBlock', true);
      }

      // Blocked normal: 0 meter on blocked projectiles/snipe beam, 25% on blocked melee!
      if (!isProjectileHit && !isRangefinderBeam && fullAtkMeterGain > 0) {
        const blkGain = Math.max(1, Math.round(fullAtkMeterGain * 0.25));
        attacker.meter = Math.min(GAME_CONFIG.maxSuper, attacker.meter + blkGain);
      }

      defender.stunTimer = isAirBlock
        ? Math.max(6, Math.round(((move.blockstun || 12) + Math.round(charge * 10)) * 0.7))
        : (move.blockstun || 12) + Math.round(charge * 10);
      defender.hp = Math.max(1, defender.hp - (move.chip || 0) - Math.round(charge * 18));
      defender.meter = Math.min(GAME_CONFIG.maxSuper, defender.meter + Math.round((isSuperMove ? 2 : 3) * defLastStand));
      const chargeGuardDmg = Math.round(charge * 72);
      const airDrainMult = isAirBlock ? 0.7 : 1.0;
      defender.guard = Math.max(0, defender.guard - Math.round(((move.guardDmg || 10) + chargeGuardDmg) * airDrainMult));
      defender.guardRegenDelay = charge >= 0.85 ? 120 : 90;
      defender.vx = attacker.facing * ((move.pushback || 22) * (isAirBlock ? 7.5 : 9) + charge * 95);
      if (isAirBlock) {
        defender.vy = Math.min(defender.vy, -120);
        this.particles.push({ kind: 'ring', x: impactX, y: impactY, r: 22, vr: 11, life: 10, maxLife: 10, color: '#67e8f9' });
      }
      this.hitstop = Math.max(3, (move.hitstop || 5) - 2 + Math.round(charge * 5));
      this.spawnSpark(impactX, impactY, 'block');
      sound.play('block');

      if (this.mode === 'training') {
        const adv = (move.blockstun || 12) - (move.recovery || 10);
        this.training.lastMoveData = {
          name: move.name || attacker.currentMoveKey || 'MOVE',
          startup: move.startup || 0,
          active: move.active || 0,
          recovery: move.recovery || 0,
          advantage: adv,
          blocked: true,
        };
      }

      if (defender.guard <= 0) {
        defender.state = 'guardBreak';
        defender.stunTimer = 58;
        defender.setAnim('guardBreak', true);
        this.spawnCallout(defender.x, defender.y - 290, 'GUARD BREAK!', '#38bdf8', 1.25);
        this.triggerShake(10, 12);
        sound.play('guardBreak');
        return 'guardBreak';
      }
      return 'block';
    }

    // Britt 2S Shake It Off!: shrugs off hits in a glittering Eras counter flash!
    const defMove = defender.currentMove;
    const defCounter =
      defMove?.counterFrames &&
      defender.state === 'attack' &&
      !defender.counterTriggered &&
      defender.moveFrame >= defMove.counterFrames[0] &&
      defender.moveFrame <= defMove.counterFrames[1] &&
      !isSuperMove &&
      move.type !== 'throw' &&
      move.type !== 'commandGrab';
    if (defCounter) {
      defender.counterTriggered = true;
      defender.hasHitCurrentMove = true;
      const cLabel = defMove.counterLabel || 'SHAKE IT OFF!';
      const cColor = defMove.counterColor || '#f472b6';
      defender.flashTimer = 10;
      defender.flashMax = 10;
      defender.flashColor = cColor;
      if (!defMove.isEX) {
        defender.meter = Math.min(GAME_CONFIG.maxSuper, defender.meter + 12);
      }
      if (defMove.counterHeal) {
        defender.hp = Math.min(defender.def.maxHp, defender.hp + defMove.counterHeal);
        defender.displayHp = Math.max(defender.displayHp, defender.hp);
      }
      const cDmg = defMove.damage || 105;
      this.applyDamage(defender, attacker, cDmg, 10, false, cLabel);
      attacker.state = 'hit';
      attacker.stunTimer = defMove.hitstun || 36;
      attacker.vx = -attacker.facing * 260;
      attacker.vy = -260;
      attacker.grounded = false;
      attacker.setAnim('hitAir', true);
      this.spawnSpark(impactX, impactY, 'flash');
      const burstColors = defMove.id === 'gear2Pump'
        ? ['#ffffff', '#fda4af', '#fb7185', '#fef08a']
        : defMove.id === 'blessedGuard'
        ? ['#00d2be', '#fde047', '#ffffff', '#5eead4']
        : ['#f472b6', '#fde047', '#c084fc', '#f9a8d4', '#fff'];
      for (let s = 0; s < 14; s++) {
        const ang = (Math.PI * 2 * s) / 14 + Math.random() * 0.25;
        const spd = 190 + Math.random() * 240;
        this.particles.push({
          kind: defMove.id === 'gear2Pump' ? 'dot' : 'star',
          x: defender.x,
          y: defender.y - 175,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 60,
          r: 6 + Math.random() * 5,
          life: 24,
          maxLife: 24,
          color: burstColors[s % burstColors.length],
        });
      }
      this.particles.push({ kind: 'ring', x: defender.x, y: defender.y - 175, r: 72, vr: 20, life: 18, maxLife: 18, color: cColor });
      this.triggerShake(11, 12);
      sound.play(defMove.id === 'gear2Pump' ? 'gear2' : defMove.id === 'blessedGuard' ? 'parry' : 'cameraFlash');
      return 'counter';
    }

    // 1-hit super armor check (EX specials & armorBreak moves like Janice 6S pierce straight through armor!)
    const defChargeFlavor = defender.isCharging ? getChargeFlavor(defender.def, defender.chargeDir || 'fwd') : null;
    const defHasChargeArmor = !!(defChargeFlavor && defChargeFlavor.armor && defender.isCharging);
    const hasArmorState =
      ((defMove?.armorFrames &&
        defender.state === 'attack' &&
        defender.moveFrame >= defMove.armorFrames[0] &&
        defender.moveFrame <= defMove.armorFrames[1]) || defHasChargeArmor) &&
      !defender.armorHitsUsed &&
      !isSuperMove &&
      move.type !== 'throw' &&
      move.type !== 'commandGrab';
    const piercesArmor = !!(move.isEX || move.armorBreak);
    if (hasArmorState && piercesArmor) {
      defender.armorHitsUsed = 1;
      this.spawnCallout(defender.x, defender.y - 300, 'ARMOR BREAK!', '#f97316', 1.15);
      this.particles.push({ kind: 'ring', x: impactX, y: impactY, r: 44, vr: 16, life: 14, maxLife: 14, color: '#f97316' });
    }
    const defArmor = hasArmorState && !piercesArmor;
    if (defArmor) {
      defender.armorHitsUsed = 1;
      const armorDmg = Math.max(1, Math.round((move.damage || 50) * (1 + charge * 0.75) * 0.45));
      defender.hp = Math.max(1, defender.hp - armorDmg);
      defender.flashTimer = 5;
      defender.flashMax = 5;
      defender.flashColor = '#60a5fa';
      this.spawnSpark(impactX, impactY, 'block');
      this.spawnCallout(defender.x, defender.y - 295, 'ARMOR!', '#60a5fa', 1.05);
      this.triggerShake(6, 7);
      sound.play('block');
      return 'armor';
    }

    // Clean unblocked hit! Award full meter gain and reset projectile stale-move decay on melee hits!
    if (fullAtkMeterGain > 0) {
      attacker.meter = Math.min(GAME_CONFIG.maxSuper, attacker.meter + fullAtkMeterGain);
    }
    if (!isProjectileHit && !isRangefinderBeam && !isSuperMove) {
      attacker.projSpamCount = 0;
      attacker.projLastKind = null;
      attacker.projSpamDecayTimer = 0;
    } else if (isRangefinderBeam && !isExOrSuper) {
      attacker.projSpamCount = (attacker.projLastKind === 'rangefinderLaser')
        ? (attacker.projSpamCount || 0) + 1
        : 1;
      attacker.projLastKind = 'rangefinderLaser';
      attacker.projSpamDecayTimer = 240;
    }

    // OTG (Off-The-Ground) pickup & Counter hit bonus!
    const isOTG = defender.state === 'knockdown';
    if (isOTG) {
      defender.otgHitUsed = true;
      if (attacker.state === 'attack' && attacker.currentMove?.height === 'low' && assets.getFighterAssets(attacker.def.id)?.images?.otgStomp) {
        attacker.setAnim('otgStomp', true);
      }
      const otgOffY = attacker.currentMove?.superKind === 'boxBoxPitStop' ? 128 : 88;
      this.spawnCallout(impactX, impactY - otgOffY, 'OTG!', '#38bdf8', 0.98);
    }
    const isCounter = defender.state === 'attack';
    let dmg = (move.damage || 50) * (1 + charge * 0.75);
    if (isSuperMove) {
      dmg *= 1.25;
    }
    if (!isSuperMove && !isExOrSuper) {
      const moveSig = move.id || move.kind || attacker.currentMoveKey || move.name;
      if (moveSig) {
        if (!Array.isArray(attacker.recentMoves)) attacker.recentMoves = [];
        const repeats = attacker.recentMoves.filter((k) => k === moveSig).length;
        if (repeats > 0) {
          dmg *= Math.max(0.72, 1 - repeats * 0.07);
        }
        attacker.recentMoves.push(moveSig);
        if (attacker.recentMoves.length > 6) attacker.recentMoves.shift();
      }
    }
    if (isRangefinderBeam && !isExOrSuper && attacker.projSpamCount > 2) {
      dmg *= Math.max(0.50, 1 - (attacker.projSpamCount - 2) * 0.15);
    }
    if (attacker.gear2Timer > 0 && !isSuperMove) {
      dmg *= 1.20;
    }
    if (move.sweetSpotDist && Math.abs(attacker.x - defender.x) >= move.sweetSpotDist) {
      dmg = Math.round(dmg * (move.sweetSpotMult || 1.32));
      this.spawnCallout(impactX, impactY - 122, 'SWEET SPOT!', '#10b981', 1.12);
    }
    if (isCounter) {
      dmg = Math.round(dmg * 1.15);
      this.spawnCallout(impactX, impactY - 65, 'COUNTER!', '#fb923c', 1.0);
    }

    // Combo scaling (classic Street Fighter scaling: 100%, 90%, 80%, 70%..., fairer floor on super finishers)
    attacker.comboCount++;
    attacker.comboTimer = 52;
    const minScale = move.isSuperFinisher ? 0.85 : 0.45;
    const scale = Math.max(minScale, 1 - (attacker.comboCount - 1) * 0.1);
    const finalDmg = Math.round(dmg * scale);
    attacker.comboDamage += finalDmg;
    defender.meter = Math.min(GAME_CONFIG.maxSuper, defender.meter + Math.round((isSuperMove ? 3 : 4) * defLastStand));

    if (!this.firstHitClaimed && this.mode !== 'training') {
      this.firstHitClaimed = true;
      this.spawnCallout(impactX, impactY - 105, 'FIRST HIT!', '#ffd43b', 1.0);
    }

    this.applyDamage(attacker, defender, finalDmg, move.hitstop || 6, false);

    // Hit reaction & knockback + ALL 21 unique directional charged attack flavors + Smash V2 HP-scaled launch!
    const atWall = defender.x <= this.stageLeft + 18 || defender.x >= this.stageRight - 18;
    const isSpiral = charge >= 0.35;
    const isVerticalSpiral = isSpiral && attacker.chargeDir === 'up';
    const hpMissingRatio = Math.max(0, Math.min(1, 1 - (defender.hp / Math.max(1, defender.def.maxHp))));
    const smashKbScale = 1 + hpMissingRatio * 0.42; // Early combos stay tight; low HP launches farther like Smash!
    const cFlavor = isSpiral ? getChargeFlavor(attacker.def, attacker.chargeDir || 'fwd') : null;
    if ((isSpiral || move.wallBounce || cFlavor?.wallBounce) && !isVerticalSpiral && !defender.wallBounceUsed && cFlavor?.suctionKb === undefined) {
      defender.pendingWallBounce = true;
    }
    let kb = isVerticalSpiral
      ? Math.round(55 + charge * 45)
      : (isSpiral ? Math.round((780 + charge * 320) * smashKbScale) : Math.round((move.knockback ?? 260) * smashKbScale));
    if (cFlavor) {
      if (cFlavor.suctionKb !== undefined) kb = cFlavor.suctionKb;
      else if (cFlavor.extraKb && !isVerticalSpiral) kb += cFlavor.extraKb;
      if (cFlavor.extraGuardDmg) defender.guard = Math.max(0, defender.guard - cFlavor.extraGuardDmg);
      if (cFlavor.burstLunge && attacker.grounded) attacker.vx = attacker.facing * cFlavor.burstLunge;
      if (cFlavor.selfRise && attacker.grounded) { attacker.vy = cFlavor.selfRise; attacker.grounded = false; }
      if (cFlavor.backHop) { attacker.vx = -attacker.facing * 260; attacker.vy = -440; attacker.grounded = false; }
      if (cFlavor.spawnHazard) {
        this.spawnHazard(attacker, cFlavor.spawnHazard, defender.x, 220, false);
      }
      if (cFlavor.quake) {
        this.spawnImpactPlume(defender.x, this.stage.floorY, 1.32, cFlavor.color || '#f59e0b', attacker.def.id === 'paul');
      }
      if (cFlavor.flashSpark) this.spawnSpark(impactX, impactY, 'flash');
      this.spawnCallout(impactX, impactY - 138, cFlavor.name + '!', cFlavor.color || '#f97316', 1.0);
    }

    if (atWall && attacker.grounded && kb > 0 && !defender.pendingWallBounce && !isVerticalSpiral) {
      attacker.vx = -attacker.facing * kb * 0.45;
    } else {
      defender.vx = attacker.facing * kb;
    }

    if (defender.state === 'holding') {
      this.releaseGrabHold(defender, defender.holdData?.defender);
    } else if (defender.state === 'grabbed') {
      this.releaseGrabHold(defender.grabbedBy, defender);
    }
    defender.state = 'hit';
    defender.isCharging = false;
    defender.chargeFrames = 0;
    defender.chargeLevel = 0;
    defender.usingBespokeChargeAnim = false;
    defender._chargeLungeActive = false;
    defender.stunTimer = (move.hitstun || 16) + (isCounter ? 4 : 0) + (isVerticalSpiral ? 48 : isSpiral ? 26 : 0) + (cFlavor?.extraHitstun || 0);

    if (isSpiral) {
      if (isVerticalSpiral) {
        defender.vy = Math.min(cFlavor?.extraLaunchY || -980, -960 - charge * 180);
        defender.grounded = false;
        defender.spiralMode = 'vertical';
        defender.spiralTimer = 140;
        defender.spiralAngle = 0;
        const defAssets = assets.getFighterAssets(defender.def.id);
        defender.setAnim(defAssets?.images?.flyingSpiral ? 'flyingSpiral' : 'hitAir', true);
      } else {
        defender.vy = cFlavor?.extraLaunchY || (-530 - charge * 130);
        defender.grounded = false;
        defender.spiralMode = 'horizontal';
        if (!cFlavor?.extraLaunchY && cFlavor?.suctionKb === undefined) {
          defender.spiralTimer = 46 + Math.round(charge * 22);
          defender.spiralAngle = 0;
          const defAssets = assets.getFighterAssets(defender.def.id);
          defender.setAnim(defAssets?.images?.flyingSpiral ? 'flyingSpiral' : 'hitAir', true);
        } else {
          defender.spiralTimer = 0;
          defender.spiralAngle = 0;
          defender.spiralMode = null;
          defender.setAnim('hitAir', true);
        }
      }
      if (!cFlavor) {
        this.spawnCallout(impactX, impactY - 110, isVerticalSpiral ? 'SKY SPIRAL!' : (charge >= 0.85 ? 'SPIRAL BLAST!' : 'LAUNCH!'), isVerticalSpiral ? '#38bdf8' : '#f97316', 1.25);
      }
      this.particles.push({
        kind: 'ring', x: impactX, y: impactY, r: 52,
        vr: 12, life: 16, maxLife: 16, color: cFlavor?.color || (isVerticalSpiral ? '#38bdf8' : '#f97316'),
      });
    } else if (move.meteorSpike && !defender.grounded) {
      // Smash V2 Down-Air meteor spike straight into turf bounce!
      defender.vy = Math.max(760, move.launchY || 760);
      defender.grounded = false;
      defender.spiralTimer = 0;
      defender.spiralMode = null;
      this.spawnCallout(impactX, impactY - 105, 'SPIKE!', '#f43f5e', 1.24);
      const defAssets = assets.getFighterAssets(defender.def.id);
      defender.setAnim(defAssets?.images?.groundBounce ? 'groundBounce' : 'hitAir', true);
    } else if (move.tripTarget && defender.grounded && assets.getFighterAssets(defender.def.id)?.images?.tripped) {
      defender.vy = move.launchY || -440;
      defender.grounded = false;
      defender.spiralTimer = 0;
      defender.spiralMode = null;
      defender.setAnim('tripped', true);
    } else if (isOTG || move.launchY || !defender.grounded || move.knockdown) {
      defender.spiralTimer = 0;
      defender.spiralAngle = 0;
      defender.spiralMode = null;
      let launchVel = move.launchY || -360;
      // True juggle gravity decay on long non-super combos (keeps 4-8 hit combos crisp & curbs infinite corner loops!)
      if (!isSuperMove && !defender.grounded && attacker.comboCount >= 4) {
        const excess = Math.min(8, attacker.comboCount - 3);
        launchVel = Math.min(-140, launchVel + excess * 42);
        defender.stunTimer = Math.max(10, defender.stunTimer - excess * 2);
      }
      defender.vy = launchVel;
      defender.grounded = false;
      defender.setAnim('hitAir', true);
    } else if (defender.crouching) {
      defender.spiralTimer = 0;
      defender.spiralAngle = 0;
      defender.spiralMode = null;
      defender.setAnim('hitCrouch', true);
    } else {
      defender.spiralTimer = 0;
      defender.spiralAngle = 0;
      defender.spiralMode = null;
      defender.setAnim('hitStand', true);
    }

    this.hitstop = (move.hitstop || 6) + (isSpiral ? 7 : 0);
    this.triggerShake(isSpiral ? 15 : (sparkType === 'heavy' || sparkType === 'saber' ? 9 : 4), isSpiral ? 16 : (sparkType === 'heavy' || sparkType === 'saber' ? 11 : 6));
    this.spawnSpark(impactX, impactY, isSpiral ? 'heavy' : sparkType);
    const isHeavyImpact = isSpiral || !!move.knockdown || sparkType === 'heavy' || sparkType === 'saber';
    if (isHeavyImpact) {
      this.triggerStagePropsImpact(impactX, isSpiral ? 1.3 : 1.0, !!move.knockdown);
    }
    if (charge >= 0.85 || (isCounter && isHeavyImpact)) {
      const cutInImg = assets.getFighterCutIn(attacker.def.id);
      if (cutInImg) {
        this.heavyCutIn = {
          fighter: attacker,
          img: cutInImg,
          timer: 14,
          maxTimer: 14,
          label: charge >= 0.85 ? 'MAX CHARGE!' : 'COUNTER!',
        };
      }
    }
    const nearCorner = Math.min(defender.x - this.stageLeft, this.stageRight - defender.x) <= 140;
    if (isHeavyImpact && nearCorner) {
      this.spawnStageBurst(defender.x, impactY, 14);
      if (!defender.wallBounceUsed && !isSuperMove && defender.hp > 0) {
        defender.wallBounceUsed = true;
        const bounceDir = (defender.x - this.stageLeft) <= (this.stageRight - defender.x) ? 1 : -1;
        defender.vx = bounceDir * Math.max(280, Math.abs(defender.vx) * 0.48);
        defender.vy = Math.min(defender.vy, -460);
        defender.grounded = false;
        this.particles.push({ kind: 'ring', x: defender.x - bounceDir * 18, y: impactY, r: 44, vr: 14, life: 15, maxLife: 15, color: this.stage?.accent || '#fde047' });
        this.triggerShake(12, 13);
        this.spawnCallout(defender.x + bounceDir * 56, defender.y - 245, 'CORNER BOUNCE!', '#fde047', 1.12);
      }
    }
    const hitIsSpecial = !isSuperMove && ['special1', 'special2', 'specialUp', 'specialDown'].includes(attacker.currentMoveKey);
    const isProjHit = !isSuperMove && !!move.kind && !move.type;
    const hitSfx = isSpiral
      ? 'chargeRelease'
      : (isSuperMove && move.sound)
        ? move.sound
        : (hitIsSpecial || isProjHit)
          ? (sparkType === 'heavy' ? 'punchHeavy' : 'punchLight')
          : (move.sound || (sparkType === 'heavy' ? 'punchHeavy' : 'punchLight'));
    sound.play(hitSfx);

    if (this.mode === 'training') {
      const adv = (move.hitstun || 16) - (move.recovery || 10);
      this.training.lastHitDmg = finalDmg;
      this.training.maxCombo = Math.max(this.training.maxCombo, attacker.comboCount);
      this.training.lastMoveData = {
        name: move.name || attacker.currentMoveKey || 'MOVE',
        startup: move.startup || 0,
        active: move.active || 0,
        recovery: move.recovery || 0,
        advantage: adv,
        blocked: false,
      };
    }
    return 'hit';
  }

  applyDamage(attacker, defender, amount, hitstop = 6, isThrow = false, label = null) {
    defender.hp = Math.max(0, defender.hp - amount);
    defender.flashTimer = 6;
    defender.flashMax = 6;
    defender.flashColor = '#ffffff';
    if (label) {
      this.spawnCallout(defender.x, defender.y - 295, label, '#ffd43b', 1.15);
    }
  }

  triggerKO() {
    this.phase = 'koSlow';
    this.phaseTimer = 108;
    this.slowMoCounter = 0;
    for (const pf of [this.p1, this.p2]) {
      if (!pf) continue;
      pf.heldBomb = null;
      if (pf.state === 'holding') this.releaseGrabHold(pf, pf.holdData?.defender);
      pf.holdData = null;
      pf.grabbedBy = null;
    }
    const loser = this.p1.hp <= 0 ? this.p1 : this.p2;
    const attacker = loser === this.p1 ? this.p2 : this.p1;
    const awayDir = loser.x >= attacker.x ? 1 : -1;

    if (loser.state === 'thrown') {
      // Let the throw arc finish cleanly so they fly all the way across & hit the floor knocked out!
    } else if (!loser.grounded) {
      // Preserve their exact current momentum, travel direction, and falling animation!
      loser.state = 'knockdown';
      loser.knockdownTimer = 90;
      if (Math.abs(loser.vx) < 120) {
        loser.vx = awayDir * 280;
      }
      if (loser.anim !== 'hitAir' && loser.anim !== 'hitAirFront' && loser.anim !== 'knockdown' && loser.anim !== 'ko') {
        loser.setAnim('hitAir', true);
      }
    } else {
      loser.state = 'knockdown';
      loser.knockdownTimer = 90;
      loser.vy = -540;
      loser.vx = awayDir * 440;
      loser.grounded = false;
      loser.setAnim('ko', true);
    }

    this.koImpactX = (loser.x + attacker.x) * 0.5;
    this.koImpactY = Math.min(this.stage.floorY - 120, Math.max(this.stage.floorY - 310, ((loser.y + attacker.y) * 0.5) - 165));
    this.koAge = 0;
    this.koSeed = Math.floor(Math.random() * 10000);
    this.superFlashTimer = 0;
    this.spawnOptionalVfx('koBurst', this.koImpactX, this.koImpactY, { size: 380, life: 32, grow: true });
    this.bannerText = 'K.O.!';
    this.bannerSub = '';
    this.bannerColor = '#ff4d4d';
    this.triggerShake(20, 26);
    sound.play('ko');
  }

  resolveTimeOver() {
    this.bannerText = 'TIME OVER';
    this.bannerSub = '';
    this.bannerColor = '#ffd43b';
    this.finishRound();
  }

  finishRound() {
    let winner;
    if (this.p1.hp > this.p2.hp) winner = this.p1;
    else if (this.p2.hp > this.p1.hp) winner = this.p2;
    else winner = Math.random() < 0.5 ? this.p1 : this.p2; // Sudden tiebreak

    const loser = winner === this.p1 ? this.p2 : this.p1;
    const p1WasSnowCap = !!this.p1.snowCaptured;
    const p2WasSnowCap = !!this.p2.snowCaptured;
    this.releaseSnowCaptured(this.p1, this.p2, this.p2.facing, this.p1.hp <= 0);
    this.releaseSnowCaptured(this.p2, this.p1, this.p1.facing, this.p2.hp <= 0);
    if (p1WasSnowCap && this.p1.y < this.stage.floorY) {
      this.p1.y = this.stage.floorY;
      this.p1.vx = 0;
      this.p1.vy = 0;
      this.p1.grounded = true;
      this.p1.setAnim(this.p1.hp <= 0 ? 'ko' : 'idle', true);
    }
    if (p2WasSnowCap && this.p2.y < this.stage.floorY) {
      this.p2.y = this.stage.floorY;
      this.p2.vx = 0;
      this.p2.vy = 0;
      this.p2.grounded = true;
      this.p2.setAnim(this.p2.hp <= 0 ? 'ko' : 'idle', true);
    }
    let restoredAv = false;
    this.superEffects = [];
    this.projectiles = [];
    this.superFlashTimer = 0;
    for (const f of [this.p1, this.p2]) {
      f.hiddenForBakedThrow = false;
      f.hideOffscreen = false;
      f.snowRollAngle = 0;
      f.snowScale = 1;
      f.avalancheCapturedOpp = false;
      f.currentMove = null;
      f.currentMoveKey = null;
      f.afterImages = [];
      f.saberTrail = [];
      f.flashTimer = 0;
      f.isCharging = false;
      f.chargeFrames = 0;
      f.chargeLevel = 0;
      f.inCockpit = false;
      f.cockpitBlend = 0;
      f.pitExitFrames = 0;
      f.beamAlpha = 1;
      f.spiralTimer = 0;
      f._sharkState = null;
      f._sharkSplash = null;
      f._sharkLine = null;
      if (f.avalancheCamX != null) {
        restoredAv = true;
        if (f.x < this.cameraX - 520 || f.x > this.cameraX + 520) {
          const restoreX = f.avalancheStartX ?? f.avalancheCamX;
          f.x = Math.max(this.stageLeft + 110, Math.min(this.stageRight - 110, restoreX));
        }
        f.avalancheCamX = null;
      }
    }
    if (restoredAv) {
      const W = GAME_CONFIG.width;
      const midX = (this.p1.x + this.p2.x) * 0.5;
      this.cameraX = this.worldWidth > W
        ? Math.max(W / 2, Math.min(this.worldWidth - W / 2, midX))
        : Math.max(540, Math.min(740, midX));
      // Guarantee both fighters sit cleanly inside the restored viewport!
      for (const f of [this.p1, this.p2]) {
        f.x = Math.max(this.stageLeft + 90, Math.min(this.stageRight - 90, f.x));
        if (Math.abs(f.x - this.cameraX) > 480) {
          f.x = this.cameraX + Math.sign(f.x - this.cameraX) * 440;
        }
      }
    }
    winner.wins++;
    winner.state = 'victory';
    winner.grounded = true;
    winner.y = this.stage.floorY;
    winner.vy = 0;
    winner.vx = winner.def.id === 'robin' ? winner.facing * 360 : 0;
    winner.setAnim('victory', true);
    if (loser.hp > 0) {
      loser.state = 'idle';
      loser.vx = 0;
      loser.setAnim('hitStand', true);
    }

    const isPerfect = winner.hp === winner.def.maxHp;
    this.bannerText = isPerfect ? 'PERFECT!' : `${winner.def.name} WINS!`;
    this.bannerSub = isPerfect ? `${winner.def.name} FLAWLESS VICTORY` : `ROUND ${this.roundNumber}`;
    this.bannerColor = winner.def.accent || '#ffd43b';
    this.phase = 'roundOver';
    this.phaseTimer = 148;
    if (true) {
      sound.play('victory');
      if (winner.def.id === 'mat') {
        sound.play('saber');
      } else if (winner.def.id === 'robin') {
        sound.play('slideTackle');
      } else if (winner.def.id === 'britt') {
        winner._brittFlashPlayed = false; // Frame-synced to victory#2 in step()!
      } else if (winner.def.id === 'dale') {
        sound.play('millRoar');
      }
    }
    if (winner.def.id === 'dale') {
      // Celebratory England (St. George's Cross) red & white confetti + camera flash starbursts!
      const colors = ['#ef4444', '#ffffff', '#dc2626', '#f8fafc', '#fde047'];
      for (let i = 0; i < 42; i++) {
        this.particles.push({
          x: winner.x + (Math.random() - 0.5) * 460,
          y: winner.y - 320 - Math.random() * 140,
          vx: (Math.random() - 0.5) * 260,
          vy: -40 + Math.random() * 180,
          r: 6 + Math.random() * 5,
          life: 85 + Math.floor(Math.random() * 50),
          maxLife: 135,
          color: colors[i % colors.length],
        });
      }
      this.spawnSpark(winner.x - 95, winner.y - 255, 'flash');
      this.spawnSpark(winner.x + 105, winner.y - 275, 'flash');
    }
  }

  triggerShake(intensity, frames) {
    const scaled = intensity * 0.65;
    const scaledFrames = Math.max(1, Math.round(frames * 0.8));
    if (this.shakeTimer <= 0 || scaledFrames > this.shakeTimer) {
      this.shakeMaxTimer = scaledFrames;
    }
    this.shakeIntensity = Math.max(this.shakeIntensity, scaled);
    if (this.mode !== 'demo' && this.cb.onRumble && intensity >= 6) {
      const strong = Math.min(1, intensity / 18);
      const weak = Math.min(1, intensity / 14);
      const ms = Math.min(340, Math.max(60, frames * 12));
      this.cb.onRumble(1, weak, strong, ms);
      if (!this.p2?.isCpu) this.cb.onRumble(2, weak, strong, ms);
    }
    this.shakeTimer = Math.max(this.shakeTimer, scaledFrames);
  }

  spawnSpark(x, y, type = 'light') {
    const count = type === 'block' ? 8 : (type === 'saber' || type === 'saberRed' || type === 'flash') ? 18 : type === 'heavy' ? 16 : 10;
    const colors =
      type === 'block' ? ['#bae6fd', '#38bdf8', '#ffffff'] :
      type === 'flash' ? ['#ffffff', '#fef9c3', '#fde047', '#f472b6'] :
      type === 'saberRed' ? ['#ffffff', '#fca5a5', '#ef4444', '#dc2626'] :
      type === 'saber' ? ['#86efac', '#22c55e', '#ffffff', '#fde047'] :
      type === 'heavy' ? ['#fef08a', '#fb923c', '#ef4444', '#ffffff'] :
      ['#ffffff', '#fde047', '#fb923c'];

    // Ring flash
    this.particles.push({
      x, y, kind: 'ring', r: type === 'flash' ? 28 : type === 'heavy' || type === 'saber' || type === 'saberRed' ? 22 : 12,
      vr: type === 'flash' ? 18 : type === 'saber' || type === 'saberRed' ? 16 : 11, life: 12, maxLife: 12,
      color: colors[0],
    });

    // Optional shared hit spark VFX overlay (zero-cost no-op unless registered in assets.sfxImages)
    if (type === 'heavy' || type === 'saber' || type === 'saberRed') {
      this.spawnOptionalVfx('hitSparkHeavy', x, y, { size: 170, life: 12, grow: true });
    } else if (type === 'light') {
      this.spawnOptionalVfx('hitSparkLight', x, y, { size: 120, life: 10, grow: true });
    }

    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = (type === 'heavy' || type === 'saber' || type === 'flash' ? 320 : 210) + Math.random() * 260;
      this.particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: (type === 'heavy' || type === 'saber' || type === 'flash' ? 6 : 4) + Math.random() * 5,
        life: 14 + Math.floor(Math.random() * 10),
        maxLife: 24,
        color: colors[i % colors.length],
        streak: true,
      });
    }
  }

  // Spawn an optional shared VFX sprite/strip if registered & loaded in assets.sfxImages.
  // Returns false cleanly with zero overhead/404s when absent.
  spawnOptionalVfx(key, x, y, opts = {}) {
    const img = assets.getSfxImage(key);
    if (!img) return false;
    const life = opts.life || 16;
    this.superEffects.push({
      kind: 'optionalVfx',
      key,
      x,
      y,
      facing: opts.facing || 1,
      size: opts.size || 220,
      angle: opts.angle || 0,
      alpha: opts.alpha ?? 0.92,
      additive: opts.additive !== false,
      grow: !!opts.grow,
      frames: opts.frames || 0,
      singleImage: !!opts.singleImage,
      life,
      maxLife: life,
    });
    return true;
  }

  // Notify optional stage destructibles & reaction props of nearby heavy hits/knockdowns/slams.
  // Strictly visual juice — never blocks hits or movement.
  triggerStagePropsImpact(x, power = 1, isSlam = false) {
    if (!this.destructibles.length && !this.reactionProps.length) return;
    const floor = this.stage?.floorY ?? GAME_CONFIG.floorY;
    for (const d of this.destructibles) {
      if (d.state >= 2) continue;
      const radius = d.radius ?? 170;
      if (Math.abs(d.x - x) > radius) continue;
      d.hp = Math.max(0, (d.hp ?? 2) - 1);
      const nextState = d.hp <= 0 ? 2 : (d.hp < (d.maxHp ?? 2) ? 1 : 0);
      if (nextState !== d.state) {
        d.state = nextState;
        this.spawnDust(d.x, floor, 8);
        this.spawnSpark(d.x, floor - (d.h || 80) * 0.5, nextState === 2 ? 'heavy' : 'light');
        this.triggerShake(nextState === 2 ? 6 : 4, nextState === 2 ? 8 : 5);
      }
      d.shakeTimer = 10;
    }
    for (const rp of this.reactionProps) {
      const radius = rp.radius ?? 260;
      if (Math.abs(rp.x - x) > radius) continue;
      rp.rattleTimer = Math.max(rp.rattleTimer || 0, isSlam ? 26 : 18);
      rp.rattleAmp = Math.max(rp.rattleAmp || 0, (isSlam ? 9 : 5) * power);
    }
    this.pitchCheerTimer = Math.max(this.pitchCheerTimer || 0, isSlam ? 95 : 58);
  }

  drawStageProps() {
    if (!this.destructibles.length && !this.reactionProps.length) return;
    const layers = assets.getStageLayers(this.stage?.id);
    if (!layers) return;
    const ctx = this.ctx;
    const floor = this.stage?.floorY ?? GAME_CONFIG.floorY;
    for (const rp of this.reactionProps) {
      const img = layers.reactionProps?.[rp.id];
      if (!img || !img.naturalWidth) continue;
      const w = rp.w || img.naturalWidth;
      const h = rp.h || img.naturalHeight;
      const y = rp.y ?? floor;
      let ox = 0;
      let oy = 0;
      if (rp.rattleTimer > 0) {
        const decay = rp.rattleTimer / 26;
        ox = Math.sin(this.frameCount * 1.9 + rp.x) * (rp.rattleAmp || 5) * decay;
        oy = -Math.abs(Math.cos(this.frameCount * 1.5 + rp.x)) * (rp.rattleAmp || 5) * 0.5 * decay;
      }
      ctx.save();
      ctx.fillStyle = this.stage?.shadowColor || 'rgba(18, 42, 24, 0.34)';
      ctx.beginPath();
      ctx.ellipse(rp.x + ox, y - 4, w * 0.38, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.drawImage(img, rp.x - w * 0.5 + ox, y - h + oy, w, h);
    }
    for (const d of this.destructibles) {
      const bucket = layers.destructibles?.[d.id];
      if (!bucket) continue;
      const key = d.state === 2 ? 'debris' : d.state === 1 ? 'cracked' : 'intact';
      const img = bucket[key] || bucket.intact;
      if (!img || !img.naturalWidth) continue;
      const w = d.w || img.naturalWidth;
      const h = d.h || img.naturalHeight;
      const ox = d.shakeTimer > 0 ? Math.sin(this.frameCount * 2.4 + d.x) * 4 * (d.shakeTimer / 10) : 0;
      ctx.save();
      ctx.fillStyle = this.stage?.shadowColor || 'rgba(18, 42, 24, 0.34)';
      ctx.beginPath();
      ctx.ellipse(d.x + ox, floor - 4, w * (d.state === 2 ? 0.42 : 0.30), 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.drawImage(img, d.x - w * 0.5 + ox, floor - h, w, h);
    }
  }

  drawHeavyCutIn() {
    const hc = this.heavyCutIn;
    if (!hc || !hc.img || !hc.img.naturalWidth || hc.timer <= 0) return;
    const ctx = this.ctx;
    const W = GAME_CONFIG.width;
    const f = hc.fighter;
    const isP1 = f.slot === 1;
    const side = isP1 ? 1 : -1;
    const t = 1 - hc.timer / Math.max(1, hc.maxTimer || 14);
    const slide = t < 0.2 ? 1 - Math.pow(1 - t / 0.2, 3) : t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
    const bandTop = 185;
    const bandH = 128;
    ctx.save();
    ctx.globalAlpha = Math.max(0, slide * 0.90);
    ctx.translate((1 - slide) * (-side * 340), 0);
    ctx.beginPath();
    ctx.moveTo(-40, bandTop);
    ctx.lineTo(W + 40, bandTop - 16 * side);
    ctx.lineTo(W + 40, bandTop + bandH - 16 * side);
    ctx.lineTo(-40, bandTop + bandH);
    ctx.closePath();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fill();
    ctx.save();
    ctx.clip();
    const pSize = 185;
    const px = isP1 ? 210 : W - 210;
    const py = bandTop + bandH * 0.5 + 8;
    ctx.save();
    ctx.translate(px, py);
    if (!isP1) ctx.scale(-1, 1);
    ctx.drawImage(hc.img, -pSize * 0.5, -pSize * 0.52, pSize, pSize);
    ctx.restore();
    ctx.restore();
    ctx.strokeStyle = f.def?.accent || '#fde047';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-40, bandTop);
    ctx.lineTo(W + 40, bandTop - 16 * side);
    ctx.moveTo(-40, bandTop + bandH);
    ctx.lineTo(W + 40, bandTop + bandH - 16 * side);
    ctx.stroke();
    ctx.restore();
  }

  spawnDust(x, y, count = 5) {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 50,
        y: y - Math.random() * 10,
        vx: (Math.random() - 0.5) * 140,
        vy: -30 - Math.random() * 80,
        r: 8 + Math.random() * 10,
        life: 18 + Math.floor(Math.random() * 10),
        maxLife: 28,
        color: 'rgba(245, 232, 210, 0.55)',
      });
    }
  }

  spawnStageBurst(x, y, count = 12) {
    const theme = this.stage?.ambient || 'mist';
    const palette = theme === 'spray'
      ? ['#38bdf8', '#bae6fd', '#e0f2fe', '#ffffff', '#06b6d4']
      : theme === 'confetti'
        ? ['#f59e0b', '#fde047', '#fb7185', '#38bdf8', '#a3e635']
        : ['#a855f7', '#c084fc', '#cbd5e1', '#94a3b8', '#f8fafc'];
    const pushDir = (x - this.stageLeft) <= (this.stageRight - x) ? 1 : -1;
    for (let i = 0; i < count; i++) {
      const speed = 130 + Math.random() * 290;
      const spread = (Math.random() - 0.5) * 1.3;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 32,
        y: y - Math.random() * 64,
        vx: pushDir * Math.cos(spread) * speed,
        vy: -140 - Math.random() * 260,
        grav: theme === 'mist' ? 120 : 620,
        r: theme === 'mist' ? (10 + Math.random() * 12) : (4 + Math.random() * 5.5),
        life: 20 + Math.floor(Math.random() * 14),
        maxLife: 34,
        color: palette[i % palette.length],
        streak: theme === 'spray',
      });
    }
  }

  spawnImpactPlume(x, y, scale = 1.35, accentColor = '#f59e0b', withTurf = false) {
    // 1. Wide ground-level shockwave ellipses
    this.particles.push({ kind: 'groundRing', x, y: y - 4, r: 34 * scale, vr: 18 * scale, life: 22, maxLife: 22, color: accentColor });
    this.particles.push({ kind: 'groundRing', x, y: y - 4, r: 18 * scale, vr: 12 * scale, life: 17, maxLife: 17, color: '#ffffff' });
    // 2. Massive billowing cartoon dust plume clouds (left, center tower, right!)
    const puffCols = ['rgba(246, 232, 206, 0.90)', 'rgba(218, 194, 158, 0.86)', 'rgba(182, 149, 108, 0.82)', 'rgba(255, 248, 235, 0.88)'];
    const totalPuffs = Math.round(14 * scale);
    for (let i = 0; i < totalPuffs; i++) {
      const side = i < 4 ? (i % 2 === 0 ? -1 : 1) : (Math.random() < 0.5 ? -1 : 1);
      const isTower = i >= Math.floor(totalPuffs * 0.55);
      this.particles.push({
        kind: 'plume',
        x: x + (isTower ? (Math.random() - 0.5) * 75 : side * (25 + Math.random() * 95)) * scale,
        y: y - (8 + Math.random() * (isTower ? 46 : 22)) * scale,
        vx: (isTower ? (Math.random() - 0.5) * 140 : side * (160 + Math.random() * 240)) * scale,
        vy: (isTower ? (-165 - Math.random() * 190) : (-45 - Math.random() * 110)) * scale,
        r: (20 + Math.random() * 22) * scale,
        vr: 0.95 * scale,
        life: 28 + Math.floor(Math.random() * 18),
        maxLife: 46,
        color: puffCols[i % puffCols.length],
        edgeColor: '#5c4632',
      });
    }
    // 3. Flying dirt/turf clods with gravity
    const clodCols = withTurf
      ? ['#4d7c0f', '#65a30d', '#78350f', '#92400e', '#facc15', '#57534e']
      : ['#78350f', '#92400e', '#a8a29e', '#d6d3d1', accentColor];
    const clodCount = Math.round(16 * scale);
    for (let k = 0; k < clodCount; k++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 110 * scale,
        y: y - 10,
        vx: (Math.random() - 0.5) * 520 * scale,
        vy: (-240 - Math.random() * 380) * scale,
        grav: 940,
        r: (4.5 + Math.random() * 5.5) * Math.min(1.25, scale),
        life: 28 + Math.floor(Math.random() * 16),
        maxLife: 44,
        color: clodCols[k % clodCols.length],
      });
    }
  }

  spawnCallout(x, y, text, color = '#ffd43b', scale = 1, life = 42) {
    this.callouts.push({ x, y, text, color, scale, life, maxLife: life });
  }

  updateParticles() {
    const dt = GAME_CONFIG.fixedDt;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life--;
      if (p.kind === 'ring' || p.kind === 'groundRing') {
        p.r += (p.vr ?? 6);
      } else if (p.kind === 'plume') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.91;
        p.vy *= 0.93;
        p.r += (p.vr ?? 0.9);
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.grav) {
          p.vy += p.grav * dt;
          p.vx *= 0.985;
        } else {
          p.vx *= 0.92;
          p.vy *= 0.92;
        }
      }
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life--;
      c.y -= 1.0;
      if (c.life <= 0) this.callouts.splice(i, 1);
    }
  }

  // ==================== RENDERING ====================
  render() {
    const ctx = this.ctx;
    const W = GAME_CONFIG.width;
    const H = GAME_CONFIG.height;
    ctx.clearRect(0, 0, W, H);
    ctx.save();

    // Camera zoom & screen shake (clamped cleanly inside overscanned stage or ultra-wide parallax street!)
    const isWide = this.worldWidth > W;
    const maxOffset = Math.max(40, (W - W / this.cameraZoom) * 0.5 + 40);
    const clampedCamX = isWide
      ? Math.max(W / 2 / this.cameraZoom, Math.min(this.worldWidth - W / 2 / this.cameraZoom, this.cameraX))
      : Math.max(W / 2 - maxOffset, Math.min(W / 2 + maxOffset, this.cameraX));
    const shakeDecay = this.shakeTimer > 0 ? Math.min(1, this.shakeTimer / Math.max(1, this.shakeMaxTimer || 10)) : 0;
    const sx = shakeDecay > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 2 * shakeDecay : 0;
    const sy = shakeDecay > 0 ? (Math.random() - 0.5) * this.shakeIntensity * 2 * shakeDecay : 0;
    ctx.translate(W / 2 + sx, H / 2 + sy);
    ctx.scale(this.cameraZoom, this.cameraZoom);
    ctx.translate(-clampedCamX, -H / 2);

    // Stage background: TRUE multi-layer animated parallax OR classic single-screen stage
    const layers = this.stage.parallax ? assets.getStageLayers(this.stage.id) : null;
    if (layers && layers.mg?.length && !this.stage.sheringhamParallax && !this.stage.pitchParallax) {
      const worldW = this.worldWidth;
      const tSec = this.frameCount / 60;
      const drawPingPong = (frames, fps, alphaBase = 1) => {
        if (!frames || !frames.length) return;
        if (frames.length === 1) {
          ctx.save();
          ctx.globalAlpha = alphaBase;
          ctx.drawImage(frames[0], 0, 0, worldW, H);
          ctx.restore();
          return;
        }
        const seqLen = frames.length * 2 - 2;
        const pos = (tSec * fps) % seqLen;
        const i0 = Math.floor(pos);
        const frac = pos - i0;
        const idxA = i0 < frames.length ? i0 : seqLen - i0;
        const i1 = (i0 + 1) % seqLen;
        const idxB = i1 < frames.length ? i1 : seqLen - i1;
        ctx.save();
        ctx.globalAlpha = alphaBase;
        ctx.drawImage(frames[idxA], 0, 0, worldW, H);
        if (frac > 0.01 && idxB !== idxA) {
          ctx.globalAlpha = alphaBase * frac;
          ctx.drawImage(frames[idxB], 0, 0, worldW, H);
        }
        ctx.restore();
      };

      const camDelta = clampedCamX - this.stageCenterX;

      // PLANE 1 (0.25x parallax): Deep starry indigo-purple twilight sky!
      if (layers.bg?.[0]) {
        const bgP = this.stage.layers.bgParallax ?? 0.25;
        const bgW = this.stage.layers.bgWidth ?? 3600;
        const bgX = Math.max(
          clampedCamX + W / 2 - bgW,
          Math.min(clampedCamX - W / 2, this.stageCenterX - bgW / 2 + camDelta * (1 - bgP))
        );
        ctx.drawImage(layers.bg[0], bgX, 0, bgW, H);
      } else {
        ctx.fillStyle = '#10142a';
        ctx.fillRect(clampedCamX - W * 0.65, 0, W * 1.3, H);
      }

      // PLANE 2 (0.38x parallax): Crisp glowing Full Moon, drifting cloud bands & flapping bats!
      ctx.save();
      const moonWorldX = this.stageCenterX - 310 + camDelta * (1 - 0.34);
      const moonY = 92;
      const halo = ctx.createRadialGradient(moonWorldX, moonY, 16, moonWorldX, moonY, 180);
      halo.addColorStop(0, 'rgba(224, 242, 254, 0.85)');
      halo.addColorStop(0.28, 'rgba(186, 230, 253, 0.30)');
      halo.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(moonWorldX, moonY, 180, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f1f5f9';
      ctx.beginPath();
      ctx.arc(moonWorldX, moonY, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
      ctx.beginPath();
      ctx.arc(moonWorldX - 13, moonY - 9, 10, 0, Math.PI * 2);
      ctx.arc(moonWorldX + 12, moonY + 10, 7, 0, Math.PI * 2);
      ctx.arc(moonWorldX - 4, moonY + 15, 5, 0, Math.PI * 2);
      ctx.fill();

      // Drifting translucent twilight clouds (0.42x parallax + gentle wind!)
      for (let c = 0; c < 6; c++) {
        const span = 2200;
        const rawX = (c * 390 + tSec * (12 + (c % 3) * 5)) % span;
        const cxCloud = this.stageCenterX - span / 2 + rawX + camDelta * (1 - 0.42);
        const cyCloud = 58 + (c % 3) * 38;
        ctx.fillStyle = c % 2 === 0 ? 'rgba(99, 102, 165, 0.16)' : 'rgba(126, 87, 152, 0.14)';
        ctx.beginPath();
        ctx.ellipse(cxCloud, cyCloud, 175 + (c % 2) * 55, 22 + (c % 3) * 6, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Flapping bat silhouettes gliding smoothly past the moon (0.46x parallax!)
      ctx.strokeStyle = '#090b18';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      for (let b = 0; b < 5; b++) {
        const span = 1800;
        const bx = this.stageCenterX - span / 2 + ((b * 360 + tSec * (44 + b * 7)) % span) + camDelta * (1 - 0.46);
        const by = 64 + (b % 3) * 32 + Math.sin(tSec * 2.4 + b * 2.1) * 14;
        const flap = Math.sin(tSec * 11 + b * 1.7) * 6;
        ctx.beginPath();
        ctx.moveTo(bx - 12, by + flap);
        ctx.quadraticCurveTo(bx - 5, by - 5, bx, by);
        ctx.quadraticCurveTo(bx + 5, by - 5, bx + 12, by + flap);
        ctx.stroke();
      }
      ctx.restore();

      // PLANE 3 (1.00x): Animated houses, flickering windows, ghosts, pumpkins & trees (zero double-ghosting!)
      drawPingPong(layers.mg, this.stage.layers.mgFps || 2.3, 1);

      // PLANE 4 (0.82x parallax): Subtle moonlit rolling fog drifting behind the street kids & fighters
      ctx.save();
      const fogOff = ((-camDelta * 0.18) - tSec * 22) % 640;
      const fogGrad = ctx.createLinearGradient(0, 440, 0, H);
      fogGrad.addColorStop(0, 'rgba(130, 165, 215, 0)');
      fogGrad.addColorStop(0.58, 'rgba(150, 185, 225, 0.08)');
      fogGrad.addColorStop(1, 'rgba(180, 200, 230, 0.13)');
      ctx.fillStyle = fogGrad;
      ctx.fillRect(clampedCamX - W * 0.65, 440, W * 1.3, H - 440);
      for (let k = -1; k < 4; k++) {
        const fx = clampedCamX - W * 0.6 + k * 640 + fogOff;
        const fy = 602 + Math.sin(tSec * 0.45 + k * 1.9) * 12;
        const g = ctx.createRadialGradient(fx, fy, 18, fx, fy, 260);
        g.addColorStop(0, 'rgba(205, 220, 245, 0.13)');
        g.addColorStop(1, 'rgba(205, 220, 245, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(fx - 260, fy - 110, 520, 220);
      }
      ctx.restore();

      // PLANE 5 (1.00x): Foreground street, cheering FIGHT! kids, ghost dog, cemetery gravestones & roadblock
      drawPingPong(layers.fg, 1, 1);
    } else if (this.stage.beachParallax) {
      const worldW = this.worldWidth;
      const tSec = this.frameCount / 60;
      const camDelta = clampedCamX - this.stageCenterX;
      const stImg = assets.getStageImage(this.stage.id);
      if (stImg) {
        ctx.drawImage(stImg, 0, 0, worldW, H);
      } else {
        ctx.fillStyle = '#0284c7';
        ctx.fillRect(0, 0, worldW, H);
      }

      // PARALLAX 1 (0.18x): Diagonal warm golden tropical sunbeams sweeping softly over the bay
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let r = 0; r < 5; r++) {
        const beamX = this.stageCenterX - 1100 + r * 540 + camDelta * (1 - 0.18) + Math.sin(tSec * 0.28 + r) * 35;
        const grad = ctx.createLinearGradient(beamX - 120, 0, beamX + 220, 560);
        grad.addColorStop(0, 'rgba(254, 249, 195, 0.14)');
        grad.addColorStop(0.55, 'rgba(253, 224, 71, 0.05)');
        grad.addColorStop(1, 'rgba(253, 224, 71, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(beamX - 90, 0);
        ctx.lineTo(beamX + 120, 0);
        ctx.lineTo(beamX + 360, 580);
        ctx.lineTo(beamX + 60, 580);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // PARALLAX 2 (0.28x): Fluffy soft sunlit tropical clouds high across the azure sky (zero overlapping seam lines!)
      ctx.save();
      for (let c = 0; c < 7; c++) {
        const span = 2800;
        const rawX = (c * 410 + tSec * (11 + (c % 3) * 4)) % span;
        const cxC = this.stageCenterX - span / 2 + rawX + camDelta * (1 - 0.28);
        const cyC = 54 + (c % 3) * 34;
        const sc = 0.85 + (c % 3) * 0.22;
        const puffs = [
          [0, 0, 96 * sc, 24 * sc],
          [-48 * sc, 6 * sc, 60 * sc, 18 * sc],
          [52 * sc, 5 * sc, 66 * sc, 19 * sc],
        ];
        for (const [ox, oy, rx, ry] of puffs) {
          const cg = ctx.createRadialGradient(cxC + ox, cyC + oy, 4, cxC + ox, cyC + oy, rx);
          cg.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
          cg.addColorStop(0.55, 'rgba(255, 255, 255, 0.16)');
          cg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.ellipse(cxC + ox, cyC + oy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // PARALLAX 3 (0.40x): Soaring white seagulls with flapping wings gliding past the cruise ship
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      for (let g = 0; g < 6; g++) {
        const span = 2400;
        const dir = g % 2 === 0 ? 1 : -1;
        const rawX = ((g * 430 + tSec * (36 + g * 5) * dir) % span + span) % span;
        const gx = this.stageCenterX - span / 2 + rawX + camDelta * (1 - 0.40);
        const gy = 78 + (g % 3) * 42 + Math.sin(tSec * 1.9 + g * 2.2) * 11;
        const flap = Math.sin(tSec * 7.5 + g * 1.6) * 7;
        ctx.beginPath();
        ctx.moveTo(gx - 14, gy + flap);
        ctx.quadraticCurveTo(gx - 6, gy - 6, gx, gy);
        ctx.quadraticCurveTo(gx + 6, gy - 6, gx + 14, gy + flap);
        ctx.stroke();
      }
      ctx.restore();

      // Animated billowing pirate ship cannon smoke anchored right on the bow cannon blast (1.0x world-locked!)
      ctx.save();
      for (let s = 0; s < 5; s++) {
        const age = (tSec * 0.72 + s * 0.2) % 1;
        const sxP = 2406 - age * 78;
        const syP = 304 - age * 52 + Math.sin(tSec * 2 + s) * 6;
        ctx.fillStyle = `rgba(241, 245, 249, ${(1 - age) * 0.34})`;
        ctx.beginPath();
        ctx.arc(sxP, syP, 12 + age * 26, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let f = 0; f < 4; f++) {
        const age = (tSec * 0.42 + f * 0.25) % 1;
        const sxF = 2050 + age * 110;
        const syF = 112 - age * 46;
        ctx.fillStyle = `rgba(255, 255, 255, ${(1 - age) * 0.20})`;
        ctx.beginPath();
        ctx.arc(sxF, syF, 12 + age * 26, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Shimmering turquoise ocean sun-glints & gentle rolling shore foam (subtle 0.92x depth)
      ctx.save();
      const waveOff = Math.sin(tSec * 1.45) * 18;
      ctx.globalCompositeOperation = 'lighter';
      for (let w = 0; w < 22; w++) {
        const wx = 1280 + ((w * 155 + Math.sin(tSec * 0.9 + w) * 28) % 3200) + camDelta * 0.08;
        const wy = 398 + (w % 5) * 22 + Math.sin(tSec * 1.7 + w * 1.3) * 3;
        const twinkle = 0.25 + 0.75 * Math.pow(Math.max(0, Math.sin(tSec * 3.1 + w * 2.4)), 2);
        const len = 18 + (w % 3) * 14;
        ctx.fillStyle = `rgba(224, 247, 250, ${0.42 * twinkle})`;
        ctx.fillRect(wx, wy, len, 2.5);
      }
      ctx.restore();

      // Gentle rolling translucent shoreline surf edge
      ctx.save();
      const foamGrad = ctx.createLinearGradient(0, 502 + waveOff * 0.28, 0, 558 + waveOff * 0.28);
      foamGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      foamGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.24)');
      foamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = foamGrad;
      ctx.fillRect(clampedCamX - W * 0.65, 502 + waveOff * 0.28, W * 1.3, 56);
      ctx.restore();

      // PARALLAX 4 (1.18x foreground depth): Soft passing edge palm-frond shadow sweep over sand
      ctx.save();
      const palmOff = -camDelta * 0.20;
      ctx.fillStyle = 'rgba(12, 48, 62, 0.09)';
      for (let p = 0; p < 3; p++) {
        const px = this.stageCenterX - 1100 + p * 1100 + palmOff + Math.sin(tSec * 1.1 + p) * 16;
        ctx.beginPath();
        ctx.ellipse(px, 675, 210, 34, -0.06, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (this.stage.sheringhamParallax && layers) {
      const worldW = this.worldWidth;
      const mgH = Math.round(worldW * (640 / 1493)); // 999px at 2330px wide -> fills zoomed-out view (-114..+834)!
      const mgY = -165; // Bottom hits +834 exactly, spire sits cleanly at -33 (81px below top!), arch floor at 722!
      const tSec = this.frameCount / 60;
      const camDelta = clampedCamX - this.stageCenterX;
      const stCfg = this.stage.layers || {};

      // Cached Depth-of-Field offscreen helper (pre-blurs static layers ONCE for locked 60 FPS bokeh!)
      if (!this._shDof) this._shDof = {};
      const getBlurLayer = (key, img, blurPx, extra = '') => {
        if (!img) return null;
        const ckey = `${key}_${blurPx}`;
        if (this._shDof[ckey]) return this._shDof[ckey];
        const pad = Math.ceil(blurPx * 2.5);
        const oc = document.createElement('canvas');
        oc.width = img.width + pad * 2;
        oc.height = img.height + pad * 2;
        const octx = oc.getContext('2d');
        if ('filter' in octx) {
          octx.filter = `blur(${blurPx}px)${extra ? ' ' + extra : ''}`;
        }
        octx.drawImage(img, pad, pad, img.width, img.height);
        this._shDof[ckey] = { canvas: oc, pad };
        return this._shDof[ckey];
      };

      // PLANE 1 (0.05x parallax): Sunny Norfolk coastal sky & horizon (soft distant DoF)
      const skyBlur = getBlurLayer('sky', layers.bg?.[0], 2.4);
      if (skyBlur) {
        const bgP = stCfg.bgParallax ?? 0.05;
        const bgX = camDelta * (1 - bgP) * 0.45 - 80;
        const dw = worldW + 160;
        const dh = 1000;
        const sx = dw / (layers.bg[0].width);
        const sy = dh / (layers.bg[0].height);
        ctx.drawImage(skyBlur.canvas, bgX - skyBlur.pad * sx, -130 - skyBlur.pad * sy, dw + skyBlur.pad * 2 * sx, dh + skyBlur.pad * 2 * sy);
      } else {
        const sg = ctx.createLinearGradient(0, -130, 0, 840);
        sg.addColorStop(0, '#38bdf8');
        sg.addColorStop(1, '#e0f2fe');
        ctx.fillStyle = sg;
        ctx.fillRect(-100, -130, worldW + 200, 1000);
      }

      // Soft feathered warm seaside sunlight glow (0.12x parallax, zero hard edges)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let r = 0; r < 3; r++) {
        const bx = this.stageCenterX - 580 + r * 580 + camDelta * (1 - 0.12) + Math.sin(tSec * 0.28 + r * 1.4) * 28;
        const grad = ctx.createRadialGradient(bx, -60, 20, bx + 40, 40, 380);
        grad.addColorStop(0, 'rgba(255, 249, 224, 0.15)');
        grad.addColorStop(0.55, 'rgba(254, 215, 170, 0.05)');
        grad.addColorStop(1, 'rgba(254, 215, 170, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(bx + 20, 10, 380, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Gentle drifting Norfolk clouds & soaring coastal seagulls (0.20x–0.28x parallax)
      ctx.save();
      for (let c = 0; c < 6; c++) {
        const span = 2700;
        const rawX = (c * 460 + tSec * (10 + (c % 3) * 3.5)) % span;
        const cxC = this.stageCenterX - span / 2 + rawX + camDelta * (1 - 0.20);
        const cyC = -36 + (c % 3) * 36;
        const sc = 0.9 + (c % 3) * 0.18;
        for (const [ox, oy, rx] of [[0, 0, 92 * sc], [-44 * sc, 6 * sc, 56 * sc], [48 * sc, 5 * sc, 62 * sc]]) {
          const cg = ctx.createRadialGradient(cxC + ox, cyC + oy, 4, cxC + ox, cyC + oy, rx);
          cg.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
          cg.addColorStop(0.55, 'rgba(255, 255, 255, 0.10)');
          cg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.ellipse(cxC + ox, cyC + oy, rx, rx * 0.28, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.44)';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      for (let b = 0; b < 5; b++) {
        const span = 2500;
        const bx = this.stageCenterX - span / 2 + ((b * 500 + tSec * (28 + b * 6)) % span) + camDelta * (1 - 0.26);
        const by = -20 + (b % 3) * 44 + Math.sin(tSec * 2.1 + b * 1.9) * 11;
        const flap = Math.sin(tSec * 6.5 + b * 2.1) * 5.5;
        ctx.beginPath();
        ctx.moveTo(bx - 11, by + flap);
        ctx.quadraticCurveTo(bx - 4, by - 4, bx, by);
        ctx.quadraticCurveTo(bx + 4, by - 4, bx + 11, by + flap);
        ctx.stroke();
      }
      ctx.restore();

      // PLANE 2 (0.30x parallax): Hazy distant Norfolk rooftops & church tower silhouette (deeper DoF!)
      const farBlur = getBlurLayer('far', layers.far?.[0], 3.4);
      if (farBlur) {
        const farP = stCfg.farParallax ?? 0.30;
        const farX = camDelta * (1 - farP) - 40;
        const dw = worldW + 80;
        const dh = mgH;
        const sx = dw / layers.far[0].width;
        const sy = dh / layers.far[0].height;
        ctx.save();
        ctx.globalAlpha = 0.56;
        ctx.drawImage(farBlur.canvas, farX - farBlur.pad * sx, mgY - 24 - farBlur.pad * sy, dw + farBlur.pad * 2 * sx, dh + farBlur.pad * 2 * sy);
        ctx.restore();
      }

      // PLANE 3 (1.00x fighter-locked street plane!): True ZONED optical DoF (sharp ground plane, 0.9px clock tower, 2.4px far buildings!)
      const mgRaw = layers.mg?.[0];
      if (mgRaw) {
        if (!this._shDof.mgZoned) {
          const iw = mgRaw.width;
          const ih = mgRaw.height;
          const buildZone = (blurPx, extra = '') => {
            const c = document.createElement('canvas');
            c.width = iw;
            c.height = ih;
            const cx = c.getContext('2d');
            if (blurPx > 0 && 'filter' in cx) {
              cx.filter = `blur(${blurPx}px)${extra ? ' ' + extra : ''}`;
            }
            cx.drawImage(mgRaw, 0, 0, iw, ih);
            return c;
          };
          const farC = buildZone(2.4, 'saturate(0.90) brightness(0.95)');
          const nearC = buildZone(0.9, 'saturate(0.96)');

          // Composite base (2.4px far street/shops)
          const comp = document.createElement('canvas');
          comp.width = iw;
          comp.height = ih;
          const cctx = comp.getContext('2d');
          cctx.drawImage(farC, 0, 0);

          // Feathered two-zone mask: Clock Tower shelter + narrower upper clock turret/spire (x=0.36..0.63, y=0.03..0.90) at uniform 0.9px blur!
          const clockMask = document.createElement('canvas');
          clockMask.width = iw;
          clockMask.height = ih;
          const mkctx = clockMask.getContext('2d');
          // Lower shelter body, brickwork, hanging baskets & pitched roof
          const bodyG = mkctx.createRadialGradient(iw * 0.495, ih * 0.62, iw * 0.112, iw * 0.495, ih * 0.62, iw * 0.155);
          bodyG.addColorStop(0.0, 'rgba(0,0,0,1)');
          bodyG.addColorStop(0.75, 'rgba(0,0,0,1)');
          bodyG.addColorStop(1.0, 'rgba(0,0,0,0)');
          mkctx.fillStyle = bodyG;
          mkctx.fillRect(0, 0, iw, ih);
          // Upper brown clock turret, clock face & spire (narrower horizontally so flanking roofs stay 2.4px!)
          mkctx.save();
          mkctx.translate(iw * 0.498, ih * 0.21);
          mkctx.scale(1.0, 1.32);
          const turretG = mkctx.createRadialGradient(0, 0, iw * 0.052, 0, 0, iw * 0.088);
          turretG.addColorStop(0.0, 'rgba(0,0,0,1)');
          turretG.addColorStop(0.75, 'rgba(0,0,0,1)');
          turretG.addColorStop(1.0, 'rgba(0,0,0,0)');
          mkctx.fillStyle = turretG;
          mkctx.fillRect(-iw * 0.2, -ih * 0.3, iw * 0.4, ih * 0.6);
          mkctx.restore();

          const clockMasked = document.createElement('canvas');
          clockMasked.width = iw;
          clockMasked.height = ih;
          const mctx = clockMasked.getContext('2d');
          mctx.drawImage(nearC, 0, 0);
          mctx.globalCompositeOperation = 'destination-in';
          mctx.drawImage(clockMask, 0, 0);
          cctx.drawImage(clockMasked, 0, 0);

          // Feathered mask: Ground paving & road fighters walk on (y=0.82..0.91 -> 100% RAZOR SHARP 0px!)
          const floorMasked = document.createElement('canvas');
          floorMasked.width = iw;
          floorMasked.height = ih;
          const fctx = floorMasked.getContext('2d');
          fctx.drawImage(mgRaw, 0, 0, iw, ih);
          fctx.globalCompositeOperation = 'destination-in';
          const fyG = fctx.createLinearGradient(0, ih * 0.81, 0, ih * 0.90);
          fyG.addColorStop(0.0, 'rgba(0,0,0,0)');
          fyG.addColorStop(1.0, 'rgba(0,0,0,1)');
          fctx.fillStyle = fyG;
          fctx.fillRect(0, 0, iw, ih);
          cctx.drawImage(floorMasked, 0, 0);

          this._shDof.mgZoned = comp;
        }
        ctx.drawImage(this._shDof.mgZoned, 0, mgY, worldW, mgH);
      }

      // Animated Sheringham Clock Festival bystanders, extra duplicated Morris dancers & Folk Dance Banner
      // Coordinates mapped 1:1 from midground pavement (x_grid*1.1202, y_grid*1.1202 - 165) + 8*scale bottom-pad compensation!
      const props = layers.props || {};
      const hypeHit = (this.hitstopTimer > 0) || (this.p1?.comboCount >= 2) || (this.p2?.comboCount >= 2);
      const isRoundStart = this.phase === 'roundCall' || this.phase === 'fightCall';
      const isKo = this.phase === 'ko' || this.phase === 'roundEnd' || this.phase === 'matchOver';
      const isSuper = this.superFlashTimer > 0;
      const crowdDefs = [
        // Far-lane crowd (matches far background blur: 2.4px!)
        { key: 'morrisTroupe', frames: 2, cx: 1546, footY: 612, scale: 0.68, fps: 3.3, phase: 0.55, flip: true,  blur: 2.4, react: 'duck' },
        { key: 'lobsterCrowd', frames: 2, cx: 1731, footY: 614, scale: 0.80, fps: 3.1, phase: 0.22, flip: false, blur: 2.4, react: 'duck' },
        // Near high-street & Clock Tower zone (matches Clock Tower blur: 0.9px!)
        { key: 'folkBanner',   frames: 4, cx: 168,  footY: 642, scale: 0.95, fps: 4.5, phase: 0.00, flip: false, blur: 0.9, react: 'flutter' },
        { key: 'townCrier',    frames: 4, cx: 347,  footY: 646, scale: 0.98, fps: 4.2, phase: 0.12, flip: false, blur: 0.9, react: 'wince' },
        { key: 'morrisTroupe', frames: 2, cx: 554,  footY: 656, scale: 0.90, fps: 3.6, phase: 0.33, flip: false, blur: 0.9, react: 'duck' },
        { key: 'morrisLead',   frames: 4, cx: 739,  footY: 658, scale: 0.90, fps: 4.9, phase: 0.74, flip: true,  blur: 0.9, react: 'duck' },
        { key: 'morrisLead',   frames: 4, cx: 1938, footY: 658, scale: 0.92, fps: 4.6, phase: 0.48, flip: false, blur: 0.9, react: 'duck' },
        { key: 'morrisTroupe', frames: 2, cx: 2106, footY: 688, scale: 0.90, fps: 3.8, phase: 0.82, flip: false, blur: 0.9, react: 'duck' },
        { key: 'pottyCrab',    frames: 4, cx: 2252, footY: 702, scale: 0.94, fps: 4.0, phase: 0.81, flip: false, blur: 0.9, react: 'wince' },
      ];
      for (const bd of crowdDefs) {
        const rawImg = props[bd.key];
        if (!rawImg) continue;
        // Pre-blur each bystander strip once to EXACT depth zone (2.4px background, 0.9px Clock Tower tier!)
        const blurAmt = bd.blur;
        const ckey = `prop_${bd.key}_${blurAmt}`;
        if (!this._shDof[ckey]) {
          const oc = document.createElement('canvas');
          oc.width = rawImg.width;
          oc.height = rawImg.height;
          const octx = oc.getContext('2d');
          if ('filter' in octx) octx.filter = `blur(${blurAmt}px) saturate(${blurAmt > 1.5 ? 0.90 : 0.96})`;
          octx.drawImage(rawImg, 0, 0);
          this._shDof[ckey] = oc;
        }
        const img = this._shDof[ckey];
        const cw = img.width / bd.frames;
        const ch = img.height;
        const dw = cw * bd.scale;
        const dh = ch * bd.scale;
        const padComp = 8 * bd.scale; // Exact transparent bottom padding offset so feet sit flush on ground!
        const cheerBoost = (isRoundStart || isKo || hypeHit) ? 1.85 : 1.0;
        const idx = Math.floor((tSec * bd.fps * cheerBoost + bd.phase * bd.frames)) % bd.frames;
        const sx0 = idx * cw;

        let bounceY = 0;
        let tilt = 0;
        if (bd.react === 'flutter') {
          tilt = Math.sin(tSec * 2.2 + bd.phase * 6) * (hypeHit || isKo ? 0.045 : 0.022);
        } else if (isSuper) {
          bounceY = bd.react === 'duck' ? 8 : 3;
          tilt = bd.react === 'wince' ? Math.sin(tSec * 26) * 0.04 : 0;
        } else if (isRoundStart || isKo || hypeHit) {
          bounceY = -Math.abs(Math.sin(tSec * 8.5 + bd.phase * 5)) * (isKo ? 11 : 7);
        }

        // Grounded contact shadow directly underneath shoes/poles
        ctx.save();
        ctx.fillStyle = 'rgba(20, 26, 34, 0.34)';
        ctx.beginPath();
        ctx.ellipse(bd.cx, bd.footY - 1, dw * 0.36, 6.0, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.translate(bd.cx, bd.footY + padComp + bounceY);
        if (bd.flip) ctx.scale(-1, 1);
        if (tilt) ctx.rotate(tilt);
        ctx.drawImage(img, sx0, 0, cw, ch, -dw / 2, -dh, dw, dh);
        ctx.restore();
      }
    } else if (this.stage.pitchParallax && layers) {
      const worldW = this.worldWidth;          // 2240px wide
      const tSec = this.frameCount / 60;
      const camDelta = clampedCamX - this.stageCenterX;
      const drawW = 2480;                      // extra side bleed covers full camera pan smoothly
      const drawH = Math.round(drawW * (824 / 1920)); // ~1064px -> crisp 21:9 aspect
      const layerY = -205;                     // bottom sits cleanly at +859 (below +810 zoom-out)

      // PLANE 1 (0.10x parallax + gentle continuous cloud drift): Sky backdrop
      if (layers.bg?.[0]) {
        const bgP = this.stage.layers?.bgParallax ?? 0.10;
        const drift = (tSec * 9) % drawW;
        const bgX = this.stageCenterX - drawW / 2 + camDelta * (1 - bgP);
        // Wrap two seamless sky copies horizontally so clouds visibly drift forever!
        const xOff = -drift;
        ctx.drawImage(layers.bg[0], bgX + xOff, layerY - 12, drawW, drawH);
        ctx.drawImage(layers.bg[0], bgX + xOff + drawW, layerY - 12, drawW, drawH);
        ctx.drawImage(layers.bg[0], bgX + xOff - drawW, layerY - 12, drawW, drawH);
      } else {
        ctx.fillStyle = '#93c5fd';
        ctx.fillRect(clampedCamX - W, -120, W * 2, H + 260);
      }

      // Soft warm afternoon sunlight shafts sweeping over the pitch (0.16x parallax)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let r = 0; r < 3; r++) {
        const bx = this.stageCenterX - 620 + r * 620 + camDelta * (1 - 0.16) + Math.sin(tSec * 0.25 + r * 1.5) * 28;
        const grad = ctx.createRadialGradient(bx, -90, 20, bx + 30, 50, 400);
        grad.addColorStop(0, 'rgba(255, 249, 224, 0.14)');
        grad.addColorStop(0.55, 'rgba(254, 240, 138, 0.04)');
        grad.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(bx + 15, 20, 400, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Gliding coastal seagulls (0.24x parallax)
      ctx.save();
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.44)';
      ctx.lineWidth = 2.1;
      ctx.lineCap = 'round';
      for (let b = 0; b < 5; b++) {
        const span = 2400;
        const bx = this.stageCenterX - span / 2 + ((b * 480 + tSec * (28 + b * 5)) % span) + camDelta * (1 - 0.24);
        const by = -22 + (b % 3) * 44 + Math.sin(tSec * 2.0 + b * 1.9) * 10;
        const flap = Math.sin(tSec * 6.8 + b * 2.1) * 5.5;
        ctx.beginPath();
        ctx.moveTo(bx - 12, by + flap);
        ctx.quadraticCurveTo(bx - 5, by - 5, bx, by);
        ctx.quadraticCurveTo(bx + 5, by - 5, bx + 12, by + flap);
        ctx.stroke();
      }
      ctx.restore();

      // PLANE 2 (0.38x parallax): Far red-brick Norfolk houses, conifer trees, dugout & grass bank!
      if (layers.far?.[0]) {
        const farP = this.stage.layers?.farParallax ?? 0.38;
        const farX = this.stageCenterX - drawW / 2 + camDelta * (1 - farP);
        ctx.drawImage(layers.far[0], farX, layerY, drawW, drawH);

        // Environmental animation: warm cozy house lights turning ON & OFF gently!
        const sx = drawW / 1920;
        const sy = drawH / 824;
        const windows = [
          [964, 396, 12, 22, 0.20, 0.0],
          [1142, 384, 24, 28, 0.14, 1.8],
          [1222, 386, 26, 28, 0.17, 3.4],
          [1591, 326, 24, 34, 0.12, 0.9],
          [1589, 412, 22, 20, 0.16, 2.5],
        ];
        ctx.save();
        for (const [wx, wy, ww, wh, freq, ph] of windows) {
          const wave = Math.sin(tSec * freq * Math.PI * 2 + ph);
          if (wave > -0.15) {
            const onAmt = Math.min(1, (wave + 0.15) / 0.35);
            const rx = farX + wx * sx;
            const ry = layerY + wy * sy;
            const rw = ww * sx;
            const rh = wh * sy;
            ctx.fillStyle = `rgba(254, 224, 110, ${(0.58 * onAmt).toFixed(3)})`;
            ctx.fillRect(rx, ry, rw, rh);
            ctx.globalCompositeOperation = 'lighter';
            const glow = ctx.createRadialGradient(rx + rw / 2, ry + rh / 2, 2, rx + rw / 2, ry + rh / 2, Math.max(rw, rh) * 1.45);
            glow.addColorStop(0, `rgba(254, 240, 138, ${(0.34 * onAmt).toFixed(3)})`);
            glow.addColorStop(1, 'rgba(254, 240, 138, 0)');
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(rx + rw / 2, ry + rh / 2, Math.max(rw, rh) * 1.45, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalCompositeOperation = 'source-over';
          }
        }
        ctx.restore();
      }

      // PLANE 3 (1.00x parallax): Real 3G pitch, see-through dark-green fence, floodlights & wheeled goal!
      const mgW = worldW;
      const mgH = Math.round(mgW * (824 / 1920)); // ~961px
      const mgY = -148;                            // floor lane matches floorY=660 cleanly!
      if (layers.mg?.[0]) {
        ctx.drawImage(layers.mg[0], 0, mgY, mgW, mgH);

        // Environmental animation: twin floodlight lamp heads glowing & gently warming up!
        const msx = mgW / 1920;
        const msy = mgH / 824;
        const lamps = [
          [152, 124, 52, 0.0],
          [676, 42, 74, 1.4],
        ];
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const [lx, ly, rad, ph] of lamps) {
          const pulse = 0.55 + 0.45 * Math.sin(tSec * 1.6 + ph);
          const gx = lx * msx;
          const gy = mgY + ly * msy;
          const lg = ctx.createRadialGradient(gx, gy, 3, gx, gy, rad);
          lg.addColorStop(0, `rgba(255, 251, 214, ${(0.52 * pulse).toFixed(3)})`);
          lg.addColorStop(0.35, `rgba(254, 240, 138, ${(0.22 * pulse).toFixed(3)})`);
          lg.addColorStop(1, 'rgba(254, 240, 138, 0)');
          ctx.fillStyle = lg;
          ctx.beginPath();
          ctx.arc(gx, gy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else {
        ctx.fillStyle = '#2d5a27';
        ctx.fillRect(0, mgY, mgW, mgH);
      }

      // Dynamic, limitless animated cheering crowd groups from stage.layers.crowds[]
      const pProps = layers?.props;
      const crowdDefs = this.stage.layers?.crowds;
      if (pProps && Array.isArray(crowdDefs) && crowdDefs.length) {
        const excited = (this.pitchCheerTimer || 0) > 0
          || (this.shakeTimer || 0) > 0
          || (this.superFlashTimer || 0) > 0
          || this.phase === 'koSlow'
          || this.phase === 'roundOver'
          || this.phase === 'matchOver';
        for (const sq of crowdDefs) {
          const img = pProps[sq.propKey];
          if (!img || !img.naturalWidth) continue;
          const totalFrames = Math.max(1, sq.frames || 12);
          const cw = Math.floor(img.naturalWidth / totalFrames);
          const ch = img.naturalHeight;
          const dh = sq.h || 255;
          const dw = Math.round(cw * (dh / ch));
          const idleSeq = Array.isArray(sq.idleSeq) && sq.idleSeq.length ? sq.idleSeq : [0, 1, 2, 1, 0, Math.max(0, totalFrames - 2), Math.max(0, totalFrames - 1), Math.max(0, totalFrames - 2)];
          const phase = sq.phase || 0;
          const fpsExc = sq.excitedFps || 10.5;
          const fpsIdle = sq.idleFps || 4.0;
          const frameIdx = excited
            ? ((Math.floor(tSec * fpsExc) + phase) % totalFrames)
            : idleSeq[(Math.floor(tSec * fpsIdle) + phase) % idleSeq.length];
          ctx.save();
          ctx.fillStyle = this.stage?.shadowColor || 'rgba(18, 42, 24, 0.34)';
          ctx.beginPath();
          ctx.ellipse(sq.cx, sq.footY - 4, dw * 0.42, 8, 0, 0, Math.PI * 2);
          ctx.fill();
          if (sq.flipX) {
            ctx.translate(sq.cx, sq.footY - dh);
            ctx.scale(-1, 1);
            ctx.drawImage(img, frameIdx * cw, 0, cw, ch, -dw / 2, 0, dw, dh);
          } else {
            ctx.drawImage(img, frameIdx * cw, 0, cw, ch, sq.cx - dw / 2, sq.footY - dh, dw, dh);
          }
          ctx.restore();
        }
      }
    } else {
      const stImg = assets.getStageImage(this.stage.id);
      if (stImg) {
        ctx.drawImage(stImg, -180, -18, W + 360, H + 36);
      } else {
        ctx.fillStyle = '#1f2937';
        ctx.fillRect(-180, -18, W + 360, H + 36);
      }
    }

    // Ambient stage particles (dust / BBQ embers / steam / Halloween mist motes / tropical sea spray)
    const ambLeft = clampedCamX - W * 0.55;
    for (const a of this.ambient) {
      const ax = isWide ? ambLeft + ((a.x % (W * 1.1)) + W * 1.1) % (W * 1.1) : a.x;
      ctx.fillStyle =
        this.stage.ambient === 'embers' ? `rgba(255,190,90,${a.a})` :
        this.stage.ambient === 'mist' ? `rgba(196,181,253,${a.a * 0.72})` :
        this.stage.ambient === 'spray' ? `rgba(224,242,254,${a.a * 0.65})` :
        this.stage.ambient === 'steam' ? `rgba(255,255,255,${a.a * 0.65})` :
        this.stage.ambient === 'confetti' ? (a.r > 2.3 ? `rgba(239,68,68,${a.a * 0.72})` : a.r > 1.8 ? `rgba(59,130,246,${a.a * 0.72})` : `rgba(253,224,71,${a.a * 0.78})`) :
        `rgba(255,236,180,${a.a})`;
      ctx.beginPath();
      ctx.arc(ax, a.y, this.stage.ambient === 'mist' ? a.r * 1.35 : a.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Super flash dark dramatic background overlay!
    if (this.superFlashTimer > 0) {
      const ovX = clampedCamX - W * 0.7;
      const ovW = W * 1.4;
      ctx.fillStyle = 'rgba(10, 14, 24, 0.72)';
      ctx.fillRect(ovX, -100, ovW, H + 200);
      if (this.superFlashOwner) {
        const fx = this.superFlashOwner.x;
        const fy = this.superFlashOwner.y - 180;
        const grad = ctx.createRadialGradient(fx, fy, 10, fx, fy, 520);
        grad.addColorStop(0, 'rgba(255,255,255,0.65)');
        grad.addColorStop(0.25, this.superFlashOwner.def.color + '88');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(ovX, -100, ovW, H + 200);
      }
    }

    // Crisp cinematic impact flash + subtle vignette during K.O. slow-mo (lets the stage & giant neon K.O.! text shine!)
    if (this.phase === 'koSlow') {
      const age = this.koAge || 0;
      const baseZ = this.stage.baseZoom || 1;
      const spanW = (W / baseZ) * 1.45;
      const spanH = (H / baseZ) * 1.45;
      const ix = this.koImpactX ?? ((this.p1.x + this.p2.x) * 0.5);
      const iy = this.koImpactY ?? (this.stage.floorY - 190);
      const fadeOut = this.phaseTimer < 24 ? Math.max(0, this.phaseTimer / 24) : 1;

      ctx.save();
      // Subtle radial spotlight dim so fighters & neon K.O.! burst off the screen without hiding the location
      const vig = ctx.createRadialGradient(ix, iy, 90, ix, iy, Math.max(spanW, spanH) * 0.62);
      vig.addColorStop(0.0, 'rgba(10, 12, 24, 0.08)');
      vig.addColorStop(0.55, `rgba(8, 10, 26, ${0.34 * fadeOut})`);
      vig.addColorStop(1.0, `rgba(4, 6, 18, ${0.64 * fadeOut})`);
      ctx.fillStyle = vig;
      ctx.fillRect(clampedCamX - spanW / 2, iy - spanH * 0.6, spanW, spanH * 1.2);

      // Brief crisp electric flash on first 6 frames of the finishing blow
      if (age < 6) {
        ctx.fillStyle = `rgba(255, 255, 255, ${(1 - age / 6) * 0.68})`;
        ctx.fillRect(clampedCamX - spanW / 2, iy - spanH * 0.6, spanW, spanH * 1.2);
      }
      ctx.restore();
    }

    // Active Cinematic Multi-Super Stage Atmospheres (ALL 10 fighters, smooth fade-in/out envelopes!)
    const isActiveSuper = (f) => f && f.state === 'attack' && (f.currentMoveKey === 'super' || !!f.currentMove?.superKind);
    const activeSuperF = isActiveSuper(this.p1) ? this.p1 : isActiveSuper(this.p2) ? this.p2 : null;
    if (activeSuperF || this.hwVehicles.length > 0) {
      const sm = activeSuperF?.currentMove;
      const sf = activeSuperF?.moveFrame || 0;
      const oppF = activeSuperF ? (activeSuperF.slot === 1 ? this.p2 : this.p1) : null;
      const totalF = sm ? Math.max(90, (sm.startup || 0) + (sm.active || 0) + (sm.recovery || 0)) : 200;
      const fadeEnv = (fNow, tot, inF = 16, outF = 24) =>
        Math.max(0, Math.min(1, fNow / Math.max(1, inF)) * Math.min(1, (tot - fNow) / Math.max(1, outF)));
      const ovX = clampedCamX - W * 0.7;
      const ovW = W * 1.4;
      const flY = this.stage.floorY - 6;
      ctx.save();
      if (sm?.superKind === 'duelOfFates') {
        // === DUEL OF THE FATES: Naboo Plasma Reactor Crimson-Midnight Duel ===
        const env = fadeEnv(sf, totalF, 14, 24);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(18, 4, 14, ${0.74 * env})`);
        bgGrad.addColorStop(0.55, `rgba(46, 8, 22, ${0.58 * env})`);
        bgGrad.addColorStop(1, `rgba(127, 29, 29, ${0.42 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Sweeping crimson & cyan plasma reactor light cones
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const coneRGB = [[239, 68, 68], [248, 113, 113], [56, 189, 248]];
        for (let b = 0; b < 3; b++) {
          const anchorX = clampedCamX - W * 0.36 + b * (W * 0.36);
          const sweep = Math.sin(sf * 0.10 + b * 2.1) * 180;
          const targetX = activeSuperF.x + activeSuperF.facing * 60 + sweep;
          const [rr, gg, bb] = coneRGB[b];
          const cg = ctx.createLinearGradient(anchorX, -20, targetX, H + 40);
          cg.addColorStop(0, `rgba(${rr},${gg},${bb},${0.30 * env})`);
          cg.addColorStop(0.55, `rgba(${rr},${gg},${bb},${0.16 * env})`);
          cg.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.moveTo(anchorX - 18, -40);
          ctx.lineTo(anchorX + 18, -40);
          ctx.lineTo(targetX + 170, H + 40);
          ctx.lineTo(targetX - 170, H + 40);
          ctx.closePath();
          ctx.fill();
        }
        // Hero crimson rim glow behind Mat
        const rg = ctx.createRadialGradient(activeSuperF.x, activeSuperF.y - 175, 18, activeSuperF.x, activeSuperF.y - 175, 420);
        rg.addColorStop(0, `rgba(254, 202, 202, ${0.30 * env})`);
        rg.addColorStop(0.32, `rgba(239, 68, 68, ${0.36 * env})`);
        rg.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = rg;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Soft feathered plasma streaks during flurry
        if (sf >= 18 && sf <= 156) {
          ctx.lineCap = 'round';
          for (let l = 0; l < 14; l++) {
            const ly = 80 + ((l * 57 + sf * 6) % (this.stage.floorY - 100));
            const lx = ovX + ((((l * 197 + sf * 48 * activeSuperF.facing) % ovW) + ovW) % ovW);
            const len = 150 + (l % 4) * 55;
            const sg = ctx.createLinearGradient(lx, ly, lx + len * activeSuperF.facing, ly);
            sg.addColorStop(0, 'rgba(239, 68, 68, 0)');
            sg.addColorStop(0.5, l % 4 === 0 ? `rgba(255, 255, 255, ${0.36 * env})` : `rgba(248, 113, 113, ${0.42 * env})`);
            sg.addColorStop(1, 'rgba(239, 68, 68, 0)');
            ctx.strokeStyle = sg;
            ctx.lineWidth = l % 4 === 0 ? 4 : 2.5;
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(lx + len * activeSuperF.facing, ly);
            ctx.stroke();
          }
        }
        // Subtle saber-clash energy flash pulses synced to hitSchedule!
        const schedM = sm.hitSchedule || [];
        for (let hi = 0; hi < schedM.length; hi++) {
          const hf = schedM[hi];
          if (sf >= hf && sf < hf + 4) {
            const fp = (1 - (sf - hf) / 4) * env;
            ctx.fillStyle = hi === schedM.length - 1
              ? `rgba(254, 226, 226, ${0.36 * fp})`
              : `rgba(248, 113, 113, ${0.14 * fp})`;
            ctx.fillRect(ovX, -100, ovW, H + 200);
          }
        }
        // Drifting Naboo reactor embers
        for (let e = 0; e < 24; e++) {
          const ex = ovX + ((e * 131 + sf * 4) % ovW);
          const ey = this.stage.floorY - ((e * 67 + sf * 2.8) % (this.stage.floorY - 40));
          const tw = 0.35 + 0.65 * Math.abs(Math.sin(sf * 0.2 + e));
          ctx.fillStyle = e % 3 === 0 ? `rgba(254, 202, 202, ${0.7 * tw * env})` : `rgba(239, 68, 68, ${0.65 * tw * env})`;
          ctx.beginPath();
          ctx.arc(ex, ey, 2 + (e % 3) * 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
        // Glowing crimson plasma floor rail
        const fGradM = ctx.createLinearGradient(ovX, flY, ovX + ovW, flY);
        fGradM.addColorStop(0, 'rgba(239, 68, 68, 0)');
        fGradM.addColorStop(0.5, `rgba(248, 113, 113, ${0.62 * env})`);
        fGradM.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = fGradM;
        ctx.fillRect(ovX, flY - 10, ovW, 30);
        ctx.fillStyle = `rgba(254, 202, 202, ${0.58 * env})`;
        ctx.fillRect(ovX, flY - 2, ovW, 2.5);
        ctx.restore();
      } else if (sm?.superKind === 'biggerRodSuper') {
        // === WE'RE GONNA NEED A BIGGER ROD: Deep Coastal Ocean Storm Atmosphere ===
        const env = fadeEnv(sf, totalF, 18, 28);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(4, 18, 38, ${0.72 * env})`);
        bgGrad.addColorStop(0.55, `rgba(7, 42, 68, ${0.56 * env})`);
        bgGrad.addColorStop(1, `rgba(14, 116, 144, ${0.38 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Driving diagonal sea-spray rain streaks
        ctx.save();
        ctx.strokeStyle = `rgba(186, 230, 253, ${0.30 * env})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < 38; i++) {
          const rx = ovX + ((i * 113 + sf * 18) % ovW);
          const ry = -40 + ((i * 89 + sf * 26) % (H + 80));
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 18, ry + 42);
        }
        ctx.stroke();

        // Churning foamy ocean swell along the stage floor
        for (let w = 0; w < 2; w++) {
          ctx.fillStyle = w === 0 ? `rgba(14, 116, 144, ${0.34 * env})` : `rgba(125, 211, 252, ${0.24 * env})`;
          ctx.beginPath();
          ctx.moveTo(ovX, H + 60);
          for (let x = ovX; x <= ovX + ovW; x += 64) {
            const wy = flY - (w === 0 ? 18 : 6) + Math.sin(x * 0.012 + sf * (0.14 + w * 0.07) + w * 2.1) * (w === 0 ? 12 : 8);
            ctx.lineTo(x, wy);
          }
          ctx.lineTo(ovX + ovW, H + 60);
          ctx.closePath();
          ctx.fill();
        }
        // Bright flash on shark breach (60) and full haul slam (364)!
        if ((sf >= 60 && sf < 68) || (sf >= 364 && sf < 374)) {
          const baseF = sf < 200 ? 60 : 364;
          const span = sf < 200 ? 8 : 10;
          const fa = (1 - (sf - baseF) / span) * (sf < 200 ? 0.28 : 0.42) * env;
          ctx.fillStyle = `rgba(224, 242, 254, ${fa})`;
          ctx.fillRect(ovX, -100, ovW, H + 200);
        }
        ctx.restore();
      } else if (sm?.superKind === 'erasEncore') {
        // === THE ERAS ENCORE: Full Stadium Concert Spectacle (with smooth fade-in/out!) ===
        const env = fadeEnv(sf, totalF, 14, 24);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(30, 8, 56, ${0.72 * env})`);
        bgGrad.addColorStop(0.65, `rgba(46, 12, 62, ${0.56 * env})`);
        bgGrad.addColorStop(1, `rgba(131, 24, 67, ${0.42 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Twinkling stadium LED wristband / phone-light crowd sea across the mid-background!
        const crowdCols = ['#fde047', '#f472b6', '#c084fc', '#7dd3fc', '#ffffff'];
        for (let c = 0; c < 48; c++) {
          const cx = ovX + ((c * 137 + Math.sin(c * 4.3) * 40) % ovW);
          const cy = 220 + ((c * 71) % 340);
          const tw = 0.28 + 0.72 * Math.max(0, Math.sin(sf * 0.22 + c * 1.9));
          ctx.fillStyle = crowdCols[c % crowdCols.length];
          ctx.globalAlpha = tw * 0.75 * env;
          ctx.beginPath();
          ctx.arc(cx, cy, 2.2 + (c % 3) * 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // Soft feathered volumetric stadium spotlight cones (additive blend for lush glow!)
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const beamRGB = [
          [244, 114, 182], // Lover pink
          [253, 224, 71],  // Fearless gold
          [192, 132, 252], // Speak Now lavender
          [125, 211, 252], // Midnights sky
        ];
        for (let b = 0; b < 4; b++) {
          const anchorX = clampedCamX - W * 0.42 + b * (W * 0.28);
          const inAct3 = sf >= 98 && sf <= 142;
          const sweep = inAct3
            ? ((b < 2 ? 1 : -1) * Math.sin((sf - 98) * 0.14) * 90)
            : (Math.sin(sf * 0.12 + b * 1.55) * 230);
          const targetX = inAct3
            ? (activeSuperF.x + (b - 1.5) * 65 + sweep)
            : (activeSuperF.x + activeSuperF.facing * 75 + sweep);
          const [rr, gg, bb] = beamRGB[(b + (inAct3 ? Math.floor((sf - 98) / 8) : 0)) % beamRGB.length];
          const coneGrad = ctx.createLinearGradient(anchorX, -20, targetX, H + 40);
          coneGrad.addColorStop(0, `rgba(255,255,255,${(inAct3 ? 0.56 : 0.42) * env})`);
          coneGrad.addColorStop(0.25, `rgba(${rr},${gg},${bb},${(inAct3 ? 0.36 : 0.28) * env})`);
          coneGrad.addColorStop(0.85, `rgba(${rr},${gg},${bb},${0.10 * env})`);
          coneGrad.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
          ctx.fillStyle = coneGrad;
          ctx.beginPath();
          ctx.moveTo(anchorX - 10, -40);
          ctx.lineTo(anchorX + 10, -40);
          ctx.lineTo(targetX + (inAct3 ? 118 : 165), H + 40);
          ctx.lineTo(targetX - (inAct3 ? 118 : 165), H + 40);
          ctx.closePath();
          ctx.fill();
          // Bright truss light emitter halo at top
          const rigGlow = ctx.createRadialGradient(anchorX, 24, 2, anchorX, 24, 48);
          rigGlow.addColorStop(0, `rgba(255,255,255,${0.85 * env})`);
          rigGlow.addColorStop(0.4, `rgba(${rr},${gg},${bb},${0.45 * env})`);
          rigGlow.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = rigGlow;
          ctx.beginPath();
          ctx.arc(anchorX, 24, 48, 0, Math.PI * 2);
          ctx.fill();
        }

        // Act 2 Horizontal Prismatic Palm Beam (mf 56..78, matches super_2 F10 palm blast!)
        if (sf >= 56 && sf <= 78) {
          const bp = (sf - 56) / 22;
          const bAlpha = Math.sin(bp * Math.PI) * env;
          const bDir = activeSuperF.facing;
          const bx0 = activeSuperF.x + bDir * 88;
          const by0 = activeSuperF.y - 178;
          const bLen = 1120 * Math.min(1, bp * 3.2);
          const bx1 = bx0 + bDir * bLen;
          const beamH = 68 + 18 * Math.sin(sf * 0.9);
          // Lover pink outer glow
          const og = ctx.createLinearGradient(bx0, by0 - beamH, bx0, by0 + beamH);
          og.addColorStop(0, 'rgba(244,114,182,0)');
          og.addColorStop(0.28, `rgba(244,114,182,${0.62 * bAlpha})`);
          og.addColorStop(0.5, `rgba(253,224,71,${0.82 * bAlpha})`);
          og.addColorStop(0.72, `rgba(192,132,252,${0.62 * bAlpha})`);
          og.addColorStop(1, 'rgba(192,132,252,0)');
          ctx.fillStyle = og;
          ctx.fillRect(Math.min(bx0, bx1), by0 - beamH, bLen, beamH * 2);
          // Crisp white center filament
          ctx.fillStyle = `rgba(255,255,255,${0.92 * bAlpha})`;
          ctx.fillRect(Math.min(bx0, bx1), by0 - 11, bLen, 22);
          // Swirling ribbon helix sine wave inside beam!
          ctx.strokeStyle = `rgba(254,240,138,${0.88 * bAlpha})`;
          ctx.lineWidth = 4.5;
          ctx.beginPath();
          for (let s = 0; s <= 24; s++) {
            const st = s / 24;
            const hx = bx0 + bDir * bLen * st;
            const hy = by0 + Math.sin(st * 14 - sf * 0.7) * 32;
            if (s === 0) ctx.moveTo(hx, hy);
            else ctx.lineTo(hx, hy);
          }
          ctx.stroke();
          // Bright palm emitter flare
          const pg = ctx.createRadialGradient(bx0, by0, 4, bx0, by0, 82);
          pg.addColorStop(0, `rgba(255,255,255,${0.95 * bAlpha})`);
          pg.addColorStop(0.4, `rgba(244,114,182,${0.68 * bAlpha})`);
          pg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(bx0, by0, 82, 0, Math.PI * 2);
          ctx.fill();
        }

        // Act 3 Twin Stage Pyro Fountain Floor Glows (f.x ± 240 clamped inside stage!)
        if (sf >= 98 && sf <= 142) {
          const pEnv = Math.sin(((sf - 98) / 44) * Math.PI) * env;
          for (const side of [-1, 1]) {
            const px = Math.max(this.stageLeft + 40, Math.min(this.stageRight - 40, activeSuperF.x + side * 240));
            const pf = ctx.createLinearGradient(px, flY + 8, px, flY - 260);
            pf.addColorStop(0, `rgba(255,255,255,${0.85 * pEnv})`);
            pf.addColorStop(0.28, `rgba(253,224,71,${0.68 * pEnv})`);
            pf.addColorStop(0.7, `rgba(244,114,182,${0.28 * pEnv})`);
            pf.addColorStop(1, 'rgba(244,114,182,0)');
            ctx.fillStyle = pf;
            ctx.beginPath();
            ctx.moveTo(px - 22, flY + 6);
            ctx.lineTo(px + 22, flY + 6);
            ctx.lineTo(px + 54, flY - 260);
            ctx.lineTo(px - 54, flY - 260);
            ctx.closePath();
            ctx.fill();
          }
        }

        // Spinning Mirrorball Starburst flare high above the stage!
        const mbX = activeSuperF.x + activeSuperF.facing * 120;
        const mbY = 128;
        ctx.save();
        ctx.translate(mbX, mbY);
        const mbPulse = (sf >= 144 ? 1.12 : 0.85) + 0.15 * Math.sin(sf * 0.25);
        const mbGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, 145 * mbPulse);
        mbGrad.addColorStop(0, `rgba(255,255,255,${0.82 * env})`);
        mbGrad.addColorStop(0.22, `rgba(253,224,71,${0.45 * env})`);
        mbGrad.addColorStop(0.55, `rgba(244,114,182,${0.18 * env})`);
        mbGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = mbGrad;
        ctx.beginPath();
        ctx.arc(0, 0, 145 * mbPulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.rotate(sf * 0.04);
        for (let r = 0; r < 6; r++) {
          ctx.rotate(Math.PI / 6);
          const rLen = (r % 2 === 0 ? 132 : 92) * mbPulse;
          ctx.fillStyle = r % 2 === 0 ? `rgba(255,255,255,${0.42 * env})` : `rgba(253,224,71,${0.32 * env})`;
          ctx.beginPath();
          ctx.moveTo(0, -rLen);
          ctx.lineTo(5, 0);
          ctx.lineTo(0, rLen);
          ctx.lineTo(-5, 0);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Warm radiant spotlight pool straight behind Britt herself
        const heroGlow = ctx.createRadialGradient(activeSuperF.x, activeSuperF.y - 165, 18, activeSuperF.x, activeSuperF.y - 165, 310);
        heroGlow.addColorStop(0, `rgba(254, 240, 138, ${0.20 * env})`);
        heroGlow.addColorStop(0.5, `rgba(244, 114, 182, ${0.11 * env})`);
        heroGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = heroGlow;
        ctx.beginPath();
        ctx.arc(activeSuperF.x, activeSuperF.y - 165, 310, 0, Math.PI * 2);
        ctx.fill();

        // Illuminated Eras Tour LED diamond catwalk stage floor!
        const floorGrad = ctx.createLinearGradient(ovX, flY, ovX + ovW, flY);
        floorGrad.addColorStop(0, 'rgba(125,211,252,0)');
        floorGrad.addColorStop(0.25, `rgba(244,114,182,${0.52 * env})`);
        floorGrad.addColorStop(0.5, `rgba(253,224,71,${0.65 * env})`);
        floorGrad.addColorStop(0.75, `rgba(192,132,252,${0.52 * env})`);
        floorGrad.addColorStop(1, 'rgba(125,211,252,0)');
        ctx.fillStyle = floorGrad;
        ctx.fillRect(ovX, flY - 14, ovW, 38);
        ctx.fillStyle = `rgba(255,255,255,${0.62 * env})`;
        ctx.fillRect(ovX, flY - 2, ovW, 3);

        // Escalating Triple-Layered Glowing Era Shockwave Rings synced to [24, 58, 112, 124]!
        const ringFrames = [24, 58, 112, 124];
        ringFrames.forEach((hf, idx) => {
          if (sf >= hf - 4 && sf <= hf + 28) {
            const p = (sf - (hf - 4)) / 32;
            const alpha = Math.max(0, 1 - p) * env;
            const wx = activeSuperF.x + (idx === 1 ? activeSuperF.facing * (120 + p * 360) : idx >= 2 ? activeSuperF.facing * 45 : activeSuperF.facing * 40);
            const wy = activeSuperF.y - (idx >= 2 ? 180 : 165);
            const rad = idx === 0 ? 75 + p * 280 : idx === 1 ? 95 + p * 370 : idx === 2 ? 110 + p * 440 : 120 + p * 560;
            const outer = idx === 0 ? [253, 224, 71] : idx === 1 ? [244, 114, 182] : idx === 2 ? [125, 211, 252] : [192, 132, 252];
            ctx.strokeStyle = `rgba(${outer[0]},${outer[1]},${outer[2]},${alpha * 0.55})`;
            ctx.lineWidth = (idx === 3 ? 42 : 28) * alpha;
            ctx.beginPath();
            ctx.ellipse(wx, wy, rad, rad * 0.68, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = `rgba(${outer[0]},${outer[1]},${outer[2]},${alpha * 0.92})`;
            ctx.lineWidth = (idx === 3 ? 16 : 11) * alpha;
            ctx.beginPath();
            ctx.ellipse(wx, wy, rad, rad * 0.68, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
            ctx.lineWidth = (idx === 3 ? 6 : 4) * alpha;
            ctx.beginPath();
            ctx.ellipse(wx, wy, rad * 0.96, rad * 0.64, 0, 0, Math.PI * 2);
            ctx.stroke();
            // Expanding Star/Heart Guitar Shockwave accent on Act 3 hits (112 & 124)!
            if (idx >= 2) {
              ctx.save();
              ctx.translate(wx, wy);
              const hs = (0.9 + p * 4.2) * (idx === 3 ? 1.25 : 1);
              ctx.scale(hs, hs);
              ctx.strokeStyle = idx === 3 ? `rgba(244,114,182,${alpha * 0.92})` : `rgba(253,224,71,${alpha * 0.9})`;
              ctx.lineWidth = 3.2;
              ctx.beginPath();
              if (idx === 3) {
                ctx.moveTo(0, 32);
                ctx.bezierCurveTo(-52, -10, -52, -52, 0, -22);
                ctx.bezierCurveTo(52, -52, 52, -10, 0, 32);
              } else {
                for (let st = 0; st < 8; st++) {
                  const sa = (Math.PI * st) / 4;
                  const sr = st % 2 === 0 ? 54 : 18;
                  if (st === 0) ctx.moveTo(Math.cos(sa) * sr, Math.sin(sa) * sr);
                  else ctx.lineTo(Math.cos(sa) * sr, Math.sin(sa) * sr);
                }
                ctx.closePath();
              }
              ctx.stroke();
              ctx.restore();
            }
            if (idx === 3 && p < 0.34) {
              const fa = (0.34 - p) * 1.45 * env;
              ctx.fillStyle = `rgba(255, 240, 248, ${fa * 0.38})`;
              ctx.fillRect(ovX, -100, ovW, H + 200);
            }
          }
        });
        ctx.restore();
      } else if (sm?.superKind === 'avalancheDisaster') {
        // === AVALANCHE DISASTER: Alpine Blizzard Whiteout Spectacle ===
        const av = this.getAvalancheMeta(sm);
        const env = fadeEnv(sf, av.totalF, 20, 28);
        const snowDir = activeSuperF.facing || 1;
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(12, 34, 68, ${0.72 * env})`);
        bgGrad.addColorStop(0.55, `rgba(30, 64, 110, ${0.52 * env})`);
        bgGrad.addColorStop(1, `rgba(186, 230, 253, ${0.34 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Swirling snow ceiling storm clouds
        for (let c = 0; c < 8; c++) {
          const drift = ((c * 260 + sf * 4.5 * snowDir) % (ovW + 380) + (ovW + 380)) % (ovW + 380) - 190;
          const cx = ovX + drift;
          const cy = 24 + (c % 2) * 24 + Math.sin(sf * 0.08 + c) * 14;
          const cg = ctx.createRadialGradient(cx, cy + 12, 10, cx, cy, 195);
          cg.addColorStop(0, `rgba(224, 242, 254, ${0.30 * env})`);
          cg.addColorStop(0.55, `rgba(148, 163, 184, ${0.28 * env})`);
          cg.addColorStop(1, 'rgba(15, 23, 42, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.ellipse(cx, cy, 195, 72, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Additive icy aurora shafts + driving diagonal blizzard streaks + snowflakes
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let b = 0; b < 3; b++) {
          const ax = clampedCamX - W * 0.36 + b * (W * 0.36);
          const tx = clampedCamX + snowDir * 160 + Math.sin(sf * 0.1 + b * 2) * 120;
          const ag = ctx.createLinearGradient(ax, -20, tx, H + 20);
          ag.addColorStop(0, `rgba(186, 230, 253, ${0.24 * env})`);
          ag.addColorStop(0.5, b === 1 ? `rgba(244, 114, 182, ${0.14 * env})` : `rgba(56, 189, 248, ${0.20 * env})`);
          ag.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = ag;
          ctx.beginPath();
          ctx.moveTo(ax - 24, -40);
          ctx.lineTo(ax + 24, -40);
          ctx.lineTo(tx + 185, H + 40);
          ctx.lineTo(tx - 185, H + 40);
          ctx.closePath();
          ctx.fill();
        }
        // Driving diagonal blizzard streaks
        ctx.lineCap = 'round';
        for (let s = 0; s < 20; s++) {
          const ly = 20 + ((s * 39 + sf * 7) % (H - 40));
          const lx = ovX + ((((s * 173 + sf * 38 * snowDir) % ovW) + ovW) % ovW);
          ctx.strokeStyle = s % 3 === 0 ? `rgba(255,255,255,${0.48 * env})` : `rgba(186,230,253,${0.34 * env})`;
          ctx.lineWidth = s % 3 === 0 ? 3.2 : 2;
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + 115 * snowDir, ly + 28);
          ctx.stroke();
        }
        // Parallax snowflakes
        for (let k = 0; k < 44; k++) {
          const fx = ovX + ((((k * 127 + sf * (10 + (k % 3) * 6) * snowDir) % ovW) + ovW) % ovW);
          const fy = ((k * 73 + sf * (3.5 + (k % 3) * 1.6)) % (this.stage.floorY + 20));
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.35 + (k % 3) * 0.2) * env})`;
          ctx.beginPath();
          ctx.arc(fx, fy, 2 + (k % 3) * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
        // Crystalline frost floor rail & snow drift haze
        const fGradJ = ctx.createLinearGradient(ovX, flY - 14, ovX, flY + 28);
        fGradJ.addColorStop(0, 'rgba(186, 230, 253, 0)');
        fGradJ.addColorStop(0.5, `rgba(224, 242, 254, ${0.56 * env})`);
        fGradJ.addColorStop(1, 'rgba(125, 211, 252, 0)');
        ctx.fillStyle = fGradJ;
        ctx.fillRect(ovX, flY - 14, ovW, 42);
        ctx.fillStyle = `rgba(255, 255, 255, ${0.65 * env})`;
        ctx.fillRect(ovX, flY - 2, ovW, 2.5);
        // Pass-entry & Poochon finale whiteout strobe pulses!
        const strobePts = [av.rollStart, 146, 252, 362, av.rollEnd];
        const near = strobePts.find((pt) => sf >= pt && sf < pt + 8);
        if (near !== undefined) {
          const fa = (1 - (sf - near) / 8) * (near === av.rollEnd ? 0.42 : 0.20) * env;
          ctx.fillStyle = `rgba(240, 249, 255, ${fa})`;
          ctx.fillRect(ovX, -100, ovW, H + 200);
        }
        // Warm hero halo behind Janice on super_4 Poochon recovery
        if (sf >= av.rollEnd) {
          const hg = ctx.createRadialGradient(activeSuperF.x, activeSuperF.y - 155, 16, activeSuperF.x, activeSuperF.y - 155, 250);
          hg.addColorStop(0, `rgba(254, 240, 138, ${0.32 * env})`);
          hg.addColorStop(0.55, `rgba(186, 230, 253, ${0.18 * env})`);
          hg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(activeSuperF.x, activeSuperF.y - 155, 250, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (sm?.superKind === 'phasersToBrick') {
        // === PHASERS TO BRICK: Starfleet Orbital Bridge & Warp Tunnel ===
        const env = fadeEnv(sf, 300, 18, 28);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(4, 9, 28, ${0.80 * env})`);
        bgGrad.addColorStop(0.58, `rgba(10, 24, 58, ${0.64 * env})`);
        bgGrad.addColorStop(1, `rgba(14, 116, 144, ${0.34 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Twinkling deep-space starfield
        for (let s = 0; s < 52; s++) {
          const sx = ovX + ((s * 163 + 19) % ovW);
          const sy = 20 + ((s * 89) % (this.stage.floorY - 60));
          const tw = 0.25 + 0.75 * Math.abs(Math.sin(sf * 0.16 + s * 1.7));
          ctx.fillStyle = s % 5 === 0 ? '#7dd3fc' : s % 7 === 0 ? '#fef08a' : '#ffffff';
          ctx.globalAlpha = tw * 0.85 * env;
          ctx.beginPath();
          ctx.arc(sx, sy, 1.5 + (s % 3) * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // Subtle cyan nebula rim behind Enterprise
        const entX = activeSuperF.entX ?? (activeSuperF.x + activeSuperF.facing * 24);
        const entY = activeSuperF.entY ?? 212;
        const neb = ctx.createRadialGradient(entX, entY, 20, entX, entY, 340);
        neb.addColorStop(0, `rgba(56, 189, 248, ${0.32 * env})`);
        neb.addColorStop(0.55, `rgba(99, 102, 241, ${0.18 * env})`);
        neb.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = neb;
        ctx.beginPath();
        ctx.arc(entX, entY, 340, 0, Math.PI * 2);
        ctx.fill();

        // Targeting reticle lock on opponent during phaser phase (mf 116..174)
        if (sf >= 116 && sf <= 174 && oppF) {
          const rx = oppF.x;
          const ry = oppF.y - 160;
          const rr = 78 + Math.sin(sf * 0.35) * 6;
          ctx.strokeStyle = `rgba(56, 189, 248, ${0.58 * env})`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(rx, ry, rr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = `rgba(251, 191, 36, ${0.55 * env})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(rx - rr - 14, ry); ctx.lineTo(rx - rr + 14, ry);
          ctx.moveTo(rx + rr - 14, ry); ctx.lineTo(rx + rr + 14, ry);
          ctx.moveTo(rx, ry - rr - 14); ctx.lineTo(rx, ry - rr + 14);
          ctx.moveTo(rx, ry + rr - 14); ctx.lineTo(rx, ry + rr + 14);
          ctx.stroke();
          // Amber/red alert rim pulse synced to phaser hits
          if ((sf - 122) % 14 < 3) {
            ctx.fillStyle = `rgba(251, 191, 36, ${0.16 * env})`;
            ctx.fillRect(ovX, -100, ovW, H + 200);
          }
        }
        // Electric cyan radial warp-tunnel streaks during WARP SPEED! (mf 168..210)
        if (sf >= 168 && sf <= 212) {
          const wp = Math.min(1, (sf - 168) / 14) * Math.min(1, (212 - sf) / 8);
          ctx.lineCap = 'round';
          for (let r = 0; r < 24; r++) {
            const ang = (Math.PI * 2 * r) / 24 + sf * 0.025;
            const inner = 70 + ((sf * 18 + r * 29) % 160);
            const outer = inner + 160 + (r % 3) * 85;
            ctx.strokeStyle = r % 3 === 0 ? `rgba(255,255,255,${0.62 * wp})` : `rgba(56,189,248,${0.55 * wp})`;
            ctx.lineWidth = r % 3 === 0 ? 3.5 : 2.2;
            ctx.beginPath();
            ctx.moveTo(entX + Math.cos(ang) * inner, entY + Math.sin(ang) * inner);
            ctx.lineTo(entX + Math.cos(ang) * outer, entY + Math.sin(ang) * outer);
            ctx.stroke();
          }
        }
        // ENGAGE! radial flash & LEGO brick confetti shimmer climax
        if (sf >= 202 && sf < 220) {
          const fa = (1 - (sf - 202) / 18) * 0.48 * env;
          ctx.fillStyle = `rgba(224, 242, 254, ${fa})`;
          ctx.fillRect(ovX, -100, ovW, H + 200);
        }
        // Cyan transporter deck floor rail
        const fGradA = ctx.createLinearGradient(ovX, flY, ovX + ovW, flY);
        fGradA.addColorStop(0, 'rgba(56,189,248,0)');
        fGradA.addColorStop(0.5, `rgba(56,189,248,${0.58 * env})`);
        fGradA.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.fillStyle = fGradA;
        ctx.fillRect(ovX, flY - 12, ovW, 34);
        ctx.fillStyle = `rgba(224, 242, 254, ${0.62 * env})`;
        ctx.fillRect(ovX, flY - 2, ovW, 2.5);
        ctx.restore();
      } else if (sm?.superKind === 'packingLight') {
        // === TRAVELLING LIGHT: Departure Lounge & Villa Floodlights ===
        const env = fadeEnv(sf, 292, 18, 26);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(58, 12, 28, ${0.74 * env})`); // Aston Villa claret sky
        bgGrad.addColorStop(0.55, `rgba(24, 34, 62, ${0.56 * env})`);
        bgGrad.addColorStop(1, `rgba(56, 189, 248, ${0.34 * env})`); // Villa sky-blue horizon
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // Diagonal airport / Villa stadium floodlight cones sweeping toward the suitcase
        const suitX = activeSuperF.x - activeSuperF.facing * 90;
        const pCols = [[125, 211, 252], [253, 224, 71], [244, 63, 94]];
        for (let b = 0; b < 3; b++) {
          const ax = clampedCamX - W * 0.36 + b * (W * 0.36);
          const tx = suitX + activeSuperF.facing * 80 + Math.sin(sf * 0.11 + b * 2) * 140;
          const [rr, gg, bb] = pCols[b];
          const cg = ctx.createLinearGradient(ax, -20, tx, H + 30);
          cg.addColorStop(0, `rgba(${rr},${gg},${bb},${0.30 * env})`);
          cg.addColorStop(0.6, `rgba(${rr},${gg},${bb},${0.14 * env})`);
          cg.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.moveTo(ax - 16, -40);
          ctx.lineTo(ax + 16, -40);
          ctx.lineTo(tx + 175, H + 40);
          ctx.lineTo(tx - 175, H + 40);
          ctx.closePath();
          ctx.fill();
        }
        // Golden starburst glow behind open suitcase mouth during overdrive barrage (mf 64..152)
        if (sf >= 60 && sf <= 156) {
          const bp = Math.sin(Math.min(1, (sf - 60) / 14) * Math.PI * 0.5) * Math.min(1, (156 - sf) / 12);
          const sg = ctx.createRadialGradient(suitX, this.stage.floorY - 90, 14, suitX, this.stage.floorY - 90, 290);
          sg.addColorStop(0, `rgba(254, 240, 138, ${0.42 * bp * env})`);
          sg.addColorStop(0.5, `rgba(56, 189, 248, ${0.22 * bp * env})`);
          sg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.arc(suitX, this.stage.floorY - 90, 290, 0, Math.PI * 2);
          ctx.fill();
          // Rushing baggage / boarding-pass speed streaks
          ctx.lineCap = 'round';
          for (let l = 0; l < 14; l++) {
            const ly = 90 + ((l * 49 + sf * 5) % (this.stage.floorY - 120));
            const lx = ovX + ((((l * 181 + sf * 44 * activeSuperF.facing) % ovW) + ovW) % ovW);
            ctx.strokeStyle = l % 2 === 0 ? `rgba(253, 224, 71, ${0.34 * bp * env})` : `rgba(125, 211, 252, ${0.34 * bp * env})`;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(lx + 125 * activeSuperF.facing, ly);
            ctx.stroke();
          }
        }
        // Departure-gate amber floor rail
        const fGradP = ctx.createLinearGradient(ovX, flY, ovX + ovW, flY);
        fGradP.addColorStop(0, 'rgba(245,158,11,0)');
        fGradP.addColorStop(0.3, `rgba(125,211,252,${0.44 * env})`);
        fGradP.addColorStop(0.5, `rgba(253,224,71,${0.62 * env})`);
        fGradP.addColorStop(0.7, `rgba(190,18,60,${0.44 * env})`);
        fGradP.addColorStop(1, 'rgba(245,158,11,0)');
        ctx.fillStyle = fGradP;
        ctx.fillRect(ovX, flY - 12, ovW, 34);
        ctx.fillStyle = `rgba(254, 240, 138, ${0.58 * env})`;
        ctx.fillRect(ovX, flY - 2, ovW, 2.5);
        // Golden beer-barrel climax shockwave + strobe (mf 204..234)
        if (sf >= 204 && sf < 234) {
          const p = (sf - 204) / 30;
          const alpha = (1 - p) * env;
          if (p < 0.25) {
            ctx.fillStyle = `rgba(254, 243, 199, ${(0.25 - p) * 1.4 * env})`;
            ctx.fillRect(ovX, -100, ovW, H + 200);
          }
          ctx.strokeStyle = `rgba(251, 146, 60, ${alpha * 0.7})`;
          ctx.lineWidth = 22 * alpha;
          ctx.beginPath();
          ctx.ellipse(activeSuperF.x + activeSuperF.facing * 90, this.stage.floorY - 160, 100 + p * 460, 70 + p * 260, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        // Warm hero spotlight on smug shrug (mf >= 256)
        if (sf >= 256) {
          const hg = ctx.createRadialGradient(activeSuperF.x, activeSuperF.y - 160, 18, activeSuperF.x, activeSuperF.y - 160, 260);
          hg.addColorStop(0, `rgba(254, 240, 138, ${0.32 * env})`);
          hg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(activeSuperF.x, activeSuperF.y - 160, 260, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (sm?.superKind === 'boxBoxPitStop') {
        // === BOX, BOX! PIT STOP: F1 Night-Race Pit-Lane Spectacle ===
        const env = fadeEnv(sf, 390, 16, 26);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(2, 18, 22, ${0.78 * env})`);
        bgGrad.addColorStop(0.58, `rgba(6, 42, 46, ${0.60 * env})`);
        bgGrad.addColorStop(1, `rgba(0, 168, 152, ${0.36 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Overhead F1 Start / Pit-Lane Gantry with 5 sequential red lights -> LIGHTS OUT at mf=194!
        if (sf >= 150 && sf < 210) {
          const gEnv = Math.min(1, (sf - 150) / 10) * Math.min(1, (210 - sf) / 10) * env;
          const gW = 340;
          const gX = clampedCamX - gW * 0.5;
          const gY = 86;
          ctx.fillStyle = `rgba(15, 23, 42, ${0.88 * gEnv})`;
          ctx.fillRect(gX, gY, gW, 56);
          ctx.strokeStyle = `rgba(0, 210, 190, ${0.75 * gEnv})`;
          ctx.lineWidth = 3;
          ctx.strokeRect(gX, gY, gW, 56);
          const litCount = sf < 194 ? Math.min(5, Math.floor((sf - 160) / 6) + 1) : 0;
          for (let li = 0; li < 5; li++) {
            const lx = gX + 46 + li * 62;
            const ly = gY + 28;
            const isRed = li < litCount && sf >= 160 && sf < 194;
            const isGreen = sf >= 194;
            ctx.fillStyle = isGreen
              ? `rgba(16, 185, 129, ${0.95 * gEnv})`
              : isRed
                ? `rgba(239, 68, 68, ${0.95 * gEnv})`
                : `rgba(51, 65, 85, ${0.7 * gEnv})`;
            ctx.beginPath();
            ctx.arc(lx, ly, 15, 0, Math.PI * 2);
            ctx.fill();
            if (isRed || isGreen) {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              const lg = ctx.createRadialGradient(lx, ly, 2, lx, ly, 36);
              lg.addColorStop(0, isGreen ? `rgba(110, 231, 183, ${0.65 * gEnv})` : `rgba(252, 165, 165, ${0.65 * gEnv})`);
              lg.addColorStop(1, 'rgba(0,0,0,0)');
              ctx.fillStyle = lg;
              ctx.beginPath();
              ctx.arc(lx, ly, 36, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        }

        // Additive Petronas-teal floodlight beams & aero speed streaks during passes 1-3!
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let b = 0; b < 3; b++) {
          const ax = clampedCamX - W * 0.36 + b * (W * 0.36);
          const tx = activeSuperF.x + Math.sin(sf * 0.14 + b * 2) * 140;
          const cg = ctx.createLinearGradient(ax, -20, tx, H + 20);
          cg.addColorStop(0, `rgba(0, 210, 190, ${0.28 * env})`);
          cg.addColorStop(0.55, `rgba(226, 232, 240, ${0.12 * env})`);
          cg.addColorStop(1, 'rgba(0, 210, 190, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.moveTo(ax - 16, -40);
          ctx.lineTo(ax + 16, -40);
          ctx.lineTo(tx + 170, H + 40);
          ctx.lineTo(tx - 170, H + 40);
          ctx.closePath();
          ctx.fill();
        }
        // Directional aerodynamic speed streaks synced to alternating F1 passes!
        if (sf >= 194 && sf < 328) {
          const passDir = activeSuperF.facing || 1;
          ctx.lineCap = 'round';
          for (let l = 0; l < 18; l++) {
            const ly = 70 + ((l * 36 + sf * 4) % (this.stage.floorY - 80));
            const lx = ovX + ((((l * 167 + sf * 64 * passDir) % ovW) + ovW) % ovW);
            ctx.strokeStyle = l % 3 === 0 ? `rgba(255,255,255,${0.48 * env})` : `rgba(0,210,190,${0.46 * env})`;
            ctx.lineWidth = l % 3 === 0 ? 4 : 2.5;
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(lx + 190 * passDir, ly);
            ctx.stroke();
          }
        }
        // Checkered carbon/Petronas-teal kerb floor rail
        const segW = 48;
        for (let kx = ovX; kx < ovX + ovW; kx += segW) {
          const isTeal = (Math.floor((kx - ovX) / segW) % 2) === 0;
          ctx.fillStyle = isTeal ? `rgba(0, 210, 190, ${0.56 * env})` : `rgba(226, 232, 240, ${0.32 * env})`;
          ctx.fillRect(kx, flY, segW, 10);
        }
        // Trophy finish golden shockwave + strobe at mf=328!
        if (sf >= 328 && sf < 358) {
          const p = (sf - 328) / 30;
          const alpha = (1 - p) * env;
          if (p < 0.25) {
            ctx.fillStyle = `rgba(240, 253, 250, ${(0.25 - p) * 1.45 * env})`;
            ctx.fillRect(ovX, -100, ovW, H + 200);
          }
          ctx.strokeStyle = `rgba(253, 224, 71, ${alpha * 0.78})`;
          ctx.lineWidth = 20 * alpha;
          ctx.beginPath();
          ctx.ellipse(activeSuperF.x, this.stage.floorY - 150, 90 + p * 430, 65 + p * 230, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (sm?.superKind === 'foreBuggyBlitz') {
        // === FORE! BUGGY BLITZ: Golden-Hour Championship Fairway ===
        const env = fadeEnv(sf, 318, 16, 26);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(6, 36, 24, ${0.74 * env})`);
        bgGrad.addColorStop(0.55, `rgba(16, 68, 42, ${0.52 * env})`);
        bgGrad.addColorStop(1, `rgba(217, 169, 44, ${0.32 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // Feathered golden-hour championship floodlight cones
        const gCols = [[253, 224, 71], [52, 211, 153], [254, 240, 138]];
        for (let b = 0; b < 3; b++) {
          const ax = clampedCamX - W * 0.36 + b * (W * 0.36);
          const tx = activeSuperF.x + activeSuperF.facing * 90 + Math.sin(sf * 0.11 + b * 2) * 150;
          const [rr, gg, bb] = gCols[b];
          const cg = ctx.createLinearGradient(ax, -20, tx, H + 20);
          cg.addColorStop(0, `rgba(${rr},${gg},${bb},${0.28 * env})`);
          cg.addColorStop(0.55, `rgba(${rr},${gg},${bb},${0.13 * env})`);
          cg.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.moveTo(ax - 18, -40);
          ctx.lineTo(ax + 18, -40);
          ctx.lineTo(tx + 175, H + 40);
          ctx.lineTo(tx - 175, H + 40);
          ctx.closePath();
          ctx.fill();
        }
        // Subtle red rangefinder lock vignette + reticle glow during laser phase (mf 10..30)
        if (sf >= 10 && sf <= 30) {
          const lp = Math.sin(Math.min(1, (sf - 10) / 8) * Math.PI * 0.5) * Math.min(1, (30 - sf) / 8);
          const vig = ctx.createRadialGradient(clampedCamX, H * 0.5, 220, clampedCamX, H * 0.5, 760);
          vig.addColorStop(0, 'rgba(239, 68, 68, 0)');
          vig.addColorStop(1, `rgba(239, 68, 68, ${0.32 * lp * env})`);
          ctx.fillStyle = vig;
          ctx.fillRect(ovX, -100, ovW, H + 200);
          if (oppF) {
            ctx.strokeStyle = `rgba(239, 68, 68, ${0.72 * lp * env})`;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(oppF.x, oppF.y - 170, 62, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        // Green/white speed streaks during ricochet barrage & buggy blitz
        if ((sf >= 112 && sf <= 186) || (sf >= 196 && sf <= 268)) {
          const sDir = activeSuperF.facing || 1;
          ctx.lineCap = 'round';
          for (let l = 0; l < 15; l++) {
            const ly = 75 + ((l * 43 + sf * 5) % (this.stage.floorY - 95));
            const lx = ovX + ((((l * 179 + sf * 50 * sDir) % ovW) + ovW) % ovW);
            ctx.strokeStyle = l % 3 === 0 ? `rgba(253, 224, 71, ${0.34 * env})` : `rgba(52, 211, 153, ${0.38 * env})`;
            ctx.lineWidth = l % 3 === 0 ? 3.5 : 2.5;
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(lx + 155 * sDir, ly);
            ctx.stroke();
          }
        }
        // Fairway-turf emerald & gold glow rail
        const fGradS = ctx.createLinearGradient(ovX, flY, ovX + ovW, flY);
        fGradS.addColorStop(0, 'rgba(16,185,129,0)');
        fGradS.addColorStop(0.5, `rgba(52,211,153,${0.60 * env})`);
        fGradS.addColorStop(1, 'rgba(16,185,129,0)');
        ctx.fillStyle = fGradS;
        ctx.fillRect(ovX, flY - 12, ovW, 34);
        ctx.fillStyle = `rgba(253, 224, 71, ${0.56 * env})`;
        ctx.fillRect(ovX, flY - 2, ovW, 2.5);
        // EAGLE! golden confetti flash on finale (mf 292..314)
        if (sf >= 292 && sf < 314) {
          const p = (sf - 292) / 22;
          if (p < 0.3) {
            ctx.fillStyle = `rgba(254, 249, 195, ${(0.3 - p) * 1.1 * env})`;
            ctx.fillRect(ovX, -100, ovW, H + 200);
          }
          ctx.strokeStyle = `rgba(253, 224, 71, ${(1 - p) * 0.72 * env})`;
          ctx.lineWidth = 18 * (1 - p);
          ctx.beginPath();
          ctx.ellipse(activeSuperF.x, this.stage.floorY - 150, 80 + p * 380, 58 + p * 210, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (sm?.superKind === 'batterBlitzComet') {
        // === BATTER BLITZ COMET: Dynamic Stage-Wide Cake-Batter Hurricane Atmosphere (420F)! ===
        let stormAmp = 1.0;
        if (sf < 48) stormAmp = 0.25 + 0.75 * Math.min(1, sf / 48);
        else if (sf >= 250 && sf < 272) stormAmp = 0.85 - 0.15 * ((sf - 250) / 22);
        else if (sf >= 272 && sf < 338) stormAmp = 1.0;
        else if (sf >= 338) stormAmp = Math.max(0, 1 - (sf - 338) / 76);

        const tX = activeSuperF.tornadoX ?? (activeSuperF.x + activeSuperF.facing * 160);
        const tDir = activeSuperF.tornadoDir || activeSuperF.facing;
        const inTornado = sf >= 44 && sf < 264;
        const inComet = sf >= 270 && sf < 330;

        // 1. Dramatic swirling berry-violet-magenta storm wash across the entire stage background
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(42, 8, 48, ${0.76 * stormAmp})`);
        bgGrad.addColorStop(0.52, `rgba(112, 22, 74, ${0.56 * stormAmp})`);
        bgGrad.addColorStop(0.86, `rgba(190, 48, 118, ${0.42 * stormAmp})`);
        bgGrad.addColorStop(1, `rgba(244, 114, 182, ${0.28 * stormAmp})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // 2. Rolling animated pink-plum storm cloud ceiling banks lit from beneath by the vortex!
        ctx.save();
        for (let c = 0; c < 9; c++) {
          const drift = ((c * 240 - sf * (inTornado ? 7.5 : 3.0) * tDir) % (ovW + 380) + (ovW + 380)) % (ovW + 380) - 190;
          const cx = ovX + drift;
          const cy = 22 + Math.sin(sf * 0.08 + c * 1.4) * 18 + (c % 2) * 28;
          const rx = 185 + (c % 3) * 58;
          const ry = 76 + (c % 2) * 26;
          const cg = ctx.createRadialGradient(cx, cy + 16, 12, cx, cy, rx);
          cg.addColorStop(0, `rgba(244, 114, 182, ${(inTornado ? 0.34 : 0.20) * stormAmp})`);
          cg.addColorStop(0.55, `rgba(88, 28, 76, ${0.48 * stormAmp})`);
          cg.addColorStop(1, 'rgba(32, 8, 38, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // 3. Additive volumetric hurricane spotlight cones, ambient vortex glow, wind ribbons & sparkles!
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';

        if (inTornado) {
          const haloPulse = 0.88 + 0.12 * Math.sin(sf * 0.34);
          const vGlow = ctx.createRadialGradient(tX, this.stage.floorY - 260, 28, tX, this.stage.floorY - 260, 490 * haloPulse);
          vGlow.addColorStop(0, `rgba(255, 224, 244, ${0.42 * stormAmp})`);
          vGlow.addColorStop(0.32, `rgba(244, 114, 182, ${0.34 * stormAmp})`);
          vGlow.addColorStop(0.68, `rgba(192, 132, 252, ${0.18 * stormAmp})`);
          vGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
          ctx.fillStyle = vGlow;
          ctx.beginPath();
          ctx.arc(tX, this.stage.floorY - 260, 490 * haloPulse, 0, Math.PI * 2);
          ctx.fill();

          const beamRGB = [[244, 114, 182], [253, 224, 71], [192, 132, 252]];
          for (let b = 0; b < 3; b++) {
            const anchorX = clampedCamX - W * 0.36 + b * (W * 0.36) + Math.sin(sf * 0.14 + b * 2.1) * 55;
            const [rr, gg, bb] = beamRGB[b];
            const cone = ctx.createLinearGradient(anchorX, -40, tX, this.stage.floorY + 20);
            cone.addColorStop(0, `rgba(255, 255, 255, ${0.26 * stormAmp})`);
            cone.addColorStop(0.3, `rgba(${rr}, ${gg}, ${bb}, ${0.22 * stormAmp})`);
            cone.addColorStop(1, `rgba(${rr}, ${gg}, ${bb}, 0)`);
            ctx.fillStyle = cone;
            ctx.beginPath();
            ctx.moveTo(anchorX - 18, -40);
            ctx.lineTo(anchorX + 18, -40);
            ctx.lineTo(tX + 195 + b * 24, this.stage.floorY + 40);
            ctx.lineTo(tX - 195 - b * 24, this.stage.floorY + 40);
            ctx.closePath();
            ctx.fill();
          }

          if (Math.sin(sf * 0.85) > 0.94 || (sf >= 60 && sf <= 240 && (sf - 60) % 18 < 2)) {
            ctx.fillStyle = `rgba(254, 215, 236, ${0.18 * stormAmp})`;
            ctx.fillRect(ovX, -100, ovW, H + 200);
          }

          ctx.lineCap = 'round';
          for (let w = 0; w < 16; w++) {
            const ly = 75 + ((w * 43 + sf * 5) % (this.stage.floorY - 95));
            const speedX = (34 + (w % 4) * 14) * tDir;
            const lx = ovX + ((((w * 179 + sf * speedX) % ovW) + ovW) % ovW);
            const len = 140 + (w % 4) * 65;
            const curve = Math.sin(sf * 0.25 + w) * 26;
            ctx.strokeStyle = w % 3 === 0
              ? `rgba(255, 255, 255, ${0.38 * stormAmp})`
              : w % 3 === 1
                ? `rgba(249, 168, 212, ${0.46 * stormAmp})`
                : `rgba(253, 224, 71, ${0.30 * stormAmp})`;
            ctx.lineWidth = w % 3 === 0 ? 4.5 : 3.0;
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.quadraticCurveTo(lx + len * 0.5 * tDir, ly + curve, lx + len * tDir, ly - curve * 0.4);
            ctx.stroke();
          }
        }

        const amGlow = ctx.createRadialGradient(activeSuperF.x, activeSuperF.y - 155, 16, activeSuperF.x, activeSuperF.y - 155, 240);
        amGlow.addColorStop(0, `rgba(253, 224, 71, ${0.24 * stormAmp})`);
        amGlow.addColorStop(0.55, `rgba(244, 114, 182, ${0.14 * stormAmp})`);
        amGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = amGlow;
        ctx.beginPath();
        ctx.arc(activeSuperF.x, activeSuperF.y - 155, 240, 0, Math.PI * 2);
        ctx.fill();

        const spCols = ['#fde047', '#f9a8d4', '#ffffff', '#7dd3fc', '#fb7185'];
        for (let s = 0; s < 36; s++) {
          const sx = ovX + ((((s * 149 + sf * (inTornado ? 22 : 9) * tDir) % ovW) + ovW) % ovW);
          const sy = 50 + ((s * 83 + Math.sin(sf * 0.18 + s) * 32) % (this.stage.floorY - 70));
          const tw = 0.35 + 0.65 * Math.abs(Math.sin(sf * 0.25 + s * 1.7));
          ctx.fillStyle = spCols[s % spCols.length];
          ctx.globalAlpha = tw * 0.72 * stormAmp;
          ctx.beginPath();
          ctx.arc(sx, sy, 2.4 + (s % 3) * 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        const floorGrad = ctx.createLinearGradient(ovX, flY, ovX + ovW, flY);
        floorGrad.addColorStop(0, 'rgba(244, 114, 182, 0)');
        floorGrad.addColorStop(0.28, `rgba(244, 114, 182, ${0.46 * stormAmp})`);
        floorGrad.addColorStop(0.5, `rgba(253, 224, 71, ${0.58 * stormAmp})`);
        floorGrad.addColorStop(0.72, `rgba(244, 114, 182, ${0.46 * stormAmp})`);
        floorGrad.addColorStop(1, 'rgba(244, 114, 182, 0)');
        ctx.fillStyle = floorGrad;
        ctx.fillRect(ovX, flY - 12, ovW, 34);

        if (inComet) {
          const ctxX = activeSuperF.cakeTargetX ?? (activeSuperF.x + activeSuperF.facing * 360);
          if (sf < 302) {
            const wp = (sf - 270) / 32;
            const halfW = 240 * (1 - 0.14 * wp);
            const hFade = ctx.createLinearGradient(ctxX - halfW, 0, ctxX + halfW, 0);
            hFade.addColorStop(0, 'rgba(244, 114, 182, 0)');
            hFade.addColorStop(0.28, `rgba(244, 114, 182, ${0.26 * wp})`);
            hFade.addColorStop(0.5, `rgba(253, 224, 71, ${0.42 * wp})`);
            hFade.addColorStop(0.72, `rgba(244, 114, 182, ${0.26 * wp})`);
            hFade.addColorStop(1, 'rgba(244, 114, 182, 0)');
            ctx.fillStyle = hFade;
            ctx.fillRect(ctxX - halfW, -40, halfW * 2, this.stage.floorY + 50);
            const tRing = ctx.createRadialGradient(ctxX, this.stage.floorY - 12, 12, ctxX, this.stage.floorY - 12, halfW * 0.9);
            tRing.addColorStop(0, `rgba(255, 255, 255, ${0.48 * wp})`);
            tRing.addColorStop(0.45, `rgba(253, 224, 71, ${0.32 * wp})`);
            tRing.addColorStop(1, 'rgba(244, 114, 182, 0)');
            ctx.fillStyle = tRing;
            ctx.beginPath();
            ctx.ellipse(ctxX, this.stage.floorY - 12, halfW * 0.9, 44, 0, 0, Math.PI * 2);
            ctx.fill();
          } else {
            const cp = (sf - 302) / 28;
            const alpha = Math.max(0, 1 - cp);
            if (cp < 0.36) {
              ctx.fillStyle = `rgba(255, 240, 248, ${(0.36 - cp) * 1.9})`;
              ctx.fillRect(ovX, -100, ovW, H + 200);
            }
            const rad = 110 + cp * 620;
            ctx.strokeStyle = `rgba(244, 114, 182, ${alpha * 0.65})`;
            ctx.lineWidth = 38 * alpha;
            ctx.beginPath();
            ctx.ellipse(ctxX, this.stage.floorY - 90, rad, rad * 0.48, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = `rgba(253, 224, 71, ${alpha * 0.9})`;
            ctx.lineWidth = 14 * alpha;
            ctx.beginPath();
            ctx.ellipse(ctxX, this.stage.floorY - 90, rad * 0.92, rad * 0.44, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
            ctx.lineWidth = 5 * alpha;
            ctx.beginPath();
            ctx.ellipse(ctxX, this.stage.floorY - 90, rad * 0.85, rad * 0.40, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.restore();
      } else if (sm?.superKind === 'hotWheelsStampede' || this.hwVehicles.length > 0) {
        // === HOT WHEELS STAMPEDE: Glowing Orange Stunt-Track Gantry (smooth fade-in/out!) ===
        const env = sm?.superKind === 'hotWheelsStampede'
          ? fadeEnv(sf, totalF, 14, 24)
          : Math.min(1, this.hwVehicles.length * 0.85);
        const bgGrad = ctx.createLinearGradient(0, -40, 0, H + 40);
        bgGrad.addColorStop(0, `rgba(28, 10, 6, ${0.62 * env})`);
        bgGrad.addColorStop(0.65, `rgba(58, 18, 8, ${0.46 * env})`);
        bgGrad.addColorStop(1, `rgba(234, 88, 12, ${0.34 * env})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(ovX, -100, ovW, H + 200);

        // Overhead orange/amber stunt-start gantry glow & flickering launch lights
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let b = 0; b < 3; b++) {
          const ax = clampedCamX - W * 0.32 + b * (W * 0.32);
          const lg = ctx.createRadialGradient(ax, 36, 6, ax, 36, 120);
          const flick = 0.72 + 0.28 * Math.sin(this.frameCount * 0.45 + b * 2.2);
          lg.addColorStop(0, `rgba(254, 240, 138, ${0.52 * flick * env})`);
          lg.addColorStop(0.45, `rgba(249, 115, 22, ${0.28 * flick * env})`);
          lg.addColorStop(1, 'rgba(249, 115, 22, 0)');
          ctx.fillStyle = lg;
          ctx.beginPath();
          ctx.arc(ax, 36, 120, 0, Math.PI * 2);
          ctx.fill();
        }
        // Iconic glowing orange stunt-track lane + dashed racing centerlines!
        const trackY = this.stage.floorY - 12;
        const tg = ctx.createLinearGradient(0, trackY - 40, 0, trackY + 48);
        tg.addColorStop(0, 'rgba(249, 115, 22, 0)');
        tg.addColorStop(0.5, `rgba(249, 115, 22, ${0.65 * env})`);
        tg.addColorStop(1, `rgba(250, 204, 21, ${0.18 * env})`);
        ctx.fillStyle = tg;
        ctx.fillRect(ovX, trackY - 40, ovW, 88);
        ctx.fillStyle = `rgba(253, 224, 71, ${0.78 * env})`;
        ctx.fillRect(ovX, trackY - 4, ovW, 4);
        ctx.fillStyle = `rgba(234, 88, 12, ${0.86 * env})`;
        ctx.fillRect(ovX, trackY + 10, ovW, 5);
        const tDir = activeSuperF ? activeSuperF.facing : (this.hwVehicles[0]?.facing || 1);
        for (let d = 0; d < 22; d++) {
          const dx = ovX + ((((d * 98 + this.frameCount * 18 * tDir) % ovW) + ovW) % ovW);
          ctx.fillStyle = `rgba(255, 255, 255, ${0.52 * env})`;
          ctx.fillRect(dx, trackY + 2, 42, 4);
        }
        // High-speed arcade race speed-lines + fiery heat haze!
        for (let l = 0; l < 14; l++) {
          const ly = 70 + ((l * 52 + this.frameCount * 5) % (H - 130));
          const lx = ovX + ((((l * 240 + this.frameCount * 46 * tDir) % ovW) + ovW) % ovW);
          const sg = ctx.createLinearGradient(lx, ly, lx + 170 * tDir, ly);
          sg.addColorStop(0, 'rgba(249, 115, 22, 0)');
          sg.addColorStop(0.5, `rgba(254, 240, 138, ${0.34 * env})`);
          sg.addColorStop(1, 'rgba(249, 115, 22, 0)');
          ctx.strokeStyle = sg;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + 170 * tDir, ly);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    }

    // Optional stage destructibles & reaction props (purely visual, no-op when empty)
    this.drawStageProps();

    // Ground shadows
    if (this.p1 && this.p2) {
      this.drawShadow(this.p1);
      this.drawShadow(this.p2);

      // Subtle floor ring markers for P1 / P2 readability
      this.drawFloorBadge(this.p1);
      this.drawFloorBadge(this.p2);

      // Draw fighters (attacker on top — EXCEPT a snow-captured opponent is drawn ON TOP of the snowball!)
      let first = this.p1.isAttacking ? this.p2 : this.p1;
      let second = first === this.p1 ? this.p2 : this.p1;
      if (this.p1.snowCaptured && !this.p2.snowCaptured) {
        first = this.p2;
        second = this.p1;
      } else if (this.p2.snowCaptured && !this.p1.snowCaptured) {
        first = this.p1;
        second = this.p2;
      }
      for (const fx of this.superEffects) {
        if (fx.behind) this.drawSuperEffect(fx);
      }
      if (this.p1?._sharkState?.behind) this.drawDaleSharkOverlay(this.p1, true);
      if (this.p2?._sharkState?.behind) this.drawDaleSharkOverlay(this.p2, true);
      this.drawFighter(first);
      this.drawFighter(second);

      // Telekinetic Force Hold aura & wavy energy rings around floating target!
      const held = this.p1.state === 'thrown' && this.p1.throwData?.kind === 'forceHold' ? this.p1
        : this.p2.state === 'thrown' && this.p2.throwData?.kind === 'forceHold' ? this.p2 : null;
      if (held && held.throwData) {
        const td = held.throwData;
        const att = td.attacker;
        const pulse = 0.72 + 0.28 * Math.sin(this.frameCount * 0.45);
        const dirSign = td.frame <= td.liftFrames ? td.oldFacing : -td.oldFacing;
        const hx = att.x + dirSign * 92;
        const hy = att.y - 196;
        const tx = held.x;
        const ty = held.y - 145;
        ctx.save();
        // Translucent telekinetic tether beam from Mat's outstretched hand
        const grad = ctx.createLinearGradient(hx, hy, tx, ty);
        grad.addColorStop(0, `rgba(125, 211, 252, ${0.85 * pulse})`);
        grad.addColorStop(1, `rgba(56, 189, 248, ${0.32 * pulse})`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 10 * pulse;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.quadraticCurveTo((hx + tx) * 0.5, Math.min(hy, ty) - 24, tx, ty);
        ctx.stroke();
        // Crisp glowing aura rings around floating target
        ctx.strokeStyle = `rgba(186, 230, 253, ${0.85 * pulse})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.ellipse(tx, ty + 18, 62 + 8 * pulse, 18, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = `rgba(56, 189, 248, ${0.55 * pulse})`;
        ctx.beginPath();
        ctx.ellipse(tx, ty - 42, 48 + 6 * pulse, 14, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      const hooked = this.p1.state === 'thrown' && this.p1.throwData?.kind === 'fishingHook' ? this.p1
        : this.p2.state === 'thrown' && this.p2.throwData?.kind === 'fishingHook' ? this.p2 : null;
      if (hooked && hooked.throwData) {
        const atk = hooked.throwData.attacker;
        const rx = atk.x + atk.facing * 92;
        const ry = atk.y - 210;
        const hx = hooked.x;
        const hy = hooked.y - 125;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Floor hazards (Andrew LEGO Spill, Janice wine spill, Paul luggage trap)
    for (const h of this.hazards) {
      const a = Math.min(1, h.life / 30);
      ctx.save();
      ctx.globalAlpha = a;
      if (h.kind === 'lego') {
        // Subtle shadow zone showing exact danger footprint
        ctx.fillStyle = h.isEX ? 'rgba(250, 204, 21, 0.22)' : 'rgba(15, 23, 42, 0.28)';
        ctx.beginPath();
        ctx.ellipse(h.x, h.y + 5, h.w * 0.54, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        if (h.isEX) {
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        const bricks = h.bricks || [];
        for (const br of bricks) {
          ctx.save();
          ctx.translate(h.x + br.dx, h.y + br.dy - 2);
          ctx.rotate(br.rot);
          // Brick body with bold comic ink outline
          ctx.fillStyle = br.color;
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          ctx.fillRect(-br.bw / 2, -br.bh, br.bw, br.bh);
          ctx.strokeRect(-br.bw / 2, -br.bh, br.bw, br.bh);
          // Glossy top bevel highlight
          ctx.fillStyle = 'rgba(255,255,255,0.28)';
          ctx.fillRect(-br.bw / 2 + 1, -br.bh + 1, br.bw - 2, 2.5);
          // Iconic raised LEGO studs!
          const studW = 4.5;
          const studH = 3.2;
          const step = br.bw / (br.studs + 0.6);
          const startX = -((br.studs - 1) * step) / 2;
          for (let s = 0; s < br.studs; s++) {
            const sx = startX + s * step - studW / 2;
            ctx.fillStyle = br.color;
            ctx.fillRect(sx, -br.bh - studH, studW, studH);
            ctx.strokeRect(sx, -br.bh - studH, studW, studH);
          }
          ctx.restore();
        }
        // Subtle danger twinkle gliding over bricks so players spot them instantly!
        const glintX = h.x + Math.sin(h.bounceT * 0.09) * (h.w * 0.34);
        const glint = Math.max(0, Math.sin(h.bounceT * 0.22));
        if (glint > 0.55) {
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = 2;
          const gs = 5 + glint * 3;
          ctx.beginPath();
          ctx.moveTo(glintX - gs, h.y - 12);
          ctx.lineTo(glintX + gs, h.y - 12);
          ctx.moveTo(glintX, h.y - 12 - gs);
          ctx.lineTo(glintX, h.y - 12 + gs);
          ctx.stroke();
        }
      } else if (h.kind === 'oil' || h.kind === 'wine') {
        const isWine = h.kind === 'wine';
        ctx.fillStyle = isWine ? 'rgba(159, 18, 57, 0.78)' : 'rgba(15, 23, 42, 0.86)';
        ctx.beginPath();
        ctx.ellipse(h.x, h.y + 4, h.w * 0.52, 13, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isWine ? '#fda4af' : '#38bdf8';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        // Glossy sheen highlight
        ctx.fillStyle = isWine ? 'rgba(255, 228, 230, 0.45)' : 'rgba(148, 163, 184, 0.35)';
        ctx.beginPath();
        ctx.ellipse(h.x - h.w * 0.14, h.y + 1, h.w * 0.22, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (h.kind === 'pantrySlip') {
        const strip = assets.getSfxImage('ameliaSlipTrap');
        if (strip) {
          const fi = h.bounceT < 16 ? Math.min(7, Math.floor(h.bounceT / 2)) : (8 + (Math.floor(h.bounceT / 8) % 4));
          ctx.drawImage(strip, fi * 240, 0, 240, 190, h.x - 102, h.y - 122, 204, 162);
        }
      } else if (h.kind === 'luggage') {
        const hop = Math.abs(Math.sin(h.bounceT * 0.14)) * 6;
        ctx.fillStyle = '#78350f';
        ctx.strokeStyle = h.isEX ? '#fde047' : '#0f172a';
        ctx.lineWidth = 4;
        ctx.fillRect(h.x - 36, h.y - 52 - hop, 72, 50);
        ctx.strokeRect(h.x - 36, h.y - 52 - hop, 72, 50);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(h.x - 16, h.y - 62 - hop, 32, 10);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(h.x - 22, h.y - 38 - hop, 16, 12);
        ctx.fillStyle = '#f43f5e';
        ctx.fillRect(h.x + 8, h.y - 26 - hop, 14, 10);
      }
      ctx.restore();
    }

    // Active Force Reflect cyan barrier & Shutter Counter golden lens glint!
    for (const f of [this.p1, this.p2]) {
      if (!f) continue;
      const mv = f.currentMove;
      const showReflect = f.state === 'attack' &&
        ((mv?.reflectFrames && f.moveFrame >= mv.reflectFrames[0] && f.moveFrame <= mv.reflectFrames[1]) ||
         (f.isCharging && f.chargeDir === 'down' && f.def.id === 'mat'));
      if (showReflect) {
        const sx = f.x + f.facing * 92;
        ctx.save();
        ctx.strokeStyle = '#67e8f9';
        ctx.lineWidth = 7;
        ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
        ctx.beginPath();
        ctx.ellipse(sx, f.y - 165, 28, 128, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      if (f.state === 'attack' && mv?.counterFrames && f.moveFrame >= mv.counterFrames[0] && f.moveFrame <= mv.counterFrames[1]) {
        const gx = f.x;
        const gy = f.y - 175;
        const rPulse = 64 + Math.sin(this.frameCount * 0.45) * 9;
        const isCath = f.def.id === 'catherine';
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const shieldGlow = ctx.createRadialGradient(gx, gy, 10, gx, gy, rPulse + 32);
        shieldGlow.addColorStop(0, isCath ? 'rgba(0, 210, 190, 0.24)' : 'rgba(244, 114, 182, 0.28)');
        shieldGlow.addColorStop(0.55, isCath ? 'rgba(253, 224, 71, 0.16)' : 'rgba(253, 224, 71, 0.18)');
        shieldGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = shieldGlow;
        ctx.beginPath();
        ctx.arc(gx, gy, rPulse + 32, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isCath ? '#00d2be' : '#f472b6';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(gx, gy, rPulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.92)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(gx, gy, rPulse - 12, 0, Math.PI * 2);
        ctx.stroke();
        // Orbiting shimmer stars!
        for (let k = 0; k < 4; k++) {
          const ang = this.frameCount * 0.18 + (Math.PI * k) / 2;
          const sx = gx + Math.cos(ang) * rPulse;
          const sy = gy + Math.sin(ang) * rPulse;
          ctx.fillStyle = k % 2 === 0 ? '#fde047' : (isCath ? '#5eead4' : '#f9a8d4');
          ctx.beginPath();
          ctx.arc(sx, sy, 6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      // Active Gear 2! Steam Pump aura & slim countdown bar under Mat
      if (f.gear2Timer > 0) {
        const ratio = Math.max(0, Math.min(1, f.gear2Timer / (f.gear2Max || 360)));
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.72)';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.ellipse(f.x, f.y + 4, 62 + Math.sin(this.frameCount * 0.35) * 6, 13, 0, 0, Math.PI * 2);
        ctx.stroke();
        const bw = 74;
        const bx = f.x - bw / 2;
        const by = f.y + 18;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.fillRect(bx, by, bw, 6);
        ctx.fillStyle = ratio < 0.25 ? '#fde047' : '#fb7185';
        ctx.fillRect(bx + 1, by + 1, (bw - 2) * ratio, 4);
        ctx.restore();
      }
      // Mat's Young Link-style held Pokéball bomb & shrinking fuse bar!
      if (f.heldBomb) {
        const bRatio = Math.max(0, Math.min(1, f.heldBomb.fuse / (f.heldBomb.maxFuse || 300)));
        const urgent = f.heldBomb.fuse <= 72;
        const flashOn = urgent && Math.floor(f.heldBomb.fuse / 4) % 2 === 0;
        const bobY = Math.sin(this.frameCount * 0.24) * 5;
        const px = f.x + f.facing * 38;
        const py = f.y - 180 + bobY;
        const r = 17;
        ctx.save();
        ctx.fillStyle = flashOn ? 'rgba(253, 224, 71, 0.58)' : 'rgba(248, 113, 113, 0.34)';
        ctx.beginPath();
        ctx.arc(px, py, r * 1.48, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = flashOn ? '#fde047' : '#ef4444';
        ctx.beginPath();
        ctx.arc(px, py, r, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI);
        ctx.fill();
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#111827';
        ctx.fillRect(px - r, py - 2, r * 2, 4);
        ctx.fillStyle = flashOn ? '#ef4444' : '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Slim fuse bar above the held ball
        const fw = 48;
        const fx = px - fw / 2;
        const fy = py - 29;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
        ctx.fillRect(fx, fy, fw, 6);
        ctx.fillStyle = urgent ? (flashOn ? '#fde047' : '#ef4444') : '#fb923c';
        ctx.fillRect(fx + 1, fy + 1, (fw - 2) * bRatio, 4);
        ctx.restore();
      }
      // Interactive Grab HOLD! bar & human quick hint
      if (f.state === 'holding' && f.holdData) {
        const hRatio = Math.max(0, Math.min(1, f.holdData.timer / (f.holdData.maxTimer || 108)));
        const hw = 92;
        const hx = f.x - hw / 2;
        const hy = f.y - 268;
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        ctx.fillRect(hx - 2, hy - 2, hw + 4, 12);
        ctx.fillStyle = hRatio < 0.3 ? '#fb923c' : '#38bdf8';
        ctx.fillRect(hx, hy, hw * hRatio, 8);
        if (!f.isCpu) {
          ctx.font = '800 12px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
          ctx.fillRect(f.x - 94, hy - 21, 188, 17);
          ctx.fillStyle = '#e0f2fe';
          ctx.fillText('B = PUMMEL · DIR = THROW', f.x, hy - 8);
        }
        ctx.restore();
      }
      // Star Trek cyan-white horizontal scan-line shimmer over anyone held by Andrew!
      if ((f.state === 'grabbed' && f.grabbedBy?.def?.id === 'andrew') || (f.state === 'thrown' && f.throwData?.kind === 'beamMeUp')) {
        ctx.save();
        const beamH = 225;
        const beamTop = f.y - beamH;
        const grad = ctx.createLinearGradient(f.x - 56, beamTop, f.x + 56, beamTop);
        grad.addColorStop(0, 'rgba(34, 211, 238, 0)');
        grad.addColorStop(0.5, 'rgba(165, 243, 252, 0.34)');
        grad.addColorStop(1, 'rgba(34, 211, 238, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(f.x - 62, beamTop - 16, 124, beamH + 22);
        const offset = (this.frameCount * 5) % 14;
        for (let sy = beamTop - 6 + offset; sy < f.y; sy += 14) {
          const pulse = 0.5 + 0.5 * Math.sin(this.frameCount * 0.45 + sy * 0.08);
          ctx.fillStyle = `rgba(224, 242, 254, ${0.32 + pulse * 0.45})`;
          ctx.fillRect(f.x - 48, sy, 96, 2.5);
          ctx.fillStyle = `rgba(56, 189, 248, ${0.22 + pulse * 0.25})`;
          ctx.fillRect(f.x - 54, sy + 3, 108, 1.5);
        }
        ctx.restore();
      }
    }

    // Projectiles
    for (const pr of this.projectiles) {
      this.drawProjectile(pr);
    }
    this.drawSebBalls(ctx);

    // Hot Wheels Stampede Vehicles (Twin Mill, Bone Shaker, Monster Truck Firetruck!)
    for (const v of this.hwVehicles) {
      this.drawHotWheels(v);
    }

    // Dale V2: Great White Shark Head / Tail Whip / Full Haul + Ocean Splash + Fishing Line
    if (this.p1?.def?.id === 'dale') this.drawDaleSharkOverlay(this.p1, false);
    if (this.p2?.def?.id === 'dale') this.drawDaleSharkOverlay(this.p2, false);

    // Stylized Super Effects (Taylor Swift lightning bolts & crimson lightsaber laser swooshes!)
    for (const fx of this.superEffects) {
      if (!fx.behind) this.drawSuperEffect(fx);
    }

    // Hit sparks & particles
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (p.kind === 'groundRing') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, 6 * alpha);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r * 1.45, p.r * 0.28, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'plume') {
        const g = ctx.createRadialGradient(p.x - p.r * 0.15, p.y - p.r * 0.18, p.r * 0.1, p.x, p.y, p.r);
        g.addColorStop(0, `rgba(255, 248, 232, ${(alpha * 0.92).toFixed(2)})`);
        g.addColorStop(0.55, `rgba(214, 188, 150, ${(alpha * 0.72).toFixed(2)})`);
        g.addColorStop(1, 'rgba(168, 136, 98, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 1.18, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 4 * alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'lego') {
        // Tumbling colorful studded LEGO brick debris!
        ctx.translate(p.x, p.y);
        ctx.rotate(this.frameCount * 0.25 + p.r);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        ctx.fillRect(-p.r, -p.r * 0.45, p.r * 2, p.r * 0.9);
        ctx.strokeRect(-p.r, -p.r * 0.45, p.r * 2, p.r * 0.9);
        // Classic twin LEGO studs on top!
        ctx.fillRect(-p.r * 0.65, -p.r * 0.72, p.r * 0.45, p.r * 0.28);
        ctx.fillRect(p.r * 0.20, -p.r * 0.72, p.r * 0.45, p.r * 0.28);
      } else if (p.kind === 'star') {
        ctx.fillStyle = p.color;
        ctx.translate(p.x, p.y);
        ctx.rotate(this.frameCount * 0.1 + p.r);
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (Math.PI * k) / 4;
          const rad = k % 2 === 0 ? p.r * 1.45 : p.r * 0.42;
          if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'ribbon') {
        ctx.fillStyle = p.color;
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.sin(this.frameCount * 0.15 + p.x * 0.05) * 1.4);
        ctx.fillRect(-p.r * 1.4, -2.5, p.r * 2.8, 5);
      } else if (p.streak) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, p.r * alpha);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (0.6 + 0.6 * (1 - alpha)), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Floating combat callouts
    for (const c of this.callouts) {
      const a = Math.min(1, (c.life / c.maxLife) * 2.2);
      const cy = Math.max(106, c.y);
      const fillCol = (c.color === '#dc2626' || c.color === '#991b1b' || c.color === '#7f1d1d' || c.color === '#b91c1c')
        ? '#fecaca'
        : c.color;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `900 ${Math.round(30 * c.scale)}px "Russo One", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#111827';
      ctx.strokeText(c.text, c.x, cy);
      ctx.fillStyle = fillCol;
      ctx.fillText(c.text, c.x, cy);
      ctx.restore();
    }

    // PLANE 6 (1.38x foreground parallax OVER fighters): crisp autumn leaves & wispy road mist for unmistakable 2.5D depth!
    if (this.stage.parallax) {
      const tSec = this.frameCount / 60;
      const camDelta = clampedCamX - this.stageCenterX;
      ctx.save();
      const span = 1800;
      if (this.stage.beachParallax) {
        // Gentle sunlit sea breeze sparkles & bright coastal mist gliding across the foreground!
        for (let m = 0; m < 4; m++) {
          const mx = clampedCamX - span / 2 + (((m * 470 - camDelta * 0.34 - tSec * 28) % span) + span) % span;
          const my = 690 + Math.sin(tSec * 0.9 + m * 2.1) * 7;
          const mg = ctx.createRadialGradient(mx, my, 12, mx, my, 210);
          mg.addColorStop(0, 'rgba(224, 247, 250, 0.14)');
          mg.addColorStop(1, 'rgba(224, 247, 250, 0)');
          ctx.fillStyle = mg;
          ctx.fillRect(mx - 210, my - 70, 420, 140);
        }
        for (let l = 0; l < 10; l++) {
          const lx = clampedCamX - span / 2 + (((l * 190 - camDelta * 0.38 - tSec * (44 + (l % 4) * 12)) % span) + span) % span;
          const ly = (l * 79 + tSec * (18 + (l % 3) * 8)) % (H - 40) + 20;
          const tw = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(tSec * 3.4 + l * 1.9)), 2);
          ctx.fillStyle = l % 2 === 0 ? `rgba(255, 255, 255, ${0.65 * tw})` : `rgba(186, 230, 253, ${0.60 * tw})`;
          ctx.beginPath();
          ctx.arc(lx, ly, 2.2 + (l % 3) * 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (this.stage.sheringhamParallax) {
        // PLANE 5 (1.25x foreground parallax OVER fighters): A-frame festival signs, corner foliage & bunting!
        const shLayers = assets.getStageLayers(this.stage.id);
        if (shLayers?.fg?.[0]) {
          const fgP = this.stage.layers?.fgParallax ?? 1.25;
          const fgAlpha = this.stage.layers?.fgOpacity ?? 0.92;
          const fgX = camDelta * (1 - fgP);
          const sway = Math.sin(tSec * 1.45) * 3.5;
          ctx.save();
          ctx.globalAlpha = fgAlpha;
          // Sharp foreground framing (A-frames, bollards, leaves & bunting) covers ±323px pan with zero edge gap
          ctx.drawImage(shLayers.fg[0], fgX - 180 + sway, -118, this.worldWidth + 360, 958);
          ctx.restore();
        }
        // Subtle fluttering red/white/blue festival bunting petals gliding past at 1.32x!
        const petalCols = ['rgba(239,68,68,0.68)', 'rgba(255,255,255,0.72)', 'rgba(37,99,235,0.68)', 'rgba(250,204,21,0.72)'];
        for (let p = 0; p < 10; p++) {
          const px = clampedCamX - span / 2 + (((p * 184 - camDelta * 0.32 - tSec * (36 + (p % 4) * 10)) % span) + span) % span;
          const py = (p * 73 + tSec * (22 + (p % 3) * 8)) % (H - 40) + 20;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(tSec * (1.6 + (p % 3) * 0.5) + p);
          ctx.fillStyle = petalCols[p % petalCols.length];
          ctx.fillRect(-4, -2, 8, 4);
          ctx.restore();
        }
      } else if (this.stage.pitchParallax) {
        // PLANE 5 (1.22x foreground parallax OVER bottom edge): corner turf tufts, white marker post & kit bag!
        const pLayers = assets.getStageLayers(this.stage.id);
        if (pLayers?.fg?.[0]) {
          const fgP = this.stage.layers?.fgParallax ?? 1.22;
          const fgX = camDelta * (1 - fgP);
          const fgW = this.worldWidth + 320;
          const fgH = Math.round(fgW * (824 / 1920));
          ctx.drawImage(pLayers.fg[0], fgX - 160, -240, fgW, fgH);
        }
      } else {
        // Soft wispy road mist drifting faster across the very bottom curb
        for (let m = 0; m < 4; m++) {
          const mx = clampedCamX - span / 2 + (((m * 470 - camDelta * 0.38 - tSec * 36) % span) + span) % span;
          const my = 696 + Math.sin(tSec * 0.8 + m * 2.1) * 8;
          const mg = ctx.createRadialGradient(mx, my, 12, mx, my, 210);
          mg.addColorStop(0, 'rgba(196, 181, 253, 0.14)');
          mg.addColorStop(1, 'rgba(196, 181, 253, 0)');
          ctx.fillStyle = mg;
          ctx.fillRect(mx - 210, my - 70, 420, 140);
        }
        // Blowing autumn maple leaves scrolling past at 1.38x speed!
        for (let l = 0; l < 11; l++) {
          const lx = clampedCamX - span / 2 + (((l * 172 - camDelta * 0.38 - tSec * (54 + (l % 4) * 14)) % span) + span) % span;
          const ly = (l * 83 + tSec * (28 + (l % 3) * 10)) % (H - 30) + 15;
          const ang = tSec * (1.8 + (l % 3) * 0.7) + l;
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(ang);
          ctx.fillStyle = l % 3 === 0 ? 'rgba(234, 88, 12, 0.72)' : l % 3 === 1 ? 'rgba(217, 119, 6, 0.65)' : 'rgba(180, 83, 9, 0.68)';
          ctx.beginPath();
          ctx.ellipse(0, 0, 7 + (l % 3) * 2, 3.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    // Training Mode hitbox/hurtbox/pushbox visualizer!
    if (this.mode === 'training' && this.training.showHitboxes && this.p1 && this.p2) {
      this.drawDebugBoxes(this.p1);
      this.drawDebugBoxes(this.p2);
    }

    ctx.restore();

    // Optional heavy-hit / counter-heavy cut-in flash (zero-cost no-op unless cutIn asset is loaded)
    if (this.heavyCutIn) {
      this.drawHeavyCutIn();
    }

    // Screen-space Arcade Super Freeze + Diagonal Portrait Cut-In Banner!
    if (this.superFlashTimer > 0 && this.superFlashOwner) {
      this.drawSuperCutIn(this.superFlashOwner);
    }

    // Screen-space 12-frame KO animation (big & dead-center!)
    if (this.phase === 'koSlow') {
      this.drawKOAnim();
    }
  }

  drawKOAnim() {
    const img = assets.koAnim;
    if (!img) return;
    const ctx = this.ctx;
    const W = GAME_CONFIG.width;
    const H = GAME_CONFIG.height;
    const age = this.koAge || 0;

    // 4x3 sprite sheet cadence synced to 108-frame koSlow sequence:
    // 0-2: fast K & O slide-in | 3: starburst slam hang | 4: ring shockwave | 5-7: crisp hold | 8-11: CRT scanline dissolve
    let idx = 0;
    if (age < 3) idx = 0;
    else if (age < 6) idx = 1;
    else if (age < 9) idx = 2;
    else if (age < 19) idx = 3;
    else if (age < 29) idx = 4;
    else if (age < 44) idx = 5;
    else if (age < 59) idx = 6;
    else if (age < 74) idx = 7;
    else if (age < 82) idx = 8;
    else if (age < 90) idx = 9;
    else if (age < 98) idx = 10;
    else if (age < 107) idx = 11;
    else return;

    const cols = 4;
    const rows = 3;
    const cw = img.width / cols;
    const ch = img.height / rows;
    const sx = (idx % cols) * cw;
    const sy = Math.floor(idx / cols) * ch;

    // Big & dead-center: starburst in frame 3 kisses top/bottom of 720p cleanly, K/O glyphs span ~56% of screen width
    let scale = 1.0;
    if (idx === 3) {
      const p = (age - 9) / 10;
      scale = 1.07 - p * 0.07;
    } else if (idx >= 4 && idx <= 7) {
      scale = 1.0 + Math.sin(age * 0.22) * 0.015;
    }
    const dw = 900 * scale;
    const dh = (dw * ch) / cw;

    ctx.save();
    // Subtle cyan back-halo pulse on the slam frame for extra punch
    if (idx === 3) {
      const ha = Math.max(0, 1 - (age - 9) / 10) * 0.42;
      const g = ctx.createRadialGradient(W * 0.5, H * 0.5, 40, W * 0.5, H * 0.5, 520);
      g.addColorStop(0.0, `rgba(180, 255, 255, ${ha})`);
      g.addColorStop(0.45, `rgba(0, 230, 255, ${ha * 0.55})`);
      g.addColorStop(1.0, 'rgba(0, 200, 255, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    // Crisp micro-shake during the starburst slam
    const shX = idx === 3 ? (Math.sin(age * 2.9) * 5) : 0;
    const shY = idx === 3 ? (Math.cos(age * 3.7) * 4) : 0;
    ctx.drawImage(img, sx, sy, cw, ch, W * 0.5 - dw * 0.5 + shX, H * 0.5 - dh * 0.5 + shY, dw, dh);
    ctx.restore();
  }

  drawSuperCutIn(f) {
    const ctx = this.ctx;
    const W = GAME_CONFIG.width;
    const H = GAME_CONFIG.height;
    const t = 1 - this.superFlashTimer / 26; // 0 -> 1
    const isP1 = f.slot === 1;
    const side = isP1 ? 1 : -1;

    // Crisp fast slide-in, dramatic hold, whip out!
    const slide = t < 0.18
      ? 1 - Math.pow(1 - t / 0.18, 3)
      : t > 0.84
        ? 1 - (t - 0.84) / 0.16
        : 1;
    const bandTop = 225;
    const bandH = 210;
    const slant = 42 * side;

    ctx.save();
    // Brief white camera-flash entry/exit pulse
    if (t < 0.10 || t > 0.90) {
      const fa = t < 0.10 ? (1 - t / 0.10) * 0.48 : ((t - 0.90) / 0.10) * 0.28;
      ctx.fillStyle = `rgba(255, 255, 255, ${fa})`;
      ctx.fillRect(0, 0, W, H);
    }

    // Diagonal clipped banner ribbon across the entire viewport
    const offsetX = (1 - slide) * (-side * 520);
    ctx.translate(offsetX, 0);
    ctx.beginPath();
    ctx.moveTo(-60, bandTop);
    ctx.lineTo(W + 60, bandTop - slant * 0.5);
    ctx.lineTo(W + 60, bandTop + bandH - slant * 0.5);
    ctx.lineTo(-60, bandTop + bandH);
    ctx.closePath();

    const bg = ctx.createLinearGradient(isP1 ? 0 : W, bandTop, isP1 ? W : 0, bandTop + bandH);
    bg.addColorStop(0, f.def.color);
    bg.addColorStop(0.55, '#0f172a');
    bg.addColorStop(1, 'rgba(15, 23, 42, 0.92)');
    ctx.fillStyle = bg;
    ctx.fill();

    // Clip speed lines & fighter portrait cleanly inside the angled ribbon
    ctx.save();
    ctx.clip();
    const bannerImg = assets.getSfxImage('superFlashBanner');
    if (bannerImg && bannerImg.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = 0.42;
      ctx.drawImage(bannerImg, -60, bandTop - 30, W + 120, bandH + 60);
      ctx.restore();
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 16; i++) {
      const ly = bandTop - 25 + ((i * 19 + this.frameCount * 5) % (bandH + 50));
      const lx = ((i * 130 + t * 1800 * side) % (W + 360) + (W + 360)) % (W + 360) - 180;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + side * (160 + (i % 4) * 55), ly);
      ctx.stroke();
    }

    const fAssets = assets.getFighterAssets(f.def.id);
    const pImg = assets.getFighterCutIn(f.def.id) || fAssets?.portrait;
    if (pImg && pImg.complete && pImg.naturalWidth > 0) {
      const pSize = 290;
      const px = isP1 ? 235 : W - 235;
      const py = bandTop + bandH * 0.5 + 18;
      ctx.save();
      ctx.translate(px, py);
      if (!isP1) ctx.scale(-1, 1);
      ctx.shadowColor = '#fde047';
      ctx.shadowBlur = 26;
      ctx.drawImage(pImg, -pSize * 0.5, -pSize * 0.54, pSize, pSize);
      ctx.restore();
    }
    ctx.restore();

    // Bold golden/white border rails along top & bottom of the ribbon
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(-60, bandTop);
    ctx.lineTo(W + 60, bandTop - slant * 0.5);
    ctx.moveTo(-60, bandTop + bandH);
    ctx.lineTo(W + 60, bandTop + bandH - slant * 0.5);
    ctx.stroke();

    // Fighter name + SUPER move title on opposite side of portrait
    const tx = isP1 ? W * 0.60 : W * 0.40;
    const ty = bandTop + bandH * 0.48;
    ctx.textAlign = 'center';
    ctx.font = '900 22px "Press Start 2P", "Russo One", sans-serif';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#0f172a';
    const kicker = `${f.def.name} • SUPER!`;
    ctx.strokeText(kicker, tx, ty - 34);
    ctx.fillStyle = '#fde047';
    ctx.fillText(kicker, tx, ty - 34);

    const moveTitle = (f.currentMove?.name || 'SUPER MOVE').toUpperCase();
    ctx.font = '900 54px "Russo One", sans-serif';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#0f172a';
    ctx.strokeText(moveTitle, tx, ty + 28);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(moveTitle, tx, ty + 28);
    ctx.restore();
  }

  drawShadow(f) {
    if (f.snowCaptured || f.hideOffscreen) return;
    const ctx = this.ctx;
    const h = Math.max(0, this.stage.floorY - f.y);
    const scale = Math.max(0.42, 1 - h / 520);
    ctx.save();
    ctx.fillStyle = this.stage.shadowColor || 'rgba(0,0,0,0.38)';
    ctx.beginPath();
    ctx.ellipse(f.x, this.stage.floorY + 2, 74 * scale, 16 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawFloorBadge(f) {
    if (this.mode === 'demo' || f.snowCaptured || f.hideOffscreen) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = f.slot === 1 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(251, 146, 60, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(f.x, this.stage.floorY + 2, 58, 11, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Subtle pulsing ground-kick (OTG) indicator ring while a knocked-down fighter can still be hit once!
    if (f.state === 'knockdown' && !f.otgHitUsed && f.hp > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(this.frameCount * 0.28);
      const rx = 74 + pulse * 14;
      const ry = 14 + pulse * 4;
      ctx.strokeStyle = `rgba(56, 189, 248, ${(0.42 + pulse * 0.45).toFixed(3)})`;
      ctx.lineWidth = 3.5;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.ellipse(f.x, this.stage.floorY + 2, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  getTintedFrame(fighterId, anim, fi, img, sx, sy, cw, ch, tintHex, alpha = 1.0, mode = 'silhouette') {
    if (!this._tintCache) this._tintCache = new Map();
    const key = `${fighterId}|${anim}|${fi}|${tintHex}|${mode}|${alpha}`;
    const cached = this._tintCache.get(key);
    if (cached) return cached;
    if (this._tintCache.size > 120) {
      const firstKey = this._tintCache.keys().next().value;
      this._tintCache.delete(firstKey);
    }
    const oc = document.createElement('canvas');
    oc.width = cw;
    oc.height = ch;
    const octx = oc.getContext('2d');
    octx.imageSmoothingEnabled = false;
    octx.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
    octx.globalCompositeOperation = mode === 'mirror' ? 'source-atop' : 'source-in';
    const [r, g, b] = hexToRgb(tintHex);
    octx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
    octx.fillRect(0, 0, cw, ch);
    this._tintCache.set(key, oc);
    return oc;
  }

  drawFighter(f) {
    if (f.hideOffscreen || f.hiddenForBakedThrow) return;
    const ctx = this.ctx;
    const fAssets = assets.getFighterAssets(f.def.id);
    if (!fAssets) return;
    const animMeta = fAssets?.manifest?.animations?.[f.anim];
    const inCockpit = !!(f.inCockpit && f.def.id === 'catherine' && f.state === 'attack' && f.currentMove?.superKind === 'boxBoxPitStop');
    const cBlend = inCockpit ? (f.cockpitBlend ?? 1) : 0;
    const pitExitEase = f.pitExitFrames > 0 ? (0.84 + 0.16 * (1 - f.pitExitFrames / 8)) : 1;
    const scale = GAME_CONFIG.drawScale * (animMeta?.drawScale || 1) * (inCockpit ? (1 - 0.28 * cBlend) : 1) * pitExitEase;

    // Draw cached tinted ghost after-image echoes behind fighter (zero per-frame CSS filter cost!)
    if (f.afterImages && f.afterImages.length > 0) {
      for (const ai of f.afterImages) {
        const aImg = fAssets.images[ai.anim] || fAssets.images.idle;
        const aMeta = fAssets.manifest.animations[ai.anim] || fAssets.manifest.animations.idle;
        const acw = aMeta.cellWidth || fAssets.manifest.cellWidth;
        const ach = aMeta.cellHeight || fAssets.manifest.cellHeight;
        const aax = aMeta.anchorX ?? fAssets.manifest.anchorX;
        const aby = aMeta.baselineY ?? fAssets.manifest.baselineY;
        const aCols = aMeta.cols || aMeta.frames || 1;
        const afi = Math.min(aMeta.frames - 1, Math.max(0, ai.animFrame));
        const aScale = GAME_CONFIG.drawScale * (aMeta?.drawScale || 1);
        const sx = (afi % aCols) * acw;
        const sy = Math.floor(afi / aCols) * ach;
        const pct = ai.life / ai.maxLife;
        const c = ai.color || '#ef4444';
        const tinted = this.getTintedFrame(f.def.id, ai.anim, afi, aImg, sx, sy, acw, ach, c, 0.92, 'silhouette');
        ctx.save();
        ctx.translate(ai.x, ai.y);
        ctx.scale(ai.facing * aScale, aScale);
        ctx.globalAlpha = pct * 0.44;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tinted, -aax, -aby, acw, ach);
        ctx.restore();
      }
    }

    const img = fAssets.images[f.anim] || fAssets.images.idle;
    const meta = fAssets.manifest.animations[f.anim] || fAssets.manifest.animations.idle;
    const cw = meta.cellWidth || fAssets.manifest.cellWidth;
    const ch = meta.cellHeight || fAssets.manifest.cellHeight;
    const ax = meta.anchorX ?? fAssets.manifest.anchorX;
    const by = meta.baselineY ?? fAssets.manifest.baselineY;
    const cols = meta.cols || meta.frames || 1;
    const fi = Math.min(meta.frames - 1, Math.max(0, f.animFrame));
    const sx = (fi % cols) * cw;
    const sy = Math.floor(fi / cols) * ch;

    ctx.save();
    if (inCockpit && cBlend >= 0.45) {
      // Clip hips & legs neatly inside the Mercedes F1 sidepod cockpit rim once seated!
      // Wide horizontal span so high-speed trailing motion-blur ghosts behind Catherine stay unclipped!
      const clipBottom = this.stage.floorY - 126;
      ctx.beginPath();
      ctx.rect(f.x - 320, -400, 640, clipBottom + 400);
      ctx.clip();
    }
    // High-energy vibration while holding Charged Heavy Punch/Kick or F1 burnout/launch!
    const inF1Zoom = inCockpit && f.moveFrame >= 194 && f.moveFrame < 328;
    const chargeShake = (f.isCharging && f.chargeLevel > 0.25)
      ? (f.chargeLevel >= 0.85 ? 4.2 : f.chargeLevel * 2.4)
      : (inCockpit && f.moveFrame >= 164 && f.moveFrame < 196 ? 2.6 : (inF1Zoom ? 1.8 : 0));
    const jx = chargeShake ? (Math.random() - 0.5) * chargeShake * 2 : 0;
    const jy = chargeShake ? (Math.random() - 0.5) * chargeShake * 1.4 : 0;
    const seatOffY = inCockpit ? (-14 * cBlend) : 0;
    ctx.translate(f.x + jx, f.y + seatOffY + jy);

    // Trailing horizontal motion ghosts + wind streaks on Catherine's sprite during 200 mph F1 passes (filter-free!)
    if (inF1Zoom) {
      const ghosts = [
        { dx: -f.facing * 92, a: 0.16 },
        { dx: -f.facing * 58, a: 0.28 },
        { dx: -f.facing * 28, a: 0.44 },
      ];
      for (const g of ghosts) {
        ctx.save();
        ctx.translate(g.dx, 0);
        ctx.scale(f.facing * scale, scale);
        ctx.globalAlpha = g.a;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, sx, sy, cw, ch, -ax, -by, cw, ch);
        ctx.restore();
      }
      // Crisp horizontal wind-slip ribbons whipping straight behind her helmet & hair!
      ctx.save();
      ctx.lineCap = 'round';
      for (let w = 0; w < 6; w++) {
        const wy = -238 + w * 21 + Math.sin(this.frameCount * 0.7 + w * 2.1) * 3;
        const wx0 = -f.facing * (8 + (w % 2) * 14);
        const wx1 = -f.facing * (95 + ((this.frameCount * 13 + w * 37) % 90));
        ctx.strokeStyle = w % 2 === 0 ? 'rgba(255, 255, 255, 0.72)' : 'rgba(0, 210, 190, 0.68)';
        ctx.lineWidth = w % 2 === 0 ? 2.6 : 3.2;
        ctx.beginPath();
        ctx.moveTo(wx0, wy);
        ctx.lineTo(wx1, wy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Last-stand comeback aura (below 25% HP): subtle warm pulse behind fighter (filter-free!)
    if (f.hp > 0 && f.hp <= f.def.maxHp * 0.25 && !(f.spiralTimer > 0 && !f.grounded)) {
      const lp = 0.5 + 0.5 * Math.sin(this.frameCount * 0.22);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(0, -148);
      ctx.scale(0.86, 1.32);
      const lr = 88 + lp * 22;
      const lg = ctx.createRadialGradient(0, 0, 14, 0, 0, lr);
      lg.addColorStop(0, `rgba(251, 146, 60, ${(0.18 + lp * 0.14).toFixed(3)})`);
      lg.addColorStop(0.55, `rgba(239, 68, 68, ${(0.10 + lp * 0.08).toFixed(3)})`);
      lg.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(0, 0, lr, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Growing organic body-shaped glowing aura behind the charging fighter (balanced so faces stay crisp!)
    const showChargeAura = f.isCharging && f.state === 'attack' && CHARGEABLE_KEYS.has(f.currentMoveKey) && f.chargeLevel > 0.06;
    if (showChargeAura) {
      const isMax = f.chargeLevel >= 0.85;
      const lvl = f.chargeLevel;
      const pulse = 1 + Math.sin(this.frameCount * 0.55) * 0.06;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.save();
      ctx.translate(0, -152);
      ctx.scale(0.82, 1.38);
      const outerR = (74 + lvl * 58) * pulse;
      const outerAura = ctx.createRadialGradient(0, 0, 12, 0, 0, outerR);
      outerAura.addColorStop(0, isMax ? 'rgba(255, 245, 230, 0.28)' : 'rgba(254, 240, 138, 0.22)');
      outerAura.addColorStop(0.45, isMax ? 'rgba(249, 115, 22, 0.22)' : 'rgba(250, 204, 21, 0.16)');
      outerAura.addColorStop(0.78, isMax ? 'rgba(234, 88, 12, 0.11)' : 'rgba(250, 204, 21, 0.08)');
      outerAura.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = outerAura;
      ctx.beginPath();
      ctx.arc(0, 0, outerR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.scale(1.35, 0.34);
      const gR = (56 + lvl * 42) * pulse;
      const floorGlow = ctx.createRadialGradient(0, 0, 4, 0, 0, gR);
      floorGlow.addColorStop(0, isMax ? 'rgba(255, 247, 237, 0.34)' : 'rgba(254, 249, 195, 0.26)');
      floorGlow.addColorStop(0.6, isMax ? 'rgba(249, 115, 22, 0.20)' : 'rgba(250, 204, 21, 0.14)');
      floorGlow.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = floorGlow;
      ctx.beginPath();
      ctx.arc(0, 0, gR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }

    // Spiral launch rendering (horizontal bullet OR vertical sky-rocket straight up & spiraling down!)
    const isHorizontalSpiral = f.spiralTimer > 0 && !f.grounded;
    const usingBespokeSpiral = isHorizontalSpiral && f.anim === 'flyingSpiral' && !!fAssets.images.flyingSpiral;
    if (isHorizontalSpiral) {
      const isVert = f.spiralMode === 'vertical';
      const dir = f.vx !== 0 ? (f.vx > 0 ? 1 : -1) : (f.facing || 1);
      const tilt = isVert
        ? Math.atan2(f.vy, 140)
        : Math.max(-0.20, Math.min(0.20, f.vy / 2100)) * dir;
      // Only draw the procedural cone & wind rings as a fallback when no bespoke flyingSpiral sprite exists
      if (!usingBespokeSpiral) {
        ctx.save();
        ctx.translate(0, -168);
        ctx.rotate(tilt);
        const axisDir = isVert ? 1 : dir;
        const coneLen = 280;
        const cg = ctx.createLinearGradient(axisDir * 75, 0, -axisDir * coneLen, 0);
        if (isVert) {
          cg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
          cg.addColorStop(0.28, 'rgba(56, 189, 248, 0.72)');
          cg.addColorStop(0.65, 'rgba(254, 240, 138, 0.42)');
          cg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        } else {
          cg.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
          cg.addColorStop(0.28, 'rgba(250, 204, 21, 0.72)');
          cg.addColorStop(0.65, 'rgba(249, 115, 22, 0.44)');
          cg.addColorStop(1, 'rgba(249, 115, 22, 0)');
        }
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.moveTo(axisDir * 102, -16);
        ctx.lineTo(-axisDir * coneLen, -78);
        ctx.lineTo(-axisDir * coneLen, 78);
        ctx.lineTo(axisDir * 102, 16);
        ctx.closePath();
        ctx.fill();
        for (let r = 0; r < 3; r++) {
          const off = -axisDir * (38 + r * 58 + ((this.frameCount * 9) % 24));
          const ry = 36 + r * 15;
          ctx.strokeStyle = r === 0 ? 'rgba(255, 255, 255, 0.9)' : (isVert ? 'rgba(56, 189, 248, 0.72)' : 'rgba(253, 224, 71, 0.65)');
          ctx.lineWidth = 4.5 - r * 0.8;
          ctx.beginPath();
          ctx.ellipse(off, 0, 12 + r * 2, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (usingBespokeSpiral) {
        const spS = scale * 1.0;
        const liftY = Math.max(0, 62 - Math.max(0, this.stage.floorY - f.y)) * 0.55;
        if (isVert) {
          ctx.translate(0, -172 - liftY);
          ctx.rotate(tilt);
          ctx.scale(spS, spS);
          ctx.translate(0, 112);
        } else {
          ctx.translate(0, -172 - liftY);
          ctx.rotate(tilt * 0.5);
          ctx.scale(dir * spS, spS);
          ctx.translate(0, 112);
        }
      } else {
        ctx.translate(0, -168);
        ctx.rotate(isVert ? tilt + Math.PI * 0.5 : dir * Math.PI * 0.5 + tilt);
        const rc = Math.cos(f.spiralAngle * 2.8);
        const roll = (rc >= 0 ? 1 : -1) * Math.max(0.26, Math.abs(rc));
        ctx.scale(f.facing * scale * roll, scale);
        ctx.translate(0, 135 / scale);
      }
    } else {
      ctx.scale(f.facing * scale, scale);
    }

    // Smooth forward rolling rotation around exact boulder center for Janice's Avalanche Disaster!
    const inSnowRoll = f.def.id === 'janice'
      && this.isInAvalancheRoll(f)
      && (f.anim === 'super_2' || f.anim === 'super_3');
    if (inSnowRoll) {
      const ss = f.snowScale || 1;
      const pv = f.anim === 'super_3' ? 91 : 85;
      ctx.translate(0, -Math.max(0, (ss - 1) * 32));
      ctx.scale(ss, ss);
      ctx.translate(0, -pv);
      ctx.rotate(f.snowRollAngle || 0);
      ctx.translate(0, pv);
    }

    // Captured opponent tumbles around the rolling snowball perimeter opposite Janice's face!
    const isSnowCaptured = !!(f.snowCaptured && f.snowCapturer);
    if (isSnowCaptured) {
      const cap = f.snowCapturer;
      const ss = cap.snowScale || 1;
      const pv = cap.anim === 'super_3' ? 91 : 85;
      const oppS = f.snowRollScale || 0.82;
      ctx.translate(0, -Math.max(0, (ss - 1) * 32));
      ctx.scale(ss, ss);
      ctx.translate(0, -pv);
      ctx.rotate(f.snowRollAngle || 0);
      ctx.translate(f.snowRollOffsetX || 52, f.snowRollOffsetY || -8);
      ctx.scale(oppS, oppS);
      ctx.translate(0, pv);
    }

    // Subtle tactile push-off squash during 3-frame jump-squat
    if (f.state === 'jumpSquat') {
      ctx.scale(1.07, 0.89);
    }

    // Lightweight additive glow replacements (zero per-frame CSS ctx.filter stalls on Android WebView!)
    const inAndrewEngage = f.def.id === 'andrew' && f.state === 'attack' && f.currentMove?.superKind === 'phasersToBrick' && f.moveFrame >= 196 && f.moveFrame <= 220;
    const inBeamDissolve = f.beamAlpha !== undefined && f.beamAlpha < 0.99;
    if (inBeamDissolve) {
      ctx.globalAlpha = Math.max(0.06, f.beamAlpha);
    }
    if ((isHorizontalSpiral && !usingBespokeSpiral) || inAndrewEngage || inBeamDissolve) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const gr = inAndrewEngage ? 130 : 105;
      const glowCol = isHorizontalSpiral && f.spiralMode !== 'vertical'
        ? 'rgba(249, 115, 22, 0.34)'
        : 'rgba(56, 189, 248, 0.36)';
      const gg = ctx.createRadialGradient(0, -100, 10, 0, -100, gr);
      gg.addColorStop(0, glowCol);
      gg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(0, -100, gr, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // Invulnerability blink on wakeup (skip blinking on uninterruptible cinematic supers!)
    if (f.invulnTimer > 0 && f.state !== 'attack' && this.frameCount % 4 < 2) {
      ctx.globalAlpha = Math.min(ctx.globalAlpha, 0.65);
    }

    ctx.imageSmoothingEnabled = false;
    if (f.isMirror) {
      // Cached offscreen team-tint frame for crisp mirror readability with ZERO per-frame CSS filter!
      const mirrorFrame = this.getTintedFrame(f.def.id, f.anim, fi, img, sx, sy, cw, ch, '#22d3ee', 0.32, 'mirror');
      ctx.drawImage(mirrorFrame, -ax, -by, cw, ch);
    } else {
      ctx.drawImage(img, sx, sy, cw, ch, -ax, -by, cw, ch);
    }

    // Translucent snow-crust crescent draped over the lower half of the captured opponent!
    if (isSnowCaptured) {
      ctx.save();
      const sg = ctx.createRadialGradient(0, -40, 8, 0, -40, 72);
      sg.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
      sg.addColorStop(0.55, 'rgba(224, 242, 254, 0.50)');
      sg.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(0, -44, 70, 40, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Impact / state flash overlay masked to fighter silhouette honoring f.flashColor!
    if (f.flashTimer > 0) {
      if (!this._flashCanvas) {
        this._flashCanvas = document.createElement('canvas');
        this._flashCanvas.width = cw;
        this._flashCanvas.height = ch;
        this._flashCtx = this._flashCanvas.getContext('2d');
      }
      const fc = this._flashCanvas;
      const fctx = this._flashCtx;
      if (fc.width !== cw || fc.height !== ch) {
        fc.width = cw;
        fc.height = ch;
      }
      fctx.clearRect(0, 0, cw, ch);
      fctx.globalCompositeOperation = 'source-over';
      fctx.imageSmoothingEnabled = false;
      fctx.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
      fctx.globalCompositeOperation = 'source-in';
      const [fr, fg, fb] = hexToRgb(f.flashColor);
      const flashRatio = Math.min(1, Math.max(0, f.flashTimer / Math.max(1, f.flashMax || 6)));
      fctx.fillStyle = `rgba(${fr},${fg},${fb},${(0.62 * flashRatio).toFixed(3)})`;
      fctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(fc, -ax, -by, cw, ch);
    }

    // Blinding close-quarter Camera Flash cone when Britt snaps her camera!
    if (f.state === 'attack' && f.currentMoveKey === 'special2' && f.def.id === 'britt' && f.currentMove) {
      const s = f.currentMove.startup;
      const a = f.currentMove.active;
      if (f.moveFrame >= s - 1 && f.moveFrame <= s + a + 2) {
        const t = Math.max(0, Math.min(1, 1 - (f.moveFrame - s) / (a + 3)));
        ctx.save();
        const lx = 72;
        const ly = -162;
        // Directional flash cone beam
        const grad = ctx.createLinearGradient(lx, ly, lx + 124, ly + 8);
        grad.addColorStop(0, `rgba(255, 255, 255, ${0.95 * t})`);
        grad.addColorStop(0.4, `rgba(254, 240, 138, ${0.68 * t})`);
        grad.addColorStop(1, 'rgba(254, 240, 138, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(lx, ly - 5);
        ctx.lineTo(lx + 124, ly - 48);
        ctx.lineTo(lx + 124, ly + 66);
        ctx.lineTo(lx, ly + 5);
        ctx.closePath();
        ctx.fill();
        // Crisp 4-point starburst right at the flash bulb
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, 1.1 * t)})`;
        ctx.translate(lx, ly);
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (Math.PI * k) / 4;
          const rad = k % 2 === 0 ? 34 * (0.65 + 0.55 * t) : 9 * (0.65 + 0.55 * t);
          if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
    // Grounded contact snow-plume strip right along stage.floorY underneath Janice's rolling snowball!
    if (inSnowRoll) {
      ctx.save();
      const ss = f.snowScale || 1;
      const dir = f.facing || 1;
      const plumeW = 240 * ss;
      const px = f.x - dir * 32 * ss;
      const py = this.stage.floorY - 8;
      const pg = ctx.createRadialGradient(px, py, 16, px, py - 10, plumeW * 0.65);
      pg.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      pg.addColorStop(0.55, 'rgba(224, 242, 254, 0.68)');
      pg.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.ellipse(px, py, plumeW * 0.68, 34 * ss, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // Organic rising glowing aura flames & crackling sparks hugging the charging fighter (no circle rings!)
    if (showChargeAura) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const cx = f.x + jx;
      const baseY = f.y + jy - 8;
      const lvl = f.chargeLevel;
      const isMax = lvl >= 0.85;
      const flameCount = isMax ? 10 : 7;
      for (let i = 0; i < flameCount; i++) {
        const phase = this.frameCount * 0.22 + i * 1.9;
        const spreadX = Math.sin(i * 2.4 + this.frameCount * 0.08) * (46 + lvl * 34);
        const h = (145 + lvl * 145) * (0.72 + Math.sin(phase) * 0.28);
        const w = 18 + lvl * 20 + Math.cos(phase * 1.3) * 6;
        const fx = cx + spreadX;
        const fy = baseY - (i % 3) * 18;
        const g = ctx.createLinearGradient(fx, fy, fx, fy - h);
        g.addColorStop(0, 'rgba(254, 249, 195, 0)');
        g.addColorStop(0.22, isMax ? 'rgba(255, 255, 255, 0.24)' : 'rgba(254, 249, 195, 0.20)');
        g.addColorStop(0.55, isMax ? 'rgba(249, 115, 22, 0.22)' : 'rgba(250, 204, 21, 0.16)');
        g.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(fx, fy + 8);
        ctx.quadraticCurveTo(fx - w * 1.15, fy - h * 0.25, fx + Math.sin(phase * 1.7) * 10, fy - h);
        ctx.quadraticCurveTo(fx + w * 1.15, fy - h * 0.25, fx, fy + 8);
        ctx.closePath();
        ctx.fill();
      }
      // Crackling vertical electric arcs hugging the body once charged past 45%!
      if (lvl >= 0.45) {
        const boltCount = isMax ? 5 : 3;
        ctx.strokeStyle = isMax ? '#ffffff' : '#fef08a';
        ctx.lineWidth = isMax ? 2.8 : 2.0;
        ctx.globalAlpha = 0.72 + lvl * 0.24;
        for (let b = 0; b < boltCount; b++) {
          const sx = cx + (Math.random() - 0.5) * (88 + lvl * 28);
          const sy = baseY - 25 - Math.random() * 65;
          const len = 65 + Math.random() * (85 + lvl * 55);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + (Math.random() - 0.5) * 28, sy - len * 0.45);
          ctx.lineTo(sx + (Math.random() - 0.5) * 32, sy - len);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Translucent Smash Shield Bubble (ground AND mid-air blocking; pulses outer crack/warning arc below 40% guard!)
    if (f.shieldActive && (f.state === 'block' || (!f.grounded && f.isBlocking))) {
      const pct = Math.max(0.22, Math.min(1, f.guard / Math.max(1, GAME_CONFIG.maxGuard)));
      const isParry = f.grounded && (f.justBlockTimer || 0) > 0;
      const isLowShield = f.guard < GAME_CONFIG.maxGuard * 0.4;
      const figH = (f.def.hurtboxH || 310);
      const r = (figH * (0.34 + 0.25 * pct)) * (isParry ? 1.07 : 1.0);
      const cy = f.y - figH * 0.50;
      const col = isParry ? '255, 255, 255'
        : pct > 0.55 ? '56, 189, 248'
        : pct > 0.28 ? '251, 191, 36'
        : '239, 68, 68';
      ctx.save();
      const sg = ctx.createRadialGradient(f.x - r * 0.28, cy - r * 0.28, r * 0.12, f.x, cy, r);
      sg.addColorStop(0.0, `rgba(255, 255, 255, ${isParry ? 0.38 : 0.20})`);
      sg.addColorStop(0.65, `rgba(${col}, ${isParry ? 0.22 : 0.14})`);
      sg.addColorStop(1.0, `rgba(${col}, ${isParry ? 0.72 : 0.46})`);
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(f.x, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(${col}, ${isParry ? 0.98 : 0.82})`;
      ctx.lineWidth = isParry ? 5 : 3;
      ctx.stroke();

      // Low-shield warning pulse: sharp pulsing outer crack/warning arc below 40% guard!
      if (isLowShield && !isParry) {
        const pulse = 0.5 + 0.5 * Math.sin(this.frameCount * 0.42);
        const warnR = r + 7 + pulse * 8;
        ctx.strokeStyle = `rgba(239, 68, 68, ${(0.55 + pulse * 0.42).toFixed(3)})`;
        ctx.lineWidth = 3 + pulse * 2;
        ctx.setLineDash([14, 10]);
        ctx.beginPath();
        ctx.arc(f.x, cy, warnR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        // Jagged crack lines radiating subtly near top-right & bottom-left of bubble
        ctx.strokeStyle = `rgba(254, 202, 202, ${(0.6 + pulse * 0.35).toFixed(3)})`;
        ctx.lineWidth = 2.4;
        for (const baseAng of [-0.65, 2.35, 0.95]) {
          const x0 = f.x + Math.cos(baseAng) * r;
          const y0 = cy + Math.sin(baseAng) * r;
          const x1 = f.x + Math.cos(baseAng + 0.12) * (r * 0.76);
          const y1 = cy + Math.sin(baseAng + 0.12) * (r * 0.76);
          const x2 = f.x + Math.cos(baseAng - 0.08) * (r * 0.56);
          const y2 = cy + Math.sin(baseAng - 0.08) * (r * 0.56);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  drawDaleSharkOverlay(f, behindOnly) {
    if (!f || f.state !== 'attack' || f.currentMove?.superKind !== 'biggerRodSuper') return;
    const fAssets = assets.getFighterAssets(f.def.id);
    if (!fAssets) return;
    const ctx = this.ctx;

    // Act 1 taut fishing line arc from Dale's rod tip down to the bubbling bite target
    if (!behindOnly && f._sharkLine) {
      const ln = f._sharkLine;
      const mx = (ln.x1 + ln.x2) * 0.5;
      const my = Math.min(ln.y1, ln.y2) - 48 + Math.sin(ln.t * 0.6) * 8;
      ctx.save();
      ctx.strokeStyle = 'rgba(224, 242, 254, 0.92)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(ln.x1, ln.y1);
      ctx.quadraticCurveTo(mx, my, ln.x2, ln.y2);
      ctx.stroke();
      ctx.restore();
    }

    // Active single Shark part (head | fin | tail | haul)
    const st = f._sharkState;
    if (st && !!st.behind === !!behindOnly) {
      const img = fAssets.images[st.part];
      const meta = fAssets.manifest?.animations?.[st.part];
      if (img && meta) {
        const cw = meta.cellWidth || 336;
        const ch = meta.cellHeight || 252;
        const fi = Math.max(0, Math.min(meta.frames - 1, st.frame | 0));
        const dw = cw * (st.scale || 2.1);
        const dh = ch * (st.scale || 2.1);
        ctx.save();
        ctx.globalAlpha = st.alpha ?? 1;
        ctx.translate(st.x, st.y);
        ctx.scale(st.facing >= 0 ? 1 : -1, 1);
        ctx.drawImage(img, fi * cw, 0, cw, ch, -dw * 0.5, -dh * 0.92, dw, dh);
        ctx.restore();
      }
    }

    // Ocean Splash & Foam Crown (breach & full-shark floor slam)
    if (!behindOnly && f._sharkSplash) {
      const sp = f._sharkSplash;
      const img = fAssets.images.sharkSplash;
      const meta = fAssets.manifest?.animations?.sharkSplash;
      if (img && meta) {
        const cw = meta.cellWidth || 336;
        const ch = meta.cellHeight || 252;
        const fi = Math.max(0, Math.min(meta.frames - 1, sp.frame | 0));
        const dw = cw * (sp.scale || 2.3);
        const dh = ch * (sp.scale || 2.3);
        ctx.save();
        ctx.globalAlpha = sp.alpha ?? 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(img, fi * cw, 0, cw, ch, sp.x - dw * 0.5, sp.y - dh * 0.88, dw, dh);
        ctx.restore();
      }
    }
  }

  drawProjectile(pr) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(pr.x, pr.y);

    if (pr.kind === 'pokeball') {
      ctx.rotate(pr.rot);
      const r = pr.radius;
      const bombFlash = pr.isBomb && (pr.fuseLeft ?? 999) <= 72 && Math.floor((pr.fuseLeft ?? 0) / 4) % 2 === 0;
      // Glow halo
      ctx.fillStyle = bombFlash ? 'rgba(253,224,71,0.62)' : 'rgba(248,113,113,0.32)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
      ctx.fill();
      // Top red half (flashes yellow on final bomb countdown)
      ctx.fillStyle = bombFlash ? '#fde047' : '#ef4444';
      ctx.beginPath();
      ctx.arc(0, 0, r, Math.PI, 0);
      ctx.fill();
      // Bottom white half
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI);
      ctx.fill();
      // Outline & band
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#111827';
      ctx.fillRect(-r, -3, r * 2, 6);
      // Center button
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (pr.kind === 'football') {
      const r = pr.radius;
      const auraCol = pr.dynamicHeight === 'high' ? 'rgba(56, 189, 248, 0.44)' : pr.dynamicHeight === 'low' ? 'rgba(249, 115, 22, 0.48)' : 'rgba(253, 224, 71, 0.38)';
      // Blazing after-image trail echoes behind the high-speed spinning ball!
      if (pr.trail && pr.trail.length > 0) {
        pr.trail.forEach((tr, ti) => {
          const frac = (ti + 1) / (pr.trail.length + 1);
          ctx.save();
          ctx.translate(tr.x - pr.x, tr.y - pr.y);
          ctx.globalAlpha = frac * 0.42;
          ctx.fillStyle = pr.dynamicHeight === 'high' ? '#38bdf8' : pr.dynamicHeight === 'low' ? '#f97316' : '#fde047';
          ctx.beginPath();
          ctx.arc(0, 0, r * (0.68 + frac * 0.32), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
      }
      // Golden/high-low blazing speed aura
      ctx.fillStyle = auraCol;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.56, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(pr.rot * 2.1);
      // Classic white football sphere
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Center pentagon patch
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const ang = (Math.PI * 2 * k) / 5 - Math.PI / 2;
        const px = Math.cos(ang) * r * 0.38;
        const py = Math.sin(ang) * r * 0.38;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      // Outer side panels + seam spokes
      for (let k = 0; k < 5; k++) {
        const ang = (Math.PI * 2 * k) / 5 - Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r * 0.36, Math.sin(ang) * r * 0.36);
        ctx.lineTo(Math.cos(ang) * r * 0.78, Math.sin(ang) * r * 0.78);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(Math.cos(ang) * r * 0.9, Math.sin(ang) * r * 0.9, r * 0.24, 0, Math.PI * 2);
        ctx.fill();
      }
      // Subtle glossy highlight
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.ellipse(-r * 0.25, -r * 0.32, r * 0.28, r * 0.16, -0.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (pr.kind === 'snowball') {
      const r = pr.radius;
      // Frosted icy glow + packed snowball + sparkle flecks
      ctx.fillStyle = 'rgba(186, 230, 253, 0.45)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(pr.rot * 0.9);
      const sg = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 2, 0, 0, r);
      sg.addColorStop(0, '#ffffff');
      sg.addColorStop(0.65, '#e0f2fe');
      sg.addColorStop(1, '#7dd3fc');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-r * 0.32, -r * 0.25, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
    } else if (pr.kind === 'golfBall') {
      // Bouncing stray golf ball bursting out of Paul's slammed golf bag!
      const r = pr.radius;
      ctx.rotate(pr.rot * 1.6);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#cbd5e1';
      for (const [dx, dy] of [[-5, -4], [4, -5], [0, 2], [-4, 6], [6, 4]]) {
        ctx.beginPath();
        ctx.arc(dx, dy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath();
      ctx.arc(-r * 0.3, -r * 0.3, r * 0.25, 0, Math.PI * 2);
      ctx.fill();
    } else if (pr.kind === 'paniniSticker') {
      // Smallish glossy Panini football player sticker with "GOT!" / "NEED!" / "SWAP!" popup!
      const lbl = pr.def.stickerLabel || 'GOT!';
      const accent = pr.def.stickerColor || '#ef4444';
      const lblCol = lbl === 'NEED!' ? '#38bdf8' : lbl === 'SWAP!' ? '#f472b6' : '#facc15';
      ctx.save();
      ctx.rotate(pr.rot * 0.9);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-12, -16, 24, 32, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#15803d';
      ctx.fillRect(-9, -12, 18, 20);
      // Mini footballer portrait silhouette (kit + head + stripe)
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(0, -6, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(-5, -2, 10, 9);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-1.5, -2, 3, 9);
      // Gold foil bottom bar
      ctx.fillStyle = '#facc15';
      ctx.fillRect(-9, 10, 18, 4);
      // Glossy diagonal sheen
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.beginPath();
      ctx.moveTo(-9, -12);
      ctx.lineTo(-2, -12);
      ctx.lineTo(-9, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // Upright floating comic sticker label ("GOT!", "NEED!", "SWAP!")
      ctx.save();
      ctx.font = '900 13px "Impact", "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#0f172a';
      ctx.strokeText(lbl, 0, -22);
      ctx.fillStyle = lblCol;
      ctx.fillText(lbl, 0, -22);
      ctx.restore();
    } else if (pr.kind === 'matSpinningSaber') {
      const strip = assets.getSfxImage('matSpinningSaber');
      if (strip) {
        const p = Math.max(0, 1 - pr.life / pr.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.save();
        ctx.scale(pr.returning ? -pr.facing : pr.facing, 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -98, -98, 196, 196);
        ctx.restore();
      }
    } else if (pr.kind === 'cork') {
      ctx.rotate(pr.rot * 1.4);
      ctx.fillStyle = 'rgba(253, 224, 71, 0.42)';
      ctx.beginPath();
      ctx.arc(0, 0, pr.radius * 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d97706';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.roundRect(-14, -10, 28, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-10, -6, 20, 4);
    } else if (pr.kind === 'cricketBall') {
      const r = pr.radius;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.40)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(pr.rot * 1.5);
      const cg = ctx.createRadialGradient(-r * 0.28, -r * 0.28, 2, 0, 0, r);
      cg.addColorStop(0, '#dc2626');
      cg.addColorStop(0.7, '#991b1b');
      cg.addColorStop(1, '#450a0a');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#450a0a';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // White stitched leather seam!
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.85, -0.9, 0.9);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (pr.kind === 'briefcase') {
      ctx.rotate(pr.rot * 0.7);
      // Spinning brown leather briefcase with brass latches & handle!
      ctx.fillStyle = 'rgba(217, 119, 6, 0.30)';
      ctx.fillRect(-34, -26, 68, 52);
      ctx.fillStyle = '#78350f';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.roundRect(-27, -18, 54, 36, 5);
      ctx.fill();
      ctx.stroke();
      // Brass trim & latches
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(-16, -18, 7, 6);
      ctx.fillRect(9, -18, 7, 6);
      ctx.fillRect(-27, -2, 54, 3);
      // Top handle
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(-10, -26, 20, 9, 4);
      ctx.stroke();
    } else if (pr.kind === 'cathBunny') {
      const strip = assets.getSfxImage('cathHarveyBunny');
      if (strip) {
        const fi = Math.floor(this.frameCount * 0.34) % 16;
        ctx.scale(pr.facing, 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -86, -98, 172, 172);
      }
    } else if (pr.kind === 'sebGolfBall') {
      const strip = assets.getSfxImage('sebGolfBall');
      if (strip) {
        const fi = Math.floor(this.frameCount * 0.42) % 12;
        ctx.scale(pr.facing, 1);
        ctx.drawImage(strip, fi * 220, 0, 220, 160, -76, -54, 152, 110);
      }
    } else if (pr.kind === 'cathF1Tyre') {
      const strip = assets.getSfxImage('cathF1Tyre');
      if (strip) {
        const fi = Math.floor(this.frameCount * 0.45) % 12;
        ctx.scale(pr.facing, 1);
        ctx.drawImage(strip, fi * 220, 0, 220, 220, -78, -78, 156, 156);
      }
    } else if (pr.kind === 'ameliaFlourBag') {
      const strip = assets.getSfxImage('ameliaFlourBag');
      if (strip) {
        const fi = Math.floor(this.frameCount * 0.38) % 12;
        ctx.scale(pr.facing, 1);
        ctx.rotate((pr.rot || 0) * 0.16);
        ctx.drawImage(strip, fi * 180, 0, 180, 180, -64, -64, 128, 128);
      }
    } else if (pr.kind === 'paulItem') {
      const strip = assets.getSfxImage('paulItems');
      if (strip) {
        const sz = pr.itemSize || 64;
        const tailLen = Math.min(64, Math.max(32, sz * 0.48));
        ctx.save();
        const trailGrad = ctx.createLinearGradient(0, 0, -pr.facing * tailLen, 0);
        trailGrad.addColorStop(0, 'rgba(253, 224, 71, 0.28)');
        trailGrad.addColorStop(1, 'rgba(253, 224, 71, 0)');
        ctx.fillStyle = trailGrad;
        ctx.beginPath();
        ctx.moveTo(0, -sz * 0.16);
        ctx.lineTo(-pr.facing * tailLen, 0);
        ctx.lineTo(0, sz * 0.16);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        ctx.rotate(pr.rot || 0);
        ctx.drawImage(strip, (pr.itemIdx || 0) * 128, 0, 128, 128, -sz * 0.5, -sz * 0.5, sz, sz);
      }
    } else if (pr.kind === 'paulSpriteProp') {
      const keyMap = {
        sportsCluster: 'paulSportsCluster',
        nostalgiaCluster: 'paulNostalgiaCluster',
        beerBarrelSprite: 'paulBeerBarrel',
      };
      const strip = assets.getSfxImage(keyMap[pr.propKind]);
      if (strip) {
        const speed = pr.propKind === 'beerBarrelSprite' ? 0.42 : 0.48;
        const fi = Math.floor(this.frameCount * speed) % 16;
        const sz = pr.propKind === 'beerBarrelSprite' ? 168 : 176;
        ctx.scale(pr.facing, 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -sz * 0.5, -sz * 0.5, sz, sz);
      }
    } else if (pr.kind === 'paulEgg') {
      ctx.rotate(pr.rot * (pr.eggKind === 'beerBarrel' ? 0.55 : 0.95));
      const ek = pr.eggKind;
      if (ek === 'villaShirt') {
        // Claret & blue Aston Villa jersey!
        ctx.fillStyle = '#7f1d1d'; ctx.strokeStyle = '#1e1b4b'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-14,-18); ctx.lineTo(-28,-8); ctx.lineTo(-22,4); ctx.lineTo(-14,0); ctx.lineTo(-14,22); ctx.lineTo(14,22); ctx.lineTo(14,0); ctx.lineTo(22,4); ctx.lineTo(28,-8); ctx.lineTo(14,-18); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#38bdf8'; ctx.fillRect(-26,-8,11,10); ctx.fillRect(15,-8,11,10);
        ctx.fillStyle = '#fde047'; ctx.fillRect(-6,-6,12,12); // Gold lion crest!
      } else if (ek === 'golfClub') {
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-26,-20); ctx.lineTo(14,16); ctx.stroke();
        ctx.fillStyle = '#94a3b8'; ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.roundRect(10, 10, 20, 11, 3); ctx.fill(); ctx.stroke();
      } else if (ek === 'golfBall') {
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#475569'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0,0,14,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#cbd5e1'; [[-5,-4],[4,-5],[0,3],[-4,6],[6,4]].forEach(([dx,dy])=>{ctx.beginPath();ctx.arc(dx,dy,2,0,Math.PI*2);ctx.fill();});
      } else if (ek === 'racingBike') {
        ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 4;
        [-16,16].forEach(wx=>{ctx.beginPath();ctx.arc(wx,10,12,0,Math.PI*2);ctx.stroke();});
        ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-16,10); ctx.lineTo(-2,-8); ctx.lineTo(16,10); ctx.lineTo(-2,10); ctx.closePath(); ctx.stroke();
        ctx.strokeStyle = '#1e293b'; ctx.beginPath(); ctx.moveTo(12,-14); ctx.lineTo(16,10); ctx.stroke();
      } else if (ek === 'stickerBook') {
        // Open Merlin football sticker album!
        ctx.fillStyle = '#1d4ed8'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
        ctx.fillRect(-24,-16,48,32); ctx.strokeRect(-24,-16,48,32);
        ctx.fillStyle = '#f8fafc'; ctx.fillRect(-20,-12,18,24); ctx.fillRect(2,-12,18,24);
        ctx.fillStyle = '#ef4444'; ctx.fillRect(-16,-8,10,7); ctx.fillStyle = '#facc15'; ctx.fillRect(6,-8,10,7);
        ctx.fillStyle = '#22c55e'; ctx.fillRect(-16,2,10,7); ctx.fillStyle = '#38bdf8'; ctx.fillRect(6,2,10,7);
      } else if (ek === 'stickers') {
        ctx.fillStyle = '#facc15'; ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 2.5;
        ctx.fillRect(-18,-14,22,26); ctx.strokeRect(-18,-14,22,26);
        ctx.fillStyle = '#e0f2fe'; ctx.fillRect(-2,-8,22,26); ctx.strokeRect(-2,-8,22,26);
        ctx.fillStyle = '#ef4444'; ctx.fillRect(-13,-8,12,10); ctx.fillStyle = '#2563eb'; ctx.fillRect(3,-2,12,10);
      } else if (ek === 'dogFood') {
        ctx.fillStyle = '#cbd5e1'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.roundRect(-14,-18,28,36,5); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#dc2626'; ctx.fillRect(-14,-6,28,16);
        ctx.fillStyle = '#fef9c3'; ctx.beginPath(); ctx.ellipse(0,2,8,4,0,0,Math.PI*2); ctx.fill();
      } else if (ek === 'beerBarrel') {
        // HUGE chunky wooden oak beer barrel finale!
        ctx.fillStyle = '#92400e'; ctx.strokeStyle = '#451a03'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(0,0,34,40,0,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#334155'; ctx.fillRect(-33,-20,66,7); ctx.fillRect(-33,13,66,7);
        ctx.fillStyle = '#fde047'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('ALE', 0, 5);
      } else if (ek === 'trophy') {
        ctx.fillStyle = '#facc15'; ctx.strokeStyle = '#713f12'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0,-6,16,0,Math.PI); ctx.lineTo(-16,-16); ctx.lineTo(16,-16); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillRect(-4,10,8,10); ctx.fillRect(-12,18,24,6); ctx.strokeRect(-12,18,24,6);
      } else if (ek === 'medals') {
        ctx.strokeStyle = '#1d4ed8'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(-14,-20); ctx.lineTo(-8,2); ctx.moveTo(14,-20); ctx.lineTo(8,2); ctx.stroke();
        ctx.fillStyle = '#facc15'; ctx.strokeStyle = '#78350f'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(-8,8,11,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(8,12,11,0,Math.PI*2); ctx.fill(); ctx.stroke();
      } else if (ek === 'joggingShoes') {
        ctx.fillStyle = '#0ea5e9'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-22,12); ctx.lineTo(-18,-6); ctx.lineTo(0,-4); ctx.lineTo(16,6); ctx.lineTo(24,10); ctx.lineTo(22,16); ctx.lineTo(-22,16); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.fillRect(-22,12,44,5);
      } else if (ek === 'ryanAdamsLP') {
        // Retro vinyl album sleeve + black LP peeking out!
        ctx.fillStyle = '#111827'; ctx.beginPath(); ctx.arc(10,0,18,0,Math.PI*2); ctx.fill();
        ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(10,0,6,0,Math.PI*2); ctx.fill();
        ctx.fillStyle = '#fef3c7'; ctx.strokeStyle = '#451a03'; ctx.lineWidth = 3;
        ctx.fillRect(-22,-18,32,36); ctx.strokeRect(-22,-18,32,36);
        ctx.fillStyle = '#991b1b'; ctx.font = 'bold 8px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('R.A.', -6, -4); ctx.fillText('LP', -6, 8);
      } else if (ek === 'guitar') {
        ctx.fillStyle = '#d97706'; ctx.strokeStyle = '#451a03'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(-10,6,14,12,0.3,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#451a03'; ctx.beginPath(); ctx.arc(-10,6,4.5,0,Math.PI*2); ctx.fill();
        ctx.strokeStyle = '#78350f'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(-2,0); ctx.lineTo(24,-18); ctx.stroke();
      } else if (ek === 'pickleRacket') {
        ctx.fillStyle = '#22c55e'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.roundRect(-14,-20,28,30,8); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#0f172a'; ctx.fillRect(-4,10,8,16);
      } else if (ek === 'pickleBall') {
        ctx.fillStyle = '#fde047'; ctx.strokeStyle = '#854d0e'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(0,0,15,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#854d0e'; [[-5,-5],[5,-5],[0,4],[-6,5],[6,5]].forEach(([dx,dy])=>{ctx.beginPath();ctx.arc(dx,dy,2.3,0,Math.PI*2);ctx.fill();});
      } else if (ek === 'football') {
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0,0,18,0,Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(0,0,6,0,Math.PI*2); ctx.fill();
      } else {
        // Pair of bright orange-and-gold gig tickets!
        ctx.fillStyle = '#fb923c'; ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 2.5;
        ctx.fillRect(-22,-10,36,18); ctx.strokeRect(-22,-10,36,18);
        ctx.fillStyle = '#fef08a'; ctx.fillRect(-16,-4,24,6);
      }
    } else if (pr.kind === 'vinyl') {
      ctx.rotate(pr.rot * 2.1);
      // Pink glitter boomerang ring
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.75)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 1.45);
      ctx.stroke();
      // Gleaming gold vinyl disc
      const vGrad = ctx.createRadialGradient(-6, -6, 4, 0, 0, 26);
      vGrad.addColorStop(0, '#fef9c3');
      vGrad.addColorStop(0.55, '#facc15');
      vGrad.addColorStop(1, '#ca8a04');
      ctx.fillStyle = vGrad;
      ctx.strokeStyle = '#713f12';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Subtle record grooves
      ctx.strokeStyle = 'rgba(113, 63, 18, 0.45)';
      ctx.lineWidth = 1.4;
      for (const gr of [15, 20]) {
        ctx.beginPath();
        ctx.arc(0, 0, gr, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Pink Eras center label + spindle hole
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (pr.kind === 'anchor') {
      ctx.rotate(pr.rot * 1.3);
      const s = 1.25;
      ctx.scale(s, s);
      // Spinning aura
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 28, 0, Math.PI * 1.4);
      ctx.stroke();
      // Heavy iron anchor shape
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -22);
      ctx.lineTo(0, 18);
      ctx.moveTo(-14, -10);
      ctx.lineTo(14, -10);
      ctx.stroke();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(0, -22);
      ctx.lineTo(0, 18);
      ctx.moveTo(-14, -10);
      ctx.lineTo(14, -10);
      ctx.stroke();
      // Bottom fluke arc
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(0, 4, 20, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(0, 4, 20, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
      // Top ring
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, -24, 6, 0, Math.PI * 2);
      ctx.stroke();
    } else if (pr.kind === 'fishingHook') {
      // Glowing electric-blue fishing line curving in a parabolic arc from Dale's rod tip to the hook!
      const owner = pr.owner === 1 ? this.p1 : this.p2;
      if (owner) {
        const dx = (owner.x + owner.facing * 98) - pr.x;
        const dy = (owner.y - 210) - pr.y;
        const midX = dx * 0.5;
        const midY = Math.min(dy, 0) - 58; // High natural casting bow!
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.52)';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.quadraticCurveTo(midX, midY, 0, 0);
        ctx.stroke();
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.quadraticCurveTo(midX, midY, 0, 0);
        ctx.stroke();
        ctx.restore();
      }
      // Razor-bright electric-blue fishhook head!
      ctx.scale(pr.facing, 1);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.beginPath();
      ctx.arc(0, 0, pr.radius * 1.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-14, -4);
      ctx.lineTo(14, -4);
      ctx.arc(10, 8, 12, -Math.PI * 0.5, Math.PI * 0.85);
      ctx.stroke();
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-14, -4);
      ctx.lineTo(14, -4);
      ctx.arc(10, 8, 12, -Math.PI * 0.5, Math.PI * 0.85);
      ctx.stroke();
      // Hook barb flash
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(2, 16, 4.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Star Blast / Super Star Surge!
      const isSuper = pr.kind === 'superStar';
      const r = pr.radius;
      const pulse = 1 + Math.sin(this.frameCount * 0.5) * 0.12;
      const grad = ctx.createRadialGradient(0, 0, r * 0.12, 0, 0, r * 1.8 * pulse);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.32, '#fef08a');
      grad.addColorStop(0.65, isSuper ? '#f97316' : '#f59e0b');
      grad.addColorStop(1, 'rgba(245,158,11,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.8 * pulse, 0, Math.PI * 2);
      ctx.fill();

      // Rotating 4-point star core
      ctx.rotate(pr.rot * 0.8);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const ang = (Math.PI * k) / 4;
        const rad = k % 2 === 0 ? r * 0.95 : r * 0.36;
        if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
      }
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  drawHotWheels(v) {
    const ctx = this.ctx;
    const img = assets.getSfxImage(v.kind);
    const w = v.def.w;
    const h = v.def.h;
    const cols = v.def.cols || 1;
    const frames = v.def.frames || 1;
    const cell = v.def.cellSize || 256;
    const fps = v.def.fps || 20;
    const fi = Math.floor((v.t / 60) * fps) % frames;
    const sx = (fi % cols) * cell;
    const sy = Math.floor(fi / cols) * cell;

    ctx.save();
    // Ground contact shadow beneath bouncing/racing cars
    const airLift = Math.max(0, v.baseY - v.y);
    const shScale = Math.max(0.45, 1 - airLift / 220);
    const hitW = v.def.hitW || w * 0.85;
    const hitH = v.def.hitH || h * 0.45;
    ctx.fillStyle = `rgba(0,0,0,${0.48 * shScale})`;
    ctx.beginPath();
    ctx.ellipse(v.x, v.baseY + 4, hitW * 0.50 * shScale, 12 * shScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle flashing RED / BLUE ambient siren glow behind Monster Truck Firetruck!
    if (v.kind === 'hwMonster') {
      const flashRed = Math.floor(v.t / 4) % 2 === 0;
      const sirenX = v.x + v.facing * 52;
      const sirenY = v.y - 245;
      const sg = ctx.createRadialGradient(sirenX, sirenY, 8, sirenX, sirenY, 130);
      sg.addColorStop(0, flashRed ? 'rgba(239, 68, 68, 0.52)' : 'rgba(59, 130, 246, 0.52)');
      sg.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(sirenX, sirenY, 130, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp animated 4×4 Nano Banana pixel-art Hot Wheels sheet!
    ctx.save();
    const baseOffset = ((v.def.baselinePad || 0) / cell) * h;
    // Twin Mill sits grounded on its tires; Bone Shaker & Monster Truck sit cleanly inside cell center-bottom
    const drawTopY = v.kind === 'hwTwinMill'
      ? v.y - h + baseOffset
      : (v.kind === 'hwMonster' ? v.y - h + 28 : v.y - h + 74);
    ctx.translate(v.x, drawTopY + h * 0.5);
    ctx.scale(v.facing, 1);
    ctx.imageSmoothingEnabled = false;
    if (img) {
      ctx.drawImage(img, sx, sy, cell, cell, -w * 0.5, -h * 0.5, w, h);
    }
    ctx.restore();

    // Debug hitbox tint if Training Hitboxes ON
    if (this.mode === 'training' && this.training.showHitboxes) {
      ctx.strokeStyle = v.def.unavoidable ? 'rgba(255, 50, 50, 0.95)' : 'rgba(251, 146, 60, 0.9)';
      ctx.lineWidth = 3;
      ctx.strokeRect(v.x - hitW * 0.5, v.y - hitH, hitW, hitH);
    }
    ctx.restore();
  }

  drawSuperEffect(fx) {
    const ctx = this.ctx;
    const p = Math.max(0, fx.life / fx.maxLife);
    ctx.save();
    if (fx.kind === 'taylorBolt' && fx.pts && fx.pts.length > 1) {
      // Prismatic Eras Tour multi-branch lightning strike!
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const drawPath = (arr) => {
        ctx.beginPath();
        arr.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.stroke();
      };
      // Soft wide glowing outer aura (rich color, avoids whiteout when multiple bolts overlap)
      ctx.strokeStyle = fx.colors[0];
      ctx.globalAlpha = p * 0.48;
      ctx.lineWidth = fx.big ? 38 * p : 26 * p;
      drawPath(fx.pts);
      // Forked side branches (glow + core)
      if (fx.branches) {
        fx.branches.forEach((br) => {
          ctx.strokeStyle = fx.colors[0];
          ctx.globalAlpha = p * 0.42;
          ctx.lineWidth = 11 * p;
          drawPath(br);
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = p * 0.72;
          ctx.lineWidth = 2.5 * p;
          drawPath(br);
        });
      }
      // Vibrant mid core
      ctx.strokeStyle = fx.colors[1];
      ctx.globalAlpha = p * 0.85;
      ctx.lineWidth = fx.big ? 16 * p : 10 * p;
      drawPath(fx.pts);
      // Crisp white inner bolt
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = p * 0.92;
      ctx.lineWidth = fx.big ? 6 * p : 4 * p;
      drawPath(fx.pts);

      // Crisp concert starburst halo at impact point (tuned so overlapping Act 3 bolts don't blow out!)
      const bx = fx.x;
      const by = fx.y;
      const burstR = (fx.big ? 110 : 80) * (1.2 - p * 0.25);
      const burstG = ctx.createRadialGradient(bx, by, 4, bx, by, burstR);
      burstG.addColorStop(0, 'rgba(255,255,255,0.42)');
      burstG.addColorStop(0.38, fx.colors[0]);
      burstG.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = p * 0.34;
      ctx.fillStyle = burstG;
      ctx.beginPath();
      ctx.arc(bx, by, burstR, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = p * 0.48;
      ctx.fillStyle = fx.colors[0];
      for (let s = 0; s < 4; s++) {
        const ang = (s * Math.PI) / 4 + (1 - p) * 0.45;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(ang);
        const len = (fx.big ? 165 : 125) * (1.15 - p * 0.28);
        ctx.fillRect(-3.5, -len * 0.5, 7, len);
        ctx.restore();
      }
      // Glowing neon Taylor Swift heart pop at bolt impact!
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.globalAlpha = Math.min(0.88, p * 1.1);
      ctx.translate(bx, by - 40);
      const hs = (fx.big ? 1.45 : 1.0) * (1.2 - p * 0.25);
      ctx.scale(hs, hs);
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.bezierCurveTo(-24, -4, -24, -24, 0, -10);
      ctx.bezierCurveTo(24, -24, 24, -4, 0, 14);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    } else if (fx.kind === 'musicNote') {
      ctx.globalAlpha = Math.min(1, p * 1.4);
      ctx.translate(fx.x, fx.y);
      ctx.rotate(Math.sin((1 - p) * 8) * 0.22);
      ctx.font = `900 ${fx.size || 32}px "Russo One", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(30, 8, 56, 0.85)';
      ctx.strokeText(fx.glyph || '♪', 0, 0);
      ctx.fillStyle = fx.color || '#fde047';
      ctx.fillText(fx.glyph || '♪', 0, 0);
    } else if (fx.kind === 'laserSwoosh') {
      // Blazing Street Fighter crimson lightsaber diagonal slash swoosh!
      ctx.translate(fx.x, fx.y);
      ctx.rotate(fx.ang);
      ctx.globalAlpha = p;
      const rad = fx.r * (0.85 + (1 - p) * 0.45);
      // Outer crimson energy crescent
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 26 * p;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, rad * 0.72, -1.15, 0.95);
      ctx.stroke();
      // Crisp white plasma inner flash
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 9 * p;
      ctx.beginPath();
      ctx.arc(0, 0, rad * 0.72, -1.05, 0.85);
      ctx.stroke();
      // Cross laser flare streak!
      ctx.strokeStyle = '#fca5a5';
      ctx.lineWidth = 5 * p;
      ctx.beginPath();
      ctx.moveTo(-rad, 0);
      ctx.lineTo(rad, 0);
      ctx.stroke();
    } else if (fx.kind === 'millWave') {
      // Radial close-range melee sonic burst for 'MILL!!!' OR wide expanding wave for MILLWALL!!! Super!
      const prog = 1 - p;
      const rad = fx.r + (fx.maxR - fx.r) * prog;
      const travel = fx.travel ?? (fx.big ? 210 : 0);
      ctx.translate(fx.x + fx.facing * (prog * travel), fx.y);
      ctx.globalAlpha = Math.min(1, p * 1.45);
      // Triple concentric glowing electric-blue rings
      for (let k = 0; k < 3; k++) {
        const er = rad * (1 - k * 0.24);
        if (er <= 8) continue;
        ctx.strokeStyle = k === 0 ? '#1d4ed8' : k === 1 ? '#38bdf8' : '#e0f2fe';
        ctx.lineWidth = (fx.big ? 16 : 9) * p * (1 - k * 0.18);
        ctx.beginPath();
        if (fx.radial) {
          ctx.arc(0, 0, er, 0, Math.PI * 2);
        } else {
          ctx.ellipse(0, 0, er * 0.42, er * 0.92, 0, 0, Math.PI * 2);
        }
        ctx.stroke();
      }
      // Giant comic-book lettering (big on Super, compact tight burst on melee special!)
      if (fx.text && fx.big) {
        const fontSize = Math.round(86 * (0.9 + prog * 0.22));
        ctx.save();
        ctx.rotate(fx.facing * -0.07);
        ctx.font = `900 italic ${fontSize}px "Russo One", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 14;
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText(fx.text, 0, 0);
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#2563eb';
        ctx.strokeText(fx.text, 0, 0);
        ctx.fillStyle = '#e0f2fe';
        ctx.fillText(fx.text, 0, 0);
        ctx.restore();
      }
    } else if (fx.kind === 'hookReticle') {
      // Stylized rotating electric-blue target reticle + comic HOOKED! starburst badge!
      const tx = fx.target ? fx.target.x : fx.x;
      const ty = fx.target ? fx.target.y - 165 : fx.y;
      ctx.translate(tx, ty);
      ctx.globalAlpha = Math.min(1, p * 1.6);
      const rs = 52 + (1 - p) * 28;
      ctx.save();
      ctx.rotate((1 - p) * Math.PI * 1.5);
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(0, 0, rs, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#7dd3fc';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, rs, 0, Math.PI * 2);
      ctx.stroke();
      // Crosshair ticks
      for (let a = 0; a < 4; a++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(rs - 14, 0);
        ctx.lineTo(rs + 18, 0);
        ctx.stroke();
      }
      ctx.restore();
      // Comic HOOKED! starburst pill right above reticle
      ctx.save();
      ctx.translate(0, -rs - 26);
      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(-78, -22, 156, 44, 8);
      ctx.fill();
      ctx.stroke();
      ctx.font = '900 italic 28px "Russo One", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0f172a';
      ctx.fillText('HOOKED!', 0, 2);
      ctx.restore();
    } else if (fx.kind === 'transporterBeam') {
      ctx.translate(fx.x, fx.y);
      // Soft feathered cyan/violet Star Trek transporter beam (readable fighters & Poochon inside!)
      const p = Math.max(0, fx.life / fx.maxLife);
      const beamH = fx.tall ? 650 : 340;
      const bw = 72 + Math.sin(this.frameCount * 0.65) * 12;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // Horizontal feathered outer column (zero hard side edges!)
      const hGrad = ctx.createLinearGradient(-bw, 0, bw, 0);
      hGrad.addColorStop(0, 'rgba(168, 85, 247, 0)');
      hGrad.addColorStop(0.24, `rgba(168, 85, 247, ${0.32 * p})`);
      hGrad.addColorStop(0.5, `rgba(56, 189, 248, ${0.52 * p})`);
      hGrad.addColorStop(0.76, `rgba(168, 85, 247, ${0.32 * p})`);
      hGrad.addColorStop(1, 'rgba(168, 85, 247, 0)');
      ctx.fillStyle = hGrad;
      ctx.fillRect(-bw, -beamH, bw * 2, beamH);
      // Soft vertical fade mask near top
      const vCore = ctx.createLinearGradient(0, 0, 0, -beamH * 0.92);
      vCore.addColorStop(0, `rgba(224, 242, 254, ${0.34 * p})`);
      vCore.addColorStop(0.55, `rgba(125, 211, 252, ${0.22 * p})`);
      vCore.addColorStop(1, 'rgba(196, 181, 253, 0)');
      ctx.fillStyle = vCore;
      ctx.beginPath();
      ctx.ellipse(0, -beamH * 0.44, bw * 0.36, beamH * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();
      // Subtle horizontal scanline shimmer bands
      for (let r = 0; r < 6; r++) {
        const sy = -((r * 62 + this.frameCount * 11) % beamH);
        const fadeTop = Math.max(0, 1 + sy / beamH);
        ctx.strokeStyle = `rgba(224, 242, 254, ${0.38 * p * fadeTop})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, sy, bw * 0.62, 7, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Elliptical glowing transporter pad on floor
      const padGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, bw * 0.95);
      padGrad.addColorStop(0, `rgba(255, 255, 255, ${0.58 * p})`);
      padGrad.addColorStop(0.45, `rgba(56, 189, 248, ${0.42 * p})`);
      padGrad.addColorStop(1, 'rgba(168, 85, 247, 0)');
      ctx.fillStyle = padGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, bw * 0.95, 18, 0, 0, Math.PI * 2);
      ctx.fill();
      // Rising crystalline sparkle shards
      ctx.fillStyle = `rgba(255, 255, 255, ${0.85 * p})`;
      for (let s = 0; s < 14; s++) {
        const sx = Math.sin(s * 2.3 + this.frameCount * 0.35) * bw * 0.72;
        const sy = -((s * 39 + this.frameCount * 16) % beamH);
        ctx.fillRect(sx - 1.5, sy - 7, 3, 14);
      }
      ctx.restore();
    } else if (fx.kind === 'legoEnterprise') {
      ctx.translate(fx.x, fx.y);
      const ship = assets.getSfxImage('legoEnterprise');
      if (ship) {
        const elapsed = fx.maxLife - fx.life; // 0 .. 146
        if (elapsed < 20) {
          // Phase 1: Forming / materializing out of converging LEGO pieces + cyan shimmer!
          const t = elapsed / 20;
          const sc = 0.35 + t * 0.65;
          ctx.globalAlpha = t * (0.72 + Math.sin(this.frameCount * 1.4) * 0.25);
          ctx.scale(fx.facing * sc, sc);
          ctx.drawImage(ship, -260, -100, 520, 205);
        } else if (elapsed < 82) {
          // Phase 2: Hovering & flashing bright white/cyan on each orbital phaser attack pulse!
          const bob = Math.sin(this.frameCount * 0.16) * 8;
          const isPulse = elapsed >= 24 && (elapsed % 8 < 3);
          ctx.translate(0, bob);
          ctx.scale(fx.facing, 1);
          ctx.drawImage(ship, -260, -100, 520, 205);
          if (isPulse) {
            // Bright saucer emitter flash
            const sg = ctx.createRadialGradient(120, 44, 4, 120, 44, 46);
            sg.addColorStop(0, 'rgba(255,255,255,0.95)');
            sg.addColorStop(0.5, 'rgba(251,191,36,0.65)');
            sg.addColorStop(1, 'rgba(56,189,248,0)');
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(120, 44, 46, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (elapsed < 112) {
          // Phase 3: WARP POWER-UP! Holds dead in place shaking violently with glowing cyan nacelles & converging warp aura!
          const wt = (elapsed - 82) / 30;
          const amp = 2 + wt * 11;
          const sx = (Math.random() - 0.5) * amp * 2;
          const sy = (Math.random() - 0.5) * amp * 1.6;
          ctx.translate(sx, sy);
          // Massive cyan warp aura behind ship
          const wg = ctx.createRadialGradient(0, 0, 25, 0, 0, 260 + wt * 120);
          wg.addColorStop(0, `rgba(255, 255, 255, ${0.42 + wt * 0.42})`);
          wg.addColorStop(0.45, `rgba(56, 189, 248, ${0.48 + wt * 0.35})`);
          wg.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = wg;
          ctx.beginPath();
          ctx.ellipse(0, 0, 320 + wt * 160, 120 + wt * 40, 0, 0, Math.PI * 2);
          ctx.fill();
          // Nacelle flares & ship stretched slightly
          ctx.save();
          ctx.scale(fx.facing * (1 + wt * 0.14), 1 - wt * 0.08);
          ctx.drawImage(ship, -260, -100, 520, 205);
          ctx.restore();
          // Bright horizontal warp-charge flare streaks across the ship
          ctx.strokeStyle = `rgba(224, 242, 254, ${0.5 + wt * 0.48})`;
          ctx.lineWidth = 3 + wt * 6;
          ctx.beginPath();
          ctx.moveTo(-360 - wt * 220, -28);
          ctx.lineTo(360 + wt * 220, -28);
          ctx.stroke();
        } else if (elapsed < 120) {
          // Phase 4: Blinding horizontal ENERGIZED LIGHT-STREAK flashing forward at warp speed!
          const st = (elapsed - 112) / 8;
          const fade = 1 - st * 0.25;
          const len = 1400;
          const lg = ctx.createLinearGradient(-fx.facing * 260, 0, fx.facing * len, 0);
          lg.addColorStop(0, 'rgba(56, 189, 248, 0)');
          lg.addColorStop(0.22, `rgba(56, 189, 248, ${0.95 * fade})`);
          lg.addColorStop(0.55, `rgba(255, 255, 255, ${1.0 * fade})`);
          lg.addColorStop(1, 'rgba(224, 242, 254, 0)');
          ctx.fillStyle = lg;
          ctx.fillRect(-fx.facing * 260, -28 * (1 - st * 0.4), fx.facing * (len + 260), 56 * (1 - st * 0.4));
          // Razor-sharp white-hot core line
          ctx.fillStyle = `rgba(255, 255, 255, ${fade})`;
          ctx.fillRect(-fx.facing * 320, -9 * (1 - st * 0.35), fx.facing * (len + 460), 18 * (1 - st * 0.35));
          // Central blinding star flash
          const fg = ctx.createRadialGradient(0, 0, 8, 0, 0, 220 * (1 - st * 0.3));
          fg.addColorStop(0, 'rgba(255,255,255,1)');
          fg.addColorStop(0.4, 'rgba(56,189,248,0.85)');
          fg.addColorStop(1, 'rgba(56,189,248,0)');
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(0, 0, 220 * (1 - st * 0.3), 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Phase 5: Lingering glowing cyan warp cloud while 56 LEGO bricks rain down!
          const dt = (elapsed - 120) / 26;
          const alpha = Math.max(0, 1 - dt);
          const rad = 180 + dt * 160;
          const cg = ctx.createRadialGradient(0, 0, 10, 0, 0, rad);
          cg.addColorStop(0, `rgba(224, 242, 254, ${0.72 * alpha})`);
          cg.addColorStop(0.5, `rgba(56, 189, 248, ${0.42 * alpha})`);
          cg.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.arc(0, 0, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (fx.kind === 'orbitalPhaser') {
      ctx.translate(fx.x, fx.y);
      const p = Math.max(0, fx.life / fx.maxLife);
      const dx = fx.ex - fx.x;
      const dy = fx.ey - fx.y;
      ctx.lineCap = 'round';
      // Wide blazing outer orange-gold phaser sheath
      ctx.strokeStyle = `rgba(251, 146, 60, ${0.72 * p})`;
      ctx.lineWidth = 42 * p + 12;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(dx, dy);
      ctx.stroke();
      // Electric cyan mid halo
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.78 * p})`;
      ctx.lineWidth = 22 * p + 6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(dx, dy);
      ctx.stroke();
      // Blinding white-hot core beam
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.95 * p})`;
      ctx.lineWidth = 10 * p + 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(dx, dy);
      ctx.stroke();
      // Scorching floor flare burst
      const fg = ctx.createRadialGradient(dx, dy - 6, 6, dx, dy - 6, 78);
      fg.addColorStop(0, `rgba(255, 255, 255, ${0.9 * p})`);
      fg.addColorStop(0.45, `rgba(251, 191, 36, ${0.65 * p})`);
      fg.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(dx, dy - 6, 78, 0, Math.PI * 2);
      ctx.fill();
    } else if (fx.kind === 'andrewEntAssembly') {
      const strip = assets.getSfxImage('andrewEntAssembly');
      if (strip) {
        const elapsed = fx.maxLife - fx.life; // 0 .. ~162 (mf 40 -> 202)
        let fi = 0;
        let shake = 0;
        if (elapsed < 72) {
          // Tornado vortex -> bricks snapping together into Enterprise (frames 0..7)
          fi = Math.min(7, Math.floor((elapsed / 72) * 8));
        } else if (elapsed < 136) {
          // Golden power-up -> bow phaser charging/firing (frames 8..11)
          fi = 8 + Math.min(3, Math.floor(((elapsed - 72) / 64) * 4));
        } else {
          // Violent warp-charge shaking & cyan nacelle flare (frames 12..15)
          const wt = Math.min(1, (elapsed - 136) / 28);
          fi = 12 + Math.min(3, Math.floor(wt * 4));
          shake = 3 + wt * 11;
        }
        const bob = Math.sin(this.frameCount * 0.14) * (elapsed < 136 ? 7 : 2);
        const jx = shake ? (Math.random() - 0.5) * shake * 2 : 0;
        const jy = shake ? (Math.random() - 0.5) * shake * 1.5 : 0;
        ctx.translate(fx.x + jx, fx.y + bob + jy);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -210, -210, 420, 420);
      }
    } else if (fx.kind === 'andrewPhaserBeam') {
      const strip = assets.getSfxImage('andrewPhaserBeam');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        const dx = fx.ex - fx.x;
        const dy = fx.ey - fx.y;
        const dist = Math.max(120, Math.hypot(dx, dy));
        const ang = Math.atan2(dy, dx);
        const midX = (fx.x + fx.ex) * 0.5;
        const midY = (fx.y + fx.ey) * 0.5;
        ctx.translate(midX, midY);
        ctx.rotate(ang - Math.PI / 4);
        const size = dist * 1.06;
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -size * 0.5, -size * 0.5, size, size);
      }
    } else if (fx.kind === 'andrewWarpStreak') {
      const strip = assets.getSfxImage('andrewWarpStreak');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(13, Math.floor(p * 14));
        const tx = fx.ex ?? (fx.x + (fx.facing || 1) * 420);
        const ty = fx.ey ?? (fx.y + 220);
        const dx = tx - fx.x;
        const dy = ty - fx.y;
        const dist = Math.max(220, Math.hypot(dx, dy));
        const ang = Math.atan2(dy, dx);
        const midX = (fx.x + tx) * 0.5;
        const midY = (fx.y + ty) * 0.5;
        // Raw strip naturally points LEFT -> RIGHT (+X), so rotating directly by atan2(dy, dx) points straight at the opponent!
        const drawW = Math.max(680, dist * 1.95);
        const drawH = drawW * (223 / 300) * 0.62;
        ctx.translate(midX, midY);
        ctx.rotate(ang);
        ctx.drawImage(strip, fi * 300, 0, 300, 223, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      }
    } else if (fx.kind === 'andrewLegoEruption') {
      const strip = assets.getSfxImage('andrewLegoEruption');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.translate(fx.x, fx.y);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -215, -215, 430, 430);
      }
    } else if (fx.kind === 'paulFlingSwoosh') {
      const strip = assets.getSfxImage('paulFlingSwoosh');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.globalAlpha = 0.92;
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -210, -185, 420, 380);
      }
    } else if (fx.kind === 'paulSportsArc' || fx.kind === 'paulNostalgiaArc') {
      const key = fx.kind === 'paulSportsArc' ? 'paulSportsArc' : 'paulNostalgiaArc';
      const strip = assets.getSfxImage(key);
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        // Rise smoothly upward & forward out of the open burgundy suitcase!
        ctx.translate(fx.x + fx.facing * p * 145, fx.y - p * 105);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -145, -145, 290, 290);
      }
    } else if (fx.kind === 'paulHeldBarrel') {
      const strip = assets.getSfxImage('paulBeerBarrel');
      const ow = fx.owner;
      if (strip && ow) {
        const mf = ow.moveFrame;
        let bx = ow.x - ow.facing * 114;
        let by = ow.y - 98;
        let bsc = 0.56;
        let jitter = 0;
        if (mf < 182) {
          // Straining gripping barrel inside open suitcase (shaking hard!)
          const t = Math.max(0, (mf - 152) / 30);
          by = ow.y - (86 + t * 24);
          bsc = 0.50 + t * 0.12;
          jitter = 2 + t * 5;
        } else {
          // Rising straight up from suitcase into Paul's raised hands overhead (04[0..6])!
          const t = Math.max(0, Math.min(1, (mf - 182) / 22));
          bx = ow.x + ow.facing * (-110 + t * 124);
          by = ow.y - (110 + t * 224);
          bsc = 0.64 + t * 0.24;
          jitter = (1 - t) * 4;
        }
        const jx = jitter ? (Math.random() - 0.5) * jitter * 2 : 0;
        const jy = jitter ? (Math.random() - 0.5) * jitter * 1.6 : 0;
        const sz = 166 * bsc;
        ctx.translate(bx + jx, by + jy);
        ctx.scale(ow.facing, 1);
        ctx.drawImage(strip, 0, 0, 256, 256, -sz * 0.5, -sz * 0.5, sz, sz);
      }
    } else if (fx.kind === 'paulBarrelImpact') {
      const strip = assets.getSfxImage('paulBarrelImpact');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -240, -240, 480, 480);
      }
    } else if (fx.kind === 'cathSoapWave') {
      const strip = assets.getSfxImage('cathSoapWave');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -150, -150, 300, 300);
      }
    } else if (fx.kind === 'cathHaloShield') {
      const strip = assets.getSfxImage('cathHaloShield');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.globalAlpha = 0.88;
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -195, -210, 390, 390);
      }
    } else if (fx.kind === 'cathF1Car') {
      const strip = assets.getSfxImage('cathF1CarSide');
      const ow = fx.owner;
      if (strip && ow && !fx.hide) {
        const elapsed = fx.maxLife - fx.life; // 0..328
        let fi = 4;
        let sx = 1.0;
        let shakeY = 0;
        if (elapsed < 42) {
          // F00..F03: Braking skid smoke & glowing orange brake discs!
          fi = Math.min(3, Math.floor((elapsed / 42) * 4));
        } else if (elapsed < 164) {
          // F04..F06: Crisp settled Mercedes F1 pit-stop car!
          fi = 4 + (Math.floor((elapsed - 42) / 14) % 3);
        } else if (elapsed < 194) {
          // F07..F09: Rear tyre burnout Petronas-teal & fiery orange smoke!
          fi = 7 + (Math.floor((elapsed - 164) / 4) % 3);
          shakeY = (Math.random() - 0.5) * 4;
        } else {
          // Pure crisp unwarped F10 frame with sleek tapered rear exhaust flames (no F9 crop edge or nose blur!)
          sx = 1.0;
          fi = 10;
        }
        ctx.translate(fx.x, fx.y + shakeY);
        ctx.scale(fx.facing * sx, 1);
        // 512x200 cell at 2.60x scale -> cockpit center x=330, tyres dead flush at y=186!
        ctx.drawImage(strip, fi * 512, 0, 512, 200, -858, -484, 1331, 520);
      }
    } else if (fx.kind === 'cathPitCrew') {
      const strip = assets.getSfxImage('cathPitCrew');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        // Full-scale adult 330x330 kneeling mechanic aligned cleanly to the F1 front/rear tyres!
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -165, -299, 330, 330);
      }
    } else if (fx.kind === 'cathPitVfx') {
      const strip = assets.getSfxImage('cathPitVfx');
      if (strip && (fx.phase === 'smoke' || fx.phase === 'exhaust')) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = fx.phase === 'smoke' ? Math.min(5, Math.floor(p * 6)) : 6 + Math.min(5, Math.floor(p * 6));
        const dw = 420;
        const dh = 314;
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 300, 0, 300, 224, -dw * 0.5, -dh * 0.85, dw, dh);
      }
    } else if (fx.kind === 'sebLaser') {
      const strip = assets.getSfxImage('sebLaser');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(13, Math.floor(p * 14));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        // Beam flare starts at raw x=40/320, y=90/180 -> (-90, -92) anchors flare right on lens!
        ctx.drawImage(strip, fi * 320, 0, 320, 180, -90, -92, 720, 184);
      }
    } else if (fx.kind === 'sebSandBlast') {
      const strip = assets.getSfxImage('sebSandBlast');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 280, 0, 280, 220, -170, -150, 360, 280);
      }
    } else if (fx.kind === 'sebUltLaser') {
      const strip = assets.getSfxImage('sebUltLaser');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        if (fi <= 2) {
          // Hairline red rangefinder lock sight from lens directly to opponent target reticle!
          const tx = fx.tx ?? (fx.x + fx.facing * 420);
          const ty = fx.ty ?? fx.y;
          ctx.save();
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.88)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(fx.x, fx.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(fx.x, fx.y);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.restore();
          ctx.translate(tx, ty);
          ctx.drawImage(strip, fi * 320, 0, 320, 180, -140, -79, 280, 158);
        } else {
          ctx.translate(fx.x, fx.y);
          ctx.scale(fx.facing, 1);
          const tx = fx.tx ?? (fx.x + fx.facing * 420);
          const ty = fx.ty ?? fx.y;
          const aimAng = Math.max(-0.35, Math.min(0.35, Math.atan2(ty - fx.y, Math.max(40, (tx - fx.x) * fx.facing))));
          ctx.rotate(aimAng);
          // Beam origin sits at raw x=20/320, y=90/180 -> (-51, -95) anchors flare right on lens!
          ctx.drawImage(strip, fi * 320, 0, 320, 180, -51, -95, 820, 190);
        }
      }
    } else if (fx.kind === 'sebUltAura') {
      const strip = assets.getSfxImage('sebUltAura');
      if (strip) {
        const elapsed = fx.maxLife - fx.life;
        const fi = 1 + (Math.floor(elapsed / 4) % 8);
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.globalAlpha = fx.life < 16 ? (fx.life / 16) : 0.92;
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -210, -215, 420, 420);
      }
    } else if (fx.kind === 'sebBallVolley') {
      const strip = assets.getSfxImage('sebBallVolley');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 240, 0, 240, 180, -155, -116, 310, 232);
      }
    } else if (fx.kind === 'sebGolfBuggy') {
      const strip = assets.getSfxImage('sebGolfBuggy');
      if (strip) {
        const fi = Math.floor(this.frameCount * 0.42) % 12;
        ctx.translate(fx.x, fx.y);
        // Raw strip faces LEFT -> mirror with -fx.facing so headlights always drive forward!
        ctx.scale(-fx.facing, 1);
        // Bottom tyre contact sits at raw y=232/260 -> 480x390 at (-240, -348) puts tyres dead flush on floorY!
        ctx.drawImage(strip, fi * 320, 0, 320, 260, -240, -348, 480, 390);
      }
    } else if (fx.kind === 'sebTurfDust') {
      const strip = assets.getSfxImage('sebTurfDust');
      if (strip) {
        const fi = Math.floor(this.frameCount * 0.4) % 12;
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 280, 0, 280, 220, -180, -206, 360, 284);
      }
    } else if (fx.kind === 'ameliaFlourBurst') {
      const strip = assets.getSfxImage('ameliaFlourBurst');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.globalAlpha = fx.life < 12 ? fx.life / 12 : 0.94;
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -185, -185, 370, 370);
      }
    } else if (fx.kind === 'ameliaHairdryerWind') {
      // Pure crisp pressurized cartoon wind-blast cone (replaces old blonde-hair sprite!)
      const p = Math.max(0, Math.min(1, 1 - fx.life / fx.maxLife));
      const fade = p < 0.16 ? p / 0.16 : p > 0.70 ? Math.max(0, (1 - p) / 0.30) : 1;
      const reach = 120 + Math.min(1, p * 2.1) * 320;
      ctx.translate(fx.x, fx.y);
      ctx.scale(fx.facing, 1);

      // 1) Translucent tapered wind-jet core cone widening outward from nozzle mouth
      const coneG = ctx.createLinearGradient(0, 0, reach, 0);
      coneG.addColorStop(0, `rgba(255, 255, 255, ${0.88 * fade})`);
      coneG.addColorStop(0.28, `rgba(186, 230, 253, ${0.62 * fade})`);
      coneG.addColorStop(0.72, `rgba(244, 114, 182, ${0.28 * fade})`);
      coneG.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = coneG;
      ctx.beginPath();
      ctx.moveTo(-4, -12);
      ctx.lineTo(reach, -108);
      ctx.lineTo(reach, 108);
      ctx.lineTo(-4, 12);
      ctx.closePath();
      ctx.fill();

      // 2) Bright nozzle exit puff right on the barrel tip
      const mGlow = ctx.createRadialGradient(8, 0, 2, 8, 0, 40);
      mGlow.addColorStop(0, `rgba(255, 255, 255, ${0.95 * fade})`);
      mGlow.addColorStop(0.55, `rgba(125, 211, 252, ${0.55 * fade})`);
      mGlow.addColorStop(1, 'rgba(125, 211, 252, 0)');
      ctx.fillStyle = mGlow;
      ctx.beginPath();
      ctx.arc(8, 0, 40, 0, Math.PI * 2);
      ctx.fill();

      // 3) 4 pressurized expanding sonic wind rings shooting forward!
      ctx.lineCap = 'round';
      for (let r = 0; r < 4; r++) {
        const rp = (p * 1.45 + r * 0.25) % 1;
        const rx = 22 + rp * 340;
        const ry = 20 + rp * 92;
        const ra = (1 - rp) * fade;
        ctx.strokeStyle = r % 2 === 0
          ? `rgba(255, 255, 255, ${0.92 * ra})`
          : `rgba(125, 211, 252, ${0.82 * ra})`;
        ctx.lineWidth = (7.5 - rp * 3.5);
        ctx.beginPath();
        ctx.ellipse(rx, 0, 12 + rp * 18, ry, 0, -Math.PI * 0.86, Math.PI * 0.86);
        ctx.stroke();
      }

      // 4) 10 crisp whipping gust-stream velocity lines radiating from nozzle
      for (let i = 0; i < 10; i++) {
        const frac = (i / 9) * 2 - 1; // -1..+1 fan angle
        const startT = (p * 2.2 + (i * 0.19)) % 0.65;
        const x0 = 12 + startT * 180;
        const len = 72 + (i % 3) * 44;
        const x1 = Math.min(reach + 35, x0 + len);
        const y0 = frac * (10 + startT * 52);
        const y1 = frac * (24 + (x1 / 380) * 98);
        const wobble = Math.sin(this.frameCount * 0.8 + i * 1.7) * 9;
        ctx.strokeStyle = i % 3 === 0
          ? `rgba(255, 255, 255, ${0.92 * fade})`
          : i % 3 === 1
            ? `rgba(125, 211, 252, ${0.84 * fade})`
            : `rgba(249, 168, 212, ${0.72 * fade})`;
        ctx.lineWidth = i % 3 === 0 ? 4.2 : 2.8;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5 + wobble, x1, y1);
        ctx.stroke();
      }
    } else if (fx.kind === 'ameliaBlender') {
      const strip = assets.getSfxImage('ameliaBlender');
      if (strip) {
        const elapsed = fx.maxLife - fx.life; // 0..344
        let fi = 0;
        let bx = fx.x ?? fx.landX;
        let by = fx.y;
        let shakeX = 0;
        let shakeY = 0;
        let tilt = fx.tilt || 0;
        if (elapsed < 12) {
          // F0..F3 tumble arc from Amelia's hands to floor in front of her
          const t = elapsed / 12;
          fi = Math.min(3, Math.floor(t * 4));
          bx = fx.startX + (fx.landX - fx.startX) * t;
          by = fx.startY + (fx.y - fx.startY) * t - Math.sin(t * Math.PI) * 105;
          tilt = 0;
        } else if (elapsed < 22) {
          // F4..F7 landing skid knockback & rev-up!
          fi = 4 + Math.min(3, Math.floor(((elapsed - 12) / 10) * 4));
          tilt = 0;
        } else {
          // LOOP end frames F8..F11 violently while the giant batter tornado rockets out of the jar!
          fi = 8 + (Math.floor((elapsed - 22) / 3) % 4);
          const amp = fx.roaring ? 4.8 : 2.6;
          shakeX = Math.sin(this.frameCount * 1.45) * amp;
          shakeY = Math.cos(this.frameCount * 1.85) * (fx.roaring ? 2.8 : 1.0);
        }
        ctx.translate(bx + shakeX, by + shakeY);
        if (tilt) ctx.rotate(tilt);
        // Frothy pink-white swirling eruption glow right at the blender jar rim while roaring!
        if (fx.roaring) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          const jGlow = ctx.createRadialGradient(0, -148, 8, 0, -148, 92);
          jGlow.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
          jGlow.addColorStop(0.45, 'rgba(244, 114, 182, 0.52)');
          jGlow.addColorStop(1, 'rgba(244, 114, 182, 0)');
          ctx.fillStyle = jGlow;
          ctx.beginPath();
          ctx.arc(0, -148, 92, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.scale(fx.facing, 1);
        // Exact body-center (107px) and floor-flush base (213px) in 220x240 cell at 0.875x!
        ctx.drawImage(strip, fi * 220, 0, 220, 240, -94, -186, 192, 210);
      }
    } else if (fx.kind === 'ameliaTornado') {
      const strip = assets.getSfxImage('ameliaTornado');
      if (strip) {
        const elapsed = fx.maxLife - fx.life; // 0..304 (~5.0 seconds!)
        let fi = 0;
        let growY = 1.0;
        let growX = 1.0;
        if (elapsed < 14) {
          // F0..F2 erupt fiercely upward straight out of the lidless blender jar!
          const t = elapsed / 14;
          fi = Math.min(2, Math.floor(t * 3));
          growX = 0.65 + 0.35 * t;
          growY = 0.6 + 0.4 * t;
        } else if (elapsed < fx.maxLife - 16) {
          // LOOP middle frames F3..F9 at high speed for the tornado!
          fi = 3 + (Math.floor((elapsed - 14) / 3) % 7);
        } else {
          // F9..F11 thin & disperse upward
          const d = (elapsed - (fx.maxLife - 16)) / 16;
          fi = 9 + Math.min(2, Math.floor(d * 3));
          growX = 1.0 - 0.18 * d;
        }
        const bFx = fx.owner ? this.superEffects.find((e) => e.kind === 'ameliaBlender' && e.owner === fx.owner) : null;
        const bTilt = bFx?.tilt || 0;
        const sway = Math.sin(this.frameCount * 0.28) * 0.03 + bTilt * 0.45;
        // Anchor tornado spout directly inside the tilted blender jar mouth (~floorY - 134px), towering to the ceiling!
        ctx.translate(fx.x + Math.sin(bTilt) * 140, fx.y - 134);
        ctx.rotate(sway);
        ctx.scale(fx.facing * growX, growY);
        ctx.drawImage(strip, fi * 280, 0, 280, 320, -265, -552, 530, 605);
      }
    } else if (fx.kind === 'ameliaCakeComet') {
      const strip = assets.getSfxImage('ameliaCakeComet');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        const fallT = Math.min(1, p / 0.85);
        const ease = fallT * fallT;
        const cx = fx.startX + (fx.endX - fx.startX) * ease;
        const cy = fx.startY + (fx.endY - fx.startY) * ease;
        ctx.translate(cx, cy);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 340, 0, 340, 300, -340, -300, 680, 600);
      }
    } else if (fx.kind === 'ameliaCreamBlast') {
      const strip = assets.getSfxImage('ameliaCreamBlast');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing, 1);
        ctx.drawImage(strip, fi * 320, 0, 320, 300, -280, -260, 560, 520);
      }
    } else if (fx.kind === 'poochonPopup') {
      ctx.translate(fx.x, fx.y);
      const dog = assets.getSfxImage('poochonDog');
      if (dog) {
        const p = fx.life / fx.maxLife;
        const hop = Math.abs(Math.sin(this.frameCount * 0.34)) * 16;
        ctx.globalAlpha = p < 0.18 ? p / 0.18 : 1;
        ctx.scale(fx.facing, 1);
        ctx.drawImage(dog, -68, -162 - hop, 136, 160);
      }
    } else if (fx.kind === 'passportStamp') {
      // Giant tilted rubber airport passport ink stamp ("BOARDED!" / "DELAYED!" / EX "DENIED!")
      const age = fx.maxLife - fx.life;
      const slam = age < 4 ? (1.55 - age * 0.14) : 1.0;
      const alpha = fx.life < 12 ? (fx.life / 12) : 0.94;
      const col = fx.color || '#dc2626';
      ctx.translate(fx.x, fx.y);
      ctx.rotate(fx.angle || -0.14);
      ctx.scale(slam, slam);
      ctx.globalAlpha = Math.max(0, alpha);
      // Soft cream backing halo so ink reads sharply over any stage
      ctx.fillStyle = fx.isEX ? 'rgba(254, 240, 138, 0.22)' : 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.arc(0, 0, 68, 0, Math.PI * 2);
      ctx.fill();
      // Outer thick ink ring + inner ring
      ctx.strokeStyle = col;
      ctx.lineWidth = fx.isEX ? 9 : 7;
      ctx.beginPath();
      ctx.arc(0, 0, 64, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // Center banner bar
      ctx.fillStyle = fx.isEX ? '#7f1d1d' : '#ffffff';
      ctx.strokeStyle = col;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(-78, -22, 156, 44, 6);
      ctx.fill();
      ctx.stroke();
      // Bold stamped label
      ctx.font = '900 28px "Impact", "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = fx.isEX ? '#fde047' : col;
      ctx.fillText(fx.label || 'BOARDED!', 0, 1);
      // Tiny top/bottom stamp details
      ctx.font = '800 11px "Arial Black", sans-serif';
      ctx.fillStyle = fx.isEX ? '#fde047' : col;
      ctx.fillText('★ PASSPORT ★', 0, -34);
      ctx.fillText(fx.isEX ? 'REFLECT!' : 'CUSTOMS OK', 0, 35);
    } else if (fx.kind === 'matIgnitionFlare') {
      const strip = assets.getSfxImage('matIgnitionFlare');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing || 1, 1);
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -210, -210, 420, 420);
      }
    } else if (fx.kind === 'matSaberRibbons') {
      const strip = assets.getSfxImage('matSaberRibbons');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(15, Math.floor(p * 16));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing || 1, 1);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.86 * (fx.alphaScale ?? 1);
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -205, -205, 410, 410);
      }
    } else if (fx.kind === 'matDiveStreaks') {
      const strip = assets.getSfxImage('matDiveStreaks');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(11, Math.floor(p * 12));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing || 1, 1);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.92;
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -230, -195, 460, 390);
      }
    } else if (fx.kind === 'matDeactSmoke') {
      const strip = assets.getSfxImage('matDeactSmoke');
      if (strip) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const fi = Math.min(10, Math.floor(p * 11));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing || 1, 1);
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(strip, fi * 256, 0, 256, 256, -155, -155, 310, 310);
      }
    } else if (fx.kind === 'saberBarrage') {
      const img = assets.getSfxImage('saberBarrageSlash');
      if (img) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const sz = (fx.size || 460) * (0.86 + p * 0.30);
        const h = sz * (img.height / Math.max(1, img.width));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing || 1, 1);
        ctx.rotate((fx.angle || 0) + p * 0.14);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.max(0, (1 - p) * 0.92 * (fx.alphaScale ?? 1));
        ctx.drawImage(img, -sz * 0.5, -h * 0.5, sz, h);
      }
    } else if (fx.kind === 'powerAuraBurst') {
      const img = assets.getSfxImage('powerAuraBurst');
      if (img) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const sz = (fx.size || 380) * (0.62 + p * 0.58);
        ctx.translate(fx.x, fx.y);
        ctx.rotate(p * 0.25);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.max(0, (1 - p) * 0.92 * (fx.alphaScale ?? 1));
        if (fx.hue !== undefined) {
          const hg = ctx.createRadialGradient(0, 0, sz * 0.08, 0, 0, sz * 0.52);
          hg.addColorStop(0, `hsla(${Math.round(fx.hue)}, 95%, 70%, 0.42)`);
          hg.addColorStop(1, `hsla(${Math.round(fx.hue)}, 95%, 55%, 0)`);
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(0, 0, sz * 0.52, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.drawImage(img, -sz * 0.5, -sz * 0.5, sz, sz);
      }
    } else if (fx.kind === 'sonicBoomWave') {
      const img = assets.getSfxImage('sonicBoomWave');
      if (img) {
        const p = Math.max(0, 1 - fx.life / fx.maxLife);
        const sz = (fx.size || 380) * (0.68 + p * 0.52);
        const h = sz * (img.height / Math.max(1, img.width));
        ctx.translate(fx.x + (fx.facing || 1) * (p * 70), fx.y);
        ctx.scale(fx.facing || 1, 1);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.max(0, (1 - p) * 0.95 * (fx.alphaScale ?? 1));
        if (fx.hue !== undefined) {
          const hg = ctx.createRadialGradient(0, 0, h * 0.1, 0, 0, sz * 0.46);
          hg.addColorStop(0, `hsla(${Math.round(fx.hue)}, 92%, 72%, 0.36)`);
          hg.addColorStop(1, `hsla(${Math.round(fx.hue)}, 92%, 55%, 0)`);
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(0, 0, sz * 0.46, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.drawImage(img, -sz * 0.45, -h * 0.5, sz, h);
      }
    } else if (fx.kind === 'optionalVfx') {
      const img = assets.getSfxImage(fx.key);
      if (img && img.naturalWidth > 0) {
        const p = Math.max(0, Math.min(0.999, 1 - fx.life / Math.max(1, fx.maxLife)));
        const sz = (fx.size || 220) * (fx.grow ? (0.72 + p * 0.55) : (0.85 + p * 0.30));
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing || 1, 1);
        if (fx.angle) ctx.rotate(fx.angle);
        if (fx.additive !== false) ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.max(0, (1 - p) * (fx.alpha ?? 0.92));
        // Auto-detect horizontal strip (aspect >= 2.5) vs single radial/burst sprite
        if (img.width >= img.height * 2.5 && !fx.singleImage) {
          const frames = fx.frames || Math.max(1, Math.round(img.width / Math.max(1, img.height)));
          const cw = img.width / frames;
          const fi = Math.min(frames - 1, Math.floor(p * frames));
          ctx.drawImage(img, fi * cw, 0, cw, img.height, -sz * 0.5, -sz * 0.5, sz, sz);
        } else {
          const h = sz * (img.height / Math.max(1, img.width));
          ctx.drawImage(img, -sz * 0.5, -h * 0.5, sz, h);
        }
      }
    } else if (fx.kind === 'fighterFxStrip') {
      const fAssets = assets.getFighterAssets(fx.fighterId);
      const img = fAssets?.images?.[fx.animKey];
      const meta = fAssets?.manifest?.animations?.[fx.animKey];
      if (img && meta) {
        const p = Math.max(0, Math.min(0.999, 1 - fx.life / fx.maxLife));
        const n = meta.frames || 1;
        const fi = Math.min(n - 1, Math.floor(p * n));
        const cw = meta.cellWidth || (img.width / n);
        const ch = meta.cellHeight || img.height;
        const cols = meta.cols || n;
        const sx = (fi % cols) * cw;
        const sy = Math.floor(fi / cols) * ch;
        const ax = meta.anchorX ?? cw * 0.5;
        const by = meta.baselineY ?? ch * 0.5;
        const sc = (fx.scale || 1) * GAME_CONFIG.drawScale;
        ctx.translate(fx.x, fx.y);
        ctx.scale(fx.facing || 1, 1);
        if (fx.additive) ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fx.alpha ?? 1;
        ctx.drawImage(img, sx, sy, cw, ch, -ax * sc, -by * sc, cw * sc, ch * sc);
      }
    }
    ctx.restore();
  }

  drawDebugBoxes(f) {
    const ctx = this.ctx;
    const pb = f.getPushbox();
    ctx.save();
    ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.7)';
    ctx.lineWidth = 2;
    ctx.fillRect(pb.x, pb.y, pb.w, pb.h);
    ctx.strokeRect(pb.x, pb.y, pb.w, pb.h);

    const hb = f.getHurtbox();
    if (hb) {
      ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.85)';
      ctx.fillRect(hb.x, hb.y, hb.w, hb.h);
      ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);
    }
    const atk = f.getHitbox();
    if (atk) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)';
      ctx.strokeStyle = 'rgba(248, 113, 113, 1)';
      ctx.lineWidth = 3;
      ctx.fillRect(atk.x, atk.y, atk.w, atk.h);
      ctx.strokeRect(atk.x, atk.y, atk.w, atk.h);
    }
    ctx.restore();
  }
}
