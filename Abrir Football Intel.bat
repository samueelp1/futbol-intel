@echo off
rem Abre Football Betting Intelligence. Si el servidor no esta encendido, lo arranca en una ventana minimizada
rem (cierra esa ventana para apagarlo) y espera a que la web responda antes de abrir el navegador.
cd /d "%~dp0"
title Football Intel

powershell -NoProfile -Command "try { Invoke-WebRequest http://localhost:5173 -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 goto abrir

rem Si la app ya funciona en GitHub: se bajan antes los datos de la nube (histórico y cartera mandan alli)
rem y el ordenador no elige la cartera diaria (la elige GitHub cada dia a las 9:00).
git remote get-url origin >nul 2>&1
if not errorlevel 1 (
  echo Bajando los datos de GitHub...
  git checkout -q -- server/data
  git pull -q --ff-only
  set CARTERA_DIARIA=off
)

echo Arrancando el servidor...
start "Football Intel - servidor (cierra esta ventana para apagarlo)" /min cmd /k "npm.cmd run dev"

powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { Invoke-WebRequest http://localhost:5173 -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0 } catch { Start-Sleep -Seconds 1 } }; exit 1"
if errorlevel 1 (
  echo No ha arrancado en 60 segundos. Mira la ventana minimizada del servidor para ver el error.
  pause
  exit /b 1
)

:abrir
start "" http://localhost:5173
exit /b 0
