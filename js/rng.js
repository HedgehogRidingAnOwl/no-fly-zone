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
