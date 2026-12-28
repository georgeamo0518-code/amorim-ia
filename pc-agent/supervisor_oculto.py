# Supervisor oculto do agente do Amorim IA (roda via pythonw, sem janela).
# Mantem o Funnel, religa o agente se cair. Aprovacao e no site.
import os
import subprocess
import time
import urllib.request

PASTA = os.path.dirname(os.path.abspath(__file__))
PYW = r"C:\Users\georg\AppData\Local\Programs\Python\Python312\pythonw.exe"
if not os.path.exists(PYW):
    PYW = "pythonw"
SEM_JANELA = 0x08000000  # CREATE_NO_WINDOW


def log(msg):
    try:
        with open(os.path.join(PASTA, "supervisor.log"), "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
    except OSError:
        pass


def saudavel():
    try:
        with urllib.request.urlopen("http://127.0.0.1:8091/health", timeout=3) as r:
            return r.status == 200
    except Exception:
        return False


def garantir_funnel():
    try:
        subprocess.run(["tailscale", "funnel", "--bg", "8091"],
                       creationflags=SEM_JANELA, timeout=30,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception as e:
        log(f"funnel falhou: {e}")


def main():
    if saudavel():
        log("agente ja estava rodando; supervisor nao duplicou")
        return
    log("supervisor oculto iniciado")
    time.sleep(5)  # rede/Tailscale no login
    while True:
        garantir_funnel()
        log("ligando agente (oculto)")
        with open(os.path.join(PASTA, "agente-saida.log"), "a", encoding="utf-8") as saida:
            proc = subprocess.Popen([PYW, os.path.join(PASTA, "agente_pc.py")],
                                    cwd=PASTA, creationflags=SEM_JANELA,
                                    stdout=saida, stderr=saida)
            proc.wait()
        log(f"agente fechou (codigo {proc.returncode}); religando em 5s")
        time.sleep(5)


if __name__ == "__main__":
    main()
