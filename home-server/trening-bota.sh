#!/bin/sh
# Nocny trening bota 1v1 na domowym serwerze (Bembe 2026-12-29): bot gra sam ze sobą i dobiera swoje liczby.
# Uruchamia go trening-bota.timer jako użytkownik "trening". Gry na żywo nie zmienia: wynik czeka w $STAN,
# a do gry trafia dopiero z następnym "wypchnij" (kopia pliku do teamstats/trainer-bot.json).
set -eu
DOM="${DOM:-/opt/trening-bota}"
STAN="$DOM/stan/trainer-bot.json"
cd "$DOM/app"
STARY=$(git rev-parse HEAD)
# bez internetu trenuje dalej na tym, co ma
git pull --ff-only --quiet || echo "Nie udało się pobrać nowego kodu, trenuję na starym"
if [ ! -d node_modules ] || [ "$STARY" != "$(git rev-parse HEAD)" ]; then
  npm ci --ignore-scripts --engine-strict=false --no-audit --no-fund --silent
fi
mkdir -p "$DOM/stan"
[ ! -f "$STAN" ] || cp "$STAN" "$STAN.wczoraj"
node --import tsx scripts/trainer/train.ts \
  --state "$STAN" --workers "${RDZENIE:-3}" --minutes "${MINUTY:-300}" --check "${GRY_TESTU:-40}"
# Potem speedruny na tych samych rdzeniach
exec node --import tsx scripts/trainer/train-speedrun.ts \
  --state "$STAN" --workers "${RDZENIE:-3}" --minutes "${MINUTY_SPEEDRUN:-90}"
