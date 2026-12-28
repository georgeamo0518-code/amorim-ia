# infinitemodel pelo PC — o que você faz (uma vez só)

O agente do PC (v6) ganhou o endpoint `/infinitemodel`: o Sybil IA chama
ele, e ele chama o infinitemodel da rede da sua casa (a chave é presa ao
IP da casa). A chave fica **só no seu PC** — nunca no chat, nunca na
Vercel, nunca no site.

## Passo a passo

1. **Autorizar o IP da casa** (no PC, na rede de casa):
   painel do infinitemodel → **Editar IP → Usar este IP**.
   Se o IP da casa mudar um dia, repete isso.

2. **Criar o arquivo da chave**: na pasta do agente no PC
   (`C:\Users\georg\amorim-pc\`, a mesma do `token.txt`), cria um
   arquivo chamado **`infinitemodel.txt`** com a chave do infinitemodel
   numa linha só, salva e fecha. Não manda essa chave pra ninguém.

3. **Atualizar o agente**: copia o `agente_pc.py` novo por cima do
   antigo nessa mesma pasta (não apaga `token.txt` nem `navegador.py`).
   Depois **reinicia o notebook** — o agente sobe sozinho no login, já
   na v6. (Sem reiniciar: finaliza o `pythonw.exe` do agente no
   Gerenciador de Tarefas que o supervisor religa ele em ~5 segundos,
   já com o código novo.)

4. **Conferir**: no navegador do PC abre `http://127.0.0.1:8091/health`.
   Tem que aparecer `"versao": 6` e `"infinitemodel": true`.
   Se vier `false`: falta o `infinitemodel.txt` (passo 2) ou tem um
   `infinitemodel-desligado.txt` na pasta (ver abaixo).

5. **Vercel do sybil-ia**: em Environment Variables, coloca
   - `PC_AGENT_URL` = a mesma URL do Tailscale Funnel que o Amorim IA já usa;
   - `PC_AGENT_TOKEN` = o conteúdo do `token.txt` da pasta do agente.
   Salva e faz redeploy.

## Como desligar / religar

- **Desligar**: cria um arquivo vazio chamado
  **`infinitemodel-desligado.txt`** na pasta do agente. Na hora o
  endpoint passa a responder "desligado" — sem reiniciar nada.
- **Religar**: apaga esse arquivo.

## Onde ver o que aconteceu

Arquivo **`agente.log`**, na pasta do agente. Cada pedido vira uma linha
`INFINITEMODEL modelo=... status=... duracao=...` — **sem** o conteúdo
da conversa e **sem** a chave.

## Bom saber

- O PC precisa estar ligado e na internet de casa pra funcionar.
- É **um pedido por vez**: se já tiver um rodando, o próximo recebe
  "ocupado" e é só tentar de novo. Comando (`/run`) e navegador
  continuam pedindo sua aprovação no site, igual antes.
- Erro falando de chave/IP (401) = confere o `infinitemodel.txt` e
  refaz o passo 1 (o IP da casa pode ter mudado).
- Se um dia quiser voltar atrás: o agente antigo (v5) ficou guardado
  como `agente_pc.py.bak-v5` no repositório.
