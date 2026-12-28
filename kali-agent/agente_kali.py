#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Amorim IA — Agente do Kali Linux
Roda oculto no Kali (HD externo com persistence), liga sozinho no login.
Recebe comandos do site (via Tailscale Funnel) já APROVADOS pelo Lucas no
chat (botão Aprovar). Sem janela, sem confirmar nada no Kali.
Comandos destrutivos bloqueados; tudo vai pro agente.log.

Segurança:
- Escuta só em 127.0.0.1:8092 (quem expõe é o Tailscale Funnel).
- Exige token (token.txt ao lado, gerado localmente, chmod 600).
  O mesmo token vai na Vercel como KALI_AGENT_TOKEN — nunca no chat.
- Só executa com "approved": true do servidor do site (senha + Aprovar).
- Um comando por vez, timeout 60s, saída limitada.
"""
import hmac
import json
import os
import re
import secrets
import subprocess
import threading
import uuid
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE = Path(__file__).resolve().parent
PORTA = 8092
COMANDO_TIMEOUT = 60
SAIDA_MAX = 8000

_token_file = BASE / "token.txt"
if _token_file.exists():
    TOKEN = _token_file.read_text(encoding="utf-8").strip()
else:
    TOKEN = secrets.token_urlsafe(32)
    _token_file.write_text(TOKEN, encoding="utf-8")
    os.chmod(_token_file, 0o600)

# Bloqueio de destrutivos/perigosos (vale mesmo aprovado, mesmo com sudo)
BLOQUEIOS = [
    (r"\b(rm|rmdir|unlink|shred|wipe|srm)\b", "apagar arquivo/pasta"),
    (r"\b(mkfs|fdisk|parted|wipefs|blkdiscard)\b", "formatar/particionar disco"),
    (r"\bdd\b[^|]*\bof=/dev/", "escrever direto no disco"),
    (r">\s*/dev/(sd|nvme|mmcblk|vd)", "escrever direto no disco"),
    (r"\b(shutdown|reboot|poweroff|halt|init\s+[06])\b", "desligar/reiniciar"),
    (r"\b(kill|killall|pkill)\b", "matar processo"),
    (r"\bsystemctl\s+(stop|disable|mask|poweroff|reboot)\b", "parar/desativar serviço"),
    (r"\b(userdel|usermod|passwd|chpasswd|visudo)\b", "mexer em usuários/senhas"),
    (r"\b(chmod|chown)\b[^|]*\s/(etc|usr|bin|sbin|boot|var|lib)\b", "mudar permissão do sistema"),
    (r"\b(mv|cp)\b[^|]*\s/(etc|usr|bin|sbin|boot)/", "mover/copiar pra pasta do sistema"),
    (r">\s*/(etc|usr|bin|sbin|boot)/", "escrever em pasta do sistema"),
    (r"\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba)?sh\b", "baixar e executar"),
    (r"\bbase64\b[^|]*(-d|--decode)[^|]*\|\s*(sudo\s+)?(ba)?sh\b", "código escondido"),
    (r"\beval\b|\bexec\s*\(|python3?\s+-c\b|perl\s+-e\b", "código escondido"),
    (r"(token\.txt|\.amorim-kali|\.ssh/id_|\.gnupg|/etc/shadow)", "ler segredo/credencial"),
    (r"\bhistory\b|\.bash_history", "ler histórico do terminal"),
    (r"\bcrontab\s+-r\b|\bat\s+now\b", "apagar/agendar tarefa escondida"),
]


def motivo_bloqueio(comando: str):
    c = comando.lower()
    for padrao, motivo in BLOQUEIOS:
        if re.search(padrao, c):
            return motivo
    return None


def log(linha: str):
    carimbo = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(BASE / "agente.log", "a", encoding="utf-8") as f:
        f.write(f"[{carimbo}] {linha}\n")


jobs = {}
trava = threading.Lock()


def executar(job):
    with trava:
        job["status"] = "rodando"
        try:
            proc = subprocess.run(
                ["bash", "-lc", job["comando"]],
                capture_output=True, text=True, errors="replace",
                timeout=COMANDO_TIMEOUT, cwd=str(Path.home()),
            )
            saida = (proc.stdout or "") + (("\n" + proc.stderr) if proc.stderr else "")
            job["codigo"] = proc.returncode
            job["saida"] = saida.strip()[:SAIDA_MAX] or "(sem saída)"
            job["status"] = "pronto"
            log(f"RODOU (aprovado no site, código {proc.returncode}): {job['comando']}")
        except subprocess.TimeoutExpired:
            job["status"] = "erro"
            job["saida"] = f"O comando passou de {COMANDO_TIMEOUT}s e foi interrompido."
            log(f"TIMEOUT: {job['comando']}")
        except Exception as e:  # noqa: BLE001
            job["status"] = "erro"
            job["saida"] = f"Erro ao executar: {e}"
            log(f"ERRO {e}: {job['comando']}")


class Handler(BaseHTTPRequestHandler):
    def _json(self, codigo, dados):
        corpo = json.dumps(dados, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def _autorizado(self):
        return hmac.compare_digest(self.headers.get("Authorization", ""), f"Bearer {TOKEN}")

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True, "sistema": "kali"})
        if not self._autorizado():
            return self._json(401, {"error": "token inválido"})
        m = re.fullmatch(r"/job/([a-f0-9-]+)", self.path)
        if m:
            job = jobs.get(m.group(1))
            if not job:
                return self._json(404, {"error": "job não encontrado"})
            return self._json(200, {k: job.get(k) for k in ("status", "comando", "saida", "codigo")})
        return self._json(404, {"error": "rota não encontrada"})

    def do_POST(self):
        if self.path != "/run":
            return self._json(404, {"error": "rota não encontrada"})
        if not self._autorizado():
            log("TENTATIVA SEM TOKEN VÁLIDO recusada")
            return self._json(401, {"error": "token inválido"})
        try:
            tamanho = int(self.headers.get("Content-Length") or 0)
            dados = json.loads(self.rfile.read(min(tamanho, 65536)) or b"{}")
        except Exception:  # noqa: BLE001
            return self._json(400, {"error": "JSON inválido"})
        comando = str(dados.get("command") or "").strip()
        if not comando or len(comando) > 2000 or "\n" in comando:
            return self._json(400, {"error": "comando vazio, longo demais ou com quebra de linha"})
        if dados.get("approved") is not True:
            log(f"SEM APROVACAO DO SITE recusado: {comando}")
            return self._json(403, {"error": "comando sem aprovação do site"})
        motivo = motivo_bloqueio(comando)
        job = {"id": str(uuid.uuid4()), "comando": comando, "saida": "", "codigo": None}
        if motivo:
            job["status"] = "bloqueado"
            job["saida"] = f"Comando bloqueado por segurança ({motivo}). Nada rodou."
            jobs[job["id"]] = job
            log(f"BLOQUEADO ({motivo}): {comando}")
            return self._json(200, {"id": job["id"], "status": "bloqueado"})
        if trava.locked():
            return self._json(409, {"error": "já tem um comando rodando"})
        job["status"] = "rodando"
        jobs[job["id"]] = job
        threading.Thread(target=executar, args=(job,), daemon=True).start()
        return self._json(200, {"id": job["id"], "status": job["status"]})


def main():
    servidor = ThreadingHTTPServer(("127.0.0.1", PORTA), Handler)
    log("Agente Kali iniciado (aprovação no site)")
    servidor.serve_forever()


if __name__ == "__main__":
    main()
