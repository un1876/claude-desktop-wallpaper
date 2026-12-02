# Claude Desktop Wallpaper

**English** | [한국어](README.ko.md) · Homepage: https://un1876.github.io/claude-desktop-wallpaper/

Put your own photo behind the conversation in the **Claude desktop app** (Code tab), still or moving.
Make and keep several wallpapers in a panel inside the app, switch between them with one click, and let Claude help you choose how a picture should move.

> Unofficial fan project. Not made or endorsed by Anthropic.

![The Claude desktop app with a wallpaper behind the conversation, seen through the frosted glass of the chat](docs/v2-app.png)

![From the wallpaper list to a new moving wallpaper: choose a photo, frame it, let Claude read it, try the motion on the background, save](docs/v2-demo.gif)

## What's new: context stickers

- **Context stickers.** Put a small gauge anywhere on your wallpaper that shows how much of the conversation's context is used. It fills as you chat and changes colour: green up to 50%, amber up to 80%, red above.
- **Three styles, any size.** Battery, Ring and Capsule. Place them by clicking or dragging on the preview, make them bigger or smaller, tilt them, hide or delete them. Each wallpaper keeps its own stickers.
- **Design your own with Claude.** Describe the look in the editor, see it at 20%, 60% and 90%, change it by chatting, then add it.
- **Motion on/off in the list.** Every moving wallpaper has a **Motion on** / **Motion off** button in the list. Off shows the same picture still; the motion stays saved for when you turn it back on.

![Context stickers on a wallpaper: a battery, a ring and a capsule, each showing the context used](docs/v3-stickers.png)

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

A moving wallpaper has a **Motion on** / **Motion off** button under its name. Turn it off to keep the picture still (easier on your computer); the motion is kept, and turning it on brings it back. On the wallpaper showing now, the change is immediate.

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

### 5. Context stickers (optional)

In the editor, under **Context stickers**, press **Battery**, **Ring** or **Capsule** to add one. Click or drag on **How it will look** to place it; the sticker goes where you point. Each sticker in the list has **－** / **＋** for size, **Hide** / **Show** and **🗑**; select one to fine-tune its size and tilt with sliders. Changes show on your background at once, and **Save** keeps them with the wallpaper.

![The Context stickers section of the editor: add a style, resize, hide or delete, and design your own with Claude](docs/v3-sticker-panel.png)

The number and the fill are the share of the context used, the same figure Claude Code reports for the session. Stickers update after each message you send, after each reply, and when the conversation is compacted.

![Battery, Ring and Capsule at 20%, 65% and 90%: green, amber, red](docs/v3-sticker-colours.png)

**Design your own with Claude:** describe the look ("a thin glass bar with the number on the right, soft neon"). Claude draws a gauge from a small set of shapes that fills with the context used; the editor shows it at 20%, 60% and 90%. Ask for changes until you like it, then press **Add this sticker**. Your designs are kept and appear next to the three styles in every wallpaper.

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

Claude's analysis is one request in your conversation. The chat in the panel runs on a small, fast model (Claude Haiku) that works from that analysis (it cannot see the picture itself). Designing a sticker runs on Claude Sonnet. All of these count toward your session's usage.

## Limits — please read

- **Lower resolution than your photo.** The editor redraws your photo as runs of coloured pixels. A still wallpaper may be two layers (250,000 characters) and comes out up to about 1920 px wide; a moving one is one layer and comes out smaller, more so for busy, detailed photos. The preview in the editor is exactly what you will get.
- **The panel editor runs on macOS and Windows.** It reads photos with the system's own tools: `sips` on a Mac, Windows PowerShell with System.Drawing on Windows (both come with the system). Saved wallpapers work anywhere the app draws backgrounds.
- **Desktop app only.** The terminal and editors don't draw backgrounds.
- **Stickers share the picture's room.** A sticker is drawn into the same SVG as your photo, so the photo is converted a little smaller to make room (about 900 characters per sticker).
- **One number for all sessions.** The background is shared by every session in the app, so with several sessions open the stickers show the figure of the session that updated last.
- **Big changes are not possible.** Motion moves small things (hair tips, a hem, flowers, light); a person can't turn their head or walk.
- **Tested on** macOS and Windows 11 with Claude Code 2.1.331. Theme support in the app is new and may change between versions.

## Where things are kept

| Path | What |
| --- | --- |
| `~/.claude/wallpapers/<id>.svg` | The picture (with its glass setting) |
| `~/.claude/wallpapers/<id>.json` | Its name, motion (and whether it is switched off), frame settings, Claude's analysis and its stickers |
| `~/.claude/wallpapers/<id>.photo.jpg` | The photo it was made from (for Edit) |
| `~/.claude/wallpapers/stickers/<id>.json` | Sticker designs you made with Claude |
| `~/.claude/wallpapers/.work/` | Working files while you edit |

On Windows `~` is your user folder, so the wallpapers are in `%USERPROFILE%\.claude\wallpapers`.

Deleting a wallpaper moves its files to the Trash (the Recycle Bin on Windows), so a slip can be undone. Everything stays on your computer; your photo is only sent to Claude when you press **Analyze the photo**.

## Files

| Path | What it is |
| --- | --- |
| `hooks/register.tsx` | The plugin: commands, the Wallpapers panel, the editor, the library and the motion chat |
| `hooks/motion.ts` | The motion kinds and their timing (gusts, a shared clock) |
| `hooks/stickers.ts` | The context stickers: the three styles, the rules for designs made with Claude, and how stickers are drawn onto a picture |
| `hooks/place.ts` | Places a sticker where you click or drag on the preview |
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
