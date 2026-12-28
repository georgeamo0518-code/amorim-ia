#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Amorim IA — Navegador do agente do PC (v5)

Abre o Chrome já instalado no PC (perfil próprio e persistente em
navegador-perfil/, onde o Lucas loga uma vez pelo atalho da Área de
Trabalho), captura a página igual ao F12 — título, texto visível e as
chamadas de rede (método, URL, status, corpo truncado) — e fecha o
navegador no fim. Só abre quando o Lucas aprova no chat.

Segurança:
- Cookie, Authorization, token e senha são REDIGIDOS aqui, antes de
  qualquer coisa sair do PC. O modelo é de terceiro: o login dele
  nunca sai da máquina, só o conteúdo já limpo.
- Só biblioteca padrão do Python (cliente WebSocket mínimo pro CDP):
  nada pra instalar, nada pesado pros 4 GB de RAM.
- Limites de tempo/tamanho em tudo; um navegador por vez (trava no
  agente); log só com domínio e contagem, sem URL completa nem corpo.
"""
import base64
import json
import os
import re
import socket
import struct
import subprocess
import time
import urllib.request
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

BASE = Path(__file__).resolve().parent
PASTA_PERFIL = BASE / "navegador-perfil"
TEMPO_MAX = 50            # segundos pra captura inteira
ESPERA_PADRAO_MS = 3000   # espera depois do load (chamadas atrasadas)
ESPERA_MAX_MS = 10000
TEXTO_MAX = 3500          # caracteres do texto visível
CORPO_MAX = 1500          # caracteres por corpo de resposta
PEDIDO_CORPO_MAX = 1000   # caracteres por corpo de requisição
CHAMADAS_MAX = 60         # chamadas listadas no resultado
SAIDA_MAX = 12000         # caracteres do resultado pro modelo

_CHROME_CANDIDATOS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
]


def achar_navegador():
    forcado = os.environ.get("AMORIM_CHROME")
    if forcado and Path(forcado).exists():
        return forcado
    for caminho in _CHROME_CANDIDATOS:
        if Path(caminho).exists():
            return caminho
    return None


# ---------------- Redação (nada sensível sai do PC) ----------------

_CABECALHOS_OCULTOS = {
    "authorization", "cookie", "set-cookie", "x-api-key", "api-key",
    "x-auth-token", "auth-token", "x-session-token", "proxy-authorization",
}
_PARAM_OCULTOS = re.compile(
    r"(token|key|secret|password|senha|auth|session|cookie|credential|assinatura|signature)",
    re.IGNORECASE,
)
_RE_BEARER = re.compile(r"\bBearer\s+[A-Za-z0-9._\-+/=]+", re.IGNORECASE)
_RE_JWT = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b")
_RE_CAMPO_SENSIVEL = re.compile(
    r"""(?ix)
    (["']?(?:authorization|cookie|set-cookie|x-api-key|api[-_]?key|access[-_]?token|
    refresh[-_]?token|id[-_]?token|token|password|senha|secret|client[-_]?secret|
    session[-_]?id|auth)["']?\s*[:=]\s*)
    (?:"[^"]*"|'[^']*'|[^\s,;&}\]]+)
    """
)


def redigir_texto(texto):
    if not texto:
        return texto
    texto = _RE_BEARER.sub("Bearer [oculto]", texto)
    texto = _RE_JWT.sub("[oculto]", texto)
    texto = _RE_CAMPO_SENSIVEL.sub(r"\1[oculto]", texto)
    return texto


def redigir_url(url):
    try:
        partes = urlparse(url)
    except Exception:  # noqa: BLE001
        return redigir_texto(url)
    if partes.query:
        pares = [
            (k, "[oculto]" if _PARAM_OCULTOS.search(k) else v)
            for k, v in parse_qsl(partes.query, keep_blank_values=True)
        ]
        partes = partes._replace(query=urlencode(pares))
    if partes.username or partes.password:
        host = partes.hostname or ""
        if partes.port:
            host = f"{host}:{partes.port}"
        partes = partes._replace(netloc=host)
    return redigir_texto(urlunparse(partes))


def redigir_cabecalhos(cabecalhos):
    saida = {}
    for nome, valor in (cabecalhos or {}).items():
        if nome.lower() in _CABECALHOS_OCULTOS or _PARAM_OCULTOS.search(nome):
            saida[nome] = "[oculto]"
        elif nome.lower() in ("content-type", "accept", "referer", "origin"):
            saida[nome] = redigir_url(str(valor))[:200]
    return saida


# ---------------- WebSocket mínimo (cliente, só stdlib) ----------------

class WebSocket:
    """Cliente RFC 6455 enxuto: texto, fragmentação, ping/pong, mensagens grandes."""

    def __init__(self, url, timeout=10):
        partes = urlparse(url)
        self.sock = socket.create_connection(
            (partes.hostname, partes.port or 80), timeout=timeout)
        self.sock.settimeout(timeout)
        self._buf = b""
        chave = base64.b64encode(os.urandom(16)).decode()
        caminho = partes.path or "/"
        if partes.query:
            caminho += "?" + partes.query
        pedido = (
            f"GET {caminho} HTTP/1.1\r\n"
            f"Host: {partes.hostname}:{partes.port or 80}\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {chave}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(pedido.encode())
        resposta = b""
        while b"\r\n\r\n" not in resposta:
            bloco = self.sock.recv(4096)
            if not bloco:
                raise IOError("navegador fechou a conexão do CDP")
            resposta += bloco
        cabeca, _, resto = resposta.partition(b"\r\n\r\n")
        if b" 101" not in cabeca.split(b"\r\n", 1)[0]:
            raise IOError("handshake do CDP recusado")
        self._buf = resto

    def _ler(self, n):
        while len(self._buf) < n:
            bloco = self.sock.recv(65536)
            if not bloco:
                raise IOError("conexão do CDP caiu")
            self._buf += bloco
        saida, self._buf = self._buf[:n], self._buf[n:]
        return saida

    def enviar_texto(self, texto):
        dados = texto.encode("utf-8")
        mascara = os.urandom(4)
        cabeca = bytearray([0x81])
        if len(dados) < 126:
            cabeca.append(0x80 | len(dados))
        elif len(dados) < 65536:
            cabeca.append(0x80 | 126)
            cabeca += struct.pack(">H", len(dados))
        else:
            cabeca.append(0x80 | 127)
            cabeca += struct.pack(">Q", len(dados))
        mascarado = bytes(b ^ mascara[i % 4] for i, b in enumerate(dados))
        self.sock.sendall(bytes(cabeca) + mascara + mascarado)

    def _enviar_quadro(self, opcode, dados=b""):
        mascara = os.urandom(4)
        mascarado = bytes(b ^ mascara[i % 4] for i, b in enumerate(dados))
        self.sock.sendall(bytes([0x80 | opcode, 0x80 | len(dados)]) + mascara + mascarado)

    def receber_texto(self, timeout):
        """Próxima mensagem de texto completa, ou None se estourar o timeout."""
        self.sock.settimeout(max(0.1, timeout))
        pedacos = []
        try:
            while True:
                b0, b1 = self._ler(2)
                fim = bool(b0 & 0x80)
                opcode = b0 & 0x0F
                tamanho = b1 & 0x7F
                if tamanho == 126:
                    tamanho = struct.unpack(">H", self._ler(2))[0]
                elif tamanho == 127:
                    tamanho = struct.unpack(">Q", self._ler(8))[0]
                if b1 & 0x80:
                    mascara = self._ler(4)
                    bruto = self._ler(tamanho)
                    dados = bytes(b ^ mascara[i % 4] for i, b in enumerate(bruto))
                else:
                    dados = self._ler(tamanho)
                if opcode == 0x9:      # ping -> pong
                    self._enviar_quadro(0xA, dados)
                    continue
                if opcode == 0x8:      # close
                    raise IOError("navegador fechou a conexão do CDP")
                if opcode in (0x1, 0x2, 0x0):
                    pedacos.append(dados)
                    if fim:
                        return b"".join(pedacos).decode("utf-8", errors="replace")
        except (socket.timeout, TimeoutError):
            return None

    def fechar(self):
        try:
            self._enviar_quadro(0x8)
        except Exception:  # noqa: BLE001
            pass
        try:
            self.sock.close()
        except Exception:  # noqa: BLE001
            pass


class CDP:
    def __init__(self, ws_url):
        self.ws = WebSocket(ws_url)
        self._id = 0
        self.eventos = []   # (método, params) na ordem que chegaram

    def chamar(self, metodo, params=None, timeout=15):
        self._id += 1
        meu_id = self._id
        self.ws.enviar_texto(json.dumps(
            {"id": meu_id, "method": metodo, "params": params or {}}))
        limite = time.time() + timeout
        while time.time() < limite:
            msg = self.ws.receber_texto(limite - time.time())
            if msg is None:
                break
            dados = json.loads(msg)
            if dados.get("id") == meu_id:
                if "error" in dados:
                    raise IOError(f"CDP {metodo}: {dados['error'].get('message', 'erro')}")
                return dados.get("result") or {}
            if "method" in dados:
                self.eventos.append((dados["method"], dados.get("params") or {}))
        raise IOError(f"CDP {metodo} não respondeu em {timeout}s")

    def esperar(self, segundos):
        """Coleta eventos por N segundos (chamadas de rede chegando)."""
        limite = time.time() + segundos
        while time.time() < limite:
            msg = self.ws.receber_texto(limite - time.time())
            if msg is None:
                break
            dados = json.loads(msg)
            if "method" in dados:
                self.eventos.append((dados["method"], dados.get("params") or {}))

    def avaliar(self, expressao, timeout=10):
        resultado = self.chamar("Runtime.evaluate", {
            "expression": expressao, "returnByValue": True, "awaitPromise": True,
        }, timeout=timeout)
        if resultado.get("exceptionDetails"):
            return None
        return (resultado.get("result") or {}).get("value")


# ---------------- Captura ----------------

def _abrir_navegador(exe):
    PASTA_PERFIL.mkdir(parents=True, exist_ok=True)
    porta_arquivo = PASTA_PERFIL / "DevToolsActivePort"
    try:
        porta_arquivo.unlink()
    except Exception:  # noqa: BLE001
        pass
    args = [
        exe,
        "--headless=new",
        "--remote-debugging-port=0",
        f"--user-data-dir={PASTA_PERFIL}",
        "--no-first-run", "--no-default-browser-check",
        "--disable-gpu", "--disable-extensions", "--disable-sync",
        "--disable-background-networking", "--disable-dev-shm-usage",
        "--mute-audio", "--window-size=1280,800",
        "about:blank",
    ]
    kwargs = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
    proc = subprocess.Popen(args, **kwargs)
    limite = time.time() + 20
    while time.time() < limite:
        if proc.poll() is not None:
            raise IOError("o navegador fechou sozinho ao abrir (perfil em uso? fecha a janela de login e tenta de novo)")
        try:
            porta = int(porta_arquivo.read_text(encoding="utf-8").splitlines()[0])
            with urllib.request.urlopen(
                    f"http://127.0.0.1:{porta}/json/list", timeout=3) as r:
                alvos = json.loads(r.read().decode("utf-8"))
            for alvo in alvos:
                if alvo.get("type") == "page" and alvo.get("webSocketDebuggerUrl"):
                    return proc, alvo["webSocketDebuggerUrl"]
        except Exception:  # noqa: BLE001
            time.sleep(0.4)
    _fechar_navegador(proc)
    raise IOError("o navegador não respondeu a tempo (PC muito carregado?)")


def _fechar_navegador(proc):
    if proc.poll() is not None:
        return
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True, timeout=10,
                           creationflags=0x08000000)
        else:
            proc.terminate()
    except Exception:  # noqa: BLE001
        pass
    try:
        proc.wait(timeout=5)
    except Exception:  # noqa: BLE001
        try:
            proc.kill()
        except Exception:  # noqa: BLE001
            pass


def _organizar_chamadas(eventos):
    chamadas = {}
    ordem = []
    for metodo, p in eventos:
        rid = p.get("requestId")
        if not rid:
            continue
        if metodo == "Network.requestWillBeSent":
            req = p.get("request") or {}
            if rid not in chamadas:
                ordem.append(rid)
            chamadas[rid] = {
                "rid": rid,
                "metodo": req.get("method", "?"),
                "url": req.get("url", ""),
                "tipo": (p.get("type") or "").lower(),
                "cabecalhos_pedido": req.get("headers") or {},
                "corpo_pedido": req.get("postData") or "",
                "status": None, "mime": "", "corpo_resposta": None,
            }
        elif metodo == "Network.responseReceived" and rid in chamadas:
            resp = p.get("response") or {}
            chamadas[rid]["status"] = resp.get("status")
            chamadas[rid]["mime"] = resp.get("mimeType") or ""
            chamadas[rid]["cabecalhos_resposta"] = resp.get("headers") or {}
            if resp.get("url"):
                chamadas[rid]["url"] = resp["url"]
        elif metodo == "Network.loadingFailed" and rid in chamadas:
            chamadas[rid]["status"] = chamadas[rid]["status"] or "falhou"
            chamadas[rid]["erro"] = p.get("errorText") or ""
    return [chamadas[rid] for rid in ordem]


def capturar(url, clicar_texto="", espera_ms=ESPERA_PADRAO_MS):
    """Captura a página e devolve texto pronto pro modelo (já redigido)."""
    partes = urlparse(url)
    if partes.scheme not in ("http", "https") or not partes.hostname:
        raise ValueError("URL inválida — tem que começar com http:// ou https://")
    if partes.username or partes.password:
        raise ValueError("URL com usuário/senha embutidos não é aceita")
    espera_ms = max(0, min(int(espera_ms or ESPERA_PADRAO_MS), ESPERA_MAX_MS))
    exe = achar_navegador()
    if not exe:
        raise IOError("não achei Chrome nem Edge instalado no PC")
    inicio = time.time()
    proc, ws_url = _abrir_navegador(exe)
    try:
        cdp = CDP(ws_url)
        try:
            cdp.chamar("Network.enable", {"maxTotalBufferSize": 20 * 1024 * 1024})
            cdp.chamar("Page.enable")
            cdp.chamar("Runtime.enable")
            cdp.chamar("Page.navigate", {"url": url}, timeout=25)
            # Espera o load (ou o teto) coletando as chamadas.
            limite_load = min(inicio + TEMPO_MAX - 8, time.time() + 25)
            carregou = False
            while time.time() < limite_load and not carregou:
                antes = len(cdp.eventos)
                cdp.esperar(0.5)
                carregou = any(m == "Page.loadEventFired"
                               for m, _ in cdp.eventos[antes:])
            cdp.esperar(espera_ms / 1000)
            clicou = None
            if clicar_texto:
                alvo = json.dumps(str(clicar_texto)[:120])
                clicou = cdp.avaliar(
                    "(() => { const t = " + alvo + ".toLowerCase();"
                    " const els = [...document.querySelectorAll('a,button,[role=button],input[type=submit],input[type=button]')];"
                    " const el = els.find(e => ((e.innerText || e.value || '').trim().toLowerCase()).includes(t));"
                    " if (!el) return false; el.click(); return true; })()")
                cdp.esperar(min(4, max(0, inicio + TEMPO_MAX - time.time() - 4)))
            titulo = cdp.avaliar("document.title") or ""
            url_final = cdp.avaliar("location.href") or url
            texto = cdp.avaliar(
                "(document.body ? document.body.innerText : '').slice(0, 20000)") or ""
            chamadas = _organizar_chamadas(cdp.eventos)
            # Corpo das respostas que importam (documento/xhr/fetch, texto).
            for chamada in chamadas:
                if time.time() - inicio > TEMPO_MAX - 3:
                    break
                if chamada["tipo"] not in ("document", "xhr", "fetch"):
                    continue
                mime = chamada["mime"]
                if mime and not any(m in mime for m in
                                    ("json", "text", "html", "xml", "javascript")):
                    continue
                rid = chamada.get("rid")
                if not rid:
                    continue
                try:
                    corpo = cdp.chamar("Network.getResponseBody",
                                       {"requestId": rid}, timeout=5)
                    bruto = corpo.get("body") or ""
                    if corpo.get("base64Encoded"):
                        bruto = "(corpo binário, não mostrado)"
                    chamada["corpo_resposta"] = bruto
                except Exception:  # noqa: BLE001
                    chamada["corpo_resposta"] = None
        finally:
            cdp.ws.fechar()
    finally:
        _fechar_navegador(proc)
    return _formatar(url, url_final, titulo, texto, chamadas, clicou,
                     clicar_texto, time.time() - inicio)


def _formatar(url, url_final, titulo, texto, chamadas, clicou,
              clicar_texto, duracao):
    linhas = [
        f"🌐 Captura do navegador do PC ({duracao:.0f}s) — cookie/token/senha redigidos aqui no PC",
        f"URL pedida: {redigir_url(url)}",
    ]
    if url_final and url_final != url:
        linhas.append(f"URL final: {redigir_url(url_final)}")
    linhas.append(f"Título: {redigir_texto(str(titulo))[:200] or '(sem título)'}")
    if clicar_texto:
        linhas.append(f"Clique em '{clicar_texto}': "
                      + ("feito" if clicou else "NÃO achei esse texto clicável na página"))
    texto_limpo = redigir_texto(re.sub(r"\n{3,}", "\n\n", str(texto)).strip())
    linhas.append("\n--- Texto visível da página ---")
    linhas.append(texto_limpo[:TEXTO_MAX] or "(página sem texto visível — pode pedir login/captcha)")
    if len(texto_limpo) > TEXTO_MAX:
        linhas.append(f"…(texto cortado, {len(texto_limpo)} caracteres no total)")

    importantes = [c for c in chamadas if c["tipo"] in ("document", "xhr", "fetch")]
    outras = [c for c in chamadas if c["tipo"] not in ("document", "xhr", "fetch")]
    linhas.append(f"\n--- Chamadas de rede (tipo F12): {len(chamadas)} no total, "
                  f"{len(importantes)} de documento/API, {len(outras)} de imagem/css/script/fonte ---")
    for c in importantes[:CHAMADAS_MAX]:
        status = c["status"] if c["status"] is not None else "?"
        linhas.append(f"\n{c['metodo']} {redigir_url(c['url'])} → {status}"
                      + (f" ({c['mime']})" if c["mime"] else "")
                      + (f" ERRO: {c['erro']}" if c.get("erro") else ""))
        cab = redigir_cabecalhos(c.get("cabecalhos_pedido"))
        if cab:
            linhas.append("  cabeçalhos do pedido: " +
                          "; ".join(f"{k}: {v}" for k, v in cab.items()))
        if c.get("corpo_pedido"):
            linhas.append("  corpo do pedido: " +
                          redigir_texto(c["corpo_pedido"])[:PEDIDO_CORPO_MAX])
        if c.get("corpo_resposta"):
            linhas.append("  resposta: " +
                          redigir_texto(c["corpo_resposta"])[:CORPO_MAX])
    if len(importantes) > CHAMADAS_MAX:
        linhas.append(f"\n…(mais {len(importantes) - CHAMADAS_MAX} chamadas de API não listadas)")
    if outras:
        resumo = {}
        for c in outras:
            resumo[c["tipo"] or "?"] = resumo.get(c["tipo"] or "?", 0) + 1
        linhas.append("\nOutras chamadas (resumo): " +
                      ", ".join(f"{k}×{v}" for k, v in sorted(resumo.items())))
    saida = "\n".join(linhas)
    if len(saida) > SAIDA_MAX:
        saida = saida[:SAIDA_MAX] + "\n…(resultado cortado no limite)"
    return saida
