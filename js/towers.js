// towers.js
// Tower stats (base + upgrades), targeting, firing, and projectiles.

DD.Towers = (function () {
  const ADD = ['range', 'acc'];
  const MUL = ['dmgMul', 'rateMul', 'vsRotor', 'vsFixed', 'vsHeavy', 'splashMul'];

  function applyMods(s, mods) {
    for (const k in mods) {
      const v = mods[k];
      if (ADD.includes(k)) s[k] += v;
      else if (MUL.includes(k)) s[k] *= v;
      else if (k === 'tracking') s.tracking = Math.max(s.tracking, v);
      else if (k === 'setRange') s.range = v;
      else if (k === 'setMinRange') s.minRange = v;
      else if (k === 'setRate') s.rate = v;
      else if (v && typeof v === 'object' && !Array.isArray(v)) s[k] = Object.assign({}, s[k] || {}, v);
      else s[k] = v;
    }
  }

  // Base stats plus every upgrade bought, in order.
  function computeStats(t) {
    const def = DD.TOWERS[t.type];
    const s = {
      kind: def.kind, range: def.range, minRange: def.minRange || 0,
      dmg: def.dmg || 0, rate: def.rate || 0, acc: def.acc || 0, tracking: def.tracking || 0,
      splash: def.splash || 0, targets: 1, salvo: 1,
      dmgMul: 1, rateMul: 1, vsRotor: def.vsRotor || 1, vsFixed: def.vsFixed || 1, vsHeavy: def.vsHeavy || 1, splashMul: 1,
      preferBig: !!def.preferBig, noSmall: !!def.noSmall, heat: def.heat ? { ...def.heat } : null, jam: def.jam ? { ...def.jam } : null,
      accNear: def.accNear || 1, accFar: def.accFar || 1, trackNear: def.trackNear || 0, lockOn: def.lockOn || null,
      aura: def.aura ? { ...def.aura } : null, repair: def.repair ? { ...def.repair } : null,
    };
    if (t.path !== null) {
      const tiers = def.paths[t.path].tiers;
      for (let i = 0; i < t.level; i++) applyMods(s, tiers[i].mods);
    }
    s.dmg *= s.dmgMul;
    s.rate *= s.rateMul;
    s.splash *= s.splashMul;
    return s;
  }

  function damageMul(s, d) {
    let m = d.def.frame === 'rotor' ? s.vsRotor : s.vsFixed;
    if (d.def.size === 'heavy') m *= s.vsHeavy;
    return m;
  }

  function hitChance(acc, tracking, d, g) {
    const ev = g.droneEvasion(d);
    return Math.max(0.03, Math.min(0.99, acc * (1 - ev * (1 - tracking))));
  }

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  // Drones this tower could shoot right now, best target first.
  function candidates(t, g, range, filter) {
    const list = [];
    for (const d of g.drones) {
      if (d.dead || d.hijacked) continue;
      const dd = dist(t, d);
      if (dd > range || dd < t.minR) continue;
      if (filter && !filter(d)) continue;
      // SAMs won't spend missiles on small drones (decoys still look like Lances to them)
      if (t.stats.noSmall && DD.DRONES[(d.def.looksLike && !g.radarOnline()) ? d.def.looksLike : d.type].size === 'small') continue;
      list.push(d);
    }
    // What the tower thinks a drone's health is: decoys look like Lances unless the Radar is online
    const hp = (d) => (d.def.looksLike && !g.radarOnline()) ? DD.DRONES[d.def.looksLike].hp * (d.hp / d.maxHp) : d.hp;
    const mode = t.priority || 'auto';
    if (mode === 'strong') list.sort((a, b) => hp(b) - hp(a));
    else if (mode === 'weak') list.sort((a, b) => hp(a) - hp(b));
    else if (mode === 'far') list.sort((a, b) => dist(t, b) - dist(t, a));
    else if (mode === 'close') list.sort((a, b) => dist(t, a) - dist(t, b));
    else if (t.stats.preferBig) {
      const apparent = (d) => (d.def.looksLike && !g.radarOnline()) ? DD.DRONES[d.def.looksLike].hp : d.maxHp;
      list.sort((a, b) => (b.def.frame === 'fixed') - (a.def.frame === 'fixed') || apparent(b) - apparent(a));
    } else {
      list.sort((a, b) => a.goalDist - b.goalDist); // closest to hitting its target first
    }
    return list;
  }

  // Accuracy and tracking at this distance: guns with accNear/accFar get better as drones close in.
  // Guns with lockOn also improve the longer they stay on the same drone.
  function aimAt(t, d, g) {
    const s = t.stats, f = Math.min(1, dist(t, d) / Math.max(1, t.range)); // 0 point-blank, 1 at max range
    let acc = t.acc * (s.accNear + (s.accFar - s.accNear) * f), tracking = s.tracking + s.trackNear * (1 - f);
    if (s.lockOn) {
      if (t.aimTarget !== d) { t.aimTarget = d; t.aimStart = g.time; }
      const lock = Math.min(1, (g.time - t.aimStart) / s.lockOn.time);
      acc *= 1 + s.lockOn.acc * lock;
      tracking += s.lockOn.track * lock;
    }
    return { acc, tracking: Math.min(1, tracking) };
  }

  function fireGun(t, d, g) {
    const s = t.stats, aim = aimAt(t, d, g);
    const hit = g.rng.random() < hitChance(aim.acc, aim.tracking, d, g);
    if (g.effects.length < 500) g.effects.push({ kind: 'tracer', x1: t.x, y1: t.y, x2: d.x + (hit ? 0 : g.rng.range(-8, 8)), y2: d.y + (hit ? 0 : g.rng.range(-8, 8)), life: 0.07, max: 0.07, color: t.def.color });
    if (!hit) return;
    const c = rollCrit(t, g);
    g.damageDrone(d, s.dmg * t.dmgBonus * damageMul(s, d) * (c ? c.mult : 1), t);
    applyCrit(c, d, g);
    if (s.slowOnHit) { d.hitSlow = s.slowOnHit; d.hitSlowUntil = g.time + 1; }
  }

  function fireFlak(t, d, g) {
    const s = t.stats, U = g.U;
    const hit = g.rng.random() < hitChance(t.acc, s.tracking, d, g);
    // Dispersion: every shell lands somewhere around the aim point. A "hit" lands close enough to
    // catch the target in the blast; a miss lands further out and may only clip it, or nothing.
    const D = DD.CONFIG.flakDispersion;
    const ang = g.rng.range(0, Math.PI * 2);
    const r = (hit ? g.rng.range(0, D.hit) : g.rng.range(D.missMin, D.missMax)) * U;
    const bx = d.x + Math.cos(ang) * r, by = d.y + Math.sin(ang) * r;
    const radius = s.splash * U;
    const c = rollCrit(t, g);
    if (g.effects.length < 500) g.effects.push({ kind: 'shell', x1: t.x, y1: t.y, x2: bx, y2: by, life: 0.12, max: 0.12, color: '#ffe2a8' });
    for (const o of g.drones) {
      if (o.dead) continue;
      const dd = Math.hypot(o.x - bx, o.y - by);
      if (dd > radius) continue;
      const falloff = 1 - (1 - DD.CONFIG.flakEdgeDamage) * (dd / Math.max(1, radius)); // full damage at the centre
      g.damageDrone(o, s.dmg * t.dmgBonus * damageMul(s, o) * falloff * (c ? c.mult : 1), t);
    }
    if (hit) applyCrit(c, d, g);
    g.effects.push({ kind: 'burst', x: bx, y: by, r: radius, life: 0.25, max: 0.25, color: '#ffcf7a' });
    if (s.flakCloud) g.clouds.push({ x: bx, y: by, r: radius * 1.2, dps: s.flakCloud.dps, life: s.flakCloud.time, max: s.flakCloud.time, from: t });
  }

  function launch(t, d, g, opts) {
    g.projectiles.push({
      kind: opts.kind, x: t.x, y: t.y, target: d, from: t, stats: t.stats,
      speed: (opts.kind === 'interceptor' ? 4 : 6) * g.U,
      dmg: opts.dmg, bossDmg: opts.bossDmg, acc: opts.acc ?? 1, tracking: opts.tracking ?? 1,
      killSmall: !!opts.killSmall, alwaysHit: opts.kind === 'interceptor', trail: [], crit: rollCrit(t, g),
    });
  }

  const isCombat = (t) => ['gun', 'flak', 'missile', 'jammer'].includes(t.stats.kind);

  // Overseer crits: roll once per shot. Returns the crit (with its multiplier and effects) or null.
  function rollCrit(t, g) {
    if (!t.crit || g.rng.random() >= t.crit.chance) return null;
    g.stats.crits = (g.stats.crits || 0) + 1;
    return t.crit;
  }
  function applyCrit(c, d, g) {
    if (!c || d.dead) return;
    if (c.slow) { d.hitSlow = Math.max(d.hitSlowUntil > g.time ? d.hitSlow : 0, c.slow); d.hitSlowUntil = g.time + 2; }
    if (c.mark) { d.markedUntil = g.time + 3; d.markMul = 1 + c.mark; }
    if (c.stun && !d.def.boss) d.stunUntil = g.time + c.stun;
    if (g.effects.length < 500) g.effects.push({ kind: 'ring', x: d.x, y: d.y, r: 9, life: 0.3, max: 0.3, color: '#7dffd8' });
  }

  function updateTower(t, dt, g) {
    if (t.wrecked) return;
    if (t.stats.repair && t.stats.repair.regen && t.supplied && g.phase === 'wave') { // Engineer Post workshop: nearby towers repair themselves
      const R = t.stats.repair.regen;
      for (const o of g.towers) if (!o.wrecked && o.hp < o.maxHp && DD.Hex.dist(o.c, o.r, t.c, t.r) <= R.range) o.hp = Math.min(o.maxHp, o.hp + R.hps * dt);
    }
    if (!t.supplied || t.jammedUntil > g.time) return;
    const s = t.stats;

    // Laser: continuous beam that ramps up while it holds one target. Never misses.
    if (s.laser) {
      let d = t.beamTarget;
      if (!d || d.dead || d.hijacked || dist(t, d) > t.range) {
        d = candidates(t, g, t.range)[0] || null;
        t.beamTarget = d; t.beamTime = 0;
      }
      if (d) {
        t.beamTime += dt;
        const dps = Math.min(s.laser.max, s.laser.dps + s.laser.ramp * t.beamTime);
        g.damageDrone(d, dps * dt * t.dmgBonus * damageMul(s, d), t, false);
      }
    } else if (s.heat && t.coolUntil > g.time) {
      t.cd = Math.max(0, t.cd); // overheated: barrels cooling down
    } else if (s.kind === 'gun' || s.kind === 'flak' || s.kind === 'missile') {
      t.cd -= dt;
      if (s.heat) {
        // Heat builds while there's something to shoot and bleeds off when idle
        const busy = candidates(t, g, t.range).length > 0;
        t.heatT = Math.max(0, (t.heatT || 0) + (busy ? dt : -dt * s.heat.time / s.heat.cool));
        if (t.heatT >= s.heat.time) {
          t.heatT = 0; t.coolUntil = g.time + s.heat.cool;
          g.effects.push({ kind: 'ring', x: t.x, y: t.y, r: 16, life: 0.6, max: 0.6, color: '#ff8a3d' });
        }
      }
      if (t.cd <= 0) {
        const want = s.kind === 'missile' ? s.salvo : s.targets;
        let list = candidates(t, g, t.range);
        // Lock-on guns stick with the drone they're already tracking while it stays in range
        if (s.lockOn && want === 1 && t.aimTarget && list.includes(t.aimTarget)) list = [t.aimTarget];
        list = list.slice(0, want);
        if (!list.length) t.cd = 0;
        let shots = 0;
        while (list.length && t.cd <= 0 && shots < 30) {
          if (s.kind === 'missile') {
            for (let i = 0; i < s.salvo; i++) {
              launch(t, list[i % list.length], g, { kind: 'missile', dmg: s.dmg * t.dmgBonus, bossDmg: s.bossDmg, acc: t.acc, tracking: s.tracking });
            }
          } else {
            for (const d of list) {
              if (d.dead) continue;
              if (s.kind === 'flak') fireFlak(t, d, g); else fireGun(t, d, g);
            }
          }
          t.cd += 1 / s.rate;
          shots++;
        }
      }
    }

    // Secondary weapon (MANPADS missiles or interceptor drones)
    if (s.sec) {
      t.secCd -= dt;
      if (t.secCd <= 0) {
        const sec = s.sec;
        const list = candidates(t, g, sec.range * g.U, d => !sec.onlyFixed || d.def.frame === 'fixed');
        if (list.length) {
          for (let i = 0; i < (sec.count || 1); i++) launch(t, list[i % list.length], g, sec);
          t.secCd = sec.cd;
        } else t.secCd = 0;
      }
    }

    // EW: spoofing and hijacking
    if (s.spoof) {
      t.spoofCd -= dt;
      if (t.spoofCd <= 0) {
        const d = candidates(t, g, t.range, d => d.def.frame === 'fixed' && !d.def.boss && !(d.spoofUntil > g.time))[0];
        if (d) {
          d.spoofUntil = g.time + 6;
          d.spoofPoint = g.randomEdgePoint(true);
          g.effects.push({ kind: 'ring', x: d.x, y: d.y, r: 14, life: 0.5, max: 0.5, color: t.def.color });
          t.spoofCd = s.spoof.cd;
        } else t.spoofCd = 0.5;
      }
    }
    if (s.hijack) {
      t.hijackCd -= dt;
      if (t.hijackCd <= 0) {
        const d = candidates(t, g, t.range, d => !d.def.boss).sort((a, b) => b.maxHp - a.maxHp)[0];
        if (d) {
          let other = null, best = 5 * g.U;
          for (const o of g.drones) {
            if (o === d || o.dead) continue;
            const dd = dist(o, d);
            if (dd < best) { best = dd; other = o; }
          }
          g.effects.push({ kind: 'ring', x: d.x, y: d.y, r: 16, life: 0.6, max: 0.6, color: t.def.color });
          if (other) {
            g.effects.push({ kind: 'tracer', x1: d.x, y1: d.y, x2: other.x, y2: other.y, life: 0.3, max: 0.3, color: t.def.color });
            g.damageDrone(other, Math.max(40, d.def.dmg * 1.5), t);
            g.explode(other.x, other.y, 18);
          }
          g.killDrone(d, true, t);
          t.hijackCd = s.hijack.cd;
        } else t.hijackCd = 0.5;
      }
    }
  }

  function updateProjectile(p, dt, g) {
    let d = p.target;
    if (!d || d.dead || d.hijacked) {
      // Look for a new target nearby, else fizzle out
      d = null;
      let best = 3 * g.U;
      for (const o of g.drones) {
        if (o.dead) continue;
        const dd = dist(p, o);
        if (dd < best) { best = dd; d = o; }
      }
      p.target = d;
      if (!d) { p.dead = true; g.effects.push({ kind: 'burst', x: p.x, y: p.y, r: 6, life: 0.2, max: 0.2, color: '#888' }); return; }
    }
    const dx = d.x - p.x, dy = d.y - p.y, dd = Math.hypot(dx, dy);
    p.trail.push([p.x, p.y]);
    if (p.trail.length > 8) p.trail.shift();
    if (dd <= p.speed * dt + 4) {
      p.dead = true;
      const hit = p.alwaysHit || g.rng.random() < hitChance(p.acc, p.tracking, d, g);
      if (hit) {
        let dmg = (d.def.boss && p.bossDmg) ? p.bossDmg : p.dmg;
        if (p.killSmall && d.def.size === 'small') dmg = 9999;
        g.damageDrone(d, dmg * damageMul(p.stats, d) * (p.crit ? p.crit.mult : 1), p.from);
        applyCrit(p.crit, d, g);
        g.explode(d.x, d.y, p.kind === 'missile' ? 14 : 8);
      } else {
        g.effects.push({ kind: 'burst', x: d.x + 12, y: d.y - 8, r: 8, life: 0.25, max: 0.25, color: '#999' });
      }
      return;
    }
    p.x += dx / dd * p.speed * dt;
    p.y += dy / dd * p.speed * dt;
    p.angle = Math.atan2(dy, dx);
  }

  return { computeStats, updateTower, updateProjectile, applyMods, isCombat };
})();
