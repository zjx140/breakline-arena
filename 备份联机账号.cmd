@echo off
setlocal
cd /d "%~dp0"
title BREAKLINE Account Backup
if exist "runtime\node.exe" (
  "runtime\node.exe" --env-file-if-exists=server.env scripts\backup-accounts.mjs
) else (
  node --env-file-if-exists=server.env scripts\backup-accounts.mjs
)
pause
