// online.js
// Discord sign-in and the daily leaderboard. Dormant until config.js fills in window.NFZ_CONFIG:
// without it (or offline) the game never loads anything from the network.
// Finished daily runs from signed-in players upload with their replay. A checker in GitHub Actions
// (tools/verify-runs.js) replays each one, and only checked runs appear on the board.

DD.Online = {
  cfg: null, sb: null, user: null, profile: null, ready: false, failed: false,
  boardDay: null, editingName: false,
  LIB: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js',
  PROVIDERS: { 'custom:discord': 'Discord', discord: 'Discord', github: 'GitHub', google: 'Google' },
  UNSENT: 'nfz-unsent',

  get on() { return !!this.cfg; },
  esc(s) { return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); },
  name() { return (this.profile && this.profile.display_name) || 'Player'; },
  defaultName(n) { return /^Player(-[0-9a-f]{4})?$/.test(n || ''); },
  ui() { return DD.app && DD.app.ui; },
  toast(t) { const u = this.ui(); if (u) u.toast(t); },
  lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: fine */ } },

  async init() {
    const c = window.NFZ_CONFIG;
    if (!c || !c.supabaseUrl || !c.supabaseAnonKey) return;
    this.cfg = c;
    const b = document.getElementById('boardBtn');
    if (b) b.hidden = false;
    const ui = this.ui();
    if (ui && ui.modalKind === 'start') ui.showStart(); // add the sign-in and leaderboard links
    this.redraw();
    try {
      if (!(window.supabase && window.supabase.createClient)) await this.loadScript(this.LIB);
      this.sb = window.supabase.createClient(c.supabaseUrl, c.supabaseAnonKey,
        { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } });
      const { data } = await this.sb.auth.getSession();
      await this.setUser(data && data.session ? data.session.user : null);
      this.sb.auth.onAuthStateChange((ev, session) => { this.setUser(session ? session.user : null); });
      this.ready = true;
      // tidy the sign-in code out of the address bar
      if (/[?&](code|error)=/.test(location.search)) try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* fine */ }
    } catch (e) {
      console.warn('No-Fly Zone online features unavailable:', e);
      this.sb = null; this.failed = true;
    }
    this.redraw();
  },

  loadScript(src) {
    return new Promise((ok, bad) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => bad(new Error("couldn't load " + src));
      document.head.appendChild(s);
    });
  },

  async setUser(u) {
    const was = this.user && this.user.id;
    this.user = u || null;
    if ((u && u.id) === was) return;
    this.profile = null;
    if (u) {
      try { const { data } = await this.sb.from('profiles').select('display_name').eq('id', u.id).single(); this.profile = data || null; } catch (e) { /* fine */ }
      if (this.defaultName(this.name())) this.toast(`Signed in as ${this.name()}. Pick your leaderboard name under Leaderboard.`);
      this.sendUnsent();
      this.loadSave();
    } else this.save = null;
    this.redraw();
  },

  // Re-draws whichever online bits are on screen.
  redraw() {
    const ui = this.ui();
    if (!ui) return;
    if (ui.modalKind === 'board') this.renderBoard();
    for (const id of ['startOnline', 'runUpload', 'startResume']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.innerHTML = id === 'startOnline' ? this.startInner() : id === 'startResume' ? this.resumeInner() : this.uploadInner(ui.g);
    }
  },

  // ---------- sign-in ----------
  async signIn(provider) {
    if (!this.sb) return 'Online features are unavailable right now';
    const g = this.ui() && this.ui().g;
    if (g && g.daily && g.phase === 'over') this.keepUnsent(g);
    const { error } = await this.sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname } });
    if (error) this.toast("Couldn't start sign-in: " + error.message);
    return null;
  },
  async signOut() {
    if (this.sb) await this.sb.auth.signOut();
    await this.setUser(null);
    this.toast('Signed out.');
  },
  async saveName(v) {
    v = String(v || '').trim().slice(0, 24);
    if (!v) { this.toast('Type a name first'); return; }
    const { error } = await this.sb.from('profiles').update({ display_name: v }).eq('id', this.user.id);
    if (error) { this.toast("Couldn't save the name."); return; }
    this.profile = { ...(this.profile || {}), display_name: v };
    this.editingName = false;
    this.toast('Leaderboard name saved.');
    this.redraw();
  },

  // ---------- uploading runs ----------
  rowFor(g) {
    const rep = DD.Replay.export(g);
    return { sim_version: DD.SIM_VERSION, seed: g.seed, daily: g.daily, commander: g.commander,
      claimed_wave: g.wave, kills: g.kills, replay: rep, public: true };
  },
  keepUnsent(g) {
    if (g.uploadState === 'sent' || g.keptUnsent) return;
    g.keptUnsent = true;
    const list = this.lsGet(this.UNSENT, []).filter(r => r && r.daily && this.recentDay(r.daily));
    list.push(this.rowFor(g));
    this.lsSet(this.UNSENT, list.slice(-5));
  },
  recentDay(day) { return Math.abs(Date.now() - new Date(day + 'T12:00:00').getTime()) < 2 * 864e5; },
  async upload(row) {
    const { error } = await this.sb.from('nfz_runs').insert(row);
    if (error) throw error;
  },
  async sendUnsent() {
    const list = this.lsGet(this.UNSENT, []);
    if (!list.length || !this.sb || !this.user) return;
    const left = [];
    let n = 0;
    for (const r of list) {
      if (!r || !this.recentDay(r.daily) || r.sim_version !== DD.SIM_VERSION) continue;
      try { await this.upload(r); n++; } catch (e) { console.warn(e); left.push(r); }
    }
    this.lsSet(this.UNSENT, left);
    if (n) {
      this.toast(`Posted ${n} daily run${n === 1 ? '' : 's'} from this device. ${n === 1 ? 'It shows' : 'They show'} on the board once checked.`);
      const g = this.ui() && this.ui().g;
      if (g && g.keptUnsent && g.uploadState !== 'sent') g.uploadState = 'sent';
      this.redraw();
    }
  },
  // ---------- auto-save (signed-in players): after every wave, the run's action log goes to nfz_saves ----------
  async loadSave() {
    try {
      const { data, error } = await this.sb.from('nfz_saves').select('sim_version,seed,daily,wave,replay,updated_at').eq('user_id', this.user.id).maybeSingle();
      if (error) throw error;
      this.save = data || null;
    } catch (e) { console.warn('Could not load your saved run:', e); this.save = null; }
    this.redraw();
  },
  // Called on every UI refresh: saves once each time a wave ends.
  maybeSave(g) {
    if (!this.sb || !this.user || g.restoring || g.wave === 0 || g.phase === 'wave' || g.phase === 'over' || g.savedWave === g.wave) return;
    g.savedWave = g.wave;
    const row = { user_id: this.user.id, sim_version: DD.SIM_VERSION, seed: g.seed, daily: g.daily || null, wave: g.wave,
      replay: DD.Replay.export(g), updated_at: new Date().toISOString() };
    this.save = row;
    this.sb.from('nfz_saves').upsert(row, { onConflict: 'user_id' }).then(({ error }) => { if (error) console.warn('Auto-save failed:', error); });
  },
  clearSave(g) {
    if (!this.sb || !this.user || !this.save || g.restoring || +this.save.seed !== g.seed) return;
    this.save = null;
    this.sb.from('nfz_saves').delete().eq('user_id', this.user.id).then(({ error }) => { if (error) console.warn(error); });
  },
  resumeHTML() { return this.on ? `<div id="startResume">${this.resumeInner()}</div>` : ''; },
  resumeInner() {
    const s = this.save;
    if (!s || !this.user) return '';
    const when = new Date(s.updated_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    if (s.sim_version !== DD.SIM_VERSION) return `<p class="muted small">Your saved run (wave ${s.wave}) is from an older version of the game and can't be continued.</p>`;
    return `<button class="start-opt primary" data-act="resume"><b>Continue your run</b><span>Wave ${s.wave} · ${s.daily ? 'daily ' + s.daily : 'seed ' + s.seed} · saved ${when}</span></button>`;
  },
  // Rebuilds the saved run by replaying its actions at full speed, a chunk at a time so the page stays responsive.
  resume() {
    const s = this.save, app = DD.app, ui = this.ui();
    if (!s || s.sim_version !== DD.SIM_VERSION) return 'That save can no longer be continued';
    const rep = s.replay, acts = rep.actions || [], step = DD.CONFIG.fixedStep;
    const keepSpeed = app.speed || 1;
    ui.started = true;
    app.newRun(+s.seed, s.daily || null);
    app.setSpeed(0); // the frame loop must not advance the game while we rebuild it
    const g = app.game;
    g.restoring = true;
    g.autoPlay = rep.autoPlay !== false;
    let i = 0, fail = null;
    ui.openModal('restore', `<div class="start"><h2>Restoring your run</h2><p class="muted" id="restoreTxt">Replaying to wave ${s.wave}…</p></div>`);
    const chunk = () => {
      const end = Math.min(rep.ticks, g.tick + 6000);
      while (!fail && g.tick < end) {
        while (i < acts.length && acts[i][0] === g.tick) {
          const [, name, ...args] = acts[i++];
          const res = DD.Replay.ACTIONS.includes(name) ? g[name](...args.map(a => DD.Replay.unpack(g, a))) : 'unknown action';
          if (res != null) { fail = res; break; }
        }
        if (!fail) g.update(step);
      }
      if (!fail && g.tick < rep.ticks) {
        const el = document.getElementById('restoreTxt');
        if (el) el.textContent = `Replaying to wave ${s.wave}… now at wave ${g.wave}`;
        setTimeout(chunk, 0);
        return;
      }
      while (!fail && i < acts.length && acts[i][0] === g.tick) { const [, name, ...args] = acts[i++]; fail = g[name](...args.map(a => DD.Replay.unpack(g, a))); }
      g.restoring = false;
      g.savedWave = g.wave;
      ui.closeModal();
      if (fail || g.wave !== s.wave) {
        console.warn('Restore failed', fail, g.wave, s.wave);
        ui.toast("Sorry, that save couldn't be restored. Starting a fresh run on the same seed.");
        app.newRun(+s.seed, s.daily || null);
        app.setSpeed(keepSpeed);
        return;
      }
      if (g.autoPlay !== app.autoPlay) g.setAutoPlay(app.autoPlay);
      ui.toast(`Run restored at wave ${g.wave}. Paused: press P or pick a speed when you're ready.`);
      ui.refresh(true);
    };
    setTimeout(chunk, 30);
    return null;
  },

  // Called once when a run ends.
  onRunOver(g) {
    this.clearSave(g);
    if (!this.on || !g.daily || g.uploadState) return;
    if (!this.user || !this.sb) { g.uploadState = 'signedout'; this.keepUnsent(g); return; }
    g.uploadState = 'uploading';
    this.upload(this.rowFor(g)).then(
      () => { g.uploadState = 'sent'; this.redraw(); },
      (e) => { console.warn(e); g.uploadState = 'failed'; this.keepUnsent(g); this.redraw(); });
  },

  // ---------- bits of other screens ----------
  startHTML() { return this.on ? `<div id="startOnline" class="online-row">${this.startInner()}</div>` : ''; },
  startInner() {
    const who = this.user ? `Signed in as <b>${this.esc(this.name())}</b>` : this.sb ? '<button class="linkish" data-act="signin">Sign in with Discord</button> to post daily runs'
      : this.failed ? "sign-in couldn't load right now" : 'connecting…';
    return `<button class="linkish" data-act="board">Today's leaderboard</button>${who ? ' · ' + who : ''}`;
  },
  recapHTML(g) { return this.on && g.daily ? `<p id="runUpload" class="upload-line">${this.uploadInner(g)}</p>` : ''; },
  uploadInner(g) {
    if (!g || !g.daily) return '';
    const board = ' <button class="linkish" data-act="board">See the leaderboard</button>';
    switch (g.uploadState) {
      case 'uploading': return 'Posting your run to today\'s leaderboard…';
      case 'sent': return `Posted to today's leaderboard. It appears there once the checker has replayed it, usually within 10–20 minutes.${board}`;
      case 'failed': return `Couldn't post this run right now. It's kept on this device and posts next time you open the game signed in.${board}`;
      default: return this.sb
        ? `<button class="linkish" data-act="signin">Sign in with Discord</button> to post this run to today's leaderboard. It's kept on this device until you do.${board}`
        : `Online features are unavailable right now, so this run wasn't posted.`;
    }
  },

  // ---------- the leaderboard ----------
  showBoard(day) {
    this.boardDay = day || this.boardDay || DD.todayKey();
    this.ui().openModal('board', '<div id="boardWrap"></div>', 'mid board-modal');
    this.renderBoard();
  },
  dayShift(day, n) {
    const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  renderBoard() {
    const wrap = document.getElementById('boardWrap');
    if (!wrap) return;
    const today = DD.todayKey(), day = this.boardDay, yest = this.dayShift(today, -1);
    const tab = (d, label) => `<button class="${d === day ? 'on' : ''}" data-act="boardday" data-arg="${d}">${label}</button>`;
    let acct;
    if (!this.sb) acct = `<p class="muted">${this.failed ? "Online features couldn't load. You can keep playing; the leaderboard is back when the connection is." : 'Connecting…'}</p>`;
    else if (!this.user) {
      acct = `<div class="acct"><button class="big-btn" data-act="signin">Sign in with Discord</button>
        <p class="muted small">Discord only tells the game your account's ID number: not your email, username or picture. You pick the name shown here. Signing in reloads the page, so finish your run first.</p></div>`;
    } else if (this.editingName || this.defaultName(this.name())) {
      acct = `<div class="acct"><label for="nameInput">Your leaderboard name</label>
        <div class="seed-row"><input id="nameInput" maxlength="24" value="${this.esc(this.name())}"><button data-act="savename">Save</button></div>
        <p class="muted small">Signed in with Discord. <button class="linkish" data-act="signout">Sign out</button></p></div>`;
    } else {
      acct = `<p class="acct">Signed in as <b>${this.esc(this.name())}</b> · <button class="linkish" data-act="editname">Change name</button> · <button class="linkish" data-act="signout">Sign out</button></p>`;
    }
    wrap.innerHTML = `<div class="man-head"><h2>Daily leaderboard</h2><button class="ghost" data-act="close" aria-label="Close">✕</button></div>
      <div class="board-tabs">${tab(today, 'Today')}${tab(yest, 'Yesterday')}</div>
      <p class="muted small">${day} · seed ${DD.dailySeed(day)}. Everyone gets the same map, waves and offers. Each player's best checked run counts: most waves, then most kills.</p>
      ${acct}
      <div id="boardRows"><p class="muted">${this.sb ? 'Loading…' : ''}</p></div>
      ${day === today ? `<div class="row-btns"><button class="big-btn" data-act="start" data-arg="daily">Play today's run</button></div>` : ''}`;
    const input = document.getElementById('nameInput');
    if (input) input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') this.ui().action('savename'); });
    if (this.sb) this.loadBoard(day);
  },
  async loadBoard(day) {
    const box = () => document.getElementById('boardRows');
    try {
      const { data, error } = await this.sb.from('nfz_daily_board')
        .select('user_id,display_name,wave,kills,commander,attempts,created_at')
        .eq('daily', day).eq('sim_version', DD.SIM_VERSION)
        .order('wave', { ascending: false }).order('kills', { ascending: false }).order('created_at', { ascending: true }).limit(100);
      if (error) throw error;
      let mine = '';
      if (this.user) {
        const p = await this.sb.from('nfz_runs').select('status,claimed_wave,reason').eq('user_id', this.user.id).eq('daily', day).neq('status', 'verified');
        const rows = p.data || [];
        const pend = rows.filter(r => r.status === 'pending').length, rej = rows.filter(r => r.status === 'rejected');
        if (pend) mine += `<p class="muted small">You have ${pend} run${pend === 1 ? '' : 's'} waiting to be checked. The checker runs every 10 minutes or so.</p>`;
        if (rej.length) mine += `<p class="muted small">${rej.length} of your runs didn't pass the check${rej[0].reason ? ` (${this.esc(rej[0].reason)})` : ''}.</p>`;
      }
      if (this.boardDay !== day || !box()) return;
      const cmdName = id => { const c = DD.COMMANDERS.find(x => x.id === id); return c ? c.name : ''; };
      const rows = (data || []).map((r, i) => `<tr class="${this.user && r.user_id === this.user.id ? 'me' : ''}"><td>${i + 1}</td><td>${this.esc(r.display_name || 'Player')}</td><td>${r.wave}</td><td>${r.kills ?? ''}</td><td>${this.esc(cmdName(r.commander))}</td><td>${r.attempts}</td></tr>`).join('');
      box().innerHTML = (rows
        ? `<div class="scroll"><table class="board-table"><thead><tr><th>#</th><th>Player</th><th>Wave</th><th>Kills</th><th>Commander</th><th>Tries</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="muted">No checked runs for this day yet. Runs from signed-in players show up a few minutes after they end.</p>`) + mine;
    } catch (e) {
      console.warn(e);
      if (box()) box().innerHTML = '<p class="muted">Couldn\'t load the leaderboard right now.</p>';
    }
  },

  // Buttons from ui.js's click handler. Returns an error message or null.
  action(act, arg) {
    switch (act) {
      case 'board': this.showBoard(DD.todayKey()); return null;
      case 'resume': return this.resume();
      case 'boardday': this.boardDay = arg; this.renderBoard(); return null;
      case 'signin': this.signIn((this.cfg.providers || ['custom:discord'])[0]); return null;
      case 'signout': this.signOut(); return null;
      case 'editname': this.editingName = true; this.renderBoard(); return null;
      case 'savename': { const i = document.getElementById('nameInput'); this.saveName(i && i.value); return null; }
    }
    return undefined;
  },
};
