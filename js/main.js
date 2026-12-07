// main.js
// Starts a run and drives the game loop.
// The simulation always advances in fixed steps (DD.CONFIG.fixedStep), no matter the frame
// rate or game speed. That's what makes a seed replay exactly the same way.

DD.App = class {
  constructor() {
    this.speed = 1;
    this.acc = 0;
    this.render = new DD.Render(document.getElementById('board'));
    this.ui = new DD.UI(this);
    const m = /seed-(\d+)/.exec(location.hash);
    this.hashSeed = m ? +m[1] : null;
    this.newRun(this.hashSeed || DD.randomSeed());
    this.ui.showStart();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  newRun(seed = DD.randomSeed(), daily = null) {
    this.game = new DD.Game(seed);
    this.game.daily = daily;
    this.game.autoPlay = this.autoPlay !== false;
    this.render.setGame(this.game);
    this.ui.layoutView(true); // portrait phones: zoom in and centre on the new HQ
    this.acc = 0;
    Object.assign(this.ui.state, { selected: null, selectedSite: null, tool: null, inspect: null });
    this.ui.closeModal();
    try { history.replaceState(null, '', '#seed-' + seed); } catch (e) { /* sandboxed: fine */ }
    this.ui.refresh(true);
  }

  setSpeed(s) {
    this.speed = s;
    this.ui.refresh(true);
  }

  frame(now) {
    const step = DD.CONFIG.fixedStep;
    const real = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.acc += real * this.speed;
    if (this.ui.modalKind === 'shop') this.acc = 0; // Requisition holds the game (and the launch countdown) while it's open
    let steps = 0;
    if (DD.Vfx) DD.Vfx.update(this.game, this.speed); // visual effects only: smoke, fires, debris
    while (this.acc >= step && steps < 40) { this.game.update(step); this.acc -= step; steps++; }
    if (steps === 40) this.acc = 0; // fell behind: drop the backlog rather than spiral
    if (DD.Online) DD.Online.maybeSave(this.game); // auto-save once each wave ends (signed-in players)
    this.render.draw(this.ui.state);
    if (DD.Fx) DD.Fx.frame(this.game);
    this.ui.refresh(false);
    if (this.ui.state.inspect && this.ui.state.inspect.kind === 'drone') this.ui.renderInspect();
    requestAnimationFrame((t) => this.frame(t));
  }
};

// Start once the page is ready (works whether or not the DOM has already loaded).
const boot = () => { if (DD.Fx) DD.Fx.init(); if (DD.Vfx) DD.Vfx.hook(); DD.app = new DD.App(); if (DD.Online) DD.Online.init(); };
// Installable app: the service worker caches the game for offline play (only on the real site, not inside an embed).
if ('serviceWorker' in navigator && window.self === window.top && /^https:|^http:\/\/localhost/.test(location.href))
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline mode unavailable:', e)));
if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot);
else boot();
