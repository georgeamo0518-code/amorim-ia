// Ponte site -> transferência rápida no PC do Lucas (agente do PC).
// O Notas/arquivos que passava por aqui foi removido a pedido do
// Lucas (2026-12-26); os arquivos que já estão no PC dele NÃO são
// apagados — só saiu a função do site. A caixa rápida continua
// morando como nota especial no agente (Transferir.txt incluso),
// por isso o endpoint mantém o nome /api/notas.
// Token só no servidor; tudo exige sessão (senha do site).
import { exigirSessao } from "../lib/auth.js";

const RAPIDA_ID = "__rapida__";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (!exigirSessao(req, res)) return;
  const base = (process.env.PC_AGENT_URL || "").replace(/\/$/, "");
  const token = process.env.PC_AGENT_TOKEN || "";
  if (!base || !token) {
    return res.status(503).json({
      error: "config_pendente",
      message: "O modo PC ainda não foi configurado (PC_AGENT_URL/PC_AGENT_TOKEN na Vercel).",
    });
  }
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const offline = () => res.status(502).json({
    error: "pc_offline",
    message: "Não consegui falar com o PC. Ele tá ligado e conectado? A transferência rápida fica nele — o agente liga sozinho no login do Windows.",
  });
  const lerNotas = async () => {
    const r = await fetch(`${base}/notas`, { headers, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error("offline");
    const dados = await r.json().catch(() => ({}));
    return Array.isArray(dados.notas) ? dados.notas : [];
  };
  const gravarNotas = async (notas) => {
    const r = await fetch(`${base}/notas`, {
      method: "PUT", headers, body: JSON.stringify({ notas }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error("offline");
    return r.json().catch(() => ({}));
  };

  try {
    if (req.method === "GET" && req.query?.tipo === "rapida") {
      const notas = await lerNotas();
      const rapida = notas.find((n) => n.id === RAPIDA_ID);
      return res.status(200).json({
        texto: rapida?.texto || "", atualizado: rapida?.atualizado || 0,
      });
    }
    if (req.method === "POST" && req.body?.acao === "rapida") {
      const texto = String(req.body?.texto ?? "").slice(0, 200_000);
      // Horário do SERVIDOR, nunca do aparelho (relógio do notebook
      // pode estar atrasado e o celular ignorava o texto do PC).
      const atualizado = Date.now();
      const notas = await lerNotas();
      const nova = { id: RAPIDA_ID, titulo: "⚡ Transferência rápida", texto, atualizado };
      const i = notas.findIndex((n) => n.id === RAPIDA_ID);
      if (i >= 0) notas[i] = nova; else notas.unshift(nova);
      await gravarNotas(notas.slice(0, 200));
      return res.status(200).json({ ok: true, texto, atualizado });
    }
    return res.status(405).json({ error: "método" });
  } catch {
    return offline();
  }
}
