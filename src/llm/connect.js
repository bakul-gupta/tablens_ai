// TabLens AI: model providers, their settings and the "is it connected?" check.
// Classic script on the shared TL namespace. Needs globalThis.TLSDK (src/vendor/sdk.js)
// for Claude and Gemini; Ollama is plain fetch to its local REST API.
(function (g) {
  const TL = (g.TL = g.TL || {});

  // Model menus. Claude's is fixed (models.list returns every model, old ones too);
  // Gemini's and Ollama's are filled from the provider after a successful check.
  const PROVIDERS = {
    claude: {
      label: "Claude",
      keyUrl: "https://platform.claude.com/keys/api-keys",
      models: [
        { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (fast, cheapest)" },
        { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
        { id: "claude-opus-5-5", label: "Claude Opus 5.5 (best, costs most)" },
      ],
    },
    gemini: {
      label: "Gemini",
      keyUrl: "https://aistudio.google.com/apikey",
      models: [{ id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" }],
    },
    ollama: {
      label: "Ollama",
      models: [],
    },
    // Chrome's Prompt API: Gemini Nano on this computer. No key, no account, nothing leaves the device.
    chrome: {
      label: "Chrome's built-in model",
      models: [{ id: "gemini-nano", label: "Gemini Nano (on this computer)" }],
    },
  };

  // Told to every LanguageModel call, so Chrome knows the language it must handle.
  const CHROME_LM_OPTS = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

  const DEFAULT_LLM = {
    provider: "none", // none | claude | gemini | ollama | chrome
    claude: { key: "", model: "claude-haiku-5-5", ok: false },
    gemini: { key: "", model: "gemini-3.5-flash-lite", ok: false },
    ollama: { url: "http://localhost:11434", model: "", ok: false },
    chrome: { model: "gemini-nano", ok: false },
  };

  function withDefaults(saved) {
    const s = saved || {};
    const out = { provider: s.provider || DEFAULT_LLM.provider };
    for (const p of Object.keys(PROVIDERS)) out[p] = Object.assign({}, DEFAULT_LLM[p], s[p] || {});
    return out;
  }

  // One cheap call that proves the settings work. Listing models costs no tokens.
  // Returns { ok: true, models: [{id,label}] } or { ok: false, error }.
  // deps.onProgress(fraction) reports the download of Chrome's built-in model.
  async function check(provider, cfg, deps) {
    const sdk = (deps && deps.sdk) || g.TLSDK;
    const fetchFn = (deps && deps.fetch) || ((...a) => g.fetch(...a));
    try {
      if (provider === "claude") {
        if (!cfg.key) return { ok: false, error: "Paste your Claude API key first." };
        const client = new sdk.Anthropic({ apiKey: cfg.key, dangerouslyAllowBrowser: true, maxRetries: 0 });
        await client.models.list({ limit: 1 });
        return { ok: true, models: PROVIDERS.claude.models };
      }
      if (provider === "gemini") {
        if (!cfg.key) return { ok: false, error: "Paste your Gemini API key first." };
        const ai = new sdk.GoogleGenAI({ apiKey: cfg.key });
        const models = [];
        for await (const m of await ai.models.list()) {
          const id = (m.name || "").replace(/^models\//, "");
          if (/^gemini-/.test(id) && (m.supportedActions || []).includes("generateContent")) models.push({ id, label: m.displayName || id });
        }
        return { ok: true, models: models.length ? models : PROVIDERS.gemini.models };
      }
      if (provider === "ollama") {
        const base = (cfg.url || "").replace(/\/+$/, "");
        if (!/^https?:\/\//.test(base)) return { ok: false, error: "The Ollama address must start with http:// or https://" };
        const r = await fetchFn(base + "/api/tags");
        if (!r.ok) throw { status: r.status };
        const { models = [] } = await r.json();
        if (!models.length) return { ok: false, error: "Ollama is running but has no models. Run: ollama pull llama3.2" };
        return { ok: true, models: models.map((m) => ({ id: m.name, label: m.name })) };
      }
      if (provider === "chrome") {
        const LM = (deps && deps.languageModel) || g.LanguageModel;
        if (!LM) return { ok: false, error: "This Chrome doesn't offer a built-in model to extensions. Update Chrome, or pick another provider." };
        const a = await LM.availability(CHROME_LM_OPTS);
        if (a === "unavailable") return { ok: false, error: "This computer can't run Chrome's built-in model (it needs more memory or a GPU, and free disk space). Pick another provider." };
        if (a !== "available") { // downloadable | downloading: create() starts the download and needs this click
          const s = await LM.create(Object.assign({
            monitor(m) { m.addEventListener("downloadprogress", (e) => deps && deps.onProgress && deps.onProgress(e.loaded)); },
          }, CHROME_LM_OPTS));
          s.destroy();
        }
        return { ok: true, models: PROVIDERS.chrome.models };
      }
      return { ok: false, error: "Pick a provider." };
    } catch (e) {
      return { ok: false, error: explain(provider, e) };
    }
  }

  // Turn an SDK or fetch failure into one line a user can act on. Never echoes the key.
  function explain(provider, e) {
    const status = e && (e.status || (e.error && e.error.status));
    if (provider === "ollama") {
      if (status === 403) return "Ollama refused the extension. Quit Ollama and start it with: OLLAMA_ORIGINS=chrome-extension://* ollama serve";
      if (status) return "Ollama answered with error " + status + ".";
      return "Can't reach Ollama. Is it running? Start it with: OLLAMA_ORIGINS=chrome-extension://* ollama serve";
    }
    if (provider === "chrome") {
      if (e && e.name === "NotAllowedError") return "Chrome needs a click to download its built-in model. Open Settings and press Save and check.";
      if (e && e.name === "QuotaExceededError") return "Too many tabs for Chrome's built-in model at once.";
      return "Chrome's built-in model failed" + (e && e.message ? ": " + e.message : ".");
    }
    const name = PROVIDERS[provider] ? PROVIDERS[provider].label : provider;
    if (status === 400 && provider === "gemini") return "Gemini rejected the key. Check it and paste it again.";
    if (status === 401) return name + " rejected the key. Check it and paste it again.";
    if (status === 403) return "This " + name + " key isn't allowed to use the API.";
    if (status === 429) return name + " says too many requests. Wait a minute and try again.";
    if (status >= 500) return name + " is having trouble (error " + status + "). Try again later.";
    if (status) return name + " answered with error " + status + ".";
    return "Can't reach " + name + ". Check your internet connection.";
  }

  TL.PROVIDERS = PROVIDERS;
  TL.CHROME_LM_OPTS = CHROME_LM_OPTS;
  TL.llmSettings = withDefaults;
  TL.checkProvider = check;
  TL.explainProviderError = explain;
})(globalThis);
