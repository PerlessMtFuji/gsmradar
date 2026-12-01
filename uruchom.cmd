@echo off
rem Uruchamia Wycene Czesci w trybie deweloperskim (node nie jest w PATH).
set "PATH=C:\Program Files\nodejs;%PATH%"
cd /d "%~dp0"
call npm.cmd run dev
