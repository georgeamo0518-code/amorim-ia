// Amorim IA — continuação do app.js (carregado logo depois dele).
function cortarTexto(texto, nome) {
  if (texto.length <= MAX_TEXTO) return { texto, cortado: false };
  return {
    texto: texto.slice(0, MAX_TEXTO) + `\n\n[... conteúdo de "${nome}" cortado no limite de ${MAX_TEXTO.toLocaleString("pt-BR")} caracteres ...]`,
    cortado: true,
  };
}

async function extrairPdf(file) {
  await carregarScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js");
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const dados = new Uint8Array(await file.arrayBuffer());
  const pdf = await window.pdfjsLib.getDocument({ data: dados }).promise;
  let texto = "";
  for (let p = 1; p <= pdf.numPages && texto.length <= MAX_TEXTO; p++) {
    const pagina = await pdf.getPage(p);
    const conteudo = await pagina.getTextContent();
    texto += `\n\n--- página ${p} ---\n` + conteudo.items.map((i) => i.str).join(" ");
  }
  if (!texto.replace(/--- página \d+ ---/g, "").trim()) {
    throw new Error(`O PDF "${file.name}" não tem texto extraível (provavelmente é escaneado). Manda foto das páginas.`);
  }
  return cortarTexto(texto.trim(), file.name);
}

async function extrairDocx(file) {
  await carregarScript("https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js");
  const resultado = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  if (!resultado.value.trim()) throw new Error(`Não achei texto no documento "${file.name}".`);
  return cortarTexto(resultado.value.trim(), file.name);
}

const EXT_IMAGEM = new Set(["jpg", "jpeg", "png", "webp", "gif"]);
async function extrairZip(file) {
  await carregarScript("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js");
  const zip = await window.JSZip.loadAsync(file);
  const entradas = Object.values(zip.files)
    .filter((e) => !e.dir)
    .sort((a, b) => a.name.localeCompare(b.name));
  const ignorados = [];
  const listagem = [];
  const imagens = [];
  let corpo = "";
  let incluidos = 0;
  const MAX_ARQUIVOS_ZIP = 30;
  const MAX_IMAGENS_ZIP = 3;

  for (const entrada of entradas) {
    const caminho = entrada.name;
    const partes = caminho.split("/");
    if (partes.some((p) => ["node_modules", ".git", "__MACOSX"].includes(p)) || partes.at(-1) === ".DS_Store") {
      ignorados.push(caminho + " (pasta ignorada)");
      continue;
    }
    const ext = extensao(caminho);
    const tamanho = entrada._data?.uncompressedSize ?? 0;
    listagem.push(`- ${caminho}${tamanho ? ` (${fmtBytes(tamanho)})` : ""}`);

    if (EXT_IMAGEM.has(ext)) {
      if (imagens.length >= MAX_IMAGENS_ZIP) { ignorados.push(caminho + " (imagem além do limite)"); continue; }
      try {
        const blob = await entrada.async("blob");
        const dataUrl = await processarImagem(
          new Blob([blob], { type: ext === "jpg" ? "image/jpeg" : "image/" + ext }), caminho);
        if (totalImagensDataUrl() + imagens.reduce((s, i) => s + i.dataUrl.length, 0) + dataUrl.length > MAX_IMG_DATAURL_TOTAL) {
          ignorados.push(caminho + " (imagem grande demais pro envio)");
        } else {
          imagens.push({ nome: caminho, dataUrl });
        }
      } catch { ignorados.push(caminho + " (imagem não abriu)"); }
      continue;
    }

    const ehTexto = EXT_TEXTO.has(ext) || !caminho.includes(".") || partes.at(-1).startsWith(".");
    if (!ehTexto) { ignorados.push(caminho + " (binário)"); continue; }
    if (incluidos >= MAX_ARQUIVOS_ZIP) { ignorados.push(caminho + " (além do limite de arquivos)"); continue; }
    if (tamanho > 1024 * 1024) { ignorados.push(caminho + " (arquivo grande)"); continue; }
    if (corpo.length >= MAX_TEXTO) { ignorados.push(caminho + " (limite total de texto)"); continue; }

    const bytes = await entrada.async("uint8array");
    if (bytes.includes(0)) { ignorados.push(caminho + " (binário)"); continue; }
    let conteudo = new TextDecoder("utf-8").decode(bytes);
    const restante = MAX_TEXTO - corpo.length;
    if (conteudo.length > restante) {
      conteudo = conteudo.slice(0, restante) + "\n[... cortado no limite total ...]";
    }
    corpo += `\n\n--- ${caminho} ---\n${conteudo}`;
    incluidos++;
  }

  let texto = `Arquivo ZIP "${file.name}" com ${entradas.length} arquivo(s):\n${listagem.join("\n")}`;
  if (imagens.length) texto += `\n\nImagens do ZIP enviadas junto: ${imagens.map((i) => i.nome).join(", ")}`;
  if (ignorados.length) {
    texto += `\n\nIgnorados (${ignorados.length}): ${ignorados.slice(0, 20).join("; ")}` +
      (ignorados.length > 20 ? `; e mais ${ignorados.length - 20}` : "");
  }
  texto += corpo;
  return {
    texto,
    imagens,
    info: `${entradas.length} arquivos · ${incluidos} textos` + (imagens.length ? ` · ${imagens.length} imagem(ns)` : ""),
  };
}

const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const fmtTempo = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Extrai quadros espaçados do vídeo no navegador (o áudio não é transcrito).
async function extrairQuadrosVideo(file) {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await new Promise((ok, falha) => {
      const timer = setTimeout(() => falha(new Error(`Não consegui abrir o vídeo "${file.name}" neste navegador.`)), 20000);
      video.onloadedmetadata = () => { clearTimeout(timer); ok(); };
      video.onerror = () => { clearTimeout(timer); falha(new Error(`Não consegui abrir o vídeo "${file.name}" (formato não suportado neste navegador?).`)); };
    });
    let duracao = video.duration;
    if (!Number.isFinite(duracao)) {
      // Alguns WebM não trazem duração: força o navegador a calcular.
      video.currentTime = 1e7;
      await new Promise((ok) => { video.ondurationchange = ok; setTimeout(ok, 3000); });
      duracao = video.duration;
    }
    if (!Number.isFinite(duracao) || duracao <= 0) {
      throw new Error(`Não consegui ler a duração do vídeo "${file.name}".`);
    }
    const nQuadros = duracao <= 10 ? 4 : duracao <= 60 ? 6 : 8;
    const escala = Math.min(1, 768 / (video.videoWidth || 768));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round((video.videoWidth || 768) * escala));
    canvas.height = Math.max(2, Math.round((video.videoHeight || 432) * escala));
    const ctx = canvas.getContext("2d");
    const quadros = [];
    for (let i = 0; i < nQuadros; i++) {
      const tempo = ((i + 0.5) / nQuadros) * duracao;
      await new Promise((ok, falha) => {
        const timer = setTimeout(() => falha(new Error("Demorou demais pra extrair os quadros do vídeo.")), 15000);
        video.onseeked = () => { clearTimeout(timer); ok(); };
        video.currentTime = tempo;
      });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      quadros.push({
        nome: `quadro ${i + 1} de ${nQuadros} (${fmtTempo(tempo)})`,
        dataUrl: canvas.toDataURL("image/jpeg", 0.72),
      });
    }
    return { quadros, duracao };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function adicionarArquivos(lista) {
  $("#anexo-erro").hidden = true;
  for (const file of lista) {
    try {
      if (anexosPendentes.length >= MAX_ANEXOS) {
        throw new Error(`Máximo de ${MAX_ANEXOS} anexos por mensagem.`);
      }
      const ext = extensao(file.name);
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      if (file.type.startsWith("image/") || EXT_IMAGEM.has(ext)) {
        if (file.size > MAX_IMG_ORIGINAL) throw new Error(`"${file.name}" tem ${fmtBytes(file.size)} — foto até ${fmtBytes(MAX_IMG_ORIGINAL)}.`);
        const dataUrl = await processarImagem(file, file.name);
        if (totalImagensDataUrl() + dataUrl.length > MAX_IMG_DATAURL_TOTAL) {
          throw new Error("As fotos juntas ficaram grandes demais pra enviar de uma vez. Manda em mensagens separadas.");
        }
        anexosPendentes.push({ id, nome: file.name, tipo: "imagem", dataUrl, info: fmtBytes(file.size) });
      } else if (file.type.startsWith("video/") || ["mp4", "webm", "mov", "m4v"].includes(ext)) {
        if (file.size > MAX_VIDEO_BYTES) throw new Error(`"${file.name}" tem ${fmtBytes(file.size)} — vídeo até ${fmtBytes(MAX_VIDEO_BYTES)}.`);
        const { quadros, duracao } = await extrairQuadrosVideo(file);
        const tamanhoQuadros = quadros.reduce((s, q) => s + q.dataUrl.length, 0);
        if (totalImagensDataUrl() + tamanhoQuadros > MAX_IMG_DATAURL_TOTAL) {
          throw new Error("Os quadros do vídeo + as outras fotos ficaram grandes demais pra enviar juntos. Manda o vídeo sozinho.");
        }
        anexosPendentes.push({
          id, nome: file.name, tipo: "video", imagens: quadros,
          texto: `Vídeo "${file.name}", duração ${fmtTempo(duracao)}. Foram extraídos ${quadros.length} quadros espaçados, enviados como imagens em ordem (${quadros.map((q) => q.nome).join(", ")}). O áudio do vídeo não foi transcrito.`,
          info: `Vídeo · ${fmtTempo(duracao)} · ${quadros.length} quadros`,
        });
      } else if (ext === "zip" || file.type === "application/zip") {
        if (file.size > MAX_DOC_BYTES) throw new Error(`"${file.name}" tem ${fmtBytes(file.size)} — ZIP até ${fmtBytes(MAX_DOC_BYTES)}.`);
        const { texto, imagens, info } = await extrairZip(file);
        anexosPendentes.push({ id, nome: file.name, tipo: "documento", texto, imagens, info });
      } else if (ext === "pdf" || file.type === "application/pdf") {
        if (file.size > MAX_DOC_BYTES) throw new Error(`"${file.name}" tem ${fmtBytes(file.size)} — documento até ${fmtBytes(MAX_DOC_BYTES)}.`);
        const { texto, cortado } = await extrairPdf(file);
        anexosPendentes.push({ id, nome: file.name, tipo: "documento", texto,
          info: "PDF · " + fmtBytes(file.size) + (cortado ? " · texto cortado" : "") });
      } else if (ext === "docx") {
        if (file.size > MAX_DOC_BYTES) throw new Error(`"${file.name}" tem ${fmtBytes(file.size)} — documento até ${fmtBytes(MAX_DOC_BYTES)}.`);
        const { texto, cortado } = await extrairDocx(file);
        anexosPendentes.push({ id, nome: file.name, tipo: "documento", texto,
          info: "Word · " + fmtBytes(file.size) + (cortado ? " · texto cortado" : "") });
      } else if (EXT_TEXTO.has(ext) || file.type.startsWith("text/")) {
        if (file.size > MAX_DOC_BYTES) throw new Error(`"${file.name}" tem ${fmtBytes(file.size)} — documento até ${fmtBytes(MAX_DOC_BYTES)}.`);
        const { texto, cortado } = cortarTexto(await file.text(), file.name);
        anexosPendentes.push({ id, nome: file.name, tipo: "documento", texto,
          info: fmtBytes(file.size) + (cortado ? " · texto cortado" : "") });
      } else {
        throw new Error(`"${file.name}": esse tipo de arquivo eu não leio. Aceito foto, vídeo, PDF, Word (.docx), ZIP e arquivos de texto/código.`);
      }
    } catch (e) {
      erroAnexo(e.message);
    }
    desenharPendentes();
  }
}

// ---------- Modo PC: aprovação aqui no chat, depois manda e traz o resultado ----------
// Espera o job do agente terminar (comando ou captura de navegador).
async function aguardarJobPC(id, alvo, nomeAlvo, progresso, rotulo, conversa, detalhe = "", etapa = 0) {
  const limite = Date.now() + 180000;
  for (;;) {
    if (tarefaAtual?.cancelado) return { status: "cancelado", saida: "Cancelado pelo Lucas." };
    const jr = await fetch(`/api/pc?id=${id}&target=${alvo}`);
    const job = await jr.json().catch(() => ({}));
    if (!jr.ok) {
      const msg = job.message || `Perdi contato com o ${nomeAlvo}.`;
      registrarAtividade(conversa, { ferramenta: rotulo, etapa, resumo: `Falha de contato com o ${nomeAlvo}`, status: "erro", detalhe: detalhe + "\n" + msg });
      return { status: "erro", grave: true, retomavel: true, saida: msg,
        mensagemLimpa: `⚠️ ${msg} Parei a tarefa aqui — toca em Continuar quando o ${nomeAlvo} estiver de volta.` };
    }
    if (["pronto", "negado", "bloqueado", "erro"].includes(job.status)) {
      registrarAtividade(conversa, {
        ferramenta: rotulo, etapa,
        resumo: job.status === "pronto" ? `Tarefa no ${nomeAlvo} concluída` : `Tarefa no ${nomeAlvo}: ${job.status}`,
        status: job.status,
        detalhe: (detalhe ? detalhe + "\n" : "") + String(job.saida || "(sem saída)").slice(0, 8000),
      });
      return job;
    }
    if (Date.now() > limite) {
      registrarAtividade(conversa, { ferramenta: rotulo, etapa, resumo: `${nomeAlvo} sem resposta em 3 min`, status: "erro", detalhe });
      return { status: "erro", grave: true, retomavel: true, saida: `${nomeAlvo} sem resposta em 3 minutos.`,
        mensagemLimpa: `⏱️ O ${nomeAlvo} não respondeu em 3 minutos. Tá ligado e conectado? Parei a tarefa — toca em Continuar pra retomar.` };
    }
    // Espera fatiada pra o Parar responder rápido mesmo no meio do polling.
    for (let i = 0; i < 12 && !tarefaAtual?.cancelado; i++) {
      await new Promise((ok) => setTimeout(ok, 250));
    }
  }
}

// Aprovação uma vez por projeto/tarefa: aprovou, as ações seguintes da MESMA
// modificação (mesmo repo no GitHub, mesmo alvo no PC, mesma conversa) não
// pedem de novo por 30 minutos. Trocar de projeto/conversa ou expirar pede
// outra vez. Revogável em Configurações. Destrutivo segue bloqueado no
// servidor/agente, aprovação nenhuma libera.
const APROVACAO_MS = 30 * 60 * 1000;
const aprovacoes = new Map(); // escopo -> { conversaId, expira }
function aprovacaoValida(escopo) {
  if (!escopo) return false;
  const a = aprovacoes.get(escopo);
  if (!a) return false;
  if (a.conversaId !== atualId || Date.now() > a.expira) { aprovacoes.delete(escopo); return false; }
  return true;
}
function atualizarStatusAprovacoes() {
  const el = document.querySelector("#config-aprovacoes-info");
  if (!el) return;
  const vivas = [...aprovacoes.entries()].filter(([e]) => aprovacaoValida(e));
  el.textContent = vivas.length
    ? "Ativas nesta conversa: " + vivas.map(([e]) => e.replace("github:", "GitHub ").replace("pc:", "")).join(", ") + " (expiram em até 30 min)."
    : "Nenhuma ativa. Ao aprovar uma modificação, vale 30 min pro mesmo projeto nesta conversa.";
}
function pedirAprovacao(bolhaEl, escopo = null, rotuloEscopo = "") {
  if (tarefaAtual?.cancelado) return Promise.resolve("cancelado");
  if (aprovacaoValida(escopo)) return Promise.resolve(true);
  return new Promise((resolver) => {
    const caixa = document.createElement("div");
    caixa.className = "pc-aprovacao";
    if (escopo) {
      const aviso = document.createElement("p");
      aviso.className = "aprovacao-escopo";
      aviso.textContent = `Aprovando uma vez, vale pras próximas ações desta modificação em ${rotuloEscopo} por 30 minutos nesta conversa. Dá pra revogar em Configurações.`;
      caixa.append(aviso);
    }
    const btnSim = document.createElement("button");
    btnSim.className = "pc-aprovar";
    btnSim.textContent = "✅ Aprovar";
    const btnNao = document.createElement("button");
    btnNao.className = "pc-negar";
    btnNao.textContent = "❌ Negar";
    let decidido = false;
    const decidir = (v) => {
      if (decidido) return;
      decidido = true;
      if (tarefaAtual) tarefaAtual.cancelarAprovacao = null;
      btnSim.disabled = btnNao.disabled = true;
      caixa.remove(); // card de aprovação não fica poluindo o chat
      if (v && escopo) {
        aprovacoes.set(escopo, { conversaId: atualId, expira: Date.now() + APROVACAO_MS });
        atualizarStatusAprovacoes();
      }
      resolver(v);
    };
    btnSim.onclick = () => decidir(true);
    btnNao.onclick = () => decidir(false);
    // Parar durante a aprovação resolve o card como cancelamento.
    if (tarefaAtual?.ativa) tarefaAtual.cancelarAprovacao = () => decidir("cancelado");
    caixa.append(btnSim, btnNao);
    bolhaEl.append(caixa);
    rolar();
  });
}

// Captura tipo F12 no navegador do agente do PC (só Windows).
async function executarNavegador(pedido, conversa, etapa = 0) {
  const url = String(pedido.url || "").trim();
  const clicar = String(pedido.clicar || "").trim();
  const progresso = bolhaProgresso(`Etapa ${etapa} · Consultando a página no navegador do PC...`);
  const caixa = document.createElement("p");
  caixa.className = "aprovacao-resumo";
  caixa.textContent = `Abrir e capturar: ${url}` + (clicar ? ` (clicando em "${clicar}")` : "");
  progresso.el.append(caixa);
  const aprovado = await pedirAprovacao(progresso.el);
  caixa.remove();
  if (aprovado === "cancelado") {
    progresso.remover();
    registrarAtividade(conversa, { ferramenta: "Navegador do PC", etapa, resumo: "Captura cancelada", status: "cancelado", detalhe: url });
    return { status: "cancelado", saida: "Cancelado pelo Lucas.", progresso };
  }
  if (!aprovado) {
    registrarAtividade(conversa, { ferramenta: "Navegador do PC", etapa, resumo: "Captura negada", status: "negado", detalhe: url });
    return { status: "negado", grave: true, saida: "O Lucas negou a captura no chat.", progresso,
      mensagemLimpa: "❌ Captura no navegador negada. Nada abriu e a tarefa parou aqui." };
  }
  progresso.definir(`Etapa ${etapa} · Capturando a página...`);
  try {
    const r = await fetch("/api/pc", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ navegador: { url, clicar }, target: "windows" }),
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) {
      registrarAtividade(conversa, { ferramenta: "Navegador do PC", etapa, resumo: "Falha ao pedir captura", status: "erro", detalhe: url + "\n" + (dados.message || "") });
      return { status: "erro", grave: true, retomavel: true, saida: dados.message || "Não consegui falar com o PC.", progresso,
        mensagemLimpa: `⚠️ ${dados.message || "Não consegui falar com o PC."} Parei a tarefa — toca em Continuar pra retomar.` };
    }
    const job = await aguardarJobPC(dados.id, "windows", "PC", progresso, "Navegador do PC", conversa, "URL: " + url, etapa);
    return finalizarJobPC(job, progresso, etapa, "PC");
  } catch {
    registrarAtividade(conversa, { ferramenta: "Navegador do PC", etapa, resumo: "Falha de rede ao pedir captura", status: "erro", detalhe: url });
    return { status: "erro", grave: true, retomavel: true, saida: "Não consegui falar com o PC.", progresso,
      mensagemLimpa: "⚠️ Não consegui falar com o PC. Tá ligado e conectado? Parei a tarefa — toca em Continuar pra retomar." };
  }
}

// Traduz o fim de um job do PC/Kali pro loop: pronto some, erro simples
// volta pro modelo corrigir, negado/bloqueado/grave para limpo.
function finalizarJobPC(job, progresso, etapa, nomeAlvo) {
  if (job.status === "pronto") { progresso.remover(); return { ...job, progresso }; }
  if (job.status === "cancelado") { progresso.remover(); return { ...job, progresso }; }
  if (job.status === "negado") return { ...job, grave: true, progresso,
    mensagemLimpa: `❌ Ação no ${nomeAlvo} negada. Nada rodou e a tarefa parou aqui.` };
  if (job.status === "bloqueado") return { ...job, grave: true, progresso,
    mensagemLimpa: `🚫 Ação no ${nomeAlvo} bloqueada por segurança. A tarefa parou aqui.` };
  if (job.grave) return { ...job, progresso };
  progresso.definir(`Etapa ${etapa} · Algo falhou no ${nomeAlvo}, tentando corrigir...`);
  return { ...job, progresso };
}

async function executarNoPC(comando, conversa, etapa = 0) {
  const alvo = modoPC === "kali" ? "kali" : "windows";
  const nomeAlvo = alvo === "kali" ? "Kali" : "PC";
  const progresso = bolhaProgresso(`Etapa ${etapa} · Executando no ${nomeAlvo}...`);
  // O comando aparece SÓ no card de aprovação (ele precisa ver o que aprova);
  // decidido, o card some e o detalhe fica em Atividades.
  const caixa = document.createElement("pre");
  caixa.className = "aprovacao-comando";
  caixa.textContent = comando;
  progresso.el.append(caixa);
  const aprovado = await pedirAprovacao(progresso.el, `pc:${alvo}`, `o ${nomeAlvo}`);
  caixa.remove();
  if (aprovado === "cancelado") {
    progresso.remover();
    registrarAtividade(conversa, { ferramenta: nomeAlvo, etapa, resumo: "Comando cancelado", status: "cancelado", detalhe: comando });
    return { status: "cancelado", saida: "Cancelado pelo Lucas.", progresso };
  }
  if (!aprovado) {
    registrarAtividade(conversa, { ferramenta: nomeAlvo, etapa, resumo: "Comando negado", status: "negado", detalhe: comando });
    return { status: "negado", grave: true, saida: "O Lucas negou o comando no chat.", progresso,
      mensagemLimpa: `❌ Ação no ${nomeAlvo} negada. Nada rodou e a tarefa parou aqui.` };
  }
  progresso.definir(`Etapa ${etapa} · Executando no ${nomeAlvo}...`);
  try {
    const r = await fetch("/api/pc", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: comando, target: alvo }),
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) {
      registrarAtividade(conversa, { ferramenta: nomeAlvo, etapa, resumo: "Falha ao enviar comando", status: "erro", detalhe: comando + "\n" + (dados.message || "") });
      return { status: "erro", grave: true, retomavel: true, saida: dados.message || `Não consegui falar com o ${nomeAlvo}.`, progresso,
        mensagemLimpa: `⚠️ ${dados.message || `Não consegui falar com o ${nomeAlvo}.`} Parei a tarefa — toca em Continuar pra retomar.` };
    }
    const job = await aguardarJobPC(dados.id, alvo, nomeAlvo, progresso, nomeAlvo, conversa, "Comando: " + comando, etapa);
    return finalizarJobPC(job, progresso, etapa, nomeAlvo);
  } catch {
    registrarAtividade(conversa, { ferramenta: nomeAlvo, etapa, resumo: "Falha de rede ao enviar comando", status: "erro", detalhe: comando });
    return { status: "erro", grave: true, retomavel: true, saida: `Não consegui falar com o ${nomeAlvo}.`, progresso,
      mensagemLimpa: `⚠️ Não consegui falar com o ${nomeAlvo}. Tá ligado e conectado? Parei a tarefa — toca em Continuar pra retomar.` };
  }
}

// ---------- Modo GitHub: leitura direta, escrita só com ✅ no chat ----------
const GITHUB_ESCRITA = new Set(["escrever_arquivo", "criar_branch", "abrir_pr", "comentar_issue"]);

function resumoGitHub(p) {
  const repo = p.repo || "(sem repo)";
  const nomeRepo = repo.split("/").pop();
  switch (p.acao) {
    case "listar_repos": return "listar teus repositórios";
    case "listar_pasta": return `listar a pasta ${p.caminho || "/"} de ${nomeRepo}`;
    case "ler_arquivo": return `ler ${p.caminho} de ${nomeRepo}`;
    case "listar_issues": return `listar as issues de ${nomeRepo}`;
    case "listar_prs": return `listar os PRs de ${nomeRepo}`;
    case "ler_issue": return `ler a issue #${p.numero} de ${nomeRepo}`;
    case "ler_pr": return `ler o PR #${p.numero} de ${nomeRepo}`;
    case "escrever_arquivo": return `atualizar o arquivo ${p.caminho} no repositório ${nomeRepo}${p.branch ? ` (branch ${p.branch})` : ""}`;
    case "criar_branch": return `criar a branch ${p.branch} em ${nomeRepo}`;
    case "abrir_pr": return `abrir PR em ${nomeRepo}: ${p.titulo || ""}`;
    case "comentar_issue": return `comentar na issue #${p.numero} de ${nomeRepo}`;
    default: return `ação ${p.acao} em ${nomeRepo}`;
  }
}
function progressoGitHub(p) {
  if (p.acao === "escrever_arquivo") return "Modificando arquivos...";
  if (GITHUB_ESCRITA.has(p.acao)) return "Salvando alterações no GitHub...";
  return "Consultando o GitHub...";
}

// Erro que o modelo não consegue corrigir sozinho (token/permissão/sessão):
// para limpo. Branch protegida/workflow tem conserto pelo modelo (branch+PR
// ou outro caminho), então volta pra ele corrigir.
function erroGraveGitHub(msg) {
  return /token|não configurado|nao configurado|401|403|permiss|unauthorized|forbidden|sessão|sessao|credencial/i.test(msg) &&
    !/branch protegida|workflows/i.test(msg);
}

async function executarGitHub(pedido, conversa, etapa = 0) {
  const escrita = GITHUB_ESCRITA.has(pedido.acao);
  const resumo = resumoGitHub(pedido);
  const progresso = bolhaProgresso(`Etapa ${etapa} · ${progressoGitHub(pedido)}`);
  const detalhePedido = JSON.stringify(
    { ...pedido, ...(pedido.conteudo ? { conteudo: String(pedido.conteudo).slice(0, 2000) + "…" } : {}) }, null, 2);
  if (escrita) {
    const caixa = document.createElement("p");
    caixa.className = "aprovacao-resumo";
    caixa.textContent = `A IA quer ${resumo}.`;
    progresso.el.append(caixa);
    const aprovado = await pedirAprovacao(progresso.el, `github:${pedido.repo || ""}`, `o repositório ${pedido.repo || ""}`);
    caixa.remove();
    if (aprovado === "cancelado") {
      progresso.remover();
      registrarAtividade(conversa, { ferramenta: "GitHub", etapa, resumo: "Escrita cancelada: " + resumo, status: "cancelado", detalhe: detalhePedido });
      return { status: "cancelado", saida: "Cancelado pelo Lucas.", resumo, progresso };
    }
    if (!aprovado) {
      registrarAtividade(conversa, { ferramenta: "GitHub", etapa, resumo: "Escrita negada: " + resumo, status: "negado", detalhe: detalhePedido });
      return { status: "negado", grave: true, saida: "O Lucas negou a escrita no GitHub no chat.", resumo, progresso,
        mensagemLimpa: "❌ Escrita no GitHub negada. Nada foi feito e a tarefa parou aqui." };
    }
    progresso.definir(`Etapa ${etapa} · ${progressoGitHub(pedido)}`);
  }
  try {
    const r = await fetch("/api/github", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...pedido, ...(escrita ? { aprovado: true } : {}) }),
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = dados.message || "Não consegui falar com o GitHub.";
      registrarAtividade(conversa, { ferramenta: "GitHub", etapa, resumo: "Erro ao " + resumo, status: "erro", detalhe: detalhePedido + "\n" + msg });
      if (erroGraveGitHub(msg)) {
        return { status: "erro", grave: true, saida: msg, resumo, progresso,
          mensagemLimpa: `⚠️ Não consegui ${resumo}: ${msg} Parei a tarefa aqui — isso precisa ser resolvido fora do chat (token/permissão) antes de continuar.` };
      }
      progresso.definir(`Etapa ${etapa} · Algo falhou, tentando corrigir...`);
      return { status: "erro", saida: msg, resumo, progresso };
    }
    const saida = String(dados.saida || "(sem saída)");
    const link = (saida.match(/https:\/\/github\.com\/\S+/) || [])[0]?.replace(/[)\].,]+$/, "") || "";
    registrarAtividade(conversa, {
      ferramenta: "GitHub", etapa,
      resumo: (escrita ? "Concluído: " : "Consultado: ") + resumo,
      status: "pronto", link,
      detalhe: detalhePedido + "\n--- resultado ---\n" + saida.slice(0, 8000),
    });
    progresso.remover(); // confirmação natural vem na resposta final da IA
    return { status: "pronto", saida: saida.slice(0, 30000), link, resumo, progresso };
  } catch {
    registrarAtividade(conversa, { ferramenta: "GitHub", etapa, resumo: "Erro de rede ao " + resumo, status: "erro", detalhe: detalhePedido });
    return { status: "erro", grave: true, retomavel: true, saida: "Erro de rede ao falar com o GitHub.", resumo, progresso,
      mensagemLimpa: "⚠️ Não consegui falar com o GitHub agora. Parei a tarefa — toca em Continuar pra retomar." };
  }
}

// ---------- Entrega de projeto para o Amorim Compilador ----------
function guardarArquivoProjeto(tarefa, pedido) {
  if (!tarefa.arquivosProjeto) tarefa.arquivosProjeto = new Map();
  const caminho = pedido.caminho;
  const conteudo = pedido.conteudo;
  if (tarefa.arquivosProjeto.size >= 150 && !tarefa.arquivosProjeto.has(caminho)) {
    return { status: "erro", grave: true, saida: "Limite de 150 arquivos por projeto atingido.", resumo: "limite de arquivos do projeto" };
  }
  const bytes = new TextEncoder().encode(conteudo).length;
  const total = [...tarefa.arquivosProjeto.values()].reduce((n, x) => n + x.bytes, 0);
  if (total + bytes > 2_000_000) {
    return { status: "erro", grave: true, saida: "O projeto ultrapassou o limite de 2 MB de texto nesta entrega.", resumo: "limite de tamanho do projeto" };
  }
  tarefa.arquivosProjeto.set(caminho, { conteudo, bytes });
  return { status: "pronto", saida: `${caminho} salvo (${bytes} bytes). Total: ${tarefa.arquivosProjeto.size} arquivo(s).`, resumo: `salvar ${caminho}` };
}
async function entregarProjetoGerado(tarefa, bolhaEl) {
  const arquivos = tarefa.arquivosProjeto;
  if (!arquivos?.size) return;
  try {
    await carregarScript("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js");
    const zip = new window.JSZip();
    for (const [caminho, item] of arquivos) zip.file(caminho, item.conteudo);
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
    const url = URL.createObjectURL(blob);
    const nome = `amorim-projeto-${new Date().toISOString().slice(0,10)}.zip`;
    const area = document.createElement("div");
    area.className = "projeto-gerado-download";
    area.style.cssText = "margin:12px 0;padding:14px;border:1px solid var(--borda,#8885);border-radius:12px";
    const titulo = document.createElement("strong");
    titulo.textContent = `📦 Projeto pronto para o Amorim Compilador — ${arquivos.size} arquivo(s)`;
    const link = document.createElement("a");
    link.href = url; link.download = nome; link.textContent = "Baixar projeto ZIP";
    link.style.cssText = "display:inline-block;margin-top:10px;padding:10px 14px;border-radius:9px;background:var(--destaque,#2563eb);color:white;text-decoration:none;font-weight:600";
    const dica = document.createElement("p");
    dica.textContent = "No Amorim Compilador, toque em Importar ZIP e selecione este arquivo para abrir a prévia ou compilar o APK.";
    area.append(titulo, document.createElement("br"), link, dica);
    (bolhaEl?.closest(".msg") || bolhaEl || document.body).append(area);
  } catch (e) {
    const aviso = document.createElement("p");
    aviso.textContent = `Os ${arquivos.size} arquivos foram gerados, mas não consegui montar o ZIP: ${e.message}.`;
    (bolhaEl?.closest(".msg") || bolhaEl || document.body).append(aviso);
  }
}

// ---------- Modo autônomo: loop modelo → ferramenta → modelo ----------
// A tarefa só para em: resposta final sem bloco, limite de rodadas,
// anti-loop/sem progresso, negado/bloqueado/erro grave ou Parar do Lucas.
function novaTarefa() {
  return {
    arquivosProjeto: new Map(),
    ativa: false, cancelado: false, conversaId: null,
    rodada: 0, etapa: 0, limite: limiteRodadasConfig(),
    executados: new Map(), // chave do bloco -> etapa (anti-loop)
    ultimoResultadoChave: "", repeticoesResultado: 0,
    empurroes: 0, acoes: [], links: [],
    cancelarAprovacao: null, progressoPendente: null,
  };
}
function chaveCanonico(v) {
  if (Array.isArray(v)) return v.map(chaveCanonico);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, chaveCanonico(v[k])]));
  }
  return v;
}
// TODOS os blocos reservados da resposta (antes só o 1º rodava e o resto
// era descartado em silêncio). Bloco de modo desligado não é ferramenta.
function extrairBlocosFerramenta(resposta) {
  const blocos = [];
  const re = /```(github|pc|navegador|projeto)[ \t]*\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(resposta)) !== null) {
    const lang = m[1], conteudo = m[2].trim();
    const habilitado = lang === "github" ? modoGitHub
      : lang === "projeto" ? true
      : lang === "navegador" ? modoPC === "windows" : Boolean(modoPC);
    if (!habilitado) continue;
    let pedido = null, valido = true, erro = "";
    if (lang === "pc") {
      if (!conteudo || conteudo.includes("\n")) { valido = false; erro = "bloco pc precisa de um único comando numa linha só"; }
      else pedido = { comando: conteudo };
    } else if (lang === "navegador") {
      try { pedido = JSON.parse(conteudo); } catch { pedido = { url: conteudo }; }
      if (!/^https?:\/\//i.test(String(pedido?.url || ""))) { valido = false; erro = "bloco navegador precisa de JSON com url http(s) válida"; }
    } else {
      try { pedido = JSON.parse(conteudo); }
      catch { valido = false; erro = `bloco ${lang} com JSON inválido`; }
      if (valido && lang === "github" && typeof pedido?.acao !== "string") { valido = false; erro = "bloco github sem o campo acao"; }
      if (valido && lang === "projeto") {
        if (pedido?.acao !== "arquivo" || typeof pedido.caminho !== "string" || typeof pedido.conteudo !== "string") {
          valido = false; erro = 'use acao="arquivo" com caminho e conteudo em texto';
        } else {
          const caminho = pedido.caminho.replace(/\\/g, "/");
          if (!caminho || caminho.startsWith("/") || /^[A-Za-z]:/.test(caminho) || caminho.split("/").some(x => !x || x === "." || x === "..")) {
            valido = false; erro = "caminho inválido ou fora da pasta do projeto";
          } else pedido.caminho = caminho;
        }
      }
    }
    const chave = lang + ":" + hashTexto(valido ? JSON.stringify(chaveCanonico(pedido)) : conteudo);
    blocos.push({ lang, conteudo, pedido, valido, erro, chave });
  }
  return blocos;
}
function resumoBloco(b) {
  if (!b.valido) return `corrigir o formato do bloco ${b.lang}`;
  if (b.lang === "github") return resumoGitHub(b.pedido);
  if (b.lang === "projeto") return `adicionar arquivo ${b.pedido.caminho} ao projeto`;
  if (b.lang === "pc") return `executar um comando no ${modoPC === "kali" ? "Kali" : "PC"}`;
  return "capturar a página no navegador do PC";
}
function resumoEtapas(tarefa) {
  if (!tarefa.acoes.length) return "Nenhuma etapa executada ainda.";
  return tarefa.acoes.map((a) => {
    const icone = a.status === "pronto" ? "✅" : a.status === "negado" || a.status === "cancelado" ? "❌" : "⚠️";
    return `- ${icone} Etapa ${a.etapa}: ${a.resumo}` + (a.link ? ` — [Ver no GitHub](${a.link})` : "");
  }).join("\n");
}
// Botão Continuar: retoma a MESMA tarefa (rodadas renovadas, anti-loop
// limpo só do bloco indicado) sem o Lucas precisar mandar "continua".
function anexarBotaoContinuar(el, tarefa, textoInterno, limparChaves = []) {
  const btn = document.createElement("button");
  btn.className = "btn-continuar-tarefa";
  btn.textContent = "▶ Continuar tarefa";
  btn.onclick = () => {
    if (tarefaAtual?.ativa || atualId !== tarefa.conversaId) return;
    btn.disabled = true;
    btn.remove();
    tarefa.cancelado = false;
    tarefa.rodada = 0;
    tarefa.limite = limiteRodadasConfig();
    tarefa.empurroes = 0;
    tarefa.repeticoesResultado = 0;
    tarefa.ultimoResultadoChave = "";
    for (const k of limparChaves) tarefa.executados.delete(k);
    enviar(textoInterno, { interno: true, retomar: true, tarefa });
  };
  el.append(btn);
  rolar();
}
// Mensagem limpa de parada (limite/anti-loop/grave/cancelado): fica salva
// na conversa, sem payload técnico; detalhe vai pra Atividades.
function mensagemLimpaTarefa(c, texto, { progresso = null, continuar = null } = {}) {
  c.mensagens.push({ role: "assistant", content: texto });
  salvar();
  let el;
  if (progresso) { progresso.virarMensagem(texto); el = progresso.el; }
  else el = bolha("assistant", texto);
  if (continuar) anexarBotaoContinuar(el, continuar.tarefa, continuar.texto, continuar.limparChaves);
  return el;
}
const INSTRUCAO_CONTINUAR =
  "Continue a tarefa até TERMINAR: se ainda falta arquivo ou passo do plano, emita o próximo bloco agora (sem pedir pro Lucas mandar continuar); " +
  "se algo deu erro, corrija a causa e tente de outro jeito, sem repetir bloco idêntico ao que já rodou. " +
  "Só responda sem bloco quando tudo estiver feito e conferido, listando o que foi feito arquivo por arquivo, " +
  "sem afirmar build/teste verde sem evidência de ferramenta e incluindo link de commit/PR em markdown quando houver.";
function textoContinuacao(resultados, tarefa) {
  const partes = resultados.map((r) =>
    `Etapa ${r.etapa} (${r.lang} — ${r.resumo}) — status: ${r.status}\nSaída:\n${r.saida || "(sem saída)"}`);
  return `[Resultado das ferramentas — modo autônomo, rodada ${tarefa.rodada} de ${tarefa.limite}]\n` +
    partes.join("\n---\n") + "\n\n" + INSTRUCAO_CONTINUAR;
}

async function enviar(textoForcado, opcoes = {}) {
  const entrada = $("#entrada");
  const automatico = typeof textoForcado === "string";
  const interno = Boolean(opcoes.interno);
  // Loop rodando: mensagem nova espera o Parar (não clobbera a tarefa).
  if (tarefaAtual?.ativa && !interno) return;
  if (!interno) tarefaAtual = novaTarefa();
  else if (opcoes.tarefa) tarefaAtual = opcoes.tarefa;
  if (!tarefaAtual) tarefaAtual = novaTarefa();
  const tarefa = tarefaAtual;
  const texto = automatico ? textoForcado : entrada.value.trim();
  const anexos = interno ? [] : anexosPendentes;
  if ((!texto && anexos.length === 0) || abortando) { if (!interno) tarefa.ativa = false; return; }
  tarefa.ativa = true;
  tarefa.progressoPendente?.remover();
  tarefa.progressoPendente = null;
  if (!atual()) novaConversa();
  const c = atual();
  if (!tarefa.conversaId) tarefa.conversaId = c.id;
  if (!interno) {
    if (!opcoes.regenerando) entrada.value = "";
    anexosPendentes = [];
    desenharPendentes();
    $("#anexo-erro").hidden = true;
    ajustarAltura();
  }
  $("#vazio")?.remove();

  const temImagem = anexos.some((a) => a.tipo === "imagem" || a.imagens?.length);
  const textoExibido = interno ? texto : texto || (anexos.some((a) => a.tipo === "video")
    ? "O que acontece neste vídeo?"
    : temImagem ? "O que tem nesta imagem?" : "Analise o(s) anexo(s).");
  // Histórico salvo guarda só nome/tipo do anexo (nada de base64 gigante).
  const metaAnexos = anexos.map((a) => ({ nome: a.nome, tipo: a.tipo }));
  const historicoApi = c.mensagens.map((m) => ({
    role: m.role,
    content: m.anexos?.length
      ? m.content + `\n\n[anexos enviados naquela mensagem: ${m.anexos.map((a) => `${a.nome} (${a.tipo})`).join(", ")}]`
      : m.content,
  }));
  c.mensagens.push({ role: "user", content: textoExibido, ...(interno ? { interno: true } : {}), ...(metaAnexos.length ? { anexos: metaAnexos } : {}) });
  if (!c.titulo && !interno) c.titulo = (texto || anexos[0]?.nome || "Conversa").slice(0, 42);
  c.atualizadaEm = Date.now();
  conversas = [c, ...conversas.filter((x) => x !== c)]; // recente no topo da lista
  salvar(); desenharLista();
  const anexosBolha = anexos.flatMap((a) => [
    { nome: a.nome, tipo: a.tipo, dataUrl: a.dataUrl },
    ...(a.imagens || []).map((i) => ({ nome: i.nome, tipo: "imagem", dataUrl: i.dataUrl })),
  ]);
  if (!interno) pertoDoFim = true; // mandou mensagem: desce pra acompanhar
  if (!interno) bolha("user", textoExibido, { anexos: anexosBolha });

  // Mensagem atual pra API: documentos viram texto; fotos viram image_url.
  let textoCompleto = automatico ? texto : textoExibido;
  for (const a of anexos) {
    if (a.texto) {
      textoCompleto += `\n\n--- Anexo: ${a.nome} ---\n${a.texto}`;
    }
  }
  const partesImagem = anexos.flatMap((a) => [
    ...(a.dataUrl ? [{ type: "image_url", image_url: { url: a.dataUrl } }] : []),
    ...(a.imagens || []).map((i) => ({ type: "image_url", image_url: { url: i.dataUrl } })),
  ]);
  const mensagemAtual = {
    role: "user",
    content: partesImagem.length
      ? [{ type: "text", text: textoCompleto }, ...partesImagem]
      : textoCompleto,
  };

  let continuacaoTarefa = null; // próxima rodada do loop autônomo
  const b = bolha("assistant", "", { pensando: true });
  const fluxo = criarFluxoResposta(b); // Pensando... até o 1º texto visível
  $("#btn-enviar").disabled = true;
  $("#btn-enviar").hidden = true;
  $("#btn-parar").hidden = false;
  abortando = new AbortController();

  let resposta = ""; // só texto visível (sem <think>), na ordem que chegou
  const modeloUsado = $("#modelo").value;
  try {
    const r = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modeloUsado,
        messages: [sistemaAtual(), ...historicoApi, mensagemAtual],
      }),
      signal: abortando.signal,
    });

    if (!r.ok) {
      const dados = await r.json().catch(() => ({}));
      throw new Error(dados.message || `Erro ${r.status}`);
    }

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    const filtro = criarFiltroPensamento();
    let buffer = "";
    let erroStream = "";
    // Um pedaço visível: guarda na resposta completa (copiar/GitHub/PC
    // usam o texto inteiro no fim) e mostra já, sem espera artificial.
    const filtroFerramentas = criarFiltroFerramentas((visivel) => fluxo.adicionar(visivel));
    const receber = (bruto) => {
      if (!bruto) return;
      const visivel = filtro.empurrar(bruto);
      if (visivel) { resposta += visivel; filtroFerramentas.empurrar(visivel); }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const linhas = buffer.split("\n");
      buffer = linhas.pop();
      for (const linha of linhas) {
        const dados = linha.replace(/^data:\s*/, "").trim();
        if (!dados || dados === "[DONE]") continue;
        try {
          const parsed = JSON.parse(dados);
          if (parsed.uso) registrarUso(modeloUsado, parsed.uso);
          if (parsed.error?.message) erroStream = parsed.error.message;
          // delta.content pode vir texto ou lista de partes; raciocínio
          // em campo separado (reasoning_content/reasoning) nunca aparece.
          const conteudo = parsed.choices?.[0]?.delta?.content;
          if (typeof conteudo === "string") receber(conteudo);
          else if (Array.isArray(conteudo)) {
            for (const parte of conteudo) {
              if (typeof parte?.text === "string") receber(parte.text);
            }
          }
        } catch { /* linha incompleta ou não-JSON: ignora sem perder o resto */ }
      }
    }
    // Última linha sem \n no fim também conta (desconexão no meio).
    const restoLinha = buffer.replace(/^data:\s*/, "").trim();
    if (restoLinha && restoLinha !== "[DONE]") {
      try {
        const parsed = JSON.parse(restoLinha);
        if (parsed.uso) registrarUso(modeloUsado, parsed.uso);
        const conteudo = parsed.choices?.[0]?.delta?.content;
        if (typeof conteudo === "string") receber(conteudo);
      } catch {}
    }
    const restoFiltro = filtro.terminar();
    if (restoFiltro) { resposta += restoFiltro; filtroFerramentas.empurrar(restoFiltro); }
    filtroFerramentas.terminar();
    resposta = resposta.trim();
    if (!resposta && erroStream) throw new Error("Esse modelo falhou no provedor agora (pode ser cota do dia esgotada ou instabilidade). Tenta de novo daqui a pouco ou troca de modelo no seletor.");
    if (!resposta) throw new Error("A IA não respondeu nada. Tenta de novo.");
    const blocos = extrairBlocosFerramenta(resposta);
    const visivelFinal = textoVisivelMensagem({ role: "assistant", content: resposta }) || "Tarefa concluída.";
    // Anti-parada: prometeu próximo passo sem bloco e sem concluir, no meio
    // de uma tarefa com ferramenta — empurra de volta pro loop (máx. 2x).
    const pareceIncompleto = !blocos.length && tarefa.etapa > 0 && tarefa.empurroes < 2 &&
      /(ainda (preciso|falta|vou)|não terminei|nao terminei|vou continuar|continuando (agora|a tarefa)|próxim[oa] (passo|arquivo) (é|será)|em seguida,? (vou|crio|atualizo|faço|edito))/i.test(visivelFinal) &&
      !/^(✅|pronto|conclu)/i.test(visivelFinal.trim());
    // Resposta intermediária (com bloco ou empurrão) é interna: não vira
    // bolha nem volta no histórico visível; o progresso discreto cobre.
    c.mensagens.push({ role: "assistant", content: resposta,
      ...((blocos.length || pareceIncompleto) ? { interno: true } : {}) });
    salvar();
    let proxima = null; // próxima rodada do loop (texto interno pro modelo)
    if (!blocos.length && !pareceIncompleto) {
      // Resposta final sem bloco: fim da tarefa. Finaliza só esta bolha
      // (Renderizando... se a cauda for grande), sem redesenhar a conversa.
      await fluxo.finalizar(visivelFinal);
      if (tarefa.arquivosProjeto?.size) await entregarProjetoGerado(tarefa, b);
    } else if (pareceIncompleto) {
      tarefa.empurroes++;
      fluxo.descartar();
      b.closest(".msg")?.remove();
      tarefa.progressoPendente = bolhaProgresso(`Etapa ${tarefa.etapa + 1} · Continuando a tarefa...`);
      registrarAtividade(c, { ferramenta: "Modo autônomo", etapa: tarefa.etapa,
        resumo: "Modelo parou prometendo próximo passo sem bloco; loop empurrou de volta", status: "erro",
        detalhe: visivelFinal.slice(0, 2000) });
      proxima = "[Modo autônomo] Você parou no meio da tarefa prometendo o próximo passo, sem emitir bloco e sem concluir. " +
        INSTRUCAO_CONTINUAR;
    } else {
      fluxo.descartar();
      b.closest(".msg")?.remove(); // narração intermediária some; fica a etapa
      const parar = (textoParada, { progresso = null, continuarTexto = null, limparChaves = [], resumoAtividade }) => {
        registrarAtividade(c, { ferramenta: "Modo autônomo", etapa: tarefa.etapa,
          resumo: resumoAtividade, status: "erro", detalhe: textoParada.slice(0, 4000) });
        mensagemLimpaTarefa(c, textoParada, { progresso,
          continuar: continuarTexto ? { tarefa, texto: continuarTexto, limparChaves } : null });
      };
      const pararLimite = (pendente) => parar(
        `⏸️ Parei no limite de ${tarefa.limite} rodadas do modo autônomo (dá pra mudar em Configurações).\n\n` +
        `**Etapas feitas:**\n${resumoEtapas(tarefa)}\n\n**Pendente:** ${pendente}. ` +
        "Toca em Continuar pra eu seguir daqui sem repetir o que já foi feito.",
        { resumoAtividade: `Limite de ${tarefa.limite} rodadas atingido; pendente: ${pendente}`,
          continuarTexto: "[Modo autônomo] O Lucas autorizou continuar depois do limite de rodadas. " +
            `Pendente: ${pendente}. Reemita o próximo bloco e siga. ` + INSTRUCAO_CONTINUAR });
      const pararAntiLoop = (bloco) => parar(
        `⚠️ Parei pra não entrar em loop: a IA tentou repetir a mesma ação (${resumoBloco(bloco)}) ` +
        "que já tinha rodado nesta tarefa, sem progresso novo.\n\n" +
        `**Etapas feitas:**\n${resumoEtapas(tarefa)}\n\n` +
        "Toca em Continuar pra ela tentar de outro jeito.",
        { resumoAtividade: `Anti-loop: bloco repetido (${resumoBloco(bloco)})`,
          limparChaves: [bloco.chave],
          continuarTexto: "[Modo autônomo] Você repetiu um bloco idêntico ao que já tinha rodado e o loop parou. " +
            "Mude a abordagem: confira o estado atual antes de agir e não repita a mesma ação sem motivo novo. " +
            INSTRUCAO_CONTINUAR });
      const invalidos = blocos.filter((x) => !x.valido);
      if (tarefa.cancelado) {
        mensagemLimpaTarefa(c, `Tarefa cancelada depois da etapa ${tarefa.etapa}. O que já foi feito ficou registrado em Atividades.`);
      } else if (invalidos.length) {
        // Erro simples de formato: volta pro modelo corrigir, sem mostrar
        // payload cru no chat. Mesmo bloco inválido repetido = anti-loop.
        const repetido = invalidos.find((x) => tarefa.executados.has(x.chave));
        if (repetido) pararAntiLoop(repetido);
        else if (tarefa.rodada >= tarefa.limite) pararLimite(resumoBloco(invalidos[0]));
        else {
          tarefa.rodada++;
          tarefa.etapa++;
          for (const x of invalidos) tarefa.executados.set(x.chave, tarefa.etapa);
          registrarAtividade(c, { ferramenta: "Modo autônomo", etapa: tarefa.etapa,
            resumo: "Bloco com formato inválido; modelo vai corrigir", status: "erro",
            detalhe: invalidos.map((x) => x.erro + "\n" + x.conteudo.slice(0, 2000)).join("\n---\n") });
          tarefa.progressoPendente = bolhaProgresso(`Etapa ${tarefa.etapa} · Corrigindo o formato da ação...`);
          proxima = "[Modo autônomo] O bloco que você emitiu não executou: " +
            invalidos.map((x) => x.erro).join("; ") + ". Corrija o formato e reemita. " + INSTRUCAO_CONTINUAR;
        }
      } else {
        const repetido = blocos.find((x) => tarefa.executados.has(x.chave));
        if (repetido) pararAntiLoop(repetido);
        else if (tarefa.rodada >= tarefa.limite) pararLimite(resumoBloco(blocos[0]));
        else {
          tarefa.rodada++;
          const resultados = [];
          let parou = false;
          for (const bloco of blocos) {
            if (tarefa.cancelado) break;
            tarefa.etapa++;
            const etapa = tarefa.etapa;
            tarefa.executados.set(bloco.chave, etapa);
            let r;
            if (bloco.lang === "github") r = await executarGitHub(bloco.pedido, c, etapa);
            else if (bloco.lang === "projeto") r = guardarArquivoProjeto(tarefa, bloco.pedido);
            else if (bloco.lang === "pc") r = await executarNoPC(bloco.pedido.comando, c, etapa);
            else r = await executarNavegador(bloco.pedido, c, etapa);
            r = { ...r, etapa, lang: bloco.lang, resumo: r.resumo || resumoBloco(bloco) };
            resultados.push(r);
            tarefa.acoes.push({ etapa, resumo: r.resumo, status: r.status, link: r.link || "" });
            if (r.link && !tarefa.links.includes(r.link)) tarefa.links.push(r.link);
            if (r.status === "cancelado" || tarefa.cancelado) {
              registrarAtividade(c, { ferramenta: "Modo autônomo", etapa,
                resumo: "Tarefa cancelada pelo Lucas", status: "cancelado", detalhe: r.resumo });
              mensagemLimpaTarefa(c,
                `Tarefa cancelada na etapa ${etapa}. O que já foi feito ficou registrado em Atividades` +
                (r.status !== "cancelado" ? " (a etapa em andamento pode ter concluído antes do Parar)." : "."));
              parou = true;
              break;
            }
            if (r.grave) {
              // Negado/bloqueado/grave: para limpo, sem chamar o modelo de
              // novo. Continuar só quando retomar faz sentido (rede/PC fora).
              parar(r.mensagemLimpa || `⚠️ Parei na etapa ${etapa}: ${r.saida || r.resumo}`,
                { progresso: r.progresso, resumoAtividade: `Parada na etapa ${etapa}: ${r.resumo} (${r.status})`,
                  continuarTexto: r.retomavel
                    ? "[Modo autônomo] O Lucas autorizou retomar depois da falha. Confira o estado atual antes de repetir qualquer ação. " + INSTRUCAO_CONTINUAR
                    : null });
              parou = true;
              break;
            }
            // Sem progresso: mesmo resultado idêntico 3x seguidas (blocos
            // diferentes) também é loop — para com aviso.
            const chaveResultado = r.lang + ":" + r.resumo + ":" + r.status + ":" +
              hashTexto(String(r.saida || "").slice(0, 4000));
            if (chaveResultado === tarefa.ultimoResultadoChave) tarefa.repeticoesResultado++;
            else { tarefa.repeticoesResultado = 0; tarefa.ultimoResultadoChave = chaveResultado; }
            if (tarefa.repeticoesResultado >= 2) {
              parar(
                "⚠️ Parei porque a tarefa não estava progredindo: o mesmo resultado voltou 3 vezes seguidas.\n\n" +
                `**Etapas feitas:**\n${resumoEtapas(tarefa)}\n\nToca em Continuar pra ela tentar de outro jeito.`,
                { resumoAtividade: "Sem progresso: mesmo resultado 3x seguidas",
                  continuarTexto: "[Modo autônomo] O loop parou por falta de progresso (mesmo resultado repetido). " +
                    "Mude a abordagem e confira o estado atual antes de agir. " + INSTRUCAO_CONTINUAR });
              parou = true;
              break;
            }
            if (r.status === "erro") {
              // Erro simples: para o lote e volta pro modelo corrigir.
              if (r.progresso) tarefa.progressoPendente = r.progresso;
              break;
            }
          }
          if (!parou && resultados.length) proxima = textoContinuacao(resultados, tarefa);
          else if (!parou && tarefa.cancelado) {
            mensagemLimpaTarefa(c, `Tarefa cancelada depois da etapa ${tarefa.etapa}. O que já foi feito ficou registrado em Atividades.`);
          }
        }
      }
    }
    if (proxima && !tarefa.cancelado) continuacaoTarefa = proxima;
  } catch (e) {
    fluxo.descartar();
    if (e.name === "AbortError" || tarefa.cancelado) {
      const textoCancelado = tarefa.etapa > 0
        ? `Tarefa cancelada depois da etapa ${tarefa.etapa}. O que já foi feito ficou registrado em Atividades.`
        : "Geração cancelada.";
      b.innerHTML = '<span class="cancelado"></span>';
      b.querySelector(".cancelado").textContent = textoCancelado;
      if (tarefa.etapa > 0) {
        c.mensagens.push({ role: "assistant", content: textoCancelado });
        salvar();
        registrarAtividade(c, { ferramenta: "Modo autônomo", etapa: tarefa.etapa,
          resumo: "Tarefa cancelada pelo Lucas", status: "cancelado", detalhe: "" });
      }
    } else {
      b.closest(".msg").classList.add("erro");
      b.textContent = "⚠️ " + e.message;
      if (tarefa.etapa > 0) {
        registrarAtividade(c, { ferramenta: "Modo autônomo", etapa: tarefa.etapa,
          resumo: "Chamada do modelo falhou no meio da tarefa", status: "erro", detalhe: e.message });
        anexarBotaoContinuar(b, tarefa,
          "[Modo autônomo] A chamada do modelo falhou no meio da tarefa. Confira o que já foi feito nas etapas anteriores e continue de onde parou, sem repetir ação concluída. " +
          INSTRUCAO_CONTINUAR);
      }
    }
  } finally {
    abortando = null;
    if (continuacaoTarefa && !tarefa.cancelado) {
      // Próxima rodada automática: Parar continua visível, enviar escondido.
      const t = continuacaoTarefa;
      continuacaoTarefa = null;
      enviar(t, { interno: true });
    } else {
      tarefa.ativa = false;
      $("#btn-enviar").hidden = false;
      $("#btn-parar").hidden = true;
      atualizarBotaoEnviar();
      $("#entrada").focus();
    }
  }
}

function atualizarBotaoEnviar() {
  const temConteudo = $("#entrada").value.trim().length > 0 || anexosPendentes.length > 0;
  $("#btn-enviar").disabled = Boolean(abortando) || !temConteudo;
}
function ajustarAltura() {
  const e = $("#entrada");
  e.style.height = "auto";
  e.style.height = Math.min(e.scrollHeight, 200) + "px";
  atualizarBotaoEnviar();
}
function fecharSidebar() {
  $("#sidebar").classList.remove("aberta");
  $("#overlay").classList.remove("on");
}

const btnPC = $("#btn-pc");
const pintarBtnPC = () => {
  btnPC.classList.toggle("on", Boolean(modoPC));
  $("#btn-pc-texto").textContent = modoPC === "kali" ? "Kali ligado" : modoPC === "windows" ? "PC ligado" : "PC / Ferramentas";
};
btnPC.onclick = () => {
  // Alterna: desligado -> Windows -> Kali -> desligado
  modoPC = modoPC === "" ? "windows" : modoPC === "windows" ? "kali" : "";
  localStorage.setItem("amorim-ia-modo-pc", modoPC);
  pintarBtnPC();
};
pintarBtnPC();
$("#btn-nova").onclick = novaConversa;
$("#btn-nova-topo").onclick = novaConversa;
$("#busca-conversas").addEventListener("input", (e) => {
  buscaConversas = e.target.value;
  desenharLista();
});
// Teclado do Android/WebView: mantém o composer acima do teclado.
if (window.visualViewport) {
  const ajustarViewport = () => {
    document.documentElement.style.setProperty("--app-altura", window.visualViewport.height + "px");
  };
  window.visualViewport.addEventListener("resize", ajustarViewport);
  ajustarViewport();
}
$("#entrada").addEventListener("focus", () => setTimeout(() => rolar(), 320));
$("#btn-enviar").onclick = enviar;
$("#btn-anexar").onclick = () => $("#arquivo").click();
$("#btn-camera").onclick = () => $("#camera").click();
async function aoEscolherArquivos(e) {
  const arquivos = [...e.target.files];
  e.target.value = "";
  if (arquivos.length) {
    $("#btn-anexar").disabled = true;
    $("#btn-camera").disabled = true;
    try { await adicionarArquivos(arquivos); }
    finally { $("#btn-anexar").disabled = false; $("#btn-camera").disabled = false; }
    $("#entrada").focus();
  }
}
$("#arquivo").addEventListener("change", aoEscolherArquivos);
$("#camera").addEventListener("change", aoEscolherArquivos);
$("#btn-parar").onclick = () => {
  if (tarefaAtual?.ativa) {
    tarefaAtual.cancelado = true;
    tarefaAtual.cancelarAprovacao?.();
  }
  abortando?.abort();
};
$("#btn-menu").onclick = () => {
  $("#sidebar").classList.add("aberta");
  $("#overlay").classList.add("on");
};
$("#overlay").onclick = fecharSidebar;
$("#entrada").addEventListener("input", ajustarAltura);
$("#entrada").addEventListener("keydown", (e) => {
  const enterEnvia = localStorage.getItem("amorim-ia-enter-envia") !== "0";
  if (e.key === "Enter" && !e.shiftKey && (enterEnvia || e.ctrlKey || e.metaKey)) {
    e.preventDefault(); enviar();
  }
});
$("#modelo").value = localStorage.getItem("amorim-ia-modelo") || "glm-5.3-flash-uncensored";
// Modelo salvo que saiu do seletor: cai no padrão sem quebrar.
if (!$("#modelo").value) $("#modelo").value = "glm-5.3-flash-uncensored";
$("#modelo").onchange = (e) => localStorage.setItem("amorim-ia-modelo", e.target.value);

// ---------- Consumo de tokens (painel 📊) ----------
// Acumula por modelo (valor do seletor), por dia UTC (vira 21h em
// Fortaleza, igual à renovação da maioria das cotas) + total geral.
// Só números: nenhum conteúdo de conversa é guardado aqui.
const CHAVE_CONSUMO = "amorim-ia-consumo-v1";
// Cota diária conhecida por modelo: número = tokens/dia;
// { pedidos: N } = cota por pedidos; ausente = pago/sem cota conhecida.
const COTAS_DIA = {
  "glm-5.3-flash-uncensored": 1000000,
  "quotum:officina-deepseek-v4-1-flash-1214-uncensored": 20000000,
  "quotum:officina-gemma-4-31b-uncensored": 300000,
  "megaseek:deepseek-v4.1-flash": 100000000,
  "aether:glm-5.3-flash": 5000000,
  "aether:deepseek-v4.1-flash": 5000000,
  "aether:mimo-2.6-flash": 5000000,
  "aether:claude-fable-5.2": { pedidos: 20 },
  // aether:glm-5.4: cota compartilhada menor, valor desconhecido
  "groq:qwen/qwen3.8-27b": 200000,
  "inferaft:deepseek-v4.1-flash": 10000000,
  "inferway:qwen/qwen4-35b-a3b-uncensored": 1500000,
};
function diaUTC() { return new Date().toISOString().slice(0, 10); }
function lerConsumo() {
  try {
    const d = JSON.parse(localStorage.getItem(CHAVE_CONSUMO));
    if (d && typeof d === "object" && d.dias && d.total) return d;
  } catch {}
  return { desde: new Date().toISOString(), dias: {}, total: {} };
}
function registrarUso(modelo, uso) {
  if (!modelo || !uso) return;
  const dados = lerConsumo();
  const hoje = diaUTC();
  dados.dias[hoje] = dados.dias[hoje] || {};
  for (const balde of [dados.dias[hoje], dados.total]) {
    const m = balde[modelo] || (balde[modelo] =
      { entrada: 0, saida: 0, total: 0, pedidos: 0, estimados: 0 });
    m.entrada += Number(uso.entrada) || 0;
    m.saida += Number(uso.saida) || 0;
    m.total += Number(uso.total) || ((Number(uso.entrada) || 0) + (Number(uso.saida) || 0));
    m.pedidos += 1;
    if (uso.estimado) m.estimados += 1;
  }
  // Não deixa o histórico de dias crescer pra sempre (guarda ~60 dias).
  const dias = Object.keys(dados.dias).sort();
  while (dias.length > 60) delete dados.dias[dias.shift()];
  try { localStorage.setItem(CHAVE_CONSUMO, JSON.stringify(dados)); } catch {}
}
function fmtTokens(n) {
  n = Math.round(Number(n) || 0);
  if (n >= 1000000) return (n / 1000000).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "M";
  if (n >= 1000) return (n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mil";
  return n.toLocaleString("pt-BR");
}
function desenharConsumo() {
  const dados = lerConsumo();
  const hoje = dados.dias[diaUTC()] || {};
  const lista = $("#consumo-lista");
  lista.innerHTML = "";
  for (const op of $("#modelo").options) {
    const valor = op.value;
    const d = hoje[valor] || { entrada: 0, saida: 0, total: 0, pedidos: 0, estimados: 0 };
    const t = dados.total[valor] || { total: 0, pedidos: 0, estimados: 0 };
    const cota = COTAS_DIA[valor];
    const til = d.estimados ? "~" : "";
    const item = document.createElement("div");
    item.className = "consumo-item";
    let html = `<div class="consumo-nome">${escapar(op.textContent)}</div>`;
    if (cota && typeof cota === "object") {
      const falta = Math.max(0, cota.pedidos - d.pedidos);
      const pct = Math.min(100, (d.pedidos / cota.pedidos) * 100);
      html += `<div class="consumo-linha">Hoje: <strong>${d.pedidos} de ${cota.pedidos} pedidos</strong> · faltam <strong>${falta}</strong></div>`;
      html += `<div class="consumo-linha">Tokens hoje: ${til}${fmtTokens(d.total)} (entrada ${til}${fmtTokens(d.entrada)} · saída ${til}${fmtTokens(d.saida)}) · total geral ${fmtTokens(t.total)}</div>`;
      html += `<div class="consumo-barra"><div class="${pct >= 100 ? "cheia" : pct >= 80 ? "quase" : ""}" style="width:${pct}%"></div></div>`;
    } else if (typeof cota === "number") {
      const falta = Math.max(0, cota - d.total);
      const pct = Math.min(100, (d.total / cota) * 100);
      html += `<div class="consumo-linha">Hoje: <strong>${til}${fmtTokens(d.total)} de ${fmtTokens(cota)}</strong> · faltam <strong>${til}${fmtTokens(falta)}</strong> (${pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% usado)</div>`;
      html += `<div class="consumo-linha">Entrada ${til}${fmtTokens(d.entrada)} · saída ${til}${fmtTokens(d.saida)} · ${d.pedidos} pedido${d.pedidos === 1 ? "" : "s"} hoje · total geral ${fmtTokens(t.total)}</div>`;
      html += `<div class="consumo-barra"><div class="${pct >= 100 ? "cheia" : pct >= 80 ? "quase" : ""}" style="width:${pct}%"></div></div>`;
    } else {
      html += `<div class="consumo-linha">Hoje: <strong>${til}${fmtTokens(d.total)} tokens</strong> (entrada ${til}${fmtTokens(d.entrada)} · saída ${til}${fmtTokens(d.saida)} · ${d.pedidos} pedido${d.pedidos === 1 ? "" : "s"})</div>`;
      html += `<div class="consumo-linha">Total geral: ${fmtTokens(t.total)} tokens em ${t.pedidos} pedidos · sem cota diária conhecida (pago ou cota não divulgada)</div>`;
    }
    if (d.estimados) {
      html += `<div class="consumo-linha">~ inclui ${d.estimados} resposta${d.estimados === 1 ? "" : "s"} estimada${d.estimados === 1 ? "" : "s"} hoje (provedor não mandou o número exato)</div>`;
    }
    item.innerHTML = html;
    lista.appendChild(item);
  }
  desenharResumoConsumo(dados, hoje);
  const desde = dados.desde ? new Date(dados.desde) : null;
  $("#consumo-status").textContent = desde && !isNaN(desde)
    ? "contando desde " + desde.toLocaleDateString("pt-BR") + " neste aparelho"
    : "";
}
function abrirConsumo() {
  desenharConsumo();
  $("#consumo").hidden = false;
  fecharSidebar();
}
$("#btn-consumo").onclick = abrirConsumo;
$("#btn-consumo-topo").onclick = abrirConsumo;
$("#consumo-fechar").onclick = () => { $("#consumo").hidden = true; };
$("#consumo-zerar").onclick = () => {
  if (!confirm("Zerar a contagem de consumo deste aparelho? Isso não muda nada nos provedores, só apaga os números daqui.")) return;
  localStorage.removeItem(CHAVE_CONSUMO);
  desenharConsumo();
};



// ---------- Site privado: tela de senha antes de usar ----------
function mostrarLogin(mensagem) {
  $("#app").hidden = true;
  $("#login").hidden = false;
  const erro = $("#login-erro");
  if (mensagem) { erro.textContent = "⚠️ " + mensagem; erro.hidden = false; }
  else erro.hidden = true;
  setTimeout(() => $("#login-senha").focus(), 50);
}
function mostrarApp() {
  $("#login").hidden = true;
  $("#app").hidden = false;
  desenharTudo();
  fetch("/api/status")
    .then(async (r) => {
      if (r.status === 401) return mostrarLogin("Sessão expirada. Entra de novo.");
      const s = await r.json();
      if (!s.configured) $("#aviso").hidden = false;
    })
    .catch(() => { $("#aviso").hidden = false; });
}
$("#login-caixa").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#login-entrar");
  btn.disabled = true;
  btn.textContent = "Entrando…";
  try {
    const r = await fetch("/api/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: $("#login-senha").value }),
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(dados.message || "Não consegui entrar. Tenta de novo.");
    $("#login-senha").value = "";
    mostrarApp();
  } catch (err) {
    mostrarLogin(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar";
  }
});
$("#btn-sair").onclick = async () => {
  fecharSidebar();
  await fetch("/api/login", { method: "DELETE" }).catch(() => {});
  mostrarLogin();
};

// Só mostra o chat com sessão válida (cookie de 30 dias).
fetch("/api/login")
  .then((r) => r.json())
  .then((s) => {
    if (s.authenticated) mostrarApp();
    else if (!s.configured) mostrarLogin(
      "Falta criar a senha do site: na Vercel (Settings → Environment Variables) " +
      "adiciona SITE_PASSWORD com uma senha forte (8+ caracteres) e faz um novo deploy.");
    else mostrarLogin();
  })
  .catch(() => mostrarLogin("Não consegui conferir o login. Recarrega a página."));

// ---------- Transferir (caixa rápida celular <-> PC) ----------
// O Notas/arquivos que morava aqui foi removido a pedido do Lucas
// (2026-12-26). A transferência rápida continua: ela usa a mesma
// ponte /api/notas (nota especial no agente do PC) e o Transferir.txt.
function notasStatus(msg) { $("#notas-status").textContent = msg; }
async function apiNotas(opcoes = {}, query = "") {
  const r = await fetch("/api/notas" + query, {
    cache: "no-store",
    headers: { "Content-Type": "application/json" }, ...opcoes,
  });
  const dados = await r.json().catch(() => ({}));
  if (r.status === 401) { mostrarLogin("Sessão expirada. Entra de novo."); throw new Error("sessão"); }
  if (!r.ok) throw new Error(dados.message || dados.error || "Erro ao falar com o PC.");
  return dados;
}
$("#btn-notas").onclick = () => {
  fecharSidebar();
  $("#notas").hidden = false;
  notasStatus("");
  iniciarRapida();
};
$("#notas-fechar").onclick = () => {
  pararRapida();
  $("#notas").hidden = true;
};

// ---------- Painel GitHub: status, modo e repositórios acessíveis ----------
const btnGitHub = $("#btn-github");
function pintarBtnGitHub() {
  btnGitHub.classList.toggle("on", modoGitHub);
  $("#btn-github-texto").textContent = modoGitHub ? "GitHub ligado" : "GitHub";
  $("#github-modo").setAttribute("aria-checked", String(modoGitHub));
  $("#github-modo-info").textContent = modoGitHub
    ? "Ligado — a IA lê teus repos; escrita só com teu ✅ no chat."
    : "Desligado";
}
async function abrirGitHub() {
  fecharSidebar();
  $("#github").hidden = false;
  pintarBtnGitHub();
  $("#github-status").textContent = "";
  $("#github-repos-info").textContent = "Carregando…";
  $("#github-repos").innerHTML = "";
  try {
    const r = await fetch("/api/github");
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) {
      $("#github-status").textContent = "não configurado";
      $("#github-repos-info").textContent = dados.message || "GitHub não configurado ainda.";
      return;
    }
    $("#github-status").textContent = "token configurado no servidor";
    const repos = dados.repos || [];
    $("#github-repos-info").textContent = repos.length
      ? `${repos.length} repositório(s) que o token alcança. Liga o Modo GitHub e pede no chat, ex.: "lista meus repos" ou "lê o README do amorim-link".`
      : "O token tá configurado, mas não alcança nenhum repositório. Confere os repositórios selecionados no token.";
    $("#github-repos").innerHTML = repos.map((x) =>
      `<div class="github-repo"><div><div class="nome">${escapar(x.nome)}</div>` +
      `<div class="meta">branch padrão ${escapar(x.branchPadrao || "")}${x.descricao ? " · " + escapar(x.descricao) : ""}</div></div>` +
      `<span class="github-selo${x.privado ? " privado" : ""}">${x.privado ? "privado" : "público"}</span></div>`
    ).join("");
  } catch {
    $("#github-repos-info").textContent = "Não consegui falar com o servidor agora.";
  }
}
btnGitHub.onclick = abrirGitHub;
$("#github-fechar").onclick = () => { $("#github").hidden = true; };
$("#github-modo").onclick = () => {
  modoGitHub = !modoGitHub;
  localStorage.setItem("amorim-ia-modo-github", modoGitHub ? "1" : "0");
  pintarBtnGitHub();
};
pintarBtnGitHub();


// ---------- Painel Atividades: detalhes técnicos fora do chat ----------
function atividadesDaConversa(c) {
  if (!c) return [];
  const novas = Array.isArray(c.atividades) ? c.atividades : [];
  if (novas.length) return novas;
  // Histórico antigo: deriva das bolhas técnicas salvas (sem apagar nada).
  const antigas = [];
  for (const m of c.mensagens) {
    const t = String(m.content || "");
    if (ehMensagemInterna(m) || /^(✅|❌|🚫) \*\*(GitHub|PC|Kali|Navegador)/.test(t) ||
        /```(github|pc|navegador)\n/.test(t)) {
      antigas.push({
        quando: null, ferramenta: "Histórico antigo",
        resumo: textoVisivelMensagem(m) || "Execução interna antiga",
        status: "", detalhe: t.slice(0, 8000),
      });
    }
  }
  return antigas;
}
function desenharAtividades() {
  const caixa = $("#atividades-lista");
  if (!caixa) return;
  const lista = atividadesDaConversa(atual()).slice().reverse();
  if (!lista.length) {
    caixa.innerHTML = '<p class="atividades-vazio">Nenhuma atividade ainda nesta conversa. ' +
      'Quando a IA usar GitHub, PC ou navegador, os detalhes técnicos ficam aqui — o chat continua limpo.</p>';
    return;
  }
  caixa.innerHTML = lista.map((a) => {
    const quando = a.quando ? new Date(a.quando).toLocaleString("pt-BR") : "histórico antigo";
    const icone = a.status === "pronto" ? "✅" : a.status === "negado" || a.status === "cancelado" ? "❌" :
      a.status === "bloqueado" ? "🚫" : a.status === "erro" ? "⚠️" : "•";
    return `<article class="atividade">
      <header><strong>${icone} ${a.etapa ? `Etapa ${a.etapa} · ` : ""}${escapar(a.ferramenta || "Ferramenta")}</strong><time>${escapar(quando)}</time></header>
      <p>${escapar(a.resumo || "")}</p>
      ${a.link ? `<p><a href="${escapar(a.link)}" target="_blank" rel="noopener">Ver no GitHub</a></p>` : ""}
      ${a.detalhe ? `<details><summary>Detalhes técnicos</summary><pre>${escapar(String(a.detalhe))}</pre></details>` : ""}
    </article>`;
  }).join("");
}
$("#btn-atividades").onclick = () => { desenharAtividades(); $("#atividades").hidden = false; fecharSidebar(); };
$("#atividades-fechar").onclick = () => { $("#atividades").hidden = true; };

// ---------- Transferência rápida: caixa única que sincroniza sozinha ----------
// Regra: o texto do servidor manda. Se ele difere do que tá na caixa e
// não há edição local pendente, mostra direto — SEM comparar relógio dos
// aparelhos (o notebook pode estar com a hora errada, ex.: depois do
// Kali, e o celular ignorava o comando vindo do PC). O horário que vale
// é o do servidor (api/notas.js carimba na gravação).
let rapidaTimer = null;
let rapidaPoll = null;
let rapidaSuja = false;      // edição local ainda não confirmada no servidor
let rapidaSalvando = false;
let rapidaTextoServidor = null; // último texto conhecido no servidor
function rapidaStatus(msg) { $("#rapida-status").textContent = msg; }
async function buscarRapida() {
  try {
    const d = await apiNotas({}, "?tipo=rapida");
    const textoServidor = d.texto || "";
    if (rapidaSuja || rapidaSalvando) return; // não atropela o que ele tá colando
    if ($("#rapida-texto").value !== textoServidor) {
      $("#rapida-texto").value = textoServidor;
      rapidaStatus(textoServidor ? "Chegou do outro aparelho ✓ — toca em Copiar" : "");
    }
    rapidaTextoServidor = textoServidor;
  } catch (e) {
    rapidaStatus("⚠️ " + e.message);
  }
}
async function salvarRapida() {
  if (rapidaSalvando) return;
  const texto = $("#rapida-texto").value;
  rapidaSalvando = true;
  try {
    const d = await apiNotas({
      method: "POST",
      body: JSON.stringify({ acao: "rapida", texto }),
    });
    rapidaTextoServidor = d.texto ?? texto;
    if ($("#rapida-texto").value === texto) {
      rapidaSuja = false;
      rapidaStatus(texto ? "Enviado ✓ — já aparece no outro aparelho" : "");
    } else {
      // Colou mais coisa enquanto salvava: manda o resto já.
      clearTimeout(rapidaTimer);
      rapidaTimer = setTimeout(salvarRapida, 300);
    }
  } catch (e) {
    rapidaStatus("⚠️ " + e.message); // continua suja: próximo poll/edição tenta de novo
  } finally {
    rapidaSalvando = false;
  }
}
function iniciarRapida() {
  buscarRapida();
  clearInterval(rapidaPoll);
  rapidaPoll = setInterval(() => { if (!$("#notas").hidden) buscarRapida(); }, 1500);
}
function pararRapida() {
  clearInterval(rapidaPoll);
  rapidaPoll = null;
  if (rapidaTimer) { clearTimeout(rapidaTimer); rapidaTimer = null; }
  if (rapidaSuja) salvarRapida();
}
$("#rapida-texto").addEventListener("input", () => {
  rapidaSuja = true;
  rapidaStatus("Enviando…");
  clearTimeout(rapidaTimer);
  rapidaTimer = setTimeout(salvarRapida, 500);
});
// Colou e trocou de aparelho/app na hora: garante o envio antes de sair.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (rapidaSuja && !rapidaSalvando) {
      clearTimeout(rapidaTimer);
      navigator.sendBeacon?.("/api/notas",
        new Blob([JSON.stringify({ acao: "rapida", texto: $("#rapida-texto").value })],
          { type: "application/json" }));
      rapidaSuja = false;
    }
  } else if (!$("#notas").hidden) {
    buscarRapida(); // voltou pro app: mostra o que chegou sem baixar nada
  }
});
window.addEventListener("focus", () => { if (!$("#notas").hidden) buscarRapida(); });
$("#rapida-copiar").onclick = async () => {
  const texto = $("#rapida-texto").value;
  if (!texto) { rapidaStatus("Caixa vazia — cola algo primeiro."); return; }
  try {
    await navigator.clipboard.writeText(texto);
  } catch {
    $("#rapida-texto").select();
    document.execCommand("copy");
  }
  rapidaStatus("Copiado ✓ — agora cola onde quiser");
};
$("#rapida-limpar").onclick = () => {
  $("#rapida-texto").value = "";
  rapidaSuja = true;
  salvarRapida();
};

// ============================================================
// Reformulação visual (2026-12-26): tema, seletor de modelos em
// cards, configurações, resumo/gráfico de consumo e copiar código.
// Nada aqui muda endpoints, provedores ou o fluxo de conversa:
// o <select id="modelo"> oculto continua sendo a fonte da verdade.
// ============================================================

// ---------- Tema claro/escuro ----------
function aplicarTema(tema) {
  document.documentElement.dataset.tema = tema;
  localStorage.setItem("amorim-ia-tema", tema);
  $("#btn-tema").innerHTML = `<svg><use href="#i-${tema === "claro" ? "lua" : "sol"}"/></svg>`;
  $("#btn-tema").title = tema === "claro" ? "Mudar pro tema escuro" : "Mudar pro tema claro";
  document.querySelectorAll("[data-tema-opcao]").forEach((b) =>
    b.classList.toggle("ativo", b.dataset.temaOpcao === tema));
}
aplicarTema(document.documentElement.dataset.tema === "claro" ? "claro" : "escuro");
$("#btn-tema").onclick = () =>
  aplicarTema(document.documentElement.dataset.tema === "claro" ? "escuro" : "claro");
document.querySelectorAll("[data-tema-opcao]").forEach((b) => {
  b.onclick = () => aplicarTema(b.dataset.temaOpcao);
});

// ---------- Catálogo de modelos (informações reais do backend) ----------
// categorias: codigo, raciocinio, rapido, gratis, livre (sem
// restrições), visao. Cota/preço só onde já era conhecido no site.
const CATEGORIAS = [
  ["todos", "Todos"], ["codigo", "Programação"], ["raciocinio", "Raciocínio avançado"],
  ["rapido", "Rápidos"], ["gratis", "Gratuitos"], ["livre", "Sem restrições"], ["visao", "Visão"],
];
const MODELOS_INFO = {
  "glm-5.3-flash-uncensored": { nome: "GLM 5.3 Flash", provedor: "Malibu", pago: false, visao: false, livre: true,
    cats: ["codigo", "rapido", "gratis", "livre"], cota: "1M tokens/dia grátis",
    desc: "Modelo padrão do site. Bom pra conversa e código no dia a dia, sem filtro de conteúdo." },
  "quotum:officina-deepseek-v4-1-flash-1214-uncensored": { nome: "DeepSeek V4.1 Flash", provedor: "Quotum", pago: false, visao: false, livre: true,
    cats: ["codigo", "raciocinio", "gratis", "livre"], cota: "20M tokens/dia grátis",
    desc: "DeepSeek sem censura com cota diária gigante. A fila grátis pode demorar quando lota." },
  "quotum:officina-gemma-4-31b-uncensored": { nome: "Gemma 4 31B", provedor: "Quotum", pago: false, visao: false, livre: true,
    cats: ["rapido", "gratis", "livre"], cota: "300 mil tokens/dia grátis",
    desc: "O mais rápido dos modelos do Quotum, sem censura. Cota diária menor que a do DeepSeek." },
  "megaseek:deepseek-v4.1-flash": { nome: "DeepSeek V4.1 Flash", provedor: "MegaSeek", pago: false, visao: false, livre: false,
    cats: ["codigo", "raciocinio", "gratis"], cota: "100M tokens/dia grátis · 10 pedidos/min",
    desc: "Maior cota grátis do seletor. Tem filtro de conteúdo (não é sem censura)." },
  "aether:glm-5.3-flash": { nome: "GLM 5.3 Flash", provedor: "AetherComputee", pago: false, visao: false, livre: false,
    cats: ["codigo", "rapido", "gratis"], cota: "5M tokens/dia grátis",
    desc: "GLM rápido com filtro. Boa alternativa quando outro provedor lota." },
  "aether:deepseek-v4.1-flash": { nome: "DeepSeek V4.1 Flash", provedor: "AetherComputee", pago: false, visao: false, livre: false,
    cats: ["codigo", "raciocinio", "gratis"], cota: "5M tokens/dia grátis",
    desc: "DeepSeek com filtro, forte em código e raciocínio." },
  "aether:mimo-2.6-flash": { nome: "MiMo 2.6 Flash", provedor: "AetherComputee", pago: false, visao: false, livre: false,
    cats: ["rapido", "gratis"], cota: "5M tokens/dia grátis",
    desc: "Modelo leve e rápido pra perguntas do dia a dia." },
  "aether:claude-fable-5.2": { nome: "Claude Fable 5.2", provedor: "AetherComputee", pago: false, visao: false, livre: false,
    cats: ["codigo", "raciocinio", "gratis"], cota: "20 pedidos/dia grátis",
    desc: "Claude pela cota grátis do Aether. Poucos pedidos por dia — guarda pros assuntos importantes." },
  "aether:glm-5.4": { nome: "GLM 5.4", provedor: "AetherComputee", pago: false, visao: false, livre: false,
    cats: ["codigo", "raciocinio", "gratis"], cota: "Cota compartilhada (valor não divulgado)",
    desc: "GLM mais novo do Aether, com filtro. Cota diária compartilhada menor." },
  "groq:qwen/qwen3.8-27b": { nome: "Qwen 3.8 27B Visão", provedor: "Groq", pago: false, visao: true, livre: false,
    cats: ["visao", "rapido", "gratis"], cota: "200 mil tokens/dia grátis · até 3 imagens/pedido",
    desc: "Enxerga foto e quadros de vídeo. É o modelo pra mandar imagem sem pagar." },
  "nanogpt:deepseek/deepseek-v4.1-flash-1214-uncensored": { nome: "DeepSeek V4.1 Flash", provedor: "NanoGPT", pago: true, visao: true, livre: true,
    cats: ["codigo", "raciocinio", "livre", "visao"], cota: "Pago por uso: US$ 0,165 entrada / US$ 0,66 saída por 1M tokens",
    desc: "Mesmo DeepSeek sem censura, sem fila grátis e enxergando imagem. Precisa de saldo no NanoGPT." },
  "nodusroute:claude-sonnet-5-5": { nome: "Claude Sonnet", provedor: "NodusRoute", pago: true, visao: true, livre: false,
    cats: ["codigo", "raciocinio", "visao"], cota: "Consome teu saldo pré-pago do NodusRoute",
    desc: "Claude de verdade, forte em código e texto longo. Conversa longa gasta mais saldo." },
  "nodusroute:claude-opus-5-5": { nome: "Claude Opus", provedor: "NodusRoute", pago: true, visao: true, livre: false,
    cats: ["codigo", "raciocinio", "visao"], cota: "Consome teu saldo pré-pago (mais que o Sonnet)",
    desc: "O Claude mais forte do seletor. Usa quando a tarefa é difícil — e o saldo permite." },
  "inferaft:kimi-k3.1-pro": { nome: "Kimi K3.1 Pro", provedor: "Inferaft", pago: true, visao: true, livre: false,
    cats: ["codigo", "raciocinio", "rapido", "visao"], cota: "Pago (saldo/plano Inferaft)",
    desc: "Fila prioritária do Inferaft: responde rápido, sem esperar fila grátis." },
  "inferaft:glm-5.3-flash": { nome: "GLM 5.3 Flash", provedor: "Inferaft", pago: true, visao: true, livre: false,
    cats: ["codigo", "rapido", "visao"], cota: "Pago (saldo/plano Inferaft)",
    desc: "GLM na fila prioritária do Inferaft, rápido e com visão." },
  "inferaft:deepseek-v4.1-flash": { nome: "DeepSeek V4.1 Flash", provedor: "Inferaft", pago: false, visao: true, livre: false,
    cats: ["codigo", "raciocinio", "rapido", "gratis", "visao"], cota: "10M tokens/dia grátis no plano Grátis (renova 21h)",
    desc: "O rápido que o Lucas aprovou: cota grátis diária grande e resposta sem fila." },
  "inferway:qwen/qwen4-35b-a3b-uncensored": { nome: "Qwen4 35B", provedor: "Inferway", pago: false, visao: false, livre: true,
    cats: ["codigo", "gratis", "livre"], cota: "Cota grátis diária (1,5M–2M tokens, números divergem)",
    desc: "Qwen sem censura com cota grátis todo dia no Inferway." },
  "inferway:inferway/qwen3.8-27b-uncensored": { nome: "Qwen3.8 27B", provedor: "Inferway", pago: true, visao: false, livre: true,
    cats: ["livre"], cota: "Pode exigir saldo no Inferway",
    desc: "Qwen sem censura no Inferway. Sem saldo na conta, a API recusa e o site avisa." },
  "inferway:deepseek/deepseek-v4.1-uncensored": { nome: "DeepSeek V4.1", provedor: "Inferway", pago: true, visao: false, livre: true,
    cats: ["codigo", "raciocinio", "livre"], cota: "Pago (saldo Inferway)",
    desc: "DeepSeek sem censura pago no Inferway." },
  "inferway:z-ai/glm-5.3-uncensored": { nome: "GLM-5.3", provedor: "Inferway", pago: true, visao: false, livre: true,
    cats: ["codigo", "livre"], cota: "Pago (saldo Inferway)",
    desc: "GLM sem censura pago no Inferway." },
};
let categoriaAtual = "todos";

function infoModelo(valor) {
  return MODELOS_INFO[valor] || { nome: valor, provedor: "", pago: false, visao: false,
    livre: false, cats: [], cota: "", desc: "" };
}
function pintarModeloAtivo() {
  const valor = $("#modelo").value;
  const info = infoModelo(valor);
  $("#modelo-btn-nome").textContent = info.nome;
  const ritmo = info.cats.includes("raciocinio") ? " · raciocínio avançado"
    : info.cats.includes("rapido") ? " · rápido" : "";
  $("#modelo-btn-sub").textContent = info.provedor + (info.pago ? " · pago" : " · grátis") + ritmo;
  document.querySelectorAll(".chip-modelo[data-modelo]").forEach((chip) =>
    chip.classList.toggle("ativo", chip.dataset.modelo === valor));
  $("#modelo-ativo-nome").textContent = `${info.nome} · ${info.provedor}`;
  const atual = $("#config-modelo-atual");
  if (atual) atual.textContent = `${info.nome} (${info.provedor}) — ${info.cota}`;
}
function desenharModelos() {
  const busca = ($("#modelos-busca-input").value || "").toLowerCase().trim();
  const lista = $("#modelos-lista");
  lista.innerHTML = "";
  let mostrados = 0;
  for (const op of $("#modelo").options) {
    const info = infoModelo(op.value);
    if (categoriaAtual !== "todos" && !info.cats.includes(categoriaAtual)) continue;
    if (busca && !`${info.nome} ${info.provedor} ${op.textContent}`.toLowerCase().includes(busca)) continue;
    mostrados++;
    const ativo = op.value === $("#modelo").value;
    const card = document.createElement("button");
    card.className = "modelo-card" + (ativo ? " ativo" : "");
    const selos = [
      info.pago ? '<span class="selo pago">Pago</span>' : '<span class="selo gratis">Grátis</span>',
      info.visao ? '<span class="selo visao"><svg><use href="#i-olho"/></svg>Vê imagem</span>' : "",
      info.livre ? '<span class="selo livre">Sem restrições</span>' : "",
      info.cats.includes("rapido") ? '<span class="selo"><svg><use href="#i-zap"/></svg>Rápido</span>' : "",
    ].join("");
    card.innerHTML =
      `<span class="cabeca"><span class="nome">${escapar(info.nome)}</span>` +
      (ativo ? '<span class="ativo-selo"><svg><use href="#i-check"/></svg>Ativo</span>' : "") + "</span>" +
      `<span class="provedor">${escapar(info.provedor)}</span>` +
      `<span class="descricao">${escapar(info.desc)}</span>` +
      `<span class="selos">${selos}</span>` +
      `<span class="rodape-card">${escapar(info.cota)}</span>`;
    card.onclick = () => {
      $("#modelo").value = op.value;
      localStorage.setItem("amorim-ia-modelo", op.value);
      pintarModeloAtivo();
      desenharModelos();
      setTimeout(() => { $("#modelos").hidden = true; $("#entrada").focus(); }, 180);
    };
    lista.append(card);
  }
  if (!mostrados) {
    lista.innerHTML = '<div class="modelos-vazio">Nenhum modelo nessa busca/categoria.<br>Limpa a busca ou escolhe outra categoria.</div>';
  }
}
function abrirModelos() {
  desenharModelos();
  $("#modelos").hidden = false;
  fecharSidebar();
}
(function montarCategorias() {
  const caixa = $("#modelos-categorias");
  for (const [valor, rotulo] of CATEGORIAS) {
    const b = document.createElement("button");
    b.className = "categoria-chip" + (valor === categoriaAtual ? " ativa" : "");
    b.textContent = rotulo;
    b.onclick = () => {
      categoriaAtual = valor;
      caixa.querySelectorAll(".categoria-chip").forEach((x) => x.classList.toggle("ativa", x === b));
      desenharModelos();
    };
    caixa.append(b);
  }
})();
$("#modelo-btn").onclick = abrirModelos;
$("#btn-modelos").onclick = abrirModelos;
$("#modelos-fechar").onclick = () => { $("#modelos").hidden = true; };
$("#modelos-busca-input").addEventListener("input", desenharModelos);
$("#modelos").addEventListener("click", (e) => { if (e.target.id === "modelos") $("#modelos").hidden = true; });
pintarModeloAtivo();

// ---------- Configurações ----------
function pintarConfig() {
  aplicarTema(document.documentElement.dataset.tema);
  const enter = localStorage.getItem("amorim-ia-enter-envia") !== "0";
  $("#config-enter").setAttribute("aria-checked", String(enter));
  $("#dica-envio").textContent = enter
    ? "Enter envia · Shift+Enter quebra linha · anexa foto, vídeo, PDF ou arquivo no clipe"
    : "Ctrl+Enter envia · Enter quebra linha · anexa foto, vídeo, PDF ou arquivo no clipe";
  pintarModeloAtivo();
  const campoLimite = $("#config-limite-rodadas");
  if (campoLimite && document.activeElement !== campoLimite) campoLimite.value = limiteRodadasConfig();
  const totalMsgs = conversas.reduce((s, c) => s + c.mensagens.length, 0);
  $("#config-historico-info").textContent =
    `${conversas.length} conversa(s), ${totalMsgs} mensagem(ns), salvas só neste aparelho.`;
  const campoInstrucoes = $("#config-instrucoes");
  if (document.activeElement !== campoInstrucoes) {
    campoInstrucoes.value = localStorage.getItem("amorim-ia-instrucoes") || "";
  }
  $("#config-sobre").textContent =
    `Amorim IA — plataforma pessoal do Lucas com ${$("#modelo").options.length} modelos de ` +
    "Malibu, Quotum, MegaSeek, AetherComputee, Groq, NanoGPT, NodusRoute, Inferaft e Inferway. " +
    "Chat com streaming por blocos (Pensando... / Gerando... / Renderizando..., sem digitação artificial), anexos (foto, vídeo, PDF, Word, ZIP e texto), modo PC/Kali com aprovação no chat " +
    "e transferência rápida celular↔PC. Modelos grátis têm cota diária e fila; pagos consomem o saldo " +
    "do provedor. As chaves ficam só no servidor — nunca aparecem nesta página.";
}
function abrirConfig(ancora) {
  pintarConfig();
  $("#config").hidden = false;
  fecharSidebar();
  if (ancora) {
    setTimeout(() => document.getElementById(ancora)?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 60);
  }
}
$("#btn-config").onclick = () => abrirConfig();
$("#btn-config-topo").onclick = () => abrirConfig();
$("#btn-personalizacao").onclick = () => abrirConfig("config-personalizacao-titulo");
$("#btn-sobre").onclick = () => abrirConfig("config-sobre-titulo");
$("#config-instrucoes-salvar").onclick = () => {
  const texto = $("#config-instrucoes").value.trim().slice(0, 2000);
  if (texto) localStorage.setItem("amorim-ia-instrucoes", texto);
  else localStorage.removeItem("amorim-ia-instrucoes");
  $("#config-instrucoes-status").textContent = texto
    ? "Salvo ✓ Vale a partir da próxima mensagem."
    : "Instruções apagadas.";
};
$("#config-fechar").onclick = () => { $("#config").hidden = true; };
$("#config").addEventListener("click", (e) => { if (e.target.id === "config") $("#config").hidden = true; });
$("#config-enter").onclick = () => {
  const atual = localStorage.getItem("amorim-ia-enter-envia") !== "0";
  localStorage.setItem("amorim-ia-enter-envia", atual ? "0" : "1");
  pintarConfig();
};
$("#config-trocar-modelo").onclick = () => { $("#config").hidden = true; abrirModelos(); };
$("#config-limpar-historico").onclick = () => {
  if (!conversas.length) { alert("Não tem histórico pra apagar neste aparelho."); return; }
  if (!confirm(`Apagar TODAS as ${conversas.length} conversa(s) deste aparelho? Não tem volta.`)) return;
  conversas = [];
  atualId = null;
  salvar(); desenharTudo(); pintarConfig();
};
$("#config-sair").onclick = () => { $("#config").hidden = true; $("#btn-sair").click(); };
$("#config-limite-rodadas").onchange = (e) => {
  const n = Math.min(50, Math.max(1, parseInt(e.target.value, 10) || 12));
  e.target.value = n;
  localStorage.setItem("amorim-ia-limite-rodadas", String(n));
};
$("#config-revogar-aprovacoes").onclick = () => { aprovacoes.clear(); atualizarStatusAprovacoes(); };
atualizarStatusAprovacoes();
pintarConfig();
atualizarBotaoEnviar();
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { $("#modelos").hidden = true; $("#config").hidden = true; fecharSidebar(); }
});

// ---------- Copiar código (delegação) ----------
$("#mensagens").addEventListener("click", async (e) => {
  const expandir = e.target.closest(".expandir-codigo");
  if (expandir) {
    const caixa = expandir.closest(".codigo-caixa");
    const recolhido = caixa.classList.toggle("recolhido");
    expandir.innerHTML = recolhido
      ? '<svg><use href="#i-expandir"/></svg><span>Expandir</span>'
      : '<svg><use href="#i-recolher"/></svg><span>Recolher</span>';
    return;
  }
  const btn = e.target.closest(".copiar-codigo");
  if (!btn) return;
  const codigo = btn.closest(".codigo-caixa")?.querySelector("code")?.textContent || "";
  try { await navigator.clipboard.writeText(codigo); } catch {}
  btn.innerHTML = '<svg><use href="#i-check"/></svg>Copiado';
  setTimeout(() => (btn.innerHTML = '<svg><use href="#i-copiar"/></svg>Copiar'), 1500);
});

// ---------- Consumo: resumo + gráfico de 7 dias ----------
function desenharResumoConsumo(dados, hoje) {
  const somaHoje = Object.values(hoje).reduce(
    (s, m) => ({ tokens: s.tokens + (m.total || 0), pedidos: s.pedidos + (m.pedidos || 0) }),
    { tokens: 0, pedidos: 0 });
  let maisUsado = null;
  for (const [valor, m] of Object.entries(dados.total)) {
    if (!maisUsado || (m.total || 0) > maisUsado.total) maisUsado = { valor, total: m.total || 0, pedidos: m.pedidos || 0 };
  }
  const infoMais = maisUsado ? infoModelo(maisUsado.valor) : null;
  $("#consumo-resumo").innerHTML =
    `<div class="resumo-card"><div class="rotulo">Tokens hoje</div>` +
    `<div class="valor"><span>${fmtTokens(somaHoje.tokens)}</span></div>` +
    `<div class="detalhe">neste aparelho, desde as 21h de ontem</div></div>` +
    `<div class="resumo-card"><div class="rotulo">Pedidos hoje</div>` +
    `<div class="valor"><span>${somaHoje.pedidos}</span></div>` +
    `<div class="detalhe">mensagens respondidas hoje</div></div>` +
    `<div class="resumo-card"><div class="rotulo">Modelo mais usado</div>` +
    `<div class="valor" style="font-size:19px;padding-top:4px"><span>${infoMais ? escapar(infoMais.nome) : "—"}</span></div>` +
    `<div class="detalhe">${infoMais ? `${escapar(infoMais.provedor)} · ${fmtTokens(maisUsado.total)} tokens no total` : "ainda sem uso registrado"}</div></div>`;
  // Gráfico: últimos 7 dias (dia UTC = vira 21h em Fortaleza).
  const grafico = $("#consumo-grafico");
  grafico.innerHTML = "";
  const dias = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const chave = d.toISOString().slice(0, 10);
    const total = Object.values(dados.dias[chave] || {}).reduce((s, m) => s + (m.total || 0), 0);
    dias.push({ chave, total, rotulo: i === 0 ? "hoje" : d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "") });
  }
  const maximo = Math.max(1, ...dias.map((d) => d.total));
  for (const d of dias) {
    const col = document.createElement("div");
    col.className = "grafico-dia" + (d.rotulo === "hoje" ? " hoje" : "");
    col.title = `${d.chave}: ${fmtTokens(d.total)} tokens`;
    col.innerHTML =
      `<span class="grafico-valor">${d.total ? fmtTokens(d.total) : ""}</span>` +
      `<div class="grafico-barra" style="height:${Math.max(3, (d.total / maximo) * 78)}px"></div>` +
      `<span class="grafico-rotulo">${d.rotulo}</span>`;
    grafico.append(col);
  }
}
