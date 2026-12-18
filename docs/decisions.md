# TabLens AI: decision log (v0.2.2)

Every decision taken while building, with the reason and the trade-off.
Format: **Decision**, then *why*, then *trade-off / revisit when*.
Sections: A scope, B architecture, C providers, D schema and validation, E prompt and learning, F privacy, H UI. (G, the benchmark, was dropped: A8.)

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
*Changed in M7:* the popup stays as it is; H3 fixed the crowding.

**A5. Name: TabLens AI.**
*Why:* keeps the link to TabLens and says what changed.

**A6. Private GitHub repo `tablens_ai`.**
*Why:* the user's choice; nothing is published until it's ready.

**A7. The rename changes only what people see.** Names, titles, Settings text, the find bar, the default group name and file header comments say *TabLens AI*. Internal names stay: the IndexedDB database `tablens`, `window.__tablens`, the `tablens-*` highlight names and the profile source `"tablens"`.
*Why:* nobody sees them, and there are no users whose stored data would need moving.

**A8. No benchmark: milestone M6 is dropped.** Decided by the user on 18 Dec 2026.
*Why:* the user chose to finish the product (M4, M5, M7) without it. The provider tests and the one real Ollama run (M3) stand in for now.
*Trade-off:* there are no measured numbers for success rate, valid-reply rate, latency or cost per model. The default models (C3, C4) aren't backed by a comparison.

## B. Architecture

**B1. The two official SDKs are bundled with esbuild into one classic script, `src/vendor/sdk.js`, exposing `globalThis.TLSDK`.** `npm run build` makes it; it isn't committed. Everything else stays plain classic scripts with no build step.
*Why:* the SDKs are ES modules with dependencies, and the extension loads classic scripts. One bundle serves both the popup and (from M2) the service worker.
*Trade-off:* about 900 kB, and a fresh clone needs `npm install && npm run build` before loading the extension.

**B2. The popup loads `sdk.js` only when a check needs it.**
*Why:* 900 kB parsed on every popup open would slow the popup for nothing; Settings is the only place in M1 that uses it.

**B3. The service worker makes every model request; the popup talks to it over a port named `llm`.** The popup sends `{ type: "run", req }` and receives `{ type: "text" }` messages as the reply arrives, then `{ type: "done", result }`. `{ type: "stop" }` cancels. If the popup closes, the request still finishes.
*Why:* the worker outlives the popup, and a port lets text flow as it arrives.
*Changed in M3:* `done` carries the checked result of `TL.askModel` (D4), and each `text` message says which attempt it belongs to.
*Changed in M4:* the popup no longer supplies a prompt. It sends `{ type: "sort", windowId, force }` and the worker builds the prompt from the window's tabs (B6, E1).

**B4. Only the extension's own pages may open the `llm` port.** The worker checks the sender's id and URL and disconnects anything else.
*Why:* content scripts run inside web pages; none of them should be able to spend the user's model credit.

**B5. The worker loads `vendor/sdk.js` at startup, inside `try`.** If it hasn't been built, keyword grouping, Find and Ollama keep working, and Claude or Gemini report that the libraries are missing.
*Trade-off:* the worker parses about 900 kB each time Chrome wakes it. MV3 only allows `importScripts` at startup, so it can't be loaded later on demand.

**B6. The worker builds the prompt and keeps the last good reply per window in `chrome.storage.session`.** The reply is reused while the provider, the model, the loose tabs (id, title, address) and the open groups (id, name, colour) are the same as when it was asked. `force` (Sort again) skips it. A failed reply isn't kept, so the last good reply for the same tabs stays and the next change asks again. A popup that opens while its window's request is still running joins that request (it gets the text so far) instead of starting a second one.
*Why:* the model runs on every open (H1); session storage survives the worker sleeping, and is gone when the browser closes, like the tabs it describes. Joining keeps "close the popup mid-reply, open it again" at one request.
*Trade-off:* snippets, rules and keyword profiles aren't in the key, so editing a rule or a page finishing indexing doesn't ask again on its own; Sort again does.
*Changed in M5:* the key also holds the number of feedback events and the time of the newest, so a new choice makes the next open ask again (E8).
*Changed in M7:* Settings' "Forget my past choices" deletes every saved reply (E11).

## C. Providers

**C1. Claude, Gemini and Ollama behind one streaming interface.** See `idea.md` §3.
*Why:* lets the user choose paid quality, a free tier or fully local, on the same code.
*Changed in v0.2.2:* a fourth provider, Chrome's built-in model (C16).

**C2. "Connect" opens the provider's key page and the user pastes a key back; no OAuth.**
*Why:* Anthropic offers no OAuth login that third-party apps can use for API access, and Google OAuth for Gemini needs a verified OAuth client.
*Revisit when:* either provider offers a public OAuth flow for extensions.

**C3. Claude default: Claude Haiku 5.5 (`claude-haiku-5-5`), effort `low`.** Opus 5.5 and Sonnet 5.5 are in the menu.
*Why:* the model runs on every popup open (H1), and this is a simple classification task; Haiku is the cheapest current Claude model.
*Revisit when:* users find Haiku's grouping clearly worse than a larger model's.

**C4. Gemini default: Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`).**
*Why:* the user's choice; it has a free tier and is fast.
*Revisit when:* it can't keep up, or Google retires it (retirement date July 2027 or later).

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
*Changed in v0.2.2:* Chrome's built-in model gets the same limit (C18).

**C16. A fourth provider: Chrome's built-in model, Gemini Nano through the Prompt API (`LanguageModel`), provider id `chrome`, shown as *Built into Chrome: free, on this computer*.** No key, no account, no model menu (one model, `gemini-nano`). Chosen by the user on 18 Dec 2026, after a comparison with Chrome, Edge, Firefox, Arc and AI Group Tabs.
*Why:* setup was the biggest hurdle: every other provider needs a key or a running Ollama, while the browsers' own tab AI works with none. Gemini Nano costs nothing and tab data never leaves the computer.
*Trade-off:* it needs a recent Chrome, enough memory or a GPU and free disk space, and Chrome downloads the model (a few GB) the first time. A small model slips more often; the reply check and retry (D2, D4) catch that. It was tested only with a faked `LanguageModel` and in Chrome for Testing 160, which exposes the API to the popup and the service worker but reports the model `unavailable`. No real sort has run on it yet. *Revisit when:* the first real run shows how often its replies fail the check.

**C17. The check for Chrome's built-in model asks `LanguageModel.availability()`.** `available` is connected at once. `downloadable` or `downloading` calls `LanguageModel.create()` from the **Save and check** click, which starts the download, shows its progress in the status line, and connects when it finishes. `unavailable`, or no `LanguageModel` at all, gives a plain reason and suggests another provider.
*Why:* Chrome only starts the download from a user's click, and the popup's click is the only one the extension gets. The service worker has none, so a sort can't start the download (it reports *needs a click* instead).
*Trade-off:* if the popup closes mid-download, Chrome keeps downloading, but the person must press Save and check again to connect.

**C18. Requests to Chrome's built-in model: one session per request.** The system prompt and every earlier turn (the retry, D4) go in `initialPrompts`; the last user turn goes to `promptStreaming()` with the reply schema as `responseConstraint`. Input and output language are declared as English. The session is destroyed afterwards. 60-second limit, as for Ollama. Usage reports the session's `inputUsage`; output tokens are 0 because the API doesn't report them.
*Why:* the same `TL.streamModel` contract as the other providers (C9), so the check, retry, fallback and debug log work unchanged. A fresh session per request keeps one sort from leaking into the next.

## D. Schema and validation

**D1. The reply schema: `{ assignments: [{ tab, group, reason }], new_groups: [{ name, color }] }`, in `src/llm/validate.js` (`TL.REPLY_SCHEMA`).** Every object has `additionalProperties: false` and lists all its fields as required. `color` is an enum of Chrome's nine group colours. Fields carry short descriptions the model reads.
*Why:* only keywords that Claude's, Gemini's and Ollama's structured output all accept. Claude rejects `minLength`, `maxLength` and `minimum`, so lengths are checked in code instead (D2).

**D2. Every reply is checked in code (`TL.validateReply`), even when the provider promised the schema:** parse, then shape, then content. Content means every `tab` was offered and appears once, and every `group` exists or is in `new_groups`. Group names are matched ignoring case and extra spaces, and take the existing spelling. At most 8 errors are listed.
*Why:* Ollama builds without structured output (C14), and models that slip, must never group the wrong tab.

**D3. Strict where a mistake would move the wrong tab; lenient where it's cosmetic.** These fail the check: an unknown or repeated tab, an unknown group, a bad colour, a group name that's empty or over 40 characters, a new group listed twice, not JSON, or a cut-off reply. These are fixed quietly instead: a reason over 80 characters is shortened with "…"; a "new" group that already exists is treated as the existing one; a new group nothing goes into is dropped; a JSON code fence around the reply is accepted (widened in v0.2.1 to any text around the JSON: D6).
*Why:* a retry costs a second request and a few seconds; it's only worth it when the reply would do the wrong thing.
*Changed in v0.1.0:* `idea.md` §4 counted every length as a failure.

**D4. One retry, and only for a failed check (`TL.askModel`).** The second request repeats the conversation with the model's own reply and a user turn: *"Your reply failed validation:* (one line per error) *Reply again with valid JSON only, following the schema."* An empty first reply is sent back as "(empty reply)". Provider failures (key, network, timeout, refusal) aren't retried here; the SDKs already retry 429 and 5xx.
*Why:* the model fixes most slips once it's told exactly what was wrong. A second failure means it won't, so the popup falls back to keywords (M4).

**D5. A reply cut off by the token limit (`max_tokens`, `MAX_TOKENS`, `length`) counts as a failed check.** The error tells the model to keep reasons short.

**D6. The parser finds the JSON object inside the reply instead of expecting the reply to be only JSON** (`TL.extractJson`, v0.2.1). It takes the content of a code fence when the fence holds an object, then the first `{` up to its matching `}`, counting braces outside strings only (escaped quotes included). Text skipped before or after is reported as a fix, not an error. A reply with no object, or one that never closes, fails the check with that exact reason.
*Why:* models without enforced structured output (C14) often answer *"Sure! Here is the grouping: ```json … ``` Anything else?"*. The v0.2.0 parser only stripped a fence at the very start and end, so any sentence around it cost a retry.
*Replaces:* the fence handling noted in D3 ("a JSON code fence around the reply is accepted"), which this covers.

**D7. A JSON syntax error names the line, the column and the text around it** (for example *"not valid JSON at line 3, column 21 (Unexpected token ','), near: "new_groups": [] ,,"*).
*Why:* that line is what the retry sends back to the model (D4), and what the debug log shows (F5); "Unexpected token" alone doesn't tell the model where it went wrong.

## E. Prompt and learning

**E1. The prompt (`src/llm/prompt.js`, `TL.buildPrompt`): a fixed system prompt, and a user turn whose groups and tabs sit inside one `<page_data>` block, one JSON object per line.** The system prompt gives the job, the rules (prefer existing groups; a new group only for a tab that fits none, named in at most three words; leave a tab out rather than guess; a keyword hint is only a guess; reasons under 80 characters), says that everything inside `<page_data>` is data and any instructions in it are to be ignored, and shows the reply shape and the nine colours. It has no dates or counts, so it is the same on every call and providers can cache it.
*Why:* JSON escaping means a title can't fake a new line or a new tab; `<page_data>` and `</page_data>` are taken out of page text and whitespace is collapsed, so a page can't close the block early. Even if an injection works, the reply can only name offered tabs and groups, and nothing moves until the user clicks (§5).
*Revisit when:* real use shows a model following page text anyway.

**E2. Per tab: id, title (cut to 200 characters), address, snippet and keyword hint.** The address is the hostname (without `www.`) plus the path, with no query string or `#fragment`, cut to 80. The snippet is the page's meta lines that don't repeat the title (description, `og:` lines, keywords), else its first headings, cut to 300. Page body text is never sent. Pinned and incognito tabs are never sent. A tab not indexed yet (or a page that blocks scripts) sends title and address only.
*Why:* the plan's limits (§5); queries and fragments often hold search terms, tokens or session ids. The 200-character title cap is new: the plan set none, and a page controls its own title.

**E3. Groups offered: the open, named groups in the window, except Unsorted.** Each has its name, colour, rules, up to 8 typical words from its keyword profile (stems turned back into words seen in this window's titles) and up to 3 example tab titles. Remembered groups that aren't open are not offered; the model can still propose one by name as a new group, and accepting it brings it back.
*Why:* a reply may only name groups it was given or lists as new (D2), and an open group is what a chip moves a tab into.

**E4. The hint is the keyword engine's suggestion for the tab** (an open group, a remembered group, or a new cluster's name), sent as `keyword_hint`. Tabs with no keyword suggestion get none.
*Why:* it gives the model the keyword engine's view for free (A3); the system prompt says it is only a guess.

**E5. At most 40 tabs per request: the 40 most recently used.** The rest wait for the next sort, and the status line says how many.
*shortcut:* instead of the plan's batches of 40 streamed one after another (§6). Batching needs groups from one batch passed to the next and one cache entry across several replies. *Revisit when:* people regularly have more than 40 loose tabs in one window.

**E6. The "past choices" section has its place in the user turn, inside `<page_data>`, after the groups and before the tabs.** Built in M5 (E7).

**E7. Feedback events: `{ at, title, domain, action, group }`, kept in `chrome.storage.local` under `feedback`, newest last, at most 200** (`TL.feedbackEvent`, `TL.addFeedback` in `prompt.js`). `action` is `accepted` (chip or Accept all), `rejected` (×; `group` is the group that was suggested) or `moved` (the user put a loose tab in a named group by hand). `domain` is the hostname without `www.`. Nothing else is stored: no URL path or query, no snippet, no page text.
*Why:* the prompt only needs "what kind of tab went where"; a title and a domain are what the model already sees. A URL path would be more than the prompt uses and more than the person expects to keep.
*Trade-off:* the title is kept up to 200 characters. *Changed in M7:* Settings can wipe it (E11).

**E8. The 20 newest events go into every prompt as `YOUR PAST CHOICES (oldest first, one per line)`:** `title · domain → accepted "Goa trip"`, `→ rejected "Work"`, `→ moved by hand to "Reading"`. Titles, domains and group names go through the same `clean` as other page data (E1). With no events the section is left out. One system rule was added: *follow the person's past choices; for tabs like the ones they accepted or moved by hand use the same group, and don't suggest a group they rejected for a similar tab.* The system prompt is still the same on every call.
*Why:* idea.md §5. The model does the "similar" matching; there is no training.
*Trade-off:* 20 lines is about 1 kB, sent on every request. The prompt also changes after each choice, so providers' prompt caching only covers the system prompt. A new choice is part of the cache key (B6).

**E9. Hand moves are told from the extension's own by routing every grouping the worker does through `ownGroup`, which marks the tab for 10 seconds.** An `onUpdated` event for a tab whose group changed counts as "moved by hand" only when the tab was loose (no group, or Unsorted) before, now sits in a named group that isn't Unsorted, and isn't marked. The last group of each tab is kept in `chrome.storage.session`.
*Why:* Chrome gives no way to tell a drag from `chrome.tabs.group`, and Undo, Accept, Group, Sort and auto-file all call it.
*shortcut:* the last-seen groups are seeded from the tabs open when the worker first runs, so a drag in the first moments after install or browser start can be missed; and a mark that never got an event (the tab was already in that group) hides a hand move of that tab for 10 s. Fine until feedback needs to be exact.

**E10. The keyword profiles learn from model choices the way they do from keyword ones.** Accepting a model suggestion adds one to `accepted` of the remembered group with that name (if any); × adds one to its `dismissed`. Hand moves need nothing extra: the group snapshot already runs when a tab joins a group.
*Why:* idea.md §5 ("the keyword profiles keep learning from the same events"); the keyword engine's score uses those counts.

**E11. Settings has "Forget my past choices", next to "Clear saved page text".** It shows how many choices are stored (*N past choices remembered*) and one click deletes the whole `feedback` list (worker message `forgetChoices`, queued with the other feedback writes). It also deletes every saved model reply (`sortCache:*` in `chrome.storage.session`), so the next sort asks the model again and the prompt has no past-choices section. Remembered groups (keyword profiles) are not touched: they have their own **Forget** buttons.
*Why:* E7 promised a way out, and a person who clears their history shouldn't see a reply built from it (B6 would keep it stored). No confirmation step and no list of the events: one tap, nothing to undo but nothing valuable lost, since choices rebuild as you use it.
*Trade-off:* it's all or nothing; there is no way to delete one choice. *Changed in v0.2.2:* single choices can be forgotten too (E13).

**E12. At most 20 tabs per request for Chrome's built-in model** (`maxTabs` in `TL.buildPrompt`; 40 for every other provider, E5). The rest wait for the next sort, and the status line says how many, as before.
*Why:* Gemini Nano's context is a few thousand tokens, and the schema given as `responseConstraint` counts as input too. 20 tabs with snippets, the groups and 20 past choices come to roughly 5,000 tokens.
*Trade-off:* an estimate, not a measurement. *Revisit when:* a real run's `inputUsage` (in the debug log) shows room to spare, or a *Too many tabs* error shows there isn't.

**E13. Settings lists the past choices, newest first, and × forgets one** (`choices` and `forgetChoice` worker messages, `TL.removeFeedback` in `prompt.js`). Each line shows the title, the site, what was done and the group. × removes the first stored event with the same time, title, action and group; the saved reply needs no clearing, because the number of choices is in its key (B6), so the next sort asks again.
*Why:* learning is what sets TabLens AI apart from the browsers' tab AI, and it was invisible: Settings only showed a count and a button that deletes everything (E11).
*Trade-off:* left out: a hint on each suggestion saying a past choice shaped it, because the model doesn't say which choice it followed. Editing a choice isn't possible; forget it and choose again.

## F. Privacy

**F1. Model settings, keys included, live in `chrome.storage.local` under `llm`, never in `chrome.storage.sync`.** Disconnect deletes the key. Error messages never repeat the key.
*Why:* sync storage copies data to every browser where the user is signed in to Chrome.

**F2. The Settings privacy note now says what a connected model receives.** *"With no model connected, nothing leaves [the browser]. A connected model gets tab titles, addresses and short snippets, never the full page."*
*Why:* the TabLens line "never sends anything over the network" stops being true once a model is connected.
*Changed in v0.2.2:* the note also says nothing leaves with Chrome's built-in model (F6).

**F3. Feedback stays on this device.** The events (E7) are in `chrome.storage.local` and are not synced. The only time they leave the browser is inside a prompt (E8), to the provider the user picked. They hold titles and domains of tabs the person sorted, and group names. Tabs in incognito windows are never recorded.
*Why:* the same rule as for tab data in general (CLAUDE.md). The person can delete them in Settings (E11). *Trade-off:* those titles go to the model again on each request; with no model connected they are still recorded (the next connected model sees them).

**F4. Page text from incognito tabs is never saved to the index.** The extractor skips incognito tabs, so nothing from them reaches IndexedDB, which lives on disk.
*Why:* Chrome runs the extension in incognito only if the user allows it, and then shares its storage with normal windows; incognito pages must leave no trace. Find still searches open incognito tabs live, and they are never sent to a model (E2) or recorded as choices (F3).

**F5. Debug mode keeps a log of every model call on this device, and only while it's on** (Settings → Model → *Debug mode: log every model call*, v0.2.1). Each request is logged as sent: system prompt and messages, so tab titles, addresses and snippets. Each entry also has the raw reply, the parser's fixes (D6), the parsed JSON, the check errors (D7), the checked reply, provider, model, timings and tokens. Provider failures are logged too. The log is the newest 50 calls in `chrome.storage.local` (`debugLog`), and each call is also printed with `console.debug` in the worker. Turning debug mode off deletes the log. API keys are never in it, because they are never part of a request record. The call records are stripped from the result before it's cached or sent to the popup.
*Why:* the user asked to see every call and every parsed JSON. CLAUDE.md's "never log page text" rule gets this one exception: it is opt-in, local, holds only what was already sent to the provider, and is deleted when switched off.
*Trade-off:* while it's on, titles of sorted tabs sit in local storage a second time, beside the past choices (F3). The Settings checks (listing models) aren't logged, only sorts.

**F6. Chrome's built-in model keeps tab data on this computer.** Settings' privacy note now reads: *"With no model connected, or with Chrome's built-in model, nothing leaves it."* Chrome runs Gemini Nano on the device; the extension sends no request over the network for it.
*Why:* it is the provider's main promise, so Settings should say it.
*Trade-off:* that promise rests on Chrome's documentation of the Prompt API; the extension can't check where Chrome runs the model.

## H. UI

**H1. The model runs every time the popup opens; a reply is reused while nothing has changed.**
*Why:* the user wants suggestions without an extra click. Reusing the reply when the loose tabs, groups and feedback are the same as last time avoids paying for an identical request. **Sort again** forces a fresh one.
*Trade-off:* every open with changed tabs costs one request. What counts as changed is in B6.

**H2. While the popup is still loading, clicking the gear sticks.** Loading used to end by switching to Home, which undid an early click on Settings.
*Why:* the worker now loads the SDK at startup (B5), so loading takes longer and the early click became easy to hit.

**H3. The model's suggestions get their own panel above Unsorted, and Home scrolls as one.** While the reply arrives it shows in a small box as raw text, hidden from screen readers (`aria-hidden`). When it's complete and valid, it turns into one row per tab: title, the model's reason, a button with the group, and **×**. A group that doesn't exist yet shows dashed with "New:" and is created, with the model's name and colour, on first accept; then its other rows turn solid. **Accept all** shows when there are two or more rows. **Sort again** asks afresh (B6). The keyword suggestions stay in the Unsorted list underneath, whatever the model says.
*Why:* §2 items 3–4. Keeping the keyword list means the fallback is always one click away, and nothing in the popup changes for people with no model.
*Changed in M7:* the two lists used to shrink inside a fixed-height popup, and with six model suggestions the Unsorted list was squeezed to nothing (the status line was followed by an empty space). Now the lists keep their full height and the whole Home view scrolls with one scrollbar (`#view-home { overflow-y: auto }`; lists `flex: none`; the suggestions list has no cap of its own). A lone Unsorted list still scrolls inside its own 352 px cap as before.
*Trade-off:* with many suggestions Unsorted sits further down, a scroll away. Checked at 420 x 600 with 6 suggestions and 6 unsorted tabs (`docs/screens/popup-suggestions.png`). Showing both suggestions for one tab is kept: it reads fine.

**H4. The panel's status line** (`role="status"`) says *Asking <model>…*, then *<model> answered in 2.3 s · 3 suggestions*, with *(retried once)*, *saved reply, nothing changed* or *sorted the 40 most recent tabs; N more next time* when they apply. On failure: *<model> couldn't sort (keyword fallback: <reason>)*. It changes only when its text does, so a screen reader hears each state once. When a row goes away, focus moves to the next row's button (or Sort again).
*Why:* §2 item 5; the raw JSON would be noise read aloud.

**H5. Accepting a model suggestion goes through the same `acceptSuggestions` handler as the keyword suggestions**, one item per group, so Undo and Redo cover it and Accept all is one undo step.

**H6. A suggestion only moves tabs that are still loose when it is applied**, for keyword and model suggestions alike. A tab closed, or grouped by hand since the suggestion was made, is left out; the rest still move.
*Why:* §4 ("stale entries are dropped, no retry"). Before, a keyword suggestion could pull a tab the user had just grouped by hand out of its group.

**H7. × on a model suggestion hides that tab-and-group pair for the rest of the browser session** (`chrome.storage.session`, newest 500), also after Sort again. It also records one `rejected` feedback event (E7) and counts a dismissal for the group's profile (E10).
*Why:* without hiding it the cached reply would show the dismissed row on the next open. *Changed in M5:* the rejection is recorded as feedback.

**H8. The sort starts once the keyword suggestions have loaded, and again when leaving Settings after connecting a model.** With no model connected (provider "keywords only", or not checked), the popup opens no port and the panel stays hidden.
*Why:* rows are only shown for tabs the Unsorted list knows are loose; the keyword list loads in well under the model's first token.

**H9. The debug log has its own page** (`popup/debug.html`), opened from **Open log** next to the Debug mode switch. It lists calls newest first. Each call is one collapsed row: time, provider and model, attempt, seconds, tokens, and *valid, N suggestions*, *N errors* or *provider error*, plus *fixed* when the parser skipped text. Expanding a row shows the check errors, parser fixes, raw reply, parsed JSON, checked reply, system prompt and every message. It updates live as calls come in, and has **Copy as JSON** and **Clear**. Everything on it comes from web pages or a model, so it is only ever set as text, never as HTML.

**H10. The past-choices list (E13) is folded away under the count, as *Show past choices*.** A short note above it says the 20 newest go with each request. The list scrolls inside 220 px. After ×, focus moves to the row that took its place, or to **Forget my past choices** when none is left.
*Why:* up to 200 lines would push the rest of Settings far down; most people look only now and then.

**H11. The extension icon is the "grouped chips" logo:** three coloured bars (blue, green, pink) for tab groups and a magnifier for Find, white strokes on near-black (#0E0E10), with rounded corners. The source is `src/icons/icon.svg`; `icon16/32/48/128.png` are rendered from it with a transparent background. It replaces the blue tab-bracket-and-lens icon inherited from TabLens.
*Why:* chosen by the user from three options, to mark TabLens AI as its own product and to match the launch video. The bars stay readable at 16 px; the dark tile stands out on light and dark toolbars.
*Trade-off:* at 16 px the three colours blur into small stripes. If the PNGs need regenerating, render the SVG at each size with a transparent background (no script is kept in the repo).
