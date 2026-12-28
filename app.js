"use strict";
const $ = (s) => document.querySelector(s);
const CHAVE_LS = "amorim-ia-conversas-v1";
// "" = desligado, "windows" ou "kali" (valor antigo "1" vira windows)
let modoPC = { "1": "windows", windows: "windows", kali: "kali" }[localStorage.getItem("amorim-ia-modo-pc")] || "";
let modoGitHub = localStorage.getItem("amorim-ia-modo-github") === "1";
// Modo autônomo: uma tarefa = loop modelo → bloco(s) de ferramenta →
// resultado interno → modelo de novo, até a resposta final sem bloco.
// tarefaAtual guarda o estado do loop (rodadas, etapas, anti-loop,
// cancelamento); ativa=false quando o chat está parado.
let tarefaAtual = null;
function limiteRodadasConfig() {
  const n = parseInt(localStorage.getItem("amorim-ia-limite-rodadas"), 10);
  return Number.isFinite(n) ? Math.min(50, Math.max(1, n)) : 12;
}

function sistemaAtual() {
  let content =
    "Você é a Amorim IA, assistente pessoal do Lucas. Responda em português brasileiro, " +
    "de forma direta e útil, sem enrolação. Use markdown quando ajudar (listas, código).";
  if (modoPC) {
    const maquina = modoPC === "kali"
      ? "no Kali Linux do Lucas (HD externo, terminal bash, home /home/kali, ferramentas do Kali instaladas)"
      : "no notebook Windows do Lucas";
    const shell = modoPC === "kali" ? "bash do Kali" : "cmd do Windows";
    content +=
      ` MODO PC LIGADO (${modoPC === "kali" ? "Kali" : "Windows"}): você pode pedir pra rodar UM comando por vez ${maquina}. ` +
      "Quando precisar de algo da máquina (ver arquivos, rodar programa/ferramenta, conferir o sistema), explique em uma frase " +
      `e termine a resposta com um bloco exatamente assim:\n\`\`\`pc\n<um único comando do ${shell}>\n\`\`\`\n` +
      "O comando só roda se o Lucas aprovar aqui no chat (botão Aprovar), e comandos destrutivos (apagar, formatar, desligar) " +
      "são bloqueados automaticamente — nem tente. Depois da execução você recebe a saída e continua a tarefa. " +
      "Se não precisar da máquina, responda normal, sem bloco pc.";
    if (modoPC === "windows") {
      content +=
        " NAVEGADOR DO PC (captura tipo F12): o PC tem um navegador próprio do agente, com perfil onde o Lucas já logou nos sites dele. " +
        "Quando precisar ver uma página ou as chamadas de rede dela (o que apareceria no F12: método, URL, status, corpo da API), " +
        "NUNCA peça pro Lucas pegar isso no F12 — capture você mesmo terminando a resposta com um bloco exatamente assim:\n" +
        "```navegador\n{\"url\": \"https://exemplo.com/pagina\", \"clicar\": \"texto do botão (opcional)\"}\n```\n" +
        "A captura só roda se o Lucas aprovar aqui no chat (ele vê a URL), abre o navegador escondido no PC, captura e fecha. " +
        "Cookie, Authorization, token e senha são redigidos no PC antes de chegar em você — não peça esses valores. " +
        "Você recebe título, texto visível e as chamadas de documento/API com corpo truncado, e continua a tarefa a partir disso.";
    }
  }
  if (modoGitHub) {
    content +=
      " MODO GITHUB LIGADO: você tem acesso ao GitHub do Lucas por uma ponte segura (o token fica no servidor, você nunca vê). " +
      "Pra consultar ou alterar algo lá, explique em uma frase e termine a resposta com um bloco exatamente assim:\n" +
      "```github\n{\"acao\":\"listar_repos\"}\n```\n" +
      "Ações de LEITURA (rodam direto): listar_repos; listar_pasta {repo, caminho?, ref?}; ler_arquivo {repo, caminho, ref?}; " +
      "listar_issues {repo}; listar_prs {repo}; ler_issue {repo, numero}; ler_pr {repo, numero}. " +
      "Ações de ESCRITA (só rodam se o Lucas aprovar no chat vendo o resumo): escrever_arquivo {repo, caminho, conteudo, mensagem, branch?} " +
      "(conteúdo completo do arquivo, com quebras de linha escapadas no JSON); criar_branch {repo, branch, de?}; " +
      "abrir_pr {repo, titulo, corpo, head, base?}; comentar_issue {repo, numero, texto}. " +
      "Repo sempre no formato dono/nome — se não souber o dono, comece por listar_repos. " +
      "Nunca tente merge, apagar repositório/branch ou force-push: a ponte não faz isso. " +
      "Uma ação por bloco; você recebe o resultado e continua a tarefa. Se não precisar do GitHub, responda normal, sem bloco.";
  }
  content +=
    " MODO PROJETO PARA AMORIM COMPILADOR: ao receber pedido para criar ou alterar aplicativo/site/projeto destinado ao Amorim Compilador, trabalhe de ponta a ponta sem pedir confirmação a cada etapa. Não pergunte formato, linguagem ou plataforma quando puder escolher um padrão razoável. Se nada for especificado, crie um projeto web responsivo completo em HTML, CSS e JavaScript, pronto para pré-visualização; só use Android nativo quando isso for pedido explicitamente. " +
    "Resolva lacunas com decisões sensatas e prossiga; só pergunte se faltar informação indispensável que não possa ser definida com segurança. " +
    "Emita UM bloco por arquivo, exatamente neste formato JSON, com o conteúdo integral do arquivo como string JSON escapada:\n```projeto\n{\"acao\":\"arquivo\",\"caminho\":\"index.html\",\"conteudo\":\"conteúdo completo do arquivo\"}\n```\n" +
    "Cada bloco deve conter um arquivo completo, nunca trecho, resumo ou pseudocódigo. Inclua todos os arquivos necessários, caminhos relativos seguros, estrutura coerente, interface funcional, estilos responsivos e README quando útil. Continue emitindo blocos em todas as rodadas até entregar o projeto inteiro. Não encerre com promessa, não pare para pedir autorização entre etapas e não diga que não consegue gerar ZIP. Depois de emitir todos os arquivos, dê resposta final curta; o sistema empacota tudo em ZIP. Não afirme build/teste sem executar build real. Não use blocos github para substituir a entrega dos arquivos.\n";
  if (modoPC || modoGitHub) {
    content +=
      " MODO AUTÔNOMO: quando a tarefa envolve ferramenta (github/pc/navegador), trabalhe até TERMINAR sem parar no meio " +
      "e sem pedir pro Lucas mandar 'continua' — depois de cada bloco você recebe o resultado automaticamente e é chamado de novo. " +
      "Antes da primeira ação, planeje TODOS os arquivos/passos que a tarefa exige (leia o que precisar pra planejar) e execute o plano inteiro, " +
      "um bloco por vez (pode emitir mais de um bloco na mesma resposta só se forem independentes). " +
      "Nunca responda só prometendo o próximo passo ('vou criar...', 'em seguida faço...') sem emitir o bloco correspondente: ou emite o bloco, ou conclui. " +
      "Só dê a resposta final (sem bloco) quando tudo estiver feito e conferido; nela, liste o que foi feito arquivo por arquivo. " +
      "Se uma ação der erro, corrija a causa e tente de novo de outro jeito — não desista no primeiro erro nem repita o bloco idêntico. " +
      "Nunca afirme que build/teste passou ('build verde') sem evidência no resultado de uma ferramenta; sem evidência, diga que não foi testado.";
    content += " APRESENTAÇÃO: blocos pc/navegador/github e resultados de ferramentas são internos e NÃO aparecem pro Lucas. " +
      "Na resposta final, conte em linguagem natural o que foi feito e o resultado, sem repetir JSON, comando, payload ou saída bruta. " +
      "Inclua link relevante (commit/PR/issue) em markdown quando o resultado trouxer um. Código/JSON que o Lucas pediu explicitamente continua normal.";
  }
  const instrucoes = (localStorage.getItem("amorim-ia-instrucoes") || "").trim().slice(0, 2000);
  if (instrucoes) {
    content += "\n\nInstruções personalizadas do Lucas (segue nas respostas): " + instrucoes;
  }
  return { role: "system", content };
}

let conversas = [];
try { conversas = JSON.parse(localStorage.getItem(CHAVE_LS)) || []; } catch { conversas = []; }
let atualId = conversas[0]?.id || null;
let abortando = null;
let anexosPendentes = []; // {id, nome, tipo:'imagem'|'documento', dataUrl?, texto?, info}
const MAX_ANEXOS = 5;
const MAX_TEXTO = 200000; // caracteres por documento
const MAX_DOC_BYTES = 10 * 1024 * 1024;
const MAX_IMG_ORIGINAL = 25 * 1024 * 1024;
const MAX_IMG_DATAURL_TOTAL = 3200000; // limite prático do corpo da requisição
const EXT_TEXTO = new Set(["txt","md","markdown","csv","tsv","json","log","xml","html","htm","css","js","mjs","ts","jsx","tsx","py","java","c","h","cpp","cs","php","rb","go","rs","kt","swift","sh","yml","yaml","toml","ini","env","sql"]);

// Salvar é síncrono e serializa tudo: só acontece ao enviar/terminar uma
// mensagem (nunca por pedaço do stream). Cota cheia não pode quebrar o chat.
const salvar = () => {
  try { localStorage.setItem(CHAVE_LS, JSON.stringify(conversas)); } catch {}
};
const atual = () => conversas.find((c) => c.id === atualId) || null;
const escapar = (t) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Remove raciocínio interno que alguns modelos vazam no texto (<think>…</think>).
function semPensamento(texto) {
  return String(texto)
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")
    .trim();
}

// ---------- Chat limpo: camada interna (ferramentas) x visível (conversa) ----------
// Blocos reservados do protocolo (github/pc/navegador) são chamadas de
// ferramenta: executam de verdade, mas nunca renderizam na conversa.
// JSON/código legítimo (```json, ```js...) NÃO é tocado.
const LANGS_FERRAMENTA = new Set(["github", "pc", "navegador", "projeto"]);
function blocoFerramentaValido(lang, conteudo) {
  const t = String(conteudo || "").trim();
  if (!t) return false;
  if (lang === "pc") return !t.includes("\n");
  if (lang === "navegador") {
    try { return /^https?:\/\//i.test(String(JSON.parse(t).url || "")); }
    catch { return /^https?:\/\/\S+$/i.test(t); }
  }
  if (lang === "github" || lang === "projeto") {
    try {
      const p = JSON.parse(t);
      if (lang === "github") return typeof p?.acao === "string" && p.acao.length > 0;
      return p?.acao === "arquivo" && typeof p.caminho === "string" && typeof p.conteudo === "string";
    } catch { return false; }
  }
  return false;
}
// Remove só os blocos reservados válidos; o resto do texto fica intacto.
function semBlocosFerramenta(texto) {
  return String(texto).replace(/```(github|pc|navegador|projeto)[ \t]*\n([\s\S]*?)```/g,
    (m, lang, conteudo) => blocoFerramentaValido(lang, conteudo) ? "" : m);
}
const RE_RESULTADO_INTERNO = /^\[(Resultado (do comando|da captura|do GitHub|das ferramentas)|Modo autônomo|continuação)/;
function ehMensagemInterna(m) {
  if (!m) return true;
  if (m.interno) return true;
  const t = String(m.content || "").trim();
  if (m.role === "user" && (RE_RESULTADO_INTERNO.test(t) || t.startsWith("↩️ Resultado do PC"))) return true;
  return false;
}
// Exibição limpa de uma mensagem (inclusive histórico antigo técnico):
// dado salvo não é apagado, só a apresentação muda.
function textoVisivelMensagem(m) {
  let t = semBlocosFerramenta(String(m?.content || "")).trim();
  if (m?.role !== "assistant") return t;
  const link = (t.match(/https:\/\/github\.com\/\S+/) || [])[0]?.replace(/[)\].,]+$/, "");
  // Bolha antiga de resultado do GitHub: vira confirmação limpa + link.
  let mm = t.match(/^✅ \*\*GitHub:\*\* ([^\n]+)/);
  if (mm) return `✅ ${mm[1].replace(/^fazer commit em/, "Commit feito em")}.` +
    (link ? `\n\n[Ver no GitHub](${link})` : "");
  mm = t.match(/^❌ \*\*GitHub \(negado\):\*\* ([^\n]+)/);
  if (mm) return `❌ Escrita no GitHub negada (${mm[1]}). Nada foi feito.`;
  // Bolhas antigas de PC/Kali/navegador com comando/saída crus.
  mm = t.match(/^[✅❌🚫] \*\*(?:🌐 )?(PC|Kali|Navegador do PC) \(([^)]+)\):\*\*/);
  if (mm) {
    const [, alvo, status] = mm;
    if (status === "pronto") return `✅ Tarefa no ${alvo} concluída.`;
    if (status === "negado") return `❌ Ação no ${alvo} negada. Nada rodou.`;
    if (status === "bloqueado") return `🚫 Ação no ${alvo} bloqueada por segurança.`;
    return `⚠️ A tarefa no ${alvo} falhou (${status}). Detalhes em Atividades.`;
  }
  if (/^(💻|🌐|🐙) (A IA quer|GitHub:|Comando aprovado|Captura aprovada|Aprovado, executando)/.test(t)) return "";
  return t;
}
// Filtro incremental do stream: segura bloco reservado até fechar e
// descarta se for chamada válida; código normal passa na hora (Venice).
function criarFiltroFerramentas(emitir) {
  let estado = "normal"; // normal | codigo | ferramenta
  let pendente = "", langFerramenta = "", cabecalhoFerramenta = "";
  const segurarRessalva = (s) => { // não emite ``` parcial no fim do pedaço
    const m = s.match(/`{1,2}$/);
    return m ? [s.slice(0, -m[0].length), m[0]] : [s, ""];
  };
  function processar() {
    for (;;) {
      if (estado === "ferramenta") {
        const fim = pendente.indexOf("```");
        if (fim < 0) return;
        const conteudo = pendente.slice(0, fim);
        pendente = pendente.slice(fim + 3);
        estado = "normal";
        if (!blocoFerramentaValido(langFerramenta, conteudo)) {
          emitir(cabecalhoFerramenta + conteudo + "```");
        }
        continue;
      }
      const i = pendente.indexOf("```");
      if (i < 0) {
        const [vai, fica] = segurarRessalva(pendente);
        pendente = fica;
        if (vai) emitir(vai);
        return;
      }
      if (estado === "codigo") {
        emitir(pendente.slice(0, i + 3));
        pendente = pendente.slice(i + 3);
        estado = "normal";
        continue;
      }
      const resto = pendente.slice(i + 3);
      const quebra = resto.indexOf("\n");
      if (quebra < 0) { // cabeçalho da cerca ainda chegando: segura
        if (i > 0) { emitir(pendente.slice(0, i)); pendente = pendente.slice(i); }
        return;
      }
      const lang = resto.slice(0, quebra).trim().toLowerCase();
      if (i > 0) emitir(pendente.slice(0, i));
      if (LANGS_FERRAMENTA.has(lang)) {
        estado = "ferramenta";
        langFerramenta = lang;
        cabecalhoFerramenta = "```" + resto.slice(0, quebra + 1);
        pendente = resto.slice(quebra + 1);
      } else {
        estado = "codigo";
        emitir("```" + resto.slice(0, quebra + 1));
        pendente = resto.slice(quebra + 1);
      }
    }
  }
  return {
    empurrar(texto) { if (texto) { pendente += texto; processar(); } },
    terminar() {
      // Fim do stream: cerca reservada incompleta é tentativa interna, some.
      if (estado !== "ferramenta" && pendente) emitir(pendente);
      pendente = ""; estado = "normal";
    },
  };
}
// Registro interno de atividades (painel opcional, fechado por padrão).
function registrarAtividade(conversa, entrada) {
  if (!conversa) return;
  conversa.atividades = Array.isArray(conversa.atividades) ? conversa.atividades : [];
  conversa.atividades.push({ quando: Date.now(), ...entrada });
  if (conversa.atividades.length > 200) conversa.atividades = conversa.atividades.slice(-200);
  salvar();
  if (!$("#atividades")?.hidden) desenharAtividades();
}
// Indicador discreto de progresso (some quando a tarefa conclui).
function bolhaProgresso(texto) {
  const b = bolha("assistant", "", { pensando: true });
  b.innerHTML = '<span class="progresso-ferramenta" role="status">' +
    '<span class="pontos"><i></i><i></i><i></i></span><span class="progresso-texto"></span></span>';
  const rotulo = b.querySelector(".progresso-texto");
  rotulo.textContent = texto;
  return {
    el: b,
    definir(t) { rotulo.textContent = t; rolar(); },
    remover() { b.closest(".msg")?.remove(); },
    virarMensagem(textoLimpo) {
      b.innerHTML = markdown(textoLimpo);
      b.append(acoesAssistente(textoLimpo, false));
      rolar();
    },
  };
}

// Destaque de sintaxe leve e próprio (sem dependência): comentários, textos,
// números e palavras-chave. Roda sobre código JÁ escapado.
function destacar(codigo) {
  const padrao = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|(&quot;[^&\n]*?&quot;|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(\d+(?:\.\d+)?)\b|\b(function|return|const|let|var|if|else|for|while|class|import|from|export|new|await|async|def|print|public|private|void|int|fn|pub|struct|impl|match|switch|case|break|continue|try|catch|throw|throws|extends|implements|package|using|namespace|true|false|null|None|True|False|this|self)\b/g;
  return codigo.replace(padrao, (m, com, str, num, kw) =>
    com ? `<span class="tok-com">${com}</span>` :
    str ? `<span class="tok-str">${str}</span>` :
    num ? `<span class="tok-num">${num}</span>` :
    `<span class="tok-kw">${kw}</span>`);
}

// Fórmula leve: $x^2$ / $$…$$ viram texto matemático estilizado com
// sobrescrito/subscrito (sem biblioteca pesada de renderização).
function formula(f) {
  return f
    .replace(/\^\{([^}]+)\}/g, "<sup>$1</sup>").replace(/\^(\S)/g, "<sup>$1</sup>")
    .replace(/_\{([^}]+)\}/g, "<sub>$1</sub>").replace(/_(\S)/g, "<sub>$1</sub>")
    .replace(/\\times/g, "×").replace(/\\div/g, "÷").replace(/\\pm/g, "±")
    .replace(/\\sqrt\{([^}]+)\}/g, "√($1)").replace(/\\pi/g, "π")
    .replace(/\\leq/g, "≤").replace(/\\geq/g, "≥").replace(/\\neq/g, "≠");
}

// Markdown seguro (escapa tudo antes de formatar): títulos, negrito, itálico,
// riscado, links, citações, tabelas, listas, código com destaque e fórmulas.
function markdown(texto) {
  const blocos = [];
  const guardar = (html) => { blocos.push(html); return `\u0000${blocos.length - 1}\u0000`; };
  let t = escapar(semPensamento(texto));
  t = t.replace(/```(\w*)\n?([\s\S]*?)(```|$)/g, (_, lang, codigo) => {
    const limpo = codigo.replace(/\n$/, "");
    // Código gigante: destaque geraria milhares de <span> e travaria a
    // pintura. Acima do teto vai texto puro escapado (copiar continua igual).
    const corpo = limpo.length <= 30000 ? destacar(limpo) : limpo;
    const nLinhas = limpo ? limpo.split("\n").length : 0;
    const grande = nLinhas > 22 || limpo.length > 2600;
    return guardar(
      `<div class="codigo-caixa${grande ? " recolhido" : ""}"><div class="codigo-topo">` +
      `<span class="lang">${lang || "código"}</span>` +
      (nLinhas > 1 ? `<span class="linhas">${nLinhas} linhas</span>` : "") +
      (grande ? '<button class="expandir-codigo" title="Expandir ou recolher este código"><svg><use href="#i-expandir"/></svg><span>Expandir</span></button>' : "") +
      `<button class="copiar-codigo" title="Copiar este código"><svg><use href="#i-copiar"/></svg>Copiar</button></div>` +
      `<pre><code>${corpo}</code></pre></div>`);
  });
  t = t.replace(/\$\$([\s\S]+?)\$\$/g, (_, f) => guardar(`<div class="formula-bloco">${formula(f.trim())}</div>`));
  t = t.replace(/`([^`\n]+)`/g, (_, c) => guardar(`<code>${c}</code>`));
  t = t.replace(/\$([^$\n]+)\$/g, (_, f) => guardar(`<span class="formula">${formula(f)}</span>`));
  t = t.replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g,
    (_, alt, src) => guardar(`<img class="md-img" src="${src}" alt="${alt}" loading="lazy">`));
  const inline = (x) => {
    const links = [];
    let y = x.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_, texto, href) => {
      links.push(`<a href="${href}" target="_blank" rel="noopener noreferrer">${texto}</a>`);
      return `\u0001${links.length - 1}\u0001`;
    });
    y = y.replace(/https?:\/\/[^\s<]+/g, (url) => {
      let limpa = url.replace(/[.,;:!?]+$/, "");
      if (limpa.endsWith(")") && !limpa.includes("(")) limpa = limpa.slice(0, -1);
      const resto = url.slice(limpa.length);
      return `<a href="${limpa}" target="_blank" rel="noopener noreferrer">${limpa}</a>${resto}`;
    });
    y = y
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*\w])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/(^|[^_\w])_([^_\n]+)_/g, "$1<em>$2</em>")
      .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
    return y.replace(/\u0001(\d+)\u0001/g, (_, i) => links[Number(i)]);
  };
  const linhas = t.split("\n");
  let html = "", tabela = null, citacao = [];
  const pilhaLista = []; // [{tipo, indent}] — lista aninhada por indentação
  const fecharLista = (ateIndent = -1) => {
    while (pilhaLista.length && pilhaLista[pilhaLista.length - 1].indent > ateIndent) {
      html += `</li></${pilhaLista.pop().tipo}>`;
    }
  };
  const fecharCitacao = () => {
    if (citacao.length) { html += `<blockquote>${citacao.map((l) => `<p>${inline(l)}</p>`).join("")}</blockquote>`; citacao = []; }
  };
  const fecharTabela = () => {
    if (!tabela) return;
    const cel = (l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const cab = cel(tabela[0]);
    const alinh = cel(tabela[1] || "").map((c) =>
      /^:-+:$/.test(c) ? "centro" : /^-+:$/.test(c) ? "direita" : "");
    const classe = (i) => (alinh[i] ? ` class="${alinh[i]}"` : "");
    const corpo = tabela.slice(2).map(cel);
    html += `<div class="tabela-caixa"><table><thead><tr>${cab.map((c, i) => `<th${classe(i)}>${inline(c)}</th>`).join("")}</tr></thead>` +
      `<tbody>${corpo.map((l) => `<tr>${l.map((c, i) => `<td${classe(i)}>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    tabela = null;
  };
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    const ehSeparadorTabela = /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(linha) && linha.includes("-");
    if (linha.includes("|") && (tabela || (linhas[i + 1] && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(linhas[i + 1])))) {
      fecharLista(); fecharCitacao();
      (tabela = tabela || []).push(linha);
      continue;
    }
    if (tabela && ehSeparadorTabela) { tabela.push(linha); continue; }
    fecharTabela();
    const titulo = linha.match(/^(#{1,6})\s+(.+)$/);
    const item = linha.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/);
    const cit = linha.match(/^\s*&gt;\s?(.*)$/);
    if (titulo) {
      fecharLista(); fecharCitacao();
      const nivel = Math.min(titulo[1].length + 1, 6);
      html += `<h${nivel}>${inline(titulo[2])}</h${nivel}>`;
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(linha)) {
      fecharLista(); fecharCitacao(); html += "<hr>";
    } else if (cit) {
      fecharLista(); citacao.push(cit[1]);
    } else if (item) {
      fecharCitacao();
      const indent = item[1].replace(/\t/g, "  ").length;
      const tipo = /^\s*\d/.test(linha) ? "ol" : "ul";
      fecharLista(indent);
      const topo = pilhaLista[pilhaLista.length - 1];
      if (!topo || topo.indent < indent) {
        pilhaLista.push({ tipo, indent });
        html += `<${tipo}>`;
      } else if (topo.tipo !== tipo) {
        html += `</li></${pilhaLista.pop().tipo}>`;
        pilhaLista.push({ tipo, indent });
        html += `<${tipo}>`;
      } else {
        html += "</li>";
      }
      const tarefa = item[2].match(/^\[( |x|X)\]\s+(.*)$/);
      if (tarefa) {
        const feita = tarefa[1].toLowerCase() === "x";
        html += `<li class="tarefa"><input type="checkbox" disabled${feita ? " checked" : ""}><span>${inline(tarefa[2])}</span>`;
      } else {
        html += `<li>${inline(item[2])}`;
      }
    } else {
      fecharLista(); fecharCitacao();
      if (linha.trim()) html += `<p>${inline(linha)}</p>`;
    }
  }
  fecharLista(); fecharCitacao(); fecharTabela();
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => blocos[Number(i)]);
}

// ---------- Streaming por blocos (fluxo tipo Venice) ----------
// Pensando... -> Gerando... (blocos naturais conforme chegam da API) ->
// Renderizando... (só quando a formatação final é pesada).
// Nada de digitação artificial: cada pedaço real do provedor entra na tela
// no próximo quadro (requestAnimationFrame agrupa os pedaços que chegarem
// no mesmo frame). Bloco fechado (parágrafo, lista, tabela, código) vira
// markdown UMA vez e nunca mais é tocado; só a cauda aberta é repintada,
// e cauda grande/código aberto é texto puro append-only (sem reprocessar
// o que já está na tela). A conversa antiga não é redesenhada no fim —
// era isso (redesenho completo + layout de todas as mensagens de uma vez)
// que travava a atualização anterior.

// Remove <think>…</think> de forma incremental: a tag pode vir partida
// entre dois pedaços do stream, e think não fechado nunca aparece.
function criarFiltroPensamento() {
  const ABRE = ["<think>", "<thinking>"];
  const FECHA = ["</think>", "</thinking>"];
  let dentro = false;
  let resto = ""; // sufixo que pode ser começo de tag partida
  const segurarNoFim = (texto, tags) => {
    const baixo = texto.toLowerCase();
    let maior = 0;
    for (const tag of tags) {
      for (let n = 1; n < tag.length && n <= texto.length; n++) {
        if (baixo.endsWith(tag.slice(0, n))) maior = Math.max(maior, n);
      }
    }
    return maior;
  };
  return {
    empurrar(delta) {
      let texto = resto + delta;
      resto = "";
      let visivel = "";
      while (texto) {
        const tags = dentro ? FECHA : ABRE;
        const baixo = texto.toLowerCase();
        let idx = -1, achada = "";
        for (const tag of tags) {
          const i = baixo.indexOf(tag);
          if (i >= 0 && (idx < 0 || i < idx)) { idx = i; achada = tag; }
        }
        if (idx < 0) {
          const corte = texto.length - segurarNoFim(texto, tags);
          if (!dentro) visivel += texto.slice(0, corte);
          resto = texto.slice(corte);
          break;
        }
        if (!dentro) visivel += texto.slice(0, idx);
        dentro = !dentro;
        texto = texto.slice(idx + achada.length);
      }
      return visivel;
    },
    // Fim do stream: resto fora de think é texto literal; dentro, descarta.
    terminar() {
      const r = dentro ? "" : resto;
      resto = "";
      return r;
    },
  };
}

// Scanner incremental de blocos: avança só sobre linhas completas novas e
// devolve o corte seguro (prefixo fechado que já pode virar markdown
// definitivo). Estado é descartado a cada commit e a cauda é reescaneada
// uma vez — cauda é só o bloco aberto, então o custo não cresce com a
// resposta inteira nem com o histórico.
function novoScannerBlocos() {
  return { pos: 0, estado: null, tipoLista: null, corte: 0 };
}
const RE_SEPARADOR_TABELA = /^\s*\|?[\s:|-]+\|[\s:|-]*$/;
function escanearBlocos(buffer, sc) {
  for (;;) {
    const quebra = buffer.indexOf("\n", sc.pos);
    if (quebra < 0) break;
    const linha = buffer.slice(sc.pos, quebra);
    const inicio = sc.pos;
    const fim = quebra + 1;
    sc.pos = fim;
    const aparada = linha.trim();

    if (sc.estado === "codigo") {
      if (/^```/.test(aparada)) { sc.estado = null; sc.corte = fim; }
      continue;
    }
    if (sc.estado === "formula") {
      if (aparada.includes("$$")) { sc.estado = null; sc.corte = fim; }
      continue;
    }
    if (!aparada) { // linha em branco fecha qualquer bloco aberto
      sc.estado = null; sc.tipoLista = null; sc.corte = fim;
      continue;
    }
    if (/^```/.test(aparada)) {
      // Cerca que abre e fecha na mesma linha é bloco fechado.
      if (/^```[^`]+```$/.test(aparada)) { sc.estado = null; sc.corte = fim; }
      else sc.estado = "codigo";
      continue;
    }
    if (aparada.startsWith("$$")) {
      if (aparada.length > 4 && aparada.endsWith("$$")) { sc.estado = null; sc.corte = fim; }
      else sc.estado = "formula";
      continue;
    }
    if (/^#{1,6}\s/.test(linha) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(linha)) {
      sc.estado = null; sc.corte = fim; // título/régua: uma linha só
      continue;
    }
    const item = linha.match(/^\s*(?:[-*+]|\d+[.)])\s+/);
    if (item) {
      const tipo = /^\s*\d/.test(linha) ? "ol" : "ul";
      if (sc.estado === "lista" && tipo !== sc.tipoLista) sc.corte = inicio;
      sc.estado = "lista"; sc.tipoLista = tipo;
      continue;
    }
    if (/^\s*>/.test(linha)) { sc.estado = "citacao"; continue; }
    // Tabela: linha com | seguida do separador, ou continuação da tabela.
    // A próxima linha só conta se já chegou inteira (termina em \n).
    const proxQuebra = buffer.indexOf("\n", fim);
    const prox = proxQuebra >= 0 ? buffer.slice(fim, proxQuebra) : null;
    const proxEhSeparador = prox !== null && RE_SEPARADOR_TABELA.test(prox) && prox.includes("-");
    if (linha.includes("|") && (sc.estado === "tabela" || proxEhSeparador)) {
      sc.estado = "tabela";
      continue;
    }
    // Linha comum: fecha lista/tabela/citação anterior e abre parágrafo.
    if (sc.estado && sc.estado !== "paragrafo") sc.corte = inicio;
    sc.estado = "paragrafo";
    // Parágrafo enorme sem linha em branco: fecha por linhas completas
    // (neste markdown cada linha já é um <p>) pra cauda não crescer sem
    // fim. Linha com | fica de fora (pode ser cabeçalho de tabela).
    if (fim - sc.corte > 8000 && !linha.includes("|")) sc.corte = fim;
  }
  return sc.corte;
}

let buscaConversas = "";
function dataConversa(c) {
  if (c.atualizadaEm) return c.atualizadaEm;
  if (c.criadaEm) return c.criadaEm;
  const doId = parseInt(c.id, 36); // id antigo era Date.now() em base 36
  return doId > 1577836800000 && doId < Date.now() + 86400000 ? doId : 0;
}
function grupoData(ts) {
  if (!ts) return "Antigas";
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dia = 86400000;
  if (ts >= hoje.getTime()) return "Hoje";
  if (ts >= hoje.getTime() - dia) return "Ontem";
  if (ts >= hoje.getTime() - 7 * dia) return "Últimos 7 dias";
  if (ts >= hoje.getTime() - 30 * dia) return "Últimos 30 dias";
  return "Antigas";
}
function desenharLista() {
  const nav = $("#lista-conversas");
  nav.innerHTML = "";
  if (!conversas.length) {
    nav.innerHTML = '<div class="lista-vazia">Nenhuma conversa ainda. Toca em <strong>Nova conversa</strong> e manda a primeira mensagem.</div>';
    return;
  }
  const termo = buscaConversas.trim().toLowerCase();
  const visiveis = conversas
    .filter((c) => !termo ||
      (c.titulo || "").toLowerCase().includes(termo) ||
      c.mensagens.some((m) => !ehMensagemInterna(m) && textoVisivelMensagem(m).toLowerCase().includes(termo)))
    .slice()
    .sort((a, b) => dataConversa(b) - dataConversa(a));
  if (!visiveis.length) {
    nav.innerHTML = '<div class="lista-vazia">Nenhuma conversa com esse termo.<br>Limpa a pesquisa pra ver todas.</div>';
    return;
  }
  let grupoAtual = "";
  for (const c of visiveis) {
    const grupo = grupoData(dataConversa(c));
    if (grupo !== grupoAtual) {
      grupoAtual = grupo;
      const rotulo = document.createElement("div");
      rotulo.className = "conv-grupo-rotulo";
      rotulo.textContent = grupo;
      nav.append(rotulo);
    }
    const div = document.createElement("div");
    div.className = "conv" + (c.id === atualId ? " ativa" : "");
    const titulo = document.createElement("span");
    titulo.className = "titulo";
    titulo.textContent = c.titulo || "Nova conversa";
    titulo.title = titulo.textContent;
    const renomear = document.createElement("button");
    renomear.className = "acao renomear";
    renomear.innerHTML = '<svg><use href="#i-lapis"/></svg>';
    renomear.title = "Renomear conversa";
    renomear.onclick = (e) => {
      e.stopPropagation();
      const novo = prompt("Nome da conversa:", c.titulo || "");
      if (novo === null) return;
      c.titulo = novo.trim().slice(0, 80);
      salvar(); desenharLista();
    };
    const apagar = document.createElement("button");
    apagar.className = "acao apagar";
    apagar.innerHTML = '<svg><use href="#i-lixo"/></svg>';
    apagar.title = "Apagar conversa";
    apagar.onclick = (e) => {
      e.stopPropagation();
      if (!confirm(`Apagar a conversa "${c.titulo || "Nova conversa"}"? Não tem volta.`)) return;
      conversas = conversas.filter((x) => x.id !== c.id);
      if (atualId === c.id) atualId = conversas[0]?.id || null;
      salvar(); desenharTudo();
    };
    div.append(titulo, renomear, apagar);
    div.onclick = () => { atualId = c.id; desenharTudo(); fecharSidebar(); };
    nav.append(div);
  }
}

// Rolagem preservada sem forçar layout: a posição é acompanhada no evento
// de rolagem (passivo), não lendo scrollHeight a cada pedaço — ler
// scrollHeight depois de mexer no DOM força reflow da conversa inteira.
// Só desce sozinho se ele já estava perto do fim; se subiu pra ler o
// histórico, a resposta nova não puxa a tela.
let pertoDoFim = true;
const areaMensagens = $("#mensagens");
areaMensagens.addEventListener("scroll", () => {
  pertoDoFim =
    areaMensagens.scrollHeight - areaMensagens.scrollTop - areaMensagens.clientHeight < 220;
}, { passive: true });
const rolar = (forcar = false) => {
  if (forcar) pertoDoFim = true;
  if (pertoDoFim) areaMensagens.scrollTop = areaMensagens.scrollHeight;
};

// Avaliação da resposta: salva neste aparelho (localStorage), por conteúdo.
const CHAVE_AVALIACOES = "amorim-ia-avaliacoes-v1";
function hashTexto(t) {
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
  return h.toString(36) + "-" + t.length;
}
function lerAvaliacoes() {
  try { return JSON.parse(localStorage.getItem(CHAVE_AVALIACOES)) || {}; } catch { return {}; }
}

function acoesAssistente(texto, regenerar) {
  const acoes = document.createElement("div");
  acoes.className = "msg-acoes";
  const copiar = document.createElement("button");
  copiar.innerHTML = '<svg><use href="#i-copiar"/></svg>Copiar';
  copiar.title = "Copiar esta resposta";
  copiar.onclick = async () => {
    try { await navigator.clipboard.writeText(texto); } catch {}
    copiar.innerHTML = '<svg><use href="#i-check"/></svg>Copiado';
    setTimeout(() => (copiar.innerHTML = '<svg><use href="#i-copiar"/></svg>Copiar'), 1500);
  };
  acoes.append(copiar);
  const compartilhar = document.createElement("button");
  compartilhar.innerHTML = '<svg><use href="#i-compartilhar"/></svg>Compartilhar';
  compartilhar.title = "Compartilhar esta resposta";
  compartilhar.onclick = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: "Amorim IA", text: texto }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(texto); } catch {}
    compartilhar.innerHTML = '<svg><use href="#i-check"/></svg>Copiado pra compartilhar';
    setTimeout(() => (compartilhar.innerHTML = '<svg><use href="#i-compartilhar"/></svg>Compartilhar'), 1800);
  };
  acoes.append(compartilhar);
  const chaveAval = hashTexto(texto);
  const botoesAval = {};
  for (const [voto, icone, rotulo] of [["gostei", "i-gostei", "Gostei"], ["nao-gostei", "i-nao-gostei", "Não gostei"]]) {
    const b = document.createElement("button");
    b.className = "btn-avaliar";
    b.innerHTML = `<svg><use href="#${icone}"/></svg>`;
    b.title = rotulo + " desta resposta (fica salvo neste aparelho)";
    b.setAttribute("aria-label", rotulo);
    b.setAttribute("aria-pressed", String(lerAvaliacoes()[chaveAval]?.voto === voto));
    if (lerAvaliacoes()[chaveAval]?.voto === voto) b.classList.add("ativo");
    b.onclick = () => {
      const todas = lerAvaliacoes();
      if (todas[chaveAval]?.voto === voto) delete todas[chaveAval];
      else todas[chaveAval] = { voto, quando: Date.now(), trecho: texto.slice(0, 80) };
      try { localStorage.setItem(CHAVE_AVALIACOES, JSON.stringify(todas)); } catch {}
      for (const [v, btn] of Object.entries(botoesAval)) {
        const ativo = todas[chaveAval]?.voto === v;
        btn.classList.toggle("ativo", ativo);
        btn.setAttribute("aria-pressed", String(ativo));
      }
    };
    botoesAval[voto] = b;
    acoes.append(b);
  }
  if (regenerar) {
    const regen = document.createElement("button");
    regen.className = "btn-regenerar";
    regen.innerHTML = '<svg><use href="#i-regenerar"/></svg>Regenerar';
    regen.title = "Pedir outra resposta pra última pergunta";
    regen.onclick = regenerarUltima;
    acoes.append(regen);
  }
  return acoes;
}

function bolha(role, texto, { erro = false, pensando = false, anexos = null, regenerar = false,
                              destino = null, animar = true, rolarAgora = true } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "msg " + (role === "user" ? "usuario" : "ia") + (erro ? " erro" : "") +
    (animar ? "" : " sem-animacao");
  const b = document.createElement("div");
  b.className = "bolha";
  if (pensando) {
    b.innerHTML = '<span class="pensando" role="status"><span class="pontos"><i></i><i></i><i></i></span>Pensando...</span>';
  }
  else if (role === "user") {
    if (anexos?.length) {
      const caixa = document.createElement("div");
      caixa.className = "anexos-msg";
      for (const a of anexos) {
        if (a.tipo === "imagem" && a.dataUrl) {
          const img = document.createElement("img");
          img.src = a.dataUrl;
          img.alt = a.nome;
          caixa.append(img);
        } else {
          const s = document.createElement("span");
          s.className = "arq";
          s.textContent = a.nome;
          caixa.append(s);
        }
      }
      b.append(caixa);
    }
    if (texto) b.append(document.createTextNode(texto));
  }
  else {
    b.innerHTML = markdown(texto);
    b.append(acoesAssistente(texto, regenerar));
  }
  wrap.append(b);
  (destino || areaMensagens).append(wrap);
  if (rolarAgora) rolar();
  return b;
}

// Renderizador da resposta em andamento, dentro da bolha atual.
// - corpo: blocos fechados, markdown feito uma vez, nunca repintados.
// - cauda: bloco aberto. Pequena e sem cerca de código: markdown leve da
//   cauda a cada quadro (negrito/lista/tabela aparecem formatados).
//   Código aberto ou cauda grande: texto puro append-only — só o pedaço
//   novo entra no DOM, sem reprocessar nem repintar o que já está lá.
// - status: Pensando... / Gerando... / Renderizando...
function criarFluxoResposta(b) {
  const corpo = document.createElement("div");
  corpo.className = "stream-corpo";
  const cauda = document.createElement("div");
  cauda.className = "stream-cauda";
  const status = document.createElement("div");
  status.className = "stream-status";
  status.setAttribute("role", "status");
  status.innerHTML = '<span class="pontos"><i></i><i></i><i></i></span><span class="stream-status-texto">Pensando...</span>';
  const statusTexto = status.querySelector(".stream-status-texto");
  b.replaceChildren(corpo, cauda, status);
  areaMensagens.classList.add("gerando");

  let buffer = "";            // texto visível ainda não commitado
  let scanner = novoScannerBlocos();
  let agendado = false;
  let encerrado = false;
  let modoCauda = "";         // "" | "md" | "texto" | "codigo"
  let caudaTextoEl = null;    // elemento que recebe texto puro append-only
  let caudaExibido = 0;       // caracteres já exibidos no modo texto/código
  const definirStatus = (t) => { if (statusTexto.textContent !== t) statusTexto.textContent = t; };

  function pintarCauda() {
    if (!buffer) {
      if (modoCauda) { cauda.replaceChildren(); modoCauda = ""; caudaTextoEl = null; caudaExibido = 0; }
      return;
    }
    const ehCodigo = /^\s*```/.test(buffer);
    if (ehCodigo || buffer.length > 6000) {
      const modo = ehCodigo ? "codigo" : "texto";
      let exibicao = buffer;
      if (ehCodigo) {
        const quebra = buffer.indexOf("\n");
        exibicao = quebra < 0 ? "" : buffer.slice(quebra + 1);
      }
      if (modoCauda !== modo) {
        modoCauda = modo;
        caudaExibido = 0;
        cauda.replaceChildren();
        if (ehCodigo) {
          const lang = buffer.slice(0, buffer.indexOf("\n") < 0 ? buffer.length : buffer.indexOf("\n"))
            .replace(/^\s*```/, "").trim();
          const caixa = document.createElement("div");
          caixa.className = "codigo-caixa";
          caixa.innerHTML =
            `<div class="codigo-topo"><span>${escapar(lang || "código")}</span>` +
            '<button class="copiar-codigo" title="Copiar este código"><svg><use href="#i-copiar"/></svg>Copiar</button></div>';
          const pre = document.createElement("pre");
          caudaTextoEl = document.createElement("code");
          pre.append(caudaTextoEl);
          caixa.append(pre);
          cauda.append(caixa);
        } else {
          caudaTextoEl = document.createElement("div");
          caudaTextoEl.className = "stream-texto";
          cauda.append(caudaTextoEl);
        }
      }
      // Append-only: só o pedaço novo vira nó de texto.
      if (exibicao.length > caudaExibido) {
        caudaTextoEl.append(document.createTextNode(exibicao.slice(caudaExibido)));
        caudaExibido = exibicao.length;
      }
      return;
    }
    modoCauda = "md";
    caudaTextoEl = null;
    caudaExibido = 0;
    cauda.innerHTML = markdown(buffer);
  }

  function descarregar() {
    agendado = false;
    if (encerrado) return;
    const corte = escanearBlocos(buffer, scanner);
    if (corte > 0) {
      const bloco = buffer.slice(0, corte);
      buffer = buffer.slice(corte);
      scanner = novoScannerBlocos();
      modoCauda = ""; caudaTextoEl = null; caudaExibido = 0;
      cauda.replaceChildren();
      if (bloco.trim()) {
        const div = document.createElement("div");
        div.className = "stream-bloco";
        div.innerHTML = markdown(bloco);
        corpo.append(div);
      }
    }
    pintarCauda();
    rolar();
  }

  return {
    adicionar(texto) {
      if (!texto || encerrado) return;
      buffer += texto;
      if (texto.trim()) definirStatus("Gerando...");
      if (!agendado) {
        agendado = true;
        requestAnimationFrame(descarregar);
      }
    },
    // Formatação final só da cauda que sobrou (o resto já está pronto).
    // Cauda grande: mostra Renderizando... e espera pintar antes do
    // trabalho pesado, pra tela não congelar sem aviso. O limite de
    // tempo é só pra aba escondida (rAF pausado) não travar o fim.
    async finalizar(textoCompleto) {
      encerrado = true;
      areaMensagens.classList.remove("gerando");
      if (buffer.length > 12000) {
        definirStatus("Renderizando...");
        await new Promise((ok) => {
          let feito = false;
          const fim = () => { if (!feito) { feito = true; ok(); } };
          requestAnimationFrame(() => requestAnimationFrame(fim));
          setTimeout(fim, 150);
        });
      }
      if (buffer.trim()) {
        const div = document.createElement("div");
        div.className = "stream-bloco";
        div.innerHTML = markdown(buffer);
        corpo.append(div);
      }
      buffer = "";
      cauda.remove();
      status.remove();
      if (b.isConnected) {
        // Regenerar só na última resposta: tira o botão das anteriores
        // sem redesenhar conversa nenhuma.
        for (const btn of areaMensagens.querySelectorAll(".btn-regenerar")) btn.remove();
        b.append(acoesAssistente(textoCompleto, true));
      }
      rolar();
    },
    descartar() {
      encerrado = true;
      areaMensagens.classList.remove("gerando");
    },
  };
}

const SUGESTOES = [
  ["i-codigo", "Programar", "Escreve uma função em JavaScript que formata um valor em reais."],
  ["i-busca", "Analisar código", "Analisa este código, aponta os problemas e sugere a correção: "],
  ["i-lapis", "Escrever", "Escreve uma mensagem curta e educada pra remarcar um compromisso."],
  ["i-modelos", "Pesquisar", "Pesquisa e resume o que se sabe sobre: "],
  ["i-pc", "Resolver problema técnico", "Meu aparelho está com este problema, como resolvo passo a passo? "],
  ["i-ideia", "Ideias", "Me dá 5 ideias práticas de vídeos curtos de curiosidades pra redes sociais."],
];
const MODELOS_RAPIDOS = [
  "glm-5.3-flash-uncensored",
  "inferaft:deepseek-v4.1-flash",
  "groq:qwen/qwen3.8-27b",
  "nodusroute:claude-sonnet-5-5",
];
function desenharMensagens() {
  const area = $("#mensagens");
  area.innerHTML = "";
  const c = atual();
  if (!c || c.mensagens.length === 0) {
    const vazio = document.createElement("div");
    vazio.id = "vazio";
    const hora = new Date().getHours();
    const saudacao = hora >= 6 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";
    vazio.innerHTML =
      '<div class="logo-marca" aria-hidden="true"><svg><use href="#i-modelos"/></svg></div>' +
      `<h1>${saudacao}, Lucas. <span>Como posso ajudar?</span></h1>` +
      "<p>Pergunta qualquer coisa, anexa foto ou arquivo no clipe. O histórico fica salvo neste aparelho.</p>";
    const caixa = document.createElement("div");
    caixa.className = "sugestoes";
    for (const [icone, titulo, texto] of SUGESTOES) {
      const b = document.createElement("button");
      b.className = "sugestao";
      b.innerHTML = `<strong><svg><use href="#${icone}"/></svg>${titulo}</strong><span>${texto.trim()}</span>`;
      // Preenche o campo sem enviar: ele revisa/completa antes de gastar crédito.
      b.onclick = () => {
        $("#entrada").value = texto;
        ajustarAltura();
        $("#entrada").focus();
        $("#entrada").setSelectionRange(texto.length, texto.length);
      };
      caixa.append(b);
    }
    vazio.append(caixa);
    const rapidos = document.createElement("div");
    rapidos.className = "modelos-rapidos";
    rapidos.innerHTML = '<span class="rotulo">Modelo:</span>';
    for (const valor of MODELOS_RAPIDOS) {
      const op = [...$("#modelo").options].find((o) => o.value === valor);
      if (!op) continue;
      const chip = document.createElement("button");
      chip.className = "chip-modelo" + (valor === $("#modelo").value ? " ativo" : "");
      chip.dataset.modelo = valor;
      chip.textContent = infoModelo(valor).nome + " · " + infoModelo(valor).provedor;
      chip.title = "Usar este modelo";
      chip.onclick = () => {
        $("#modelo").value = valor;
        localStorage.setItem("amorim-ia-modelo", valor);
        pintarModeloAtivo();
      };
      rapidos.append(chip);
    }
    const todos = document.createElement("button");
    todos.className = "chip-modelo";
    todos.textContent = "Todos os modelos…";
    todos.onclick = abrirModelos;
    rapidos.append(todos);
    vazio.append(rapidos);
    area.append(vazio);
    return;
  }
  // Histórico inteiro de uma vez só ao ABRIR a conversa: fragmento único,
  // sem animação repetida em todas as mensagens e sem rolar (layout) a
  // cada bolha. Mensagem fora da tela não custa pintura (content-visibility
  // no CSS). Durante a geração isto NÃO é chamado de novo.
  const fragmento = document.createDocumentFragment();
  c.mensagens.forEach((m, i) => {
    if (ehMensagemInterna(m)) return;
    const visivel = textoVisivelMensagem(m);
    if (!visivel && m.role === "assistant") return;
    bolha(m.role, visivel, {
      anexos: m.anexos,
      regenerar: m.role === "assistant" && i === c.mensagens.length - 1,
      destino: fragmento, animar: false, rolarAgora: false,
    });
  });
  area.append(fragmento);
  rolar(true);
  // content-visibility estima a altura do que está fora da tela; corrige
  // a posição no quadro seguinte, quando a última mensagem já mediu.
  requestAnimationFrame(() => rolar(true));
}

async function regenerarUltima() {
  const c = atual();
  if (!c || abortando) return;
  // Tira a última resposta e reenvia a última pergunta de verdade.
  while (c.mensagens.length && (c.mensagens.at(-1).role === "assistant" || ehMensagemInterna(c.mensagens.at(-1)))) c.mensagens.pop();
  const ultima = c.mensagens.at(-1);
  if (!ultima || ultima.role !== "user") { desenharMensagens(); return; }
  c.mensagens.pop();
  salvar(); desenharMensagens();
  await enviar(ultima.content, { regenerando: true });
}

function desenharTudo() { desenharLista(); desenharMensagens(); }

function novaConversa() {
  const agora = Date.now();
  const c = { id: agora.toString(36), titulo: "", mensagens: [], criadaEm: agora, atualizadaEm: agora };
  conversas.unshift(c);
  atualId = c.id;
  salvar(); desenharTudo(); fecharSidebar();
  $("#entrada").focus();
}

// ---------- Anexos (foto, PDF, documentos e ZIP — tudo lido no navegador) ----------
const scriptsCarregados = {};
function carregarScript(src) {
  if (!scriptsCarregados[src]) {
    scriptsCarregados[src] = new Promise((ok, falha) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = () => falha(new Error("Não consegui carregar a ferramenta de leitura (sem internet?). Tenta de novo."));
      document.head.append(s);
    });
  }
  return scriptsCarregados[src];
}

function erroAnexo(msg) {
  const caixa = $("#anexo-erro");
  caixa.textContent = "⚠️ " + msg;
  caixa.hidden = false;
}
const fmtBytes = (n) =>
  n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB";
const extensao = (nome) => (nome.split(".").pop() || "").toLowerCase();

function totalImagensDataUrl() {
  let total = 0;
  for (const a of anexosPendentes) {
    if (a.dataUrl) total += a.dataUrl.length;
    for (const img of a.imagens || []) total += img.dataUrl.length;
  }
  return total;
}

function desenharPendentes() {
  atualizarBotaoEnviar();
  const caixa = $("#anexos-pendentes");
  caixa.innerHTML = "";
  caixa.hidden = anexosPendentes.length === 0;
  for (const a of anexosPendentes) {
    const chip = document.createElement("div");
    chip.className = "anexo-chip";
    const thumb = a.dataUrl || a.imagens?.[0]?.dataUrl;
    if (thumb) {
      const img = document.createElement("img");
      img.src = thumb;
      img.alt = a.nome;
      chip.append(img);
    } else {
      const icone = document.createElement("span");
      icone.innerHTML = '<svg style="width:26px;height:26px;color:var(--accent2)"><use href="#i-nota"/></svg>';
      chip.append(icone);
    }
    const textos = document.createElement("div");
    const nome = document.createElement("div");
    nome.className = "nome";
    nome.textContent = a.nome;
    nome.title = a.nome;
    const info = document.createElement("div");
    info.className = "info";
    info.textContent = a.info || "";
    textos.append(nome, info);
    const remover = document.createElement("button");
    remover.className = "remover";
    remover.textContent = "✕";
    remover.title = "Remover anexo";
    remover.onclick = () => {
      anexosPendentes = anexosPendentes.filter((x) => x.id !== a.id);
      desenharPendentes();
    };
    chip.append(textos, remover);
    caixa.append(chip);
  }
}

const lerComoDataUrl = (blob) =>
  new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => falha(new Error("Não consegui ler o arquivo."));
    r.readAsDataURL(blob);
  });

// Redimensiona/comprime a imagem no navegador pra caber no envio.
async function processarImagem(blob, nome) {
  const tipo = blob.type || "";
  if (tipo === "image/gif" && blob.size <= 1500000) return lerComoDataUrl(blob);
  let bitmap;
  try {
    // from-image: foto de câmera em pé não vai deitada pro modelo.
    bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    try { bitmap = await createImageBitmap(blob); }
    catch { throw new Error(`Não consegui abrir a imagem "${nome}".`); }
  }
  const maior = Math.max(bitmap.width, bitmap.height);
  if (maior <= 1568 && blob.size <= 800000 && tipo !== "image/gif") {
    bitmap.close?.();
    return lerComoDataUrl(blob);
  }
  let escala = Math.min(1, 1568 / maior);
  let qualidade = 0.85;
  for (let tentativa = 0; tentativa < 6; tentativa++) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * escala));
    canvas.height = Math.max(1, Math.round(bitmap.height * escala));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", qualidade);
    if (dataUrl.length <= 1800000) { bitmap.close?.(); return dataUrl; }
    qualidade -= 0.15;
    escala *= 0.75;
  }
  bitmap.close?.();
  throw new Error(`A imagem "${nome}" ficou grande demais mesmo comprimindo. Manda uma menor.`);
}

