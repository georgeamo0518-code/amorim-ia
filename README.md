# Amorim IA — Chat 💬

App de chat pessoal (tipo ChatGPT/Claude) usando a API da [Malibu](https://malibu.tech/uncensored/)
— modelos uncensored (DeepSeek, Qwen, GLM, Kimi), 1M de tokens grátis/dia no plano free.
Só para uso pessoal, sem cadastro de usuários.

## O que tem

- **Chat com streaming por blocos** — Pensando... → Gerando... (blocos aparecem
  conforme chegam da API, sem digitação artificial) → Renderizando... quando a
  formatação final é pesada; botão Parar descarta o parcial
- **Histórico de conversas** — salvo no navegador (localStorage), apagar conversa
- **Seletor de modelo** — só os que funcionam grátis: GLM 5.3 Flash (Malibu, 1M/dia,
  padrão), DeepSeek Sem Censura (Quotum, 20M/dia), Gemma Sem Censura (Quotum),
  DeepSeek MegaSeek (100M/dia) e os do AetherComputee: GLM Aether (5M/dia),
  DeepSeek Aether (5M/dia), MiMo Aether (5M/dia), Claude Fable Aether
  (20 pedidos/dia) e GLM 5.4 Aether (cota compartilhada menor)
- **Markdown** — código, listas e negrito formatados; botão Copiar na resposta
- **Aviso de configuração pendente** — se a chave não estiver colocada, a página avisa
- **Anexos (botão 📎)** — foto, vídeo, PDF, Word (.docx), ZIP e arquivos de texto/código,
  tudo lido no próprio navegador (sem upload pra servidor de terceiros):
  - **Foto** (jpg/png/webp/gif): é redimensionada/comprimida no navegador e enviada como
    imagem pro modelo ver. Se o modelo não aceitar imagem, o site avisa pra trocar de modelo.
  - **Vídeo** (mp4/webm/mov, até 50 MB): o navegador extrai 4–8 quadros espaçados e manda
    como imagens em ordem. **O áudio não é transcrito** — o modelo só vê os quadros.
  - **PDF / Word / texto / código**: o texto é extraído no navegador e vai junto da mensagem
    (limite de 200 mil caracteres por documento; se cortar, avisa).
  - **ZIP** (até 10 MB): descompacta no navegador, lista os arquivos, inclui o conteúdo dos
    textos/códigos (até 30 arquivos, 200 mil caracteres no total; ignora `node_modules`,
    `.git` e binários, avisando o que ficou de fora) e manda até 3 imagens de dentro como foto.
  - Máximo de 5 anexos por mensagem. O histórico salvo guarda só nome/tipo do anexo,
    não a foto nem o conteúdo do documento.

A chave fica **só no servidor** (funções em `api/`), nunca aparece no navegador.

## Passo 1 — Pegar a chave na Malibu (grátis)

1. Entra em [malibu.tech](https://malibu.tech/uncensored/) e cria a conta (GitHub ou carteira).
2. No console, em **API Keys**, gera uma chave — ela começa com `mp_`.
3. **Não cola a chave no chat nem em nenhum site** — ela vai direto pra Vercel no passo 2.

## Passo 2 — Colocar no ar (Vercel, grátis, igual ao Virtuamor)

1. Entra em [vercel.com](https://vercel.com) logado com o GitHub.
2. **Add New → Project** e importa o repositório deste projeto.
3. Em **Environment Variables**, adiciona:
   - Nome: `MALIBU_API_KEY`
   - Valor: a tua chave `mp_…` da Malibu
4. Clica em **Deploy**. Pronto — o site ganha um endereço tipo `amorim-ia-chat.vercel.app`.

Se o deploy já tiver sido feito sem a chave: **Settings → Environment Variables**,
adiciona `MALIBU_API_KEY` e depois **Deployments → ⋯ → Redeploy**.

## Rodar no PC (opcional)

Precisa do Node.js. Na pasta do projeto:

```bash
npx vercel dev
```

Ou cria um arquivo `.env` com `MALIBU_API_KEY=sua-chave`
(o `.env` está no `.gitignore`, nunca sobe pro GitHub).

## Estrutura

- `index.html`, `styles.css`, `app.js` — o site (celular primeiro, tema escuro)
- `api/chat.js` — proxy de chat com streaming pra `api.malibu.tech/v1`
- `api/status.js` — diz ao front se a chave já foi configurada (protegido)
- `api/login.js` + `lib/auth.js` — senha do site (`SITE_PASSWORD`) e sessão

## DeepSeek Sem Censura (Quotum) — 20M tokens/dia grátis

Além da Malibu, o seletor tem **DeepSeek Sem Censura (Quotum 20M/dia)** e
**Gemma Sem Censura (Quotum)**, usando a API do [Quotum](https://quotum.org/free)
(`api.quotum.org/v1`). Pra funcionar, falta só colar a chave:

1. Pega tua chave gratuita em [quotum.org/free](https://quotum.org/free)
   (login com Discord, sem cartão). Ela só aparece uma vez — copia na hora.
2. Na [Vercel](https://vercel.com), abre o projeto **amorim-ia-chat**.
3. Vai em **Settings → Environment Variables**.
4. Adiciona uma variável nova:
   - Nome: `QUOTUM_API_KEY`
   - Valor: a tua chave do Quotum (cola direto lá, nunca no chat nem no site)
5. Salva e faz um novo deploy: **Deployments → ⋯ → Redeploy**.

Pronto: no site, escolhe **DeepSeek Sem Censura (Quotum 20M/dia)** no seletor
de modelo e conversa. São 20 milhões de tokens por dia, recarregando à
meia-noite UTC (21h no horário de Fortaleza); o que sobrar não acumula.
Se a chave não estiver colocada, o site avisa e o GLM continua funcionando.

## DeepSeek MegaSeek — 100M tokens/dia grátis

O seletor também tem **DeepSeek MegaSeek (100M/dia)**, usando a API do
[MegaSeek](https://megaseek.dev) (`api.megaseek.dev/v1`, modelo
`deepseek-v4.1-flash`). São 100 milhões de tokens por dia grátis, mas esse
modelo **tem filtro** (não é sem censura) e o limite é de 10 pedidos por
minuto. Pra funcionar, falta só colar a chave:

1. Cria a conta em [megaseek.dev](https://megaseek.dev) (sem cartão) e gera
   tua chave gratuita.
2. Na [Vercel](https://vercel.com), abre o projeto **amorim-ia-chat**.
3. Vai em **Settings → Environment Variables**.
4. Adiciona uma variável nova:
   - Nome: `MEGASEEK_API_KEY`
   - Valor: a tua chave do MegaSeek (cola direto lá, nunca no chat nem no site)
5. Salva e faz um novo deploy: **Deployments → ⋯ → Redeploy**.

Pronto: no site, escolhe **DeepSeek MegaSeek (100M/dia)** no seletor de
modelo e conversa. Se a chave não estiver colocada, o site avisa e os
outros modelos continuam funcionando.

## Modelos Aether (AetherComputee) — 5M tokens/dia grátis

O seletor também tem os modelos do
[AetherComputee](https://aethercomputee.com) (`api.aethercomputee.com/v1`),
todos com a mesma chave: **GLM Aether (5M/dia)** (`glm-5.3-flash`),
**DeepSeek Aether (5M/dia)** (`deepseek-v4.1-flash`), **MiMo Aether
(5M/dia)** (`mimo-2.6-flash`), **Claude Fable Aether (20 pedidos/dia)**
(`claude-fable-5.2`) e **GLM 5.4 Aether** (`glm-5.4`, cota compartilhada
menor). São os modelos normais (**com filtro**, não são sem censura), com
5 milhões de tokens por dia grátis (50M/mês). Pra funcionar, falta só colar
a chave:

1. Cria a conta em [aethercomputee.com](https://aethercomputee.com) (e-mail,
   sem cartão) e gera tua chave de API no painel.
2. **Importante:** todo dia, entra no painel e clica em **Claim 5M Daily
   Tokens** pra liberar os 5M daquele dia — sem o claim, não tem saldo.
3. Na [Vercel](https://vercel.com), abre o projeto **amorim-ia-chat**.
4. Vai em **Settings → Environment Variables**.
5. Adiciona uma variável nova:
   - Nome: `AETHERCOMPUTEE_API_KEY`
   - Valor: a tua chave do AetherComputee (cola direto lá, nunca no chat nem no site)
6. Salva e faz um novo deploy: **Deployments → ⋯ → Redeploy**.

Pronto: no site, escolhe qualquer modelo **Aether** no seletor de modelo e
conversa. Se a chave não estiver colocada, o site avisa e os outros modelos
continuam funcionando.

## Qwen Visão Groq — vê foto, grátis (2026-12-23)

Os outros modelos do seletor não aceitam foto. O **👁️ Qwen Visão Groq
(vê foto, grátis)** (`qwen/qwen3.8-27b` na API da Groq,
`api.groq.com/openai/v1`) enxerga imagem no plano grátis, sem cartão:
30 pedidos/min, 1.000/dia, 200 mil tokens/dia; cada imagem conta
2.048 tokens e são no máximo 3 imagens por pedido (o servidor corta
o excesso, mantendo as mais recentes — vídeo vai pelos últimos quadros).

Pra ligar: cria conta/chave grátis em https://console.groq.com/keys,
na Vercel adiciona `GROQ_API_KEY` com a chave (cola direto lá, nunca
no chat) e faz redeploy. Sem a chave, esse modelo avisa e os outros
continuam funcionando.

## Site privado — senha de acesso (2026-12-23)

O site inteiro pede senha: tela de login antes de usar e **todas as APIs**
(`/api/chat`, `/api/pc`, `/api/status`) só respondem com sessão válida
(cookie HttpOnly de 30 dias; botão **Sair** no topo encerra neste aparelho).
A senha fica só na env **`SITE_PASSWORD`** da Vercel (criada pelo Lucas,
8+ caracteres — quanto mais forte, melhor; nunca no chat/código). Sem essa
env, o site fica **fechado** (fail-closed) mostrando o passo de configuração.
Tentativas erradas têm freio por IP (10 em 15 min).

## Modo PC — Amorim IA conectado no notebook (v2, 2026-12-23)

Botão **💻 PC** no topo do site. Ligado, a IA pode pedir um comando por vez
pro notebook; o comando aparece **no chat com botões ✅ Aprovar / ❌ Negar**
e só roda depois do clique em Aprovar (sem confirmar nada no PC e
**sem janela nenhuma na tela**: o agente roda oculto em segundo plano e
liga sozinho no login do Windows). Como o site exige senha, só quem
entrou aprova. Comandos
destrutivos (apagar, formatar, desligar, registro, matar processo, código
escondido etc.) continuam bloqueados mesmo aprovados. Tudo vai pro
`agente.log`. Máx. 3 comandos seguidos por tarefa; o resultado volta pro
chat e a IA continua sozinha.

Peças:
- `pc-agent/agente_pc.py` — agente leve (Python puro, sem instalar nada),
  escuta só em `127.0.0.1:8091`, exige token (`token.txt` gerado no PC).
  Instalado no notebook em `C:\Users\georg\amorim-pc\`.
- `pc-agent/supervisor_oculto.py` + `iniciar-oculto.vbs` — sobem o agente
  via `pythonw`, **sem janela**, garantem o Funnel e religam o agente em
  5s se ele cair. Atalho **"Amorim IA no PC (oculto)"** na pasta
  Inicializar (liga sozinho no login) e **"Amorim IA - Ligar ou
  Desligar"** na Área de Trabalho (`alternar.vbs`: clique liga/desliga,
  com aviso na tela; desligado fica até clicar de novo ou próximo login).
- Túnel: **Tailscale Funnel** (`tailscale funnel 8091`) — expõe só essa porta,
  com HTTPS, sem abrir porta no roteador. Precisa habilitar o Funnel uma vez
  na conta Tailscale.
- `api/pc.js` — ponte no servidor; o token nunca vai pro navegador.
  Env na Vercel: `PC_AGENT_URL` (endereço `.ts.net` do Funnel) e
  `PC_AGENT_TOKEN` (token que o agente mostra na primeira vez).

Pra ligar: 1) habilitar o Funnel no link que o Tailscale mostrar;
2) token fica em `token.txt` na pasta do agente;
3) colar `PC_AGENT_URL` + `PC_AGENT_TOKEN` + `SITE_PASSWORD` na Vercel e
redeploy; 4) entrar no site com a senha, ligar o botão 💻 PC e pedir algo
do PC, aprovando no chat. No dia a dia não precisa abrir nada: liga
sozinho no login, oculto. Pra desligar: clicar no atalho **"Amorim IA -
Ligar ou Desligar"** na Área de Trabalho (clique de novo religa) — sem
agente rodando (ou PC desligado/dormindo), nada roda.

## Botão de câmera 📷 (2026-12-23)

Ao lado do 📎 tem o **📷**: abre a câmera e tira foto na hora
(`<input accept="image/*" capture="environment">`), a foto entra como
anexo igual às outras (pra enxergar, usar o Qwen Visão Groq). No
navegador do celular funciona direto; **no APK precisa da v1.1+**
(a v1.0 abria só o seletor de arquivos).

## Modo Kali — Amorim IA no terminal do Kali (2026-12-23)

Mesmo desenho do Modo PC, pro Kali do HD externo (persistence). O botão
do topo alterna: **desligado → 💻 PC ligado (Windows) → 🐉 Kali ligado**.
No modo Kali a IA pede comando **bash** e aprova no chat igual; destrutivos
(`rm`, `mkfs`, `dd` pro disco, desligar, matar processo, ler token/chave
SSH etc.) bloqueados mesmo aprovados; tudo no `agente.log`.

Peças em `kali-agent/` (servidas pelo próprio site, sem segredo):
- `agente_kali.py` — escuta só em `127.0.0.1:8092`, token local
  (`~/.amorim-kali/token.txt`, chmod 600), aprovação no site.
- `iniciar.sh` — supervisor oculto: garante o Funnel e religa se cair.
- `install.sh` — instalador de um comando no terminal do Kali:
  `curl -fsSL https://amorim-ia-chat.vercel.app/kali-agent/install.sh | bash`
  Instala Tailscale se faltar, pede login/aprovação do Funnel se preciso,
  cria serviço do usuário + autostart (liga sozinho no login, oculto) e
  mostra `KALI_AGENT_URL` + `KALI_AGENT_TOKEN` pra colar na Vercel
  (nunca no chat) e redeploy. Reinstalar não troca o token.
- `api/pc.js` aceita `target: "windows" | "kali"`; envs do Kali:
  `KALI_AGENT_URL` / `KALI_AGENT_TOKEN`. `/api/status` reporta `kali`.

Limite honesto: Kali desligado/HD fora/sem internet = offline. Como é
persistence, agente, token e login do Tailscale ficam salvos no HD.

## Bloco de notas + arquivos celular ↔ PC (2026-12-24)

Botão **⚡ Transferir** no menu lateral: no topo do painel, a
**⚡ Transferência rápida** — caixa única "colar aqui" que salva sozinha
ao colar/digitar e aparece no outro aparelho em ~2s (polling com o
painel aberto), com botão **📋 Copiar** grande; sem baixar nada. Mora
como nota especial `__rapida__` no agente v3 (sem atualizar o PC);
`api/notas.js` lê/grava via GET/POST `tipo/acao=rapida` e o PUT de
notas nunca apaga/atrasa essa caixa. Correção 2026-12-24: o horário
da caixa é carimbado pelo **servidor** e o aparelho mostra o texto
que difere da caixa (sem comparar relógio) — antes, com o relógio do
notebook atrasado (ex.: depois do Kali), o celular ignorava o comando
vindo do PC. Respostas e arquivos do site vão com `Cache-Control:
no-store` pra WebView do APK não servir versão velha. Abaixo dela, bloco de notas que
sincroniza entre celular e PC + enviar/baixar arquivos nos dois
sentidos. Tudo atrás da senha do site.

- **Bloco de Notas do Windows (agente v4, 2026-12-24):** arquivo
  `Transferir.txt` na Área de Trabalho, vigiado pelo agente.
  Digitou no Bloco de Notas e salvou (**Ctrl+S**) → aparece na caixa
  ⚡ Transferir do app em ~2s; colou na caixa do app → cai no arquivo
  (se o Bloco de Notas perguntar se quer recarregar, aceitar).
  Sincronia por conteúdo (último texto em comum), nunca por relógio;
  se os dois lados mudarem ao mesmo tempo, o arquivo vence. Apagar o
  arquivo só recria com o texto da caixa; limpar o texto limpa os dois.

- Notas e arquivos ficam **no PC**, na pasta visível
  `C:\Users\georg\AmorimNotas\` (`notas.json` + `arquivos\`), servidos
  pelo agente v3. Arquivo enviado do celular cai em `arquivos\`; pra
  mandar do PC pro celular, largar o arquivo nessa pasta (aparece na
  lista) ou enviar pelo site aberto no PC.
- Nota salva sozinha ao digitar (título + texto, botão Copiar).
  Máx. 200 notas, 200 mil caracteres por nota.
- Arquivo até **500 MB**: upload/download vão direto do navegador pro
  PC (Funnel) com ticket assinado de 15 min emitido por `api/notas.js`
  (sessão obrigatória; token nunca vai pro navegador). No APK, baixar
  abre no navegador do celular. Mesmo nome substitui o arquivo.
- PC desligado/dormindo = painel avisa que não conseguiu falar com o
  PC (notas/arquivos moram nele). Agente atual é o **v4**
  (`pc-agent/agente_pc.py`); atualizar copiando o arquivo pra
  `C:\Users\georg\amorim-pc\` e religando pelo atalho da Área de
  Trabalho (ou pelo acesso remoto).

## DeepSeek Sem Censura NanoGPT — pago por uso (2026-12-24)

Reserva paga pro quando a fila grátis do Quotum tá cheia: **DeepSeek
Sem Censura NanoGPT (pago, vê foto)**
(`deepseek/deepseek-v4.1-flash-1214-uncensored` na API do
[NanoGPT](https://nano-gpt.com/models/text/deepseek/deepseek-v4.1-flash-1214-uncensored),
`api.nano-gpt.com/api/v1`). Mesmo modelo uncensored do Quotum, contexto
1M, aceita imagem, sem fila. Preço conferido em 2026-12-24:
**US$ 0,165 entrada / US$ 0,66 saída por 1M tokens** — uma conversa
curta sai por fração de centavo de dólar; conversa longa com histórico
grande custa mais porque o histórico inteiro vai a cada mensagem.
Saldo pré-pago, sem assinatura obrigatória: mínimo US$ 0,10 em cripto
ou US$ 1 no cartão na primeira vez (depois US$ 5). Sem saldo, o site
avisa e os outros modelos continuam funcionando.

Pra ligar: cria conta em https://nano-gpt.com, deposita o mínimo,
gera a chave de API, na Vercel adiciona `NANOGPT_API_KEY` com a chave
(cola direto lá, nunca no chat) e faz redeploy.

## Claude NodusRoute — os dois modelos (2026-12-24)

**Claude Sonnet NodusRoute** (`claude-sonnet-5-5`) e **Claude Opus
NodusRoute** (`claude-opus-5-5`) no seletor, pelo gateway
[nodusroute.cloud](https://nodusroute.cloud) que o Lucas já usa no
Claude Code. Formato Anthropic Messages (`/v1/messages`, com reserva
OpenAI `/v1/chat/completions` se o gateway recusar o caminho);
streaming convertido pro formato do site. Aceita foto.

**Custo:** consome o saldo pré-pago da conta dele no NodusRoute, o
mesmo do Claude Code — Opus gasta bem mais que Sonnet, e conversa
longa custa mais porque o histórico inteiro vai a cada mensagem.
Sem saldo, o site avisa e os outros modelos continuam.

Pra ligar: na Vercel adiciona `NODUSROUTE_API_KEY` com a chave dele
(cola direto lá, nunca no chat) e faz redeploy.

## Inferaft — pago, fila prioritária (2026-12-25)

Os provedores grátis do seletor vivem lotados/fila cheia; o Inferaft
entra como opção paga que responde: **Kimi K3.1 Pro Inferaft**,
**GLM 5.3 Flash Inferaft** e **DeepSeek V4.1 Flash Inferaft**
(gateway [inferaft.com](https://inferaft.com), formato OpenAI
`/v1/chat/completions`). Modelos abertos **com filtro**, visão e
contexto 1M (catálogo conferido em 2026-12-25).

**Custo:** pré-pago **US$ 5 sem assinatura** (~US$ 15 de uso) ou
**US$ 10/mês** (~US$ 36 de uso). Pegadinha: só dá pra gastar até
50% do plano em qualquer janela de 7 dias. Sem saldo, o site avisa
e os outros modelos continuam funcionando.

Pra ligar: cria conta em https://inferaft.com, deposita o pré-pago
de US$ 5 (ou assina o de US$ 10/mês), gera a chave de API, na Vercel
adiciona `INFERAFT_API_KEY` com a chave (cola direto lá, nunca no
chat) e faz redeploy.

## Inferway — sem censura, Qwen4 grátis/dia (2026-12-25)

Quatro modelos **sem censura** do [Inferway](https://inferway.ai)
(`api.inferway.ai/v1`, formato OpenAI; docs oficiais conferidas em
2026-12-25) no seletor: **Qwen4 35B Sem Censura Inferway
(grátis/dia)** (`qwen/qwen4-35b-a3b-uncensored`), **Qwen3.8 27B
Sem Censura Inferway** (`inferway/qwen3.8-27b-uncensored`),
**DeepSeek V4.1 Sem Censura Inferway (pago)**
(`deepseek/deepseek-v4.1-uncensored`) e **GLM-5.3 Sem Censura
Inferway (pago)** (`z-ai/glm-5.3-uncensored`).

**Custo:** conta grátis, sem cartão. O Qwen4 tem cota diária
grátis — atenção à divergência: a página do modelo anuncia
**2M tokens/dia**, mas a doc geral fala em até **1,5M tokens/dia**
pra contas grátis; não dá pra afirmar qual número vale sem
testar na conta. Os outros modelos podem exigir saldo: sem
saldo, a API responde **402** e o site avisa (os outros modelos
do seletor continuam funcionando).

Pra ligar: cria conta em https://inferway.ai, no Console deles
cria a chave de API e copia na hora (ela é mostrada uma vez só),
na Vercel adiciona `INFERWAY_API_KEY` com a chave (cola direto
lá, nunca no chat) e faz redeploy.

## Painel de consumo de tokens 📊 (2026-12-25)

Botão **📊 Consumo** (menu lateral e topo) mostra, pra cada modelo
do seletor: quanto usou hoje, a cota diária conhecida, quanto falta
e barra de progresso; modelo pago/sem cota mostra usado hoje e total
geral. O Claude Fable Aether conta por pedidos (20/dia).

Como funciona: o servidor (`api/chat.js`) pede o `usage` ao provedor
(`stream_options.include_usage` no formato OpenAI — se o provedor
recusar esse campo, tenta de novo sem ele; no NodusRoute/Anthropic,
lê o usage dos eventos de streaming) e repassa ao cliente num evento
SSE `{"uso":{...}}` antes do `[DONE]`. Se o provedor não mandar
usage, o servidor estima por caracteres (~4 chars/token; imagem
conta ~2.048 tokens) e marca `estimado` — no painel aparece **~**.

A contagem mora no `localStorage` do aparelho
(`amorim-ia-consumo-v1`), por modelo e por dia UTC (vira 21h em
Fortaleza, igual à renovação da maioria das cotas), guardando só
entrada/saída/total/pedidos — nenhum conteúdo de conversa. Limites
honestos: só conta o uso feito **neste aparelho a partir da
instalação do painel**; outro aparelho ou o site do provedor não
entra, e o saldo oficial é sempre o painel de cada provedor. Tem
botão pra zerar a contagem local (com confirmação). Cotas embutidas:
GLM Malibu 1M/dia; Quotum DeepSeek 20M e Gemma 300 mil/dia; MegaSeek
100M/dia; Aether 5M/dia cada (Fable 20 pedidos/dia; GLM 5.4 cota
menor desconhecida); Groq 200 mil/dia; Inferaft DeepSeek 10M/dia
grátis; Inferway Qwen4 1,5M/dia.

## Navegador do agente — captura tipo F12 (v5, 2026-12-26)

O agente do PC ganhou um navegador próprio (Chrome já instalado,
perfil persistente em `C:\Users\georg\amorim-pc\navegador-perfil\`,
módulo `pc-agent/navegador.py`, só biblioteca padrão do Python via
CDP — nada instalado). Com o modo 💻 PC ligado, o modelo pode emitir
um bloco ` ```navegador {"url": "...", "clicar": "texto opcional"} ``` `;
o Lucas aprova no chat vendo a URL, o agente abre o Chrome escondido,
captura título, texto visível e chamadas de rede (método/URL/status/
corpo truncado, igual F12), fecha o navegador e devolve o resultado
pro modelo continuar. **Cookie, Authorization, token e senha são
redigidos no PC antes de sair** — o modelo nunca vê o login.

Pra logar nos sites uma vez: atalho **"Amorim IA - Logar no
navegador"** na Área de Trabalho abre o mesmo perfil visível; loga,
fecha a janela, e a captura automática usa o login salvo. Limites:
PC ligado, uma captura por vez, ~50s de teto, resultado até 12 mil
caracteres; captcha pode barrar a captura escondida. Testado no PC
real em 2026-12-26: página local controlada (Authorization/senha/
token/cookie redigidos, sem aprovação = 403) e página pública
(jsonplaceholder, 14 chamadas, Chrome fechou depois).

## GitHub — a IA lê teus repositórios, escreve só com ✅ (2026-12-26)

Botão **GitHub** no menu lateral: painel com o estado do token, os
repositórios que ele alcança e o interruptor do **Modo GitHub**. Ligado,
o modelo pode emitir um bloco ` ```github {"acao":...} ``` ` no chat
(mesmo padrão do modo PC — funciona com qualquer modelo do seletor,
sem depender de tool-calling do provedor):

- **Leitura roda direto:** listar repositórios, listar pasta, ler
  arquivo, listar/ler issues e PRs.
- **Escrita só com aprovação ✅ no chat**, vendo repo, arquivo e
  resumo antes: commit (criar/editar arquivo), criar branch, abrir PR,
  comentar issue. Negar não faz nada.
- **Não existe** merge, apagar repositório/branch nem force-push.
- Ponte em `api/github.js` (API oficial `api.github.com`, sessão do
  site obrigatória, limites de tamanho, erros traduzidos: token
  inválido, rate limit, sem permissão, não encontrado).

Pra ligar: cria um token **fine-grained** no GitHub (Settings →
Developer settings → Personal access tokens → Fine-grained tokens →
Generate new token), escolhe só os repositórios que quiser, permissões
**Contents: Read and write**, **Issues: Read and write**,
**Pull requests: Read and write**, **Metadata: Read-only** (vem
marcada), validade a que tu definir. Na Vercel adiciona `GITHUB_TOKEN`
com o token (cola direto lá, nunca no chat nem no site) e faz redeploy.
Sem o token, o painel avisa e o resto do site funciona normal.

## One AI API Key — integração cancelada (2026-12-26)

O Lucas criou conta no oneaiapikey (cota grátis de 30M tokens/dia
só nos aplicativos de chat do site deles), mas a chave/API exige o
plano Verified Go (US$ 5/mês) — sem pagar não dá nem pra ver/criar
chave. Ele cancelou a integração no Amorim IA em 2026-12-26; os
modelos nunca entraram no site publicado. Não reabrir sem ele pedir.
