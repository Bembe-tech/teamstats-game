#!/bin/sh
# TeamStats.Pro game: OpenFront's server (master :3000 + workers :3001..) and our front proxy on $PORT.
# Needs a built client in static/ (npx vite build). ACCESS_KEY = the secret of the host link (/?key=...).
cd "$(dirname "$0")/.."
export GAME_ENV="${GAME_ENV:-prod}"
export NUM_WORKERS="${NUM_WORKERS:-1}"
export INSTANCE_LETTER="${INSTANCE_LETTER:-a}"
export DOMAIN="${DOMAIN:-localhost}"
# Full 40-character hash (Railway gives it; the Docker image has no .git): saved game records need it
# (or "DEV") to replay, and a replay only plays on the same build it was recorded on.
export GIT_COMMIT="${GIT_COMMIT:-${RAILWAY_GIT_COMMIT_SHA:-$(git rev-parse HEAD 2> /dev/null || echo DEV)}}"
export TURNSTILE_SITE_KEY="${TURNSTILE_SITE_KEY:-none}"
export API_KEY="${API_KEY:-$(node -e 'console.log(require("crypto").randomBytes(16).toString("hex"))')}"
export ADMIN_BOT_API_KEY="${ADMIN_BOT_API_KEY:-$API_KEY}"
# the workers hand finished games to the front on this port (SiteLink.ts -> /internal/game-result)
export TSP_FRONT_PORT="${PORT:-8080}"
# The front is the only way in: if it ever stops, it starts again (the games themselves run in Server.ts).
(
  while true; do
    node teamstats/front.cjs
    echo "TeamStats.Pro front stopped (code $?), starting it again in 2 s"
    sleep 2
  done
) &
# node itself (no npx around it), so that the SIGTERM of an update reaches the server
exec node --import tsx src/server/Server.ts
