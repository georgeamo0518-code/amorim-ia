// Proxy de chat — as chaves ficam SÓ aqui no servidor (env da Vercel).
// Malibu: MALIBU_API_KEY · Quotum: QUOTUM_API_KEY · MegaSeek: MEGASEEK_API_KEY
// AetherComputee: AETHERCOMPUTEE_API_KEY · Groq (visão): GROQ_API_KEY
// NanoGPT (pago por uso): NANOGPT_API_KEY · NodusRoute (Claude): NODUSROUTE_API_KEY
// Inferaft (pago, fila prioritária): INFERAFT_API_KEY
// Inferway (sem censura, cota grátis/dia no Qwen4): INFERWAY_API_KEY
// Site privado: só responde com sessão válida (senha SITE_PASSWORD).
import { exigirSessao } from "../lib/auth.js";
const PROVEDORES = {
  malibu: {
    url: "https://api.malibu.tech/v1/chat/completions",
    env: "MALIBU_API_KEY",
    nome: "Malibu",
    modelos: new Set([
      "deepseek-v4.1-flash-uncensored",
      "deepseek-v4.1-flash-1214-uncensored",
      "qwen-4-35b-uncensored",
      "glm-5.3-flash-uncensored",
      "glm-5.3-uncensored",
      "kimi-k3.1-pro-uncensored",
    ]),
  },
  quotum: {
    url: "https://api.quotum.org/v1/chat/completions",
    env: "QUOTUM_API_KEY",
    nome: "Quotum",
    modelos: new Set([
      "officina-deepseek-v4-1-flash-1214-uncensored",
      "officina-gemma-4-31b-uncensored",
    ]),
  },
  megaseek: {
    url: "https://api.megaseek.dev/v1/chat/completions",
    env: "MEGASEEK_API_KEY",
    nome: "MegaSeek",
    modelos: new Set(["deepseek-v4.1-flash"]),
  },
  aether: {
    url: "https://api.aethercomputee.com/v1/chat/completions",
    env: "AETHERCOMPUTEE_API_KEY",
    nome: "AetherComputee",
    modelos: new Set([
      "glm-5.3-flash",
      "deepseek-v4.1-flash",
      "mimo-2.6-flash",
      "claude-fable-5.2",
      "glm-5.4",
    ]),
  },
  // Groq: único do seletor que enxerga foto (plano grátis, sem cartão).
  // Limites grátis: 30 pedidos/min, 1.000/dia, 200 mil tokens/dia;
  // cada imagem conta 2.048 tokens e são no máximo 3 imagens por pedido.
  groq: {
    url: "https://api.groq.com/openai/v1/chat/completions",
    env: "GROQ_API_KEY",
    nome: "Groq",
    maxImagens: 3,
    modelos: new Set(["qwen/qwen3.8-27b"]),
  },
  // NanoGPT: pago por uso (US$0,165 entrada / US$0,66 saída por 1M tokens
  // em 2026-12-24). Mesmo DeepSeek uncensored do Quotum, sem fila grátis,
  // e aceita imagem. Saldo pré-pago: sem saldo, a API recusa.
  nanogpt: {
    url: "https://api.nano-gpt.com/api/v1/chat/completions",
    env: "NANOGPT_API_KEY",
    nome: "NanoGPT",
    modelos: new Set(["deepseek/deepseek-v4.1-flash-1214-uncensored"]),
  },
  // NodusRoute: gateway do Claude que o Lucas já usa no Claude Code
  // (nodusroute.cloud). Formato Anthropic Messages (/v1/messages);
  // se o gateway recusar esse caminho (404/405), tenta o formato
  // OpenAI (/v1/chat/completions) no mesmo host. Consome o saldo
  // pré-pago da conta dele — conversa longa gasta mais.
  nodusroute: {
    url: "https://nodusroute.cloud/v1/messages",
    urlOpenAI: "https://nodusroute.cloud/v1/chat/completions",
    env: "NODUSROUTE_API_KEY",
    nome: "NodusRoute",
    formato: "anthropic",
    modelos: new Set(["claude-sonnet-5-5", "claude-opus-5-5"]),
  },
  // Inferaft: gateway pago de modelos abertos com fila prioritária
  // ("speed lane"), escolhido em 2026-12-25 porque os provedores
  // grátis vivem lotados. Pré-pago US$5 sem assinatura ou US$10/mês.
  // Modelos com filtro, visão e contexto 1M (catálogo conferido em
  // 2026-12-25). Sem saldo, a API recusa e o site avisa.
  inferaft: {
    url: "https://inferaft.com/v1/chat/completions",
    env: "INFERAFT_API_KEY",
    nome: "Inferaft",
    modelos: new Set([
      "kimi-k3.1-pro",
      "glm-5.3-flash",
      "deepseek-v4.1-flash",
    ]),
  },
  // Inferway: modelos sem censura (docs oficiais conferidas em
  // 2026-12-25). Conta grátis sem cartão; o Qwen4 35B tem cota
  // diária grátis (página do modelo anuncia 2M tokens/dia, a doc
  // geral fala até 1,5M pra contas grátis — números divergentes).
  // Os outros modelos podem exigir saldo: sem saldo, a API
  // responde 402 e o site avisa. IDs com "/" (ex.: "qwen/..."):
  // o prefixo do seletor é cortado no primeiro ":", então o ID
  // chega inteiro aqui.
  inferway: {
    url: "https://api.inferway.ai/v1/chat/completions",
    env: "INFERWAY_API_KEY",
    nome: "Inferway",
    modelos: new Set([
      "qwen/qwen4-35b-a3b-uncensored",
      "inferway/qwen3.8-27b-uncensored",
      "deepseek/deepseek-v4.1-uncensored",
      "z-ai/glm-5.3-uncensored",
    ]),
  },
};


// ---- Consumo de tokens (painel 📊) ----
// Pede usage ao provedor; se ele não mandar, estima por caracteres
// (~4 chars/token). O resultado vai pro cliente num evento SSE
// próprio {"uso":{...}} logo antes do [DONE].
function estimarTokensEntrada(historico) {
  let chars = 0, imagens = 0;
  for (const m of historico) {
    if (typeof m.content === "string") chars += m.content.length;
    else if (Array.isArray(m.content)) for (const parte of m.content) {
      if (parte.type === "text") chars += parte.text.length;
      else if (parte.type === "image_url") imagens++;
    }
  }
  // Imagem não entra pelo tamanho do base64 (inflaria demais):
  // conta ~2.048 tokens por imagem, como a Groq cobra.
  return Math.ceil(chars / 4) + imagens * 2048;
}
function normalizarUso(u) {
  if (!u || typeof u !== "object") return null;
  const entrada = u.prompt_tokens ?? u.input_tokens ?? u.promptTokens ?? null;
  const saida = u.completion_tokens ?? u.output_tokens ?? u.completionTokens ?? null;
  const total = u.total_tokens ?? u.totalTokens ??
    (entrada != null && saida != null ? entrada + saida : null);
  if (entrada == null && saida == null && total == null) return null;
  return {
    entrada: entrada ?? Math.max(0, (total ?? 0) - (saida ?? 0)),
    saida: saida ?? Math.max(0, (total ?? 0) - (entrada ?? 0)),
    total: total ?? (entrada ?? 0) + (saida ?? 0),
  };
}

export default async function handler(req, res) {
  if (!exigirSessao(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "método" });

  const { model, messages = [] } = req.body || {};
  // Modelos de fora da Malibu vêm com prefixo no seletor:
  // "quotum:", "megaseek:", "aether:", "groq:", "nanogpt:",
  // "nodusroute:", "inferaft:" ou "inferway:".
  let provedor = PROVEDORES.malibu;
  let modelo = model;
  if (typeof model === "string") {
    const corte = model.indexOf(":");
    const prefixo = corte > 0 ? model.slice(0, corte) : "";
    if (PROVEDORES[prefixo] && prefixo !== "malibu") {
      provedor = PROVEDORES[prefixo];
      modelo = model.slice(corte + 1);
    }
  }
  if (!provedor.modelos.has(modelo)) {
    provedor = PROVEDORES.malibu;
    modelo = "glm-5.3-flash-uncensored";
  }

  const key = process.env[provedor.env];
  if (!key) {
    return res.status(503).json({
      error: "config_pendente",
      message:
        `A chave do ${provedor.nome} ainda não foi configurada. ` +
        `Na Vercel, em Settings → Environment Variables, adiciona ${provedor.env} ` +
        `com a tua chave e faz um novo deploy. Enquanto isso, usa o GLM.`,
    });
  }

  // Aceita texto puro ou partes (texto + image_url base64, formato OpenAI).
  let temImagem = false;
  let totalImagem = 0;
  const limparConteudo = (content) => {
    if (typeof content === "string") return content.slice(0, 600000);
    if (!Array.isArray(content)) return null;
    const partes = [];
    let imagens = 0;
    for (const p of content) {
      if (p?.type === "text" && typeof p.text === "string") {
        partes.push({ type: "text", text: p.text.slice(0, 600000) });
      } else if (
        p?.type === "image_url" &&
        typeof p.image_url?.url === "string" &&
        /^data:image\/(jpeg|png|webp|gif);base64,/.test(p.image_url.url) &&
        imagens < 6
      ) {
        imagens++;
        temImagem = true;
        totalImagem += p.image_url.url.length;
        partes.push({ type: "image_url", image_url: { url: p.image_url.url } });
      }
    }
    return partes.length ? partes : null;
  };
  let historico = messages
    .filter((m) => m && ["system", "user", "assistant"].includes(m.role))
    .map((m) => ({ role: m.role, content: limparConteudo(m.content) }))
    .filter((m) => m.content)
    .slice(-40);
  // Provedor com teto de imagens por pedido (Groq: 3): mantém só as
  // imagens mais recentes, senão foto/vídeo (vários quadros) dá erro.
  if (provedor.maxImagens && temImagem) {
    let restantes = provedor.maxImagens;
    historico = historico
      .slice()
      .reverse()
      .map((m) => {
        if (!Array.isArray(m.content)) return m;
        const partes = m.content
          .slice()
          .reverse()
          .filter((p) => {
            if (p.type !== "image_url") return true;
            if (restantes <= 0) return false;
            restantes--;
            return true;
          })
          .reverse();
        return { ...m, content: partes };
      })
      .reverse()
      .filter((m) => !Array.isArray(m.content) || m.content.length);
  }
  if (totalImagem > 3600000) {
    return res.status(413).json({
      error: "anexo_grande",
      message: "As fotos ficaram grandes demais pra enviar de uma vez. Manda uma por vez ou fotos menores.",
    });
  }

  try {
    let upstream;
    let formatoAnthropic = false;
    if (provedor.formato === "anthropic") {
      // Anthropic Messages: system vai separado, imagem vira base64.
      const system = historico
        .filter((m) => m.role === "system")
        .map((m) => (typeof m.content === "string" ? m.content : ""))
        .join("\n");
      const msgs = historico
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role,
          content:
            typeof m.content === "string"
              ? m.content
              : m.content.map((p) =>
                  p.type === "text"
                    ? { type: "text", text: p.text }
                    : {
                        type: "image",
                        source: {
                          type: "base64",
                          media_type: p.image_url.url.match(/^data:([^;]+);/)[1],
                          data: p.image_url.url.split(",")[1],
                        },
                      }
                ),
        }));
      upstream = await fetch(provedor.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": key,
          Authorization: `Bearer ${key}`,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: modelo,
          messages: msgs,
          ...(system ? { system } : {}),
          max_tokens: 8192,
          stream: true,
          temperature: 0.7,
        }),
      });
      formatoAnthropic = upstream.ok;
      if (!upstream.ok && [404, 405].includes(upstream.status) && provedor.urlOpenAI) {
        // Gateway sem /v1/messages: tenta o formato OpenAI no mesmo host.
        const chamarFallback = (comUso) => fetch(provedor.urlOpenAI, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model: modelo, messages: historico, stream: true, temperature: 0.7,
            ...(comUso ? { stream_options: { include_usage: true } } : {}),
          }),
        });
        upstream = await chamarFallback(true);
        if (!upstream.ok && [400, 422].includes(upstream.status)) {
          const txt = await upstream.clone().text().catch(() => "");
          if (/stream_options|include_usage/i.test(txt)) upstream = await chamarFallback(false);
        }
        formatoAnthropic = false;
      }
    } else {
      const corpoOpenAI = (comUso) => JSON.stringify({
        model: modelo,
        messages: historico,
        stream: true,
        temperature: 0.7,
        ...(comUso ? { stream_options: { include_usage: true } } : {}),
      });
      const chamarOpenAI = (url, comUso) => fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: corpoOpenAI(comUso),
      });
      upstream = await chamarOpenAI(provedor.url, true);
      if (!upstream.ok && [400, 422].includes(upstream.status)) {
        // Provedor que recusa stream_options não pode quebrar o chat:
        // se o erro citar o campo, tenta de novo sem ele.
        const txt = await upstream.clone().text().catch(() => "");
        if (/stream_options|include_usage/i.test(txt)) {
          upstream = await chamarOpenAI(provedor.url, false);
        }
      }
    }

    if (!upstream.ok || !upstream.body) {
      const raw = await upstream.text().catch(() => "");
      if (upstream.status === 402) {
        return res.status(402).json({
          error: "sem_saldo",
          message: `O saldo do ${provedor.nome} acabou (ou ainda não foi depositado). Deposita lá ou troca de modelo no seletor.`,
        });
      }
      if (upstream.status === 429) {
        return res.status(429).json({
          error: "fila_cheia",
          message: `O ${provedor.nome} tá com a fila grátis cheia agora. Espera uns minutos e tenta de novo, ou troca de modelo no seletor.`,
        });
      }
      if (upstream.status === 403) {
        return res.status(403).json({
          error: "modelo_bloqueado",
          message: `Esse modelo tá bloqueado na conta grátis do ${provedor.nome}. Usa o GLM 5.3 Flash ou outro modelo no seletor.`,
        });
      }
      if (temImagem && [400, 404, 415, 422].includes(upstream.status)) {
        return res.status(422).json({
          error: "sem_visao",
          message:
            "Esse modelo não aceitou a foto/vídeo (provavelmente não enxerga imagem). " +
            "Troca pro 👁️ Qwen Visão Groq (grátis) ou pro DeepSeek NanoGPT (pago) no seletor, anexa de novo e manda outra vez.",
        });
      }
      return res.status(upstream.status || 502).json({
        error: provedor.nome.toLowerCase(),
        message: `O ${provedor.nome} respondeu ${upstream.status}. ${raw.slice(0, 300)}`,
      });
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    // Consumo: usage real do provedor quando vier; senão estimativa.
    let usoReal = null;
    let charsSaida = 0;
    const eventoUso = () => {
      const estimado = !usoReal;
      const uso = usoReal || {
        entrada: estimarTokensEntrada(historico),
        saida: Math.ceil(charsSaida / 4),
      };
      if (estimado) uso.total = uso.entrada + uso.saida;
      return `data: ${JSON.stringify({ uso: { modelo, provedor: provedor.nome, ...uso, estimado } })}\n\n`;
    };
    if (formatoAnthropic) {
      // Converte os eventos Anthropic (content_block_delta) pro formato
      // OpenAI que o front já lê (choices[0].delta.content).
      // Usage: message_start traz input_tokens; message_delta traz
      // output_tokens acumulado.
      let resto = "";
      let entradaAnthropic = null, saidaAnthropic = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        resto += decoder.decode(value, { stream: true });
        const linhas = resto.split("\n");
        resto = linhas.pop();
        for (const linha of linhas) {
          if (!linha.startsWith("data:")) continue;
          try {
            const ev = JSON.parse(linha.slice(5).trim());
            if (ev?.type === "message_start" && ev.message?.usage) {
              entradaAnthropic = ev.message.usage.input_tokens ?? entradaAnthropic;
              saidaAnthropic = ev.message.usage.output_tokens ?? saidaAnthropic;
            }
            if (ev?.type === "message_delta" && ev.usage) {
              saidaAnthropic = ev.usage.output_tokens ?? saidaAnthropic;
              entradaAnthropic = ev.usage.input_tokens ?? entradaAnthropic;
            }
            const texto = ev?.delta?.type === "text_delta" ? ev.delta.text : "";
            if (texto) {
              charsSaida += texto.length;
              res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texto } }] })}\n\n`);
            }
          } catch {}
        }
      }
      if (entradaAnthropic != null || saidaAnthropic != null) {
        usoReal = normalizarUso({ input_tokens: entradaAnthropic ?? 0, output_tokens: saidaAnthropic ?? 0 });
      }
      res.write(eventoUso());
      res.write("data: [DONE]\n\n");
    } else {
      // Repassa linha a linha (sem segurar o stream), capturando o
      // usage do último chunk e o tamanho da saída pra estimativa.
      // O evento {"uso":...} entra logo antes do [DONE] do provedor.
      let resto = "";
      let usoEnviado = false;
      const processarLinha = (linha) => {
        const dados = linha.replace(/^data:\s*/, "").trim();
        if (dados === "[DONE]") {
          if (!usoEnviado) { res.write(eventoUso()); usoEnviado = true; }
          res.write("data: [DONE]\n\n");
          return;
        }
        if (dados) {
          try {
            const parsed = JSON.parse(dados);
            const u = normalizarUso(parsed.usage);
            if (u) usoReal = u;
            const delta = parsed.choices?.[0]?.delta;
            if (typeof delta?.content === "string") charsSaida += delta.content.length;
            if (typeof delta?.reasoning_content === "string") charsSaida += delta.reasoning_content.length;
          } catch {}
        }
        res.write(linha + "\n");
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        resto += decoder.decode(value, { stream: true });
        const linhas = resto.split("\n");
        resto = linhas.pop();
        for (const linha of linhas) processarLinha(linha);
      }
      if (resto) processarLinha(resto);
      if (!usoEnviado) {
        res.write(eventoUso());
        res.write("data: [DONE]\n\n");
      }
    }
    res.end();
  } catch (e) {
    if (!res.headersSent) return res.status(502).json({ error: "rede", message: e.message });
    res.end();
  }
}
