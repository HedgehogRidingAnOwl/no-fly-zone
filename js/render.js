// render.js
// Draws the game on a canvas. Pure drawing: reads game state, never changes it.

DD.Render = class {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  setGame(g) {
    this.g = g;
    this.applyRes(true);
  }

  // Backing-store resolution = how many device pixels one map unit covers on screen.
  // The canvas is CSS-stretched to fit the window (often 1.5x+ on desktop), so devicePixelRatio
  // alone leaves it soft. Zoomed-in phones (portrait) multiply in their zoom so hexes stay sharp.
  targetDpr() {
    const g = this.g, cw = this.canvas.clientWidth;
    const css = cw > 0 ? cw / g.width : 1;
    let d = css * (window.devicePixelRatio || 1) * (this.zoomRes || 1);
    const cap = Math.min(3, Math.sqrt(9e6 / (g.width * g.height))); // cap total pixels (~9 MP) for phones and huge screens
    return Math.max(1, Math.min(d, cap));
  }

  applyRes(force) {
    if (!this.g) return;
    const d = this.targetDpr();
    if (!force && this.dpr && Math.abs(d / this.dpr - 1) < 0.01) return; // ignore sub-pixel jitter
    const g = this.g;
    this.dpr = d;
    this.canvas.width = Math.round(g.width * d);
    this.canvas.style.setProperty('--ar', g.width / g.height); // lets CSS fit the map to the window on wide screens
    this.canvas.height = Math.round(g.height * d);
    this.terrain = this.buildTerrain();
  }

  setZoomRes(z) {
    z = Math.round(z * 4) / 4;
    if (this.zoomRes === z) return;
    this.zoomRes = z;
    this.applyRes(false);
  }

  hexPath(ctx, x, y, size) {
    const pts = DD.Hex.corners(x, y, size);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < 6; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  // Terrain never changes during a run, so draw it once into an offscreen canvas.
  buildTerrain() {
    const g = this.g;
    const off = document.createElement('canvas');
    off.width = this.canvas.width; off.height = this.canvas.height;
    const ctx = off.getContext('2d');
    ctx.scale(this.dpr, this.dpr);
    ctx.fillStyle = '#0b120e';
    ctx.fillRect(0, 0, g.width, g.height);
    const rng = DD.RNG(g.seed + 99);
    const S = DD.Hex.size;
    for (const t of g.map.tiles) {
      const { x, y } = t.pos;
      this.hexPath(ctx, x, y, S + 0.5);
      ctx.fillStyle = DD.TERRAIN[t.terrain].color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,200,170,0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (t.terrain === 'forest') {
        ctx.fillStyle = '#244a2f';
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.arc(x + rng.range(-9, 9), y + rng.range(-8, 8), rng.range(2.5, 4.5), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (t.terrain === 'hills') {
        ctx.strokeStyle = '#4a4c37';
        ctx.lineWidth = 1.5;
        for (let i = 0; i < 2; i++) {
          const hx = x + rng.range(-7, 7), hy = y + rng.range(-5, 6);
          ctx.beginPath(); ctx.moveTo(hx - 6, hy + 3); ctx.lineTo(hx, hy - 3); ctx.lineTo(hx + 6, hy + 3); ctx.stroke();
        }
      } else if (t.terrain === 'rubble') { // broken concrete slabs
        for (let i = 0; i < 4; i++) {
          const bx = x + rng.range(-9, 9), by = y + rng.range(-8, 8), s = rng.range(2.5, 5), a = rng.range(0, 3);
          ctx.fillStyle = i % 2 ? '#686b70' : '#85888d';
          ctx.beginPath();
          for (let k = 0; k < 4; k++) { const aa = a + k * 1.57 + rng.range(-0.3, 0.3); ctx.lineTo(bx + Math.cos(aa) * s, by + Math.sin(aa) * s); }
          ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = '#a3a6aa'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x - 7, y + 2); ctx.lineTo(x + 6, y - 4); ctx.stroke();
      } else if (t.terrain === 'water') {
        ctx.strokeStyle = 'rgba(90,150,200,0.18)';
        ctx.lineWidth = 1;
        const wy = y + rng.range(-5, 5);
        ctx.beginPath(); ctx.moveTo(x - 8, wy); ctx.quadraticCurveTo(x - 4, wy - 3, x, wy); ctx.quadraticCurveTo(x + 4, wy + 3, x + 8, wy); ctx.stroke();
      }
    }
    // Attack edge warning band
    this.edgeBand(ctx, g.map.edge, 0.35);
    return off;
  }

  edgeBand(ctx, e, alpha) {
    const g = this.g, band = 34;
    let grad;
    if (e === 'N') grad = ctx.createLinearGradient(0, 0, 0, band);
    if (e === 'S') grad = ctx.createLinearGradient(0, g.height, 0, g.height - band);
    if (e === 'W') grad = ctx.createLinearGradient(0, 0, band, 0);
    if (e === 'E') grad = ctx.createLinearGradient(g.width, 0, g.width - band, 0);
    grad.addColorStop(0, `rgba(255,60,60,${alpha})`);
    grad.addColorStop(1, 'rgba(255,60,60,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, g.width, g.height);
  }

  draw(ui) {
    const g = this.g, ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.terrain, 0, 0, g.width, g.height);
    // Second front: faint a few waves before it opens, full red once it's active
    const w2 = DD.CONFIG.secondEdgeWave;
    if (g.wave >= w2 - 3) this.edgeBand(ctx, g.secondEdge(), g.secondEdgeActive(g.wave + (g.phase === 'wave' ? 0 : 1)) ? 0.35 : 0.12);

    // Night waves fade in and out instead of snapping
    const now = performance.now(), fdt = Math.min(0.1, (now - (this.lastDraw || now)) / 1000);
    this.lastDraw = now;
    const nightGoal = g.mods.night && g.phase === 'wave' ? 1 : 0;
    this.nightK = this.nightK === undefined || this.nightGame !== g ? nightGoal : this.nightK + Math.sign(nightGoal - this.nightK) * Math.min(Math.abs(nightGoal - this.nightK), fdt / 1.2);
    this.nightGame = g;
    this.fxClock = DD.Vfx ? DD.Vfx.clock : g.time;

    this.drawRoads(ctx, ui);
    if (this.nightK > 0) this.drawNight(ctx);
    this.drawJammerAuras(ctx);
    if (DD.Fx) DD.Fx.drawOverlay(this, ctx); // optional supply / coverage overlay
    this.drawSites(ctx);
    if (DD.Vfx) DD.Vfx.draw(ctx, g, 'low'); // smoke from burning sites and wrecks, landed debris
    this.drawClouds(ctx);
    if (this.nightK > 0) this.drawSearchlights(ctx, fdt);
    this.drawTowers(ctx, ui);
    this.drawCrews(ctx);
    this.drawDrones(ctx);
    this.drawProjectiles(ctx);
    this.drawEffects(ctx);
    if (DD.Vfx) DD.Vfx.draw(ctx, g, 'high'); // explosions, debris, flak and missile smoke
    if (this.nightK > 0) this.drawNightBadge(ctx);
    if (DD.Fx) DD.Fx.drawFloaters(ctx); // damage numbers
    this.drawHover(ctx, ui);
  }

  lowFx() { return !!(DD.Fx && DD.Fx.set && DD.Fx.set.reducedFx); }

  // ---------- night ----------
  // Darkens the ground (roads included) but nothing drawn after it: sites, towers and drones stay clear.
  drawNight(ctx) {
    const g = this.g, k = this.nightK;
    if (!this.vignette || this.vignetteFor !== g) {
      const v = ctx.createRadialGradient(g.width / 2, g.height / 2, Math.min(g.width, g.height) * 0.3, g.width / 2, g.height / 2, Math.hypot(g.width, g.height) / 2);
      v.addColorStop(0, 'rgba(2,4,16,0)'); v.addColorStop(1, 'rgba(2,4,16,0.45)');
      this.vignette = v; this.vignetteFor = g;
    }
    ctx.save();
    ctx.globalAlpha = k;
    ctx.fillStyle = 'rgba(6,10,32,0.55)'; ctx.fillRect(0, 0, g.width, g.height);
    ctx.fillStyle = this.vignette; ctx.fillRect(0, 0, g.width, g.height);
    ctx.restore();
  }

  // Each combat tower sweeps a searchlight. With a drone in range it swings onto it, but at night it
  // can't hold it steady: the wobble is the -20% accuracy you see in the tower stats.
  drawSearchlights(ctx, fdt) {
    const g = this.g, k = this.nightK, low = this.lowFx(), clk = this.fxClock;
    const aims = this.aims || (this.aims = new WeakMap());
    const live = g.drones.filter(d => !d.dead);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const t of g.towers) {
      if (t.wrecked || !t.supplied || !(DD.Towers.isCombat(t) || t.stats.laser) || !(t.range > 0)) continue;
      let tgt = null, bd = Math.min(t.range, 2000);
      for (const d of live) { const dd = Math.hypot(d.x - t.x, d.y - t.y); if (dd < bd) { bd = dd; tgt = d; } }
      if (!tgt && low) continue; // reduced effects: no idle sweeping
      let st = aims.get(t);
      if (!st) { st = { a: (t.c * 1.7 + t.r * 2.3) % (Math.PI * 2), ph: Math.random() * 10 }; aims.set(t, st); }
      let want;
      if (tgt) want = Math.atan2(tgt.y - t.y, tgt.x - t.x) + (low ? 0.08 : Math.sin(clk * 2.1 + st.ph) * 0.15 + Math.sin(clk * 5.3 + st.ph * 2) * 0.06);
      else want = st.a + 0.5 * (DD.app ? DD.app.speed : 1) * fdt;
      let da = want - st.a; da = Math.atan2(Math.sin(da), Math.cos(da));
      st.a += da * (tgt ? Math.min(1, fdt * 7) : 1);
      const len = tgt ? Math.min(t.range, bd + 16) : Math.min(t.range, 2000) * 0.5, half = 0.16;
      const alpha = (tgt ? 0.15 : 0.06) * k;
      const gr = ctx.createLinearGradient(t.x, t.y, t.x + Math.cos(st.a) * len, t.y + Math.sin(st.a) * len);
      gr.addColorStop(0, `rgba(255,244,205,${(alpha * 1.4).toFixed(3)})`); gr.addColorStop(1, 'rgba(255,244,205,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.arc(t.x, t.y, len, st.a - half, st.a + half); ctx.closePath(); ctx.fill();
      if (tgt) { // pool of light where the beam lands
        const px = t.x + Math.cos(st.a) * (len - 12), py = t.y + Math.sin(st.a) * (len - 12);
        ctx.fillStyle = `rgba(255,244,205,${(0.08 * k).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(px, py, 10, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  drawNightBadge(ctx) {
    const g = this.g, k = this.nightK, txt = `☾ NIGHT · towers -${Math.round(DD.CONFIG.nightAccLoss * 100)}% accuracy · bounties x2`;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.font = '600 10px "Chakra Petch", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(txt).width + 18, x = g.width / 2, y = 14;
    ctx.fillStyle = 'rgba(8,12,34,0.8)'; ctx.strokeStyle = 'rgba(150,170,255,0.45)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - w / 2, y - 9, w, 18, 9) : ctx.rect(x - w / 2, y - 9, w, 18); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#c8d2ff'; ctx.fillText(txt, x, y + 0.5);
    ctx.restore();
  }

  // Which network links to draw. Every pair of neighbouring network tiles (roads, sites, HQ) is a link, except
  // that three tiles in a triangle draw only two of their three links, so a branch off a straight road reads
  // as one clean junction. The link dropped is the one that continues fewest straight lines.
  roadLinks() {
    const g = this.g, { cols, tiles } = g.map, carries = DD.Network.carries;
    let sig = '';
    for (let i = 0; i < tiles.length; i++) if (carries(tiles[i])) sig += i + ',';
    if (sig === this.linkSig && this.linkGame === g) return this.links; // a new run (even on the same seed) has new tiles
    const idx = (t) => t.r * cols + t.c, nb = new Map();
    for (const t of tiles) {
      if (!carries(t)) continue;
      nb.set(idx(t), DD.Hex.neighbors(t.c, t.r).map(([c, r]) => g.tile(c, r)).filter(n => n && carries(n)));
    }
    const ek = (a, b) => a < b ? a + ':' + b : b + ':' + a;
    const edges = new Map();
    for (const [i, list] of nb) for (const n of list) edges.set(ek(i, idx(n)), [tiles[i], n]);
    const straight = (a, b) => { // how many links carry on in a straight line from this one, at either end
      const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, L = Math.hypot(dx, dy);
      let n = 0;
      for (const o of nb.get(idx(b))) { const ex = o.pos.x - b.pos.x, ey = o.pos.y - b.pos.y; if ((dx * ex + dy * ey) / (L * Math.hypot(ex, ey)) > 0.99) n++; }
      for (const o of nb.get(idx(a))) { const ex = a.pos.x - o.pos.x, ey = a.pos.y - o.pos.y; if ((dx * ex + dy * ey) / (L * Math.hypot(ex, ey)) > 0.99) n++; }
      return n;
    };
    const dropped = new Set();
    for (const [i, list] of nb) {
      for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
        const b = idx(list[x]), c = idx(list[y]);
        if (i > b || i > c || !edges.has(ek(b, c))) continue; // each triangle once, from its lowest tile
        const tri = [[i, b], [i, c], [b, c]].map(([u, v]) => ek(u, v));
        if (tri.some(k => dropped.has(k))) continue;
        let worst = null, ws = Infinity;
        for (const k of tri) { const [u, v] = edges.get(k), sc = straight(u, v) * 1000 - idx(u) - idx(v); if (sc < ws) { ws = sc; worst = k; } }
        dropped.add(worst);
      }
    }
    this.links = [...edges].filter(([k]) => !dropped.has(k)).map(([, e]) => e);
    this.linkSig = sig; this.linkGame = g;
    return this.links;
  }

  drawRoads(ctx, ui) {
    const g = this.g, { cols } = g.map;
    ctx.lineCap = 'round';
    const color = (t) => g.connected[t.r * cols + t.c] ? '#d8c59a' : '#6d6350';
    for (const t of g.map.tiles) {
      if (!t.crater) continue;
      ctx.fillStyle = '#2a1d14';
      ctx.beginPath(); ctx.arc(t.pos.x, t.pos.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#d06a3a'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(t.pos.x - 4, t.pos.y - 4); ctx.lineTo(t.pos.x + 4, t.pos.y + 4);
      ctx.moveTo(t.pos.x + 4, t.pos.y - 4); ctx.lineTo(t.pos.x - 4, t.pos.y + 4); ctx.stroke();
    }
    // Roads: a dark shoulder, the road surface, then a faint dashed centre line.
    // Each link is drawn as two halves, each coloured by whether its own end is connected to the HQ.
    const links = this.roadLinks(), linked = new Set();
    ctx.strokeStyle = 'rgba(10,9,6,0.55)'; ctx.lineWidth = 8.5;
    ctx.beginPath();
    for (const [a, b] of links) { ctx.moveTo(a.pos.x, a.pos.y); ctx.lineTo(b.pos.x, b.pos.y); }
    ctx.stroke();
    ctx.lineWidth = 5.5;
    for (const [a, b] of links) {
      const mx = (a.pos.x + b.pos.x) / 2, my = (a.pos.y + b.pos.y) / 2;
      for (const t of [a, b]) {
        ctx.strokeStyle = color(t);
        ctx.beginPath(); ctx.moveTo(t.pos.x, t.pos.y); ctx.lineTo(mx, my); ctx.stroke();
        linked.add(t);
      }
    }
    ctx.strokeStyle = 'rgba(60,46,24,0.55)'; ctx.lineWidth = 0.9; ctx.lineCap = 'butt'; ctx.setLineDash([3, 3.5]);
    ctx.beginPath();
    for (const [a, b] of links) { ctx.moveTo(a.pos.x, a.pos.y); ctx.lineTo(b.pos.x, b.pos.y); }
    ctx.stroke();
    ctx.setLineDash([]); ctx.lineCap = 'round';
    for (const t of g.map.tiles) { // a lone road tile with no neighbours
      if (!t.road || linked.has(t)) continue;
      ctx.fillStyle = 'rgba(10,9,6,0.55)'; ctx.beginPath(); ctx.arc(t.pos.x, t.pos.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color(t); ctx.beginPath(); ctx.arc(t.pos.x, t.pos.y, 3.5, 0, Math.PI * 2); ctx.fill();
    }
    // Towers: a thin feed line to the network tile that supplies them
    ctx.lineWidth = 2;
    for (const tw of g.towers) {
      let best = null;
      for (const [nc, nr] of DD.Hex.neighbors(tw.c, tw.r)) {
        const n = g.tile(nc, nr);
        if (!n || !DD.Network.carries(n)) continue;
        if (!best || (g.connected[n.r * cols + n.c] && !g.connected[best.r * cols + best.c])) best = n;
      }
      if (!best) continue;
      ctx.strokeStyle = color(best);
      ctx.globalAlpha = tw.wrecked ? 0.35 : 0.85;
      ctx.beginPath(); ctx.moveTo(tw.x, tw.y); ctx.lineTo(best.pos.x, best.pos.y); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  drawJammerAuras(ctx) {
    for (const j of this.g.jammers) {
      if (!j.supplied) continue;
      ctx.fillStyle = 'rgba(198,155,255,0.07)';
      ctx.strokeStyle = 'rgba(198,155,255,0.25)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.arc(j.x, j.y, j.range, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  bar(ctx, x, y, w, frac, color) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 5);
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, y, w * Math.max(0, frac), 3);
  }

  drawSites(ctx) {
    const g = this.g;
    // HQ
    const h = g.hqPos;
    ctx.fillStyle = '#1b2733'; ctx.strokeStyle = '#9ad1ff'; ctx.lineWidth = 2;
    this.hexPath(ctx, h.x, h.y, 15); ctx.fill(); ctx.stroke();
    this.star(ctx, h.x, h.y, 8, 3.5, '#9ad1ff');

    for (const [si, s] of g.map.sites.entries()) {
      const def = DD.SITES[s.type];
      const { x, y } = s;
      const state = DD.Vfx ? DD.Vfx.siteState(s) : null;
      if (this.nightK > 0 && s.kind === 'civ' && !s.destroyed) { // lights still on in town
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255,190,110,${(0.12 * this.nightK).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(x, y, 20, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      if (state === 'rubble') this.drawRubble(ctx, x, y, si, s.kind === 'strat');
      if (s.kind === 'civ' && state === 'rubble') {
        // a fallen town is just its rubble (evacuated ones keep the grey house with an E)
      } else if (s.kind === 'civ') {
        const dead = s.destroyed;
        ctx.fillStyle = dead ? '#2a2522' : state === 'burning' ? '#b9b2a8' : state === 'smoking' ? '#d5d6d6' : '#e9eef5';
        ctx.strokeStyle = dead ? '#4a3f38' : '#5fa8ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - 11, y + 9); ctx.lineTo(x - 11, y - 2); ctx.lineTo(x, y - 12); ctx.lineTo(x + 11, y - 2); ctx.lineTo(x + 11, y + 9); ctx.closePath();
        ctx.fill(); ctx.stroke();
        if (state) this.drawScorch(ctx, x, y, si, state);
        ctx.fillStyle = dead ? '#6b5b50' : '#14324f';
        ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(dead ? (s.evacuated ? 'E' : 'x') : def.icon, x, y + 2);
        if (state === 'burning') this.drawFlames(ctx, x, y, si, 3);
        if (!dead) this.bar(ctx, x, y + 13, 24, s.hp / s.maxHp, s.hp / s.maxHp > 0.4 ? '#5fd1ff' : '#ff6060');
      } else {
        if (state === 'rubble') ctx.globalAlpha = 0.8;
        const on = g.stratActive(s);
        const col = s.disabled ? '#5a5a5a' : on ? '#ffc247' : '#8b7a52';
        ctx.fillStyle = '#1e1a10'; ctx.strokeStyle = col; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, y - 13); ctx.lineTo(x + 13, y); ctx.lineTo(x, y + 13); ctx.lineTo(x - 13, y); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = col;
        ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(def.icon, x, y + 1);
        ctx.globalAlpha = 1;
        if (state === 'smoking' || state === 'burning') this.drawScorch(ctx, x, y, si, state);
        if (state === 'burning') this.drawFlames(ctx, x, y, si, 2);
        if (!on && !s.disabled) { ctx.fillStyle = '#ffc247'; ctx.font = '9px system-ui, sans-serif'; ctx.fillText(s.offlineWaves > 0 ? 'OFFLINE' : 'no road', x, y - 18); }
        if (s.disabled) { ctx.fillStyle = '#ff7a7a'; ctx.font = '9px system-ui, sans-serif'; ctx.fillText(s.destroyed ? 'DISMANTLED' : 'DISABLED', x, y - 18); }
        else this.bar(ctx, x, y + 15, 24, s.hp / s.maxHp, '#ffc247');
      }
    }
  }

  // Site damage looks. Offsets come from a hash of the site's index, so they never jump around.
  hash(i, k) { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); }

  drawRubble(ctx, x, y, si, under) {
    ctx.fillStyle = 'rgba(14,11,9,0.75)';
    ctx.beginPath(); ctx.ellipse(x, y + 2, 15, 11, 0, 0, Math.PI * 2); ctx.fill();
    const cols = ['#4a443d', '#5d564d', '#37322d', '#6b5b50'];
    for (let i = 0; i < (under ? 6 : 9); i++) {
      const a = this.hash(si, i) * Math.PI * 2, r = this.hash(si, i + 20) * 10, w = 2.5 + this.hash(si, i + 40) * 4;
      const cx = x + Math.cos(a) * r, cy = y + 2 + Math.sin(a) * r * 0.75;
      ctx.fillStyle = cols[i % cols.length];
      ctx.beginPath(); ctx.moveTo(cx - w / 2, cy + w / 3); ctx.lineTo(cx - w / 5, cy - w / 2); ctx.lineTo(cx + w / 2, cy - w / 4); ctx.lineTo(cx + w / 3, cy + w / 2); ctx.closePath(); ctx.fill();
    }
    if (!under) { // a broken wall corner still standing
      ctx.strokeStyle = '#7a6a5c'; ctx.lineWidth = 2; ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(x - 9, y - 1); ctx.lineTo(x - 9, y + 7); ctx.lineTo(x - 2, y + 7); ctx.stroke();
      ctx.lineCap = 'round';
    }
  }

  drawScorch(ctx, x, y, si, state) {
    ctx.fillStyle = state === 'burning' ? 'rgba(25,18,12,0.55)' : 'rgba(25,18,12,0.35)';
    for (let i = 0; i < (state === 'burning' ? 3 : 2); i++) {
      const dx = (this.hash(si, i + 60) - 0.5) * 14, dy = (this.hash(si, i + 70) - 0.5) * 12;
      ctx.beginPath(); ctx.arc(x + dx, y + dy, 2.5 + this.hash(si, i + 80) * 2.5, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawFlames(ctx, x, y, si, n) {
    const clk = this.fxClock, low = this.lowFx();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,120,40,0.16)';
    ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < n; i++) {
      const fx = x + (this.hash(si, i + 90) - 0.5) * 14, fy = y + (this.hash(si, i + 95) - 0.5) * 8;
      const fl = low ? 0 : Math.sin(clk * 13 + i * 2.1 + si) * 0.5 + Math.sin(clk * 23 + i) * 0.3;
      const h = 6 + fl * 2, w = 3 + fl * 0.4;
      ctx.fillStyle = 'rgba(255,110,30,0.85)';
      ctx.beginPath(); ctx.moveTo(fx - w, fy + 2); ctx.quadraticCurveTo(fx - w, fy - h * 0.5, fx + fl, fy - h); ctx.quadraticCurveTo(fx + w, fy - h * 0.5, fx + w, fy + 2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,220,120,0.9)';
      ctx.beginPath(); ctx.moveTo(fx - w * 0.5, fy + 2); ctx.quadraticCurveTo(fx - w * 0.5, fy - h * 0.25, fx + fl * 0.5, fy - h * 0.6); ctx.quadraticCurveTo(fx + w * 0.5, fy - h * 0.25, fx + w * 0.5, fy + 2); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  star(ctx, x, y, r1, r2, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? r2 : r1, a = -Math.PI / 2 + i * Math.PI / 5;
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fill();
  }

  drawClouds(ctx) {
    for (const c of this.g.clouds) {
      if (c.line) { // Longbow plasma wake: a glowing band along the shot's line
        const a = c.life / c.max;
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x2, c.y2);
        ctx.strokeStyle = `rgba(150,120,255,${(0.22 * a).toFixed(3)})`; ctx.lineWidth = c.r * 2; ctx.stroke();
        if (!this.lowFx()) { ctx.strokeStyle = `rgba(220,200,255,${(0.35 * a * (0.8 + Math.random() * 0.4)).toFixed(3)})`; ctx.lineWidth = 2; ctx.stroke(); }
        ctx.restore();
        continue;
      }
      ctx.fillStyle = `rgba(200,190,170,${0.25 * c.life / c.max})`;
      ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawTowers(ctx, ui) {
    const g = this.g;
    if (g.bulwarkLinks && g.bulwarkLinks.length) { // Bulwark fire-control links: dashed line under the icons
      ctx.save();
      ctx.strokeStyle = 'rgba(255,179,71,0.75)'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
      ctx.beginPath();
      const done = new Set();
      for (const [a, b] of g.bulwarkLinks) {
        const k = Math.min(a.id, b.id) + ':' + Math.max(a.id, b.id);
        if (done.has(k)) continue;
        done.add(k); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      }
      ctx.stroke(); ctx.restore();
    }
    for (const t of g.towers) {
      const { x, y } = t, col = t.def.color;
      const sel = ui.selected === t;
      if (sel || (ui.hoverTower === t)) {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.fillStyle = 'rgba(255,255,255,0.04)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, Math.min(t.range, 2000), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      // laser beam
      if (t.beamTarget && !t.beamTarget.dead && t.supplied) {
        const d = t.beamTarget, fl = this.lowFx() ? 1 : 0.85 + Math.random() * 0.3;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(d.x, d.y);
        ctx.strokeStyle = 'rgba(80,190,255,0.16)'; ctx.lineWidth = 9 * fl; ctx.stroke();
        ctx.strokeStyle = 'rgba(120,220,255,0.35)'; ctx.lineWidth = 4 * fl; ctx.stroke();
        ctx.strokeStyle = '#effbff'; ctx.lineWidth = 1.4; ctx.stroke();
        ctx.fillStyle = 'rgba(150,225,255,0.4)';
        ctx.beginPath(); ctx.arc(d.x, d.y, 6 * fl, 0, Math.PI * 2); ctx.fill(); // burn point on the drone
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(d.x, d.y, 1.8, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      // railgun charging: a thin aiming line that brightens as the charge fills
      if (t.charging && t.railTarget && !t.wrecked && t.stats.charge) {
        const k = Math.min(1, t.chargeT / t.stats.charge), a = t.railAim || 0, len = Math.min(t.range, 2000);
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
        ctx.strokeStyle = `rgba(200,215,255,${(0.08 + 0.3 * k).toFixed(3)})`; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = `rgba(190,210,255,${(0.25 + 0.5 * k).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(x + Math.cos(a) * 10, y + Math.sin(a) * 10, 2 + 3 * k * (this.lowFx() ? 1 : 0.85 + Math.random() * 0.3), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      if (t.wrecked) { // charred wreck waiting for engineers
        ctx.fillStyle = '#16120f'; ctx.strokeStyle = sel ? '#ffffff' : '#5a4a3e'; ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.35; this.towerGlyph(ctx, t.type, x, y, col); ctx.globalAlpha = 1;
        ctx.strokeStyle = '#8a6a50'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6); ctx.moveTo(x + 6, y - 6); ctx.lineTo(x - 6, y + 6); ctx.stroke();
        continue;
      }
      // Tower art: plate + hardware that grows per path/tier + 3-segment tier ring (gold at tier 4).
      // The path badge only shows when zoomed in or when the tower is selected/hovered.
      const zoomed = ui.view && ui.view.s >= 1.5;
      if (!this.drawTowerIcon(ctx, t, x, y, zoomed || sel || ui.hoverTower === t)) {
        ctx.fillStyle = '#0f1820'; ctx.strokeStyle = col; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        this.towerGlyph(ctx, t.type, x, y, col);
      }
      if (sel) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 18.5, 0, Math.PI * 2); ctx.stroke();
      }
      if (!t.supplied) {
        ctx.strokeStyle = '#ff4d4d'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(x - 9, y - 9); ctx.lineTo(x + 9, y + 9); ctx.stroke();
      }
      if (t.jammedUntil > g.time) {
        ctx.strokeStyle = '#c69bff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x - 10, y - 4); ctx.lineTo(x - 5, y + 4); ctx.lineTo(x, y - 4); ctx.lineTo(x + 5, y + 4); ctx.lineTo(x + 10, y - 4); ctx.stroke();
        ctx.fillStyle = '#c69bff'; ctx.font = 'bold 8px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('JAMMED', x, y - 22);
      }
      if (t.hp < t.maxHp) this.bar(ctx, x, y - 19, 20, t.hp / t.maxHp, '#7dff9a');
    }
  }

  // Cached SVG images from js/tower-icons.js (generated by tools/tower_icons.py).
  // Returns false until the image has loaded, so the caller can draw the simple fallback.
  drawTowerIcon(ctx, t, x, y, withBadge) {
    const set = DD.TOWER_ICONS && DD.TOWER_ICONS[t.type];
    if (!set) return false;
    const key = t.path === null || !t.level ? '-' : `${t.path}${t.level}`;
    const img = this.towerIconImage(t.type, key, t.def.color, withBadge && key !== '-');
    if (!img || !img.complete || !img.naturalWidth) return false;
    const size = DD.TOWER_ICON_SIZE;
    ctx.drawImage(this.towerIconRaster(img, size), x - size / 2, y - size / 2, size, size);
    return true;
  }

  // Pre-rasterize each SVG once at exactly the on-screen pixel size, so icons are crisp
  // (no blurry downscale from the 128px source) and cheap to draw every frame.
  towerIconRaster(img, size) {
    const px = Math.ceil(size * this.dpr);
    if (img._raster && img._raster.width === px) return img._raster;
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const cx = c.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(img, 0, 0, px, px);
    img._raster = c;
    return c;
  }

  towerIconImage(type, key, color, withBadge) {
    const cache = DD._towerIconCache || (DD._towerIconCache = new Map());
    const id = `${type}|${key}|${withBadge ? 1 : 0}`;
    let img = cache.get(id);
    if (img) return img;
    const parts = DD.TOWER_ICONS[type] && DD.TOWER_ICONS[type][key];
    if (!parts) return null;
    const inner = (parts[0] + (withBadge ? parts[1] : '')).replace(/@C/g, color);
    // 256px intrinsic size; towerIconRaster redraws it at the exact on-screen size
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-50 -50 100 100">${inner}</svg>`;
    img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    cache.set(id, img);
    return img;
  }

  towerGlyph(ctx, type, x, y, col) {
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2;
    switch (type) {
      case 'warden':
        for (const [dx, dy] of [[-4, 2], [4, 2], [0, -4]]) { ctx.beginPath(); ctx.arc(x + dx, y + dy, 2.3, 0, Math.PI * 2); ctx.fill(); }
        break;
      case 'hailstorm':
        ctx.beginPath(); ctx.moveTo(x - 6, y + 3); ctx.lineTo(x + 7, y - 4); ctx.stroke();
        ctx.fillRect(x - 5, y + 1, 5, 4);
        break;
      case 'bulwark':
        ctx.fillRect(x - 5, y - 1, 10, 6);
        ctx.beginPath(); ctx.moveTo(x - 2, y - 1); ctx.lineTo(x - 2, y - 8); ctx.moveTo(x + 2, y - 1); ctx.lineTo(x + 2, y - 8); ctx.stroke();
        break;
      case 'thornwall':
        ctx.beginPath(); ctx.arc(x, y + 1, 5, Math.PI, 0); ctx.fill();
        ctx.beginPath(); ctx.moveTo(x, y - 3); ctx.lineTo(x + 7, y - 7); ctx.stroke();
        break;
      case 'skyreach':
        for (const dx of [-4, 0, 4]) { ctx.beginPath(); ctx.moveTo(x + dx, y + 5); ctx.lineTo(x + dx, y - 4); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x + dx - 1.5, y - 3); ctx.lineTo(x + dx, y - 7); ctx.lineTo(x + dx + 1.5, y - 3); ctx.fill(); }
        break;
      case 'staticveil':
        ctx.lineWidth = 1.5;
        for (const r of [3, 6, 9]) { ctx.beginPath(); ctx.arc(x, y + 4, r, -Math.PI * 0.8, -Math.PI * 0.2); ctx.stroke(); }
        break;
      case 'overseer': // radar dish
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y + 1, 6, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x, y + 1); ctx.lineTo(x, y + 6); ctx.moveTo(x - 4, y + 6); ctx.lineTo(x + 4, y + 6); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y - 2, 1.6, 0, Math.PI * 2); ctx.fill();
        break;
      case 'engineer': // wrench
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(x - 5, y + 5); ctx.lineTo(x + 3, y - 3); ctx.stroke();
        ctx.beginPath(); ctx.arc(x + 4, y - 4, 3.2, Math.PI * 0.25, Math.PI * 1.75); ctx.stroke();
        break;
      case 'fielddepot': // crates
        ctx.fillRect(x - 6, y - 1, 5, 5); ctx.fillRect(x + 1, y - 1, 5, 5); ctx.fillRect(x - 2.5, y - 7, 5, 5);
        break;
    }
  }

  // Engineer crews: little trucks driving the roads, with a spark while they work
  drawCrews(ctx) {
    const g = this.g;
    for (const c of g.crews) {
      ctx.fillStyle = '#ffd27a'; ctx.strokeStyle = '#1a1406'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.rect(c.x - 4, c.y - 3, 8, 6); ctx.fill(); ctx.stroke();
      if (c.state === 'work') {
        const a = g.time * 12;
        ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(c.x + Math.cos(a) * 6, c.y - 6 + Math.sin(a) * 3); ctx.lineTo(c.x + Math.cos(a) * 9, c.y - 6 + Math.sin(a) * 5); ctx.stroke();
      }
    }
    // Rebuild progress on wrecks, disabled sites and cut roads that a crew is working on
    for (const c of g.crews) {
      if (c.state !== 'work' || !c.job) continue;
      const o = c.job.obj, R = c.post.stats.repair;
      const total = c.job.kind === 'road' ? DD.REPAIR.craterTime : R.rebuild;
      if (o.rebuild > 0 && total > 0) {
        const p = c.job.kind === 'road' ? o.pos : DD.Hex.center(c.job.c, c.job.r);
        this.bar(ctx, p.x, p.y - 20, 22, o.rebuild / total, '#ffd27a');
      }
    }
  }

  drawDrones(ctx) {
    const g = this.g, nk = this.nightK || 0, clk = this.fxClock;
    const phase = this.dronePhase || (this.dronePhase = new WeakMap());
    // Salamander fires: burning hexes
    for (const f of g.fires) {
      const a = Math.min(1, f.life / 2) * (0.75 + 0.25 * Math.sin(clk * 9 + f.c * 3 + f.r));
      const R = g.U * 0.55;
      const grad = ctx.createRadialGradient(f.x, f.y, 1, f.x, f.y, R);
      grad.addColorStop(0, `rgba(255,200,80,${(0.55 * a).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255,80,20,0)');
      ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(f.x, f.y, R, 0, Math.PI * 2); ctx.fill();
    }
    // Ticks: a pink warning ring on every tower one is sitting on
    for (const t of g.towers) if (t.tick && !t.tick.dead) {
      ctx.strokeStyle = `rgba(255,95,162,${(0.5 + 0.4 * Math.sin(clk * 8)).toFixed(3)})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(t.x, t.y, g.U * 0.5, 0, Math.PI * 2); ctx.stroke();
    }
    // Cicada jamming bubbles go underneath everything
    for (const d of g.drones) {
      if (!d.def.aura) continue;
      const R = d.def.aura.radius * g.U, pulse = 0.5 + 0.5 * Math.sin(clk * 4 + d.id);
      ctx.fillStyle = `rgba(90,215,255,${(0.05 + 0.04 * pulse).toFixed(3)})`;
      ctx.strokeStyle = `rgba(90,215,255,${(0.25 + 0.2 * pulse).toFixed(3)})`;
      ctx.lineWidth = 1; ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.arc(d.x, d.y, R, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const d of g.drones) {
      const def = d.def;
      if (def.munition) { // Fang missile: a bright dart with a hot exhaust
        ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.heading);
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255,190,90,0.6)'; ctx.beginPath(); ctx.arc(-6, 0, 3 + Math.random() * 1.5, 0, Math.PI * 2); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = def.color; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-5, 0); ctx.stroke();
        ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-5, -3); ctx.lineTo(-3, 0); ctx.lineTo(-5, 3); ctx.stroke();
        ctx.restore();
        continue;
      }
      const size = def.boss ? 18 : def.miniBoss ? 13 : def.ai === 'siege' ? 14 : def.size === 'heavy' ? 10 : def.size === 'medium' ? 8 : 6;
      ctx.save();
      if (!d.revealed) ctx.globalAlpha = 0.3; // stealthy Wraith that no tower can see yet
      ctx.translate(d.x, d.y);
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.ellipse(4, 6, size * 0.9, size * 0.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(d.heading);
      ctx.fillStyle = def.color;
      ctx.strokeStyle = (d.spoofUntil > g.time) ? '#c69bff' : 'rgba(0,0,0,0.6)';
      ctx.lineWidth = (d.spoofUntil > g.time) ? 2 : 1;
      if (def.ai === 'siege') { // armored hull under the rotors
        ctx.fillStyle = '#5a3a1a'; ctx.fillRect(-size * 0.6, -size * 0.45, size * 1.2, size * 0.9); ctx.fillStyle = def.color;
      }
      if (def.ai === 'harm' && d.ammo > 0) { // Fangs still on the wing pylons
        ctx.fillStyle = '#fff3a8';
        for (let i = 0; i < d.ammo; i++) { const y = (i ? 1 : -1) * size * 0.85; ctx.fillRect(-size * 0.3, y - 1, size * 0.9, 2); }
        ctx.fillStyle = def.color;
      }
      if (def.ai === 'escort') { // antenna mast
        ctx.strokeStyle = '#dff6ff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(size * 1.3, 0); ctx.stroke();
        ctx.beginPath(); ctx.arc(size * 1.3, 0, 1.8, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      }
      if (def.frame === 'rotor') {
        ctx.lineWidth = Math.max(1.5, size / 4);
        ctx.strokeStyle = def.color;
        const arms = def.size === 'heavy' ? 6 : 4;
        for (let i = 0; i < arms; i++) {
          const a = i * Math.PI * 2 / arms + Math.PI / arms;
          const ax = Math.cos(a) * size, ay = Math.sin(a) * size;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(ax, ay); ctx.stroke();
          ctx.globalAlpha = 0.5;
          ctx.beginPath(); ctx.arc(ax, ay, size * 0.45, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.beginPath(); ctx.arc(0, 0, size * 0.35, 0, Math.PI * 2); ctx.fill();
      } else if (d.type === 'lance' || d.type === 'mimic') {
        // delta wing
        ctx.beginPath(); ctx.moveTo(size * 1.2, 0); ctx.lineTo(-size, size); ctx.lineTo(-size * 0.6, 0); ctx.lineTo(-size, -size); ctx.closePath();
        ctx.fill(); ctx.stroke();
      } else {
        // straight wing + tail
        ctx.beginPath();
        ctx.moveTo(size * 1.2, 0); ctx.lineTo(-size, 0);
        ctx.lineWidth = Math.max(2, size / 3); ctx.strokeStyle = def.color; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(size * 0.2, -size * 1.3); ctx.lineTo(size * 0.6, -size * 1.3); ctx.lineTo(size * 0.6, size * 1.3); ctx.lineTo(size * 0.2, size * 1.3); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-size, -size * 0.6); ctx.lineTo(-size * 0.7, -size * 0.6); ctx.lineTo(-size * 0.7, size * 0.6); ctx.lineTo(-size, size * 0.6); ctx.closePath(); ctx.fill();
      }
      if (nk > 0) { // night: red light on the left tip, green on the right, white strobe at the tail
        let ph = phase.get(d);
        if (ph === undefined) { ph = Math.random(); phase.set(d, ph); }
        const span = def.frame === 'rotor' ? size : (d.type === 'lance' || d.type === 'mimic') ? size : size * 1.3;
        const tipX = def.frame === 'rotor' ? 0 : (d.type === 'lance' || d.type === 'mimic') ? -size : size * 0.4;
        const strobe = ((clk * 1.1 + ph) % 1) < 0.1;
        ctx.globalCompositeOperation = 'lighter';
        const light = (lx, ly, rgb, on) => {
          ctx.fillStyle = `rgba(${rgb},${(0.3 * nk * on).toFixed(3)})`; ctx.beginPath(); ctx.arc(lx, ly, 3.4, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = `rgba(${rgb},${(0.95 * nk * on).toFixed(3)})`; ctx.beginPath(); ctx.arc(lx, ly, 1.2, 0, Math.PI * 2); ctx.fill();
        };
        light(tipX, -span, '255,70,70', 1);
        light(tipX, span, '80,255,120', 1);
        if (strobe) light(-size * 1.05, 0, '255,255,255', 1);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.restore();
      if (d.hp < d.maxHp) this.bar(ctx, d.x, d.y - size - 7, def.boss ? 40 : def.miniBoss ? 28 : 16, d.hp / d.maxHp, '#ff5a5a');
      if (d.type === 'termite' && d.hovering) {
        ctx.strokeStyle = '#c8ff5a'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(d.x, d.y, size + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * d.cutTimer / d.def.cutTime); ctx.stroke();
      }
    }
  }

  drawProjectiles(ctx) {
    const g = this.g;
    const smoky = DD.Vfx && !this.lowFx(); // with full effects, missiles leave real smoke (vfx.js), so the line stays faint
    for (const p of g.projectiles) {
      const missile = p.kind === 'missile';
      ctx.strokeStyle = missile ? `rgba(255,240,220,${smoky ? 0.22 : 0.5})` : 'rgba(160,255,140,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      p.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      if (missile) { // rocket motor glow just behind the nose
        const a = p.angle || 0, fl = 0.8 + Math.random() * 0.4;
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = 'rgba(255,160,70,0.55)';
        ctx.beginPath(); ctx.arc(p.x - Math.cos(a) * 3, p.y - Math.sin(a) * 3, 3.6 * fl, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = missile ? '#ffffff' : '#a6ff8c';
      ctx.beginPath(); ctx.arc(p.x, p.y, missile ? 2.2 : 3, 0, Math.PI * 2); ctx.fill();
    }
    // Kitehawk kites: small delta-wing interceptors in their hangar's colour, with a short exhaust trail
    const low = this.lowFx();
    for (const k of g.kites) {
      const col = k.from.def.color;
      if (!low && k.trail.length > 1) {
        ctx.strokeStyle = 'rgba(170,190,255,0.35)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); k.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.lineTo(k.x, k.y); ctx.stroke();
      }
      ctx.save(); ctx.translate(k.x, k.y); ctx.rotate(k.angle || 0); ctx.scale(1.3, 1.3);
      ctx.fillStyle = col; ctx.strokeStyle = '#0f1820'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, 4.5); ctx.lineTo(-2, 0); ctx.lineTo(-4, -4.5); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    for (const j of g.jets) {
      ctx.save();
      ctx.translate(j.x, j.y);
      ctx.rotate(Math.atan2(j.vy, j.vx));
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fillRect(-90, -2, 80, 4);
      ctx.fillStyle = '#e8f4ff';
      ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, 10); ctx.lineTo(-6, 0); ctx.lineTo(-10, -10); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  drawEffects(ctx) {
    const g = this.g;
    for (const s of g.smokes) { // Moth smoke screens: soft grey puffs that thin out as they fade
      const a = Math.min(1, s.life / 2, (s.max - s.life) * 2 + 0.2);
      for (let i = 0; i < 5; i++) {
        const ang = i * 1.257 + s.max, rr = s.r * (i ? 0.5 : 0), px = s.x + Math.cos(ang) * rr, py = s.y + Math.sin(ang) * rr;
        const grad = ctx.createRadialGradient(px, py, 1, px, py, s.r * 0.75);
        grad.addColorStop(0, `rgba(205,200,190,${(0.4 * a).toFixed(3)})`); grad.addColorStop(1, 'rgba(205,200,190,0)');
        ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(px, py, s.r * 0.75, 0, Math.PI * 2); ctx.fill();
      }
    }
    for (const e of g.effects) {
      const a = Math.max(0, e.life / e.max);
      if (e.kind === 'shell') {
        // A short glowing streak that flies from the gun to the burst point
        const p = 1 - a, len = 9;
        const dx = e.x2 - e.x1, dy = e.y2 - e.y1, d = Math.hypot(dx, dy) || 1;
        const hx = e.x1 + dx * p, hy = e.y1 + dy * p;
        const tx = hx - dx / d * Math.min(len, d * p), ty = hy - dy / d * Math.min(len, d * p);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy);
        ctx.strokeStyle = 'rgba(255,200,120,0.25)'; ctx.lineWidth = 4.5; ctx.stroke();
        ctx.strokeStyle = e.color; ctx.lineWidth = 2; ctx.stroke();
        ctx.lineCap = 'butt';
      } else if (e.kind === 'tracer') {
        if (e.max < 0.1) { // gunfire: a short glowing round racing from the barrel to the drone
          const p = 1 - a, dx = e.x2 - e.x1, dy = e.y2 - e.y1, d = Math.hypot(dx, dy) || 1;
          const hp = Math.min(1, 0.15 + p), hx = e.x1 + dx * hp, hy = e.y1 + dy * hp;
          const len = Math.min(16, d * hp), tx = hx - dx / d * len, ty = hy - dy / d * len;
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy);
          ctx.strokeStyle = e.color; ctx.globalAlpha = 0.3; ctx.lineWidth = 3.5; ctx.stroke();
          ctx.globalAlpha = 1; ctx.lineWidth = 1.3; ctx.stroke();
          ctx.fillStyle = '#fffbe8'; ctx.beginPath(); ctx.arc(hx, hy, 1, 0, Math.PI * 2); ctx.fill();
          ctx.lineCap = 'butt';
        } else { // long links (hijack, jet strafing): a fading line with a soft glow
          ctx.beginPath(); ctx.moveTo(e.x1, e.y1); ctx.lineTo(e.x2, e.y2);
          ctx.strokeStyle = e.color; ctx.globalAlpha = a * 0.3; ctx.lineWidth = 3.5; ctx.stroke();
          ctx.globalAlpha = a; ctx.lineWidth = 1; ctx.stroke();
          ctx.globalAlpha = 1;
        }
      } else if (e.kind === 'burst') {
        if (e.color === '#ffcf7a') { // flak: a hot flash, then the shell's splash area as a dark cloud (smoke lingers in vfx.js)
          ctx.fillStyle = `rgba(40,34,30,${(a * 0.35).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1.15 - a * 0.3), 0, Math.PI * 2); ctx.fill();
          ctx.save(); ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = `rgba(255,190,110,${(a * a * 0.8).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r * 0.4 * (1.3 - a * 0.3), 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        } else {
          ctx.fillStyle = e.color; ctx.globalAlpha = a * 0.5;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1.2 - a * 0.4), 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
      } else if (e.kind === 'boom') { // fireball: orange body, white-hot core that fades first
        const r = e.r * (1.3 - a * 0.6);
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255,${Math.round(110 + 100 * a)},50,${(a * 0.7).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = `rgba(255,240,205,${(a * a * 0.85).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(e.x, e.y, r * 0.45, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      } else if (e.kind === 'rail') { // railgun slug: a white-hot line with a wide glow that fades out
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(e.x1, e.y1); ctx.lineTo(e.x2, e.y2);
        if (!this.lowFx()) { ctx.strokeStyle = `rgba(150,170,255,${(a * 0.25).toFixed(3)})`; ctx.lineWidth = Math.max(6, e.wide * 2) * (1.4 - a * 0.4); ctx.stroke(); }
        ctx.strokeStyle = `rgba(200,215,255,${(a * 0.6).toFixed(3)})`; ctx.lineWidth = 3; ctx.stroke();
        ctx.strokeStyle = `rgba(255,255,255,${(a * a).toFixed(3)})`; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.restore();
      } else if (e.kind === 'ring') {
        ctx.strokeStyle = e.color; ctx.globalAlpha = a; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1.5 - a * 0.5), 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (e.kind === 'flash') {
        ctx.fillStyle = e.color; ctx.globalAlpha = a * 0.25;
        ctx.fillRect(0, 0, g.width, g.height);
        ctx.globalAlpha = 1;
      }
    }
    if (g.time < g.ewBurstUntil) {
      ctx.strokeStyle = 'rgba(198,155,255,0.5)'; ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, g.width - 6, g.height - 6);
    }
  }

  drawHover(ctx, ui) {
    const ins = ui.inspect;
    if (ins && ins.kind === 'tile') {
      const p = DD.Hex.center(ins.c, ins.r);
      this.hexPath(ctx, p.x, p.y, DD.Hex.size - 1);
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    } else if (ins && ins.kind === 'drone' && !ins.drone.dead) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ins.drone.x, ins.drone.y, 16, 0, Math.PI * 2); ctx.stroke();
    }
    const h = ui.hover;
    if (!h || !this.g.inside(h.c, h.r)) return;
    const p = DD.Hex.center(h.c, h.r);
    this.hexPath(ctx, p.x, p.y, DD.Hex.size - 1);
    ctx.lineWidth = 2;
    ctx.strokeStyle = ui.hoverError ? 'rgba(255,90,90,0.9)' : 'rgba(140,255,170,0.9)';
    ctx.stroke();
    if (ui.tool && ui.tool.startsWith('tower:') && !ui.hoverError) {
      const type = ui.tool.slice(6), def = DD.TOWERS[type];
      const pr = this.g.previewRange(type, h.c, h.r), boosted = pr.range > pr.base;
      if (boosted) { // faint ring at the tower's normal range, bright ring at what this tile gives it
        ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1; ctx.setLineDash([3, 5]);
        ctx.beginPath(); ctx.arc(p.x, p.y, pr.base * this.g.U, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.strokeStyle = boosted ? 'rgba(125,255,154,0.55)' : 'rgba(255,255,255,0.3)'; ctx.lineWidth = boosted ? 1.5 : 1;
      ctx.beginPath(); ctx.arc(p.x, p.y, pr.range * this.g.U, 0, Math.PI * 2); ctx.stroke();
      if (pr.range !== pr.base) {
        ctx.fillStyle = boosted ? '#7dff9a' : '#ffb347'; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(`range ${Math.round(pr.range * 10) / 10} (${pr.notes.join(', ')})`, p.x, p.y + 30);
      }
      const ok = DD.Network.isSupplied(this.g, this.g.connected, h.c, h.r);
      if (!ok) {
        ctx.fillStyle = '#ffb347'; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('needs a road', p.x, p.y - 18);
      }
    }
    if (ui.tool && (ui.tool.startsWith('road') || ui.tool === 'bulldoze') && ui.hoverInfo) {
      ctx.fillStyle = ui.hoverError ? '#ff8a8a' : '#d8c59a'; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(ui.hoverInfo, p.x, p.y - 18);
    }
  }
};
