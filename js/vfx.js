// vfx.js
// Purely visual effects: explosions, falling debris, smoke, missile smoke trails, flak puffs and burning sites.
// Same rules as fx.js: it only reads game state (by wrapping a few DD.Game methods and looking at the
// state each frame), uses Math.random and never the game's seeded random streams, and isn't part of the
// rules snapshot (tools/snapshot-sim.js). So runs, replays and the daily leaderboard are unaffected.
// Particles age on their own clock that follows the game speed, so they freeze when paused and keep pace at 3x.

DD.Vfx = {
  parts: [], game: null, clock: 0, lastReal: 0,
  seen: new WeakSet(), hitT: new WeakMap(), emitT: new WeakMap(),
  MAX: 300, MAX_REDUCED: 70, // hard caps on live particles (full / reduced effects)
  WIND: { x: 9, y: -5 },      // smoke drifts gently one way, so the map reads as one place

  reduced() { return !!(DD.Fx && DD.Fx.set && DD.Fx.set.reducedFx); },
  live(g) { return DD.app && g === DD.app.game && !g.restoring; },

  // ---------- particles ----------
  // kinds: spark, fire, smoke, debris, ring, flake (tiny glowing ember), later (a delayed explosion)
  add(p, must) {
    const cap = this.reduced() ? this.MAX_REDUCED : this.MAX;
    if (this.parts.length >= cap) {
      if (!must) return;
      const i = this.parts.findIndex(o => o.kind === 'smoke'); // make room by dropping the oldest smoke
      this.parts.splice(i < 0 ? 0 : i, 1);
    }
    p.t0 = this.clock;
    this.parts.push(p);
  },
  rnd(a, b) { return a + Math.random() * (b - a); },

  // ground = drawn under towers and drones (burning sites, wrecks, dust), else above them
  smoke(x, y, r0, r1, life, shade, alpha, must, ground) {
    const w = this.WIND;
    this.add({ kind: 'smoke', x, y, vx: w.x * this.rnd(0.6, 1.3), vy: w.y * this.rnd(0.6, 1.3), r0, r1, life, shade, alpha, ground }, must);
  },
  fireball(x, y, r, life = 0.35) { this.add({ kind: 'fire', x, y, r, life }, true); },
  sparks(x, y, n, color, speed = 120, life = 0.16) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * this.rnd(0.5, 1);
      this.add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * this.rnd(0.7, 1.2), color });
    }
  },
  debris(x, y, n, size, colors, burning) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = this.rnd(25, 70) * Math.sqrt(size / 2);
      this.add({ kind: 'debris', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, z: this.rnd(2, 6), vz: this.rnd(25, 55),
        rot: Math.random() * 6, vr: this.rnd(-14, 14), size: size * this.rnd(0.6, 1.3), color: colors[i % colors.length],
        burning: burning && i % 2 === 0, life: this.rnd(0.9, 1.4), landed: false });
    }
  },

  // A drone going down. Light drones pop; armored and heavy ones break apart; bosses go up in stages.
  death(g, d) {
    const def = d.def, low = this.reduced();
    const heavy = def.size === 'heavy' || (def.armor || 0) >= 4;
    const s = def.boss ? 2.6 : def.miniBoss ? 1.9 : heavy ? 1.45 : def.size === 'medium' ? 1 : 0.75;
    this.fireball(d.x, d.y, 9 * s, 0.3 + 0.1 * s);
    if (!low) {
      const dark = '#2b2a28', body = def.color;
      this.debris(d.x, d.y, Math.round(2 + 3 * s), 1.6 + s * 0.8, [dark, body, '#55524d'], heavy || def.boss || def.miniBoss);
      if (heavy || def.boss || def.miniBoss) this.sparks(d.x, d.y, Math.round(4 * s), '#ffd27a', 160, 0.3);
    }
    const puffs = low ? 1 : Math.round(1 + 1.5 * s);
    for (let i = 0; i < puffs; i++) this.smoke(d.x + this.rnd(-4, 4) * s, d.y + this.rnd(-4, 4) * s, 3 * s, 9 * s, this.rnd(0.9, 1.5) + 0.2 * s, 45, 0.45, i === 0);
    // follow-up blasts on the big ones
    const extra = def.boss ? (low ? 1 : 4) : def.miniBoss ? (low ? 0 : 2) : heavy && !low ? 1 : 0;
    for (let i = 0; i < extra; i++) {
      this.add({ kind: 'later', x: d.x + this.rnd(-12, 12) * s / 2, y: d.y + this.rnd(-12, 12) * s / 2, life: 0.12 + i * 0.16 + Math.random() * 0.1, size: s * this.rnd(0.45, 0.7) }, true);
    }
    if (def.boss || def.miniBoss) this.add({ kind: 'ring', x: d.x, y: d.y, r: 26 * s, life: 0.5 }, true);
  },

  // A round landing: sparks, brighter and more of them when it rattles off armor.
  hit(g, d) {
    const low = this.reduced(), now = this.clock, last = this.hitT.get(d) ?? -1;
    if (now - last < (low ? 0.18 : 0.06)) return; // fast guns would otherwise make a fountain
    this.hitT.set(d, now);
    const armored = (d.def.armor || 0) > 0;
    this.sparks(d.x, d.y, low ? 1 : armored ? 3 : 2, armored ? '#fff6d8' : '#ffc46b', armored ? 150 : 100);
  },

  // Any game explosion (missile hits, bombs, one-way strikes, wrecked towers): leave smoke where it was.
  boom(x, y, r) {
    if (r < 12) return;
    const low = this.reduced();
    this.smoke(x, y, r * 0.25, r * 0.8, 1 + r / 40, 50, 0.4);
    if (!low && r >= 16) this.debris(x, y, Math.min(6, Math.round(r / 6)), 1.8, ['#3a332b', '#5a5046', '#2a2622'], r >= 24);
  },

  // ---------- listening to the game ----------
  hook() {
    const P = DD.Game.prototype, V = this;
    const wrap = (name, fn) => { const orig = P[name]; if (!orig) return; P[name] = function (...a) { return V.live(this) ? fn.call(this, orig, a) : orig.apply(this, a); }; };
    wrap('killDrone', function (orig, a) {
      const d = a[0], was = d.dead;
      const r = orig.apply(this, a);
      if (!was && d.dead) { V.sync(this); V.death(this, d); }
      return r;
    });
    wrap('damageDrone', function (orig, a) {
      const [d, , , perHit] = a, was = d.dead;
      const r = orig.apply(this, a);
      if (!was && perHit !== false) { V.sync(this); V.hit(this, d); }
      return r;
    });
    wrap('explode', function (orig, a) { V.sync(this); V.boom(a[0], a[1], a[2]); return orig.apply(this, a); });
  },

  // New run or a restored save: drop everything from the old one.
  sync(g) {
    if (this.game !== g) { this.parts = []; this.game = g; this.seen = new WeakSet(); this.emitT = new WeakMap(); }
  },
  clear() { this.parts = []; },

  // ---------- each frame ----------
  // Called by main.js once per frame before the game steps. Spawns continuous smoke (missiles,
  // burning sites, flak puffs) and moves particles.
  update(g, speed) {
    this.sync(g);
    const real = performance.now(), dt = Math.min(0.1, Math.max(0, (real - (this.lastReal || real)) / 1000)) * (speed || 0);
    this.lastReal = real;
    if (!dt || !this.live(g)) return;
    this.clock += dt;
    const low = this.reduced(), now = this.clock;
    const every = (obj, gap) => { const t = this.emitT.get(obj); if (t !== undefined && now - t < gap) return false; this.emitT.set(obj, now); return true; };
    // missile smoke trails
    if (!low) for (const p of g.projectiles) {
      if (p.kind !== 'missile' || p.dead) continue;
      if (every(p, 0.035)) this.smoke(p.x, p.y, 1.2, 4.5, 0.55, 205, 0.32);
    }
    // flak bursts leave a dark puff; missed missiles a grey one
    for (const e of g.effects) {
      if (e.kind !== 'burst' || this.seen.has(e)) continue;
      this.seen.add(e);
      const flak = e.color === '#ffcf7a';
      this.smoke(e.x, e.y, e.r * (flak ? 0.35 : 0.4), e.r * (flak ? 0.9 : 1), flak ? 0.9 : 0.6, flak ? 32 : 120, flak ? 0.42 : 0.3);
      if (flak && !low) this.sparks(e.x, e.y, 3, '#ffb35c', 140, 0.12);
    }
    // railgun shots throw sparks along the line, and a puff where the slug leaves the barrel
    for (const e of g.effects) {
      if (e.kind !== 'rail' || this.seen.has(e)) continue;
      this.seen.add(e);
      this.smoke(e.x1, e.y1, 2, 6, 0.6, 200, 0.3);
      if (!low) for (let i = 0; i < 6; i++) { const f = Math.random(); this.sparks(e.x1 + (e.x2 - e.x1) * f, e.y1 + (e.y2 - e.y1) * f, 1, '#c8d4ff', 90, 0.1); }
    }
    // damaged sites smoke, then burn; fallen ones smoulder
    for (const s of g.map.sites) {
      const st = this.siteState(s);
      if (!st) continue;
      const gap = st === 'rubble' ? 1.1 : st === 'burning' ? 0.16 : 0.5;
      if (!every(s, gap * (low ? 2.5 : 1))) continue;
      const ox = this.rnd(-7, 7), oy = this.rnd(-6, 4);
      if (st === 'burning') {
        this.smoke(s.x + ox, s.y + oy, 3, 11, this.rnd(1.6, 2.4), 28, 0.4, false, true);
        if (!low && Math.random() < 0.4) this.add({ kind: 'flake', x: s.x + ox, y: s.y + oy, vx: this.WIND.x * 1.6 + this.rnd(-6, 6), vy: this.WIND.y * 1.6 - this.rnd(4, 12), life: this.rnd(0.6, 1.1) });
      } else if (st === 'smoking') this.smoke(s.x + ox, s.y + oy, 2.5, 8, this.rnd(1.3, 1.9), 95, 0.3, false, true);
      else this.smoke(s.x + ox, s.y + oy, 2, 7, this.rnd(1.8, 2.6), 70, 0.2, false, true);
    }
    // wrecked towers smoulder until rebuilt
    for (const t of g.towers) if (t.wrecked && every(t, low ? 2.4 : 0.9)) this.smoke(t.x + this.rnd(-4, 4), t.y + this.rnd(-4, 4), 2, 7, 1.8, 60, 0.22, false, true);

    // physics (anything spawned inside this loop lands in the fresh this.parts)
    const cur = this.parts;
    this.parts = [];
    for (const p of cur) {
      const age = now - p.t0;
      if (age > p.life || age < 0) {
        if (p.kind === 'later') { // a delayed secondary explosion goes off
          this.fireball(p.x, p.y, 9 * p.size, 0.3);
          if (!low) this.debris(p.x, p.y, 2, 1.6, ['#2b2a28', '#ffb35c'], true);
          this.smoke(p.x, p.y, 3 * p.size, 9 * p.size, 1.2, 40, 0.4);
        }
        continue;
      }
      if (p.kind === 'spark' || p.kind === 'flake') { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 1 - 3 * dt; p.vy *= 1 - 3 * dt; }
      else if (p.kind === 'smoke') { p.x += p.vx * dt; p.y += p.vy * dt; }
      else if (p.kind === 'debris' && !p.landed) {
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
        p.vz -= 160 * dt; p.z += p.vz * dt;
        if (p.z <= 0) { // hit the ground: a puff of dust, then it lies there and fades
          p.z = 0; p.landed = true; p.vr = 0;
          if (!low && Math.random() < 0.6) this.smoke(p.x, p.y, 1, 4, 0.5, 110, 0.3, false, true);
        }
        if (p.burning && every(p, 0.07)) this.smoke(p.x, p.y - p.z, 1, 3.5, 0.5, 40, 0.35);
      }
      this.parts.push(p);
    }
  },

  // How a site looks right now: null (fine), 'smoking', 'burning' or 'rubble'
  siteState(s) {
    if (s.evacuated) return null;
    if (s.kind === 'civ' ? s.destroyed : (s.disabled && !s.destroyed)) return 'rubble';
    if (s.destroyed || s.disabled) return null;
    const f = s.hp / s.maxHp;
    return f < 0.35 ? 'burning' : f < 0.7 ? 'smoking' : null;
  },

  // ---------- drawing ----------
  // layer 'low' = smoke on the ground (sites, wrecks, landed debris), drawn under towers and drones.
  // layer 'high' = explosions, flak and missile smoke, falling debris, drawn above them.
  draw(ctx, g, layer) {
    if (this.game !== g || !this.parts.length) return;
    const now = this.clock;
    ctx.save();
    for (const p of this.parts) {
      const age = now - p.t0, k = age / p.life;
      if (k < 0 || k > 1) continue;
      if (this.layerOf(p) !== layer) continue;
      switch (p.kind) {
        case 'smoke': {
          const r = p.r0 + (p.r1 - p.r0) * Math.sqrt(k);
          const a = p.alpha * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
          ctx.fillStyle = `rgba(${p.shade},${p.shade},${Math.min(255, p.shade + 6)},${a.toFixed(3)})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
          break;
        }
        case 'fire': {
          const r = p.r * (0.55 + 0.6 * Math.sqrt(k)), a = 1 - k;
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = `rgba(255,${Math.round(90 + 80 * a)},30,${(0.55 * a).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = `rgba(255,240,200,${(0.9 * a * a).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.45 * (1 - k * 0.5), 0, Math.PI * 2); ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
          break;
        }
        case 'spark': {
          ctx.strokeStyle = p.color; ctx.globalAlpha = 1 - k; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025); ctx.stroke();
          ctx.globalAlpha = 1;
          break;
        }
        case 'flake': {
          ctx.fillStyle = `rgba(255,${Math.round(140 + 80 * (1 - k))},60,${(1 - k).toFixed(3)})`;
          ctx.fillRect(p.x - 0.7, p.y - 0.7, 1.4, 1.4);
          break;
        }
        case 'debris': {
          const fade = p.landed ? Math.max(0, 1 - Math.max(0, k - 0.5) / 0.5) : 1;
          if (!p.landed) { // shadow on the ground below a falling piece
            ctx.fillStyle = 'rgba(0,0,0,0.25)';
            ctx.fillRect(p.x - p.size / 2, p.y - p.size / 4, p.size, p.size / 2);
          }
          ctx.save();
          ctx.translate(p.x, p.y - p.z * 0.6); ctx.rotate(p.rot);
          ctx.globalAlpha = fade;
          const s = p.size * (1 + p.z / 40);
          ctx.fillStyle = p.color; ctx.fillRect(-s / 2, -s / 3, s, s * 0.66);
          if (p.burning && !p.landed) { ctx.fillStyle = '#ffb35c'; ctx.fillRect(-s / 4, -s / 4, s / 2, s / 2); }
          ctx.restore();
          break;
        }
        case 'ring': {
          ctx.strokeStyle = `rgba(255,220,170,${(0.6 * (1 - k)).toFixed(3)})`; ctx.lineWidth = 2.5 * (1 - k) + 0.5;
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.3 + 0.7 * Math.sqrt(k)), 0, Math.PI * 2); ctx.stroke();
          break;
        }
      }
    }
    ctx.restore();
  },
  layerOf(p) {
    if (p.kind === 'later') return 'none';
    if (p.kind === 'debris') return p.landed ? 'low' : 'high';
    if (p.kind === 'smoke') return p.ground ? 'low' : 'high';
    return 'high';
  },
};
