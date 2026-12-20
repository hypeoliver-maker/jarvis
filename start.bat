@echo off
setlocal
title JARVIS
chcp 65001 >nul
cd /d "%~dp0"

rem ---- Dobbeltklik for at starte JARVIS som en selvstaendig desktop-app (eget vindue, ingen browser). ----
rem Vil du have browserversionen i stedet, brug start-web.bat.
rem Det her vindue lukker af sig selv, naar appen er startet. Til daglig brug: koer "npm run desktop:shortcut" en gang,
rem saa faar du en genvej med JARVIS-ikonet paa skrivebordet (start-menuen med:  npm run desktop:shortcut -- --start-menu).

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

rem Electron henter sin egen koerselsmiljoe i et efterfoelgende trin; nogle installationer springer det over.
if not exist node_modules\electron\dist\electron.exe (
  echo  Henter Electron ...
  call node node_modules\electron\install.js
  if errorlevel 1 ( echo  Kunne ikke hente Electron. Tjek forbindelsen og proev igen. & pause & exit /b 1 )
)

rem Starter appen uden konsolvindue (bygger foerst, hvis koden er aendret) og lukker saa dette vindue.
start "" wscript //B //Nologo "%~dp0scripts\launch-desktop.vbs"
exit /b 0
