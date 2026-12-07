// ui.js
// Build hotkeys, in DD.TOWERS order, and the tower kinds that take a targeting mode
const TOWER_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
const TARGETED_KINDS = ['gun', 'flak', 'missile', 'rail', 'hangar'];
const AUTO_PICK_SECONDS = 20; // Auto-launch: a sector pick nobody answers is made at random after this long
// Panels, buttons, mouse and keyboard input. Talks to the game only through its methods.

DD.UI = class {
  constructor(app) {
    this.app = app;
    this.state = { tool: null, selected: null, selectedSite: null, hover: null, hoverError: null, hoverInfo: '', hoverTower: null };
    this.$ = (id) => document.getElementById(id);
    this.canvas = this.$('board');
    this.lastPanel = '';
    // Phones held sideways get the rail layout (see "Phone, landscape" in style.css)
    this.compactMQ = window.matchMedia('(orientation: landscape) and (max-height: 520px)');
    // Phones held upright get a zoomed, pannable map with a dock underneath (see "Phone, portrait" in style.css)
    this.portraitMQ = window.matchMedia('(orientation: portrait) and (max-width: 600px)');
    this.bindInput();
  }

  get g() { return this.app.game; }

  // ---------- input ----------
  bindInput() {
    const cv = this.canvas;
    const hexAt = (ev) => {
      const r = cv.getBoundingClientRect();
      const x = (ev.clientX - r.left) * (this.g.width / r.width);
      const y = (ev.clientY - r.top) * (this.g.height / r.height);
      return { ...DD.Hex.fromPixel(x, y), x, y };
    };
    let painting = false;
    // Portrait phones zoom into the map (see layoutView). There a touch is only a tap if it barely moves:
    // dragging one finger pans (or paints, with the road tools) and two fingers pinch-zoom and pan.
    const board = cv.parentElement, pts = new Map();
    let tap = null, gesture = null;
    const local = (ev) => { const b = board.getBoundingClientRect(); return { x: ev.clientX - b.left, y: ev.clientY - b.top }; };
    const pinchInfo = () => {
      const [a, b] = [...pts.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    board.addEventListener('pointerdown', (ev) => {
      if (ev.target !== cv && ev.target !== board) return; // pills, popups and minimap handle their own taps
      this.pointer = ev.pointerType;
      if (ev.button === 2) { this.setTool(null); return; }
      const h = hexAt(ev);
      if (this.view && ev.pointerType !== 'mouse') {
        pts.set(ev.pointerId, local(ev));
        try { board.setPointerCapture(ev.pointerId); } catch (e) { /* fine */ }
        if (pts.size >= 2) { tap = null; painting = false; gesture = { type: 'pinch', ...pinchInfo() }; return; }
        if (this.state.tool === 'road' || this.state.tool === 'bulldoze') { this.click(h.c, h.r, false, h); painting = true; return; }
        tap = { ...local(ev), h };
        return;
      }
      this.click(h.c, h.r, false, h);
      if (this.state.tool === 'road' || this.state.tool === 'bulldoze') { painting = true; board.setPointerCapture(ev.pointerId); }
    });
    board.addEventListener('pointermove', (ev) => {
      if (pts.has(ev.pointerId)) {
        const prevPt = pts.get(ev.pointerId), cur = local(ev);
        pts.set(ev.pointerId, cur);
        if (gesture && gesture.type === 'pinch' && pts.size >= 2) {
          const p = pinchInfo();
          this.panBy(p.x - gesture.x, p.y - gesture.y);
          this.zoomAt(p.x, p.y, this.view.s * p.d / gesture.d);
          Object.assign(gesture, p);
          return;
        }
        if (tap && Math.hypot(cur.x - tap.x, cur.y - tap.y) > 10) { tap = null; gesture = { type: 'pan' }; }
        if (gesture && gesture.type === 'pan') { this.panBy(cur.x - prevPt.x, cur.y - prevPt.y); return; }
        if (tap) return;
      }
      if (ev.target !== cv && ev.target !== board && !painting) return;
      const h = hexAt(ev);
      const prev = this.state.hover;
      this.state.hover = h;
      this.pointer = ev.pointerType;
      this.updateHover();
      if (painting && (!prev || prev.c !== h.c || prev.r !== h.r)) this.click(h.c, h.r, true);
      if (ev.pointerType === 'mouse') this.hoverInspect(h);
    });
    const lift = (ev) => {
      if (pts.has(ev.pointerId)) {
        pts.delete(ev.pointerId);
        if (tap && ev.type === 'pointerup') { const h = tap.h; this.state.hover = h; this.click(h.c, h.r, false, h); }
        tap = null;
        if (pts.size < 2 && gesture && gesture.type === 'pinch') gesture = pts.size ? { type: 'pan' } : null;
        if (!pts.size) gesture = null;
      }
      painting = false;
    };
    board.addEventListener('pointerup', lift);
    board.addEventListener('pointercancel', lift);
    // A touch lifts off the map right after a tap: keep the build preview showing until it's confirmed
    board.addEventListener('pointerleave', () => { this.state.hover = this.state.pending ? { ...this.state.pending } : null; painting = false; if (this.pointer === 'mouse') this.inspect(null); });

    // Minimap and the zoom button (portrait phones)
    const mm = this.$('minimap');
    mm.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const v = this.view;
      if (!v) return;
      const r = mm.getBoundingClientRect(), fx = (ev.clientX - r.left) / r.width, fy = (ev.clientY - r.top) / r.height;
      v.x = v.bw / 2 - fx * v.baseW * v.s; v.y = v.bh / 2 - fy * v.baseH * v.s;
      this.applyView();
    });
    this.$('mapFit').addEventListener('click', () => {
      const v = this.view;
      if (!v) return;
      if (v.s > 1.05) this.zoomAt(v.bw / 2, v.bh / 2, 1);
      else this.zoomAt(v.bw / 2, v.bh / 2, v.fill);
    });
    new ResizeObserver(() => { this.layoutView(false); this.app.render.applyRes(false); }).observe(board);
    cv.addEventListener('contextmenu', (ev) => { ev.preventDefault(); this.setTool(null); });

    document.addEventListener('keydown', (ev) => {
      if (ev.target.tagName === 'INPUT') return;
      const keys = Object.keys(DD.TOWERS), ki = TOWER_KEYS.indexOf(ev.key);
      if (ki >= 0 && ki < keys.length) this.setTool('tower:' + keys[ki]);
      else if (ev.key === 'r' || ev.key === 'R') this.setTool('road');
      else if (ev.key === 'x' || ev.key === 'X') this.setTool('bulldoze');
      else if (ev.key === 'Escape') { this.setTool(null); this.select(null); this.inspect(null); }
      else if (ev.key === ' ') { ev.preventDefault(); this.launch(); }
      else if (ev.key === 'p' || ev.key === 'P') this.app.setSpeed(this.app.speed === 0 ? 1 : 0);
      else if (ev.key === 'q' || ev.key === 'Q') { if (this.modalKind === 'shop') this.closeModal(); else this.openShop(); }
      else if ((ev.key === 'o' || ev.key === 'O') && DD.Fx) DD.Fx.cycleOverlay();
      else if ((ev.key === 't' || ev.key === 'T') && this.state.selected && TARGETED_KINDS.includes(this.state.selected.stats.kind)) {
        const keys = Object.keys(DD.PRIORITIES), t = this.state.selected;
        this.g.setPriority(t, keys[(keys.indexOf(t.priority || 'auto') + 1) % keys.length]);
        this.toast('Targeting: ' + DD.PRIORITIES[t.priority].name);
      }
      else return;
      this.refresh(true);
    });

    // One delegated click handler for every panel button
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b || b.disabled) return;
      const act = b.dataset.act, arg = b.dataset.arg;
      this.action(act, arg);
    });
    this.$('launchBtn').addEventListener('click', () => this.launch());
    // Launch mode, remembered per browser: off (wait for Launch), auto (3s countdown), handsoff (auto + random briefing picks)
    let mode = 'auto';
    try {
      const m = localStorage.getItem('nfz-automode');
      mode = ['off', 'auto', 'handsoff'].includes(m) ? m : (localStorage.getItem('nfz-autoplay') === '0' ? 'off' : 'auto');
    } catch (e) { /* storage blocked: default */ }
    this.autoMode = mode;
    this.app.autoPlay = mode !== 'off';
    this.$('autoMode').value = mode;
    if (this.app.game) this.app.game.autoPlay = this.app.autoPlay;
    this.$('autoMode').addEventListener('change', (ev) => {
      this.autoMode = ev.target.value;
      const on = this.autoMode !== 'off';
      this.app.autoPlay = on;
      if (this.app.game && this.app.game.autoPlay !== on) this.app.game.setAutoPlay(on);
      try { localStorage.setItem('nfz-automode', this.autoMode); } catch (e) { /* fine */ }
      this.handsOffAt = null;
      this.refresh(true);
    });
    this.$('helpBtn').addEventListener('click', () => this.showManual('basics'));
    // Phone rail tabs: Build / Support / Intel / Log (hidden on bigger screens, where every card shows)
    this.$('railTabs').addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b || !b.dataset.pane) return; // the Shop tab opens Requisition instead
      this.$('panel').dataset.pane = b.dataset.pane;
      for (const x of this.$('railTabs').children) if (x.dataset.pane) x.classList.toggle('on', x === b);
    });
    this.$('speed').addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (b) this.app.setSpeed(+b.dataset.speed);
    });
  }

  action(act, arg) {
    const g = this.g;
    let err = null;
    switch (act) {
      case 'tool': this.setTool(this.state.tool === arg ? null : arg); break;
      case 'upgrade': err = g.upgrade(this.state.selected, +arg); break;
      case 'sell': g.sellTower(this.state.selected); this.select(null); break;
      case 'priority': err = g.setPriority(this.state.selected, arg); break;
      case 'rprio': err = g.setRepairPriority(this.state.selected, arg); break;
      case 'clearwreck': err = g.clearWreck(this.state.selected); if (!err) this.select(null); break;
      case 'support': {
        const def = DD.SUPPORTS[arg];
        err = g.canUseSupport(arg);
        if (!err) {
          if (def.target === 'none') err = g.useSupport(arg);
          else this.setTool('support:' + arg);
        }
        break;
      }
      case 'choose': err = g.choose(+arg); if (!err) this.closeModal(); break;
      case 'shop': if (this.modalKind === 'shop') this.closeModal(); else err = this.openShop(); break;
      case 'buy': err = g.buyItem(+arg); if (!err) this.openModal('shop', this.shopHTML(), true); break;
      case 'newrun': this.showStart(); break;
      case 'retry': this.started = true; this.app.newRun(g.seed, g.daily); break;
      case 'start': err = this.startRun(arg); break;
      case 'copyseed': this.copySeed(); break;
      case 'close': if (this.started) this.closeModal(); else this.showStart(); break;
      case 'closeshop': this.closeModal(); break;
      case 'evacuate': err = g.evacuate(this.state.selectedSite); break;
      case 'conscript': err = g.conscript(this.state.selectedSite); break;
      case 'dismantle': err = g.dismantle(this.state.selectedSite); break;
      case 'uninspect': this.inspect(null); break;
      case 'deselect': this.state.selected = null; this.state.selectedSite = null; this.inspect(null); break;
      case 'confirmbuild': { const p = this.state.pending; if (p) { this.click(p.c, p.r, false); return; } break; }
      case 'cancelbuild': this.setPending(null); break;
      case 'manual': this.showManual(arg); break;
      case 'settings': this.showManual('settings'); break;
      case 'overlay': if (DD.Fx) DD.Fx.cycleOverlay(); break;
      case 'depot': err = g.upgradeDepot(this.state.selectedSite); break;
      default: if (DD.Online) err = DD.Online.action(act, arg); // sign-in and leaderboard buttons
    }
    if (err) this.toast(err);
    this.refresh(true);
  }

  // ---------- start screen and seeds ----------
  showStart() {
    const today = DD.todayKey(), daily = DD.dailySeed(today);
    let best = '';
    try { const b = +localStorage.getItem('nfz_daily_' + today); if (b) best = ` · your best today: wave ${b}`; } catch (e) { /* fine */ }
    const pre = this.app.hashSeed || '';
    this.openModal('start', `<div class="start">
      <h2>No-Fly Zone</h2>
      <p class="lead">Hold the airspace for as long as you can. Every run is a new map, a new enemy, and new choices.</p>
      ${DD.Online ? DD.Online.resumeHTML() : ''}
      <button class="start-opt primary" data-act="start" data-arg="daily"><b>Daily run</b><span>${today} · seed ${daily}. Same map, waves and offers for everyone today${best}.</span></button>
      <button class="start-opt" data-act="start" data-arg="random"><b>Random run</b><span>A fresh seed. Share it afterwards so friends can try the same run.</span></button>
      <div class="start-seed"><label for="seedInput">Play a seed</label><div class="seed-row"><input id="seedInput" inputmode="numeric" placeholder="e.g. 482913" value="${pre}"><button data-act="start" data-arg="seed">Play</button></div></div>
      <p class="muted">Same seed + same choices = the same run. <button class="linkish" data-act="manual" data-arg="basics">Field Manual</button></p>
      ${DD.Online ? DD.Online.startHTML() : ''}
    </div>`);
    const input = this.$('seedInput');
    if (input) input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') this.action('start', 'seed'); });
  }

  startRun(kind) {
    let seed, daily = null;
    if (kind === 'daily') { daily = DD.todayKey(); seed = DD.dailySeed(daily); }
    else if (kind === 'seed') {
      const v = (this.$('seedInput') || {}).value || '';
      seed = parseInt(v.replace(/\D/g, ''), 10);
      if (!seed) return 'Type a seed number first';
    } else seed = DD.randomSeed();
    this.started = true;
    this.app.newRun(seed, daily);
    return null;
  }

  shareText() {
    const g = this.g;
    let link = '';
    try { if (/^https?:$/.test(location.protocol)) link = ` ${location.origin}${location.pathname}#seed-${g.seed}`; } catch (e) { /* fine */ }
    return `No-Fly Zone seed ${g.seed}${g.daily ? ` (daily ${g.daily})` : ''}${g.phase === 'over' ? `: I reached wave ${g.wave}` : ''}.${link}`;
  }

  copySeed() {
    const text = this.shareText();
    const done = () => this.toast('Copied: ' + text);
    try { navigator.clipboard.writeText(text).then(done, () => this.toast(text)); } catch (e) { this.toast(text); }
  }

  launch() {
    if (this.g.phase === 'build') this.g.startWave();
    this.refresh(true);
  }

  get compact() { return this.compactMQ.matches || this.portraitMQ.matches; }

  // Touch building is two steps: the first tap previews the tower (ghost + range), then tap ✓ or the same hex again.
  setPending(p) {
    this.state.pending = p;
    if (p) this.state.hover = { ...p };
    this.updateHover();
    this.renderConfirm();
  }

  renderConfirm() {
    const el = this.$('confirm'), p = this.state.pending, tool = this.state.tool, g = this.g;
    if (!p || !tool || !tool.startsWith('tower:') || g.phase === 'over') { el.hidden = true; return; }
    const k = tool.slice(6), def = DD.TOWERS[k];
    const free = g.isFree(k);
    const html = `<span class="cf-name"><i style="background:${def.color}"></i>${def.name} · ${free ? 'FREE' : g.towerCost(k)}</span>
      <button class="cf-no" data-act="cancelbuild" aria-label="Cancel">✕</button><button class="cf-yes" data-act="confirmbuild" aria-label="Build here">✓</button>`;
    if (el._last !== html) { el.innerHTML = html; el._last = html; }
    el.hidden = false;
    const c = DD.Hex.center(p.c, p.r), q = this.mapToBoard(c.x, c.y), A = this.visibleMap();
    const w = el.offsetWidth, h = el.offsetHeight, R = DD.Hex.size * q.k;
    el.style.left = Math.max(A.L + 4, Math.min(A.R - w - 4, q.x - w / 2)) + 'px';
    el.style.top = (q.y - R - h - 6 < A.T + 4 ? q.y + R + 6 : q.y - R - h - 6) + 'px';
  }

  // ---------- portrait zoom and pan ----------
  // The canvas keeps its fit-to-board size in CSS and gets a translate + scale transform on top.
  // Taps still work because hexAt reads the transformed bounding box.
  layoutView(reset) {
    const cv = this.canvas, board = cv.parentElement, g = this.g;
    if (!g) return;
    if (!this.portraitMQ.matches) {
      if (this.view) { this.view = null; cv.style.width = ''; cv.style.transform = ''; this.app.render.setZoomRes(1); }
      return;
    }
    const bw = board.clientWidth, bh = board.clientHeight;
    if (!bw || !bh) return;
    const ar = g.width / g.height, baseW = Math.min(bw, bh * ar), baseH = baseW / ar;
    const fill = Math.max(1, Math.min(4, Math.max(2.2, bh / baseH))); // default zoom: hexes about 30px or more
    cv.style.width = baseW + 'px';
    const old = this.view;
    this.view = { s: fill, x: 0, y: 0, ...(old && !reset ? { s: old.s, x: old.x, y: old.y } : {}), bw, bh, baseW, baseH, fill };
    this.app.render.setZoomRes(fill);
    if (!old || reset) { const hq = DD.Hex.center(g.map.hq.c, g.map.hq.r); this.centerOn(hq.x, hq.y); }
    else this.applyView();
  }

  centerOn(mx, my) {
    const v = this.view, k = v.baseW / this.g.width * v.s;
    v.x = v.bw / 2 - mx * k; v.y = v.bh / 2 - my * k;
    this.applyView();
  }

  applyView() {
    const v = this.view;
    if (!v) return;
    const W = v.baseW * v.s, H = v.baseH * v.s;
    v.x = W <= v.bw ? (v.bw - W) / 2 : Math.min(0, Math.max(v.bw - W, v.x));
    v.y = H <= v.bh ? (v.bh - H) / 2 : Math.min(0, Math.max(v.bh - H, v.y));
    this.canvas.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
    this.drawMinimap();
    this.renderInspect();
    this.renderConfirm();
  }

  panBy(dx, dy) { if (this.view) { this.view.x += dx; this.view.y += dy; this.applyView(); } }

  zoomAt(px, py, ns) {
    const v = this.view;
    if (!v) return;
    ns = Math.max(1, Math.min(4, ns));
    v.x = px - (px - v.x) * ns / v.s; v.y = py - (py - v.y) * ns / v.s; v.s = ns;
    this.applyView();
  }

  // Keep a tapped tower or site visible above the bottom sheet
  revealAt(c, r) {
    const v = this.view;
    if (!v) return;
    const p = DD.Hex.center(c, r), k = v.baseW / this.g.width * v.s, y = v.y + p.y * k;
    if (y > v.bh * 0.35) { v.y -= y - v.bh * 0.3; this.applyView(); }
  }

  drawMinimap() {
    const mm = this.$('minimap'), v = this.view;
    if (!v || v.s < 1.05) { mm.classList.remove('on'); return; }
    mm.classList.add('on');
    const w = mm.clientWidth, h = mm.clientHeight, d = 2;
    if (!w) return;
    if (mm.width !== w * d) { mm.width = w * d; mm.height = h * d; }
    const ctx = mm.getContext('2d');
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = '#070b09'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(this.canvas, 0, 0, w, h);
    const W = v.baseW * v.s, H = v.baseH * v.s;
    ctx.strokeStyle = '#7dff9a'; ctx.lineWidth = 1.5;
    ctx.strokeRect(-v.x / W * w + 1, -v.y / H * h + 1, Math.min(1, v.bw / W) * w - 2, Math.min(1, v.bh / H) * h - 2);
  }

  // Map position -> pixels inside the board, wherever the canvas sits or however it is zoomed
  mapToBoard(px, py) {
    const cv = this.canvas, r = cv.getBoundingClientRect(), b = cv.parentElement.getBoundingClientRect();
    return { x: r.left - b.left + px * r.width / this.g.width, y: r.top - b.top + py * r.height / this.g.height, k: r.height / this.g.height };
  }

  // The part of the board where the map shows (the canvas can be centred, or zoomed past the board's edges)
  visibleMap() {
    const g = this.g, b = this.canvas.parentElement, a = this.mapToBoard(0, 0), z = this.mapToBoard(g.width, g.height);
    return { L: Math.max(0, a.x), T: Math.max(0, a.y), R: Math.min(b.clientWidth, z.x), B: Math.min(b.clientHeight, z.y) };
  }

  setTool(tool) {
    this.state.tool = tool;
    this.state.pending = null;
    this.updateHover();
    this.refresh(true);
  }

  select(t) {
    this.state.selected = t;
    this.state.selectedSite = null;
    this.refresh(true);
  }

  // Mouse: the info popup follows the cursor and disappears when it moves off. Touch: tap to show.
  hoverInspect(h) {
    const g = this.g;
    let target = null;
    if (!this.state.tool && g.inside(h.c, h.r)) {
      const d = g.drones.find(d => !d.dead && Math.hypot(d.x - h.x, d.y - h.y) < 16);
      const tile = g.tile(h.c, h.r);
      if (d) target = { kind: 'drone', drone: d };
      else if (tile.tower || tile.site || tile.hq || tile.crater) target = { kind: 'tile', c: h.c, r: h.r };
    }
    const cur = this.state.inspect;
    const same = (!cur && !target) || (cur && target && cur.kind === target.kind && cur.drone === target.drone && cur.c === target.c && cur.r === target.r);
    if (!same) this.inspect(target);
  }

  click(c, r, dragging, px) {
    const g = this.g, tool = this.state.tool;
    const mouse = this.pointer === 'mouse';
    if (!tool && px && !mouse) {
      // A drone under the cursor wins: inspect it
      const d = g.drones.find(d => !d.dead && Math.hypot(d.x - px.x, d.y - px.y) < 16);
      if (d) { this.inspect({ kind: 'drone', drone: d }); return; }
    }
    if (!g.inside(c, r)) { this.inspect(null); return; }
    let err = null;
    if (!tool) {
      const tile = g.tile(c, r);
      if (!mouse) {
        const same = this.state.inspect && this.state.inspect.c === c && this.state.inspect.r === r;
        if (same) { this.inspect(null); return; } // tap again to close
        // Phones sideways: towers and sites open the side sheet instead, so skip the popup over the map
        if (!(this.compact && (tile.tower || tile.site || tile.hq))) this.inspect({ kind: 'tile', c, r });
      }
      if (tile.tower || tile.site || tile.hq) this.revealAt(c, r);
      if (tile.tower) { this.select(tile.tower); return; }
      this.state.selected = null;
      this.state.selectedSite = tile.site || (tile.hq ? 'hq' : null);
      this.refresh(true);
      return;
    }
    this.inspect(null);
    if (tool.startsWith('tower:')) {
      const p = this.state.pending;
      if (!mouse && !dragging && (!p || p.c !== c || p.r !== r)) {
        err = g.canBuildTower(tool.slice(6), c, r);
        this.setPending(err && err !== 'Not enough funds' ? null : { c, r });
        if (err) this.toast(err);
        this.refresh(true);
        return;
      }
      err = g.buildTower(tool.slice(6), c, r);
      this.setPending(null);
    } else if (tool === 'road') {
      const t = g.tile(c, r);
      if (dragging && t.road) return;
      err = g.buildRoad(c, r);
      if (err && dragging) err = null; // don't spam errors while painting
    } else if (tool === 'bulldoze') {
      const t = g.tile(c, r);
      if (t.tower && !dragging) { this.select(t.tower); this.setTool(null); return; }
      err = g.removeRoad(c, r);
      if (dragging) err = null;
    } else if (tool.startsWith('support:')) {
      err = g.useSupport(tool.slice(8), c, r);
      if (!err) this.setTool(null);
    }
    if (err) this.toast(err);
    this.updateHover();
    this.refresh(true);
  }

  updateHover() {
    const s = this.state, g = this.g, h = s.hover;
    s.hoverError = null; s.hoverInfo = ''; s.hoverTower = null;
    if (!h || !g.inside(h.c, h.r)) return;
    const tile = g.tile(h.c, h.r);
    s.hoverTower = tile.tower;
    const tool = s.tool;
    if (!tool) return;
    if (tool.startsWith('tower:')) {
      s.hoverError = g.canBuildTower(tool.slice(6), h.c, h.r);
      if (tile.terrain === 'forest' && DD.TERRAIN.forest.build && !tile.tower && !tile.road && !tile.site && !tile.hq) s.hoverInfo = `${g.towerCost(tool.slice(6), h.c, h.r)} funds (forest +${Math.round((DD.CONFIG.forestBuildMul - 1) * 100)}%)`;
    }
    else if (tool === 'road') {
      s.hoverError = tile.road ? 'Road' : g.canBuildRoad(h.c, h.r);
      if (!tile.road && DD.CONFIG.roadCost[tile.terrain]) s.hoverInfo = `${g.roadCost(tile)} funds`;
    } else if (tool === 'bulldoze') { s.hoverError = tile.road ? null : 'No road'; if (tile.road) s.hoverInfo = `refund ${g.roadRefund(tile)}`; }
  }

  toast(msg) {
    const el = this.$('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.hidden = true; }, 1600);
  }

  // ---------- panels ----------
  refresh(force) {
    const now = performance.now();
    if (!force && now - (this.lastRefresh || 0) < 200) return;
    this.lastRefresh = now;
    this.renderStats();
    this.renderTools();
    this.renderSelection();
    this.renderSupports();
    this.renderIntel();
    this.renderLog();
    this.renderModalState();
    this.renderInspect();
    this.renderConfirm();
    this.drawMinimap();
    this.handsOff();
  }

  // Hands-off mode: picks a random sector straight away, and launches wave 1 after a short pause.
  // Auto-launch mode: a sector pick left alone for AUTO_PICK_SECONDS gets picked at random too, so an unattended game keeps going.
  // Everything goes through the normal game actions, so replays and the leaderboard work the same.
  handsOff() {
    const g = this.g;
    const choosing = g.phase === 'choice' && String(this.modalKind).startsWith('choice:') && g.wave > 0; // never the commander pick
    const want = this.started && this.app.speed > 0 && this.modalKind !== 'shop' &&
      ((this.autoMode === 'handsoff' && (choosing || (g.phase === 'build' && g.wave === 0))) || (this.autoMode === 'auto' && choosing));
    const key = want ? `${this.autoMode}:${g.phase}:${g.wave}:${g.pending.length}` : null;
    if (!want) { this.handsOffAt = null; return; }
    const now = performance.now();
    if (this.handsOffKey !== key || this.handsOffAt == null) {
      this.handsOffKey = key;
      this.handsOffAt = now + (g.phase === 'build' ? DD.CONFIG.autoLaunchDelay * 1000 : this.autoMode === 'handsoff' ? 0 : AUTO_PICK_SECONDS * 1000);
      return;
    }
    if (now < this.handsOffAt) {
      const el = document.getElementById('autoPickLeft');
      if (el) el.textContent = Math.ceil((this.handsOffAt - now) / 1000);
      return;
    }
    this.handsOffAt = null;
    if (g.phase === 'build') { g.startWave(); this.refresh(true); return; }
    const ch = g.pending[0];
    const order = ch.options.map((o, i) => i);
    for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
    for (const i of order) if (!g.choose(i)) { this.closeModal(); this.toast(`Auto-picked: ${ch.options[i].label}`); break; }
    this.refresh(true);
  }

  // ---------- Requisition shop ----------
  openShop() {
    const g = this.g;
    if (!this.started || ['start', 'restore'].includes(this.modalKind)) return null;
    if (g.phase !== 'build') return 'Requisition opens between waves';
    this.openModal('shop', this.shopHTML(), true);
    return null;
  }
  shopHTML() {
    const g = this.g, C = DD.CONFIG;
    const nextRestock = (g.shop.n + 1) * C.shopEvery;
    const kindName = { doctrine: 'Doctrine', mutation: 'Tower mutation', service: 'Service' };
    const cards = g.shop.items.map((s, i) => {
      const it = g.shopItem(i), err = g.buyError(i);
      return `<button class="ccard shop-card ${s.sold ? 'sold' : ''}" data-act="buy" data-arg="${i}" ${err ? 'disabled' : ''}>
        <span class="eyebrow">${kindName[it.kind]}${it.tower ? ' · ' + DD.TOWERS[it.tower].name : ''}</span>
        <b>${it.name}</b><span class="perk">${it.desc}</span>
        <span class="price ${err === 'Not enough funds' ? 'bad-txt' : ''}">${s.sold ? 'Bought' : it.price + ' funds'}</span></button>`;
    }).join('');
    const owned = g.owned.map(id => DD.SHOP.find(x => x.id === id).name).join(', ');
    return `<div class="choice-head"><span class="eyebrow">Requisition · ${Math.floor(g.funds)} funds</span><h2>Requisition</h2>
      <p>Spend funds on upgrades for the whole run. New stock after wave ${nextRestock}. The game is held while this is open.</p></div>
      <div class="choice-grid n${Math.min(4, g.shop.items.length)}">${cards}</div>
      ${owned ? `<p class="muted shop-owned">In service: ${owned}</p>` : ''}
      <div class="row-btns"><button class="big-btn" data-act="closeshop">Back to the map</button></div>`;
  }

  // ---------- click-to-inspect popup on the map ----------
  inspect(target) {
    this.state.inspect = target;
    this.renderInspect(true);
  }

  renderInspect() {
    const el = this.$('inspect'), ins = this.state.inspect, g = this.g;
    if (!ins || (ins.kind === 'drone' && ins.drone.dead) || g.phase === 'over') {
      if (ins && ins.kind === 'drone') this.state.inspect = null;
      el.hidden = true; el._last = null; return;
    }
    const html = ins.kind === 'drone' ? this.droneInfo(ins.drone) : this.tileInfo(g.tile(ins.c, ins.r));
    const hover = this.pointer === 'mouse';
    el.classList.toggle('hover', hover);
    if (el._last !== html) { el.innerHTML = html + (hover ? '' : '<button class="x" data-act="uninspect" aria-label="Close">✕</button>'); el._last = html; }
    el.hidden = false;
    // Position next to the thing, flipped to stay inside the map
    const p = ins.kind === 'drone' ? ins.drone : DD.Hex.center(ins.c, ins.r);
    const q = this.mapToBoard(p.x, p.y), A = this.visibleMap(), w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(A.L + 6, Math.min(A.R - w - 6, q.x - w / 2)) + 'px';
    el.style.top = (q.y > (A.T + A.B) / 2 ? Math.max(A.T + 6, q.y - h - 22) : Math.min(A.B - h - 6, q.y + 22)) + 'px';
  }

  tileInfo(t) {
    const g = this.g, C = DD.CONFIG, row = (k, v) => `<div class="irow"><span>${k}</span><b>${v}</b></div>`;
    const terrain = DD.TERRAIN[t.terrain];
    if (t.hq) {
      return `<h4>HQ</h4><div class="ikind">Command post · supply source</div>
        <p>Supply flows from here along your roads. Drones don't target it.</p>
        ${row('Supply', `${g.supplyUsed()}/${g.supplyCap()}`)}
        <p class="inote">Need more supply? Place Field Depots next to your roads.</p>`;
    }
    if (t.site) {
      const s = t.site, def = DD.SITES[s.type];
      let status;
      if (s.kind === 'civ') status = s.destroyed ? '<b class="bad-txt">Destroyed</b>' : `<b>${Math.ceil(s.hp)}/${s.maxHp} HP</b>`;
      else if (s.disabled) status = '<b class="bad-txt">Disabled</b>';
      else if (s.offlineWaves > 0) status = `<b class="warn-txt">Offline ${s.offlineWaves} wave(s)</b>`;
      else status = `<b>${Math.ceil(s.hp)}/${s.maxHp} HP</b>`;
      const conn = s.kind === 'strat' ? row('Road link', s.connected ? '<span style="color:var(--accent)">Connected</span>' : '<span class="warn-txt">Not connected</span>') : '';
      const bonus = s.kind === 'strat' ? `<p><b>Bonus:</b> ${def.desc}${s.connected ? '' : ' (needs a road to the HQ)'}</p>` : def.fundsPerWave ? `<p><b>Bonus:</b> +${def.fundsPerWave} funds per wave while standing.</p>` : '';
      const lvl = s.type === 'depot' ? row('Upgrades', `${s.level || 0}/${C.depotUpgrades.length}`) : '';
      return `<h4>${def.name}</h4><div class="ikind">${s.kind === 'civ' ? 'Civilian site · must protect' : 'Strategic site'}</div>
        <p>${def.about || ''}</p><div class="irow"><span>Status</span>${status}</div>${conn}${lvl}${bonus}
        <p class="inote">Targeted by ${def.targetedBy}.</p>
        ${s.kind === 'strat' && s.disabled ? '<p class="inote">Use Engineers to bring it back.</p>' : ''}${s.type === 'depot' ? '<p class="inote">Buy depot upgrades in the side panel.</p>' : ''}`;
    }
    if (t.tower) {
      const tw = t.tower, def = tw.def;
      if (tw.wrecked) return `<h4>${def.name} (wreck)</h4><div class="ikind">${def.role}</div><p>Destroyed by drones. Engineer crews can rebuild it with its upgrades intact, or you can clear it for scrap.</p>`;
      const path = tw.path === null ? 'No upgrades yet' : `${def.paths[tw.path].name}, tier ${tw.level}`;
      const rec = g.stats.towers[tw.id];
      return `<h4>${def.name}</h4><div class="ikind">${def.role}</div><p>${def.desc}</p>
        ${row('Status', tw.supplied ? '<span style="color:var(--accent)">Supplied</span>' : '<span class="bad-txt">No supply</span>')}
        ${row('HP', `${Math.ceil(tw.hp)}/${tw.maxHp}`)}${row('Range', `${Math.round(tw.range / g.U * 10) / 10} hexes`)}${row('Upgrades', path)}
        ${rec ? row('Damage dealt', Math.round(rec.dmg).toLocaleString()) + row('Kills', rec.kills.toLocaleString()) : ''}
        ${(tw.buffs || []).length ? `<div class="ibuffs">${tw.buffs.map(([txt, good]) => `<div class="${good ? 'good-txt' : 'bad-txt'}">${good ? '▲' : '▼'} ${txt}</div>`).join('')}</div>` : ''}
        <p class="inote">Upgrades, stats and selling are in the side panel.</p>`;
    }
    const edge = { N: t.r === 0, S: t.r === g.map.rows - 1, W: t.c === 0, E: t.c === g.map.cols - 1 }[g.map.edge];
    const terrainLine = `${terrain.name}${t.terrain === 'hills' ? ` · towers here get +${C.hillsRangeBonus} range` : ''}`;
    if (t.crater) {
      return `<h4>Cut road</h4><div class="ikind">${terrainLine}</div><p>A Termite blew this road apart. Anything that relied on it may have lost supply.</p>
        <p class="inote">Rebuild it with the road tool (${g.roadCost(t)} funds) or send Engineers.</p>`;
    }
    if (t.road) {
      const on = g.connected[t.r * g.map.cols + t.c];
      return `<h4>Road</h4><div class="ikind">${terrainLine}</div>
        ${row('Network', on ? '<span style="color:var(--accent)">Connected to HQ</span>' : '<span class="warn-txt">Not connected</span>')}
        <p>Towers touching this road ${on ? 'get supply' : "won't get supply until it links back to the HQ"}.</p>
        <p class="inote">Termites hunt for the road hex that cuts off the most. Loops make you harder to cut.</p>`;
    }
    const supplied = DD.Network.isSupplied(g, g.connected, t.c, t.r);
    const effect = { plains: 'Open ground. Nothing special.', forest: `Woodland. Towers cost ${Math.round((C.forestBuildMul - 1) * 100)}% more to build here, and roads cost a bit more.`, hills: `High ground. Towers here get +${C.hillsRangeBonus} range. Roads cost the most.`, water: "Lakes and rivers. You can't build here, but drones fly straight over.", rubble: "Wreckage from earlier fighting. Nothing can be built here, not even roads. Drones fly straight over." }[t.terrain];
    return `<h4>${terrain.name}</h4><div class="ikind">Empty hex${edge ? ' · <span class="bad-txt">on the attack edge</span>' : ''}</div><p>${effect}</p>
      ${terrain.build ? row('Road cost', `${g.roadCost(t)} funds`) + row('Tower here', supplied ? '<span style="color:var(--accent)">Would be supplied</span>' : '<span class="warn-txt">Needs a road next to it</span>') : ''}`;
  }

  droneInfo(d) {
    const g = this.g, def = d.def;
    const tgt = d.tgt;
    let heading = 'Searching';
    if (d.spoofUntil > g.time) heading = '<span style="color:#c69bff">Spoofed, flying off course</span>';
    else if (tgt && tgt.type === 'site') heading = DD.SITES[tgt.site.type].name;
    else if (tgt && tgt.type === 'tower') heading = tgt.tower.def.name;
    else if (tgt && tgt.type === 'road') heading = 'A road hex (to cut it)';
    else if (tgt && tgt.exit) heading = 'Scouting, then leaving';
    const row = (k, v) => `<div class="irow"><span>${k}</span><b>${v}</b></div>`;
    return `<h4 style="color:${def.color}">${def.name}</h4><div class="ikind">${def.role} · ${def.frame === 'rotor' ? 'rotorcraft' : 'fixed-wing'}, ${def.size}</div>
      ${row('HP', `${Math.ceil(d.hp)}/${d.maxHp}`)}${row('Evasion', Math.round(g.droneEvasion(d) * 100) + '%')}${def.armor ? row('Armor', `-${def.armor} per hit`) : ''}${row('Speed', `${def.speed} hex/s`)}${row('Target', heading)}`;
  }

  setHTML(id, html) {
    const el = this.$(id);
    if (el._last !== html) { el.innerHTML = html; el._last = html; }
  }

  renderStats() {
    const g = this.g;
    const civs = g.map.sites.filter(s => s.kind === 'civ');
    const alive = civs.filter(s => !s.destroyed).length;
    const used = g.supplyUsed(), cap = g.supplyCap();
    this.setHTML('stats', `
      <div class="stat wave"><b>${g.wave}</b><span>Wave</span></div>
      <div class="stat funds"><b>${Math.floor(g.funds)}</b><span>Funds</span></div>
      <div class="stat supply ${used >= cap ? 'bad' : ''}"><b>${used}/${cap}</b><span>Supply</span></div>
      <div class="stat ${alive <= 1 ? 'bad' : ''}"><b>${alive}/${civs.length}</b><span>Civilian sites</span><span class="short">Civ</span></div>
      <div class="stat kills"><b>${g.kills}</b><span>Kills</span></div>${g.mods.night && g.phase === 'wave' ? '<div class="stat bad" title="Night wave: every tower -20% accuracy, bounties x2"><b>Night</b><span>-20% acc</span></div>' : ''}`);
    const btn = this.$('launchBtn');
    if (g.phase === 'build') {
      btn.disabled = false;
      const hoLeft = g.buildTimer === null && this.handsOffAt && g.wave === 0 ? (this.handsOffAt - performance.now()) / 1000 : null;
      btn.textContent = g.buildTimer !== null ? `Launch wave ${g.wave + 1} (${Math.ceil(g.buildTimer)}s)` : hoLeft > 0 ? `Launch wave 1 (${Math.ceil(hoLeft)}s)` : `Launch wave ${g.wave + 1}`;
    } else {
      btn.disabled = true;
      btn.textContent = g.phase === 'wave' ? `Wave ${g.wave} in progress` : g.phase === 'choice' ? 'Make your choice' : 'Run over';
    }
    for (const sb of [this.$('shopBtn'), this.$('shopTab')]) {
      sb.disabled = g.phase !== 'build';
      const fresh = g.shop.items.some((s, i) => !s.sold && !g.buyError(i));
      sb.classList.toggle('fresh', fresh);
      sb.title = g.phase === 'build' ? 'Requisition: spend funds on doctrines, tower mutations and services (Q)' : 'Requisition opens between waves';
    }
    for (const b of this.$('speed').children) b.classList.toggle('on', +b.dataset.speed === this.app.speed);
  }

  renderTools() {
    const g = this.g, tool = this.state.tool;
    // Support towers (no guns of their own) get a divider ahead of the first one. data.js lists them after the combat towers.
    const SUPPORT_KINDS = ['jammer', 'support', 'repair', 'depot'];
    let splitDone = false;
    const towerBtns = Object.entries(DD.TOWERS).map(([k, d], i) => {
      const split = !splitDone && SUPPORT_KINDS.includes(d.kind) ? (splitDone = true, '<div class="tool-split" role="separator"><span>Support</span></div>') : '';
      const free = g.isFree(k);
      const cost = g.towerCost(k), sup = g.towerSupply(k);
      const poor = !free && g.funds < cost;
      return split + `<button class="tool ${tool === 'tower:' + k ? 'on' : ''} ${poor ? 'poor' : ''}" data-act="tool" data-arg="tower:${k}" title="${d.role}. ${d.desc}${d.good ? `\nGood vs: ${d.good}\nWeak vs: ${d.bad}` : ''} (key ${TOWER_KEYS[i]})">
        <span class="dot" style="background:${d.color}"></span><span class="nm">${d.name}</span>
        <span class="meta ${(cost !== d.cost && d.kind !== 'depot') || sup !== d.supply ? 'mod' : ''}">${free ? 'FREE' : cost} · ${d.kind === 'depot' ? `+${DD.CONFIG.fieldDepot.supply} supply` : sup + ' supply'}</span></button>`;
    }).join('');
    this.setHTML('tools', `
      <button class="tool ${tool === 'road' ? 'on' : ''}" data-act="tool" data-arg="road" title="Build roads (R). Drag to paint.">
        <span class="dot" style="background:#d8c59a"></span><span class="nm">Road</span><span class="meta">${g.roadCost({ terrain: 'plains' })}-${g.roadCost({ terrain: 'hills' })} per hex</span></button>
      <button class="tool ${tool === 'bulldoze' ? 'on' : ''}" data-act="tool" data-arg="bulldoze" title="Remove roads (X)">
        <span class="dot" style="background:#6d6350"></span><span class="nm">Remove road</span><span class="meta">refunds cost</span></button>
      ${towerBtns}`);
  }

  renderSelection() {
    const html = this.selectionHTML(), s = this.state;
    const open = !!(s.selected || s.selectedSite) && !s.tool;
    document.body.classList.toggle('sel-open', open);
    this.setHTML('selCard', (open ? '<button class="sheet-x" data-act="deselect" aria-label="Close">✕</button>' : '') + html);
  }

  selectionHTML() {
    const g = this.g, t = this.state.selected;
    if (t && t.dead) this.state.selected = null;
    if (this.state.selected) return this.towerPanel(this.state.selected);
    const s = this.state.selectedSite;
    if (s === 'hq') {
      return `<div class="sel-head"><h3>HQ</h3></div><p class="hint">Your supply source. Roads that connect back here carry supply to towers and sites. Drones don't target it.</p>
        <p class="hint" style="margin-top:6px">Supply ${g.supplyUsed()}/${g.supplyCap()}. To raise the cap, place <b>Field Depots</b> (Build panel) next to a connected road, or connect and upgrade the map's Supply Depot.</p>`;
    }
    if (s) {
      const def = DD.SITES[s.type];
      const status = s.kind === 'civ'
        ? (s.destroyed ? '<span class="bad-txt">Destroyed</span>' : `HP ${Math.ceil(s.hp)}/${s.maxHp}`)
        : (s.disabled ? '<span class="bad-txt">Disabled: use Engineers</span>' : s.offlineWaves > 0 ? `<span class="warn-txt">Offline for ${s.offlineWaves} more wave(s)</span>` : s.connected ? `HP ${Math.ceil(s.hp)}/${s.maxHp} · <span style="color:var(--accent)">Connected</span>` : `HP ${Math.ceil(s.hp)}/${s.maxHp} · <span class="warn-txt">Not connected: build a road to it</span>`);
      return `<div class="sel-head"><h3>${def.name}</h3></div>
        <div class="sel-role">${s.kind === 'civ' ? 'Civilian site. Lose them all and the run ends.' : 'Strategic site'}</div>
        <p class="hint">${status}</p>${def.desc ? `<p class="hint" style="margin-top:6px">${def.desc}</p>` : ''}${s.type === 'depot' && !s.destroyed ? this.depotPanel(s) : ''}${def.fundsPerWave ? `<p class="hint">+${def.fundsPerWave} funds per wave while standing.</p>` : ''}${this.toughPanel(s)}`;
    }
    return `<h2>Selected</h2><p class="hint">Hover over anything on the map, including drones, to see what it is (tap on touch screens). Click a tower or site to show its details and upgrades here. Towers only fire when they touch a road connected to your HQ.</p>`;
  }

  // Tough calls: standing between-wave actions on sites
  toughPanel(s) {
    const g = this.g;
    if (s.destroyed) return s.evacuated ? '<p class="hint">Evacuated. Its people are safe, and the site is gone for good.</p>' : '';
    const between = g.phase === 'build';
    const btn = (act, label, sub, err) => `<button class="tough" data-act="${act}" ${err ? 'disabled' : ''}><b>${label}</b><span>${err || sub}</span></button>`;
    let rows = '';
    if (s.kind === 'civ') {
      const v = g.evacuateValue(s), last = g.map.sites.filter(o => o.kind === 'civ' && !o.destroyed).length <= 1;
      const cost = g.conscriptCost(s);
      rows += btn('evacuate', `Evacuate · +${v.funds} funds, +${v.supply} supply`, 'Pays more the healthier it is. The site is gone for good, but it no longer counts toward losing.',
        !between ? 'Only between waves' : last ? "Can't evacuate your last civilian site" : null);
      rows += btn('conscript', `Conscript workers · +${DD.CONFIG.conscript.funds} funds`, `Costs ${cost} max HP for the rest of the run. Once per wave.`,
        !between ? 'Only between waves' : s.conscriptWave === g.wave ? 'Already done this wave' : s.hp <= cost ? 'Too damaged' : null);
    } else {
      const v = g.dismantleValue(s), loss = g.dismantleLoss(s);
      rows += btn('dismantle', `Dismantle · +${v} funds`, 'Tear it down for parts. Its bonus is gone for good.',
        !between ? 'Only between waves' : g.supplyUsed() > g.supplyCap() - loss ? 'Your towers need its supply' : null);
    }
    return `<div class="tough-calls"><h4>Tough calls</h4>${rows}</div>`;
  }

  depotPanel(s) {
    const g = this.g, lvl = s.level || 0;
    const tiers = DD.CONFIG.depotUpgrades.map((t, i) => {
      const owned = i < lvl, next = i === lvl;
      let btn = '';
      if (next) { const info = g.depotUpgradeInfo(s); btn = `<button data-act="depot" ${info.error ? 'disabled' : ''}>${info.error && info.error !== 'Not enough funds' ? info.error : 'Buy ' + t.cost}</button>`; }
      return `<div class="tier ${owned ? 'owned' : ''}"><b>${i + 1}. ${t.name}${owned ? ' ✓' : ''}</b><p>+${t.perField || 0} supply for every working Field Depot${!next && !owned ? ` (${t.cost})` : ''}</p>${btn}</div>`;
    }).join('');
    const n = g.fieldDepotCount(), b = g.fieldDepotBonus();
    return `<div style="margin-top:8px">${tiers}</div><p class="hint">Upgrades only count while this depot is connected and not disabled.${n ? ` Right now your ${n} Field Depot${n === 1 ? '' : 's'} get${n === 1 ? 's' : ''} +${b} each from it (+${n * b} supply).` : ''}</p>`;
  }

  towerPanel(t) {
    const g = this.g, s = t.stats, def = t.def;
    const fmt = (n) => (Math.round(n * 10) / 10).toString();
    if (t.wrecked) {
      const posts = g.towers.some(o => o.stats.kind === 'repair' && !o.wrecked);
      return `<div class="sel-head"><h3>${def.name} (wreck)</h3><span style="color:${def.color}">●</span></div>
        <p class="bad-txt">Destroyed. ${t.rebuild > 0 ? `Engineers are rebuilding it.` : posts ? 'An Engineer crew will rebuild it once a road reaches it and it is next on their list.' : 'Build an Engineer Post to rebuild it, or use the Engineers support.'}</p>
        <p class="hint">Rebuilt towers keep their upgrades. They come back at 1 HP and get repaired from there. A wreck still takes up its supply until you clear it.</p>
        <div class="row-btns"><button data-act="clearwreck">Clear wreck · +${Math.round(t.invested * DD.CONFIG.wreckScrap)} scrap</button></div>`;
    }
    let stats;
    const hpRow = `<div><span>HP</span><b>${Math.ceil(t.hp)}/${t.maxHp}</b></div>`;
    if (s.kind === 'depot') {
      stats = `<div><span>Supply</span><b>${t.supplied ? '+' + (DD.CONFIG.fieldDepot.supply + g.fieldDepotBonus()) : 'none (no road)'}</b></div>${hpRow}`;
    } else if (s.kind === 'repair') {
      const R = s.repair, busy = g.crews.filter(c => c.post === t && c.job).length;
      stats = `<div><span>Crews</span><b>${R.crews} (${busy} busy)</b></div><div><span>Repair</span><b>${R.rate} HP/s</b></div><div><span>Rebuild</span><b>${R.rebuild ? R.rebuild + 's' : 'instant'}</b></div><div><span>Speed</span><b>${R.speed} hex/s</b></div>${hpRow}`;
    } else if (s.kind === 'support') {
      const a = s.aura || {}, pct = (n) => Math.round(n * 100) + '%';
      const bits = [a.rate > 1 ? `+${pct(a.rate - 1)} fire rate` : '', a.dmg > 1 ? `+${pct(a.dmg - 1)} damage` : '', a.range ? `+${a.range} range` : '', a.acc ? `+${pct(a.acc)} accuracy` : '',
        a.crit ? `${pct(a.crit.chance)} crits x${a.crit.mult}${a.crit.slow ? ', slow' : ''}${a.crit.mark ? ', mark' : ''}${a.crit.stun ? ', stun' : ''}` : ''].filter(Boolean).join(' · ');
      const served = g.towers.filter(o => o !== t && !o.wrecked && DD.Towers.isCombat(o) && Math.hypot(o.x - t.x, o.y - t.y) <= t.range).length;
      stats = `<div><span>Aura range</span><b>${fmt(t.range / g.U)}</b></div><div><span>Towers in range</span><b>${served}</b></div>${hpRow}<div style="grid-column:1/-1"><span>Gives</span><b>${bits}</b></div>`;
    } else if (s.kind === 'jammer') {
      stats = `<div><span>Range</span><b>${fmt(t.range / g.U)}</b></div><div><span>Slow</span><b>${Math.round(s.jam.slow * 100)}%</b></div><div><span>Evasion</span><b>-${Math.round((1 - s.jam.evMul) * 100)}%</b></div>`;
    } else if (s.kind === 'hangar') {
      const H = s.hangar, up = g.kites.filter(k => k.from === t && !k.dead).length, left = Math.max(0, H.sorties - (t.sortiesUsed || 0));
      stats = `<div><span>Sorties left</span><b>${H.sorties >= 999 ? 'unlimited' : g.phase === 'wave' ? `${left}/${H.sorties}` : `${H.sorties} per wave`}</b></div><div><span>Kites up</span><b>${up}/${H.maxAir}</b></div>
        <div><span>Damage</span><b>${fmt(s.dmg * t.dmgBonus)}</b></div><div><span>Shots/s</span><b>${fmt(s.rate)}</b></div><div><span>Fuel</span><b>${H.endurance}s</b></div>
        <div><span>Accuracy</span><b>${Math.round(t.acc * 100)}%</b></div><div><span>Tracking</span><b>${Math.round(s.tracking * 100)}%</b></div>${H.dive ? `<div><span>Dive</span><b>${fmt(H.dive * t.dmgBonus)}</b></div>` : ''}${hpRow}`;
    } else if (s.kind === 'rail') {
      stats = `<div><span>Range</span><b>${fmt(t.range / g.U)}${s.rail.full ? ' (slug to map edge)' : ''}</b></div><div><span>Damage</span><b>${fmt(s.dmg * t.dmgBonus)}</b></div><div><span>Charge</span><b>${fmt(s.charge)}s + ${fmt(1 / s.rate)}s reload</b></div>
        <div><span>Pierce</span><b>${s.rail.loss ? `-${Math.round(s.rail.loss * 100)}% per drone` : 'no loss'}</b></div><div><span>Accuracy</span><b>${Math.round(t.acc * 100)}%</b></div><div><span>Tracking</span><b>${Math.round(s.tracking * 100)}%</b></div>${hpRow}`;
    } else if (s.laser) {
      stats = `<div><span>Range</span><b>${fmt(t.range / g.U)}</b></div><div><span>Beam dps</span><b>${s.laser.dps}-${s.laser.max}</b></div><div><span>Hit</span><b>always</b></div>`;
    } else {
      stats = `<div><span>Range</span><b>${fmt(t.range / g.U)}</b></div><div><span>Damage</span><b>${fmt(s.dmg * t.dmgBonus)}${s.salvo > 1 ? ' x' + s.salvo : ''}${s.targets > 1 ? ' x' + s.targets : ''}</b></div><div><span>Shots/s</span><b>${fmt(s.rate)}</b></div>
        <div><span>Accuracy</span><b>${s.accNear !== s.accFar ? `${Math.round(Math.min(0.99, t.acc * s.accFar) * 100)}% far, ${Math.round(Math.min(0.99, t.acc * s.accNear) * 100)}% close` : Math.round(t.acc * 100) + '%'}</b></div><div><span>Tracking</span><b>${Math.round(s.tracking * 100)}%</b></div><div><span>HP</span><b>${Math.ceil(t.hp)}/${t.maxHp}</b></div>`;
    }
    const paths = def.paths.map((p, pi) => {
      const locked = t.path !== null && t.path !== pi;
      const tiers = p.tiers.map((tier, ti) => {
        const owned = t.path === pi && ti < t.level;
        const next = !locked && ti === t.level;
        let btn = '';
        if (next) {
          const info = g.upgradeInfo(t, pi);
          btn = `<button data-act="upgrade" data-arg="${pi}" ${info.error ? 'disabled' : ''}>${info.error && info.error !== 'Not enough funds' ? info.error : 'Buy ' + g.tierCost(tier)}</button>`;
        }
        return `<div class="tier ${owned ? 'owned' : ''} ${ti === 3 ? 'unique' : ''}"><b>${ti + 1}. ${tier.name}${owned ? ' ✓' : ''}</b><p>${tier.desc}${!next && !owned ? ` (${g.tierCost(tier)})` : ''}</p>${btn}</div>`;
      }).join('');
      return `<div class="path ${locked ? 'locked' : ''}"><h4>${p.name}</h4>${tiers}</div>`;
    }).join('');
    return `<div class="sel-head"><h3>${def.name}</h3><span style="color:${def.color}">●</span></div>
      <div class="sel-role">${def.role}. ${def.desc}</div>
      ${def.good ? `<div class="sel-role matchup"><span class="good-txt">Good vs:</span> ${def.good}<br><span class="bad-txt">Weak vs:</span> ${def.bad}</div>` : ''}
      ${t.supplied ? '' : '<p class="bad-txt">No supply: this tower needs to touch a road connected to the HQ.</p>'}
      ${t.jammedUntil > g.time ? `<p class="bad-txt">Jammed for ${Math.ceil(t.jammedUntil - g.time)}s more.</p>` : ''}
      <div class="kv">${stats}</div>
      ${s.kind === 'repair' ? `<div class="prio"><span>Crews fix</span>${Object.entries(DD.REPAIR.priorities).map(([k, p]) => `<button class="${(t.repairPriority || 'nearest') === k ? 'on' : ''}" data-act="rprio" data-arg="${k}" title="${p.desc}">${p.name}</button>`).join('')}</div>` : ''}
      ${!TARGETED_KINDS.includes(s.kind) && !s.hijack && !s.spoof ? '' : `<div class="prio"><span>Target</span>${Object.entries(DD.PRIORITIES).map(([k, p]) => `<button class="${(t.priority || 'auto') === k ? 'on' : ''}" data-act="priority" data-arg="${k}" title="${p.desc}">${p.name}</button>`).join('')}</div>`}
      <div class="row-btns"><button data-act="sell">Sell for ${g.sellValue(t)}${g.freshSpend(t) >= t.invested ? ' (full refund)' : ''}</button></div>
      ${t.aura && (t.aura.acc || t.aura.rate > 1 || t.aura.dmg > 1 || t.aura.range || t.aura.crit) ? `<p class="hint" style="color:#7dffd8">Boosted by an Overseer FCR.</p>` : ''}
      ${paths ? `<div class="paths">${paths}</div>` : ''}`;
  }

  renderSupports() {
    const g = this.g;
    this.setHTML('supports', Object.entries(DD.SUPPORTS).filter(([k, s]) => !s.charges || g.charges[k] > 0).map(([k, s]) => {
      const err = g.canUseSupport(k);
      const cd = g.supportCd[k];
      const on = this.state.tool === 'support:' + k;
      return `<button class="support ${on ? 'on' : ''}" data-act="support" data-arg="${k}" ${err && err !== 'Not now' && !on ? 'disabled' : ''} title="${s.desc}">
        <span><b>${s.name}</b> · ${s.charges ? `${g.charges[k]} left` : g.supportCost(k)}<small>${on ? 'Click the map to place it (right-click cancels)' : s.desc}</small></span>
        <span class="cd">${cd > 0 ? Math.ceil(cd) + 's' : err === 'Needs a connected Airfield' ? 'locked' : ''}</span></button>`;
    }).join(''));
  }

  renderIntel() {
    const g = this.g;
    const lines = [];
    const show = (w, full) => {
      const p = g.planFor(w);
      const counts = full ? Object.entries(p.counts).map(([k, n]) => `${n} ${DD.DRONES[k].name}`).join(', ') : '';
      return `<div class="intel-row"><b>Wave ${w}:</b> ${p.theme}${counts ? ' · ' + counts : ''}</div>`;
    };
    const next = g.phase === 'wave' ? g.wave + 1 : g.wave + 1;
    if (g.mods.intelWaves > 0) for (let i = 0; i < 3; i++) lines.push(show(next + i, true));
    else lines.push(show(next, false));
    const edge = { N: 'north', S: 'south', E: 'east', W: 'west' }[g.map.edge];
    const C = DD.CONFIG, nextBoss = Math.ceil((g.wave + 1) / C.bossEvery) * C.bossEvery;
    const edge2 = { N: 'north', S: 'south', E: 'east', W: 'west' }[g.secondEdge()];
    const front = g.secondEdgeActive(g.wave + (g.phase === 'wave' ? 0 : 1)) ? ` and the <b>${edge2}</b>` : '';
    lines.push(`<div class="intel-row">Drones attack from the <b>${edge}</b>${front} edge. ${front ? '' : `From wave ${C.secondEdgeWave} they also come from the ${edge2}. `}Next boss wave <b>${nextBoss}</b>, then you pick a new sector. Requisition restocks after wave <b>${(g.shop.n + 1) * C.shopEvery}</b>.</div>`);
    const sec = g.sector && DD.SECTORS.find(x => x.id === g.sector);
    lines.push(sec ? `<div class="intel-row"><b>Sector: ${sec.name}</b> (${sec.tag}): <span class="perk">${sec.perk}</span> · Clear wave ${nextBoss} for: <span class="perk">${sec.reward}</span></div>`
      : `<div class="intel-row"><b>Sector: Border</b>. After the wave ${C.bossEvery} boss you choose where to fight next.</div>`);
    if (g.nightFor(next) && g.phase !== 'wave') lines.push(`<div class="intel-row warn-txt">Wave ${next} is at night: every tower -20% accuracy, bounties x2.</div>`);
    const cmd = DD.COMMANDERS.find(c => c.id === g.commander);
    if (cmd) lines.push(`<div class="intel-row"><b>${cmd.name}</b>: <span class="perk">${cmd.perk}</span> · <span class="drawback">${cmd.drawback}</span></div>`);
    for (const id of g.owned) { const d = DD.SHOP.find(x => x.id === id); lines.push(`<div class="intel-row"><b>${d.name}</b>: <span class="perk">${d.desc}</span></div>`); }
    const tc = {};
    for (const id of g.threats) tc[id] = (tc[id] || 0) + 1;
    for (const id in tc) { const t = DD.THREATS.find(x => x.id === id); lines.push(`<div class="intel-row"><b class="bad-txt">${t.name}${tc[id] > 1 ? ' x' + tc[id] : ''}</b>: ${t.desc}</div>`); }
    lines.push(`<div class="intel-row seed-line">Seed <b>${g.seed}</b>${g.daily ? ` · daily ${g.daily}` : ''} <button class="linkish" data-act="copyseed">Copy to share</button></div>`);
    if (g.mods.freeWardens) lines.push(`<div class="intel-row" style="color:var(--accent)">Free Warden Team ready to place.</div>`);
    if (g.mods.freeDepots) lines.push(`<div class="intel-row" style="color:var(--accent)">Free Field Depot ready to place.</div>`);
    if (g.mods.nightNext) lines.push(`<div class="intel-row warn-txt">Next wave is at night: every tower -20% accuracy, bounties x2.</div>`);
    if (g.mods.night && g.phase === 'wave') lines.push(`<div class="intel-row warn-txt">Night wave: every tower has -20% accuracy until it ends. Bounties x2.</div>`);
    this.setHTML('intel', lines.join(''));
  }

  renderLog() {
    this.setHTML('log', this.g.messages.map(m => `<li class="${m.kind}">${m.text}</li>`).join(''));
  }

  // ---------- modals ----------
  renderModalState() {
    const g = this.g;
    const busy = ['start', 'manual', 'board', 'restore'].includes(this.modalKind);
    if (g.phase === 'choice' && g.pending.length && !busy) {
      const ch = g.pending[0], key = `choice:${g.wave}:${g.pending.length}`;
      if (this.modalKind !== key) this.openModal(key, this.choiceHTML(ch), 'mid');
    }
    if (g.phase === 'over' && !['over', 'start', 'board', 'manual', 'restore'].includes(this.modalKind)) {
      if (DD.Online) DD.Online.onRunOver(g);
      this.openModal('over', this.recapHTML(), 'mid');
    }
  }

  choiceHTML(ch) {
    const g = this.g;
    if (ch.kind === 'sector') {
      const cards = ch.options.map((o, i) => `<button class="ccard sector-card" data-act="choose" data-arg="${i}">
        <span class="eyebrow">${o.tag}</span><b>${o.label}</b>
        <span class="sec-row"><i>Drones</i> mostly ${o.mix}${o.night >= 30 ? ` · <span class="warn-txt">${o.night}% night waves</span>` : ''}</span>
        <span class="perk">+ ${o.perk}</span>
        <span class="perk">Clear it: ${o.reward}</span>
        <span class="drawback">Enemy upgrade: <span class="tn">${o.threat}</span>. ${o.threatDesc}</span></button>`).join('');
      const auto = this.autoMode === 'auto' ? `<p class="muted">Auto-launch is on: a sector is picked for you in <b id="autoPickLeft">${AUTO_PICK_SECONDS}</b>s if you don't choose.</p>` : '';
      return `<div class="choice-head"><span class="eyebrow">Wave ${g.wave} cleared · sector map</span><h2>${ch.title}</h2><p>${ch.text}</p></div>
        <div class="choice-grid n${ch.options.length}">${cards}</div>${auto}`;
    }
    const cards = ch.options.map((o, i) => `<button class="ccard" data-act="choose" data-arg="${i}">
        <b>${o.label}</b>${o.perk ? `<span class="perk">+ ${o.perk}</span>` : ''}${o.drawback ? `<span class="drawback">− ${o.drawback}</span>` : ''}</button>`).join('');
    return `<div class="choice-head"><span class="eyebrow">Seed ${g.seed}${g.daily ? ' · daily ' + g.daily : ''}</span><h2>${ch.title}</h2><p>${ch.text}</p></div>
      <div class="choice-grid n${ch.options.length}">${cards}</div>`;
  }

  recapHTML() {
    const g = this.g, st = g.stats;
    const recs = Object.values(st.towers);
    const best = recs.sort((a, b) => b.kills - a.kills || b.dmg - a.dmg)[0];
    const fmt = (n) => Math.round(n).toLocaleString('en-US');
    const towerLine = best && best.kills
      ? `<b>${best.name}</b>${best.path !== null ? ` (${DD.TOWERS[best.type].paths[best.path].name}, tier ${best.level})` : ''}, built before wave ${best.wave}: <b>${best.kills}</b> kills, ${fmt(best.dmg)} damage. ${best.fate === 'standing' ? 'Still standing at the end.' : best.fate === 'sold' ? 'You sold it.' : 'It was ' + best.fate + '.'}`
      : 'None of your towers scored a kill.';
    const by = Object.entries(st.civDmgBy).sort((a, b) => b[1] - a[1]);
    const totalCiv = by.reduce((a, [, v]) => a + v, 0);
    const lf = st.lastFall;
    let killer = 'Your last civilian site fell.';
    if (lf) killer = `The last civilian site, the <b>${lf.site}</b>, fell to a <b>${lf.by ? DD.DRONES[lf.by].name : 'drone'}</b> in wave ${lf.wave}.`;
    if (by.length) killer += ` Over the whole run, <b>${DD.DRONES[by[0][0]].name}s</b> did the most damage to civilian sites (${Math.round(by[0][1] / totalCiv * 100)}%)${by[1] ? `, then ${DD.DRONES[by[1][0]].name}s (${Math.round(by[1][1] / totalCiv * 100)}%)` : ''}.`;
    const cmd = DD.COMMANDERS.find(c => c.id === g.commander);
    const docs = g.owned.map(id => DD.SHOP.find(d => d.id === id).name).join(', ') || 'none';
    const secs = g.sectors.map(id => DD.SECTORS.find(x => x.id === id).name).join(', ') || 'Border only';
    const thr = g.threats.map(id => DD.THREATS.find(t => t.id === id).name).join(', ') || 'none';
    const top = recs.filter(r => r.kills).slice(0, 5).map((r, i) => `<tr><td class="rank">${i + 1}</td><td><b>${r.name}</b>${r.level ? `<span class="ttier">${r.path !== null && r.path !== undefined ? DD.TOWERS[r.type].paths[r.path].name + ' · ' : ''}T${r.level}</span>` : ''}</td><td class="num">${fmt(r.kills)}</td><td class="num">${fmt(r.dmg)}</td><td class="fate">${r.fate}</td></tr>`).join('');
    return `<div class="recap">
      <span class="eyebrow">Run over · seed ${g.seed}${g.daily ? ' · daily ' + g.daily : ''}</span>
      <div class="score"><b>Wave ${g.wave}</b><span>${g.kills} drones shot down · ${fmt(st.fundsEarned)} funds in bounties</span></div>
      <h3>Best tower</h3><p>${towerLine}</p>
      <h3>What got you</h3><p>${killer}</p>
      <h3>Your run</h3>
      <p><b>Commander:</b> ${cmd ? `${cmd.name}, ${cmd.title}` : 'none'}<br><b>Sectors:</b> ${secs}<br><b>Requisitioned:</b> ${docs}<br><b>Enemy upgrades:</b> ${thr}${st.evacuated.length ? `<br><b>Evacuated:</b> ${st.evacuated.join(', ')}` : ''}</p>
      ${top ? `<h3>Top towers</h3><div class="scroll"><table class="recap-table"><thead><tr><th class="rank">#</th><th>Tower</th><th class="num">Kills</th><th class="num">Damage</th><th>Fate</th></tr></thead><tbody>${top}</tbody></table></div>` : ''}
      <p class="seed">Best ${g.daily ? 'today' : 'in this browser'}: wave ${g.best || g.wave}. Same seed + same choices = the same run.</p>
      ${DD.Online ? DD.Online.recapHTML(g) : ''}
      <div class="row-btns"><button class="big-btn" data-act="newrun">New run</button><button data-act="retry">Retry this seed</button><button data-act="copyseed">Copy seed to share</button></div>
    </div>`;
  }

  openModal(kind, html, wide) {
    this.modalKind = kind;
    this.$('modalBody').className = 'modal' + (wide === true ? ' wide' : wide ? ' ' + wide : '');
    this.$('modalBody').innerHTML = html;
    this.$('modal').hidden = false;
  }

  closeModal() {
    this.modalKind = null;
    this.$('modal').hidden = true;
  }

  // ---------- Field Manual (how to play) ----------
  // Built from the same data the game uses, so it never goes out of date.
  showManual(tab = 'basics') {
    const tabs = { basics: 'Basics', supply: 'Roads & supply', towers: 'Towers', drones: 'Drones', run: 'Run choices', supports: 'Supports & tough calls', controls: 'Controls', settings: 'Settings' };
    const nav = Object.entries(tabs).map(([k, v]) => `<button class="${k === tab ? 'on' : ''}" data-act="manual" data-arg="${k}">${v}</button>`).join('');
    const body = this['manual_' + tab]();
    const first = !this.started;
    this.openModal('manual', `<div class="man-head"><h2>Field Manual</h2><button class="ghost" data-act="close" aria-label="Close">✕</button></div>
      <nav class="man-tabs">${nav}</nav><div class="man-body">${body}</div>
      <div class="row-btns"><button class="big-btn" data-act="close">${first ? 'Back' : 'Back to the map'}</button></div>`, true);
    this.$('modalBody').scrollTop = 0;
  }

  manual_basics() {
    const C = DD.CONFIG;
    return `<p class="lead">You run air defense for a region under drone attack. Drones come from one edge of the map. Survive as many waves as you can. <b>The run ends when every civilian site has fallen.</b> Your score is the wave you reach.</p>
      <h3>Your first minute</h3>
      <ol>
        <li><b>Find your HQ</b>, the blue star. It's where supply comes from.</li>
        <li><b>Build roads</b> (press R, then click or drag) out from the HQ toward the towns (houses) and the Supply Depot (diamond marked D).</li>
        <li><b>Place towers right next to a road.</b> A tower only fires if it touches a road connected back to the HQ. A red slash means it has no supply.</li>
        <li><b>Connect the Supply Depot</b> early. It raises your supply cap and pays funds every wave.</li>
        <li><b>Launch wave 1</b> when you're ready. The first build phase has no clock.</li>
      </ol>
      <h3>How a run flows</h3>
      <ul>
        <li><b>Build phase:</b> lay roads, place, upgrade and sell towers. The launch menu in the top bar has three modes. <b>Manual launch</b> waits between waves until you hit Launch. <b>Auto-launch</b> starts the next wave ${C.autoLaunchDelay} seconds after the last one ends. <b>Hands-off</b> does that too, launches wave 1 by itself, and picks a random option on every briefing, so the game can run on its own.</li>
        <li><b>Wave:</b> drones spawn anywhere along the red edge. Towers fire on their own. Use supports when things get tight. You can still build mid-wave.</li>
        <li><b>Payout:</b> ${C.waveIncomeBase} + ${C.waveIncomePerWave} x wave funds, plus site bonuses. Towers fully repair.</li>
        <li><b>Choices:</b> you pick a commander at the start. Between waves you can spend funds in <b>Requisition</b> (Q), which restocks every ${C.shopEvery} waves. After each boss (every ${C.bossEvery} waves) you choose your next sector. See Run choices.</li>
        <li><b>Boss:</b> wave ${C.bossEvery} brings a Shepherd mini-boss. After that, every ${C.bossEvery}th wave brings Hivemothers: two at wave ${C.bossEvery * 2}, then one more each time.</li>
        <li><b>Second front:</b> from wave ${C.secondEdgeWave}, every other group of drones comes from a second edge. It glows faintly a few waves before it opens.</li>
        <li><b>Tough calls:</b> between waves you can click a site to evacuate it, conscript its workers, or dismantle it for funds.</li>
        <li><b>Seeds:</b> the same seed and the same choices give the same run. Play the daily run, or share your seed from the Intel panel.</li>
      </ul>
      <h3>Reading the map</h3>
      <ul>
        <li><b>Houses</b> are civilian sites (T town, H hospital, P power plant). Protect them.</li>
        <li><b>Diamonds</b> are strategic sites (D depot, R radar, A airfield). They only help once a road reaches them.</li>
        <li><b>Hills</b> (chevrons) give towers +${C.hillsRangeBonus} range. <b>Water</b> can't be built on, but drones fly over it.</li>
        <li>Pips under a tower show its upgrade tier. A gold star means it holds a unique tier 4.</li>
        <li><b>Hover over anything on the map</b> (a site, the HQ, a tower, a cut road or even a drone) to see what it is and what it does. Click a tower or site for its upgrades. On touch screens, tap.</li>
      </ul>`;
  }

  manual_supply() {
    const C = DD.CONFIG;
    const sites = Object.values(DD.SITES).map(s => `<tr><td><b>${s.name}</b></td><td>${s.kind === 'civ' ? 'Civilian' : 'Strategic'}</td><td>${s.hp}</td><td>${s.desc || (s.fundsPerWave ? `+${s.fundsPerWave} funds per wave while standing` : 'Must be protected')}</td></tr>`).join('');
    const terrain = Object.entries(DD.TERRAIN).map(([k, t]) => `<tr><td><b>${t.name}</b></td><td>${t.build ? 'Yes' : 'No'}</td><td>${C.roadCost[k] ? C.roadCost[k] + ' funds' : 'No roads'}</td><td>${k === 'hills' ? `+${C.hillsRangeBonus} tower range` : k === 'water' || k === 'rubble' ? 'Drones fly over it' : k === 'forest' ? `Towers cost +${Math.round((C.forestBuildMul - 1) * 100)}%` : '—'}</td></tr>`).join('');
    return `<p class="lead">You have two resources. <b>Funds</b> pay for roads, towers and upgrades. <b>Supply</b> is a cap on how many towers you can run at once: every tower uses some, upgrades don't.</p>
      <h3>Roads carry supply</h3>
      <ul>
        <li>The network is every road connected to the HQ. Sites join the network once a road reaches them.</li>
        <li>A tower must <b>touch</b> a connected road (or the HQ or a connected site) to fire.</li>
        <li>Roads cost funds per hex by terrain. Misclicked? Remove it (X) for a <b>full refund</b> if you built it this build phase or this wave, or ${Math.round(C.roadRefundOld * 100)}% back for older roads.</li>
        <li><b>Termites</b> cut the road that hurts you most. A cut road shows as a crater: rebuild it at normal cost, or use Engineers. Loops of road keep towers supplied when one hex is cut.</li>
      </ul>
      <h3>Raising your supply cap</h3>
      <ul>
        <li>Base cap: <b>${C.baseSupply}</b>.</li>
        <li><b>Connect the Supply Depot:</b> +${C.depotSupply}.</li>
        <li><b>Upgrade the Supply Depot</b> (click it): ${C.depotUpgrades.map(t => t.cost).join(' / ')}. Each tier gives every Field Depot +${C.depotUpgrades[0].perField} supply, so it's only worth it once you have a few. It only counts while the Supply Depot is connected and not disabled, so protect it.</li>
        <li><b>Place Field Depots</b> (Build panel): +${C.fieldDepot.supply} supply each while they touch a connected road. The first ${C.fieldDepot.cheap} cost ${DD.TOWERS.fielddepot.cost} to ${DD.TOWERS.fielddepot.cost + C.fieldDepot.costStep * (C.fieldDepot.cheap - 1)}; after that each one costs ${C.fieldDepot.rampMul}x the last. Drones can destroy them, so keep them covered.</li>
        <li>Some events also give supply.</li>
      </ul>
      <h3>Sites</h3>
      <p>Civilian sites that reach 0 HP are gone for good. Strategic sites at 0 HP are <b>disabled</b> until you repair them with Engineers.</p>
      <div class="scroll"><table><thead><tr><th>Site</th><th>Type</th><th>HP</th><th>Effect</th></tr></thead><tbody>${sites}</tbody></table></div>
      <h3>Terrain</h3>
      <div class="scroll"><table><thead><tr><th>Terrain</th><th>Towers</th><th>Road cost</th><th>Effect</th></tr></thead><tbody>${terrain}</tbody></table></div>`;
  }

  manual_towers() {
    const pct = (n) => Math.round(n * 100) + '%';
    const cards = Object.entries(DD.TOWERS).map(([k, t], i) => {
      const stats = t.kind === 'depot' ? `+${DD.CONFIG.fieldDepot.supply} supply while connected · HP ${t.hp} · uses no supply`
        : t.kind === 'repair' ? `${t.repair.crews} crew · repairs ${t.repair.rate} HP/s · rebuilds a wreck in ${t.repair.rebuild}s · drives ${t.repair.speed} hex/s`
        : t.kind === 'support' ? `Aura range ${t.range} · towers in range +${pct(t.aura.acc)} accuracy · upgrades add fire rate, damage and range, or crits`
        : t.kind === 'hangar' ? `No range limit · ${t.hangar.sorties} sorties per wave, ${t.hangar.maxAir} kites up at once · each kite flies ${t.hangar.endurance}s · ${t.dmg} dmg x${t.rate}/s · accuracy ${pct(t.acc)} · tracking ${pct(t.tracking)}`
        : t.kind === 'rail' ? `Range ${t.range} (min ${t.minRange}) · ${t.dmg} dmg piercing (-${pct(t.rail.loss)} per drone) · charges ${t.charge}s, reloads ${Math.round(10 / t.rate) / 10}s · x${t.vsHeavy} vs heavy, x${t.vsSmall} vs small · accuracy ${pct(t.acc)} · tracking ${pct(t.tracking)}`
        : t.kind === 'jammer'
        ? `Range ${t.range} · slows drones ${pct(t.jam.slow)} · halves their evasion`
        : `Range ${t.range}${t.minRange ? ` (min ${t.minRange})` : ''} · ${t.dmg} dmg${t.splash ? ' splash' : ''} · ${t.rate}/s · accuracy ${t.accNear ? `${pct(Math.min(0.99, t.acc * t.accFar))} at max range, ${pct(Math.min(0.99, t.acc * t.accNear))} point-blank` : pct(t.acc)} · tracking ${pct(t.tracking)}${t.trackNear ? ` (+${pct(t.trackNear)} up close)` : ''}`;
      const paths = t.paths.map(p => `<div><h4>${p.name}</h4><ol>${p.tiers.map((tier, ti) => `<li><b>${tier.name}</b>${ti === 3 ? ' <span class="uniq">UNIQUE</span>' : ''} · ${tier.cost}<br><span>${tier.desc}</span></li>`).join('')}</ol></div>`).join('');
      return `<section class="man-card"><div class="man-card-head"><span class="dot" style="background:${t.color}"></span><b>${t.name}</b><span class="muted">${t.role} · key ${TOWER_KEYS[i]}</span><span class="cost">${t.cost} funds · ${t.supply} supply</span></div>
        <p>${t.desc}</p>${t.good ? `<p class="matchup"><span class="good-txt">Good vs:</span> ${t.good}<br><span class="bad-txt">Weak vs:</span> ${t.bad}</p>` : ''}<p class="muted">${stats}</p><div class="man-paths">${paths}</div></section>`;
    }).join('');
    return `<p class="lead">Every shot rolls to hit: <b>hit chance = accuracy x (1 - evasion x (1 - tracking))</b>. Guns have low tracking, so nimble drones dodge them. Missiles and lasers track well and mostly ignore evasion.</p>
      <p class="lead"><b>No tower does everything.</b> Each one is great at one job and has a real weakness, and wave themes (Swarm, Strike, Hunter, Armored, Mixed) lean on those weaknesses. Check the Intel panel for what's coming and build a mix.</p>
      <ul>
        <li>Each tower has <b>two upgrade paths</b>. Buying the first tier of one locks the other for that tower.</li>
        <li><b>Targeting:</b> click a tower to set who it shoots first: ${Object.values(DD.PRIORITIES).map(p => `<b>${p.name}</b> (${p.desc.charAt(0).toLowerCase() + p.desc.slice(1)})`).join(', ')}. Press T to cycle.</li>
        <li><b>Tier 4 is unique:</b> only one tower on the whole map can hold each tier 4. Sell or lose that tower and it frees up.</li>
        <li>Towers have HP. After each wave they recover ${Math.round(DD.CONFIG.postWaveRepair * 100)}% of it. Engineer Posts do the rest. A destroyed tower leaves a <b>wreck</b>: Engineer crews can rebuild it with its upgrades (a few seconds to get it back to 1 HP, then normal repair), or you can clear it for ${Math.round(DD.CONFIG.wreckScrap * 100)}% scrap. Selling refunds ${Math.round(DD.CONFIG.sellRefund * 100)}%, but anything you spent on a tower during the current build phase (placing or upgrading it) comes back in full, like roads.</li>
        <li><b>Engineer crews</b> only work while a wave is on, and only travel on roads (and through sites and the HQ). When several posts could take a job, the crew that would get there first takes it, even from a crew already on its way. They can fix cut roads, but can't reach anything past one. They never repair civilian sites. Set what they fix first on the post: ${Object.values(DD.REPAIR.priorities).map(p => `<b>${p.name}</b> (${p.desc.charAt(0).toLowerCase() + p.desc.slice(1)})`).join(', ')}.</li>
        <li><b>Overseer FCR</b> boosts combat towers in its aura. Several Overseers don't stack: each tower takes the best bonus on offer. Crits can slow, mark (+30% damage taken) or stun drones.</li>
        <li><b>Kitehawk Hangar</b> has no range: it launches kites that hunt anywhere on the map. Each wave it gets a set number of sorties, and it rearms when the next wave starts. Its targeting mode picks what the kites chase, and kites spread out over different drones. <b>Longbow Railgun</b> charges for a moment (watch the dashed aiming line), then its slug hits every drone on that line out to full range.</li>
        <li>A connected Radar gives towers within ${DD.CONFIG.radarRadius} hexes +${DD.CONFIG.radarRangeBonus} range and +${pct(DD.CONFIG.radarAccBonus)} accuracy.</li>
      </ul>${cards}`;
  }

  manual_drones() {
    const how = {
      hornet: 'Dives the nearest structure, towers included, weaving to dodge gunfire. Comes in swarms. With a Watcher overhead it goes for your most expensive tower.',
      mimic: 'A decoy that looks like a Lance on radar. SAMs waste missiles on it unless your Radar is connected. Does no damage.',
      kestrel: 'Hunts the most expensive tower it can see within 6 hexes. Otherwise it heads for a town, scanning as it flies.',
      watcher: 'A scout. Gives nearby drones +15% evasion. Flies a loop and leaves: if it escapes, the next wave is 10% bigger.',
      lance: 'Picks a civilian site (bigger ones more often) and comes in at an angle. Hard-hitting and slow to turn.',
      mule: 'Goes for strategic sites, preferring connected ones. Plans a route around your tower coverage, then hovers and bombs.',
      termite: 'Cuts the road hex that would cut off the most towers and sites. Hovers for 2s to do it.',
      sledge: 'Heavily armored siege drone that goes after your logistics. Hunts support towers first (Engineer Posts, Overseer FCRs, Field Depots), then the road that would cut off the most, then strategic sites. Hovers and bombs every 1.5s, and one bomb wrecks a road hex. Bring heavy guns or lasers.',
      cicada: `Flying jammer. Tags along behind whichever drone has the most company and gives every drone within ${DD.DRONES.cicada.aura.radius} hexes +${Math.round(DD.DRONES.cicada.aura.evasion * 100)}% evasion, even armored ones that normally can't dodge (not bosses). Watch for the blue bubble. It's fragile and broadcasting, so towers on Default targeting shoot it first. Static Veil and EW Burst halve the boosted evasion. With nothing left to escort, it dives a civilian site.`,
      viper: `Radar hunter. Goes after your nearest Static Veil or Overseer FCR and fires ${DD.DRONES.viper.missiles} Fang anti-radiation missiles at it from up to ${DD.DRONES.viper.launchRange} hexes, outside most gun range. Then it dives the nearest tower. With no EW or fire-control towers on the map, it strikes a civilian site. Counter it with long-range towers (Skyreach, Longbow, Kitehawk), or bait it with a cheap Overseer out front.`,
      moth: `Smoke layer. Flies over your tightest tower clusters and drops ${DD.DRONES.moth.smokes} smoke screens (${DD.DRONES.moth.smoke.radius} hex radius, ${DD.DRONES.moth.smoke.time}s). A tower in smoke, or aiming at a drone in smoke, only sees ${Math.round(DD.DRONES.moth.smoke.rangeMul * 100)}% of its range. Skyreach SAMs are radar-guided and ignore it. Then it flies off the map.`,
      wraith: `Stealth strike wing. Goes for a civilian site like a Lance, but towers can only target it within ${DD.DRONES.wraith.stealth.seeAt} hexes, unless it's inside a working Radar Station's radius or within ${DD.DRONES.wraith.stealth.fcrReveal} hexes of an Overseer FCR's range. Flak clouds, Air Patrol and missiles already in flight still hit it. Shown faded while hidden.`,
      tick: 'Parasite. Lands on your most expensive tower nearby (one Tick per tower) and switches it off while it sits there, slowly eating its HP. Other towers can shoot it off. Spread your defence so a neighbour covers every key tower.',
      salamander: `Armored incendiary bomber. Firebombs the middle of your tightest tower cluster ${DD.DRONES.salamander.firebombs} times: the hex and its 6 neighbours burn for ${DD.DRONES.salamander.fire.time}s, ${DD.DRONES.salamander.fire.dps} damage per second to every tower and site in the fire. Then it dives the nearest tower. Punishes clumping.`,
      fang: `Missile fired by Vipers: ${DD.DRONES.fang.dmg} damage to the tower it locks on. Fast and hard to hit, but it can be shot down (Thornwall CIWS is best at it). A Static Veil with GPS spoofing breaks its lock and drops it harmlessly (once per spoof). If its target goes down first, it looks for another emitter or tower close by, or falls out of the sky.`,
      shepherd: 'Mini-boss. The boss of wave 10, and from wave 12 an occasional regular in swarm waves. Flies at your healthiest civilian site, launching 2 Hornets every 7 seconds. Much less armored than a Hivemother.',
      hivemother: 'Boss. Flies slowly at your healthiest civilian site, launching 4 Hornets every 6 seconds.',
    };
    const cards = Object.entries(DD.DRONES).map(([k, d]) => `<section class="man-card"><div class="man-card-head"><span class="dot" style="background:${d.color}"></span><b>${d.name}</b><span class="muted">${d.role}</span><span class="cost">${d.boss ? 'Boss' : d.miniBoss ? `Wave ${DD.CONFIG.bossEvery} boss, then from wave ${d.unlock}` : d.munition ? 'Fired by Vipers' : 'From wave ' + d.unlock}</span></div>
      <div class="drone-stats"><span>${d.frame === 'rotor' ? 'Rotorcraft' : 'Fixed-wing'}, ${d.size}</span><span>Speed <b>${d.speed}</b></span><span>HP <b>${d.hp}</b></span><span>Evasion <b>${Math.round(d.evasion * 100)}%</b></span>${d.armor ? `<span>Armor <b>${d.armor}</b></span>` : ''}<span>Damage <b>${d.dmg || 'none'}</b></span><span>Bounty <b>${d.bounty}</b></span></div>
      <p>${how[k] || ''}</p></section>`).join('');
    return `<p class="lead"><b>Armor</b> comes off every bullet, shell and missile hit (never more than ${Math.round((1 - DD.CONFIG.armorMinShare) * 100)}% of it), so fast small-caliber guns struggle against armored drones. Lasers and flak clouds ignore armor.</p>
      <p class="lead">Drones fly over everything and don't follow a path. Each type picks its own target and its own way there. <b>Rotorcraft</b> turn on the spot and can hover. <b>Fixed-wing</b> drones swing wide and circle back.</p>
      ${cards}
      <p class="muted">Speed is in hexes per second. Waves get bigger every round, and from wave ${DD.CONFIG.hpScaleFromWave} drones gain ${Math.round(DD.CONFIG.hpScalePerWave * 100)}% HP per wave (twice that from wave ${DD.CONFIG.hpScaleLateWave}). Ability drones (Cicada, Viper, Moth, Wraith, Tick, Salamander) get another ${Math.round(DD.CONFIG.specialHpPerWave * 100)}% HP per wave from wave ${DD.CONFIG.specialHpFrom}, and more of them show up per wave as the run goes on.</p>`;
  }

  manual_supports() {
    const sup = Object.values(DD.SUPPORTS).map(s => `<tr><td><b>${s.name}</b></td><td>${s.charges ? 'Requisition' : s.cost}</td><td>${s.charges ? 'one-shot' : s.cd + 's'}</td><td>${s.desc}</td></tr>`).join('');
    const C = DD.CONFIG;
    return `<p class="lead">Supports are call-ins you can use any time except while a choice is on screen. Click one, then click the map if it needs a target. A connected Airfield cuts all cooldowns by ${Math.round((1 - DD.CONFIG.airfieldCooldownMul) * 100)}%.</p>
      <div class="scroll"><table><thead><tr><th>Support</th><th>Cost</th><th>Cooldown</th><th>Effect</th></tr></thead><tbody>${sup}</tbody></table></div>
      <h3>Tough calls</h3>
      <p>Standing options between waves. Click a site and look under <b>Tough calls</b>.</p>
      <ul>
        <li><b>Evacuate</b> a civilian site: up to +${C.evacuate.funds} funds and +${C.evacuate.supply} supply, scaled by how much HP it has left. It's gone for good, but it no longer counts toward losing. You can't evacuate your last one.</li>
        <li><b>Conscript workers</b> at a civilian site: +${C.conscript.funds} funds, but it permanently loses ${Math.round(C.conscript.hpCost * 100)}% of its max HP. Once per site per wave.</li>
        <li><b>Dismantle</b> a strategic site: +${C.dismantle.funds} funds (plus half of any depot upgrades). Its bonus is gone for good.</li>
      </ul>
`;
  }

  manual_run() {
    const C = DD.CONFIG;
    const rows = (list, f) => list.map(f).join('');
    const cmd = rows(DD.COMMANDERS, c => `<tr><td><b>${c.name}</b><br><span class="muted">${c.title}</span></td><td class="perk">${c.perk}</td><td class="drawback">${c.drawback}</td></tr>`);
    const kindName = { doctrine: 'Doctrine', mutation: 'Mutation', service: 'Service' };
    const shop = rows(DD.SHOP, d => `<tr><td><b>${d.name}</b><br><span class="muted">${kindName[d.kind]}</span></td><td class="perk">${d.desc}</td><td class="num">${d.price}</td></tr>`);
    const sec = rows(DD.SECTORS, s => { const t = DD.THREATS.find(x => x.id === s.threat); return `<tr><td><b>${s.name}</b><br><span class="muted">${s.tag}</span></td><td class="perk">${s.perk}</td><td class="perk">${s.reward}</td><td class="drawback">${t.name}</td></tr>`; });
    const thr = rows(DD.THREATS, t => `<tr><td><b>${t.name}</b></td><td>${t.desc}${t.stack ? ' <span class="muted">(can stack)</span>' : ''}</td></tr>`);
    return `<p class="lead">Each run is shaped by a few big decisions: a commander at the start, what you buy in <b>Requisition</b>, and which <b>sector</b> you fight in after each boss (every ${C.bossEvery} waves).</p>
      <ul>
        <li><b>Same seed + same choices = the same run.</b> The map, every wave, the shop stock and the sectors you're offered come from the seed and the picks you've made, never from how a fight happened to go.</li>
        <li><b>Daily run:</b> one seed per day, the same for everyone. Compare how far you got.</li>
      </ul>
      <h3>Commanders</h3><p>You're offered 3 at the start of a run. Each one lasts the whole run.</p>
      <div class="scroll"><table><thead><tr><th>Commander</th><th>Perk</th><th>Drawback</th></tr></thead><tbody>${cmd}</tbody></table></div>
      <h3>Requisition</h3><p>Open it between waves with the Requisition button or Q (the game holds while it's open). It has ${C.shopSlots} items: a doctrine, a tower mutation, a service and one wildcard, and restocks every ${C.shopEvery} waves. Doctrines and mutations can be bought once per run. Services can come back.</p>
      <div class="scroll"><table><thead><tr><th>Item</th><th>Effect</th><th class="num">Price</th></tr></thead><tbody>${shop}</tbody></table></div>
      <h3>Sectors</h3><p>Waves 1 to ${C.bossEvery} are the Border sector. After every boss you're shown 3 sectors and pick one for the next ${C.bossEvery} waves. A sector sets which attack types you see and how many night waves there are, gives a perk while you're there and a reward when you clear its boss. It also brings one enemy upgrade that stays for the rest of the run (if you already face it and it can't stack, you get Armored Airframes instead). With Auto-launch on, a sector is picked at random after ${AUTO_PICK_SECONDS}s. Hands-off picks one straight away.</p>
      <div class="scroll"><table><thead><tr><th>Sector</th><th>While there</th><th>Reward</th><th>Enemy upgrade</th></tr></thead><tbody>${sec}</tbody></table></div>
      <h3>Enemy upgrades</h3>
      <div class="scroll"><table><thead><tr><th>Upgrade</th><th>Effect</th></tr></thead><tbody>${thr}</tbody></table></div>`;
  }

  manual_settings() { return DD.Fx ? DD.Fx.settingsHTML() : ''; }

  manual_controls() {
    const keys = [
      [TOWER_KEYS.slice(0, Object.keys(DD.TOWERS).length).join(' '), 'Pick a tower to place (in build menu order)'], ['R', 'Road tool (click or drag to paint)'], ['X', 'Remove road tool'],
      ['Space', 'Launch the next wave'], ['T', 'Cycle the selected tower\'s targeting mode'], ['P', 'Pause or resume'], ['O', 'Map overlay: supply, tower coverage, off'], ['Esc / right-click', 'Cancel the current tool'],
      ['Click a tower', 'Stats, upgrades, sell'], ['Hover anything on the map', 'Info popup (tap on touch screens)'], ['Click a site', 'Status, Supply Depot upgrades'], 
    ];
    return `<div class="scroll"><table><tbody>${keys.map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted">Start a run from a seed with the start screen (New run), or add <b>#seed-12345</b> to the page address. Your best wave is saved in this browser.</p>`;
  }
};
