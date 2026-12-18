// TL.streamModel with fake SDKs, a fake fetch and the fake provider (no network).
// Run: node tests/providers.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ctx = { console, URL, setTimeout, clearTimeout, AbortController, TextDecoder, TextEncoder };
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["connect.js", "providers.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "llm", f), "utf8"), ctx, { filename: f });
}
const TL = ctx.TL;
const plain = (x) => JSON.parse(JSON.stringify(x)); // values from the vm realm compare cleanly

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const REQ = { system: "Sort tabs.", messages: [{ role: "user", content: "tabs…" }, { role: "assistant", content: "{" }, { role: "user", content: "again" }], schema: { type: "object" } };
const llm = (provider, cfg) => TL.llmSettings({ provider, [provider]: cfg });
const fakeLlm = (cfg) => ({ provider: "fake", fake: cfg }); // not a saved setting, so not via llmSettings
const collect = () => { const parts = []; return { parts, onText: (t) => parts.push(t) }; };
const statusErr = (status) => Object.assign(new Error("HTTP " + status), { status });

// ---------- Claude
function claudeSdk({ events, final, error, seen }) {
  const stream = (params, opts) => {
    seen.params = params; seen.opts = opts;
    return {
      async *[Symbol.asyncIterator]() { for (const e of events) yield e; if (error) throw error; },
      finalMessage: async () => final,
    };
  };
  return { Anthropic: class { constructor(o) { seen.client = o; this.messages = { stream: (p, o2) => { seen.beta = false; return stream(p, o2); } }; this.beta = { messages: { stream: (p, o2) => { seen.beta = true; return stream(p, o2); } } }; } } };
}
const delta = (text) => ({ type: "content_block_delta", delta: { type: "text_delta", text } });
const FINAL = { model: "claude-haiku-5-5", stop_reason: "end_turn", usage: { input_tokens: 120, output_tokens: 30 } };

test("claude: streams text, sends schema + low effort, maps usage", async () => {
  const seen = {};
  const { parts, onText } = collect();
  const r = await TL.streamModel(llm("claude", { key: "k", model: "claude-haiku-5-5" }), REQ, onText, { sdk: claudeSdk({ events: [{ type: "message_start" }, delta('{"a"'), delta(":1}")], final: FINAL, seen }) });
  assert.strictEqual(r.ok, true, r.error);
  assert.deepStrictEqual(parts, ['{"a"', ":1}"]);
  assert.strictEqual(r.text, '{"a":1}');
  assert.deepStrictEqual(plain(r.usage), { input: 120, output: 30 });
  assert.ok(r.firstMs >= 0 && r.ms >= r.firstMs);
  assert.deepStrictEqual(plain(seen.params.output_config), { effort: "low", format: { type: "json_schema", schema: { type: "object" } } });
  assert.strictEqual(seen.params.system, "Sort tabs.");
  assert.strictEqual(seen.beta, false, "Haiku has no server-side fallback");
  assert.strictEqual(seen.client.dangerouslyAllowBrowser, true);
  assert.ok(seen.opts.signal, "the request can be cancelled");
});

test("claude: Opus 5.5 and Sonnet 5.5 use the beta endpoint with fallbacks: default", async () => {
  for (const model of ["claude-opus-5-5", "claude-sonnet-5-5"]) {
    const seen = {};
    await TL.streamModel(llm("claude", { key: "k", model }), REQ, () => {}, { sdk: claudeSdk({ events: [], final: FINAL, seen }) });
    assert.strictEqual(seen.beta, true, model);
    assert.strictEqual(seen.params.fallbacks, "default");
    assert.deepStrictEqual(plain(seen.params.betas), ["server-side-fallback-2026-07-01"]);
  }
});

test("claude: a refusal is a failure with a plain message", async () => {
  const r = await TL.streamModel(llm("claude", { key: "k", model: "claude-haiku-5-5" }), REQ, () => {}, { sdk: claudeSdk({ events: [], final: Object.assign({}, FINAL, { stop_reason: "refusal" }), seen: {} }) });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Claude declined/);
});

test("claude: an error mid-stream keeps the partial text and explains the status", async () => {
  const r = await TL.streamModel(llm("claude", { key: "k", model: "claude-haiku-5-5" }), REQ, () => {}, { sdk: claudeSdk({ events: [delta('{"assign')], error: statusErr(429), seen: {} }) });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.text, '{"assign');
  assert.match(r.error, /too many requests/);
});

test("claude: max_tokens comes back as the stop reason (M3 treats it as invalid)", async () => {
  const r = await TL.streamModel(llm("claude", { key: "k", model: "claude-haiku-5-5" }), REQ, () => {}, { sdk: claudeSdk({ events: [delta("{")], final: Object.assign({}, FINAL, { stop_reason: "max_tokens" }), seen: {} }) });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.stop, "max_tokens");
});

// ---------- Gemini
function geminiSdk({ chunks, seen, error }) {
  return { GoogleGenAI: class { constructor(o) { seen.client = o; this.models = { generateContentStream: async (p) => { seen.params = p; if (error) throw error; return (async function* () { yield* chunks; })(); } }; } } };
}

test("gemini: maps roles, sends the JSON schema, counts thinking tokens as output", async () => {
  const seen = {};
  const { parts, onText } = collect();
  const chunks = [{ text: '{"a"' }, { text: ":1}", modelVersion: "gemini-3.5-flash-lite", candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 20, thoughtsTokenCount: 5 } }];
  const r = await TL.streamModel(llm("gemini", { key: "k", model: "gemini-3.5-flash-lite" }), REQ, onText, { sdk: geminiSdk({ chunks, seen }) });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.text, '{"a":1}');
  assert.deepStrictEqual(parts, ['{"a"', ":1}"]);
  assert.deepStrictEqual(plain(r.usage), { input: 200, output: 25 });
  assert.deepStrictEqual(plain(seen.params.contents.map((c) => c.role)), ["user", "model", "user"]);
  assert.strictEqual(seen.params.config.systemInstruction, "Sort tabs.");
  assert.strictEqual(seen.params.config.responseMimeType, "application/json");
  assert.deepStrictEqual(plain(seen.params.config.responseJsonSchema), { type: "object" });
  assert.ok(seen.params.config.abortSignal);
});

test("gemini: a safety stop is reported as declined; a bad key as rejected", async () => {
  const chunks = [{ text: "", candidates: [{ finishReason: "SAFETY" }] }];
  assert.match((await TL.streamModel(llm("gemini", { key: "k", model: "m" }), REQ, () => {}, { sdk: geminiSdk({ chunks, seen: {} }) })).error, /Gemini declined/);
  assert.match((await TL.streamModel(llm("gemini", { key: "k", model: "m" }), REQ, () => {}, { sdk: geminiSdk({ chunks: [], seen: {}, error: statusErr(400) }) })).error, /Gemini rejected the key/);
});

// ---------- Ollama
function ndjsonFetch(pieces, { status = 200, seen = {} } = {}) {
  return async (url, init) => {
    seen.url = url; seen.body = JSON.parse(init.body); seen.signal = init.signal;
    const enc = new TextEncoder();
    let i = 0;
    return { ok: status === 200, status, body: { getReader: () => ({ read: async () => (i < pieces.length ? { value: enc.encode(pieces[i++]), done: false } : { value: undefined, done: true }) }) } };
  };
}

test("ollama: parses NDJSON split across network chunks", async () => {
  const seen = {};
  const { parts, onText } = collect();
  const lines = [{ message: { content: '{"a"' }, done: false }, { message: { content: ":1}" }, done: false }, { message: { content: "" }, done: true, done_reason: "stop", model: "llama3.2", prompt_eval_count: 90, eval_count: 12 }].map((o) => JSON.stringify(o) + "\n").join("");
  const pieces = [lines.slice(0, 17), lines.slice(17, 60), lines.slice(60)]; // cuts lines mid-object
  const r = await TL.streamModel(llm("ollama", { url: "http://localhost:11434/", model: "llama3.2" }), REQ, onText, { fetch: ndjsonFetch(pieces, { seen }) });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.text, '{"a":1}');
  assert.deepStrictEqual(parts, ['{"a"', ":1}"]);
  assert.deepStrictEqual(plain(r.usage), { input: 90, output: 12 });
  assert.strictEqual(seen.url, "http://localhost:11434/api/chat");
  assert.strictEqual(seen.body.stream, true);
  assert.deepStrictEqual(seen.body.format, { type: "object" });
  assert.deepStrictEqual(seen.body.messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
});

test("ollama: 403 explains OLLAMA_ORIGINS; a reply cut off early is an error", async () => {
  assert.match((await TL.streamModel(llm("ollama", { url: "http://x", model: "m" }), REQ, () => {}, { fetch: ndjsonFetch([], { status: 403 }) })).error, /OLLAMA_ORIGINS/);
  const r = await TL.streamModel(llm("ollama", { url: "http://x", model: "m" }), REQ, () => {}, { fetch: ndjsonFetch([JSON.stringify({ message: { content: "{" }, done: false }) + "\n"]) });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /closed the reply early/);
  assert.strictEqual(r.text, "{");
});

test("ollama: a build without structured output (501) is asked again with the schema in the instructions", async () => {
  const bodies = [];
  const ok = ndjsonFetch([JSON.stringify({ message: { content: "{}" }, done: true, prompt_eval_count: 1, eval_count: 1 }) + "\n"]);
  const fetch = async (url, init) => { bodies.push(JSON.parse(init.body)); return bodies.length === 1 ? { ok: false, status: 501 } : ok(url, init); };
  const r = await TL.streamModel(llm("ollama", { url: "http://x", model: "m" }), REQ, () => {}, { fetch });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(bodies.length, 2);
  assert.deepStrictEqual(bodies[0].format, { type: "object" });
  assert.strictEqual(bodies[1].format, undefined);
  assert.match(bodies[1].messages[0].content, /^Sort tabs\.\n\nReply with JSON only, matching this JSON schema:\n\{"type":"object"\}$/);
});

// ---------- Chrome's built-in model (a fake LanguageModel)
function fakeLM({ chunks = [], error, seen = {} }) {
  return {
    create: async (opts) => {
      seen.create = opts;
      return {
        inputUsage: 900,
        promptStreaming(input, o) { seen.input = input; seen.prompt = o; return (async function* () { for (const c of chunks) yield c; if (error) throw error; })(); },
        destroy() { seen.destroyed = true; },
      };
    },
  };
}

test("chrome: system and earlier turns go in initialPrompts, the last turn is prompted with the schema", async () => {
  const seen = {};
  const { parts, onText } = collect();
  const r = await TL.streamModel(llm("chrome", { ok: true }), REQ, onText, { languageModel: fakeLM({ chunks: ['{"a"', ":1}"], seen }) });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.text, '{"a":1}');
  assert.deepStrictEqual(parts, ['{"a"', ":1}"]);
  assert.deepStrictEqual(plain(seen.create.initialPrompts), [{ role: "system", content: "Sort tabs." }, { role: "user", content: "tabs…" }, { role: "assistant", content: "{" }]);
  assert.deepStrictEqual(plain(seen.create.expectedInputs), [{ type: "text", languages: ["en"] }]);
  assert.strictEqual(seen.input, "again");
  assert.deepStrictEqual(plain(seen.prompt.responseConstraint), { type: "object" });
  assert.ok(seen.prompt.signal, "can be cancelled");
  assert.strictEqual(r.model, "gemini-nano");
  assert.deepStrictEqual(plain(r.usage), { input: 900, output: 0 });
  assert.ok(seen.destroyed, "the session is freed");
});

test("chrome: a missing API or a failing model gives a plain message and frees the session", async () => {
  assert.match((await TL.streamModel(llm("chrome", { ok: true }), REQ, () => {}, { languageModel: null })).error, /doesn't offer a built-in model/);
  const seen = {};
  const quota = Object.assign(new Error("too long"), { name: "QuotaExceededError" });
  const r = await TL.streamModel(llm("chrome", { ok: true }), REQ, () => {}, { languageModel: fakeLM({ chunks: ["{"], error: quota, seen }) });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.text, "{");
  assert.match(r.error, /Too many tabs for Chrome's built-in model/);
  assert.ok(seen.destroyed);
});

// ---------- shared behaviour (fake provider)
test("no provider, or an SDK that isn't built, fail with a plain message", async () => {
  assert.match((await TL.streamModel(TL.llmSettings({}), REQ, () => {})).error, /No model connected/);
  const r = await TL.streamModel(llm("claude", { key: "k", model: "claude-haiku-5-5" }), REQ, () => {}, { sdk: null });
  assert.match(r.error, /npm run build/);
});

test("timeout stops a slow model and says how long it waited", async () => {
  const r = await TL.streamModel(fakeLlm({ chunks: ["a", "b", "c"], delayMs: 40 }), REQ, () => {}, { timeoutMs: 60 });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /took longer than/);
  assert.ok(r.text.length >= 1 && r.text.length < 3, "kept what arrived: " + r.text);
});

test("the caller can cancel", async () => {
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(new Error("stopped")), 30);
  const r = await TL.streamModel(fakeLlm({ chunks: ["a", "b", "c", "d"], delayMs: 20 }), Object.assign({}, REQ, { signal: ctl.signal }), () => {});
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, "Stopped.");
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log("  ok  " + name); }
    catch (e) { console.error("  FAIL " + name + "\n       " + e.message); process.exitCode = 1; }
  }
  console.log("\n" + passed + " passed");
})();
