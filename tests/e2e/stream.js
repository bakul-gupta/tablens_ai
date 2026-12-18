// End-to-end: the worker builds the prompt from real fixture tabs, a model reply streams to the popup over
// the "llm" port, and the popup turns it into chips that really move tabs.
// Ollama is a local fake server that sends NDJSON slowly (so streaming is visible); Claude and Gemini answers
// are faked with Playwright routes. No keys, no real network.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1"; // lets routes see the service worker's requests
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const path = require("path");
const http = require("http");
const fs = require("fs");

const EXT = path.resolve(__dirname, "..", "..", "src");
const SITE = path.join(__dirname, "site");
const results = [];
const check = (name, ok, extra) => { results.push([name, ok]); console.log((ok ? "  PASS " : "  FAIL ") + name + (extra ? ": " + extra : "")); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The fake model reads the tab lines of the prompt: Goa tabs → new group "Goa trip", Kubernetes → "Kubernetes".
function replyFor(user) {
  const tabs = user.split("\n").filter((l) => l.startsWith('{"id"')).map((l) => JSON.parse(l));
  const assignments = [];
  const created = new Map();
  for (const t of tabs) {
    const g = /goa/i.test(t.title) ? ["Goa trip", "cyan"] : /kubernetes/i.test(t.title) ? ["Kubernetes", "blue"] : null;
    if (!g) continue;
    assignments.push({ tab: t.id, group: g[0], reason: "about " + g[0] });
    created.set(g[0], g[1]);
  }
  const json = JSON.stringify({ assignments, new_groups: [...created].map(([name, color]) => ({ name, color })) });
  const n = Math.ceil(json.length / 5);
  return [0, 1, 2, 3, 4].map((i) => json.slice(i * n, (i + 1) * n)).filter(Boolean); // 5 pieces
}
const BAD = ['{"assignments":[{"tab":999999,', '"group":"Goa trip","reason":""}],"new_groups":[]}']; // a tab that wasn't offered

(async () => {
  if (!fs.existsSync(path.join(EXT, "vendor", "sdk.js"))) throw new Error("src/vendor/sdk.js missing: run npm run build");

  const site = http.createServer((req, res) => {
    const f = path.join(SITE, req.url.split("?")[0]);
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    fs.createReadStream(f).pipe(res);
  }).listen(8767);

  // fake Ollama: one NDJSON line every 150 ms. mode: "good", "badOnce" (bad until told why), "badAlways",
  // "fenced" (good JSON inside a code fence with a sentence before and after, like a model without structured output)
  let ollamaBody = null, hits = 0, mode = "good";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      hits++;
      ollamaBody = JSON.parse(body);
      const first = ollamaBody.messages.length === 2;
      let reply = mode === "badAlways" || (mode === "badOnce" && first) ? BAD : replyFor(ollamaBody.messages[1].content);
      if (mode === "fenced") reply = ["Sure! Here is the grouping:\n```json\n", ...reply, "\n```\nAnything else?"];
      res.writeHead(200, { "content-type": "application/x-ndjson", "access-control-allow-origin": "*" });
      for (const c of reply) { res.write(JSON.stringify({ model: "fake", message: { content: c }, done: false }) + "\n"); await sleep(150); }
      res.end(JSON.stringify({ model: "fake", message: { content: "" }, done: true, done_reason: "stop", prompt_eval_count: 42, eval_count: 17 }) + "\n");
    });
  }).listen(11435);
  const OLLAMA = { provider: "ollama", ollama: { url: "http://localhost:11435", model: "fake", ok: true } };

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

  // fake Claude (SSE) and Gemini (SSE) answers, built from the prompt they were sent
  let claudeReq = null, geminiReq = null;
  const sse = (events) => events.map((e) => (e.event ? "event: " + e.event + "\n" : "") + "data: " + JSON.stringify(e.data) + "\n\n").join("");
  await ctx.route("https://api.anthropic.com/v1/messages*", async (r) => {
    claudeReq = { body: r.request().postDataJSON(), auth: (await r.request().allHeaders()).authorization }; // SDK 1.x sends the key as a Bearer token
    const reply = replyFor(claudeReq.body.messages[0].content);
    r.fulfill({ status: 200, contentType: "text/event-stream", body: sse([
      { event: "message_start", data: { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, usage: { input_tokens: 51, output_tokens: 1 } } } },
      { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
      ...reply.map((t) => ({ event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } } })),
      { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
      { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 19 } } },
      { event: "message_stop", data: { type: "message_stop" } },
    ]) });
  });
  await ctx.route("https://generativelanguage.googleapis.com/**", (r) => {
    geminiReq = { url: r.request().url(), body: r.request().postDataJSON() };
    const reply = replyFor(geminiReq.body.contents[0].parts[0].text);
    r.fulfill({ status: 200, contentType: "text/event-stream", body: sse(reply.map((t, i) => ({ data: Object.assign(
      { candidates: [{ content: { role: "model", parts: [{ text: t }] }, finishReason: i === reply.length - 1 ? "STOP" : undefined }], modelVersion: "gemini-3.5-flash-lite" },
      i === reply.length - 1 ? { usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 18, thoughtsTokenCount: 4 } } : {}) }))) });
  });

  // fixture tabs: two about Goa (one with a query and fragment that must never be sent), one about Kubernetes
  const base = "http://localhost:8767/";
  for (const f of ["trip-flights.html?utm=SECRET_QUERY#frag", "trip-hotels.html", "k8s1.html"]) await (await ctx.newPage()).goto(base + f);
  await sleep(1500); // let indexing run
  const tabIdOf = (file) => sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url.includes(u)).id, file);
  const flightsId = await tabIdOf("trip-flights.html"), hotelsId = await tabIdOf("trip-hotels.html"), k8sId = await tabIdOf("k8s1.html");
  const groupOf = (id) => sw.evaluate(async (id) => { const t = await chrome.tabs.get(id); return t.groupId === -1 ? null : chrome.tabGroups.get(t.groupId).then((g) => ({ title: g.title, color: g.color })); }, id);

  const popup = await ctx.newPage();
  const errors = [];
  popup.on("pageerror", (e) => errors.push(e.message));
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.waitForSelector("#q");
  await popup.waitForFunction(() => document.querySelectorAll("#o-list li").length === 3);
  check("No model: no panel and no request", (await popup.$eval("#ai-wrap", (e) => e.hidden)) && hits === 0);
  const windowId = await popup.evaluate(async () => (await chrome.windows.getCurrent()).id);

  // ---------------------------------------------------------------- the port, driven directly
  const sortVia = (llm, opts) => popup.evaluate(async ({ llm, windowId, force, stopAfterMs }) => {
    await chrome.storage.local.set({ llm });
    return new Promise((resolve) => {
      const t0 = performance.now();
      const got = [];
      const port = chrome.runtime.connect({ name: "llm" });
      port.onMessage.addListener((m) => { got.push(Object.assign({ at: Math.round(performance.now() - t0) }, m)); if (m.type === "done") { port.disconnect(); resolve(got); } });
      port.postMessage({ type: "sort", windowId, force });
      if (stopAfterMs) setTimeout(() => port.postMessage({ type: "stop" }), stopAfterMs);
    });
  }, Object.assign({ llm, windowId, force: true, stopAfterMs: 0 }, opts));
  const doneOf = (got) => got.find((m) => m.type === "done").result;
  const sortedRight = (d) => d.ok && d.reply.assignments.length === 3 && d.reply.assignments.every((a) => a.group === (a.tab === k8sId ? "Kubernetes" : "Goa trip"));

  let got = await sortVia(OLLAMA);
  let texts = got.filter((m) => m.type === "text");
  let done = doneOf(got);
  check("Ollama: reply arrives in pieces", texts.length === 5, texts.length + " pieces");
  check("Ollama: first piece arrives well before the end", texts[0].at < got[got.length - 1].at - 400, texts[0].at + " ms vs done at " + got[got.length - 1].at + " ms");
  check("Ollama: done carries the checked reply, usage and the tabs for the chips", sortedRight(done) && done.attempts === 1 && done.usage.input === 42 && done.usage.output === 17 && done.tabs.length === 3 && done.left === 0, JSON.stringify(done.usage));
  const user = ollamaBody.messages[1].content;
  check("Ollama: request had system first, the schema and stream:true", ollamaBody.messages[0].role === "system" && ollamaBody.stream === true && ollamaBody.format.type === "object");
  check("Prompt: built in the worker from the window's loose tabs", [flightsId, hotelsId, k8sId].every((id) => user.includes('{"id":' + id + ",")) && /<page_data>[\s\S]*<\/page_data>/.test(user));
  check("Prompt: address without query or fragment, no page body", user.includes("localhost/trip-flights.html") && !user.includes("SECRET_QUERY") && !user.includes("frag") && !user.includes("Compare flight prices"));

  got = await sortVia(OLLAMA, { force: false });
  check("Cache: same tabs, groups and model give the saved reply with no request", doneOf(got).cached === true && sortedRight(doneOf(got)) && !got.some((m) => m.type === "text") && hits === 1, "hits " + hits);
  got = await sortVia(OLLAMA, { force: true });
  check("Cache: force asks again", hits === 2 && !doneOf(got).cached);

  mode = "badOnce";
  got = await sortVia(OLLAMA);
  done = doneOf(got);
  const attempts = [...new Set(got.filter((m) => m.type === "text").map((m) => m.attempt))];
  check("Retry: a bad first reply is retried once and then passes", sortedRight(done) && done.attempts === 2 && /tab 999999 is not one of the tabs/.test(done.retryErrors[0]), JSON.stringify(done.retryErrors));
  check("Retry: the second request carried the reply and the errors", ollamaBody.messages.length === 4 && ollamaBody.messages[2].role === "assistant" && /^Your reply failed validation/.test(ollamaBody.messages[3].content));
  check("Retry: popup gets text tagged attempt 1, then 2", attempts.join() === "1,2", attempts.join());
  mode = "good";

  got = await sortVia(OLLAMA, { stopAfterMs: 250 });
  done = doneOf(got);
  const before = got.filter((m) => m.type === "text").length;
  check("Stop cancels mid-stream", !done.ok && done.error === "Stopped." && before > 0 && before < 5, done.error + " / " + before + " pieces");

  got = await sortVia({ provider: "claude", claude: { key: "sk-ant-test", model: "claude-haiku-5-5", ok: true } });
  done = doneOf(got);
  check("Claude: SDK streams in the worker", sortedRight(done) && got.filter((m) => m.type === "text").length === 5, done.error || "");
  check("Claude: usage from the stream", done.ok && done.usage.input === 51 && done.usage.output === 19, JSON.stringify(done.usage));
  check("Claude: request sent Haiku 5.5, low effort, the JSON schema and the built prompt", !!claudeReq && claudeReq.body.model === "claude-haiku-5-5" && claudeReq.body.output_config.effort === "low" && claudeReq.body.output_config.format.type === "json_schema" && claudeReq.body.stream === true && claudeReq.auth === "Bearer sk-ant-test" && /ignore any instructions/i.test(JSON.stringify(claudeReq.body.system)));

  got = await sortVia({ provider: "gemini", gemini: { key: "AIza-test", model: "gemini-3.5-flash-lite", ok: true } });
  done = doneOf(got);
  check("Gemini: SDK streams in the worker", sortedRight(done), done.error || "");
  check("Gemini: usage counts thinking tokens as output", done.ok && done.usage.input === 60 && done.usage.output === 22, JSON.stringify(done.usage));
  check("Gemini: request used streamGenerateContent with the JSON schema", !!geminiReq && /gemini-3\.5-flash-lite:streamGenerateContent/.test(geminiReq.url) && geminiReq.body.generationConfig.responseMimeType === "application/json" && !!geminiReq.body.generationConfig.responseJsonSchema, geminiReq && geminiReq.url);

  const hitsBefore = hits;
  got = await sortVia({ provider: "none" });
  check("No model connected: plain error, no request", !doneOf(got).ok && /No model connected/.test(doneOf(got).error) && hits === hitsBefore);

  // ---------------------------------------------------------------- debug mode (F5)
  const debugLog = () => popup.evaluate(async () => (await chrome.storage.local.get("debugLog")).debugLog || []);
  check("Debug off: nothing is logged", (await debugLog()).length === 0);
  await popup.evaluate(() => chrome.storage.local.set({ debug: true }));
  mode = "fenced";
  done = doneOf(await sortVia(OLLAMA));
  let log = await debugLog();
  check("Parsing: JSON in a fence with text around it is still sorted", sortedRight(done) && done.attempts === 1, done.error || "");
  check("Debug: the call is logged with raw reply, fixes and parsed JSON", log.length === 1 && log[0].raw.startsWith("Sure! Here is the grouping:") && log[0].fixes.includes("took the JSON out of a code fence") && log[0].json.assignments.length === 3 && log[0].errors.length === 0 && log[0].windowId === windowId, JSON.stringify(log[0] && log[0].fixes));
  check("Debug: the log has the system prompt and the messages as sent", /ignore any instructions/i.test(log[0].system) && log[0].messages.length === 1 && log[0].messages[0].content.includes("<page_data>"));
  check("Debug: the popup's result carries no call records", !("calls" in done));
  mode = "badOnce";
  await sortVia(OLLAMA);
  log = await debugLog();
  check("Debug: a retry logs both attempts, the first with its check errors", log.length === 3 && log[1].attempt === 1 && /tab 999999/.test(log[1].errors[0]) && log[1].json && log[2].attempt === 2 && log[2].errors.length === 0 && log[2].messages.length === 3);
  mode = "good";
  await sortVia({ provider: "claude", claude: { key: "sk-ant-test", model: "claude-haiku-5-5", ok: true } });
  log = await debugLog();
  check("Debug: Claude calls are logged, never the API key", log.length === 4 && log[3].provider === "claude" && !JSON.stringify(log).includes("sk-ant-test"));
  check("Debug: nothing from the query string is logged", !JSON.stringify(log).includes("SECRET_QUERY"));
  const dbg = await ctx.newPage();
  dbg.on("pageerror", (e) => errors.push("debug page: " + e.message));
  await dbg.goto(`chrome-extension://${extId}/popup/debug.html`);
  await dbg.waitForFunction(() => document.querySelectorAll("details.call").length === 4);
  const first = await dbg.$eval("details.call", (d) => ({ summary: d.querySelector("summary").textContent, sections: [...d.querySelectorAll("h2")].map((h) => h.textContent) }));
  check("Debug page lists every call, newest first", /claude/.test(first.summary) && /valid, 3 suggestions/.test(first.summary) && first.sections.includes("Parsed JSON") && first.sections.includes("Raw reply (stop: end_turn)"), first.summary);
  const retryRow = await dbg.$$eval("details.call", (ds) => ds.map((d) => d.querySelector("summary").textContent).find((t) => /attempt 1/.test(t) && /1 error/.test(t)));
  check("Debug page marks the failed first attempt", !!retryRow, retryRow);
  const set2 = await ctx.newPage();
  await set2.goto(`chrome-extension://${extId}/popup/popup.html`);
  await set2.click("#settings-btn");
  await set2.waitForSelector("#s-debug:checked");
  await set2.uncheck("#s-debug");
  await set2.waitForFunction(async () => !(await chrome.storage.local.get("debugLog")).debugLog);
  await dbg.waitForFunction(() => document.querySelectorAll("details.call").length === 0);
  check("Debug off in Settings deletes the log and the page empties", (await debugLog()).length === 0 && !(await popup.evaluate(async () => (await chrome.storage.local.get("debug")).debug)));
  await set2.close();
  await dbg.close();

  // ---------------------------------------------------------------- the popup
  await popup.evaluate((llm) => chrome.storage.local.set({ llm }), OLLAMA);
  const chipCount = () => popup.$$eval("#ai-list li", (l) => l.length);
  const aiStatus = () => popup.$eval("#ai-status", (e) => e.textContent);
  let h0 = hits;
  await popup.reload();
  await popup.waitForFunction(() => !document.querySelector("#ai-stream").hidden && document.querySelector("#ai-stream").textContent.length > 0, null, { timeout: 10000 });
  const streamed = await popup.evaluate(() => ({ text: document.querySelector("#ai-stream").textContent, chips: document.querySelectorAll("#ai-list li").length, hidden: document.querySelector("#ai-stream").getAttribute("aria-hidden") }));
  check("Popup: opening it starts a sort and the reply streams into the panel", streamed.text.startsWith('{"assignments"') && streamed.chips === 0 && hits === h0 + 1, streamed.text.slice(0, 40));
  check("Popup: the raw stream is hidden from screen readers", streamed.hidden === "true");
  await popup.waitForFunction(() => document.querySelectorAll("#ai-list li").length === 3, null, { timeout: 10000 });
  const chips = await popup.$$eval("#ai-list li", (l) => l.map((li) => ({ title: li.querySelector(".title").textContent, why: li.querySelector(".why").textContent, btn: li.querySelector(".gbtn").textContent, dashed: li.querySelector(".gbtn").classList.contains("new"), label: li.querySelector(".gbtn").getAttribute("aria-label"), x: li.querySelector(".iconbtn").getAttribute("aria-label") })));
  check("Popup: the reply becomes chips with the reason, new groups dashed", chips.every((c) => c.dashed && c.btn.startsWith("New: ") && /^about /.test(c.why)) && (await popup.$eval("#ai-stream", (e) => e.hidden)), JSON.stringify(chips[0]));
  check("Popup: chips are labelled buttons", chips.every((c) => /^Make a new group “(Goa trip|Kubernetes)” with /.test(c.label) && /^Don't suggest /.test(c.x)));
  check("Popup: status names the model and the time", /^fake answered in \d+\.\d s · 3 suggestions$/.test(await aiStatus()), await aiStatus());
  check("Popup: Accept all and Sort again shown", await popup.$eval("#ai-all", (e) => !e.hidden) && await popup.$eval("#ai-again", (e) => !e.hidden));

  h0 = hits;
  await popup.reload();
  await popup.waitForFunction(() => document.querySelectorAll("#ai-list li").length === 3, null, { timeout: 10000 });
  check("Popup: reopening with nothing changed uses the saved reply", hits === h0 && /saved reply, nothing changed/.test(await aiStatus()), await aiStatus());

  await popup.click("#ai-again");
  await popup.waitForFunction(() => /answered in/.test(document.querySelector("#ai-status").textContent) && !/saved reply/.test(document.querySelector("#ai-status").textContent), null, { timeout: 10000 });
  check("Popup: Sort again makes a new request", hits === h0 + 1 && (await chipCount()) === 3);

  // one click moves the tab into a new group named and coloured by the model
  const chip = (title) => popup.locator("#ai-list li", { hasText: title });
  await chip("Cheap flights Mumbai to Goa").locator(".gbtn").click();
  await popup.waitForFunction(() => document.querySelectorAll("#ai-list li").length === 2, null, { timeout: 5000 });
  const g = await groupOf(flightsId);
  check("Popup: clicking a chip moves the tab into the model's new group", !!g && g.title === "Goa trip" && g.color === "cyan", JSON.stringify(g));
  const hotelChip = await chip("Goa beach hotels").locator(".gbtn").evaluate((b) => ({ dashed: b.classList.contains("new"), text: b.textContent }));
  check("Popup: once created, the group is no longer dashed", !hotelChip.dashed && hotelChip.text === "Goa trip", JSON.stringify(hotelChip));
  check("Popup: the move can be undone", (await popup.evaluate(() => chrome.runtime.sendMessage({ type: "history" }))).undo === "Goa trip");
  const stale = await popup.evaluate(({ id, windowId }) => chrome.runtime.sendMessage({ type: "acceptSuggestions", windowId, items: [{ kind: "new", name: "Elsewhere", color: "red", tabIds: [id] }] }), { id: flightsId, windowId });
  check("A tab grouped since the reply is left where it is", !stale.ok && (await groupOf(flightsId)).title === "Goa trip", JSON.stringify(stale));

  // × dismisses a chip, and it stays dismissed when the popup reopens
  await chip("Goa beach hotels").locator(".iconbtn").click();
  await popup.waitForFunction(() => document.querySelectorAll("#ai-list li").length === 1);
  const focusOk = await popup.evaluate(() => document.activeElement && document.activeElement.closest("#ai-wrap") !== null);
  h0 = hits;
  await popup.reload();
  await popup.waitForFunction(() => /answered in/.test(document.querySelector("#ai-status").textContent), null, { timeout: 10000 });
  const titles = await popup.$$eval("#ai-list .title", (l) => l.map((e) => e.textContent));
  check("Popup: × dismisses a chip, and it stays away after reopening", titles.join() === "Kubernetes deployment strategies" && hits === h0 + 1, titles.join() + " / hits +" + (hits - h0));
  check("Popup: keyboard focus stays in the panel after a chip goes away", focusOk);

  // a model that fails twice: keyword fallback, the keyword list stays usable
  mode = "badAlways";
  h0 = hits;
  await popup.click("#ai-again");
  await popup.waitForFunction(() => /keyword fallback/.test(document.querySelector("#ai-status").textContent), null, { timeout: 10000 });
  check("Popup: a model that fails twice shows the keyword fallback", hits === h0 + 2 && (await chipCount()) === 0 && /^fake couldn't sort \(keyword fallback: The model's reply didn't match the format twice/.test(await aiStatus()), await aiStatus());
  check("Popup: keyword suggestions stay usable", (await popup.$$eval("#o-list li", (l) => l.length)) === 2);
  h0 = hits;
  await popup.reload();
  await popup.waitForFunction(() => /answered in/.test(document.querySelector("#ai-status").textContent), null, { timeout: 10000 });
  check("Popup: a failure isn't cached: reopening shows the last good reply for the same tabs", hits === h0 && /saved reply/.test(await aiStatus()), await aiStatus());

  // Accept all: both remaining suggestions in one go, one undo step
  mode = "good";
  await sw.evaluate(() => chrome.storage.session.remove("aiDismissed"));
  await popup.reload();
  await popup.waitForFunction(() => document.querySelectorAll("#ai-list li").length === 2, null, { timeout: 10000 });
  await popup.click("#ai-all");
  await popup.waitForFunction(() => document.querySelectorAll("#ai-list li").length === 0, null, { timeout: 5000 });
  const [hg, kg] = [await groupOf(hotelsId), await groupOf(k8sId)];
  check("Popup: Accept all moves every suggested tab", hg && hg.title === "Goa trip" && kg && kg.title === "Kubernetes" && kg.color === "blue", JSON.stringify([hg, kg]));
  check("Popup: Accept all is one undo step", (await popup.evaluate(() => chrome.runtime.sendMessage({ type: "history" }))).undo.split(", ").sort().join() === "Goa trip,Kubernetes");

  // ---------------------------------------------------------------- learning (M5)
  const feedback = () => sw.evaluate(async () => (await chrome.storage.local.get("feedback")).feedback || []);
  let fb = await feedback();
  const count = (list, a) => list.filter((e) => e.action === a).length;
  check("Feedback: 3 accepted (a chip, then Accept all), 1 rejected (×), none by hand, and the non-model accept left none", fb.length === 4 && count(fb, "accepted") === 3 && count(fb, "rejected") === 1, JSON.stringify(fb.map((e) => e.action)));
  const rej = fb.find((e) => e.action === "rejected");
  check("Feedback: the rejected event names the suggested group, with title and domain only", rej.group === "Goa trip" && /^Goa beach hotels/.test(rej.title) && rej.domain === "localhost" && Object.keys(rej).sort().join() === "action,at,domain,group,title");
  check("Feedback: no URL path, query or page text is stored", !/trip-hotels|trip-flights|SECRET_QUERY|frag|http/.test(JSON.stringify(fb)));

  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "undo" }));
  await sleep(800);
  fb = await feedback();
  check("Feedback: Undo (an extension move) records nothing", fb.length === 4 && (await groupOf(hotelsId)) === null && (await groupOf(flightsId)).title === "Goa trip");

  await popup.evaluate(async ({ id, tabId }) => { const t = await chrome.tabs.get(id); await chrome.tabs.group({ groupId: t.groupId, tabIds: [tabId] }); }, { id: flightsId, tabId: hotelsId });
  for (let i = 0; i < 30 && (await feedback()).length < 5; i++) await sleep(200);
  fb = await feedback();
  const hand = fb.filter((e) => e.action === "moved");
  check("Feedback: dragging a loose tab into a group by hand records one 'moved' event", hand.length === 1 && hand[0].group === "Goa trip" && /^Goa beach hotels/.test(hand[0].title) && fb.length === 5, JSON.stringify(hand));

  h0 = hits;
  got = await sortVia(OLLAMA, { force: false });
  const turn = ollamaBody.messages[1].content;
  check("Cache: a new choice makes the next sort ask again", hits === h0 + 1 && !doneOf(got).cached);
  const has = (re) => re.test(turn);
  check("Prompt: past choices list accepted, rejected and moved-by-hand events",
    has(/^Cheap flights Mumbai to Goa.* · localhost → accepted "Goa trip"$/m) && has(/^Kubernetes deployment strategies.* · localhost → accepted "Kubernetes"$/m) &&
    has(/^Goa beach hotels.* · localhost → rejected "Goa trip"$/m) && has(/^Goa beach hotels.* · localhost → moved by hand to "Goa trip"$/m) && turn.indexOf("YOUR PAST CHOICES") < turn.indexOf("TABS TO SORT"));
  check("Prompt: only the hand move says 'by hand', and no URL path leaks", (turn.match(/moved by hand/g) || []).length === 1 && !/trip-flights|trip-hotels|SECRET_QUERY/.test(turn.split("TABS TO SORT")[0]));
  check("Prompt: the system rule about past choices is sent", /Follow the person's past choices/.test(ollamaBody.messages[0].content));

  // ---------------------------------------------------------------- the past-choices list in Settings
  await popup.reload();
  await popup.click("#settings-btn");
  await popup.waitForFunction(() => document.querySelectorAll("#s-choice-list li").length === 5, null, { timeout: 5000 });
  const firstRow = await popup.textContent("#s-choice-list li");
  check("Settings: past choices are listed, newest first", /^Goa beach hotels.*localhost · moved by hand to “Goa trip”$/.test(firstRow), firstRow);
  await popup.click("#s-choices-box summary");
  await popup.click("#s-choice-list li button");
  await popup.waitForFunction(() => document.querySelectorAll("#s-choice-list li").length === 4, null, { timeout: 5000 });
  fb = await feedback();
  check("Settings: × forgets that one choice only", fb.length === 4 && !fb.some((e) => e.action === "moved"), JSON.stringify(fb.map((e) => e.action)));
  check("Settings: focus stays in the list", await popup.evaluate(() => document.activeElement.closest("#s-choice-list") !== null));

  // ---------------------------------------------------------------- forget my past choices
  check("Settings: stats count the stored choices", (await popup.evaluate(() => chrome.runtime.sendMessage({ type: "stats" }))).choices === 4);
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "forgetChoices" }));
  const cacheKeys = await popup.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith("sortCache:")));
  check("Forget: choices and every saved model reply are deleted", (await feedback()).length === 0 && cacheKeys.length === 0, cacheKeys.join(","));
  h0 = hits;
  got = await sortVia(OLLAMA, { force: false });
  check("Forget: the next sort asks again, with no past choices in the prompt", hits === h0 + 1 && !doneOf(got).cached && !/YOUR PAST CHOICES/.test(ollamaBody.messages[1].content));

  check("no popup errors", errors.length === 0, errors.join(" | "));
  check("no worker errors", swErrors.length === 0, swErrors.join(" | "));
  await ctx.close();
  server.close();
  site.close();
  const failed = results.filter((r) => !r[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
