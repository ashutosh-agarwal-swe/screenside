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
