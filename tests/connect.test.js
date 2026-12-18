// Provider settings and the connection check, with fake SDKs and a fake fetch (no network).
// Run: node tests/connect.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ctx = { console, URL };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "llm", "connect.js"), "utf8"), ctx, { filename: "connect.js" });
const TL = ctx.TL;

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const KEY = "sk-secret-123";
const fail = (status) => { const e = new Error("HTTP " + status); e.status = status; return e; };
function fakeSdk({ claudeError, geminiError, geminiModels = [] } = {}) {
  return {
    Anthropic: class {
      constructor(o) { assert.strictEqual(o.dangerouslyAllowBrowser, true); this.models = { list: async () => { if (claudeError) throw claudeError; return { data: [] }; } }; }
    },
    GoogleGenAI: class {
      constructor() {
        this.models = { list: async () => { if (geminiError) throw geminiError; return { async *[Symbol.asyncIterator]() { yield* geminiModels; } }; } };
      }
    },
  };
}
const fakeFetch = (res) => async () => { if (res instanceof Error) throw res; return { ok: res.status === 200, status: res.status, json: async () => res.body }; };
const noKeyLeak = (r) => assert.ok(!JSON.stringify(r).includes(KEY), "the key must never appear in a result");

test("defaults: Haiku 5.5 and Gemini 3.5 Flash-Lite, nothing connected", () => {
  const s = TL.llmSettings(undefined);
  assert.strictEqual(s.provider, "none");
  assert.strictEqual(s.claude.model, "claude-haiku-5-5");
  assert.strictEqual(s.gemini.model, "gemini-3.5-flash-lite");
  assert.strictEqual(s.ollama.url, "http://localhost:11434");
});

test("saved settings merge over defaults per provider", () => {
  const s = TL.llmSettings({ provider: "claude", claude: { key: "k" } });
  assert.strictEqual(s.claude.key, "k");
  assert.strictEqual(s.claude.model, "claude-haiku-5-5");
  assert.strictEqual(s.gemini.model, "gemini-3.5-flash-lite");
});

test("claude: no key is caught before any request", async () => {
  const r = await TL.checkProvider("claude", { key: "" }, { sdk: fakeSdk({ claudeError: new Error("must not be called") }) });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Paste your Claude API key/);
});

test("claude: good key returns the fixed model menu", async () => {
  const r = await TL.checkProvider("claude", { key: KEY }, { sdk: fakeSdk() });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(Array.from(r.models, (m) => m.id), ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]);
});

test("claude: 401 says the key was rejected, without echoing it", async () => {
  const r = await TL.checkProvider("claude", { key: KEY }, { sdk: fakeSdk({ claudeError: fail(401) }) });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /Claude rejected the key/);
  noKeyLeak(r);
});

test("claude: 429 and no network give actionable messages", async () => {
  assert.match((await TL.checkProvider("claude", { key: KEY }, { sdk: fakeSdk({ claudeError: fail(429) }) })).error, /too many requests/);
  assert.match((await TL.checkProvider("claude", { key: KEY }, { sdk: fakeSdk({ claudeError: new TypeError("Failed to fetch") }) })).error, /Can't reach Claude/);
});

test("gemini: lists only Gemini models that can generate content", async () => {
  const geminiModels = [
    { name: "models/gemini-3.5-flash-lite", displayName: "Gemini 3.5 Flash-Lite", supportedActions: ["generateContent", "countTokens"] },
    { name: "models/gemini-embedding-001", supportedActions: ["embedContent"] },
    { name: "models/imagen-4", supportedActions: ["predict"] },
  ];
  const r = await TL.checkProvider("gemini", { key: KEY }, { sdk: fakeSdk({ geminiModels }) });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(Array.from(r.models, (m) => m.id), ["gemini-3.5-flash-lite"]);
});

test("gemini: an invalid key (Google answers 400) says the key was rejected", async () => {
  const r = await TL.checkProvider("gemini", { key: KEY }, { sdk: fakeSdk({ geminiError: fail(400) }) });
  assert.match(r.error, /Gemini rejected the key/);
  noKeyLeak(r);
});

test("ollama: installed models fill the menu", async () => {
  const r = await TL.checkProvider("ollama", { url: "http://localhost:11434/" }, { fetch: fakeFetch({ status: 200, body: { models: [{ name: "llama3.2:latest" }, { name: "qwen3:8b" }] } }) });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(Array.from(r.models, (m) => m.id), ["llama3.2:latest", "qwen3:8b"]);
});

test("ollama: 403 explains OLLAMA_ORIGINS", async () => {
  const r = await TL.checkProvider("ollama", { url: "http://localhost:11434" }, { fetch: fakeFetch({ status: 403 }) });
  assert.match(r.error, /OLLAMA_ORIGINS=chrome-extension:\/\/\*/);
});

test("ollama: not running, no models, bad address", async () => {
  assert.match((await TL.checkProvider("ollama", { url: "http://localhost:11434" }, { fetch: fakeFetch(new TypeError("Failed to fetch")) })).error, /Can't reach Ollama/);
  assert.match((await TL.checkProvider("ollama", { url: "http://localhost:11434" }, { fetch: fakeFetch({ status: 200, body: { models: [] } }) })).error, /ollama pull/);
  assert.match((await TL.checkProvider("ollama", { url: "localhost:11434" }, { fetch: fakeFetch({ status: 200, body: {} }) })).error, /must start with http/);
});

test("chrome: no key, Gemini Nano, nothing connected by default", () => {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(TL.llmSettings(undefined).chrome)), { model: "gemini-nano", ok: false });
});

const lmFake = (state, seen = {}) => ({
  availability: async (o) => { seen.opts = o; return state; },
  create: async (o) => { seen.created = true; o.monitor({ addEventListener: (ev, fn) => { seen.event = ev; fn({ loaded: 0.5 }); fn({ loaded: 1 }); } }); return { destroy() { seen.destroyed = true; } }; },
});

test("chrome: available is connected without downloading", async () => {
  const seen = {};
  const r = await TL.checkProvider("chrome", {}, { languageModel: lmFake("available", seen) });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.models[0].id, "gemini-nano");
  assert.ok(!seen.created);
  assert.strictEqual(seen.opts.expectedInputs[0].languages[0], "en");
});

test("chrome: downloadable starts the download, reports progress, then connects", async () => {
  const seen = {};
  const progress = [];
  const r = await TL.checkProvider("chrome", {}, { languageModel: lmFake("downloadable", seen), onProgress: (f) => progress.push(f) });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(seen.event, "downloadprogress");
  assert.deepStrictEqual(progress, [0.5, 1]);
  assert.ok(seen.destroyed);
});

test("chrome: unavailable, no API, and a download without a click explain what to do", async () => {
  assert.match((await TL.checkProvider("chrome", {}, { languageModel: lmFake("unavailable") })).error, /can't run Chrome's built-in model/);
  assert.match((await TL.checkProvider("chrome", {}, { languageModel: null })).error, /doesn't offer a built-in model/);
  const noClick = { availability: async () => "downloadable", create: async () => { throw Object.assign(new Error("x"), { name: "NotAllowedError" }); } };
  assert.match((await TL.checkProvider("chrome", {}, { languageModel: noClick })).error, /needs a click/);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log("  ok  " + name); }
    catch (e) { console.error("  FAIL " + name + "\n       " + e.message); process.exitCode = 1; }
  }
  console.log("\n" + passed + " passed");
})();
