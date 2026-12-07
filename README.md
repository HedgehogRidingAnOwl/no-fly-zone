# No-Fly Zone

A browser-based roguelike tower defense game about modern drone warfare. You run air defense for a region: lay roads to carry supply, place air-defense towers, call in supports, and survive as many waves of drones as you can. Every run has a new random hex map, attack edge, shop stock and sector choices.

**Status:** v0.2 prototype. Every balance number is a first-pass guess.

## The roguelike layer

- **Seeds and a daily run.** The same seed and the same choices give the same run. The simulation runs in fixed 1/60 s steps and each system (combat, drone AI, each wave, each offer) has its own seeded random stream, so what you're offered never depends on how a fight went.
- **Commander** (pick 1 of 3 at the start): a perk and a drawback for the whole run.
- **Requisition shop:** open it between waves (Q) to spend funds on doctrines, tower mutations and services. Restocks every 5 waves.
- **Sector map:** after each boss (every 10 waves) pick 1 of 3 sectors. A sector sets the drone mix and night waves for the next 10, gives a perk and an end reward, and brings one enemy upgrade for the rest of the run.
- **Tough calls** between waves: evacuate a civilian site (payout scales with its HP), conscript its workers, or dismantle a strategic site.
- **Run recap:** your score, best tower, and what got you.

## Play locally

No build step and nothing to install. Open `index.html` in a browser, or serve the folder:

```
python -m http.server 8000
```

then visit http://localhost:8000. Pick a daily run, a random run, or type a seed on the start screen. Adding `#seed-12345` to the URL pre-fills a seed.

## Hosting on GitHub Pages

Push this folder to a public repo, then in the repo go to Settings > Pages and choose "Deploy from a branch", branch `main`, folder `/ (root)`. The game will be at `https://<username>.github.io/<repo-name>/`.

## Install it as an app (phones and desktops)

The Pages site is an installable web app. On Android, open it in Chrome and tap **Install app** (or menu > **Add to Home screen**). On a computer, use the install icon in Chrome or Edge's address bar. On an iPhone, tap Share > **Add to Home Screen** in Safari.

- **Offline:** once it's been opened online, the game runs with no connection. Sign-in and the leaderboard come back when you're online.
- **Updates:** every push to `main` reaches the app the next time it's opened online. Nothing to rebuild.
- **Saves:** a signed-in player's run is saved after every wave, to the database and to the device. If the connection drops, it keeps saving on the device; when it's back, the newer of the two copies wins.

`sw.js` (the service worker) lists the files it keeps for offline play. Add new files there too, or they only work offline after one online visit. `python3 tools/make-icons.py` redraws the icons.

## Daily leaderboard (optional)

Players can sign in with Discord (it only shares an account ID) and post their daily runs to a leaderboard. Every upload carries a replay of the run, and a checker in GitHub Actions replays it before it counts. It's off until `config.js` is filled in; [SETUP.md](SETUP.md) has the steps. It shares one Supabase project with Supply Line.

**If you change the game rules** (anything that changes how a run plays out), bump `DD.SIM_VERSION` in `js/replay.js` and run `node tools/snapshot-sim.js`. The Sim version check on GitHub catches it if you forget.

## Code layout

| File | What it does |
| --- | --- |
| `js/data.js` | Every balance number: towers, upgrades, drones, sites, supports, waves, commanders, Requisition items, sectors, threats |
| `js/rng.js` | Seeded random numbers, seed mixing, daily seed |
| `js/hex.js` | Hex grid math |
| `js/map.js` | Map generation |
| `js/network.js` | Roads and the supply network |
| `js/towers.js` | Tower stats, targeting, firing, projectiles |
| `js/drones.js` | Drone targeting and flight AI |
| `js/game.js` | Game state and rules: building, waves, damage, supports, choices, tough calls, run stats |
| `js/replay.js` | Records every player action so a run can be replayed exactly; `SIM_VERSION` |
| `js/online.js` | Discord sign-in, run uploads and the daily leaderboard (dormant without `config.js`) |
| `js/render.js` | Drawing on the canvas |
| `js/ui.js` | Panels, buttons, mouse and keyboard |
| `js/fx.js` | Settings, map overlays, damage numbers, kill feed and synthesized sound effects. Only watches the game, so it never affects runs or replays |
| `js/main.js` | Starts the fixed-timestep game loop |
| `tools/build_single.py` | Bundles everything into one HTML file (optional) |
| `tools/verify-runs.js` | The run checker GitHub Actions runs every 10 minutes |
| `tools/snapshot-sim.js` | Freezes the rules for the current `SIM_VERSION` into `sim/` |
| `tools/replay-test.js` | Bot runs that check replays come out identical |
| `supabase/schema.sql` | Database tables and security rules |

Plain JavaScript, no frameworks or bundler. To tune the game, start with `js/data.js`.

## Controls

Press ? in the top bar for the in-game Field Manual (full rules, every tower, drone, support, shop item and sector).

1-6 pick a tower, R road, X remove road, Space launch the next wave, P pause, Esc or right-click cancels. Drag to paint roads.
