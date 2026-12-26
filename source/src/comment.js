/* ---------- comments that belong to the PDF, so other readers show them and people can answer them ---------- */
const COMMENT_KINDS = {
  Text: "Note",
  FreeText: "Text box",
  Highlight: "Highlight",
  Underline: "Underline",
  StrikeOut: "Crossed out",
  Squiggly: "Wavy underline",
  Square: "Rectangle",
  Circle: "Ellipse",
  Line: "Line",
  Polygon: "Shape",
  PolyLine: "Line",
  Ink: "Drawing",
  Stamp: "Stamp",
  Caret: "Insertion mark",
};
const HIDDEN_FLAG = 2,
  PRINT_FLAG = 4,
  /* a reply hangs under its comment; readers that do not thread replies must not draw a second icon on top of the first */
  REPLY_FLAGS = 30;
/* every annotation of a page, as [entry in /Annots, dictionary] */
function pageAnnots(doc, page) {
  const list = page.node.lookup(PDFName.of("Annots"));
  return list instanceof PDFArray ? list.asArray().map((r) => [r, r instanceof PDFRef ? doc.context.lookup(r) : r]) : [];
}
const annotName = (d, key) => {
  const v = d.lookup(PDFName.of(key));
  return v instanceof PDFName ? v.decodeText() : "";
};
const annotText = (d, key) => {
  const v = d.lookup(PDFName.of(key));
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText().replace(/\r\n?/g, "\n").trim() : "";
};
function annotDate(d) {
  for (const k of ["CreationDate", "M"]) {
    const v = d.lookup(PDFName.of(k));
    try {
      if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeDate().getTime();
    } catch {
      /* not a date: some programs write free text here */
    }
  }
  return null;
}
/* The comments already in a file, replies under the comment they answer. A key is "page:place in the page's list". */
async function readComments(bytes, js) {
  const doc = await loadDoc(bytes),
    N = PDFName.of,
    out = [];
  for (const [i, page] of doc.getPages().entries()) {
    const all = pageAnnots(doc, page);
    if (!all.length) continue;
    const vp = (await js.getPage(i + 1)).getViewport({ scale: 1 }),
      at = new Map(),
      items = [];
    all.forEach(([r, d], j) => {
      if (!(d instanceof PDFDict)) return;
      const kind = annotName(d, "Subtype"),
        parent = d.get(N("IRT")),
        flags = d.lookup(N("F"));
      if (!Object.hasOwn(COMMENT_KINDS, kind)) return;
      if (!parent && flags instanceof PDFNumber && flags.asNumber() & HIDDEN_FLAG) return;
      /* "accepted", "completed" and the like are kept in the file as replies, but nobody wrote them */
      const it = {
        key: `${i}:${j}`,
        kind,
        up: parent instanceof PDFRef ? parent.tag : null,
        shown: !d.has(N("StateModel")) && annotName(d, "RT") !== "Group",
        text: annotText(d, "Contents"),
        by: annotText(d, "T"),
        at: annotDate(d),
        d,
      };
      if (r instanceof PDFRef) at.set(r.tag, it);
      items.push(it);
    });
    const top = (it) => {
      const seen = new Set();
      while (it.up && at.has(it.up) && !seen.has(it)) (seen.add(it), (it = at.get(it.up)));
      return it;
    };
    for (const it of items) {
      if (top(it) !== it) continue;
      const box = it.d.lookup(N("Rect")),
        nums = box instanceof PDFArray ? box.asArray().map((n) => (n = doc.context.lookup(n)) instanceof PDFNumber && n.asNumber()) : [];
      if (nums.length !== 4 || !nums.every(Number.isFinite)) continue;
      const [x0, y0] = vp.convertToViewportPoint(nums[0], nums[1]),
        [x1, y1] = vp.convertToViewportPoint(nums[2], nums[3]);
      out.push({
        type: "old",
        page: i,
        x: Math.min(x0, x1),
        y: Math.min(y0, y1),
        w: Math.abs(x1 - x0),
        h: Math.abs(y1 - y0),
        key: it.key,
        kind: it.kind,
        text: it.text,
        by: it.by,
        at: it.at,
        replies: items
          .filter((x) => x !== it && x.shown && top(x) === it)
          .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
          .map((x) => ({ key: x.key, text: x.text, by: x.by, at: x.at })),
      });
    }
  }
  return out;
}
const NOTE_ICON =
  "1 .8 .22 rg .06 .11 .27 RG 1 w 1 j 1.5 6 m 1.5 18.5 l 18.5 18.5 l 18.5 6 l 10 6 l 5.500 1.5 l 5.500 6 l h B 5 14.500 m 15 14.500 l 5 10.500 m 12 10.500 l S";
const MARK_COLOR = [1, 0.84, 0.25];
/* Puts the comments in objs into the file: new ones and replies are added, removed ones leave it together with their replies. */
async function writeComments(bytes, js, objs) {
  const doc = await loadDoc(bytes),
    ctx = doc.context,
    N = PDFName.of,
    pages = doc.getPages(),
    now = new Date();
  let serial = 0;
  const at = (key) => {
    const [i, j] = key.split(":").map(Number),
      list = pages[i].node.lookup(N("Annots"));
    /* a comment written straight into the list needs an address before anything can answer it */
    if (!(list.get(j) instanceof PDFRef)) list.set(j, ctx.register(list.get(j)));
    return list.get(j);
  };
  const add = (page, dict) => {
    const ref = ctx.register(ctx.obj(dict));
    let list = page.node.lookup(N("Annots"));
    if (!(list instanceof PDFArray)) page.node.set(N("Annots"), (list = ctx.obj([])));
    list.push(ref);
    return ref;
  };
  const words = (c) => ({
    Type: "Annot",
    Contents: PDFHexString.fromText(c.text.replace(/\n/g, "\r")),
    ...(c.by && { T: PDFHexString.fromText(c.by) }),
    M: PDFString.fromDate(new Date(c.at ?? now)),
    CreationDate: PDFString.fromDate(new Date(c.at ?? now)),
    NM: PDFString.of(`screenside-${now.getTime().toString(36)}-${++serial}`),
  });
  const looks = (ops, box, extra) => ctx.register(ctx.stream(ops, { Type: "XObject", Subtype: "Form", FormType: 1, BBox: box, ...extra }));
  const num = (n) => +n.toFixed(2);
  const gone = [];
  for (const o of objs) {
    if (o.gone) {
      gone.push(at(o.key));
      continue;
    }
    const page = pages[o.page];
    let ref, rect;
    if (o.type === "old") {
      const live = o.replies.some((r) => !r.key && r.text.trim());
      for (const r of o.replies) if (r.gone) gone.push(at(r.key));
      if (!live) continue;
      ref = at(o.key);
      rect = ctx.lookup(ref).get(N("Rect"));
    } else {
      const vp = (await js.getPage(o.page + 1)).getViewport({ scale: 1 }),
        pt = (x, y) => vp.convertToPdfPoint(x, y).map(num),
        around = (pts) => {
          const xs = pts.map((p) => p[0]),
            ys = pts.map((p) => p[1]);
          return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        };
      if (o.type === "note") {
        rect = around([pt(o.x, o.y), pt(o.x + o.w, o.y + o.h)]);
        /* on a page stored on its side the icon is turned back, so it is upright for the reader */
        const turn = (((vp.rotation % 360) + 360) % 360) / 90,
          [c, s] = [
            [1, 0],
            [0, 1],
            [-1, 0],
            [0, -1],
          ][turn];
        ref = add(page, {
          ...words(o),
          Subtype: "Text",
          Name: "Comment",
          Rect: rect,
          P: page.ref,
          F: PRINT_FLAG,
          C: MARK_COLOR,
          AP: { N: looks(NOTE_ICON, [0, 0, 20, 20], { Matrix: [c, s, -s, c, 0, 0] }) },
        });
      } else {
        /* corners in the order Acrobat reads them: top left, top right, bottom left, bottom right */
        const quads = (o.quads || [[o.x, o.y, o.w, o.h]]).map(([x, y, w, hh]) => [
          pt(x, y),
          pt(x + w, y),
          pt(x, y + hh),
          pt(x + w, y + hh),
        ]);
        rect = around(quads.flat());
        const ops =
          `/G gs ${MARK_COLOR.join(" ")} rg ` +
          quads.map(([a, b, c, d]) => `${a.join(" ")} m ${b.join(" ")} l ${d.join(" ")} l ${c.join(" ")} l h f`).join(" ");
        ref = add(page, {
          ...words(o),
          Subtype: "Highlight",
          Rect: rect,
          QuadPoints: quads.flat(2),
          P: page.ref,
          F: PRINT_FLAG,
          C: MARK_COLOR,
          AP: {
            N: looks(ops, rect, {
              Resources: { ExtGState: { G: { Type: "ExtGState", BM: "Multiply" } } },
              Group: { Type: "Group", S: "Transparency" },
            }),
          },
        });
      }
    }
    for (const r of o.replies || [])
      if (!r.key && r.text.trim()) add(page, { ...words(r), Subtype: "Text", Rect: rect, P: page.ref, F: REPLY_FLAGS, IRT: ref, RT: "R" });
  }
  if (gone.length) {
    /* what is removed takes along everything that answers it, and the pop-up windows of all of those */
    const out = new Set(gone.map((r) => r.tag)),
      all = pages.flatMap((p) => pageAnnots(doc, p)).filter(([r, d]) => r instanceof PDFRef && d instanceof PDFDict);
    for (let n = -1; n !== out.size;) {
      n = out.size;
      for (const [r, d] of all)
        if (["IRT", "Parent"].some((k) => d.get(N(k)) instanceof PDFRef && out.has(d.get(N(k)).tag))) out.add(r.tag);
    }
    for (const p of pages) {
      const list = pageAnnots(doc, p).map(([r]) => r),
        keep = list.filter((r) => !(r instanceof PDFRef && out.has(r.tag)));
      if (keep.length < list.length) keep.length ? p.node.set(N("Annots"), ctx.obj(keep)) : p.node.delete(N("Annots"));
    }
    for (const [r] of all) if (out.has(r.tag)) ctx.delete(r);
    /* and their words and drawings leave the file, not only the page */
    await doc.flush();
    dropUnreachable(doc);
  }
  return doc.save();
}
/* The words under a box dragged across a page, line by line, as [x, y, width, height] each, and what they say.
   Whole words are taken. Text that does not run straight across the page is taken a piece at a time. */
function wordsUnder(content, vp, b) {
  const lines = [];
  for (const it of content.items) {
    if (!it.str?.trim()) continue;
    const t = pdfjsLib.Util.transform(vp.transform, it.transform),
      size = Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]),
      len = Math.hypot(t[0], t[1]) || 1,
      W = it.width * Math.hypot(vp.transform[0], vp.transform[1]),
      level = Math.abs(t[1]) < 0.02 * len && t[0] > 0 && it.dir !== "rtl";
    if (!W || !size) continue;
    let parts;
    if (level) {
      measureCtx.font = `100px ${content.styles[it.fontName]?.fontFamily || "sans-serif"}`;
      const full = measureCtx.measureText(it.str).width || 1,
        x = (n) => t[4] + (measureCtx.measureText(it.str.slice(0, n)).width / full) * W;
      parts = [...it.str.matchAll(/\S+/g)].map((m) => ({ s: m[0], x0: x(m.index), x1: x(m.index + m[0].length) }));
      for (const p of parts) Object.assign(p, { y0: t[5] - size * 0.8, y1: t[5] + size * 0.24 });
    } else {
      const xs = [0, W].flatMap((d) => [-0.24, 0.8].map((u) => t[4] + (t[0] / len) * d + t[2] * u)),
        ys = [0, W].flatMap((d) => [-0.24, 0.8].map((u) => t[5] + (t[1] / len) * d + t[3] * u));
      parts = [{ s: it.str.trim(), x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }];
    }
    for (const p of parts) {
      const across = Math.min(b.x + b.w, p.x1) - Math.max(b.x, p.x0),
        down = Math.min(b.y + b.h, p.y1) - Math.max(b.y, p.y0);
      if (across < Math.min(p.x1 - p.x0, b.w) * 0.35 || down < Math.min(p.y1 - p.y0, Math.max(b.h, 0.1)) * 0.45) continue;
      const last = lines[lines.length - 1],
        tall = p.y1 - p.y0;
      if (level && last?.level && Math.abs(last.y1 - p.y1) < tall * 0.35 && p.x0 - last.x1 < tall && p.x0 >= last.x0) {
        last.s += (p.x0 - last.x1 > tall * 0.08 ? " " : "") + p.s;
        last.x1 = p.x1;
        last.y0 = Math.min(last.y0, p.y0);
        last.y1 = Math.max(last.y1, p.y1);
      } else lines.push({ ...p, level });
    }
  }
  return { quads: lines.map((l) => [l.x0, l.y0, l.x1 - l.x0, l.y1 - l.y0]), said: lines.map((l) => l.s).join(" ") };
}
/* A copy only for the printer. Without comments, everything the comment list shows is taken off and the rest stays: form answers, links,
   the page itself. With them, each is marked as printable, since some programs leave that out. */
async function printCopy(bytes, withComments) {
  const doc = await loadDoc(bytes),
    N = PDFName.of;
  for (const page of doc.getPages()) {
    const all = pageAnnots(doc, page),
      isComment = (d) =>
        d instanceof PDFDict && (Object.hasOwn(COMMENT_KINDS, annotName(d, "Subtype")) || annotName(d, "Subtype") === "Popup");
    if (!withComments) {
      const keep = all.filter(([, d]) => !isComment(d)).map(([r]) => r);
      if (keep.length < all.length) page.node.set(N("Annots"), doc.context.obj(keep));
      continue;
    }
    for (const [, d] of all) {
      if (!isComment(d)) continue;
      const f = d.lookup(N("F")),
        answer = d.has(N("IRT")) && annotName(d, "RT") !== "Group";
      d.set(N("F"), PDFNumber.of((f instanceof PDFNumber ? f.asNumber() : 0) | PRINT_FLAG | (answer ? HIDDEN_FLAG : 0)));
    }
  }
  return doc.save();
}
