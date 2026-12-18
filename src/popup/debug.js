// TabLens AI debug log (F5): every model call the worker logged while Debug mode is on, newest first.
// Everything shown comes from web pages or the model, so it is only ever set as text, never as HTML.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const pretty = (v) => JSON.stringify(v, null, 2);
  let log = [];

  function section(parent, title, body) {
    parent.append(el("h2", null, title), body);
  }
  function list(items, cls) {
    const ul = el("ul", cls);
    items.forEach((t) => ul.appendChild(el("li", null, t)));
    return ul;
  }

  function summary(c) {
    const s = el("summary");
    const when = new Date(c.at).toLocaleTimeString();
    const tokens = c.usage ? " · " + c.usage.input + " → " + c.usage.output + " tokens" : "";
    const ms = c.ms != null ? " · " + (c.ms / 1000).toFixed(1) + " s" : "";
    s.append(when + " · " + c.provider + " " + (c.model || "") + " · attempt " + c.attempt + ms + tokens + " · ");
    if (c.error) s.appendChild(el("span", "bad", "provider error"));
    else if (c.errors && c.errors.length) s.appendChild(el("span", "bad", c.errors.length + (c.errors.length === 1 ? " error" : " errors")));
    else s.appendChild(el("span", "ok", "valid, " + ((c.reply && c.reply.assignments.length) || 0) + " suggestions"));
    if (c.fixes && c.fixes.length) s.appendChild(el("span", "fix", " · fixed"));
    return s;
  }

  function render() {
    const box = $("calls");
    const open = new Set([...box.querySelectorAll("details[open]")].map((d) => d.dataset.at + ":" + d.dataset.attempt));
    box.textContent = "";
    $("empty").hidden = log.length > 0;
    $("count").textContent = log.length ? log.length + (log.length === 1 ? " call" : " calls") : "";
    for (const c of log.slice().reverse()) {
      const d = el("details", "call");
      d.dataset.at = c.at;
      d.dataset.attempt = c.attempt;
      d.open = open.has(c.at + ":" + c.attempt);
      d.appendChild(summary(c));
      if (c.error) section(d, "Provider error", el("pre", "bad", c.error));
      if (c.errors && c.errors.length) section(d, "Check errors (sent back to the model on retry)", list(c.errors, "bad"));
      if (c.fixes && c.fixes.length) section(d, "Parser fixes", list(c.fixes, "fix"));
      section(d, "Raw reply" + (c.stop ? " (stop: " + c.stop + ")" : ""), el("pre", null, c.raw || "(empty)"));
      section(d, "Parsed JSON", el("pre", null, c.json ? pretty(c.json) : "(nothing could be parsed)"));
      if (c.reply) section(d, "Checked reply (what the popup shows)", el("pre", null, pretty(c.reply)));
      section(d, "System prompt", el("pre", null, c.system || ""));
      for (const m of c.messages || []) section(d, "Message: " + m.role, el("pre", null, m.content));
      box.appendChild(d);
    }
  }

  async function load() {
    log = (await chrome.storage.local.get("debugLog")).debugLog || [];
    render();
  }

  $("copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(pretty(log));
    $("copy").textContent = "Copied";
    setTimeout(() => ($("copy").textContent = "Copy as JSON"), 1500);
  });
  $("clear").addEventListener("click", () => chrome.storage.local.remove("debugLog"));
  chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && "debugLog" in changes) load(); });
  load();
})();
