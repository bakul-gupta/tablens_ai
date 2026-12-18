// TabLens AI: the reply format, the check every reply goes through, and the one retry.
// Classic script on the TL namespace. TL.askModel needs TL.streamModel (providers.js).
(function (g) {
  const TL = (g.TL = g.TL || {});

  const COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"]; // chrome.tabGroups.Color
  const NAME_MAX = 40; // same limit as the popup's group-name box
  const REASON_MAX = 80;
  const MAX_ERRORS = 8; // errors listed back to the model on retry

  // Sent to the provider. Only keywords every provider's structured output accepts:
  // no minLength/maxLength/minimum, additionalProperties false everywhere. Lengths are checked below.
  const REPLY_SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["assignments", "new_groups"],
    properties: {
      assignments: {
        type: "array",
        description: "One entry per tab you are sure about. Leave out tabs you are unsure of.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["tab", "group", "reason"],
          properties: {
            tab: { type: "integer", description: "The tab's id from the tab list." },
            group: { type: "string", description: "An existing group's name, or a name from new_groups." },
            reason: { type: "string", description: "Why, in under " + REASON_MAX + " characters." },
          },
        },
      },
      new_groups: {
        type: "array",
        description: "Groups to create. Empty if the existing groups are enough.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "color"],
          properties: {
            name: { type: "string", description: "At most three words." },
            color: { type: "string", enum: COLORS },
          },
        },
      },
    },
  };

  const key = (s) => String(s).trim().replace(/\s+/g, " ").toLowerCase();

  // Finds the one JSON object in a reply. Models without enforced structured output (some Ollama builds,
  // C14) wrap it in a code fence or add a sentence before or after; braces inside strings don't count.
  // → { json, fixes: [what was skipped] } or { error, json?: the unfinished object, fixes }
  function extractJson(text) {
    let s = String(text || "").replace(/^\uFEFF/, "");
    const fixes = [];
    const fence = /```[a-zA-Z]*[ \t]*\n?([\s\S]*?)```/.exec(s);
    if (fence && fence[1].includes("{")) { s = fence[1]; fixes.push("took the JSON out of a code fence"); }
    const start = s.indexOf("{");
    if (start < 0) return { error: s.trim() ? "The reply has no JSON object in it." : "The reply is empty.", fixes };
    let depth = 0, inString = false, escaped = false, end = -1;
    for (let i = start; i < s.length && end < 0; i++) {
      const c = s[i];
      if (inString) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') inString = false; }
      else if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) end = i;
    }
    if (end < 0) return { error: "The JSON object never closes; the reply may be cut off.", json: s.slice(start), fixes };
    const before = s.slice(0, start).trim(), after = s.slice(end + 1).trim();
    if (before) fixes.push("skipped " + before.length + " characters before the JSON");
    if (after) fixes.push("skipped " + after.length + " characters after the JSON");
    return { json: s.slice(start, end + 1), fixes };
  }

  // JSON.parse's message, plus where: line, column and the text around it, so the retry can be precise.
  function parseError(e, json) {
    const m = /at position (\d+)/.exec(e.message);
    const what = e.message.replace(/ in JSON at position.*$/, "").replace(/, ".*" is not valid JSON$/, "");
    if (!m) return "The reply is not valid JSON (" + what + ").";
    const pos = +m[1];
    const line = json.slice(0, pos).split("\n").length;
    const col = pos - json.lastIndexOf("\n", pos - 1);
    const near = json.slice(Math.max(0, pos - 20), pos + 20).replace(/\s+/g, " ");
    return "The reply is not valid JSON at line " + line + ", column " + col + " (" + what + "), near: " + near;
  }
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  // text: the model's reply. ctx: { tabIds: ids offered in the prompt, groups: existing group names }.
  // → { ok: true, reply: { assignments, new_groups } } with names matched to their canonical spelling,
  //   or { ok: false, errors: [one line each] }. Both also carry fixes (what extractJson skipped) and
  //   data (the parsed JSON before the check, or null) for the debug log.
  // Strict where a mistake would group the wrong tab; lenient where it is cosmetic (decision D3).
  function validateReply(text, ctx, stop) {
    const x = extractJson(text);
    const fixes = x.fixes;
    if (stop === "max_tokens" || stop === "MAX_TOKENS" || stop === "length") return { ok: false, errors: ["The reply was cut off before it ended. Keep reasons short."], fixes, data: null };
    if (x.error) return { ok: false, errors: [x.error], fixes, data: null };
    let data;
    try {
      data = JSON.parse(x.json);
    } catch (e) {
      return { ok: false, errors: [parseError(e, x.json)], fixes, data: null };
    }
    const out = checkData(data, ctx);
    return Object.assign(out, { fixes, data });
  }

  function checkData(data, ctx) {
    const errors = [];
    const err = (m) => errors.push(m);
    if (!isObj(data)) return { ok: false, errors: ["The reply must be a JSON object with assignments and new_groups."] };
    if (!Array.isArray(data.assignments)) err("assignments must be an array.");
    if (!Array.isArray(data.new_groups)) err("new_groups must be an array.");
    if (errors.length) return { ok: false, errors };

    const offered = new Set(ctx.tabIds);
    const existing = new Map(ctx.groups.map((n) => [key(n), n]));
    const created = new Map(); // key → { name, color }
    data.new_groups.forEach((ng, i) => {
      const at = "new_groups[" + i + "]";
      if (!isObj(ng)) return err(at + " must be an object with name and color.");
      if (typeof ng.name !== "string" || !ng.name.trim()) return err(at + ".name must be a non-empty string.");
      if (ng.name.trim().length > NAME_MAX) return err(at + ".name is longer than " + NAME_MAX + " characters.");
      if (!COLORS.includes(ng.color)) return err(at + '.color "' + ng.color + '" must be one of: ' + COLORS.join(", ") + ".");
      const k = key(ng.name);
      if (existing.has(k)) return; // already a group: just use it
      if (created.has(k)) return err(at + '.name "' + ng.name + '" is listed twice.');
      created.set(k, { name: ng.name.trim().replace(/\s+/g, " "), color: ng.color });
    });

    const seen = new Set();
    const assignments = [];
    data.assignments.forEach((a, i) => {
      const at = "assignments[" + i + "]";
      if (!isObj(a)) return err(at + " must be an object with tab, group and reason.");
      if (!Number.isInteger(a.tab)) return err(at + ".tab must be an integer tab id.");
      if (!offered.has(a.tab)) return err(at + ".tab " + a.tab + " is not one of the tabs listed.");
      if (seen.has(a.tab)) return err(at + ".tab " + a.tab + " appears more than once.");
      seen.add(a.tab);
      if (typeof a.group !== "string" || !a.group.trim()) return err(at + ".group must be a non-empty string.");
      const k = key(a.group);
      const name = existing.get(k) || (created.get(k) && created.get(k).name);
      if (!name) return err(at + '.group "' + a.group + '" is neither an existing group nor in new_groups.');
      let reason = typeof a.reason === "string" ? a.reason.trim() : "";
      if (reason.length > REASON_MAX) reason = reason.slice(0, REASON_MAX - 1).trimEnd() + "…";
      assignments.push({ tab: a.tab, group: name, reason });
    });
    if (errors.length) return { ok: false, errors: errors.slice(0, MAX_ERRORS).concat(errors.length > MAX_ERRORS ? ["…and " + (errors.length - MAX_ERRORS) + " more."] : []) };

    const used = new Set(assignments.map((a) => key(a.group)));
    const new_groups = [...created.entries()].filter(([k]) => used.has(k)).map(([, v]) => v); // drop groups nothing goes into
    return { ok: true, reply: { assignments, new_groups } };
  }

  function retryMessage(errors) {
    return "Your reply failed validation:\n" + errors.map((e) => "- " + e).join("\n") + "\nReply again with valid JSON only, following the schema.";
  }

  // Ask, check, and if the check fails ask once more with the exact errors (idea.md §4).
  // req: { system, user, tabIds, groups, maxTokens, signal }. onText(text, attempt) streams each attempt.
  // → { ok: true, reply, attempts, retryErrors, model, usage, firstMs, ms }  (retryErrors: why attempt 1 failed, or null)
  //   or { ok: false, error, attempts, errors, firstErrors, usage, ms }     (errors: the last attempt's problems)
  // Both carry calls: one record per request (what was sent, the raw reply, fixes, parsed JSON, errors) for
  // the debug log (F5). The worker removes them before the result goes anywhere else.
  async function askModel(llm, req, onText, deps) {
    const ctx = { tabIds: req.tabIds, groups: req.groups };
    const messages = [{ role: "user", content: req.user }];
    const usage = { input: 0, output: 0 };
    const t0 = Date.now();
    let firstMs = null;
    let retryErrors = null;
    const calls = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
      const at = Date.now();
      const sent = messages.map((m) => Object.assign({}, m));
      const r = await TL.streamModel(llm, { system: req.system, messages, schema: REPLY_SCHEMA, maxTokens: req.maxTokens, signal: req.signal }, (t) => onText(t, attempt), deps);
      if (r.usage) { usage.input += r.usage.input; usage.output += r.usage.output; }
      if (firstMs === null && r.firstMs != null) firstMs = r.firstMs;
      const call = { at, attempt, provider: llm.provider, model: r.model || (llm[llm.provider] || {}).model, system: req.system, messages: sent, raw: r.text, stop: r.stop, usage: r.usage, firstMs: r.firstMs, ms: r.ms };
      calls.push(call);
      // The provider failed (network, key, timeout, refusal): no retry, the caller falls back to keywords.
      if (!r.ok) {
        call.error = r.error;
        return { ok: false, error: r.error, attempts: attempt, errors: retryErrors, usage, ms: Date.now() - t0, calls };
      }
      const v = validateReply(r.text, ctx, r.stop);
      Object.assign(call, { fixes: v.fixes, json: v.data, errors: v.ok ? [] : v.errors, reply: v.ok ? v.reply : null });
      if (v.ok) return { ok: true, reply: v.reply, attempts: attempt, retryErrors, model: r.model, usage, firstMs, ms: Date.now() - t0, calls };
      if (attempt === 2) {
        return { ok: false, error: "The model's reply didn't match the format twice (" + v.errors[0] + ")", attempts: 2, errors: v.errors, firstErrors: retryErrors, usage, ms: Date.now() - t0, calls };
      }
      retryErrors = v.errors;
      messages.push({ role: "assistant", content: r.text.trim() || "(empty reply)" }, { role: "user", content: retryMessage(v.errors) });
    }
  }

  TL.REPLY_SCHEMA = REPLY_SCHEMA;
  TL.GROUP_COLORS = COLORS;
  TL.validateReply = validateReply;
  TL.extractJson = extractJson;
  TL.askModel = askModel;
})(globalThis);
