/* ---------- Hancom Office HWP 5 and HWPX -> blocks ----------
   본 제품은 한글과컴퓨터의 한/글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다. */
const HANGUL_RE = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/;
const blockText = (b) => (b.rows ? b.rows.map((r) => r.join(" ")).join("\n") : (b.runs || []).map((r) => r.text).join(""));
const FREESECT = 0xfffffffa;

/* the streams of an OLE compound file, the container HWP 5 uses, as path -> () => bytes */
function cfbStreams(u8) {
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (u8.length < 512 || sig.some((b, i) => u8[i] !== b)) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength),
    u32 = (o) => dv.getUint32(o, true);
  const ss = 1 << dv.getUint16(0x1e, true),
    ms = 1 << dv.getUint16(0x20, true);
  if ((ss !== 512 && ss !== 4096) || ms !== 64) throw new Error("bad sector size");
  const sec = (n) => u8.subarray((n + 1) * ss, (n + 2) * ss),
    nsec = Math.ceil(u8.length / ss); /* no list or chain can be longer than the file has sectors */
  const table = (secs) => {
    const t = new Uint32Array((secs.length * ss) / 4);
    secs.forEach((s, i) => {
      const b = sec(s),
        v = new DataView(b.buffer, b.byteOffset, b.length);
      for (let k = 0; k + 4 <= b.length; k += 4) t[(i * ss) / 4 + k / 4] = v.getUint32(k, true);
    });
    return t;
  };
  const fatSecs = [];
  for (let i = 0; i < 109; i++) {
    const s = u32(0x4c + i * 4);
    if (s < FREESECT) fatSecs.push(s);
  }
  for (let d = u32(0x44), k = 0; d < FREESECT && k < u32(0x48) && k < nsec && fatSecs.length < nsec; k++) {
    const t = table([d]);
    for (let i = 0; i < ss / 4 - 1; i++) if (t[i] < FREESECT) fatSecs.push(t[i]);
    d = t[ss / 4 - 1];
  }
  fatSecs.length = Math.min(fatSecs.length, nsec);
  const fat = table(fatSecs);
  const chain = (start, next, max = nsec) => {
    const out = [];
    for (let s = start; s < FREESECT && s < next.length && out.length < max; s = next[s]) out.push(s);
    return out;
  };
  const read = (start, size) => {
    const out = new Uint8Array(size);
    let o = 0;
    for (const s of chain(start, fat)) {
      if (o >= size) break;
      const b = sec(s).subarray(0, size - o);
      out.set(b, o);
      o += b.length;
    }
    return out;
  };
  const dirSecs = chain(u32(0x30), fat),
    dir = new Uint8Array(dirSecs.length * ss);
  dirSecs.forEach((s, i) => dir.set(sec(s), i * ss));
  const dd = new DataView(dir.buffer),
    ents = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nl = Math.min(64, dd.getUint16(o + 0x40, true));
    ents.push({
      name: new TextDecoder("utf-16le").decode(dir.subarray(o, o + Math.max(0, nl - 2))),
      type: dir[o + 0x42],
      l: dd.getUint32(o + 0x44, true),
      r: dd.getUint32(o + 0x48, true),
      c: dd.getUint32(o + 0x4c, true),
      start: dd.getUint32(o + 0x74, true),
      size: dd.getUint32(o + 0x78, true),
    });
  }
  const root = ents[0];
  if (!root || root.type !== 5 || root.size > u8.length) throw new Error("no root");
  const cutoff = u32(0x38) || 4096,
    minifat = table(chain(u32(0x3c), fat));
  let mini = null;
  const readMini = (start, size) => {
    mini ||= read(root.start, root.size);
    const out = new Uint8Array(size);
    let o = 0;
    for (const s of chain(start, minifat, u8.length / ms)) {
      if (o >= size) break;
      const b = mini.subarray(s * ms, s * ms + Math.min(ms, size - o));
      out.set(b, o);
      o += b.length;
    }
    return out;
  };
  const streams = new Map(),
    seen = new Set(),
    stack = [[root.c, ""]];
  while (stack.length) {
    const [i, path] = stack.pop(),
      e = ents[i];
    if (!e || seen.has(i)) continue;
    seen.add(i);
    stack.push([e.l, path], [e.r, path]);
    if (e.type === 1) stack.push([e.c, path + e.name + "/"]);
    else if (e.type === 2 && e.size <= u8.length)
      streams.set(path + e.name, () => (e.size < cutoff ? readMini(e.start, e.size) : read(e.start, e.size)));
  }
  return streams;
}
/* raw deflate, refusing output past a limit so a tiny file cannot fill memory */
async function inflateRaw(u8, limit = 256e6) {
  const rd = new Blob([u8]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(),
    parts = [];
  let n = 0;
  for (;;) {
    let r;
    try {
      r = await rd.read();
    } catch {
      break;
    } /* a stream cut short keeps what was read */
    if (r.done) break;
    n += r.value.length;
    if (n > limit) {
      rd.cancel();
      throw new Error("This document is too large to convert here.");
    }
    parts.push(r.value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function hwpRecords(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength),
    out = [];
  for (let o = 0; o + 4 <= u8.length;) {
    const h = dv.getUint32(o, true);
    let size = h >>> 20;
    o += 4;
    if (size === 0xfff) {
      if (o + 4 > u8.length) break;
      size = dv.getUint32(o, true);
      o += 4;
    }
    out.push({ tag: h & 0x3ff, lv: (h >>> 10) & 0x3ff, d: u8.subarray(o, o + size) });
    o += size;
  }
  return out;
}
const le16 = (d, o) => d[o] | (d[o + 1] << 8),
  le32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
/* paragraph text: UTF-16 where codes below 32 are controls, most of them 8 units long; pos[k] is the unit index of character k */
function hwpText(d) {
  let t = "";
  const pos = [],
    n = d.length >> 1;
  for (let i = 0; i < n;) {
    const c = le16(d, 2 * i);
    if (c >= 32) {
      t += String.fromCharCode(c);
      pos.push(i);
      i++;
    } else if (c === 0 || c === 10 || c === 13 || c >= 24) {
      const s = c === 10 ? "\n" : c === 24 ? "-" : c >= 30 ? " " : "";
      if (s) {
        t += s;
        pos.push(i);
      }
      i++;
    } else {
      if (c === 9) {
        t += "\t";
        pos.push(i);
      }
      i += 8;
    }
  }
  return { t, pos };
}
function hwpRuns(txt, shapes, cs) {
  const runs = [];
  let si = 0,
    cur = null;
  for (let k = 0; k < txt.t.length; k++) {
    while (si + 1 < shapes.length && shapes[si + 1][0] <= txt.pos[k]) si++;
    const s = cs[shapes[si]?.[1]] || {},
      key = `${+!!s.b}${+!!s.i}${s.size}`;
    if (!cur || cur.key !== key) runs.push((cur = { text: "", b: !!s.b, i: !!s.i, size: s.size, key }));
    cur.text += txt.t[k];
  }
  return runs;
}
/* the paragraphs at level L from R[i] on; a cell's paragraphs end at the next record of their own level that is not a paragraph */
function hwpParas(R, i, L, out, cs) {
  while (i < R.length && R[i].lv >= L) {
    const r = R[i];
    if (r.lv > L) {
      i++;
      continue;
    }
    if (r.tag !== 0x42) {
      if (L > 0) break;
      i++;
      continue;
    }
    const brk = r.d[11] ?? 0;
    let txt = null;
    const shapes = [],
      ctrls = [];
    for (i++; i < R.length && R[i].lv > L;) {
      const c = R[i];
      if (c.lv === L + 1 && c.tag === 0x47 && c.d.length >= 4) {
        let j = i + 1;
        while (j < R.length && R[j].lv > L + 1) j++;
        ctrls.push({ id: String.fromCharCode(c.d[3], c.d[2], c.d[1], c.d[0]), kids: R.slice(i + 1, j), lv: L + 2 });
        i = j;
        continue;
      }
      if (c.lv === L + 1 && c.tag === 0x43) txt = hwpText(c.d);
      else if (c.lv === L + 1 && c.tag === 0x44) for (let k = 0; k + 8 <= c.d.length; k += 8) shapes.push([le32(c.d, k), le32(c.d, k + 4)]);
      i++;
    }
    if (brk & 0x05 && out.length) out.push({ type: "break" });
    const runs = txt ? hwpRuns(txt, shapes, cs) : [];
    if (runs.some((x) => x.text.trim()) || !ctrls.length) out.push({ type: "p", runs: runs.some((x) => x.text.trim()) ? runs : [] });
    for (const c of ctrls) hwpCtrl(c, out, cs);
  }
  return i;
}
/* headers, footers, notes, hidden comments and fields: no body text of their own */
const HWP_SKIP = new Set(["head", "foot", "fn  ", "en  ", "tcmt", "pghd", "pgct", "pgnp", "nwno", "atno", "bokm", "idxm", "eqed"]);
function hwpCtrl({ id, kids, lv }, out, cs) {
  if (HWP_SKIP.has(id)) return;
  if (id === "tbl ") {
    const grid = [];
    for (let k = 0; k < kids.length;) {
      const r = kids[k];
      if (r.lv !== lv || r.tag !== 0x48) {
        k++;
        continue;
      }
      const o = r.d.length === 30 ? 6 : 8,
        col = le16(r.d, o),
        row = le16(r.d, o + 2),
        span = Math.min(64, le16(r.d, o + 4) || 1),
        cell = [];
      k = hwpParas(kids, k + 1, lv, cell, cs);
      if (row > 5000 || col > 200) continue;
      const g = (grid[row] ||= []);
      g[col] = cell.map(blockText).join("\n").trim();
      for (let s = 1; s < span; s++) g[col + s] ??= "";
    }
    const rows = Array.from(grid, (r) => Array.from(r || [], (v) => v ?? ""));
    if (rows.length) out.push({ type: "table", rows });
    return;
  }
  /* text boxes and other drawn objects: their paragraphs, wherever they sit */
  let min = Infinity;
  for (const r of kids) if (r.tag === 0x42) min = Math.min(min, r.lv);
  for (let s = 0; (s = kids.findIndex((r, j) => j >= s && r.tag === 0x42 && r.lv === min)) >= 0;) s = hwpParas(kids, s, min, out, cs);
}
/* paragraphs set much larger than the body text, or bold and somewhat larger, become headings */
function hwpHeadings(blocks) {
  const tally = new Map();
  for (const b of blocks) for (const r of b.runs || []) if (r.size) tally.set(r.size, (tally.get(r.size) || 0) + r.text.length);
  const body = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
  return blocks.map((b) => {
    if (b.type !== "p" || !b.runs.length) return b;
    const text = blockText(b).trim(),
      sz = Math.max(...b.runs.map((r) => r.size || body)) / body,
      bold = b.runs.every((r) => r.b || !r.text.trim());
    if (!text || text.length > 120 || text.includes("\n")) return b;
    const level = sz >= 1.7 ? 1 : sz >= 1.35 ? 2 : sz >= 1.12 && bold ? 3 : 0;
    return level ? { type: "h", level, runs: b.runs } : b;
  });
}
async function hwpBlocks(bytes, name) {
  let st;
  try {
    st = cfbStreams(bytes);
  } catch {
    st = null;
  }
  if (!st) {
    if (/^HWP Document File V[1-3]/.test(new TextDecoder("latin1").decode(bytes.subarray(0, 32))))
      throw new Error(`${name} is an old HWP 3 file. Open it in Hancom Office, save it as .hwp or .hwpx, and try again.`);
    throw new Error(`${name} could not be opened. The file may be damaged.`);
  }
  const fh = st.get("FileHeader")?.();
  if (!fh || fh.length < 40 || new TextDecoder("latin1").decode(fh.subarray(0, 17)) !== "HWP Document File")
    throw new Error(`${name} is not an HWP document.`);
  const flags = le32(fh, 36);
  if (flags & 0x102) throw new Error(`${name} is password-protected. Open it in Hancom Office, remove the password, and try again.`);
  if (flags & 0x14) throw new Error(`${name} is a distribution (read-only) document, which only Hancom Office can open.`);
  const get = async (p) => {
    const f = st.get(p);
    if (!f) return null;
    const d = f();
    return flags & 1 ? await inflateRaw(d) : d;
  };
  const cs = [];
  for (const r of hwpRecords((await get("DocInfo")) || new Uint8Array()))
    if (r.tag === 0x15 && r.d.length >= 50) {
      const a = le32(r.d, 46);
      cs.push({ size: (le32(r.d, 42) | 0) / 100, i: !!(a & 1), b: !!(a & 2) });
    }
  const out = [];
  for (let n = 0; n < 1000; n++) {
    const d = await get(`BodyText/Section${n}`);
    if (!d) break;
    hwpParas(hwpRecords(d), 0, 0, out, cs);
  }
  return hwpHeadings(out);
}
/* HWPX is zipped XML (OWPML) */
const kidsLocal = (n, name) => [...n.children].filter((c) => c.localName === name);
/* st.del: inside a tracked deletion, which Hancom's final view hides; it can run across paragraphs */
function hwpxPara(p, out, cs, st = { del: false }) {
  if (p.getAttribute("pageBreak") === "1" && out.length) out.push({ type: "break" });
  const runs = [],
    after = [];
  for (const run of kidsLocal(p, "run")) {
    const s = cs[run.getAttribute("charPrIDRef")] || {};
    for (const c of run.children) {
      if (c.localName === "deleteBegin" || c.localName === "deleteEnd") st.del = c.localName === "deleteBegin";
      else if (c.localName === "t") {
        let t = "";
        for (const n of c.childNodes) {
          if (n.localName === "deleteBegin" || n.localName === "deleteEnd") st.del = n.localName === "deleteBegin";
          else if (!st.del)
            t +=
              n.nodeType === 3
                ? n.nodeValue
                : ({ tab: "\t", lineBreak: "\n", nbSpace: " ", fwSpace: " ", hyphen: "-" }[n.localName] ??
                  (/^(markpen|insert)(Begin|End)$/.test(n.localName) ? "" : n.textContent));
        }
        runs.push({ text: t, b: !!s.b, i: !!s.i, size: s.size });
      } else if (c.localName === "tbl") after.push([c, st.del]);
      else if (c.localName !== "ctrl" && c.localName !== "secPr")
        for (const dt of c.getElementsByTagNameNS("*", "drawText")) after.push([dt, st.del]);
    }
  }
  if (runs.some((x) => x.text.trim()) || !after.length) out.push({ type: "p", runs: runs.some((x) => x.text.trim()) ? runs : [] });
  const endDel = st.del;
  for (const [el, del] of after) {
    st.del = del;
    if (el.localName === "drawText") {
      for (const sl of kidsLocal(el, "subList")) for (const q of kidsLocal(sl, "p")) hwpxPara(q, out, cs, st);
      continue;
    }
    const grid = [];
    for (const tr of kidsLocal(el, "tr"))
      for (const tc of kidsLocal(tr, "tc")) {
        const ad = kidsLocal(tc, "cellAddr")[0],
          sp = kidsLocal(tc, "cellSpan")[0];
        const col = +(ad?.getAttribute("colAddr") ?? 0),
          row = +(ad?.getAttribute("rowAddr") ?? grid.length),
          span = Math.min(64, +(sp?.getAttribute("colSpan") || 1));
        if (!(row <= 5000 && col <= 200)) continue;
        const cell = [];
        for (const sl of kidsLocal(tc, "subList")) for (const q of kidsLocal(sl, "p")) hwpxPara(q, cell, cs, st);
        const g = (grid[row] ||= []);
        g[col] = cell.map(blockText).join("\n").trim();
        for (let k = 1; k < span; k++) g[col + k] ??= "";
      }
    const rows = Array.from(grid, (r) => Array.from(r || [], (v) => v ?? ""));
    if (rows.length) out.push({ type: "table", rows });
  }
  st.del = endDel;
}
async function hwpxBlocks(zip, name) {
  if (/encryption-data/.test((await zip.file("META-INF/manifest.xml")?.async("string")) || ""))
    throw new Error(`${name} is password-protected. Open it in Hancom Office, remove the password, and try again.`);
  const read = async (p) => {
    const f = zip.file(p);
    return f ? xmlDoc(await f.async("string")) : null;
  };
  const head = await read("Contents/header.xml"),
    cs = {};
  for (const el of head ? head.getElementsByTagNameNS("*", "charPr") : [])
    cs[el.getAttribute("id")] = {
      size: +el.getAttribute("height") / 100 || undefined,
      b: kidsLocal(el, "bold").length > 0,
      i: kidsLocal(el, "italic").length > 0,
    };
  const secs = Object.keys(zip.files)
    .filter((n) => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
  if (!secs.length) throw new Error(`${name} holds no document text. The file may be damaged.`);
  const out = [];
  const st = { del: false };
  for (const s of secs) {
    const doc = await read(s);
    if (!doc.documentElement || doc.getElementsByTagName("parsererror").length)
      throw new Error(`${name} could not be opened. Part of it is damaged.`);
    for (const p of kidsLocal(doc.documentElement, "p")) hwpxPara(p, out, cs, st);
  }
  return hwpHeadings(out);
}
