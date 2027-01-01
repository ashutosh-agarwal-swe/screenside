/* ---------- bookmarks (the PDF "outline") and links by name ----------
   Copying pages into a new file leaves both behind: bookmarks hang off the source's catalog, and a link can name its target
   ("chapter2") in a table that is not copied either. */
const OUTLINE_MAX = 20000;
/* resolves a destination in any of its forms to { page: 0-based index, view: what follows the page in the array } or null */
function destReader(doc) {
  const ctx = doc.context,
    N = PDFName.of,
    cat = doc.catalog,
    at = new Map(doc.getPages().map((p, i) => [p.ref.tag, i])),
    text = (v) => (v instanceof PDFString || v instanceof PDFHexString || v instanceof PDFName ? v.decodeText() : null);
  let named = null;
  const names = () => {
    if (named) return named;
    named = new Map();
    const old = cat.lookup(N("Dests"));
    if (old instanceof PDFDict) for (const [k, v] of old.entries()) named.set(k.decodeText(), v);
    const seen = new Set();
    const walk = (node, depth) => {
      if (!(node instanceof PDFDict) || seen.has(node) || depth > 32) return;
      seen.add(node);
      const kv = node.lookup(N("Names")),
        kids = node.lookup(N("Kids"));
      if (kv instanceof PDFArray) for (let i = 0; i + 1 < kv.size(); i += 2) named.set(text(kv.lookup(i)) ?? "", kv.get(i + 1));
      if (kids instanceof PDFArray) for (const k of kids.asArray()) walk(ctx.lookup(k), depth + 1);
    };
    const nd = cat.lookup(N("Names"));
    if (nd instanceof PDFDict) walk(nd.lookup(N("Dests")), 0);
    return named;
  };
  return function read(v, hops = 0) {
    v = ctx.lookup(v);
    if (hops > 4 || v == null) return null;
    if (v instanceof PDFDict) return read(v.get(N("D")), hops + 1);
    const nm = text(v);
    if (nm != null) return names().has(nm) ? read(names().get(nm), hops + 1) : null;
    if (!(v instanceof PDFArray) || !v.size()) return null;
    const first = v.get(0),
      page = first instanceof PDFRef ? at.get(first.tag) : first instanceof PDFNumber ? first.asNumber() : undefined;
    if (page == null || !(page >= 0 && page < at.size)) return null;
    /* numbers, names and nulls only, so nothing of the source file is dragged along */
    const view = v
      .asArray()
      .slice(1, 7)
      .map((x) => ctx.lookup(x) ?? PDFNull);
    return { page, view: view.every((x) => x instanceof PDFNumber || x instanceof PDFName || x === PDFNull) ? view : [N("Fit")] };
  };
}
/* the bookmarks as a tree of { title, page, view, open, kids }; page is null for one that only groups others or points elsewhere */
function readOutline(doc) {
  const ctx = doc.context,
    N = PDFName.of,
    root = doc.catalog.lookup(N("Outlines"));
  if (!(root instanceof PDFDict)) return [];
  const read = destReader(doc),
    seen = new Set();
  let n = 0;
  const walk = (ref, depth) => {
    const out = [];
    for (let d = ctx.lookup(ref); d instanceof PDFDict && !seen.has(d) && n < OUTLINE_MAX; d = d.lookup(N("Next"))) {
      seen.add(d);
      n++;
      const t = d.lookup(N("Title")),
        act = d.lookup(N("A")),
        go = act instanceof PDFDict && act.lookup(N("S")) === N("GoTo") ? act.get(N("D")) : undefined,
        dest = read(d.get(N("Dest")) ?? go);
      out.push({
        title: t instanceof PDFString || t instanceof PDFHexString ? cleanText(t.decodeText()).trim() || "Untitled" : "Untitled",
        page: dest ? dest.page : null,
        view: dest?.view,
        open: (d.lookup(N("Count"))?.asNumber?.() ?? 0) > 0,
        kids: depth < 32 ? walk(d.get(N("First")), depth + 1) : [],
      });
    }
    return out;
  };
  return walk(root.get(N("First")), 0);
}
/* keeps the bookmarks whose page is still there; move(page) gives the page's new index, or null when it is gone */
const moveOutline = (items, move) =>
  items.flatMap((b) => {
    const kids = moveOutline(b.kids, move),
      page = b.page == null ? null : move(b.page);
    if (page != null) return [{ ...b, page, kids }];
    return kids.length ? [{ ...b, page: kids[0].page, view: kids[0].view, kids }] : [];
  });
function writeOutline(doc, items) {
  const ctx = doc.context,
    N = PDFName.of,
    pages = doc.getPages();
  doc.catalog.delete(N("Outlines"));
  if (!items.length) return 0;
  let total = 0;
  const put = (list, parent) => {
    const refs = list.map(() => ctx.nextRef());
    let shown = 0;
    list.forEach((b, i) => {
      const d = ctx.obj({ Title: PDFHexString.fromText(b.title), Parent: parent });
      if (i) d.set(N("Prev"), refs[i - 1]);
      if (i < refs.length - 1) d.set(N("Next"), refs[i + 1]);
      if (b.page != null && pages[b.page]) d.set(N("Dest"), ctx.obj([pages[b.page].ref, ...(b.view?.length ? b.view : [N("Fit")])]));
      total++;
      shown++;
      if (b.kids?.length) {
        const k = put(b.kids, refs[i]);
        d.set(N("First"), k.refs[0]);
        d.set(N("Last"), k.refs[k.refs.length - 1]);
        d.set(N("Count"), PDFNumber.of(b.open ? k.shown : -k.shown));
        if (b.open) shown += k.shown;
      }
      ctx.assign(refs[i], d);
    });
    return { refs, shown };
  };
  const root = ctx.nextRef(),
    top = put(items, root);
  ctx.assign(root, ctx.obj({ Type: "Outlines", First: top.refs[0], Last: top.refs[top.refs.length - 1], Count: top.shown }));
  doc.catalog.set(N("Outlines"), root);
  return total;
}
/* writes the page a named link leads to into the link itself, so it still works once the table of names is gone */
function explicitLinks(doc) {
  const N = PDFName.of,
    ctx = doc.context,
    pages = doc.getPages();
  let read = null;
  const isName = (v) => v instanceof PDFString || v instanceof PDFHexString || v instanceof PDFName;
  for (const p of pages) {
    const annots = p.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (const r of annots.asArray()) {
      const d = ctx.lookup(r);
      if (!(d instanceof PDFDict) || d.lookup(N("Subtype")) !== N("Link")) continue;
      const act = d.lookup(N("A")),
        holder = isName(d.lookup(N("Dest")))
          ? [d, "Dest"]
          : act instanceof PDFDict && isName(act.lookup(N("D"))) && act.lookup(N("S")) === N("GoTo")
            ? [act, "D"]
            : null;
      if (!holder) continue;
      const to = (read ||= destReader(doc))(holder[0].get(N(holder[1])));
      if (to) holder[0].set(N(holder[1]), ctx.obj([pages[to.page].ref, ...to.view]));
    }
  }
}
/* adds pages of one file to the end of another, with their links to each other intact and nothing else of the source */
async function appendPages(out, doc, indices = doc.getPageIndices()) {
  const base = out.getPageCount();
  for (const p of await copyPagesClean(out, doc, indices)) out.addPage(p);
  const to = new Map();
  indices.forEach((from, k) => to.has(from) || to.set(from, base + k));
  return { base, outline: moveOutline(readOutline(doc), (i) => to.get(i) ?? null) };
}

/* ---------- moving a page's content with its form fields, links and comments ---------- */
const atM = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];
/* m first, then n */
const mulM = (m, n) => [...atM([...n.slice(0, 4), 0, 0], m[0], m[1]), ...atM([...n.slice(0, 4), 0, 0], m[2], m[3]), ...atM(n, m[4], m[5])];
const boxM = (m, [x1, y1, x2, y2]) => {
  const p = [atM(m, x1, y1), atM(m, x2, y1), atM(m, x1, y2), atM(m, x2, y2)],
    xs = p.map((q) => q[0]),
    ys = p.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
/* moves one annotation by the matrix m: where it is, how large its text and lines are, and which way up its appearance is */
function moveAnnot(ctx, d, m) {
  const N = PDFName.of,
    k = Math.hypot(m[0], m[1]),
    turn = Math.atan2(m[1], m[0]),
    get = (o, key) => (o instanceof PDFDict ? o.lookup(N(key)) : undefined),
    nums = (a) => a.asArray().map((x) => ctx.lookup(x)?.asNumber?.() ?? 0),
    points = (a) => {
      const v = nums(a);
      return ctx.obj(v.flatMap((_, i) => (i % 2 ? atM(m, v[i - 1], v[i]) : [])));
    };
  if (get(d, "Rect") instanceof PDFArray) d.set(N("Rect"), ctx.obj(boxM(m, nums(get(d, "Rect")))));
  for (const key of ["QuadPoints", "Vertices", "L", "CL"]) if (get(d, key) instanceof PDFArray) d.set(N(key), points(get(d, key)));
  for (const key of ["InkList", "Path"])
    if (get(d, key) instanceof PDFArray)
      d.set(
        N(key),
        ctx.obj(
          get(d, key)
            .asArray()
            .map((x) => points(ctx.lookup(x))),
        ),
      );
  if (get(d, "RD") instanceof PDFArray) turn ? d.delete(N("RD")) : d.set(N("RD"), ctx.obj(nums(get(d, "RD")).map((x) => x * k)));
  const bs = get(d, "BS");
  if (bs instanceof PDFDict && get(bs, "W")) {
    const c = bs.clone(ctx);
    c.set(N("W"), PDFNumber.of(get(bs, "W").asNumber() * k));
    d.set(N("BS"), c);
  }
  /* the text size, which a field can take from the field it belongs to or from the form */
  let da = null;
  for (let up = d, seen = new Set(); up instanceof PDFDict && !seen.has(up) && !(da = get(up, "DA")); up = get(up, "Parent")) seen.add(up);
  if (!da && get(d, "Subtype") === N("Widget")) da = get(ctx.lookup(ctx.trailerInfo.Root)?.lookup(N("AcroForm")), "DA");
  if (da instanceof PDFString || da instanceof PDFHexString)
    d.set(N("DA"), PDFString.of(da.decodeText().replace(/([\d.]+)(\s+Tf)/, (_, n, tf) => +(n * k).toFixed(3) + tf)));
  if (!turn) return;
  const spin = [Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0].map((x) => +x.toFixed(6)),
    turned = (s) => {
      if (!(s instanceof PL.PDFStream)) return s;
      const c = s.clone(ctx),
        own = c.dict.lookup(N("Matrix"));
      c.dict.set(N("Matrix"), ctx.obj(mulM(own instanceof PDFArray ? nums(own) : [1, 0, 0, 1, 0, 0], spin)));
      return ctx.register(c);
    };
  const ap = get(d, "AP");
  if (ap instanceof PDFDict) {
    const out = ctx.obj({});
    for (const [key, v] of ap.entries()) {
      const s = ctx.lookup(v),
        states = s instanceof PDFDict ? ctx.obj({}) : null;
      if (states) for (const [name, x] of s.entries()) states.set(name, turned(ctx.lookup(x)));
      out.set(key, states || turned(s));
    }
    d.set(N("AP"), out);
  }
  const mk = get(d, "MK");
  if (mk instanceof PDFDict) {
    const c = mk.clone(ctx),
      r = get(mk, "R")?.asNumber?.() ?? 0;
    c.set(N("R"), PDFNumber.of((((r + Math.round((turn * 180) / Math.PI)) % 360) + 360) % 360));
    d.set(N("MK"), c);
  }
}
/* Points every link, bookmark and named place at where its page has gone: to(page reference) gives { ref, m, v }, the page it is on now,
   the matrix its content moved by and the size it had, or nothing for a page that has not moved. */
function moveDests(doc, to) {
  const ctx = doc.context,
    num = (x) => ctx.lookup(x)?.asNumber?.();
  const visit = (o) => {
    if (o instanceof PL.PDFStream) o = o.dict;
    if (o instanceof PDFDict) return o.values().forEach(visit);
    if (!(o instanceof PDFArray)) return;
    const at = o.size() > 1 && o.get(0) instanceof PDFRef && o.get(1) instanceof PDFName && to(o.get(0));
    if (!at) return o.asArray().forEach(visit);
    const { ref, m, v } = at,
      kind = o.get(1).decodeText(),
      turned = Math.abs(m[1]) > 1e-6,
      args = o.asArray().slice(2).map(num),
      left = v.x0,
      top = v.y0 + v.h;
    let out = ["Fit"];
    if (kind === "XYZ") out = ["XYZ", ...atM(m, args[0] ?? left, args[1] ?? top), args[2] ?? 0];
    else if (kind === "FitR" && args.length > 3) out = ["FitR", ...boxM(m, args)];
    else if (/^FitB?H$/.test(kind) && !turned) out = ["FitH", atM(m, left, args[0] ?? top)[1]];
    else if (/^FitB?V$/.test(kind) && !turned) out = ["FitV", atM(m, args[0] ?? left, top)[0]];
    while (o.size()) o.remove(0);
    for (const x of [ref, ...out]) o.push(x instanceof PDFRef ? x : typeof x === "string" ? PDFName.of(x) : PDFNumber.of(x));
  };
  for (const [, o] of ctx.enumerateIndirectObjects()) visit(o);
}
/* Scales a page onto a sheet of W by H points (as it is displayed) where it stands, so text, fields, links and bookmarks all go with it. */
function fitPage(doc, page, W, H, k) {
  const ctx = doc.context,
    N = PDFName.of,
    v = viewInfo(page),
    node = page.node,
    [uw, uh] = v.R % 180 ? [H, W] : [W, H],
    m = [k, 0, 0, k, (uw - v.w * k) / 2 - v.x0 * k, (uh - v.h * k) / 2 - v.y0 * k],
    body = node.Contents();
  if (body) {
    const old = body instanceof PDFArray ? body.asArray() : [node.get(N("Contents"))],
      stream = (...ops) => ctx.register(ctx.contentStream(ops)),
      clip = [PL.rectangle(v.x0, v.y0, v.w, v.h), PL.clip(), PL.endPath()];
    node.set(
      N("Contents"),
      ctx.obj([stream(pushGraphicsState(), concatTransformationMatrix(...m), ...clip), ...old, stream(popGraphicsState())]),
    );
    /* a pattern or gradient is laid out from the corner of the page, not by the matrix above, so it is moved itself */
    const pats = node.Resources()?.lookup(N("Pattern"));
    if (pats instanceof PDFDict) {
      const res = node.Resources().clone(ctx),
        set = ctx.obj({});
      for (const [name, r] of pats.entries()) {
        const c = ctx.lookup(r).clone(ctx),
          d = c instanceof PDFDict ? c : c.dict,
          own = d.lookup(N("Matrix"));
        d.set(
          N("Matrix"),
          ctx.obj(mulM(own instanceof PDFArray ? own.asArray().map((x) => ctx.lookup(x).asNumber()) : [1, 0, 0, 1, 0, 0], m)),
        );
        set.set(name, ctx.register(c));
      }
      res.set(N("Pattern"), set);
      node.set(N("Resources"), res);
    }
  }
  const annots = node.Annots();
  if (annots) for (const r of annots.asArray()) if (ctx.lookup(r) instanceof PDFDict) moveAnnot(ctx, ctx.lookup(r), m);
  for (const key of ["BleedBox", "TrimBox", "ArtBox", "UserUnit", "Thumb"]) node.delete(N(key));
  page.setMediaBox(0, 0, uw, uh);
  page.setCropBox(0, 0, uw, uh);
  return { ref: page.ref, m, v };
}
/* Puts a picture in place of what a page shows. Its links and bookmarks still work; its fields and comments are part of the picture. */
async function pictureInPlace(doc, page, jpg) {
  const ctx = doc.context,
    N = PDFName.of,
    img = await doc.embedJpg(jpg),
    links = (page.node.Annots()?.asArray() ?? []).filter((r) => ctx.lookup(r)?.lookup?.(N("Subtype")) === N("Link"));
  for (const key of ["Contents", "Annots", "Thumb", "StructParents", "Metadata", "PieceInfo", "AA"]) page.node.delete(N(key));
  page.node.set(N("Resources"), ctx.obj({}));
  if (links.length) page.node.set(N("Annots"), ctx.obj(links));
  await inView(page, (v) => page.drawImage(img, { x: 0, y: 0, width: v.W, height: v.H }));
}
/* after pages were replaced: lists the fields that are left, and drops what only the old pages used */
async function tidyPages(doc, all) {
  const ctx = doc.context,
    N = PDFName.of,
    form = doc.catalog.lookup(N("AcroForm")),
    on = new Set(doc.getPages().flatMap((p) => p.node.Annots()?.asArray() ?? []));
  /* a field stays while one of its boxes is still on a page; one that never had a box (a hidden helper value) stays too */
  const keep = (list, depth = 0) =>
    list.asArray().filter((r) => {
      const d = ctx.lookup(r),
        kids = d instanceof PDFDict && d.lookup(N("Kids"));
      if (!(d instanceof PDFDict) || depth > 32) return false;
      if (kids instanceof PDFArray && kids.size()) {
        const left = keep(kids, depth + 1);
        d.set(N("Kids"), ctx.obj(left));
        return left.length > 0;
      }
      return on.has(r) || !(d.lookup(N("Subtype")) === N("Widget") || d.has(N("Rect")));
    });
  if (form instanceof PDFDict && form.lookup(N("Fields")) instanceof PDFArray) {
    const left = keep(form.lookup(N("Fields")));
    left.length ? form.set(N("Fields"), ctx.obj(left)) : doc.catalog.delete(N("AcroForm"));
    if (form.lookup(N("CO")) instanceof PDFArray) form.set(N("CO"), ctx.obj(keep(form.lookup(N("CO")))));
  }
  if (all) for (const key of ["StructTreeRoot", "MarkInfo"]) doc.catalog.delete(N(key));
  await doc.flush();
  dropUnreachable(doc);
}
