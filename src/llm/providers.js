// TabLens AI: one streaming call to the chosen model. Classic script on the TL namespace.
// Needs TL.explainProviderError (connect.js) and, for Claude and Gemini, globalThis.TLSDK (vendor/sdk.js).
// Chrome's built-in model uses globalThis.LanguageModel (the Prompt API).
//
// TL.streamModel(llm, req, onText, deps) → Promise<result>
//   llm:    the saved settings (TL.llmSettings); llm.provider picks the model
//   req:    { system, messages: [{ role: "user"|"assistant", content }], schema, maxTokens, signal }
//   onText: called with each piece of reply text as it arrives
//   result: { ok: true, text, model, usage: { input, output }, firstMs, ms, stop }
//        or { ok: false, error, text, ms }   (text = whatever arrived before the failure)
(function (g) {
  const TL = (g.TL = g.TL || {});

  const TIMEOUT_MS = 20000;
  const OLLAMA_TIMEOUT_MS = 60000; // a local model loading cold took 26 s on an M-series Mac; also Chrome's built-in one
  const MAX_TOKENS = 4096;
  // Server-side refusal fallback exists for these; Haiku 5.5 has none.
  const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

  async function claude(cfg, req, emit, sdk) {
    const client = new sdk.Anthropic({ apiKey: cfg.key, dangerouslyAllowBrowser: true });
    const params = {
      model: cfg.model,
      max_tokens: req.maxTokens || MAX_TOKENS,
      system: req.system,
      messages: req.messages,
      output_config: { effort: "low", format: req.schema ? { type: "json_schema", schema: req.schema } : undefined },
    };
    const useFallback = FALLBACK_MODELS.has(cfg.model);
    const stream = useFallback
      ? client.beta.messages.stream(Object.assign(params, { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }), { signal: req.signal })
      : client.messages.stream(params, { signal: req.signal });
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") emit(ev.delta.text);
    }
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw { refused: true };
    return { model: msg.model, stop: msg.stop_reason, usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens } };
  }

  async function gemini(cfg, req, emit, sdk) {
    const ai = new sdk.GoogleGenAI({ apiKey: cfg.key });
    const stream = await ai.models.generateContentStream({
      model: cfg.model,
      contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      config: {
        systemInstruction: req.system,
        maxOutputTokens: req.maxTokens || MAX_TOKENS,
        responseMimeType: req.schema ? "application/json" : undefined,
        responseJsonSchema: req.schema,
        abortSignal: req.signal,
      },
    });
    let last = null;
    for await (const chunk of stream) {
      const t = chunk.text;
      if (t) emit(t);
      last = chunk;
    }
    const u = (last && last.usageMetadata) || {};
    const c = last && last.candidates && last.candidates[0];
    const stop = c && c.finishReason;
    if (stop === "SAFETY" || stop === "PROHIBITED_CONTENT") throw { refused: true };
    // Thinking tokens are billed as output.
    return { model: (last && last.modelVersion) || cfg.model, stop, usage: { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) } };
  }

  async function ollama(cfg, req, emit, _sdk, fetchFn) {
    const send = (format, system) => fetchFn(cfg.url.replace(/\/+$/, "") + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: cfg.model,
        stream: true,
        format,
        options: { num_predict: req.maxTokens || MAX_TOKENS },
        messages: [{ role: "system", content: system }].concat(req.messages),
      }),
      signal: req.signal,
    });
    let r = await send(req.schema, req.system);
    // Some Ollama builds lack structured output and answer 501: ask again with the schema in the
    // instructions instead. The reply is still checked (validate.js), so nothing unchecked gets through.
    if (r.status === 501 && req.schema) r = await send(undefined, req.system + "\n\nReply with JSON only, matching this JSON schema:\n" + JSON.stringify(req.schema));
    if (!r.ok) throw { status: r.status };
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let end = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) { // NDJSON: one object per line
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const o = JSON.parse(line);
        if (o.error) throw { message: o.error };
        if (o.message && o.message.content) emit(o.message.content);
        if (o.done) end = o;
      }
      if (done) break;
    }
    if (!end) throw { message: "Ollama closed the reply early." };
    return { model: end.model || cfg.model, stop: end.done_reason, usage: { input: end.prompt_eval_count || 0, output: end.eval_count || 0 } };
  }

  // Chrome's built-in Gemini Nano. One session per request: the system prompt and any earlier turns
  // (the retry, M3) go in initialPrompts, the last user turn is prompted with the schema as a constraint.
  async function builtin(cfg, req, emit, _sdk, _fetch, LM) {
    if (!LM) throw { message: "This Chrome doesn't offer a built-in model to extensions. Update Chrome, or pick another provider." };
    const session = await LM.create(Object.assign({
      signal: req.signal,
      initialPrompts: [{ role: "system", content: req.system }].concat(req.messages.slice(0, -1)),
    }, TL.CHROME_LM_OPTS));
    try {
      const last = req.messages[req.messages.length - 1];
      for await (const chunk of session.promptStreaming(last.content, { responseConstraint: req.schema, signal: req.signal })) emit(chunk);
      return { model: cfg.model, stop: "end", usage: { input: session.inputUsage || 0, output: 0 } }; // the API reports no output count
    } finally {
      session.destroy();
    }
  }

  // For tests: replays cfg.chunks (or the next of cfg.replies, one per call), or fails with cfg.fail.
  // Records each request's messages in cfg.calls when given.
  async function fake(cfg, req, emit) {
    if (cfg.calls) cfg.calls.push(req.messages.map((m) => Object.assign({}, m)));
    const chunks = cfg.replies ? [cfg.replies.shift()] : cfg.chunks || [];
    for (const c of chunks) {
      if (req.signal && req.signal.aborted) throw req.signal.reason;
      await new Promise((r) => setTimeout(r, cfg.delayMs || 0));
      emit(c);
    }
    if (cfg.fail) throw cfg.fail;
    return { model: "fake", stop: "end", usage: { input: 0, output: 0 } };
  }

  const RUN = { claude, gemini, ollama, chrome: builtin, fake };

  async function streamModel(llm, req, onText, deps) {
    const p = llm && llm.provider;
    const cfg = llm && llm[p];
    const t0 = Date.now();
    let text = "";
    let firstMs = null;
    const emit = (t) => {
      if (firstMs === null) firstMs = Date.now() - t0;
      text += t;
      onText(t);
    };
    if (!RUN[p] || !cfg) return { ok: false, error: "No model connected.", text, ms: 0 };

    // One signal for the caller's cancel and our timeout.
    const ctl = new AbortController();
    const limit = (deps && deps.timeoutMs) || (p === "ollama" || p === "chrome" ? OLLAMA_TIMEOUT_MS : TIMEOUT_MS);
    const timer = setTimeout(() => ctl.abort(new Error("timeout")), limit);
    if (req.signal) req.signal.addEventListener("abort", () => ctl.abort(req.signal.reason), { once: true });
    try {
      const sdk = (deps && deps.sdk) || g.TLSDK;
      if ((p === "claude" || p === "gemini") && !sdk) throw { message: "The model libraries are missing. Run npm run build, then reload the extension." };
      const fetchFn = (deps && deps.fetch) || ((...a) => g.fetch(...a));
      const lm = (deps && deps.languageModel) || g.LanguageModel;
      const r = await RUN[p](cfg, Object.assign({}, req, { signal: ctl.signal }), emit, sdk, fetchFn, lm);
      return Object.assign({ ok: true, text, firstMs, ms: Date.now() - t0 }, r);
    } catch (e) {
      return { ok: false, error: describe(p, e, ctl.signal, limit), text, ms: Date.now() - t0 };
    } finally {
      clearTimeout(timer);
    }
  }

  function describe(p, e, signal, limit) {
    const name = TL.PROVIDERS && TL.PROVIDERS[p] ? TL.PROVIDERS[p].label : "The model";
    if (signal.aborted) return signal.reason && signal.reason.message === "timeout" ? name + " took longer than " + Math.round(limit / 1000) + " s." : "Stopped.";
    if (e && e.refused) return name + " declined to sort these tabs.";
    if (e && e.constructor === Object && !e.status && e.message) return e.message; // our own plain-object errors
    return TL.explainProviderError ? TL.explainProviderError(p, e) : String(e && e.message);
  }

  TL.streamModel = streamModel;
})(globalThis);
