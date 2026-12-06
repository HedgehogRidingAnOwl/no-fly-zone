# Putting No-Fly Zone's daily leaderboard online

The game itself needs nothing but GitHub Pages. This guide switches on the optional online part: **Sign in with Discord** and a **daily leaderboard**. It uses the same setup as Supply Line, and both games share **one Supabase project** (one player name across both games, one Discord app, one set of keys).

When you're done:

- players can sign in with Discord. Discord only shares each player's account ID with the game: no email, username or picture;
- every daily run a signed-in player finishes is uploaded with its replay;
- a checker in GitHub Actions replays each upload every 10 minutes, and only runs that replay to the same result appear on the board;
- the board ranks each player's best checked run for the day: most waves, then most kills.

**Cost:** nothing on free plans. Free Supabase projects pause after about a week with little activity (see [Keeping it running](#keeping-it-running)).

Keep a text file open to paste values into as you go:

```
Pages URL:             https://hedgehogridinganowl.github.io/no-fly-zone/
Supabase project URL:  https://xxxxxxxx.supabase.co
Publishable key:       sb_publishable_...     (public, goes in config.js)
Secret key:            sb_secret_...          (private, GitHub secrets only)
Supabase callback:     https://xxxxxxxx.supabase.co/auth/v1/callback
Discord client ID:     1234567890...
Discord client secret: ...                    (private, GitHub secrets only)
```

**Already set up Supabase for Supply Line?** Then skip steps 1 and 3, do step 2's SQL part, add the No-Fly Zone address in step 4, and carry on from step 5. You can skip the Discord workflow in step 6 too: it's set per Supabase project, not per game.

---

## 1. Create the shared Supabase project

1. Go to [supabase.com](https://supabase.com) and sign in (signing in with GitHub is easiest).
2. Click **New project**. Pick your organization (the free plan is fine). Since both games share it, give it a shared name like `hedgehog-games`. Generate a database password and save it in your password manager. Pick the region closest to most of your players, leave the security options at their defaults, and click **Create new project**. It takes a couple of minutes.
3. Click **Connect** at the top of the project page. Copy the **Project URL** (`https://xxxxxxxx.supabase.co`) and the **publishable key** (`sb_publishable_...`) into your notes. If your project shows the older **anon** key (a long `eyJ...` string) instead, that works too.

## 2. Create the tables

1. In the left sidebar, open **SQL Editor** and start a new query.
2. Open [`supabase/schema.sql`](supabase/schema.sql) from this repository, copy **all** of it, paste it in and click **Run**. Supabase may warn about destructive operations: those are `drop ... if exists` lines that make the script safe to re-run, so confirm. You should see "Success. No rows returned."

It creates the shared `profiles` table (the same one Supply Line uses) plus No-Fly Zone's own `nfz_runs` table and `nfz_daily_board` view. It's safe to run before or after Supply Line's `schema.sql`, and safe to run again later.

## 3. Create the Discord app

The game asks Discord only for an account ID. Supabase's built-in Discord option always asks for the player's email (and gets their username and picture too), so the game uses its own Discord setup instead, which a workflow creates in step 6. **Leave Discord switched off in Supabase's provider list.**

1. Your Supabase callback URL is your project URL followed by `/auth/v1/callback`. Note it down.
2. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and click **New Application**. Players see its name on Discord's "Authorize" screen, and both games share it, so use a name that covers both. Accept the terms and click **Create**.
3. Click **OAuth2** in the left panel.
   - Under **Redirects**, click **Add Redirect**, paste the Supabase callback URL and click **Save Changes**.
   - Copy the **Client ID** into your notes.
   - Click **Reset Secret** and copy the **Client Secret** right away (Discord only shows it once).

Nothing else changes in the Discord portal: no bot, and no scopes to pick.

## 4. Tell Supabase where the games live

In Supabase, go to **Authentication > URL Configuration**:

- **Site URL:** `https://hedgehogridinganowl.github.io/no-fly-zone/` (or Supply Line's address; it's only the fallback).
- **Redirect URLs:** click **Add URL** for each game:
  - `https://hedgehogridinganowl.github.io/no-fly-zone/**`
  - `https://hedgehogridinganowl.github.io/supply-line/**` (when Supply Line goes online)

Click **Save**. Without this, sign-in sends players back to the wrong page.

## 5. Fill in config.js

Edit [`config.js`](config.js) on GitHub (open it and click the pencil icon):

```js
window.NFZ_CONFIG = {
  supabaseUrl: "https://xxxxxxxx.supabase.co",
  supabaseAnonKey: "sb_publishable_...",
  providers: ["custom:discord"]
};
```

The publishable key is made to be public: it can only do what the database's security rules allow. Players can only add runs as themselves, and nobody but the checker can mark a run as checked. **Never put the secret key in this file.**

Commit. Pages updates within a couple of minutes. Hard refresh (Ctrl+Shift+R, or Cmd+Shift+R on a Mac): the start screen should now show **Today's leaderboard · Sign in with Discord**, and the top bar a **Leaderboard** button.

## 6. Add the GitHub secrets and run the workflows

1. In Supabase, open **Project Settings > API Keys** and copy a **secret key** (`sb_secret_...`). Create one if none is listed. Older projects can use the **service_role** key.
2. In the `no-fly-zone` repository, go to **Settings > Secrets and variables > Actions**. Stay on the **Secrets** tab and use **New repository secret** to add these, with exactly these names:
   - `SUPABASE_URL`: the project URL.
   - `SUPABASE_SERVICE_KEY`: the secret key.
   - `DISCORD_CLIENT_ID`: the Discord client ID.
   - `DISCORD_CLIENT_SECRET`: the Discord client secret.
3. Open the **Actions** tab (enable workflows if GitHub asks). Click **Set up Discord sign-in**, then **Run workflow > Run workflow**. After about 30 seconds you should get a green tick, and the **Create or update the Discord provider** step should say `scopes: openid` and `sign in without an email allowed: yes`. A red cross comes with an explanation under **Annotations**. You only need this once per Supabase project.
4. Click **Verify runs**, then **Run workflow > Run workflow**. You should get a green tick and "Checked 0 runs, 0 verified."

From now on the checker runs by itself every 10 minutes. GitHub's schedules are best effort, so a check can occasionally take 15 to 20 minutes.

## 7. Test it

1. Open the game and click **Sign in with Discord** on the start screen. Discord's authorize screen should not mention your email. You land back in the game signed in.
2. Click **Today's leaderboard** and pick your leaderboard name.
3. Play today's daily run until it ends (losing quickly is fine). The recap says it was posted.
4. Run **Actions > Verify runs** (or wait 10 minutes). Reopen the leaderboard: your run is on it.
5. Playing a daily while signed out? The run is kept on that device and posts the next time you open the game signed in (runs from today and yesterday only).

---

## Keeping it running

- **Changing the game rules.** Uploaded runs are checked by replaying them, so the checker needs the exact rules each run was played on. They're frozen in `sim/v<N>.js`. When you change anything that changes how runs play out (numbers, towers, drones, waves, choices), bump `DD.SIM_VERSION` in `js/replay.js` and run `node tools/snapshot-sim.js`, then commit the new `sim/` file. Each version gets its own daily board. If you forget, the **Sim version** check on GitHub goes red and says so. Changes that don't affect runs (text, colours, the interface) don't need a bump; `node tools/snapshot-sim.js` tells you which kind you made.
- **Supabase pausing.** Free projects pause after about a week of low activity (Supabase emails you first). The game keeps working; sign-in and the board come back when you click **Resume project** in the Supabase dashboard.
- **GitHub turns off the checker after 60 quiet days.** Any push counts as activity. If runs stay "waiting to be checked", go to **Actions > Verify runs** and click **Enable workflow**.
- **Moderation.** In Supabase's **Table Editor**, rename a player in `profiles` or delete a run in `nfz_runs`. Each player can upload at most 60 runs an hour.
- **What's stored.** For each signed-in player: the name they chose, and their uploaded daily runs (seed, result and replay). Sign-in stores their Discord account ID and nothing else from Discord. Deleting a player under **Authentication > Users** removes their profile and runs from both games.

## Troubleshooting

| What you see | Fix |
|---|---|
| No sign-in or leaderboard links | `config.js` isn't filled in, or the old copy is cached. Check the file on GitHub, then hard refresh. |
| Discord says the redirect URI is invalid | The redirect in the Discord portal must exactly match Supabase's callback URL, ending in `/auth/v1/callback`. |
| "Unsupported provider" or "Provider is not enabled" | Run **Actions > Set up Discord sign-in**, and check that `config.js` says `providers: ["custom:discord"]`. |
| Discord asks for your email | `config.js` says `"discord"` (Supabase's built-in option). Change it to `"custom:discord"` and switch Discord off under **Authentication > Sign In / Providers**. |
| Sign-in lands on the wrong page, or you're not signed in afterwards | Check **Redirect URLs** in step 4, including the trailing `/**`. |
| Runs stay "waiting to be checked", or **Verify runs** fails | Open the latest **Verify runs** run in the Actions tab. **Annotations** says what's wrong: a missing or wrong secret, the publishable key used instead of the secret key, a paused project, or a database that needs `schema.sql` run again. |
| A run "didn't pass the check" | The leaderboard shows the reason. After an update, the usual one is a rule change without a `SIM_VERSION` bump. |

## Trying it on your own computer

Sign-in needs the page served over http. From the folder, run `python3 -m http.server 8000`, add `http://localhost:8000/**` to **Redirect URLs** in Supabase, and open `http://localhost:8000/`.
