// Login do site: GET = já estou logado? · POST {password} = entrar · DELETE = sair.
// A senha confere contra a env SITE_PASSWORD (só no servidor).
import {
  senhaConfigurada, senhaConfere, sessaoValida,
  criarCookieSessao, cookieLogout, SENHA_MIN,
} from "../lib/auth.js";

// Freio contra chute de senha: por IP, melhor esforço (memória da instância).
const tentativas = new Map(); // ip -> {falhas, ate}
const MAX_FALHAS = 10;
const JANELA_MS = 15 * 60 * 1000;

function ipDe(req) {
  return String(req.headers?.["x-forwarded-for"] || req.socket?.remoteAddress || "?")
    .split(",")[0].trim();
}

export default async function handler(req, res) {
  const configurada = Boolean(senhaConfigurada());

  if (req.method === "GET") {
    return res.status(200).json({ configured: configurada, authenticated: sessaoValida(req) });
  }
  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", cookieLogout());
    return res.status(200).json({ ok: true });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "método" });

  if (!configurada) {
    return res.status(503).json({
      error: "senha_nao_configurada",
      message:
        `Falta criar a senha do site: na Vercel (Settings → Environment Variables) ` +
        `adiciona SITE_PASSWORD com uma senha forte (${SENHA_MIN}+ caracteres) e faz um novo deploy.`,
    });
  }

  const ip = ipDe(req);
  const reg = tentativas.get(ip);
  if (reg && reg.falhas >= MAX_FALHAS && reg.ate > Date.now()) {
    return res.status(429).json({
      error: "muitas_tentativas",
      message: "Muitas tentativas erradas. Espera 15 minutos e tenta de novo.",
    });
  }

  const senha = req.body?.password;
  if (!senhaConfere(senha)) {
    const agora = Date.now();
    const atual = reg && reg.ate > agora ? reg : { falhas: 0, ate: agora + JANELA_MS };
    atual.falhas++;
    tentativas.set(ip, atual);
    await new Promise((ok) => setTimeout(ok, 600)); // atrasa chute em massa
    return res.status(401).json({ error: "senha_errada", message: "Senha errada. Tenta de novo." });
  }

  tentativas.delete(ip);
  res.setHeader("Set-Cookie", criarCookieSessao());
  return res.status(200).json({ ok: true, authenticated: true });
}
