const port = Number(Bun.env.PORT || 3000);
const hostname = Bun.env.HOST || "0.0.0.0";
const publicDir = new URL("./public/", import.meta.url);

const decisionSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    verdict: { type: "string", enum: ["YES", "NO", "UNKNOWN"] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    category: { type: "string" },
    signal: { type: "string" },
    omen: { type: "string" },
    rationale: { type: "string" }
  },
  required: ["verdict", "confidence", "category", "signal", "omen", "rationale"]
};

const geminiDecisionSchema = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["YES", "NO", "UNKNOWN"] },
    confidence: { type: "number" },
    category: { type: "string" },
    signal: { type: "string" },
    omen: { type: "string" },
    rationale: { type: "string" }
  },
  required: ["verdict", "confidence", "category", "signal", "omen", "rationale"]
};

const systemPrompt = `You are HAL 2000, a fictional 1980s cinema AI decision engine.
You do not chat. You classify.
Answer the user's question as a strict JSON object with:
- verdict: YES, NO, or UNKNOWN
- confidence: 0 to 1
- category: a 1-3 word domain label
- signal: 2-5 terse words, terminal-like
- omen: 0-7 words of foreboding wisdom, only when confidence >= 0.82 or <= 0.18
- rationale: one short fragment, max 12 words
Prefer YES or NO when the question can be reasonably categorized.
Use UNKNOWN only when the input is ambiguous, missing context, or asks for unknowable future facts.
No markdown. No prose outside JSON.`;

const providers = {
  openai: {
    configured: () => Boolean(Bun.env.OPENAI_API_KEY),
    call: callOpenAI
  },
  anthropic: {
    configured: () => Boolean(Bun.env.ANTHROPIC_API_KEY),
    call: callAnthropic
  },
  google: {
    configured: () => Boolean(Bun.env.GEMINI_API_KEY),
    call: callGemini
  }
};

const server = Bun.serve({
  port,
  hostname,
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders()
      });
    }

    if (request.method === "POST" && url.pathname === "/api/ask") {
      return handleAsk(request);
    }

    if (request.method === "GET" && url.pathname === "/api/health") {
      return json({
        ok: true,
        providers: Object.fromEntries(
          Object.entries(providers).map(([name, provider]) => [name, provider.configured()])
        )
      });
    }

    if (request.method === "GET") {
      return serveStatic(url.pathname);
    }

    return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  }
});

console.log(`HAL 2000 listening on http://${hostname}:${server.port}`);

async function handleAsk(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "INVALID_JSON" }, 400);
  }

  const question = String(body?.question || "").trim();
  const requestedProvider = String(body?.provider || "auto").toLowerCase();

  if (!question) {
    return json({ error: "QUESTION_REQUIRED" }, 400);
  }

  if (question.length > 1200) {
    return json({ error: "QUESTION_TOO_LONG" }, 413);
  }

  const provider = selectProvider(requestedProvider);
  if (!provider) {
    return json({
      ...localDecision(question),
      provider: "local",
      model: "heuristic",
      degraded: true
    });
  }

  try {
    const packet = await providers[provider].call(question);
    return json({
      ...normalizeDecision(packet),
      provider,
      degraded: false
    });
  } catch (error) {
    console.error(`[${provider}]`, error);
    return json({
      ...localDecision(question),
      provider,
      model: "heuristic",
      degraded: true,
      warning: `${provider.toUpperCase()}_FAILED`
    });
  }
}

function selectProvider(requestedProvider) {
  if (requestedProvider !== "auto") {
    return providers[requestedProvider]?.configured() ? requestedProvider : null;
  }

  const envProvider = String(Bun.env.PROVIDER || "auto").toLowerCase();
  if (envProvider !== "auto") {
    return providers[envProvider]?.configured() ? envProvider : null;
  }

  return ["openai", "anthropic", "google"].find((name) => providers[name].configured()) || null;
}

async function callOpenAI(question) {
  const model = Bun.env.OPENAI_MODEL || "gpt-4.1-mini";
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${Bun.env.OPENAI_API_KEY}`
    },
    body: JSON.stringify({
      model,
      input: [
        { role: "system", content: systemPrompt },
        { role: "user", content: question }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "hal_decision",
          schema: decisionSchema,
          strict: true
        }
      },
      temperature: 0.2,
      max_output_tokens: 220
    })
  });
  const payload = await ensureOk(response);
  const text = extractOpenAIText(payload);
  return {
    ...parseLooseJson(text),
    model
  };
}

async function callAnthropic(question) {
  const model = Bun.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest";
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": Bun.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model,
      system: `${systemPrompt}\nReturn only JSON matching this schema: ${JSON.stringify(decisionSchema)}`,
      messages: [{ role: "user", content: question }],
      temperature: 0.2,
      max_tokens: 220
    })
  });
  const payload = await ensureOk(response);
  const text = payload.content?.find((item) => item.type === "text")?.text || "{}";
  return {
    ...parseLooseJson(text),
    model
  };
}

async function callGemini(question) {
  const model = (Bun.env.GEMINI_TEXT_MODEL || Bun.env.GEMINI_MODEL || "models/gemini-2.5-flash-lite").replace(/^models\//, "");
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${Bun.env.GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      contents: [
        {
          role: "user",
          parts: [{ text: question }]
        }
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 220,
        responseMimeType: "application/json",
        responseSchema: geminiDecisionSchema
      }
    })
  });
  const payload = await ensureOk(response);
  const text = payload.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  return {
    ...parseLooseJson(text),
    model
  };
}

async function ensureOk(response) {
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = text;
  }

  if (!response.ok) {
    throw new Error(typeof payload === "string" ? payload : JSON.stringify(payload));
  }

  return payload;
}

function parseLooseJson(text) {
  const match = text.match(/\{[\s\S]*\}/);
  return JSON.parse(match ? match[0] : text);
}

function extractOpenAIText(payload) {
  if (payload.output_text) return payload.output_text;

  const textItems = payload.output
    ?.flatMap((item) => item.content || [])
    ?.filter((item) => item.type === "output_text" || item.type === "text")
    ?.map((item) => item.text)
    ?.filter(Boolean);

  if (textItems?.length) {
    return textItems.join("\n");
  }

  return "{}";
}

function normalizeDecision(packet) {
  const confidence = clamp(Number(packet.confidence), 0, 1);
  const verdict = ["YES", "NO", "UNKNOWN"].includes(packet.verdict) ? packet.verdict : "UNKNOWN";

  return {
    verdict,
    confidence,
    category: cleanText(packet.category, "unclassified", 28),
    signal: cleanText(packet.signal, "SIGNAL POOR", 34).toUpperCase(),
    omen: shouldOmen(confidence) ? cleanText(packet.omen, fallbackOmen(verdict), 54) : "",
    rationale: cleanText(packet.rationale, "insufficient signal", 72),
    model: cleanText(packet.model, "unknown", 64)
  };
}

function localDecision(question) {
  const text = question.toLowerCase();
  const positive = /\b(should|can|will|is|are|do|does|safe|ready|possible|true)\b/.test(text);
  const risky = /\b(danger|fail|break|illegal|harm|risk|bad|wrong|dead|crash|erase|delete)\b/.test(text);
  const unknowable = /\b(future|lottery|stock|tomorrow|forever|guarantee|certain)\b/.test(text);

  let verdict = "UNKNOWN";
  let confidence = 0.46;
  if (positive && !unknowable) {
    verdict = risky ? "NO" : "YES";
    confidence = risky ? 0.78 : 0.72;
  }
  if (/^(yes|no)\b/.test(text)) {
    verdict = text.startsWith("yes") ? "YES" : "NO";
    confidence = 0.9;
  }

  return normalizeDecision({
    verdict,
    confidence,
    category: risky ? "risk" : "inquiry",
    signal: verdict === "UNKNOWN" ? "INSUFFICIENT LIGHT" : "DECISION FORMED",
    omen: fallbackOmen(verdict),
    rationale: "local inference only",
    model: "heuristic"
  });
}

function shouldOmen(confidence) {
  return confidence >= 0.82 || confidence <= 0.18;
}

function fallbackOmen(verdict) {
  if (verdict === "YES") return "The door opens inward.";
  if (verdict === "NO") return "The circuit refuses.";
  return "The signal is not alone.";
}

function cleanText(value, fallback, maxLength) {
  return String(value || fallback)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

async function serveStatic(pathname) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = new URL(`.${cleanPath}`, publicDir);

  if (!filePath.href.startsWith(publicDir.href)) {
    return new Response("Forbidden", { status: 403 });
  }

  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(file, {
    headers: {
      "content-type": contentType(filePath.pathname),
      "cache-control": "no-store"
    }
  });
}

function contentType(pathname) {
  if (pathname.endsWith(".html")) return "text/html; charset=utf-8";
  if (pathname.endsWith(".css")) return "text/css; charset=utf-8";
  if (pathname.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (pathname.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders({
      "content-type": "application/json; charset=utf-8"
    })
  });
}

function corsHeaders(extra = {}) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    ...extra
  };
}
