# Using TabLens AI

*v0.2.2. With no model connected, TabLens AI groups by keywords, as TabLens did. Connect one and it also asks the model every time you open it.*

## Install

```sh
npm install
npm run build        # bundles the Claude and Gemini libraries into src/vendor/sdk.js
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `src/` folder. Click the TabLens AI icon (or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>) to open it. Without `npm run build` keyword grouping, Find and Ollama still work; Claude and Gemini say the libraries are missing.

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

### Built into Chrome (free, nothing leaves this computer)

1. Set **Group tabs with** to **Built into Chrome: free, on this computer**. There is no key and no model menu.
2. Click **Save and check**. The first time, Chrome downloads its model, Gemini Nano (a few GB). The line shows the progress. You can close the popup; Chrome keeps downloading. Press **Save and check** again later to connect.
3. **Connected ✓** means it's ready.

It needs a recent Chrome on a computer with enough memory or a GPU and free disk space. If yours can't run it, the check says so; pick another provider. It sorts at most 20 tabs at a time (other models: 40), and as a small model it gets more replies wrong, which TabLens AI checks and asks again, as with any model.

### If the check fails

| Message | What to do |
|---|---|
| *… rejected the key* | Copy the key again; make sure nothing was cut off. |
| *… too many requests* | Wait a minute and try again. |
| *Can't reach …* | Check your internet connection (or that Ollama is running). |
| *Ollama refused the extension* | Restart Ollama with the `OLLAMA_ORIGINS` line above. |
| *The model libraries are missing* | Run `npm run build`, then reload the extension in `chrome://extensions`. |
| *This computer can't run Chrome's built-in model* | Your Chrome or computer can't run Gemini Nano. Pick another provider. |
| *Chrome needs a click to download its built-in model* | Open Settings and press **Save and check**. |

**Disconnect** deletes the key and goes back to keyword grouping.

## Sorting with a model

With a model connected, every time you open TabLens AI it asks the model where your loose tabs belong (tabs in no group, or in Unsorted). A **Model suggestions** panel sits above the Unsorted list:

![Model suggestions above the Unsorted list](screens/popup-suggestions.png)

1. The model's reply appears in a small box as it arrives.
2. When it's complete, each suggestion becomes a row: the tab, the model's reason, and a button with the group.
   - Click the group button to move the tab there. A dashed button marked **New:** is a group the model made up; the first click creates it, with the model's name and colour.
   - **×** hides that suggestion until you close the browser.
   - **Accept all** moves every suggested tab at once. **Undo** (or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd>) puts them back in one step.
3. The line under the panel says which model answered, how long it took and how many suggestions it made. *(retried once)* means the first reply didn't fit the format and the model was asked again.

The popup scrolls as one, so the **Unsorted** list (or **Not in a group**) is just below the suggestions. Its own keyword suggestions stay there whatever the model says.

If nothing has changed since the last answer (same loose tabs, same groups, same model, no new choice), TabLens AI shows that answer again without asking, and the line says *saved reply, nothing changed*. **Sort again** asks afresh.

## It learns from your choices (and forgets them on request)

TabLens AI remembers what you do with suggestions and sends your 20 most recent choices with the next request, so the model can follow them for similar tabs. It records three things: you accepted a suggestion, you pressed **×** on one, and you moved a loose tab into a group yourself (by dragging it). Moves TabLens AI makes, including Undo, are not counted. Each time you do one of these, the next time you open the popup asks the model again instead of showing the saved reply. The remembered groups used by keyword suggestions learn from the same choices.

To see them, open Settings and click **Show past choices** near the bottom: each line is a tab, its site, what you did and the group, newest first. The 20 newest are the ones sent to the model. Press **×** on a line to forget just that choice; the next sort asks the model again.

To wipe them all, open Settings: near the bottom, **Forget my past choices** shows how many are stored and deletes them all. It also drops the saved reply, so the next sort asks the model again with no past choices. Your remembered groups (**Your groups**) are separate; each has its own **Forget**.

If the model fails (no connection, bad key, a reply that doesn't fit the format twice), the line says *keyword fallback* and why. The keyword suggestions in the Unsorted list keep working either way.

With more than 40 loose tabs, the model gets the 40 you used most recently; the line says how many wait for the next sort. Pinned tabs and tabs in incognito windows are never sent.

## Find in tabs and keyword grouping

These work with or without a model.

- **Find:** type in the box at the top to search the text of every open tab (<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> reopens your last search). **Aa** matches case, **ab** whole words, **.\*** regular expressions. Use `flight|hotel` for either word, `-jobs` to leave tabs out, `"exact phrase"`, or `site:github.com`. Pick **All windows** or **This window**. Click a result to jump to the tab with the match highlighted.
- **Group from a search:** the matching tabs are ticked; untick any, type a group name, pick a colour and click **Group**. The copy button puts the links on the clipboard as Markdown.
- **Keyword suggestions:** with the box empty, the **Unsorted** list shows where each loose tab probably goes (an open group, a remembered one, or a new one made from tabs about the same thing). Click the group button to accept, **×** for "don't suggest this", **Sort all** to accept every one. **Undo** and **Redo** at the bottom (or <kbd>Cmd</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd>) cover all of it.
- **Unsorted group:** in Settings, *Put new tabs that aren't in a group into "Unsorted"* collects new tabs in one group at the right end of the tab strip. Without it the list is called **Not in a group**.
- **Remembered groups:** groups you name with 2 or more tabs are remembered (turn off with *Remember my groups and suggest where tabs go*). Click one in Settings, or right-click its chip, for its rules (for example `netflix|youtube`), colour and optional automatic filing of matching new tabs.

## Privacy

- Keys are kept in this browser only (`chrome.storage.local`), never synced to your Google account.
- With no model connected, or with Chrome's built-in model, nothing leaves the browser.
- With a model connected, the provider you pick receives, for each loose tab, its title, its address (without the part after `?` or `#`) and a short snippet (the page's description or first headings), plus your open groups' names, rules and a few example tab titles. Never the full page text, and never pinned or incognito tabs.
- The text of pages you visit is indexed and kept in this browser only (IndexedDB), for Find and keyword grouping. **Clear saved page text** in Settings deletes it. Chrome doesn't run extensions in incognito windows unless you allow it for TabLens AI on `chrome://extensions`; even then incognito pages are never saved to the index, never sent to a model, and their choices are never recorded.
- Your choices (see *It learns from your choices*) are kept in this browser only (`chrome.storage.local`, never synced), the newest 200. Each is the tab's title, its site name (for example `tripadvisor.com`, no path), what you did, and the group's name: no full addresses and no page text. The 20 newest go to the model you picked with each request. They are recorded even with no model connected, never for incognito tabs, and **Forget my past choices** deletes them.
- The last good model reply per window (tab titles and your group names) is kept in session storage until you close the browser.

## Shortcuts

| | |
|---|---|
| Open TabLens AI | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> |
| Open with your last search | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> |

Change them at `chrome://extensions/shortcuts`.

## Debug mode

To see exactly what TabLens AI sends and gets back, open Settings and tick **Debug mode: log every model call** in the Model section. From then on every model request is logged in this browser:

- the system prompt and messages as sent (so your tab titles, addresses and snippets),
- the raw reply,
- what the parser fixed (for example *took the JSON out of a code fence*),
- the parsed JSON, the check errors that were sent back to the model, and the checked reply,
- provider, model, time and tokens.

Click **Open log** to see them, newest first; each row expands. The page updates while you sort, and has **Copy as JSON** and **Clear**. The worker also prints each call with `console.debug` (in `chrome://extensions`, TabLens AI, *service worker*).

The log keeps the newest 50 calls, never holds your API key, and never leaves the browser. **Unticking Debug mode deletes it.**

## Troubleshooting

| What you see | What to do |
|---|---|
| No **Model suggestions** panel | No model is connected, or it isn't checked: Settings, **Save and check**. |
| *<model> couldn't sort (keyword fallback: …)* | The reason follows. Fix it (key, connection, Ollama running) and click **Sort again**. The keyword suggestions below still work. |
| Ollama is slow the first time | A cold model can take half a minute to load; requests to Ollama wait up to 60 s, the others 20 s. |
| Suggestions look stale | Click **Sort again**. Editing a group's rules or a page finishing indexing doesn't ask again on its own. |
| A model's group is wrong again and again | Press **×** or move the tab yourself a few times; those choices go with the next request. |
| A model keeps failing the format check | Turn on **Debug mode** and open the log: the raw reply and the exact check errors show what went wrong. |
| Tabs missing from the suggestions | Pinned tabs, incognito tabs, and (past 40, or 20 with Chrome's built-in model) the least recently used ones are left out. |
| The model keeps doing what I once did by mistake | Settings, **Show past choices**, and press **×** on that choice. |
