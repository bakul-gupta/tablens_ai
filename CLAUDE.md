# TabLens AI: notes for agents

A separate product from TabLens. It started from TabLens v0.3.2 but has its own repo, versions (from 0.1.0) and decision log. Don't copy rules, docs or decision numbers back from TabLens. Pull a TabLens fix in only when it is needed here, and record that you did.

## Record every decision in `docs/decisions.md`

Any choice made while building (a behaviour, a threshold, a prompt, a schema field, a model default, something left out, a change from the plan) gets an entry in the same change that makes it.

- Format: a bold numbered heading, then *why*, then the trade-off or when to revisit it.
- Sections by area: A scope, B architecture, C providers, D schema and validation, E prompt and learning, F privacy, G benchmark, H UI. Continue a section's numbering (after C4 comes C5).
- If a decision replaces an earlier one, edit the old entry to say so and point to the new one. Never leave two entries that contradict each other.
- Keep the version in the title (`# TabLens AI: decision log (vX.Y.Z)`) up to date.

## The plan lives in `docs/idea.md`

- Update its status line and milestone checkboxes when building starts or a milestone finishes.
- Leave the original design text alone. Add a short *Changed in vX.Y.Z* note where the build differs.
- A big new feature gets its own plan file (`docs/<feature>.md`), linked from the README.

## Rules specific to this product

- **Prompts and schemas are code.** They live in `src/llm/`, get unit tests, and any change to them is a decision entry. Re-run the benchmark if a change could affect results.
- **Benchmark numbers come only from `npm run bench`.** Never type them in by hand. The run date, models and task-set version go with the table in `docs/bench.md`.
- **The benchmark spends real money.** Ask the user before running it against a paid provider.
- **Privacy:** only the provider the user picked ever receives tab data, and only title, domain and a short snippet. Never log API keys or page text. Keys stay in `chrome.storage.local`.
- **No network calls in unit tests.** Use the fake provider.

## Also keep in step

- `docs/usage.md` (created once there is something to use): anything a user can see or do.
- `README.md`: links to every file in `docs/`.
