@echo off
chcp 65001 >nul
title Amorim IA - Agente do PC (automatico)
cd /d "%~dp0"

rem Se o agente ja estiver rodando, nao abre outro
powershell -NoProfile -Command "try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 http://127.0.0.1:8091/health).StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel%==0 (
  echo O agente ja esta rodando.
  timeout /t 3 /nobreak >nul
  exit /b 0
)

set "PY=C:\Users\georg\AppData\Local\Programs\Python\Python312\python.exe"
if not exist "%PY%" set "PY=python"

echo Aguardando rede/Tailscale...
timeout /t 10 /nobreak >nul
tailscale funnel --bg 8091 >nul 2>&1

:loop
echo.
echo [%date% %time%] Ligando o agente do Amorim IA...
echo A aprovacao e no site, no botao Aprovar do chat.
echo Pra desligar de vez, feche esta janela.
"%PY%" agente_pc.py
echo.
echo O agente fechou/caiu. Reiniciando em 5 segundos...
echo (feche esta janela pra parar de vez)
timeout /t 5 /nobreak >nul
tailscale funnel --bg 8091 >nul 2>&1
goto loop
