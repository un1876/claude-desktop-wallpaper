# Claude Desktop Wallpaper

**English** | [한국어](README.ko.md) · [Homepage](https://un1876.github.io/claude-desktop-wallpaper/)

Your own photo behind the conversation in the **Claude desktop app** (Code tab), still or moving, with stickers that show how much context is left.

> Unofficial fan project. Not made or endorsed by Anthropic.

![The Claude desktop app with a wallpaper behind the conversation and a gerbera sticker showing 55% of the context used](docs/v4-app.jpg)

## Install

```bash
claude plugin install desktop-wallpaper --marketplace un1876/claude-desktop-wallpaper
```

Or in the desktop app: **+** next to the prompt box → **Plugins** → **Add marketplace** → `un1876/claude-desktop-wallpaper` → **Add plugin**.

Then open a new session in the Code tab and type `/wallpaper`. `/wallpaper-off` takes the wallpaper off.

## Make a wallpaper

1. **+ New moving wallpaper**, or **+ New photo wallpaper** for a still one about three times sharper, then choose a photo, raise **Zoom**, and drag the frame to the part you want. The blue strip is the part under the session list. **Aspect ratio → This screen** shapes it to your window, so nothing is cut off at the top or bottom.
2. For motion, turn **Motion** on and press **Analyze the photo**. Tell Claude how it should move, and try it on the background. Ask for anything: when no built-in motion fits, Claude draws it. Say "calmer" or "stronger" as often as you like.
3. **Save and use**. Not what you hoped for on the background? **↶ Undo saving** at the top of the list puts back what was there.

![From the wallpaper list to a new moving wallpaper](docs/v2-demo.gif)

## Context stickers

Small gauges on your wallpaper that fill as the conversation uses its context. In the editor, add a **Battery**, **Ring** or **Capsule**, or **Cut out a photo…** to use your own (macOS 14+), then click the preview to place it.

![A battery, a ring and a capsule, each showing the context used](docs/v3-stickers.png)

### Design your own with Claude

In the editor of a moving wallpaper.

Why a gerbera? "cause I love Reze". (The gerbera is AI-generated.)

1. **Cut out a photo…** and pick the gerbera. Its sticker is selected, so Claude looks at that photo.
2. In **Look**, write `The white petals turn red one by one, clockwise, as it fills` and press **Send**.
3. Press **Apply to Photo 1**.

![The gerbera at 0, 25, 50, 75 and 100% of the context used](docs/v4-gerbera.png)

With no photo sticker selected, Claude designs from your words alone.

## Good to know

- Works in the desktop app on macOS and Windows, nothing extra to install: the photo is converted with what the system already has (its JavaScript engine on macOS, Microsoft Edge with no window on Windows). Cutting out photos and drawing programs need macOS.
- The photo is redrawn as runs of colour, so it looks less sharp than the original. A photo wallpaper (no motion) is drawn about three times sharper than a moving one, which the app only animates as one picture.
- Hair, flowers, water and light in the photo move. **Ripple** lays water over the whole picture that never stops sloshing, and anything else is drawn on top. **Motion quality** trades smoothness for CPU.
- Each session shows its own percentage.
- Everything stays in `~/.claude/wallpapers`. A photo goes to Claude only when you press **Analyze the photo** or design from its sticker, and that counts toward your usage.
- For unusual designs Claude writes a small drawing program. It runs on your Mac with no access to your files or the network.

## Credits

The **ripple** motion (water lying over the picture, sloshing) follows the look of [WebGL Fluid Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) by Pavel Dobryakov (MIT License) and [Liquid Distortion Effect](https://codepen.io/ksenia-k/pen/jENEMjN) by Ksenia Kondrashova. It is redrawn from scratch with SVG filters; no code from either is included.

## License

[MIT](LICENSE)
