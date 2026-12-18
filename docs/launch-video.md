# TabLens AI: launch video brief

Prompt for an agent to make the demo video. Facts come only from [usage.md](usage.md); claim nothing it doesn't say.

---

Make a launch video for my product **TabLens AI**: a Chrome extension that asks the model you pick (Chrome's built-in model, Claude, Gemini or local Ollama) where your loose tabs belong, checks the reply against a JSON schema, and turns it into one-click group suggestions. Read `docs/usage.md` for facts and claim nothing it doesn't say. The code is in `src/` (the reply format and parser are in `src/llm/validate.js`, the prompt in `src/llm/prompt.js`).

**REFERENCE:** use `[path to reference video]` for style, pacing, typography and sound design only. Don't copy its text, brand or scenes.

**LENGTH (hard rule):** the final MP4 is **60–90 s** (aim for about 75 s). Check it with ffprobe on the final file; if it's outside the range, re-time and render again. Voiceover: about 2.2 words per second of film (about 165 words for 75 s).

**FORMAT:** 1920×1080, 30 fps, H.264, yuv420p (limited range, BT.709). Mix of motion graphics and real screen recordings. Apple/Linear minimal: near-black (#0E0E10) and white backgrounds, Inter Display, expo easing, smooth camera pushes. UI that isn't recorded is rebuilt in HTML/React (Remotion), never AI-generated.

**THE STAR OF THE VIDEO: structured JSON parsing.** The viewer must understand, without reading code, that the model's reply is not trusted text but data that is parsed and checked. Show it as one continuous visual thread, not a quick flash:

1. **The reply as it arrives.** Streamed raw text in a monospace panel (as in the popup's small box). Make it messy on purpose, as small models are: a sentence before it, the JSON in a code fence.
2. **Parse.** The parser finds the one JSON object and skips the rest. The skipped text greys out; a chip appears: *took the JSON out of a code fence* / *skipped N characters before the JSON* (these are the real parser messages, see `extractJson`).
3. **Shape.** The JSON is syntax-highlighted and its two parts light up: `assignments` (each `tab`, `group`, `reason`) and `new_groups` (each `name`, `color`). Show the real field names and nothing invented.
4. **Check.** Every field is checked against the schema (known tab ids, group names, a reason under 80 characters, a group name of at most three words and 40 characters, a colour from Chrome's nine). One field fails: a red underline and the exact error text, then a chip *retried once*, and the model's second reply passes. Take the error wording from `validate.js`, don't write your own.
5. **Rows.** The checked JSON becomes the popup's suggestion rows (tab, reason, group button). Match each row to the JSON entry that made it with a thin connecting line. This is the payoff.

The same thread appears twice: a 2 s tease in the hook (messy text becoming clean rows) and the full walk in the dedicated scene below. Camera pushes go in on the field names and the error.

**STORY** (in this order; adjust the times to the voiceover):

1. **Hook (about 6 s):** the problem, a pile of loose tabs, with a 3D motion shot and a one-line headline. End on the 2 s tease: messy text in, clean suggestion rows out.
2. **White kinetic line (about 4 s):** the promise in 3–4 words.
3. **Screen recording: the core flow (about 10 s):** open TabLens AI with a keycap for <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>; the reply streams into the box; rows appear; click a group button; show **Accept all** and **Undo**. Typing with a visible caret where there is any; camera pushes on the key moments.
4. **Feature scene: structured JSON parsing (about 20 s):** the five-step thread above. Big title on the left ("Every reply is checked."), the live mini-UI on the right. This is the longest scene on purpose.
5. **Feature cards (about 5 s each), a big title on the left and a live mini-UI on the right, NO "01 / 03" counters:**
   - **Pick your model:** Chrome's built-in model (free, on this computer), Claude, Gemini, Ollama.
   - **It learns from your choices:** accept, ×, or drag a tab yourself; the 20 newest go with the next request.
   - **You stay in control:** **Show past choices** with × per line, and **Forget my past choices**.
6. **A second short recording (about 8 s):** the most useful everyday feature: **Find in tabs**, typing a search with a caret, then **Group** from the matching tabs. Works with or without a model.
7. **Privacy beat (about 5 s, may share a card):** only the provider you pick receives a title, an address without what follows `?` or `#`, and a short snippet; never pinned or incognito tabs; keys stay in this browser. With Chrome's built-in model nothing leaves the computer. Say only what `usage.md` says.
8. **End card (about 6 s):** the logo draws itself on a music downbeat, then the name **TabLens AI**, the tagline "[tagline, to be proposed in the script]" and fine print (v0.2.2; load unpacked from `src/`). Don't use claims `usage.md` doesn't make (for example "no AI", "works offline", "always correct", "private" without the qualifier above).

**LOGO:** the repo has only PNG icons (`src/icons/icon16/32/48/128.png`), no SVG. Design 3 options as SVG (a lens over tab shapes is the obvious idea; vary the idea, not just the colour), render them at full size, app-icon size and 16/32 px, and let me pick. Show them next to the current icon.

**SCREEN RECORDING:** Playwright from the repo's own `node_modules`, headed Chromium, extension loaded from `src/` with `--disable-extensions-except` / `--load-extension`. Open about 15 realistic tabs on fictional `*.localhost` sites (no real brands). Render the popup at 1.8× zoom so camera pushes stay sharp. Capture with a CDP screencast, not recordVideo. Park the mouse off the UI after every click so no hover ring is left behind. Make sure snippets in the fixtures don't repeat (keep matching words more than 120 characters apart), so Find and the model both see distinct pages.

**No paid calls.** Do not call Claude or Gemini with a real key without asking me. For the recording, use a fake provider that streams a **scripted reply**: a first reply with a code fence and one bad field, a second that passes. That makes the retry and the error text reproducible and costs nothing. Say in the final report that the model reply is scripted. If the result is soft, tell me so I can record by hand.

**VOICEOVER:** ElevenLabs, a calm, confident, warm voice (last time: "Justin Case – Friendly Product Voiceover", eleven_v4). **Show me the script and storyboard with timings first and wait for my OK.** Generate the whole script as ONE take with `[pause]` tags between lines. Transcribe it with ElevenLabs Scribe to check every word and to get word timings. Cut lines only inside measured silences (silencedetect), never at the aligner's word times, and fail the build if any cut isn't in silence. Burned-in captions bottom left, word by word, like the reference. The JSON scene gets its own lines: say what happens in plain words ("the reply is parsed", "checked against a schema", "asked again once"), not syntax.

**AUDIO:**

- Music: an ElevenLabs instrumental bed at 120 BPM that builds into the end card. Measure its tempo and beat phase; edit length by cutting whole bars under a whoosh so a downbeat lands on the logo.
- Ducking: about 12 dB under the voice, held through pauses shorter than 1.2 s (no swelling between sentences), 0.25 s attack, 0.6 s release.
- Effects (keep it sparse): a deep impact on the headline and the logo, a riser into scene 2, a whoosh peaking 2 frames before each cut, soft clicks on every click and chip, and one keystroke per typed character. Give the JSON scene its own small cues: a soft tick when the skipped text greys out, a low error tone on the failing field, a rising confirm when the retry passes. Main effects from ElevenLabs; clicks, keys and extra whooshes from Soundza (commercial-safe, non-AI picks). No ticks on highlights.
- Cuts on the beat grid (multiples of 15 frames) where the voiceover allows.
- Master: -14 LUFS, true peak under -1 dBTP measured on the final MP4 after AAC (keep about 2 dB of headroom in the WAV). Check sync by measuring transients against each cue.

**PROCESS:**

1. Script, storyboard with timings, and logo options, then **wait for my OK**.
2. Record.
3. Build and show me a half-size preview plus a contact sheet of key frames, with at least three frames from the JSON scene (raw reply, the error, the rows).
4. Render to `renders/tablens-ai-launch.mp4` and report the length (must be 60–90 s), loudness, true peak and every sound-effect timestamp.

Then give me a YouTube title, description (in my own voice) and tags.
