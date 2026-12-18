// Reply schema, the check, and ask → check → retry once, with the fake provider (no network).
// Run: node tests/validate.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ctx = { console, URL, setTimeout, clearTimeout, AbortController, TextDecoder, TextEncoder };
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["connect.js", "providers.js", "validate.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "llm", f), "utf8"), ctx, { filename: f });
}
const TL = ctx.TL;
const plain = (x) => JSON.parse(JSON.stringify(x));

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const CTX = { tabIds: [11, 12, 13], groups: ["Work", "Goa trip"] };
const J = (o) => JSON.stringify(o);
const check = (o, stop) => plain(TL.validateReply(typeof o === "string" ? o : J(o), CTX, stop));
const firstError = (o) => { const v = check(o); assert.strictEqual(v.ok, false, "expected a failure"); return v.errors[0]; };

// ---------- schema
test("schema uses only keywords every provider accepts", () => {
  const s = JSON.stringify(TL.REPLY_SCHEMA);
  for (const bad of ["minLength", "maxLength", "minimum", "maximum", "pattern", "minItems"]) assert.ok(!s.includes(bad), bad);
  const objects = [];
  (function walk(n) { if (n && typeof n === "object") { if (n.type === "object") objects.push(n); Object.values(n).forEach(walk); } })(TL.REPLY_SCHEMA);
  assert.ok(objects.length === 3 && objects.every((o) => o.additionalProperties === false && o.required.length === Object.keys(o.properties).length));
  assert.deepStrictEqual(plain(TL.REPLY_SCHEMA.properties.new_groups.items.properties.color.enum), ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"]);
});

// ---------- valid replies
test("valid reply passes; names take their canonical spelling", () => {
  const v = check({ assignments: [{ tab: 11, group: "goa  TRIP", reason: "hotel in Goa" }, { tab: 12, group: "Reading", reason: "an essay" }], new_groups: [{ name: " Reading ", color: "blue" }] });
  assert.strictEqual(v.ok, true, JSON.stringify(v.errors));
  assert.deepStrictEqual(v.reply.assignments.map((a) => a.group), ["Goa trip", "Reading"]);
  assert.deepStrictEqual(v.reply.new_groups, [{ name: "Reading", color: "blue" }]);
});

test("an empty reply is valid: the model may sort nothing", () => {
  assert.strictEqual(check({ assignments: [], new_groups: [] }).ok, true);
});

test("cosmetic slips are fixed, not retried", () => {
  const v = check({ assignments: [{ tab: 11, group: "Work", reason: "x".repeat(200) }], new_groups: [{ name: "work", color: "red" }, { name: "Unused", color: "green" }] });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.reply.assignments[0].reason.length, 80, "long reason cut to 80");
  assert.ok(v.reply.assignments[0].reason.endsWith("…"));
  assert.deepStrictEqual(v.reply.new_groups, [], "a 'new' group that already exists, and one nothing goes into, are dropped");
});

test("a JSON code fence from a local model is accepted", () => {
  assert.strictEqual(check("```json\n" + J({ assignments: [], new_groups: [] }) + "\n```").ok, true);
});

test("JSON is found inside a fence or a sentence, and the skipped text is reported", () => {
  const body = J({ assignments: [{ tab: 11, group: "Work", reason: "uses {braces} and \"quotes\"" }], new_groups: [] });
  const v = check("Sure! Here is the sorting:\n```json\n" + body + "\n```\nLet me know if you need more.");
  assert.strictEqual(v.ok, true, JSON.stringify(v.errors));
  assert.deepStrictEqual(v.fixes, ["took the JSON out of a code fence"]);
  assert.strictEqual(v.reply.assignments[0].reason, 'uses {braces} and "quotes"');
  const w = check("Here you go: " + body + " Done.");
  assert.strictEqual(w.ok, true);
  assert.deepStrictEqual(w.fixes, ["skipped 12 characters before the JSON", "skipped 5 characters after the JSON"]);
  assert.strictEqual(w.data.assignments[0].tab, 11, "the parsed JSON is kept for the debug log");
  assert.deepStrictEqual(check(body).fixes, [], "a clean reply needs no fixes");
});

test("a fence without JSON inside, or an unclosed fence, still finds the object", () => {
  const body = J({ assignments: [], new_groups: [] });
  assert.strictEqual(check("```\nnothing here\n``` " + body).ok, true);
  assert.strictEqual(check("```json\n" + body).ok, true, "closing fence missing");
});

test("a parse error says the line, the column and what is near it", () => {
  const e = firstError('{\n  "assignments": [],\n  "new_groups": [] ,, \n}');
  assert.match(e, /^The reply is not valid JSON at line 3, column \d+ \(.+\), near: .*"new_groups": \[\] ,,/);
});

// ---------- failures
test("not JSON, wrong top-level shape, cut off", () => {
  assert.match(firstError('{"assignments": ['), /never closes/);
  assert.match(firstError("[]"), /no JSON object/);
  assert.match(firstError(""), /empty/);
  assert.match(firstError({ assignments: {} , new_groups: [] }), /assignments must be an array/);
  assert.match(firstError({ assignments: [] }), /new_groups must be an array/);
  const cut = check({ assignments: [], new_groups: [] }, "max_tokens");
  assert.strictEqual(cut.ok, false);
  assert.match(cut.errors[0], /cut off/);
});

test("unknown tab, repeated tab, non-integer tab", () => {
  assert.match(firstError({ assignments: [{ tab: 99, group: "Work", reason: "" }], new_groups: [] }), /tab 99 is not one of the tabs/);
  assert.match(firstError({ assignments: [{ tab: 11, group: "Work", reason: "" }, { tab: 11, group: "Goa trip", reason: "" }], new_groups: [] }), /appears more than once/);
  assert.match(firstError({ assignments: [{ tab: "11", group: "Work", reason: "" }], new_groups: [] }), /must be an integer/);
});

test("group that doesn't exist and isn't created", () => {
  assert.match(firstError({ assignments: [{ tab: 11, group: "Travel", reason: "" }], new_groups: [] }), /"Travel" is neither an existing group nor in new_groups/);
});

test("bad new groups: colour, empty or long name, listed twice", () => {
  assert.match(firstError({ assignments: [], new_groups: [{ name: "Music", color: "magenta" }] }), /color "magenta" must be one of/);
  assert.match(firstError({ assignments: [], new_groups: [{ name: " ", color: "red" }] }), /non-empty/);
  assert.match(firstError({ assignments: [], new_groups: [{ name: "x".repeat(41), color: "red" }] }), /longer than 40/);
  assert.match(firstError({ assignments: [], new_groups: [{ name: "Music", color: "red" }, { name: "music", color: "blue" }] }), /listed twice/);
});

test("many errors are capped so the retry prompt stays short", () => {
  const v = check({ assignments: Array.from({ length: 12 }, (_, i) => ({ tab: 100 + i, group: "Work", reason: "" })), new_groups: [] });
  assert.strictEqual(v.errors.length, 9);
  assert.match(v.errors[8], /and 4 more/);
});

// ---------- ask → check → retry
const GOOD = J({ assignments: [{ tab: 12, group: "Goa trip", reason: "flights to Goa" }], new_groups: [] });
const BAD = J({ assignments: [{ tab: 99, group: "Goa trip", reason: "" }], new_groups: [] });
const REQ = { system: "Sort tabs.", user: "Tabs: …", tabIds: CTX.tabIds, groups: CTX.groups };
const fakeLlm = (cfg) => ({ provider: "fake", fake: cfg });

test("every attempt is recorded for the debug log", async () => {
  const cfg = { replies: ["Here:\n```json\n" + BAD + "\n```", GOOD], calls: [] };
  const r = plain(await TL.askModel(fakeLlm(cfg), REQ, () => {}));
  assert.strictEqual(r.calls.length, 2);
  const [a, b] = r.calls;
  assert.deepStrictEqual([a.attempt, b.attempt], [1, 2]);
  assert.strictEqual(a.system, "Sort tabs.");
  assert.deepStrictEqual(a.messages.map((m) => m.role), ["user"], "what was sent at that moment, not later turns");
  assert.deepStrictEqual(b.messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.match(a.raw, /^Here:\n```json/);
  assert.deepStrictEqual(a.fixes, ["took the JSON out of a code fence"]);
  assert.strictEqual(a.json.assignments[0].tab, 99);
  assert.match(a.errors[0], /tab 99/);
  assert.strictEqual(a.reply, null);
  assert.deepStrictEqual(b.errors, []);
  assert.strictEqual(b.reply.assignments[0].tab, 12);
  assert.strictEqual(a.provider, "fake");
  const failed = plain(await TL.askModel(fakeLlm({ chunks: ["{"], fail: { status: 401 } }), REQ, () => {}));
  assert.strictEqual(failed.calls.length, 1);
  assert.ok(failed.calls[0].error, "a provider failure is recorded too");
  assert.strictEqual(failed.calls[0].raw, "{");
});

test("valid first time: one request", async () => {
  const cfg = { replies: [GOOD], calls: [] };
  const seen = [];
  const r = plain(await TL.askModel(fakeLlm(cfg), REQ, (t, attempt) => seen.push(attempt)));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.attempts, 1);
  assert.strictEqual(r.retryErrors, null);
  assert.strictEqual(r.reply.assignments[0].tab, 12);
  assert.strictEqual(cfg.calls.length, 1);
  assert.deepStrictEqual(seen, [1]);
});

test("invalid then valid: retries once with the reply and the exact errors", async () => {
  const cfg = { replies: [BAD, GOOD], calls: [] };
  const seen = [];
  const r = plain(await TL.askModel(fakeLlm(cfg), REQ, (t, attempt) => seen.push(attempt)));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.attempts, 2);
  assert.match(r.retryErrors[0], /tab 99/);
  const second = plain(cfg.calls[1]);
  assert.deepStrictEqual(second.map((m) => m.role), ["user", "assistant", "user"]);
  assert.strictEqual(second[1].content, BAD, "the model sees its own reply");
  assert.match(second[2].content, /^Your reply failed validation:\n- assignments\[0\]\.tab 99 is not one of the tabs listed\./);
  assert.match(second[2].content, /Reply again with valid JSON only/);
  assert.deepStrictEqual(seen, [1, 2], "the popup can tell the second attempt apart");
});

test("invalid twice: fails with the reason, no third request", async () => {
  const cfg = { replies: ["not json", BAD], calls: [] };
  const r = plain(await TL.askModel(fakeLlm(cfg), REQ, () => {}));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.attempts, 2);
  assert.strictEqual(cfg.calls.length, 2);
  assert.match(r.error, /didn't match the format twice \(assignments\[0\]\.tab 99/);
  assert.match(r.firstErrors[0], /no JSON object/);
});

test("an empty first reply still gives the model something to see", async () => {
  const cfg = { replies: ["", GOOD], calls: [] };
  const r = plain(await TL.askModel(fakeLlm(cfg), REQ, () => {}));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(plain(cfg.calls[1])[1].content, "(empty reply)");
});

test("a provider failure is not retried", async () => {
  const cfg = { chunks: ['{"assign'], fail: { status: 401 }, calls: [] };
  const r = plain(await TL.askModel(fakeLlm(cfg), REQ, () => {}));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.attempts, 1);
  assert.strictEqual(cfg.calls.length, 1);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log("  ok  " + name); }
    catch (e) { console.error("  FAIL " + name + "\n       " + e.message); process.exitCode = 1; }
  }
  console.log("\n" + passed + " passed");
})();
