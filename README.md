# Implement Workbench

A circuit-board editor for magic implements in D&D. Wire crystals, cells, runes, spell matrices and emitters together,
test what the implement does, and run it live round by round with heat, cooling and SP costs.

- **Open it:** https://initialgalaxy.github.io/Implement-Workbench/ (works on phones and offline once it has been opened).
- **Your library is never in this repository.** The presets, your saved implements and your custom spells live in a
  separate **private** repository. The web version loads them with a key only you have. Without the key it's an
  empty workbench: anyone can still build and save their own implements in their browser.

## Connecting your library

Press **Library** at the top. Enter your private repository (`owner/name`) and a key:

1. On github.com open **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Repository access: **Only select repositories** → your library repository.
3. Permissions: **Contents → Read and write**. Nothing else.
4. Paste it into the workbench. The same key works on every device.

The key is kept only in that browser and only sent to GitHub.

Once connected, everything syncs on its own: the library is checked when the page opens, every 5 minutes and when you
switch away, and saving, deleting or changing spells syncs a few seconds later. Work offline and it syncs when you're
back online. If the same implement was changed on two devices, the more recent save is kept. A sync never removes
something from GitHub that wasn't deleted on purpose.

Presets are ordinary implements in your library marked as presets: open one, change it and **Save** to update it
everywhere. Players without the key can still be given implements with **Share** (a single HTML file) or **Export**.

## The library file

The private repository holds one file, `library.json`:

```json
{ "kind": "implement-workbench-library", "version": 1,
  "boards": [ { "name": "…", "key": "…", "preset": true, "updated": "…", "lore": "…", "comps": [], "wires": [] } ],
  "spells": [ { "id": "x-…", "name": "…", "lvl": 1, "conc": false } ] }
```

## What each file does

| File | What it does |
|---|---|
| `index.html` | The workbench (built from `source/`). |
| `sw.js` | Lets it open with no internet. |
| `manifest.webmanifest`, `icon-192.png`, `icon-512.png` | Its name and icons when added to a phone's home screen. |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are. |
| `source/engine.js` | The parts, the simulation (signals, heat, charge cells, modules) and the board checks. |
| `source/ui.html` | The editor, test bench, live runs, spells, sharing and the GitHub library sync. |
| `source/symbols.js` | The schematic symbols. |
| `source/build.py` | Joins them into one file. |
| `source/web/` | The offline worker, manifest and icons. |

## Releasing a change

1. In `source/`: `python3 build.py web` (writes `web/index.html`).
2. Copy `source/web/index.html`, `sw.js`, `manifest.webmanifest` and the icons to the top level.
3. Commit and push. GitHub Pages serves it within a minute or two.

`python3 build.py` (without `web`) makes a stand-alone `index.html` with presets built in, if an `examples.js`
preset file is next to it; this repository doesn't include one.
