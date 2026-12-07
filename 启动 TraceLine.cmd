@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\open.ps1"
if errorlevel 1 pause
