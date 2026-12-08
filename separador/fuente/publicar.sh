#!/bin/bash
# Publica el código de Separador en el canal de actualizaciones (carpeta separador/ del repo maestro).
# Uso: ./publicar.sh "Notas de la versión" /ruta/a/maestro/separador
set -euo pipefail
ORIGEN="$(cd "$(dirname "$0")" && pwd)"
NOTAS="${1:-}"
DEST="${2:?Falta la carpeta de destino (maestro/separador)}"
VERSION=$(node -p "require('$ORIGEN/package.json').version")
rm -rf "$DEST/app"; mkdir -p "$DEST/app"
cd "$ORIGEN"
ARCHIVOS=(arranque.js main.js motor.js preload.js actualizador.js package.json motor/* ui/*)
for f in "${ARCHIVOS[@]}"; do mkdir -p "$DEST/app/$(dirname "$f")"; cp "$f" "$DEST/app/$f"; done
node -e '
const fs=require("fs"),c=require("crypto"),path=require("path");
const [dest,version,notas,...archivos]=process.argv.slice(1);
const a={}; for(const f of archivos) a[f]=c.createHash("sha256").update(fs.readFileSync(path.join(dest,"app",f))).digest("hex");
fs.writeFileSync(path.join(dest,"version.json"), JSON.stringify({version,notas,electronMinimo:45,descarga:"",archivos:a},null,1));
' "$DEST" "$VERSION" "$NOTAS" "${ARCHIVOS[@]}"
echo "Canal listo: $VERSION ${#ARCHIVOS[@]} archivos"
