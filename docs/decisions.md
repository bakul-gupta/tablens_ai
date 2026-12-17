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

## F. Privacy

**F1. Model settings, keys included, live in `chrome.storage.local` under `llm`, never in `chrome.storage.sync`.** Disconnect deletes the key. Error messages never repeat the key.
*Why:* sync storage copies data to every browser where the user is signed in to Chrome.

**F2. The Settings privacy note now says what a connected model receives.** *"With no model connected, nothing leaves [the browser]. A connected model gets tab titles, addresses and short snippets, never the full page."*
*Why:* the TabLens line "never sends anything over the network" stops being true once a model is connected.

## H. UI

**H1. The model runs every time the popup opens; a reply is reused while nothing has changed.**
*Why:* the user wants suggestions without an extra click. Reusing the reply when the loose tabs, groups and feedback are the same as last time avoids paying for an identical request. **Sort again** forces a fresh one.
*Trade-off:* every open with changed tabs costs one request.
