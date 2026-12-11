@echo off
chcp 65001 >nul
setlocal
title Instalar el generador de instrumentos de Studio
rem Instala ACE-Step 1.5 (modelo local de musica, licencia MIT) para el asistente de Studio.
rem Descarga unos 15 GB. Se puede repetir: continua donde se quedo.
set "DEST=%LOCALAPPDATA%\StudioGenerador"
set "REPO=%DEST%\ACE-Step-1.5"
set "REG=%DEST%\instalacion.log"
set "COMMIT=ca1e85fe9430179831e6bc6be790c332190a3866"
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%DEST%" mkdir "%DEST%"
echo Instalacion del generador de Studio > "%REG%"
echo.
echo  Generador de instrumentos de Studio (ACE-Step 1.5)
echo  Carpeta: %DEST%
echo  Descarga unos 15 GB. Puede tardar entre 20 y 60 minutos.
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
git clone --depth 1 https://github.com/ace-step/ACE-Step-1.5 "%REPO%" >> "%REG%" 2>&1
if errorlevel 1 goto fallo
:repo_listo
git -C "%REPO%" fetch --depth 1 origin %COMMIT% >> "%REG%" 2>&1
if errorlevel 1 goto fallo
git -C "%REPO%" checkout -q %COMMIT% >> "%REG%" 2>&1
if errorlevel 1 goto fallo
echo PASO 3 OK >> "%REG%"

echo PASO 4 de 5: instalar Python y sus componentes (unos 6 GB)
cd /d "%REPO%"
"%UV%" sync
if errorlevel 1 goto fallo
if not exist "%REPO%\.venv\Scripts\python.exe" goto fallo
echo PASO 4 OK >> "%REG%"

echo PASO 5 de 5: descargar los modelos (unos 9 GB)
"%REPO%\.venv\Scripts\python.exe" -m acestep.model_downloader
if errorlevel 1 goto fallo
"%REPO%\.venv\Scripts\python.exe" -m acestep.model_downloader --model acestep-v15-base --skip-main
if errorlevel 1 goto fallo
echo PASO 5 OK >> "%REG%"

echo %COMMIT%> "%DEST%\instalado.txt"
echo RESULTADO=OK >> "%REG%"
echo.
echo  LISTO. Abre Studio y pide al asistente un instrumento.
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
:fallo
echo RESULTADO=FALLO >> "%REG%"
echo.
echo  Algo fallo. El detalle esta en:
echo  %REG%
echo  Puedes repetir: continua donde se quedo.
pause
exit /b 1
