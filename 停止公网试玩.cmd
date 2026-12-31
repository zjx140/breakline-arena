@echo off
setlocal
cd /d "%~dp0"
title BREAKLINE Stop Playtest
node scripts/playtest.mjs --stop
pause
