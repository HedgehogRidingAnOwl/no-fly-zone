/* Math.hypot as Firefox computes it: a port of fdlibm's e_hypot.c (what SpiderMonkey uses). Chrome and Node round
   some results differently in the last bit. Game versions before SIM_VERSION 13 used Math.hypot directly, so a run
   played in Firefox on those versions only replays exactly with this. The run checker tries it as a fallback.
   From version 13 on the rules use DD.M (js/rng.js), which gives the same answer in every browser. */
const buf = new DataView(new ArrayBuffer(8));
const hi = (x) => { buf.setFloat64(0, x); return buf.getInt32(0); };
const lo = (x) => { buf.setFloat64(0, x); return buf.getUint32(4); };
const withHi = (x, h) => { buf.setFloat64(0, x); buf.setInt32(0, h); return buf.getFloat64(0); };
const make = (h, l) => { buf.setInt32(0, h); buf.setUint32(4, l); return buf.getFloat64(0); };

function hypot2(x, y) {
  let a, b, t1, t2, y1, y2, w, k = 0;
  let ha = hi(x) & 0x7fffffff, hb = hi(y) & 0x7fffffff;
  if (hb > ha) { a = y; b = x; const j = ha; ha = hb; hb = j; } else { a = x; b = y; }
  a = withHi(a, ha); b = withHi(b, hb); // |a|, |b|
  if (ha - hb > 0x3c00000) return a + b; // a/b > 2**60
  if (ha > 0x5f300000) { // a > 2**500
    if (ha >= 0x7ff00000) { // Inf or NaN
      w = a + b;
      if (((ha & 0xfffff) | lo(a)) === 0) w = a;
      if (((hb ^ 0x7ff00000) | lo(b)) === 0) w = b;
      return w;
    }
    ha -= 0x25800000; hb -= 0x25800000; k += 600; a = withHi(a, ha); b = withHi(b, hb);
  }
  if (hb < 0x20b00000) { // b < 2**-500
    if (hb <= 0x000fffff) { // subnormal b or 0
      if ((hb | lo(b)) === 0) return a;
      t1 = make(0x7fd00000, 0); b *= t1; a *= t1; k -= 1022;
    } else { ha += 0x25800000; hb += 0x25800000; k -= 600; a = withHi(a, ha); b = withHi(b, hb); }
  }
  w = a - b;
  if (w > b) { t1 = make(ha, 0); t2 = a - t1; w = Math.sqrt(t1 * t1 - (b * (-b) - t2 * (a + t1))); }
  else { a = a + a; y1 = make(hb, 0); y2 = b - y1; t1 = make(ha + 0x00100000, 0); t2 = a - t1; w = Math.sqrt(t1 * y1 - (w * (-w) - (t1 * y2 + t2 * b))); }
  if (k !== 0) { t1 = make(0x3ff00000 + (k << 20), 0); return t1 * w; }
  return w;
}

// A Math object for the sandbox: everything as in Node except a Firefox-style hypot.
const firefoxMath = Object.create(Math);
firefoxMath.hypot = (...a) => (a.length === 2 ? hypot2(+a[0], +a[1]) : Math.hypot(...a));
module.exports = { hypot2, firefoxMath };
