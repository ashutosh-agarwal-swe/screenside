/* ---------- bookmarks editor ---------- */
const outlineToText = (items, depth = 0) =>
  items
    .map(
      (b) =>
        `${"  ".repeat(depth)}${b.title.replace(/\|/g, "/")}${b.page == null ? "" : ` | ${b.page + 1}`}\n${outlineToText(b.kids, depth + 1)}`,
    )
    .join("");
/* one bookmark per line, "Title | page", two spaces deeper for each level */
function textToOutline(text, pages) {
  const top = [],
    path = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const at = `Line ${i + 1}`,
      m = /^(\s*)(.*?)\s*\|\s*(\d+)\s*$/.exec(raw.replace(/\t/g, "  "));
    if (!m || !m[2]) throw new Error(`${at} needs a title, a | and a page number, like this: Introduction | 3`);
    const page = +m[3],
      depth = Math.floor(m[1].length / 2);
    if (page < 1 || page > pages)
      throw new Error(`${at} points to page ${page}, but this file has ${pages} page${pages === 1 ? "" : "s"}.`);
    if (depth > path.length)
      throw new Error(`${at} is set in too far. A line can be only one level (two spaces) deeper than the line above it.`);
    const b = { title: cleanText(m[2]), page: page - 1, view: null, open: depth === 0, kids: [] };
    (depth ? path[depth - 1].kids : top).push(b);
    path.length = depth;
    path.push(b);
  });
  return top;
}
/* headings are lines set clearly larger than the body text; up to three sizes become three levels */
async function guessOutline(js, progress) {
  const found = [],
    tally = new Map(),
    n = Math.min(js.numPages, 400);
  for (let i = 1; i <= n; i++) {
    progress?.(`Looking for headings, page ${i} of ${n}…`);
    for (const L of (await pageLines(js, i, { columns: true })).lines) {
      const size = Math.round(L.size * 2) / 2;
      tally.set(size, (tally.get(size) || 0) + L.text.length);
      if (L.text.length <= 120 && /\p{L}/u.test(L.text)) found.push({ size, text: L.text, page: i });
    }
  }
  const body = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] || 11;
  const heads = found.filter((x) => x.size >= body * 1.2).slice(0, 500),
    sizes = [...new Set(heads.map((x) => x.size))].sort((a, b) => b - a).slice(0, 3);
  let prev = -1;
  return heads
    .filter((x) => sizes.includes(x.size))
    .map((x) => {
      prev = Math.min(sizes.indexOf(x.size), prev + 1);
      return `${"  ".repeat(prev)}${x.text.replace(/\|/g, "/")} | ${x.page}`;
    })
    .join("\n");
}
tool({
  id: "bookmarks",
  name: "Edit PDF Bookmarks",
  cat: "edit",
  icon: "form",
  keys: "outline table of contents toc chapters navigation headings",
  desc: "Add, rename, reorder or remove the bookmarks readers show beside the pages, or make them from the headings.",
  note: "If the file has no bookmarks yet, the box starts with the headings found by text size. Check them before you save.",
  accept: ["pdf"],
  verb: "Save bookmarks",
  async prepare([f], opts) {
    const have = readOutline(f.doc);
    let text = outlineToText(have).trimEnd(),
      from = `The ${plural(f.doc.getPageCount(), "page")} already had these bookmarks.`;
    if (!have.length) {
      text = await withJs(f.bytes, (js) => guessOutline(js));
      from = text
        ? "No bookmarks yet. These were made from the headings."
        : "No bookmarks yet, and no headings were found. Write your own.";
    }
    opts.text = text;
    return [
      { type: "info", label: from },
      {
        id: "text",
        label: "Bookmarks",
        type: "textarea",
        default: text,
        wide: true,
        rows: 14,
        placeholder: "Introduction | 1\n  Background | 2\nResults | 5",
        hint: "One per line: title, then | and the page number. Start a line with two spaces to put it under the one above. Empty the box to remove all bookmarks.",
      },
      { id: "show", label: "Show the bookmarks when the file is opened", type: "check", default: true, wide: true },
    ];
  },
  async run({ files: [f], opts: o }) {
    const doc = await freshDoc(f),
      n = writeOutline(doc, textToOutline(o.text || "", f.pages)),
      mode = PDFName.of("PageMode");
    if (n && o.show !== false) doc.catalog.set(mode, PDFName.of("UseOutlines"));
    else if (doc.catalog.lookup(mode) === PDFName.of("UseOutlines")) doc.catalog.delete(mode);
    return { files: [one(f, "-bookmarks", await doc.save())], note: n ? `Saved ${plural(n, "bookmark")}` : "Removed all bookmarks" };
  },
});

/* ---------- blank pages and margins: both look at what is on the rendered page ---------- */
/* the box around everything that differs from the page's own background, as shares of its size, and how much of it is inked */
function inkOf(cv, level = 40) {
  const w = cv.width,
    hh = cv.height,
    d = cv.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, hh).data,
    hist = new Uint32Array(256),
    lum = new Uint8Array(w * hh);
  for (let i = 0, k = 0; i < d.length; i += 4, k++) hist[(lum[k] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8)]++;
  let bg = 0;
  for (let v = 1; v < 256; v++) if (hist[v] > hist[bg]) bg = v;
  let x0 = w,
    y0 = hh,
    x1 = -1,
    y1 = -1,
    n = 0;
  for (let y = 0; y < hh; y++)
    for (let x = 0; x < w; x++)
      if (Math.abs(lum[y * w + x] - bg) > level) {
        n++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return { share: n / (w * hh), box: x1 < 0 ? null : { x0: x0 / w, y0: y0 / hh, x1: (x1 + 1) / w, y1: (y1 + 1) / hh } };
}
tool({
  id: "remove-blank",
  name: "Remove Blank Pages",
  cat: "org",
  icon: "white",
  keys: "empty pages delete scan separator",
  desc: "Find the empty pages in a document or scan and take them out.",
  note: "The result lists every page that was removed. A page with any text on it is never treated as blank.",
  accept: ["pdf"],
  verb: "Remove blank pages",
  options: [
    {
      id: "how",
      label: "What counts as blank",
      type: "select",
      default: "normal",
      choices: [
        ["strict", "Completely empty"],
        ["normal", "Empty, allowing for a few specks"],
        ["scan", "Empty scan, with dust and faint show-through"],
      ],
    },
  ],
  async run({ files: [f], opts: o, progress }) {
    const [share, level] = { strict: [0, 12], normal: [0.0004, 40], scan: [0.004, 80] }[o.how],
      gone = [];
    await withJs(f.bytes, async (js) => {
      for (let i = 1; i <= js.numPages; i++) {
        progress(`Looking at page ${i} of ${js.numPages}…`);
        if ((await (await js.getPage(i)).getTextContent()).items.some((t) => t.str.trim())) continue;
        const { cv } = await renderPage(js, i, { maxSide: 700 });
        if (inkOf(cv, level).share <= share) gone.push(i - 1);
        cv.width = cv.height = 0;
      }
    });
    if (!gone.length)
      throw new Error(
        "No blank pages were found, so there is nothing to remove." + (o.how === "scan" ? "" : " For a scan, try the last setting."),
      );
    if (gone.length === f.pages) throw new Error("Every page looks blank, so nothing was removed.");
    const keep = [...Array(f.pages).keys()].filter((i) => !gone.includes(i));
    return {
      files: [one(f, "-no-blanks", await subsetPdf(f.doc, keep))],
      note: `Removed ${plural(gone.length, "blank page")} (${gone.map((i) => i + 1).join(", ")}) and kept ${keep.length}`,
    };
  },
});
tool({
  id: "trim-margins",
  name: "Trim PDF Margins",
  cat: "edit",
  icon: "crop",
  keys: "crop white space border auto crop ereader kindle",
  desc: "Cut away the empty space around the content, so pages read larger on a phone, tablet or e-reader.",
  note: "Like Crop PDF, this changes only the visible area. What lies outside it stays in the file. To remove content for good, use Redact PDF.",
  accept: ["pdf"],
  verb: "Trim margins",
  options: [
    {
      id: "keep",
      label: "Margin to leave",
      type: "range",
      min: 0,
      max: 72,
      step: 3,
      default: 12,
      fmt: (v) => `${Math.round((v / 72) * 25.4)} mm`,
    },
    {
      id: "same",
      label: "Same cut on every page",
      type: "check",
      default: true,
      wide: true,
      hint: "Keeps the text in the same place from page to page. Untick to fit each page on its own.",
    },
    optPages("Pages to trim"),
  ],
  async run({ files: [f], opts: o, progress }) {
    const doc = await freshDoc(f),
      idx = [...new Set(parseRanges(o.pages, f.pages))],
      boxes = new Map();
    await withJs(f.bytes, async (js) => {
      for (const i of idx) {
        progress(`Measuring page ${i + 1}${nth(idx, i)}…`);
        const { cv } = await renderPage(js, i + 1, { maxSide: 1000 }),
          { box } = inkOf(cv, 24);
        cv.width = cv.height = 0;
        if (box) boxes.set(i, box);
      }
    });
    if (!boxes.size) throw new Error("These pages look empty, so there is no content to trim to.");
    if (o.same) {
      const all = [...boxes.values()],
        u = {
          x0: Math.min(...all.map((b) => b.x0)),
          y0: Math.min(...all.map((b) => b.y0)),
          x1: Math.max(...all.map((b) => b.x1)),
          y1: Math.max(...all.map((b) => b.y1)),
        };
      for (const i of idx) boxes.set(i, u);
    }
    let cut = 0;
    for (const [i, b] of boxes) {
      const page = doc.getPage(i),
        v = viewInfo(page),
        x0 = Math.max(0, b.x0 * v.W - o.keep),
        x1 = Math.min(v.W, b.x1 * v.W + o.keep),
        top = Math.max(0, b.y0 * v.H - o.keep),
        bottom = Math.min(v.H, b.y1 * v.H + o.keep);
      if (x1 - x0 < 10 || bottom - top < 10 || (v.W - (x1 - x0) < 1 && v.H - (bottom - top) < 1)) continue;
      const [ax, ay] = viewToPdf(v, x0, v.H - top),
        [bx, by] = viewToPdf(v, x1, v.H - bottom),
        r = [Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)];
      page.setCropBox(...r);
      page.setMediaBox(...r);
      cut++;
    }
    if (!cut) throw new Error("The content already reaches the edges of the page, so there is no margin to trim.");
    return { files: [one(f, "-trimmed-margins", await doc.save())], note: `Trimmed ${plural(cut, "page")}` };
  },
});

/* ---------- one PDF on top of, or behind, another; a picture on every page ---------- */
/* paints a page of another file into this one. Behind means first in the page's content, so everything already there covers it. */
async function underOrOver(doc, page, ep, { behind, opacity, box }) {
  await ep.embed();
  const v = viewInfo(page),
    k = Math.min(box.w / ep.width, box.h / ep.height),
    N = PDFName.of,
    x = box.x + (box.w - ep.width * k) / 2,
    y = box.y + (box.h - ep.height * k) / 2,
    ops = [pushGraphicsState()];
  page.node.normalize();
  if (opacity < 1)
    ops.push(PL.setGraphicsState(page.node.newExtGState("GS", doc.context.obj({ Type: "ExtGState", ca: opacity, CA: opacity }))));
  ops.push(
    concatTransformationMatrix(...viewMatrix(v)),
    concatTransformationMatrix(k, 0, 0, k, x, y),
    PL.drawObject(page.node.newXObject("Layer", ep.ref)),
    popGraphicsState(),
  );
  const ctx = doc.context,
    add = (list) => ctx.register(ctx.contentStream(list)),
    was = page.node.lookup(N("Contents")),
    old = was instanceof PDFArray ? was.asArray() : [];
  /* what was there is wrapped, so a scale or colour it left switched on does not reach the new layer */
  page.node.set(
    N("Contents"),
    ctx.obj(behind ? [add(ops), ...old] : [add([pushGraphicsState()]), ...old, add([popGraphicsState(), ...ops])]),
  );
}
tool({
  id: "overlay",
  name: "Overlay PDFs",
  cat: "edit",
  icon: "layers",
  keys: "letterhead background stationery template combine superimpose stamp",
  desc: "Lay one PDF over or behind another: put letters on letterhead, or a form template under filled-in text.",
  note: "Add the main document first and the overlay second. Use the arrows to swap them. A page with a solid white background hides anything placed behind it.",
  accept: ["pdf"],
  multi: true,
  min: 2,
  listTitle: "Main document first, then the overlay",
  verb: "Overlay",
  options: [
    {
      id: "where",
      label: "Place the overlay",
      type: "select",
      default: "behind",
      choices: [
        ["behind", "Behind the main document"],
        ["front", "In front of the main document"],
      ],
    },
    {
      id: "use",
      label: "Which overlay page goes where",
      type: "select",
      default: "last",
      choices: [
        ["first", "Its first page on every page"],
        ["last", "Page by page, then repeat its last page"],
        ["loop", "Page by page, then start again"],
        ["once", "Page by page, once"],
      ],
    },
    { id: "op", label: "Overlay strength", type: "range", min: 10, max: 100, step: 5, default: 100, fmt: (v) => v + "%" },
  ],
  async run({ files, opts: o, progress }) {
    if (files.length !== 2) throw new Error("Keep exactly two files: the main document first and the overlay second.");
    const [A, B] = files,
      doc = await freshDoc(A),
      top = await freshDoc(B),
      emb = new Map();
    let n = 0;
    for (let i = 0; i < A.pages; i++) {
      const j = o.use === "first" ? 0 : o.use === "loop" ? i % B.pages : o.use === "last" ? Math.min(i, B.pages - 1) : i;
      if (j >= B.pages) break;
      progress(`Page ${i + 1} of ${A.pages}…`);
      if (!emb.has(j)) emb.set(j, await embedPage(doc, top.getPage(j)));
      const page = doc.getPage(i),
        v = viewInfo(page);
      await underOrOver(doc, page, emb.get(j), { behind: o.where === "behind", opacity: o.op / 100, box: { x: 0, y: 0, w: v.W, h: v.H } });
      n++;
    }
    return { files: [one(A, "-overlay", await doc.save())], note: `Placed the overlay on ${plural(n, "page")}` };
  },
});
tool({
  id: "add-logo",
  name: "Add a Logo or Picture",
  cat: "edit",
  icon: "image",
  keys: "image watermark stamp letterhead brand",
  desc: "Put a logo, stamp or picture on every page, in a corner or across the middle.",
  note: "Add one PDF and one picture, in either order. A PNG with a see-through background works best for a logo.",
  accept: ["pdf", "image"],
  multi: true,
  min: 2,
  listTitle: "One PDF and one picture",
  verb: "Add the picture",
  options: [
    {
      id: "pos",
      label: "Position",
      type: "select",
      default: "tr",
      choices: [
        ["tl", "Top left"],
        ["tc", "Top centre"],
        ["tr", "Top right"],
        ["mc", "Middle"],
        ["bl", "Bottom left"],
        ["bc", "Bottom centre"],
        ["br", "Bottom right"],
      ],
    },
    { id: "size", label: "Width", type: "range", min: 4, max: 100, step: 2, default: 18, fmt: (v) => `${v}% of the page` },
    {
      id: "gap",
      label: "Distance from the edge",
      type: "range",
      min: 0,
      max: 90,
      step: 3,
      default: 27,
      fmt: (v) => `${Math.round((v / 72) * 25.4)} mm`,
    },
    { id: "op", label: "Strength", type: "range", min: 5, max: 100, step: 5, default: 100, fmt: (v) => v + "%" },
    optPages("Pages to mark"),
  ],
  async run({ files, opts: o }) {
    const f = files.find((x) => x.kind === "pdf"),
      pic = files.find((x) => x.kind === "image");
    if (files.length !== 2 || !f || !pic) throw new Error("Add exactly one PDF and one picture.");
    const doc = await freshDoc(f),
      raw = await bytesOf(pic),
      idx = [...new Set(parseRanges(o.pages, f.pages))];
    let img;
    if (/^(jpe?g|png)$/.test(extOf(pic.name)))
      try {
        img =
          extOf(pic.name) === "png" ? uprightImage(await doc.embedPng(raw)) : uprightImage(await doc.embedJpg(raw), jpegOrientation(raw));
      } catch {}
    if (!img) img = uprightImage(await doc.embedPng(await canvasBytes(await toCanvas(pic.file))));
    for (const i of idx) {
      const page = doc.getPage(i);
      await inView(page, (v) => {
        let w = (v.W * o.size) / 100,
          hh = (w * img.height) / img.width;
        /* a tall picture is held to the page's height as well */
        const k = Math.min(1, (v.H - 2 * o.gap) / hh, (v.W - (o.pos[1] === "c" ? 0 : o.gap)) / w);
        w *= k;
        hh *= k;
        img.draw(page, {
          x: o.pos[1] === "l" ? o.gap : o.pos[1] === "r" ? v.W - o.gap - w : (v.W - w) / 2,
          y: o.pos[0] === "t" ? v.H - o.gap - hh : o.pos[0] === "b" ? o.gap : (v.H - hh) / 2,
          width: w,
          height: hh,
          opacity: o.op / 100,
        });
      });
    }
    return { files: [one(f, "-logo", await doc.save())], note: `Added the picture to ${plural(idx.length, "page")}` };
  },
});

/* ---------- sanitize: take out everything that is not the page itself ---------- */
/* deletes every object nothing points at any more, so what was unhooked is really gone from the saved file */
function dropUnreachable(doc) {
  const ctx = doc.context,
    seen = new Set(),
    todo = [ctx.trailerInfo.Root, ctx.trailerInfo.Info];
  while (todo.length) {
    let o = todo.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      o = ctx.lookup(o);
    }
    if (o instanceof PL.PDFStream) o = o.dict;
    if (o instanceof PDFDict) todo.push(...o.values());
    else if (o instanceof PDFArray) todo.push(...o.asArray());
  }
  let n = 0;
  for (const [ref] of ctx.enumerateIndirectObjects())
    if (!seen.has(ref)) {
      ctx.delete(ref);
      n++;
    }
  return n;
}
/* everything a reader could run or follow by itself; plain links (GoTo and web addresses) are kept unless asked */
const ACTIVE = new Set([
  "JavaScript",
  "Launch",
  "SubmitForm",
  "ImportData",
  "ResetForm",
  "Rendition",
  "RichMediaExecute",
  "GoToE",
  "Sound",
  "Movie",
  "Hide",
  "Named",
]);
async function sanitizeDoc(doc, o) {
  const ctx = doc.context,
    N = PDFName.of,
    cat = doc.catalog,
    count = { actions: 0, files: 0, comments: 0, links: 0 };
  const kind = (a) => (a instanceof PDFDict && a.lookup(N("S")) instanceof PDFName ? a.lookup(N("S")).decodeText() : "");
  /* an action can carry on to others through /Next */
  const active = (a, depth = 0) => {
    if (a instanceof PDFArray) return a.asArray().some((x) => active(ctx.lookup(x), depth + 1));
    if (!(a instanceof PDFDict) || depth > 16) return depth > 16;
    return ACTIVE.has(kind(a)) || a.has(N("JS")) || (a.has(N("Next")) && active(a.lookup(N("Next")), depth + 1));
  };
  const strip = (d) => {
    if (d.has(N("AA"))) {
      d.delete(N("AA"));
      count.actions++;
    }
    if (d.has(N("A")) && active(d.lookup(N("A")))) {
      d.delete(N("A"));
      count.actions++;
    }
  };
  if (cat.has(N("OpenAction")) && active(cat.lookup(N("OpenAction")))) {
    cat.delete(N("OpenAction"));
    count.actions++;
  }
  const names = cat.lookup(N("Names"));
  if (names instanceof PDFDict) {
    if (names.has(N("JavaScript"))) {
      names.delete(N("JavaScript"));
      count.actions++;
    }
    if (o.files && names.has(N("EmbeddedFiles"))) {
      names.delete(N("EmbeddedFiles"));
      count.files++;
    }
  }
  if (o.files) for (const k of ["AF", "Collection"]) cat.delete(N(k));
  strip(cat);
  if (o.forms && doc.getForm().getFields().length) await flattenForm(doc);
  const acro = cat.lookup(N("AcroForm"));
  if (acro instanceof PDFDict) for (const k of ["XFA", "CO"]) acro.delete(N(k));
  for (const p of doc.getPages()) {
    strip(p.node);
    for (const k of ["Thumb", "PieceInfo", ...(o.files ? ["AF"] : []), ...(o.meta ? ["Metadata"] : [])]) p.node.delete(N(k));
    const annots = p.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    const keep = annots.asArray().filter((r) => {
      const a = ctx.lookup(r);
      if (!(a instanceof PDFDict)) return false;
      const sub = a.lookup(N("Subtype")),
        s = sub instanceof PDFName ? sub.decodeText() : "";
      if (/^(FileAttachment|Sound|Movie|Screen|3D|RichMedia)$/.test(s)) {
        if (s === "FileAttachment" && !o.files) return true;
        count.files++;
        return false;
      }
      if (s === "Link") {
        strip(a);
        const dead = !a.has(N("A")) && !a.has(N("Dest"));
        if (o.links || dead) count.links += o.links ? 1 : 0;
        return !(o.links || dead);
      }
      if (s === "Widget") {
        for (let d = a, up = new Set(); d instanceof PDFDict && !up.has(d); up.add(d), d = d.lookup(N("Parent"))) strip(d);
        return true;
      }
      if (o.comments) {
        if (s !== "Popup") count.comments++;
        return false;
      }
      strip(a);
      return true;
    });
    keep.length ? p.node.set(N("Annots"), ctx.obj(keep)) : p.node.delete(N("Annots"));
  }
  /* and the ones no page leads to, such as those of a hidden field */
  count.actions += dropScripts(doc);
  const marks = readOutline(doc);
  if (marks.length)
    writeOutline(
      doc,
      moveOutline(marks, (i) => i),
    );
  if (o.meta) {
    for (const k of ["Metadata", "PieceInfo"]) cat.delete(N(k));
    const info = doc.getInfoDict();
    for (const k of info.keys()) info.delete(k);
    delete ctx.trailerInfo.Info;
  }
  dropUnreachable(doc);
  return count;
}
tool({
  id: "sanitize",
  name: "Sanitize PDF",
  cat: "sec",
  icon: "lock",
  keys: "clean remove javascript scripts attachments comments hidden metadata privacy publish safe",
  desc: "Strip scripts, automatic actions, attached files, comments and hidden details before you publish or forward a file.",
  note: "The text and pictures on the pages are not changed, so anything you can see is still there: use Redact PDF for that. The result is checked again with the Privacy Inspector and shows what is left.",
  accept: ["pdf"],
  verb: "Sanitize",
  options: [
    { type: "info", label: "Scripts and automatic actions are always removed." },
    { id: "files", label: "Remove attached files and media", type: "check", default: true, wide: true },
    { id: "comments", label: "Remove comments and markup", type: "check", default: true, wide: true },
    { id: "meta", label: "Remove author, title, dates and other stored details", type: "check", default: true, wide: true },
    { id: "forms", label: "Turn form answers into plain page content", type: "check", default: false, wide: true },
    { id: "links", label: "Remove links", type: "check", default: false, wide: true },
  ],
  async run({ files: [f], opts: o, progress }) {
    let doc;
    try {
      doc = repairStreams(await PDFDocument.load(f.bytes, { updateMetadata: false }));
    } catch (e) {
      throw pdfError(e);
    }
    progress("Removing hidden content…");
    const n = await sanitizeDoc(doc, o),
      data = await PL.PDFWriter.forContext((await doc.flush(), doc.context), 50).serializeToBuffer();
    progress("Checking the result…");
    const left = await inspectPdf(data),
      bad = left.filter((c) => c.status === "error" || (c.status === "found" && c.title === "Scripts and automatic actions"));
    if (bad.length)
      throw new Error(
        `The result could not be confirmed clean (${bad.map((c) => c.title.toLowerCase()).join(", ")}), so nothing was saved. Flatten PDF with "Flatten everything" makes a copy that holds only pictures of the pages.`,
      );
    const row = (k, v) => h("div", { class: "frow" }, h("span", { class: "nm" }, k), h("span", { class: "mt" }, v)),
      still = left.filter((c) => c.status === "found");
    const el = h(
      "div",
      {},
      row("Scripts and actions removed", String(n.actions)),
      o.files && row("Attached files and media removed", String(n.files)),
      o.comments && row("Comments removed", String(n.comments)),
      o.links && row("Links removed", String(n.links)),
      h(
        "p",
        { class: "status" },
        still.length
          ? `Still in the file, because you kept it: ${still.map((c) => c.title.toLowerCase()).join(", ")}.`
          : "The Privacy Inspector finds nothing left.",
      ),
    );
    return { files: [one(f, "-sanitized", data)], note: "Sanitized and checked", el };
  },
});

/* ---------- attach files ---------- */
tool({
  id: "attach-files",
  name: "Attach Files to a PDF",
  cat: "edit",
  icon: "plus",
  keys: "embed attachment spreadsheet source data invoice",
  desc: "Carry other files inside a PDF, such as the spreadsheet behind a report.",
  note: "Add the PDF first, then the files to attach. Anyone with the PDF can open what is attached. Some mail systems block PDFs that carry programs or ZIP files.",
  accept: ["*"],
  multi: true,
  min: 2,
  allowLocked: true,
  allowBroken: true,
  listTitle: "The PDF first, then the files to attach",
  verb: "Attach files",
  async run({ files: [f, ...rest], progress }) {
    if (f.kind !== "pdf" || !f.doc)
      throw new Error("Put the PDF that will carry the attachments first in the list. It cannot be locked or damaged.");
    const doc = await freshDoc(f),
      used = new Set();
    for (const x of rest) {
      progress(`Attaching ${x.name}${nth(rest, x)}…`);
      let name = x.name;
      for (let i = 2; used.has(name); i++) name = `${baseName(x.name)}-${i}.${extOf(x.name)}`;
      used.add(name);
      await doc.attach(await bytesOf(x), name, {
        mimeType: x.file.type || MIME[extOf(x.name)] || "application/octet-stream",
        modificationDate: new Date(x.file.lastModified || Date.now()),
      });
    }
    return { files: [one(f, "-with-attachments", await doc.save())], note: `Attached ${plural(rest.length, "file")}` };
  },
});

/* ---------- PDF to Markdown or HTML ---------- */
const mdEsc = (s) => s.replace(/([\\`*_[\]<>])/g, "\\$1").replace(/^(\s*)([#+>-]|\d+[.)])(?=\s)/, "$1\\$2");
async function pdfOutlineText(js, progress) {
  const pages = [],
    tally = new Map();
  for (let i = 1; i <= js.numPages; i++) {
    progress?.(`Reading page ${i} of ${js.numPages}…`);
    const ps = paragraphs((await pageLines(js, i, { columns: true })).lines);
    for (const p of ps) tally.set(Math.round(p.size), (tally.get(Math.round(p.size)) || 0) + p.text.length);
    pages.push(ps);
  }
  const body = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] || 11,
    sizes = [...tally.keys()]
      .filter((s) => s >= body * 1.15)
      .sort((a, b) => b - a)
      .slice(0, 4);
  return pages.map((ps) =>
    ps.map((p) => {
      const level = p.text.length <= 200 ? sizes.indexOf(Math.round(p.size)) + 1 : 0,
        li = /^\s*[•◦▪‣·–-]\s+(.*)$/.exec(p.text);
      return level ? { h: level, text: p.text } : li ? { li: true, text: li[1] } : { text: p.text };
    }),
  );
}
tool({
  id: "pdf-to-markdown",
  name: "PDF to Markdown or HTML",
  cat: "conv",
  icon: "text",
  keys: "md web page text extract notes ai llm",
  desc: "Turn a PDF's text into Markdown or a simple web page, with headings, paragraphs and lists.",
  note: "Headings are recognized by their size, and columns are read one after the other. Pictures are not carried over, and scanned pages have no text to pull.",
  accept: ["pdf"],
  verb: "Convert",
  options: [
    {
      id: "to",
      label: "Make",
      type: "select",
      default: "md",
      choices: [
        ["md", "Markdown (.md)"],
        ["html", "Web page (.html)"],
      ],
    },
    { id: "breaks", label: "Mark where each page starts", type: "check", default: false },
  ],
  async run({ files: [f], opts: o, progress }) {
    const pages = await withJs(f.bytes, (js) => pdfOutlineText(js, progress));
    if (!pages.some((p) => p.length)) throw new Error(NO_TEXT_MSG);
    let text;
    if (o.to === "md")
      text = pages
        .map(
          (ps, i) =>
            (o.breaks ? `<!-- page ${i + 1} -->\n\n` : "") +
            ps
              .map((p, k) => (p.h ? "#".repeat(p.h) + " " : p.li ? "- " : "") + mdEsc(p.text) + (p.li && ps[k + 1]?.li ? "\n" : "\n\n"))
              .join(""),
        )
        .join("")
        .trim();
    else {
      const out = pages.map((ps, i) => {
        let s = o.breaks ? `<hr>\n<p><small>Page ${i + 1}</small></p>\n` : "";
        ps.forEach((p, k) => {
          if (p.li && !ps[k - 1]?.li) s += "<ul>\n";
          s += p.h ? `<h${p.h}>${esc(p.text)}</h${p.h}>\n` : p.li ? `<li>${esc(p.text)}</li>\n` : `<p>${esc(p.text)}</p>\n`;
          if (p.li && !ps[k + 1]?.li) s += "</ul>\n";
        });
        return s;
      });
      text = `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(baseName(f.name))}</title>\n<style>body { max-width: 70ch; margin: 2rem auto; padding: 0 1rem; font: 1rem/1.6 system-ui, sans-serif; }</style>\n</head>\n<body>\n${out.join("")}</body>\n</html>\n`;
    }
    return { files: [one(f, "", text, o.to)], text };
  },
});

/* ---------- accessibility check ---------- */
/* what can be checked without a person; reading order and the quality of descriptions cannot */
async function accessCheck(doc, js, progress) {
  const N = PDFName.of,
    ctx = doc.context,
    cat = doc.catalog,
    out = [],
    add = (ok, title, text) => out.push({ ok, title, text }),
    str = (v) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText().trim() : "");
  const title = doc.getTitle()?.trim(),
    vp = cat.lookup(N("ViewerPreferences"));
  add(
    !!title,
    "Title",
    title
      ? `The document has a title: "${title.slice(0, 120)}".`
      : "There is no title, so a screen reader announces the file name instead. Add one below.",
  );
  if (title)
    add(
      vp instanceof PDFDict && vp.lookup(N("DisplayDocTitle")) === PL.PDFBool.True,
      "Title shown",
      "The title bar should show the title, not the file name. Saving with the box below switches this on.",
    );
  const lang = str(cat.lookup(N("Lang")));
  add(
    !!lang,
    "Language",
    lang ? `The language is set to ${lang}.` : "No language is set, so a screen reader may read it with the wrong voice. Set one below.",
  );
  const mark = cat.lookup(N("MarkInfo")),
    root = cat.lookup(N("StructTreeRoot")),
    tagged = root instanceof PDFDict && mark instanceof PDFDict && mark.lookup(N("Marked")) === PL.PDFBool.True;
  add(
    tagged,
    "Tags",
    tagged
      ? "The file is tagged, so headings, lists and tables can be recognized."
      : 'The file is not tagged. Screen readers have to guess the reading order, headings and tables. Tags have to come from the program that made the file: in Word, save as PDF with "Document structure tags for accessibility" on.',
  );
  if (tagged) {
    let figs = 0,
      bare = 0,
      heads = 0,
      n = 0;
    const seen = new Set(),
      todo = [root];
    while (todo.length && n++ < 200000) {
      const o = ctx.lookup(todo.pop());
      if (o instanceof PDFArray) todo.push(...o.asArray());
      if (!(o instanceof PDFDict) || seen.has(o)) continue;
      seen.add(o);
      const s = o.lookup(N("S")) instanceof PDFName ? o.lookup(N("S")).decodeText() : "";
      if (s === "Figure") {
        figs++;
        if (!str(o.lookup(N("Alt"))) && !str(o.lookup(N("ActualText")))) bare++;
      }
      if (/^H\d?$/.test(s)) heads++;
      const k = o.get(N("K"));
      if (k) todo.push(k);
    }
    add(
      !bare,
      "Picture descriptions",
      !figs
        ? "No pictures are tagged."
        : bare
          ? `${bare} of ${plural(figs, "picture")} ${bare === 1 ? "has" : "have"} no description.`
          : `All ${plural(figs, "picture")} have a description. Check that they make sense.`,
    );
    add(
      heads > 0 || js.numPages < 3,
      "Headings",
      heads ? `${plural(heads, "heading")} tagged.` : "No headings are tagged, so there is nothing to jump between.",
    );
  }
  const scans = [];
  for (let i = 1; i <= js.numPages; i++) {
    progress?.(`Checking page ${i} of ${js.numPages}…`);
    if (!(await (await js.getPage(i)).getTextContent()).items.some((t) => t.str.trim())) scans.push(i);
  }
  add(
    !scans.length,
    "Text",
    scans.length
      ? `${scans.length === 1 ? "Page" : "Pages"} ${scans.slice(0, 30).join(", ")}${scans.length > 30 ? " and more" : ""} ${scans.length === 1 ? "has" : "have"} no text that can be read aloud. If they are scans, run Make a Scan Searchable.`
      : "Every page has text that can be read aloud.",
  );
  if (js.numPages > 20)
    add(
      readOutline(doc).length > 0,
      "Bookmarks",
      readOutline(doc).length
        ? "A long document with bookmarks."
        : `The document has ${js.numPages} pages and no bookmarks. Add some with Edit PDF Bookmarks.`,
    );
  const fields = doc.getForm().getFields();
  if (fields.length) {
    const bare = fields.filter((x) => !str(x.acroField.dict.lookup(N("TU"))));
    add(
      !bare.length,
      "Form labels",
      bare.length
        ? `${bare.length} of ${plural(fields.length, "form field")} ${bare.length === 1 ? "has" : "have"} no label to read out, for example "${prettyField(bare[0].getName())}".`
        : "Every form field has a label.",
    );
  }
  return out;
}
tool({
  id: "accessibility-check",
  name: "PDF Accessibility Check",
  cat: "sec",
  icon: "check",
  keys: "wcag pdf/ua section 508 aoda ada screen reader tagged alt text language",
  desc: "Check a PDF for the barriers people who use screen readers meet most, and fix its title and language.",
  note: "These are the checks a computer can make. Passing them does not make a file meet PDF/UA or WCAG: a person still has to check the reading order and the descriptions.",
  accept: ["pdf"],
  verb: "Check",
  async prepare([f], opts) {
    const lang = f.doc.catalog.lookup(PDFName.of("Lang"));
    opts.title = f.doc.getTitle() || "";
    opts.lang = lang instanceof PDFString || lang instanceof PDFHexString ? lang.decodeText() : "";
    return [
      { id: "title", label: "Title", type: "text", default: opts.title, placeholder: "What the document is called" },
      { id: "lang", label: "Language code", type: "text", default: opts.lang, placeholder: "en-CA, fr-CA, en, fr…" },
      { type: "info", label: "Fill these in to also get a copy with the title and language set." },
    ];
  },
  async run({ files: [f], opts: o, progress }) {
    const lang = (o.lang || "").trim(),
      title = cleanText(o.title || "").trim();
    if (lang && !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang))
      throw new Error(`"${lang}" is not a language code. Use a short code such as en, en-CA or fr-CA.`);
    const doc = await freshDoc(f);
    const checks = await withJs(f.bytes, (js) => accessCheck(f.doc, js, progress));
    const files = [],
      changed = title !== (f.doc.getTitle() || "").trim() || lang !== (doc.catalog.lookup(PDFName.of("Lang"))?.decodeText?.() || "");
    if (changed || checks.some((c) => c.title === "Title shown" && !c.ok)) {
      if (title) doc.setTitle(title, { showInWindowTitleBar: true });
      if (lang) doc.setLanguage(lang);
      files.push(one(f, "-title-language", await doc.save(), "pdf", "title and language set"));
    }
    const failed = checks.filter((c) => !c.ok).length;
    const report = [
      `Accessibility check for ${f.name}`,
      "Made on this device by Screenside.",
      "",
      ...checks.flatMap((c) => [`${c.ok ? "PASS" : "FIX "}  ${c.title}`, `      ${c.text}`]),
      "",
      "Reading order, colour contrast and the quality of descriptions need a person to check.",
    ].join("\n");
    files.push(one(f, "-accessibility", report, "txt"));
    return {
      files,
      warn: failed > 0,
      note: failed ? `${failed} of ${checks.length} checks need attention` : `All ${checks.length} checks passed`,
      el: h(
        "div",
        {},
        checks.map((c) =>
          h(
            "div",
            { class: "chk" },
            h("h3", {}, h("span", { class: "pill " + (c.ok ? "none" : "error") }, c.ok ? "OK" : "Fix"), c.title),
            h("p", {}, c.text),
          ),
        ),
      ),
    };
  },
});
