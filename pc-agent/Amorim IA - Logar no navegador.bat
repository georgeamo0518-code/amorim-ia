@echo off
rem Abre o navegador do agente do Amorim IA VISIVEL, com o mesmo perfil
rem que a captura automatica (tipo F12) usa escondido. Loga nos sites
rem aqui uma vez; depois a captura usa o login salvo.
rem Fecha esta janela quando terminar de logar.
set "PERFIL=C:\Users\georg\amorim-pc\navegador-perfil"
if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
  start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="%PERFIL%" --no-first-run --no-default-browser-check https://www.google.com
  exit /b
)
if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
  start "" "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --user-data-dir="%PERFIL%" --no-first-run --no-default-browser-check https://www.google.com
  exit /b
)
echo Nao achei Chrome nem Edge instalado.
pause
