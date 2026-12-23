@echo off
setlocal
cd /d "%~dp0"
title Internship Radar
where node >nul 2>nul || (echo Install Node.js 24 or newer from https://nodejs.org/ and try again. & pause & exit /b 1)
node src/cli.js watch --open
if errorlevel 1 pause
