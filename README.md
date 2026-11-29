# Claude Desktop Wallpaper

**English** | [한국어](README.ko.md) · Homepage: https://un1876.github.io/claude-desktop-wallpaper/

Put your own photo behind the conversation in the **Claude desktop app** (Code tab), still or moving.
Make and keep several wallpapers in a panel inside the app, switch between them with one click, and let Claude help you choose how a picture should move.

> Unofficial fan project. Not made or endorsed by Anthropic.

![The Claude desktop app with a wallpaper behind the conversation, seen through the frosted glass of the chat](docs/v2-app.png)

![From the wallpaper list to a new moving wallpaper: choose a photo, frame it, let Claude read it, try the motion on the background, save](docs/v2-demo.gif)

## What's new in 0.3

- **Windows.** The panel editor now works on Windows too, with nothing extra to install. The photo conversion runs in WebAssembly inside the plugin on both systems, and gives the same picture as before.
- **Lighter motion.** Between gusts the wallpaper is now a truly still picture, which cut the app's CPU use with a moving wallpaper from about 120% to 70% on a MacBook.

## What's new in 0.2

- **A Wallpapers panel inside the app.** Your saved wallpapers are its home screen: pick one to use it, **Edit** it, or delete it with **🗑**.
- **Make wallpapers in the panel** (macOS; Windows from 0.3): choose a photo, drag the frame on a map of the whole photo, set zoom, darkening and the glass behind the chat with sliders, and see exactly how it will look.
- **Moving wallpapers.** Claude looks at your photo once and describes it; you correct that description if needed, talk with a small assistant in the panel about how it should move, and try the result on your background before saving.
- **Easier on your computer.** Motion comes in short gusts with pauses in between instead of moving all the time.

## How it works

### 1. Open your wallpapers

Type `/wallpaper` in the Code tab. The panel opens with your saved wallpapers. Press a wallpaper's name to use it.

![The Wallpapers panel: saved wallpapers with Edit and delete](docs/v2-home.png)

### 2. Make a new one

Press **+ New wallpaper** and choose a photo in the file dialog (JPEG, PNG and other common formats; on a Mac also HEIC). The editor opens in the panel, with a name box at the top and **← Back** to leave:

![A new wallpaper: drag the frame on the whole photo, zoom in, change darkening and the glass behind the chat](docs/v2-edit.gif)

- **Whole photo:** drag the bright box to choose the part you want, or click somewhere to move it there.
- **How it will look:** exactly what the app will draw, with the glass behind the chat and sample lines of text.
- **Sliders:** Zoom, Darken (so text stays readable), Blur behind the chat, Shade behind the chat.
- **Name**, **Aspect ratio** and **Center**.

Drag the sliders and the preview follows; the glass behind the chat in the preview changes with the two lower sliders.

![The editor: whole-photo map, preview with the chat glass, sliders](docs/v2-editor.png)

### 3. Add motion (optional)

Turn **Motion** on and press **Analyze the photo**. Claude looks at the part you framed and writes what is in it, one line per part ("Her hair tips fall to the right of her face."). Fix anything it got wrong or add what it missed, then press **Update**.

![Analyze the photo: Claude reads it, the reading is editable, a suggestion is filled in, and the assistant answers with a plan](docs/v2-analyze.gif)

A suggested request is filled in from that description. Send it as it is or change it. The assistant answers with a plan; press **Try it on the background** to see it behind your conversation before anything is saved, and tell it what to change until you like it.

![Try it on the background, then ask for a change: the motion is tried behind the conversation before anything is saved](docs/v2-try.gif)

### 4. Save

Press **Save and use** (or, when editing, **Save changes and use** or **Save as a new wallpaper**).

![Save changes and use, Save as a new wallpaper, Cancel](docs/v2-save.png)

![Saved: the new wallpaper joins the list and stays behind the conversation](docs/v2-finish.gif)

**← Back** or **Cancel** leaves without saving and puts your background back as it was.

Every wallpaper keeps its photo and settings, so **Edit** opens it again exactly as you left it.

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

Every effect moves only during short gusts (about 4 seconds every 12); in between, the plugin shows the picture still, without any animation in it. The app keeps redrawing a background for as long as its SVG holds an animation, even one that has finished or is paused, so the rest has to be a truly still picture. Measured in the Claude desktop app on a MacBook (Apple silicon), the app used about 32% CPU with no wallpaper, 42% with a still one, 115–122% with motion that never rests, and 70% with these gusts, dropping to 34–40% while it rests.

Claude's analysis is one request in your conversation. The chat in the panel runs on a small, fast model (Claude Haiku) that works from that analysis (it cannot see the picture itself). Both count toward your session's usage.

## Limits — please read

- **Lower resolution than your photo.** The editor redraws your photo as runs of coloured pixels. A still wallpaper may be two layers (250,000 characters) and comes out up to about 1920 px wide; a moving one is one layer and comes out smaller, more so for busy, detailed photos. The preview in the editor is exactly what you will get.
- **The panel editor runs on macOS and Windows.** It reads photos with the system's own tools: `sips` on a Mac, Windows PowerShell with System.Drawing on Windows (both come with the system). Saved wallpapers work anywhere the app draws backgrounds.
- **Desktop app only.** The terminal and editors don't draw backgrounds.
- **Big changes are not possible.** Motion moves small things (hair tips, a hem, flowers, light); a person can't turn their head or walk.
- **Tested on** macOS and Windows 11 with Claude Code 2.1.331. Theme support in the app is new and may change between versions.

## Where things are kept

| Path | What |
| --- | --- |
| `~/.claude/wallpapers/<id>.svg` | The picture (with its glass setting) |
| `~/.claude/wallpapers/<id>.json` | Its name, motion, frame settings and Claude's analysis |
| `~/.claude/wallpapers/<id>.photo.jpg` | The photo it was made from (for Edit) |
| `~/.claude/wallpapers/.work/` | Working files while you edit |

On Windows `~` is your user folder, so the wallpapers are in `%USERPROFILE%\.claude\wallpapers`.

Deleting a wallpaper moves its files to the Trash (the Recycle Bin on Windows), so a slip can be undone. Everything stays on your computer; your photo is only sent to Claude when you press **Analyze the photo**.

## Files

| Path | What it is |
| --- | --- |
| `hooks/register.tsx` | The plugin: commands, the Wallpapers panel, the editor, the library and the motion chat |
| `hooks/motion.ts` | The motion kinds and their timing (gusts, a shared clock) |
| `hooks/pictures.ts` | What the app can draw, thumbnails and the chat-glass preview |
| `hooks/convert.ts` | Redraws a photo as runs of colour, in WebAssembly |
| `hooks/host.ts` | The steps that need the system: file dialog, reading and cropping photos, Trash |
| `hooks/slider.ts`, `hooks/drag.ts` | The panel's sliders and the whole-photo map |
| `bin/convert.wasm` | The converter; built from `tools/convert.wasm.ts` with AssemblyScript (`npx asc tools/convert.wasm.ts -o bin/convert.wasm -O3 --runtime minimal --noAssert`) |
| `bin/photo.ps1` | The Windows photo steps (file dialog, resize, crop, Recycle Bin) |
| `.claude-plugin/plugin.json` | Plugin manifest |
| `docs/` | Screenshots for this README (the sample landscape was drawn for it) |
| `README.ko.md` | This README in Korean |

## License

[MIT](LICENSE)
