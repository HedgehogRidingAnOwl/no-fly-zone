// node mono.js <type|mix> <path 0|1> seeds... : bot that only uses one tower type; prints wave reached and dmg/fund
const vm = require('vm'), fs = require('fs');
function load() {
  const ctx = { console, Math, Date, performance: { now: () => 0 } }; ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['data', 'rng', 'hex', 'map', 'network', 'towers', 'drones', 'crews', 'game'])
    vm.runInContext(fs.readFileSync(require('path').join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx, { filename: f + '.js' });
  return ctx.DD;
}
const DD = load();
const [type, pathArg, ...seeds] = process.argv.slice(2);
const MAXW = 45;
function run(seed) {
  const g = new DD.Game(+seed);
  const pick = () => { while (g.phase === 'choice') g.choose(g.pending[0].kind === 'event' ? 1 : 0) && g.choose(0); };
  pick();
  if (process.env.FUNDS) g.funds += +process.env.FUNDS; // stress test: rich start, to reach tier 3 clumps
  function roadTo(target) {
    const { cols } = g.map, start = g.map.hq, key = (c, r) => r * cols + c, prev = new Map([[key(start.c, start.r), null]]), q = [[start.c, start.r]];
    let found = null;
    while (q.length) { const [c, r] = q.shift(); if (c === target.c && r === target.r) { found = [c, r]; break; }
      for (const [nc, nr] of DD.Hex.neighbors(c, r)) { if (!g.inside(nc, nr) || prev.has(key(nc, nr))) continue; const t = g.tile(nc, nr);
        if (!DD.CONFIG.roadCost[t.terrain] || t.tower) continue; if ((t.site || t.hq) && !(nc === target.c && nr === target.r)) continue; prev.set(key(nc, nr), [c, r]); q.push([nc, nr]); } }
    if (!found) return; let cur = prev.get(key(found[0], found[1]));
    while (cur && !(cur[0] === start.c && cur[1] === start.r)) { g.buildRoad(cur[0], cur[1]); cur = prev.get(key(cur[0], cur[1])); }
  }
  for (const s of g.map.sites) if (s.kind === 'civ' || s.type === 'depot') roadTo(s);
  const types = type === 'mix' ? Object.keys(DD.TOWERS).filter(k => k !== 'fielddepot') : type.split(',');
  let k = 0;
  function place(tp) {
    const civs = g.map.sites.filter(s => s.kind === 'civ' && !s.destroyed);
    for (let tries = 0; tries < civs.length; tries++) {
      const site = civs[(k++) % civs.length];
      let best = null, bd = 1e9;
      for (const t of g.map.tiles) {
        const d = DD.Hex.dist(t.c, t.r, site.c, site.r);
        if (d > 3 || g.canBuildTower(tp, t.c, t.r) || !DD.Network.isSupplied(g, g.connected, t.c, t.r)) continue;
        // CLUMP=1: prefer hexes touching a tower of the same type (tests adjacency buffs)
        const score = d - (process.env.CLUMP && g.towers.some(o => o.type === tp && DD.Hex.dist(o.c, o.r, t.c, t.r) === 1) ? 10 : 0);
        if (score < bd) { bd = score; best = t; }
      }
      if (best) { g.buildTower(tp, best.c, best.r); return true; }
    }
    return false;
  }
  function placeDepot() {
    const hq = g.map.hq; let best = null, bd = 1e9;
    for (const t of g.map.tiles) {
      if (g.canBuildTower('fielddepot', t.c, t.r) || !DD.Network.isSupplied(g, g.connected, t.c, t.r)) continue;
      const d = DD.Hex.dist(t.c, t.r, hq.c, hq.r); if (d < bd) { bd = d; best = t; }
    }
    if (!best) return false; g.buildTower('fielddepot', best.c, best.r); return true;
  }
  function spend() {
    let guard = 0;
    while (guard++ < 40) {
      const tp = types[guard % types.length];
      const cheapUp = g.towers.map(t => ({ t, i: g.upgradeInfo(t, t.path ?? +pathArg) })).filter(x => !x.i.error).sort((a, b) => a.i.cost - b.i.cost)[0];
      const cost = g.towerCost(tp);
      if (g.supplyUsed() + g.towerSupply(tp) > g.supplyCap()) {
        if (cheapUp && (g.funds - cheapUp.i.cost) >= 0 && cheapUp.i.cost < g.towerCost('fielddepot')) { g.upgrade(cheapUp.t, cheapUp.t.path ?? +pathArg); continue; }
        if (g.funds >= g.towerCost('fielddepot') && placeDepot()) continue;
        if (cheapUp) { g.upgrade(cheapUp.t, cheapUp.t.path ?? +pathArg); continue; }
        break;
      }
      if (g.funds >= cost && (g.towers.length < 4 || !cheapUp || cheapUp.i.cost > cost || guard % 2)) { if (!place(tp)) break; continue; }
      if (cheapUp) { g.upgrade(cheapUp.t, cheapUp.t.path ?? +pathArg); continue; }
      break;
    }
  }
  const step = DD.CONFIG.fixedStep; let n = 0, invested = 0;
  while (g.phase !== 'over' && g.wave < MAXW && n < 60 * 60 * 300) {
    if (g.phase === 'choice') pick();
    if (g.phase === 'build') { if (process.env.BUY) for (let i = 0; i < 4; i++) g.buyItem(i); spend(); g.startWave(); } // BUY=1: buys every Requisition item it can afford first
    g.update(step); n++;
  }
  const recs = Object.values(g.stats.towers);
  const dmg = recs.reduce((a, r) => a + r.dmg, 0);
  const inv = g.towers.reduce((a, t) => a + t.invested, 0);
  if (process.env.LINKS) console.log(`seed ${seed}: linked Bulwarks ${g.towers.filter(t => t.buffs && t.buffs.some(b => b[0].startsWith("Fire-control"))).length}/${g.towers.length}, t3+ ${g.towers.filter(t => t.level >= 3).length}`);
  return { wave: g.wave, dmg, inv, towers: g.towers.length, t4: g.towers.filter(t => t.level === 4).length };
}
const res = seeds.map(run);
const avg = (f) => (res.reduce((a, r) => a + f(r), 0) / res.length);
console.log(`${type} p${pathArg}: waves ${res.map(r => r.wave).join(',')} avg ${avg(r => r.wave).toFixed(1)} | dmg/fund ${(avg(r => r.dmg / Math.max(1, r.inv))).toFixed(1)} | towers ${avg(r => r.towers).toFixed(1)}`);
