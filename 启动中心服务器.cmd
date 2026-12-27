@echo off
setlocal
cd /d "%~dp0"
title BREAKLINE Account Server
if exist "runtime\node.exe" (
  "runtime\node.exe" --env-file-if-exists=server.env server.mjs
) else (
  node --env-file-if-exists=server.env server.mjs
)
pause
