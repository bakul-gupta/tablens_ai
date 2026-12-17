# TabLens AI

Private repo: `tablens_ai`.

A Chrome extension that groups your tabs with an LLM: Claude (Haiku 5.5 by default), Gemini 3.5 Flash-Lite or a local Ollama model. Suggestions stream into the popup, every reply is checked against a JSON schema, and the extension learns from the suggestions you accept or reject. With no model connected, it falls back to on-device keyword grouping.

This is a new product, started from the code of [TabLens](https://github.com/bakul-gupta/tablens) v0.3.2 (MIT). It has its own repo, versions and decision log.

**Status:** plan written, nothing built yet. See [docs/idea.md](docs/idea.md).

## Install (developer mode)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the [`src/`](src/) folder.

## Repository layout

```
src/     the extension (manifest, background, content scripts, lib, popup, icons)
tests/   unit tests, end-to-end tests and the test pages used for the benchmark
docs/    plan and decision log
```

- [docs/idea.md](docs/idea.md): the plan (problem, behaviour, providers, schema, benchmark, milestones)
- [docs/decisions.md](docs/decisions.md): design decisions and their reasons

## Tests

```sh
npm test                                   # unit tests, no dependencies
npm i -D playwright && npx playwright install chromium
CHROME_PATH=<Chrome for Testing or Chromium> npm run test:e2e
```

## License

[MIT](LICENSE)
