// Ponte site -> agente no PC do Lucas (Windows ou Kali).
// O navegador nunca vê o token: ele fica só aqui (env da Vercel).
// Windows: PC_AGENT_URL / PC_AGENT_TOKEN. Kali: KALI_AGENT_URL / KALI_AGENT_TOKEN.
// 502/503/504 do Funnel = agente fora do ar (máquina desligada/dormindo).
// Aprovação: o Lucas aprova no próprio site (botão Aprovar no chat) e o
// front só chama este POST depois do clique. Como o site inteiro exige a
// senha (SITE_PASSWORD), aqui exigimos sessão válida e marcamos o comando
// como aprovado — o agente não pede confirmação na máquina, mas continua
// bloqueando comandos destrutivos e registrando tudo no log.
import { exigirSessao } from "../lib/auth.js";

const ALVOS = {
  windows: { url: "PC_AGENT_URL", token: "PC_AGENT_TOKEN", nome: "PC (Windows)" },
  kali: { url: "KALI_AGENT_URL", token: "KALI_AGENT_TOKEN", nome: "Kali" },
};

function mensagemAgente(status, dados, alvo) {
  if (dados?.error && dados.error !== "token inválido") return dados.error;
  if ([502, 503, 504].includes(status)) {
    return alvo === "kali"
      ? "Não consegui falar com o Kali. Ele tá bootado no HD, com internet? O agente liga sozinho no login."
      : "Não consegui falar com o PC. Ele tá ligado e conectado? O agente liga sozinho no login do Windows.";
  }
  return `Agente respondeu ${status}`;
}

export default async function handler(req, res) {
  if (!exigirSessao(req, res)) return;
  const alvo = ALVOS[req.body?.target || req.query?.target] ? (req.body?.target || req.query?.target) : "windows";
  const cfg = ALVOS[alvo];
  const base = (process.env[cfg.url] || "").replace(/\/$/, "");
  const token = process.env[cfg.token] || "";
  if (!base || !token) {
    return res.status(503).json({
      error: "config_pendente",
      message:
        `O modo ${cfg.nome} ainda não foi configurado. Falta colar na Vercel ` +
        `(Settings → Environment Variables) o ${cfg.url} e o ${cfg.token} ` +
        `que o instalador mostrou na tela da máquina, e fazer um novo deploy.`,
    });
  }
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

  try {
    if (req.method === "POST" && req.body?.navegador) {
      // Captura tipo F12 no navegador do agente (só Windows; aprovação já
      // foi o clique do Lucas no chat, sessão conferida acima).
      if (alvo !== "windows") {
        return res.status(400).json({ error: "navegador", message: "A captura de navegador só existe no PC Windows. Troca o modo pra 💻 PC." });
      }
      const url = String(req.body.navegador.url || "").trim();
      let parsed;
      try { parsed = new URL(url); } catch { parsed = null; }
      if (!parsed || !["http:", "https:"].includes(parsed.protocol) || url.length > 2000 || parsed.username || parsed.password) {
        return res.status(400).json({ error: "url inválida" });
      }
      const r = await fetch(`${base}/navegador`, {
        method: "POST", headers,
        body: JSON.stringify({
          url, clicar: String(req.body.navegador.clicar || "").slice(0, 120),
          approved: true,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const dados = await r.json().catch(() => ({}));
      if (r.status === 409) {
        return res.status(409).json({ error: "ocupado", message: "Já tem uma captura rodando no PC. Espera ela terminar." });
      }
      if (!r.ok) return res.status(502).json({ error: "agente", message: mensagemAgente(r.status, dados, alvo) });
      return res.status(200).json(dados);
    }
    if (req.method === "POST") {
      const command = String(req.body?.command || "").trim();
      if (!command || command.length > 2000 || command.includes("\n")) {
        return res.status(400).json({ error: "comando inválido" });
      }
      // approved:true = o Lucas clicou em Aprovar no chat (sessão já conferida).
      const r = await fetch(`${base}/run`, {
        method: "POST", headers, body: JSON.stringify({ command, approved: true }),
        signal: AbortSignal.timeout(15000),
      });
      const dados = await r.json().catch(() => ({}));
      if (r.status === 409) {
        return res.status(409).json({ error: "ocupado", message: `Já tem um comando rodando no ${cfg.nome}. Espera ele terminar.` });
      }
      if (!r.ok) return res.status(502).json({ error: "agente", message: mensagemAgente(r.status, dados, alvo) });
      return res.status(200).json(dados);
    }
    if (req.method === "GET") {
      const id = String(req.query?.id || "");
      if (!/^[a-f0-9-]{36}$/.test(id)) return res.status(400).json({ error: "id inválido" });
      const r = await fetch(`${base}/job/${id}`, { headers, signal: AbortSignal.timeout(15000) });
      const dados = await r.json().catch(() => ({}));
      if (!r.ok) return res.status(502).json({ error: "agente", message: mensagemAgente(r.status, dados, alvo) });
      return res.status(200).json(dados);
    }
    return res.status(405).json({ error: "método" });
  } catch (e) {
    return res.status(502).json({
      error: "pc_offline",
      message: alvo === "kali"
        ? "Não consegui falar com o Kali. Ele tá bootado, com internet e o Tailscale conectado?"
        : "Não consegui falar com o PC. Ele tá ligado, com o agente aberto e o Tailscale conectado?",
    });
  }
}
