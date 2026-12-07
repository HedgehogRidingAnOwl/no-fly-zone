// rng.js
// Seeded random numbers, so the same seed always builds the same map.
// Like Python's random.Random(seed), but tiny.

DD.RNG = function (seed) {
  let s = seed >>> 0;
  function next() {
    // mulberry32
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    random: next,
    range: (a, b) => a + next() * (b - a),
    int: (a, b) => a + Math.floor(next() * (b - a + 1)), // inclusive, like randint
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    shuffle(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },
    weighted(weights) { // {key: weight} -> key
      let total = 0;
      for (const k in weights) total += weights[k];
      let roll = next() * total;
      for (const k in weights) { roll -= weights[k]; if (roll <= 0) return k; }
      return Object.keys(weights)[0];
    },
  };
};

DD.randomSeed = () => Math.floor(Math.random() * 900000) + 100000;

// Mix a seed with some numbers into a new 32-bit seed. Used to give every system its own
// random stream (combat, drone AI, each wave, each choice), so what you're offered never
// depends on how a fight happened to go.
DD.mix = function (...parts) {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h = Math.imul(h ^ (p >>> 0), 0x01000193);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return h >>> 0;
};

// Today's daily seed: the same for everyone on the same local date.
DD.todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
DD.dailySeed = (key = DD.todayKey()) => {
  let h = 7;
  for (const ch of key) h = DD.mix(h, ch.charCodeAt(0));
  return 100000 + (h % 900000);
};

// Deterministic math for the game rules. Browsers don't agree on the last bit of Math.hypot, sin, cos and
// atan2 (Firefox and Chrome give different hypot results, for example), and over a long run that tiny
// difference snowballs, so a run played in one browser wouldn't replay the same in another (or in the
// run checker). These use only + - * / and sqrt, which every engine computes identically.
// Rule files (anything in tools/snapshot-sim.js FILES) must use DD.M instead of Math for these four.
DD.M = (() => {
  const PIO2_HI = 1.57079632673412561417, PIO2_LO = 6.07710050650619224932e-11, TWO_PI_INV = 0.63661977236758134308;
  const HALF_PI = 1.5707963267948966, QUARTER_PI = 0.7853981633974483, PI = 3.141592653589793;
  const ksin = (r) => { const z = r * r;
    return r + r * z * (-1.66666666666666324348e-01 + z * (8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04
      + z * (2.75573137070700676789e-06 + z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10))))); };
  const kcos = (r) => { const z = r * r;
    return 1 - 0.5 * z + z * z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05
      + z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11))))); };
  // x = k * pi/2 + r with |r| <= pi/4
  const reduce = (x) => { const k = Math.round(x * TWO_PI_INV); return [((k % 4) + 4) % 4, (x - k * PIO2_HI) - k * PIO2_LO]; };
  const sin = (x) => { const [q, r] = reduce(x); return q === 0 ? ksin(r) : q === 1 ? kcos(r) : q === 2 ? -ksin(r) : -kcos(r); };
  const cos = (x) => { const [q, r] = reduce(x); return q === 0 ? kcos(r) : q === 1 ? -ksin(r) : q === 2 ? -kcos(r) : ksin(r); };
  // atan on |x| <= tan(pi/8): odd Taylor series (error < 1e-14)
  const katan = (x) => { const z = x * x; let s = 0;
    for (let n = 31; n >= 3; n -= 2) s = z * ((((n - 1) >> 1) % 2 ? -1 : 1) / n + s);
    return x + x * s; };
  const atan = (x) => {
    if (x !== x) return x;
    const neg = x < 0; let a = neg ? -x : x, res;
    if (a > 1) { a = 1 / a; res = HALF_PI - (a > 0.41421356237309503 ? QUARTER_PI + katan((a - 1) / (a + 1)) : katan(a)); }
    else res = a > 0.41421356237309503 ? QUARTER_PI + katan((a - 1) / (a + 1)) : katan(a);
    return neg ? -res : res;
  };
  const atan2 = (y, x) => {
    if (x > 0) return atan(y / x);
    if (x < 0) return y >= 0 ? atan(y / x) + PI : atan(y / x) - PI;
    return y > 0 ? HALF_PI : y < 0 ? -HALF_PI : 0;
  };
  return { sin, cos, atan2, hypot: (x, y) => Math.sqrt(x * x + y * y) };
})();
