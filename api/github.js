// Ponte site -> GitHub do Lucas (API oficial api.github.com).
// O token fica SÓ aqui (env GITHUB_TOKEN da Vercel, fine-grained criado
// pelo Lucas) — nunca vai pro navegador, pro chat nem pro repositório.
// Leitura: repositórios, arquivo/pasta, issues e PRs.
// Escrita (commit, branch, PR, comentário): SÓ com aprovado:true, que o
// front só manda depois do clique ✅ do Lucas no chat (sessão conferida).
// Não existe merge, apagar repo/branch nem force-push nesta ponte.
import { exigirSessao } from "../lib/auth.js";

const MAX_LEITURA = 200000; // caracteres por arquivo lido
const MAX_ESCRITA = 500000; // caracteres por arquivo escrito
const ACOES_ESCRITA = new Set(["escrever_arquivo", "criar_branch", "abrir_pr", "comentar_issue"]);

function base() {
  return (process.env.GITHUB_API_BASE || "https://api.github.com").replace(/\/$/, "");
}

async function gh(caminho, opcoes = {}) {
  const r = await fetch(base() + caminho, {
    method: opcoes.method || "GET",
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "amorim-ia",
      ...(opcoes.body ? { "Content-Type": "application/json" } : {}),
    },
    body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const dados = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, dados, headers: r.headers };
}

// Mensagem original do GitHub (campo message + errors), pra causa exata
// aparecer no chat em vez de só o código HTTP. Nunca inclui token: qualquer
// trecho com cara de credencial é apagado antes de sair daqui.
function detalheGitHub(dados) {
  const partes = [];
  if (dados && typeof dados.message === "string" && dados.message.trim()) partes.push(dados.message.trim());
  if (dados && Array.isArray(dados.errors)) {
    for (const e of dados.errors) {
      const m = typeof e === "string" ? e : e && typeof e.message === "string" ? e.message : "";
      if (m.trim() && !partes.includes(m.trim())) partes.push(m.trim());
    }
  }
  if (!partes.length) return "";
  const limpo = partes.join(" · ")
    .replace(/github_pat_[A-Za-z0-9_]+/g, "[token oculto]")
    .replace(/\bgh[pousr]_[A-Za-z0-9]+/g, "[token oculto]")
    .replace(/Bearer\s+\S+/gi, "Bearer [oculto]");
  return ` Resposta do GitHub: "${limpo.slice(0, 500)}"`;
}

function erroGitHub(res, resHttp, contexto = {}) {
  const { status, dados, headers } = resHttp;
  const detalhe = detalheGitHub(dados);
  const original = String((dados && dados.message) || "");
  if (status === 401) {
    return res.status(502).json({
      error: "github_token_invalido",
      message: "O GitHub recusou o token (401). Ele pode ter vencido ou sido revogado — cria um novo e cola na Vercel como GITHUB_TOKEN, depois redeploy." + detalhe,
    });
  }
  if (status === 403 && (headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(original))) {
    return res.status(502).json({
      error: "github_rate_limit",
      message: "Limite de pedidos do GitHub atingido por agora (rate limit). Espera um pouco e tenta de novo." + detalhe,
    });
  }
  if (status === 403) {
    const caminho = String(contexto.caminho || "");
    // Arquivo de workflow exige a permissão Workflows do token, além de
    // Contents — é a causa clássica de 403 com Contents já em Read and write.
    if (/^\.github\/workflows\//.test(caminho) || /workflow/i.test(original)) {
      return res.status(502).json({
        error: "github_workflow_sem_permissao",
        message:
          "O GitHub recusou escrever em .github/workflows (403): esse caminho exige a permissão " +
          "Workflows (Read and write) no token, além de Contents. Se quiser que a IA mexa em workflows, " +
          "edita o token no GitHub e adiciona Workflows; senão, escreve o arquivo fora dessa pasta." + detalhe,
      });
    }
    if (/protected branch|branch protection/i.test(original)) {
      return res.status(502).json({
        error: "github_branch_protegida",
        message:
          "A branch está protegida no GitHub (403) e não aceita commit direto. " +
          "Cria uma branch nova, escreve nela e abre um PR pra branch protegida." + detalhe,
      });
    }
    return res.status(502).json({
      error: "github_sem_permissao",
      message: "O token não tem permissão pra isso (403). Confere se o repositório foi incluído no token e se as permissões (Contents, Issues, Pull requests) estão em Read and write." + detalhe,
    });
  }
  if (status === 404) {
    return res.status(404).json({
      error: "github_nao_encontrado",
      message: "Não achei isso no GitHub (404) — repositório, arquivo, issue ou PR não existe, ou o token não tem acesso a esse repositório." + detalhe,
    });
  }
  if (status === 422) {
    return res.status(422).json({
      error: "github_invalido",
      message: "O GitHub recusou o pedido (422) — dados inválidos ou conflito (ex.: branch/PR já existe)." + detalhe,
    });
  }
  return res.status(502).json({
    error: "github_erro",
    message: `GitHub respondeu ${status}.` + (detalhe || " Sem detalhe na resposta."),
  });
}

// "dono/repo" — só letras, números, ponto, hífen e underline.
function repoValido(repo) {
  return typeof repo === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) && !repo.includes("..");
}

// Caminho dentro do repo: sem "..", sem barra inicial, sem contrabarra.
function caminhoValido(caminho) {
  return (
    typeof caminho === "string" &&
    caminho.length > 0 &&
    caminho.length <= 500 &&
    !caminho.startsWith("/") &&
    !caminho.includes("\\") &&
    !caminho.split("/").includes("..")
  );
}

function branchValida(b) {
  return typeof b === "string" && b.length > 0 && b.length <= 200 && !/[\s~^:?*[\]\\]/.test(b) && !b.includes("..");
}

const enc = (s) => s.split("/").map(encodeURIComponent).join("/");

export default async function handler(req, res) {
  if (!exigirSessao(req, res)) return;
  if (!process.env.GITHUB_TOKEN) {
    return res.status(503).json({
      error: "config_pendente",
      message:
        "O GitHub ainda não foi configurado. Cria um token fine-grained no GitHub, " +
        "cola na Vercel (Settings → Environment Variables) como GITHUB_TOKEN e faz um novo deploy. " +
        "O token nunca vai no chat nem no site.",
    });
  }
  if (req.method === "GET") {
    // Status pro painel: configurado + repositórios acessíveis (sem token).
    try {
      const r = await gh("/user/repos?per_page=100&sort=updated&affiliation=owner");
      if (!r.ok) return erroGitHub(res, r);
      return res.status(200).json({
        configurado: true,
        repos: (Array.isArray(r.dados) ? r.dados : []).map((x) => ({
          nome: x.full_name,
          privado: Boolean(x.private),
          branchPadrao: x.default_branch,
          descricao: x.description || "",
          atualizadoEm: x.updated_at,
        })),
      });
    } catch {
      return res.status(502).json({ error: "github_offline", message: "Não consegui falar com o GitHub agora. Tenta de novo daqui a pouco." });
    }
  }
  if (req.method !== "POST") return res.status(405).json({ error: "método" });

  const b = req.body || {};
  const acao = String(b.acao || "");
  // Escrita sem o ✅ do Lucas não sai daqui.
  if (ACOES_ESCRITA.has(acao) && b.aprovado !== true) {
    return res.status(403).json({
      error: "aprovacao_necessaria",
      message: "Escrita no GitHub só com a aprovação do Lucas no chat (botão ✅). Nada foi feito.",
    });
  }

  try {
    if (acao === "listar_repos") {
      const r = await gh("/user/repos?per_page=100&sort=updated&affiliation=owner");
      if (!r.ok) return erroGitHub(res, r);
      const repos = (Array.isArray(r.dados) ? r.dados : []).map((x) =>
        `${x.full_name} (${x.private ? "privado" : "público"}, branch padrão ${x.default_branch})${x.description ? " — " + x.description : ""}`);
      return res.status(200).json({ ok: true, saida: repos.length ? repos.join("\n") : "Nenhum repositório acessível com este token." });
    }

    if (!repoValido(b.repo)) {
      return res.status(400).json({ error: "repo_invalido", message: "Repositório inválido: usa o formato dono/nome." });
    }
    const repo = b.repo;

    if (acao === "listar_pasta" || acao === "ler_arquivo") {
      const caminho = b.caminho ? String(b.caminho) : "";
      if (caminho && !caminhoValido(caminho)) {
        return res.status(400).json({ error: "caminho_invalido", message: "Caminho inválido dentro do repositório." });
      }
      const ref = b.ref ? `?ref=${encodeURIComponent(String(b.ref).slice(0, 200))}` : "";
      const r = await gh(`/repos/${repo}/contents/${enc(caminho)}${ref}`);
      if (!r.ok) return erroGitHub(res, r);
      if (Array.isArray(r.dados)) {
        const itens = r.dados.map((x) => `${x.type === "dir" ? "📁" : "📄"} ${x.path}${x.type === "file" ? ` (${x.size} bytes)` : ""}`);
        return res.status(200).json({ ok: true, saida: itens.join("\n") || "Pasta vazia." });
      }
      if (r.dados.type !== "file") {
        return res.status(400).json({ error: "nao_e_arquivo", message: "Isso não é um arquivo comum no GitHub." });
      }
      const texto = Buffer.from(r.dados.content || "", "base64").toString("utf8");
      const cortado = texto.length > MAX_LEITURA;
      return res.status(200).json({
        ok: true,
        saida: texto.slice(0, MAX_LEITURA) + (cortado ? `\n\n[arquivo cortado em ${MAX_LEITURA} caracteres de ${texto.length}]` : ""),
      });
    }

    if (acao === "listar_issues" || acao === "listar_prs") {
      const caminho = acao === "listar_issues"
        ? `/repos/${repo}/issues?state=all&per_page=30&sort=updated`
        : `/repos/${repo}/pulls?state=all&per_page=30&sort=updated`;
      const r = await gh(caminho);
      if (!r.ok) return erroGitHub(res, r);
      let itens = Array.isArray(r.dados) ? r.dados : [];
      if (acao === "listar_issues") itens = itens.filter((x) => !x.pull_request);
      const linhas = itens.map((x) => `#${x.number} [${x.state}] ${x.title} (@${x.user?.login || "?"})`);
      return res.status(200).json({ ok: true, saida: linhas.join("\n") || "Nada por aqui." });
    }

    if (acao === "ler_issue" || acao === "ler_pr") {
      const numero = Number(b.numero);
      if (!Number.isInteger(numero) || numero <= 0) {
        return res.status(400).json({ error: "numero_invalido", message: "Número de issue/PR inválido." });
      }
      const caminho = acao === "ler_issue" ? `/repos/${repo}/issues/${numero}` : `/repos/${repo}/pulls/${numero}`;
      const r = await gh(caminho);
      if (!r.ok) return erroGitHub(res, r);
      const x = r.dados;
      let saida = `#${x.number} [${x.state}] ${x.title}\nAutor: @${x.user?.login || "?"}\n${x.html_url || ""}\n\n${String(x.body || "(sem descrição)").slice(0, 20000)}`;
      if (acao === "ler_pr") {
        saida += `\n\nBranch: ${x.head?.ref} → ${x.base?.ref} · arquivos alterados: ${x.changed_files ?? "?"} (+${x.additions ?? "?"}/-${x.deletions ?? "?"})`;
      }
      return res.status(200).json({ ok: true, saida });
    }

    if (acao === "escrever_arquivo") {
      const caminho = String(b.caminho || "");
      const conteudo = typeof b.conteudo === "string" ? b.conteudo : null;
      const mensagem = String(b.mensagem || "").trim().slice(0, 500);
      if (!caminhoValido(caminho) || conteudo === null || !mensagem) {
        return res.status(400).json({ error: "dados_invalidos", message: "Pra escrever arquivo preciso de caminho, conteúdo e mensagem do commit." });
      }
      if (conteudo.length > MAX_ESCRITA) {
        return res.status(400).json({ error: "arquivo_grande", message: `Arquivo grande demais pra esta ponte (máx. ${MAX_ESCRITA} caracteres).` });
      }
      if (b.branch && !branchValida(String(b.branch))) {
        return res.status(400).json({ error: "branch_invalida", message: "Nome de branch inválido." });
      }
      // Se o arquivo já existe na branch, o GitHub exige o sha atual.
      const refQ = b.branch ? `?ref=${encodeURIComponent(String(b.branch))}` : "";
      const atual = await gh(`/repos/${repo}/contents/${enc(caminho)}${refQ}`);
      const corpo = {
        message: mensagem,
        content: Buffer.from(conteudo, "utf8").toString("base64"),
        ...(b.branch ? { branch: String(b.branch) } : {}),
        ...(atual.ok && atual.dados.sha ? { sha: atual.dados.sha } : {}),
      };
      const r = await gh(`/repos/${repo}/contents/${enc(caminho)}`, { method: "PUT", body: corpo });
      if (!r.ok) return erroGitHub(res, r, { caminho });
      return res.status(200).json({
        ok: true,
        saida: `Commit feito em ${repo}${b.branch ? ` (branch ${b.branch})` : ""}: ${caminho}\n${r.dados.commit?.html_url || ""}`,
      });
    }

    if (acao === "criar_branch") {
      const branch = String(b.branch || "");
      const de = String(b.de || "");
      if (!branchValida(branch)) {
        return res.status(400).json({ error: "branch_invalida", message: "Nome de branch inválido." });
      }
      let sha = "";
      if (de) {
        if (!branchValida(de)) return res.status(400).json({ error: "branch_invalida", message: "Branch de origem inválida." });
        const r = await gh(`/repos/${repo}/git/ref/heads/${enc(de)}`);
        if (!r.ok) return erroGitHub(res, r);
        sha = r.dados.object?.sha || "";
      } else {
        const info = await gh(`/repos/${repo}`);
        if (!info.ok) return erroGitHub(res, info);
        const r = await gh(`/repos/${repo}/git/ref/heads/${enc(info.dados.default_branch)}`);
        if (!r.ok) return erroGitHub(res, r);
        sha = r.dados.object?.sha || "";
      }
      const r = await gh(`/repos/${repo}/git/refs`, { method: "POST", body: { ref: `refs/heads/${branch}`, sha } });
      if (!r.ok) return erroGitHub(res, r);
      return res.status(200).json({ ok: true, saida: `Branch ${branch} criada em ${repo}.` });
    }

    if (acao === "abrir_pr") {
      const titulo = String(b.titulo || "").trim().slice(0, 300);
      const head = String(b.head || "");
      const baseBranch = String(b.base || "");
      if (!titulo || !branchValida(head) || (baseBranch && !branchValida(baseBranch))) {
        return res.status(400).json({ error: "dados_invalidos", message: "Pra abrir PR preciso de título e branch de origem (head) válida." });
      }
      let baseFinal = baseBranch;
      if (!baseFinal) {
        const info = await gh(`/repos/${repo}`);
        if (!info.ok) return erroGitHub(res, info);
        baseFinal = info.dados.default_branch;
      }
      const r = await gh(`/repos/${repo}/pulls`, {
        method: "POST",
        body: { title: titulo, body: String(b.corpo || "").slice(0, 20000), head, base: baseFinal },
      });
      if (!r.ok) return erroGitHub(res, r);
      return res.status(200).json({ ok: true, saida: `PR #${r.dados.number} aberto em ${repo}: ${r.dados.title}\n${r.dados.html_url || ""}` });
    }

    if (acao === "comentar_issue") {
      const numero = Number(b.numero);
      const texto = String(b.texto || "").trim();
      if (!Number.isInteger(numero) || numero <= 0 || !texto) {
        return res.status(400).json({ error: "dados_invalidos", message: "Pra comentar preciso do número da issue/PR e do texto." });
      }
      const r = await gh(`/repos/${repo}/issues/${numero}/comments`, {
        method: "POST",
        body: { body: texto.slice(0, 20000) },
      });
      if (!r.ok) return erroGitHub(res, r);
      return res.status(200).json({ ok: true, saida: `Comentário publicado em ${repo}#${numero}.\n${r.dados.html_url || ""}` });
    }

    return res.status(400).json({ error: "acao_desconhecida", message: `Ação de GitHub desconhecida: ${acao || "(vazia)"}.` });
  } catch {
    return res.status(502).json({ error: "github_offline", message: "Não consegui falar com o GitHub agora. Tenta de novo daqui a pouco." });
  }
}
