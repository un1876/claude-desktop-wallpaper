# Claude Desktop Wallpaper

**English** | [한국어](README.ko.md) · Homepage: https://un1876.github.io/claude-desktop-wallpaper/

Put your own photo behind the conversation in the **Claude desktop app** (Code tab), still or moving.
Make and keep several wallpapers in a panel inside the app, switch between them with one click, and let Claude help you choose how a picture should move.

> Unofficial fan project. Not made or endorsed by Anthropic.

![The Claude desktop app with a wallpaper behind the conversation, seen through the frosted glass of the chat](docs/v2-app.png)

![From the wallpaper list to a new moving wallpaper: choose a photo, frame it, let Claude read it, try the motion on the background, save](docs/v2-demo.gif)

## What's new in 0.4

- **Context stickers.** Put a small gauge anywhere on your wallpaper that shows how much of the conversation's context is used. It fills as you chat and changes colour: green up to 50%, amber up to 80%, red above.
- **Three styles, any size.** Battery, Ring and Capsule. Place them by clicking or dragging on the preview, set their size and tilt, hide or delete them. Each wallpaper keeps its own stickers.
- **Your own photo as a sticker** (macOS 14+). Pick a photo; its subject is cut out automatically and becomes a sticker that shows the context used, as a **Fill**, a **Bar** under it, or a **Badge** on its corner.
- **Design your own with Claude.** Write how it should look (**Look**) and how it should change as the context fills (**As it fills**), press **Send** once, and see the draft at 0, 25, 50, 75 and 100%. Select a photo sticker first and Claude (Opus 5.5) looks at that photo itself and designs from it, for example white petals that turn red as the context fills ([example below](#example-a-gerbera-that-blushes)).
- **Saved photos and designs** open a short list: **Add to this wallpaper** or **Delete**.
- **Motion quality.** A **Motion quality** bar (0–100%) in the editor sets how smoothly and how often each wallpaper moves. 30% is the timing wallpapers always had; 100% is the smoothest and takes the most CPU.
- **Motion on/off in the list.** Every moving wallpaper has a **Motion on** / **Motion off** button in the list. Off shows the same picture still; the motion stays saved for when you turn it back on.
- **A calmer panel.** Shorter hints, and the preview always shows the whole picture at its aspect ratio.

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
- **How it will look:** the whole picture at its aspect ratio, as the app will draw it, with the glass behind the chat and sample lines of text. A window of another shape shows less of its sides.
- **Sliders:** Zoom, Darken (so text stays readable), Blur behind the chat, Shade behind the chat.
- **Name**, **Aspect ratio** and **Center**.

Drag the sliders and the preview follows; the glass behind the chat in the preview changes with the two lower sliders.

![The editor: whole-photo map, preview with the chat glass, sliders](docs/v2-editor.png)

### 3. Add motion (optional)

Turn **Motion** on and press **Analyze the photo**. Claude looks at the part you framed and writes what is in it, one line per part ("Her hair tips fall to the right of her face."). Fix anything it got wrong or add what it missed, then press **Update**.

![Analyze the photo: Claude reads it, the reading is editable, a suggestion is filled in, and the assistant answers with a plan](docs/v2-analyze.gif)

A suggested request is filled in from that description. Send it as it is or change it. The assistant answers with a plan; press **Try it on the background** to see it behind your conversation before anything is saved, and tell it what to change until you like it.

Once a wallpaper has motion, the **Motion quality** bar sets how smoothly and how often it moves: from 4 frames a second once every 20 seconds (0%), through the usual 8 frames a second every 12 seconds (30%, the default), to 24 frames a second with no rest between gusts (100%). Higher looks smoother and uses more CPU. Release the bar to see it on your background; **Save** keeps it with the wallpaper.

![Try it on the background, then ask for a change: the motion is tried behind the conversation before anything is saved](docs/v2-try.gif)

### 4. Save

Press **Save and use** (or, when editing, **Save changes and use** or **Save as a new wallpaper**).

![Save changes and use, Save as a new wallpaper, Cancel](docs/v2-save.png)

![Saved: the new wallpaper joins the list and stays behind the conversation](docs/v2-finish.gif)

**← Back** or **Cancel** leaves without saving and puts your background back as it was.

### 5. Context stickers (optional)

In the editor, under **Context stickers**, press **Battery**, **Ring** or **Capsule** to add one. Click or drag on **How it will look** to place it; the sticker goes where you point. Each sticker in the list has **Hide** / **Show** and **🗑**; select one to set its size and tilt with sliders. Changes show on your background at once, and **Save** keeps them with the wallpaper.

![The Context stickers section of the editor: add a style, resize, hide or delete, and design your own with Claude](docs/v3-sticker-panel.png)

The number and the fill are the share of the context used, the same figure Claude Code reports for the session. Stickers update after each message you send, after each reply, and when the conversation is compacted.

![Battery, Ring and Capsule at 20%, 65% and 90%: green, amber, red](docs/v3-sticker-colours.png)

**Cut out a photo…** (macOS 14 or later): pick a photo and the Mac cuts out its subject (the same Vision feature as "lift subject" in Photos). The cut-out becomes a sticker; choose how it shows the context with **Fill** (the used share of the photo keeps its colours from the bottom up, the rest turns dark grey, the number underneath), **Bar** (a bar under the photo) or **Badge** (the number on its corner), in the state colour.

**Design your own with Claude:** write the look in **Look** ("thin glass bar, number on the right") and, in **As it fills**, how it should change as the context fills ("fills left to right, red past 80%"), then press **Send** once for both. Besides filling and the green-amber-red colour, a design can show parts only within a range of the share used, so it changes in stages, and a cut-out photo can take on a colour as the context fills. The editor shows the draft at 0, 25, 50, 75 and 100%. Ask for changes until you like it, then:

- **Apply to …** puts it on the selected sticker where it is; on a photo sticker it becomes that photo's own **Designed** form, next to Fill, Bar and Badge.
- **Add as a new sticker** (or **Add this sticker** when none is selected) adds another.

**With a photo or without.** Select a photo sticker in the list and it is the reference: Claude (Opus 5.5) opens that cut-out and looks at it before designing. With no photo sticker selected, Claude designs from your words alone, with shapes.

Your designs and cut-outs are kept and appear next to the three styles in every wallpaper; press one to open its list: **Add to this wallpaper** or **Delete** (to the Trash, along with its stickers on every wallpaper).

### Example: a gerbera that blushes

Why a gerbera? "cause I love Reze". The gerbera below is AI-generated.

1. Under **Context stickers**, press **Cut out a photo…** and pick the picture. The flower is cut out and added as **Photo 1**, already selected.

   ![The gerbera cut out of its picture (AI-generated)](docs/v4-gerbera-cutout.png)

2. With Photo 1 selected, **Design your own with Claude** shows **Reference: Photo 1**. Write:
   - **Look:** `Only the photo, no percentage under it`
   - **As it fills:** `The white gerbera petals turn red, deep red as it nears 100%`

   and press **Send**.
3. Claude opens the cut-out, sees that the petals are its white part, and answers with a one-line design that tints only the whites of the photo, so the yellow centre, the stem and the leaf keep their colours:

   ```svg
   <svg viewBox="0 0 73 80"><g data-photo="<Photo 1's id> 0 0 80" data-tint="#e0525a" data-tone="light"/></svg>
   ```

4. The draft shows how it changes. Press **Apply to Photo 1**: it becomes Photo 1's **Designed** look, and the sticker on your wallpaper blushes as the conversation goes on.

   ![The gerbera sticker at 0, 25, 50, 75 and 100% of the context used: white petals turning red](docs/v4-gerbera.png)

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

Every effect moves only during short gusts (about 4 seconds every 12 at the default motion quality of 30%); in between, the plugin shows the picture still, without any animation in it. The app keeps redrawing a background for as long as its SVG holds an animation, even one that has finished or is paused, so the rest has to be a truly still picture. Measured in the Claude desktop app on a MacBook (Apple silicon), the app used about 32% CPU with no wallpaper, 42% with a still one, 115–122% with motion that never rests, and 70% with these gusts, dropping to 34–40% while it rests.

Claude's analysis is one request in your conversation. The motion chat in the panel runs on a small, fast model (Claude Haiku) that works from that analysis (it cannot see the picture itself). Designing a sticker runs on Claude Opus 5.5; with a photo sticker selected it runs as a small agent of the plugin that may only open that cut-out. All of these count toward your session's usage.

## Limits — please read

- **Lower resolution than your photo.** The editor redraws your photo as runs of coloured pixels. A still wallpaper may be two layers (250,000 characters) and comes out up to about 1920 px wide; a moving one is one layer and comes out smaller, more so for busy, detailed photos. The preview in the editor shows exactly that picture.
- **The panel editor runs on macOS and Windows.** It reads photos with the system's own tools: `sips` on a Mac, Windows PowerShell with System.Drawing on Windows (both come with the system). Saved wallpapers work anywhere the app draws backgrounds.
- **Desktop app only.** The terminal and editors don't draw backgrounds.
- **Stickers share the picture's room.** A sticker is drawn into the same SVG as your photo, so the photo is converted a little smaller to make room (about 900 characters per sticker).
- **Photo stickers are small.** A cut-out is drawn as runs of colour too, so it is made smaller until it takes about 12,000 characters (around 130 px on its long side) and looks pixelated when sized up. Cutting out needs macOS 14 or later; on Windows the button does not show.
- **One number for all sessions.** The background is shared by every session in the app, so with several sessions open the stickers show the figure of the session that updated last.
- **Big changes are not possible.** Motion moves small things (hair tips, a hem, flowers, light); a person can't turn their head or walk.
- **Tested on** macOS and Windows 11 with Claude Code 2.1.331. Theme support in the app is new and may change between versions.

## Where things are kept

| Path | What |
| --- | --- |
| `~/.claude/wallpapers/<id>.svg` | The picture (with its glass setting) |
| `~/.claude/wallpapers/<id>.json` | Its name, motion (and whether it is switched off), frame settings, Claude's analysis and its stickers |
| `~/.claude/wallpapers/<id>.photo.jpg` | The photo it was made from (for Edit) |
| `~/.claude/wallpapers/stickers/<id>.json` | Sticker designs you made with Claude, and photos you cut out (with a photo's Designed look) |
| `~/.claude/wallpapers/stickers/<id>.png` | A cut-out as an image, for Claude to look at when you design from it |
| `~/.claude/wallpapers/.work/` | Working files while you edit |

On Windows `~` is your user folder, so the wallpapers are in `%USERPROFILE%\.claude\wallpapers`.

Deleting a wallpaper moves its files to the Trash (the Recycle Bin on Windows), so a slip can be undone. Everything stays on your computer; your photo is only sent to Claude when you press **Analyze the photo**, and a cut-out only when you design from its sticker.

## Files

| Path | What it is |
| --- | --- |
| `hooks/register.tsx` | The plugin: commands, the Wallpapers panel, the editor, the library and the motion chat |
| `hooks/motion.ts` | The motion kinds and their timing (gusts, a shared clock) |
| `hooks/stickers.ts` | The context stickers: the three styles, the rules for designs made with Claude, and how stickers are drawn onto a picture |
| `hooks/design-chat.ts` | What the sticker design chat tells Claude: its instructions, the reference photo and the design so far |
| `hooks/photo-sticker.ts` | Turns a cut-out photo into runs of colour for a sticker |
| `bin/cutout.js` | Cuts the subject out of a photo with macOS Vision (run with `osascript -l JavaScript`) |
| `hooks/place.ts` | Places a sticker where you click or drag on the preview |
| `hooks/pictures.ts` | What the app can draw, thumbnails and the chat-glass preview |
| `hooks/convert.ts` | Redraws a photo as runs of colour, in WebAssembly |
| `hooks/host.ts` | The steps that need the system: file dialog, reading and cropping photos, Trash |
| `hooks/slider.ts`, `hooks/drag.ts` | The panel's sliders and the whole-photo map |
| `bin/convert.wasm` | The converter; built from `tools/convert.wasm.ts` with AssemblyScript (`npx asc tools/convert.wasm.ts -o bin/convert.wasm -O3 --runtime minimal --noAssert`) |
| `bin/photo.ps1` | The Windows photo steps (file dialog, resize, crop, Recycle Bin) |
| `.claude-plugin/plugin.json` | Plugin manifest |
| `docs/` | Screenshots for this README (the sample landscape was drawn for it; the gerbera is AI-generated) |
| `README.ko.md` | This README in Korean |

## License

[MIT](LICENSE)
