#!/bin/bash
# Amorim IA — instala o agente do Kali (um comando, copiar/colar no terminal do Kali).
# Baixa o agente do próprio site, liga sozinho no login (oculto), expõe via
# Tailscale Funnel e mostra o que colar na Vercel. Token gerado AQUI no Kali.
set -e
BASE="${AMORIM_BASE:-https://amorim-ia-chat.vercel.app}"
DIR="$HOME/.amorim-kali"
mkdir -p "$DIR"
echo "== Baixando agente de $BASE =="
curl -fsSL "$BASE/kali-agent/agente_kali.py" -o "$DIR/agente_kali.py"
curl -fsSL "$BASE/kali-agent/iniciar.sh" -o "$DIR/iniciar.sh"
chmod +x "$DIR/iniciar.sh" "$DIR/agente_kali.py"

# Token local (só gera se não existir — reinstalar não troca o token)
if [ ! -s "$DIR/token.txt" ]; then
  python3 -c "import secrets;open('$DIR/token.txt','w').write(secrets.token_urlsafe(32))"
  chmod 600 "$DIR/token.txt"
fi

# Tailscale (instala se faltar)
if ! command -v tailscale >/dev/null 2>&1; then
  echo "== Instalando Tailscale (pode pedir a senha do Kali) =="
  curl -fsSL https://tailscale.com/install.sh | sh
fi
sudo systemctl enable --now tailscaled 2>/dev/null || true
if ! tailscale status >/dev/null 2>&1; then
  echo "== Entrando no Tailscale: abre o link que aparecer e aprova =="
  sudo tailscale up
fi
echo "== Ligando o Funnel na porta 8092 (se aparecer link de habilitar, abre e aprova) =="
sudo tailscale funnel --bg 8092 || tailscale funnel --bg 8092 || true

# Liga sozinho no login, oculto: serviço do usuário + autostart de reserva
mkdir -p "$HOME/.config/systemd/user" "$HOME/.config/autostart"
cat > "$HOME/.config/systemd/user/amorim-kali.service" <<EOF
[Unit]
Description=Amorim IA - agente do Kali
After=network-online.target

[Service]
ExecStart=/bin/bash $DIR/iniciar.sh
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
cat > "$HOME/.config/autostart/amorim-kali.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Amorim IA Kali
Exec=/bin/bash $DIR/iniciar.sh
X-GNOME-Autostart-enabled=true
NoDisplay=true
EOF
systemctl --user daemon-reload 2>/dev/null || true
systemctl --user enable --now amorim-kali.service 2>/dev/null || nohup bash "$DIR/iniciar.sh" >/dev/null 2>&1 &
sleep 3

URL="$(tailscale status --json 2>/dev/null | python3 -c "import json,sys;print('https://'+json.load(sys.stdin)['Self']['DNSName'].rstrip('.'))" 2>/dev/null || echo 'https://<nome-do-kali>.<tailnet>.ts.net')"
echo
echo "============================================================"
echo "PRONTO. Na Vercel (amorim-ia-chat -> Settings ->"
echo "Environment Variables), adiciona estas duas e faz redeploy:"
echo
echo "  KALI_AGENT_URL   = $URL"
echo "  KALI_AGENT_TOKEN = $(cat "$DIR/token.txt")"
echo
echo "Nao cola o token em chat nenhum, so na Vercel."
echo "Depois: site -> botao PC ate aparecer 'Kali ligado' -> pedir"
echo "algo do Kali e aprovar no chat. Liga sozinho a cada login."
echo "============================================================"
