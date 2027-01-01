/* ---------- reading text out of a PDF ---------- */
/* columns: true reads text set in columns one column after the other, for anything that wants running text; without it every line goes
   right across the page, which is what a table needs */
async function pageLines(js, n, { columns = false } = {}) {
  const pg = await js.getPage(n),
    vp = pg.getViewport({ scale: 1 }),
    tc = await pg.getTextContent();
  const items = tc.items
    .filter((i) => i.str && i.str.trim())
    .map((i) => {
      const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
      return { x, y, w: i.width, size: Math.hypot(i.transform[2], i.transform[3]) || i.height || 10, str: i.str };
    });
  const lines = (columns ? columnOrder(rowsOf(items)) : rowsOf(items)).filter((L) => L.text);
  return { lines, w: vp.width, h: vp.height };
}
/* pieces of text on the same line, from the top of the page down */
function rowsOf(items) {
  const lines = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const L = lines[lines.length - 1];
    if (L && Math.abs(L.y - it.y) < Math.max(2, it.size * 0.45)) L.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines.map((L) => lineOf(L.y, L.items));
}
function lineOf(y, items) {
  items.sort((a, b) => a.x - b.x);
  let s = "",
    prev = null;
  for (const it of items) {
    if (prev && it.x - (prev.x + prev.w) > it.size * 0.15 && !/\s$/.test(s) && !/^\s/.test(it.str)) s += " ";
    s += it.str;
    prev = it;
  }
  return {
    y,
    items,
    size: Math.max(...items.map((i) => i.size)),
    x: items[0].x,
    end: Math.max(...items.map((i) => i.x + i.w)),
    text: s.replace(/\s+/g, " ").trim(),
  };
}
/* Finds the blank strip between two columns and reads the left side before the right; a line that runs across the strip (a title, say)
   splits the page into parts read one after the other. A table also has blank strips, but its cells are short or uneven, while the lines
   of a column nearly fill it: only that is taken apart. */
function columnOrder(rows, depth = 0) {
  if (rows.length < 4 || depth > 5) return rows;
  const segs = rows.flatMap((L) => {
    const parts = [];
    for (const it of L.items) {
      const p = parts[parts.length - 1];
      if (p && it.x - p.end < it.size * 0.9) {
        p.items.push(it);
        p.end = Math.max(p.end, it.x + it.w);
      } else parts.push({ end: it.x + it.w, items: [it] });
    }
    return parts.map((p) => lineOf(L.y, p.items));
  });
  /* lines of some length, of which about half or more are filled with words from side to side */
  const column = (lines) => {
    const width = Math.max(...lines.map((s) => s.end)) - Math.min(...lines.map((s) => s.x)),
      full = lines.filter((s) => s.items.reduce((n, it) => n + it.w, 0) > width * 0.62).length;
    return lines.reduce((n, s) => n + s.text.length, 0) >= lines.length * 15 && (lines.length < 4 || full >= lines.length * 0.45);
  };
  /* the parts of the page between lines that cross x, and how many lines stand in parts that are two columns */
  const cut = (x) => {
    const parts = [];
    let score = 0;
    for (const s of segs) {
      const across = s.x < x && s.end > x,
        last = parts[parts.length - 1];
      if (last && last.across === across) last.segs.push(s);
      else parts.push({ across, segs: [s] });
    }
    for (const p of parts) {
      if (p.across || p.segs.length < 7) continue;
      const side = (right) => rowsOf(p.segs.filter((s) => s.end > x === right).flatMap((s) => s.items)),
        left = side(false),
        right = side(true);
      if (left.length + right.length < 7 || left.length < 2 || right.length < 2 || !column(left) || !column(right)) continue;
      /* side by side, not one below the other */
      const beside = right.filter((s) => s.y > left[0].y - s.size && s.y < left[left.length - 1].y + s.size).length;
      if (beside < 2) continue;
      p.sides = [left, right];
      score += left.length + right.length;
    }
    return { parts, score };
  };
  let best = { score: 0 };
  /* a column starts where several lines start */
  const starts = new Map();
  for (const s of segs) starts.set(Math.floor(s.x), (starts.get(Math.floor(s.x)) || 0) + 1);
  for (const [at, n] of starts) {
    if (n + (starts.get(at + 1) || 0) < 2) continue;
    const x = at - 1;
    const c = cut(x);
    if (c.score > best.score) best = c;
  }
  if (!best.score) return rows;
  return best.parts.flatMap((p) =>
    p.sides ? p.sides.flatMap((side) => columnOrder(side, depth + 1)) : columnOrder(rowsOf(p.segs.flatMap((s) => s.items)), depth + 1),
  );
}
/* paragraphs: consecutive lines of similar size with normal leading */
function paragraphs(lines) {
  const sizes = lines.map((L) => L.size).sort((a, b) => a - b),
    med = sizes[sizes.length >> 1] || 11,
    out = [];
  let cur = null,
    prev = null;
  for (const L of lines) {
    const gap = prev ? L.y - prev.y : 0;
    if (!cur || gap > prev.size * 1.7 || gap < 0 || Math.abs(L.size - prev.size) > prev.size * 0.15) {
      cur = { text: L.text, size: L.size, head: L.size > med * 1.2 };
      out.push(cur);
    } else cur.text += (/-$/.test(cur.text) ? "" : " ") + L.text;
    prev = L;
  }
  return out;
}
async function pdfText(js, { max = Infinity, progress } = {}) {
  let s = "",
    cut = false;
  for (let i = 1; i <= js.numPages; i++) {
    progress?.(`Reading page ${i} of ${js.numPages}…`);
    const { lines } = await pageLines(js, i, { columns: true });
    const chunk =
      `[Page ${i}]\n` +
      paragraphs(lines)
        .map((p) => p.text)
        .join("\n") +
      "\n\n";
    if (s.length + chunk.length > max) {
      s += chunk.slice(0, max - s.length);
      cut = true;
      break;
    }
    s += chunk;
  }
  return { text: s.trim(), cut };
}

/* ---------- writing Office files ---------- */
const xesc = (s) => cleanText(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const RELS = (t) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${t}</Relationships>`;
/* paras: [{ text, bold, size, breakBefore }] */
async function makeDocx(paras) {
  const body = paras
    .map((p) => {
      const rp = `<w:rPr>${p.bold ? "<w:b/>" : ""}<w:sz w:val="${Math.round((p.size || 11) * 2)}"/></w:rPr>`;
      const runs = String(p.text)
        .split("\n")
        .map((t, i) => `<w:r>${rp}${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`)
        .join("");
      return `<w:p><w:pPr><w:spacing w:after="160"/></w:pPr>${p.breakBefore ? '<w:r><w:br w:type="page"/></w:r>' : ""}${runs}</w:p>`;
    })
    .join("");
  const z = new JSZip();
  z.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  z.file(
    "_rels/.rels",
    RELS(
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>`,
    ),
  );
  z.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  return await z.generateAsync({ type: "uint8array" });
}
const colName = (i) => {
  let s = "";
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
const NUMRE = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
/* sheets: [{ name, rows: [[cell, ...], ...] }] */
async function makeXlsx(sheets) {
  const z = new JSZip(),
    names = new Set();
  const sheetXml = (rows) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
      .map(
        (r, ri) =>
          `<row r="${ri + 1}">${r
            .map((c, ci) => {
              if (c == null || c === "") return "";
              const ref = colName(ci) + (ri + 1),
                s = String(c).trim();
              if (NUMRE.test(s) && !/^-?0\d/.test(s) && s.replace(/[^\d]/g, "").length < 16)
                return `<c r="${ref}"><v>${s.replace(/,/g, "")}</v></c>`;
              return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xesc(s)}</t></is></c>`;
            })
            .join("")}</row>`,
      )
      .join("")}</sheetData></worksheet>`;
  sheets.forEach((s, i) => {
    let n =
      cleanText(s.name)
        .replace(/[\\/?*[\]:]/g, " ")
        .slice(0, 28) || `Sheet${i + 1}`;
    while (names.has(n)) n += "_";
    names.add(n);
    s.name = n;
    z.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows));
  });
  z.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
  );
  z.file(
    "_rels/.rels",
    RELS(
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`,
    ),
  );
  z.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xesc(s.name).replace(/"/g, "&quot;")}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
  );
  z.file(
    "xl/_rels/workbook.xml.rels",
    RELS(
      sheets
        .map(
          (s, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join(""),
    ),
  );
  return await z.generateAsync({ type: "uint8array" });
}
/* a page of text lines -> rows of cells, by clustering the x positions where cells start */
function linesToRows(lines) {
  const rows = lines.map((L) => {
    const cells = [];
    let cur = null,
      prev = null;
    for (const it of L.items) {
      if (!cur || it.x - (prev.x + prev.w) > it.size * 1.1) {
        cur = { x: it.x, text: it.str };
        cells.push(cur);
      } else cur.text += (it.x - (prev.x + prev.w) > it.size * 0.15 ? " " : "") + it.str;
      prev = it;
    }
    return cells;
  });
  const xs = rows
      .flat()
      .map((c) => c.x)
      .sort((a, b) => a - b),
    cols = [];
  for (const x of xs) {
    const last = cols[cols.length - 1];
    if (last && x - last.max < 14) {
      last.max = x;
      last.sum += x;
      last.n++;
    } else cols.push({ max: x, sum: x, n: 1 });
  }
  const centers = cols.map((c) => c.sum / c.n);
  return rows.map((cells) => {
    const r = [];
    for (const c of cells) {
      let bi = 0;
      centers.forEach((cx, i) => {
        if (Math.abs(cx - c.x) < Math.abs(centers[bi] - c.x)) bi = i;
      });
      r[bi] = r[bi] ? r[bi] + " " + c.text.trim() : c.text.trim();
    }
    return Array.from(r, (v) => v ?? "");
  });
}

async function krFonts(doc) {
  const [, reg, bold] = await Promise.all([lazyBytes("kr/fontkit.js"), lazyBytes("kr/regular.ttf"), lazyBytes("kr/bold.ttf")]);
  await loadScript("kr/fontkit.js");
  doc.registerFontkit(self.fontkit);
  const r = await doc.embedFont(reg, { subset: true }),
    b = await doc.embedFont(bold, { subset: true });
  return { r, b, i: r, bi: b, m: r };
}
/* In a table row, a cell that is part of the one to its left or above it. Control characters, so they print as nothing anywhere else. */
const LEFT = "\u0001",
  ABOVE = "\u0002";
/* ---------- blocks -> PDF: a small text layout engine ----------
   block: { type: "h"|"p"|"li"|"table"|"break", level, ordered, n, label, depth, rtl, runs: [{ text, b, i, m }], rows } */
async function blocksToPdf(blocks, { size = "a4", land = false, margin = 56, fs = 11, kr = false, report } = {}) {
  const doc = await PDFDocument.create();
  /* Korean text: the bundled Noto Sans KR, subset to the characters used; the bold face has no Hanja, so those fall back to regular */
  const F = kr
    ? await krFonts(doc)
    : {
        r: await doc.embedFont(StandardFonts.Helvetica),
        b: await doc.embedFont(StandardFonts.HelveticaBold),
        i: await doc.embedFont(StandardFonts.HelveticaOblique),
        bi: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
        m: await doc.embedFont(StandardFonts.Courier),
      };
  /* Greek, Cyrillic, Japanese and most Chinese characters are in that font too, and are written with it where they occur */
  const wide =
    !kr && blocks.some((b) => /[\u0370-\u052f\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(blockText(b))) ? await krFonts(doc) : null;
  let [PW, PH] = size === "letter" ? [612, 792] : [595.28, 841.89];
  if (land) [PW, PH] = [PH, PW];
  const CW = PW - 2 * margin;
  let page,
    y,
    dirty = false,
    cutLong = 0;
  const newPage = () => {
    page = doc.addPage([PW, PH]);
    y = PH - margin;
    dirty = false;
  };
  newPage();
  const fontOf = (st, t) => {
    const f = st.m ? F.m : F[(st.b ? "b" : "") + (st.i ? "i" : "") || "r"];
    if (!t || canEncode(f, t)) return f;
    return (wide ? [st.b ? wide.b : wide.r, wide.r] : kr ? [F.r] : []).find((x) => canEncode(x, t)) || f;
  };
  const measure = (t, st, sz) => textWidth(fontOf(st, t), t, sz, st);
  /* how many of the characters ch[i..] fit in width (at least 1): gallop then bisect, so only O(k log k) work for a k-char line */
  function fitCount(ch, i, r, sz, width) {
    const n = ch.length - i,
      wd = (k) => measure(ch.slice(i, i + k).join(""), r, sz);
    let lo = 1,
      hi = 2;
    while (hi < n && wd(hi) <= width) {
      lo = hi;
      hi *= 2;
    }
    if (hi >= n) {
      if (wd(n) <= width) return n;
      hi = n;
    }
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (wd(m) <= width) lo = m;
      else hi = m;
    }
    return lo;
  }
  function wrap(runs, sz, width, maxLines = 20000) {
    const lines = [[]];
    let x = 0,
      space = false;
    const spw = F.r.widthOfTextAtSize(" ", sz);
    const put = (t, st, w) => {
      if (space && x > 0) x += spw;
      lines[lines.length - 1].push({ t, st, x, w });
      x += w;
      space = false;
    };
    all: for (const r of runs)
      for (const part of cleanText(r.text).split(/(\n| +)/)) {
        if (lines.length > maxLines) break all;
        if (!part) continue;
        if (part === "\n") {
          lines.push([]);
          x = 0;
          space = false;
          continue;
        }
        if (/^ +$/.test(part)) {
          space = true;
          if (r.m && x > 0) {
            x += spw * (part.length - 1);
          }
          continue;
        }
        const w = measure(part, r, sz);
        if (x > 0 && x + (space ? spw : 0) + w > width) {
          lines.push([]);
          x = 0;
          space = false;
        }
        if (w <= width) {
          put(part, r, w);
          continue;
        }
        const ch = Array.from(part);
        for (let i = 0; i < ch.length;) {
          if (lines.length > maxLines) break all;
          const k = fitCount(ch, i, r, sz, width),
            t = ch.slice(i, i + k).join("");
          put(t, r, measure(t, r, sz));
          i += k;
          if (i < ch.length) {
            lines.push([]);
            x = 0;
          }
        }
      }
    if (lines.length > maxLines) {
      cutLong++;
      return lines.slice(0, maxLines);
    }
    return lines;
  }
  const isRtl = (runs) => {
    /* without a direction from the document, a passage runs right to left when most of its letters do */
    const t = runs.map((r) => r.text).join("");
    return 2 * (t.match(RTL_ALL) || []).length > (t.match(/\p{L}/gu) || []).length;
  };
  async function drawLine(segs, x0, yb, sz, width, rtl) {
    if (rtl || segs.some((s) => RTL_RE.test(s.t))) {
      /* The words in the order they are seen. Each stretch of right-to-left words is shaped by the browser as one picture, with the words laid under it */
      const sp = F.r.widthOfTextAtSize(" ", sz),
        out = [];
      for (const r of wordRuns(segs, rtl, (s) => s.t)) {
        if (!r.rtl) {
          out.push(...r.words.map((s) => ({ ...s })));
          continue;
        }
        const same = [];
        for (const s of r.words) {
          const g = same[same.length - 1];
          if (g?.st === s.st) g.t += " " + s.t;
          else same.push({ t: s.t, st: s.st, rtl: true });
        }
        out.push(...same.reverse());
      }
      let x = 0;
      for (const s of out) {
        if (s.rtl) s.w = measure(s.t, s.st, sz);
        s.x = x;
        x += s.w + sp;
      }
      if (rtl) x0 += Math.max(0, width - (x - sp));
      for (const s of out)
        if (s.rtl) {
          const im = await textImage(doc, s.t, sz, "#000000", s.st, rtl);
          page.drawImage(im.img, { x: x0 + s.x, y: yb - (im.h - im.base), width: s.w, height: im.h });
          blankText(page, doc, s.t, { x: x0 + s.x, y: yb, size: sz, width: s.w, rtl });
        }
      segs = out.filter((s) => !s.rtl);
    }
    const groups = [];
    for (const s of segs) {
      const g = groups[groups.length - 1],
        f = fontOf(s.st, s.t);
      if (
        g &&
        g.st === s.st &&
        g.f === f &&
        g.enc &&
        canEncode(f, s.t) &&
        Math.abs(g.x + g.w + F.r.widthOfTextAtSize(" ", sz) - s.x) < 0.01
      ) {
        g.t += " " + s.t;
        g.w = s.x + s.w - g.x;
      } else groups.push({ t: s.t, st: s.st, f, x: s.x, w: s.w, enc: canEncode(f, s.t) });
    }
    for (const g of groups) await drawTextSmart(page, doc, g.f, g.t, { x: x0 + g.x, y: yb, size: sz, st: g.st });
    dirty = true;
  }
  async function para(runs, { sz = fs, indent = 0, before = 0, after = fs * 0.55, lead = 1.38, bullet, keep = 1, rtl = isRtl(runs) } = {}) {
    const lines = wrap(runs, sz, CW - indent);
    if (y - before - sz * lead * Math.min(lines.length, keep) < margin && dirty) newPage();
    else y -= before;
    for (const [i, L] of lines.entries()) {
      if (y - sz * lead < margin) newPage();
      y -= sz * lead;
      if (i === 0 && bullet) {
        const st = {},
          x = rtl ? PW - margin - indent + 5 : margin + indent - measure(bullet, st, sz) - 5;
        await drawTextSmart(page, doc, fontOf(st, bullet), bullet, { x, y, size: sz, st });
        dirty = true;
      }
      await drawLine(L, margin + (rtl ? 0 : indent), y, sz, CW - indent, rtl);
    }
    y -= after;
  }
  /* a table wider than TABLE_COLS columns is printed in groups of columns, one after the other, so no column is dropped */
  async function table(rows) {
    const all = rows.reduce((m, r) => Math.max(m, r.length), 0);
    for (let c0 = 0; c0 < all; c0 += TABLE_COLS) {
      if (all > TABLE_COLS)
        await para([{ text: `Columns ${c0 + 1} to ${Math.min(all, c0 + TABLE_COLS)} of ${all}`, b: true }], {
          sz: fs - 1,
          before: c0 ? fs : 0,
          after: 2,
          keep: 2,
        });
      await tablePart(all > TABLE_COLS ? rows.map((r) => r.slice(c0, c0 + TABLE_COLS)) : rows);
    }
  }
  async function tablePart(rows) {
    const ncol = rows.reduce((m, r) => Math.max(m, r.length), 0);
    if (!ncol) return;
    const sz = ncol <= 5 ? fs - 1 : ncol <= 9 ? fs - 2.5 : 6.5,
      pad = 3,
      lh = sz * 1.25;
    let widths = Array(ncol).fill(24);
    for (const [ri, r] of rows.slice(0, 300).entries())
      r.slice(0, ncol).forEach((c, i) => {
        /* a cell across several columns is fitted to them together, below */
        if (r[i + 1] === LEFT) return;
        widths[i] = Math.max(widths[i], Math.min(CW * 0.5, measure(cleanText(c).slice(0, 80), { b: ri === 0 }, sz) + 2 * pad + 3));
      });
    for (const [ri, r] of rows.slice(0, 300).entries())
      r.slice(0, ncol).forEach((c, i) => {
        let n = 1;
        while (r[i + n] === LEFT) n++;
        if (n === 1 || c === LEFT) return;
        const short =
          Math.min(CW * 0.5, measure(cleanText(c).slice(0, 80), { b: ri === 0 }, sz) + 2 * pad + 3) -
          widths.slice(i, i + n).reduce((a, b) => a + b, 0);
        for (let k = i; short > 0 && k < i + n; k++) widths[k] += short / n;
      });
    const total = widths.reduce((a, b) => a + b, 0);
    if (total > CW) widths = widths.map((w) => (w * CW) / total);
    const tw = widths.reduce((a, b) => a + b, 0),
      line = (x1, y1, x2, y2) =>
        page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.4, color: rgb(0.6, 0.62, 0.68) });
    y -= 4;
    let top = true;
    const perPage = Math.max(1, Math.floor((PH - 2 * margin - 2 * pad) / lh));
    for (const [ri, r] of rows.entries()) {
      const spans = Array.from({ length: ncol }, (_, i) => {
          let n = 1;
          while (r[i + n] === LEFT) n++;
          return widths.slice(i, i + n).reduce((a, b) => a + b, 0);
        }),
        joined = (i) => i > 0 && r[i] === LEFT,
        below = (i) => {
          let k = i;
          while (k > 0 && rows[ri + 1]?.[k] === LEFT) k--;
          return rows[ri + 1]?.[k] === ABOVE;
        },
        rtls = Array.from({ length: ncol }, (_, i) => isRtl([{ text: cleanText(r[i]) }])),
        cells = Array.from({ length: ncol }, (_, i) =>
          joined(i) ? [] : wrap([{ text: String(r[i] ?? ""), b: ri === 0 }], sz, spans[i] - 2 * pad),
        );
      const total = cells.reduce((m, c) => Math.max(m, c.length), 1);
      /* a row taller than the space left goes to a new page; a row taller than a whole page carries on over the next pages */
      for (let from = 0; from < total;) {
        let fit = Math.floor((y - margin - 2 * pad) / lh);
        if (fit < Math.min(total - from, perPage)) {
          newPage();
          top = true;
          fit = perPage;
        }
        const nl = Math.min(total - from, fit),
          rh = nl * lh + 2 * pad;
        if (top) {
          line(margin, y, margin + tw, y);
          top = false;
        }
        let x = margin;
        for (const [i, c] of cells.entries()) {
          for (const [li, L] of c.slice(from, from + nl).entries())
            await drawLine(L, x + pad, y - pad - sz - li * lh + sz * 0.12, sz, spans[i] - 2 * pad, rtls[i]);
          if (!joined(i)) line(x, y, x, y - rh);
          if (from + nl < total || !below(i)) line(x, y - rh, x + widths[i], y - rh);
          x += widths[i];
        }
        line(x, y, x, y - rh);
        y -= rh;
        dirty = true;
        from += nl;
      }
    }
    y -= fs;
  }
  const HS = [1.9, 1.5, 1.25, 1.1, 1, 1];
  for (const b of blocks) {
    if (b.type === "break") {
      if (dirty) newPage();
    } else if (b.type === "table") await table(b.rows);
    else if (b.type === "h") {
      const sz = fs * HS[Math.min(6, Math.max(1, b.level || 1)) - 1];
      await para(
        b.runs.map((r) => ({ ...r, b: true })),
        { sz, before: dirty ? sz * 0.7 : 0, after: sz * 0.35, lead: 1.25, keep: 3, rtl: b.rtl },
      );
    } else if (b.type === "li") {
      const bullet = b.label ?? (b.ordered ? `${b.n}.` : "\u2022");
      await para(b.runs, { indent: Math.max(20 * (1 + (b.depth || 0)), measure(bullet, {}, fs) + 8), bullet, after: fs * 0.2, rtl: b.rtl });
    } else if (!b.runs.length || !b.runs.some((r) => r.text.trim())) y -= fs * 0.7;
    else await para(b.runs, { after: b.tight ? 0 : fs * 0.55, rtl: b.rtl });
  }
  if (cutLong) report?.cut.push(`${plural(cutLong, "passage")} longer than 20,000 lines ${cutLong === 1 ? "was" : "were"} cut short`);
  return await doc.save();
}

/* ---------- parsers: file bytes -> blocks ----------
   A parser notes in the report what it left out: hidden content (unless o.hidden asks for it), anything a size limit
   dropped (cut: the tool asks before giving a partial PDF), formulas without a saved result, and other warnings. */
const convReport = () => ({ hidden: [], cut: [], uncalc: 0, info: [], cells: 0 });
const TABLE_COLS = 20,
  TABLE_MAX_CELLS = 1e6,
  SHEET_MAX_COLS = 16384;
const xmlOn = (e, attr) => !!e && !["0", "false", "off"].includes(e.getAttribute(attr));
function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
const xmlDoc = (s) => new DOMParser().parseFromString(s, "application/xml");
const kidsNamed = (n, tag) => [...n.children].filter((c) => c.tagName === tag);
const txtBlocks = (text) =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => ({ type: "p", tight: true, runs: l.trim() ? [{ text: l }] : [] }));
function parseCsv(text) {
  text = text.replace(/^\ufeff/, "");
  const first = text.split(/\r?\n/, 1)[0];
  const d = [",", ";", "\t", "|"].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [[]];
  let cur = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === d) {
      rows[rows.length - 1].push(cur);
      cur = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      rows[rows.length - 1].push(cur);
      cur = "";
      rows.push([]);
    } else cur += c;
  }
  rows[rows.length - 1].push(cur);
  return rows.filter((r) => r.some((c) => c.trim()));
}
function domToBlocks(root) {
  const out = [];
  let cur = null;
  const flush = () => {
    if (cur && cur.runs.some((r) => r.text.trim())) out.push(cur);
    cur = null;
  };
  const BLOCK =
    /^(P|DIV|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|BLOCKQUOTE|H[1-6]|UL|OL|LI|PRE|HR|FIGURE|FIGCAPTION|DL|DT|DD|ADDRESS|FORM|NAV|BODY|HTML)$/;
  const walk = (n, st, ctx) => {
    if (n.nodeType === 3) {
      const t = ctx.pre ? n.nodeValue : n.nodeValue.replace(/\s+/g, " ");
      if (!t) return;
      if (!cur) {
        if (!t.trim()) return;
        cur = { type: ctx.type, level: ctx.level, ordered: ctx.ordered, n: ctx.n, runs: [] };
      }
      cur.runs.push({ text: t, b: st.b, i: st.i, m: ctx.pre });
      return;
    }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toUpperCase().replace(/^.*:/, "");
    if (/^(SCRIPT|STYLE|HEAD|NOSCRIPT|TEMPLATE|SVG|IFRAME|TITLE|META|LINK|OBJECT|EMBED)$/.test(tag)) return;
    if (tag === "BR") {
      if (cur) cur.runs.push({ text: "\n" });
      return;
    }
    if (tag === "TABLE") {
      flush();
      const rows = [...n.querySelectorAll("tr")]
        .map((tr) => [...tr.children].filter((c) => /^t[dh]$/i.test(c.tagName)).map((c) => c.textContent.replace(/\s+/g, " ").trim()))
        .filter((r) => r.length);
      if (rows.length) out.push({ type: "table", rows });
      return;
    }
    if (/^(B|STRONG|TH)$/.test(tag)) st = { ...st, b: true };
    if (/^(I|EM|CITE)$/.test(tag)) st = { ...st, i: true };
    const hm = tag.match(/^H([1-6])$/),
      block = BLOCK.test(tag);
    if (block) flush();
    if (hm) ctx = { type: "h", level: +hm[1] };
    else if (tag === "LI") {
      const ol = n.parentElement?.tagName.toUpperCase() === "OL";
      ctx = { type: "li", ordered: ol, n: ol ? [...n.parentElement.children].indexOf(n) + 1 : 0 };
    } else if (tag === "PRE") ctx = { type: "p", pre: true };
    else if (block && ctx.type !== "li") ctx = { type: "p" };
    for (const c of n.childNodes) walk(c, st, ctx);
    if (block) flush();
  };
  walk(root, {}, { type: "p" });
  flush();
  return out;
}
function rtfText(s) {
  /* uc is how many fallback characters follow each \u character (\ucN, 1 by default); it belongs to the group it is set in */
  let out = "",
    depth = 0,
    skip = 0,
    i = 0,
    uc = 1;
  const dec = new TextDecoder("windows-1252"),
    ucs = [];
  while (i < s.length) {
    const c = s[i];
    if (c === "{") {
      depth++;
      i++;
      ucs.push(uc);
      if (
        !skip &&
        /^\\(\*|fonttbl|colortbl|stylesheet|info|pict|header|footer|object|themedata|datastore|generator)/.test(s.slice(i, i + 14))
      )
        skip = depth;
      continue;
    }
    if (c === "}") {
      if (skip === depth) skip = 0;
      depth--;
      i++;
      if (ucs.length) uc = ucs.pop();
      continue;
    }
    if (c === "\\") {
      const m = s.slice(i, i + 40).match(/^\\([a-zA-Z]+)(-?\d+)? ?|^\\'([0-9a-fA-F]{2})|^\\([^a-zA-Z])/);
      if (!m) {
        i++;
        continue;
      }
      i += m[0].length;
      if (skip) continue;
      if (m[3]) out += dec.decode(new Uint8Array([parseInt(m[3], 16)]));
      else if (m[4]) out += m[4] === "~" ? " " : /[\\{}]/.test(m[4]) ? m[4] : m[4] === "\n" || m[4] === "\r" ? "\n" : "";
      else if (m[1] === "par" || m[1] === "line" || m[1] === "sect" || m[1] === "page") out += "\n";
      else if (m[1] === "tab") out += "    ";
      else if (m[1] === "uc" && m[2]) uc = Math.max(0, +m[2]);
      else if (m[1] === "u" && m[2]) {
        out += String.fromCharCode((+m[2] + 65536) % 65536);
        for (let k = 0; k < uc && i < s.length && s[i] !== "{" && s[i] !== "}"; k++) {
          if (s[i] !== "\\") {
            i++;
            continue;
          }
          const f = s.slice(i, i + 40).match(/^\\'[0-9a-fA-F]{2}|^\\[a-zA-Z]+-?\d* ?|^\\[^]/);
          i += f ? f[0].length : 1;
        }
      }
      continue;
    }
    if (!skip && c !== "\r" && c !== "\n") out += c;
    i++;
  }
  return out;
}
/* the number of a list item in the style the document asks for (Word's names and OpenDocument's) */
function listMark(n, fmt) {
  const letters = () => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26));
  const roman = () =>
    [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1].reduce(
      (s, v, i) => {
        while (s.n >= v) {
          s.out += "m,cm,d,cd,c,xc,l,xl,x,ix,v,iv,i".split(",")[i];
          s.n -= v;
        }
        return s;
      },
      { n, out: "" },
    ).out;
  if (n < 1 || n > 4999) return String(n);
  if (fmt === "lowerLetter" || fmt === "a") return letters();
  if (fmt === "upperLetter" || fmt === "A") return letters().toUpperCase();
  if (fmt === "lowerRoman" || fmt === "i") return roman();
  if (fmt === "upperRoman" || fmt === "I") return roman().toUpperCase();
  return fmt === "decimalZero" && n < 10 ? "0" + n : String(n);
}
/* counts the items of Word's lists: the returned function takes a list's number and level and gives the next item's label */
async function docxLists(zip) {
  const xml = await zip.file("word/numbering.xml")?.async("string"),
    val = (e, tag) => e && kidsNamed(e, tag)[0]?.getAttribute("w:val"),
    kinds = new Map(),
    lists = new Map();
  if (!xml) return () => null;
  const d = xmlDoc(xml),
    levels = (e, into = []) => {
      for (const l of kidsNamed(e, "w:lvl"))
        into[+l.getAttribute("w:ilvl")] = {
          start: +(val(l, "w:start") ?? 1),
          fmt: val(l, "w:numFmt") || "decimal",
          text: val(l, "w:lvlText") ?? "",
          legal: kidsNamed(l, "w:isLgl").length > 0 && val(l, "w:isLgl") !== "0",
          style: val(l, "w:pStyle"),
        };
      return into;
    };
  for (const a of d.getElementsByTagName("w:abstractNum"))
    kinds.set(a.getAttribute("w:abstractNumId"), {
      levels: levels(a),
      at: [],
      link: val(a, "w:numStyleLink"),
      name: val(a, "w:styleLink"),
    });
  for (const n of d.getElementsByTagName("w:num")) {
    let kind = kinds.get(val(n, "w:abstractNumId"));
    if (kind?.link) kind = [...kinds.values()].find((k) => k.name === kind.link) || kind;
    if (!kind) continue;
    const own = kind.levels.slice(),
      restart = [];
    for (const o of kidsNamed(n, "w:lvlOverride")) {
      const i = +o.getAttribute("w:ilvl");
      levels(o, own);
      if (val(o, "w:startOverride") != null) restart[i] = +val(o, "w:startOverride");
    }
    lists.set(n.getAttribute("w:numId"), { kind, levels: own, restart });
  }
  return (id, level, style) => {
    const list = lists.get(id);
    if (!list) return null;
    level ??= Math.max(
      0,
      list.levels.findIndex((l) => l && l.style === style),
    );
    const L = list.levels[level],
      at = list.kind.at;
    if (!L) return null;
    if (list.restart[level] != null) {
      at[level] = list.restart[level];
      delete list.restart[level];
    } else at[level] = (at[level] ?? L.start - 1) + 1;
    at.length = level + 1;
    if (L.fmt === "bullet") return { label: "\u2022", depth: level };
    const label =
      L.fmt === "none" && !/%/.test(L.text)
        ? L.text
        : L.text.replace(/%(\d)/g, (_, k) => {
            const up = list.levels[k - 1];
            return up && up.fmt !== "none" ? listMark(at[k - 1] ?? up.start, L.legal && k - 1 < level ? "decimal" : up.fmt) : "";
          });
    return { label: label.trim(), depth: level };
  };
}
/* Hidden text (w:vanish) can be set on the run, its character style, its paragraph's style (each through w:basedOn) or the document defaults. */
async function docxBlocks(zip, o = {}, R = convReport()) {
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new Error("This does not look like a Word .docx file.");
  const body = xmlDoc(xml).getElementsByTagName("w:body")[0],
    out = [];
  const on = (rp, tag) => {
    const e = rp && kidsNamed(rp, tag)[0];
    return !!e && !["0", "false"].includes(e.getAttribute("w:val"));
  };
  const flag = (rp, tag) => {
    const e = rp && kidsNamed(rp, tag)[0];
    return e ? xmlOn(e, "w:val") : undefined;
  };
  const styles = new Map(),
    nextLabel = await docxLists(zip);
  let defHidden = false,
    defPara = "";
  const sx = await zip.file("word/styles.xml")?.async("string");
  if (sx) {
    const sd = xmlDoc(sx);
    for (const st of sd.getElementsByTagName("w:style")) {
      const id = st.getAttribute("w:styleId");
      styles.set(id, {
        vanish: flag(kidsNamed(st, "w:rPr")[0], "w:vanish"),
        based: kidsNamed(st, "w:basedOn")[0]?.getAttribute("w:val"),
        name: kidsNamed(st, "w:name")[0]?.getAttribute("w:val") || "",
        para: kidsNamed(st, "w:pPr")[0],
      });
      if (st.getAttribute("w:type") === "paragraph" && xmlOn(st, "w:default") && st.hasAttribute("w:default")) defPara = id;
    }
    defHidden = !!flag(sd.getElementsByTagName("w:rPrDefault")[0]?.getElementsByTagName("w:rPr")[0], "w:vanish");
  }
  const styleVanish = (id) => {
    const seen = new Set();
    while (id && styles.has(id) && !seen.has(id)) {
      seen.add(id);
      const st = styles.get(id);
      if (st.vanish !== undefined) return st.vanish;
      id = st.based;
    }
  };
  /* the label of a paragraph that is in a list, through its own settings or its style's; every one is asked for once, in order, to keep count */
  const labelOf = (p, style) => {
    let list = null,
      level = null,
      from = null;
    const look = (pp, id) => {
      const np = pp && kidsNamed(pp, "w:numPr")[0];
      if (!np) return;
      level ??= kidsNamed(np, "w:ilvl")[0]?.getAttribute("w:val") ?? null;
      const n = kidsNamed(np, "w:numId")[0]?.getAttribute("w:val");
      if (list == null && n != null) [list, from] = [n, id];
    };
    look(kidsNamed(p, "w:pPr")[0]);
    for (let id = style || defPara, seen = new Set(); list == null && styles.has(id) && !seen.has(id); id = styles.get(id).based) {
      seen.add(id);
      look(styles.get(id).para, id);
    }
    return list && list !== "0" ? nextLabel(list, level == null ? null : +level, from) : null;
  };
  let hiddenRuns = 0,
    hiddenRows = 0;
  const runsOf = (p) => {
    const runs = [],
      ps = kidsNamed(p, "w:pPr")[0]?.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val") || defPara;
    for (const r of p.getElementsByTagName("w:r")) {
      const rp = kidsNamed(r, "w:rPr")[0];
      let t = "";
      for (const c of r.children) {
        if (c.tagName === "w:t") t += c.textContent;
        else if (c.tagName === "w:tab") t += "    ";
        else if (c.tagName === "w:br" || c.tagName === "w:cr") t += "\n";
      }
      if (!t) continue;
      const hidden =
        flag(rp, "w:vanish") ?? styleVanish(rp?.getElementsByTagName("w:rStyle")[0]?.getAttribute("w:val")) ?? styleVanish(ps) ?? defHidden;
      if (hidden) {
        if (t.trim()) hiddenRuns++;
        if (!o.hidden) continue;
      }
      runs.push({ text: t, b: on(rp, "w:b"), i: on(rp, "w:i") });
    }
    return runs;
  };
  const rowHidden = (tr) => {
    const h = flag(kidsNamed(tr, "w:trPr")[0], "w:hidden");
    if (h) hiddenRows++;
    return h && !o.hidden;
  };
  const visit = (nodes) => {
    for (const n of nodes) {
      if (n.tagName === "w:p") {
        const pp = kidsNamed(n, "w:pPr")[0],
          style = pp?.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val") || "",
          before = hiddenRuns,
          runs = runsOf(n);
        if (!runs.length && hiddenRuns > before) continue;
        const hm = style.match(/(?:heading|titre|berschrift|ttulo)\s*(\d)/i),
          item = labelOf(n, style),
          rtl = flag(pp, "w:bidi");
        if (hm || /^(title|titel)$/i.test(style)) {
          if (item?.label && runs.length) runs.unshift({ text: item.label + " " });
          out.push({ type: "h", level: hm ? +hm[1] : 1, runs, rtl });
        } else if (item) out.push({ type: "li", ...item, runs, rtl });
        else if (/list ?bullet/i.test(style)) out.push({ type: "li", runs, rtl });
        else out.push({ type: "p", runs, rtl });
      } else if (n.tagName === "w:tbl") {
        out.push({
          type: "table",
          rows: kidsNamed(n, "w:tr")
            .filter((tr) => !rowHidden(tr))
            .map((tr) => {
              /* a merged cell keeps its place in every row and column it covers, so the cells after it stay under their headings */
              const count = (e, tag) => Math.min(Math.max(0, +(e && kidsNamed(e, tag)[0]?.getAttribute("w:val")) || 0), 1000);
              return [
                ...Array(count(kidsNamed(tr, "w:trPr")[0], "w:gridBefore")).fill(""),
                ...kidsNamed(tr, "w:tc").flatMap((tc) => {
                  const tp = kidsNamed(tc, "w:tcPr")[0],
                    down = tp && kidsNamed(tp, "w:vMerge")[0],
                    text = [...tc.getElementsByTagName("w:p")]
                      .map((p) => {
                        const item = labelOf(p, kidsNamed(p, "w:pPr")[0]?.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val"));
                        return (
                          (item ? item.label + " " : "") +
                          runsOf(p)
                            .map((r) => r.text)
                            .join("")
                        );
                      })
                      .join("\n");
                  return [
                    down && down.getAttribute("w:val") !== "restart" ? ABOVE : text,
                    ...Array(Math.max(0, count(tp, "w:gridSpan") - 1)).fill(LEFT),
                  ];
                }),
              ];
            }),
        });
      } else if (n.tagName === "w:sdt") visit(kidsNamed(n, "w:sdtContent").flatMap((c) => [...c.children]));
    }
  };
  visit([...body.children]);
  if (hiddenRuns) R.hidden.push(plural(hiddenRuns, "piece") + " of hidden text");
  if (hiddenRows) R.hidden.push(plural(hiddenRows, "hidden table row"));
  return out;
}
/* OpenDocument text helpers */
function odText(n) {
  let s = "";
  for (const c of n.childNodes) {
    if (c.nodeType === 3) s += c.nodeValue;
    else if (c.nodeType === 1)
      s +=
        c.tagName === "text:tab"
          ? "    "
          : c.tagName === "text:line-break"
            ? "\n"
            : c.tagName === "text:s"
              ? " ".repeat(Math.min(Math.max(+c.getAttribute("text:c") || 1, 1), 1000))
              : /^(text:note|office:annotation)$/.test(c.tagName) ||
                  /* a slide's page number holds a stand-in such as <number> */
                  (c.tagName === "text:page-number" && /^<[^<>]*>$/.test(c.textContent))
                ? ""
                : odText(c);
  }
  return s;
}
/* repeated cells and rows count in full, so later columns keep their place; collapsed or filtered rows and columns are hidden */
function odTable(t, o = {}, R = convReport(), name = "Table") {
  const rows = [],
    hidCols = new Set(),
    vis = (e) => /^(collapse|filter)$/.test(e.getAttribute("table:visibility") || "");
  let col = 0,
    hiddenRows = 0,
    wide = false,
    full = false;
  const usedHidden = new Set();
  for (const c of t.getElementsByTagName("table:table-column")) {
    const rep = +c.getAttribute("table:number-columns-repeated") || 1;
    if (vis(c)) for (let k = col; k < Math.min(col + rep, SHEET_MAX_COLS); k++) hidCols.add(k);
    col += rep;
  }
  for (const tr of t.getElementsByTagName("table:table-row")) {
    let r = [],
      across = 0;
    for (const c of tr.children) {
      if (!/^table:(covered-)?table-cell$/.test(c.tagName)) continue;
      const text = [...c.getElementsByTagName("text:p")].map(odText).join("\n"),
        covered = o.merged && c.tagName === "table:covered-table-cell",
        rep = +c.getAttribute("table:number-columns-repeated") || 1;
      if (covered) {
        for (let i = 0; i < rep && r.length < SHEET_MAX_COLS; i++) r.push(across-- > 0 ? LEFT : ABOVE);
        continue;
      }
      across = (+c.getAttribute("table:number-columns-spanned") || 1) - 1;
      if (r.length + rep > SHEET_MAX_COLS && text) wide = true;
      if (text) for (let i = 0; i < rep && r.length < SHEET_MAX_COLS; i++) r.push(text);
      else r.length = Math.min(r.length + rep, SHEET_MAX_COLS);
    }
    while (r.length && !r[r.length - 1]) r.pop();
    if (!r.length) continue;
    const rrep = +tr.getAttribute("table:number-rows-repeated") || 1;
    if (vis(tr)) {
      hiddenRows += rrep;
      if (!o.hidden) continue;
    }
    r = Array.from(r, (v) => v ?? "");
    if (hidCols.size) {
      r.forEach((v, i) => {
        if (v && hidCols.has(i)) usedHidden.add(i);
      });
      if (!o.hidden) r = r.filter((_, i) => !hidCols.has(i));
    }
    for (let k = 0; k < rrep; k++) {
      if (R.cells + r.length > TABLE_MAX_CELLS) {
        full = true;
        break;
      }
      R.cells += r.length;
      rows.push(r);
    }
    if (full) break;
  }
  if (hiddenRows) R.hidden.push(`${plural(hiddenRows, "hidden row")} in ${name}`);
  if (usedHidden.size) R.hidden.push(`${plural(usedHidden.size, "hidden column")} in ${name}`);
  if (wide) R.cut.push(`${name}: columns past ${SHEET_MAX_COLS.toLocaleString("en-US")}`);
  if (full)
    R.cut.push(
      `${name}: the rows after row ${rows.length.toLocaleString("en-US")} (more than ${TABLE_MAX_CELLS.toLocaleString("en-US")} cells in all)`,
    );
  return rows;
}
async function odBlocks(zip, kind, o = {}, R = convReport()) {
  const xml = await zip.file("content.xml")?.async("string");
  if (!xml) throw new Error("This does not look like an OpenDocument file.");
  const d = xmlDoc(xml),
    out = [];
  /* a hidden sheet or slide is marked in its automatic style */
  const styleProp = (name, kidTag, attr) => {
    for (const st of d.getElementsByTagName("style:style"))
      if (st.getAttribute("style:name") === name) return st.getElementsByTagName(kidTag)[0]?.getAttribute(attr);
  };
  if (kind === "ods") {
    let hid = 0;
    for (const t of d.getElementsByTagName("table:table")) {
      if (t.parentNode?.tagName !== "office:spreadsheet") continue;
      const name = t.getAttribute("table:name") || "Sheet";
      if (styleProp(t.getAttribute("table:style-name"), "style:table-properties", "table:display") === "false") {
        hid++;
        if (!o.hidden) continue;
      }
      const rows = odTable(t, o, R, name);
      if (rows.length) out.push({ type: "h", level: 2, runs: [{ text: name }] }, { type: "table", rows });
    }
    if (hid) R.hidden.push(plural(hid, "hidden sheet"));
    return out;
  }
  if (kind === "odp") {
    let hid = 0;
    const pages = [...d.getElementsByTagName("draw:page")]
      .map((pg, i) => [pg, i])
      .filter(([pg]) => {
        const h = styleProp(pg.getAttribute("draw:style-name"), "style:drawing-page-properties", "presentation:visibility") === "hidden";
        if (h) hid++;
        return !h || o.hidden;
      });
    if (hid) R.hidden.push(plural(hid, "hidden slide"));
    pages.forEach(([pg, i], k) => {
      if (k) out.push({ type: "break" });
      out.push({ type: "h", level: 2, runs: [{ text: `Slide ${i + 1}` }] });
      /* what stands on the slide, not the notes page kept with it */
      const walk = (e) => {
        if (e.tagName === "presentation:notes") return;
        if (e.tagName === "table:table") {
          const rows = odTable(e, { ...o, merged: true }, R, `slide ${i + 1}`);
          if (rows.length) out.push({ type: "table", rows });
        } else if (e.tagName === "text:p") {
          const t = odText(e);
          if (t.trim()) out.push({ type: "p", runs: [{ text: t }] });
        } else for (const c of e.children) walk(c);
      };
      walk(pg);
    });
    return out;
  }
  const lists = new Map(),
    last = new Map(),
    sx = await zip.file("styles.xml")?.async("string");
  for (const doc of [sx && xmlDoc(sx), d])
    for (const st of doc ? doc.getElementsByTagName("text:list-style") : []) lists.set(st.getAttribute("style:name"), st);
  /* a list with its lists inside: every item is numbered the way its style says */
  const list = (n, depth, style, up) => {
    style = n.getAttribute("text:style-name") || style;
    const L = [...(lists.get(style)?.children || [])].find((x) => +x.getAttribute("text:level") === depth + 1),
      num = L?.tagName === "text:list-level-style-number" && L.getAttribute("style:num-format"),
      goOn = !depth && n.getAttribute("text:continue-numbering") === "true",
      at = [...up, goOn && last.has(style) ? last.get(style) : (+L?.getAttribute("text:start-value") || 1) - 1];
    for (const li of n.children) {
      if (!/^text:list-(item|header)$/.test(li.tagName)) continue;
      const own = li.tagName === "text:list-item";
      if (own) at[depth] = +li.getAttribute("text:start-value") || at[depth] + 1;
      let label = !own ? "" : num ? "" : num === "" ? "" : "\u2022";
      if (own && num)
        label =
          (L.getAttribute("style:num-prefix") || "") +
          at
            .slice(-Math.max(1, +L.getAttribute("text:display-levels") || 1))
            .map((v) => listMark(v, num))
            .join(".") +
          (L.getAttribute("style:num-suffix") || "");
      for (const c of li.children) {
        if (c.tagName === "text:list") list(c, depth + 1, style, at);
        else if (c.tagName === "text:p") {
          out.push({ type: "li", label, depth, runs: [{ text: odText(c) }] });
          label = "";
        } else if (c.tagName === "text:h") {
          visit([c], label);
          label = "";
        }
      }
    }
    if (!depth) last.set(style, at[0]);
  };
  const visit = (nodes, label) => {
    for (const n of nodes) {
      if (n.tagName === "text:h")
        out.push({
          type: "h",
          level: +n.getAttribute("text:outline-level") || 1,
          runs: [{ text: (label && label !== "\u2022" ? label + " " : "") + odText(n) }],
        });
      else if (n.tagName === "text:p") out.push({ type: "p", runs: [{ text: odText(n) }] });
      else if (n.tagName === "text:list") list(n, 0, "", []);
      else if (n.tagName === "table:table")
        out.push({ type: "table", rows: odTable(n, { ...o, merged: true }, R, n.getAttribute("table:name") || "a table") });
      else if (n.tagName === "text:section") visit([...n.children]);
    }
  };
  visit([...(d.getElementsByTagName("office:text")[0]?.children || [])]);
  return out;
}
/* a number cell keeps the digits stored in the file; only one longer than the 15 significant digits Excel shows is rounded to them */
function xlNum(v) {
  if (!/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(v) || v.replace(/^-|[eE].*$|\./g, "").replace(/^0+/, "").length <= 15) return v;
  const p = (+v).toPrecision(15);
  return /e/.test(p) ? v : p.includes(".") ? p.replace(/\.?0+$/, "") : p;
}
/* the formats Excel knows by number; 14 and 22 follow the reader's region there, and are written year first here */
const XL_FORMATS = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  14: "yyyy-mm-dd",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "yyyy-mm-dd h:mm",
  37: "#,##0;(#,##0)",
  38: "#,##0;(#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;(#,##0.00)",
  41: "#,##0;-#,##0;-",
  42: "$#,##0;-$#,##0;-",
  43: "#,##0.00;-#,##0.00;-",
  44: "$#,##0.00;-$#,##0.00;-",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  48: "##0.0E+0",
};
/* A number as Excel shows it. v is the number as the file stores it, code the cell's format. A format this does not know gives the stored number. */
function xlFormat(v, code, old1904 = false) {
  const plain = xlNum(v),
    num = +v;
  if (!code || v === "" || !Number.isFinite(num) || /^general$/i.test(code)) return plain;
  /* up to four parts: positive; negative; zero; text. Each is read into tokens: text in quotes, symbols and the codes themselves */
  const parts = [[]];
  let when = [];
  for (const [t] of code.matchAll(/"[^"]*"?|\\[^]|_[^]|\*[^]|\[[^\]]*\]|general|am\/pm|a\/p|[ymdhs]+|0|#|\?|[^]/gi)) {
    const part = parts[parts.length - 1];
    if (t === ";") parts.push([]);
    else if (t[0] === '"') part.push({ text: t.replace(/"/g, "") });
    else if (t[0] === "\\") part.push({ text: t.slice(1) });
    else if (t[0] === "_") part.push({ text: " " });
    else if (t.length > 1 && t[0] === "*") continue;
    else if (t[0] === "[") {
      const sign = /^\[\$([^-\]]*)(?:-([0-9a-f]+))?\]$/i.exec(t),
        test = /^\[([<>=]+)(-?[\d.]+)\]$/.exec(t);
      if (sign) {
        if (sign[1]) part.push({ text: sign[1] });
        if (sign[2]) part.lang = { 7: "de", 9: "en", 10: "es", 12: "fr", 16: "it", 19: "nl", 22: "pt" }[parseInt(sign[2], 16) & 0x3ff];
      } else if (test) when[parts.length - 1] = [test[1], +test[2]];
      else if (/^\[(h+|m+|s+)\]$/i.test(t)) part.push({ code: t.toLowerCase() });
    } else part.push({ code: t.toLowerCase() });
  }
  const is = ([op, n]) => ({ "<": num < n, "<=": num <= n, ">": num > n, ">=": num >= n, "=": num === n, "<>": num !== n })[op];
  let i = 0;
  if (when.length) {
    i = when.findIndex((w) => w && is(w));
    if (i < 0) i = Math.min(when.length, parts.length - 1);
  } else if (num < 0 && parts.length > 1) i = 1;
  else if (num === 0 && parts.length > 2) i = 2;
  const part = parts[i],
    minus = num < 0 && (i === 0 || when.length) ? "-" : "",
    has = (re) => part.some((t) => t.code && re.test(t.code));
  let out;
  if (has(/^general$/)) out = minus + part.map((t) => t.text ?? (t.code === "general" ? xlNum(v.replace(/^-/, "")) : t.code)).join("");
  else if (has(/^\[?[ymdhs]+\]?$/)) {
    if (num < 0) return plain;
    const frac = part.findIndex((t, k) => t.code === "." && part[k + 1]?.code === "0"),
      digits = frac < 0 ? 0 : part.slice(frac + 1).findIndex((t) => t.code !== "0"),
      places = frac < 0 ? 0 : digits < 0 ? part.length - frac - 1 : digits,
      /* shown to the second it is rounded; otherwise it is cut off, and a hair is added because 14:00 is stored as just under it */
      tick = has(/^\[?s+\]?$/) ? Math.round(num * 86400 * 10 ** places) : Math.floor(num * 86400 + 0.001),
      secs = Math.floor(tick / 10 ** places),
      /* Excel counts days from 1900 as if that had been a leap year */
      day = Math.floor(secs / 86400) + (old1904 ? 1462 : 0),
      date = new Date(Date.UTC(1899, 11, day < 60 ? 31 : 30) + day * 864e5),
      half = has(/^(am\/pm|a\/p)$/),
      hour = Math.floor(secs / 3600) % 24,
      lang = part.lang || document.documentElement.lang || "en",
      word = (opts) => date.toLocaleDateString(lang, { ...opts, timeZone: "UTC" }),
      two = (n, t) => String(n).padStart(Math.min(2, t.length), "0");
    if (day > 2958465 + (old1904 ? 1462 : 0)) return plain;
    /* m is a minute after hours or before seconds, and a month otherwise */
    const near = (k, step) => {
      for (k += step; part[k]; k += step) if (/^\[?[ymdhs]+\]?$/.test(part[k].code || "")) return part[k].code;
      return "";
    };
    out = part
      .map((t, k) => {
        const c = t.code;
        if (c == null) return t.text;
        if (frac >= 0 && k > frac && k <= frac + places) return "";
        if (k === frac) return "." + String(tick % 10 ** places).padStart(places, "0");
        if (/^y+$/.test(c)) return c.length > 2 ? String(date.getUTCFullYear()) : String(date.getUTCFullYear()).slice(-2);
        if (/^m+$/.test(c)) {
          if (c.length < 3 && (/h/.test(near(k, -1)) || /s/.test(near(k, 1)))) return two(Math.floor(secs / 60) % 60, c);
          return c.length < 3
            ? two(date.getUTCMonth() + 1, c)
            : c.length === 5
              ? word({ month: "narrow" })
              : word({ month: c.length === 3 ? "short" : "long" });
        }
        if (/^d+$/.test(c)) return c.length < 3 ? two(date.getUTCDate(), c) : word({ weekday: c.length === 3 ? "short" : "long" });
        if (/^h+$/.test(c)) return two(half ? hour % 12 || 12 : hour, c);
        if (/^s+$/.test(c)) return two(secs % 60, c);
        if (c[0] === "[") return String(Math.floor(secs / { h: 3600, m: 60, s: 1 }[c[1]])).padStart(c.length - 2, "0");
        if (c === "am/pm") return hour < 12 ? "AM" : "PM";
        if (c === "a/p") return hour < 12 ? "A" : "P";
        return c;
      })
      .join("");
  } else {
    const slots = part.flatMap((t, k) => (/^[0#?]$/.test(t.code || "") ? [k] : []));
    if (!slots.length)
      return (
        part
          .map((t) => t.text ?? (t.code === "@" ? plain : t.code))
          .join("")
          .trim() || plain
      );
    /* a fraction such as # ?/? */
    if (part.some((t, k) => t.code === "/" && k > slots[0])) return plain;
    const first = slots[0],
      end = slots[slots.length - 1],
      dot = part.findIndex((t, k) => t.code === "." && k >= first - 1),
      sci = part.findIndex((t) => t.code === "e"),
      stop = sci < 0 ? end : slots.filter((k) => k < sci).pop(),
      ints = slots.filter((k) => (dot < 0 || k < dot) && k <= stop),
      decs = dot < 0 ? [] : slots.filter((k) => k > dot && k <= stop),
      commas = part.flatMap((t, k) => (t.code === "," ? [k] : [])),
      percent = part.filter((t) => t.code === "%").length,
      lastInt = ints.length ? ints[ints.length - 1] : dot;
    let n = Math.abs(+Math.abs(num).toPrecision(15)),
      exp = 0;
    /* commas after the last digit divide by a thousand each */
    const thin = commas.filter(
        (k) => k > (decs.length ? decs[decs.length - 1] : lastInt) && !part.slice(lastInt + 1, k).some((t) => t.text != null),
      ).length,
      group = commas.some((k) => k > first && k < lastInt);
    const shift = (x, e) => {
      const [a, b = 0] = String(x).split("e");
      return +`${a}e${+b + e}`;
    };
    n = shift(n, 2 * percent - 3 * thin);
    if (sci >= 0 && n) {
      const step = Math.max(1, ints.length);
      exp = Math.floor(Math.log10(n));
      exp -= step > 1 ? ((exp % step) + step) % step : 0;
      n = shift(n, -exp);
    }
    /* half goes up, on the decimal digits rather than on the binary number behind them */
    const round = (x) => shift(Math.round(shift(x, decs.length)), -decs.length);
    n = round(n);
    if (sci >= 0 && n >= 10 ** Math.max(1, ints.length)) {
      n = round(shift(n, -Math.max(1, ints.length)));
      exp += Math.max(1, ints.length);
    }
    if (n >= 1e21) return plain;
    let [whole, tail = ""] = n.toFixed(decs.length).split(".");
    const need = ints.filter((k) => part[k].code === "0").length;
    whole = whole.replace(/^0+/, "").padStart(need, "0");
    while (tail.length && tail.endsWith("0") && part[decs[tail.length - 1]].code !== "0") tail = tail.slice(0, -1);
    /* digits with something between them, as in a telephone number: 000-0000 */
    const broken = part.slice(ints[0] ?? 0, lastInt + 1).some((t) => t.text != null || !/^[0#?,]$/.test(t.code));
    const gap = (s) => (group ? s.replace(/\B(?=(\d{3})+$)/g, ",") : s);
    let left = [...whole];
    out =
      (n || exp ? minus : "") +
      part
        .map((t, k) => {
          if (t.text != null) return t.text;
          if (ints.includes(k)) {
            if (!broken) return k === ints[0] ? gap(whole) : "";
            const later = ints.filter((x) => x > k).length;
            return left.splice(0, Math.max(0, left.length - later)).join("");
          }
          if (k === dot) return (ints.length ? "" : whole) + (tail || decs.some((d) => part[d].code === "0") ? "." : "") + tail;
          if (decs.includes(k)) return "";
          if (k === sci) return "E";
          if (sci >= 0 && k > sci) {
            const es = slots.filter((x) => x > sci);
            if (/^[+-]$/.test(t.code) && k === sci + 1) return exp < 0 ? "-" : t.code === "+" ? "+" : "";
            return k === es[0] ? String(Math.abs(exp)).padStart(es.length, "0") : "";
          }
          return t.code === "," ? "" : t.code;
        })
        .join("");
  }
  out = out.replace(/\s+/g, " ").trim();
  /* a format that hides the number would leave an empty cell nobody was told about */
  return out || plain;
}
const zipPath = (base, target) => {
  if (target.startsWith("/")) return target.slice(1);
  const out = base.split("/").slice(0, -1);
  for (const s of target.split("/")) s === ".." ? out.pop() : s !== "." && out.push(s);
  return out.join("/");
};
async function zipRels(zip, part) {
  const rels = {},
    p = zipPath(part, "_rels/" + part.split("/").pop() + ".rels"),
    x = await zip.file(p)?.async("string");
  if (x)
    for (const r of xmlDoc(x).getElementsByTagName("Relationship"))
      rels[r.getAttribute("Id")] = zipPath(part, r.getAttribute("Target") || "");
  return rels;
}
async function xlsxBlocks(zip, o = {}, R = convReport()) {
  const read = async (p) => (await zip.file(p)?.async("string")) || "";
  const wb = await read("xl/workbook.xml");
  if (!wb) throw new Error("This does not look like an Excel .xlsx file.");
  const shared = [...xmlDoc((await read("xl/sharedStrings.xml")) || "<sst/>").getElementsByTagName("si")].map((si) =>
    [...si.getElementsByTagName("t")]
      .filter((t) => t.parentNode?.tagName !== "rPh")
      .map((t) => t.textContent)
      .join(""),
  );
  const rels = await zipRels(zip, "xl/workbook.xml"),
    on = (v) => v === "1" || v === "true",
    book = xmlDoc(wb),
    old1904 = on(book.getElementsByTagName("workbookPr")[0]?.getAttribute("date1904")),
    looks = xmlDoc((await read("xl/styles.xml")) || "<styleSheet/>"),
    own = new Map([...looks.getElementsByTagName("numFmt")].map((f) => [f.getAttribute("numFmtId"), f.getAttribute("formatCode")])),
    xfs = looks.getElementsByTagName("cellXfs")[0],
    /* the number format of each cell style */
    codes = (xfs ? kidsNamed(xfs, "xf") : []).map((x) => own.get(x.getAttribute("numFmtId")) ?? XL_FORMATS[x.getAttribute("numFmtId")]);
  const out = [];
  let hidSheets = 0;
  for (const s of book.getElementsByTagName("sheet")) {
    const target = rels[s.getAttribute("r:id")],
      name = s.getAttribute("name") || "Sheet";
    if (!target) continue;
    if (/^(hidden|veryHidden)$/.test(s.getAttribute("state") || "")) {
      hidSheets++;
      if (!o.hidden) continue;
    }
    const xml = await read(target);
    if (!xml) continue;
    const d = xmlDoc(xml),
      hidCols = new Set(),
      usedHidden = new Set(),
      rows = [];
    let hidRows = 0,
      wide = false,
      full = false;
    for (const c of d.getElementsByTagName("col"))
      if (on(c.getAttribute("hidden")))
        for (let k = +c.getAttribute("min") || 1; k <= Math.min(+c.getAttribute("max") || 0, SHEET_MAX_COLS); k++) hidCols.add(k - 1);
    for (const row of d.getElementsByTagName("row")) {
      let r = [];
      for (const c of row.getElementsByTagName("c")) {
        const letters = (c.getAttribute("r") || "").replace(/\d/g, "");
        let ci = 0;
        for (const ch of letters) ci = ci * 26 + ch.charCodeAt(0) - 64;
        if (!letters) ci = r.length + 1;
        const t = c.getAttribute("t"),
          vEl = c.getElementsByTagName("v")[0],
          v = vEl?.textContent ?? "",
          f = c.getElementsByTagName("f")[0];
        let val;
        if (f && !vEl && t !== "inlineStr") {
          val = "(not calculated)";
          R.uncalc++;
        } else
          val =
            t === "s"
              ? (shared[+v] ?? "")
              : t === "inlineStr"
                ? [...c.getElementsByTagName("t")]
                    .filter((x) => x.parentNode?.tagName !== "rPh")
                    .map((x) => x.textContent)
                    .join("")
                : t === "b"
                  ? v === "1"
                    ? "TRUE"
                    : "FALSE"
                  : !t || t === "n"
                    ? xlFormat(v, codes[+c.getAttribute("s") || 0], old1904)
                    : v;
        if (ci > SHEET_MAX_COLS) {
          if (val) wide = true;
          continue;
        }
        if (ci > 0) r[ci - 1] = val;
      }
      if (!r.some((v) => v)) continue;
      if (on(row.getAttribute("hidden"))) {
        hidRows++;
        if (!o.hidden) continue;
      }
      r = Array.from(r, (v) => v ?? "");
      if (hidCols.size) {
        r.forEach((v, i) => {
          if (v && hidCols.has(i)) usedHidden.add(i);
        });
        if (!o.hidden) r = r.filter((_, i) => !hidCols.has(i));
      }
      if (R.cells + r.length > TABLE_MAX_CELLS) {
        full = true;
        break;
      }
      R.cells += r.length;
      rows.push(r);
    }
    if (hidRows) R.hidden.push(`${plural(hidRows, "hidden row")} in ${name}`);
    if (usedHidden.size) R.hidden.push(`${plural(usedHidden.size, "hidden column")} in ${name}`);
    if (wide) R.cut.push(`${name}: columns past ${SHEET_MAX_COLS.toLocaleString("en-US")}`);
    if (full)
      R.cut.push(
        `${name}: the rows after row ${rows.length.toLocaleString("en-US")} (more than ${TABLE_MAX_CELLS.toLocaleString("en-US")} cells in all)`,
      );
    if (rows.length) out.push({ type: "h", level: 2, runs: [{ text: name }] }, { type: "table", rows });
  }
  if (hidSheets) R.hidden.push(plural(hidSheets, "hidden sheet"));
  return out;
}
/* slides in the order presentation.xml lists them; a slide part it does not list is not part of the deck */
async function pptxBlocks(zip, o = {}, R = convReport()) {
  let names;
  const pres = await zip.file("ppt/presentation.xml")?.async("string");
  if (pres) {
    const rels = await zipRels(zip, "ppt/presentation.xml");
    names = [...xmlDoc(pres).getElementsByTagName("p:sldId")].map((e) => rels[e.getAttribute("r:id")]).filter((n) => n && zip.file(n));
  } else
    names = Object.keys(zip.files)
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
  if (!names.length) throw new Error("This does not look like a PowerPoint .pptx file.");
  const out = [];
  let hid = 0,
    k = 0;
  for (const [i, n] of names.entries()) {
    const d = xmlDoc(await zip.file(n).async("string"));
    if (d.documentElement.hasAttribute("show") && !xmlOn(d.documentElement, "show")) {
      hid++;
      if (!o.hidden) continue;
    }
    if (k++) out.push({ type: "break" });
    let titled = false;
    const body = [];
    const textOf = (p) =>
      [...p.children]
        .map((c) =>
          c.tagName === "a:r" || c.tagName === "a:fld"
            ? c.getElementsByTagName("a:t")[0]?.textContent || ""
            : c.tagName === "a:br"
              ? "\n"
              : "",
        )
        .join("");
    /* shapes and tables in the order the slide lists them, groups included */
    for (const sp of d.getElementsByTagName("*")) {
      if (sp.tagName === "a:tbl") {
        const rows = kidsNamed(sp, "a:tr").map((tr) =>
          kidsNamed(tr, "a:tc").map((tc) =>
            xmlOn(tc, "hMerge") && tc.hasAttribute("hMerge")
              ? LEFT
              : xmlOn(tc, "vMerge") && tc.hasAttribute("vMerge")
                ? ABOVE
                : [...tc.getElementsByTagName("a:p")].map(textOf).join("\n"),
          ),
        );
        if (rows.length) body.push({ type: "table", rows });
        continue;
      }
      if (sp.tagName !== "p:sp") continue;
      const isTitle = /title/i.test(sp.getElementsByTagName("p:ph")[0]?.getAttribute("type") || "");
      for (const p of sp.getElementsByTagName("a:p")) {
        const t = textOf(p);
        if (!t.trim()) continue;
        if (isTitle && !titled) {
          out.push({ type: "h", level: 2, runs: [{ text: t }] });
          titled = true;
        } else body.push({ type: "li", runs: [{ text: t }] });
      }
    }
    if (!titled) out.push({ type: "h", level: 2, runs: [{ text: `Slide ${i + 1}` }] });
    out.push(...body);
  }
  if (hid) R.hidden.push(plural(hid, "hidden slide"));
  return out;
}
async function epubBlocks(zip) {
  const cont = await zip.file("META-INF/container.xml")?.async("string");
  if (!cont) throw new Error("This does not look like an EPUB file.");
  const opfPath = xmlDoc(cont).getElementsByTagName("rootfile")[0]?.getAttribute("full-path");
  const opfFile = opfPath && zip.file(opfPath);
  if (!opfFile) throw new Error("This EPUB file is missing its package manifest.");
  const opf = xmlDoc(await opfFile.async("string"));
  const dir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "",
    items = {};
  for (const it of opf.getElementsByTagName("item")) items[it.getAttribute("id")] = it.getAttribute("href");
  const out = [];
  for (const ref of opf.getElementsByTagName("itemref")) {
    const href = items[ref.getAttribute("idref")];
    if (!href) continue;
    let rel;
    try {
      rel = decodeURIComponent(href.split("#")[0]);
    } catch {
      throw new Error("This EPUB file has a damaged chapter link.");
    }
    const f = zip.file(zipPath(opfPath, rel)) || zip.file(dir + rel);
    if (!f) continue;
    const d = new DOMParser().parseFromString(await f.async("string"), "text/html"),
      bl = domToBlocks(d.body);
    if (bl.length) {
      if (out.length) out.push({ type: "break" });
      out.push(...bl);
    }
  }
  return out;
}
/* zip-bomb guard: cap entry count and inflated bytes, shared across nested archives */
const ZIP_MAX_BYTES = 200 * 1024 * 1024,
  ZIP_MAX_ENTRIES = 5000;
function guardZip(zip, name, budget) {
  const files = Object.values(zip.files);
  const sizes = files.map((f) => f._data?.uncompressedSize ?? 0);
  if (sizes.some((n) => !Number.isSafeInteger(n) || n < 0)) throw new Error(`${name} could not be opened. The file may be damaged.`);
  const total = sizes.reduce((t, n) => t + n, 0);
  if (files.length > budget.entries || total > budget.bytes)
    throw Object.assign(
      new Error(
        `${name} unpacks to more than ${ZIP_MAX_BYTES / 1048576} MB or ${ZIP_MAX_ENTRIES} files, which is too large to convert here.`,
      ),
      { tooLarge: true },
    );
  budget.entries -= files.length;
  budget.bytes -= total;
  for (const f of files) {
    const cap = f._data?.uncompressedSize ?? 0;
    f.async = (type) =>
      new Promise((res, rej) => {
        const parts = [];
        let n = 0,
          done = false;
        const st = f.internalStream("uint8array");
        st.on("data", (c) => {
          if (done) return;
          n += c.length;
          if (n > cap) {
            done = true;
            st.pause();
            rej(new Error(`${name} could not be opened. The file may be damaged.`));
          } else parts.push(c);
        })
          .on("error", (e) => {
            if (!done) {
              done = true;
              rej(e);
            }
          })
          .on("end", () => {
            if (done) return;
            done = true;
            const u = new Uint8Array(n);
            let o = 0;
            for (const p of parts) {
              u.set(p, o);
              o += p.length;
            }
            res(type === "string" ? new TextDecoder().decode(u) : u);
          })
          .resume();
      });
  }
  return zip;
}
const TOPDF_EXT = ["docx", "hwpx", "odt", "rtf", "txt", "md", "csv", "tsv", "html", "htm", "xlsx", "ods", "pptx", "odp", "epub", "zip"];
/* any supported file -> PDF bytes */
async function anyToPdf(name, bytes, o = {}, budget = { bytes: ZIP_MAX_BYTES, entries: ZIP_MAX_ENTRIES }) {
  const ext = extOf(name),
    file = () => new File([bytes], name);
  if (ext === "pdf") return bytes;
  if (IMG_EXT.test(ext)) return await imageToPdf(file());
  if (/^(doc|xls|ppt)$/.test(ext)) throw new Error(`${name}: old binary Office files cannot be read here. Save it as .${ext}x first.`);
  const R = o.report || (o.report = convReport());
  if (ext === "indd") return await inddToPdf(bytes, name, R);
  if (/^(pages|numbers|key)$/.test(ext)) {
    let zip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new Error(`${name} could not be opened. The file may be damaged.`);
    }
    guardZip(zip, name, budget);
    const pv = Object.keys(zip.files).find((n) => /(^|\/)QuickLook\/Preview\.pdf$/i.test(n));
    if (pv) return await zip.files[pv].async("uint8array");
    const jp = Object.keys(zip.files).find((n) => /(^|\/)preview\.jpe?g$/i.test(n));
    if (jp) return await imageToPdf(new File([await zip.files[jp].async("uint8array")], "preview.jpg", { type: "image/jpeg" }));
    throw new Error(`${name} holds no preview to convert. Export it to PDF from its own app.`);
  }
  let blocks,
    land = o.land;
  if (ext === "hwp") blocks = await hwpBlocks(bytes, name);
  else if (ext === "txt" || ext === "md") blocks = txtBlocks(decodeText(bytes));
  else if (ext === "csv" || ext === "tsv") {
    blocks = [{ type: "table", rows: parseCsv(decodeText(bytes)) }];
    land ??= blocks[0].rows[0]?.length > 6;
  } else if (ext === "html" || ext === "htm") blocks = domToBlocks(new DOMParser().parseFromString(decodeText(bytes), "text/html").body);
  else if (ext === "rtf") blocks = txtBlocks(rtfText(new TextDecoder("latin1").decode(bytes))).map((b) => ({ ...b, tight: false }));
  else if (TOPDF_EXT.includes(ext)) {
    let zip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new Error(`${name} could not be opened. The file may be damaged.`);
    }
    guardZip(zip, name, budget);
    if (ext === "docx") blocks = await docxBlocks(zip, o, R);
    else if (ext === "hwpx") blocks = await hwpxBlocks(zip, name);
    else if (ext === "xlsx") {
      blocks = await xlsxBlocks(zip, o, R);
      land ??= true;
    } else if (ext === "pptx") {
      blocks = await pptxBlocks(zip, o, R);
      land ??= true;
    } else if (ext === "epub") blocks = await epubBlocks(zip);
    else if (ext === "zip") {
      /* files that cannot be converted are listed in o.skipped (name and reason) so the result can say the PDF is partial */
      const out = await PDFDocument.create(),
        skipped = [];
      let n = 0;
      for (const en of Object.keys(zip.files).sort()) {
        const f = zip.files[en];
        if (f.dir || /(^|\/)(\.|__MACOSX)/.test(en)) continue;
        if (extOf(en) === "zip") {
          skipped.push({ name: en, why: "a ZIP inside the ZIP is not opened" });
          continue;
        }
        try {
          const d = await loadDoc(await anyToPdf(en.split("/").pop(), await f.async("uint8array"), { ...o, skipped: undefined }, budget));
          await appendPages(out, d);
          n++;
        } catch (e) {
          if (e.tooLarge) throw e;
          console.warn("skipped", en, e);
          skipped.push({ name: en, why: e?.message || String(e) });
        }
      }
      if (!n)
        throw new Error(
          `${name} holds no file that can be converted.` +
            (skipped.length ? ` ${skipped.map((x) => `${x.name}: ${x.why}`).join(" ")}` : ""),
        );
      o.skipped?.push(...skipped.map((x) => ({ ...x, zip: name })));
      return await out.save();
    } else blocks = await odBlocks(zip, ext, o, R);
  } else throw new Error(`${name}: .${ext || "?"} files cannot be converted here.`);
  if (!blocks.length) blocks = [{ type: "p", runs: [{ text: "(This file has no text.)" }] }];
  return await blocksToPdf(blocks, {
    ...o,
    report: R,
    land: !!land,
    kr: /^hwpx?$/.test(ext) || blocks.some((b) => HANGUL_RE.test(blockText(b))),
  });
}
