# TabLens AI: plan

**Status:** shipped v0.2.2 (18 Dec 2026): v0.2.1 plus Chrome's built-in model as a free, on-device provider and a list of past choices you can forget one by one (below). M1–M5 and M7 done; M6 (benchmark) dropped (A8). Milestones are in §8. Open questions Q1–Q4 decided on 17 Dec (§11).

## 1. Problem

TabLens groups tabs by matching keywords. It learns a keyword profile for each group, scores every loose tab against those profiles (TF-IDF, cosine), and leaves out a tab whose score falls short. Matching words this way misses what a page is *about*:

- "Kayak: DEL → GOA" and "Taj Exotica Goa reviews" share almost no words, but both belong to *Goa trip*.
- A new topic needs two or three similar tabs before a cluster forms, so one new tab gets no suggestion.
- The group names it makes up are just the most frequent shared words ("flights goa"), not what a person would call the group.

TabLens AI asks an LLM instead. The model reads each tab's title, domain and a short snippet, plus your groups and how you sorted tabs before, and returns suggestions with a reason for each. The keyword engine stays for three jobs: an instant answer while the model works, a list of likely groups to put in the prompt, and a fallback when there's no model or the model fails.

## 2. What the user sees

1. **First run:** the popup works the same as TabLens (keyword suggestions). A banner reads *Connect a model for smarter grouping*.
2. **Settings → Model**: pick one provider:
   - **Claude**: **Connect Claude** opens `console.anthropic.com/settings/keys` in a new tab. You sign in there, create a key and paste it back. TabLens AI checks the key with one tiny request and shows **Connected ✓** or the error.
   - **Gemini**: **Connect Gemini** opens Google AI Studio's API-key page. The free tier needs no card. Same paste-and-check step.
   - *Changed in v0.1.0:* the Claude key page is now `https://platform.claude.com/keys/api-keys` (the Console address redirects there), and the check lists models instead of sending a request, so it costs no tokens (decisions C5, C7).
   - **Ollama**: a URL field (default `http://localhost:11434`) and a menu of the models you have installed (read from `/api/tags`). No key.
   - A model menu for each provider and a **Disconnect** button.
3. **Sorting:** the Unsorted list first shows the keyword suggestions. **Every time the popup opens**, the model runs, and its reply **streams into a panel above the list as it arrives**. If nothing has changed since the last reply (same loose tabs, groups and feedback), the cached reply is shown and no request is made. **Sort again** forces a fresh request. When the reply is complete and valid, the panel turns into suggestion chips (*tab → group*, with the reason). One click accepts a chip, **×** rejects it, and **Accept all** accepts every suggestion.
4. **New groups:** the model may propose a group that doesn't exist yet, with a name and colour. It shows as a dashed chip and is created the first time you accept it.
5. **Status line:** which model answered, how long it took, and *(retried once)* or *(keyword fallback: reason)* when that happened.

*Changed in v0.1.0:* the keyword suggestions stay in the Unsorted list under the model's panel (H3). The cached reply is reused while the provider, model, loose tabs and open groups are unchanged; feedback joined that in M5 (B6, E8). **×** hides a suggestion for the browser session and also records it as feedback (H7).

### Why there is no real "log in with Claude"

Anthropic has no OAuth login that third-party apps can use to get API access. Claude.ai subscription logins can't be used by other apps either. So **Connect Claude** opens the Console's key page (you log in there), and you paste the key back. Gemini works the same way. Real Google OAuth would need a verified Google Cloud OAuth client, which is too much for v1.

## 3. Providers

One small interface, in `src/llm/`:

```
provider.stream({ system, messages, schema, signal }) → async iterator of text chunks,
                                                        then { text, usage, model, ms }
```

| Provider | Library | Forces JSON with | Streaming | Default model |
|---|---|---|---|---|
| Claude | `@anthropic-ai/sdk`, official | `output_config.format` (JSON schema) | `messages.stream()` | `claude-haiku-5-5`. `claude-opus-5-5` and `claude-sonnet-5-5` in the menu. |
| Gemini | `@google/genai`, official | `responseMimeType: application/json` + `responseSchema` | `generateContentStream` | `gemini-3.5-flash-lite` (GA; thinking level minimal by default) |
| Ollama | plain `fetch` (local REST) | `format: <schema>` on `/api/chat` | NDJSON stream | first installed model |
| Fake | none | n/a | replays canned text | used by unit tests and the e2e tests |

*Changed in v0.2.2:* a fourth provider, **Chrome's built-in model** (Gemini Nano through the Prompt API, `LanguageModel`): no key, `responseConstraint` for the schema, `promptStreaming()` for the stream, at most 20 tabs per request (C16–C18, E12).

*Changed in v0.1.0:* the interface is one function, `TL.streamModel(llm, req, onText)`, which calls `onText` with each piece of text and returns one result (decision C9).

Notes:
- **Build step.** The two SDKs are bundled into `src/vendor/` with one `esbuild` command (`npm run build`). The rest of the extension stays as plain classic scripts with no build step, like TabLens. The bundle is not committed.
- **Claude in the browser.** The SDK needs `dangerouslyAllowBrowser: true`. That's acceptable here because the key is the user's own and never leaves their browser except to go to Anthropic. Effort is set to `low` (this is a simple classification task). If the reply has `stop_reason: "refusal"`, TabLens AI uses the keyword suggestions instead. When Opus 5.5 or Sonnet 5.5 is picked, server-side `fallbacks: "default"` is turned on.
- **Ollama and CORS.** Ollama rejects requests from extensions unless it's started with `OLLAMA_ORIGINS=chrome-extension://*`. The settings page detects a 403 and shows that exact line.
- **Where requests run.** The service worker sends every request. The popup subscribes over a `chrome.runtime` port and receives the chunks. If the popup closes mid-reply, the request still finishes and the result is cached until the tabs change.

## 4. Reply format, validation and retry

### Schema (draft)

```json
{
  "assignments": [ { "tab": 12, "group": "Goa trip", "reason": "hotel booking in Goa" } ],
  "new_groups":  [ { "name": "Goa trip", "color": "cyan" } ]
}
```

- `tab`: an integer from the prompt's tab list.
- `group`: an existing group name, or a name listed in `new_groups`.
- `reason`: at most 80 characters.
- `color`: one of Chrome's nine group colours.
- A tab the model leaves out stays unsorted. That is allowed: a model that isn't sure should say nothing.

### The check (`src/llm/validate.js`)

Every reply is checked on our side, even when the provider promises valid JSON:

1. `JSON.parse`.
2. Check the shape against the schema: types, required fields, lengths, colour list. This is a small hand-written validator for this one schema, not a library.
3. Check the content: every `tab` id exists and is still loose. No tab appears twice. Every `group` exists or is listed in `new_groups`.

### Retry

If any check fails, the conversation is sent again once, with the model's reply and a user turn saying *"Your reply failed validation: `<exact error list>`. Reply again with valid JSON only."* If the second reply also fails, the popup shows the keyword suggestions and the status line says why.

A reply that passes but refers to a tab that has since been closed keeps its other assignments. Only the stale entries are dropped, and no retry is made.

*Changed in v0.1.0:* cosmetic slips (a long reason, a "new" group that already exists) are fixed quietly instead of failing (decision D3). Dropping closed tabs happens when suggestions are applied, so it moves to M4. Ollama builds without structured output get the schema in the prompt instead (C14).

## 5. Prompt and learning

**System prompt** (stays the same between calls, so Claude can cache it): the job, the rules (leave a tab out rather than guess; prefer existing groups; names of at most three words), and the schema.

**User turn** (built fresh each time):
- **Tabs:** `id`, title, address and snippet.
  - The address is the hostname plus path, without the query string or `#fragment`, cut to 80 characters.
  - The snippet is the meta description, or the first headings, cut to 300 characters.
  - No body text is sent.
- **Groups:** name, colour, rules, top terms from the keyword profile, and up to three example tab titles.
- **Hint:** the keyword engine's best candidate group for each tab, labelled as a hint.
- **Your past choices:** the 20 most recent feedback events, as a list of *title · domain → accepted "Goa trip"*, *→ rejected "Work"*, *→ moved by hand to "Reading"*.

**Learning loop.** Accepting a chip, rejecting a chip, and dragging a tab into a group by hand each record one event. Up to 200 events are kept in `chrome.storage.local`, and the 20 newest go into the prompt. The keyword profiles keep learning from the same events, as in TabLens. This is the "suggestions improve" part. Nothing is trained, and nothing leaves the browser except inside the prompt.

*Changed in v0.1.0:* the events hold only title, domain, action and group name (E7); the prompt section is `YOUR PAST CHOICES` inside `<page_data>`, with one system rule (E8); hand moves are told from the extension's own by marking every grouping the worker does (E9); the cache key includes the newest event (B6). Events are recorded even with no model connected.

**Page text is data, not instructions.** Snippets go inside a clearly marked block, and the system prompt says to ignore any instructions in it. Even a successful injection can only produce a wrong grouping suggestion, because the reply can only name tab ids and group names, and nothing happens until the user clicks.

*Changed in v0.1.0:* groups and tabs both go inside one `<page_data>` block as one JSON object per line, and titles are cut to 200 characters (E1, E2). Only groups open in the window are offered; remembered groups that are closed reach the model only as a keyword hint (E3).

## 6. Edge cases

| Case | Behaviour |
|---|---|
| No provider connected | Keyword suggestions only, as in TabLens. |
| Bad or revoked key (401/403) | Keyword fallback, plus a **Reconnect** banner in Settings. |
| Rate limited (429), offline, timeout (20 s) | Keyword fallback; the status line gives the reason. No automatic retry beyond the SDK's own. |
| Ollama not running / CORS 403 | Message explains `ollama serve` or the `OLLAMA_ORIGINS` line. |
| Many tabs (over 60 loose) | Sent in batches of 40, each batch streamed in turn. Groups proposed by the first batch are passed to the next. *Changed in v0.1.0:* one request takes the 40 most recently used loose tabs; the rest wait for the next sort (E5). |
| `chrome://`, PDFs, pages that block scripts | Title and address only, no snippet. |
| Pinned tabs, incognito windows | Never sent. |
| Tabs close or move during a request | Stale assignments dropped (§4). |
| Popup closed mid-stream | Request finishes in the worker; result is cached for the next open. |
| Reply truncated (`max_tokens`) | Counts as a validation failure, so the one retry applies. |

## 7. Benchmark

*Dropped on 18 Dec 2026 (decision A8). Nothing in this section will be built; it's kept as the original design.*

`npm run bench` runs a fixed task set against two models and writes `docs/bench.md`.

- **Task set** (`tests/bench/tasks.json`): about 20 tasks. Each is a list of tabs (title, address, snippet), optional existing groups, and the labelled correct grouping. They're built from the test pages in `tests/e2e/site/` (trip, k8s, jobs, react…) plus hand-written mixed windows, with some deliberately hard tasks: single new topic, same domain but different topics, different domains but same topic. Version-stamped.
- **Models:** Gemini 3.5 Flash-Lite vs Claude Haiku 5.5. The keyword engine runs as a third row for comparison. Ollama can be added with `--provider ollama`.
- **Measures, per model:**

| Model | Success | Valid JSON (1st try / after retry) | Latency p50 (first token / total) | Cost per task |
|---|---|---|---|---|

  - **Success:** share of tasks where the model's grouping matches the labelled one with pairwise F1 ≥ 0.8. Mean F1 is shown too.
  - **Valid JSON:** passes all three checks of §4.
  - **Latency:** wall clock, measured in the same Node process.
  - **Cost:** reported input and output tokens × price from a small table in the script. Free tier = $0, and the paid price is also shown for comparison.
- **Credentials:**
  - Claude: `ant auth login` (browser sign-in, Console account) or `ANTHROPIC_API_KEY`.
  - Gemini: `GEMINI_API_KEY`.
  - Running it spends real credit, so ask first.
- It uses the same `src/llm/` code as the extension, so the numbers describe what ships.

## 8. Milestones

- [x] **M0 Setup:** new repo, copied only what's needed from TabLens v0.3.2 (§10), wrote this plan.
- [x] **M1 Rename and settings:** rename everywhere (Find in tabs stays). Model page in Settings with Connect buttons, key check and Ollama model list.
- [x] **M2 Providers and streaming:** `src/llm/` with Claude, Gemini, Ollama and Fake. esbuild bundle. Worker-to-popup streaming over a port.
- [x] **M3 Schema, validation, retry, fallback** (§4), with unit tests on the Fake provider covering: valid, bad JSON, wrong shape, unknown tab, retry succeeds, retry fails.
- [x] **M4 Prompt and popup:** prompt builder (§5), streaming panel turning into chips, new-group chips, status line.
- [x] **M5 Learning:** feedback events, the prompt's "past choices" section, tests.
- [ ] ~~**M6 Benchmark:**~~ *Dropped (A8).* Was: task set, `npm run bench`, first `docs/bench.md` table (after the user agrees to the cost).
- [x] **M7 Ship v0.2.0:** `docs/usage.md`, e2e tests updated for the new popup, README. Also a way to forget past choices and a popup layout fix.

### What's built (M1, v0.1.0)

- **Rename:** everything a person sees says TabLens AI; internal ids stay (A7).
- **Settings → Model** (screenshot: `docs/screens/settings-model.png`): provider menu (keywords only, Claude, Gemini, Ollama), Connect button, key or address field, model menu, **Save and check**, **Disconnect**, and a status line.
- **`src/llm/connect.js`:** provider list, defaults, the check, and plain-language error messages.
- **`src/llm/sdk-entry.mjs` → `npm run build` → `src/vendor/sdk.js`** (B1, B2).
- **Tests:** `tests/connect.test.js` (11 unit tests with fake SDKs and a fake fetch) and `tests/e2e/model.js` (15 checks in Chrome, with faked provider answers; `REAL_NETWORK=1` sends a junk key to the real APIs).
- **Not yet:** nothing uses the model for grouping. That is M2–M4.

### What's built (M2, v0.1.0)

- **`src/llm/providers.js`:** `TL.streamModel` for Claude, Gemini, Ollama and a fake provider for tests, with the 20 s limit, cancel, and plain error messages (C9–C13).
- **Worker ↔ popup port `llm`** (B3, B4). The worker loads the SDK bundle at startup (B5).
- **Tests:** `tests/providers.test.js` (12 unit tests with fake SDKs and streams) and `tests/e2e/stream.js` (15 checks in Chrome). In that test a slow fake Ollama server shows the first text reaching the popup about 750 ms before the reply ends, while Claude and Gemini run through the real SDKs in the worker against faked answers.
- **Fixed on the way:** an early click on the gear while the popup was loading got undone (H2).
- **Not yet:** nothing in the popup starts a request. The prompt, validation and suggestion chips are M3–M4.

### What's built (M3, v0.1.0)

- **`src/llm/validate.js`:** `TL.REPLY_SCHEMA`, `TL.validateReply` and `TL.askModel` (ask, check, retry once with the errors) (D1–D5). The worker's `llm` port now returns checked replies.
- **Ollama fixes from a real run:** a build without structured output answered 501 (C14), and a cold model load took 26 s (C15).
- **Tests:** `tests/validate.test.js` (15 unit tests: valid, bad JSON, wrong shape, unknown and repeated tabs, unknown group, bad new groups, retry succeeds, retry fails, provider failure not retried). `tests/e2e/stream.js` now also retries a bad first reply through the worker (18 checks).
- **Real model, once:** the worker sent a 3-tab prompt to local `gemma4:e4b` through Ollama in Chrome. The reply was valid first time, made a new "Travel Planning" group for the Goa flight and hotel, and put the Kubernetes doc in "Work". First text after 6.5 s, done in 8.7 s. Not a benchmark.
- **Not yet:** the popup doesn't start a request. The prompt, the chips and the keyword fallback in the popup are M4.

### What's built (M4, v0.1.0)

- **`src/llm/prompt.js`:** `TL.buildPrompt` turns the loose tabs, the open groups and the keyword hints into the system prompt and user turn (E1–E6). At most 40 tabs per request (E5).
- **Worker:** the `llm` port now takes `{ type: "sort", windowId, force }`. The worker collects the window's loose tabs (the same ones the Unsorted list shows), builds the prompt, asks the model, and keeps the last good reply per window so an unchanged window costs no request (B6).
- **Popup:** every open with a model connected starts a sort. The reply streams into a panel above Unsorted and turns into suggestion rows (tab → group, with the reason): one click accepts, **×** dismisses, **Accept all**, dashed new groups, **Sort again**, and a status line with the model, the time, *(retried once)* or *(keyword fallback: …)* (H3–H8). Accepting uses the keyword suggestions' handler, so Undo covers it; tabs grouped or closed since the reply are left alone (H5, H6).
- **Tests:** `tests/prompt.test.js` (10 unit tests: address trimming, cuts, no body text, pinned and incognito left out, the data block, groups, the hint, the 40 cap, a stable system prompt). `tests/e2e/stream.js` now opens fixture tabs and a fake Ollama server: the prompt is built in the worker, the reply streams into the popup, a chip really moves a tab into the model's new group, a reopen uses the saved reply, Sort again asks again, a model that fails twice shows the keyword fallback, and Accept all is one undo step (42 checks).
- **Not yet:** feedback events and the "past choices" section (M5, below). No real model was asked during M4; all replies were faked.

### What's built (M5, v0.1.0)

- **Feedback events** (E7): accepting a model suggestion (chip or Accept all), × on one, and dragging a loose tab into a named group by hand each add one event to `chrome.storage.local` (`feedback`, 200 kept). Extension moves (Accept, Group, Undo/Redo, Sort, auto-file) are not counted as hand moves (E9).
- **Prompt:** the 20 newest events go in as `YOUR PAST CHOICES`, plus one system rule (E8). A new event changes the cache key, so the next open asks again (B6).
- **Profiles:** accepting or rejecting a model suggestion also updates the matching remembered group's accepted/dismissed counts, like keyword ones (E10).
- **Tests:** `tests/prompt.test.js` gains 5 unit tests (event contents, cap of 200, 20 newest, cleaning, system rule). `tests/e2e/stream.js` now also accepts and rejects a suggestion, moves a tab by hand, checks Undo records nothing, and checks the next request's user turn has the past-choices lines (51 checks).
- **Not yet:** no screen to see or clear what is remembered. No real model was asked; all replies were faked.

### What's built (M7, v0.2.0)

- **Forget my past choices** (E11): a row in Settings shows how many choices are stored and deletes them, together with every saved model reply, so the next sort starts fresh. Remembered groups are separate and keep their own Forget buttons.
- **Popup layout** (H3): Home now scrolls as one, so six model suggestions no longer squeeze the Unsorted list to nothing.
- **Docs:** `docs/usage.md` rewritten for everything a user can see or do; README updated; screenshots in `docs/screens/` (`settings-model.png`, `popup-suggestions.png`). Version 0.2.0 in the manifest, `package.json` and the decision log.
- **Tests:** `tests/e2e/stream.js` gains 3 checks for forgetting choices (54 checks). No real model was asked in M7; all replies were faked.
- **Not done:** the benchmark (M6, dropped), so the default models have no measured comparison; batches of 40 tabs (E5); deleting a single past choice.

### Added in v0.2.1

- **Better JSON parsing** (D6, D7): the reply's JSON object is found inside code fences and surrounding sentences, with braces in strings handled; syntax errors give line, column and nearby text. Fewer retries for local models without structured output.
- **Debug mode** (F5, H9): a Settings switch logs every model call (request as sent, raw reply, parser fixes, parsed JSON, check errors, timings, tokens) on this device; **Open log** shows them on a debug page. Turning it off deletes the log.
- **Tests:** `tests/validate.test.js` 19 (4 new: extraction, unclosed fence, error position, per-attempt records); `tests/e2e/stream.js` 65 (11 new: a fenced reply with text around it sorts first time; the log's contents, retry attempts, no API key or query string; the debug page; switching off deletes the log).

### Added in v0.2.2

- **Chrome's built-in model** (C16–C18, E12, F6): *Built into Chrome* in the provider menu. No key; Save and check downloads Gemini Nano the first time, with progress. Sorts run on the device, 20 tabs at a time.
- **Past choices in Settings** (E13, H10): *Show past choices* lists what the model learns from, newest first; × forgets one.
- **Tests:** unit tests 106 (connect 15, providers 15, prompt 17, among others; new: the built-in model's check, download progress, request shape and errors; `maxTabs`; `removeFeedback`). E2E: `model.js` 17, `stream.js` 68 (new: the provider's Settings rows and check; the list, forgetting one choice, focus).
- **Not done:** no real sort with Gemini Nano yet (Chrome for Testing reports it unavailable), so its reply quality and the 20-tab cap are unmeasured.

## 9. Name

**Decided: TabLens AI** (repo `tablens_ai`). The options that were considered:

| Name | Note |
|---|---|
| **TabLens AI** | Keeps the link to TabLens; clear about what changed. |
| **Tabwise** | Short, says "sensible about tabs". |
| **Tabsmith** | Hints at crafting groups. |
| **Sortab** | Says exactly what it does. |
| **TabMind** | "Understands your tabs." |

Check the Chrome Web Store and GitHub for clashes before picking.

## 10. What was copied from TabLens, and what wasn't

Copied (TabLens v0.3.2, MIT):
- `src/`: the whole working extension. It's the starting point that milestones M1–M4 change.
- `tests/lib.test.js` and `tests/suggest.test.js`: unit tests for the keyword engine, which stays as the fallback.
- `tests/e2e/`: the end-to-end tests and their test pages. (They were also meant to feed the benchmark, which was dropped.)
- `LICENSE`.

Not copied: git history; TabLens docs (`decisions.md`, its phase plans, `usage.md`), because this product starts its own; the launch video and its tools; `.claude/`, `.mcp.json` (video-tool servers), `node_modules/`, `Claude outputs/`.

## 11. Open questions

All four were decided on 17 Dec 2026 (decision log A4–A6, C3–C4, H1).

- **Q1. Keep Find in tabs?** **Yes, keep it.**
- **Q2. Default Claude model?** **Claude Haiku 5.5** (`claude-haiku-5-5`). Gemini's default is **Gemini 3.5 Flash-Lite**.
- **Q3. When the model runs?** **On every popup open**, reusing the cached reply when nothing has changed (§2).
- **Q4. Repo?** **Private GitHub repo `tablens_ai`.**
