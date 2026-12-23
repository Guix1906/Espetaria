@echo off
title Criar gestor do Sanduba do Del
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0criar-gestor-sanduba.ps1"
echo.
pause
