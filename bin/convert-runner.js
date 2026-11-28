// hooks/convert.ts
function decodeBmp(bin2) {
  if (bin2.slice(0, 2) !== "BM") return void 0;
  const u32 = (o) => (bin2.charCodeAt(o) | bin2.charCodeAt(o + 1) << 8 | bin2.charCodeAt(o + 2) << 16 | bin2.charCodeAt(o + 3) << 24) >>> 0;
  const offset = u32(10);
  const width = u32(18) | 0;
  const rawH = u32(22) | 0;
  const bpp = bin2.charCodeAt(28) | bin2.charCodeAt(29) << 8;
  if (bpp !== 24 && bpp !== 32) return void 0;
  const height = Math.abs(rawH);
  const stride = Math.ceil(width * bpp / 32) * 4;
  const bytes2 = bpp / 8;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = offset + (rawH > 0 ? height - 1 - y : y) * stride;
    for (let x = 0; x < width; x++) {
      const at = row + x * bytes2;
      const o = (y * width + x) * 4;
      rgba[o] = bin2.charCodeAt(at + 2);
      rgba[o + 1] = bin2.charCodeAt(at + 1);
      rgba[o + 2] = bin2.charCodeAt(at);
      rgba[o + 3] = 255;
    }
  }
  return {
    width,
    height,
    rgba
  };
}
function cropOf(src2, f) {
  let sw = src2.width, sh = sw / f.aspect;
  if (sh > src2.height) {
    sh = src2.height;
    sw = sh * f.aspect;
  }
  sw /= f.zoom;
  sh /= f.zoom;
  const maxX = (src2.width - sw) / 2 / sw, maxY = (src2.height - sh) / 2 / sh;
  const panX2 = Math.max(-maxX, Math.min(maxX, f.panX)), panY2 = Math.max(-maxY, Math.min(maxY, f.panY));
  const sx = (src2.width - sw) / 2 - panX2 * sw, sy = (src2.height - sh) / 2 - panY2 * sh;
  return {
    sx,
    sy,
    sw,
    sh,
    panX: panX2,
    panY: panY2
  };
}
function framed(src2, f, width) {
  const height = Math.round(width / f.aspect);
  const { sx, sy, sw, sh } = cropOf(src2, f);
  const out2 = new Uint8Array(width * height * 4);
  const kx = sw / width, ky = sh / height;
  const keep = 1 - f.dim;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(sy + y * ky), y1 = Math.max(y0 + 1, Math.floor(sy + (y + 1) * ky));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(sx + x * kx), x1 = Math.max(x0 + 1, Math.floor(sx + (x + 1) * kx));
      let r = 0, g2 = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy += 1 + (y1 - y0 >> 2)) {
        const row = Math.min(src2.height - 1, Math.max(0, yy)) * src2.width;
        for (let xx = x0; xx < x1; xx += 1 + (x1 - x0 >> 2)) {
          const i = (row + Math.min(src2.width - 1, Math.max(0, xx))) * 4;
          r += src2.rgba[i];
          g2 += src2.rgba[i + 1];
          b += src2.rgba[i + 2];
          n++;
        }
      }
      const o = (y * width + x) * 4;
      out2[o] = Math.round(r / n * keep);
      out2[o + 1] = Math.round(g2 / n * keep);
      out2[o + 2] = Math.round(b / n * keep);
      out2[o + 3] = 255;
    }
  }
  return {
    width,
    height,
    rgba: out2
  };
}
function quantize(data, n, k) {
  const step = Math.max(1, Math.floor(n / 4e4));
  const sample = [];
  for (let i = 0; i < n; i += step) sample.push([
    data[i * 4],
    data[i * 4 + 1],
    data[i * 4 + 2]
  ]);
  let boxes = [
    sample
  ];
  while (boxes.length < k) {
    let bi = -1, bestRange = -1, bestAxis = 0;
    boxes.forEach((b2, i) => {
      if (b2.length < 2) return;
      for (let a = 0; a < 3; a++) {
        let lo = 255, hi = 0;
        for (const p of b2) {
          const v = p[a];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (hi - lo > bestRange) {
          bestRange = hi - lo;
          bi = i;
          bestAxis = a;
        }
      }
    });
    if (bi < 0 || bestRange <= 0) break;
    const b = boxes[bi].sort((p, q) => p[bestAxis] - q[bestAxis]);
    const mid = b.length >> 1;
    boxes = [
      ...boxes.slice(0, bi),
      b.slice(0, mid),
      b.slice(mid),
      ...boxes.slice(bi + 1)
    ];
  }
  const pal = boxes.map((b) => {
    let r = 0, g2 = 0, bl = 0;
    for (const p of b) {
      r += p[0];
      g2 += p[1];
      bl += p[2];
    }
    return [
      r,
      g2,
      bl
    ].map((v) => Math.round(v / b.length));
  });
  const cache = /* @__PURE__ */ new Map();
  const index = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g2 = data[i * 4 + 1], b = data[i * 4 + 2];
    const key = r >> 2 << 12 | g2 >> 2 << 6 | b >> 2;
    let best = cache.get(key);
    if (best === void 0) {
      let bd = Infinity;
      best = 0;
      for (let j = 0; j < pal.length; j++) {
        const c = pal[j];
        const dr = r - c[0], dg = g2 - c[1], db = b - c[2];
        const dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
        if (dd < bd) {
          bd = dd;
          best = j;
        }
      }
      cache.set(key, best);
    }
    index[i] = best;
  }
  const palette = pal.map((c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join(""));
  return {
    palette,
    index
  };
}
function modeFilter(idx, w, h) {
  const out2 = new Uint8Array(idx.length);
  const tally = new Uint16Array(256);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = idx[y * w + x], bestN = 0;
      const seen = [];
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const v = idx[yy * w + xx];
          if (tally[v] === 0) seen.push(v);
          tally[v] = tally[v] + 1;
          if (tally[v] > bestN) {
            bestN = tally[v];
            best = v;
          }
        }
      }
      out2[y * w + x] = best;
      for (const v of seen) tally[v] = 0;
    }
  }
  return out2;
}
function encode(px, colours, layerBudget, maxLayers, budget) {
  const { width, height } = px;
  const { palette, index } = quantize(px.rgba, width * height, colours);
  const idx = modeFilter(index, width, height);
  const counts = new Uint32Array(palette.length);
  for (let i = 0; i < idx.length; i++) counts[idx[i]] = counts[idx[i]] + 1;
  let ground = 0;
  for (let k = 1; k < palette.length; k++) if (counts[k] > counts[ground]) ground = k;
  const paths = [];
  for (let k = 0; k < palette.length; k++) {
    if (k === ground || counts[k] === 0) continue;
    const parts = [];
    let px0, py = 0;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let x = 0;
      while (x < width) {
        if (idx[row + x] !== k) {
          x++;
          continue;
        }
        const s = x;
        while (x < width && idx[row + x] === k) x++;
        const abs = `M${s} ${y}`;
        const rel = px0 === void 0 ? abs : `m${s - px0} ${y - py}`;
        parts.push((rel.length < abs.length ? rel : abs) + `h${x - s}`);
        px0 = x;
        py = y;
      }
    }
    paths.push(`<path stroke="${palette[k]}" d="${parts.join("")}"/>`);
  }
  const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">`;
  const strokes = '<g fill="none" stroke-width="1.2" transform="translate(0 .5)">';
  const close = "</g></g></svg>";
  const groundRect = `<rect width="${width}" height="${height}" fill="${palette[ground]}"/>`;
  const fixed = open.length + 3 + strokes.length + close.length + 40;
  const layers = [
    [
      groundRect
    ]
  ];
  const sizes = [
    fixed + groundRect.length
  ];
  for (const p of paths.sort((a, b) => b.length - a.length)) {
    let li = sizes.findIndex((sz) => sz + p.length <= layerBudget);
    if (li < 0) {
      if (layers.length >= maxLayers) return {
        fits: false,
        svg: "",
        width,
        height,
        colours: palette.length,
        layers: 0,
        chars: Infinity
      };
      layers.push([]);
      sizes.push(fixed);
      li = layers.length - 1;
    }
    layers[li].push(p);
    sizes[li] = sizes[li] + p.length;
  }
  const docs = layers.map((parts, i) => open.replace("<svg ", `<svg data-layer="${i}" `) + "<g>" + strokes + parts.join("") + close);
  const svg = docs.length === 1 ? docs[0].replace(' data-layer="0"', "") : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">${docs.join("")}</svg>`;
  return {
    fits: svg.length <= budget,
    svg,
    width,
    height,
    colours: palette.length,
    layers: docs.length,
    chars: svg.length
  };
}
function convert(src2, f, moving2) {
  const layerBudget = moving2 ? 118e3 : 125e3;
  const budget = moving2 ? 118e3 : 25e4;
  const maxLayers = moving2 ? 1 : 2;
  let best;
  for (const colours of [
    40,
    32,
    24,
    16
  ]) {
    let lo = 240, hi = Math.min(1920, Math.max(240, Math.round(src2.width * f.zoom)));
    let found;
    for (let i = 0; i < 6 && hi - lo > 16; i++) {
      const w = Math.round((lo + hi) / 2);
      const out2 = encode(framed(src2, f, w), colours, layerBudget, maxLayers, budget);
      if (out2.fits) {
        found = out2;
        lo = w;
      } else hi = w;
    }
    if (!found) {
      const out2 = encode(framed(src2, f, lo), colours, layerBudget, maxLayers, budget);
      if (out2.fits) found = out2;
    }
    if (found && (!best || found.width > best.width * 1.2)) best = found;
    if (best && best.width >= 960) break;
  }
  return best ? {
    svg: best.svg,
    width: best.width,
    height: best.height,
    colours: best.colours,
    layers: best.layers,
    chars: best.chars
  } : void 0;
}
function overview(src2, width) {
  const f = {
    aspect: src2.width / src2.height,
    zoom: 1,
    panX: 0,
    panY: 0,
    dim: 0
  };
  return encode(framed(src2, f, width), 24, 1e9, 1, 1e9).svg;
}

// tools/convert-runner.ts
var g = globalThis;
var [bmp = "", out = "", aspect = "1.6", zoom = "1", panX = "0", panY = "0", dim = "0.25", moving = "1", mode = ""] = g.arguments;
var t0 = Date.now();
var bytes = g.readFile(bmp, "binary");
var bin = "";
for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 32768)));
var src = decodeBmp(bin);
if (!src) {
  g.print(JSON.stringify({
    error: "not a BMP"
  }));
} else {
  if (mode === "overview") {
    g.writeFile(out, overview(src, 160));
    g.print(JSON.stringify({
      ok: true,
      srcW: src.width,
      srcH: src.height,
      ms: Date.now() - t0
    }));
  } else {
    const frame = {
      aspect: Number(aspect),
      zoom: Number(zoom),
      panX: Number(panX),
      panY: Number(panY),
      dim: Number(dim)
    };
    const c = cropOf(src, frame);
    const result = convert(src, {
      ...frame,
      panX: c.panX,
      panY: c.panY
    }, moving === "1");
    if (result) g.writeFile(out, result.svg);
    g.print(JSON.stringify({
      ok: !!result,
      width: result?.width,
      height: result?.height,
      colours: result?.colours,
      layers: result?.layers,
      chars: result?.chars,
      panX: c.panX,
      panY: c.panY,
      srcW: src.width,
      srcH: src.height,
      ms: Date.now() - t0
    }));
  }
}
