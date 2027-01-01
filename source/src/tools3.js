/* ---------- metadata editor / scrubber ---------- */
const META_FIELDS = [
  ["Title", "Title"],
  ["Author", "Author"],
  ["Subject", "Subject"],
  ["Keywords", "Keywords, separated by commas"],
  ["Creator", "Made with (app that created it)"],
  ["Producer", "Saved by (app that last saved it)"],
];
tool({
  id: "metadata",
  name: "PDF Metadata",
  cat: "sec",
  icon: "form",
  desc: "See, edit or wipe the details stored inside the file: title, author, software.",
  note: "Emptying a box deletes that detail from the saved copy. Every other stored detail except the two dates is dropped, along with all hidden XMP metadata blocks, editor data (PieceInfo), the file ID and leftovers from earlier saves. The inspector lists what a file carries now.",
  accept: ["pdf"],
  verb: "Save metadata",
  async prepare([f], opts) {
    let doc;
    try {
      doc = repairStreams(await PDFDocument.load(f.bytes, { updateMetadata: false }));
    } catch (e) {
      throw pdfError(e);
    }
    const get = (k) => {
      try {
        return cleanText(doc.getInfoDict().lookup(PDFName.of(k))?.decodeText?.() ?? "");
      } catch {
        return "";
      }
    };
    const dyn = META_FIELDS.map(([key, label]) => ({ id: "m_" + key.toLowerCase(), label, type: "text", default: get(key) }));
    for (const d of dyn) opts[d.id] = d.default;
    const date = (d) =>
      d ? ` ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : " not recorded";
    dyn.push({
      type: "info",
      label:
        "Dates: created" +
        date(doc.getCreationDate()) +
        " · last changed" +
        date(doc.getModificationDate()) +
        ". Dates stay as they are in the saved copy.",
      wide: true,
    });
    return dyn;
  },
  async run({ files: [f], opts: o }) {
    let doc;
    try {
      doc = repairStreams(await PDFDocument.load(f.bytes, { updateMetadata: false }));
    } catch (e) {
      throw pdfError(e);
    }
    const src = doc.context,
      info = doc.getInfoDict(),
      N = (s) => PDFName.of(s),
      keep = new Set(["CreationDate", "ModDate"]);
    const set = {
      title: (v) => doc.setTitle(v),
      author: (v) => doc.setAuthor(v),
      subject: (v) => doc.setSubject(v),
      keywords: (v) =>
        doc.setKeywords(
          v
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      creator: (v) => doc.setCreator(v),
      producer: (v) => doc.setProducer(v),
    };
    for (const [key] of META_FIELDS) {
      const v = cleanText(o["m_" + key.toLowerCase()] || "").trim();
      if (v) {
        set[key.toLowerCase()](v);
        keep.add(key);
      }
    }
    for (const k of info.keys()) if (!keep.has(k.decodeText())) info.delete(k);
    /* XMP and editor data can hang off any dictionary or stream, not just the catalog. Resource maps can also use
       these names for a font or picture, so only drop an entry whose value looks like metadata. */
    const isXmp = (v) => v instanceof PL.PDFStream && !["Image", "Form", "PS"].includes(v.dict.lookup(N("Subtype"))?.decodeText?.());
    const isPiece = (v) =>
      v instanceof PDFDict &&
      !(v instanceof PL.PDFStream) &&
      v.values().every((e) => {
        const d = src.lookup(e);
        return d instanceof PDFDict && !(d instanceof PL.PDFStream);
      });
    const strip = (x, seen = new Set()) => {
      if (x instanceof PL.PDFStream) x = x.dict;
      if (seen.has(x)) return;
      seen.add(x);
      if (x instanceof PDFDict) {
        if (x.has(N("Metadata")) && isXmp(src.lookup(x.get(N("Metadata"))))) x.delete(N("Metadata"));
        if (x.has(N("PieceInfo")) && isPiece(src.lookup(x.get(N("PieceInfo"))))) x.delete(N("PieceInfo"));
        for (const v of x.values()) strip(v, seen);
      } else if (x instanceof PDFArray) for (const v of x.asArray()) strip(v, seen);
    };
    for (const [, obj] of src.enumerateIndirectObjects()) strip(obj);
    /* Copy only what the catalog and Info still reach into a new file, so objects left over from earlier saves are not written.
       A queue instead of recursion, so long bookmark chains cannot overflow the stack. */
    const ctx = PL.PDFContext.create(),
      refs = new Map(),
      queue = [];
    const refOf = (r) => {
      if (!refs.has(r)) {
        refs.set(r, ctx.nextRef());
        queue.push(r);
      }
      return refs.get(r);
    };
    const remap = (x) => {
      if (x instanceof PDFRef) return refOf(x);
      if (x instanceof PDFRawStream) return PDFRawStream.of(remap(x.dict), x.contents);
      if (x instanceof PL.PDFStream) return PDFRawStream.of(remap(x.dict), x.getContents());
      if (x instanceof PDFDict) {
        const d = PDFDict.withContext(ctx);
        for (const [k, v] of x.entries()) d.set(k, remap(v));
        return d;
      }
      if (x instanceof PDFArray) {
        const a = PDFArray.withContext(ctx);
        for (const v of x.asArray()) a.push(remap(v));
        return a;
      }
      return x;
    };
    ctx.trailerInfo.Root = refOf(src.trailerInfo.Root);
    if (info.keys().length)
      ctx.trailerInfo.Info = src.trailerInfo.Info instanceof PDFRef ? refOf(src.trailerInfo.Info) : ctx.register(remap(info));
    for (let i = 0; i < queue.length; i++) {
      const r = queue[i],
        x = src.lookup(r);
      ctx.assign(refs.get(r), x === undefined ? PDFNull : remap(x));
    }
    const id = PDFHexString.of([...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""));
    ctx.trailerInfo.ID = ctx.obj([id, id]);
    return { files: [one(f, "-metadata", await PL.PDFWriter.forContext(ctx, 50).serializeToBuffer())], note: "Metadata updated" };
  },
});

/* ---------- pull embedded pictures out ---------- */
tool({
  id: "extract-images",
  name: "Extract Images",
  cat: "conv",
  icon: "copy",
  desc: "Pull the pictures embedded in a PDF out as JPG or PNG files.",
  note: "JPEG pictures come out byte-for-byte; others are rebuilt as PNG, which drops any transparency mask. Pictures stored as JPEG 2000 or fax encodings cannot be decoded in a browser and are skipped.",
  accept: ["pdf"],
  verb: "Extract images",
  async run({ files: [f], progress }) {
    const doc = await freshDoc(f),
      ctx = doc.context,
      N = (s) => PDFName.of(s),
      out = [];
    const nameOf = (v) =>
      v instanceof PDFName
        ? v.decodeText()
        : v instanceof PDFArray && v.size() === 1 && v.get(0) instanceof PDFName
          ? v.get(0).decodeText()
          : null;
    let skipped = 0;
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue;
      const d = obj.dict;
      if (nameOf(d.get(N("Subtype"))) !== "Image") continue;
      const W = d.lookupMaybe(N("Width"), PDFNumber)?.asNumber(),
        H = d.lookupMaybe(N("Height"), PDFNumber)?.asNumber();
      if (!W || !H || d.has(N("ImageMask"))) continue;
      const fv = d.lookup(N("Filter")),
        filters =
          fv instanceof PDFName
            ? [fv.decodeText()]
            : fv instanceof PDFArray
              ? fv.asArray().map((x) => (x instanceof PDFName ? x.decodeText() : "?"))
              : [];
      let data = obj.contents;
      if (filters[0] === "ASCII85Decode") {
        data = a85decode(data);
        filters.shift();
      }
      if (filters.length !== 1) {
        skipped++;
        continue;
      }
      if (filters[0] === "DCTDecode") {
        out.push({ name: `${baseName(f.name)}-img${out.length + 1}.jpg`, data });
      } else if (filters[0] === "FlateDecode" && !d.has(N("DecodeParms")) && !d.has(N("Decode"))) {
        const cs = d.lookup(N("ColorSpace")),
          bpc = d.lookupMaybe(N("BitsPerComponent"), PDFNumber)?.asNumber();
        const comps = cs instanceof PDFName ? { DeviceRGB: 3, DeviceGray: 1 }[cs.decodeText()] || 0 : 0;
        if (!comps || bpc !== 8 || W * H > MAX_IMAGE_PX) {
          skipped++;
          continue;
        }
        try {
          const raw = await inflateBytes(data, W * H * comps);
          if (raw.length < W * H * comps) {
            skipped++;
            continue;
          }
          const px = new Uint8ClampedArray(W * H * 4);
          for (let i = 0, j = 0; i < W * H; i++, j += 4) {
            if (comps === 3) {
              px[j] = raw[i * 3];
              px[j + 1] = raw[i * 3 + 1];
              px[j + 2] = raw[i * 3 + 2];
            } else px[j] = px[j + 1] = px[j + 2] = raw[i];
            px[j + 3] = 255;
          }
          const cv = document.createElement("canvas");
          cv.width = W;
          cv.height = H;
          cv.getContext("2d").putImageData(new ImageData(px, W, H), 0, 0);
          out.push({ name: `${baseName(f.name)}-img${out.length + 1}.png`, data: await canvasBytes(cv, "image/png") });
          cv.width = cv.height = 0;
        } catch {
          skipped++;
        }
      } else skipped++;
      progress?.(`Found ${out.length} picture${out.length === 1 ? "" : "s"}…`);
    }
    if (!out.length)
      throw new Error(
        skipped
          ? `The file holds ${skipped} picture${skipped === 1 ? "" : "s"}, but none in a format a browser can decode.`
          : "This PDF has no embedded pictures.",
      );
    return {
      files: out,
      note: `Extracted ${out.length} picture${out.length === 1 ? "" : "s"}` + (skipped ? ` · skipped ${skipped} in other formats` : ""),
    };
  },
});

/* ---------- several pages per sheet, or a booklet ---------- */
const PAPER = { a4: [595.28, 841.89], letter: [612, 792] };
/* embedPage refuses a page with no Contents stream (a truly blank page) — give it an empty one first.
   Its BBox clips content in unrotated page space, so pass the CropBox itself; the Matrix rotates it
   into displayed space. ep.width/height are then the display size, not the clipped CropBox's. */
const embedPage = async (out, page) => {
  if (!page.node.has(PDFName.of("Contents"))) page.node.set(PDFName.of("Contents"), page.doc.context.obj([]));
  const cb = page.getCropBox(),
    R = ((page.getRotation().angle % 360) + 360) % 360,
    th = (R * Math.PI) / 180;
  const cw = R % 180 ? cb.height : cb.width,
    ch = R % 180 ? cb.width : cb.height;
  const z = (v) => (Math.abs(v) < 1e-9 ? 0 : v),
    cos = z(Math.cos(th)),
    sin = z(Math.sin(th));
  const rot = (x, y) => [x * cos + y * sin, -x * sin + y * cos];
  const cs = [
    [cb.x, cb.y],
    [cb.x + cb.width, cb.y],
    [cb.x + cb.width, cb.y + cb.height],
    [cb.x, cb.y + cb.height],
  ].map((p) => rot(...p));
  const minX = Math.min(...cs.map((c) => c[0])),
    minY = Math.min(...cs.map((c) => c[1]));
  const m = [cos, -sin, sin, cos, -minX, -minY],
    ep = await out.embedPage(page, { left: cb.x, bottom: cb.y, right: cb.x + cb.width, top: cb.y + cb.height }, m);
  ep.m = m;
  ep.width = cw;
  ep.height = ch;
  return ep;
};
const placePage = (p, ep, cx, cy, cw, ch) => {
  const k = Math.min(cw / ep.width, ch / ep.height),
    w = ep.width * k,
    hh = ep.height * k,
    x = cx + (cw - w) / 2,
    y = cy + (ch - hh) / 2;
  p.drawPage(ep, { x, y, width: w, height: hh });
  return mulM(ep.m, [k, 0, 0, k, x, y]);
};
/* Brings the fields, links and comments of the placed pages onto their sheets, then takes the single pages out.
   spots: [{ from: page, sheet, m }]; a page placed twice gets its fields once, and a picture of them the second time. */
async function moveToSheets(doc, singles, spots) {
  const ctx = doc.context,
    N = PDFName.of,
    first = new Map(),
    on = new Map();
  for (const { from, sheet, m } of spots) {
    const again = first.has(from.ref);
    if (!again) first.set(from.ref, { ref: sheet.ref, m, v: viewInfo(from), annots: (from.node.Annots()?.asArray() ?? []).slice() });
    const list = on.get(sheet) || on.set(sheet, []).get(sheet);
    for (const r of first.get(from.ref).annots) {
      let d = ctx.lookup(r),
        ref = r;
      if (!(d instanceof PDFDict)) continue;
      list.push(() => {
        if (again || !(r instanceof PDFRef)) {
          const ap = d.lookup(N("AP"))?.lookup(N("N")),
            look = ap instanceof PDFDict ? ap.get(d.lookup(N("AS")) ?? N("Off")) : d.lookup(N("AP"))?.get(N("N"));
          if (d.lookup(N("Subtype")) === N("Widget")) {
            if (!look) return null;
            d = ctx.obj({ Type: "Annot", Subtype: "Stamp", F: 68, Rect: d.lookup(N("Rect")), AP: { N: look } });
          } else d = d.clone(ctx);
          ref = ctx.register(d);
        }
        d.set(N("P"), sheet.ref);
        d.delete(N("StructParent"));
        return [ref, d, m];
      });
    }
  }
  /* copies are taken before anything moves */
  const late = [...on].map(([sheet, list]) => [sheet, list.map((f) => f()).filter(Boolean)]);
  moveDests(doc, (ref) => first.get(ref));
  for (const [sheet, list] of late) {
    for (const [, d, m] of list) moveAnnot(ctx, d, m);
    if (list.length) sheet.node.set(N("Annots"), ctx.obj(list.map(([r]) => r)));
  }
  await doc.flush();
  for (let i = 0; i < singles; i++) doc.removePage(0);
  doc.catalog.lookup(N("AcroForm"))?.delete?.(N("XFA"));
  for (const key of ["PageLabels", "Threads"]) doc.catalog.delete(N(key));
  await tidyPages(doc, true);
}
tool({
  id: "nup",
  name: "N-up and Booklet",
  cat: "org",
  icon: "grid",
  desc: "Put two or four pages on each sheet, or reorder pages into a booklet for printing and folding.",
  note: "Booklet reorders pages so that printing double-sided and folding the stack gives a readable booklet; empty half-pages are added when the count is not a multiple of four. Form answers, links, comments and bookmarks move with their pages.",
  accept: ["pdf"],
  verb: "Impose pages",
  options: [
    {
      id: "layout",
      label: "Layout",
      type: "select",
      default: "2up",
      choices: [
        ["2up", "2 pages per sheet, landscape"],
        ["4up", "4 pages per sheet, portrait"],
        ["booklet", "Booklet, ready to print double-sided and fold"],
      ],
    },
    {
      id: "paper",
      label: "Sheet size",
      type: "select",
      default: "a4",
      choices: [
        ["a4", "A4"],
        ["letter", "US Letter"],
      ],
    },
    optPages("Pages to include"),
  ],
  async run({ files: [f], opts: o }) {
    const idx = parseRanges(o.pages, f.pages),
      [pw, ph] = PAPER[o.paper],
      used = [...new Set(idx)],
      /* the sheets are built at the end of the same file, so what is on the pages can move to them */
      out = used.length === f.pages ? await freshDoc(f) : await loadDoc(await subsetPdf(await freshDoc(f), used)),
      singles = out.getPages(),
      spots = [],
      place = (sheet, e, ...cell) => e && spots.push({ from: e.from, sheet, m: placePage(sheet, e.ep, ...cell) });
    const emb = [];
    for (const i of idx) {
      const from = singles[used.length === f.pages ? i : used.indexOf(i)],
        seen = emb.find((e) => e.from === from);
      emb.push(seen || { from, ep: await embedPage(out, from) });
    }
    if (o.layout === "booklet") {
      while (emb.length % 4) emb.push(null);
      const N = emb.length,
        order = [];
      for (let i = 0; i < N / 4; i++) {
        order.push([N - 1 - 2 * i, 2 * i]);
        order.push([2 * i + 1, N - 2 - 2 * i]);
      }
      for (const [l, r] of order) {
        const p = out.addPage([ph, pw]);
        place(p, emb[l], 0, 0, ph / 2, pw);
        place(p, emb[r], ph / 2, 0, ph / 2, pw);
      }
      await moveToSheets(out, singles.length, spots);
      return {
        files: [one(f, "-booklet", await out.save())],
        note: `Booklet of ${plural(order.length / 2, "sheet")} of paper (print double-sided, flip on the short edge)`,
      };
    }
    const cells =
      o.layout === "2up"
        ? [
            [ph, pw],
            [
              [0, 0, ph / 2, pw],
              [ph / 2, 0, ph / 2, pw],
            ],
          ]
        : [
            [pw, ph],
            [
              [0, ph / 2, pw / 2, ph / 2],
              [pw / 2, ph / 2, pw / 2, ph / 2],
              [0, 0, pw / 2, ph / 2],
              [pw / 2, 0, pw / 2, ph / 2],
            ],
          ];
    for (let i = 0; i < emb.length; i += cells[1].length) {
      const p = out.addPage(cells[0]);
      for (const [k, cell] of cells[1].entries()) place(p, emb[i + k], ...cell);
    }
    await moveToSheets(out, singles.length, spots);
    return {
      files: [one(f, "-nup", await out.save())],
      note: `Placed ${idx.length} page${idx.length === 1 ? "" : "s"} on ${out.getPageCount()} sheet${out.getPageCount() === 1 ? "" : "s"}`,
    };
  },
});

/* ---------- all pages onto one paper size ---------- */
tool({
  id: "resize",
  name: "Resize Pages",
  cat: "org",
  icon: "rect",
  desc: "Scale every page onto A4 or US Letter, centred, without turning pages into pictures.",
  note: "Text stays text and can still be selected. Form answers, links, comments and bookmarks are resized with the page. If you name some pages, the others stay as they are.",
  accept: ["pdf"],
  verb: "Resize pages",
  options: [
    {
      id: "paper",
      label: "Page size",
      type: "select",
      default: "a4",
      choices: [
        ["a4", "A4"],
        ["letter", "US Letter"],
      ],
    },
    {
      id: "mode",
      label: "Which pages",
      type: "select",
      default: "both",
      choices: [
        ["both", "Shrink and enlarge to fit"],
        ["down", "Only shrink pages that are larger"],
      ],
    },
    {
      id: "orient",
      label: "Orientation",
      type: "select",
      default: "keep",
      choices: [
        ["keep", "Follow each page's shape"],
        ["portrait", "Always portrait"],
        ["landscape", "Always landscape"],
      ],
    },
    optPages("Pages to resize"),
  ],
  async run({ files: [f], opts: o }) {
    const idx = [...new Set(parseRanges(o.pages, f.pages))],
      [pw, ph] = PAPER[o.paper],
      out = await freshDoc(f),
      moved = new Map();
    for (const i of idx) {
      const page = out.getPage(i),
        v = viewInfo(page),
        land = v.W > v.H,
        [W, H] = o.orient === "portrait" ? [pw, ph] : o.orient === "landscape" ? [ph, pw] : land ? [ph, pw] : [pw, ph],
        k = Math.min(W / v.W, H / v.H);
      moved.set(page.ref, fitPage(out, page, W, H, o.mode === "down" ? Math.min(1, k) : k));
    }
    moveDests(out, (ref) => moved.get(ref));
    out.catalog.lookup(PDFName.of("AcroForm"))?.delete?.(PDFName.of("XFA"));
    return {
      files: [one(f, "-resized", await out.save())],
      note: `Resized ${idx.length} page${idx.length === 1 ? "" : "s"} to ${o.paper === "a4" ? "A4" : "US Letter"}`,
    };
  },
});

/* ---------- grayscale ---------- */
const lumaCanvas = (cv) => {
  const c = cv.getContext("2d"),
    im = c.getImageData(0, 0, cv.width, cv.height),
    d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
    d[i] = d[i + 1] = d[i + 2] = l;
  }
  c.putImageData(im, 0, 0);
  return cv;
};
tool({
  id: "grayscale",
  name: "Grayscale PDF",
  cat: "conv",
  icon: "drop",
  desc: "Turn a colour PDF into shades of grey, for printing without colour ink.",
  accept: ["pdf"],
  verb: "Convert to greyscale",
  options: [optDpi, optPages("Pages to convert")],
  async run({ files: [f], opts: o, progress }) {
    const idx = [...new Set(parseRanges(o.pages, f.pages))],
      out = await freshDoc(f);
    await withJs(f.bytes, async (js) => {
      for (const i of idx) {
        progress(`Rendering page ${i + 1}${nth(idx, i)}…`);
        const { cv } = await renderPage(js, i + 1, { scale: +o.dpi / 72 });
        await pictureInPlace(out, out.getPage(i), await canvasBytes(lumaCanvas(cv), "image/jpeg", 0.85));
        cv.width = cv.height = 0;
      }
    });
    await tidyPages(out, idx.length === f.pages);
    return {
      files: [one(f, "-gray", await out.save())],
      note: `Greyscaled ${idx.length} page${idx.length === 1 ? "" : "s"}. Each is now a picture: text can no longer be selected or searched${idx.length < f.pages ? ". The other pages are unchanged" : ""}`,
    };
  },
});

/* ---------- bates numbers / headers and footers ---------- */
tool({
  id: "stamp",
  name: "Stamp Pages",
  cat: "edit",
  icon: "text",
  desc: "Print the same text on every page, with an automatic counter — Bates numbers, case names, dates.",
  accept: ["pdf"],
  verb: "Stamp pages",
  options: [
    {
      id: "text",
      label: "Text",
      type: "text",
      default: "Exhibit A-{n}",
      hint: "{n} becomes the counter, {total} the last number. For example: Exhibit A-{n}.",
    },
    {
      id: "pos",
      label: "Position",
      type: "select",
      default: "br",
      choices: [
        ["bc", "Bottom centre"],
        ["br", "Bottom right"],
        ["bl", "Bottom left"],
        ["tc", "Top centre"],
        ["tr", "Top right"],
        ["tl", "Top left"],
      ],
    },
    { id: "start", label: "First number", type: "number", default: 1 },
    {
      id: "size",
      label: "Text size",
      type: "select",
      default: "10",
      choices: [
        ["8", "Small"],
        ["10", "Normal"],
        ["13", "Large"],
      ],
    },
    { ...optPages("Pages to stamp"), hint: "The counter starts on the first page you list. Empty means all pages." },
  ],
  async run({ files: [f], opts: o }) {
    const tpl = cleanText(o.text).trim();
    if (!tpl) throw new Error("Write the text to stamp first.");
    const doc = await freshDoc(f),
      font = await doc.embedFont(StandardFonts.Helvetica),
      idx = parseRanges(o.pages, f.pages),
      size = +o.size,
      m = 28;
    const start = Math.floor(o.start) || 1,
      last = start + idx.length - 1;
    for (const [k, pi] of idx.entries()) {
      const text = tpl.replaceAll("{n}", String(start + k)).replaceAll("{total}", String(last)),
        w = textWidth(font, text, size);
      await inView(doc.getPage(pi), (v) =>
        drawTextSmart(doc.getPage(pi), doc, font, text, {
          x: o.pos[1] === "l" ? m : o.pos[1] === "r" ? v.W - m - w : (v.W - w) / 2,
          y: o.pos[0] === "t" ? v.H - m - size * 0.7 : m,
          size,
          color: "#1f1f24",
        }),
      );
    }
    return { files: [one(f, "-stamped", await doc.save())], note: `Stamped ${idx.length} page${idx.length === 1 ? "" : "s"}` };
  },
});

tool({
  id: "header-footer",
  name: "Header and Footer",
  cat: "edit",
  icon: "text",
  desc: "Print a line of text at the top and bottom of each page: file name, date, page numbers or anything else.",
  accept: ["pdf"],
  verb: "Add header and footer",
  options: [
    ...["tl", "tc", "tr", "bl", "bc", "br"].map((k) => ({
      id: k,
      label: (k[0] === "t" ? "Header, " : "Footer, ") + { l: "left", c: "centre", r: "right" }[k[1]],
      type: "text",
      default: { tl: "{file}", tr: "{date}", bc: "Page {n} of {total}" }[k] || "",
    })),
    {
      type: "info",
      label: "{n} becomes the page number, {total} the last number, {date} today's date and {file} the file name.",
      wide: true,
    },
    { id: "start", label: "First number", type: "number", default: 1 },
    {
      id: "size",
      label: "Text size",
      type: "select",
      default: "9",
      choices: [
        ["8", "Small"],
        ["9", "Normal"],
        ["12", "Large"],
      ],
    },
    { ...optPages("Pages"), hint: "Numbering starts on the first page you list. Empty means all pages." },
  ],
  async run({ files: [f], opts: o }) {
    const slots = ["tl", "tc", "tr", "bl", "bc", "br"].map((k) => [k, cleanText(o[k]).trim()]).filter(([, v]) => v);
    if (!slots.length) throw new Error("Write the text for at least one of the six places first.");
    const doc = await freshDoc(f),
      font = await doc.embedFont(StandardFonts.Helvetica),
      idx = parseRanges(o.pages, f.pages),
      size = +o.size,
      m = 28;
    const start = Math.floor(o.start) || 1,
      last = start + idx.length - 1,
      d = new Date();
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    for (const [k, pi] of idx.entries()) {
      const page = doc.getPage(pi);
      for (const [pos, tpl] of slots) {
        const text = tpl
            .replaceAll("{n}", String(start + k))
            .replaceAll("{total}", String(last))
            .replaceAll("{date}", date)
            .replaceAll("{file}", baseName(f.name)),
          w = textWidth(font, text, size);
        await inView(page, (v) =>
          drawTextSmart(page, doc, font, text, {
            x: pos[1] === "l" ? m : pos[1] === "r" ? v.W - m - w : (v.W - w) / 2,
            y: pos[0] === "t" ? v.H - m * 0.8 - size * 0.7 : m * 0.8,
            size,
            color: "#1f1f24",
          }),
        );
      }
    }
    return { files: [one(f, "-header-footer", await doc.save())], note: `Added to ${idx.length} page${idx.length === 1 ? "" : "s"}` };
  },
});

/* ---------- repair a damaged file ---------- */
tool({
  id: "repair",
  name: "Repair PDF",
  cat: "conv",
  icon: "check",
  desc: "Re-save a PDF that opens with errors or whose last change never finished writing.",
  note: "The file is rebuilt from what can still be read. Content written by a damaged last save may be lost. If the file opens fine, there is nothing to repair.",
  accept: ["pdf"],
  allowBroken: true,
  verb: "Repair file",
  /* Three readers, gentlest first. The first keeps everything it can read; the second rebuilds the file page by page and loses form
     fields; the last keeps only how the pages look. The one that finds the most pages wins, so a reader that opens a damaged file but
     misses pages is not taken at its word. */
  async run({ files: [f], progress }) {
    if (!/%PDF-/.test(new TextDecoder("latin1").decode(f.bytes.subarray(0, 4096))))
      throw new Error(`${f.name} does not look like a PDF at all, so there is nothing to rebuild.`);
    const name = "-repaired",
      pages = (n) => `${n} page${n === 1 ? "" : "s"}`;
    let doc = null,
      js = null,
      have = 0;
    try {
      doc = f.doc || repairStreams(await PDFDocument.load(f.bytes, { throwOnInvalidObject: false }));
      have = doc.getPageCount();
      if (!have) doc = null;
    } catch {
      doc = null;
      have = 0;
    }
    try {
      js = await openJs(f.bytes);
    } catch (e) {
      if (e.code === "password") throw new Error("This PDF is password-protected. Run it through Unlock PDF first.");
    }
    try {
      const want = Math.max(have, js?.numPages || 0);
      if (doc && have && have >= want)
        return { files: [one(f, name, await doc.save({ useObjectStreams: false }))], note: `Rebuilt ${pages(have)} into a clean file` };
      progress("The usual reader could not make sense of this file. Trying a stronger one…");
      let r = null;
      try {
        r = await ghostscript(
          ["-sDEVICE=pdfwrite", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-dAutoRotatePages=/None", "-sOutputFile=/out.pdf", "/in.pdf"],
          { "/in.pdf": f.bytes.slice() },
          (n) => progress(`Rebuilding page ${n}…`),
        );
      } catch (e) {
        if (e.name === "AbortError") throw e;
      }
      let rebuilt = 0;
      if (r?.out?.length)
        try {
          rebuilt = (await PDFDocument.load(r.out)).getPageCount();
        } catch {}
      if (rebuilt && rebuilt >= want)
        return {
          files: [one(f, name, r.out)],
          warn: true,
          note: `Rebuilt ${pages(rebuilt)} from a badly damaged file. Compare it with the original if you can: parts that could not be read are missing, and form fields are now part of the page`,
        };
      if (js?.numPages && js.numPages > Math.max(rebuilt, have))
        return {
          files: [one(f, name, await rasterize(js, { dpi: 170, quality: 0.86, progress }))],
          warn: true,
          note: `Saved ${pages(js.numPages)} as pictures, the only thing that could be recovered. Make a Scan Searchable can add text again`,
        };
      if (rebuilt)
        return { files: [one(f, name, r.out)], warn: true, note: `Rebuilt only ${rebuilt} of ${pages(want)}. The rest could not be read` };
      if (doc && have)
        return {
          files: [one(f, name, await doc.save({ useObjectStreams: false }))],
          warn: true,
          note: `Rebuilt only ${have} of ${pages(want)}. The rest could not be read`,
        };
      throw new Error("No page of this file could be recovered. If you have another copy or an earlier download, try that one.");
    } finally {
      js?.destroy?.();
    }
  },
});

/* ---------- straighten scanned pages ---------- */
async function skewAngle(cv) {
  const k = Math.min(1, 420 / Math.max(cv.width, cv.height)),
    w = Math.max(40, Math.round(cv.width * k)),
    hh = Math.max(40, Math.round(cv.height * k));
  const a = document.createElement("canvas");
  a.width = w;
  a.height = hh;
  const ac = a.getContext("2d", { willReadFrequently: true });
  ac.drawImage(cv, 0, 0, w, hh);
  const scratch = document.createElement("canvas");
  scratch.width = w;
  scratch.height = hh;
  const sc = scratch.getContext("2d", { willReadFrequently: true });
  const score = (deg) => {
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.clearRect(0, 0, w, hh);
    sc.translate(w / 2, hh / 2);
    sc.rotate((deg * Math.PI) / 180);
    sc.drawImage(a, -w / 2, -hh / 2);
    const d = sc.getImageData(0, 0, w, hh).data,
      rows = new Float64Array(hh);
    for (let y = 0; y < hh; y++) {
      let s = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (d[i + 3] > 100 && (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8 < 150) s++;
      }
      rows[y] = s;
    }
    let m = 0;
    for (const r of rows) m += r;
    m /= hh;
    let v = 0;
    for (const r of rows) v += (r - m) * (r - m);
    return v;
  };
  const s0 = score(0);
  let best = 0,
    bs = s0;
  for (let deg = -4; deg <= 4; deg += 0.25) {
    if (!deg) continue;
    const s = score(deg);
    if (s > s0 * 1.02 && s > bs) {
      bs = s;
      best = deg;
    }
  }
  return best;
}
tool({
  id: "deskew",
  name: "Straighten a Scan",
  cat: "conv",
  icon: "rotL",
  desc: "Straighten pages that were scanned or photographed at a slight tilt.",
  note: "Finds each page's tilt by eye (up to about 4 degrees) and re-renders it straightened. Each page it works on becomes a picture, so text can no longer be selected or searched. If you name some pages, the others stay as they are.",
  accept: ["pdf"],
  verb: "Straighten pages",
  options: [optDpi, optPages("Pages to straighten")],
  async run({ files: [f], opts: o, progress }) {
    const idx = [...new Set(parseRanges(o.pages, f.pages))],
      out = await freshDoc(f),
      fixed = [];
    await withJs(f.bytes, async (js) => {
      for (const i of idx) {
        progress(`Measuring page ${i + 1}${nth(idx, i)}…`);
        let { cv } = await renderPage(js, i + 1, { scale: +o.dpi / 72 });
        const deg = await skewAngle(cv);
        if (deg) fixed.push([i + 1, deg]);
        if (deg) {
          const rc = document.createElement("canvas");
          rc.width = cv.width;
          rc.height = cv.height;
          const c = rc.getContext("2d");
          c.fillStyle = "#ffffff";
          c.fillRect(0, 0, rc.width, rc.height);
          c.translate(rc.width / 2, rc.height / 2);
          c.rotate((deg * Math.PI) / 180);
          c.drawImage(cv, -cv.width / 2, -cv.height / 2);
          cv.width = cv.height = 0;
          cv = rc;
        }
        await pictureInPlace(out, out.getPage(i), await canvasBytes(cv, "image/jpeg", 0.85));
        cv.width = cv.height = 0;
      }
    });
    await tidyPages(out, idx.length === f.pages);
    const list =
      fixed.length <= 8
        ? fixed.map(([p, d]) => `p${p} by ${dec(Math.abs(d), 2)}°${d > 0 ? " right" : " left"}`).join(", ")
        : `${fixed.length} pages`;
    return {
      files: [one(f, "-straightened", await out.save())],
      note: fixed.length ? `Straightened ${list}` : "No tilt found — pages already look straight",
    };
  },
});

/* ---------- file inspector: what a PDF is made of ---------- */
const PAPER_NAMES = [
  ["A3", 842, 1191],
  ["A4", 595, 842],
  ["A5", 420, 595],
  ["Letter", 612, 792],
  ["Legal", 612, 1008],
  ["Tabloid", 792, 1224],
];
const paperName = (w, h) => {
  const [a, b] = [Math.min(w, h), Math.max(w, h)],
    p = PAPER_NAMES.find(([, x, y]) => Math.abs(a - x) < 3 && Math.abs(b - y) < 3);
  return (
    (p ? p[0] : `${Math.round((a / 72) * 25.4)} × ${Math.round((b / 72) * 25.4)} mm`) +
    (w > h + 1 ? ", landscape" : w < h - 1 ? ", portrait" : "")
  );
};
async function describePdf(bytes, progress) {
  const doc = repairStreams(await PDFDocument.load(bytes, { updateMetadata: false })),
    ctx = doc.context,
    N = PDFName.of,
    nm = (v) => v?.decodeText?.() ?? v?.asString?.()?.replace(/^\//, "") ?? "";
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024)),
    ver = /%PDF-(\d\.\d)/.exec(head)?.[1] || "unknown",
    catVer = nm(doc.catalog.lookup(N("Version")));
  const sizes = new Map();
  let rotated = 0;
  for (const pg of doc.getPages()) {
    const { width, height } = pg.getSize(),
      r = pg.getRotation().angle % 180,
      k = r ? paperName(height, width) : paperName(width, height);
    sizes.set(k, (sizes.get(k) || 0) + 1);
    if (pg.getRotation().angle % 360) rotated++;
  }
  const fonts = new Map(),
    images = { n: 0, bytes: 0, kinds: new Map() },
    bytesBy = { pictures: 0, fonts: 0, other: 0 };
  const fontFile = (d) => d instanceof PDFDict && ["FontFile", "FontFile2", "FontFile3"].some((k) => d.has(N(k)));
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    const dict = obj instanceof PL.PDFStream ? obj.dict : obj,
      len = obj instanceof PDFRawStream ? obj.contents.length : 0;
    if (!(dict instanceof PDFDict)) continue;
    const type = nm(dict.lookup(N("Type"))),
      sub = nm(dict.lookup(N("Subtype")));
    if (obj instanceof PL.PDFStream) {
      if (sub === "Image") {
        images.n++;
        images.bytes += len;
        bytesBy.pictures += len;
        const f = dict.lookup(N("Filter")),
          fl = f instanceof PDFArray ? nm(f.lookup(f.size() - 1)) : nm(f);
        const k =
          { DCTDecode: "JPEG", JPXDecode: "JPEG 2000", JBIG2Decode: "JBIG2", CCITTFaxDecode: "Fax", FlateDecode: "Lossless" }[fl] ||
          fl ||
          "Uncompressed";
        images.kinds.set(k, (images.kinds.get(k) || 0) + 1);
      } else if (dict.has(N("Length1")) || dict.has(N("Length2")) || sub === "Type1C" || sub === "CIDFontType0C" || sub === "OpenType")
        bytesBy.fonts += len;
      else bytesBy.other += len;
    }
    if (type === "Font" && sub !== "CIDFontType0" && sub !== "CIDFontType2") {
      const base = nm(dict.lookup(N("BaseFont"))) || "(unnamed)",
        desc =
          sub === "Type0"
            ? dict.lookup(N("DescendantFonts"))?.lookup?.(0)?.lookup?.(N("FontDescriptor"))
            : dict.lookup(N("FontDescriptor"));
      const emb = sub === "Type3" || fontFile(desc),
        clean = base.replace(/^[A-Z]{6}\+/, "");
      const key = clean + " · " + sub;
      fonts.set(key, { name: clean, sub, emb: fonts.get(key)?.emb || false || emb, subset: /^[A-Z]{6}\+/.test(base) });
    }
  }
  const files = [],
    names = doc.catalog.lookup(N("Names")),
    tree = names instanceof PDFDict ? names.lookup(N("EmbeddedFiles")) : null;
  const addSpec = (fs) => {
    if (!(fs instanceof PDFDict)) return;
    const st = fs.lookup(N("EF"))?.lookup?.(N("F"));
    if (!(st instanceof PL.PDFStream)) return;
    let data;
    try {
      data = decodeStreamBounded(st);
    } catch {
      return;
    }
    const n = (fs.lookup(N("UF")) ?? fs.lookup(N("F")))?.decodeText?.() || "attachment";
    files.push({ name: n.split(/[\\/]/).pop(), data });
  };
  if (tree instanceof PDFDict)
    (function walk(node, depth) {
      const kv = node.lookup(N("Names"));
      if (kv instanceof PDFArray) for (let i = 1; i < kv.size(); i += 2) addSpec(kv.lookup(i));
      const kids = node.lookup(N("Kids"));
      if (kids instanceof PDFArray && depth < 32) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i), depth + 1);
    })(tree, 0);
  const annots = new Map();
  for (const pg of doc.getPages()) {
    const a = pg.node.lookup(N("Annots"));
    if (a instanceof PDFArray)
      for (let i = 0; i < a.size(); i++) {
        const d = a.lookup(i);
        if (!(d instanceof PDFDict)) continue;
        const s = nm(d.lookup(N("Subtype")));
        if (s === "FileAttachment") addSpec(d.lookup(N("FS")));
        if (s !== "Popup") annots.set(s, (annots.get(s) || 0) + 1);
      }
  }
  let words = 0,
    chars = 0;
  try {
    const js = await openJs(bytes);
    for (let i = 1; i <= js.numPages; i++) {
      progress?.(`Reading text, page ${i}…`);
      const t = (await (await js.getPage(i)).getTextContent()).items.map((x) => x.str + (x.hasEOL ? "\n" : "")).join("");
      chars += t.replace(/\s/g, "").length;
      words += (t.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
    }
    js.destroy();
  } catch {}
  const mark = doc.catalog.lookup(N("MarkInfo")),
    tagged = doc.catalog.has(N("StructTreeRoot")) || (mark instanceof PDFDict && mark.lookup(N("Marked"))?.asBoolean?.());
  const linear = /\/Linearized\s/.test(new TextDecoder("latin1").decode(bytes.subarray(0, 2048)));
  /* /Count leaves out the ones inside a closed bookmark, and some programs write it wrong or not at all */
  const marks = (list) => list.reduce((n, b) => n + 1 + marks(b.kids), 0);
  let fields = 0;
  try {
    fields = doc.getForm().getFields().length;
  } catch {}
  const pct = (n) => (bytes.length ? ` (${Math.round((n / bytes.length) * 100)}%)` : "");
  const sections = [
    [
      "File",
      [
        `Size: ${fmtSize(bytes.length)}`,
        `PDF version: ${catVer && catVer > ver ? catVer : ver}`,
        `Pages: ${doc.getPageCount()}`,
        `Words: ${words.toLocaleString()} · characters without spaces: ${chars.toLocaleString()}`,
        `Tagged for screen readers: ${tagged ? "yes" : "no"}`,
        `Fast web view: ${linear ? "yes" : "no"}`,
        `Bookmarks: ${marks(readOutline(doc))}`,
        `Form fields: ${fields}`,
        `Layers: ${doc.catalog.has(N("OCProperties")) ? "yes" : "no"}`,
      ],
    ],
    [
      "Page sizes",
      [...sizes]
        .map(([k, n]) => `${k}: ${n} page${n === 1 ? "" : "s"}`)
        .concat(rotated ? [`${rotated} page${rotated === 1 ? " is" : "s are"} turned by a rotation setting`] : []),
    ],
    [
      "What takes up the space",
      [
        images.n ? `Pictures: ${fmtSize(bytesBy.pictures)}${pct(bytesBy.pictures)}` : "Pictures: none",
        bytesBy.fonts ? `Embedded fonts: ${fmtSize(bytesBy.fonts)}${pct(bytesBy.fonts)}` : "Embedded fonts: none",
        `Page content and everything else: ${fmtSize(Math.max(0, bytes.length - bytesBy.pictures - bytesBy.fonts))}${pct(Math.max(0, bytes.length - bytesBy.pictures - bytesBy.fonts))}`,
      ],
    ],
    [
      "Pictures",
      images.n
        ? [`${images.n} picture${images.n === 1 ? "" : "s"}, ${fmtSize(images.bytes)}`, ...[...images.kinds].map(([k, n]) => `${k}: ${n}`)]
        : [],
    ],
    [
      "Fonts",
      [...fonts.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(
          (x) =>
            `${x.name} (${x.sub}) · ${x.emb ? (x.subset ? "embedded, only the letters used" : "embedded") : "not embedded: the reader substitutes a font"}`,
        ),
    ],
    ["Comments and markup", [...annots].map(([k, n]) => `${k}: ${n}`)],
    ["Attached files", files.map((x) => `${x.name} (${fmtSize(x.data.length)})`)],
  ];
  return { sections, files };
}
tool({
  id: "file-inspector",
  name: "PDF File Inspector",
  cat: "edit",
  icon: "zoom",
  desc: "See what a PDF is made of: version, page sizes, fonts, pictures, word count, what makes it large, and any attached files.",
  note: "A report only: the file is not changed. Attached files are offered for download.",
  accept: ["pdf"],
  verb: "Inspect",
  async run({ files: [f], progress }) {
    let r;
    try {
      r = await describePdf(f.bytes, progress);
    } catch (e) {
      throw pdfError(e);
    }
    const el = h(
      "div",
      {},
      r.sections.map(([title, items]) =>
        h(
          "div",
          { class: "chk" },
          h("h3", {}, title),
          items.length
            ? h(
                "ul",
                {},
                items.slice(0, 80).map((i) => h("li", {}, i)),
                items.length > 80 && h("li", {}, `and ${items.length - 80} more, listed in the report file`),
              )
            : h("p", {}, "None"),
        ),
      ),
    );
    const report = [`File report for ${f.name}`, "Made on this device by Screenside. The file itself was not changed.", ""]
      .concat(r.sections.flatMap(([t, items]) => [t + ":", ...(items.length ? items.map((i) => "  - " + i) : ["  None"]), ""]))
      .join("\n");
    return {
      files: [one(f, "-file-report", report, "txt"), ...r.files],
      note: `${f.pages} page${f.pages === 1 ? "" : "s"}${r.files.length ? `, ${r.files.length} attached file${r.files.length === 1 ? "" : "s"}` : ""}`,
      el,
    };
  },
});
