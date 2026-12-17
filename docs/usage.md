# Using TabLens AI

*v0.1.0. Model grouping isn't switched on yet; for now TabLens AI groups by keywords, as TabLens did.*

## Install

```sh
npm install
npm run build        # bundles the Claude and Gemini libraries into src/vendor/sdk.js
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose `src/`.

## Connect a model

Open TabLens AI (<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>), click the gear, and use the **Model** section at the top.

### Claude

1. Set **Group tabs with** to **Claude**.
2. Click **Connect Claude**. The Claude Console opens on its API keys page. Sign in, create a key and copy it.
3. Open TabLens AI again. It opens straight on Settings. Paste the key and click **Save and check**.
4. **Connected ✓** means the key works. Pick a model: **Claude Haiku 5.5** is the default (fast, cheapest).

### Gemini

Same steps with **Gemini**. **Connect Gemini** opens Google AI Studio's key page (it asks you to sign in to Google first). The free tier needs no card. The model menu fills with the Gemini models your key can use; **Gemini 3.5 Flash-Lite** is the default.

### Ollama (on this computer)

1. Start Ollama so the extension may talk to it:
   ```sh
   OLLAMA_ORIGINS=chrome-extension://* ollama serve
   ```
2. Set **Group tabs with** to **Ollama**. The address is `http://localhost:11434` unless you changed it.
3. Click **Save and check**. The model menu lists the models you have pulled.

### If the check fails

| Message | What to do |
|---|---|
| *… rejected the key* | Copy the key again; make sure nothing was cut off. |
| *… too many requests* | Wait a minute and try again. |
| *Can't reach …* | Check your internet connection (or that Ollama is running). |
| *Ollama refused the extension* | Restart Ollama with the `OLLAMA_ORIGINS` line above. |
| *The model libraries are missing* | Run `npm run build`, then reload the extension in `chrome://extensions`. |

**Disconnect** deletes the key and goes back to keyword grouping.

## Privacy

- Keys are kept in this browser only (`chrome.storage.local`), never synced to your Google account.
- With no model connected, nothing leaves the browser.
- Once grouping with a model is switched on (next version), the provider you pick receives tab titles, addresses (without the part after `?` or `#`) and short snippets. Never the full page, and never pinned or incognito tabs.

## Shortcuts

| | |
|---|---|
| Open TabLens AI | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> |
| Open with your last search | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> |

Change them at `chrome://extensions/shortcuts`.
