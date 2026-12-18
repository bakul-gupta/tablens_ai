// End-to-end: Settings → Model. Loads the unpacked extension (after `npm run build`), drives the
// settings page and fakes the providers' HTTP answers with Playwright routes, so it needs no keys or network.
// Set REAL_NETWORK=1 to let the requests through instead (junk keys only: expects "rejected the key").
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const path = require("path");
const fs = require("fs");

const EXT = path.resolve(__dirname, "..", "..", "src");
const results = [];
const check = (name, ok, extra) => { results.push([name, ok]); console.log((ok ? "  PASS " : "  FAIL ") + name + (extra ? ": " + extra : "")); };
const REAL = process.env.REAL_NETWORK === "1";

(async () => {
  if (!fs.existsSync(path.join(EXT, "vendor", "sdk.js"))) throw new Error("src/vendor/sdk.js missing: run npm run build");
  const ctx = await chromium.launchPersistentContext("/tmp/tablens-ai-model-" + Date.now(), {
    executablePath: process.env.CHROME_PATH || undefined,
    headless: true,
    args: ["--headless=new", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-sandbox"],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 10000 });
  const extId = sw.url().split("/")[2];

  if (!REAL) {
    await ctx.route("https://api.anthropic.com/**", (r) => r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }) }));
    await ctx.route("https://generativelanguage.googleapis.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ models: [
      { name: "models/gemini-3.5-flash-lite", displayName: "Gemini 3.5 Flash-Lite", supportedActions: ["generateContent"] },
      { name: "models/text-embedding-004", supportedActions: ["embedContent"] },
    ] }) }));
    await ctx.route("http://localhost:11434/**", (r) => r.fulfill({ status: 403, body: "" }));
  }

  const popup = await ctx.newPage();
  const errors = [];
  popup.on("pageerror", (e) => errors.push(e.message));
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.click("#settings-btn");
  await popup.waitForSelector("#m-provider");

  check("starts on keywords only", (await popup.$eval("#m-provider", (s) => s.value)) === "none" && (await popup.isHidden("#m-keyrow")));

  // Claude: bad key
  await popup.selectOption("#m-provider", "claude");
  check("Claude shows Connect button and key field", (await popup.textContent("#m-connect")) === "Connect Claude" && (await popup.isVisible("#m-key")));
  check("Claude model menu defaults to Haiku 5.5", (await popup.$eval("#m-model", (s) => s.value)) === "claude-haiku-5-5");
  await popup.fill("#m-key", "sk-ant-junk-key");
  await popup.click("#m-check");
  await popup.waitForFunction(() => !/Checking/.test(document.querySelector("#m-state").textContent), null, { timeout: 15000 });
  const cState = await popup.textContent("#m-state");
  check("bad Claude key is reported, without the key", /Claude rejected the key/.test(cState) && !cState.includes("junk"), cState);
  check("SDK bundle loaded lazily", await popup.evaluate(() => !!globalThis.TLSDK));

  // Connect opens the key page and remembers to come back to Settings
  const [keyPage] = await Promise.all([ctx.waitForEvent("page"), popup.click("#m-connect")]);
  await keyPage.waitForLoadState("commit").catch(() => {});
  check("Connect Claude opens the Claude Console key page", /^https:\/\/platform\.claude\.com\//.test(keyPage.url()), keyPage.url());
  await keyPage.close();
  check("popup will reopen on Settings", (await popup.evaluate(() => chrome.storage.session.get("openMode"))).openMode === "settings");

  if (!REAL) {
    // Gemini: good key fills the menu from the API
    await popup.selectOption("#m-provider", "gemini");
    await popup.fill("#m-key", "AIza-test");
    await popup.click("#m-check");
    await popup.waitForFunction(() => /Connected|rejected|reach/.test(document.querySelector("#m-state").textContent), null, { timeout: 15000 });
    check("Gemini connects", /Connected ✓ Gemini/.test(await popup.textContent("#m-state")), await popup.textContent("#m-state"));
    const opts = await popup.$$eval("#m-model option", (os) => os.map((o) => o.value));
    check("Gemini menu lists only generateContent models", opts.join() === "gemini-3.5-flash-lite", opts.join());
    const saved = (await popup.evaluate(() => chrome.storage.local.get("llm"))).llm;
    check("settings saved to storage.local, key included, ok=true", saved.provider === "gemini" && saved.gemini.ok && saved.gemini.key === "AIza-test");
    check("nothing model-related in storage.sync", !JSON.stringify(await popup.evaluate(() => chrome.storage.sync.get(null))).includes("AIza"));

    // Ollama: CORS refusal explained
    await popup.selectOption("#m-provider", "ollama");
    check("Ollama shows the address field", (await popup.inputValue("#m-url")) === "http://localhost:11434" && (await popup.isHidden("#m-keyrow")));
    await popup.click("#m-check");
    await popup.waitForFunction(() => /OLLAMA_ORIGINS|reach/.test(document.querySelector("#m-state").textContent), null, { timeout: 15000 });
    check("Ollama 403 explains OLLAMA_ORIGINS", /OLLAMA_ORIGINS/.test(await popup.textContent("#m-state")));

    // Chrome's built-in model: no key, no address, no model menu. Chrome for Testing has no model, so the check explains.
    await popup.selectOption("#m-provider", "chrome");
    check("Built into Chrome hides key, address and model menu", (await popup.isHidden("#m-keyrow")) && (await popup.isHidden("#m-urlrow")) && (await popup.isHidden("#m-modelrow")) && (await popup.isVisible("#m-check")));
    await popup.click("#m-check");
    await popup.waitForFunction(() => /built-in model|Connected/.test(document.querySelector("#m-state").textContent) && !/Checking/.test(document.querySelector("#m-state").textContent), null, { timeout: 15000 });
    const bState = await popup.textContent("#m-state");
    check("Built into Chrome: the check answers in plain words", /Connected ✓ Chrome's built-in model|doesn't offer a built-in model|can't run Chrome's built-in model/.test(bState), bState);

    // Disconnect
    await popup.selectOption("#m-provider", "gemini");
    await popup.click("#m-disconnect");
    const after = (await popup.evaluate(() => chrome.storage.local.get("llm"))).llm;
    check("Disconnect clears the key and goes back to keywords", after.provider === "none" && after.gemini.key === "" && !after.gemini.ok);
  }

  check("no page errors", errors.length === 0, errors.join(" | "));
  await ctx.close();
  const failed = results.filter((r) => !r[1]).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
