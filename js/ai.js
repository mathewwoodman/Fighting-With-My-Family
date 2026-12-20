// Expressive Street Fighter-style CPU AI (footsies, blocking, anti-air, combos, projectiles, specials)

export class FighterAI {
  constructor(difficulty = 'normal') {
    this.difficulty = difficulty; // 'easy' | 'normal' | 'hard' | 'demo'
    this.decisionTimer = 0;
    this.intent = 'idle'; // 'approach' | 'retreat' | 'crouch' | 'block' | 'idle'
    this.jumpCooldown = 0;
    this.attackCooldown = 0;
    this.comboStep = 0;
  }

  getParams() {
    switch (this.difficulty) {
      case 'easy':
        return { reactChance: 0.22, blockChance: 0.25, specialChance: 0.28, aggro: 0.45, comboChance: 0.25, delay: 14 };
      case 'hard':
        return { reactChance: 0.72, blockChance: 0.74, specialChance: 0.62, aggro: 0.82, comboChance: 0.78, delay: 6 };
      case 'demo':
        return { reactChance: 0.56, blockChance: 0.46, specialChance: 0.65, aggro: 0.84, comboChance: 0.65, delay: 8 };
      case 'normal':
      default:
        return { reactChance: 0.46, blockChance: 0.52, specialChance: 0.48, aggro: 0.66, comboChance: 0.52, delay: 9 };
    }
  }

  reset() {
    this.decisionTimer = 0;
    this.intent = 'idle';
    this.jumpCooldown = 0;
    this.attackCooldown = 0;
    this.comboStep = 0;
  }

  // Returns synthetic { dirs, action, dash } compatible with combat engine
  think(me, opp, projectiles, dummyMode = null) {
    const out = {
      dirs: { up: false, down: false, forward: false, back: false },
      action: null,
      dash: 0,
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
      // 'cpu' falls through to live AI
    }

    const p = this.getParams();
    const dist = Math.abs(opp.x - me.x);
    if (this.jumpCooldown > 0) this.jumpCooldown--;
    if (this.attackCooldown > 0) this.attackCooldown--;
    if (this.decisionTimer > 0) this.decisionTimer--;

    // Incoming projectile defense
    const dangerProj = projectiles.find(
      (pr) => pr.owner !== me.slot && Math.abs(pr.x - me.x) < 270 && ((pr.x - me.x) * pr.vx < 0)
    );
    if (dangerProj && Math.random() < p.blockChance) {
      if (dist > 280 && me.grounded && this.jumpCooldown === 0 && Math.random() < 0.36) {
        out.dirs.up = true;
        out.dirs.forward = true;
        this.jumpCooldown = 48;
      } else {
        out.dirs.back = true;
      }
      return out;
    }

    // Immediate cancel combo continuation!
    if (me.hasHitCurrentMove && me.moveFrame > 4) {
      if (me.meter >= 100 && Math.random() < 0.55) {
        out.action = 'super';
        return out;
      }
      if (Math.random() < p.comboChance) {
        if (me.currentMoveKey === 'lightPunch') {
          out.action = Math.random() < 0.5 ? 'heavyPunch' : 'crouchKick';
          return out;
        }
        if (me.currentMoveKey === 'lightKick') {
          out.action = Math.random() < 0.5 ? 'heavyKick' : 'special1';
          return out;
        }
        if ((me.currentMoveKey === 'heavyPunch' || me.currentMoveKey === 'heavyKick') && Math.random() < p.specialChance) {
          out.action = Math.random() < 0.55 ? 'special1' : 'special2';
          return out;
        }
      }
    }

    // Defensive blocking when opponent attacks up close
    if (opp.isAttacking && dist < 260) {
      if (this.intent === 'block' || (this.decisionTimer === 0 && Math.random() < p.blockChance)) {
        this.intent = 'block';
        this.decisionTimer = 10;
        out.dirs.back = true;
        if (opp.currentMove?.height === 'low') out.dirs.down = true;
        return out;
      }
    }

    // Anti-air reaction
    if (!opp.grounded && dist < 220 && me.grounded && this.attackCooldown === 0 && Math.random() < p.reactChance * 0.4) {
      out.action = Math.random() < 0.5 ? 'heavyPunch' : 'special1';
      this.attackCooldown = 28;
      return out;
    }

    // Mid-air attack while jumping toward/near opponent (reliable window from peak to landing!)
    if (!me.grounded && dist < 290 && me.vy > -520 && this.attackCooldown === 0 && Math.random() < 0.78) {
      out.action = Math.random() < 0.55 ? 'hk' : 'hp';
      this.attackCooldown = 20;
      return out;
    }

    // Pick new tactical intent
    if (this.decisionTimer === 0) {
      this.decisionTimer = p.delay + Math.floor(Math.random() * 14);
      const r = Math.random();
      if (dist > 340) {
        if (r < p.aggro * 0.48) this.intent = 'approach';
        else if (r < 0.76) this.intent = 'zone';
        else this.intent = 'jumpIn';
      } else if (dist > 175) {
        if (r < p.aggro * 0.46) this.intent = 'approach';
        else if (r < 0.68) this.intent = 'poke';
        else if (r < 0.86) this.intent = 'jumpIn';
        else this.intent = 'retreat';
      } else {
        if (r < p.aggro * 0.66) this.intent = 'pressure';
        else if (r < 0.84) this.intent = 'retreat';
        else this.intent = 'crouch';
      }
    }

    // Execute intent
    switch (this.intent) {
      case 'approach':
        out.dirs.forward = true;
        if (dist > 280 && me.def.id === 'britt' && Math.random() < 0.06) {
          out.dash = 1;
        }
        break;
      case 'retreat':
        out.dirs.back = true;
        if (dist < 140 && Math.random() < 0.05) out.dash = -1;
        break;
      case 'crouch':
        out.dirs.down = true;
        if (this.attackCooldown === 0 && dist < 175 && Math.random() < 0.32) {
          out.action = Math.random() < 0.6 ? 'lk' : 'lp';
          this.attackCooldown = 20;
        }
        break;
      case 'zone':
        if (this.attackCooldown === 0 && Math.random() < p.specialChance * 0.55) {
          if (me.meter >= 100 && Math.random() < 0.25) {
            out.action = 'super';
          } else {
            // Britt zones with Anchor Toss (s1); Robin shoots Football (s2) or lunges with Slide Tackle (s1)!
            out.action = me.def.id === 'britt' ? 's1' : (me.def.id === 'robin' ? (Math.random() < 0.62 ? 's2' : 's1') : (Math.random() < 0.72 ? 's2' : 's1'));
          }
          this.attackCooldown = 50;
        } else {
          out.dirs.forward = true;
        }
        break;
      case 'jumpIn':
        if (me.grounded && this.jumpCooldown === 0) {
          out.dirs.up = true;
          out.dirs.forward = true;
          this.jumpCooldown = 44;
          this.attackCooldown = 0; // Ensure AI can immediately swing once airborne!
        } else {
          out.dirs.forward = true;
        }
        break;
      case 'poke':
        if (this.attackCooldown === 0 && dist < (me.def.id === 'robin' ? 380 : 245)) {
          const r = Math.random();
          if (me.meter >= 100 && r < 0.14) out.action = 'super';
          else if (me.def.id === 'robin' && dist > 210 && r < 0.68) out.action = 's1';
          else if (r < 0.34) out.action = 'hk';
          else if (r < 0.54) out.action = 'hp';
          else if (r < 0.72) out.action = me.def.id === 'britt' && dist < 215 ? 's2' : 's1';
          else if (r < 0.84) out.action = 's1';
          else {
            out.dirs.down = true;
            out.action = 'hk';
          }
          this.attackCooldown = 24 + Math.floor(Math.random() * 14);
        } else {
          out.dirs.forward = Math.random() < 0.6;
        }
        break;
      case 'pressure':
        if (this.attackCooldown === 0) {
          const r = Math.random();
          if (dist < 105 && r < 0.18) {
            out.action = 'throw';
          } else if (me.meter >= 100 && r < 0.22) {
            out.action = 'super';
          } else if (r < 0.42) {
            out.action = 'lp';
          } else if (r < 0.58) {
            out.action = 'lk';
          } else if (r < 0.72) {
            out.dirs.down = true;
            out.action = 'hk';
          } else if (r < 0.85) {
            out.action = 'hp';
          } else {
            out.action = me.def.id === 'britt' ? 's2' : 's1';
          }
          this.attackCooldown = 18 + Math.floor(Math.random() * 12);
        }
        break;
      default:
        break;
    }

    return out;
  }
}
