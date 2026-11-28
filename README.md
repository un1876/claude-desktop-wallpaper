# Claude Desktop Wallpaper

**English** | [한국어](README.ko.md)

Set your own photo as the wallpaper (background) behind the conversation in the **Claude desktop app** (Code tab).
Frame it in a small editor that runs in your browser, press **Save background**, and the app switches to it a few seconds later.

> Unofficial fan project. Not made or endorsed by Anthropic.

![The Claude desktop app with a landscape wallpaper behind the conversation](docs/app-result.png)

The app keeps a frosted-glass panel behind the chat so text stays readable over the picture.

![The editor: open, upload a photo, frame it, save](docs/demo.gif)

## How it works

### 1. Open the editor

Type `/wallpaper-edit` in the Code tab.

![Running /wallpaper-edit in the Claude desktop app](docs/app-command.png)

The editor opens in your browser.

![The editor, empty](docs/step1-open.png)

### 2. Upload a photo

Press **Choose photo**, or drop a photo on the left. The right side shows exactly how the background will look in the app,
and below it the size and number of colors it came out at.

![A photo uploaded; the result on the right](docs/step2-upload.png)

### 3. Frame it

Drag the photo, or the box on the small map of the whole photo, to choose the part you want. Use **Zoom** to make the box smaller,
**Darken** so text stays readable, and **Aspect ratio** to match your screen. **Center** puts the box back in the middle.

![Zoomed in; the map shows which part of the photo is used](docs/step3-frame.png)

### 4. Save

Press **Save background**. It downloads `claude-wallpaper.svg` and the tab closes by itself.
The plugin notices the new file in your Downloads folder, applies it within a few seconds,
keeps the picture inside the plugin and deletes the downloaded file, so saves don't pile up.

![Saved; the app picks it up from Downloads](docs/step4-save.png)

Everything runs on your computer. The editor is a single local HTML file; your photo is never uploaded anywhere.

## Install

In a terminal Claude Code session:

```
/plugin install desktop-wallpaper --marketplace un1876/claude-desktop-wallpaper
```

From a shell:

```bash
claude plugin install desktop-wallpaper --marketplace un1876/claude-desktop-wallpaper
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `un1876/claude-desktop-wallpaper`, then **Add plugin**.

Open a new session in the desktop app's Code tab afterwards.

## Commands

| Command | What it does |
| --- | --- |
| `/wallpaper-edit` | Opens the editor in your browser |
| `/wallpaper` | Applies the newest `claude-wallpaper*.svg` from your Downloads folder by hand |
| `/wallpaper <path>` | Applies a specific SVG file |
| `/wallpaper-off` | Turns the background off |

The background you applied is kept, so it comes back in new sessions until you run `/wallpaper-off`.

If the background doesn't change after saving, type `/wallpaper`. If the app says that command doesn't exist (this can happen when the plugin was added during a session), type `/reload-plugins` first.

## Limits — please read

- **Lower resolution than your photo.** The Claude app can only draw a background as SVG (vector shapes); it won't draw an embedded picture.
  The editor redraws your photo as runs of colored pixels. One SVG may hold at most 131,072 characters, so the editor splits the picture into up to two layers (250,000 characters in all).
  Simple photos come out up to about 1920 px wide; busy, detailed photos come out smaller (a detailed 2752 × 1536 illustration came out at 808 × 505 with 40 colors) and look softer or blocky.
  The preview on the right side of the editor is exactly what you will get.
- **Still pictures only.** Animated backgrounds are not supported. (In our tests, redrawing the background on a timer made it flash each time.)
- **Desktop app only.** The terminal and editors don't draw backgrounds.
- **Downloads folder.** Auto-apply looks for files named `claude-wallpaper*.svg` in `~/Downloads`, and after applying one it deletes every file by that name there. If your browser saves elsewhere, use `/wallpaper <path>`; a file given by path is never deleted.
- **Tested on** macOS, Claude desktop app 5.11492.5, Claude Code 2.1.330. Windows and Linux paths are handled but untested. Theme support in the app is new and may change between versions.

## Editor options

![The editor with a photo framed: the map of the whole photo, the options, and the size it came out at](docs/editor-options.png)

| Option | Effect |
| --- | --- |
| Aspect ratio | 16:10, 16:9, 3:2 or 21:9. The app fills the window and may crop the edges a little. |
| Zoom | 100–400% |
| Darken | 0–70% black over the photo so text stays readable (25% by default) |
| Style | **Pixel** keeps hard edges; **Soft** blurs them slightly (experimental) |

The editor picks the largest size that fits, preferring more resolution over more colors (40 → 32 → 24 → 16 colors). Runs of pixels are written with short relative coordinates, and the picture is split into up to two layers, which the plugin stacks.

## Files

| Path | What it is |
| --- | --- |
| `editor/index.html` | The editor: upload, frame, convert to SVG, preview, save |
| `hooks/register.tsx` | The plugin: commands, watching Downloads, drawing the background |
| `.claude-plugin/plugin.json` | Plugin manifest |
| `docs/` | Screenshots for this README (the sample landscape was drawn for it) |
| `README.ko.md` | This README in Korean |

## License

[MIT](LICENSE)
