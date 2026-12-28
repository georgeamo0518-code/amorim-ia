#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Amorim IA — Agente do PC (v6)
Roda no notebook do Lucas (liga sozinho no login do Windows). Recebe
comandos do site (via Tailscale Funnel) já APROVADOS pelo Lucas no próprio
chat (botão Aprovar) — não pede mais s/n nesta janela. A janela só mostra
o que tá rodando. Comandos destrutivos continuam bloqueados, e tudo que
roda (ou é bloqueado/recusado) vai pro agente.log.

Segurança:
- Escuta só em 127.0.0.1:8091 (quem expõe pra internet é o Tailscale Funnel).
- Exige token (arquivo token.txt ao lado deste script, gerado localmente).
  O mesmo token vai na Vercel como PC_AGENT_TOKEN — nunca no chat/código.
- Só executa com "approved": true vindo do servidor do site, que por sua
  vez exige a senha do site (SITE_PASSWORD) + clique em Aprovar no chat.
  Sem aprovação do site, recusa (403) e registra no log.
- Um comando por vez.

v3 — Bloco de notas + arquivos (painel 📝 Notas do site):
- Notas e arquivos ficam em ~/AmorimNotas (notas.json + arquivos/),
  pasta visível no PC: arquivo enviado do celular cai lá; pra mandar
  do PC pro celular, é só largar o arquivo na pasta arquivos/ (ou
  enviar pelo site aberto no PC).
- Upload/download vão direto do navegador pra cá (Funnel) com "ticket"
  assinado de curta duração emitido pelo servidor do site (que exige a
  senha) — o token em si nunca vai pro navegador. Limite 500 MB/arquivo.

v4 — Bloco de Notas do Windows integrado à transferência rápida:
- Arquivo Transferir.txt na Área de Trabalho, vigiado por este agente.
  Digitou no Bloco de Notas e salvou (Ctrl+S) -> aparece na caixa
  ⚡ Transferir do app; colou na caixa do app -> cai no arquivo.
  Sincronia por conteúdo, sem comparar relógio dos aparelhos.

v5 — Navegador do agente (captura tipo F12, módulo navegador.py):
- POST /navegador (token + aprovação do site, igual /run): abre o
  Chrome instalado com perfil próprio persistente (navegador-perfil/,
  login salvo pelo atalho "Amorim IA - Logar no navegador"), captura
  título/texto/chamadas de rede e fecha. Cookie/Authorization/token
  são redigidos no PC antes de sair — o modelo nunca vê o login.
  Log só com domínio e contagem de chamadas.

v6 — Claude do infinitemodel pelo PC (POST /infinitemodel):
- A chave do infinitemodel é presa ao IP da casa, então quem chama
  https://api.infinitemodel.app/v1/messages é este agente, da rede de
  casa. O backend do Sybil IA manda {model, system, messages,
  max_tokens} com o token do agente e recebe o SSE da Anthropic em
  stream (passthrough, sem guardar a conversa).
- CHAVE SÓ NO PC: arquivo infinitemodel.txt ao lado deste script, uma
  linha, digitada pelo Lucas (ou variável de ambiente
  INFINITEMODEL_API_KEY, se existir). A chave nunca é logada/mostrada;
  o agente.log registra só modelo, status, duração e tamanho.
- INTERRUPTOR: se existir o arquivo infinitemodel-desligado.txt ao
  lado deste script, /infinitemodel responde 503 desligado (apagar o
  arquivo religa, sem reiniciar o agente).
- Sem aprovação por mensagem (ele escolheu ligar): /run e /navegador
  continuam exigindo aprovação do site e os bloqueios de sempre.
  Um pedido infinitemodel por vez (409 se ocupado), com trava própria
  — não bloqueia comando nem captura de navegador.
- Só os modelos claude-sonnet-5-5, claude-opus-5-5 e
  claude-fable-5-2. Erro do provedor volta sanitizado (502), sem o
  corpo cru e sem a chave.
- INFINITEMODEL_BASE_URL (só pra teste local): troca a base oficial
  apenas por endereço local (127.0.0.1/localhost) ou pela própria
  oficial; qualquer outro valor é ignorado. Sem a variável, vale
  https://api.infinitemodel.app.
"""
import hashlib
import hmac
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    import navegador as modulo_navegador
except Exception:  # noqa: BLE001
    modulo_navegador = None

# Console do Windows pode vir em cp1252: sem isso, print com emoji derruba o agente.
for _fluxo in (sys.stdout, sys.stderr):
    try:
        _fluxo.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass

BASE = Path(__file__).resolve().parent
PORTA = 8091
COMANDO_TIMEOUT = 60        # segundos máximo de execução
SAIDA_MAX = 8000            # caracteres de saída devolvidos pro chat

# --- Bloco de notas + arquivos ---
PASTA_NOTAS = Path.home() / "AmorimNotas"
PASTA_ARQUIVOS = PASTA_NOTAS / "arquivos"
ARQUIVO_NOTAS = PASTA_NOTAS / "notas.json"
ARQUIVO_MAX = 500 * 1024 * 1024   # 500 MB por arquivo
NOTAS_MAX = 200
NOTA_TEXTO_MAX = 200_000
ORIGEM_SITE = "https://amorim-ia-chat.vercel.app"
RAPIDA_ID = "__rapida__"          # nota especial da transferência rápida
trava_notas = threading.RLock()   # notas.json: site, vigia e handlers sem atropelo


def _pasta_area_trabalho():
    """Área de Trabalho de verdade (segue redirecionamento/OneDrive)."""
    try:
        import winreg
        chave = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        )
        valor, _ = winreg.QueryValueEx(chave, "Desktop")
        caminho = Path(os.path.expandvars(valor))
        if caminho.is_dir():
            return caminho
    except Exception:  # noqa: BLE001
        pass
    for nome in ("Desktop", "Área de Trabalho",
                 "OneDrive/Desktop", "OneDrive/Área de Trabalho"):
        caminho = Path.home() / nome
        if caminho.is_dir():
            return caminho
    return Path.home() / "Desktop"


ARQUIVO_TRANSFERIR = _pasta_area_trabalho() / "Transferir.txt"
try:
    PASTA_ARQUIVOS.mkdir(parents=True, exist_ok=True)
except Exception:  # noqa: BLE001
    pass


def nome_seguro(nome: str):
    """Só o nome do arquivo, sem caminho — nada de sair da pasta arquivos/."""
    nome = unquote(nome or "").replace("\\", "/").split("/")[-1].strip()
    nome = re.sub(r'[\x00-\x1f<>:"|?*]', "_", nome)
    if not nome or nome in (".", "..") or nome.startswith("."):
        return None
    return nome[:180]


def ticket_valido(acao: str, nome: str, ticket: str) -> bool:
    """Ticket = "<exp>.<hmac>" assinado com o token pelo servidor do site."""
    try:
        exp_txt, assinatura = ticket.split(".", 1)
        exp = int(exp_txt)
    except Exception:  # noqa: BLE001
        return False
    if exp < time.time():
        return False
    esperado = hmac.new(
        TOKEN.encode(), f"{acao}:{nome}:{exp}".encode(), hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(assinatura, esperado)


def ler_notas():
    with trava_notas:
        try:
            dados = json.loads(ARQUIVO_NOTAS.read_text(encoding="utf-8"))
            if isinstance(dados, list):
                return dados
            if isinstance(dados, dict) and dados.get("id"):
                return [dados]  # tolera JSON de nota única sem lista
            return []
        except Exception:  # noqa: BLE001
            return []


def salvar_notas(notas):
    with trava_notas:
        PASTA_NOTAS.mkdir(parents=True, exist_ok=True)
        tmp = ARQUIVO_NOTAS.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(notas, ensure_ascii=False), encoding="utf-8")
        tmp.replace(ARQUIVO_NOTAS)


# --- Transferir.txt (Bloco de Notas) <-> caixa rápida do app ---
# Sincronia por CONTEÚDO, nunca por relógio (o do notebook já atrasou
# depois do Kali e o celular ignorava o texto vindo do PC).
# "acordado" = último texto que arquivo e caixa tinham em comum:
# quem mudar sozinho a partir dele vence; se os dois mudarem ao mesmo
# tempo, o arquivo do PC vence (é o que ele tá vendo na tela).


def _normalizar(texto):
    return (texto or "").replace("\r\n", "\n").replace("\r", "\n")


def _ler_transferir():
    """Texto do Transferir.txt, ou None se não existe/ilegível/grande."""
    try:
        bruto = ARQUIVO_TRANSFERIR.read_bytes()
    except Exception:  # noqa: BLE001
        return None
    if len(bruto) > 1024 * 1024:
        return None
    for codificacao in ("utf-8-sig", "cp1252"):
        try:
            return _normalizar(bruto.decode(codificacao))
        except UnicodeDecodeError:
            continue
    return _normalizar(bruto.decode("utf-8", errors="replace"))


def _escrever_transferir(texto):
    ARQUIVO_TRANSFERIR.parent.mkdir(parents=True, exist_ok=True)
    # BOM + CRLF: Bloco de Notas do Windows 10 abre acento certo.
    ARQUIVO_TRANSFERIR.write_bytes(
        _normalizar(texto).replace("\n", "\r\n").encode("utf-8-sig"))


def _texto_caixa(notas):
    for n in notas:
        if isinstance(n, dict) and n.get("id") == RAPIDA_ID:
            return _normalizar(str(n.get("texto") or ""))
    return None


def _gravar_caixa(texto):
    with trava_notas:
        notas = ler_notas()
        nova = {"id": RAPIDA_ID, "titulo": "⚡ Transferência rápida",
                "texto": texto[:NOTA_TEXTO_MAX],
                "atualizado": int(time.time() * 1000)}
        for i, n in enumerate(notas):
            if isinstance(n, dict) and n.get("id") == RAPIDA_ID:
                notas[i] = nova
                break
        else:
            notas.insert(0, nova)
        salvar_notas(notas[:NOTAS_MAX])


def sincronizar_transferir(estado):
    """Um passo da sincronia arquivo<->caixa. estado guarda o 'acordado'."""
    with trava_notas:
        arquivo = _ler_transferir()
        caixa = _texto_caixa(ler_notas())
        acordado = estado.get("acordado")
        if arquivo is None:
            # Arquivo ainda não existe (ou foi apagado): nasce da caixa.
            texto = caixa if caixa is not None else ""
            _escrever_transferir(texto)
            estado["acordado"] = texto
            return estado
        if caixa is None:
            caixa = ""
            if arquivo:
                _gravar_caixa(arquivo)
                estado["acordado"] = arquivo
                log(f"TRANSFERIR.TXT -> app ({len(arquivo)} caracteres)")
                return estado
        if arquivo == caixa:
            estado["acordado"] = arquivo
            return estado
        if acordado is not None and arquivo == acordado:
            # Só a caixa mudou (veio do celular): desce pro arquivo.
            _escrever_transferir(caixa)
            estado["acordado"] = caixa
            log(f"app -> TRANSFERIR.TXT ({len(caixa)} caracteres)")
            return estado
        # Só o arquivo mudou — ou os dois (arquivo vence) — ou 1ª vez
        # com os dois diferentes (arquivo vence: é o que ele vê no PC).
        _gravar_caixa(arquivo)
        estado["acordado"] = arquivo
        log(f"TRANSFERIR.TXT -> app ({len(arquivo)} caracteres)")
        return estado


def vigiar_transferir():
    estado = {"acordado": None}
    while True:
        try:
            sincronizar_transferir(estado)
        except Exception as e:  # noqa: BLE001
            log(f"TRANSFERIR.TXT erro de sincronia: {e}")
            time.sleep(3)
        time.sleep(0.7)

# --- Token local (gerado aqui, nunca sai daqui exceto ele colando na Vercel) ---
_token_file = BASE / "token.txt"
if _token_file.exists():
    TOKEN = _token_file.read_text(encoding="utf-8").strip()
else:
    TOKEN = secrets.token_urlsafe(32)
    _token_file.write_text(TOKEN, encoding="utf-8")
    print("=" * 60)
    print("TOKEN NOVO GERADO (cola na Vercel como PC_AGENT_TOKEN):")
    print(TOKEN)
    print("Ele também ficou salvo em token.txt nesta pasta.")
    print("=" * 60)

# --- Bloqueio de comandos destrutivos/perigosos (antes da aprovação) ---
BLOQUEIOS = [
    (r"\b(del|erase|rd|rmdir|remove-item|rm|unlink)\b", "apagar arquivo/pasta"),
    (r"\b(format|diskpart|mkfs|fdisk)\b", "formatar/particionar disco"),
    (r"\b(shutdown|restart-computer|stop-computer|logoff)\b", "desligar/reiniciar"),
    (r"\b(reg\s+delete|regedit)\b", "mexer no registro"),
    (r"\b(cipher\s+/w|vssadmin\s+delete|bcdedit|wbadmin\s+delete)\b", "apagar backup/sistema"),
    (r"\b(net\s+user|net\s+localgroup)\b", "mexer em usuários"),
    (r"\b(sc\s+(delete|stop|config)|net\s+stop)\b", "parar/apagar serviço"),
    (r"\b(taskkill|stop-process|kill)\b", "matar processo"),
    (r"(-enc(odedcommand)?\b|invoke-expression|\biex\b|downloadstring|frombase64string)", "código escondido/baixado"),
    (r"\b(takeown|icacls)\b", "mudar permissão de arquivo"),
    (r"\b(move|ren|rename|rename-item|mv)\b.*(windows|system32|program files)", "mover/renomear arquivo do sistema"),
    (r">\s*[a-z]:\\(windows|program files)", "escrever em pasta do sistema"),
    (r"\b(curl|wget|invoke-webrequest|iwr)\b.*\|\s*(cmd|powershell|iex)", "baixar e executar"),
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


jobs = {}                 # id -> dict(status, comando, saida, codigo)
trava = threading.Lock()  # um comando por vez
trava_navegador = threading.Lock()  # uma captura de navegador por vez
trava_infinitemodel = threading.Lock()  # um pedido infinitemodel por vez

# --- infinitemodel (v6): Claude pelo IP da casa, chave só neste PC ---
VERSAO_AGENTE = 6
INFINITEMODEL_BASE_PADRAO = "https://api.infinitemodel.app"
INFINITEMODEL_MODELOS = ("claude-sonnet-5-5", "claude-opus-5-5", "claude-fable-5-2")
INFINITEMODEL_CORPO_MAX = 12 * 1024 * 1024  # 12 MB (imagem base64 é grande)
INFINITEMODEL_MENSAGENS_MAX = 200
INFINITEMODEL_MAX_TOKENS_PADRAO = 4096
INFINITEMODEL_MAX_TOKENS_LIMITE = 16384
INFINITEMODEL_TIMEOUT = 120  # s sem receber nada do provedor (conexão/leitura)
ARQUIVO_CHAVE_INFINITEMODEL = BASE / "infinitemodel.txt"
ARQUIVO_DESLIGADO_INFINITEMODEL = BASE / "infinitemodel-desligado.txt"


def _chave_infinitemodel():
    """Chave do infinitemodel: infinitemodel.txt (1ª linha) ou env.

    Nunca logar/mostrar o retorno desta função.
    """
    bruto = ""
    try:
        bruto = ARQUIVO_CHAVE_INFINITEMODEL.read_text(encoding="utf-8-sig")
    except Exception:  # noqa: BLE001
        bruto = ""
    if not bruto.strip():
        bruto = os.environ.get("INFINITEMODEL_API_KEY") or ""
    for linha in bruto.splitlines():
        chave = linha.strip()
        if chave:
            # Chave de verdade não tem espaço; lixo colado vira "sem chave".
            if len(chave) < 8 or len(chave) > 512 or any(c.isspace() for c in chave):
                return ""
            return chave
    return ""


def _infinitemodel_desligado():
    return ARQUIVO_DESLIGADO_INFINITEMODEL.exists()


def _infinitemodel_disponivel():
    """Pra /health: só sim/não, sem revelar chave nem motivo."""
    return bool(_chave_infinitemodel()) and not _infinitemodel_desligado()


def _base_infinitemodel():
    """Base oficial; env de teste só aceita endereço local ou a oficial."""
    override = (os.environ.get("INFINITEMODEL_BASE_URL") or "").strip().rstrip("/")
    if override:
        partes = urlparse(override)
        if partes.scheme in ("http", "https") and partes.hostname in (
                "127.0.0.1", "localhost", "::1", "api.infinitemodel.app") \
                and not partes.username and not partes.password:
            return override
    return INFINITEMODEL_BASE_PADRAO


def _sanitizar_razao(texto, chave=""):
    """Razão do provedor sem segredo/IP: curta, uma linha, mascarada."""
    s = str(texto or "")
    if chave:
        s = s.replace(chave, "[oculto]")
    s = re.sub(r"Bearer\s+[^\s\"']+", "Bearer [oculto]", s, flags=re.I)
    s = re.sub(r"\bsk-[A-Za-z0-9_-]+", "[oculto]", s)
    s = re.sub(r"(authorization|x-api-key|api[_-]?key)\s*[:=]\s*[^\s,;\"']+",
               r"\1: [oculto]", s, flags=re.I)
    s = re.sub(r"\b(?:\d{1,3}\.){3}\d{1,3}\b", "[IP oculto]", s)
    s = re.sub(r"\b(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}\b",
               "[IP oculto]", s)
    s = " ".join(s.split())
    return s[:240]


def _razao_erro_provedor(corpo, chave=""):
    """Extrai só error.message/type/code (ou message) do JSON do provedor."""
    try:
        dados = json.loads((corpo or b"").decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001
        return ""
    candidatos = []
    if isinstance(dados, dict):
        erro = dados.get("error")
        if isinstance(erro, dict):
            candidatos += [erro.get("message"), erro.get("type"),
                           erro.get("code")]
        elif isinstance(erro, str):
            candidatos.append(erro)
        candidatos += [dados.get("message"), dados.get("detail"),
                       dados.get("type"), dados.get("code")]
    for candidato in candidatos:
        if isinstance(candidato, (str, int)) and str(candidato).strip():
            return _sanitizar_razao(candidato, chave)
    return ""


def _mensagem_erro_provedor(status, razao=""):
    """Mensagem amigável por status + razão sanitizada do provedor."""
    sufixo = f' Razão do infinitemodel: "{razao}"' if razao else ""
    if status == 401:
        return ("O infinitemodel não aceitou a chave (HTTP 401): ela pode "
                "estar incompleta ou ter sido trocada depois de colada no "
                "PC (chave nova revoga a antiga na hora). Recopia a chave "
                "atual pro infinitemodel.txt, sem print." + sufixo)
    if status == 403:
        return ("O infinitemodel recusou (HTTP 403): pela doc, é chave "
                "presa a outro IP ou modelo fora do plano (Sonnet/Opus em "
                "todos; Fable só Max/Passe). Autoriza o IP abrindo o painel "
                "NO PC, na rede de casa (Editar IP → Usar este IP → "
                "Salvar) — pelo celular nos dados móveis autoriza o IP "
                "errado." + sufixo)
    if status == 402:
        return ("O infinitemodel recusou por plano/saldo (HTTP 402). "
                "Confira o plano e o saldo no painel do infinitemodel." + sufixo)
    if status == 429:
        return ("O infinitemodel bateu o limite de uso (HTTP 429). "
                "Espera um pouco e tenta de novo; se repetir, confere "
                "o limite do plano no painel." + sufixo)
    if status == 404:
        return ("O infinitemodel não achou a rota/modelo (HTTP 404). "
                "O modelo pode ter mudado de nome ou a rota "
                "/v1/messages pode não existir nesse gateway." + sufixo)
    if status == 400:
        return ("O infinitemodel recusou o pedido (HTTP 400): formato "
                "ou modelo não aceito pelo gateway." + sufixo)
    if status >= 500:
        return (f"O infinitemodel está com problema no servidor "
                f"(HTTP {status}). Tenta de novo daqui a pouco." + sufixo)
    return f"O infinitemodel respondeu erro (HTTP {status})." + sufixo


def executar_navegador(job):
    """Captura aprovada no site; resultado redigido volta como saída do job."""
    with trava_navegador:
        job["status"] = "rodando"
        dominio = urlparse(job["url"]).hostname or "?"
        print(f"\n🌐 Capturando (aprovado no site): {dominio}")
        try:
            job["saida"] = modulo_navegador.capturar(
                job["url"], job.get("clicar") or "", job.get("espera_ms") or 3000)
            job["codigo"] = 0
            job["status"] = "pronto"
            log(f"NAVEGADOR capturou {dominio} ({len(job['saida'])} caracteres, redigido)")
            print("✅ Captura pronta.\n")
        except Exception as e:  # noqa: BLE001
            job["status"] = "erro"
            job["saida"] = f"Não consegui capturar a página: {e}"
            log(f"NAVEGADOR erro em {dominio}: {e}")
            print(f"❌ Captura falhou: {e}\n")


def executar(job):
    """Roda o comando já aprovado no site (bloqueio já conferido antes)."""
    with trava:
        job["status"] = "rodando"
        print(f"\n▶️  Rodando (aprovado no site): {job['comando']}")
        try:
            proc = subprocess.run(
                ["cmd.exe", "/c", job["comando"]],
                capture_output=True, text=True, errors="replace",
                timeout=COMANDO_TIMEOUT, cwd=str(Path.home()),
            )
            saida = (proc.stdout or "") + (("\n" + proc.stderr) if proc.stderr else "")
            job["codigo"] = proc.returncode
            job["saida"] = saida.strip()[:SAIDA_MAX] or "(sem saída)"
            job["status"] = "pronto"
            log(f"RODOU (aprovado no site, código {proc.returncode}): {job['comando']}")
            print(f"✅ Pronto (código {proc.returncode}).\n")
        except subprocess.TimeoutExpired:
            job["status"] = "erro"
            job["saida"] = f"O comando passou de {COMANDO_TIMEOUT}s e foi interrompido."
            log(f"TIMEOUT: {job['comando']}")
            print("⏱️ Timeout — comando interrompido.\n")
        except Exception as e:  # noqa: BLE001
            job["status"] = "erro"
            job["saida"] = f"Erro ao executar: {e}"
            log(f"ERRO {e}: {job['comando']}")


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        # Upload/download direto do navegador do site (com ticket assinado).
        self.send_header("Access-Control-Allow-Origin", ORIGEM_SITE)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")

    def _json(self, codigo, dados):
        corpo = json.dumps(dados, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _autorizado(self):
        enviado = self.headers.get("Authorization", "")
        return hmac.compare_digest(enviado, f"Bearer {TOKEN}")

    def log_message(self, *args):  # silêncio no console (o log é o agente.log)
        pass

    def do_GET(self):
        rota = urlparse(self.path)
        if rota.path == "/health":
            return self._json(200, {
                "ok": True, "versao": VERSAO_AGENTE,
                "navegador": bool(modulo_navegador and modulo_navegador.achar_navegador()),
                "infinitemodel": _infinitemodel_disponivel(),
            })
        if rota.path == "/download":
            return self._download(parse_qs(rota.query))
        if not self._autorizado():
            return self._json(401, {"error": "token inválido"})
        if rota.path == "/notas":
            return self._json(200, {"notas": ler_notas()})
        if rota.path == "/arquivos":
            itens = []
            try:
                for p in sorted(PASTA_ARQUIVOS.iterdir(), key=lambda x: -x.stat().st_mtime):
                    if p.is_file() and not p.name.endswith(".part"):
                        st = p.stat()
                        itens.append({"nome": p.name, "tamanho": st.st_size,
                                      "modificado": int(st.st_mtime * 1000)})
            except Exception:  # noqa: BLE001
                pass
            return self._json(200, {"arquivos": itens})
        m = re.fullmatch(r"/job/([a-f0-9-]+)", rota.path)
        if m:
            job = jobs.get(m.group(1))
            if not job:
                return self._json(404, {"error": "job não encontrado"})
            return self._json(200, {k: job.get(k) for k in ("status", "comando", "saida", "codigo")})
        return self._json(404, {"error": "rota não encontrada"})

    def _download(self, query):
        nome = nome_seguro((query.get("nome") or [""])[0])
        ticket = (query.get("ticket") or [""])[0]
        if not nome or not (self._autorizado() or ticket_valido("download", nome, ticket)):
            return self._json(401, {"error": "link expirado ou inválido — pede o download de novo no site"})
        caminho = PASTA_ARQUIVOS / nome
        if not caminho.is_file():
            return self._json(404, {"error": "arquivo não encontrado"})
        tamanho = caminho.stat().st_size
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(tamanho))
        self.send_header("Content-Disposition",
                         f"attachment; filename*=UTF-8''{quote(nome)}")
        self.end_headers()
        try:
            with open(caminho, "rb") as f:
                while True:
                    bloco = f.read(256 * 1024)
                    if not bloco:
                        break
                    self.wfile.write(bloco)
            log(f"DOWNLOAD: {nome} ({tamanho} bytes)")
        except Exception:  # noqa: BLE001
            pass

    def do_PUT(self):
        if urlparse(self.path).path != "/notas":
            return self._json(404, {"error": "rota não encontrada"})
        if not self._autorizado():
            return self._json(401, {"error": "token inválido"})
        try:
            tamanho = int(self.headers.get("Content-Length") or 0)
            if tamanho > 4 * 1024 * 1024:
                return self._json(413, {"error": "notas grandes demais"})
            dados = json.loads(self.rfile.read(tamanho) or b"{}")
            notas = dados.get("notas")
            if not isinstance(notas, list) or len(notas) > NOTAS_MAX:
                return self._json(400, {"error": "lista de notas inválida"})
            limpas = []
            for n in notas:
                if not isinstance(n, dict):
                    return self._json(400, {"error": "nota inválida"})
                limpas.append({
                    "id": str(n.get("id") or uuid.uuid4())[:64],
                    "titulo": str(n.get("titulo") or "")[:200],
                    "texto": str(n.get("texto") or "")[:NOTA_TEXTO_MAX],
                    "atualizado": int(n.get("atualizado") or time.time() * 1000),
                })
            salvar_notas(limpas)
            return self._json(200, {"ok": True, "total": len(limpas)})
        except Exception as e:  # noqa: BLE001
            return self._json(400, {"error": f"não consegui salvar: {e}"})

    def do_DELETE(self):
        rota = urlparse(self.path)
        if rota.path != "/arquivos":
            return self._json(404, {"error": "rota não encontrada"})
        if not self._autorizado():
            return self._json(401, {"error": "token inválido"})
        nome = nome_seguro((parse_qs(rota.query).get("nome") or [""])[0])
        caminho = PASTA_ARQUIVOS / nome if nome else None
        if not caminho or not caminho.is_file():
            return self._json(404, {"error": "arquivo não encontrado"})
        caminho.unlink()
        log(f"ARQUIVO APAGADO pelo painel: {nome}")
        return self._json(200, {"ok": True})

    def _upload(self, query):
        nome = nome_seguro((query.get("nome") or [""])[0])
        ticket = (query.get("ticket") or [""])[0]
        if not nome or not (self._autorizado() or ticket_valido("upload", nome, ticket)):
            return self._json(401, {"error": "link expirado ou inválido — tenta enviar de novo"})
        tamanho = int(self.headers.get("Content-Length") or 0)
        if tamanho <= 0 or tamanho > ARQUIVO_MAX:
            return self._json(413, {"error": "arquivo vazio ou maior que 500 MB"})
        PASTA_ARQUIVOS.mkdir(parents=True, exist_ok=True)
        parcial = PASTA_ARQUIVOS / (nome + ".part")
        restante = tamanho
        try:
            with open(parcial, "wb") as f:
                while restante > 0:
                    bloco = self.rfile.read(min(256 * 1024, restante))
                    if not bloco:
                        raise IOError("upload interrompido")
                    f.write(bloco)
                    restante -= len(bloco)
            parcial.replace(PASTA_ARQUIVOS / nome)
        except Exception as e:  # noqa: BLE001
            try:
                parcial.unlink()
            except Exception:  # noqa: BLE001
                pass
            return self._json(400, {"error": f"upload falhou: {e}"})
        log(f"UPLOAD: {nome} ({tamanho} bytes)")
        return self._json(200, {"ok": True, "nome": nome, "tamanho": tamanho})

    def do_POST(self):
        rota = urlparse(self.path)
        if rota.path == "/upload":
            return self._upload(parse_qs(rota.query))
        if rota.path == "/navegador":
            return self._navegador()
        if rota.path == "/infinitemodel":
            return self._infinitemodel()
        if rota.path != "/run":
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
            print(f"\n🚫 Sem aprovação do site, recusado: {comando}\n")
            return self._json(403, {"error": "comando sem aprovação do site"})
        motivo = motivo_bloqueio(comando)
        job = {"id": str(uuid.uuid4()), "comando": comando, "saida": "", "codigo": None}
        if motivo:
            job["status"] = "bloqueado"
            job["saida"] = f"Comando bloqueado por segurança ({motivo}). Nada rodou."
            jobs[job["id"]] = job
            log(f"BLOQUEADO ({motivo}): {comando}")
            print(f"\n🚫 Comando bloqueado ({motivo}): {comando}\n")
            return self._json(200, {"id": job["id"], "status": "bloqueado"})
        if trava.locked():
            return self._json(409, {"error": "já tem um comando rodando"})
        job["status"] = "rodando"
        jobs[job["id"]] = job
        threading.Thread(target=executar, args=(job,), daemon=True).start()
        return self._json(200, {"id": job["id"], "status": job["status"]})

    def _navegador(self):
        if not self._autorizado():
            log("NAVEGADOR: TENTATIVA SEM TOKEN VÁLIDO recusada")
            return self._json(401, {"error": "token inválido"})
        if not modulo_navegador:
            return self._json(503, {"error": "módulo do navegador não instalado no PC"})
        try:
            tamanho = int(self.headers.get("Content-Length") or 0)
            dados = json.loads(self.rfile.read(min(tamanho, 65536)) or b"{}")
        except Exception:  # noqa: BLE001
            return self._json(400, {"error": "JSON inválido"})
        url = str(dados.get("url") or "").strip()
        partes = urlparse(url)
        if partes.scheme not in ("http", "https") or not partes.hostname \
                or len(url) > 2000 or partes.username or partes.password:
            return self._json(400, {"error": "URL inválida"})
        if dados.get("approved") is not True:
            log(f"NAVEGADOR SEM APROVACAO DO SITE recusado: {partes.hostname}")
            return self._json(403, {"error": "captura sem aprovação do site"})
        if trava_navegador.locked():
            return self._json(409, {"error": "já tem uma captura rodando"})
        job = {"id": str(uuid.uuid4()), "comando": f"🌐 {url}", "url": url,
               "clicar": str(dados.get("clicar") or "")[:120],
               "espera_ms": dados.get("espera_ms") or 3000,
               "saida": "", "codigo": None, "status": "rodando"}
        jobs[job["id"]] = job
        threading.Thread(target=executar_navegador, args=(job,), daemon=True).start()
        return self._json(200, {"id": job["id"], "status": job["status"]})

    def _erro_infinitemodel(self, codigo, erro, mensagem, modelo="-",
                            inicio=None, tamanho=0, razao=""):
        duracao = f"{time.time() - inicio:.1f}s" if inicio else "-"
        log(f"INFINITEMODEL modelo={modelo} status={codigo} ({erro}) "
            f"duracao={duracao} recebido={tamanho}B"
            + (f' razao="{razao}"' if razao else ""))
        return self._json(codigo, {"error": erro, "message": mensagem})

    def _infinitemodel(self):
        """POST /infinitemodel: repassa pro gateway e devolve o SSE.

        Sem aprovação por mensagem (escolha do Lucas); token do agente
        obrigatório. Log só com modelo/status/duração/tamanho.
        """
        inicio = time.time()
        if not self._autorizado():
            log("INFINITEMODEL: TENTATIVA SEM TOKEN VÁLIDO recusada")
            return self._json(401, {"error": "token_invalido",
                                    "message": "Token do agente inválido."})
        try:
            tamanho = int(self.headers.get("Content-Length") or 0)
        except Exception:  # noqa: BLE001
            tamanho = 0
        if tamanho <= 0:
            return self._erro_infinitemodel(
                400, "pedido_invalido", "Pedido vazio.", inicio=inicio)
        if tamanho > INFINITEMODEL_CORPO_MAX:
            return self._erro_infinitemodel(
                413, "corpo_grande_demais",
                "Pedido grande demais (limite de 12 MB, contando as imagens).",
                inicio=inicio, tamanho=tamanho)
        try:
            dados = json.loads(self.rfile.read(tamanho) or b"{}")
        except Exception:  # noqa: BLE001
            return self._erro_infinitemodel(
                400, "pedido_invalido", "JSON inválido.",
                inicio=inicio, tamanho=tamanho)
        if not isinstance(dados, dict):
            return self._erro_infinitemodel(
                400, "pedido_invalido", "Pedido inválido.",
                inicio=inicio, tamanho=tamanho)
        modelo = str(dados.get("model") or "").strip()
        if _infinitemodel_desligado():
            return self._erro_infinitemodel(
                503, "desligado",
                "O infinitemodel está desligado no PC "
                "(arquivo infinitemodel-desligado.txt presente).",
                modelo=modelo or "-", inicio=inicio, tamanho=tamanho)
        chave = _chave_infinitemodel()
        if not chave:
            return self._erro_infinitemodel(
                503, "chave_ausente",
                "Sem chave do infinitemodel no PC: crie o arquivo "
                "infinitemodel.txt ao lado do agente, com a chave "
                "numa linha só.",
                modelo=modelo or "-", inicio=inicio, tamanho=tamanho)
        if modelo not in INFINITEMODEL_MODELOS:
            return self._erro_infinitemodel(
                400, "modelo_invalido",
                "Modelo não permitido aqui. Use um destes: "
                + ", ".join(INFINITEMODEL_MODELOS) + ".",
                modelo=modelo[:64] or "-", inicio=inicio, tamanho=tamanho)
        mensagens = dados.get("messages")
        if not isinstance(mensagens, list) or not mensagens \
                or len(mensagens) > INFINITEMODEL_MENSAGENS_MAX:
            return self._erro_infinitemodel(
                400, "pedido_invalido",
                "Lista de mensagens vazia ou grande demais.",
                modelo=modelo, inicio=inicio, tamanho=tamanho)
        for m in mensagens:
            if not isinstance(m, dict) or m.get("role") not in ("user", "assistant") \
                    or not isinstance(m.get("content"), (str, list)):
                return self._erro_infinitemodel(
                    400, "pedido_invalido",
                    "Mensagem fora do formato Anthropic (role/content).",
                    modelo=modelo, inicio=inicio, tamanho=tamanho)
            if isinstance(m["content"], list):
                for parte in m["content"]:
                    if not isinstance(parte, dict) \
                            or not isinstance(parte.get("type"), str) \
                            or len(parte["type"]) > 32:
                        return self._erro_infinitemodel(
                            400, "pedido_invalido",
                            "Bloco de conteúdo fora do formato Anthropic.",
                            modelo=modelo, inicio=inicio, tamanho=tamanho)
        sistema = dados.get("system")
        if sistema is not None and not isinstance(sistema, (str, list)):
            return self._erro_infinitemodel(
                400, "pedido_invalido", "Campo system inválido.",
                modelo=modelo, inicio=inicio, tamanho=tamanho)
        max_tokens = dados.get("max_tokens", INFINITEMODEL_MAX_TOKENS_PADRAO)
        if isinstance(max_tokens, bool) or not isinstance(max_tokens, int) \
                or max_tokens <= 0:
            return self._erro_infinitemodel(
                400, "pedido_invalido", "max_tokens inválido.",
                modelo=modelo, inicio=inicio, tamanho=tamanho)
        max_tokens = min(max_tokens, INFINITEMODEL_MAX_TOKENS_LIMITE)
        if not trava_infinitemodel.acquire(blocking=False):
            return self._erro_infinitemodel(
                409, "ocupado",
                "Já tem um pedido do infinitemodel rodando no PC. "
                "Espera ele terminar e tenta de novo.",
                modelo=modelo, inicio=inicio, tamanho=tamanho)
        try:
            return self._chamar_infinitemodel(
                chave, modelo, sistema, mensagens, max_tokens, inicio, tamanho)
        finally:
            trava_infinitemodel.release()

    def _chamar_infinitemodel(self, chave, modelo, sistema, mensagens,
                              max_tokens, inicio, tamanho):
        corpo = {"model": modelo, "messages": mensagens,
                 "max_tokens": max_tokens, "stream": True}
        if sistema is not None:
            corpo["system"] = sistema
        pedido = urllib.request.Request(
            _base_infinitemodel() + "/v1/messages",
            data=json.dumps(corpo, ensure_ascii=False).encode("utf-8"),
            method="POST",
            headers={
                # Doc do infinitemodel (Claude Desktop/Gateway): esquema
                # bearer. Sem x-api-key junto pra não duplicar autenticação.
                "Content-Type": "application/json",
                "Authorization": f"Bearer {chave}",
                "anthropic-version": "2023-06-01",
                "Accept": "text/event-stream",
                "User-Agent": "AmorimIA-PC-Agent/6",
            },
        )
        try:
            resposta = urllib.request.urlopen(pedido, timeout=INFINITEMODEL_TIMEOUT)
        except urllib.error.HTTPError as e:
            try:
                corpo_erro = e.read(65536)
            except Exception:  # noqa: BLE001
                corpo_erro = b""
            # Só a razão sanitizada sai daqui; corpo cru nunca.
            razao = _razao_erro_provedor(corpo_erro, chave)
            return self._erro_infinitemodel(
                502, "provedor_erro",
                _mensagem_erro_provedor(e.code, razao),
                modelo=modelo, inicio=inicio, tamanho=tamanho, razao=razao)
        except Exception:  # noqa: BLE001  (URLError, timeout, DNS, TLS...)
            return self._erro_infinitemodel(
                502, "provedor_erro",
                "Não consegui falar com o infinitemodel a partir do PC "
                "(conexão ou timeout). Confira a internet do PC e tenta "
                "de novo.",
                modelo=modelo, inicio=inicio, tamanho=tamanho)
        with resposta:
            tipo = (resposta.headers.get("Content-Type") or "").lower()
            if "application/json" in tipo:
                tipo_saida = "application/json; charset=utf-8"
            else:
                tipo_saida = "text/event-stream; charset=utf-8"
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", tipo_saida)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            enviados = 0
            status_log = "200"
            ler = getattr(resposta, "read1", None) or resposta.read
            try:
                while True:
                    bloco = ler(8192)
                    if not bloco:
                        break
                    self.wfile.write(bloco)
                    self.wfile.flush()
                    enviados += len(bloco)
            except (BrokenPipeError, ConnectionResetError):
                status_log = "cliente_desconectou"
            except Exception:  # noqa: BLE001  (timeout no meio do stream etc.)
                status_log = "stream_interrompido"
        log(f"INFINITEMODEL modelo={modelo} status={status_log} "
            f"duracao={time.time() - inicio:.1f}s recebido={tamanho}B "
            f"enviado={enviados}B")
        print(f"🤖 infinitemodel {modelo}: {status_log} "
              f"({time.time() - inicio:.1f}s, {enviados} bytes)")


def main():
    servidor = ThreadingHTTPServer(("127.0.0.1", PORTA), Handler)
    print("🤖 Amorim IA — Agente do PC ligado.")
    print(f"   Escutando em 127.0.0.1:{PORTA} (exposto pelo Tailscale Funnel).")
    print("   Aprovação é no site (botão Aprovar no chat). Ctrl+C pra desligar.")
    if _infinitemodel_desligado():
        estado_infinitemodel = "desligado (infinitemodel-desligado.txt presente)"
    elif _chave_infinitemodel():
        estado_infinitemodel = "ligado (chave presente em infinitemodel.txt)"
    else:
        estado_infinitemodel = "sem chave (crie infinitemodel.txt nesta pasta)"
    print(f"   infinitemodel: {estado_infinitemodel}.\n")
    log(f"Agente iniciado (v{VERSAO_AGENTE}, aprovação no site + notas/arquivos "
        f"+ Transferir.txt + navegador F12 + infinitemodel {estado_infinitemodel})")
    threading.Thread(target=vigiar_transferir, daemon=True).start()
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        print("\nAgente desligado.")
        log("Agente desligado")


if __name__ == "__main__":
    main()
