// network.js
// Roads and the supply network. Supply flows from the HQ along roads.
// Sites and the HQ act as network nodes once a road reaches them.
// A tower is "supplied" (allowed to fire) if it touches a connected network tile.

DD.Network = {
  carries(t) { return t.hq || !!t.site || t.road; },

  // Flood fill from the HQ. skipIndex lets us ask "what if this road hex was cut?"
  compute(g, skipIndex = -1) {
    const { cols, rows, tiles, hq } = g.map;
    const seen = new Uint8Array(tiles.length);
    const start = hq.r * cols + hq.c;
    seen[start] = 1;
    const stack = [[hq.c, hq.r]];
    while (stack.length) {
      const [c, r] = stack.pop();
      for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const k = nr * cols + nc;
        if (seen[k] || k === skipIndex || !this.carries(tiles[k])) continue;
        seen[k] = 1;
        stack.push([nc, nr]);
      }
    }
    return seen;
  },

  isSupplied(g, connected, c, r) {
    for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
      if (g.inside(nc, nr) && connected[nr * g.map.cols + nc]) return true;
    }
    return false;
  },

  // Recalculate who is connected and supplied. Call after any road/tower/site change.
  apply(g) {
    const connected = this.compute(g);
    g.connected = connected;
    for (const s of g.map.sites) s.connected = !!connected[s.r * g.map.cols + s.c];
    for (const t of g.towers) t.supplied = this.isSupplied(g, connected, t.c, t.r);
  },

  // For the Termite (sapper): which road hex hurts the player most if cut?
  bestCut(g) {
    let best = null, bestScore = 0;
    const { tiles, cols } = g.map;
    for (let k = 0; k < tiles.length; k++) {
      const t = tiles[k];
      if (!t.road || !g.connected[k] || g.claimedRoads.has(k)) continue;
      const after = this.compute(g, k);
      let score = 0.1; // every connected road has some value
      for (const tw of g.towers) if (tw.supplied && !tw.wrecked && !this.isSupplied(g, after, tw.c, tw.r)) score += 1 + tw.invested / 300;
      for (const s of g.map.sites) if (s.kind === 'strat' && s.connected && !after[s.r * cols + s.c]) score += 3;
      score += g.aiRng.random() * 0.05;
      if (score > bestScore) { bestScore = score; best = t; }
    }
    return best;
  },
};
