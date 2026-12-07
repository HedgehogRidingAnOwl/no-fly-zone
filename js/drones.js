// drones.js
// Enemy drones: how each type picks a target and how it flies there.
// Rotorcraft steer straight at their goal and can hover.
// Fixed-wing drones have a turn rate, so they swing wide and circle back.

DD.Drones = (function () {

  function create(g, type, x, y, hpMul) {
    const def = DD.DRONES[type];
    const hp = Math.round(def.hp * hpMul);
    const c = g.mapCenter();
    return {
      id: g.nextId++, type, def, x, y, hp, maxHp: hp,
      heading: DD.M.atan2(c.y - y, c.x - x),
      tgt: null, waypoints: [], dead: false, goalDist: 1e9,
      phase: g.aiRng.random() * Math.PI * 2, t: 0, scanCd: 0,
      launchCd: def.launchEvery || 0, bombCd: def.bombEvery || 0, pathTimer: 0,
      hovering: false, cutTimer: 0, ammo: def.missiles || 0, fireCd: 0,
      smokes: def.smokes || 0, dropCd: 0, bombs: def.firebombs || 0, revealed: !def.stealth,
    };
  }

  // ---------- targets ----------
  const siteAlive = (s) => !s.destroyed && !(s.kind === 'strat' && s.disabled);

  function valid(tgt, g) {
    if (!tgt) return false;
    if (tgt.type === 'site') return siteAlive(tgt.site);
    if (tgt.type === 'tower') return !tgt.tower.dead && !tgt.tower.wrecked;
    if (tgt.type === 'road') return tgt.tile.road;
    return true;
  }

  function goalPos(tgt) {
    if (tgt.type === 'site') return tgt.site;
    if (tgt.type === 'tower') return tgt.tower;
    if (tgt.type === 'road') return tgt.tile.pos;
    return tgt;
  }

  const d2 = (a, b) => DD.M.hypot(a.x - b.x, a.y - b.y);

  function nearestOf(d, list) {
    let best = null, bd = Infinity;
    for (const o of list) { const dd = d2(d, o); if (dd < bd) { bd = dd; best = o; } }
    return best;
  }

  const liveCivs = (g) => g.map.sites.filter(s => s.kind === 'civ' && !s.destroyed);
  const nearestSite = (d, list) => { const s = nearestOf(d, list); return s ? { type: 'site', site: s } : null; };
  // Towers that radiate: what anti-radiation missiles home on
  const isEmitter = (t) => !t.wrecked && !t.dead && ['jammer', 'support'].includes(t.stats ? t.stats.kind : t.def.kind);
  const emitters = (g) => g.towers.filter(isEmitter);
  // The tower at the heart of your tightest cluster (most towers on it and its 6 neighbours), skipping ones this drone already hit
  function cluster(d, g) {
    let best = null, bs = -Infinity;
    for (const t of g.towers) {
      if (t.wrecked || (d.done && d.done.has(t))) continue;
      let n = 0;
      for (const o of g.towers) if (!o.wrecked && DD.Hex.dist(o.c, o.r, t.c, t.r) <= 1) n++;
      const sc = n * 1000 + t.invested / 20 - d2(d, t) / g.U;
      if (sc > bs) { bs = sc; best = t; }
    }
    return best;
  }
  const exitPoint = (g) => ({ type: 'point', ...g.randomEdgePoint(false), exit: true });

  const choose = {
    // Hornet: nearest structure. With a Watcher overhead, it goes for your best tower instead.
    nearest(d, g) {
      const watcher = g.drones.some(o => o.type === 'watcher' && !o.dead);
      const towers = g.towers.filter(t => !t.wrecked);
      if (watcher && towers.length) {
        const near = towers.filter(t => d2(d, t) < 8 * g.U).sort((a, b) => b.invested - a.invested)[0];
        if (near) return { type: 'tower', tower: near };
      }
      const options = [...towers.map(t => ({ type: 'tower', tower: t, x: t.x, y: t.y })),
                       ...g.map.sites.filter(siteAlive).map(s => ({ type: 'site', site: s, x: s.x, y: s.y }))];
      return nearestOf(d, options);
    },
    decoy(d, g) {
      const civ = g.aiRng.pick(liveCivs(g));
      return civ ? { type: 'site', site: civ } : null;
    },
    // Kestrel: hunts the most expensive tower it can see; otherwise heads for a town.
    hunter(d, g) {
      const seen = g.towers.filter(t => !t.wrecked && d2(d, t) < 6 * g.U).sort((a, b) => b.invested - a.invested)[0];
      if (seen) return { type: 'tower', tower: seen };
      const civ = g.aiRng.pick(liveCivs(g));
      return civ ? { type: 'site', site: civ } : null;
    },
    recon(d, g) {
      return { type: 'point', ...g.randomEdgePoint(false), exit: true };
    },
    // Lance: civilian site picked at random, bigger targets more likely. Comes in at an angle.
    strike(d, g) {
      const civs = liveCivs(g);
      if (!civs.length) return null;
      const w = {};
      civs.forEach((s, i) => { w[i] = s.hp; });
      const site = civs[+g.aiRng.weighted(w)];
      const n = g.aiRng.int(1, 2);
      d.waypoints = [];
      for (let i = 1; i <= n; i++) {
        const f = i / (n + 1);
        const mx = d.x + (site.x - d.x) * f, my = d.y + (site.y - d.y) * f;
        const ang = DD.M.atan2(site.y - d.y, site.x - d.x) + Math.PI / 2;
        const off = g.aiRng.range(2, 4) * g.U * (g.aiRng.chance(0.5) ? 1 : -1);
        d.waypoints.push(g.clampToMap({ x: mx + DD.M.cos(ang) * off, y: my + DD.M.sin(ang) * off }));
      }
      return { type: 'site', site };
    },
    // Mule: strategic sites, preferring connected ones. Sneaks around tower coverage.
    bomber(d, g) {
      let options = g.map.sites.filter(s => s.kind === 'strat' && siteAlive(s) && !(d.done && d.done.has(s)));
      const connected = options.filter(s => s.connected);
      if (connected.length) options = connected;
      if (!options.length) options = liveCivs(g);
      const site = nearestOf(d, options);
      if (!site) return null;
      d.waypoints = g.threatPath(d, site);
      d.pathTimer = 4;
      return { type: 'site', site };
    },
    // Termite: cuts the road that hurts you most. No roads? It dives a tower.
    sapper(d, g) {
      const tile = DD.Network.bestCut(g);
      if (tile) {
        g.claimedRoads.add(tile.r * g.map.cols + tile.c);
        d.claim = tile.r * g.map.cols + tile.c;
        return { type: 'road', tile };
      }
      const t = nearestOf(d, g.towers.filter(t => !t.wrecked));
      return t ? { type: 'tower', tower: t } : choose.nearest(d, g);
    },
    // Sledge: goes after your logistics. Support towers first (Engineer Posts, Overseers, Field Depots),
    // then the road that cuts off the most, then strategic sites.
    siege(d, g) {
      const support = g.towers.filter(t => !t.wrecked && !(d.done && d.done.has(t)) && ['support', 'repair', 'depot'].includes(t.stats ? t.stats.kind : t.def.kind));
      const t = nearestOf(d, support);
      if (t) return { type: 'tower', tower: t };
      const tile = DD.Network.bestCut(g);
      if (tile) {
        g.claimedRoads.add(tile.r * g.map.cols + tile.c);
        d.claim = tile.r * g.map.cols + tile.c;
        return { type: 'road', tile };
      }
      return choose.bomber(d, g);
    },
    // Cicada: no target of its own. When it has nobody left to escort, it dives the nearest civilian site.
    escort(d, g) {
      return nearestSite(d, liveCivs(g));
    },
    // Viper: the nearest EW or fire-control tower (Static Veil, Overseer FCR) while it has missiles.
    // Out of missiles, it dives the nearest tower. Nothing emitting on the map? It strikes a civilian site.
    harm(d, g) {
      if (d.ammo > 0) {
        const e = nearestOf(d, emitters(g));
        if (e) return { type: 'tower', tower: e };
        return nearestSite(d, liveCivs(g));
      }
      const t = nearestOf(d, g.towers.filter(t => !t.wrecked));
      return t ? { type: 'tower', tower: t } : nearestSite(d, liveCivs(g));
    },
    // Fang missile: locked on at launch. If its emitter goes down first, it looks for another one close by,
    // then any tower close by, else it falls out of the sky.
    arm(d, g) {
      const near = (list, r) => { const o = nearestOf(d, list); return o && d2(d, o) < r * g.U ? o : null; };
      const t = near(emitters(g), 4) || near(g.towers.filter(t => !t.wrecked), 2);
      return t ? { type: 'tower', tower: t } : null;
    },
    // Moth: flies over your tightest tower clusters laying smoke, then leaves the map
    smoke(d, g) {
      const t = d.smokes > 0 && cluster(d, g);
      return t ? { type: 'tower', tower: t } : exitPoint(g);
    },
    // Tick: the most expensive tower within 7 hexes that has no Tick on it yet (else the nearest free one)
    parasite(d, g) {
      const free = g.towers.filter(t => !t.wrecked && !(t.tick && !t.tick.dead && t.tick !== d));
      const rich = free.filter(t => d2(d, t) < 7 * g.U).sort((a, b) => b.invested - a.invested || a.id - b.id)[0];
      const t = rich || nearestOf(d, free);
      return t ? { type: 'tower', tower: t } : choose.nearest(d, g);
    },
    // Salamander: firebombs your tightest tower clusters, then dives the nearest tower
    incendiary(d, g) {
      const t = d.bombs > 0 ? cluster(d, g) : nearestOf(d, g.towers.filter(t => !t.wrecked));
      return t ? { type: 'tower', tower: t } : nearestSite(d, liveCivs(g));
    },
    carrier(d, g) {
      const civ = liveCivs(g).sort((a, b) => b.hp - a.hp)[0];
      return civ ? { type: 'site', site: civ } : null;
    },
  };

  // A drone keeps its target until that target is knocked out. It then remembers it and never goes back to it,
  // even if your engineers repair it, so drones don't shuttle between two sites you keep fixing.
  function retarget(d, g) {
    if (d.tgt && (d.tgt.type === 'site' || d.tgt.type === 'tower')) (d.done || (d.done = new Set())).add(d.tgt.site || d.tgt.tower);
    if (d.claim !== undefined) { g.claimedRoads.delete(d.claim); d.claim = undefined; }
    d.waypoints = d.def.ai === 'recon' ? d.waypoints : [];
    d.hovering = false;
    d.tgt = choose[d.def.ai](d, g);
  }

  // ---------- Cicada escort ----------
  // Every second it picks the drone with the most company within its aura (ties: the toughest one) and
  // tags along just behind it, so its jamming covers as many drones as possible.
  function escort(d, dt, g, spd) {
    const R = d.def.aura.radius * g.U;
    d.scanCd -= dt;
    let e = d.escortee;
    if (!e || e.dead || e.hijacked || d.scanCd <= 0) {
      d.scanCd = 1;
      let best = null, bestN = -1, bestHp = -1;
      for (const o of g.drones) {
        if (o.dead || o.hijacked || o === d || o.def.ai === 'escort' || o.def.munition || d2(d, o) > 8 * g.U) continue;
        let n = 0;
        for (const p of g.drones) if (p !== o && !p.dead && !p.def.munition && p.def.ai !== 'escort' && d2(o, p) <= R) n++;
        if (n > bestN || (n === bestN && o.maxHp > bestHp)) { best = o; bestN = n; bestHp = o.maxHp; }
      }
      e = d.escortee = best;
    }
    if (!e) return false; // nobody to escort: dive a civilian site instead
    d.tgt = null;
    d.goalDist = e.goalDist + 0.6 * g.U; // it hangs back, so towers on Default targeting shoot the drones in front first
    d.hovering = false;
    const gx = e.x - DD.M.cos(e.heading) * 0.6 * g.U, gy = e.y - DD.M.sin(e.heading) * 0.6 * g.U;
    moveRotor(d, gx, gy, spd, dt);
    return true;
  }

  // ---------- Viper missiles ----------
  function fireFang(d, tower, g) {
    d.ammo--;
    d.fireCd = d.def.launchCd;
    const m = g.spawnDrone('fang', d.x, d.y);
    m.heading = DD.M.atan2(tower.y - d.y, tower.x - d.x);
    m.tgt = { type: 'tower', tower };
    m.from = d.id;
    g.effects.push({ kind: 'ring', x: d.x, y: d.y, r: 10, life: 0.35, max: 0.35, color: d.def.color });
  }

  // ---------- arrival ----------
  function arrive(d, dt, g) {
    const ai = d.def.ai;
    if (ai === 'recon') { g.watcherEscaped = true; g.removeDrone(d); g.log('A Watcher escaped with intel. Next wave will be bigger.', 'warn'); return; }
    if (ai === 'decoy') { g.removeDrone(d); return; }
    if (d.tgt.exit) { g.removeDrone(d); return; } // Moth: job done, gone
    if (ai === 'smoke') { retarget(d, g); return; } // over the cluster: on to the next one
    if (ai === 'incendiary' && d.bombs > 0 && d.tgt.type === 'tower') {
      d.bombs--;
      g.firebomb(d.tgt.tower.c, d.tgt.tower.r, d);
      retarget(d, g);
      return;
    }
    if (ai === 'parasite' && d.tgt.type === 'tower') { // latch on: the tower is switched off while the Tick sits on it
      const t = d.tgt.tower;
      if (t.tick && !t.tick.dead && t.tick !== d) { retarget(d, g); return; }
      t.tick = d;
      d.hovering = true;
      d.x = t.x; d.y = t.y;
      g.hitStructure(d.tgt, d.def.dmg * dt, d);
      return;
    }
    if (ai === 'bomber') {
      d.hovering = true;
      d.bombCd -= dt;
      if (d.bombCd <= 0) {
        d.bombCd = d.def.bombEvery;
        g.hitStructure(d.tgt, d.def.dmg, d);
        g.explode(d.x + g.aiRng.range(-6, 6), d.y + g.aiRng.range(-6, 6), 10);
      }
      return;
    }
    if (ai === 'siege') { // hovers and bombs; one bomb wrecks a road hex
      d.hovering = true;
      d.bombCd -= dt;
      if (d.bombCd <= 0) {
        d.bombCd = d.def.bombEvery;
        g.explode(d.x + g.aiRng.range(-6, 6), d.y + g.aiRng.range(-6, 6), 18);
        if (d.tgt.type === 'road') { g.cutRoad(d.tgt.tile, 'Sledge'); retarget(d, g); }
        else g.hitStructure(d.tgt, d.def.dmg, d);
      }
      return;
    }
    if (ai === 'sapper' && d.tgt.type === 'road') {
      d.hovering = true;
      d.cutTimer += dt;
      if (d.cutTimer >= d.def.cutTime) {
        d.cutTimer = 0;
        g.cutRoad(d.tgt.tile);
        retarget(d, g);
      }
      return;
    }
    // Everything else: one-way attack, explode on the target
    g.hitStructure(d.tgt, d.def.dmg, d);
    g.explode(d.x, d.y, d.def.boss ? 40 : 16 + d.def.dmg / 8);
    g.removeDrone(d);
  }

  // ---------- movement ----------
  function wrapAngle(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }

  function moveRotor(d, gx, gy, spd, dt) {
    const dx = gx - d.x, dy = gy - d.y, dist = DD.M.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    if (dist <= spd * dt) { d.x = gx; d.y = gy; return; }
    let vx = ux * spd, vy = uy * spd;
    if (d.type === 'hornet') { // weave to throw off gunners
      const w = DD.M.sin(d.t * 5 + d.phase) * 0.7 * spd;
      vx += -uy * w; vy += ux * w;
    }
    d.x += vx * dt; d.y += vy * dt;
    d.heading = DD.M.atan2(uy, ux);
  }

  function moveFixed(d, gx, gy, spd, dt, U) {
    const desired = DD.M.atan2(gy - d.y, gx - d.x);
    const dist = DD.M.hypot(gx - d.x, gy - d.y);
    const turn = d.def.turn * (dist < 1.5 * U ? 4 : 1); // terminal dive
    const diff = wrapAngle(desired - d.heading);
    d.heading += Math.max(-turn * dt, Math.min(turn * dt, diff));
    d.x += DD.M.cos(d.heading) * spd * dt;
    d.y += DD.M.sin(d.heading) * spd * dt;
  }

  function update(d, dt, g) {
    d.t += dt;
    if (d.def.stealth) d.revealed = g.reveals(d);
    if (d.stunUntil > g.time && !d.def.boss) return; // stunned by a Kill Chain crit
    const U = g.U;
    const spd = d.def.speed * U * g.rm.droneSpeedMul * (1 - g.droneSlow(d));

    // Carrier launches Hornets as it flies
    if (d.def.launchEvery) {
      d.launchCd -= dt;
      if (d.launchCd <= 0) {
        d.launchCd = d.def.launchEvery;
        for (let i = 0; i < d.def.launchCount; i++) g.spawnDrone('hornet', d.x + g.aiRng.range(-10, 10), d.y + g.aiRng.range(-10, 10));
      }
    }

    // Spoofed by EW: flies toward a fake point for a while
    if (d.spoofUntil > g.time) {
      d.hovering = false;
      const p = d.spoofPoint;
      if (d.def.frame === 'rotor') moveRotor(d, p.x, p.y, spd, dt); else moveFixed(d, p.x, p.y, spd, dt, U);
      return;
    }

    if (d.def.ai === 'escort' && escort(d, dt, g, spd)) return;

    if (!valid(d.tgt, g)) retarget(d, g);
    if (!d.tgt) { // nothing left to attack
      g.removeDrone(d);
      return;
    }

    // Kestrels keep scanning for towers to dive on
    if (d.def.ai === 'hunter' && d.tgt.type !== 'tower') {
      d.scanCd -= dt;
      if (d.scanCd <= 0) { d.scanCd = 0.5; const t = choose.hunter(d, g); if (t && t.type === 'tower') d.tgt = t; }
    }
    // Vipers: keep looking for emitters, and fire Fangs at the one they're after once it's in reach
    if (d.def.ai === 'harm') {
      d.fireCd -= dt;
      if (d.ammo > 0) {
        d.scanCd -= dt;
        if (d.scanCd <= 0 && !(d.tgt.type === 'tower' && isEmitter(d.tgt.tower))) { d.scanCd = 1; const t = choose.harm(d, g); if (t) d.tgt = t; }
        if (d.tgt.type === 'tower' && isEmitter(d.tgt.tower) && d.fireCd <= 0 && d2(d, d.tgt.tower) <= d.def.launchRange * g.U) {
          fireFang(d, d.tgt.tower, g);
          if (d.ammo <= 0) retarget(d, g);
        }
      }
    }
    // Moths lay smoke whenever they're over a tower
    if (d.def.ai === 'smoke' && d.smokes > 0) {
      d.dropCd -= dt;
      if (d.dropCd <= 0 && g.towers.some(t => !t.wrecked && d2(d, t) < 1.2 * g.U)) {
        d.dropCd = d.def.smoke.every;
        d.smokes--;
        const S = d.def.smoke;
        g.smokes.push({ x: d.x, y: d.y, r: S.radius * g.U, life: S.time, max: S.time });
      }
    }
    // Mules re-plan their sneaky route now and then
    if (d.def.ai === 'bomber' && !d.hovering) {
      d.pathTimer -= dt;
      if (d.pathTimer <= 0) { d.pathTimer = 4; d.waypoints = g.threatPath(d, goalPos(d.tgt)); }
    }
    // Watcher: set up a loop of waypoints over the map on first think
    if (d.def.ai === 'recon' && !d.looped) {
      d.looped = true;
      d.waypoints = [0, 1, 2].map(() => g.randomInteriorPoint());
    }

    const goal = goalPos(d.tgt);
    let gx = goal.x, gy = goal.y;
    if (d.waypoints.length) {
      const wp = d.waypoints[0];
      if (DD.M.hypot(wp.x - d.x, wp.y - d.y) < 0.6 * U) d.waypoints.shift();
      if (d.waypoints.length) { gx = d.waypoints[0].x; gy = d.waypoints[0].y; }
    }
    d.goalDist = DD.M.hypot(goal.x - d.x, goal.y - d.y);

    const arriveR = (d.def.frame === 'rotor' ? 0.25 : 0.45) * U;
    if (!d.waypoints.length && d.goalDist < arriveR) { arrive(d, dt, g); return; }
    d.hovering = false;
    if (d.def.frame === 'rotor') moveRotor(d, gx, gy, spd, dt); else moveFixed(d, gx, gy, spd, dt, U);
  }

  return { create, update, retarget };
})();
