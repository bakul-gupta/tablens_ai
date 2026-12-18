# TabLens AI: decision log (v0.1.0)

Every decision taken while building, with the reason and the trade-off.
Format: **Decision**, then *why*, then *trade-off / revisit when*.
Sections: A scope, B architecture, C providers, D schema and validation, E prompt and learning, F privacy, G benchmark, H UI.

---

## A. Scope

**A1. A new product and repo, started from TabLens v0.3.2, not a fork with shared history.**
*Why:* it will be maintained and versioned on its own, so TabLens history, docs and decision numbers would only confuse.
*Trade-off:* TabLens fixes don't flow in automatically; pull one in by hand when needed and note it here.

**A2. Copied only the extension, its unit and e2e tests (with test pages) and the licence.** List in `idea.md` §10.
*Why:* that's what the LLM grouping builds on; docs, video tooling and editor config belong to TabLens.

**A3. Keyword grouping stays as the instant answer and the fallback.**
*Why:* works offline and with no key, costs nothing, and gives the model a list of likely groups.

**A4. Find in tabs stays.**
*Why:* it already works and is used many times a day; dropping it saves little code.
*Revisit when:* the popup redesign for streaming suggestions gets crowded.

**A5. Name: TabLens AI.**
*Why:* keeps the link to TabLens and says what changed.

**A6. Private GitHub repo `tablens_ai`.**
*Why:* the user's choice; nothing is published until it's ready.

**A7. The rename changes only what people see.** Names, titles, Settings text, the find bar, the default group name and file header comments say *TabLens AI*. Internal names stay: the IndexedDB database `tablens`, `window.__tablens`, the `tablens-*` highlight names and the profile source `"tablens"`.
*Why:* nobody sees them, and there are no users whose stored data would need moving.

## B. Architecture

**B1. The two official SDKs are bundled with esbuild into one classic script, `src/vendor/sdk.js`, exposing `globalThis.TLSDK`.** `npm run build` makes it; it isn't committed. Everything else stays plain classic scripts with no build step.
*Why:* the SDKs are ES modules with dependencies, and the extension loads classic scripts. One bundle serves both the popup and (from M2) the service worker.
*Trade-off:* about 900 kB, and a fresh clone needs `npm install && npm run build` before loading the extension.

**B2. The popup loads `sdk.js` only when a check needs it.**
*Why:* 900 kB parsed on every popup open would slow the popup for nothing; Settings is the only place in M1 that uses it.

**B3. The service worker makes every model request; the popup talks to it over a port named `llm`.** The popup sends `{ type: "run", req }` and receives `{ type: "text" }` messages as the reply arrives, then `{ type: "done", result }`. `{ type: "stop" }` cancels. If the popup closes, the request still finishes.
*Why:* the worker outlives the popup, and a port lets text flow as it arrives.
*Changed in M3:* `done` carries the checked result of `TL.askModel` (D4), and each `text` message says which attempt it belongs to.
*shortcut:* until M4 the popup supplies the prompt. M4 builds it in the worker from the tabs.

**B4. Only the extension's own pages may open the `llm` port.** The worker checks the sender's id and URL and disconnects anything else.
*Why:* content scripts run inside web pages; none of them should be able to spend the user's model credit.

**B5. The worker loads `vendor/sdk.js` at startup, inside `try`.** If it hasn't been built, keyword grouping, Find and Ollama keep working, and Claude or Gemini report that the libraries are missing.
*Trade-off:* the worker parses about 900 kB each time Chrome wakes it. MV3 only allows `importScripts` at startup, so it can't be loaded later on demand.

## C. Providers

**C1. Claude, Gemini and Ollama behind one streaming interface.** See `idea.md` §3.
*Why:* lets the user choose paid quality, a free tier or fully local, and lets the benchmark compare them on the same code.

**C2. "Connect" opens the provider's key page and the user pastes a key back; no OAuth.**
*Why:* Anthropic offers no OAuth login that third-party apps can use for API access, and Google OAuth for Gemini needs a verified OAuth client.
*Revisit when:* either provider offers a public OAuth flow for extensions.

**C3. Claude default: Claude Haiku 5.5 (`claude-haiku-5-5`), effort `low`.** Opus 5.5 and Sonnet 5.5 are in the menu.
*Why:* the model runs on every popup open (H1), and this is a simple classification task; Haiku is the cheapest current Claude model.
*Revisit when:* the benchmark (M6) shows a larger model is clearly more accurate.

**C4. Gemini default: Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`).**
*Why:* the user's choice; it has a free tier and is fast.
*Revisit when:* the benchmark shows it can't keep up, or Google retires it (retirement date July 2027 or later).

**C5. "Save and check" lists models instead of sending a prompt.** Claude: `models.list({ limit: 1 })`. Gemini: `models.list()`. Ollama: `GET /api/tags`. The check runs with no SDK retries.
*Why:* listing models proves the key or address works and costs no tokens. No retries, so a bad key gets its answer at once.

**C6. Claude's model menu is fixed (Haiku 5.5, Sonnet 5.5, Opus 5.5). Gemini's and Ollama's menus come from the provider's list after a successful check.** Gemini lists only `gemini-*` models that support `generateContent`.
*Why:* Claude's list includes every older model, so a short curated menu is clearer. Gemini and Ollama users may have models we can't predict.

**C7. Connect Claude opens `https://platform.claude.com/keys/api-keys`.** Connect Gemini opens `https://aistudio.google.com/apikey`.
*Why:* `console.anthropic.com/settings/keys` now redirects to the Claude Platform page. Google's page sends a signed-out user to Google sign-in first and then back to the key page.
*Changed in v0.1.0:* the plan named `console.anthropic.com/settings/keys`.

**C8. After Connect opens the key page, the next popup open lands on Settings.**
*Why:* Chrome closes the popup as soon as the new tab opens; without this the user would have to find Settings again to paste the key. Uses the same `openMode` flag as "open with last search".

**C9. One function, `TL.streamModel(llm, req, onText)`, for every provider.** It returns `{ ok, text, model, usage: { input, output }, firstMs, ms, stop }`, or `{ ok: false, error, text, ms }` with whatever text arrived before the failure.
*Why:* a callback for the text plus one returned result is simpler to use than the async iterator the plan described.
*Changed in v0.1.0:* `idea.md` §3 described an async iterator.

**C10. Claude requests: `output_config: { effort: "low", format: { type: "json_schema", schema } }`, `max_tokens` 4096, streamed with `messages.stream()`.** Opus 5.5 and Sonnet 5.5 go through the beta endpoint with `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`), so a policy decline is retried on a fallback model inside the same call. Haiku 5.5 has no server-side fallback. A final `stop_reason: "refusal"` is a failure: *"Claude declined to sort these tabs."*
*Why:* sorting tabs is a simple classification task; low effort keeps it fast. Structured output makes the model keep to the schema.
*Note:* SDK 1.x sends the API key as `Authorization: Bearer`, not `x-api-key`.

**C11. Gemini requests: `generateContentStream` with `responseMimeType: "application/json"` and `responseJsonSchema`.** A `SAFETY` or `PROHIBITED_CONTENT` finish counts as declined. Thinking tokens are counted as output, because they're billed as output.

**C12. Ollama requests: `POST /api/chat` with `stream: true`, `format: <schema>` and `num_predict`.** The NDJSON reply is read line by line, including lines split across network chunks. A reply that ends without a `done` line is an error.

**C13. Every request has a 20-second limit (Ollama: 60 s, C15) and can be cancelled. A failure keeps the text that arrived.**
*Why:* the popup must never hang. The partial text is shown to M3's retry, and helps when debugging.
*Trade-off:* the SDKs' own retries (on 429 and 5xx) happen inside those 20 seconds.

**C14. If Ollama answers 501 to a request with `format`, the request is sent again without it, with the schema added to the system prompt.**
*Why:* found on a real install. Ollama 0.40.18 with the MLX engine lacks its structured-output library and answers *501 Not Implemented* whenever `format` is set. The reply is still checked (D2), so nothing unchecked gets through.

**C15. Ollama gets a 60-second limit.**
*Why:* loading `gemma4:e4b` cold took 26 s on this Mac, so the first sort of the day would always have hit 20 s. Warm, the same model answered in about 9 s.

## D. Schema and validation

**D1. The reply schema: `{ assignments: [{ tab, group, reason }], new_groups: [{ name, color }] }`, in `src/llm/validate.js` (`TL.REPLY_SCHEMA`).** Every object has `additionalProperties: false` and lists all its fields as required. `color` is an enum of Chrome's nine group colours. Fields carry short descriptions the model reads.
*Why:* only keywords that Claude's, Gemini's and Ollama's structured output all accept. Claude rejects `minLength`, `maxLength` and `minimum`, so lengths are checked in code instead (D2).

**D2. Every reply is checked in code (`TL.validateReply`), even when the provider promised the schema:** parse, then shape, then content. Content means every `tab` was offered and appears once, and every `group` exists or is in `new_groups`. Group names are matched ignoring case and extra spaces, and take the existing spelling. At most 8 errors are listed.
*Why:* Ollama builds without structured output (C14), and models that slip, must never group the wrong tab.

**D3. Strict where a mistake would move the wrong tab; lenient where it's cosmetic.** These fail the check: an unknown or repeated tab, an unknown group, a bad colour, a group name that's empty or over 40 characters, a new group listed twice, not JSON, or a cut-off reply. These are fixed quietly instead: a reason over 80 characters is shortened with "…"; a "new" group that already exists is treated as the existing one; a new group nothing goes into is dropped; a JSON code fence around the reply is accepted.
*Why:* a retry costs a second request and a few seconds; it's only worth it when the reply would do the wrong thing.
*Changed in v0.1.0:* `idea.md` §4 counted every length as a failure.

**D4. One retry, and only for a failed check (`TL.askModel`).** The second request repeats the conversation with the model's own reply and a user turn: *"Your reply failed validation:* (one line per error) *Reply again with valid JSON only, following the schema."* An empty first reply is sent back as "(empty reply)". Provider failures (key, network, timeout, refusal) aren't retried here; the SDKs already retry 429 and 5xx.
*Why:* the model fixes most slips once it's told exactly what was wrong. A second failure means it won't, so the popup falls back to keywords (M4).

**D5. A reply cut off by the token limit (`max_tokens`, `MAX_TOKENS`, `length`) counts as a failed check.** The error tells the model to keep reasons short.

## F. Privacy

**F1. Model settings, keys included, live in `chrome.storage.local` under `llm`, never in `chrome.storage.sync`.** Disconnect deletes the key. Error messages never repeat the key.
*Why:* sync storage copies data to every browser where the user is signed in to Chrome.

**F2. The Settings privacy note now says what a connected model receives.** *"With no model connected, nothing leaves [the browser]. A connected model gets tab titles, addresses and short snippets, never the full page."*
*Why:* the TabLens line "never sends anything over the network" stops being true once a model is connected.

## H. UI

**H1. The model runs every time the popup opens; a reply is reused while nothing has changed.**
*Why:* the user wants suggestions without an extra click. Reusing the reply when the loose tabs, groups and feedback are the same as last time avoids paying for an identical request. **Sort again** forces a fresh one.
*Trade-off:* every open with changed tabs costs one request.

**H2. While the popup is still loading, clicking the gear sticks.** Loading used to end by switching to Home, which undid an early click on Settings.
*Why:* the worker now loads the SDK at startup (B5), so loading takes longer and the early click became easy to hit.
