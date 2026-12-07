// data.js
// Every balance number in the game lives in this file, so tuning never means
// digging through game logic. All values are first-pass guesses.
// Think of each object here like a Python dict.

window.DD = window.DD || {};

DD.CONFIG = {
  cols: 24,
  rows: 16,
  hexSize: 22,               // pixels from hex center to corner
  startFunds: 600,
  baseSupply: 10,
  depotSupply: 6,
  depotFunds: 40,
  waveIncomeBase: 80,
  waveIncomePerWave: 10,
  sellRefund: 0.7,
  roadRefundOld: 0.5,        // removing a road built in an earlier phase refunds this share (same phase = full refund)
  autoLaunchDelay: 3,        // seconds before the next wave starts on its own (Auto-launch on). Off: waits for Launch
  shopEvery: 5,              // the Requisition shop restocks after every N waves
  shopSlots: 4,
  airstrike: { dmg: 300, radius: 1.5 }, // Requisition airstrike call-in: damage to every drone within this many hexes
  bossEvery: 10,
  fixedStep: 1 / 60,         // the simulation always advances in steps of this size, so runs replay exactly
  // Tough calls: standing actions between waves
  evacuate: { funds: 300, supply: 4 },     // max payout for evacuating a full-health civilian site (scales with its HP)
  conscript: { hpCost: 0.25, funds: 120 }, // a civilian site gives up this share of max HP for funds
  dismantle: { funds: 200, depotRefund: 0.5 }, // tear down a strategic site for funds
  jamTime: 15,               // seconds a tower stays jammed by the Signal Jammers threat
  roadCost: { plains: 3, forest: 6, hills: 9 },
  hillsRangeBonus: 1,
  forestBuildMul: 1.1,       // towers built in forest cost 10% more (clearing the trees)
  rubbleCount: [10, 14],       // each map scatters this many rubble hexes (min, max): no towers, no roads
  rubbleClump: [3, 5],       // rubble comes in clumps of this many touching hexes, midway between neighbouring civilian sites
  bulwarkLinkMax: 2, // Bulwark fire-control link: most links one Bulwark can draw a bonus from
  radarRadius: 5, radarRangeBonus: 1, radarAccBonus: 0.10,
  nightAccLoss: 0.2,         // night waves: every tower x0.8 accuracy (bounties x2)
  powerLossAcc: 0.05,        // losing the Power Plant (spotlights go dark): every tower -5% accuracy
  airfieldCooldownMul: 0.8,
  // Ways to raise the supply cap
  fieldDepot: { supply: 4, costStep: 50, cheap: 6, rampMul: 1.5, blast: 80 },  // +4 supply each. The first 6 cost 50 more each (150..400); after that each one costs 1.5x the last
  postWaveRepair: 0.25,      // towers recover this share of max HP after each wave (Engineer Posts do the rest)
  wreckScrap: 0.1,           // clearing a wreck refunds this share of what was invested
  depotUpgrades: [                                               // Supply Depot tiers: each adds supply to every working Field Depot, while the Supply Depot is connected
    { name: 'Extra warehouses', cost: 120, perField: 1 }, // perField: extra supply for every working Field Depot
    { name: 'Truck fleet',      cost: 350, perField: 1 },
    { name: 'Rail spur',        cost: 550, perField: 1 },
  ],
  hpScaleFromWave: 12, hpScalePerWave: 0.06,
  hpScaleLateWave: 25, hpScaleLatePerWave: 0.06, // from this wave drone HP climbs twice as fast
  specialHpFrom: 15, specialHpPerWave: 0.04, // ability drones (Cicada, Viper, Moth, Wraith, Tick, Salamander) gain this much extra HP per wave from here
  // Late waves get denser, not just longer: bigger groups, shorter gaps, and swarms that carry heavy escorts
  lateFrom: 10, lateSwarmGrowth: 0.6, lateGroupGrowth: 1 / 8, lateGapShrink: 0.025, lateGapMin: 0.4,
  escortFrom: 12, escortChance: 0.45,
  secondEdgeWave: 15,        // from this wave, drones also come from a second edge (every other group)
  armorMinShare: 0.25,       // armor can't cut a hit below this share of its damage
  flakEdgeDamage: 0.4,
  flakDispersion: { hit: 0.35, missMin: 0.5, missMax: 1.3 }, // hexes from the target where flak shells burst       // flak deals this share of its damage at the edge of the blast (full at the centre)
  // Opening ramp: waves 1-2 get only this share of their threat budget, so you can get set up.
  earlyBudgetMul: [0.4, 0.9],
  earlySwarmMax: 4, // Hornet swarms are at most this big before wave 4
};

// Engineer crews (Engineer Post tower)
DD.REPAIR = {
  craterTime: 4,             // seconds to rebuild a cut road
  priorities: {
    nearest: { name: 'Nearest', desc: 'Whatever is closest to the crew by road: least time driving' },
    lowest:  { name: 'Lowest HP', desc: 'The most damaged thing, wrecks and cut roads first' },
    alive:   { name: 'Lowest HP, not wrecked', desc: 'The most damaged thing that still works. Wrecks and cut roads wait' },
  },
};

DD.TERRAIN = {
  plains: { name: 'Plains', color: '#1f2b23', build: true },
  forest: { name: 'Forest', color: '#1a3022', build: true },
  hills:  { name: 'Hills',  color: '#2e3125', build: true },
  water:  { name: 'Water',  color: '#11253a', build: false },
  rubble: { name: 'Rubble', color: '#3a3c40', build: false },
};

// Sites. "civ" sites lose you the run when all are gone; "strat" sites give bonuses while connected.
DD.SITES = {
  town:     { name: 'Town',        kind: 'civ',   hp: 300, icon: 'T', about: 'Homes for thousands of civilians.', targetedBy: 'Lances, Hivemothers, Kestrels with no tower in sight, and Hornets if it is the nearest structure' },
  hospital: { name: 'Hospital',    kind: 'civ',   hp: 200, icon: 'H', fundsPerWave: 25, about: 'The regional hospital. Fragile, but its staff and donors keep funds coming.', targetedBy: 'Lances, Hivemothers, Kestrels with no tower in sight, and Hornets if it is the nearest structure' },
  power:    { name: 'Power Plant', kind: 'civ',   hp: 400, icon: 'P', about: 'Keeps the lights on for the region, including the spotlights your gunners aim by. If it falls or is evacuated, every tower loses 5% accuracy. Tough, and a favourite target because Lances prefer big sites.', targetedBy: 'Lances (often), Hivemothers, Kestrels with no tower in sight, and Hornets if it is the nearest structure' },
  depot:    { name: 'Supply Depot',  kind: 'strat', hp: 250, icon: 'D', desc: '+6 supply cap, +40 funds per wave. Upgrades add supply to every Field Depot', about: 'Warehouses and trucks that keep your batteries fed.', targetedBy: 'Mules (they prefer connected sites), Sledges once your support towers and key roads are gone and Hornets if it is the nearest structure' },
  radar:    { name: 'Radar Station', kind: 'strat', hp: 200, icon: 'R', desc: 'Towers within 5 hexes: +1 range, +10% hit chance. SAMs ignore decoys. Reveals stealthy Wraiths within 5 hexes', about: 'A long-range air surveillance radar.', targetedBy: 'Mules (they prefer connected sites), Sledges once your support towers and key roads are gone and Hornets if it is the nearest structure' },
  airfield: { name: 'Airfield',      kind: 'strat', hp: 300, icon: 'A', desc: 'Unlocks Air Patrol, support cooldowns -20%', about: 'A forward airstrip with fighters on alert.', targetedBy: 'Mules (they prefer connected sites), Sledges once your support towers and key roads are gone and Hornets if it is the nearest structure' },
};

// Towers. range in hexes, rate in shots per second, acc/tracking 0..1.
// Hit chance = acc * (1 - evasion * (1 - tracking)).
// accNear / accFar (optional): accuracy multiplier point-blank vs at max range, blended by distance.
// trackNear (optional): extra tracking point-blank, fading to 0 at max range (close drones can't dodge).
// lockOn (optional): the longer a gun keeps firing at the same drone, the better it hits.
//   After `time` seconds on one target: accuracy x(1 + acc), tracking +track. Switching targets resets it.
// Each tower has two paths of 4 tiers. Tier 4 is unique: one per map.
// "mods" are applied in order: range/acc add, *Mul multiply, objects merge, others overwrite.
DD.TOWERS = {
  warden: {
    name: 'Warden Team', role: 'Infantry squad', color: '#9fd36b',
    cost: 60, supply: 1, hp: 90, range: 3, dmg: 7, rate: 2.5, acc: 0.75, tracking: 0, kind: 'gun', vsRotor: 1.25, vsFixed: 0.6,
    good: 'Small rotor swarms (Hornets, Termites), cheap filler', bad: 'Fixed-wing drones (x0.6 damage) and armor',
    accNear: 1.3, accFar: 0.45, trackNear: 0.6, lockOn: { time: 2, acc: 0.4, track: 0.3 },
    desc: 'Cheap riflemen with anti-drone shotguns. Wild at long range, deadly up close. Good filler against small quads.',
    paths: [
      { name: 'Drone Hunters', tiers: [
        { name: 'Shotgun loads', cost: 60, desc: '+40% damage vs rotorcraft', mods: { vsRotor: 1.4 } },
        { name: 'Interceptor quad', cost: 150, desc: 'Launches an interceptor every 6s that rams for 30 (always hits)', mods: { sec: { kind: 'interceptor', dmg: 30, cd: 6, range: 4, count: 1 } } },
        { name: 'Thermal sights', cost: 390, desc: '+1 range, +20% accuracy, much better at long range', mods: { range: 1, acc: 0.2, accFar: 0.8 } },
        { name: 'Hunter-Killer Team', cost: 2700, desc: 'Interceptor every 1.2s with 6 hex reach; kills small drones on contact', mods: { sec: { kind: 'interceptor', dmg: 60, cd: 1.2, range: 6, killSmall: true } } },
      ] },
      { name: 'MANPADS', tiers: [
        { name: 'Shoulder-fired missile', cost: 120, desc: 'A missile every 5s: 50 dmg, fixed-wing only', mods: { sec: { kind: 'missile', dmg: 50, cd: 5, range: 4, count: 1, tracking: 0.7, acc: 0.85, onlyFixed: true } } },
        { name: 'Fast reload', cost: 200, desc: 'Missile every 3s', mods: { sec: { cd: 3 } } },
        { name: 'Improved seeker', cost: 460, desc: '+2 missile range, 80 dmg, can hit rotorcraft', mods: { sec: { range: 6, dmg: 80, onlyFixed: false } } },
        { name: 'Air Defense Cell', cost: 3000, desc: '3 missiles every 3s at any target', mods: { sec: { count: 3 } } },
      ] },
    ],
  },
  hailstorm: {
    name: 'Hailstorm HMG', role: 'Heavy machine gun nest', color: '#e8d36a',
    cost: 120, supply: 2, hp: 150, range: 3.5, dmg: 8, rate: 6, acc: 0.6, tracking: 0, kind: 'gun', vsRotor: 1.15, vsFixed: 0.6,
    good: 'Rotorcraft, especially slow heavy Mules', bad: 'Fast fixed-wing drones: slow traverse, x0.6 damage (Fire-control radar fixes this)',
    accNear: 1.5, accFar: 0.4, trackNear: 0.6, lockOn: { time: 2.5, acc: 0.5, track: 0.3 },
    desc: 'Steady damage. Sprays at long range, but shreds anything that gets close.',
    paths: [
      { name: 'Volume of Fire', tiers: [
        { name: 'Twin mount', cost: 100, desc: '+40% fire rate', mods: { rateMul: 1.4 } },
        { name: 'Tracer belts', cost: 180, desc: '+15% accuracy', mods: { acc: 0.15 } },
        { name: 'Quad mount', cost: 520, desc: '+60% fire rate', mods: { rateMul: 1.6 } },
        { name: 'Wall of Lead', cost: 3300, desc: 'Fire rate x2.2, hits slow drones 30% for 1s', mods: { rateMul: 2.2, slowOnHit: 0.3 } },
      ] },
      { name: 'Precision', tiers: [
        { name: 'Optics', cost: 100, desc: '+1 range', mods: { range: 1 } },
        { name: 'AP rounds', cost: 200, desc: '+80% damage vs heavy drones', mods: { vsHeavy: 1.8 } },
        { name: 'Fire-control radar', cost: 490, desc: 'Tracking 40%, better accuracy at long range, no penalty vs fixed-wing', mods: { tracking: 0.4, accFar: 0.7, vsFixed: 1 / 0.6 } },
        { name: 'Overwatch Post', cost: 3000, desc: '+3 range, damage x3 (punches through armor)', mods: { range: 3, dmgMul: 3 } },
      ] },
    ],
  },
  bulwark: {
    name: 'Bulwark SPAAG', role: 'Self-propelled flak gun', color: '#f0a050',
    cost: 220, supply: 3, hp: 220, range: 4, minRange: 1, dmg: 18, rate: 2, acc: 0.55, tracking: 0.2, kind: 'flak', splash: 0.8, vsHeavy: 0.6,
    good: 'Clumps and swarms: one burst hits everything nearby', bad: 'Heavy drones (x0.6 damage: shrapnel bounces off), drones within 1 hex (minimum range)',
    desc: 'Airburst shells that damage everything near the target. Great against swarms.',
    paths: [
      { name: 'Airburst', tiers: [
        { name: 'Proximity fuzes', cost: 150, desc: 'Splash radius +50%', mods: { splashMul: 1.5 } },
        { name: 'Programmable rounds', cost: 260, desc: 'Tracking 50%, no minimum range', mods: { tracking: 0.5, setMinRange: 0 } },
        { name: 'Twin barrels', cost: 580, desc: 'Double fire rate', mods: { rateMul: 2 } },
        { name: 'Flak Curtain', cost: 3600, desc: 'Each burst leaves a 2s cloud that shreds anything flying through', mods: { flakCloud: { dps: 30, time: 2 } } },
      ] },
      { name: 'Battery Command', tiers: [
        { name: 'Radar on the move', cost: 150, desc: '+1 range', mods: { range: 1 } },
        { name: 'Faster traverse', cost: 250, desc: '+40% fire rate', mods: { rateMul: 1.4 } },
        { name: 'Fire-control link', cost: 520, desc: 'Every touching Bulwark gets +25% damage. A Bulwark counts at most 2 links (+50%)', mods: { bulwarkLink: 0.25 } },
        { name: 'Gun Battery HQ', cost: 3750, desc: 'Every Bulwark on the map: +30% damage, +1 range', mods: { batteryAura: true } },
      ] },
    ],
  },
  thornwall: {
    name: 'Thornwall CIWS', role: 'Radar-guided rotary cannon', color: '#7fd0ff',
    cost: 300, supply: 3, hp: 220, range: 2, dmg: 6, rate: 18, acc: 0.8, tracking: 0.7, kind: 'gun', heat: { time: 4, cool: 2.5 },
    good: 'Anything that gets close: very accurate, even vs evasive drones', bad: 'Short range (2 hexes), armor soaks its small rounds, and it overheats after 4s of firing',
    desc: 'Short range wall of bullets. Put it next to something that must not fall.',
    paths: [
      { name: 'Rotary Cannon', tiers: [
        { name: 'Extended magazine', cost: 200, desc: 'Fires 8s before overheating (was 4s)', mods: { heat: { time: 8 } } },
        { name: 'Higher RPM', cost: 350, desc: '+50% fire rate', mods: { rateMul: 1.5 } },
        { name: 'Dual turret', cost: 780, desc: 'Engages 2 targets at once', mods: { targets: 2 } },
        { name: 'Steel Rain', cost: 4500, desc: 'Engages 4 targets at full rate, +1 range', mods: { targets: 4, range: 1 } },
      ] },
      { name: 'Directed Energy', tiers: [
        { name: 'Laser conversion', cost: 300, desc: 'Continuous beam that ramps up on one target and never misses', mods: { laser: { dps: 25, ramp: 40, max: 160 } } },
        { name: 'Better cooling', cost: 400, desc: 'Ramps twice as fast', mods: { laser: { ramp: 80, max: 240 } } },
        { name: 'Beam director', cost: 840, desc: '+1.5 range', mods: { range: 1.5 } },
        { name: 'High-Energy Laser', cost: 4800, desc: 'Range 6, huge power, retargets instantly', mods: { setRange: 6, laser: { dps: 120, ramp: 300, max: 600 } } },
      ] },
    ],
  },
  skyreach: {
    name: 'Skyreach SAM', role: 'Surface-to-air missile battery', color: '#ff8fb0',
    cost: 420, supply: 4, hp: 180, range: 7, minRange: 1.5, dmg: 100, rate: 0.4, acc: 0.85, tracking: 0.8, kind: 'missile', vsFixed: 1.25, noSmall: true,
    good: 'Big targets far away: Lances, Mules, Watchers, bosses', bad: 'Won\'t fire at small drones (Close-in seeker fixes this), slow reload, fooled by decoys',
    preferBig: true,
    desc: 'Long range guided missiles. Hunts the biggest fixed-wing drones. Can be fooled by decoys.',
    paths: [
      { name: 'Long Range', tiers: [
        { name: 'Extended-range missiles', cost: 300, desc: '+2 range', mods: { range: 2 } },
        { name: 'Bigger warhead', cost: 450, desc: '+60% damage', mods: { dmgMul: 1.6 } },
        { name: 'Phased-array radar', cost: 910, desc: 'Range 11', mods: { setRange: 11 } },
        { name: 'Strategic SAM', cost: 6000, desc: 'Covers the whole map. One-shots anything except bosses', mods: { setRange: 99, dmg: 5000, bossDmg: 600 } },
      ] },
      { name: 'Point Defense', tiers: [
        { name: 'Twin-pack launcher', cost: 300, desc: '2 missiles per volley', mods: { salvo: 2 } },
        { name: 'Fast reload', cost: 450, desc: '+50% fire rate', mods: { rateMul: 1.5 } },
        { name: 'Close-in seeker', cost: 840, desc: 'No minimum range, engages small drones, +30% vs rotorcraft', mods: { setMinRange: 0, vsRotor: 1.3, noSmall: false } },
        { name: 'Saturation Battery', cost: 5700, desc: '6 missiles at 6 targets every 2.5s', mods: { salvo: 6, setRate: 0.4 } },
      ] },
    ],
  },
  kitehawk: {
    name: 'Kitehawk Hangar', role: 'Interceptor drone hangar', color: '#8fa8ff',
    cost: 280, supply: 3, hp: 160, range: 0, dmg: 10, rate: 3, acc: 0.8, tracking: 0.5, kind: 'hangar',
    hangar: { sorties: 3, maxAir: 2, gap: 1.5, speed: 3.2, endurance: 12, reach: 1.1 },
    good: 'Drones anywhere on the map: kites chase leakers, flankers and Kestrels that slip past your guns', bad: 'Armor (its small rounds bounce off Mules and Sledges), and long waves: only a few sorties, rearmed between waves',
    desc: 'No range circle. Launches interceptor drones ("kites") that hunt targets anywhere on the map, then fly home. A few sorties per wave; rearms between waves.',
    paths: [
      { name: 'Air Wing', tiers: [
        { name: 'Extra airframes', cost: 150, desc: '+2 sorties per wave, 3 kites up at once', mods: { hangar: { sorties: 5, maxAir: 3 } } },
        { name: 'Drop tanks', cost: 220, desc: 'Kites stay up 60% longer', mods: { hangar: { endurance: 19 } } },
        { name: 'Hot-pit rearm', cost: 560, desc: '+3 sorties per wave (8), 4 kites up at once, launches twice as fast', mods: { hangar: { sorties: 8, maxAir: 4, gap: 0.75 } } },
        { name: 'Swarm Carrier', cost: 3600, desc: 'Unlimited sorties, 6 kites up at once', mods: { hangar: { sorties: 999, maxAir: 6, gap: 0.5 } } },
      ] },
      { name: 'Strike Wing', tiers: [
        { name: 'Heavier guns', cost: 150, desc: '+50% damage', mods: { dmgMul: 1.5 } },
        { name: 'Hunter seekers', cost: 240, desc: '+15% accuracy, tracking 80%: evasive drones can\'t shake them', mods: { acc: 0.15, tracking: 0.8 } },
        { name: 'Last-ditch dive', cost: 600, desc: 'Out of fuel, a kite dives into its target for 150 damage instead of flying home', mods: { hangar: { dive: 150 } } },
        { name: 'Raptor Squadron', cost: 3900, desc: 'Kites deal x2.5 damage and their dives hit for 600', mods: { dmgMul: 2.5, hangar: { dive: 600 } } },
      ] },
    ],
  },
  longbow: {
    name: 'Longbow Railgun', role: 'Electromagnetic railgun', color: '#e0e6ff',
    cost: 380, supply: 4, hp: 170, range: 7, minRange: 1.5, dmg: 150, rate: 0.22, acc: 0.9, tracking: 0.5, kind: 'rail', vsHeavy: 1.5, vsSmall: 0.4,
    charge: 1.2, rail: { width: 0.25, loss: 0.3 }, preferHeavy: true,
    good: 'Heavy and armored drones (x1.5 damage): Lances, Mules, Sledges, Hivemothers. Lines of drones on a straight approach', bad: 'Small drones (x0.4: the slug passes straight through), swarms, drones within 1.5 hexes. Slow: charges 1.2s, then 4.5s to reload',
    desc: 'Charges up, then fires a slug that pierces every drone on a line out to its full range. Each drone it passes through takes 30% off the rest. Goes for the healthiest drone by default.',
    paths: [
      { name: 'Penetrator', tiers: [
        { name: 'Tungsten slugs', cost: 180, desc: '+40% damage', mods: { dmgMul: 1.4 } },
        { name: 'Capacitor bank', cost: 300, desc: 'Reloads 35% faster, charges in 0.8s', mods: { rateMul: 1.35, charge: 0.8 } },
        { name: 'Sabot core', cost: 650, desc: 'x1.5 more vs heavy drones, and the slug keeps full power through every drone', mods: { vsHeavy: 1.5, rail: { loss: 0 } } },
        { name: 'Kingbreaker', cost: 4500, desc: 'Damage x2.5', mods: { dmgMul: 2.5 } },
      ] },
      { name: 'Overcharge', tiers: [
        { name: 'Longer rails', cost: 180, desc: '+2 range', mods: { range: 2 } },
        { name: 'Wide bore', cost: 280, desc: 'Hits a line twice as wide, no minimum range', mods: { rail: { width: 0.5 }, setMinRange: 0 } },
        { name: 'Plasma wake', cost: 620, desc: 'The shot leaves a burning line for 2.5s: 35 damage/s to anything crossing it (ignores armor)', mods: { rail: { wake: { dps: 35, time: 2.5 } } } },
        { name: 'Horizon Line', cost: 4200, desc: 'Range 14, the slug flies on to the edge of the map, reloads 40% faster', mods: { setRange: 14, rateMul: 1.4, rail: { full: true } } },
      ] },
    ],
  },
  staticveil: {
    name: 'Static Veil EW', role: 'Electronic warfare jammer', color: '#c69bff',
    cost: 250, supply: 3, hp: 150, range: 3.5, kind: 'jammer', jam: { slow: 0.3, evMul: 0.5 },
    good: 'Evasive and fast drones: slows them and halves evasion for every gun nearby', bad: 'Deals no damage on its own. Vipers hunt it with anti-radiation missiles',
    desc: 'No guns. Drones in range are slowed 30% and lose half their evasion.',
    paths: [
      { name: 'Wideband Jamming', tiers: [
        { name: 'More power', cost: 150, desc: '+1 range', mods: { range: 1 } },
        { name: 'Link severing', cost: 300, desc: 'Small rotorcraft in range: 5% chance per second to crash', mods: { jam: { crash: 0.05, crashSizes: ['small'], crashRotorOnly: true } } },
        { name: 'Navigation denial', cost: 650, desc: 'Fixed-wing drones in range slowed another 20%', mods: { jam: { fixedSlow: 0.2 } } },
        { name: 'Blackout Dome', cost: 4500, desc: 'Range 6. Small and medium drones crash fast, heavy ones slowed 60%', mods: { setRange: 6, jam: { crash: 0.35, crashSizes: ['small', 'medium'], crashRotorOnly: false, heavySlow: 0.6 } } },
      ] },
      { name: 'Spoofing', tiers: [
        { name: 'GPS spoofing', cost: 200, desc: 'Every 10s, sends one fixed-wing drone in range off course. Incoming Fang missiles go first: they lose lock and crash', mods: { spoof: { cd: 10 } } },
        { name: 'Signal triangulation', cost: 300, desc: 'Towers within range get +15% hit chance', mods: { accAura: 0.15 } },
        { name: 'Hijack', cost: 720, desc: 'Every 8s, take over a drone and fly it into another', mods: { hijack: { cd: 8 } } },
        { name: 'Puppet Master', cost: 4800, desc: 'Hijacks a drone every 2s', mods: { hijack: { cd: 2 }, spoof: { cd: 4 } } },
      ] },
    ],
  },
  overseer: {
    name: 'Overseer FCR', role: 'Fire-control radar (support)', color: '#7dffd8',
    cost: 200, supply: 2, hp: 130, range: 2.5, kind: 'support',
    aura: { acc: 0.05 },
    good: 'Making a cluster of combat towers stronger', bad: 'Deals no damage; only helps towers within its short range. Vipers hunt it with anti-radiation missiles',
    desc: 'No guns. Combat towers in range get its bonuses. Several Overseers don\'t stack: each tower takes the best one. Its radar also reveals stealthy Wraiths out to 2 hexes past its range.',
    paths: [
      { name: 'Fire Direction', tiers: [
        { name: 'Ballistic computer', cost: 150, desc: 'Towers in range fire 15% faster', mods: { aura: { acc: 0.05, rate: 1.15 } } },
        { name: 'Elevated mast', cost: 250, desc: 'Towers in range +0.5 range, aura +1 range', mods: { range: 1, aura: { acc: 0.05, rate: 1.15, range: 0.5 } } },
        { name: 'Sensor fusion', cost: 580, desc: 'Towers in range deal 20% more damage, +10% accuracy', mods: { aura: { acc: 0.1, rate: 1.15, range: 0.5, dmg: 1.2 } } },
        { name: 'Integrated Air Defense Node', cost: 3900, desc: 'Aura range 5. Towers in range: +30% fire rate, +30% damage, +1 range, +15% accuracy', mods: { setRange: 5, aura: { acc: 0.15, rate: 1.3, range: 1, dmg: 1.3 } } },
      ] },
      { name: 'Target Analysis', tiers: [
        { name: 'Weak-point database', cost: 150, desc: 'Towers in range: 10% of hits are crits for 2.5x damage', mods: { aura: { acc: 0.05, crit: { chance: 0.1, mult: 2.5 } } } },
        { name: 'Link disruption', cost: 250, desc: 'Crits also slow the drone 40% for 2s', mods: { aura: { acc: 0.05, crit: { chance: 0.1, mult: 2.5, slow: 0.4 } } } },
        { name: 'Target painting', cost: 580, desc: 'Crits mark the drone: it takes 30% more damage from everything for 3s. Crit chance 15%', mods: { aura: { acc: 0.05, crit: { chance: 0.15, mult: 2.5, slow: 0.4, mark: 0.3 } } } },
        { name: 'Kill Chain', cost: 4200, desc: 'Crit chance 25% for 4x damage, and crits stun drones for 1s (not bosses)', mods: { aura: { acc: 0.05, crit: { chance: 0.25, mult: 4, slow: 0.4, mark: 0.3, stun: 1 } } } },
      ] },
    ],
  },
  engineer: {
    name: 'Engineer Post', role: 'Repair crews (support)', color: '#ffd27a',
    cost: 180, supply: 2, hp: 140, range: 0, kind: 'repair',
    repair: { crews: 1, speed: 2, rate: 12, rebuild: 6 },
    good: 'Long fights: keeps towers, strategic sites and roads standing', bad: 'Crews need roads to reach anything, and can\'t fix civilian sites',
    desc: 'Sends crews along your roads to repair towers, strategic sites and cut roads, and to rebuild wrecks. Civilian sites can\'t be repaired. No road, no repair.',
    paths: [
      { name: 'More Crews', tiers: [
        { name: 'Second crew', cost: 120, desc: '+1 crew', mods: { repair: { crews: 2 } } },
        { name: 'Trucks', cost: 200, desc: 'Crews drive 60% faster', mods: { repair: { crews: 2, speed: 3.2 } } },
        { name: 'Third crew', cost: 460, desc: '+1 crew', mods: { repair: { crews: 3, speed: 3.2 } } },
        { name: 'Engineer Battalion', cost: 3300, desc: '5 crews, and they all work 50% faster', mods: { repair: { crews: 5, speed: 3.2, rate: 18 } } },
      ] },
      { name: 'Field Workshop', tiers: [
        { name: 'Power tools', cost: 120, desc: 'Repairs 60% faster', mods: { repair: { rate: 19 } } },
        { name: 'Prefab parts', cost: 220, desc: 'Wrecks rebuild in half the time', mods: { repair: { rate: 19, rebuild: 3 } } },
        { name: 'Workshop', cost: 490, desc: 'Towers within 2 hexes of the post slowly repair themselves (4 HP/s)', mods: { repair: { rate: 19, rebuild: 3, regen: { range: 2, hps: 4 } } } },
        { name: 'Forward Repair Depot', cost: 3600, desc: '+1 crew, repairs twice as fast, wrecks back to 1 HP instantly', mods: { repair: { crews: 2, rate: 38, rebuild: 0, regen: { range: 2, hps: 4 } } } },
      ] },
    ],
  },
  fielddepot: {
    name: 'Field Depot', role: 'Supply dump', color: '#d8c59a',
    cost: 150, supply: 0, hp: 130, range: 0, kind: 'depot',
    desc: 'Raises your supply cap by 4 while it touches a connected road (+1 more for each Supply Depot upgrade, while the Supply Depot is connected and working). The first 6 cost 50 more each (150 to 400). After that each one costs 1.5x the last, so a big depot network gets expensive fast. If drones destroy it, its stores explode: 80 damage to every tower and site on a bordering hex, bordering roads are cut, and a neighbouring depot can go up too. Spread them out.',
    paths: [],
  },
};

// Drones. speed in hexes per second. "cost" is the threat budget a wave spends on it.
// "armor" is taken off every individual hit (bullets, shells, missiles), but never more than 75% of it.
// Lasers, flak clouds and jamming ignore armor.
DD.DRONES = {
  hornet:   { name: 'Hornet',   role: 'FPV quad',            frame: 'rotor', size: 'small',  speed: 1.6, hp: 12,   evasion: 0.3,  dmg: 12,  bounty: 4,   cost: 4,  unlock: 1, ai: 'nearest', color: '#ff6b5a' },
  mimic:    { name: 'Mimic',    role: 'Decoy',               frame: 'fixed', size: 'small',  speed: 1.3, hp: 15,   evasion: 0,    dmg: 0,   bounty: 1,   cost: 3,  unlock: 4, ai: 'decoy',   color: '#ffb4a8', turn: 1.6, looksLike: 'lance' },
  kestrel:  { name: 'Kestrel',  role: 'Loitering munition',  frame: 'fixed', size: 'small',  speed: 1.6, hp: 38,   evasion: 0.25, dmg: 35,  bounty: 10,  cost: 10, unlock: 3, ai: 'hunter',  color: '#ffa24a', turn: 1.8 },
  watcher:  { name: 'Watcher',  role: 'Recon UAV',           frame: 'fixed', size: 'medium', speed: 1.4, hp: 70,   evasion: 0.2,  dmg: 0,   bounty: 16,  cost: 15, unlock: 5, ai: 'recon',   color: '#f5e663', turn: 1.0, max: 2 },
  lance:    { name: 'Lance',    role: 'One-way attack drone',frame: 'fixed', size: 'medium', speed: 1.0, hp: 110,  evasion: 0.05, dmg: 80,  bounty: 12,  cost: 14, unlock: 2, ai: 'strike',  color: '#ff4d6d', turn: 0.9, armor: 2 },
  mule:     { name: 'Mule',     role: 'Heavy hexacopter',    frame: 'rotor', size: 'heavy',  speed: 0.7, hp: 220,  evasion: 0.1,  dmg: 20,  bounty: 24,  cost: 25, unlock: 6, ai: 'bomber',  color: '#d65cff', bombEvery: 2, armor: 5 },
  termite:  { name: 'Termite',  role: 'Sapper (cuts roads)', frame: 'rotor', size: 'small',  speed: 1.4, hp: 60,   evasion: 0.3,  dmg: 15,  bounty: 14,  cost: 12, unlock: 8, ai: 'sapper',  color: '#c8ff5a', max: 3, cutTime: 2 },
  sledge:   { name: 'Sledge',   role: 'Siege hexacopter',    frame: 'rotor', size: 'heavy',  speed: 0.55, hp: 1100, evasion: 0,   dmg: 90,  bounty: 100, cost: 80, unlock: 18, ai: 'siege',   color: '#ff9a3c', bombEvery: 1.5, armor: 7, max: 2 },
  shepherd: { name: 'Shepherd', role: 'Swarm controller (mini-boss)', frame: 'fixed', size: 'heavy', speed: 0.6, hp: 900, evasion: 0, dmg: 150, bounty: 90, cost: 45, unlock: 12, ai: 'carrier', color: '#ff7a59', turn: 0.6, miniBoss: true, launchEvery: 7, launchCount: 2, armor: 4, max: 2 },
  cicada:   { name: 'Cicada',   role: 'EW escort (jammer)',  frame: 'rotor', size: 'medium', speed: 1.3, hp: 110,  evasion: 0,    dmg: 20,  bounty: 6,   cost: 6,  unlock: 7, ai: 'escort',  color: '#5ad7ff', max: 2, maxGrow: 8, special: true, armor: 2, aura: { radius: 3, evasion: 0.35 } },
  viper:    { name: 'Viper',    role: 'Radar hunter (HARM)',  frame: 'fixed', size: 'medium', speed: 1.3, hp: 160,  evasion: 0.1,  dmg: 60,  bounty: 8,   cost: 8,  unlock: 9, ai: 'harm',    color: '#e8ff6b', turn: 1.2, armor: 3, max: 2, maxGrow: 8, special: true, missiles: 3, launchRange: 6, launchCd: 2 },
  moth:     { name: 'Moth',     role: 'Smoke layer',          frame: 'fixed', size: 'medium', speed: 1.2, hp: 140,  evasion: 0.15, dmg: 0,   bounty: 8,   cost: 7,  unlock: 10, ai: 'smoke',   color: '#b8b2a6', turn: 1.1, max: 2, maxGrow: 8, special: true, armor: 2, smokes: 6, smoke: { every: 2, radius: 2, time: 12, rangeMul: 0.5 } },
  wraith:   { name: 'Wraith',   role: 'Stealth strike wing',  frame: 'fixed', size: 'medium', speed: 1.5, hp: 120,  evasion: 0.15, dmg: 100, bounty: 12,  cost: 9,  unlock: 11, ai: 'strike',  color: '#8f9bb3', turn: 1.0, max: 3, maxGrow: 6, special: true, armor: 2, stealth: { seeAt: 1.5, fcrReveal: 2 } },
  tick:     { name: 'Tick',     role: 'Parasite (shuts towers down)', frame: 'rotor', size: 'small', speed: 1.6, hp: 90, evasion: 0.25, dmg: 10, bounty: 8, cost: 7, unlock: 13, ai: 'parasite', color: '#ff5fa2', max: 3, maxGrow: 6, special: true, armor: 2 },
  salamander:{ name: 'Salamander', role: 'Incendiary bomber',  frame: 'rotor', size: 'medium', speed: 1.0, hp: 220, evasion: 0.05, dmg: 40, bounty: 12,  cost: 10, unlock: 14, ai: 'incendiary', color: '#ff7b2e', armor: 4, max: 2, maxGrow: 8, special: true, firebombs: 3, fire: { dps: 10, time: 12 } },
  fang:     { name: 'Fang',     role: 'Anti-radiation missile', frame: 'fixed', size: 'small', speed: 3.4, hp: 20, evasion: 0.4, dmg: 90,  bounty: 2,   cost: 0,  unlock: 99, ai: 'arm',     color: '#fff3a8', turn: 5, munition: true },
  hivemother:{ name: 'Hivemother', role: 'Carrier (boss)',   frame: 'fixed', size: 'heavy',  speed: 0.5, hp: 2500, evasion: 0,    dmg: 300, bounty: 240, cost: 0,  unlock: 99, ai: 'carrier', color: '#ff2e2e', turn: 0.5, boss: true, launchEvery: 6, launchCount: 4, armor: 8 },
};

// Wave themes skew which drones a wave buys. Weights per drone type.
DD.THEMES = {
  Swarm:  { moth: 0.8, tick: 0.6, cicada: 1.2, shepherd: 0.6, hornet: 9, kestrel: 1, lance: 1, mimic: 1, watcher: 0.5, mule: 0.5, termite: 0.5 },
  Strike: { wraith: 1.5, moth: 0.8, viper: 0.8, cicada: 0.8, hornet: 1, lance: 7, mimic: 2, kestrel: 1, watcher: 0.5, mule: 1, termite: 0.5 },
  Hunter: { tick: 1.5, wraith: 1, viper: 2, hornet: 1, kestrel: 7, watcher: 1.5, lance: 1, mule: 1, termite: 1 },
  Armored: { salamander: 1, moth: 0.8, cicada: 1.5, hornet: 1, lance: 4, mule: 6, kestrel: 1, termite: 1, sledge: 1.5 },
  Siege:  { salamander: 1.5, tick: 1, hornet: 3, lance: 1, mule: 3, termite: 3, sledge: 2 },
  Mixed:  { wraith: 0.6, moth: 0.5, tick: 0.5, salamander: 0.4, cicada: 0.8, viper: 0.6, shepherd: 0.4, hornet: 3, kestrel: 2, lance: 2, mimic: 1, watcher: 1, mule: 1.5, termite: 1, sledge: 0.5 },
};

// Threat budget per wave. After wave 10 it climbs faster.
DD.waveBudget = (w) => 20 + 16 * w + 1.5 * w * w + (w > 10 ? 1.5 * (w - 10) * (w - 10) : 0);

// Targeting modes a tower can be set to (click the tower, or press T to cycle)
DD.PRIORITIES = {
  auto:   { name: 'Default',     desc: 'Closest to hitting its target. SAMs go for the biggest fixed-wing drone, Longbows for the healthiest drone' },
  strong: { name: 'Most HP',     desc: 'The healthiest drone in range' },
  weak:   { name: 'Least HP',    desc: 'The most damaged drone in range: finishes kills' },
  far:    { name: 'Furthest',    desc: 'The drone furthest from this tower' },
  close:  { name: 'Closest',     desc: 'The drone nearest this tower' },
};

DD.SUPPORTS = {
  ewburst:   { name: 'EW Burst',   cost: 100, cd: 45, target: 'none', desc: 'Map-wide jamming for 6s: drones slowed 40%, evasion halved' },
  engineers: { name: 'Engineers',  cost: 80,  cd: 30, target: 'site', desc: 'Instantly rebuild a wreck to half HP, repair a site by 50% (brings disabled sites back), or rebuild a cut road' },
  airpatrol: { name: 'Air Patrol', cost: 150, cd: 60, target: 'hex',  desc: 'A fighter sweeps a line through a hex, 200 dmg to fixed-wing drones near it. Needs a connected Airfield' },
  airstrike: { name: 'Airstrike', cost: 0, cd: 0, target: 'hex', charges: true, desc: '300 damage to every drone within 1.5 hexes of the target. Charges come from Requisition' },
};

// ---------- Roguelike layer ----------
// Commanders, doctrine cards and enemy threats all change the run through g.rm ("run mods").
// Each fx(g) edits g.rm (or the map) once, when it is picked.
(function () {
  const mul = (tbl, k, v) => { tbl[k] = (tbl[k] ?? 1) * v; };
  const add = (tbl, k, v) => { tbl[k] = (tbl[k] ?? 0) + v; };
  const GUNS = ['warden', 'hailstorm', 'thornwall'];

  DD.COMMANDERS = [
    { id: 'brandt', name: 'Col. Brandt', title: 'Combat Engineer', perk: 'Roads cost half', drawback: 'Civilian sites have 20% less HP',
      fx: (g) => { g.rm.roadCostMul *= 0.5; g.scaleCivHp(0.8); } },
    { id: 'okafor', name: 'Maj. Okafor', title: 'Quartermaster', perk: '+4 supply cap', drawback: 'Towers cost 10% more',
      fx: (g) => { g.rm.supply += 4; mul(g.rm.costMul, 'all', 1.1); } },
    { id: 'varga', name: 'Capt. Varga', title: 'Gunnery Officer', perk: 'Wardens, Hailstorms and Thornwalls fire 20% faster', drawback: 'Skyreach SAMs cost 25% more',
      fx: (g) => { GUNS.forEach(k => mul(g.rm.rateMul, k, 1.2)); mul(g.rm.costMul, 'skyreach', 1.25); } },
    { id: 'hale', name: 'Col. Hale', title: 'Missile Commander', perk: 'Skyreach SAMs: +1 range and 20% cheaper', drawback: 'Wardens and Hailstorms deal 15% less damage',
      fx: (g) => { add(g.rm.rangeAdd, 'skyreach', 1); mul(g.rm.costMul, 'skyreach', 0.8); mul(g.rm.dmgMul, 'warden', 0.85); mul(g.rm.dmgMul, 'hailstorm', 0.85); } },
    { id: 'dace', name: 'Lt. Col. Dace', title: 'EW Specialist', perk: 'Static Veils use 1 less supply and get +1 range', drawback: 'Supports cost 50% more',
      fx: (g) => { add(g.rm.supplyAdd, 'staticveil', -1); add(g.rm.rangeAdd, 'staticveil', 1); g.rm.supportCostMul *= 1.5; } },
    { id: 'reyes', name: 'Brig. Reyes', title: 'Logistician', perk: '+40 funds every wave', drawback: 'Start with 150 fewer funds',
      fx: (g) => { g.rm.incomeAdd += 40; g.funds -= 150; } },
    { id: 'kwan', name: 'Maj. Kwan', title: 'Air Liaison', perk: 'Support cooldowns 40% shorter', drawback: 'Bounties 25% lower',
      fx: (g) => { g.rm.supportCdMul *= 0.6; g.rm.bountyMul *= 0.75; } },
    { id: 'lund', name: 'Col. Lund', title: 'Fortifications Chief', perk: 'Towers have 50% more HP', drawback: 'Upgrades cost 10% more',
      fx: (g) => { g.rm.towerHpMul *= 1.5; g.rm.upgradeCostMul *= 1.1; } },
  ];

  // Requisition shop (opens between waves, restocks every CONFIG.shopEvery waves). Prices are in funds.
  // kind: doctrine (broad, once per run), mutation (one tower type, once per run), service (can come back).
  DD.SHOP = [
    // Doctrines
    { id: 'dispersed', kind: 'doctrine', name: 'Dispersed Logistics', price: 400, desc: '+4 supply cap', fx: (g) => { g.rm.supply += 4; } },
    { id: 'warbonds', kind: 'doctrine', name: 'War Bonds', price: 450, desc: '+60 funds every wave', fx: (g) => { g.rm.incomeAdd += 60; } },
    { id: 'bounty', kind: 'doctrine', name: 'Bounty Program', price: 400, desc: 'Bounties +30%', fx: (g) => { g.rm.bountyMul *= 1.3; } },
    { id: 'hardened', kind: 'doctrine', name: 'Hardened Positions', price: 300, desc: 'Towers +40% HP', fx: (g) => { g.rm.towerHpMul *= 1.4; } },
    { id: 'procure', kind: 'doctrine', name: 'Rapid Procurement', price: 500, desc: 'Upgrades 15% cheaper', fx: (g) => { g.rm.upgradeCostMul *= 0.85; } },
    { id: 'civdef', kind: 'doctrine', name: 'Civil Defense', price: 350, desc: 'Civilian sites +30% max HP and fully repaired', fx: (g) => { g.scaleCivHp(1.3, true); } },
    { id: 'airsup', kind: 'doctrine', name: 'Air Superiority', price: 250, desc: 'Support cooldowns 30% shorter', fx: (g) => { g.rm.supportCdMul *= 0.7; } },
    { id: 'tempo', kind: 'doctrine', name: 'High Tempo', price: 550, desc: 'All towers fire 8% faster', fx: (g) => { mul(g.rm.rateMul, 'all', 1.08); } },
    { id: 'optics', kind: 'doctrine', name: 'Thermal Optics', price: 450, desc: 'All towers +5% accuracy', fx: (g) => { add(g.rm.accAdd, 'all', 0.05); } },
    // Tower mutations
    { id: 'militia', kind: 'mutation', tower: 'warden', name: 'Citizen Militia', price: 250, desc: 'Wardens 40% cheaper and +25% damage', fx: (g) => { mul(g.rm.costMul, 'warden', 0.6); mul(g.rm.dmgMul, 'warden', 1.25); } },
    { id: 'leadcurtain', kind: 'mutation', tower: 'hailstorm', name: 'Lead Curtain', price: 300, desc: 'Hailstorms fire 30% faster', fx: (g) => { mul(g.rm.rateMul, 'hailstorm', 1.3); } },
    { id: 'flak', kind: 'mutation', tower: 'bulwark', name: 'Flak Saturation', price: 350, desc: 'Bulwarks +25% damage and +0.5 range', fx: (g) => { mul(g.rm.dmgMul, 'bulwark', 1.25); add(g.rm.rangeAdd, 'bulwark', 0.5); } },
    { id: 'pointdef', kind: 'mutation', tower: 'thornwall', name: 'Point Defense', price: 300, desc: 'Thornwalls +1 range', fx: (g) => { add(g.rm.rangeAdd, 'thornwall', 1); } },
    { id: 'longreach', kind: 'mutation', tower: 'skyreach', name: 'Long Reach', price: 350, desc: 'Skyreach SAMs +1 range and +15% damage', fx: (g) => { add(g.rm.rangeAdd, 'skyreach', 1); mul(g.rm.dmgMul, 'skyreach', 1.15); } },
    { id: 'hangars', kind: 'mutation', tower: 'kitehawk', name: 'Compact Hangars', price: 300, desc: 'Kitehawk Hangars use 1 less supply and cost 15% less', fx: (g) => { add(g.rm.supplyAdd, 'kitehawk', -1); mul(g.rm.costMul, 'kitehawk', 0.85); } },
    { id: 'tungsten', kind: 'mutation', tower: 'longbow', name: 'Tungsten Slugs', price: 350, desc: 'Longbow Railguns +25% damage', fx: (g) => { mul(g.rm.dmgMul, 'longbow', 1.25); } },
    { id: 'spectrum', kind: 'mutation', tower: 'staticveil', name: 'Spectrum Dominance', price: 250, desc: 'Static Veils +1 range and 20% cheaper', fx: (g) => { add(g.rm.rangeAdd, 'staticveil', 1); mul(g.rm.costMul, 'staticveil', 0.8); } },
    // Services: one-offs that can show up again
    { id: 'airstrike', kind: 'service', name: 'Airstrike package', price: 200, desc: '2 Airstrike call-ins (Support panel): 300 damage to every drone within 1.5 hexes', fx: (g) => { g.charges.airstrike = (g.charges.airstrike || 0) + 2; } },
    { id: 'crew', kind: 'service', name: 'Extra engineer crew', price: 300, desc: 'Every Engineer Post gets +1 repair crew for the rest of the run', fx: (g) => { g.rm.extraCrews += 1; } },
    { id: 'supplydrop', kind: 'service', name: 'Supply drop', price: 250, desc: '+3 supply cap for the rest of the run', fx: (g) => { g.bonusSupply += 3; } },
    { id: 'repairs', kind: 'service', name: 'Civil repair teams', price: 150, desc: 'Every civilian site back to full HP', fx: (g) => { for (const s of g.map.sites) if (s.kind === 'civ' && !s.destroyed) s.hp = s.maxHp; } },
  ];

  // Enemy threats: each sector brings one, and it stays for the rest of the run.
  // "stack: true" threats can come again; a sector whose threat you already face brings Armored Airframes instead.
  DD.THREATS = [
    { id: 'jammers', name: 'Signal Jammers', desc: `At the start of each wave, one of your towers is jammed and can't fire for ${DD.CONFIG.jamTime}s`, stack: true,
      fx: (g) => { g.rm.jamTowers += 1; } },
    { id: 'split', name: 'Splitting Swarms', desc: 'Hornets burst into 2 half-strength fragments when shot down',
      fx: (g) => { g.rm.split = true; } },
    { id: 'armor', name: 'Armored Airframes', desc: 'All drones +15% HP', stack: true,
      fx: (g) => { g.rm.droneHpMul *= 1.15; } },
    { id: 'motors', name: 'Uprated Motors', desc: 'All drones fly 10% faster', stack: true,
      fx: (g) => { g.rm.droneSpeedMul *= 1.1; } },
    { id: 'stealth', name: 'Low-Observable Coatings', desc: 'All drones +6% evasion',
      fx: (g) => { g.rm.evasionAdd += 0.06; } },
    { id: 'mass', name: 'Mass Production', desc: 'Waves are 15% bigger', stack: true,
      fx: (g) => { g.rm.budgetMul *= 1.15; } },
    { id: 'warheads', name: 'Heavier Warheads', desc: 'Drones deal 25% more damage to sites and towers',
      fx: (g) => { g.rm.structDmgMul *= 1.25; } },
    { id: 'sappers', name: 'Sapper Cells', desc: 'Every wave brings 2 extra Termites',
      fx: (g) => { g.rm.extraTermites += 2; } },
    { id: 'heavy', name: 'Reinforced Heavies', desc: 'Heavy drones take 25% less damage',
      fx: (g) => { g.rm.heavyTaken *= 0.75; } },
  ];

  // Sectors: after every boss wave you move to 1 of 3 sectors for the next 10 waves.
  // themes: which attack themes its waves draw (weights). night: chance a non-boss wave is at night.
  // bounty / budget / roadMul / supportMul only last while you're in the sector. threat stays for the run.
  // enter(g) runs when you arrive, reward(g) when you clear its boss wave.
  DD.SECTORS = [
    { id: 'iron', name: 'Iron Belt', tag: 'Heavy armor', themes: { Armored: 5, Siege: 2, Mixed: 1 }, night: 0.1, threat: 'heavy', bounty: 2,
      perk: 'Double salvage: bounties x2', reward: '+600 funds', rewardFx: (g) => { g.funds += 600; } },
    { id: 'blackout', name: 'Blackout Coast', tag: 'Night ops', themes: { Hunter: 2, Strike: 2, Mixed: 1 }, night: 0.6, threat: 'stealth',
      perk: 'Most waves are at night (bounties x2 at night)', reward: 'Thermal sights: all towers +5% accuracy for the rest of the run', rewardFx: (g) => { add(g.rm.accAdd, 'all', 0.05); } },
    { id: 'hive', name: 'Hive Fields', tag: 'Swarm', themes: { Swarm: 6, Mixed: 1 }, night: 0.15, threat: 'split',
      perk: 'A free Field Depot on arrival', enter: (g) => { g.mods.freeDepots++; }, reward: '+3 supply cap', rewardFx: (g) => { g.bonusSupply += 3; } },
    { id: 'alley', name: 'Missile Alley', tag: 'Strike', themes: { Strike: 4, Hunter: 1, Mixed: 1 }, night: 0.15, threat: 'warheads', bounty: 1.25,
      perk: 'Civilian sites fully repaired on arrival, bounties +25%', enter: (g) => { for (const s of g.map.sites) if (s.kind === 'civ' && !s.destroyed) s.hp = s.maxHp; }, reward: '+500 funds', rewardFx: (g) => { g.funds += 500; } },
    { id: 'junction', name: 'Rail Junction', tag: 'Siege', themes: { Siege: 4, Armored: 1, Mixed: 1 }, night: 0.15, threat: 'sappers', roadMul: 0.5,
      perk: 'Roads cost half while you are here', reward: 'Every Engineer Post +1 crew for the rest of the run', rewardFx: (g) => { g.rm.extraCrews += 1; } },
    { id: 'marsh', name: 'Static Marsh', tag: 'Electronic war', themes: { Mixed: 3, Swarm: 1, Strike: 1 }, night: 0.2, threat: 'jammers', supportMul: 0.5,
      perk: 'Supports cost half while you are here', reward: '3 Airstrike call-ins', rewardFx: (g) => { g.charges.airstrike = (g.charges.airstrike || 0) + 3; } },
    { id: 'rear', name: 'Rear Area', tag: 'Quiet', themes: { Mixed: 3, Hunter: 1, Strike: 1, Swarm: 1 }, night: 0.15, threat: 'motors', budget: 0.85, bounty: 0.75,
      perk: 'Waves 15% smaller, but bounties -25%', reward: '+200 funds', rewardFx: (g) => { g.funds += 200; } },
    { id: 'factory', name: 'Factory Belt', tag: 'Mass assault', themes: { Mixed: 3, Swarm: 2, Armored: 1 }, night: 0.15, threat: 'mass', bounty: 1.5,
      perk: 'Bounties +50%', reward: '+900 funds', rewardFx: (g) => { g.funds += 900; } },
  ];
})();
