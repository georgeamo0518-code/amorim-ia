// Diz ao front se as chaves já foram configuradas (sem revelar as chaves).
// Protegido pela senha do site: sem sessão válida, nem isso responde.
import { exigirSessao } from "../lib/auth.js";

export default function handler(req, res) {
  if (!exigirSessao(req, res)) return;
  res.status(200).json({
    configured: Boolean(process.env.MALIBU_API_KEY),
    quotum: Boolean(process.env.QUOTUM_API_KEY),
    megaseek: Boolean(process.env.MEGASEEK_API_KEY),
    aether: Boolean(process.env.AETHERCOMPUTEE_API_KEY),
    groq: Boolean(process.env.GROQ_API_KEY),
    nanogpt: Boolean(process.env.NANOGPT_API_KEY),
    nodusroute: Boolean(process.env.NODUSROUTE_API_KEY),
    inferaft: Boolean(process.env.INFERAFT_API_KEY),
    inferway: Boolean(process.env.INFERWAY_API_KEY),
    pc: Boolean(process.env.PC_AGENT_URL && process.env.PC_AGENT_TOKEN),
    kali: Boolean(process.env.KALI_AGENT_URL && process.env.KALI_AGENT_TOKEN),
    github: Boolean(process.env.GITHUB_TOKEN),
  });
}
