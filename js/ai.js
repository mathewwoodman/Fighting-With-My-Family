// Pro E-Sports Street Fighter-style CPU AI
// Features: optimal projectile zoning (backs up to throw safely!), footsies/shimmy,
// whiff punishing, corner awareness & side-switching throw escapes, hit-confirms,
// meaty okizeme pressure, sharp anti-airs, and spaced jump-in aerials.

import { GAME_CONFIG } from './data.js?v=20261226e';

export class FighterAI {
  constructor(difficulty = 'normal') {
    this.difficulty = difficulty; // 'easy' | 'normal' | 'hard' | 'demo'
    this.decisionTimer = 0;
    this.intent = 'footsie'; // 'approach' | 'retreat' | 'zone' | 'footsie' | 'shimmy' | 'pressure' | 'jumpIn' | 'crouch' | 'cornerEscape'
    this.jumpCooldown = 0;
    this.dodgeCooldown = 0;
    this.attackCooldown = 0;
    this.projCooldown = 0;
    this.footsieDir = 1; // alternates micro-walks during neutral dance
    this.comboStep = 0;
    this.chargeTimer = 0;
    this.chargeAction = null;
    this.movesUsed = new Set();
    this.showcaseCooldown = 0;
  }

  getParams() {
    switch (this.difficulty) {
      case 'easy':
        return {
          reactChance: 0.25,
          blockChance: 0.28,
          whiffPunishChance: 0.18,
          specialChance: 0.32,
          aggro: 0.45,
          comboChance: 0.28,
          antiAirChance: 0.25,
          throwChance: 0.16,
          zoneBias: 0.42,
          delay: 14,
        };
      case 'hard':
        return {
          reactChance: 0.88,
          blockChance: 0.84,
          whiffPunishChance: 0.78,
          specialChance: 0.68,
          aggro: 0.76,
          comboChance: 0.88,
          antiAirChance: 0.78,
          throwChance: 0.34,
          zoneBias: 0.62,
          delay: 5,
        };
      case 'demo':
        // Pro exhibition showcase: exciting, smart spacing, crisp punishes, zoning, aerials & throws!
        return {
          reactChance: 0.78,
          blockChance: 0.66,
          whiffPunishChance: 0.64,
          specialChance: 0.66,
          aggro: 0.72,
          comboChance: 0.76,
          antiAirChance: 0.60,
          throwChance: 0.30,
          zoneBias: 0.60,
          delay: 6,
        };
      case 'normal':
      default:
        return {
          reactChance: 0.56,
          blockChance: 0.56,
          whiffPunishChance: 0.44,
          specialChance: 0.52,
          aggro: 0.62,
          comboChance: 0.56,
          antiAirChance: 0.46,
          throwChance: 0.24,
          zoneBias: 0.54,
          delay: 8,
        };
    }
  }

  reset() {
    this.decisionTimer = 0;
    this.intent = 'footsie';
    this.jumpCooldown = 0;
    this.attackCooldown = 0;
    this.projCooldown = 0;
    this.footsieDir = 1;
    this.comboStep = 0;
    this.chargeTimer = 0;
    this.chargeAction = null;
    this.showcaseCooldown = 0;
    if (!this.movesUsed) this.movesUsed = new Set();
  }

  recordMove(out, me) {
    if (!this.movesUsed) this.movesUsed = new Set();
    if (out.action === 'super' && me.meter >= GAME_CONFIG.maxSuper) {
      this.movesUsed.add('super');
    } else if (out.action === 'throw') {
      this.movesUsed.add('throw');
    } else if (out.dash === 1) {
      this.movesUsed.add('dash_fwd');
    } else if (out.dash === -1) {
      this.movesUsed.add('dash_back');
    } else if (out.action === 's1') {
      if (out.dirs.up) this.movesUsed.add('sp_up');
      else if (out.dirs.down) this.movesUsed.add('sp_down');
      else if (out.dirs.forward || out.dirs.back) this.movesUsed.add('sp_side');
      else this.movesUsed.add('sp_neutral');
    } else if (!me.grounded && (out.action === 'hp' || out.action === 'hk' || out.action === 'lp' || out.action === 'lk')) {
      this.movesUsed.add('air_atk');
    } else if (me.grounded && out.holdHeavy && this.chargeTimer >= 54 && (out.action === 'hp' || out.action === 'hk')) {
      if (out.dirs.up) this.movesUsed.add('chg_up');
      else if (out.dirs.down) this.movesUsed.add('chg_down');
      else this.movesUsed.add('chg_fwd');
    }
  }

  pickShowcaseMove(me, opp, dist, iAmCornered, projectiles) {
    if (!this.movesUsed) this.movesUsed = new Set();
    const want = (k) => !this.movesUsed.has(k);
    const myProjActive = projectiles.some((pr) => pr.owner === me.slot);
    const out = {
      dirs: { up: false, down: false, forward: false, back: false },
      action: null,
      dash: 0,
      holdHeavy: false,
      ex: false,
      upTap: false,
      jumpTap: false,
      shield: false,
      shieldTap: false,
      downTap: false,
      leftTap: false,
      rightTap: false,
    };
    const isNeutralSpecial = (wantKey) => me.def.neutralSpecial === wantKey;
    const isSideSpecial = (wantKey) => me.def.sideSpecial === wantKey;

    if (want('super') && me.meter >= GAME_CONFIG.maxSuper && dist < 560) {
      out.action = 'super';
      this.attackCooldown = 48;
      return out;
    }
    if (want('throw') && me.grounded && opp.grounded && dist < 126) {
      out.action = 'throw';
      this.attackCooldown = 30;
      return out;
    }
    if (want('dash_fwd') && me.grounded && dist > 235) {
      out.dash = 1;
      this.attackCooldown = 22;
      return out;
    }
    if (want('dash_back') && me.grounded && !iAmCornered && dist < 340) {
      out.dash = -1;
      this.attackCooldown = 22;
      return out;
    }
    if (want('dodge_spot') && me.grounded && this.dodgeCooldown === 0 && dist < 290) {
      this.movesUsed.add('dodge_spot');
      out.shield = true; out.shieldTap = true; out.dirs.down = true; out.downTap = true;
      this.dodgeCooldown = 64; this.attackCooldown = 20;
      return out;
    }
    if (want('dodge_roll') && me.grounded && this.dodgeCooldown === 0 && dist > 130 && dist < 390) {
      this.movesUsed.add('dodge_roll');
      out.shield = true; out.shieldTap = true; out.dirs.forward = true;
      this.dodgeCooldown = 68; this.attackCooldown = 24;
      return out;
    }
    if (want('dodge_air') && !me.grounded && (me.airDodgeLeft ?? 1) > 0 && this.dodgeCooldown === 0) {
      this.movesUsed.add('dodge_air');
      out.shield = true; out.shieldTap = true; out.dirs.back = !iAmCornered; out.dirs.forward = iAmCornered;
      this.dodgeCooldown = 60; this.attackCooldown = 18;
      return out;
    }
    if (want('air_atk') && me.grounded && this.jumpCooldown === 0 && dist > 140 && dist < 410) {
      out.jumpTap = true;
      out.dirs.up = true;
      out.dirs.forward = dist > 180;
      this.jumpCooldown = 38;
      this.attackCooldown = 0;
      return out;
    }
    if (!me.grounded) return null;

    const candidates = [];
    if (want('sp_up') && dist < 320) candidates.push('sp_up');
    if (want('sp_down') && dist < 380) candidates.push('sp_down');
    if (want('sp_side') && dist < (isSideSpecial('special2') ? 540 : 420) && (!myProjActive || !isSideSpecial('special2'))) {
      candidates.push('sp_side');
    }
    if (want('sp_neutral') && dist < (isNeutralSpecial('special2') ? 560 : 320) && (!myProjActive || !isNeutralSpecial('special2'))) {
      candidates.push('sp_neutral');
    }
    if (want('chg_fwd') && dist >= 100 && dist < 340) candidates.push('chg_fwd');
    if (want('chg_up') && dist >= 85 && dist < 310) candidates.push('chg_up');
    if (want('chg_down') && dist >= 95 && dist < 310) candidates.push('chg_down');

    if (!candidates.length) return null;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (pick === 'sp_up') {
      out.dirs.up = true;
      out.action = 's1';
      this.attackCooldown = 34;
    } else if (pick === 'sp_down') {
      out.dirs.down = true;
      out.action = 's1';
      this.attackCooldown = 38;
    } else if (pick === 'sp_side') {
      out.dirs.forward = true;
      out.action = me.def.sideSpecial === 'special2' ? 's2' : 's1';
      this.attackCooldown = 36;
    } else if (pick === 'sp_neutral') {
      out.action = me.def.neutralSpecial === 'special2' ? 's2' : 's1';
      this.attackCooldown = 36;
    } else if (pick === 'chg_fwd' || pick === 'chg_up' || pick === 'chg_down') {
      const mv = pick === 'chg_fwd' ? 'hk' : 'hp';
      if (pick === 'chg_up') out.dirs.up = true;
      else if (pick === 'chg_down') out.dirs.down = true;
      else out.dirs.forward = true;
      out.action = mv;
      out.holdHeavy = true;
      this.chargeTimer = 56;
      this.chargeAction = mv;
      this.attackCooldown = 66;
    }
    return out;
  }

  // Returns the fighter's primary ranged projectile action ('s1' | 's2' | 'down' | null)
  getProjectileAction(id) {
    if (id === 'britt' || id === 'catherine' || id === 'sebastian' || id === 'amelia') return 's1'; // Anchor, Harvey Hop, Putt Shot, Flour Bag
    if (id === 'janice' || id === 'paul') return null; // Rushdown / brawler specialists — no neutral projectile!
    return 's2'; // Mat Pokéball, Robin Football, Dale Hook, Andrew Bouncer
  }

  // Returns distance to the wall behind me (corner check)
  distToMyCorner(me) {
    const left = me.stageLeft ?? GAME_CONFIG.stageLeft;
    const right = me.stageRight ?? GAME_CONFIG.stageRight;
    return me.facing === 1 ? (me.x - left) : (right - me.x);
  }

  // Returns distance to the wall behind opponent
  distToOppCorner(opp, me) {
    const left = me.stageLeft ?? GAME_CONFIG.stageLeft;
    const right = me.stageRight ?? GAME_CONFIG.stageRight;
    return me.facing === 1 ? (right - opp.x) : (opp.x - left);
  }

  // Returns synthetic { dirs, action, dash, holdHeavy, ex, upTap } compatible with combat engine
  think(me, opp, projectiles, dummyMode = null, hazards = []) {
    const out = this._think(me, opp, projectiles, dummyMode, hazards);
    if (!dummyMode && out.action === 'down') {
      out.dirs.down = true;
      out.dirs.up = false;
      out.dirs.forward = false;
      out.dirs.back = false;
      out.action = 's1';
    } else if (!dummyMode && (out.action === 's1' || out.action === 's2')) {
      if (!out.dirs.up && !out.dirs.down) {
        const wantKey = out.action === 's1' ? 'special1' : 'special2';
        if (wantKey === me.def.sideSpecial) {
          out.dirs.forward = true;
          out.dirs.back = false;
        } else {
          out.dirs.forward = false;
          out.dirs.back = false;
        }
      }
      out.action = 's1';
    }
    if (!dummyMode || dummyMode === 'cpu') {
      this.recordMove(out, me);
    }
    return out;
  }

  _think(me, opp, projectiles, dummyMode = null, hazards = []) {
    const out = {
      dirs: { up: false, down: false, forward: false, back: false },
      action: null,
      dash: 0,
      holdHeavy: false,
      ex: false,
      upTap: false,
      jumpTap: false,
      shield: false,
      shieldTap: false,
      downTap: false,
      leftTap: false,
      rightTap: false,
    };

    // Training Mode dummy behaviors
    if (dummyMode) {
      if (dummyMode === 'stand') return out;
      if (dummyMode === 'crouch') {
        out.dirs.down = true;
        return out;
      }
      if (dummyMode === 'block') {
        out.dirs.back = true;
        if (opp.isAttacking && opp.currentMove?.height === 'low') {
          out.dirs.down = true;
        }
        return out;
      }
      if (dummyMode === 'jump') {
        if (me.grounded) out.dirs.up = true;
        return out;
      }
      // 'cpu' falls through to live pro AI
    }

    const p = this.getParams();
    const id = me.def.id;
    const projAction = this.getProjectileAction(id);
    const dist = Math.abs(opp.x - me.x);
    const myCornerDist = this.distToMyCorner(me);
    const oppCornerDist = this.distToOppCorner(opp, me);
    const iAmCornered = myCornerDist < 155;
    const oppCornered = oppCornerDist < 165;
    const myProjActive = projectiles.some((pr) => pr.owner === me.slot);

    if (this.jumpCooldown > 0) this.jumpCooldown--;
    if (this.dodgeCooldown > 0) this.dodgeCooldown--;
    if (this.attackCooldown > 0) this.attackCooldown--;
    if (this.projCooldown > 0) this.projCooldown--;
    if (this.decisionTimer > 0) this.decisionTimer--;
    if (this.showcaseCooldown > 0) this.showcaseCooldown--;

    // 0) Active Charged Heavy Attack maintenance!
    // Hold hp/hk cleanly until chargeTimer completes, or release early on incoming danger/spacing shift!
    if (this.chargeTimer > 0) {
      const chargingHeavy =
        me.state === 'attack' &&
        (me.currentMoveKey === 'heavyPunch' || me.currentMoveKey === 'heavyKick') &&
        me.grounded;
      const incomingDangerProj = projectiles.some(
        (pr) => pr.owner !== me.slot && Math.abs(pr.x - me.x) < 250 && ((pr.x - me.x) * pr.vx < 0)
      );
      const isFullShowcaseCharge = this.chargeTimer >= 44 && !incomingDangerProj;
      const shouldAbortRelease =
        (!isFullShowcaseCharge && !opp.grounded && dist > 185) ||
        incomingDangerProj ||
        (dist < 90 && opp.isAttacking && opp.currentMove?.type === 'throw');

      if (chargingHeavy && !shouldAbortRelease) {
        out.holdHeavy = true;
        this.chargeTimer--;
        if (this.chargeTimer <= 0) {
          this.chargeAction = null;
        }
        return out;
      } else {
        // Release now (or interrupted before startup)!
        this.chargeTimer = 0;
        this.chargeAction = null;
      }
    }

    // Helper: punish guard break immediately with a devastating Charged Heavy!
    if (opp.state === 'guardBreak' && me.grounded && dist < 245 && this.attackCooldown === 0) {
      const move = dist < 175 ? 'hp' : 'hk';
      out.action = move;
      if (Math.random() < 0.78) {
        out.holdHeavy = true;
        this.chargeTimer = 34 + Math.floor(Math.random() * 20);
        this.chargeAction = move;
      }
      this.attackCooldown = 48;
      return out;
    }

    // 1) Incoming projectile reaction (jump-in punish, dash-through, slide under, armor through, or proper high/low block!)
    const dangerProj = projectiles.find(
      (pr) => pr.owner !== me.slot && Math.abs(pr.x - me.x) < 420 && ((pr.x - me.x) * pr.vx < 0)
    );
    if (dangerProj && Math.random() < p.reactChance) {
      const pDist = Math.abs(dangerProj.x - me.x);
      const projH = dangerProj.dynamicHeight || dangerProj.def?.height || 'mid';
      if (id === 'janice' && dist > 170 && dist < 440 && pDist < 230 && me.grounded && this.attackCooldown === 0 && Math.random() < 0.56) {
        // Low-profile Ski Slalom zips right underneath incoming fireballs!
        out.action = 's2';
        this.attackCooldown = 36;
        return out;
      }
      if (id === 'amelia' && pDist < 240 && me.grounded && this.attackCooldown === 0 && Math.random() < 0.45) {
        // Blow incoming projectiles right back with Hairdryer Blast!
        out.action = 's2';
        this.attackCooldown = 34;
        return out;
      }
      if (id === 'dale' && pDist < 195 && dist < 240 && me.grounded && this.attackCooldown === 0 && Math.random() < 0.28) {
        // Power straight through projectile with armored 'MILL!!!' Roar!
        out.action = 's1';
        this.attackCooldown = 34;
        return out;
      }
      if (dangerProj.kind !== 'fishingHook' && dangerProj.kind !== 'ameliaFlourBag' && dist > 260 && pDist >= 70 && pDist <= 170 && projH !== 'low' && me.grounded && this.attackCooldown === 0 && Math.random() < (this.difficulty === 'hard' ? 0.34 : 0.20)) {
        // Skillful forward-dash projectile evasion (frames 3-10 projInvuln)!
        out.dash = 1;
        this.attackCooldown = 20;
        return out;
      }
      if (pDist > 55 && pDist < 220 && me.grounded && this.dodgeCooldown === 0 && Math.random() < (this.difficulty === 'hard' ? 0.36 : this.difficulty === 'demo' ? 0.42 : 0.22)) {
        // Smash-style dodge through or spot-dodge incoming projectile!
        out.shield = true; out.shieldTap = true;
        if (Math.random() < 0.58) { out.dirs.forward = true; } else { out.dirs.down = true; out.downTap = true; }
        this.dodgeCooldown = 58; this.attackCooldown = 16;
        return out;
      }
      if (dist > 310 && pDist > 120 && pDist < 320 && me.grounded && this.jumpCooldown === 0 && Math.random() < 0.48) {
        // Classic SF fireball jump-in punish (dedicated jump button)!
        out.jumpTap = true;
        out.dirs.up = true;
        out.dirs.forward = true;
        this.jumpCooldown = 42;
        this.attackCooldown = 0;
        return out;
      }
      if (id === 'mat' && me.gear2Timer <= 0 && dist > 300 && pDist > 210 && me.grounded && this.attackCooldown === 0 && Math.random() < 0.14) {
        // Safely pop Gear 2 Steam Pump install from range!
        out.dirs.down = true;
        out.action = 's1';
        this.attackCooldown = 46;
        return out;
      }
      if (id === 'mat' && me.meter >= 100 && pDist < 240 && Math.random() < 0.14) {
        out.action = 'super';
        return out;
      }
      if (projAction && !myProjActive && this.projCooldown === 0 && dist > 380 && Math.random() < 0.18) {
        out.action = projAction;
        this.projCooldown = 55;
        this.attackCooldown = 42;
        return out;
      }
      // Proper height-aware block: crouch-block 'low' (cathBunny, sebGolfBall, low football), stand-block 'high'/'mid'!
      out.dirs.back = true;
      out.dirs.down = projH === 'low';
      return out;
    }

    // 1b) Enemy ground hazard awareness (pantrySlip, lego, luggage, oil/wine): jump over or block cleanly!
    const nearHazard = Array.isArray(hazards) && hazards.length > 0
      ? hazards.find((h) => {
          if (!h || h.owner === me.slot || h.life <= 8) return false;
          const dx = Math.abs(h.x - me.x);
          const triggerR = (h.w || 140) * 0.55;
          return dx < triggerR + 95;
        })
      : null;
    if (nearHazard && me.grounded && Math.random() < p.reactChance) {
      const hdx = nearHazard.x - me.x;
      const absHdx = Math.abs(hdx);
      const halfW = (nearHazard.w || 140) * 0.55;
      const hazardInFront = hdx * me.facing >= -18;
      // Already standing on or at the immediate edge of a trap: crouch-block (low) or jump out!
      if (absHdx < halfW + 18) {
        if (this.jumpCooldown === 0 && Math.random() < 0.52) {
          out.jumpTap = true;
          out.dirs.up = true;
          out.dirs.forward = (opp.x - me.x) * me.facing > 0;
          this.jumpCooldown = 28;
          this.attackCooldown = 0;
          return out;
        }
        out.dirs.back = true;
        out.dirs.down = nearHazard.kind !== 'luggage';
        return out;
      }
      // Approaching a trap ahead: jump over to punish the trap-layer (scaled by difficulty)!
      if (hazardInFront && absHdx < halfW + 92 && this.jumpCooldown === 0 && Math.random() < (this.difficulty === 'hard' ? 0.68 : 0.45)) {
        out.jumpTap = true;
        out.dirs.up = true;
        out.dirs.forward = true;
        this.jumpCooldown = 30;
        this.attackCooldown = 0;
        return out;
      }
    }

    // 2) Hit-confirm cancel combos! Chains lights -> heavies -> character-specific 5S/6S/8S/2S -> EX / Super!
    if (me.hasHitCurrentMove && me.moveFrame > 3) {
      if (me.meter >= 100 && (opp.hp < 300 || Math.random() < 0.62)) {
        out.action = 'super';
        return out;
      }
      if (Math.random() < p.comboChance) {
        const pickCancel = (routes) => routes[Math.floor(Math.random() * routes.length)];
        const spendExIfGood = () => {
          if (me.meter >= GAME_CONFIG.exCost && me.meter < 86 && Math.random() < (this.difficulty === 'hard' ? 0.36 : 0.22)) {
            out.ex = true;
          }
        };
        const applyDirSpecial = (dirKey) => {
          if (dirKey === 'up') { out.dirs.up = true; out.action = 's1'; }
          else if (dirKey === 'down') { out.dirs.down = true; out.action = 's1'; }
          else if (dirKey === 'side') { out.dirs.forward = true; out.action = me.def.sideSpecial === 'special2' ? 's2' : 's1'; }
          else { out.action = me.def.neutralSpecial === 'special2' ? 's2' : 's1'; }
          spendExIfGood();
        };

        if (me.currentMoveKey === 'lightPunch') {
          const r = Math.random();
          if (r < 0.42) out.action = 'lk';
          else if (r < 0.78) out.action = 'hp';
          else { out.dirs.down = true; out.action = 'lp'; }
          return out;
        }
        if (me.currentMoveKey === 'lightKick') {
          const r = Math.random();
          if (r < 0.38) out.action = 'hk';
          else if (r < 0.62) out.action = 'hp';
          else if (dist < 225) {
            if (id === 'mat') applyDirSpecial(pickCancel(['side', 'up']));
            else if (id === 'britt') applyDirSpecial(pickCancel(['side', 'up']));
            else if (id === 'robin') applyDirSpecial(pickCancel(['side', 'up']));
            else if (id === 'dale') applyDirSpecial(pickCancel(['neutral', 'up', 'down']));
            else if (id === 'janice') applyDirSpecial(pickCancel(['neutral', 'down', 'side']));
            else if (id === 'andrew') applyDirSpecial(pickCancel(['neutral', 'up']));
            else if (id === 'catherine') applyDirSpecial(pickCancel(['side', 'up', 'neutral']));
            else if (id === 'sebastian') applyDirSpecial(pickCancel(['down', 'side', 'up']));
            else if (id === 'amelia') applyDirSpecial(pickCancel(['side', 'up', 'down']));
            else applyDirSpecial(pickCancel(['side', 'neutral', 'up', 'down'])); // Paul!
          } else {
            out.action = 'hk';
          }
          return out;
        }
        if (me.currentMoveKey === 'crouchPunch') {
          if (Math.random() < 0.68) {
            out.dirs.down = true;
            out.action = 'hk';
          } else {
            out.action = 'hp';
          }
          return out;
        }
        if (me.currentMoveKey === 'crouchKick') {
          // Stylish low confirm into each fighter's new 2S / 6S / 8S!
          if (id === 'paul') applyDirSpecial(pickCancel(['down', 'side'])); // 2K -> Bogey Tantrum slam or Big Boot!
          else if (id === 'dale') applyDirSpecial(pickCancel(['down', 'neutral'])); // 2K -> Cannonball Dive or MILL Roar!
          else if (id === 'janice') applyDirSpecial(pickCancel(['down', 'neutral', 'side'])); // 2K -> Mop Spin / Vacuum / Ski!
          else if (id === 'robin') applyDirSpecial(pickCancel(['side', 'down'])); // 2K -> Slide Tackle / Rainbow Flick!
          else if (id === 'andrew') applyDirSpecial(pickCancel(['down', 'neutral'])); // 2K -> LEGO Spill / Toolbox!
          else if (id === 'mat') applyDirSpecial(pickCancel(['side', 'up'])); // 2K -> Saber Slash / Rising Saber!
          else if (id === 'catherine') applyDirSpecial(pickCancel(['side', 'neutral'])); // 2K -> Soap Blitz / Harvey Hop!
          else if (id === 'sebastian') applyDirSpecial(pickCancel(['down', 'side'])); // 2K -> Sand Bunker / Laser!
          else if (id === 'amelia') applyDirSpecial(pickCancel(['down', 'side'])); // 2K -> Pantry Slip / Hairdryer!
          else applyDirSpecial(pickCancel(['side', 'up'])); // Britt: Camera Flash / Ribbon Spin!
          return out;
        }
        if (me.currentMoveKey === 'heavyPunch' || me.currentMoveKey === 'heavyKick') {
          if (id === 'mat') {
            if (me.gear2Timer <= 0 && dist < 210 && Math.random() < 0.30) applyDirSpecial('down'); // Gear 2 confirm!
            else applyDirSpecial(dist < 235 ? pickCancel(['side', 'up']) : 'side');
          } else if (id === 'britt') {
            applyDirSpecial(dist < 220 ? pickCancel(['side', 'up', 'side']) : 'neutral'); // Camera Flash / Ribbon Spin!
          } else if (id === 'robin') {
            applyDirSpecial(pickCancel(['side', 'up', 'down'])); // Slide Tackle / Bicycle Kick / Rainbow Flick!
          } else if (id === 'dale') {
            applyDirSpecial(dist < 230 ? pickCancel(['neutral', 'up', 'down']) : 'side'); // MILL Roar / Pint Upper / Cannonball / Hook!
          } else if (id === 'janice') {
            applyDirSpecial(dist < 235 ? pickCancel(['neutral', 'up', 'down', 'side']) : 'side'); // Vacuum / Cork / Mop / Ski!
          } else if (id === 'andrew') {
            applyDirSpecial(dist < 220 ? pickCancel(['neutral', 'up', 'down']) : 'side'); // Toolbox / Wrench Upper / LEGO / Bouncer!
          } else if (id === 'catherine') {
            applyDirSpecial(dist < 230 ? pickCancel(['side', 'up']) : 'neutral'); // Soap Blitz / Upper / Harvey Hop!
          } else if (id === 'sebastian') {
            applyDirSpecial(dist < 225 ? pickCancel(['down', 'up', 'side']) : 'side'); // Sand Bunker / Upper / Laser!
          } else if (id === 'amelia') {
            applyDirSpecial(dist < 235 ? pickCancel(['side', 'up', 'down']) : 'neutral'); // Hairdryer / Upper / Pantry Slip / Flour!
          } else {
            // Paul brawler routes: Big Boot, Passport Stamp, European Cup Lift, or Bogey Bag Slam!
            applyDirSpecial(dist < 245 ? pickCancel(['side', 'neutral', 'up', 'down']) : 'side');
          }
          return out;
        }
      }
    }

    // 3) Defensive high/low blocking when opponent attacks within threat range (only during startup/active — NOT recovery!)
    const threatRange =
      opp.def.id === 'sebastian' && opp.currentMoveKey === 'special2' ? 765
      : opp.def.id === 'mat' && opp.currentMoveKey === 'special1' ? 320
      : 265;
    const oppInRecovery =
      opp.isAttacking &&
      opp.currentMove &&
      opp.moveFrame >= (opp.currentMove.startup || 8) + (opp.currentMove.active || 4);
    if (opp.isAttacking && !oppInRecovery && dist < threatRange && !opp.hasHitCurrentMove) {
      if (opp.def.id === 'sebastian' && opp.currentMoveKey === 'special2' && me.grounded) {
        const lStartup = opp.currentMove?.startup || 21;
        // Jump over the sniper beam early on telegraph (jump-in punish!), or tap block right before active for a Just-Parry!
        if (opp.moveFrame < lStartup - 5) {
          if (dist > 220 && this.jumpCooldown === 0 && Math.random() < (this.difficulty === 'hard' ? 0.24 : 0.12)) {
            out.jumpTap = true;
            out.dirs.up = true;
            out.dirs.forward = true;
            this.jumpCooldown = 36;
            this.attackCooldown = 0;
            return out;
          }
          // Hold neutral briefly so back-tap lands inside the 6F Just-Parry window right before beam fires!
          if (this.difficulty === 'hard' && opp.moveFrame >= 3 && opp.moveFrame <= lStartup - 6 && Math.random() < 0.20) {
            return out;
          }
        }
        if (opp.moveFrame >= lStartup - 5 && Math.random() < (this.difficulty === 'hard' ? 0.78 : p.blockChance)) {
          this.intent = 'block';
          this.decisionTimer = Math.max(this.decisionTimer, 8);
          out.dirs.back = true;
          return out;
        }
      }
      if (opp.currentMove?.type === 'throw' && dist < 130 && me.grounded && Math.random() < p.reactChance * 0.45) {
        // Tech/punish grab attempt with backdash or jab!
        if (!iAmCornered && Math.random() < 0.5) out.dash = -1;
        else out.action = 'lp';
        return out;
      }
      if (me.grounded && this.dodgeCooldown === 0 && dist < 245 && Math.random() < (this.difficulty === 'hard' ? 0.28 : this.difficulty === 'demo' ? 0.36 : 0.16)) {
        out.shield = true; out.shieldTap = true;
        if (Math.random() < 0.48) { out.dirs.down = true; out.downTap = true; }
        else { out.dirs.forward = dist < 170; out.dirs.back = dist >= 170; }
        this.dodgeCooldown = 62;
        return out;
      }
      if (!me.grounded && (me.airDodgeLeft ?? 1) > 0 && this.dodgeCooldown === 0 && Math.random() < (this.difficulty === 'demo' ? 0.48 : 0.30)) {
        out.shield = true; out.shieldTap = true;
        out.dirs.back = !iAmCornered; out.dirs.forward = iAmCornered;
        this.dodgeCooldown = 54;
        return out;
      }
      if (this.intent === 'block' || (Math.random() < p.blockChance)) {
        this.intent = 'block';
        this.decisionTimer = Math.max(this.decisionTimer, 8);
        out.dirs.back = true;
        if (opp.currentMove?.height === 'low') out.dirs.down = true;
        return out;
      }
    }

    // 4) Pro WHIFF PUNISHING! If opponent whiffs a slow attack just outside hit range, punish immediately!
    if (oppInRecovery && !opp.hasHitCurrentMove && opp.state === 'attack') {
      if (me.grounded && this.attackCooldown === 0 && Math.random() < p.whiffPunishChance) {
        if (dist < 110 && opp.currentMoveKey !== 'throw' && Math.random() < 0.35) {
          out.action = 'throw';
          this.attackCooldown = 26;
          return out;
        }
        if (dist < 255) {
          if (me.meter >= 100 && dist < 245 && Math.random() < 0.35) out.action = 'super';
          else if (id === 'dale') out.action = dist < 220 ? 's1' : 'hp'; // Armored wide 'MILL!!!' roar!
          else if (id === 'robin' && dist > 155) out.action = 's1'; // Slide punish!
          else if (id === 'mat' && dist > 155) out.action = 's1';   // Saber punish!
          else if (id === 'britt' && dist < 210) out.action = 's2'; // Flash punish!
          else if (id === 'paul' && dist < 225) out.action = 's1';  // Hulkamania Big Boot punish!
          else if (id === 'andrew' && dist < 210) out.action = 's1'; // Toolbox Slam guard-crush punish!
          else if (id === 'janice') out.action = dist < 235 ? 's1' : 's2'; // Suction Vacuum / Ski punish!
          else if (id === 'catherine') out.action = dist < 225 ? 's2' : 's1'; // Soap Blitz / Harvey Hop punish!
          else if (id === 'sebastian') {
            if (dist < 190) { out.dirs.down = true; out.action = 's1'; } // Sand Bunker Blast punish!
            else out.action = 's2'; // Rangefinder Laser punish!
          } else if (id === 'amelia') out.action = dist < 230 ? 's2' : 's1'; // Hairdryer / Flour Bag punish!
          else {
            out.action = dist < 190 ? 'hp' : 'hk';
            if (Math.random() < 0.34) {
              out.holdHeavy = true;
              this.chargeTimer = 22 + Math.floor(Math.random() * 18);
              this.chargeAction = out.action;
            }
          }
          if (me.meter >= GAME_CONFIG.exCost && me.meter < 85 && (out.action === 's1' || out.action === 's2') && Math.random() < (this.difficulty === 'hard' ? 0.28 : 0.16)) {
            out.ex = true;
          }
          this.attackCooldown = 22;
          return out;
        } else if (dist < 380 && id === 'robin' && Math.random() < 0.72) {
          out.action = 's1'; // Full mid-range whiff-punish Slide Tackle!
          this.attackCooldown = 32;
          return out;
        } else if (dist < 410 && id === 'janice' && Math.random() < 0.68) {
          out.action = 's2'; // Fast overhead Ski Slalom whiff punish!
          this.attackCooldown = 32;
          return out;
        } else if (dist < 520 && id === 'dale' && Math.random() < 0.65) {
          out.action = 's2'; // Mid/far-range Fishing Rod Hook snag!
          this.attackCooldown = 36;
          return out;
        } else if (dist < 520 && id === 'sebastian' && Math.random() < 0.64) {
          out.action = 's2'; // Long-range Rangefinder Laser whiff punish!
          this.attackCooldown = 36;
          return out;
        } else if (dist < 500 && id === 'catherine' && !myProjActive && this.projCooldown === 0 && Math.random() < 0.58) {
          out.action = 's1'; // Harvey Hop whiff punish!
          this.projCooldown = 48;
          this.attackCooldown = 32;
          return out;
        } else if (dist < 520 && id === 'andrew' && !myProjActive && this.projCooldown === 0 && Math.random() < 0.60) {
          out.action = 's2'; // Fast seam Bouncer whiff punish!
          this.projCooldown = 48;
          this.attackCooldown = 32;
          return out;
        }
      }
    }

    // 5) Anti-air reaction against jumping opponent (8S rising specials across the cast!)
    if (!opp.grounded && opp.state !== 'thrown' && dist < 235 && me.grounded && this.attackCooldown === 0 && Math.random() < p.antiAirChance * 0.58) {
      if (Math.random() < 0.68) {
        out.dirs.up = true;
        out.action = 's1'; // 8S Rising Saber / Chip Shot / Wrench Upper / Ribbon Spin / Bicycle Kick / Cork / Pint Upper!
      } else {
        out.action = 'hp';
      }
      this.attackCooldown = 26;
      return out;
    }

    // 5b) Britt 2S Shake It Off! & Catherine 2S Blessed Guard counters against close incoming attacks!
    if ((id === 'britt' || id === 'catherine') && opp.isAttacking && dist < (id === 'catherine' ? 225 : 195) && me.grounded && this.attackCooldown === 0 && Math.random() < p.reactChance * (id === 'catherine' ? 0.34 : 0.22)) {
      out.dirs.down = true;
      out.action = 's1';
      this.attackCooldown = 36;
      return out;
    }

    // 6) Exclusive Air Mobility (Robin Double Jump / Janice Air Dash) & Mid-air attack!
    if (!me.grounded && me.state !== 'hit' && me.state !== 'thrown' && me.state !== 'knockdown') {
      if (id === 'robin' && me.airJumpsLeft > 0 && me.vy > 40 && Math.random() < 0.16) {
        out.upTap = true;
        out.dirs.forward = dist > 160;
        return out;
      }
      if (id === 'janice' && me.airDashLeft > 0 && dist > 190 && me.vy > -180 && Math.random() < 0.14) {
        out.dash = 1;
        return out;
      }
    }
    if (!me.grounded && dist < 305 && me.vy > -520 && this.attackCooldown === 0 && Math.random() < 0.80) {
      out.action = Math.random() < 0.55 ? 'hk' : 'hp';
      this.attackCooldown = 18;
      return out;
    }

    // 7) Okizeme / knockdown awareness: OTG low punish, traps (2S LEGO Spill / Luggage), charged meaty pressure!
    if (opp.state === 'knockdown' || opp.state === 'thrown') {
      if (opp.state === 'knockdown' && !opp.otgHitUsed && me.grounded && this.attackCooldown === 0) {
        if (id === 'dale' && dist < 210 && Math.random() < 0.24) {
          // Threaten armored 2-hit 2S Cannonball Dive on wakeup!
          out.dirs.down = true;
          out.action = 's1';
          this.attackCooldown = 44;
          return out;
        } else if (id === 'andrew' && dist > 180 && dist < 380 && Math.random() < 0.20) {
          out.dirs.down = true;
          out.action = 's1'; // 2S LEGO Spill trap!
          this.attackCooldown = 56;
          return out;
        } else if (id === 'paul' && dist < 240 && Math.random() < 0.28) {
          out.dirs.down = true;
          out.action = 's1'; // 2S Bogey Tantrum overhead OTG!
          this.attackCooldown = 42;
          return out;
        } else if (id === 'amelia' && dist > 120 && dist < 320 && Math.random() < 0.28) {
          out.dirs.down = true;
          out.action = 's1'; // 2S Pantry Slip trap on wakeup!
          this.attackCooldown = 48;
          return out;
        } else if (id === 'sebastian' && dist < 240 && Math.random() < 0.30) {
          out.dirs.down = true;
          out.action = 's1'; // 2S Sand Bunker Blast OTG / wakeup pressure!
          this.attackCooldown = 40;
          return out;
        } else if (id === 'catherine' && dist < 280 && Math.random() < 0.30) {
          out.dirs.forward = dist > 120;
          out.action = dist > 120 ? 's2' : 's1'; // Soap Blitz meaty / Harvey Hop OTG!
          this.attackCooldown = 36;
          return out;
        } else if (id === 'mat' && me.gear2Timer <= 0 && dist > 210 && Math.random() < 0.26) {
          out.dirs.down = true;
          out.action = 's1'; // 2S Gear 2 Steam Pump install!
          this.attackCooldown = 46;
          return out;
        } else if (dist < 175 && Math.random() < p.aggro * 0.35) {
          // Low sweep OTG pickup!
          out.dirs.down = true;
          out.action = 'hk';
          this.attackCooldown = 28;
          return out;
        } else if (id === 'robin' && dist < 320 && Math.random() < 0.35) {
          out.dirs.forward = Math.random() < 0.55;
          out.action = 's1'; // 6S Slide tackle / 5S football OTG!
          this.attackCooldown = 36;
          return out;
        } else if (id === 'janice' && dist < 330 && Math.random() < 0.36) {
          if (dist < 165) { out.dirs.down = true; out.action = 's1'; } // 2S Mop Spin Sweep!
          else { out.dirs.forward = true; out.action = 's1'; } // 6S Ski Slalom!
          this.attackCooldown = 34;
          return out;
        } else if (id === 'dale' && dist > 230 && dist < 500 && Math.random() < 0.34) {
          out.dirs.forward = true;
          out.action = 's1'; // 6S Fishing rod cast OTG!
          this.attackCooldown = 40;
          return out;
        }
      }
      if (opp.state === 'knockdown' && dist >= 135 && dist <= 235 && opp.knockdownTimer > 16 && opp.knockdownTimer < 34 && me.grounded && this.attackCooldown === 0 && Math.random() < 0.28) {
        // Meaty charged heavy attack timed to blow up wakeup!
        const move = dist < 185 ? 'hp' : 'hk';
        out.action = move;
        out.holdHeavy = true;
        this.chargeTimer = Math.min(34, opp.knockdownTimer + 4);
        this.chargeAction = move;
        this.attackCooldown = 42;
        return out;
      }
      if (dist < 140) {
        // Classic SF shimmy/backstep slightly after side-switch throw or knockdown!
        out.dirs.back = !iAmCornered;
        if (Math.random() < 0.08 && !iAmCornered) out.dash = -1;
      } else if (projAction && dist > 340 && !myProjActive && this.projCooldown === 0 && Math.random() < 0.45) {
        out.action = projAction;
        this.projCooldown = 58;
        this.attackCooldown = 44;
      } else if (dist > 220) {
        out.dirs.forward = true;
      }
      return out;
    }

    // 7b) Full-moveset showcase checklist: naturally weave in every unused move at least once per match!
    if ((!dummyMode || dummyMode === 'cpu') && this.attackCooldown === 0 && this.showcaseCooldown === 0 && this.movesUsed && this.movesUsed.size < 12) {
      if (Math.random() < (this.movesUsed.size < 8 ? 0.52 : 0.68)) {
        const pick = this.pickShowcaseMove(me, opp, dist, iAmCornered, projectiles);
        if (pick) {
          this.showcaseCooldown = 36 + Math.floor(Math.random() * 26);
          return pick;
        }
      }
    }

    // 8) Tactical Intent Selector (Pro spacing & archetype-specific gameplan!)
    const isTrueZoner = id === 'britt' || id === 'andrew' || id === 'sebastian';
    const myZoneBias = id === 'andrew'
      ? Math.min(0.76, p.zoneBias + 0.12)
      : (id === 'britt' || id === 'sebastian')
        ? Math.min(0.68, p.zoneBias + 0.06)
        : (id === 'janice' || id === 'paul' || id === 'dale' || id === 'robin')
          ? 0
          : p.zoneBias * 0.45;
    if (this.decisionTimer === 0) {
      this.decisionTimer = p.delay + Math.floor(Math.random() * 14);
      const r = Math.random();

      if (iAmCornered && dist < 240) {
        // Escape the corner! Side-switch throw, jump out, or burst move!
        this.intent = r < 0.48 ? 'cornerEscape' : r < 0.78 ? 'pressure' : 'jumpIn';
      } else if (dist >= 370) {
        if (!isTrueZoner && !projAction) {
          // Non-projectile fighters (Janice, Paul) close distance briskly!
          this.intent = r < 0.56 ? 'approach' : r < 0.80 ? 'poke' : 'jumpIn';
        } else if (projAction && !myProjActive && this.projCooldown === 0 && r < myZoneBias) {
          this.intent = 'zone';
        } else if (r < myZoneBias + 0.18) {
          this.intent = 'jumpIn';
        } else if (isTrueZoner && r < myZoneBias + 0.30 && !iAmCornered) {
          this.intent = 'retreat'; // True zoners maintain fullscreen patience / bait jumps
        } else {
          this.intent = 'approach';
        }
      } else if (dist >= 220) {
        if (!isTrueZoner) {
          this.intent = r < 0.34 ? 'poke' : r < 0.62 ? 'approach' : r < 0.82 ? 'footsie' : 'jumpIn';
          this.footsieDir = Math.random() < 0.35 ? -1 : 1;
        } else if (projAction && !iAmCornered && !myProjActive && this.projCooldown === 0 && r < myZoneBias * 0.48) {
          this.intent = 'retreatToZone'; // True zoners: WALK/BACKDASH BACK before firing projectile!
        } else if (r < 0.42) {
          this.intent = 'footsie'; // Neutral micro-walk back & forth + pokes
          this.footsieDir = Math.random() < 0.52 ? -1 : 1;
        } else if (r < 0.62) {
          this.intent = 'poke';
        } else if (r < 0.80) {
          this.intent = 'jumpIn';
        } else {
          this.intent = 'approach';
        }
      } else if (dist >= 120) {
        // Close-mid scramble: Shimmy, pressure, back up for spacing (true zoners only), or quick throw entry
        if (oppCornered && r < 0.68) {
          this.intent = 'pressure';
        } else if (isTrueZoner && !iAmCornered && r < (id === 'andrew' ? 0.38 : 0.28)) {
          this.intent = 'retreatToZone'; // Create breathing room & escape scramble!
        } else if (r < 0.58) {
          this.intent = 'pressure';
        } else if (r < 0.78) {
          this.intent = 'shimmy';
        } else {
          this.intent = 'crouch';
        }
      } else {
        // Point-blank! Strike/throw mixup or backdash/shimmy out
        if (r < 0.66) this.intent = 'pressure';
        else if (!iAmCornered && r < 0.88) this.intent = 'shimmy';
        else this.intent = 'crouch';
      }
    }

    // 9) Execute Tactical Intent
    switch (this.intent) {
      case 'retreatToZone':
        // Pro behavior: explicitly back up to safe distance (>=340px) BEFORE firing projectile!
        if (iAmCornered || !projAction) {
          this.intent = iAmCornered ? 'cornerEscape' : 'approach';
          break;
        }
        out.dirs.back = true;
        if (dist < 220 && Math.random() < 0.08 && this.attackCooldown === 0) {
          out.dash = -1; // Snappy SF backdash to create instant fireball spacing!
        }
        if (dist >= 345 && !myProjActive && this.projCooldown === 0 && this.attackCooldown === 0) {
          out.dirs.back = false;
          out.action = projAction;
          this.projCooldown = id === 'andrew' ? 54 + Math.floor(Math.random() * 22) : 56 + Math.floor(Math.random() * 24);
          this.attackCooldown = id === 'andrew' ? 38 : 40;
          this.intent = 'footsie';
          this.decisionTimer = 26;
        }
        break;

      case 'zone':
        if (!projAction) {
          this.intent = 'approach';
          break;
        }
        // Discipline: only throw projectiles when safely spaced (>=315px) and none active!
        if (dist < 305) {
          if (!iAmCornered) out.dirs.back = true;
          else out.action = id === 'britt' ? 's2' : 's1';
          break;
        }
        if (!myProjActive && this.projCooldown === 0 && this.attackCooldown === 0) {
          if (me.meter >= 100 && Math.random() < 0.22 && (id === 'britt' || ((id === 'robin' || id === 'dale' || id === 'andrew' || id === 'paul' || id === 'catherine' || id === 'sebastian' || id === 'amelia') && dist < 620))) {
            out.action = 'super';
          } else if (id === 'robin' && dist > 330 && dist < 520 && Math.random() < 0.30) {
            out.action = 's1'; // Surprise full-speed Slide Tackle mixup!
          } else if (id === 'dale' && dist < 540 && Math.random() < 0.72) {
            out.action = 's2'; // Fishing Rod Hook snag!
          } else if (id === 'sebastian' && dist < 540 && Math.random() < 0.45) {
            out.action = 's2'; // Long-range Rangefinder Laser mixup!
          } else {
            out.action = id === 'dale' ? 'hp' : projAction;
          }
          this.projCooldown = id === 'andrew' ? 58 + Math.floor(Math.random() * 24) : id === 'dale' ? 72 + Math.floor(Math.random() * 32) : 54 + Math.floor(Math.random() * 28);
          this.attackCooldown = id === 'andrew' ? 40 : 38;
        } else {
          // Hold neutral distance patiently while projectile travels!
          out.dirs.back = dist < 380 && !iAmCornered;
        }
        break;

      case 'footsie':
        // Authentic Street Fighter footsies dance: weave in/out around poke range!
        if (this.footsieDir < 0 && !iAmCornered) out.dirs.back = true;
        else out.dirs.forward = true;
        if (this.decisionTimer % 12 === 0 && Math.random() < 0.45) {
          this.footsieDir *= -1;
        }
        if (this.attackCooldown === 0 && dist < (id === 'robin' || id === 'janice' ? 345 : 240) && Math.random() < 0.30) {
          const r = Math.random();
          if (id === 'robin' && dist > 220 && r < 0.50) out.action = 's1';
          else if (id === 'janice' && dist > 235 && r < 0.46) out.action = 's2'; // Overhead ski rush!
          else if (id === 'janice' && dist < 215 && r < 0.34) out.action = 's1'; // Low suction vacuum!
          else if (id === 'britt' && dist < 220 && r < 0.44) out.action = 's2'; // Close Camera Flash!
          else if (id === 'dale' && dist < 220 && r < 0.36) out.action = 's1';
          else if (id === 'paul' && dist < 220 && r < 0.44) out.action = 's1'; // Overhead Nine-Iron check!
          else if (id === 'andrew' && dist < 205 && r < 0.34) out.action = 's1'; // Guard-crush Toolbox check!
          else if (id === 'catherine' && dist < 225 && r < 0.42) out.action = 's2'; // Marigold Soap Blitz check!
          else if (id === 'sebastian' && dist < 220 && r < 0.38) {
            if (dist < 165) { out.dirs.down = true; out.action = 's1'; } // Sand Bunker Blast!
            else out.action = 's2'; // Rangefinder Laser check!
          } else if (id === 'amelia' && dist < 225 && r < 0.40) out.action = 's2'; // Hairdryer Blast check!
          else if (r < 0.40) out.action = 'hk';
          else if (r < 0.72) {
            out.action = 'hp';
            if (dist < 225 && Math.random() < 0.24) {
              out.holdHeavy = true;
              this.chargeTimer = 20 + Math.floor(Math.random() * 20);
              this.chargeAction = 'hp';
            }
          }
          else {
            out.dirs.down = true;
            out.action = 'hk'; // Low sweep check!
          }
          this.attackCooldown = 26 + Math.floor(Math.random() * 14);
        }
        break;

      case 'shimmy':
        // Walk back briefly to bait whiffs/throws, then punish or re-engage
        if (!iAmCornered) out.dirs.back = true;
        if (dist > 155 && dist < 245 && this.attackCooldown === 0 && Math.random() < 0.28) {
          out.dirs.back = false;
          out.action = id === 'britt' && dist < 200 ? 's2'
            : id === 'dale' && dist < 220 ? 's1'
            : id === 'janice' && dist < 225 ? 's1'
            : id === 'catherine' && dist < 220 ? 's2'
            : id === 'sebastian' && dist < 245 ? 's2'
            : id === 'amelia' && dist < 220 ? 's2'
            : 'hp';
          this.attackCooldown = 24;
        }
        break;

      case 'cornerEscape':
        // Desperate/smart corner escape: side-switch THROW or forward jump-out!
        if (dist < (id === 'dale' ? 132 : 118) && this.attackCooldown === 0 && Math.random() < 0.48) {
          out.action = 'throw'; // Throws opponent INTO the corner behind us!
          this.attackCooldown = 28;
        } else if (me.grounded && this.jumpCooldown === 0 && dist < 210 && Math.random() < 0.22) {
          out.jumpTap = true;
          out.dirs.up = true;
          out.dirs.forward = true;
          this.jumpCooldown = 48;
          this.attackCooldown = 0;
        } else if (id === 'robin' && this.attackCooldown === 0 && Math.random() < 0.25) {
          out.action = 's1';
          this.attackCooldown = 34;
        } else if (id === 'janice' && this.attackCooldown === 0 && Math.random() < 0.26) {
          out.action = 's2';
          this.attackCooldown = 32;
        } else {
          out.dirs.forward = true;
        }
        break;

      case 'approach':
        out.dirs.forward = true;
        if (dist > 290 && (id === 'britt' || id === 'robin' || id === 'janice') && Math.random() < 0.08) {
          out.dash = 1;
        }
        break;

      case 'retreat':
        if (!iAmCornered) {
          out.dirs.back = true;
          if (dist < 150 && Math.random() < 0.05) out.dash = -1;
        } else {
          out.dirs.forward = true;
        }
        break;

      case 'crouch':
        out.dirs.down = true;
        if (this.attackCooldown === 0 && dist < 170 && Math.random() < 0.34) {
          out.action = Math.random() < 0.55 ? 'lk' : 'lp';
          this.attackCooldown = 18;
        }
        break;

      case 'jumpIn':
        if (me.grounded && this.jumpCooldown === 0) {
          out.jumpTap = true;
          out.dirs.up = true;
          out.dirs.forward = true;
          this.jumpCooldown = 46;
          this.attackCooldown = 0; // Immediate air swing window!
        } else {
          out.dirs.forward = true;
        }
        break;

      case 'poke':
        if (this.attackCooldown === 0 && dist < (id === 'robin' || id === 'janice' ? 405 : 245)) {
          const r = Math.random();
          if (me.meter >= 100 && r < 0.16 && dist < (id === 'dale' ? 460 : 280)) out.action = 'super';
          else if (id === 'robin' && dist > 215 && r < 0.56) out.action = 's1';
          else if (id === 'janice' && dist > 230 && r < 0.52) out.action = 's2';
          else if (id === 'janice' && dist <= 220 && r < 0.34) out.action = 's1';
          else if (id === 'britt' && dist < 215 && r < 0.42) out.action = 's2';
          else if (id === 'dale' && dist < 220 && r < 0.34) out.action = 's1';
          else if (id === 'paul' && dist < 225 && r < 0.44) out.action = 's1';
          else if (id === 'andrew' && dist < 205 && r < 0.34) out.action = 's1';
          else if (id === 'catherine' && dist < 230 && r < 0.42) out.action = 's2';
          else if (id === 'sebastian' && dist < 240 && r < 0.42) {
            if (dist < 165) { out.dirs.down = true; out.action = 's1'; }
            else out.action = 's2';
          } else if (id === 'amelia' && dist < 230 && r < 0.40) out.action = 's2';
          else if (r < 0.36) {
            out.action = 'hk';
            if (dist < 230 && Math.random() < 0.22) {
              out.holdHeavy = true;
              this.chargeTimer = 24 + Math.floor(Math.random() * 20);
              this.chargeAction = 'hk';
            }
          }
          else if (r < 0.56) {
            out.action = 'hp';
            if (dist < 210 && Math.random() < 0.26) {
              out.holdHeavy = true;
              this.chargeTimer = 24 + Math.floor(Math.random() * 24);
              this.chargeAction = 'hp';
            }
          }
          else if (r < 0.78) out.action = (id === 'britt' || id === 'catherine' || id === 'sebastian' || id === 'amelia') && dist < 215 ? 's2' : id === 'dale' ? 'hp' : 's1';
          else {
            out.dirs.down = true;
            out.action = 'hk';
          }
          this.attackCooldown = 24 + Math.floor(Math.random() * 14);
        } else {
          out.dirs.forward = dist > 220;
        }
        break;

      case 'pressure':
        if (this.attackCooldown === 0) {
          const r = Math.random();
          if (dist < 115 && r < p.throwChance) {
            out.action = 'throw'; // Classic close-range strike/throw mixup!
          } else if (me.meter >= 100 && r < 0.24 && dist < 220) {
            out.action = 'super';
          } else if (id === 'janice' && r < 0.22) {
            // Mix low Turbo Vacuum vs overhead Ski Slalom up close (rest goes to crisp 4F LP / 5F LK!)
            out.action = Math.random() < 0.62 ? 's1' : 's2';
          } else if (id === 'paul' && r < 0.34) {
            // Mix low sweep vs Big Boot / Passport Stamp pressure!
            const pr2 = Math.random();
            if (pr2 < 0.38) { out.dirs.down = true; out.action = 'hk'; }
            else if (pr2 < 0.68) out.action = 's2'; // Passport Stamp!
            else out.action = 's1';
          } else if (id === 'catherine' && r < 0.30) {
            // Mix Soap Blitz rush with Blessed Guard bait!
            if (Math.random() < 0.34) { out.dirs.down = true; out.action = 's1'; }
            else out.action = 's2';
          } else if (id === 'sebastian' && r < 0.28) {
            // Mix low Sand Bunker Blast vs Sweep!
            if (Math.random() < 0.55) { out.dirs.down = true; out.action = 's1'; }
            else { out.dirs.down = true; out.action = 'hk'; }
          } else if (id === 'amelia' && r < 0.28) {
            // Mix Pantry Slip trap vs Hairdryer Blast pressure!
            if (Math.random() < 0.42) { out.dirs.down = true; out.action = 's1'; }
            else out.action = 's2';
          } else if (r < 0.42) {
            out.action = 'lp';
          } else if (r < 0.58) {
            out.action = 'lk';
          } else if (r < 0.74) {
            out.dirs.down = true;
            out.action = 'hk';
          } else if (r < 0.88) {
            out.action = 'hp';
            if (dist < 185 && Math.random() < 0.22) {
              // Guard-crush threat charged heavy!
              out.holdHeavy = true;
              this.chargeTimer = 22 + Math.floor(Math.random() * 22);
              this.chargeAction = 'hp';
            }
          } else {
            out.action = (id === 'britt' || id === 'catherine' || id === 'sebastian' || id === 'amelia') ? 's2' : 's1';
          }
          this.attackCooldown = 17 + Math.floor(Math.random() * 12);
        }
        break;

      default:
        break;
    }

    return out;
  }
}
