#!/bin/bash
# Compila el motor nativo de Studio en el Mac y lo deja instalado. Uso: bash compilar-mac.sh
set -u
echo "Motor nativo de Studio"
if ! xcode-select -p >/dev/null 2>&1; then
  echo "Faltan las herramientas de Apple. Se abre su instalador: acéptalo, espera a que termine y repite este comando."
  xcode-select --install; exit 1
fi
FUENTE="$HOME/Library/Application Support/Studio/motor-fuente"; DEST="$HOME/Library/Application Support/Studio/motor"
BASE="https://raw.githubusercontent.com/6abrielfernando/maestro/main/estudio/motor-nativo"
mkdir -p "$FUENTE" "$DEST"; cd "$FUENTE" || exit 1
curl -fsSL "$BASE/CMakeLists.txt" -o CMakeLists.txt && curl -fsSL "$BASE/Main.cpp" -o Main.cpp && curl -fsSL "$BASE/Internos.h" -o Internos.h || { echo "No se pudo descargar el código."; exit 1; }
# Cabeceras FST, para cargar también los plugins del formato antiguo. Si no se pueden bajar, el motor se compila sin ese formato.
mkdir -p vst2/pluginterfaces/vst2.x && for f in aeffect.h aeffectx.h fst.h; do curl -fsSL "$BASE/vst2/pluginterfaces/vst2.x/$f" -o "vst2/pluginterfaces/vst2.x/$f" || rm -rf vst2; done
CMAKE="$(command -v cmake || true)"
if [ -z "$CMAKE" ]; then
  echo "Instalando CMake…"
  python3 -m pip install --user --quiet cmake || { echo "No se pudo instalar CMake."; exit 1; }
  CMAKE="$(python3 -c 'import cmake, os; print(os.path.join(cmake.CMAKE_BIN_DIR, "cmake"))')"
fi
echo "Compilando. Tarda unos minutos…"
{ "$CMAKE" -S . -B build -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES="$(uname -m)" && "$CMAKE" --build build --config Release -j 8; } > compilacion.log 2>&1
if [ $? -ne 0 ]; then echo "NO SE PUDO. Copia estas líneas y pásaselas a Claude:"; tail -40 compilacion.log; exit 1; fi
rm -rf "$DEST/studio-motor.app"; cp -R "build/StudioMotor_artefacts/Release/studio-motor.app" "$DEST/" && codesign --force --deep --sign - "$DEST/studio-motor.app" 2>/dev/null
# Versión del motor y copia comprimida para publicarlo (así los demás Mac lo descargan ya compilado)
VMOTOR="$(sed -n 's/^project(StudioMotor VERSION \([0-9.]*\).*/\1/p' CMakeLists.txt)"; echo "${VMOTOR:-0.0.0}" > "$DEST/version.txt"
SALIDA="$HOME/Downloads/studio-motor-mac-$(uname -m).zip"; rm -f "$SALIDA"; ( cd "$DEST" && /usr/bin/ditto -c -k --keepParent studio-motor.app "$SALIDA" )
echo "Copia para publicar: $SALIDA (versión ${VMOTOR:-0.0.0}). Súbela al chat de Claude."
echo "LISTO. Abre Studio → menú Estudio → Plugins VST."
