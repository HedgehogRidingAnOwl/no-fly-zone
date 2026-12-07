// Headless deterministic sim: node sim.js <seed> <choicePattern> <maxWave> [rich]
const vm = require('vm'), fs = require('fs');
const ctx = { console, Math, Date, performance: { now: () => 0 } };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['data', 'rng', 'hex', 'map', 'network', 'towers', 'drones', 'crews', 'game'])
  vm.runInContext(fs.readFileSync(require('path').join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx, { filename: f + '.js' });
const DD = ctx.DD;
const seed = +(process.argv[2] || 444), pattern = (process.argv[3] || '0').split('').map(Number), maxWave = +(process.argv[4] || 20), rich = process.argv[5] === 'rich';
const g = new DD.Game(seed);
let ci = 0;
const pick = () => { while (g.phase === 'choice') { const ch = g.pending[0]; const i = pattern[ci++ % pattern.length] % ch.options.length; let e = g.choose(i); if (e) g.choose(1 - i); } };
pick();
if (rich) { g.funds = 1e6; g.bonusSupply = 100; }
function roadTo(target) {
  const { cols } = g.map, start = g.map.hq, key = (c, r) => r * cols + c, prev = new Map([[key(start.c, start.r), null]]), q = [[start.c, start.r]];
  let found = null;
  while (q.length) { const [c, r] = q.shift(); if (c === target.c && r === target.r) { found = [c, r]; break; }
    for (const [nc, nr] of DD.Hex.neighbors(c, r)) { if (!g.inside(nc, nr) || prev.has(key(nc, nr))) continue; const t = g.tile(nc, nr);
      if (!DD.CONFIG.roadCost[t.terrain] || t.tower) continue; if ((t.site || t.hq) && !(nc === target.c && nr === target.r)) continue; prev.set(key(nc, nr), [c, r]); q.push([nc, nr]); } }
  if (!found) return; let cur = prev.get(key(found[0], found[1]));
  while (cur && !(cur[0] === start.c && cur[1] === start.r)) { g.buildRoad(cur[0], cur[1]); cur = prev.get(key(cur[0], cur[1])); }
}
function placeNear(site, type) {
  for (const t of g.map.tiles) { if (DD.Hex.dist(t.c, t.r, site.c, site.r) > 2 || g.canBuildTower(type, t.c, t.r) || !DD.Network.isSupplied(g, g.connected, t.c, t.r)) continue; g.buildTower(type, t.c, t.r); return g.tile(t.c, t.r).tower; }
  return null;
}
for (const s of g.map.sites) if (s.kind === 'civ' || s.type === 'depot' || rich) roadTo(s);
const types = ['hailstorm', 'warden', 'bulwark', 'thornwall', 'staticveil', 'skyreach'];
let k = 0;
function spend() {
  const civs = g.map.sites.filter(s => s.kind === 'civ' && !s.destroyed);
  let guard = 0;
  while (g.funds > 130 && guard++ < 30) {
    const s = civs[k % civs.length]; k++;
    const up = g.towers.find(t => !g.upgradeInfo(t, t.path ?? (t.id % 2)).error);
    if (up && k % 2) { g.upgrade(up, up.path ?? (up.id % 2)); continue; }
    placeNear(s, types[k % types.length]);
  }
}
const step = DD.CONFIG.fixedStep; let n = 0, tough = 0;
while (g.phase !== 'over' && g.wave < maxWave && n < 60 * 60 * 200) {
  if (g.phase === 'choice') pick();
  if (g.phase === 'build') {
    spend();
    if (process.argv[6] === 'tough' && g.wave >= 3 && tough < 3) {
      const civ = g.map.sites.find(s => s.kind === 'civ' && !s.destroyed);
      const strat = g.map.sites.find(s => s.kind === 'strat' && !s.destroyed && s.type !== 'depot');
      console.log('tough', tough, g.conscript(civ), tough === 2 ? g.evacuate(civ) : '-', tough === 1 && strat ? g.dismantle(strat) : '-'); tough++;
    }
    g.startWave();
  }
  g.update(step); n++;
}
const civHp = g.map.sites.map(s => Math.round(s.hp)).join(',');
const sig = `wave=${g.wave} phase=${g.phase} kills=${g.kills} funds=${Math.round(g.funds)} towers=${g.towers.length} civ=${civHp} time=${g.time.toFixed(3)}`;
const crypto = require('crypto');
console.log(sig);
console.log('choices', g.choiceLog.map(c => `${c.wave}:${c.kind}:${c.id}`).join(' '));
const best = Object.values(g.stats.towers).sort((a, b) => b.kills - a.kills)[0];
console.log('best', best && `${best.name} k${best.kills} d${Math.round(best.dmg)}`, 'civDmgBy', JSON.stringify(g.stats.civDmgBy), 'lastFall', JSON.stringify(g.stats.lastFall));
console.log('hash', crypto.createHash('md5').update(sig + JSON.stringify(g.stats)).digest('hex'));
