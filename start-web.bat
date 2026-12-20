@echo off
setlocal
title JARVIS
chcp 65001 >nul
cd /d "%~dp0"

rem ---- Dobbeltklik for at starte JARVIS. Luk dette vindue for at stoppe. ----
rem (Sat JARVIS_NO_OPEN=1 for at undgaa at browseren aabnes - bruges til test.)

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js blev ikke fundet.
  echo  Installer det fra https://nodejs.org  og dobbeltklik paa start.bat igen.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo.
  echo  Foerste gang: installerer afhaengigheder. Det tager et minut eller to...
  echo.
  call npm install
  if errorlevel 1 (
    echo.
    echo  npm install fejlede. Tjek internetforbindelsen og proev igen.
    pause
    exit /b 1
  )
)

rem ---- Koerer JARVIS allerede? Saa aabn bare browseren i stedet for at starte en ny. ----
powershell -NoProfile -Command "try { if ((Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:5173' -TimeoutSec 3).Content -match '<title>JARVIS') { exit 0 } } catch {}; exit 1"
if not errorlevel 1 (
  echo.
  echo  JARVIS koerer allerede paa http://localhost:5173
  if not defined JARVIS_NO_OPEN start "" "http://localhost:5173"
  exit /b 0
)

echo.
echo  Starter JARVIS ...   (adressen er normalt http://localhost:5173)
echo  Browseren aabner af sig selv. Luk dette vindue for at stoppe JARVIS.
echo.
if defined JARVIS_NO_OPEN (
  call npm run dev
) else (
  call npm run dev -- --open
)

echo.
echo  JARVIS er stoppet.
pause
