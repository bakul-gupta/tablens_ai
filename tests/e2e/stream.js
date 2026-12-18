// End-to-end: a model reply streams from the service worker to the popup over the "llm" port.
// Ollama is a local fake server that sends NDJSON slowly (so streaming is visible in the timings);
// Claude and Gemini answers are faked with Playwright routes. No keys, no real network.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1"; // lets routes see the service worker's requests
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const path = require("path");
const http = require("http");
const fs = require("fs");

const EXT = path.resolve(__dirname, "..", "..", "src");
const results = [];
const check = (name, ok, extra) => { results.push([name, ok]); console.log((ok ? "  PASS " : "  FAIL ") + name + (extra ? ": " + extra : "")); };
const REPLY = ['{"assignments":', '[{"tab":1,', '"group":"Goa trip",', '"reason":"hotel in Goa"}],', '"new_groups":[]}'];
const REQ = { system: "Sort tabs.", messages: [{ role: "user", content: "1. Taj Exotica Goa" }], schema: { type: "object" } };

(async () => {
  if (!fs.existsSync(path.join(EXT, "vendor", "sdk.js"))) throw new Error("src/vendor/sdk.js missing: run npm run build");

  // fake Ollama: one NDJSON line every 150 ms
  let ollamaBody = null;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      ollamaBody = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/x-ndjson", "access-control-allow-origin": "*" });
      for (const c of REPLY) { res.write(JSON.stringify({ model: "fake", message: { content: c }, done: false }) + "\n"); await new Promise((r) => setTimeout(r, 150)); }
      res.end(JSON.stringify({ model: "fake", message: { content: "" }, done: true, done_reason: "stop", prompt_eval_count: 42, eval_count: 17 }) + "\n");
    });
  }).listen(11435);

  const ctx = await chromium.launchPersistentContext("/tmp/tablens-ai-stream-" + Date.now(), {
    executablePath: process.env.CHROME_PATH || undefined,
    headless: true,
    args: ["--headless=new", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-sandbox"],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 10000 });
  const extId = sw.url().split("/")[2];
  const swErrors = [];
  sw.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") swErrors.push(m.text()); });
  check("SDK bundle loads in the service worker", await sw.evaluate(() => !!(self.TLSDK && self.TLSDK.Anthropic && self.TLSDK.GoogleGenAI)));

  // fake Claude (SSE) and Gemini (SSE) answers
  let claudeReq = null, geminiReq = null;
  const sse = (events) => events.map((e) => (e.event ? "event: " + e.event + "\n" : "") + "data: " + JSON.stringify(e.data) + "\n\n").join("");
  await ctx.route("https://api.anthropic.com/v1/messages*", async (r) => {
    claudeReq = { body: r.request().postDataJSON(), auth: (await r.request().allHeaders()).authorization }; // SDK 1.x sends the key as a Bearer token
    r.fulfill({ status: 200, contentType: "text/event-stream", body: sse([
      { event: "message_start", data: { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, usage: { input_tokens: 51, output_tokens: 1 } } } },
      { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
      ...REPLY.map((t) => ({ event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } } })),
      { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
      { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 19 } } },
      { event: "message_stop", data: { type: "message_stop" } },
    ]) });
  });
  await ctx.route("https://generativelanguage.googleapis.com/**", (r) => {
    geminiReq = { url: r.request().url(), body: r.request().postDataJSON() };
    r.fulfill({ status: 200, contentType: "text/event-stream", body: sse(REPLY.map((t, i) => ({ data: Object.assign(
      { candidates: [{ content: { role: "model", parts: [{ text: t }] }, finishReason: i === REPLY.length - 1 ? "STOP" : undefined }], modelVersion: "gemini-3.5-flash-lite" },
      i === REPLY.length - 1 ? { usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 18, thoughtsTokenCount: 4 } } : {}) }))) });
  });

  const popup = await ctx.newPage();
  const errors = [];
  popup.on("pageerror", (e) => errors.push(e.message));
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.waitForSelector("#q");

  // Runs one request over the port from the popup; returns the messages with arrival times.
  const run = (llm, stopAfterMs) => popup.evaluate(async ({ llm, req, stopAfterMs }) => {
    await chrome.storage.local.set({ llm });
    return new Promise((resolve) => {
      const t0 = performance.now();
      const got = [];
      const port = chrome.runtime.connect({ name: "llm" });
      port.onMessage.addListener((m) => { got.push(Object.assign({ at: Math.round(performance.now() - t0) }, m)); if (m.type === "done") { port.disconnect(); resolve(got); } });
      port.postMessage({ type: "run", req });
      if (stopAfterMs) setTimeout(() => port.postMessage({ type: "stop" }), stopAfterMs);
    });
  }, { llm, req: REQ, stopAfterMs });

  // Ollama: real streaming
  let got = await run({ provider: "ollama", ollama: { url: "http://localhost:11435", model: "fake", ok: true } });
  let texts = got.filter((m) => m.type === "text");
  let done = got.find((m) => m.type === "done").result;
  check("Ollama: reply arrives in pieces", texts.length === REPLY.length, texts.length + " pieces");
  check("Ollama: first piece arrives well before the end", texts[0].at < got[got.length - 1].at - 400, texts[0].at + " ms vs done at " + got[got.length - 1].at + " ms");
  check("Ollama: done carries the full text and usage", done.ok && done.text === REPLY.join("") && done.usage.input === 42 && done.usage.output === 17, JSON.stringify(done.usage));
  check("Ollama: request had system first, the schema and stream:true", ollamaBody.messages[0].role === "system" && ollamaBody.stream === true && ollamaBody.format.type === "object");

  // Stop mid-stream
  got = await run({ provider: "ollama", ollama: { url: "http://localhost:11435", model: "fake", ok: true } }, 250);
  done = got.find((m) => m.type === "done").result;
  check("Stop cancels mid-stream and keeps what arrived", !done.ok && done.error === "Stopped." && done.text.length > 0 && done.text.length < REPLY.join("").length, done.error + " / " + done.text.length + " chars");

  // Claude through the real SDK in the service worker
  got = await run({ provider: "claude", claude: { key: "sk-ant-test", model: "claude-haiku-5-5", ok: true } });
  done = got.find((m) => m.type === "done").result;
  check("Claude: SDK streams in the worker", done.ok && done.text === REPLY.join("") && got.filter((m) => m.type === "text").length === REPLY.length, done.error || "");
  check("Claude: usage from the stream", done.ok && done.usage.input === 51 && done.usage.output === 19, JSON.stringify(done.usage));
  check("Claude: request sent Haiku 5.5, low effort and the JSON schema", !!claudeReq && claudeReq.body.model === "claude-haiku-5-5" && claudeReq.body.output_config.effort === "low" && claudeReq.body.output_config.format.type === "json_schema" && claudeReq.body.stream === true && claudeReq.auth === "Bearer sk-ant-test", JSON.stringify(claudeReq && claudeReq.body));

  // Gemini through the real SDK in the service worker
  got = await run({ provider: "gemini", gemini: { key: "AIza-test", model: "gemini-3.5-flash-lite", ok: true } });
  done = got.find((m) => m.type === "done").result;
  check("Gemini: SDK streams in the worker", done.ok && done.text === REPLY.join(""), done.error || "");
  check("Gemini: usage counts thinking tokens as output", done.ok && done.usage.input === 60 && done.usage.output === 22, JSON.stringify(done.usage));
  check("Gemini: request used streamGenerateContent with the JSON schema", !!geminiReq && /gemini-3\.5-flash-lite:streamGenerateContent/.test(geminiReq.url) && geminiReq.body.generationConfig.responseMimeType === "application/json" && !!geminiReq.body.generationConfig.responseJsonSchema, geminiReq && geminiReq.url);

  // No model
  got = await run({ provider: "none" });
  done = got.find((m) => m.type === "done").result;
  check("No model connected: plain error, no request", !done.ok && /No model connected/.test(done.error));

  check("no popup errors", errors.length === 0, errors.join(" | "));
  check("no worker errors", swErrors.length === 0, swErrors.join(" | "));
  await ctx.close();
  server.close();
  const failed = results.filter((r) => !r[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
