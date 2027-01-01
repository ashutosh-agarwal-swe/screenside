/*PROLOGUE*/
import * as pdfjsLib from "./vendor/pdf.min.js";
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.js", import.meta.url).href;
const PDFJS_EXTRA = { wasmUrl: new URL("./vendor/wasm/", import.meta.url).href };
const embeddedLib = () => null,
  lazyBytes = () => null,
  lazyLib = () => null;
const PUBLIC_BUILD = false;
/*END*/
/* Owner settings: the optional support link and the feature-request address (written in two parts to slow down address harvesters). */
const SITE = /*SITE*/ { kofi: "", mail: ["", ""], source: "" }; /*ENDSITE*/
const PL = window.PDFLib;
const {
  PDFDocument,
  degrees,
  rgb,
  StandardFonts,
  PDFName,
  PDFString,
  PDFHexString,
  PDFDict,
  PDFArray,
  PDFRawStream,
  PDFNumber,
  PDFRef,
  PDFNull,
  BlendMode,
  LineCapStyle,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
} = PL;

/* ---------- small helpers ---------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "html") e.innerHTML = v;
    else if (k === "style" && typeof v === "object") {
      for (const [sk, sv] of Object.entries(v)) sk.startsWith("--") ? e.style.setProperty(sk, sv) : (e.style[sk] = sv);
    } else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== "list" && k !== "form") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const ICON = {
  rotR: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  rotL: "M4 11a8 8 0 1 1 2.3 5.7M4 4v7h7",
  copy: "M9 9h11v11H9zM5 15V6a2 2 0 0 1 2-2h9",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6",
  zoom: "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-4.6-4.6",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  check: "m5 12.5 4.5 4.5L19 7.5",
  down: "M12 4v11M7 11l5 5 5-5M5 20h14",
  file: "M7 3h7l5 5v13H7zM14 3v5h5",
  rev: "M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3",
  x: "M6 6l12 12M18 6 6 18",
  prev: "m15 5-7 7 7 7",
  next: "m9 5 7 7-7 7",
  up: "m5 15 7-7 7 7",
  dn: "m5 9 7 7 7-7",
  merge: "M6 4v5l6 5v6M18 4v5l-6 5",
  split: "M12 4v6l-6 5v5M12 10l6 5v5",
  compress: "M4 9h16M4 15h16M12 2v7M9.5 6.5 12 9l2.5-2.5M12 22v-7M9.5 17.5 12 15l2.5 2.5",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z",
  unlock: "M7 11V8a5 5 0 0 1 9.6-2M6 11h12v9H6z",
  pen: "M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3",
  text: "M5 6V4h14v2M12 4v16M9 20h6",
  print: "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z",
  comment: "M4 5h16v11h-9l-5 4v-4H4zM8 9h8M8 12h5",
  crop: "M7 3v14h14M3 7h14v14",
  drop: "M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z",
  hash: "M9 4 7 20M17 4l-2 16M4 9h16M3.500 15h16",
  eye: "M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4",
  table: "M4 5h16v14H4zM4 10h16M4 15h16M10 5v14",
  slides: "M3 5h18v12H3zM12 17v4M8 21h8",
  form: "M5 4h14v16H5zM8 9h8M8 13h8M8 17h4",
  layers: "M12 4 3 9l9 5 9-5zM3 14l9 5 9-5",
  bar: "M3 9h18v6H3z",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  swap: "M4 8h14l-3-3M20 16H6l3 3",
  cmp: "M3 4h7v16H3zM14 4h7v16h-7zM5.5 9h2M5.5 13h2M16.5 9h2M16.5 13h2",
  sign: "M3 17c3-6 5-9 7-9s0 8 2 8 3-5 5-5 2 4 4 4M3 21h18",
  scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 12h8",
  cursor: "M6 4l11 8-5 1.200L10 19z",
  rect: "M4 6h16v12H4z",
  circle: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z",
  mark: "M5 15l9-9 4 4-9 9H5zM4 21h16",
  white: "M5 8h14v8H5zM3 20h18",
  back: "M11 6l-6 6 6 6M5 12h14",
};
const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n] || ICON.file}"/></svg>`;
/* a number with a fixed count of decimals */
const dec = (n, places) => n.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: false });
const fmtSize = (n) => (n > 1048576 ? dec(n / 1048576, n > 10485760 ? 0 : 1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
/* " (2 of 5)" after the name of something being worked on, so the person waiting knows how much is left */
const nth = (list, x) => (list.length > 1 ? ` (${list.indexOf(x) + 1} of ${list.length})` : "");
const baseName = (n) => n.replace(/\.[^.]+$/, "");
const extOf = (n) => (n.match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
const sleep0 = () => new Promise((r) => setTimeout(r));
function toast(msg, ms = 4500, act) {
  const t = h(
    "div",
    { class: "toast" },
    msg,
    act && h("button", { class: "btn small", onclick: () => (t.remove(), act.run()) }, act.label),
  );
  $("toasts").append(t);
  setTimeout(() => t.remove(), ms);
}
/* says something to screen readers without showing it */
function announce(msg) {
  $("live").textContent = "";
  setTimeout(() => ($("live").textContent = msg), 50);
}
/* Dialogs: while one is open the page behind it cannot be reached by keyboard or screen reader, and closing it puts the focus back. */
const VEILS = ["exportVeil", "pvVeil", "sigVeil", "printVeil", "reportVeil"];
const dialogOpen = () => VEILS.some((id) => $(id).classList.contains("open"));
let veilFrom = null;
function openVeil(id, focus) {
  if (!dialogOpen()) veilFrom = document.activeElement;
  $(id).classList.add("open");
  for (const el of document.body.children) if (el.id !== id && !["toasts", "live"].includes(el.id)) el.inert = true;
  (focus || $(id).querySelector("button, input, textarea, select, a"))?.focus();
}
function closeVeil(id) {
  if (!$(id).classList.contains("open")) return;
  $(id).classList.remove("open");
  for (const el of document.body.children) el.inert = false;
  if (veilFrom?.isConnected) veilFrom.focus({ preventScroll: true });
  veilFrom = null;
}
const App = { route: "home", pending: null };

/* ---------- files ---------- */
const IMG_EXT = /^(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|psd)$/,
  BUNDLED_IMG_EXT = /^(tiff?|heic|heif|psd)$/;
function kindOf(f) {
  const e = extOf(f.name),
    t = (f.type || "").toLowerCase();
  if (t === "application/pdf" || e === "pdf") return "pdf";
  if (t === "image/svg+xml" || e === "svg") return "svg";
  if (IMG_EXT.test(e) || t.startsWith("image/")) return "image";
  return e || "other";
}
const readBytes = async (f) => new Uint8Array(await f.arrayBuffer());
function pdfError(e) {
  if (e?.code) return e;
  const enc = /encrypt/i.test(String(e?.message));
  const err = new Error(
    enc
      ? "This PDF is password-protected. Run it through Unlock PDF first."
      : "This PDF could not be read. It may be damaged: try Repair PDF.",
  );
  err.code = enc ? "encrypted" : "broken";
  return err;
}
/* The PDF library finds the end of a stream whose length is stored indirectly by scanning for "endstream", and when the data's own last byte
   is a carriage return it mistakes that byte for the line break and drops it. Once every object is loaded the true length is known, so put it back. */
function repairStreams(doc) {
  const ctx = doc.context,
    L = PDFName.of("Length");
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const lv = obj.dict.get(L);
    if (!(lv instanceof PDFRef)) continue;
    const n = ctx.lookup(lv);
    if (n instanceof PDFNumber && n.asNumber() - obj.contents.length === 1) {
      const u = new Uint8Array(obj.contents.length + 1);
      u.set(obj.contents);
      u[u.length - 1] = 13;
      ctx.assign(ref, PDFRawStream.of(obj.dict, u));
    }
  }
  return doc;
}
async function loadDoc(bytes) {
  try {
    const doc = repairStreams(await PDFDocument.load(bytes));
    doc.getPageCount(); /* a file can load and still have no usable page tree: find out here, not halfway through a tool */
    return doc;
  } catch (e) {
    throw pdfError(e);
  }
}
/* Safari, and every browser on an iPhone or iPad. The PDF engine has photos decoded by the browser (ImageDecoder) and draws the frame it gets
   back; WebKit can draw nothing for such a frame and report no error, which leaves a photo out of the page. So there the engine decodes
   pictures itself and hands them over as plain pixels. */
const PLAIN_PIXELS =
  navigator.vendor === "Apple Computer, Inc." ? { isImageDecoderSupported: false, isOffscreenCanvasSupported: false } : {};
async function openJs(bytes, password) {
  try {
    return await pdfjsLib.getDocument({ data: bytes.slice(), password, isEvalSupported: false, ...PLAIN_PIXELS, ...PDFJS_EXTRA }).promise;
  } catch (e) {
    if (e?.name === "PasswordException") {
      const err = new Error(password ? "That password is not correct." : "This PDF needs a password.");
      err.code = "password";
      throw err;
    }
    throw new Error("This PDF could not be opened. It may be damaged.");
  }
}
async function withJs(bytes, password, fn) {
  if (typeof password === "function") {
    fn = password;
    password = undefined;
  }
  const js = await openJs(bytes, password);
  try {
    return await fn(js);
  } finally {
    js.destroy?.();
  }
}
async function renderPage(js, n, { scale, maxSide, rotation, intent = "display" } = {}) {
  const pg = await js.getPage(n);
  const rot = rotation == null ? pg.rotate : (pg.rotate + rotation) % 360;
  const v1 = pg.getViewport({ scale: 1, rotation: rot });
  let s = scale ?? maxSide / Math.max(v1.width, v1.height);
  const px = v1.width * v1.height * s * s;
  if (px > 24e6) s *= Math.sqrt(24e6 / px);
  const vp = pg.getViewport({ scale: s, rotation: rot });
  const cv = document.createElement("canvas");
  cv.width = Math.ceil(vp.width);
  cv.height = Math.ceil(vp.height);
  await pg.render({ canvas: cv, canvasContext: cv.getContext("2d"), viewport: vp, intent }).promise;
  return { cv, w: v1.width, h: v1.height, scale: s };
}
const canvasBlob = (cv, type = "image/png", q) => new Promise((r) => cv.toBlob(r, type, q));
const canvasBytes = async (cv, type, q) => new Uint8Array(await (await canvasBlob(cv, type, q)).arrayBuffer());

function parseRanges(s, n) {
  /* the French words work on both sites */
  const french = {
    toutes: "all",
    tout: "all",
    impaires: "odd",
    impaire: "odd",
    impairs: "odd",
    impair: "odd",
    paires: "even",
    paire: "even",
    pairs: "even",
    pair: "even",
    derniere: "last",
  };
  s = (s || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[a-z]+/g, (w) => french[w] || w);
  if (!s || s === "all") return [...Array(n).keys()];
  const out = [],
    parts = s
      .split(/[,;]+/)
      .map((p) => p.trim())
      .filter(Boolean);
  if (!parts.length) throw new Error(`"${s}" names no pages. Write pages like 1-3, 5, 8-, or leave it empty for all pages.`);
  for (const part of parts) {
    if (part === "odd" || part === "even") {
      if (part === "even" && n < 2) throw new Error(`"even" matches no page: this file has only ${n} page.`);
      for (let i = part === "odd" ? 0 : 1; i < n; i += 2) out.push(i);
      continue;
    }
    const m = part.match(/^(\d+|last)?\s*(-)?\s*(\d+|last)?$/);
    if (!m || (m[1] == null && m[3] == null)) throw new Error(`"${part}" is not a page or a range. Write pages like 1-3, 5, 8-.`);
    if (!m[2] && m[3] != null) throw new Error(`"${part}" is unclear. Put a comma between pages (1, 3) or a hyphen in a range (1-3).`);
    const val = (v) => (v === "last" ? n : +v);
    const a = m[1] != null ? val(m[1]) : 1,
      b = m[2] ? (m[3] != null ? val(m[3]) : n) : a;
    for (const v of [a, b]) if (v < 1 || v > n) throw new Error(`Page ${v} does not exist. This file has ${n} page${n === 1 ? "" : "s"}.`);
    const step = a <= b ? 1 : -1;
    for (let i = a; i !== b + step; i += step) {
      out.push(i - 1);
      if (out.length > Math.max(n * 4, 2000)) throw new Error("Too many pages requested in one run. Shorten the page list.");
    }
  }
  return out;
}

/* ---------- saving ---------- */
const toBlob = (data, type) => (data instanceof Blob ? data : new Blob([data], { type: type || "application/octet-stream" }));
async function saveFile(name, data) {
  const blob = toBlob(data);
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function saveErrorText(e) {
  return "The file could not be saved: " + (e?.message || "unknown error");
}
async function makeZip(files) {
  const z = new JSZip(),
    seen = new Set();
  for (const f of files) {
    let n = f.name,
      k = 1;
    while (seen.has(n)) n = baseName(f.name) + `-${++k}.` + extOf(f.name);
    seen.add(n);
    z.file(n, f.data);
  }
  return await z.generateAsync({ type: "blob" });
}
const loadedScripts = new Map();
function loadScript(src) {
  if (!loadedScripts.has(src))
    loadedScripts.set(
      src,
      (async () => {
        const url = (await lazyLib(src)) || embeddedLib(src) || src;
        await new Promise((res, rej) => {
          const s = h("script", { src: url });
          s.onload = res;
          /* forget the failure, so the next try loads it again instead of failing for the rest of the visit */
          s.onerror = () => {
            loadedScripts.delete(src);
            s.remove();
            rej(new Error("A required component could not be loaded."));
          };
          document.head.append(s);
        });
      })(),
    );
  return loadedScripts.get(src);
}

/* ---------- drawing in "view space": origin bottom-left of the page as displayed, whatever its rotation ---------- */
function viewInfo(page) {
  const b = page.getCropBox(),
    R = ((page.getRotation().angle % 360) + 360) % 360,
    odd = R % 180 !== 0;
  return { x0: b.x, y0: b.y, w: b.width, h: b.height, R, W: odd ? b.height : b.width, H: odd ? b.width : b.height };
}
function viewMatrix(v) {
  if (v.R === 90) return [0, 1, -1, 0, v.x0 + v.w, v.y0];
  if (v.R === 180) return [-1, 0, 0, -1, v.x0 + v.w, v.y0 + v.h];
  if (v.R === 270) return [0, -1, 1, 0, v.x0, v.y0 + v.h];
  return [1, 0, 0, 1, v.x0, v.y0];
}
const viewToPdf = (v, x, y) => {
  const [a, b, c, d, e, f] = viewMatrix(v);
  return [a * x + c * y + e, b * x + d * y + f];
};
async function inView(page, fn) {
  const v = viewInfo(page);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...viewMatrix(v)));
  try {
    await fn(v);
  } finally {
    page.pushOperators(popGraphicsState());
  }
}
const hexRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/* text: real text when the standard font can encode it, otherwise drawn by the browser and embedded as an image */
const cleanText = (s) =>
  String(s ?? "")
    .replace(/\t/g, "    ")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028\u2029\ufeff]/g, "");
function canEncode(font, text) {
  const cs = font.__cs || (font.__cs = new Set(font.getCharacterSet()));
  for (const ch of text) if (!cs.has(ch.codePointAt(0))) return false;
  return true;
}
const measureCtx = document.createElement("canvas").getContext("2d");
const cssFont = (size, st = {}) =>
  `${st.i ? "italic " : ""}${st.b ? "bold " : ""}${size}px ${st.m ? "Courier New, monospace" : "Helvetica, Arial, sans-serif"}`;
function textWidth(font, text, size, st) {
  if (canEncode(font, text)) return font.widthOfTextAtSize(text, size);
  measureCtx.font = cssFont(size, st);
  return measureCtx.measureText(text).width;
}
const RTL_RE = new RegExp(
  "[" +
    String.fromCharCode(0x590) +
    "-" +
    String.fromCharCode(0x8ff) +
    String.fromCharCode(0xfb1d) +
    "-" +
    String.fromCharCode(0xfefc) +
    "]",
);
async function textImage(doc, text, size, color = "#000000", st = {}, rtl = false) {
  const k = 3,
    cv = document.createElement("canvas");
  let c = cv.getContext("2d");
  c.font = cssFont(size * k, st);
  if (rtl) c.direction = "rtl";
  const w = Math.ceil(c.measureText(text).width) + 4;
  cv.width = Math.max(2, w);
  cv.height = Math.ceil(size * k * 1.5);
  c = cv.getContext("2d");
  c.font = cssFont(size * k, st);
  c.fillStyle = color;
  c.textBaseline = "alphabetic";
  if (rtl) {
    c.direction = "rtl";
    c.textAlign = "right";
    c.fillText(text, cv.width - 2, size * k * 1.1);
  } else c.fillText(text, 0, size * k * 1.1);
  return { img: await doc.embedPng(await canvasBytes(cv)), w: cv.width / k, h: size * 1.5, base: size * 1.1 };
}
const RTL_ALL = new RegExp(RTL_RE.source, "g");
/* Words in the order they stand on the line, as runs of one direction. base is true for a right-to-left paragraph; a word with no letters
   or digits goes with the one before it. */
function wordRuns(words, base, text = (w) => w) {
  const runs = [];
  for (const w of words) {
    const last = runs[runs.length - 1],
      t = text(w),
      rtl = RTL_RE.test(t) || (!/[\p{L}\p{N}]/u.test(t) && (last ? last.rtl : !!base));
    if (last?.rtl === rtl) last.words.push(w);
    else runs.push({ rtl, words: [w] });
  }
  return base ? runs.reverse() : runs;
}
/* right-to-left letters from left to right, as they are seen; numbers among them already run that way, and in a left-to-right passage
   so do the marks around them */
const flipRtl = (t, base) => {
  const [, before, body, after] = base ? [0, "", t, ""] : /^([^\p{L}\p{N}]*)([^]*?)([^\p{L}\p{N}\p{M}]*)$/u.exec(t);
  return before + flipAll(body) + after;
};
const flipAll = (t) =>
  [...t]
    .reverse()
    .join("")
    .replace(/\p{Nd}+(?:[.,:/-]\p{Nd}+)*/gu, (d) => [...d].reverse().join(""));
/* Text drawn as a picture can be neither searched nor copied, so the same words are laid under it in a font of empty shapes that only
   says which characters they are. A PDF holds right-to-left text in the order it is seen. */
const blankFonts = new WeakMap();
function blankText(page, doc, text, { x, y, size, width, rtl }) {
  const ctx = doc.context,
    N = PDFName.of,
    fonts = blankFonts.get(doc) || blankFonts.set(doc, { at: new Map(), list: [], on: new WeakMap() }).get(doc),
    seen = wordRuns(text.split(" "), rtl)
      .map((r) => (r.rtl ? flipRtl(r.words.join(" "), rtl) : r.words.join(" ")))
      .join(" "),
    hex = (n, len) => n.toString(16).padStart(len, "0");
  let last = null;
  const parts = [],
    fresh = new Set();
  for (const ch of seen) {
    let to = fonts.at.get(ch);
    if (!to) {
      let f = fonts.list[fonts.list.length - 1];
      if (!f || f.chars.length === 255) fonts.list.push((f = { ref: ctx.nextRef(), map: ctx.nextRef(), chars: [] }));
      f.chars.push(ch);
      fresh.add(f);
      fonts.at.set(ch, (to = { f, code: f.chars.length }));
    }
    if (last?.f !== to.f) parts.push((last = { f: to.f, hex: "" }));
    last.hex += hex(to.code, 2);
  }
  for (const f of fresh) {
    const rows = f.chars.map((ch, i) => `<${hex(i + 1, 2)}> <${[...Array(ch.length)].map((_, k) => hex(ch.charCodeAt(k), 4)).join("")}>`);
    let map = "";
    for (let i = 0; i < rows.length; i += 100)
      map += `${rows.slice(i, i + 100).length} beginbfchar\n${rows.slice(i, i + 100).join("\n")}\nendbfchar\n`;
    ctx.assign(
      f.map,
      ctx.stream(
        `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Blank def /CMapType 2 def\n1 begincodespacerange <00> <FF> endcodespacerange\n${map}endcmap CMapName currentdict /CMap defineresource pop end end`,
      ),
    );
    fonts.glyph ||= ctx.register(ctx.stream("500 0 d0"));
    ctx.assign(
      f.ref,
      ctx.obj({
        Type: "Font",
        Subtype: "Type3",
        FontBBox: [0, -250, 500, 850],
        FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
        Resources: {},
        CharProcs: { g: fonts.glyph },
        Encoding: { Type: "Encoding", Differences: [1, ...f.chars.map(() => N("g"))] },
        FirstChar: 1,
        LastChar: f.chars.length,
        Widths: f.chars.map(() => 500),
        ToUnicode: f.map,
      }),
    );
  }
  const used = fonts.on.get(page) || fonts.on.set(page, new Map()).get(page);
  page.pushOperators(
    pushGraphicsState(),
    PL.beginText(),
    PL.setCharacterSqueeze((width / ([...seen].length * size * 0.5)) * 100),
    PL.setTextMatrix(1, 0, 0, 1, x, y),
    ...parts.flatMap((p) => {
      if (!used.has(p.f)) used.set(p.f, page.node.newFontDictionary("Blank", p.f.ref));
      return [PL.setFontAndSize(used.get(p.f), size), PL.showText(PDFHexString.of(p.hex))];
    }),
    PL.endText(),
    popGraphicsState(),
  );
}
/* draws one line with its baseline at (x, y) in the current space */
async function drawTextSmart(page, doc, font, text, { x, y, size, color = "#000000", opacity = 1, st }) {
  text = cleanText(text);
  if (!text.trim()) return;
  if (canEncode(font, text)) return page.drawText(text, { x, y, size, font, color: hexRgb(color), opacity });
  const im = await textImage(doc, text, size, color, st);
  page.drawImage(im.img, { x, y: y - (im.h - im.base), width: im.w, height: im.h, opacity });
  blankText(page, doc, text.trim(), { x, y, size, width: im.w });
}

/* ---------- shared PDF builders ---------- */
/* TIFF, HEIC and PSD are read by bundled decoders, since most browsers cannot open them; every picture in the file becomes a canvas */
const MAX_PIXELS = 1e8;
let heifLib = null;
/* the pages of a HEIC, TIFF or PSD, one canvas at a time, so a long TIFF never holds every page in memory */
async function* bundledPages(file) {
  const ext = extOf(file.name),
    buf = new Uint8Array(await file.arrayBuffer());
  const canvasOf = (w, h, rgba) => {
    if (!(w > 0 && h > 0)) throw new Error(`${file.name} has a picture with no size.`);
    if (w * h > MAX_PIXELS) throw new Error(`${file.name} is ${w} × ${h} pixels, which is too large to convert here.`);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    cv.getContext("2d").putImageData(
      new ImageData(rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength), w, h),
      0,
      0,
    );
    return cv;
  };
  const unsupported = (what) =>
    new Error(`${file.name} ${what}, which this page cannot read. Save it again as an ordinary ${ext.toUpperCase()} or as PNG.`);
  try {
    if (ext === "heic" || ext === "heif") {
      await loadScript("./vendor/img/libheif.js");
      heifLib ||= libheif({ wasmBinary: await lazyBytes("img/libheif.wasm") });
      const dec = new heifLib.HeifDecoder();
      let imgs = [],
        data,
        w,
        h;
      try {
        imgs = dec.decode(buf) || [];
        const im = imgs.find((x) => x.is_primary()) || imgs[0];
        if (!im) throw new Error("no picture");
        w = im.get_width();
        h = im.get_height();
        if (w * h > MAX_PIXELS) throw new Error(`${file.name} is ${w} × ${h} pixels, which is too large to convert here.`);
        data = await new Promise((res, rej) =>
          im.display({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }, (d) =>
            d ? res(d.data) : rej(new Error("no picture")),
          ),
        );
      } finally {
        for (const im of imgs) im.free?.();
        if (dec.decoder) {
          heifLib.heif_context_free(dec.decoder);
          dec.decoder = null;
        }
      }
      yield canvasOf(w, h, data);
      return;
    }
    await loadScript("./vendor/img/imgdec.min.js");
    const { UTIF, readPsd } = self.imgDecoders;
    if (ext === "psd") {
      const psd = readPsd(buf, { skipLayerImageData: true, skipThumbnail: true, useImageData: true });
      if (!psd.imageData)
        throw new Error(
          `${file.name} has no flattened picture inside. Save it again in Photoshop with "Maximize compatibility" turned on.`,
        );
      const d = psd.imageData.data,
        rgba =
          d instanceof Uint8ClampedArray || d instanceof Uint8Array
            ? d
            : Uint8ClampedArray.from(d, (v) => (d instanceof Float32Array ? v * 255 : v >> 8));
      yield canvasOf(psd.width, psd.height, rgba);
      return;
    }
    /* a TIFF can hold several pages; reduced-size copies of a page (NewSubfileType bit 0) are skipped */
    const pages = UTIF.decode(buf.buffer).filter((f) => f.t256 && f.t257 && !((f.t254?.[0] ?? 0) & 1));
    if (!pages.length) throw new Error("no picture");
    for (const f of pages) {
      if (f.t256[0] * f.t257[0] > MAX_PIXELS)
        throw new Error(`${file.name} is ${f.t256[0]} × ${f.t257[0]} pixels, which is too large to convert here.`);
      /* UTIF.js leaves pages it cannot unpack blank instead of failing, so those are refused here */
      if (![1, 3, 4, 5, 6, 7, 8, 32773, 32809].includes(f.t259?.[0] ?? 1)) throw unsupported("uses a kind of TIFF compression");
      if ((f.t284?.[0] ?? 1) === 2 && (f.t277?.[0] ?? 1) > 1) throw unsupported("stores each colour as a separate plane");
      /* UTIF.js swaps 16-bit samples to little-endian by whole rows, which garbles big-endian tiles */
      if (f.t322 && (f.t258?.[0] ?? 1) === 16 && buf[0] === 0x4d) throw unsupported("stores 16-bit tiles in big-endian order");
      UTIF.decodeImage(buf.buffer, f);
      if (![0, 1, 2, 3, 5].includes(f.t262?.[0] ?? 1)) throw unsupported("uses a colour model such as CIELAB");
      /* UTIF.js has turned 16-bit samples little-endian, but makes RGB from CMYK 8 bits at a time: keep each sample's high byte */
      if (f.t262?.[0] === 5 && f.t258?.[0] === 16) {
        const n = f.data.length >> 1,
          d8 = new Uint8Array(n);
        for (let i = 0; i < n; i++) d8[i] = f.data[2 * i + 1];
        f.data = d8;
        f.t258 = f.t258.map(() => 8);
      }
      const rgba = UTIF.toRGBA8(f);
      f.data = null;
      yield canvasOf(f.width, f.height, rgba);
    }
  } catch (e) {
    /* messages written here start with the name of the file; anything else comes from a decoder */
    if (e.message.startsWith(file.name)) throw e;
    throw new Error(`${file.name} could not be read. It may be damaged or use a kind of ${ext.toUpperCase()} this page does not support.`);
  }
}
/* every picture in a file the user chose, ready to draw: one per TIFF page */
async function* picturesOf(file, name = file.name) {
  if (BUNDLED_IMG_EXT.test(extOf(name))) {
    yield* bundledPages(new File([file], name));
    return;
  }
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error(`${name} is not a picture this browser can read.`);
  }
  if (bmp.width * bmp.height > MAX_PIXELS) {
    const w = bmp.width,
      hh = bmp.height;
    bmp.close?.();
    throw new Error(`${name} is ${w} × ${hh} pixels, which is too large to convert here.`);
  }
  yield bmp;
}
async function pictureOf(file, name = file.name) {
  for await (const p of picturesOf(file, name)) return p;
}
/* The turn a camera stored in a JPEG's EXIF details (1 to 8, 1 being upright). Picture viewers apply it, PDF readers do not. */
function jpegOrientation(b) {
  const v = readExif(b)?.Orientation;
  return v >= 1 && v <= 8 ? v : 1;
}
/* Embeds a picture so that it can be drawn upright without encoding it again: the pixels stay as they were and the page turns them.
   Returns the upright size and a draw(page, x, y, w, h) to use instead of page.drawImage. */
function uprightImage(img, o = 1) {
  const swap = o >= 5;
  return {
    width: swap ? img.height : img.width,
    height: swap ? img.width : img.height,
    draw(page, { x, y, width: w, height: hh, opacity = 1 }) {
      if (o === 1) return page.drawImage(img, { x, y, width: w, height: hh, opacity });
      /* maps the unit square a picture is painted in to the upright box, for each EXIF value */
      const m = {
        2: [-w, 0, 0, hh, x + w, y],
        3: [-w, 0, 0, -hh, x + w, y + hh],
        4: [w, 0, 0, -hh, x, y + hh],
        5: [0, -hh, -w, 0, x + w, y + hh],
        6: [0, -hh, w, 0, x, y + hh],
        7: [0, hh, w, 0, x, y],
        8: [0, hh, -w, 0, x + w, y],
      }[o];
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m));
      page.drawImage(img, { x: 0, y: 0, width: 1, height: 1, opacity });
      page.pushOperators(popGraphicsState());
    },
  };
}
async function imageToPdf(file, { page = "fit", margin = 0 } = {}) {
  const doc = await PDFDocument.create(),
    imgs = [];
  const n = file.name.toLowerCase(),
    ext = extOf(n);
  if (BUNDLED_IMG_EXT.test(ext)) {
    /* photos keep their size as JPEG; scans, drawings and artwork stay lossless */
    for await (const cv of bundledPages(file)) {
      imgs.push(
        ext.startsWith("hei") ? await doc.embedJpg(await canvasBytes(cv, "image/jpeg", 0.92)) : await doc.embedPng(await canvasBytes(cv)),
      );
      cv.width = cv.height = 0;
    }
  } else {
    let img;
    const buf = await file.arrayBuffer();
    try {
      if (file.type === "image/jpeg" || /\.jpe?g$/.test(n))
        img = uprightImage(await doc.embedJpg(buf), jpegOrientation(new Uint8Array(buf)));
      else if (file.type === "image/png" || n.endsWith(".png")) img = await doc.embedPng(buf);
    } catch {
      img = null;
    }
    if (!img) {
      let bmp;
      try {
        bmp = await createImageBitmap(file);
      } catch {
        throw new Error(`${file.name} is not an image this browser can read.`);
      }
      try {
        if (bmp.width * bmp.height > MAX_PIXELS)
          throw new Error(`${file.name} is ${bmp.width} × ${bmp.height} pixels, which is too large to convert here.`);
        const cv = document.createElement("canvas");
        cv.width = bmp.width;
        cv.height = bmp.height;
        cv.getContext("2d").drawImage(bmp, 0, 0);
        img = await doc.embedPng(await canvasBytes(cv));
        cv.width = cv.height = 0;
      } finally {
        bmp.close?.();
      }
    }
    imgs.push(img);
  }
  for (const img of imgs) addImagePage(doc, img, page, margin);
  return await doc.save();
}
function addImagePage(doc, img, page, margin) {
  let W, H;
  if (page === "fit") {
    const k = 842 / Math.max(img.width, img.height);
    W = img.width * k + 2 * margin;
    H = img.height * k + 2 * margin;
  } else {
    [W, H] = page === "letter" ? [612, 792] : [595.28, 841.89];
    if (img.width > img.height) [W, H] = [H, W];
  }
  const k = Math.min((W - 2 * margin) / img.width, (H - 2 * margin) / img.height),
    w = img.width * k,
    hh = img.height * k;
  const at = { x: (W - w) / 2, y: (H - hh) / 2, width: w, height: hh },
    p = doc.addPage([W, H]);
  img.draw ? img.draw(p, at) : p.drawImage(img, at);
}
/* every page becomes one JPEG image; `paint(ctx, pageIndex, scale)` may draw on top before encoding */
async function rasterize(js, { dpi = 150, quality = 0.8, progress, paint } = {}) {
  const out = await PDFDocument.create();
  for (let i = 1; i <= js.numPages; i++) {
    progress?.(`Rendering page ${i} of ${js.numPages}…`);
    const { cv, w, h: ph, scale } = await renderPage(js, i, { scale: dpi / 72 });
    paint?.(cv.getContext("2d"), i - 1, scale);
    const img = await out.embedJpg(await canvasBytes(cv, "image/jpeg", quality));
    out.addPage([w, ph]).drawImage(img, { x: 0, y: 0, width: w, height: ph });
    cv.width = cv.height = 0;
  }
  return await out.save();
}
/* copyPages follows every reference on a kept page, so a link, an annotation /P or a form field that points at
   another page would pull in that page and, through its /Parent, the whole source tree with the removed pages.
   Point kept pages at their new copies and everything else page-shaped at null, then check nothing slipped in.
   A kept widget's /Parent also leads into the form-field tree, whose /Kids list fields on removed pages too: copy
   those fields with only the kids that lead to a widget on a kept page, and drop the value of a field that loses kids. */
async function copyPagesClean(out, doc, indices) {
  explicitLinks(doc);
  await doc.flush();
  const ctx = out.context,
    N = (s) => PDFName.of(s),
    pages = doc.getPages();
  const typeOf = (o) => {
    const t = o instanceof PDFDict && o.lookup(N("Type"));
    return t instanceof PDFName ? t.decodeText() : null;
  };
  const kept = new Map(indices.map((i) => [pages[i].ref, null])),
    gone = new Set([doc.context.trailerInfo.Root]);
  for (const p of pages) {
    for (let n = p.node, r; (r = n.get(N("Parent"))) instanceof PDFRef && !gone.has(r); n = doc.context.lookup(r)) gone.add(r);
    if (!kept.has(p.ref)) {
      gone.add(p.ref);
      for (const a of p.node.Annots()?.asArray() ?? []) if (a instanceof PDFRef) gone.add(a);
    }
  }
  for (const [ref, o] of doc.context.enumerateIndirectObjects())
    if (!kept.has(ref) && (["Page", "Pages", "Catalog"].includes(typeOf(o)) || (o instanceof PDFDict && gone.has(o.get(N("P"))))))
      gone.add(ref);
  const copier = PL.PDFObjectCopier.for(doc.context, ctx),
    nil = ctx.register(PL.PDFNull);
  for (const r of gone) copier.traversedObjects.set(r, nil);
  for (const r of kept.keys()) {
    const nr = ctx.nextRef();
    kept.set(r, nr);
    copier.traversedObjects.set(r, nr);
  }
  const own = new Set(indices.flatMap((i) => pages[i].node.Annots()?.asArray() ?? []).filter((a) => a instanceof PDFRef && !gone.has(a)));
  const live = (r, done = new Set()) => {
    if (!(r instanceof PDFRef) || gone.has(r) || done.has(r)) return false;
    if (own.has(r)) return true;
    done.add(r);
    const k = doc.context.lookup(r)?.lookup?.(N("Kids"));
    return k instanceof PDFArray && k.asArray().some((x) => live(x, done));
  };
  const fields = new Map(),
    field = (r) => {
      if (r instanceof PDFRef && !gone.has(r) && !fields.has(r)) {
        fields.set(r, null);
        return true;
      }
    };
  for (const a of own)
    for (let d = doc.context.lookup(a), p; d instanceof PDFDict && field((p = d.get(N("Parent")))); d = doc.context.lookup(p));
  for (const r of fields.keys()) {
    const d = doc.context.lookup(r),
      kids = d instanceof PDFDict && d.lookup(N("Kids"));
    if (!(kids instanceof PDFArray)) {
      fields.delete(r);
      continue;
    }
    const k = kids.asArray().filter((x) => live(x)),
      c = d.clone(doc.context);
    for (const x of k) if (doc.context.lookup(x)?.lookup?.(N("Kids")) instanceof PDFArray) field(x);
    c.set(N("Kids"), doc.context.obj(k));
    if (k.length < kids.size()) for (const x of ["V", "DV", "RV"]) c.delete(N(x));
    const nr = ctx.nextRef();
    fields.set(r, [nr, c]);
    copier.traversedObjects.set(r, nr);
  }
  for (const [nr, c] of fields.values()) ctx.assign(nr, copier.copy(c));
  const dead = (a) => {
    const d = ctx.lookup(a);
    if (!(d instanceof PDFDict)) return true;
    if (d.lookup(N("Subtype")) !== N("Link")) return false;
    const act = d.lookup(N("A")),
      dest = d.lookup(N("Dest")) ?? (act instanceof PDFDict ? act.lookup(N("D")) : undefined);
    return dest instanceof PDFArray && dest.get(0) === nil;
  };
  const copies = [];
  for (const i of indices) {
    const src = pages[i],
      node = copier.copy(src.node);
    let ref = kept.get(src.ref);
    if (ctx.lookup(ref)) ref = ctx.nextRef();
    const annots = node.lookup(N("Annots"));
    if (annots instanceof PDFArray) {
      const live = annots.asArray().filter((a) => !dead(a));
      live.length ? node.set(N("Annots"), ctx.obj(live)) : node.delete(N("Annots"));
    }
    ctx.assign(ref, node);
    copies.push(PL.PDFPage.of(node, ref, out));
  }
  return copies;
}
async function subsetPdf(doc, indices) {
  const out = await PDFDocument.create(),
    { outline } = await appendPages(out, doc, indices);
  if (!(await trimToPages(out))) throw new Error("Could not separate the chosen pages from the rest of this PDF.");
  keepForms(out, [doc]);
  writeOutline(out, outline);
  return await out.save();
}
/* Copied pages bring their widgets and field dictionaries but not the document's list of fields (/AcroForm), without which
   readers no longer treat them as a form. List the top field of every copied widget again, with the first source's default
   appearance and resources, and rename a top field whose name is already taken so two sources' fields stay separate. */
function keepForms(out, docs) {
  const ctx = out.context,
    N = PDFName.of,
    roots = [],
    seen = new Set(),
    names = new Set();
  let renamed = 0;
  for (const p of out.getPages()) {
    const annots = p.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (const r of annots.asArray()) {
      let ref = r,
        d = ctx.lookup(r);
      if (!(r instanceof PDFRef) || !(d instanceof PDFDict) || d.lookup(N("Subtype")) !== N("Widget")) continue;
      for (
        let up = new Set([r]), par;
        (par = d.get(N("Parent"))) instanceof PDFRef && ctx.lookup(par) instanceof PDFDict && !up.has(par);
        up.add(par)
      ) {
        ref = par;
        d = ctx.lookup(par);
      }
      if (!seen.has(ref)) {
        seen.add(ref);
        roots.push([ref, d]);
      }
    }
  }
  if (!roots.length) return { fields: 0, renamed };
  for (const [, d] of roots) {
    const t = d.lookup(N("T")),
      name = t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : "";
    if (!name) continue;
    let nn = name;
    for (let i = 2; names.has(nn); i++) nn = `${name}_${i}`;
    if (nn !== name) {
      d.set(N("T"), PDFHexString.fromText(nn));
      renamed++;
    }
    names.add(nn);
  }
  const form = ctx.obj({ Fields: roots.map(([r]) => r) }),
    src = docs.find((d) => d.catalog.lookup(N("AcroForm")) instanceof PDFDict);
  if (src) {
    const af = src.catalog.lookup(N("AcroForm")),
      cp = PL.PDFObjectCopier.for(src.context, ctx);
    for (const k of ["DA", "DR", "Q", "NeedAppearances"]) {
      const v = af.get(N(k));
      if (v) form.set(N(k), cp.copy(v));
    }
  }
  /* The calculation order (/CO) lists the fields whose value is worked out from others. Copies are new objects, so each
     entry is found again by its full name and must sit at the same place on the page as the source field. Nothing is listed
     once a field was renamed: calculation scripts name their inputs, and could then read another file's field. */
  const label = (d) => {
    const t = d.lookup(N("T"));
    return t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : "";
  };
  const walk = (cx, refs, pre, seen, add) => {
    for (const r of refs) {
      const d = cx.lookup(r);
      if (!(r instanceof PDFRef) || !(d instanceof PDFDict) || seen.has(r)) continue;
      seen.add(r);
      const full = [pre, label(d)].filter(Boolean).join(".");
      if (label(d)) add(full, r);
      const kids = d.lookup(N("Kids"));
      if (kids instanceof PDFArray) walk(cx, kids.asArray(), full, seen, add);
    }
  };
  const byName = new Map(),
    owners = new Map();
  walk(
    ctx,
    roots.map(([r]) => r),
    "",
    new Set(),
    (full, r) => byName.set(full, byName.has(full) ? null : r),
  );
  /* where each widget of a field sits; a copy may carry only some of them, so any one shared place is a match,
     and a field with no widget (a hidden helper value) is matched by its name alone */
  const spots = (d, cx) => {
    const k = d.lookup(N("Kids")),
      ws = k instanceof PDFArray && k.size() ? k.asArray().map((r) => cx.lookup(r)) : [d];
    return ws
      .map((w) => w instanceof PDFDict && w.lookup(N("Rect")))
      .filter((r) => r instanceof PDFArray)
      .map((r) =>
        r
          .asArray()
          .map((n) => cx.lookup(n)?.asNumber?.() ?? NaN)
          .join(","),
      );
  };
  const same = (hit, r, cx) => {
    const mine = spots(ctx.lookup(hit), ctx),
      theirs = spots(cx.lookup(r), cx);
    return mine.length || theirs.length ? mine.some((x) => theirs.includes(x)) : true;
  };
  /* a copy that matches fields of more than one source can't be traced back to one of them, so it is left out of the order */
  for (const doc of docs) {
    const mine = new Set(),
      fs = doc.catalog.lookup(N("AcroForm"))?.lookup?.(N("Fields"));
    if (fs instanceof PDFArray)
      walk(doc.context, fs.asArray(), "", new Set(), (full, r) => {
        const hit = byName.get(full);
        if (hit && same(hit, r, doc.context)) mine.add(full);
      });
    for (const full of mine) owners.set(full, (owners.get(full) || 0) + 1);
  }
  const co = [];
  if (!renamed)
    for (const doc of docs) {
      const order = doc.catalog.lookup(N("AcroForm"))?.lookup?.(N("CO"));
      if (!(order instanceof PDFArray)) continue;
      for (const r of order.asArray()) {
        const fd = doc.context.lookup(r),
          parts = [];
        for (let d = fd, up = new Set(); d instanceof PDFDict && !up.has(d); up.add(d), d = d.lookup(N("Parent"))) parts.unshift(label(d));
        const full = parts.filter(Boolean).join("."),
          hit = byName.get(full);
        if (hit && owners.get(full) === 1 && !co.includes(hit) && same(hit, r, doc.context)) co.push(hit);
      }
    }
  if (co.length) form.set(N("CO"), ctx.obj(co));
  out.catalog.set(N("AcroForm"), ctx.register(form));
  return { fields: roots.length, renamed };
}
/* pdf-lib's flatten deletes each widget but leaves its reference in the page's /Annots; drop those, and widgets whose field is gone */
function pruneDeadAnnots(doc) {
  const ctx = doc.context,
    N = PDFName.of;
  let n = 0;
  for (const p of doc.getPages()) {
    const a = p.node.lookup(N("Annots"));
    if (!(a instanceof PDFArray)) continue;
    const keep = a.asArray().filter((r) => {
      const d = r instanceof PDFRef ? ctx.lookup(r) : r,
        par = d instanceof PDFDict && d.get(N("Parent"));
      const ok = d instanceof PDFDict && !(par instanceof PDFRef && !(ctx.lookup(par) instanceof PDFDict));
      if (!ok) n++;
      return ok;
    });
    if (keep.length === a.size()) continue;
    keep.length ? p.node.set(N("Annots"), ctx.obj(keep)) : p.node.delete(N("Annots"));
  }
  return n;
}
/* fields whose value the standard font cannot write (Korean, Greek, ...) get their appearance from the bundled Noto Sans KR */
async function flattenForm(doc) {
  const form = doc.getForm();
  try {
    form.flatten();
  } catch (e) {
    if (!/cannot encode/i.test(e?.message || "")) throw e;
    form.updateFieldAppearances((await krFonts(doc)).r);
    form.flatten({ updateFieldAppearances: false });
  }
  pruneDeadAnnots(doc);
}
/* Which resource each content-stream operator draws, by the /Resources category its name is looked up in. */
const RES_OPS = {
  Do: "XObject",
  Tf: "Font",
  gs: "ExtGState",
  sh: "Shading",
  cs: "ColorSpace",
  CS: "ColorSpace",
  scn: "Pattern",
  SCN: "Pattern",
  BDC: "Properties",
  DP: "Properties",
};
const STREAM_MAX_BYTES = 64 * 1024 * 1024;
function decodeStreamBounded(s, limit = STREAM_MAX_BYTES) {
  if (!(s instanceof PDFRawStream)) {
    const b = s.getUnencodedContents ? s.getUnencodedContents() : s.getContents();
    if (b.length > limit) throw new Error("Stream exceeds size limit.");
    return b;
  }
  const st = PL.decodePDFRawStream(s);
  if (typeof st.readBlock !== "function") {
    const b = st.decode();
    if (b.length > limit) throw new Error("Stream exceeds size limit.");
    return b;
  }
  while (!st.eof) {
    const prev = st.bufferLength;
    st.readBlock();
    if (st.bufferLength > limit) throw new Error("Stream exceeds size limit.");
    if (st.bufferLength === prev && !st.eof) break;
  }
  return st.buffer.slice(0, st.bufferLength);
}
function streamData(s) {
  if (!(s instanceof PDFRawStream)) return decodeStreamBounded(s);
  const parms = s.dict.lookup(PDFName.of("DecodeParms")),
    list = parms instanceof PDFArray ? parms.asArray().map((x) => s.dict.context.lookup(x)) : [parms];
  for (const d of list) {
    const pr = d instanceof PDFDict && d.lookup(PDFName.of("Predictor"));
    if (pr instanceof PDFNumber && pr.asNumber() > 1) throw new Error("predictor");
  }
  return decodeStreamBounded(s);
}
/* calls add(category, name) for every resource name a content stream uses */
function resourceNames(b, add, budget = { left: 32 * b.length + (1 << 20) }) {
  const n = b.length,
    WS = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const DL = (c) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
  const ASCII = (c) => WS(c) || (c > 32 && c < 127);
  const strEnd = (k) => {
    for (let d = 0; k < n; k++) {
      if (b[k] === 92) k++;
      else if (b[k] === 40) d++;
      else if (b[k] === 41 && --d === 0) return k + 1;
    }
    return -1;
  };
  let i = 0,
    ops = [];
  while (i < n) {
    const c = b[i];
    if (WS(c)) {
      i++;
      continue;
    }
    if (c === 37) {
      while (i < n && b[i] !== 10 && b[i] !== 13) i++;
      continue;
    }
    if (c === 40) {
      if ((i = strEnd(i)) < 0) throw new Error("unterminated string");
      ops.push(null);
      continue;
    }
    if ((c === 60 || c === 62) && b[i + 1] === c) {
      i += 2;
      ops.push(null);
      continue;
    }
    if (c === 60) {
      while (i < n && b[i] !== 62) i++;
      i++;
      ops.push(null);
      continue;
    }
    if (c === 47) {
      let nm = "";
      for (i++; i < n && !WS(b[i]) && !DL(b[i]); i++)
        nm += b[i] === 35 && i + 2 < n ? String.fromCharCode(parseInt(String.fromCharCode(b[++i], b[++i]), 16)) : String.fromCharCode(b[i]);
      ops.push(nm);
      continue;
    }
    if (DL(c)) {
      i++;
      ops.push(null);
      continue;
    }
    let tok = "";
    for (; i < n && !WS(b[i]) && !DL(b[i]); i++) tok += String.fromCharCode(b[i]);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
      ops.push(Number(tok));
      continue;
    }
    if (tok === "true" || tok === "false" || tok === "null") {
      ops.push(null);
      continue;
    }
    if (tok === "ID") {
      const at = (k) => {
        const j = ops.findIndex((v) => k.includes(v));
        return j < 0 ? undefined : ops[j + 1];
      };
      const cs = at(["CS", "ColorSpace"]),
        len = at(["L", "Length"]);
      if (typeof cs === "string") add("ColorSpace", cs);
      /* end the data where PDF.js does (an EI followed by 10 plain bytes); a viewer may end it at any earlier EI instead,
         so also read what follows each of those as content: an extra name kept is harmless, a missed one loses a drawing */
      let j = i + 1 + (Number.isInteger(len) && len >= 0 ? len : 0);
      const ends = [];
      for (; ; j++) {
        if (j + 1 >= n) {
          j = n;
          break;
        }
        if (b[j] === 69 && b[j + 1] === 73 && WS(b[j - 1]) && (j + 2 >= n || WS(b[j + 2]) || DL(b[j + 2]))) {
          ends.push(j + 2);
          if (b.subarray(j + 2, j + 12).every(ASCII)) {
            j += 2;
            break;
          }
        }
      }
      for (const e of ends)
        if (e < j) {
          if ((budget.left -= j - e) < 0) throw new Error("content too complex");
          try {
            resourceNames(b.subarray(e, j), add, budget);
          } catch (err) {
            if (budget.left < 0) throw err;
          }
        }
      if (!(j > i)) throw new Error("inline image did not advance");
      i = j;
      ops = [];
      continue;
    }
    const cat = RES_OPS[tok];
    if (cat) {
      const nm = tok === "Tf" ? ops[0] : tok === "BDC" || tok === "DP" ? (ops.length === 2 ? ops[1] : null) : ops[ops.length - 1];
      if (typeof nm === "string") add(cat, nm);
    }
    ops = [];
  }
}
/* Copied pages keep the whole /Resources they had in the source, and a source often shares one dictionary across pages (inherited from the
   page tree, or one object every page points at), so images and forms that only removed or redacted pages draw would ride along unseen.
   Give every page its own Resources holding only what its content, its annotations' appearances and the forms, patterns, soft masks and
   Type 3 glyphs they draw actually name, drop every object nothing points at any more, then check that no page-tree object other than the
   output's own and no image or form other than the ones drawn is left. Returns false when the file cannot be trimmed safely. */
async function trimToPages(out) {
  await out.flush();
  const ctx = out.context,
    N = PDFName.of,
    look = (v) => ctx.lookup(v),
    used = new Set(),
    own = new Set(),
    stack = new Set();
  const isStream = (o) => o instanceof PL.PDFStream;
  const build = (res, names) => {
    const d = ctx.obj({}),
      ps = res instanceof PDFDict && res.get(N("ProcSet"));
    if (ps) d.set(N("ProcSet"), ps);
    const cs = res instanceof PDFDict && res.lookup(N("ColorSpace"));
    if (cs instanceof PDFDict)
      for (const k of ["DefaultGray", "DefaultRGB", "DefaultCMYK"])
        if (cs.get(N(k))) {
          if (!names.has("ColorSpace")) names.set("ColorSpace", new Set());
          names.get("ColorSpace").add(k);
        }
    for (const [cat, set] of names) {
      const src = res instanceof PDFDict && res.lookup(N(cat));
      if (!(src instanceof PDFDict)) continue;
      const c = ctx.obj({});
      for (const k of set) {
        const v = src.get(N(k));
        if (v) c.set(N(k), v);
      }
      if (c.keys().length) d.set(N(cat), c);
    }
    return d;
  };
  const sub = (o, res, names) => {
    if (!isStream(o)) return;
    const r = o.dict.lookup(N("Resources"));
    if (!(r instanceof PDFDict)) return collect([o], res, names);
    if (own.has(o)) return;
    own.add(o);
    const m = new Map();
    collect([o], r, m);
    o.dict.set(N("Resources"), build(r, m));
  };
  const follow = (cat, o, res, names) => {
    if (cat === "XObject" && isStream(o)) {
      used.add(o);
      if (o.dict.lookup(N("Subtype")) === N("Form")) return sub(o, res, names);
      for (const k of ["SMask", "Mask"]) {
        const m = o.dict.lookup(N(k));
        if (isStream(m)) used.add(m);
      }
      const alt = o.dict.lookup(N("Alternates"));
      if (alt instanceof PDFArray)
        for (const a of alt.asArray()) {
          const im = look(a)?.lookup?.(N("Image"));
          if (isStream(im)) used.add(im);
        }
    } else if (cat === "Pattern") sub(o, res, names);
    else if (cat === "ExtGState" && o instanceof PDFDict) {
      const sm = o.lookup(N("SMask")),
        g = sm instanceof PDFDict && sm.lookup(N("G"));
      if (isStream(g)) {
        used.add(g);
        sub(g, res, names);
      }
    } else if (cat === "Font" && o instanceof PDFDict && o.lookup(N("Subtype")) === N("Type3")) {
      const cp = o.lookup(N("CharProcs")),
        glyphs = cp instanceof PDFDict ? cp.values().map(look) : [],
        r = o.lookup(N("Resources"));
      if (!(r instanceof PDFDict)) collect(glyphs, res, names);
      else if (!own.has(o)) {
        own.add(o);
        const m = new Map();
        collect(glyphs, r, m);
        o.set(N("Resources"), build(r, m));
      }
    }
  };
  /* a page's content array is one stream split anywhere, even between an operand and its operator, so read the parts as one */
  const collect = (streams, res, names) => {
    const fresh = streams.filter((s) => isStream(s) && !stack.has(s));
    if (!fresh.length) return;
    fresh.forEach((s) => stack.add(s));
    const parts = fresh.map(streamData),
      all = new Uint8Array(parts.reduce((t, p) => t + p.length + 1, 0));
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      all[at + p.length] = 10;
      at += p.length + 1;
    }
    resourceNames(all, (cat, nm) => {
      if (!names.has(cat)) names.set(cat, new Set());
      const set = names.get(cat);
      if (set.has(nm)) return;
      set.add(nm);
      const dict = res instanceof PDFDict && res.lookup(N(cat));
      if (dict instanceof PDFDict) follow(cat, look(dict.get(N(nm))), res, names);
    });
    fresh.forEach((s) => stack.delete(s));
  };
  try {
    for (const p of out.getPages()) {
      const node = p.node,
        res = node.lookup(N("Resources")),
        names = new Map(),
        c = look(node.get(N("Contents")));
      node.delete(N("Thumb"));
      collect(c instanceof PDFArray ? c.asArray().map(look) : [c], res, names);
      const annots = node.lookup(N("Annots"));
      for (const a of annots instanceof PDFArray ? annots.asArray().map(look) : []) {
        if (!(a instanceof PDFDict)) continue;
        const ap = a.lookup(N("AP")),
          mk = a.lookup(N("MK")),
          forms = [];
        if (ap instanceof PDFDict)
          for (const v of ap.values().map(look)) v instanceof PDFDict ? forms.push(...v.values().map(look)) : forms.push(v);
        if (mk instanceof PDFDict) for (const k of ["I", "RI", "IX"]) forms.push(mk.lookup(N(k)));
        for (const f of forms)
          if (isStream(f)) {
            used.add(f);
            sub(f, res, names);
          }
      }
      node.set(N("Resources"), build(res, names));
    }
  } catch (e) {
    console.warn(e);
    return false;
  }
  const reach = new Set(),
    todo = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt];
  while (todo.length) {
    let o = todo.pop();
    if (o instanceof PDFRef) {
      if (reach.has(o)) continue;
      reach.add(o);
      o = look(o);
    }
    if (isStream(o)) o = o.dict;
    if (o instanceof PDFDict) for (const v of o.values()) todo.push(v);
    else if (o instanceof PDFArray) for (const v of o.asArray()) todo.push(v);
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!reach.has(ref)) ctx.delete(ref);
  const ok = new Set([ctx.trailerInfo.Root, ...out.getPages().map((p) => p.ref)]);
  for (const p of out.getPages()) for (let n = p.node, r; (r = n.get(N("Parent"))) instanceof PDFRef && !ok.has(r); n = look(r)) ok.add(r);
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    const t = o instanceof PDFDict ? o.lookup(N("Type")) : null,
      st = isStream(o) ? o.dict.lookup(N("Subtype")) : null;
    if ((t === N("Page") || t === N("Pages") || t === N("Catalog")) && !ok.has(ref)) return false;
    if ((st === N("Image") || st === N("Form")) && !used.has(o)) return false;
  }
  return true;
}
/* what Redact PDF can look for. Numbers with a check digit are tested, so an order number is not taken for a card or a SIN. */
const luhn = (s) =>
  [...s.replace(/\D/g, "")]
    .reverse()
    .map((d, i) => (i % 2 ? (+d * 2 > 9 ? +d * 2 - 9 : +d * 2) : +d))
    .reduce((a, b) => a + b, 0) %
    10 ===
  0;
const REDACT_FIND = {
  email: { re: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu },
  phone: { re: /(?:\+?\d[\d ().-]{6,}\d)/g, ok: (s) => s.replace(/\D/g, "").length >= 7 },
  sin: { re: /(?<!\d)\d{3}[ -]?\d{3}[ -]?\d{3}(?!\d)/g, ok: luhn },
  card: { re: /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g, ok: luhn },
  date: {
    re: /(?<!\d)(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})(?!\d)|\b(?:\d{1,2}(?:st|nd|rd|th|er)? )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc)\p{L}*\.? (?:\d{1,2}(?:st|nd|rd|th)?,? )?\d{4}/giu,
  },
};
