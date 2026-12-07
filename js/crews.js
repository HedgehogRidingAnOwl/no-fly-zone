// crews.js
// Engineer Post repair crews. Each crew drives along your road network (roads, sites and the HQ)
// to a job, works on it, then picks the next job from where it stands.
// Jobs: damaged or wrecked towers, damaged or disabled strategic sites, and cut roads.
// Civilian sites can't be repaired. A job no road reaches can't be done.

DD.Crews = (function () {
  const key = (g, c, r) => r * g.map.cols + c;

  // Breadth-first search over network tiles from a pixel position. Returns distance and parent maps.
  function flood(g, from) {
    const h = DD.Hex.fromPixel(from.x, from.y);
    const { tiles } = g.map;
    const dist = new Map(), prev = new Map(), q = [];
    const carries = (t) => t && DD.Network.carries(t);
    const start = g.tile(h.c, h.r);
    if (carries(start)) { dist.set(key(g, h.c, h.r), 0); prev.set(key(g, h.c, h.r), -1); q.push([h.c, h.r]); }
    else if (start) { // standing next to the network (at a tower or a crater): step onto it
      for (const [nc, nr] of DD.Hex.neighbors(h.c, h.r)) {
        const t = g.tile(nc, nr);
        if (carries(t) && !dist.has(key(g, nc, nr))) { dist.set(key(g, nc, nr), 1); prev.set(key(g, nc, nr), -1); q.push([nc, nr]); }
      }
    }
    for (let i = 0; i < q.length; i++) {
      const [c, r] = q[i], k = key(g, c, r);
      for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
        const t = g.tile(nc, nr), nk = key(g, nc, nr);
        if (!carries(t) || dist.has(nk)) continue;
        dist.set(nk, dist.get(k) + 1); prev.set(nk, k); q.push([nc, nr]);
      }
    }
    return { dist, prev, tiles };
  }

  // How to reach a job tile: the tile itself if it's on the network, else the best network neighbour.
  function access(g, fl, c, r) {
    const own = fl.dist.get(key(g, c, r));
    if (own !== undefined) return { d: own, end: key(g, c, r), step: false };
    let best = null;
    for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
      const d = fl.dist.get(key(g, nc, nr));
      if (d !== undefined && (!best || d < best.d)) best = { d: d + 1, end: key(g, nc, nr), step: true };
    }
    return best;
  }

  function jobs(g) {
    const list = [];
    for (const t of g.towers) {
      if (t.wrecked) list.push({ kind: 'tower', obj: t, c: t.c, r: t.r, frac: 0, broken: true });
      else if (t.hp < t.maxHp - 0.5) list.push({ kind: 'tower', obj: t, c: t.c, r: t.r, frac: t.hp / t.maxHp, broken: false });
    }
    for (const s of g.map.sites) {
      if (s.kind !== 'strat' || s.destroyed) continue;
      if (s.disabled) list.push({ kind: 'site', obj: s, c: s.c, r: s.r, frac: 0, broken: true });
      else if (s.hp < s.maxHp - 0.5) list.push({ kind: 'site', obj: s, c: s.c, r: s.r, frac: s.hp / s.maxHp, broken: false });
    }
    for (const t of g.map.tiles) if (t.crater) list.push({ kind: 'road', obj: t, c: t.c, r: t.r, frac: 0, broken: true });
    return list;
  }

  // Seconds a travelling crew still needs to reach its job
  function etaLeft(g, crew) {
    let px = 0, x = crew.x, y = crew.y;
    for (const p of crew.path) { px += DD.M.hypot(p.x - x, p.y - y); x = p.x; y = p.y; }
    return px / (crew.post.stats.repair.speed * g.U);
  }

  function pickJob(g, crew) {
    const fl = flood(g, crew);
    const mode = crew.post.repairPriority || 'nearest';
    let best = null, bestScore = null;
    for (const j of jobs(g)) {
      const a = access(g, fl, j.c, j.r);
      if (!a) continue; // no road to it
      // Taken by another crew: only take it over if that crew is still on its way and we'd get there clearly sooner
      const other = j.obj._crew;
      if (other && other !== crew && !(other.state === 'travel' && a.d / crew.post.stats.repair.speed + 0.5 < etaLeft(g, other))) continue;
      let score;
      if (mode === 'nearest') score = [a.d];
      else if (mode === 'lowest') score = [j.frac, a.d];
      else score = [j.broken ? 1 : 0, j.frac, a.d]; // 'alive': working things first
      if (!best || compare(score, bestScore) < 0) { best = { ...j, a }; bestScore = score; }
    }
    if (!best) return null;
    best.path = pathTo(g, fl, best.a.end, best.a.step ? best : null);
    return best;
  }

  function compare(a, b) {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  }

  function pathTo(g, fl, endKey, stepOnto) {
    const pts = [];
    let k = endKey;
    while (k !== undefined && k !== -1) { pts.unshift(g.map.tiles[k].pos); k = fl.prev.get(k); }
    if (stepOnto) pts.push(DD.Hex.center(stepOnto.c, stepOnto.r));
    return pts;
  }

  function stillNeeded(g, j) {
    if (j.kind === 'tower') return !j.obj.dead && (j.obj.wrecked || j.obj.hp < j.obj.maxHp);
    if (j.kind === 'site') return !j.obj.destroyed && (j.obj.disabled || j.obj.hp < j.obj.maxHp);
    return j.obj.crater;
  }

  function release(crew) {
    if (crew.job && crew.job.obj._crew === crew) crew.job.obj._crew = null;
    crew.job = null;
  }

  function work(g, crew, dt) {
    const j = crew.job, R = crew.post.stats.repair, o = j.obj;
    if (j.kind === 'road') {
      o.rebuild = (o.rebuild || 0) + dt;
      if (o.rebuild >= DD.REPAIR.craterTime) { o.rebuild = 0; o.crater = false; o.road = true; g.afterChange(); return true; }
      return false;
    }
    if (j.kind === 'tower' && o.wrecked) { // phase 1: get the wreck back to 1 HP
      o.rebuild = (o.rebuild || 0) + dt;
      if (o.rebuild >= R.rebuild) g.unwreck(o);
      return false;
    }
    if (j.kind === 'site' && o.disabled) {
      o.rebuild = (o.rebuild || 0) + dt;
      if (o.rebuild >= R.rebuild) { o.rebuild = 0; o.disabled = false; o.hp = Math.max(1, o.hp); g.log(`${DD.SITES[o.type].name} is back online.`, 'good'); g.afterChange(); }
      return false;
    }
    o.hp = Math.min(o.maxHp, o.hp + R.rate * dt); // phase 2: normal repair
    return o.hp >= o.maxHp;
  }

  function update(g, dt) {
    // Keep each Engineer Post's crew count in line with its upgrades
    const posts = g.towers.filter(t => t.stats && t.stats.kind === 'repair');
    g.crews = g.crews.filter(c => posts.includes(c.post));
    for (const p of posts) {
      const have = g.crews.filter(c => c.post === p);
      for (let i = have.length; i < p.stats.repair.crews + g.rm.extraCrews; i++) g.crews.push({ id: g.nextId++, post: p, x: p.x, y: p.y, state: 'idle', path: [], job: null, think: 0 });
    }
    for (const crew of g.crews) {
      const p = crew.post, R = p.stats.repair;
      if (p.wrecked || !p.supplied) { release(crew); crew.state = 'idle'; continue; } // no orders without a working post
      if (crew.job && !stillNeeded(g, crew.job)) { release(crew); crew.state = 'idle'; }
      if (crew.state === 'idle') {
        crew.think -= dt;
        if (crew.think > 0) continue;
        crew.think = 0.5;
        const j = pickJob(g, crew);
        if (j) {
          const other = j.obj._crew;
          if (other && other !== crew) { other.job = null; other.path = []; other.state = 'idle'; other.think = 0; } // we'll get there first
          crew.job = j; j.obj._crew = crew; crew.path = j.path; crew.state = 'travel';
        }
        else if (DD.M.hypot(crew.x - p.x, crew.y - p.y) > 2) { // nothing to do: head home
          const fl = flood(g, crew), a = access(g, fl, p.c, p.r);
          if (a) { crew.path = pathTo(g, fl, a.end, a.step ? p : null); crew.state = 'travel'; }
        }
        continue;
      }
      if (crew.state === 'travel') {
        let move = R.speed * g.U * dt;
        while (move > 0 && crew.path.length) {
          const wp = crew.path[0], dx = wp.x - crew.x, dy = wp.y - crew.y, d = DD.M.hypot(dx, dy);
          if (d <= move) { crew.x = wp.x; crew.y = wp.y; crew.path.shift(); move -= d; }
          else { crew.x += dx / d * move; crew.y += dy / d * move; move = 0; }
        }
        if (!crew.path.length) crew.state = crew.job ? 'work' : 'idle';
        continue;
      }
      if (crew.state === 'work') {
        if (work(g, crew, dt)) { release(crew); crew.state = 'idle'; crew.think = 0; }
      }
    }
  }

  return { update };
})();
