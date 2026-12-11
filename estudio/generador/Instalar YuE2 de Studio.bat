@echo off
chcp 65001 >nul
setlocal
title Instalar YuE2 para Studio
rem Instala YuE2 (modelo local de musica de M-A-P) para el asistente de Studio. Solo PC con grafica NVIDIA.
rem Descarga unos 15 GB. Se puede repetir: continua donde se quedo.
set "DEST=%LOCALAPPDATA%\StudioYuE2"
set "REPO=%DEST%\YuE"
set "REG=%DEST%\instalacion.log"
set "COMMIT=1116bea76032bee5668e5f097294d082fa0b84f0"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
set "PY=%REPO%\.venv\Scripts\python.exe"
if not exist "%DEST%" mkdir "%DEST%"
echo Instalacion de YuE2 para Studio > "%REG%"
echo.
echo  YuE2 para Studio
echo  Carpeta: %DEST%
echo  Descarga unos 15 GB. Puede tardar entre 20 y 60 minutos.
echo  Licencia de los pesos: CC BY-NC 4.0, con permiso para creadores individuales.
echo.

echo PASO 1 de 5: comprobar git
where git >nul 2>nul
if errorlevel 1 goto sin_git
echo PASO 1 OK >> "%REG%"

echo PASO 2 de 5: instalar uv (gestor de Python)
if exist "%UV%" goto uv_listo
powershell -NoProfile -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex" >> "%REG%" 2>&1
if not exist "%UV%" goto sin_uv
:uv_listo
echo PASO 2 OK >> "%REG%"

echo PASO 3 de 5: descargar el programa
if exist "%REPO%\.git" goto repo_listo
git clone --depth 1 https://github.com/multimodal-art-projection/YuE "%REPO%" >> "%REG%" 2>&1
if errorlevel 1 goto fallo
:repo_listo
git -C "%REPO%" fetch --depth 1 origin %COMMIT% >> "%REG%" 2>&1
if errorlevel 1 goto fallo
git -C "%REPO%" checkout -q %COMMIT% >> "%REG%" 2>&1
if errorlevel 1 goto fallo
echo PASO 3 OK >> "%REG%"

echo PASO 4 de 5: instalar Python 3.12 y sus componentes (unos 6 GB)
cd /d "%REPO%"
if exist "%PY%" goto venv_listo
"%UV%" venv --python 3.12 .venv
if errorlevel 1 goto fallo
:venv_listo
"%UV%" pip install --python "%PY%" torch==2.10.0 --index-url https://download.pytorch.org/whl/cu128
if errorlevel 1 goto fallo
"%UV%" pip install --python "%PY%" .
if errorlevel 1 goto fallo
echo PASO 4 OK >> "%REG%"

echo PASO 5 de 5: descargar los modelos (unos 9 GB)
"%PY%" -c "from huggingface_hub import snapshot_download as d; d('m-a-p/YuE2-3B'); d('m-a-p/YuE2-Vae')"
if errorlevel 1 goto sin_modelos
echo PASO 5 OK >> "%REG%"

echo %COMMIT%> "%DEST%\instalado.txt"
echo RESULTADO=OK >> "%REG%"
echo.
echo  LISTO. Abre Studio y pide al asistente que use YuE2.
echo.
pause
exit /b 0

:sin_git
echo RESULTADO=SIN_GIT >> "%REG%"
echo.
echo  Falta git. Instalalo desde https://git-scm.com/download/win y repite.
pause
exit /b 1
:sin_uv
echo RESULTADO=SIN_UV >> "%REG%"
echo.
echo  No se pudo instalar uv. Revisa la conexion y repite.
pause
exit /b 1
:sin_modelos
echo RESULTADO=SIN_MODELOS >> "%REG%"
echo.
echo  No se pudieron descargar los modelos.
echo  Si el mensaje de arriba habla de acceso restringido o de iniciar sesion,
echo  abre https://huggingface.co/m-a-p/YuE2-3B en el navegador, acepta sus condiciones y avisa a Claude.
pause
exit /b 1
:fallo
echo RESULTADO=FALLO >> "%REG%"
echo.
echo  Algo fallo. El detalle esta en:
echo  %REG%
echo  Puedes repetir: continua donde se quedo.
pause
exit /b 1
