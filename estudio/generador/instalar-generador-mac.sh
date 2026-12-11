#!/bin/bash
# Instala ACE-Step 1.5 (modelo local de música, licencia MIT) para el asistente de Studio, en Mac con Apple Silicon.
# Descarga unos 12 GB. Se puede repetir: continúa donde se quedó.
set -e
DEST="$HOME/StudioGenerador"; REPO="$DEST/ACE-Step-1.5"; COMMIT="ca1e85fe9430179831e6bc6be790c332190a3866"
echo "Generador de instrumentos de Studio (ACE-Step 1.5)"
echo "Carpeta: $DEST. Descarga unos 12 GB. Puede tardar entre 20 y 60 minutos."
if [ "$(uname -m)" != "arm64" ]; then echo "Este instalador es para Mac con Apple Silicon."; exit 1; fi
if ! xcode-select -p >/dev/null 2>&1; then echo "Faltan las herramientas de Apple. Acepta la instalación que aparece y repite el comando."; xcode-select --install || true; exit 1; fi
mkdir -p "$DEST"
echo "Paso 1 de 4: instalar uv (gestor de Python)…"
export PATH="$HOME/.local/bin:$PATH"
command -v uv >/dev/null 2>&1 || curl -LsSf https://astral.sh/uv/install.sh | sh
command -v uv >/dev/null 2>&1 || { echo "No se pudo instalar uv."; exit 1; }
echo "Paso 2 de 4: descargar el programa…"
[ -d "$REPO/.git" ] || git clone --depth 1 https://github.com/ace-step/ACE-Step-1.5 "$REPO"
git -C "$REPO" fetch --depth 1 origin "$COMMIT" && git -C "$REPO" checkout -q "$COMMIT"
echo "Paso 3 de 4: instalar Python y sus componentes…"
cd "$REPO" && uv sync
echo "Paso 4 de 4: descargar los modelos (unos 9 GB)…"
"$REPO/.venv/bin/python" -m acestep.model_downloader
"$REPO/.venv/bin/python" -m acestep.model_downloader --model acestep-v15-base --skip-main
echo "$COMMIT" > "$DEST/instalado.txt"
echo "LISTO. Abre Studio y pide al asistente un instrumento."
