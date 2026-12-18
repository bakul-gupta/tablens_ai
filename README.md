# TabLens AI

Private repo: `tablens_ai`.

A Chrome extension that groups your tabs with an LLM: Claude (Haiku 5.5 by default), Gemini 3.5 Flash-Lite, a local Ollama model, or Chrome's own built-in Gemini Nano (free, no key, on this computer). Suggestions stream into the popup, every reply is checked against a JSON schema, and the extension learns from the suggestions you accept or reject. With no model connected, it falls back to on-device keyword grouping.

This is a new product, started from the code of [TabLens](https://github.com/bakul-gupta/tablens) v0.3.2 (MIT). It has its own repo, versions and decision log.

**Status:** v0.2.2. Pick Chrome's built-in model (no key), or connect Claude, Gemini or a local Ollama model in Settings and every popup open asks it where your loose tabs belong. The reply streams in, is checked against a schema (one retry), and becomes one-click suggestions; keyword grouping stays as the fallback. It learns from what you accept, reject or move by hand, and Settings lists those choices and can forget one or all. A debug mode logs every model call and the JSON parsed from it. The benchmark (M6) was dropped. See [docs/idea.md](docs/idea.md).

## Install (developer mode)

1. `npm install && npm run build` (bundles the Claude and Gemini libraries into `src/vendor/sdk.js`).
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the [`src/`](src/) folder.

## Repository layout

```
src/     the extension (manifest, background, content scripts, lib, popup, icons)
tests/   unit tests, end-to-end tests and their test pages
docs/    plan and decision log
```

- [docs/usage.md](docs/usage.md): install, connect a model, sorting, learning, privacy, shortcuts, troubleshooting
- [docs/idea.md](docs/idea.md): the plan (problem, behaviour, providers, schema, milestones)
- [docs/decisions.md](docs/decisions.md): design decisions and their reasons
- [docs/launch-video.md](docs/launch-video.md): brief for the 60–90 s launch video (JSON parsing walk-through)
- [docs/screens/](docs/screens/): screenshots used by the usage guide ([settings-model.png](docs/screens/settings-model.png), [popup-suggestions.png](docs/screens/popup-suggestions.png))

## Tests

```sh
npm test                                   # unit tests, no network
npx playwright install chromium
CHROME_PATH=<Chrome for Testing or Chromium> npm run test:e2e   # builds first; provider answers are faked
```

## License

[MIT](LICENSE)
