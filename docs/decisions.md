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

## H. UI

**H1. The model runs every time the popup opens; a reply is reused while nothing has changed.**
*Why:* the user wants suggestions without an extra click. Reusing the reply when the loose tabs, groups and feedback are the same as last time avoids paying for an identical request. **Sort again** forces a fresh one.
*Trade-off:* every open with changed tabs costs one request.
