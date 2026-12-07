#!/usr/bin/env node
/* A simple bot plays a few seeds and records its runs, then those replays are played back.
     node tools/replay-test.js            record and replay on the current rules (checks replays are exact)
   compare(oldDD, newDD) records on one set of rules and replays on another: used by snapshot-sim.js to tell
   whether a change to the rules files changes how runs play out. */
function botRun(DD, seed, pattern, maxWave, rich) {
  const g = new DD.Game(seed);
  if (rich) { g.replayLog = null; g.funds = 1e6; g.bonusSupply = 100; } // late-game probe only: not replayable
  let ci = 0, k = 0;
  const pick = () => { while (g.phase === 'choice') { const ch = g.pending[0]; const i = pattern[ci++ % pattern.length] % ch.options.length; if (g.choose(i)) g.choose(1 - i); } };
  const roadTo = (target) => {
    const { cols } = g.map, start = g.map.hq, key = (c, r) => r * cols + c, prev = new Map([[key(start.c, start.r), null]]), q = [[start.c, start.r]];
    let found = null;
    while (q.length) {
      const [c, r] = q.shift(); if (c === target.c && r === target.r) { found = [c, r]; break; }
      for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
        if (!g.inside(nc, nr) || prev.has(key(nc, nr))) continue; const t = g.tile(nc, nr);
        if (!DD.CONFIG.roadCost[t.terrain] || t.tower) continue; if ((t.site || t.hq) && !(nc === target.c && nr === target.r)) continue;
        prev.set(key(nc, nr), [c, r]); q.push([nc, nr]);
      }
    }
    if (!found) return; let cur = prev.get(key(found[0], found[1]));
    while (cur && !(cur[0] === start.c && cur[1] === start.r)) { g.buildRoad(cur[0], cur[1]); cur = prev.get(key(cur[0], cur[1])); }
  };
  const placeNear = (site, type) => {
    for (const t of g.map.tiles) {
      if (DD.Hex.dist(t.c, t.r, site.c, site.r) > 2 || g.canBuildTower(type, t.c, t.r) || !DD.Network.isSupplied(g, g.connected, t.c, t.r)) continue;
      g.buildTower(type, t.c, t.r); return;
    }
  };
  const types = ['hailstorm', 'warden', 'bulwark', 'thornwall', 'staticveil', 'skyreach', 'engineer', 'overseer', 'fielddepot'];
  pick();
  for (const s of g.map.sites) if (s.kind === 'civ' || s.type === 'depot') roadTo(s);
  const step = DD.CONFIG.fixedStep;
  let n = 0, acted = -1;
  while (g.phase !== 'over' && g.wave < maxWave && n++ < 60 * 60 * 120) {
    if (g.phase === 'choice') pick();
    if (g.phase === 'build' && acted !== g.wave) {
      acted = g.wave;
      const civs = g.map.sites.filter(s => s.kind === 'civ' && !s.destroyed);
      let guard = 0;
      while (g.funds > 130 && guard++ < 30) {
        const s = civs[k % civs.length]; k++;
        const up = g.towers.find(t => !t.wrecked && !g.upgradeInfo(t, t.path ?? (t.id % 2)).error);
        if (up && k % 2) { g.upgrade(up, up.path ?? (up.id % 2)); continue; }
        placeNear(s, types[k % types.length]);
      }
      g.buyItem(g.wave % 4); // Requisition: tries one item each build phase (fails quietly when it can't afford it)
      const t = g.towers.find(t => !t.wrecked); if (t && g.wave % 3 === 1) g.setPriority(t, 'strongest');
      if (g.wave === 4) { const civ = civs[0]; if (civ) g.conscript(civ); }
      if (g.wave % 2 === 0) g.setAutoPlay(true); else if (g.wave % 5 === 3) g.setAutoPlay(false);
      if (g.buildTimer === null) g.startWave();
      else if (g.wave % 4 === 2) g.startWave(); // launch early sometimes
    }
    g.update(step);
  }
  // let the run end on its own so the replay covers a full run
  return g;
}

const CASES = [[444, [0, 1, 2], 14], [777, [1], 12], [31337, [2, 1], 16], [9001, [0], 10]];
const sig = g => `w${g.wave} k${g.kills} f${Math.round(g.funds)} t${g.time.toFixed(2)} hp${g.map.sites.map(s => Math.round(s.hp)).join('/')}`;

function compare(recDD, playDD) {
  // A well-funded bot reaches the late waves the normal bots never see, so late-game rule changes show up too.
  for (const seed of [444, 31337]) {
    const probe = (DD) => { try { return sig(botRun(DD, seed, [0], 40, true)); } catch (e) { return 'crash: ' + e.message; } };
    const a = probe(recDD), b = probe(playDD);
    if (a !== b) return { same: false, detail: `late-game probe, seed ${seed}: ${a} vs ${b}` };
  }
  for (const [seed, pattern, maxWave] of CASES) {
    const g = botRun(recDD, seed, pattern, maxWave);
    const rep = JSON.parse(JSON.stringify(recDD.Replay.export(g)));
    rep.ticks = g.tick;
    const r = playDD.Replay.run(rep);
    const a = sig(g), b = sig(r.game);
    if (r.error || a !== b) return { same: false, detail: `seed ${seed}: recorded ${a}, replayed ${b}${r.error ? ', ' + r.error : ''}` };
  }
  return { same: true, detail: `${CASES.length} bot runs` };
}
module.exports = { botRun, compare, sig };

if (require.main === module) {
  const { bundle, load } = require('./snapshot-sim.js');
  const DD = load(bundle(), 'current');
  let bad = 0;
  for (const [seed, pattern, maxWave] of CASES) {
    const t0 = Date.now();
    const g = botRun(DD, seed, pattern, maxWave);
    const rep = JSON.parse(JSON.stringify(DD.Replay.export(g)));
    const r = DD.Replay.run(rep);
    if (r.error || sig(g) !== sig(r.game)) bad++;
    console.log(`seed ${seed}: ${g.replayLog.length} actions, ${g.tick} ticks, ${sig(g)} -> ${sig(r.game)} ${r.error || ''} ${sig(g) === sig(r.game) ? 'OK' : 'MISMATCH'} (${Date.now() - t0} ms)`);
  }
  if (bad) { console.log('::error title=Replays::A recorded run did not replay the same way. Something in the rules is not deterministic.'); process.exit(1); }
  console.log('All replays match.');
}
