# Claude Desktop Wallpaper

**English** | [한국어](README.ko.md)

Put your own photo behind the conversation in the **Claude desktop app** (Code tab), still or moving.
Make and keep several wallpapers in a panel inside the app, switch between them with one click, and let Claude help you choose how a picture should move.

> Unofficial fan project. Not made or endorsed by Anthropic.

![The Claude desktop app with a wallpaper behind the conversation, seen through the frosted glass of the chat](docs/v2-app.png)

## What's new in 0.2

- **A Wallpapers panel inside the app.** Your saved wallpapers are its home screen: pick one to use it, **Edit** it, or delete it with **🗑**.
- **Make wallpapers in the panel** (macOS): choose a photo, drag the frame on a map of the whole photo, set zoom, darkening and the glass behind the chat with sliders, and see exactly how it will look.
- **Moving wallpapers.** Claude looks at your photo once and describes it; you correct that description if needed, talk with a small assistant in the panel about how it should move, and try the result on your background before saving.
- **Easier on your computer.** Motion comes in short gusts with pauses in between instead of moving all the time.

The browser editor from 0.1 is still there for Windows and Linux (`/wallpaper-edit`).

## How it works (macOS)

### 1. Open your wallpapers

Type `/wallpaper` in the Code tab. The panel opens with your saved wallpapers. Press a wallpaper's name to use it.

![The Wallpapers panel: saved wallpapers with Edit and delete](docs/v2-home.png)

### 2. Make a new one

Press **+ New wallpaper** and choose a photo in the file dialog. The editor opens in the panel:

- **Whole photo:** drag the bright box to choose the part you want, or click somewhere to move it there.
- **How it will look:** exactly what the app will draw, with the glass behind the chat and sample lines of text.
- **Sliders:** Zoom, Darken (so text stays readable), Blur behind the chat, Shade behind the chat.
- **Name**, **Aspect ratio** and **Center**.

![The editor: whole-photo map, preview with the chat glass, sliders](docs/v2-editor.png)

### 3. Add motion (optional)

Turn **Motion** on and press **Analyze the photo**. Claude looks at the part you framed and writes what is in it, one line per part ("Her hair tips fall to the right of her face."). Fix anything it got wrong or add what it missed, then press **Update**.

A suggested request is filled in from that description. Send it as it is or change it. The assistant answers with a plan; press **Try it on the background** to see it behind your conversation before anything is saved, and tell it what to change until you like it.

![Motion: Claude's reading of the photo, the chat, Try it on the background](docs/v2-motion.png)

### 4. Save

Press **Save and use** (or, when editing, **Save changes and use** or **Save as a new wallpaper**). **← Back** or **Cancel** leaves without saving and puts your background back as it was.

Every wallpaper keeps its photo and settings, so **Edit** opens it again exactly as you left it.

## Browser editor (any system)

`/wallpaper-edit` opens the editor from 0.1 in your browser. Upload a photo, frame it and press **Save background**; the plugin picks the file up from your Downloads folder within a few seconds, adds it to your wallpapers and puts it on the background, then deletes the download.

![The browser editor](docs/step2-upload.png)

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

Open a new session in the desktop app's Code tab afterwards. If a command isn't found in a session that was already open, type `/reload-plugins`.

## Commands

| Command | What it does |
| --- | --- |
| `/wallpaper` | Opens the Wallpapers panel: pick, make, edit or delete wallpapers |
| `/wallpaper-edit` | Opens the browser editor (any system) |
| `/wallpaper-off` | Takes the wallpaper off (your saved wallpapers are kept) |

The wallpaper you chose comes back in new sessions until you take it off.

## How motion works

The app draws a background from SVG alone and animates it only when it is a single picture, so a moving wallpaper is one layer of at most 131,072 characters (a still one may use two layers). Motion is drawn over your picture:

| Kind | What it does | Good for |
| --- | --- | --- |
| `sway` | Moves real parts of the picture in the wind (light or dark colours in an area, held at the top or bottom) | flowers, grass, hair, a hem |
| `petals` | Petals or leaves blown across, right to left | blossoms, autumn leaves |
| `shimmer` | Light glinting on the bright parts of water | lakes, the sea, pools |
| `twinkle` | The small bright spots already in the picture pulse | stars, city lights, sparkles |
| `drift` | Soft patches of mist slide slowly | fog, clouds |
| `flicker` | A glow that wavers | lamps, fire, sunsets |
| `gust` | A soft band of light sweeps over an area | fields |

The app redraws the whole picture whenever anything in it changes, so the cost follows how often something changes, not how big it is. In our measurements (Chrome at retina size), a still picture used 2% CPU, the same picture moving all the time 43%, and moving in gusts (3.6 seconds every 12, eight steps a second) 15%; glinting water and stars alone 6%.

Claude's analysis is one request in your conversation. The chat in the panel runs on a small, fast model (Claude Haiku) that works from that analysis (it cannot see the picture itself). Both count toward your session's usage.

## Limits — please read

- **Lower resolution than your photo.** The editor redraws your photo as runs of coloured pixels. A still wallpaper may be two layers (250,000 characters) and comes out up to about 1920 px wide; a moving one is one layer and comes out smaller, more so for busy, detailed photos. The preview in the editor is exactly what you will get.
- **The panel editor needs macOS.** It uses the Mac's file dialog, `sips` and JavaScriptCore (`jsc`). On Windows and Linux, use `/wallpaper-edit`.
- **Desktop app only.** The terminal and editors don't draw backgrounds.
- **Big changes are not possible.** Motion moves small things (hair tips, a hem, flowers, light); a person can't turn their head or walk.
- **Tested on** macOS with Claude Code 2.1.331. Theme support in the app is new and may change between versions.

## Where things are kept

| Path | What |
| --- | --- |
| `~/.claude/wallpapers/<id>.svg` | The picture (with its glass setting) |
| `~/.claude/wallpapers/<id>.json` | Its name, motion, frame settings and Claude's analysis |
| `~/.claude/wallpapers/<id>.photo.jpg` | The photo it was made from (for Edit) |
| `~/.claude/wallpapers/.work/` | Working files while you edit |

Deleting a wallpaper moves its files to the Trash, so a slip can be undone from the Finder. Everything stays on your computer; your photo is only sent to Claude when you press **Analyze the photo**.

## Files

| Path | What it is |
| --- | --- |
| `hooks/register.tsx` | The plugin: commands, the Wallpapers panel, the library, motion, Downloads watching |
| `hooks/convert.ts` | Redraws a photo as runs of colour (the same steps as the browser editor) |
| `hooks/slider.ts`, `hooks/drag.ts` | The panel's sliders and the whole-photo map |
| `bin/convert-runner.js` | Runs the conversion in JavaScriptCore; built from `tools/convert-runner.ts` with `deno bundle` |
| `editor/index.html` | The browser editor |
| `.claude-plugin/plugin.json` | Plugin manifest |
| `docs/` | Screenshots for this README (the sample landscape was drawn for it) |
| `README.ko.md` | This README in Korean |

## License

[MIT](LICENSE)
