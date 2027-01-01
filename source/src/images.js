/* ---------- picture tools: drawn on a canvas on this device ---------- */
const asCanvas = (p) => {
  if (p instanceof HTMLCanvasElement) return p;
  const cv = document.createElement("canvas");
  cv.width = p.width;
  cv.height = p.height;
  cv.getContext("2d").drawImage(p, 0, 0);
  p.close?.();
  return cv;
};
const toCanvas = async (file) => asCanvas(await pictureOf(file));
/* says so when a picture moves: a canvas holds only its first frame */
async function stillNote(files) {
  const moving = [];
  for (const f of files) {
    const ext = extOf(f.name);
    if (!/^(gif|webp|png|apng)$/.test(ext)) continue;
    const b = new Uint8Array(await f.file.arrayBuffer()),
      tag = (i) => String.fromCharCode(...b.subarray(i, i + 4));
    let frames = 0;
    if (ext === "webp") frames = tag(12) === "VP8X" && b[20] & 2 ? 2 : 0;
    else if (ext !== "gif") {
      for (let i = 8; i + 8 < b.length && tag(i + 4) !== "IDAT"; i += 12 + new DataView(b.buffer).getUint32(i))
        if (tag(i + 4) === "acTL") frames = 2;
    } else {
      const table = (v) => (v & 128 ? 3 << ((v & 7) + 1) : 0);
      for (let i = 13 + table(b[10]); i < b.length && frames < 2 && b[i] !== 0x3b;) {
        if (b[i] === 0x2c) {
          frames++;
          i += 11 + table(b[i + 9]);
        } else if (b[i] === 0x21) i += 2;
        else break;
        while (b[i]) i += b[i] + 1;
        i++;
      }
    }
    if (frames > 1) moving.push(f.name);
  }
  if (!moving.length) return "";
  return `${moving.length > 3 ? plural(moving.length, "picture") : moving.join(", ")} ${moving.length > 1 ? "are" : "is"} animated: only the first frame was kept`;
}
const newCanvas = (w, hh, fill) => {
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(w));
  cv.height = Math.max(1, Math.round(hh));
  const c = cv.getContext("2d");
  if (fill) {
    c.fillStyle = fill;
    c.fillRect(0, 0, cv.width, cv.height);
  }
  return [cv, c];
};
const IMG_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const keepFmt = (name) => ({ jpeg: "jpg", jpg: "jpg", png: "png", webp: "webp" })[extOf(name)] || "png";
async function encodeCanvas(cv, fmt, q = 0.9) {
  if (fmt === "jpg") {
    const [f, c] = newCanvas(cv.width, cv.height, "#ffffff");
    c.drawImage(cv, 0, 0);
    cv = f;
  }
  const blob = await new Promise((r) => cv.toBlob(r, IMG_TYPES[fmt], q));
  if (!blob) throw new Error("This browser could not save the picture.");
  if (fmt === "webp" && blob.type !== "image/webp") throw new Error("This browser cannot save WebP pictures. Pick JPG or PNG.");
  return new Uint8Array(await blob.arrayBuffer());
}
const preview = (files) =>
  h(
    "div",
    { class: "imgprev" },
    files
      .filter((f) => IMG_TYPES[extOf(f.name)])
      .slice(0, 6)
      .map((f) => h("img", { alt: f.name, src: tempUrl(new Blob([f.data], { type: IMG_TYPES[extOf(f.name)] })) })),
  );
const optFmt = (keep = true) => ({
  id: "fmt",
  label: "Save as",
  type: "select",
  default: keep ? "keep" : "jpg",
  choices: [...(keep ? [["keep", "Same as the original"]] : []), ["jpg", "JPG"], ["png", "PNG"], ["webp", "WebP"]],
});
const optQ = {
  id: "q",
  label: "Quality",
  type: "range",
  min: 30,
  max: 100,
  default: 85,
  fmt: (v) => v + "%",
  show: (o) => o.fmt !== "png",
};
function imgTool(def) {
  return tool({
    cat: "img",
    accept: ["image"],
    multi: true,
    verb: def.name,
    ...def,
    async run({ files, opts: o, progress }) {
      const out = [];
      for (const [i, f] of files.entries()) {
        progress(files.length > 1 ? `Working on ${f.name} (${i + 1} of ${files.length})…` : "Working…");
        /* a multi-page TIFF gives one picture per page; each is finished before the next is decoded, to keep memory low */
        const start = out.length;
        let pi = 0;
        for await (const p of picturesOf(f.file)) {
          const cv = asCanvas(p),
            r = await def.each(cv, o, f),
            list = Array.isArray(r) ? r : [r],
            pg = `\u0000${++pi}`;
          for (const [k, x] of list.entries()) {
            const fmt = x.fmt || (o.fmt && o.fmt !== "keep" ? o.fmt : keepFmt(f.name));
            out.push({
              name: `${baseName(f.name)}${pg}${x.suffix ?? def.suffix ?? ""}${list.length > 1 && x.suffix == null ? "-" + (k + 1) : ""}.${fmt}`,
              data: x.data || (await encodeCanvas(x.cv, fmt, (o.q ?? 92) / 100)),
            });
          }
          cv.width = cv.height = 0;
        }
        for (const x of out.slice(start)) x.name = x.name.replace(/\u0000(\d+)/, pi > 1 ? "-page$1" : "");
      }
      const notes = [
        def.done ? def.done(out, files, o) : `${plural(out.length, "picture")} ready`,
        def.limit?.(o),
        await stillNote(files),
      ].filter(Boolean);
      return { files: out, el: preview(out), note: notes.join(". "), warn: notes.length > 1 || undefined };
    },
  });
}
imgTool({
  id: "convert-image",
  name: "Convert Image",
  icon: "swap",
  keys: "jpg png webp heic tiff psd bmp gif to jpg png webp format",
  desc: "Change pictures to JPG, PNG or WebP. Reads HEIC, TIFF, PSD, WebP, GIF and BMP too.",
  options: [optFmt(false), optQ],
  each: (cv) => ({ cv }),
});
imgTool({
  id: "resize-image",
  name: "Resize Image",
  icon: "crop",
  keys: "scale smaller pixels dimensions width height",
  desc: "Make pictures a set width, height or percentage, keeping their shape if you want.",
  suffix: "-resized",
  options: [
    {
      id: "by",
      label: "Resize by",
      type: "select",
      default: "w",
      choices: [
        ["w", "Width"],
        ["h", "Height"],
        ["fit", "Fit inside a box"],
        ["pct", "Percentage"],
        ["exact", "Exact size (may stretch)"],
      ],
    },
    { id: "w", label: "Width (px)", type: "number", default: 1200, show: (o) => o.by !== "h" && o.by !== "pct" },
    { id: "h", label: "Height (px)", type: "number", default: 800, show: (o) => ["h", "fit", "exact"].includes(o.by) },
    { id: "pct", label: "Percentage", type: "number", default: 50, show: (o) => o.by === "pct" },
    optFmt(),
    optQ,
  ],
  each: (cv, o) => {
    const W = cv.width,
      H = cv.height,
      used = { w: [o.w], h: [o.h], pct: [o.pct], fit: [o.w, o.h], exact: [o.w, o.h] }[o.by] || [];
    if (!used.every((v) => Number.isFinite(v) && v > 0))
      throw new Error(o.by === "pct" ? "Enter a percentage above 0." : "Enter a width and height above 0 pixels.");
    const k =
      o.by === "w" ? o.w / W : o.by === "h" ? o.h / H : o.by === "pct" ? o.pct / 100 : o.by === "fit" ? Math.min(o.w / W, o.h / H) : null;
    const [w, hh] = k == null ? [o.w, o.h] : [W * k, H * k];
    if (!(w >= 1 && hh >= 1) || w * hh > 268e6)
      throw new Error("That gives a picture under 1 pixel or over about 16,000 by 16,000. Choose another size.");
    const [out, c] = newCanvas(w, hh);
    c.imageSmoothingQuality = "high";
    c.drawImage(cv, 0, 0, out.width, out.height);
    return { cv: out };
  },
});
imgTool({
  id: "compress-image",
  name: "Compress Image",
  icon: "compress",
  keys: "reduce file size smaller optimize shrink",
  desc: "Make pictures smaller files by lowering quality and size, for email and upload limits.",
  suffix: "-small",
  options: [
    {
      ...optFmt(false),
      choices: [
        ["jpg", "JPG"],
        ["webp", "WebP"],
      ],
    },
    { ...optQ, default: 72 },
    { id: "max", label: "Longest side at most (px)", type: "number", default: 2000, hint: "0 keeps the size." },
  ],
  each: (cv, o) => {
    const k = o.max > 0 ? Math.min(1, o.max / Math.max(cv.width, cv.height)) : 1;
    if (k === 1) return { cv };
    const [out, c] = newCanvas(cv.width * k, cv.height * k);
    c.imageSmoothingQuality = "high";
    c.drawImage(cv, 0, 0, out.width, out.height);
    return { cv: out };
  },
  done: (out, files) => {
    const a = files.reduce((n, f) => n + f.size, 0),
      b = out.reduce((n, f) => n + f.data.length, 0);
    return `${fmtSize(a)} became ${fmtSize(b)}` + (b < a ? ` (${Math.round((1 - b / a) * 100)}% smaller)` : ". Try a lower quality");
  },
});
imgTool({
  id: "crop-image",
  name: "Crop Image",
  icon: "crop",
  keys: "square aspect ratio trim cut 16:9 instagram",
  desc: "Cut pictures to a shape such as square or 16:9, or to an exact area in pixels.",
  suffix: "-cropped",
  options: [
    {
      id: "ratio",
      label: "Shape",
      type: "select",
      default: "1:1",
      choices: [
        ["1:1", "Square 1:1"],
        ["4:3", "4:3"],
        ["3:2", "3:2"],
        ["16:9", "16:9"],
        ["4:5", "Portrait 4:5"],
        ["9:16", "Tall 9:16"],
        ["px", "Exact area in pixels"],
      ],
    },
    {
      id: "anchor",
      label: "Keep",
      type: "select",
      default: "c",
      choices: [
        ["c", "The middle"],
        ["s", "The top or left"],
        ["e", "The bottom or right"],
      ],
      show: (o) => o.ratio !== "px",
    },
    ...["x", "y", "w", "h"].map((k) => ({
      id: "c" + k,
      label: { x: "From left (px)", y: "From top (px)", w: "Width (px)", h: "Height (px)" }[k],
      type: "number",
      default: k < "w" ? 0 : 500,
      show: (o) => o.ratio === "px",
    })),
    optFmt(),
    optQ,
  ],
  each: (cv, o) => {
    let x, y, w, hh;
    if (o.ratio === "px") {
      [x, y] = [Math.max(0, o.cx), Math.max(0, o.cy)];
      w = Math.min(o.cw, cv.width - x);
      hh = Math.min(o.ch, cv.height - y);
    } else {
      const [a, b] = o.ratio.split(":").map(Number),
        r = a / b;
      [w, hh] = cv.width / cv.height > r ? [cv.height * r, cv.height] : [cv.width, cv.width / r];
      const p = { c: 0.5, s: 0, e: 1 }[o.anchor];
      x = (cv.width - w) * p;
      y = (cv.height - hh) * p;
    }
    if (!(w >= 1 && hh >= 1)) throw new Error("That area is outside the picture.");
    const [out, c] = newCanvas(w, hh);
    c.drawImage(cv, x, y, w, hh, 0, 0, out.width, out.height);
    return { cv: out };
  },
});
imgTool({
  id: "rotate-image",
  name: "Rotate and Flip Image",
  icon: "rotR",
  keys: "turn mirror sideways",
  desc: "Turn pictures a quarter or half turn, or mirror them.",
  suffix: "-rotated",
  options: [
    {
      id: "rot",
      label: "Turn",
      type: "select",
      default: "90",
      choices: [
        ["0", "Don't turn"],
        ["90", "Right, 90°"],
        ["180", "Upside down, 180°"],
        ["270", "Left, 90°"],
      ],
    },
    { id: "fh", label: "Mirror left to right", type: "check", default: false },
    { id: "fv", label: "Mirror top to bottom", type: "check", default: false },
    optFmt(),
    optQ,
  ],
  each: (cv, o) => {
    const r = +o.rot,
      sw = r % 180 !== 0,
      [out, c] = newCanvas(sw ? cv.height : cv.width, sw ? cv.width : cv.height);
    c.translate(out.width / 2, out.height / 2);
    c.rotate((r * Math.PI) / 180);
    c.scale(o.fh ? -1 : 1, o.fv ? -1 : 1);
    c.drawImage(cv, -cv.width / 2, -cv.height / 2);
    return { cv: out };
  },
});

/* EXIF: just enough of TIFF to show what a photo gives away */
function readExif(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 2; p + 2 <= b.length;) {
    while (p + 1 < b.length && b[p] === 0xff && b[p + 1] === 0xff) p++;
    if (p + 1 >= b.length || b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xda || m === 0xd9) break;
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      p += 2;
      continue;
    }
    if (p + 4 > b.length) break;
    const len = dv.getUint16(p + 2);
    if (len < 2 || p + 2 + len > b.length) break;
    if (m === 0xe1 && len >= 16 && String.fromCharCode(...b.subarray(p + 4, p + 8)) === "Exif") {
      const t = p + 10,
        end = p + 2 + len,
        le = dv.getUint16(t) === 0x4949;
      const u16 = (o) => {
        if (o < 0 || t + o + 2 > end) throw 0;
        return dv.getUint16(t + o, le);
      };
      const u32 = (o) => {
        if (o < 0 || t + o + 4 > end) throw 0;
        return dv.getUint32(t + o, le);
      };
      const out = {};
      const TAGS = {
        0x10f: "Camera maker",
        0x110: "Camera model",
        0x112: "Orientation",
        0x131: "Software",
        0x132: "Changed",
        0x13b: "Artist",
        0x8298: "Copyright",
        0x9003: "Taken",
        0xa434: "Lens",
        0xa431: "Camera serial number",
        0x8769: "exif",
        0x8825: "gps",
        0x1: "latRef",
        0x2: "lat",
        0x3: "lonRef",
        0x4: "lon",
        0x6: "Altitude",
      };
      const val = (type, n, off) => {
        const sz = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 }[type] || 1;
        if (n > 4096) return null;
        const at = n * sz > 4 ? u32(off) : off;
        if (at < 0 || t + at + n * sz > end) return null;
        if (type === 2)
          return new TextDecoder("latin1")
            .decode(b.subarray(t + at, t + at + n))
            .replace(/\0.*$/, "")
            .trim();
        if (type === 3) return u16(at);
        if (type === 4) return u32(at);
        if (type === 5 || type === 10) return Array.from({ length: n }, (_, i) => u32(at + 8 * i) / (u32(at + 8 * i + 4) || 1));
        return null;
      };
      const ifd = (o, depth) => {
        if (depth > 3 || o < 0 || t + o + 2 > end) return;
        const n = Math.min(u16(o), 512);
        for (let i = 0; i < n; i++) {
          const e = o + 2 + 12 * i;
          if (t + e + 12 > end) break;
          const tag = u16(e),
            name = TAGS[tag];
          if (!name) continue;
          const v = val(u16(e + 2), u32(e + 4), e + 8);
          if (v == null) continue;
          if (name === "exif" || name === "gps") ifd(v, depth + 1);
          else out[name] = v;
        }
      };
      try {
        ifd(u32(4), 0);
      } catch {}
      return out;
    }
    p += 2 + len;
  }
  return {};
}
/* strip APP/COM metadata across all scans (including progressive JPEGs) and drop anything appended after EOI */
function stripJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts = [b.subarray(0, 2)],
    dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let p = 2; p + 2 <= b.length;) {
    while (p + 1 < b.length && b[p] === 0xff && b[p + 1] === 0xff) p++;
    if (p + 1 >= b.length || b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xd9) {
      parts.push(b.subarray(p, p + 2));
      break;
    }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      parts.push(b.subarray(p, p + 2));
      p += 2;
      continue;
    }
    if (p + 4 > b.length) return null;
    const len = dv.getUint16(p + 2);
    if (len < 2 || p + 2 + len > b.length) return null;
    if (m === 0xda) {
      let q = p + 2 + len;
      while (q + 1 < b.length) {
        if (b[q] !== 0xff) {
          q++;
          continue;
        }
        let r = q;
        while (r + 1 < b.length && b[r + 1] === 0xff) r++;
        const next = b[r + 1];
        if (next === 0 || (next >= 0xd0 && next <= 0xd7)) {
          q = r + 2;
          continue;
        }
        q = r;
        break;
      }
      parts.push(b.subarray(p, q));
      p = q;
      continue;
    }
    if (!((m >= 0xe1 && m <= 0xed) || m === 0xef || m === 0xfe)) parts.push(b.subarray(p, p + 2 + len));
    p += 2 + len;
  }
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "bKGD", "sBIT", "acTL", "fcTL", "fdAT"]);
function stripPng(b) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 8 || sig.some((x, i) => b[i] !== x)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength),
    parts = [b.subarray(0, 8)];
  for (let p = 8; p + 12 <= b.length;) {
    const len = dv.getUint32(p);
    if (p + 12 + len > b.length) return null;
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    if (PNG_KEEP.has(type)) parts.push(b.subarray(p, p + 12 + len));
    p += 12 + len;
    if (type === "IEND") break;
  }
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
const gps = (v, ref) => (Array.isArray(v) ? ((v[0] + v[1] / 60 + v[2] / 3600) * (/[SW]/.test(ref) ? -1 : 1)).toFixed(6) : null);
tool({
  id: "photo-metadata",
  name: "Photo Metadata Remover",
  cat: "img",
  icon: "eye",
  accept: ["image"],
  multi: true,
  keys: "exif gps location camera privacy strip remove details",
  desc: "See the camera, date and GPS location hidden in a photo, and save a copy without them.",
  note: "JPG and PNG copies keep every pixel exactly: only the hidden details are cut out. A JPG whose camera rotation is stored in those details, and other kinds of picture, are redrawn instead.",
  verb: "Remove details",
  async run({ files, progress }) {
    const out = [],
      redrawn = [],
      rows = [];
    for (const f of files) {
      progress(`Reading ${f.name}${nth(files, f)}…`);
      const b = await readBytes(f.file),
        ex = readExif(b),
        ext = extOf(f.name);
      if (ex) {
        const lat = gps(ex.lat, ex.latRef),
          lon = gps(ex.lon, ex.lonRef);
        rows.push(
          h(
            "div",
            { class: "chk" },
            h("h3", {}, f.name),
            kv([
              ...Object.entries(ex)
                .filter(([k]) => !["lat", "lon", "latRef", "lonRef", "Orientation"].includes(k))
                .map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => +x.toFixed(2)).join(", ") : v]),
              lat && ["Location", `${lat}, ${lon}`],
            ]),
          ),
        );
      }
      let data = ex && (ex.Orientation ?? 1) === 1 ? stripJpeg(b) : /^png$/.test(ext) ? stripPng(b) : null;
      if (!data) {
        const cv = await toCanvas(f.file);
        redrawn.push(f);
        data = await encodeCanvas(cv, ex ? "jpg" : keepFmt(f.name), 0.95);
      }
      out.push({ name: `${baseName(f.name)}-clean.${ex ? "jpg" : data[0] === 0x89 ? "png" : keepFmt(f.name)}`, data });
    }
    const still = await stillNote(redrawn);
    return {
      files: out,
      el: rows.length ? h("div", {}, rows) : h("p", {}, "No camera details found to show. Copies are saved without any hidden details."),
      note: `${plural(out.length, "clean copy")}`.replace("copys", "copies") + (still && ". " + still),
      warn: !!still || undefined,
    };
  },
});
imgTool({
  id: "watermark-image",
  name: "Watermark Image",
  icon: "text",
  keys: "add text copyright logo stamp caption",
  desc: "Put text such as your name or © on pictures, in a corner, the middle or tiled across.",
  suffix: "-watermarked",
  options: [
    { id: "text", label: "Text", type: "text", default: "© Your name" },
    {
      id: "pos",
      label: "Where",
      type: "select",
      default: "br",
      choices: [
        ["br", "Bottom right"],
        ["bl", "Bottom left"],
        ["tr", "Top right"],
        ["tl", "Top left"],
        ["c", "Middle"],
        ["tile", "Tiled across"],
      ],
    },
    { id: "size", label: "Text size (% of width)", type: "range", min: 2, max: 20, default: 5, fmt: (v) => v + "%" },
    { id: "op", label: "Opacity", type: "range", min: 10, max: 100, default: 60, fmt: (v) => v + "%" },
    {
      id: "color",
      label: "Colour",
      type: "select",
      default: "#ffffff",
      choices: [
        ["#ffffff", "White"],
        ["#000000", "Black"],
        ["#c8102e", "Red"],
        ["#c79a1b", "Gold"],
      ],
    },
    optFmt(),
    optQ,
  ],
  each: (cv, o) => {
    const t = (o.text || "").trim();
    if (!t) throw new Error("Write the watermark text first.");
    const [out, c] = newCanvas(cv.width, cv.height);
    c.drawImage(cv, 0, 0);
    const fs = Math.max(8, (cv.width * o.size) / 100),
      m = fs * 0.6;
    c.font = `600 ${fs}px system-ui, sans-serif`;
    c.globalAlpha = o.op / 100;
    c.fillStyle = o.color;
    c.shadowColor = o.color === "#ffffff" ? "rgba(0,0,0,.45)" : "rgba(255,255,255,.35)";
    c.shadowBlur = fs / 8;
    const w = c.measureText(t).width;
    if (o.pos === "tile") {
      c.translate(out.width / 2, out.height / 2);
      c.rotate(-Math.PI / 6);
      const D = Math.hypot(out.width, out.height);
      for (let y = -D / 2; y < D / 2; y += fs * 3) for (let x = -D / 2; x < D / 2; x += w + fs * 2) c.fillText(t, x, y);
    } else {
      c.textBaseline = "alphabetic";
      const x = o.pos === "c" ? (out.width - w) / 2 : o.pos[1] === "l" ? m : out.width - w - m,
        y = o.pos === "c" ? out.height / 2 + fs / 3 : o.pos[0] === "t" ? m + fs * 0.8 : out.height - m;
      c.fillText(t, x, y);
    }
    return { cv: out };
  },
});
imgTool({
  id: "adjust-image",
  name: "Adjust Image",
  icon: "drop",
  keys: "brightness contrast saturation grayscale black and white sepia invert pixelate filter",
  desc: "Change brightness, contrast and saturation, or make pictures black and white, sepia, inverted or pixelated.",
  suffix: "-adjusted",
  options: [
    { id: "br", label: "Brightness", type: "range", min: -100, max: 100, default: 0 },
    { id: "ct", label: "Contrast", type: "range", min: -100, max: 100, default: 0 },
    { id: "sat", label: "Saturation", type: "range", min: -100, max: 100, default: 0 },
    {
      id: "fx",
      label: "Effect",
      type: "select",
      default: "",
      choices: [
        ["", "None"],
        ["gray", "Black and white"],
        ["sepia", "Sepia"],
        ["invert", "Invert colours"],
      ],
    },
    { id: "px", label: "Pixelate (block size, 0 for none)", type: "number", default: 0 },
    optFmt(),
    optQ,
  ],
  each: (cv, o) => {
    let [out, c] = newCanvas(cv.width, cv.height);
    const px = Math.floor(o.px) || 0;
    if (px > 1) {
      const [s, sc] = newCanvas(cv.width / px, cv.height / px);
      sc.drawImage(cv, 0, 0, s.width, s.height);
      c.imageSmoothingEnabled = false;
      c.drawImage(s, 0, 0, out.width, out.height);
    } else c.drawImage(cv, 0, 0);
    const d = c.getImageData(0, 0, out.width, out.height),
      a = d.data,
      B = o.br * 2.55,
      C = (259 * (o.ct * 2.55 + 255)) / (255 * (259 - o.ct * 2.55)),
      S = 1 + o.sat / 100;
    for (let i = 0; i < a.length; i += 4) {
      let r = a[i],
        g = a[i + 1],
        b = a[i + 2];
      r = C * (r + B - 128) + 128;
      g = C * (g + B - 128) + 128;
      b = C * (b + B - 128) + 128;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = l + (r - l) * S;
      g = l + (g - l) * S;
      b = l + (b - l) * S;
      if (o.fx === "gray") r = g = b = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      else if (o.fx === "sepia")
        [r, g, b] = [0.393 * r + 0.769 * g + 0.189 * b, 0.349 * r + 0.686 * g + 0.168 * b, 0.272 * r + 0.534 * g + 0.131 * b];
      else if (o.fx === "invert") [r, g, b] = [255 - r, 255 - g, 255 - b];
      a[i] = r;
      a[i + 1] = g;
      a[i + 2] = b;
    }
    c.putImageData(d, 0, 0);
    return { cv: out };
  },
});
tool({
  id: "image-base64",
  name: "Image to Base64",
  cat: "img",
  icon: "swap",
  accept: ["image"],
  keys: "data uri url css html embed",
  desc: "Turn a picture into a data: URL to paste into HTML, CSS or JSON.",
  verb: "Make data URL",
  options: [
    {
      id: "as",
      label: "Give me",
      type: "select",
      default: "uri",
      choices: [
        ["uri", "Data URL"],
        ["img", "HTML <img> tag"],
        ["css", "CSS background"],
        ["raw", "Base64 only"],
      ],
    },
  ],
  async run({ files: [f], opts: o }) {
    const b = await readBytes(f.file),
      type = f.file.type || IMG_TYPES[keepFmt(f.name)],
      uri = `data:${type};base64,${b64.enc(b)}`;
    return {
      text: { uri, img: `<img src="${uri}" alt="">`, css: `background-image: url("${uri}");`, raw: b64.enc(b) }[o.as],
      note: `${fmtSize(uri.length)} of text${b.length > 100000 ? ". Data URLs this big slow pages down" : ""}`,
      warn: b.length > 100000,
    };
  },
});
tool({
  id: "palette",
  name: "Colour Palette from Image",
  cat: "img",
  icon: "drop",
  accept: ["image"],
  keys: "color picker dominant colours extract hex swatches",
  desc: "Find the main colours in a picture, with their HEX codes.",
  verb: "Find colours",
  options: [{ id: "n", label: "How many colours", type: "number", default: 8, min: 2, max: 24 }],
  async run({ files: [f], opts: o }) {
    const cv = await toCanvas(f.file),
      k = Math.min(1, 160 / Math.max(cv.width, cv.height)),
      [s, c] = newCanvas(cv.width * k, cv.height * k);
    c.drawImage(cv, 0, 0, s.width, s.height);
    const a = c.getImageData(0, 0, s.width, s.height).data,
      bins = new Map();
    for (let i = 0; i < a.length; i += 4) {
      if (a[i + 3] < 128) continue;
      const key = ((a[i] >> 3) << 10) | ((a[i + 1] >> 3) << 5) | (a[i + 2] >> 3),
        v = bins.get(key) || [0, 0, 0, 0];
      v[0] += a[i];
      v[1] += a[i + 1];
      v[2] += a[i + 2];
      v[3]++;
      bins.set(key, v);
    }
    const picks = [];
    for (const [r, g, b, n] of [...bins.values()].map(([r, g, b, n]) => [r / n, g / n, b / n, n]).sort((x, y) => y[3] - x[3])) {
      if (picks.every((p) => Math.hypot(p[0] - r, p[1] - g, p[2] - b) > 36)) picks.push([r, g, b, n]);
      if (picks.length >= Math.min(24, Math.max(2, o.n | 0))) break;
    }
    const total = picks.reduce((x, p) => x + p[3], 0),
      hx = (p) =>
        "#" +
        p
          .slice(0, 3)
          .map((v) => Math.round(v).toString(16).padStart(2, "0"))
          .join("");
    return {
      text: picks.map(hx).join("\n"),
      note: plural(picks.length, "colour"),
      el: h(
        "div",
        {},
        kv(
          picks.map((p) => [
            h("span", { class: "swatch", style: { background: hx(p), width: "48px", height: "24px", display: "inline-block" } }),
            `${hx(p)} · ${Math.round((p[3] / total) * 100)}%`,
            true,
          ]),
        ),
      ),
    };
  },
});
tool({
  id: "favicon",
  name: "Favicon Generator",
  cat: "img",
  icon: "image",
  accept: ["image"],
  keys: "ico icon website apple touch android",
  desc: "Make favicon.ico and the PNG icons websites and phones need from one picture.",
  verb: "Make icons",
  async run({ files: [f] }) {
    const cv = await toCanvas(f.file),
      side = Math.min(cv.width, cv.height),
      sq = (n) => {
        const [o, c] = newCanvas(n, n);
        c.imageSmoothingQuality = "high";
        c.drawImage(cv, (cv.width - side) / 2, (cv.height - side) / 2, side, side, 0, 0, n, n);
        return o;
      };
    const pngs = {};
    for (const n of [16, 32, 48, 180, 192, 512]) pngs[n] = await encodeCanvas(sq(n), "png");
    const ico = [16, 32, 48],
      head = new Uint8Array(6 + 16 * ico.length),
      dv = new DataView(head.buffer);
    dv.setUint16(2, 1, true);
    dv.setUint16(4, ico.length, true);
    let off = head.length;
    ico.forEach((n, i) => {
      const e = 6 + 16 * i;
      head[e] = n;
      head[e + 1] = n;
      dv.setUint16(e + 4, 1, true);
      dv.setUint16(e + 6, 32, true);
      dv.setUint32(e + 8, pngs[n].length, true);
      dv.setUint32(e + 12, off, true);
      off += pngs[n].length;
    });
    const icoBytes = new Uint8Array(off);
    icoBytes.set(head);
    let p = head.length;
    for (const n of ico) {
      icoBytes.set(pngs[n], p);
      p += pngs[n].length;
    }
    const still = await stillNote([f]);
    const files = [
      { name: "favicon.ico", data: icoBytes },
      { name: "favicon-32x32.png", data: pngs[32] },
      { name: "apple-touch-icon.png", data: pngs[180] },
      { name: "icon-192.png", data: pngs[192] },
      { name: "icon-512.png", data: pngs[512] },
    ];
    return {
      files,
      el: preview(files),
      note: "Icons ready. Download all as one ZIP below" + (still && ". " + still),
      warn: !!still || undefined,
      text: '<link rel="icon" href="/favicon.ico" sizes="any">\n<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    };
  },
});
imgTool({
  id: "frame-image",
  name: "Border and Round Corners",
  icon: "rect",
  keys: "frame padding rounded circle square canvas background",
  desc: "Add a border or padding, round the corners, cut a circle, or pad pictures to a square.",
  suffix: "-framed",
  options: [
    { id: "pad", label: "Padding (px)", type: "number", default: 0 },
    { id: "border", label: "Border (px)", type: "number", default: 12 },
    { id: "bc", label: "Border and padding colour", type: "text", default: "#ffffff" },
    {
      id: "shape",
      label: "Corners",
      type: "select",
      default: "square",
      choices: [
        ["square", "Square"],
        ["round", "Rounded"],
        ["circle", "Circle"],
      ],
    },
    {
      id: "rad",
      label: "Corner radius (% of short side)",
      type: "range",
      min: 1,
      max: 50,
      default: 8,
      fmt: (v) => v + "%",
      show: (o) => o.shape === "round",
    },
    { id: "sq", label: "Pad to a square", type: "check", default: false },
    { ...optFmt(false), default: "png" },
  ],
  each: (cv, o) => {
    const col = parseColor(o.bc || "#fff") ? o.bc : "#ffffff",
      pad = Math.max(0, o.pad | 0),
      bw = Math.max(0, o.border | 0),
      /* a circle needs a square: the middle of the picture, or all of it when it is padded to a square */
      side = o.sq ? Math.max(cv.width, cv.height) : o.shape === "circle" ? Math.min(cv.width, cv.height) : 0;
    const iw = (side || cv.width) + 2 * pad,
      ih = (side || cv.height) + 2 * pad,
      [out, c] = newCanvas(iw + 2 * bw, ih + 2 * bw);
    const shape = (x, y, w, hh, r) => {
      c.beginPath();
      o.shape === "circle"
        ? c.ellipse(x + w / 2, y + hh / 2, w / 2, hh / 2, 0, 0, 7)
        : c.roundRect(x, y, w, hh, o.shape === "round" ? r : 0);
    };
    const rad = (Math.min(out.width, out.height) * o.rad) / 100;
    shape(0, 0, out.width, out.height, rad);
    c.fillStyle = col;
    c.fill();
    c.save();
    shape(bw, bw, iw, ih, Math.max(0, rad - bw));
    c.clip();
    if (pad || o.sq) {
      c.fillStyle = col;
      c.fillRect(0, 0, out.width, out.height);
    }
    c.drawImage(cv, bw + (iw - cv.width) / 2, bw + (ih - cv.height) / 2);
    c.restore();
    return { cv: out };
  },
});
tool({
  id: "combine-images",
  name: "Combine Images",
  cat: "img",
  icon: "grid",
  accept: ["image"],
  multi: true,
  min: 2,
  keys: "merge join side by side collage grid stitch",
  desc: "Put pictures side by side, one above another, or in a grid, as one picture.",
  verb: "Combine",
  options: [
    {
      id: "lay",
      label: "Layout",
      type: "select",
      default: "h",
      choices: [
        ["h", "Side by side"],
        ["v", "One above another"],
        ["g", "Grid"],
      ],
    },
    { id: "cols", label: "Columns", type: "number", default: 2, show: (o) => o.lay === "g" },
    { id: "gap", label: "Gap (px)", type: "number", default: 10 },
    { id: "bg", label: "Background", type: "text", default: "#ffffff" },
    optFmt(false),
    optQ,
  ],
  async run({ files, opts: o, progress }) {
    const cvs = [];
    for (const f of files) {
      progress(`Reading ${f.name}${nth(files, f)}…`);
      cvs.push(await toCanvas(f.file));
    }
    const gap = Math.max(0, o.gap | 0),
      cols = o.lay === "h" ? cvs.length : o.lay === "v" ? 1 : Math.max(1, o.cols | 0),
      rows = Math.ceil(cvs.length / cols);
    const cellW = o.lay === "v" ? Math.max(...cvs.map((c) => c.width)) : null,
      cellH = o.lay === "h" ? Math.max(...cvs.map((c) => c.height)) : null,
      size = (c) => (o.lay === "h" ? [(c.width * cellH) / c.height, cellH] : o.lay === "v" ? [cellW, (c.height * cellW) / c.width] : null);
    let place = [],
      W,
      H;
    if (o.lay === "g") {
      const cw = Math.max(...cvs.map((c) => c.width)),
        ch = Math.max(...cvs.map((c) => c.height));
      W = cols * cw + (cols - 1) * gap;
      H = rows * ch + (rows - 1) * gap;
      place = cvs.map((c, i) => {
        const k = Math.min(cw / c.width, ch / c.height);
        return [
          c,
          (i % cols) * (cw + gap) + (cw - c.width * k) / 2,
          Math.floor(i / cols) * (ch + gap) + (ch - c.height * k) / 2,
          c.width * k,
          c.height * k,
        ];
      });
    } else {
      let at = 0;
      place = cvs.map((c) => {
        const [w, hh] = size(c),
          p = o.lay === "h" ? [c, at, 0, w, hh] : [c, 0, at, w, hh];
        at += (o.lay === "h" ? w : hh) + gap;
        return p;
      });
      W = o.lay === "h" ? at - gap : cellW;
      H = o.lay === "v" ? at - gap : cellH;
    }
    const k = Math.min(1, Math.sqrt(120e6 / (W * H))),
      [out, c] = newCanvas(W * k, H * k, parseColor(o.bg || "") ? o.bg : "#ffffff");
    c.imageSmoothingQuality = "high";
    for (const [cv, x, y, w, hh] of place) c.drawImage(cv, x * k, y * k, w * k, hh * k);
    const f = { name: `combined.${o.fmt}`, data: await encodeCanvas(out, o.fmt, o.q / 100) };
    const still = await stillNote(files);
    return {
      files: [f],
      el: preview([f]),
      note: `${cvs.length} pictures combined, ${out.width} × ${out.height} px${still && ". " + still}`,
      warn: !!still || undefined,
    };
  },
});
imgTool({
  id: "split-image",
  name: "Split Image",
  icon: "split",
  multi: false,
  keys: "grid tiles slice instagram carousel pieces",
  desc: "Cut a picture into a grid of equal tiles, for example for an Instagram carousel or a 3 × 3 grid.",
  options: [
    { id: "cols", label: "Columns", type: "number", default: 3, hint: "1 to 20" },
    { id: "rows", label: "Rows", type: "number", default: 1, hint: "1 to 20" },
    optFmt(),
    optQ,
  ],
  each: (cv, o) => {
    const C = Math.min(20, Math.max(1, o.cols | 0)),
      R = Math.min(20, Math.max(1, o.rows | 0)),
      w = cv.width / C,
      hh = cv.height / R,
      out = [];
    for (let r = 0; r < R; r++)
      for (let c = 0; c < C; c++) {
        const [t, x] = newCanvas(w, hh);
        x.drawImage(cv, c * w, r * hh, w, hh, 0, 0, t.width, t.height);
        out.push({ cv: t, suffix: `-r${r + 1}c${c + 1}` });
      }
    return out;
  },
  limit: (o) =>
    Math.max(o.cols, o.rows) > 20 ? "A picture is cut into 20 columns and 20 rows at most, so you got fewer than you asked for" : "",
  done: (out) => `${plural(out.length, "tile")} ready. Download all as one ZIP below`,
});

function qrMatrix(text, ecl) {
  qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
  const q = qrcode(0, ecl);
  q.addData(text, "Byte");
  q.make();
  const n = q.getModuleCount();
  return { n, dark: (r, c) => q.isDark(r, c) };
}
textTool({
  id: "qr-code",
  name: "QR Code Generator",
  cat: "img",
  icon: "grid",
  keys: "qr barcode link wifi url scan",
  inLabel: "Text or link",
  placeholder: "https://screenside.ca",
  desc: "Make a QR code for a link, Wi-Fi details or any text, and save it as PNG or SVG.",
  options: [
    {
      id: "ecl",
      label: "Error correction",
      type: "select",
      default: "M",
      choices: [
        ["L", "Low (7%)"],
        ["M", "Medium (15%)"],
        ["Q", "Quartile (25%)"],
        ["H", "High (30%)"],
      ],
    },
    { id: "px", label: "Size (px)", type: "number", default: 512 },
    { id: "fg", label: "Colour", type: "text", default: "#000000" },
    { id: "bg", label: "Background", type: "text", default: "#ffffff" },
  ],
  fn: ({ in: s }, o) => {
    const t = s || "https://screenside.ca";
    let m;
    try {
      m = qrMatrix(t, o.ecl);
    } catch {
      throw new Error("That is too much text for one QR code.");
    }
    const quiet = 4,
      N = m.n + 2 * quiet,
      px = Math.min(4096, Math.max(64, o.px | 0)),
      sc = px / N,
      fg = parseColor(o.fg || "") ? o.fg : "#000000",
      bg = parseColor(o.bg || "") ? o.bg : "#ffffff";
    const [cv, c] = newCanvas(px, px, bg);
    c.fillStyle = fg;
    let path = "";
    for (let r = 0; r < m.n; r++)
      for (let k = 0; k < m.n; k++)
        if (m.dark(r, k)) {
          c.fillRect(Math.floor((k + quiet) * sc), Math.floor((r + quiet) * sc), Math.ceil(sc), Math.ceil(sc));
          path += `M${k + quiet} ${r + quiet}h1v1h-1z`;
        }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${xmlEsc(bg)}"/><path fill="${xmlEsc(fg)}" d="${path}"/></svg>`;
    const save = async (name, data) => tryDownload(name, data);
    return {
      note:
        contrast(parseColor(fg), parseColor(bg)) < 3
          ? "The colours are too close in brightness: some phones may not read this code."
          : `${m.n} × ${m.n} modules`,
      el: [
        h("div", { class: "imgprev" }, cv),
        h(
          "div",
          { class: "runrow" },
          h("button", {
            class: "btn primary",
            html: ic("down") + "Download PNG",
            onclick: async () => save("qr-code.png", new Blob([await encodeCanvas(cv, "png")], { type: "image/png" })),
          }),
          h("button", {
            class: "btn",
            html: ic("down") + "Download SVG",
            onclick: () => save("qr-code.svg", new Blob([svg], { type: "image/svg+xml" })),
          }),
        ),
      ],
    };
  },
});
