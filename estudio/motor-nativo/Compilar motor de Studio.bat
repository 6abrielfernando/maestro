@echo off
chcp 65001 >nul
setlocal
title Compilar motor de Studio
cd /d "%~dp0"
set "LOG=%~dp0compilacion.log"
set "BUILD=%LOCALAPPDATA%\StudioMotor\build"
set "DEST=%APPDATA%\Studio\motor"
echo === Compilacion del motor de Studio: %date% %time% === > "%LOG%"
echo.
echo   Motor nativo de Studio
echo   Compila el programa que carga tus plugins VST3.
echo   La primera vez instala las herramientas de C++ de Microsoft. Son varios GB y tarda.
echo   Acepta los permisos de Windows cuando aparezcan. No cierres esta ventana.
echo.

rem ---------- 1. compilador de C++ ----------
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "VSDIR="
if exist "%TEMP%\studio-vs.txt" del "%TEMP%\studio-vs.txt"
if exist "%VSWHERE%" "%VSWHERE%" -latest -version "[16.0,)" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath > "%TEMP%\studio-vs.txt" 2>nul
if exist "%TEMP%\studio-vs.txt" set /p VSDIR=<"%TEMP%\studio-vs.txt"
if defined VSDIR goto tengo_vs
echo [1/4] Instalando las herramientas de C++ de Microsoft...
echo PASO=instalar-cpp >> "%LOG%"
winget install -e --id Microsoft.VisualStudio.2022.BuildTools --accept-source-agreements --accept-package-agreements --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended" >> "%LOG%" 2>&1
if exist "%TEMP%\studio-vs.txt" del "%TEMP%\studio-vs.txt"
if exist "%VSWHERE%" "%VSWHERE%" -latest -version "[16.0,)" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath > "%TEMP%\studio-vs.txt" 2>nul
if exist "%TEMP%\studio-vs.txt" set /p VSDIR=<"%TEMP%\studio-vs.txt"
if not defined VSDIR set "FALLO=No se pudieron instalar las herramientas de C++" & goto fallo
:tengo_vs
echo [1/4] Herramientas de C++: listas
echo VSDIR=%VSDIR% >> "%LOG%"
rem Solo sirve Visual Studio 2019 o posterior: el de 2017 es demasiado antiguo para la biblioteca de audio

rem ---------- 2. cmake ----------
set "CMAKE="
if exist "%ProgramFiles%\CMake\bin\cmake.exe" set "CMAKE=%ProgramFiles%\CMake\bin\cmake.exe"
if not defined CMAKE if exist "%VSDIR%\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" set "CMAKE=%VSDIR%\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe"
if defined CMAKE goto tengo_cmake
echo [2/4] Instalando CMake...
echo PASO=instalar-cmake >> "%LOG%"
winget install -e --id Kitware.CMake --accept-source-agreements --accept-package-agreements >> "%LOG%" 2>&1
if exist "%ProgramFiles%\CMake\bin\cmake.exe" set "CMAKE=%ProgramFiles%\CMake\bin\cmake.exe"
if not defined CMAKE set "FALLO=No se pudo instalar CMake" & goto fallo
:tengo_cmake
echo [2/4] CMake: listo
echo CMAKE=%CMAKE% >> "%LOG%"

rem ---------- 3. git (descarga la biblioteca de audio JUCE) ----------
set "GITDIR="
for /f "delims=" %%i in ('where git 2^>nul') do if not defined GITDIR set "GITDIR=%%~dpi"
if not defined GITDIR if exist "%ProgramFiles%\Git\cmd\git.exe" set "GITDIR=%ProgramFiles%\Git\cmd\"
if defined GITDIR goto tengo_git
echo [3/4] Instalando Git...
echo PASO=instalar-git >> "%LOG%"
winget install -e --id Git.Git --accept-source-agreements --accept-package-agreements >> "%LOG%" 2>&1
if exist "%ProgramFiles%\Git\cmd\git.exe" set "GITDIR=%ProgramFiles%\Git\cmd\"
if not defined GITDIR set "FALLO=No se pudo instalar Git" & goto fallo
:tengo_git
set "PATH=%GITDIR%;%PATH%"
echo [3/4] Git: listo

rem ---------- 4. compilar ----------
echo [4/4] Compilando. Tarda unos minutos...
echo PASO=configurar >> "%LOG%"
"%CMAKE%" -S "%~dp0." -B "%BUILD%" -A x64 >> "%LOG%" 2>&1
if errorlevel 1 set "FALLO=Fallo al preparar la compilacion" & goto fallo
echo PASO=compilar >> "%LOG%"
"%CMAKE%" --build "%BUILD%" --config Release --parallel >> "%LOG%" 2>&1
if errorlevel 1 set "FALLO=Fallo al compilar" & goto fallo
if not exist "%DEST%" mkdir "%DEST%"
copy /y "%BUILD%\StudioMotor_artefacts\Release\studio-motor.exe" "%DEST%\studio-motor.exe" >> "%LOG%" 2>&1
if errorlevel 1 set "FALLO=No se pudo copiar el motor" & goto fallo
rem Version del motor y copia para publicarlo (asi los demas equipos lo descargan ya compilado)
set "VMOTOR=0.0.0"
for /f "tokens=3" %%v in ('findstr /c:"project(StudioMotor VERSION" "%~dp0CMakeLists.txt"') do set "VMOTOR=%%v"
echo %VMOTOR%> "%DEST%\version.txt"
if not exist "%~dp0salida" mkdir "%~dp0salida"
copy /y "%DEST%\studio-motor.exe" "%~dp0salida\studio-motor.exe" >> "%LOG%" 2>&1
echo %VMOTOR%> "%~dp0salida\version.txt"
echo RESULTADO=OK >> "%LOG%"
echo.
echo   LISTO. El motor esta instalado.
echo   Abre Studio, menu Estudio, Plugins VST.
echo.
pause
exit /b 0

:fallo
echo RESULTADO=FALLO %FALLO% >> "%LOG%"
echo.
echo   NO SE PUDO: %FALLO%
echo   El detalle esta en compilacion.log, en esta misma carpeta. Avisa a Claude.
echo.
pause
exit /b 1
