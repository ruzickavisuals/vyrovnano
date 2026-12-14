#!/bin/sh
# Spustí aplikaci v ukázkovém režimu pro test v prohlížeči: zkopíruje soubory aplikace do dočasné složky,
# v kopii config.js vymaže klíč (bez klíče aplikace nikam nepřipojuje) a servíruje ji na localhostu.
# config.js v repozitáři se nemění. Port: PORT (výchozí 8123).
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT INT TERM
cd "$ROOT"
cp -R index.html styles.css privacy.html manifest.webmanifest ./*.js ui vendor brand "$DIR"/
sed -i.bak -E "s/^export const SUPABASE_KEY = '[^']*';/export const SUPABASE_KEY = '';/" "$DIR/config.js"
rm -f "$DIR/config.js.bak"
grep -q "^export const SUPABASE_KEY = '';" "$DIR/config.js" || { echo "demo-server: klíč v kopii config.js se nepodařilo vymazat" >&2; exit 1; }
cd "$DIR"
python3 -m http.server "${PORT:-8123}" --bind 127.0.0.1
