// game.js
// The game state and rules: building, waves, damage, supports, events, losing.

DD.Game = class {
  constructor(seed) {
    const C = DD.CONFIG;
    this.seed = seed;
    this.pad = 34;
    DD.Hex.setup(C.hexSize, this.pad, this.pad);
    this.map = DD.MapGen.generate(seed);
    // Separate random streams, so one system can't shift another's rolls.
    this.rng = DD.RNG(DD.mix(seed, 1));     // combat: hit rolls, crashes
    this.aiRng = DD.RNG(DD.mix(seed, 2));   // drone decisions
    this.waveRng = DD.RNG(DD.mix(seed, 3)); // reseeded every wave: spawn spots and timing
    const gs = DD.Hex.gridSize(this.map.cols, this.map.rows);
    this.width = Math.ceil(gs.w + 2 * this.pad);
    this.height = Math.ceil(gs.h + 2 * this.pad);
    this.U = DD.Hex.unit;

    for (const t of this.map.tiles) t.pos = DD.Hex.center(t.c, t.r);
    for (const s of this.map.sites) Object.assign(s, DD.Hex.center(s.c, s.r));
    this.hqPos = DD.Hex.center(this.map.hq.c, this.map.hq.r);

    this.funds = C.startFunds;
    this.wave = 0;
    this.phase = 'choice';         // choice | build | wave | over
    this.buildTimer = null;        // null = no clock (first build phase)
    this.autoPlay = true;          // on: next wave starts after a short countdown. off: waits for Launch
    this.towers = []; this.drones = []; this.projectiles = []; this.effects = []; this.clouds = []; this.jets = []; this.smokes = []; this.fires = [];
    this.kites = [];               // Kitehawk interceptor drones in the air
    this.spawnQueue = [];
    this.time = 0;
    this.nextId = 1;
    this.supportCd = { ewburst: 0, engineers: 0, airpatrol: 0 };
    this.ewBurstUntil = -1;
    this.bonusSupply = 0;
    this.phaseId = 0; // goes up each time a wave starts or ends, used for road refunds
    this.crews = [];               // Engineer Post repair crews
    this.uniqueTaken = {};
    this.claimedRoads = new Set();
    this.mods = { bountyMul: 1, bountyWaves: 0, nightNext: false, night: false, weakWaves: 0, towerHpMul: 1, intelWaves: 0, freeWardens: 0, freeDepots: 0 };
    this.watcherEscaped = false;
    this.messages = [];
    this.kills = 0;
    this.planCache = {};
    this.curHpMul = 1;
    this.jammers = [];
    // Run mods: everything commanders, doctrines and threats change.
    this.rm = {
      costMul: {}, supplyAdd: {}, rangeAdd: {}, accAdd: {}, rateMul: {}, dmgMul: {}, // per tower type, or 'all'
      towerHpMul: 1, roadCostMul: 1, incomeAdd: 0, bountyMul: 1, supportCdMul: 1, supportCostMul: 1,
      sellRefund: null, upgradeCostMul: 1, supply: 0,
      jamTowers: 0, split: false, droneHpMul: 1, droneSpeedMul: 1, evasionAdd: 0, budgetMul: 1,
      structDmgMul: 1, extraTermites: 0, heavyTaken: 1, extraCrews: 0,
    };
    this.charges = {};              // one-shot support call-ins bought in Requisition (airstrike)
    this.sector = null;             // sector you're fighting in (DD.SECTORS id); null = the opening sector, waves 1-10
    this.sectors = [];              // every sector you've been through
    this.commander = null; this.doctrines = []; this.threats = []; this.choiceLog = [];
    this.owned = [];                // Requisition doctrines and mutations bought (once per run each)
    this.restock();
    this.stats = { towers: {}, civDmgBy: {}, lastFall: null, evacuated: [], fundsEarned: 0 };
    this.pending = [this.commanderOffer()];
    this.tick = 0; this.replayLog = []; // see replay.js

    DD.Network.apply(this);
    this.computeThreat();
    this.log('Pick a commander, then lay roads from your HQ and place towers next to them.', 'info');
  }

  // ---------- helpers ----------
  inside(c, r) { return c >= 0 && r >= 0 && c < this.map.cols && r < this.map.rows; }
  tile(c, r) { return this.inside(c, r) ? this.map.tiles[r * this.map.cols + c] : null; }
  mapCenter() { return { x: this.width / 2, y: this.height / 2 }; }
  clampToMap(p) {
    return { x: Math.max(this.pad, Math.min(this.width - this.pad, p.x)), y: Math.max(this.pad, Math.min(this.height - this.pad, p.y)) };
  }
  randomEdgePoint(far, rng = this.aiRng, edge = null) {
    const opp = { N: 'S', S: 'N', E: 'W', W: 'E' };
    const e = edge || (far ? opp[this.map.edge] : this.map.edge);
    const x = rng.range(this.pad, this.width - this.pad), y = rng.range(this.pad, this.height - this.pad);
    if (e === 'N') return { x, y: -12 };
    if (e === 'S') return { x, y: this.height + 12 };
    if (e === 'W') return { x: -12, y };
    return { x: this.width + 12, y };
  }
  randomInteriorPoint() {
    return {
      x: this.aiRng.range(this.width * 0.15, this.width * 0.85),
      y: this.aiRng.range(this.height * 0.15, this.height * 0.85),
    };
  }
  log(text, kind = 'info') {
    this.messages.unshift({ text, kind, wave: this.wave });
    if (this.messages.length > 8) this.messages.pop();
  }
  explode(x, y, r) { this.effects.push({ kind: 'boom', x, y, r, life: 0.4, max: 0.4 }); }

  // ---------- economy ----------
  stratActive(s) { return s.kind === 'strat' && !s.destroyed && s.connected && !s.disabled && s.offlineWaves <= 0; }
  activeSite(type) { return this.map.sites.find(s => s.type === type && this.stratActive(s)); }
  radarOnline() { return !!this.activeSite('radar'); }
  supplyCap() {
    let cap = DD.CONFIG.baseSupply + this.bonusSupply + this.rm.supply;
    for (const s of this.map.sites) {
      if (s.type !== 'depot' || !this.stratActive(s)) continue;
      cap += DD.CONFIG.depotSupply;
    }
    // Field Depots the player placed: count while they touch the network and aren't wrecked.
    // Supply Depot upgrades add to each of them too, while the Supply Depot itself is connected and working.
    cap += this.fieldDepotCount() * (DD.CONFIG.fieldDepot.supply + this.fieldDepotBonus());
    return cap;
  }
  fieldDepotCount() { return this.towers.filter(t => t.stats && t.stats.kind === 'depot' && t.supplied && !t.wrecked).length; }
  // Extra supply per Field Depot from Supply Depot upgrades (best working Supply Depot counts)
  fieldDepotBonus() {
    let best = 0;
    for (const s of this.map.sites) {
      if (s.type !== 'depot' || !this.stratActive(s)) continue;
      best = Math.max(best, DD.CONFIG.depotUpgrades.slice(0, s.level || 0).reduce((a, t) => a + (t.perField || 0), 0));
    }
    return best;
  }

  // Supply Depot upgrades: cheaper, but only count while the depot is connected and working.
  depotUpgradeInfo(s) {
    const tier = DD.CONFIG.depotUpgrades[s.level || 0];
    if (!tier) return { error: 'Fully upgraded' };
    if (s.destroyed) return { tier, error: 'Dismantled' };
    if (s.disabled) return { tier, error: 'Depot is disabled' };
    if (this.funds < tier.cost) return { tier, error: 'Not enough funds' };
    return { tier };
  }
  upgradeDepot(s) {
    const info = this.depotUpgradeInfo(s);
    if (info.error) return info.error;
    this.funds -= info.tier.cost;
    s.level = (s.level || 0) + 1;
    this.log(`Supply Depot: ${info.tier.name} (+${info.tier.perField} supply per Field Depot).`, 'good');
    return null;
  }
  supplyUsed() { return this.towers.reduce((a, t) => a + (t.noSupply ? 0 : this.towerSupply(t.type)), 0); }
  roadCost(t) { return Math.max(1, Math.round(DD.CONFIG.roadCost[t.terrain] * this.rm.roadCostMul * this.sec('roadMul'))); }
  // A number from the sector you're in (bounty, budget, roadMul, supportMul), 1 outside any sector
  sec(k) { const s = this.sector && DD.SECTORS.find(x => x.id === this.sector); return s && s[k] !== undefined ? s[k] : 1; }

  // Prices and numbers after commander and doctrine changes
  tm(tbl, type) { return (tbl.all ?? 1) * (tbl[type] ?? 1); }
  ta(tbl, type) { return (tbl.all ?? 0) + (tbl[type] ?? 0); }
  towerCost(type, c, r) { // pass c, r for the cost on that hex (forest costs more)
    let base = DD.TOWERS[type].cost;
    const tile = c !== undefined && this.tile(c, r);
    if (tile && tile.terrain === 'forest') base *= DD.CONFIG.forestBuildMul;
    if (DD.TOWERS[type].kind === 'depot') { // cheap for the first few, then each one 1.5x the last
      const F = DD.CONFIG.fieldDepot, n = this.towers.filter(t => t.type === type).length;
      base += F.costStep * Math.min(n, F.cheap - 1);
      for (let i = F.cheap; i <= n; i++) base *= F.rampMul; // repeated multiply, not Math.pow: same result in every browser
    }
    return Math.max(5, Math.round(base * this.tm(this.rm.costMul, type) / 5) * 5);
  }
  towerSupply(type) { return DD.TOWERS[type].supply ? Math.max(1, DD.TOWERS[type].supply + this.ta(this.rm.supplyAdd, type)) : 0; }
  tierCost(tier) { return Math.round(tier.cost * this.rm.upgradeCostMul / 5) * 5; }
  // Funds spent on a tower (placing or upgrading) during the current build phase come back in full,
  // like roads, so misclicks are free to fix. Everything older refunds at the normal sell rate.
  freshSpend(t) { return this.phase === 'build' && t.freshPhase === this.phaseId ? Math.min(t.freshSpend || 0, t.invested) : 0; }
  sellValue(t) {
    const fresh = this.freshSpend(t);
    return Math.round((t.invested - fresh) * (this.rm.sellRefund ?? DD.CONFIG.sellRefund)) + fresh;
  }
  noteSpend(t, cost) {
    if (this.phase !== 'build' || !cost) return;
    if (t.freshPhase !== this.phaseId) { t.freshPhase = this.phaseId; t.freshSpend = 0; }
    t.freshSpend += cost;
  }
  supportCost(key) { return Math.round(DD.SUPPORTS[key].cost * this.rm.supportCostMul * this.sec('supportMul') / 5) * 5; }
  towerMaxHp(t) { return Math.round(t.def.hp * this.mods.towerHpMul * this.rm.towerHpMul); }
  scaleCivHp(mul, heal) {
    for (const s of this.map.sites) {
      if (s.kind !== 'civ' || s.destroyed) continue;
      s.maxHp = Math.round(s.maxHp * mul);
      s.hp = heal ? s.maxHp : Math.max(1, Math.min(s.maxHp, Math.round(s.hp * mul)));
    }
  }

  // Free builds: a sector can hand out a free Field Depot
  isFree(type) { return (type === 'warden' && this.mods.freeWardens > 0) || (type === 'fielddepot' && this.mods.freeDepots > 0); }

  // ---------- building ----------
  checkTowerSpot(c, r) {
    const t = this.tile(c, r);
    if (!t) return 'Off the map';
    if (!DD.TERRAIN[t.terrain].build) return `Can't build on ${DD.TERRAIN[t.terrain].name.toLowerCase()}`;
    if (t.hq || t.site) return 'Occupied by a site';
    if (t.road) return 'There is a road here';
    if (t.tower) return 'Already a tower here';
    return null;
  }

  canBuildTower(type, c, r) {
    const spot = this.checkTowerSpot(c, r);
    if (spot) return spot;
    if (this.phase === 'over') return 'Run is over';
    const def = DD.TOWERS[type];
    const free = this.isFree(type);
    if (this.phase === 'choice') return 'Make your choice first';
    if (!free && this.funds < this.towerCost(type, c, r)) return 'Not enough funds';
    // Towers that use no supply (Field Depots) can always be built, so you can dig out of a supply shortfall
    if (!free && this.towerSupply(type) > 0 && this.supplyUsed() + this.towerSupply(type) > this.supplyCap()) return 'Not enough supply';
    return null;
  }

  buildTower(type, c, r) {
    const err = this.canBuildTower(type, c, r);
    if (err) return err;
    const def = DD.TOWERS[type];
    const free = this.isFree(type);
    const cost = free ? 0 : this.towerCost(type, c, r);
    if (free) this.mods[type === 'warden' ? 'freeWardens' : 'freeDepots']--; else this.funds -= cost;
    const pos = DD.Hex.center(c, r);
    const t = {
      id: this.nextId++, type, def, c, r, x: pos.x, y: pos.y, hp: 1, maxHp: 1,
      path: null, level: 0, invested: cost, noSupply: free && type === 'warden',
      cd: 0, secCd: 0, spoofCd: 0, hijackCd: 0, beamTarget: null, beamTime: 0, dead: false, jammedUntil: -1,
    };
    t.hp = t.maxHp = this.towerMaxHp(t);
    this.noteSpend(t, cost);
    this.stats.towers[t.id] = { id: t.id, type, name: def.name, kills: 0, dmg: 0, wave: this.wave + (this.phase === 'wave' ? 0 : 1), path: null, level: 0, fate: 'standing' };
    this.towers.push(t);
    this.tile(c, r).tower = t;
    this.afterChange();
    return null;
  }

  canBuildRoad(c, r) {
    const t = this.tile(c, r);
    if (!t) return 'Off the map';
    if (!DD.CONFIG.roadCost[t.terrain]) return `Can't build roads on ${DD.TERRAIN[t.terrain].name.toLowerCase()}`;
    if (t.hq || t.site || t.tower || t.road) return 'Occupied';
    if (this.phase === 'choice') return 'Make your choice first';
    if (this.funds < this.roadCost(t)) return 'Not enough funds';
    return null;
  }

  buildRoad(c, r) {
    const err = this.canBuildRoad(c, r);
    if (err) return err;
    const t = this.tile(c, r);
    this.funds -= this.roadCost(t);
    t.road = true; t.crater = false;
    t.roadPaid = this.roadCost(t);
    t.roadPhase = this.phaseId;
    this.afterChange();
    return null;
  }

  // Full refund for a road built during the current build phase or wave (fixing misclicks),
  // otherwise a partial refund.
  roadRefund(t) {
    if (!t || !t.road || !t.roadPaid) return 0;
    return t.roadPhase === this.phaseId ? t.roadPaid : Math.floor(t.roadPaid * DD.CONFIG.roadRefundOld);
  }

  removeRoad(c, r) {
    const t = this.tile(c, r);
    if (!t || !t.road) return 'No road here';
    this.funds += this.roadRefund(t);
    t.road = false;
    t.roadPaid = 0;
    this.afterChange();
    return null;
  }

  cutRoad(tile, by = 'Termite') {
    tile.road = false; tile.crater = true;
    this.claimedRoads.delete(tile.r * this.map.cols + tile.c);
    this.explode(tile.pos.x, tile.pos.y, 18);
    this.log(`A ${by} cut one of your roads!`, 'bad');
    this.afterChange();
  }

  sellTower(t) {
    if (t.wrecked) return this.clearWreck(t);
    this.funds += this.sellValue(t);
    this.destroyTower(t, true);
  }

  // Selling removes a tower. Drones destroying it leaves a wreck that Engineer crews can rebuild.
  destroyTower(t, sold) {
    if (t.dead || (t.wrecked && !sold)) return;
    const rec = this.stats.towers[t.id];
    if (!sold) {
      t.wrecked = true; t.hp = 0; t.rebuild = 0; t.beamTarget = null;
      if (rec) rec.fate = `wrecked in wave ${this.wave}`;
      this.explode(t.x, t.y, 24);
      this.log(`${t.def.name} was destroyed. Its wreck can be rebuilt by Engineer crews.`, 'bad');
      if (t.type === 'fielddepot') this.depotBlast(t);
      this.afterChange();
      return;
    }
    t.dead = true;
    this.towers = this.towers.filter(o => o !== t);
    this.tile(t.c, t.r).tower = null;
    if (t.level === 4) delete this.uniqueTaken[t.type + ':' + t.path];
    if (rec && rec.fate === 'standing') rec.fate = 'sold';
    this.crews = this.crews.filter(c => c.post !== t);
    this.afterChange();
  }

  // A Field Depot destroyed by drones goes up with everything stored in it: every tower and site on a
  // bordering hex takes damage, and bordering roads are cut. A neighbouring depot can chain-detonate.
  depotBlast(t) {
    const dmg = DD.CONFIG.fieldDepot.blast;
    this.explode(t.x, t.y, 50);
    this.log('The Field Depot\'s stores detonated, damaging everything next to it!', 'bad');
    for (const [nc, nr] of DD.Hex.neighbors(t.c, t.r)) {
      if (!this.inside(nc, nr)) continue;
      const tile = this.tile(nc, nr);
      if (tile.road && !tile.site && !tile.hq) { tile.road = false; tile.crater = true; }
      if (tile.tower) this.hitStructure({ type: 'tower', tower: tile.tower }, dmg, null);
      if (tile.site) this.hitStructure({ type: 'site', site: tile.site }, dmg, null);
    }
  }

  clearWreck(t) {
    if (!t.wrecked) return 'Not a wreck';
    const scrap = Math.round(t.invested * DD.CONFIG.wreckScrap);
    this.funds += scrap;
    this.log(`Wreck cleared for ${scrap} scrap.`, 'info');
    this.destroyTower(t, true);
    return null;
  }

  // Engineer crews call this as they finish rebuilding a wreck.
  unwreck(t) {
    t.wrecked = false; t.hp = 1; t.rebuild = 0;
    const rec = this.stats.towers[t.id];
    if (rec) rec.fate = 'rebuilt';
    this.effects.push({ kind: 'ring', x: t.x, y: t.y, r: 18, life: 0.8, max: 0.8, color: '#ffd27a' });
    this.afterChange();
  }

  setRepairPriority(t, mode) {
    if (!t || t.stats.kind !== 'repair' || !DD.REPAIR.priorities[mode]) return 'Unknown repair priority';
    t.repairPriority = mode;
    return null;
  }

  upgradeInfo(t, path) {
    const def = t.def;
    if (t.wrecked) return { error: 'Wrecked' };
    if (!def.paths[path]) return { error: 'No upgrades' };
    if (t.path !== null && t.path !== path) return { error: 'Locked: other path chosen' };
    const tier = def.paths[path].tiers[t.level];
    if (!tier) return { error: 'Maxed' };
    if (t.level === 3) {
      const owner = this.uniqueTaken[t.type + ':' + path];
      if (owner !== undefined && owner !== t.id) return { tier, error: 'Unique: another tower has it' };
    }
    if (this.funds < this.tierCost(tier)) return { tier, cost: this.tierCost(tier), error: 'Not enough funds' };
    return { tier, cost: this.tierCost(tier) };
  }

  upgrade(t, path) {
    const info = this.upgradeInfo(t, path);
    if (info.error) return info.error;
    if (this.phase === 'choice') return 'Make your choice first';
    this.funds -= info.cost;
    t.path = path;
    t.level++;
    t.invested += info.cost;
    this.noteSpend(t, info.cost);
    const rec = this.stats.towers[t.id];
    if (rec) { rec.path = path; rec.level = t.level; }
    if (t.level === 4) {
      this.uniqueTaken[t.type + ':' + path] = t.id;
      this.log(`${info.tier.name} is online. Only one per map.`, 'good');
    }
    this.afterChange();
    return null;
  }

  setPriority(t, mode) {
    if (!t || !DD.PRIORITIES[mode]) return 'Unknown targeting mode';
    t.priority = mode;
    t.beamTarget = null; // lasers pick a new target right away
    return null;
  }

  afterChange() {
    DD.Network.apply(this);
    this.refreshAllTowers();
    this.computeThreat();
  }

  // Recompute every tower's effective numbers (terrain, radar, auras, night).
  refreshAllTowers() {
    const C = DD.CONFIG, U = this.U;
    const radars = this.map.sites.filter(s => s.type === 'radar' && this.stratActive(s));
    const batteryHq = this.towers.some(t => t.type === 'bulwark' && t.path === 1 && t.level === 4);
    const powerOut = this.map.sites.some(s => s.type === 'power' && s.destroyed);
    const pct = (v) => Math.round(v * 100) + '%';
    for (const t of this.towers) {
      const s = t.stats = DD.Towers.computeStats(t);
      const rm = this.rm, buffs = t.buffs = []; // what's changing this tower's numbers, for the hover card: [text, good?]
      s.rate *= this.tm(rm.rateMul, t.type);
      let range = s.range + this.ta(rm.rangeAdd, t.type), acc = s.acc + this.ta(rm.accAdd, t.type), dmgBonus = this.tm(rm.dmgMul, t.type);
      const rr = this.ta(rm.rangeAdd, t.type), ra = this.ta(rm.accAdd, t.type), rd = this.tm(rm.dmgMul, t.type), rt = this.tm(rm.rateMul, t.type);
      const runBits = [rr && `${rr > 0 ? '+' : ''}${rr} range`, ra && `${ra > 0 ? '+' : ''}${pct(ra)} accuracy`, rd !== 1 && `x${Math.round(rd * 100) / 100} damage`, rt !== 1 && `x${Math.round(rt * 100) / 100} fire rate`].filter(Boolean);
      if (runBits.length) buffs.push(['Run picks: ' + runBits.join(', '), rr >= 0 && ra >= 0 && rd >= 1 && rt >= 1]);
      if (this.tile(t.c, t.r).terrain === 'hills' && s.kind !== 'hangar') { range += C.hillsRangeBonus; buffs.push([`Hills: +${C.hillsRangeBonus} range`, true]); }
      if (radars.some(rs => DD.Hex.dist(rs.c, rs.r, t.c, t.r) <= C.radarRadius)) { range += C.radarRangeBonus; acc += C.radarAccBonus; buffs.push([`Radar Station: +${C.radarRangeBonus} range, +${pct(C.radarAccBonus)} accuracy`, true]); }
      if (t.type === 'bulwark' && batteryHq) { range += 1; dmgBonus *= 1.3; buffs.push(['Gun Battery HQ: +1 range, +30% damage', true]); }
      if (powerOut) { acc -= C.powerLossAcc; buffs.push([`Power Plant lost: -${pct(C.powerLossAcc)} accuracy`, false]); }
      t.range = range * U; t.minR = s.minRange * U; t.acc = acc; t.dmgBonus = dmgBonus;
      const ratio = t.hp / t.maxHp;
      t.maxHp = this.towerMaxHp(t);
      t.hp = Math.max(1, Math.round(t.maxHp * ratio));
    }
    // Bulwark fire-control link: each linked Bulwark buffs the Bulwarks touching it. A Bulwark counts at most linkMax links.
    const links = this.towers.filter(o => o.type === 'bulwark' && o.stats.bulwarkLink && o.supplied && !o.wrecked);
    this.bulwarkLinks = [];
    if (links.length) for (const t of this.towers) {
      if (t.type !== 'bulwark' || t.wrecked) continue;
      const near = links.filter(o => o !== t && DD.Hex.dist(o.c, o.r, t.c, t.r) === 1);
      if (!near.length) continue;
      const n = Math.min(C.bulwarkLinkMax, near.length), bonus = n * near[0].stats.bulwarkLink;
      t.dmgBonus *= 1 + bonus;
      t.buffs.push([`Fire-control link (${n}): +${pct(bonus)} damage`, true]);
      for (const o of near) this.bulwarkLinks.push([o, t]);
    }
    // second pass: accuracy aura from Static Veil (Signal triangulation)
    for (const j of this.towers) {
      if (!j.stats.accAura || !j.supplied) continue;
      for (const t of this.towers) if (t !== j && DD.M.hypot(t.x - j.x, t.y - j.y) <= j.range) { t.acc += j.stats.accAura; t.buffs.push([`Static Veil triangulation: +${pct(j.stats.accAura)} accuracy`, true]); }
    }
    // third pass: Overseer FCR auras. Several don't stack: each tower takes the best of each bonus.
    const sups = this.towers.filter(o => o.stats.kind === 'support' && o.supplied && !o.wrecked);
    for (const t of this.towers) {
      t.crit = null;
      if (!DD.Towers.isCombat(t) || t.wrecked) continue;
      const best = { acc: 0, rate: 1, range: 0, dmg: 1, crit: null };
      for (const o of sups) {
        if (DD.M.hypot(t.x - o.x, t.y - o.y) > o.range) continue;
        const a = o.stats.aura || {};
        best.acc = Math.max(best.acc, a.acc || 0); best.rate = Math.max(best.rate, a.rate || 1);
        best.range = Math.max(best.range, a.range || 0); best.dmg = Math.max(best.dmg, a.dmg || 1);
        if (a.crit && (!best.crit || a.crit.chance * a.crit.mult > best.crit.chance * best.crit.mult)) best.crit = a.crit;
      }
      t.acc += best.acc; t.stats.rate *= best.rate; t.range += best.range * U; t.dmgBonus *= best.dmg; t.crit = best.crit;
      t.aura = best;
      const fcr = [best.acc && `+${pct(best.acc)} accuracy`, best.rate > 1 && `+${pct(best.rate - 1)} fire rate`, best.range && `+${best.range} range`, best.dmg > 1 && `+${pct(best.dmg - 1)} damage`,
        best.crit && `${pct(best.crit.chance)} crits for x${best.crit.mult}${best.crit.slow ? ', slow' : ''}${best.crit.mark ? ', mark' : ''}${best.crit.stun ? ', stun' : ''}`].filter(Boolean);
      if (fcr.length) t.buffs.push(['Overseer FCR: ' + fcr.join(', '), true]);
    }
    // Night waves: every tower loses a share of its final accuracy (after all bonuses)
    for (const t of this.towers) if (t.stats.kind === 'hangar') t.range = 0; // kites fly anywhere: no range circle
    if (this.mods.night) for (const t of this.towers) { t.acc *= 1 - C.nightAccLoss; t.buffs.push([`Night: -${pct(C.nightAccLoss)} accuracy`, false]); }
    // Engineer workshops repairing nearby towers
    for (const w of this.towers) {
      const R = w.stats.repair && w.stats.repair.regen;
      if (!R || !w.supplied || w.wrecked) continue;
      for (const t of this.towers) if (t !== w && DD.Hex.dist(t.c, t.r, w.c, w.r) <= R.range) t.buffs.push([`Engineer workshop: repairs ${R.hps} HP/s during waves`, true]);
    }
    this.jammers = this.towers.filter(t => t.stats.kind === 'jammer' && !t.wrecked);
  }

  // Range (in hexes) a new tower of this type would get on this tile, with what's adding to it. Used by the placement preview.
  previewRange(type, c, r) {
    const C = DD.CONFIG, def = DD.TOWERS[type], notes = [];
    if (def.kind === 'hangar') return { range: 0, base: 0, notes };
    let range = def.range + this.ta(this.rm.rangeAdd, type);
    if (this.tile(c, r).terrain === 'hills') { range += C.hillsRangeBonus; notes.push('hills'); }
    if (this.map.sites.some(s => s.type === 'radar' && this.stratActive(s) && DD.Hex.dist(s.c, s.r, c, r) <= C.radarRadius)) { range += C.radarRangeBonus; notes.push('radar'); }
    if (type === 'bulwark' && this.towers.some(t => t.type === 'bulwark' && t.path === 1 && t.level === 4)) { range += 1; notes.push('battery HQ'); }
    if (['gun', 'flak', 'missile', 'rail'].includes(def.kind)) {
      const p = DD.Hex.center(c, r);
      let fcr = 0;
      for (const o of this.towers) if (o.stats && o.stats.kind === 'support' && o.supplied && !o.wrecked && DD.M.hypot(p.x - o.x, p.y - o.y) <= o.range) fcr = Math.max(fcr, (o.stats.aura && o.stats.aura.range) || 0);
      if (fcr) { range += fcr; notes.push('FCR'); }
    }
    return { range, base: def.range, notes };
  }

  // Threat map: how dangerous each hex is, used by Mules to sneak around defenses.
  computeThreat() {
    const tiles = this.map.tiles;
    this.threat = new Float32Array(tiles.length);
    for (const t of this.towers) {
      if (!['gun', 'flak', 'missile', 'rail'].includes(t.stats.kind) || t.wrecked) continue;
      for (let k = 0; k < tiles.length; k++) {
        const p = tiles[k].pos;
        if (DD.M.hypot(p.x - t.x, p.y - t.y) <= t.range) this.threat[k] += 3;
      }
    }
  }

  threatPath(from, to) {
    const { cols, rows } = this.map;
    const clampHex = (p) => {
      const h = DD.Hex.fromPixel(p.x, p.y);
      return { c: Math.max(0, Math.min(cols - 1, h.c)), r: Math.max(0, Math.min(rows - 1, h.r)) };
    };
    const s = clampHex(from), e = clampHex(to);
    const key = (c, r) => r * cols + c;
    const startK = key(s.c, s.r), endK = key(e.c, e.r);
    const gScore = new Float32Array(cols * rows).fill(Infinity);
    const came = new Int32Array(cols * rows).fill(-1);
    const open = [[0, s.c, s.r]];
    gScore[startK] = 0;
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
      const [, c, r] = open.splice(bi, 1)[0];
      const k = key(c, r);
      if (k === endK) break;
      for (const [nc, nr] of DD.Hex.neighbors(c, r)) {
        if (!this.inside(nc, nr)) continue;
        const nk = key(nc, nr);
        const g2 = gScore[k] + 1 + this.threat[nk];
        if (g2 < gScore[nk]) {
          gScore[nk] = g2; came[nk] = k;
          open.push([g2 + DD.Hex.dist(nc, nr, e.c, e.r), nc, nr]);
        }
      }
    }
    const path = [];
    let k = came[endK];
    while (k >= 0 && k !== startK) { path.unshift(this.map.tiles[k].pos); k = came[k]; }
    return path;
  }

  // ---------- waves ----------
  planFor(w) {
    if (this.planCache[w]) return this.planCache[w];
    const rng = DD.RNG(this.seed * 977 + w * 131);
    let budget = DD.waveBudget(w) * (DD.CONFIG.earlyBudgetMul[w - 1] ?? 1) * this.rm.budgetMul * this.sec('budget');
    const sector = this.sector && DD.SECTORS.find(x => x.id === this.sector);
    const theme = w <= 2 ? 'Mixed' : sector ? rng.weighted(sector.themes) : rng.pick(Object.keys(DD.THEMES));
    const weights = {};
    for (const k in DD.THEMES[theme]) if (DD.DRONES[k].unlock <= w) weights[k] = DD.THEMES[theme][k];
    const groups = [], counts = {};
    const bosses = w % DD.CONFIG.bossEvery === 0 ? w / DD.CONFIG.bossEvery : 0;
    if (bosses) budget *= 0.7;
    let guard = 0;
    while (budget >= 3 && guard++ < 400 && Object.keys(weights).length) {
      const type = rng.weighted(weights);
      const def = DD.DRONES[type];
      const have = counts[type] || 0;
      const cap = def.max ? def.max + (def.maxGrow ? Math.floor(Math.max(0, w - def.unlock) / def.maxGrow) : 0) : 0; // ability drones come in bigger numbers later
      if ((cap && have >= cap) || def.cost > budget) { delete weights[type]; continue; }
      const L = Math.max(0, w - DD.CONFIG.lateFrom);
      let n = type === 'hornet' ? (w < 4 ? rng.int(2, DD.CONFIG.earlySwarmMax) : rng.int(4, 8) + Math.floor(L * DD.CONFIG.lateSwarmGrowth))
        : type === 'mimic' ? rng.int(2, 3) : rng.int(1, w >= 10 ? 3 : 2) + Math.floor(L * DD.CONFIG.lateGroupGrowth);
      n = Math.min(n, Math.floor(budget / def.cost));
      if (cap) n = Math.min(n, cap - have);
      if (n <= 0) { delete weights[type]; continue; }
      groups.push({ type, n });
      counts[type] = have + n;
      budget -= n * def.cost;
    }
    if (this.rm.extraTermites && w > 5) {
      groups.push({ type: 'termite', n: this.rm.extraTermites });
      counts.termite = (counts.termite || 0) + this.rm.extraTermites;
    }
    rng.shuffle(groups);
    // Late game: some Hornet swarms fly in with a heavy escort (Mules or Lances) hidden in the middle
    if (w >= DD.CONFIG.escortFrom) {
      for (const sw of groups.filter(g => g.type === 'hornet')) {
        if (!rng.chance(DD.CONFIG.escortChance)) continue;
        const i = groups.findIndex(g => (g.type === 'mule' || g.type === 'lance') && !g.escort);
        if (i < 0) break;
        sw.escort = groups.splice(i, 1)[0];
      }
    }
    // Cicadas don't fly alone: each group rides inside the biggest group still without one, so its jamming bubble covers it on the way in
    for (const cg of groups.filter(g => g.type === 'cicada')) {
      const host = groups.filter(g => g.type !== 'cicada' && !g.jammer).sort((a, b) => b.n - a.n)[0];
      if (!host) break;
      host.jammer = groups.splice(groups.indexOf(cg), 1)[0];
    }
    // Boss waves: the first one brings a Shepherd (mini-boss), later ones bring Hivemothers (two at wave 20, three at 30...)
    const bossType = bosses === 1 ? 'shepherd' : 'hivemother', bossN = bosses;
    for (let i = 0; i < (bosses ? bossN : 0); i++) {
      groups.splice(Math.floor(groups.length / 2), 0, { type: bossType, n: 1 });
      counts[bossType] = (counts[bossType] || 0) + 1;
    }
    return (this.planCache[w] = { theme, groups, counts });
  }

  // Countdown between waves: a few seconds with Auto-launch on, none (wait for Launch) with it off.
  nextTimer() { return this.autoPlay ? DD.CONFIG.autoLaunchDelay : null; }
  setAutoPlay(on) {
    this.autoPlay = on;
    if (this.phase === 'build' && this.wave > 0) this.buildTimer = this.nextTimer();
  }

  startWave() {
    if (this.phase !== 'build') return;
    const C = DD.CONFIG;
    this.wave++;
    this.phaseId++;
    const w = this.wave;
    const plan = this.planFor(w);
    this.waveRng = DD.RNG(DD.mix(this.seed, 3, w));
    this.groupCount = 0;
    if (w === DD.CONFIG.secondEdgeWave) this.log(`A second front opens: drones now also attack from the ${{ N: 'north', S: 'south', E: 'east', W: 'west' }[this.secondEdge()]}.`, 'bad');
    let groups = plan.groups.map(g => ({ ...g }));
    if (this.watcherEscaped) {
      this.watcherEscaped = false;
      groups.forEach(g => { if (!DD.DRONES[g.type].boss) g.n = Math.ceil(g.n * 1.1); });
    }
    this.curHpMul = (w >= C.hpScaleFromWave ? 1 + C.hpScalePerWave * (w - C.hpScaleFromWave + 1) + Math.max(0, w - C.hpScaleLateWave) * C.hpScaleLatePerWave : 1) * (this.mods.weakWaves > 0 ? 0.9 : 1) * this.rm.droneHpMul;
    this.mods.night = this.mods.nightNext || this.nightFor(w);
    this.mods.nightNext = false;
    let at = this.time + 1;
    this.spawnQueue = groups.map(g => {
      const item = { at, ...g };
      const L = Math.max(0, w - C.lateFrom);
      at += this.waveRng.range(1.2, 2.6) * Math.max(C.lateGapMin, 1 - L * C.lateGapShrink) + (DD.DRONES[g.type].boss ? 3 : 0);
      return item;
    });
    // Threat: Signal Jammers knock out towers for the opening of the wave
    if (this.rm.jamTowers) {
      const pool = this.towers.filter(t => t.supplied);
      for (let i = 0; i < this.rm.jamTowers && pool.length; i++) {
        const t = pool.splice(Math.floor(this.waveRng.random() * pool.length), 1)[0];
        t.jammedUntil = this.time + C.jamTime;
        this.effects.push({ kind: 'ring', x: t.x, y: t.y, r: 20, life: 1, max: 1, color: '#c69bff' });
        this.log(`${t.def.name} is jammed for ${C.jamTime}s.`, 'bad');
      }
    }
    for (const t of this.towers) { t.sortiesUsed = 0; t.launchCd = 0; } // Kitehawk hangars rearm
    this.kites = [];
    this.phase = 'wave';
    this.buildTimer = null;
    this.refreshAllTowers();
    this.log(`Wave ${w}: ${plan.theme} attack incoming${this.mods.night ? ' (night)' : ''}.`, 'warn');
  }

  // Sectors make some waves night waves. Fixed by the seed, the wave and the sector, so intel can show it ahead.
  nightFor(w) {
    const s = this.sector && DD.SECTORS.find(x => x.id === this.sector);
    if (!s || w % DD.CONFIG.bossEvery === 0) return false;
    return DD.RNG(DD.mix(this.seed, 13, w)).chance(s.night);
  }

  // The second attack edge: one of the two sides next to the main edge, fixed by the seed.
  secondEdge() {
    const side = { N: ['E', 'W'], S: ['E', 'W'], E: ['N', 'S'], W: ['N', 'S'] }[this.map.edge];
    return side[DD.mix(this.seed, 9) % 2];
  }
  secondEdgeActive(w = this.wave) { return w >= DD.CONFIG.secondEdgeWave; }

  spawnGroup(g) {
    const useSecond = this.secondEdgeActive() && (this.groupCount = (this.groupCount || 0) + 1) % 2 === 0;
    const p = this.randomEdgePoint(false, this.waveRng, useSecond ? this.secondEdge() : null);
    const e = useSecond ? this.secondEdge() : this.map.edge;
    const alongX = e === 'N' || e === 'S';
    // Big groups come in as a block: rows of up to 8 along the edge, later rows further out
    const out = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] }[e];
    const place = (type, i, n) => {
      const perRow = Math.min(n, 8), row = Math.floor(i / 8), inRow = Math.min(perRow, n - row * 8);
      const off = ((i % 8) - (inRow - 1) / 2) * 0.7 * this.U;
      const jitter = this.waveRng.range(-0.3, 0.3) * this.U + row * 0.6 * this.U;
      this.spawnDrone(type, p.x + (alongX ? off : jitter * out[0]), p.y + (alongX ? jitter * out[1] : off));
    };
    for (let i = 0; i < g.n; i++) place(g.type, i, g.n);
    if (g.escort) for (let i = 0; i < g.escort.n; i++) place(g.escort.type, i + 8, g.escort.n + 8); // escorts sit in the second row, inside the swarm
    if (g.jammer) for (let i = 0; i < g.jammer.n; i++) place(g.jammer.type, i + 16, g.jammer.n + 16); // Cicadas fly at the back
  }

  spawnDrone(type, x, y) {
    const C = DD.CONFIG, special = DD.DRONES[type].special && this.wave > C.specialHpFrom ? 1 + C.specialHpPerWave * (this.wave - C.specialHpFrom) : 1;
    const d = DD.Drones.create(this, type, x, y, this.curHpMul * special);
    this.drones.push(d);
    return d;
  }

  endWave() {
    const C = DD.CONFIG;
    let income = C.waveIncomeBase + C.waveIncomePerWave * this.wave + this.rm.incomeAdd;
    for (const s of this.map.sites) {
      if (s.type === 'depot' && this.stratActive(s)) income += C.depotFunds;
      if (s.kind === 'civ' && !s.destroyed && DD.SITES[s.type].fundsPerWave) income += DD.SITES[s.type].fundsPerWave;
    }
    income = Math.max(0, income);
    this.funds += income;
    for (const t of this.towers) {
      if (!t.wrecked) t.hp = Math.min(t.maxHp, t.hp + t.maxHp * C.postWaveRepair);
      t.jammedUntil = -1;
    }
    for (const s of this.map.sites) if (s.offlineWaves > 0) s.offlineWaves--;
    if (this.mods.bountyWaves > 0 && --this.mods.bountyWaves === 0) this.mods.bountyMul = 1;
    if (this.mods.weakWaves > 0) this.mods.weakWaves--;
    if (this.mods.intelWaves > 0) this.mods.intelWaves--;
    this.mods.night = false;
    this.kites = []; // kites still in the air land at once
    this.claimedRoads.clear();
    this.log(`Wave ${this.wave} cleared. +${income} funds.`, 'good');
    this.phaseId++;
    this.afterChange();
    this.buildTimer = this.nextTimer();
    if (this.wave % C.shopEvery === 0) { this.restock(); this.log('Requisition restocked.', 'info'); }
    if (this.wave % C.bossEvery === 0) {
      // Boss down: collect the sector's reward, then pick where to fight next. Offers depend only on the seed,
      // the wave number and earlier picks, never on how the fighting went.
      const done = this.sector && DD.SECTORS.find(x => x.id === this.sector);
      if (done) { done.rewardFx(this); this.log(`${done.name} secured: ${done.reward}.`, 'good'); this.afterChange(); }
      this.pending = [this.sectorOffer()];
      this.phase = 'choice';
    } else {
      this.phase = 'build';
    }
  }

  // ---------- roguelike choices ----------
  offerFrom(pool, n, salt) {
    const rng = DD.RNG(DD.mix(this.seed, salt, this.wave));
    return rng.shuffle(pool.slice()).slice(0, n);
  }
  commanderOffer() {
    const picks = this.offerFrom(DD.COMMANDERS, 3, 6);
    return { kind: 'commander', title: 'Choose your commander', text: 'Each commander brings a perk and a drawback for the whole run.',
      options: picks.map(c => ({ id: c.id, label: `${c.name}, ${c.title}`, perk: c.perk, drawback: c.drawback })) };
  }
  // The threat a sector brings: its own, or Armored Airframes if you already face that one and it can't stack
  sectorThreat(sc) {
    const t = DD.THREATS.find(x => x.id === sc.threat);
    return t.stack || !this.threats.includes(t.id) ? t : DD.THREATS.find(x => x.id === 'armor');
  }
  sectorOffer() {
    const pool = DD.SECTORS.filter(x => x.id !== this.sector);
    const picks = this.offerFrom(pool, 3, 12);
    return { kind: 'sector', title: 'Choose your next sector', text: `The boss is down. Command is moving you. Pick where you fight waves ${this.wave + 1} to ${this.wave + DD.CONFIG.bossEvery}. Its enemy upgrade stays for the rest of the run.`,
      options: picks.map(sc => {
        const t = this.sectorThreat(sc);
        const mix = Object.entries(sc.themes).sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 2).join(' and ');
        return { id: sc.id, label: sc.name, tag: sc.tag, mix, night: Math.round(sc.night * 100), perk: sc.perk, reward: sc.reward, threat: t.name, threatDesc: t.desc };
      }) };
  }

  // ---------- Requisition shop ----------
  // New stock every CONFIG.shopEvery waves: a doctrine, a tower mutation, a service and one wildcard.
  // Depends only on the seed, the restock number and what you already own.
  restock() {
    const C = DD.CONFIG, n = Math.floor(this.wave / C.shopEvery);
    const rng = DD.RNG(DD.mix(this.seed, 11, n));
    const avail = DD.SHOP.filter(it => it.kind === 'service' || !this.owned.includes(it.id));
    const items = [];
    for (const kind of ['doctrine', 'mutation', 'service', null]) {
      const pool = avail.filter(it => (!kind || it.kind === kind) && !items.includes(it.id));
      if (pool.length && items.length < C.shopSlots) items.push(rng.pick(pool).id);
    }
    this.shop = { n, items: items.map(id => ({ id, sold: false })) };
  }
  shopItem(i) { const s = this.shop.items[i]; return s && DD.SHOP.find(x => x.id === s.id); }
  buyError(i) {
    const s = this.shop.items[i], it = this.shopItem(i);
    if (!it) return 'Nothing there';
    if (this.phase !== 'build') return 'Only between waves';
    if (s.sold) return 'Sold out';
    if (this.funds < it.price) return 'Not enough funds';
    return null;
  }
  buyItem(i) {
    const err = this.buyError(i);
    if (err) return err;
    const it = this.shopItem(i);
    this.funds -= it.price;
    this.shop.items[i].sold = true;
    if (it.kind !== 'service') this.owned.push(it.id);
    it.fx(this);
    this.choiceLog.push({ wave: this.wave, kind: 'shop', id: it.id, label: it.name });
    this.log(`Requisition: ${it.name} (${it.desc}).`, 'good');
    this.afterChange();
    return null;
  }

  choose(i) {
    const ch = this.pending[0];
    if (this.phase !== 'choice' || !ch) return 'Nothing to choose';
    const opt = ch.options[i];
    if (!opt) return 'Pick an option';
    if (ch.kind === 'commander') {
      const c = DD.COMMANDERS.find(x => x.id === opt.id);
      this.commander = c.id; c.fx(this);
      this.log(`${c.name} takes command.`, 'good');
    } else if (ch.kind === 'sector') {
      const sc = DD.SECTORS.find(x => x.id === opt.id);
      const t = this.sectorThreat(sc);
      this.sector = sc.id; this.sectors.push(sc.id);
      this.threats.push(t.id); t.fx(this);
      if (sc.enter) sc.enter(this);
      this.planCache = {};
      this.log(`Moving to ${sc.name} (${sc.tag}). Enemy upgrade: ${t.name}.`, 'warn');
    }
    this.choiceLog.push({ wave: this.wave, kind: ch.kind, id: opt.id, label: opt.label });
    this.pending.shift();
    if (!this.pending.length) {
      this.phase = 'build';
      this.buildTimer = this.wave > 0 ? this.nextTimer() : null; // the first build phase never has a clock
    }
    this.afterChange();
    return null;
  }

  // ---------- tough calls (standing actions between waves) ----------
  evacuateValue(s) {
    const E = DD.CONFIG.evacuate, f = Math.max(0, s.hp / s.maxHp);
    return { funds: Math.round(E.funds * f / 5) * 5, supply: Math.round(E.supply * f) };
  }
  toughCallError(s) {
    if (this.phase !== 'build') return 'Only between waves';
    if (!s || s.destroyed) return 'Already gone';
    return null;
  }
  evacuate(s) {
    const err = this.toughCallError(s);
    if (err) return err;
    if (s.kind !== 'civ') return 'Only civilian sites';
    if (this.map.sites.filter(o => o.kind === 'civ' && !o.destroyed).length <= 1) return "Can't evacuate your last civilian site";
    const v = this.evacuateValue(s);
    s.destroyed = true; s.evacuated = true; s.hp = 0;
    if (s.type === 'power') this.log('The spotlights go dark: every tower -5% accuracy.', 'bad');
    this.funds += v.funds;
    this.bonusSupply += v.supply;
    this.stats.evacuated.push(DD.SITES[s.type].name);
    this.log(`${DD.SITES[s.type].name} evacuated: +${v.funds} funds, +${v.supply} supply.`, 'warn');
    this.afterChange();
    return null;
  }
  conscriptCost(s) { return Math.round(s.maxHp * DD.CONFIG.conscript.hpCost); }
  conscript(s) {
    const err = this.toughCallError(s);
    if (err) return err;
    if (s.kind !== 'civ') return 'Only civilian sites';
    if (s.conscriptWave === this.wave) return 'Already done this wave';
    const cost = this.conscriptCost(s);
    if (s.hp <= cost) return 'Too damaged';
    s.maxHp -= cost; s.hp -= cost; s.conscriptWave = this.wave;
    this.funds += DD.CONFIG.conscript.funds;
    this.log(`${DD.SITES[s.type].name}: workers conscripted, +${DD.CONFIG.conscript.funds} funds.`, 'warn');
    return null;
  }
  dismantleValue(s) {
    const D = DD.CONFIG.dismantle;
    let v = D.funds;
    for (let i = 0; i < (s.level || 0); i++) v += DD.CONFIG.depotUpgrades[i].cost * D.depotRefund;
    return Math.round(v);
  }
  dismantleLoss(s) {
    if (s.type !== 'depot' || !this.stratActive(s)) return 0;
    const before = this.supplyCap();
    s.disabled = true; const after = this.supplyCap(); s.disabled = false; // includes the Field Depot bonus it provides
    return before - after;
  }
  dismantle(s) {
    const err = this.toughCallError(s);
    if (err) return err;
    if (s.kind !== 'strat') return 'Only strategic sites';
    if (this.supplyUsed() > this.supplyCap() - this.dismantleLoss(s)) return 'Your towers need its supply';
    const v = this.dismantleValue(s);
    s.destroyed = true; s.disabled = true; s.hp = 0;
    this.funds += v;
    this.log(`${DD.SITES[s.type].name} dismantled for ${v} funds.`, 'warn');
    this.afterChange();
    return null;
  }

  // ---------- damage ----------
  droneSlow(d) {
    let slow = 0;
    if (d.hitSlowUntil > this.time) slow = Math.max(slow, d.hitSlow);
    if (this.time < this.ewBurstUntil) slow = Math.max(slow, 0.4);
    for (const j of this.jammers) {
      if (!j.supplied || DD.M.hypot(d.x - j.x, d.y - j.y) > j.range) continue;
      const jam = j.stats.jam;
      let s = jam.slow;
      if (d.def.frame === 'fixed' && jam.fixedSlow) s += jam.fixedSlow;
      if (d.def.size === 'heavy' && jam.heavySlow) s = Math.max(s, jam.heavySlow);
      slow = Math.max(slow, s);
    }
    if (d.def.boss) slow *= 0.5;
    return Math.min(slow, 0.8);
  }

  droneEvasion(d) {
    let ev = d.def.evasion + (d.def.boss ? 0 : this.rm.evasionAdd), mul = 1;
    if (this.time < this.ewBurstUntil) mul = 0.5;
    for (const j of this.jammers) {
      if (j.supplied && DD.M.hypot(d.x - j.x, d.y - j.y) <= j.range) mul = Math.min(mul, j.stats.jam.evMul);
    }
    if (ev > 0 && this.drones.some(o => o.type === 'watcher' && !o.dead && o !== d && DD.M.hypot(o.x - d.x, o.y - d.y) < 5 * this.U)) ev += 0.15;
    // Cicada jamming cover: every drone near one dodges better, even ones that normally can't. Not bosses, not missiles, not the Cicada itself.
    if (!d.def.boss && !d.def.munition && d.def.ai !== 'escort') {
      let add = 0;
      for (const o of this.drones) if (!o.dead && o.def.aura && DD.M.hypot(o.x - d.x, o.y - d.y) <= o.def.aura.radius * this.U) add = Math.max(add, o.def.aura.evasion);
      ev += add;
    }
    return ev * mul;
  }

  // Stealth: a Wraith can be targeted only near an Overseer FCR (its range + 2 hexes) or inside a working Radar Station's radius
  // (or by a tower it flies right next to, see Towers.candidates)
  reveals(d) {
    const extra = DD.DRONES.wraith.stealth.fcrReveal * this.U;
    for (const o of this.towers) if (o.stats && o.stats.kind === 'support' && o.supplied && !o.wrecked && DD.M.hypot(d.x - o.x, d.y - o.y) <= o.range + extra) return true;
    const R = DD.CONFIG.radarRadius * this.U;
    return this.map.sites.some(s => s.type === 'radar' && this.stratActive(s) && DD.M.hypot(d.x - s.x, d.y - s.y) <= R);
  }
  inSmoke(p) { for (const s of this.smokes) if (DD.M.hypot(p.x - s.x, p.y - s.y) <= s.r) return true; return false; }

  // Salamander firebomb: sets a hex and its neighbours burning. Fire damages towers and sites standing in it.
  firebomb(c, r, by) {
    const F = by.def.fire;
    for (const [nc, nr] of [[c, r], ...DD.Hex.neighbors(c, r)]) {
      if (!this.inside(nc, nr)) continue;
      const tile = this.tile(nc, nr);
      if (tile.terrain === 'water') continue;
      this.fires.push({ c: nc, r: nr, x: tile.pos.x, y: tile.pos.y, dps: F.dps, life: F.time, max: F.time, by: { type: by.type } });
    }
    this.explode(this.tile(c, r).pos.x, this.tile(c, r).pos.y, 22);
  }

  // perHit = false for continuous damage (lasers, flak clouds), which ignores armor
  damageDrone(d, amount, src, perHit = true) {
    if (d.dead) return;
    if (perHit && d.def.armor) amount = Math.max(amount * DD.CONFIG.armorMinShare, amount - d.def.armor);
    if (d.def.size === 'heavy') amount *= this.rm.heavyTaken;
    if (d.markedUntil > this.time) amount *= d.markMul; // painted by an Overseer crit
    const rec = src && src.id && this.stats.towers[src.id];
    if (rec) rec.dmg += Math.min(amount, Math.max(0, d.hp));
    d.hp -= amount;
    d.lastHit = this.time;
    if (d.hp <= 0) this.killDrone(d, true, src);
  }

  killDrone(d, reward, src) {
    if (d.dead) return;
    d.dead = true;
    if (d.claim !== undefined) this.claimedRoads.delete(d.claim);
    if (reward) {
      const rec = src && src.id && this.stats.towers[src.id];
      if (rec) rec.kills++;
      const bounty = d.fragment ? 1 : d.def.bounty;
      const earned = Math.round(bounty * this.mods.bountyMul * this.rm.bountyMul * this.sec('bounty') * (this.mods.night ? 2 : 1));
      this.funds += earned;
      this.stats.fundsEarned += earned;
      if (!d.def.munition) this.kills++; // shooting down a missile pays, but isn't a drone kill
      // Threat: Splitting Swarms
      if (this.rm.split && d.type === 'hornet' && !d.fragment) {
        for (let i = 0; i < 2; i++) {
          const f = this.spawnDrone('hornet', d.x + this.aiRng.range(-8, 8), d.y + this.aiRng.range(-8, 8));
          f.hp = f.maxHp = Math.max(1, Math.round(d.maxHp / 2));
          f.fragment = true;
        }
      }
      this.explode(d.x, d.y, d.def.boss ? 50 : 10);
      if (d.def.boss || (d.def.miniBoss && this.wave === DD.CONFIG.bossEvery)) this.log(`${d.def.name} down!`, 'good');
    }
  }

  removeDrone(d) {
    d.dead = true;
    if (d.claim !== undefined) this.claimedRoads.delete(d.claim);
  }

  hitStructure(tgt, dmg, by) {
    if (!tgt || dmg <= 0) return;
    dmg *= this.rm.structDmgMul;
    if (tgt.type === 'tower') {
      const t = tgt.tower;
      if (t.dead || t.wrecked) return;
      t.hp -= dmg;
      if (t.hp <= 0) this.destroyTower(t, false);
      return;
    }
    if (tgt.type !== 'site') return;
    const s = tgt.site;
    if (s.destroyed) return;
    if (s.kind === 'civ' && by) this.stats.civDmgBy[by.type] = (this.stats.civDmgBy[by.type] || 0) + Math.min(dmg, s.hp);
    s.hp -= dmg;
    if (s.hp > 0) return;
    s.hp = 0;
    const name = DD.SITES[s.type].name;
    if (s.kind === 'civ') {
      s.destroyed = true;
      this.stats.lastFall = { site: name, by: by ? by.type : null, wave: this.wave };
      this.log(`${name} has fallen!`, 'bad');
      if (s.type === 'power') { this.log('The spotlights go dark: every tower -5% accuracy.', 'bad'); this.afterChange(); }
      if (this.map.sites.every(o => o.kind !== 'civ' || o.destroyed)) this.gameOver();
    } else if (!s.disabled) {
      s.disabled = true;
      this.log(`${name} is disabled. Send Engineers to fix it.`, 'bad');
      this.afterChange();
    }
  }

  gameOver() {
    this.phase = 'over';
    this.best = this.wave;
    try {
      const key = this.daily ? 'nfz_daily_' + this.daily : 'nfz_best';
      const prev = +localStorage.getItem(key) || 0;
      if (this.wave > prev) localStorage.setItem(key, String(this.wave));
      this.best = Math.max(prev, this.wave);
    } catch (e) { /* storage blocked: fine */ }
  }

  // ---------- supports ----------
  supportCooldownMul() { return this.activeSite('airfield') ? DD.CONFIG.airfieldCooldownMul : 1; }

  canUseSupport(key) {
    const s = DD.SUPPORTS[key];
    if (this.phase === 'over' || this.phase === 'choice') return 'Not now';
    if (s.charges) return this.charges[key] > 0 ? (this.phase === 'wave' ? null : 'Only during a wave') : 'Buy it in Requisition';
    if (this.supportCd[key] > 0) return 'Cooling down';
    if (this.funds < this.supportCost(key)) return 'Not enough funds';
    if (key === 'airpatrol' && !this.activeSite('airfield')) return 'Needs a connected Airfield';
    return null;
  }

  useSupport(key, c, r) {
    const err = this.canUseSupport(key);
    if (err) return err;
    if (key === 'ewburst') {
      this.ewBurstUntil = this.time + 6;
      this.effects.push({ kind: 'flash', life: 0.6, max: 0.6, color: '#c69bff' });
    } else if (key === 'engineers') {
      const t = this.tile(c, r);
      if (!t) return 'Pick a site or a cut road';
      if (t.tower && t.tower.wrecked) {
        this.unwreck(t.tower);
        t.tower.hp = Math.round(t.tower.maxHp * 0.5);
      } else if (t.site) {
        const s = t.site;
        if (s.destroyed) return 'That site is gone for good';
        if (s.hp >= s.maxHp && !s.disabled) return 'Already at full health';
        s.hp = Math.min(s.maxHp, s.hp + s.maxHp * 0.5);
        if (s.disabled) { s.disabled = false; this.log(`${DD.SITES[s.type].name} is back online.`, 'good'); }
      } else if (t.crater) {
        t.road = true; t.crater = false;
      } else return 'Pick a wreck, a damaged site or a cut road';
      this.effects.push({ kind: 'ring', x: t.pos.x, y: t.pos.y, r: 26, life: 0.8, max: 0.8, color: '#7dff9a' });
      this.afterChange();
    } else if (key === 'airpatrol') {
      const p = DD.Hex.center(c, r);
      const horizontal = this.map.edge === 'N' || this.map.edge === 'S';
      const sp = 12 * this.U;
      this.jets.push(horizontal ? { x: -40, y: p.y, vx: sp, vy: 0, hit: new Set() } : { x: p.x, y: -40, vx: 0, vy: sp, hit: new Set() });
    } else if (key === 'airstrike') {
      if (!this.inside(c, r)) return 'Pick a spot on the map';
      const p = DD.Hex.center(c, r), A = DD.CONFIG.airstrike, R = A.radius * this.U;
      for (const d of this.drones) if (!d.dead && DD.M.hypot(d.x - p.x, d.y - p.y) <= R) this.damageDrone(d, A.dmg, null);
      this.explode(p.x, p.y, R);
      this.effects.push({ kind: 'ring', x: p.x, y: p.y, r: R, life: 0.8, max: 0.8, color: '#ffd27a' });
      this.charges[key]--;
      return null;
    }
    this.funds -= this.supportCost(key);
    this.supportCd[key] = DD.SUPPORTS[key].cd * this.supportCooldownMul() * this.rm.supportCdMul;
    return null;
  }

  // ---------- main update ----------
  update(dt) {
    // Effects fade even when the sim is frozen
    for (const e of this.effects) e.life -= dt;
    this.effects = this.effects.filter(e => e.life > 0);
    if (this.phase === 'over' || this.phase === 'choice') return;

    this.time += dt;
    if (this.phase === 'wave') for (const k in this.supportCd) this.supportCd[k] = Math.max(0, this.supportCd[k] - dt); // cooldowns pause between waves

    if (this.phase === 'build') {
      if (this.buildTimer !== null) {
        this.buildTimer -= dt;
        if (this.buildTimer <= 0) { this.buildTimer = 0; this.startWave(); }
      }
    }

    // Spawn
    while (this.spawnQueue.length && this.spawnQueue[0].at <= this.time) this.spawnGroup(this.spawnQueue.shift());

    // Drones
    for (const d of this.drones) if (!d.dead) DD.Drones.update(d, dt, this);

    // Jammer crash chances
    for (const j of this.jammers) {
      const jam = j.stats.jam;
      if (!j.supplied || !jam.crash) continue;
      for (const d of this.drones) {
        if (d.dead || d.def.boss || !jam.crashSizes.includes(d.def.size)) continue;
        if (jam.crashRotorOnly && d.def.frame !== 'rotor') continue;
        if (DD.M.hypot(d.x - j.x, d.y - j.y) > j.range) continue;
        if (this.rng.random() < jam.crash * dt) {
          this.effects.push({ kind: 'ring', x: d.x, y: d.y, r: 12, life: 0.4, max: 0.4, color: j.def.color });
          this.killDrone(d, true, j);
        }
      }
    }

    // Towers and projectiles
    for (const t of this.towers) DD.Towers.updateTower(t, dt, this);
    if (this.phase === 'wave') DD.Crews.update(this, dt); // engineers only work while a wave is on
    for (const k of this.kites) DD.Towers.updateKite(k, dt, this);
    this.kites = this.kites.filter(k => !k.dead);
    for (const p of this.projectiles) DD.Towers.updateProjectile(p, dt, this);
    this.projectiles = this.projectiles.filter(p => !p.dead);

    // Flak clouds
    for (const c of this.clouds) {
      c.life -= dt;
      for (const d of this.drones) if (!d.dead && (c.line ? DD.Towers.segDist(d, c) : DD.M.hypot(d.x - c.x, d.y - c.y)) <= c.r) this.damageDrone(d, c.dps * dt, c.from, false);
    }
    this.clouds = this.clouds.filter(c => c.life > 0);

    // Moth smoke and Salamander fires
    for (const s of this.smokes) s.life -= dt;
    this.smokes = this.smokes.filter(s => s.life > 0);
    for (const f of this.fires) {
      f.life -= dt;
      const tile = this.tile(f.c, f.r);
      if (tile.tower && !tile.tower.wrecked) this.hitStructure({ type: 'tower', tower: tile.tower }, f.dps * dt, f.by);
      if (tile.site) this.hitStructure({ type: 'site', site: tile.site }, f.dps * dt, f.by);
    }
    this.fires = this.fires.filter(f => f.life > 0);

    // Air patrol jets
    for (const j of this.jets) {
      j.x += j.vx * dt; j.y += j.vy * dt;
      for (const d of this.drones) {
        if (d.dead || d.def.frame !== 'fixed' || j.hit.has(d.id)) continue;
        if (DD.M.hypot(d.x - j.x, d.y - j.y) < 1.3 * this.U) {
          j.hit.add(d.id);
          this.effects.push({ kind: 'tracer', x1: j.x, y1: j.y, x2: d.x, y2: d.y, life: 0.15, max: 0.15, color: '#ffffff' });
          this.damageDrone(d, 200, null);
        }
      }
    }
    this.jets = this.jets.filter(j => j.x < this.width + 60 && j.y < this.height + 60);

    this.drones = this.drones.filter(d => !d.dead);

    if (this.phase === 'wave' && !this.spawnQueue.length && !this.drones.length) this.endWave();
  }
};
