// fx.js
// Presentation extras: settings, map overlays, damage numbers, kill feed and sound effects.
// None of this touches the rules. It listens to the game by wrapping a few DD.Game methods (like replay.js does),
// only reads state, and never uses the game's random streams, so runs and replays play out exactly the same.
// It isn't part of the rules snapshot (tools/snapshot-sim.js), so changing it never needs a SIM_VERSION bump.

DD.Fx = {
  KEY: 'nfz-settings',
  DEFAULTS: { sound: true, volume: 50, combatSounds: true, dmgNumbers: false, killFeed: true, overlay: 'off', reducedFx: false },
  OVERLAYS: { off: 'Overlay', supply: 'Supply', coverage: 'Coverage' },
  set: null,
  floaters: [], feed: [], acc: new WeakMap(),

  // ---------- settings ----------
  load() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(this.KEY) || '{}') || {}; } catch (e) { /* storage blocked: defaults */ }
    this.set = Object.assign({}, this.DEFAULTS, s);
    if (!this.OVERLAYS[this.set.overlay]) this.set.overlay = 'off';
    // First visit on a device that asks for less motion: start with reduced effects
    if (s.reducedFx === undefined && window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) this.set.reducedFx = true;
  },
  save() { try { localStorage.setItem(this.KEY, JSON.stringify(this.set)); } catch (e) { /* fine */ } },
  change(k, v) {
    this.set[k] = v;
    this.save();
    if (k === 'volume' || k === 'sound') this.Audio.applyVolume();
    if (k === 'killFeed') { this.feed = []; this.feedDirty = true; this.drawFeed(); }
    if (k === 'dmgNumbers' && !v) this.floaters = this.floaters.filter(f => f.kind !== 'dmg');
    if (k === 'overlay') this.syncLayerBtn();
    if (k === 'reducedFx' && v && DD.Vfx) DD.Vfx.clear();
  },
  cycleOverlay() {
    const keys = Object.keys(this.OVERLAYS);
    this.change('overlay', keys[(keys.indexOf(this.set.overlay) + 1) % keys.length]);
    this.Audio.play('tick');
    const ui = DD.app && DD.app.ui;
    if (ui && ui.modalKind === 'manual' && document.getElementById('fxSettings')) ui.showManual('settings');
  },

  settingsHTML() {
    const s = this.set;
    const tog = (k, label, hint) => `<label class="set-row"><input type="checkbox" data-setting="${k}" ${s[k] ? 'checked' : ''}><span><b>${label}</b>${hint ? `<small>${hint}</small>` : ''}</span></label>`;
    const radios = Object.entries({ off: 'Off', supply: 'Supply', coverage: 'Tower coverage' }).map(([k, v]) =>
      `<label class="set-chip"><input type="radio" name="fxOverlay" data-setting="overlay" value="${k}" ${s.overlay === k ? 'checked' : ''}><span>${v}</span></label>`).join('');
    return `<div id="fxSettings" class="settings">
      <h3>Sound</h3>
      ${tog('sound', 'Sound effects')}
      <label class="set-row set-vol"><span><b>Volume</b></span><input type="range" min="0" max="100" step="5" data-setting="volume" value="${s.volume}"><output>${s.volume}%</output></label>
      ${tog('combatSounds', 'Gunfire and explosions', 'Off keeps only alerts: waves, losses, building')}
      <h3>On the map</h3>
      ${tog('dmgNumbers', 'Damage numbers', 'Small numbers over drones as they take hits, and the bounty when one goes down')}
      ${tog('killFeed', 'Kill feed', 'Top corner of the map: which tower downed what, and what you lost')}
      ${tog('reducedFx', 'Reduced effects', 'Fewer particles: no falling debris, missile smoke or idle searchlights. Try it if the game stutters')}
      <div class="set-row"><span><b>Map overlay</b><small>Also the layers button on the map, or press O</small></span></div>
      <div class="set-chips">${radios}</div>
      <p class="muted small">Supply: green hexes are where a new tower would get supply, red roads are cut off from your HQ. Tower coverage: the more of your towers reach a hex, the warmer it gets. Settings are saved on this device.</p>
    </div>`;
  },
  bindSettings() {
    const body = document.getElementById('modalBody');
    const onInput = (ev) => {
      const el = ev.target, k = el.dataset && el.dataset.setting;
      if (!k) return;
      if (el.type === 'checkbox') this.change(k, el.checked);
      else if (el.type === 'radio') { if (el.checked) this.change(k, el.value); }
      else if (el.type === 'range') {
        if (ev.type === 'input' || this.set[k] !== +el.value) this.change(k, +el.value);
        const out = el.parentElement.querySelector('output');
        if (out) out.textContent = el.value + '%';
      }
      if (ev.type === 'change' && k !== 'volume') this.Audio.play('tick');
      if (ev.type === 'change' && k === 'volume') this.Audio.play('upgrade');
    };
    body.addEventListener('input', (ev) => { if (ev.target.type === 'range') onInput(ev); }); // volume follows the slider live
    body.addEventListener('change', onInput);
  },

  // ---------- startup ----------
  init() {
    this.load();
    const board = document.querySelector('.layout .board') || document.querySelector('.board');
    // the layers button on the map
    const lb = document.createElement('button');
    lb.className = 'map-layer'; lb.id = 'mapLayer'; lb.dataset.act = 'overlay';
    lb.title = 'Map overlay: supply, then tower coverage, then off (O)';
    lb.setAttribute('aria-label', 'Map overlay');
    board.appendChild(lb);
    // kill feed
    const kf = document.createElement('div');
    kf.className = 'killfeed'; kf.id = 'killFeed'; kf.setAttribute('aria-hidden', 'true');
    board.appendChild(kf);
    // settings button next to the help button
    const help = document.getElementById('helpBtn');
    if (help) {
      const sb = document.createElement('button');
      sb.className = 'ghost set-btn'; sb.id = 'setBtn'; sb.dataset.act = 'settings'; sb.title = 'Settings'; sb.setAttribute('aria-label', 'Settings');
      sb.textContent = '⚙';
      help.parentNode.insertBefore(sb, help);
    }
    this.syncLayerBtn();
    this.bindSettings();
    this.Audio.init();
    this.hook();
  },
  syncLayerBtn() {
    const b = document.getElementById('mapLayer');
    if (!b) return;
    b.classList.toggle('on', this.set.overlay !== 'off');
    b.innerHTML = `<span class="ml-ico">◇</span><span class="ml-txt">${this.OVERLAYS[this.set.overlay]}</span>`;
  },

  // ---------- listening to the game ----------
  live(g) { return DD.app && g === DD.app.game && !g.restoring; },
  hook() {
    const P = DD.Game.prototype, F = this;
    const wrap = (name, fn) => { const orig = P[name]; if (!orig) return; P[name] = function (...a) { return F.live(this) ? fn.call(this, orig, a) : orig.apply(this, a); }; };
    wrap('damageDrone', function (orig, a) {
      const d = a[0], before = d.dead ? 0 : Math.max(0, d.hp);
      const r = orig.apply(this, a);
      const dealt = before - Math.max(0, d.dead ? 0 : d.hp);
      if (dealt > 0) F.onDamage(d, dealt);
      return r;
    });
    wrap('killDrone', function (orig, a) {
      const [d, reward, src] = a, was = d.dead, f0 = this.funds;
      const r = orig.apply(this, a);
      if (!was && d.dead && reward) F.onKill(this, d, src, this.funds - f0);
      return r;
    });
    wrap('destroyTower', function (orig, a) {
      const [t, sold] = a;
      const r = orig.apply(this, a);
      if (!sold) { F.addFeed(`<b class="kf-bad">${t.def.name}</b> destroyed`, 'loss'); F.Audio.play('lost'); }
      return r;
    });
    wrap('hitStructure', function (orig, a) {
      const s = a[0], was = { d: s.destroyed, x: s.disabled };
      const r = orig.apply(this, a);
      if (s.kind && s.destroyed && !was.d) { F.addFeed(`<b class="kf-bad">${DD.SITES[s.type].name}</b> has fallen`, 'loss'); F.Audio.play('alarm'); }
      else if (s.kind && s.disabled && !was.x) { F.addFeed(`<b class="kf-warn">${DD.SITES[s.type].name}</b> disabled`, 'loss'); F.Audio.play('alarm'); }
      else F.Audio.play('thud');
      return r;
    });
    wrap('depotBlast', function (orig, a) { F.Audio.play('boom'); return orig.apply(this, a); });
    wrap('cutRoad', function (orig, a) { F.Audio.play('crack'); return orig.apply(this, a); });
    wrap('startWave', function (orig, a) { const p = this.phase, r = orig.apply(this, a); if (p !== 'wave' && this.phase === 'wave') F.Audio.play('horn'); return r; });
    wrap('endWave', function (orig, a) { const r = orig.apply(this, a); if (this.phase !== 'over') F.Audio.play('clear'); return r; });
    wrap('gameOver', function (orig, a) { F.Audio.play('defeat'); return orig.apply(this, a); });
    const ok = (name, snd) => wrap(name, function (orig, a) { const r = orig.apply(this, a); if (r == null) F.Audio.play(snd); return r; });
    ok('buildTower', 'build'); ok('upgrade', 'upgrade'); ok('upgradeDepot', 'upgrade'); ok('sellTower', 'sell');
    ok('buildRoad', 'road'); ok('removeRoad', 'road'); ok('useSupport', 'support');
  },

  onDamage(d, dealt) {
    if (!this.set.dmgNumbers) return;
    const now = performance.now();
    let a = this.acc.get(d);
    if (!a) { a = { sum: 0, t: 0 }; this.acc.set(d, a); }
    a.sum += dealt;
    if (now - a.t < 140 && !d.dead) return; // bundle lasers, flak clouds and fast guns into readable numbers
    if (a.sum >= 1) this.float(d.x + (Math.random() - 0.5) * 8, d.y - 8, Math.round(a.sum), 'dmg', '#f2f5f3');
    a.sum = 0; a.t = now;
  },
  onKill(g, d, src, earned) {
    this.acc.delete(d);
    const big = d.def.boss || d.def.miniBoss;
    this.Audio.play(big ? 'boom' : 'pop');
    if (this.set.dmgNumbers && earned > 0) this.float(d.x, d.y - 14, '+' + earned, 'bounty', '#ffd27a');
    if (!this.set.killFeed) return;
    const who = src && src.def ? `<b style="color:${src.def.color}">${src.def.name}</b>` : '<b>Support</b>';
    this.addFeed(`${who} <span class="kf-arrow">▸</span> ${big ? `<b class="kf-boss">${d.def.name}</b>` : d.def.name}`, (src && src.def ? src.def.name : 'support') + '|' + d.def.name);
  },

  // ---------- damage numbers (drawn on the map canvas) ----------
  float(x, y, text, kind, color) {
    if (this.floaters.length > 80) this.floaters.shift();
    this.floaters.push({ x, y, text, kind, color, born: performance.now() });
  },
  drawFloaters(ctx) {
    if (!this.floaters.length) return;
    const now = performance.now(), LIFE = 750;
    this.floaters = this.floaters.filter(f => now - f.born < LIFE);
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of this.floaters) {
      const p = (now - f.born) / LIFE;
      ctx.globalAlpha = p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
      ctx.font = f.kind === 'bounty' ? '600 11px "Chakra Petch", sans-serif' : '600 9px "Chakra Petch", sans-serif';
      const y = f.y - p * 14;
      ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(5,8,6,0.85)'; ctx.strokeText(f.text, f.x, y);
      ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, y);
    }
    ctx.restore();
  },

  // ---------- kill feed (a small list in the map's top corner) ----------
  addFeed(html, key) {
    if (!this.set.killFeed) return;
    const now = performance.now(), last = this.feed[this.feed.length - 1];
    if (last && last.key === key && key !== 'loss' && now - last.t < 2500) { last.n++; last.t = now; }
    else { this.feed.push({ html, key, n: 1, t: now, loss: key === 'loss' }); if (this.feed.length > 4) this.feed.shift(); }
    this.feedDirty = true;
  },
  drawFeed() {
    const el = document.getElementById('killFeed');
    if (!el) return;
    el.style.display = this.set.killFeed ? '' : 'none';
    const now = performance.now(), before = this.feed.length;
    this.feed = this.feed.filter(f => now - f.t < (f.loss ? 7000 : 4000));
    if (!this.feedDirty && before === this.feed.length) return;
    this.feedDirty = false;
    el.innerHTML = this.feed.map(f => `<div class="${f.loss ? 'kf-loss' : ''}">${f.html}${f.n > 1 ? ` <span class="kf-n">×${f.n}</span>` : ''}</div>`).join('');
  },

  // ---------- overlays (drawn under sites and towers) ----------
  drawOverlay(r, ctx) {
    const mode = this.set.overlay, g = r.g;
    if (mode === 'off' || !g) return;
    const S = DD.Hex.size;
    if (mode === 'supply') {
      const cols = g.map.cols, con = g.connected || [];
      ctx.save();
      for (const t of g.map.tiles) {
        const i = t.r * cols + t.c;
        if (t.road && !con[i]) { // a road that no longer reaches the HQ
          r.hexPath(ctx, t.pos.x, t.pos.y, S - 2); ctx.fillStyle = 'rgba(255,90,90,0.22)'; ctx.fill();
          ctx.strokeStyle = 'rgba(255,90,90,0.55)'; ctx.lineWidth = 1; ctx.stroke();
        } else if (!t.road && !t.site && !t.hq && !t.tower && DD.TERRAIN[t.terrain].build && DD.Network.isSupplied(g, con, t.c, t.r)) {
          r.hexPath(ctx, t.pos.x, t.pos.y, S - 3); ctx.fillStyle = 'rgba(125,255,154,0.10)'; ctx.fill();
          ctx.strokeStyle = 'rgba(125,255,154,0.28)'; ctx.lineWidth = 1; ctx.stroke();
        }
      }
      for (const s of g.map.sites) if (s.kind === 'strat' && !s.destroyed && !s.connected) { // strategic sites that need a road
        r.hexPath(ctx, s.pos ? s.pos.x : DD.Hex.center(s.c, s.r).x, s.pos ? s.pos.y : DD.Hex.center(s.c, s.r).y, S + 1);
        ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(255,194,71,0.8)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
      }
      for (const tw of g.towers) if (!tw.supplied && !tw.noSupply) { ctx.beginPath(); ctx.arc(tw.x, tw.y, 15, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,90,90,0.7)'; ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.restore();
      return;
    }
    // coverage: how many working combat towers reach each hex
    const towers = g.towers.filter(t => t.supplied && !t.wrecked && DD.Towers.isCombat(t));
    const sig = towers.map(t => t.id + ':' + Math.round(t.range) + ':' + Math.round(t.minR || 0)).join(',');
    if (sig !== this.covSig || g !== this.covGame) {
      this.covSig = sig; this.covGame = g;
      this.cov = g.map.tiles.map(t => {
        let n = 0;
        for (const tw of towers) { const dd = Math.hypot(t.pos.x - tw.x, t.pos.y - tw.y); if (dd <= tw.range && dd >= (tw.minR || 0)) n++; }
        return n;
      });
    }
    const RAMP = ['', 'rgba(95,209,255,0.10)', 'rgba(125,255,154,0.16)', 'rgba(255,194,71,0.20)', 'rgba(255,120,70,0.24)'];
    ctx.save();
    g.map.tiles.forEach((t, i) => {
      const n = this.cov[i];
      if (!n) return;
      r.hexPath(ctx, t.pos.x, t.pos.y, S - 1);
      ctx.fillStyle = RAMP[Math.min(4, n)]; ctx.fill();
    });
    ctx.restore();
  },
  // Called every frame by main.js
  frame(g) {
    this.Audio.scan(g);
    if (this.set.overlay !== 'off') this.syncLayerBtnText(g);
    this.drawFeed();
  },
  syncLayerBtnText(g) {
    const b = document.getElementById('mapLayer');
    if (!b || this.set.overlay !== 'supply') return;
    const txt = `Supply ${g.supplyUsed()}/${g.supplyCap()}`;
    if (b.dataset.txt === txt) return;
    b.dataset.txt = txt;
    const el = b.querySelector('.ml-txt'); if (el) el.textContent = txt;
  },
};

// ---------- sound effects: synthesized with Web Audio, no sound files ----------
DD.Fx.Audio = {
  ctx: null, master: null, noise: null, last: {}, voices: 0,
  // minimum gap between two of the same sound (ms), and whether it's combat noise
  RULES: { gun: [45, 1], cannon: [90, 1], missile: [110, 1], rail: [120, 1], kite: [140, 1], pop: [55, 1], boom: [160, 1], thud: [180, 1], crack: [250, 1],
    lost: [300, 0], alarm: [700, 0], horn: [500, 0], clear: [500, 0], defeat: [1000, 0], build: [60, 0], upgrade: [80, 0], sell: [80, 0],
    road: [55, 0], support: [200, 0], tick: [40, 0] },
  init() {
    const start = () => {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
        const n = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate), ch = n.getChannelData(0);
        for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
        this.noise = n;
        this.applyVolume();
      } catch (e) { this.ctx = null; }
    };
    // browsers only allow sound after the player has touched the page
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, start, { capture: true });
    document.addEventListener('visibilitychange', () => { if (!this.ctx) return; if (document.hidden) this.ctx.suspend(); else this.ctx.resume(); });
    this.seen = new WeakSet();
  },
  applyVolume() {
    if (!this.master) return;
    const s = DD.Fx.set, v = s.sound ? Math.pow(s.volume / 100, 2) * 0.9 : 0;
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  },
  // Gunfire, flak and missiles: spot new tracers, shells and projectiles each frame.
  scan(g) {
    if (!this.ctx || !DD.Fx.set.sound || !DD.Fx.set.combatSounds || !DD.Fx.live(g)) return;
    for (const e of g.effects) {
      if (this.seen.has(e)) continue;
      this.seen.add(e);
      if (e.kind === 'tracer' && e.max < 0.1) this.play('gun');
      else if (e.kind === 'shell') this.play('cannon');
      else if (e.kind === 'rail') this.play('rail');
    }
    for (const k of g.kites) { if (this.seen.has(k)) continue; this.seen.add(k); this.play('kite'); }
    for (const p of g.projectiles) { if (this.seen.has(p)) continue; this.seen.add(p); this.play('missile'); }
  },
  play(name) {
    const s = DD.Fx.set, c = this.ctx, rule = this.RULES[name];
    if (!c || !s || !s.sound || !rule || c.state !== 'running') return;
    if (rule[1] && !s.combatSounds) return;
    const now = performance.now();
    if (now - (this.last[name] || 0) < rule[0] || this.voices > 14) return;
    this.last[name] = now;
    try { this[name](c.currentTime); } catch (e) { /* a sound failing never matters */ }
  },
  // building blocks
  env(t, peak, attack, decay) {
    const gn = this.ctx.createGain();
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(peak, t + attack);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    gn.connect(this.master);
    this.voices++;
    setTimeout(() => { this.voices--; }, (attack + decay) * 1000 + 50);
    return gn;
  },
  noiseSrc(t, dur, filterType, f0, f1, q, out) {
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter(); f.type = filterType; f.Q.value = q || 1;
    f.frequency.setValueAtTime(f0, t); if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    src.connect(f); f.connect(out);
    src.start(t, Math.random() * 0.5, dur + 0.05);
  },
  tone(t, type, f0, f1, dur, out) {
    const o = this.ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    o.connect(out); o.start(t); o.stop(t + dur + 0.05);
  },
  // the sounds
  gun(t) { this.noiseSrc(t, 0.05, 'bandpass', 1600 + Math.random() * 600, 0, 1.2, this.env(t, 0.16, 0.002, 0.05)); },
  cannon(t) { const e = this.env(t, 0.22, 0.003, 0.18); this.noiseSrc(t, 0.18, 'lowpass', 900, 200, 0.7, e); this.tone(t, 'sine', 110, 45, 0.16, this.env(t, 0.18, 0.003, 0.15)); },
  rail(t) { this.tone(t, 'sawtooth', 2400, 300, 0.12, this.env(t, 0.07, 0.002, 0.12)); this.noiseSrc(t, 0.3, 'bandpass', 3000, 500, 1.2, this.env(t, 0.2, 0.002, 0.28)); this.tone(t, 'sine', 90, 40, 0.25, this.env(t, 0.16, 0.003, 0.24)); },
  kite(t) { this.tone(t, 'sawtooth', 180, 420, 0.35, this.env(t, 0.035, 0.05, 0.3)); this.noiseSrc(t, 0.3, 'highpass', 2500, 0, 0.7, this.env(t, 0.04, 0.03, 0.27)); },
  missile(t) { this.noiseSrc(t, 0.4, 'bandpass', 350, 2200, 2, this.env(t, 0.12, 0.04, 0.36)); },
  pop(t) { this.tone(t, 'triangle', 380 + Math.random() * 80, 90, 0.11, this.env(t, 0.10, 0.002, 0.1)); this.noiseSrc(t, 0.06, 'highpass', 1500, 0, 0.7, this.env(t, 0.06, 0.001, 0.05)); },
  boom(t) { this.noiseSrc(t, 0.7, 'lowpass', 700, 80, 0.8, this.env(t, 0.42, 0.004, 0.65)); this.tone(t, 'sine', 80, 32, 0.6, this.env(t, 0.32, 0.004, 0.55)); },
  thud(t) { this.tone(t, 'sine', 140, 60, 0.09, this.env(t, 0.12, 0.002, 0.08)); },
  crack(t) { this.noiseSrc(t, 0.25, 'highpass', 900, 300, 0.8, this.env(t, 0.22, 0.002, 0.24)); this.tone(t, 'square', 90, 50, 0.2, this.env(t, 0.06, 0.002, 0.18)); },
  lost(t) { this.boom(t); this.tone(t + 0.05, 'sawtooth', 220, 110, 0.35, this.env(t + 0.05, 0.05, 0.01, 0.33)); },
  alarm(t) { for (let i = 0; i < 2; i++) { this.tone(t + i * 0.22, 'square', 740, 0, 0.16, this.env(t + i * 0.22, 0.06, 0.005, 0.15)); this.tone(t + i * 0.22 + 0.11, 'square', 520, 0, 0.1, this.env(t + i * 0.22 + 0.11, 0.05, 0.005, 0.09)); } },
  horn(t) { const e = this.env(t, 0.12, 0.06, 0.6); this.tone(t, 'sawtooth', 196, 0, 0.66, e); this.tone(t, 'sawtooth', 294, 0, 0.66, e); this.tone(t + 0.25, 'sawtooth', 247, 0, 0.4, this.env(t + 0.25, 0.08, 0.04, 0.38)); },
  clear(t) { [523, 659, 784].forEach((f, i) => this.tone(t + i * 0.09, 'triangle', f, 0, 0.3, this.env(t + i * 0.09, 0.09, 0.005, 0.3))); },
  defeat(t) { [392, 330, 262].forEach((f, i) => this.tone(t + i * 0.22, 'triangle', f, f * 0.97, 0.4, this.env(t + i * 0.22, 0.1, 0.01, 0.4))); },
  build(t) { this.tone(t, 'square', 900, 600, 0.05, this.env(t, 0.05, 0.002, 0.05)); this.thud(t + 0.03); },
  upgrade(t) { this.tone(t, 'triangle', 660, 0, 0.1, this.env(t, 0.08, 0.004, 0.1)); this.tone(t + 0.07, 'triangle', 990, 0, 0.16, this.env(t + 0.07, 0.08, 0.004, 0.16)); },
  sell(t) { this.tone(t, 'triangle', 700, 0, 0.08, this.env(t, 0.07, 0.004, 0.08)); this.tone(t + 0.06, 'triangle', 470, 0, 0.12, this.env(t + 0.06, 0.07, 0.004, 0.12)); },
  road(t) { this.noiseSrc(t, 0.04, 'bandpass', 500, 0, 1.5, this.env(t, 0.07, 0.002, 0.04)); },
  support(t) { this.noiseSrc(t, 0.6, 'bandpass', 2400, 300, 1.5, this.env(t, 0.12, 0.08, 0.5)); },
  tick(t) { this.tone(t, 'sine', 1400, 0, 0.03, this.env(t, 0.04, 0.001, 0.03)); },
};

DD.Fx.load();
