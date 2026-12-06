// hex.js
// Hex grid math for a pointy-top grid stored in "odd-r" offset coordinates (col, row).
// Good reference: https://www.redblobgames.com/grids/hexagons/

DD.Hex = (function () {
  const SQ3 = Math.sqrt(3);
  let S = 22;           // hex size (center to corner)
  let OX = 0, OY = 0;   // pixel origin of the grid

  const EVEN = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
  const ODD  = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

  return {
    setup(size, ox, oy) { S = size; OX = ox; OY = oy; },
    get size() { return S; },
    get unit() { return SQ3 * S; },   // distance between neighboring hex centers = "1 hex"

    center(c, r) {
      return { x: OX + SQ3 * S * (c + 0.5 * (r & 1)) + SQ3 * S / 2, y: OY + 1.5 * S * r + S };
    },

    toCube(c, r) {
      const q = c - (r - (r & 1)) / 2;
      return { q, r, s: -q - r };
    },

    dist(c1, r1, c2, r2) {
      const a = this.toCube(c1, r1), b = this.toCube(c2, r2);
      return (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.s - b.s)) / 2;
    },

    neighbors(c, r) {
      return ((r & 1) ? ODD : EVEN).map(([dc, dr]) => [c + dc, r + dr]);
    },

    fromPixel(x, y) {
      x -= OX + SQ3 * S / 2;
      y -= OY + S;
      const q = (SQ3 / 3 * x - y / 3) / S;
      const r = (2 / 3 * y) / S;
      let rq = Math.round(q), rr = Math.round(r), rs = Math.round(-q - r);
      const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
      if (dq > dr && dq > ds) rq = -rr - rs;
      else if (dr > ds) rr = -rq - rs;
      return { c: rq + (rr - (rr & 1)) / 2, r: rr };
    },

    corners(x, y, size = S) {
      const pts = [];
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 180 * (60 * i - 30);
        pts.push([x + size * Math.cos(a), y + size * Math.sin(a)]);
      }
      return pts;
    },

    // Full pixel size of a cols x rows grid (without origin padding)
    gridSize(cols, rows) {
      return { w: SQ3 * S * (cols + 0.5), h: 1.5 * S * (rows - 1) + 2 * S };
    },
  };
})();
