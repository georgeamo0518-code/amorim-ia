#!/bin/bash
# Amorim IA — supervisor do agente Kali (oculto, sem janela).
# Garante o Tailscale Funnel na 8092 e religa o agente se cair.
DIR="$HOME/.amorim-kali"
mkdir -p "$DIR"
exec >>"$DIR/supervisor.log" 2>&1
echo "[$(date '+%F %T')] supervisor iniciado"
while true; do
  if command -v tailscale >/dev/null 2>&1; then
    tailscale funnel --bg 8092 >/dev/null 2>&1 || true
  fi
  python3 "$DIR/agente_kali.py"
  echo "[$(date '+%F %T')] agente caiu, religando em 5s"
  sleep 5
done
