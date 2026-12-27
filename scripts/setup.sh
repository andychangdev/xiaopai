#!/bin/bash
# Gets this laptop running the code that's here: on a new laptop, and again
# after every pull (`npm run latest` does both). Safe to run any time: it
# never changes the locked versions or replaces an existing database.
set -e
cd "$(dirname "$0")/.."
echo $$ >.setup-unfinished # the Dock icon offers to try again while this is here
unset XIAOPAI_DB # the Dock icon only ever uses the project's own xiaopai.db

# The Dock icon's server: old code fails on a migrated database. The next
# click starts it again on the new build.
kill $(lsof -ti tcp:3210 -sTCP:LISTEN) 2>/dev/null || true

# ci, not install: exactly what package-lock.json says, without editing it
npm ci
# Before the database, so a failed build leaves the data as it was
npm run build

if [ -s xiaopai.db ]; then
  mkdir -p backups
  sqlite3 xiaopai.db ".backup 'backups/xiaopai-$(date +%Y-%m-%d-%H%M%S).db'"
  npm run db:migrate
else
  npm run db:migrate
  npm run db:seed
fi

[ -d "$HOME/Applications/Roster.app" ] || scripts/launcher/make-app.sh
rm .setup-unfinished
echo "Ready. Open Roster from ~/Applications or the Dock."
