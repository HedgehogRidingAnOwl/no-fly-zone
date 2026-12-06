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
      heading: Math.atan2(c.y - y, c.x - x),
      tgt: null, waypoints: [], dead: false, goalDist: 1e9,
      phase: g.aiRng.random() * Math.PI * 2, t: 0, scanCd: 0,
      launchCd: def.launchEvery || 0, bombCd: def.bombEvery || 0, pathTimer: 0,
      hovering: false, cutTimer: 0,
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

  const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function nearestOf(d, list) {
    let best = null, bd = Infinity;
    for (const o of list) { const dd = d2(d, o); if (dd < bd) { bd = dd; best = o; } }
    return best;
  }

  const liveCivs = (g) => g.map.sites.filter(s => s.kind === 'civ' && !s.destroyed);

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
        const ang = Math.atan2(site.y - d.y, site.x - d.x) + Math.PI / 2;
        const off = g.aiRng.range(2, 4) * g.U * (g.aiRng.chance(0.5) ? 1 : -1);
        d.waypoints.push(g.clampToMap({ x: mx + Math.cos(ang) * off, y: my + Math.sin(ang) * off }));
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

  // ---------- arrival ----------
  function arrive(d, dt, g) {
    const ai = d.def.ai;
    if (ai === 'recon') { g.watcherEscaped = true; g.removeDrone(d); g.log('A Watcher escaped with intel. Next wave will be bigger.', 'warn'); return; }
    if (ai === 'decoy') { g.removeDrone(d); return; }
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
    const dx = gx - d.x, dy = gy - d.y, dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    if (dist <= spd * dt) { d.x = gx; d.y = gy; return; }
    let vx = ux * spd, vy = uy * spd;
    if (d.type === 'hornet') { // weave to throw off gunners
      const w = Math.sin(d.t * 5 + d.phase) * 0.7 * spd;
      vx += -uy * w; vy += ux * w;
    }
    d.x += vx * dt; d.y += vy * dt;
    d.heading = Math.atan2(uy, ux);
  }

  function moveFixed(d, gx, gy, spd, dt, U) {
    const desired = Math.atan2(gy - d.y, gx - d.x);
    const dist = Math.hypot(gx - d.x, gy - d.y);
    const turn = d.def.turn * (dist < 1.5 * U ? 4 : 1); // terminal dive
    const diff = wrapAngle(desired - d.heading);
    d.heading += Math.max(-turn * dt, Math.min(turn * dt, diff));
    d.x += Math.cos(d.heading) * spd * dt;
    d.y += Math.sin(d.heading) * spd * dt;
  }

  function update(d, dt, g) {
    d.t += dt;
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
      if (Math.hypot(wp.x - d.x, wp.y - d.y) < 0.6 * U) d.waypoints.shift();
      if (d.waypoints.length) { gx = d.waypoints[0].x; gy = d.waypoints[0].y; }
    }
    d.goalDist = Math.hypot(goal.x - d.x, goal.y - d.y);

    const arriveR = (d.def.frame === 'rotor' ? 0.25 : 0.45) * U;
    if (!d.waypoints.length && d.goalDist < arriveR) { arrive(d, dt, g); return; }
    d.hovering = false;
    if (d.def.frame === 'rotor') moveRotor(d, gx, gy, spd, dt); else moveFixed(d, gx, gy, spd, dt, U);
  }

  return { create, update, retarget };
})();
