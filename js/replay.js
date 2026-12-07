// replay.js
// Records every player action so a finished run can be replayed exactly (for the daily leaderboard).
// A replay is { v, seed, daily, autoPlay, actions: [[tick, method, ...args]], ticks, wave, kills }.
// `tick` counts calls to game.update(), so an action replays right before the same update step.
// Towers are stored by id ({t: id}) and sites by their index ({s: i}), so the log is plain JSON.

DD.SIM_VERSION = 10; // bump whenever a change would make old replays play out differently

DD.Replay = {
  ACTIONS: ['buildTower', 'buildRoad', 'removeRoad', 'sellTower', 'clearWreck', 'setRepairPriority',
    'upgrade', 'setPriority', 'moveTower', 'upgradeDepot', 'setAutoPlay', 'startWave', 'choose',
    'evacuate', 'conscript', 'dismantle', 'useSupport'],

  pack(g, a) {
    if (a && typeof a === 'object') {
      if (a.def && a.id !== undefined && g.towers.includes(a)) return { t: a.id };
      const si = g.map.sites.indexOf(a);
      if (si >= 0) return { s: si };
    }
    if (a && typeof a === 'object') return { bad: true }; // never expected; replays of it fail their check
    return a === undefined ? null : a;
  },
  unpack(g, a) {
    if (a && typeof a === 'object') {
      if ('t' in a) return g.towers.find(t => t.id === a.t) || null;
      if ('s' in a) return g.map.sites[a.s] || null;
    }
    return a;
  },

  // Called once, after DD.Game is defined: wraps the action methods with a recorder.
  install() {
    const P = DD.Game.prototype;
    for (const name of this.ACTIONS) {
      const orig = P[name];
      P[name] = function (...args) {
        if (this._depth) return orig.apply(this, args); // internal call (e.g. the wave timer), not the player
        const packed = this.replayLog ? args.map(a => DD.Replay.pack(this, a)) : null; // before the call: a sold tower leaves g.towers
        this._depth = 1;
        let res;
        try { res = orig.apply(this, args); } finally { this._depth = 0; }
        if (res == null && packed) this.replayLog.push([this.tick || 0, name, ...packed]);
        return res;
      };
    }
    const update = P.update;
    P.update = function (dt) {
      if (this.tick === 0) this.replayAutoPlay = this.autoPlay;
      this._depth = 1;
      try { update.call(this, dt); } finally { this._depth = 0; }
      this.tick++;
    };
  },

  // What gets uploaded at the end of a run.
  export(g) {
    return { v: DD.SIM_VERSION, seed: g.seed, daily: g.daily || null, autoPlay: g.replayAutoPlay !== false,
      actions: g.replayLog || [], ticks: g.tick || 0, wave: g.wave, kills: g.kills,
      choices: g.choiceLog.map(c => c.id) };
  },

  // Plays a replay back headlessly. Returns { wave, kills, ticks, error? }.
  run(rep, opts = {}) {
    const maxTicks = opts.maxTicks || 60 * 60 * 60 * 6; // 6 hours of game time
    const g = new DD.Game(rep.seed);
    g.daily = rep.daily;
    g.autoPlay = rep.autoPlay !== false;
    g.replayLog = null; // don't record while replaying
    const step = DD.CONFIG.fixedStep;
    const acts = rep.actions || [];
    let i = 0, tick = 0, error = null;
    while (tick < maxTicks) {
      while (i < acts.length && acts[i][0] === tick) {
        const [, name, ...args] = acts[i++];
        if (!this.ACTIONS.includes(name)) { error = `unknown action ${name}`; break; }
        const res = g[name](...args.map(a => this.unpack(g, a)));
        if (res != null && !error) error = `action ${i - 1} (${name} at tick ${tick}) failed: ${res}`;
      }
      if (error) break;
      if (i < acts.length && acts[i][0] < tick) { error = 'actions out of order'; break; }
      if (g.phase === 'over' || tick >= rep.ticks) break;
      g.update(step);
      tick++;
    }
    if (!error && i < acts.length) error = `${acts.length - i} actions after the run ended`;
    return { wave: g.wave, kills: g.kills, ticks: tick, over: g.phase === 'over', error, game: g };
  },
};

DD.Replay.install();
