@echo off
rem Starts ZotBridge on this computer (local mode). It runs in the background,
rem with an icon next to the clock: right-click it for Run on start and Quit.
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0ZotBridge-tray.ps1"
