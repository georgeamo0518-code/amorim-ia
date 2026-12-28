// Autenticação do site inteiro (senha única do Lucas).
// A senha fica SÓ na env SITE_PASSWORD da Vercel — nunca no código/navegador.
// Sessão: cookie HttpOnly assinado com HMAC (chave derivada da senha),
// válido por 30 dias. Sem SITE_PASSWORD (ou curta demais) o site fica
// FECHADO (fail-closed): nenhuma API responde sem sessão válida.
import crypto from "node:crypto";

export const COOKIE = "amorim_sess";
const DURACAO_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias
export const SENHA_MIN = 8;

export function senhaConfigurada() {
  const s = process.env.SITE_PASSWORD || "";
  return s.length >= SENHA_MIN ? s : "";
}

function chave() {
  // Deriva a chave de assinatura da senha (a senha em si nunca vai no cookie).
  return crypto.createHash("sha256").update("amorim-ia-sessao:" + senhaConfigurada()).digest();
}

function assinar(exp) {
  return crypto.createHmac("sha256", chave()).update(String(exp)).digest("base64url");
}

export function criarCookieSessao() {
  const exp = Date.now() + DURACAO_MS;
  const valor = `${exp}.${assinar(exp)}`;
  return `${COOKIE}=${valor}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DURACAO_MS / 1000}`;
}

export function cookieLogout() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function lerCookie(req) {
  const bruto = req.headers?.cookie || "";
  for (const parte of bruto.split(";")) {
    const [nome, ...resto] = parte.trim().split("=");
    if (nome === COOKIE) return resto.join("=");
  }
  return "";
}

export function sessaoValida(req) {
  if (!senhaConfigurada()) return false;
  const valor = lerCookie(req);
  const [expTxt, assinatura] = valor.split(".");
  const exp = Number(expTxt);
  if (!exp || !assinatura || exp < Date.now()) return false;
  const esperado = assinar(exp);
  const a = Buffer.from(assinatura);
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function senhaConfere(tentativa) {
  const certa = senhaConfigurada();
  if (!certa || typeof tentativa !== "string") return false;
  const ha = crypto.createHash("sha256").update(tentativa).digest();
  const hb = crypto.createHash("sha256").update(certa).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Trava as APIs: sem sessão válida, 401 (e sem senha configurada, 503 fechado).
export function exigirSessao(req, res) {
  if (!senhaConfigurada()) {
    res.status(503).json({
      error: "senha_nao_configurada",
      message:
        "O site tá fechado: falta criar a senha. Na Vercel (Settings → " +
        "Environment Variables) adiciona SITE_PASSWORD com uma senha forte " +
        "(8+ caracteres, criada por ti) e faz um novo deploy.",
    });
    return false;
  }
  if (!sessaoValida(req)) {
    res.status(401).json({ error: "nao_autenticado", message: "Entra com a senha do site primeiro." });
    return false;
  }
  return true;
}
