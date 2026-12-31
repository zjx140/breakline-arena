@echo off
setlocal
cd /d "%~dp0"
title BREAKLINE Public Playtest
node scripts/playtest.mjs
pause
