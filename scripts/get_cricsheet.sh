#!/usr/bin/env bash
# Downloads Cricsheet's archive to $1. If what arrives isn't a whole zip, waits and tries again (3 tries),
# then falls back to the last good copy in $2, so one bad download doesn't stop an update.
set -u
out=$1 keep=$2 url=${CRICSHEET_URL:-https://cricsheet.org/downloads/all_json.zip} wait=${RETRY_WAIT:-60}
good() { python3 -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); sys.exit(0 if len(z.namelist()) > 1000 else 1)' "$1" 2>/dev/null; }
mkdir -p "$keep"
for try in 1 2 3; do
  if curl -fsSL -A ipl-friends-league -o "$out" "$url" && good "$out"; then cp "$out" "$keep/all.zip"; echo "downloaded (try $try)"; exit 0; fi
  echo "try $try: not a whole zip"; [ "$try" = 3 ] || sleep "$wait"
done
if good "$keep/all.zip"; then cp "$keep/all.zip" "$out"; echo "using the last good copy, $(date -r "$keep/all.zip" -u +%F)"; exit 0; fi
echo "no good copy"; exit 1
