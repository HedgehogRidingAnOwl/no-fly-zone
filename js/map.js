// map.js
// Builds a random map from a seed: terrain, the attack edge, the HQ, and all sites.

DD.MapGen = (function () {

  // Smooth value noise: random values on a coarse grid, blended between grid points.
  function makeNoise(rng, cols, rows, cell) {
    const gw = Math.ceil(cols / cell) + 2, gh = Math.ceil(rows / cell) + 2;
    const grid = [];
    for (let i = 0; i < gw * gh; i++) grid.push(rng.random());
    const smooth = (t) => t * t * (3 - 2 * t);
    return (c, r) => {
      const x = c / cell, y = r / cell;
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const tx = smooth(x - x0), ty = smooth(y - y0);
      const v = (i, j) => grid[j * gw + i];
      const a = v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx;
      const b = v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx;
      return a * (1 - ty) + b * ty;
    };
  }

  function tryGenerate(seed) {
    const { cols, rows } = DD.CONFIG;
    const rng = DD.RNG(seed);
    const n1 = makeNoise(rng, cols, rows, 6), n2 = makeNoise(rng, cols, rows, 3), fn = makeNoise(rng, cols, rows, 4);

    const tiles = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const h = 0.65 * n1(c, r) + 0.35 * n2(c, r);
        let terrain = 'plains';
        if (h < 0.3) terrain = 'water';
        else if (h > 0.68) terrain = 'hills';
        else if (fn(c, r) > 0.57) terrain = 'forest';
        tiles.push({ c, r, terrain, road: false, crater: false, site: null, hq: false, tower: null });
      }
    }
    const idx = (c, r) => r * cols + c;
    const inside = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows;

    // Keep only the biggest connected landmass so every site can be reached by road.
    const comp = new Int32Array(tiles.length).fill(-1);
    let best = -1, bestSize = 0, id = 0;
    for (const t of tiles) {
      if (t.terrain === 'water' || comp[idx(t.c, t.r)] >= 0) continue;
      let size = 0;
      const stack = [[t.c, t.r]];
      comp[idx(t.c, t.r)] = id;
      while (stack.length) {
        const [c, r] = stack.pop(); size++;
        for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
          if (!inside(nc, nr)) continue;
          const k = idx(nc, nr);
          if (comp[k] >= 0 || tiles[k].terrain === 'water') continue;
          comp[k] = id; stack.push([nc, nr]);
        }
      }
      if (size > bestSize) { bestSize = size; best = id; }
      id++;
    }
    if (bestSize < tiles.length * 0.6) return null;
    for (const t of tiles) if (t.terrain !== 'water' && comp[idx(t.c, t.r)] !== best) t.terrain = 'water';

    // Attack edge: drones spawn anywhere along it.
    const edge = rng.pick(['N', 'S', 'E', 'W']);
    const depth = (edge === 'N' || edge === 'S') ? rows : cols;
    const edgeDist = (c, r) => ({ N: r, S: rows - 1 - r, W: c, E: cols - 1 - c })[edge];
    const cross = (c, r) => (edge === 'N' || edge === 'S') ? c / cols : r / rows;

    const land = tiles.filter(t => t.terrain !== 'water');
    const placed = [];
    const farFrom = (t, d) => placed.every(p => DD.Hex.dist(t.c, t.r, p.c, p.r) >= d);

    // HQ sits deep on the far side from the attack edge.
    const hqOptions = land.filter(t => {
      const e = edgeDist(t.c, t.r);
      return e >= depth * 0.6 && e <= depth * 0.85 && cross(t.c, t.r) > 0.25 && cross(t.c, t.r) < 0.75;
    });
    if (!hqOptions.length) return null;
    const hqTile = rng.pick(hqOptions);
    hqTile.hq = true;
    placed.push(hqTile);

    const sites = [];
    function place(type, filter, minDist) {
      const options = land.filter(t => !t.hq && !t.site && filter(t) && farFrom(t, minDist));
      if (!options.length) return false;
      const t = rng.pick(options);
      const def = DD.SITES[type];
      const site = { id: sites.length, type, kind: def.kind, c: t.c, r: t.r, hp: def.hp, maxHp: def.hp, destroyed: false, disabled: false, offlineWaves: 0 };
      t.site = site;
      sites.push(site);
      placed.push(t);
      return true;
    }

    // Civilian sites: away from the attack edge, spread out.
    const civTypes = rng.shuffle(['town', 'hospital', 'power']);
    if (rng.chance(0.4)) civTypes.push('town');
    for (const type of civTypes) {
      if (!place(type, t => edgeDist(t.c, t.r) >= 5, 4)) return null;
    }
    // Strategic sites: anywhere sensible, one of them deliberately exposed.
    const stratTypes = rng.shuffle(['depot', 'radar', 'airfield']);
    for (let i = 0; i < stratTypes.length; i++) {
      const exposed = i === 0;
      const ok = place(stratTypes[i], t => {
        const e = edgeDist(t.c, t.r);
        return e >= 2 && (!exposed || e <= depth * 0.45);
      }, 3);
      if (!ok) return null;
    }

    // Rubble: a handful of hexes where nothing can be built. Kept away from sites and the HQ,
    // and never allowed to cut a site off from the HQ.
    const [rMin, rMax] = DD.CONFIG.rubbleCount;
    const want = rng.int(rMin, rMax);
    const reachesAll = () => {
      const seen = new Uint8Array(tiles.length), stack = [[hqTile.c, hqTile.r]];
      seen[idx(hqTile.c, hqTile.r)] = 1;
      while (stack.length) {
        const [c, r] = stack.pop();
        for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
          if (!inside(nc, nr)) continue;
          const k = idx(nc, nr);
          if (seen[k] || tiles[k].terrain === 'water' || tiles[k].terrain === 'rubble') continue;
          seen[k] = 1; stack.push([nc, nr]);
        }
      }
      return sites.every(s => seen[idx(s.c, s.r)]);
    };
    // It lies in clumps of touching hexes about halfway between neighbouring civilian sites, like the
    // wreckage of fighting along the roads between towns. Each civilian site is paired with its nearest
    // neighbour; clumps go round those pairs until the map has its share.
    const civs = sites.filter(s => s.kind === 'civ');
    const pairs = [];
    for (const a of civs) {
      let near = null, nd = Infinity;
      for (const b of civs) { const dd = b === a ? Infinity : DD.Hex.dist(a.c, a.r, b.c, b.r); if (dd < nd) { nd = dd; near = b; } }
      if (near && !pairs.some(([x, y]) => (x === a && y === near) || (x === near && y === a))) pairs.push([a, near]);
    }
    const ok = (t) => t && t.terrain !== 'water' && t.terrain !== 'rubble' && !t.hq && !t.site && farFrom(t, 2);
    const tryRubble = (t) => {
      const was = t.terrain;
      t.terrain = 'rubble';
      if (reachesAll()) return true;
      t.terrain = was;
      return false;
    };
    let made = 0;
    for (let p = 0; made < want && p < pairs.length * 4 && pairs.length; p++) {
      const [a, b] = pairs[p % pairs.length];
      const pa = DD.Hex.center(a.c, a.r), pb = DD.Hex.center(b.c, b.r), f = rng.range(0.38, 0.62);
      const px = pa.x + (pb.x - pa.x) * f, py = pa.y + (pb.y - pa.y) * f;
      let seed0 = null, sd = Infinity;
      for (const t of land) {
        if (!ok(t)) continue;
        const q = DD.Hex.center(t.c, t.r), dd = (q.x - px) * (q.x - px) + (q.y - py) * (q.y - py);
        if (dd < sd) { sd = dd; seed0 = t; }
      }
      if (!seed0 || !tryRubble(seed0)) continue;
      made++;
      const clump = [seed0], size = rng.int(DD.CONFIG.rubbleClump[0], DD.CONFIG.rubbleClump[1]);
      for (let tries = 0; clump.length < size && made < want && tries < 20; tries++) {
        const from = rng.pick(clump);
        const [nc, nr] = rng.pick(DD.Hex.neighbors(from.c, from.r));
        const t = inside(nc, nr) ? tiles[idx(nc, nr)] : null;
        if (!ok(t) || !tryRubble(t)) continue;
        clump.push(t); made++;
      }
    }

    return { seed, cols, rows, tiles, edge, hq: { c: hqTile.c, r: hqTile.r }, sites };
  }

  return {
    generate(seed) {
      for (let attempt = 0; attempt < 60; attempt++) {
        const m = tryGenerate(seed + attempt * 7919);
        if (m) { m.seed = seed; return m; }
      }
      throw new Error('Could not generate a map for seed ' + seed);
    },
  };
})();
