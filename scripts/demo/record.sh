#!/usr/bin/env bash
# Regenera en docs/assets/demo/ los GIF y el video del README (con VHS) y, de los mismos guiones, los .cast que
# reproduce el sitio (scripts/demo/tape-to-cast.py). Cada uno corre su guion, asi que emite por separado.
#
# Requiere python3, vhs (brew install vhs) y una config con credenciales de testing:
#   ARCLI_DEMO_CONFIG=~/Library/Preferences/arcli/config.json scripts/demo/record.sh
#
# Sin argumentos graba todos los guiones de docs/assets/tapes/; para grabar solo algunos, pasalos:
#   ARCLI_DEMO_CONFIG=... scripts/demo/record.sh docs/assets/tapes/consultar.tape
# Con --cast graba solo los .cast, sin necesitar VHS:
#   ARCLI_DEMO_CONFIG=... scripts/demo/record.sh --cast
#
# Usa un HOME temporal con una copia de esa config, asi la grabacion no muestra tus rutas ni toca tu config, y
# reemplaza el CUIT de la config por uno ficticio en la salida (scripts/demo/mask-cuit.mjs).
# Emite comprobantes reales en testing (homologacion), que no tienen validez fiscal.
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
config="${ARCLI_DEMO_CONFIG:?Indique la config con ARCLI_DEMO_CONFIG=/ruta/config.json}"
demo_home="$(mktemp -d)"
trap 'rm -rf "${demo_home:?}"' EXIT
gif=si
if [ "${1:-}" = "--cast" ]; then
  gif=no
  shift
fi

# macOS guarda la config de arcli en ~/Library/Preferences/arcli; Linux en ~/.config/arcli.
for dir in "$demo_home/Library/Preferences/arcli" "$demo_home/.config/arcli"; do
  mkdir -p "$dir"
  node -e '
    const fs = require("fs");
    const [source, target, tickets] = process.argv.slice(1);
    const config = JSON.parse(fs.readFileSync(source, "utf8"));
    // Testing siempre, sin preguntar por el PDF, y reutilizando el ticket WSAA (rate limit).
    Object.assign(config, { entornoPorDefecto: "testing", pdf: "nunca", ticketPath: config.ticketPath ?? tickets });
    // Sin las credenciales de produccion: la demo no las usa, y si ese certificado esta por vencer su aviso
    // saldria en cada grabacion.
    delete config.cert?.produccion;
    delete config.key?.produccion;
    // Los datos del emisor (razon social, domicilio) son personales y la demo no hace PDF.
    delete config.emisor;
    fs.writeFileSync(target, JSON.stringify(config, null, 2));
  ' "$config" "$dir/config.json" "$(dirname "$config")/tickets"
done

# Rutas absolutas antes del cd, asi los guiones pasados como argumento se pueden indicar desde cualquier carpeta.
tapes=()
for tape in "$@"; do
  tapes+=("$(cd "$(dirname "$tape")" && pwd)/$(basename "$tape")")
done

cd "$repo"
if [ "${#tapes[@]}" -eq 0 ]; then
  tapes=(docs/assets/tapes/*.tape)
fi
bun run --silent build >/dev/null

ARCLI_DEMO_CUIT="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).cuit ?? "")' "$config")"
# Sin el CUIT no hay con que taparlo (con varios CUIT en la config no esta en la raiz): no se graba.
if [[ ! "${ARCLI_DEMO_CUIT//-/}" =~ ^[0-9]{11}$ ]]; then
  echo "La config de demo no tiene \"cuit\": no se puede tapar en la grabacion." >&2
  exit 1
fi
export ARCLI_DEMO_HOME="$demo_home" ARCLI_REPO="$repo" ARCLI_DEMO_CUIT

for tape in "${tapes[@]}"; do
  echo "Grabando $tape"
  if [ "$gif" = si ]; then
    vhs "$tape"
  fi
  python3 scripts/demo/tape-to-cast.py "$tape"
done

echo "Listo: docs/assets/demo/"
