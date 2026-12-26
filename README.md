# TeamStats.Pro game

A modified build of [OpenFront](https://github.com/openfrontio/OpenFrontIO)
(AGPL-3.0), live at <https://play.teamstats.pro>: a host creates a lobby and
invites players with a link or code. Not affiliated with or endorsed by
OpenFront. © OpenFront and Contributors.

## What is different from OpenFront

- No OpenFront accounts, store, ads, ranked queue or game archive
  (`ServerEnv.openFrontApi()` is false; the client never calls their API).
- Players may log in with Discord through teamstats.pro (`/login` in
  `teamstats/front.cjs`, a signed ticket from the site). Logged-in players keep
  their settings and skin on the account; guests can play and host too
  (`GUEST_HOSTS=off` turns guest hosts off).
- Lobby modes: Fog of War, Commanders & Buffs, King of the Hill, Airports and
  Planes, Self Economy, Troops and Workers, Boss Mode, Improved Teams, Humans vs
  Strong Nations, Test Limit, manual teams, scheduled start.
  `src/client/utilities/ModeRules.ts` says which exclude each other.
- Public lobbies, clans (kept by the site, `src/client/TspClans.ts`), a skin
  gallery, map gallery and free effects.
- Finished games are kept on disk for "Last games" and replays
  (`GAME_RECORDS_DIR`, on Railway the volume at `/data`). A replay plays only on
  the build it was recorded on.
- TeamStats.Pro look: `teamstats/theme.css` (inlined into `index.html` by
  `teamstats/inline-theme.cjs`), own logo and icons in `teamstats/brand/`
  (OpenFront's `proprietary/` assets are never used).
- One player per browser tab (persistent ID in sessionStorage);
  `src/client/ReturnToGame.ts` gives a closed tab's country back.

## Run locally

Needs Node 24.

```sh
npm ci --ignore-scripts
sh teamstats/rebuild-local.sh # client build into static/
PLAY_SITE=http://localhost:3010 PORT=8095 sh teamstats/start.sh
```

Open `http://localhost:8095/`. Always set `PLAY_SITE` to a local copy of the
site: without it, results and statistics go to the real teamstats.pro.
`teamstats/front.cjs` is the single public port (it does what OpenFront's
nginx.conf does: `/wN/...` to worker N, everything else to the master on 3000).

## Deploy

A push to `main` deploys to Railway (Dockerfile in the repo root). An update
ends the running matches: the players are told, and the matches are saved without
a winner (`railway.json` gives the old server 12 seconds for that). The admin
panel of teamstats.pro lists the running matches: look there first.

The repo stays public (AGPL: players can get the source of the running version).
