@echo off
cd /d "%~dp0"
echo BREAKLINE - Use a single account server for all rooms.
echo For local testing open http://127.0.0.1:5173 on this computer.
echo For multiplayer configure HTTPS and open that address on all devices.
node --env-file-if-exists=server.env server.mjs
pause
