@echo off
chcp 65001 >nul
title Amorim IA - Agente do PC
cd /d "%~dp0"
echo Ligando o agente do PC e o tunel do Tailscale...
start "Tunel Tailscale (Amorim PC)" /min cmd /c "tailscale funnel 8091"
python agente_pc.py
pause
