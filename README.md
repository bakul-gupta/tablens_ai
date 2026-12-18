# TabLens AI

Private repo: `tablens_ai`.

A Chrome extension that groups your tabs with an LLM: Claude (Haiku 5.5 by default), Gemini 3.5 Flash-Lite or a local Ollama model. Suggestions stream into the popup, every reply is checked against a JSON schema, and the extension learns from the suggestions you accept or reject. With no model connected, it falls back to on-device keyword grouping.

This is a new product, started from the code of [TabLens](https://github.com/bakul-gupta/tablens) v0.3.2 (MIT). It has its own repo, versions and decision log.

**Status:** v0.1.0. M1–M3 done: Settings can connect Claude, Gemini or Ollama; the background streams a model reply to the popup, checks it against the reply schema and retries once if it fails. Grouping in the popup comes in M4. See [docs/idea.md](docs/idea.md).

## Install (developer mode)

1. `npm install && npm run build` (bundles the Claude and Gemini libraries into `src/vendor/sdk.js`).
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the [`src/`](src/) folder.

## Repository layout

```
src/     the extension (manifest, background, content scripts, lib, popup, icons)
tests/   unit tests, end-to-end tests and the test pages used for the benchmark
docs/    plan and decision log
```

- [docs/usage.md](docs/usage.md): install, connect a model, privacy, shortcuts
- [docs/idea.md](docs/idea.md): the plan (problem, behaviour, providers, schema, benchmark, milestones)
- [docs/decisions.md](docs/decisions.md): design decisions and their reasons

## Tests

```sh
npm test                                   # unit tests, no network
npx playwright install chromium
CHROME_PATH=<Chrome for Testing or Chromium> npm run test:e2e   # builds first; provider answers are faked
```

## License

[MIT](LICENSE)
