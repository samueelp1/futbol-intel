@echo off
rem Abre Football Betting Intelligence EN EL ORDENADOR (servidor local, con todas las funciones).
rem  1. Si ya esta encendido, solo abre el navegador.
rem  2. Si no: baja los datos de GitHub (historico, cartera diaria, creditos), arranca el servidor en una ventana
rem     minimizada (cierrala para apagarlo) y abre http://localhost:5173 cuando responde.
rem Con la app en GitHub, este servidor NO se actualiza solo (lo hace GitHub cada 15 min): asi no se gastan dos veces
rem las mismas cuotas. El boton Actualizar sigue funcionando a mano.
rem Para ver la pagina sin encender nada, usa el acceso directo Football Intel (web).
cd /d "%~dp0"
title Football Intel

powershell -NoProfile -Command "try { Invoke-WebRequest http://localhost:5173 -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  echo El servidor ya estaba encendido.
  goto abrir
)

git remote get-url origin >nul 2>&1
if errorlevel 1 goto arrancar
echo Bajando los datos de GitHub...
rem Los datos de la nube mandan: se descartan los cambios locales de server/data antes de bajar los nuevos
git checkout -q -- server/data
git pull -q --ff-only
if errorlevel 1 echo   No se han podido bajar: se usan los datos que ya habia en el ordenador.
rem Web de pago: el historico llega cifrado y se abre con CLIENTES_KEY del .env
node --env-file-if-exists=.env scripts\datos-privados.mjs abrir
rem Ultima instantanea de partidos, cuotas y NBA desde la pagina publicada (no gasta peticiones de las APIs)
node scripts\bajar-nube.mjs
set ACTUALIZACION_AUTO=off
set CARTERA_DIARIA=off

:arrancar
if not exist node_modules (
  echo Instalando dependencias por primera vez...
  call npm.cmd install
)
echo Arrancando el servidor...
start "Football Intel - servidor (cierra esta ventana para apagarlo)" /min cmd /k "npm.cmd run dev"

powershell -NoProfile -Command "for ($i = 0; $i -lt 90; $i++) { try { Invoke-WebRequest http://localhost:5173 -UseBasicParsing -TimeoutSec 2 | Out-Null; exit 0 } catch { Start-Sleep -Seconds 1 } }; exit 1"
if errorlevel 1 (
  echo No ha arrancado en 90 segundos. Mira la ventana minimizada del servidor para ver el error.
  pause
  exit /b 1
)

:abrir
start "" http://localhost:5173
exit /b 0
