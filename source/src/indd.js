/* ---------- InDesign .indd -> PDF of the page previews saved inside it ----------
   The layout format is closed, but InDesign writes XMP metadata into the file, and its xmp:PageInfo holds a JPEG of each of the first pages. */
const INDD_GUID = [0x06, 0x06, 0xed, 0xf5, 0xd8, 0x1d, 0x46, 0xe5, 0xbd, 0x31, 0xef, 0xe7, 0xfe, 0x74, 0xb7, 0x1d];
function bytesFind(u8, pat, from = 0, to = u8.length) {
  for (let i = u8.indexOf(pat[0], from); i >= 0 && i + pat.length <= to; i = u8.indexOf(pat[0], i + 1)) {
    let k = 1;
    while (k < pat.length && u8[i + k] === pat[k]) k++;
    if (k === pat.length) return i;
  }
  return -1;
}
/* [start, end) of each XMP packet; the file keeps older copies too, so there are usually several */
function xmpPackets(u8) {
  const enc = (s) => [...s].map((c) => c.charCodeAt(0)),
    begin = enc("<?xpacket begin"),
    end = enc("<?xpacket end"),
    out = [];
  /* a copy cut short has no end of its own: the next end found then lies past the next packet's start */
  for (let s = bytesFind(u8, begin); s >= 0;) {
    const e = bytesFind(u8, end, s + begin.length);
    if (e < 0) break;
    const next = bytesFind(u8, begin, s + begin.length, e);
    if (next < 0) out.push([s, e]);
    s = next >= 0 ? next : bytesFind(u8, begin, e);
  }
  return out;
}
const xmpKid = (el, name) => [...el.children].find((c) => c.localName === name);
const xmpProp = (el, name) => {
  const a = [...el.attributes].find((a) => a.localName === name);
  return a ? a.value : xmpKid(el, name)?.textContent.trim();
};
const xmpItems = (el) => {
  const list = el && [...el.children].find((c) => /^(Seq|Alt|Bag)$/.test(c.localName));
  return list ? [...list.children].map((li) => xmpKid(li, "Description") || li) : [];
};
const INDD_UNIT = { Inches: 72, Millimeters: 72 / 25.4, Centimeters: 72 / 2.54, Picas: 12, Points: 1, Pixels: 1 };
/* the page previews of one packet's own (top-level) description; placed files' metadata sits deeper, in xmpMM:Pantry.
   A save without previews still gives its date, so older previews are not passed off as current. */
function inddPacket(xml) {
  const rdf = xmlDoc(xml).getElementsByTagNameNS("*", "RDF")[0];
  if (!rdf) return null;
  const ds = [...rdf.children].filter((c) => c.localName === "Description"),
    prop = (k) => ds.map((d) => xmpProp(d, k)).find(Boolean) || "";
  const tool = prop("CreatorTool"),
    date = Date.parse(prop("MetadataDate") || prop("ModifyDate")) || 0;
  for (const d of ds) {
    const shots = xmpItems(xmpKid(d, "PageInfo")),
      thumbs = shots.length ? shots : xmpItems(xmpKid(d, "Thumbnails"));
    const pages = thumbs
      .map((t) => ({
        n: +xmpProp(t, "PageNumber") || 0,
        w: +xmpProp(t, "width") || 0,
        h: +xmpProp(t, "height") || 0,
        fmt: xmpProp(t, "format") || "JPEG",
        b64: xmpProp(t, "image") || "",
      }))
      .filter((p) => /jpe?g/i.test(p.fmt) && p.b64)
      .sort((a, b) => a.n - b.n);
    if (!pages.length) continue;
    const ms = xmpKid(d, "MaxPageSize"),
      u = (ms && INDD_UNIT[xmpProp(ms, "unit")]) || 0;
    return { pages, tool, date, total: +prop("NPages") || 0, max: u ? [+xmpProp(ms, "w") * u, +xmpProp(ms, "h") * u] : null };
  }
  return { pages: [], tool, date, own: /application\/x-indesign/.test(prop("format")) };
}
/* report.info gets what the PDF cannot show as it is in InDesign: pages without a preview, previews that could not be read, a guessed page size */
async function inddToPdf(bytes, name, report) {
  if (bytes.length < 16 || INDD_GUID.some((b, i) => bytes[i] !== b)) throw new Error(`${name} is not an InDesign document.`);
  const utf8 = new TextDecoder();
  let best = null,
    last = 0;
  for (const [s, e] of xmpPackets(bytes)) {
    const p = inddPacket(utf8.decode(bytes.subarray(s, e)) + "<?xpacket end='r'?>");
    if (!p) continue;
    if (!p.pages.length) {
      if (p.own && /InDesign/.test(p.tool)) last = Math.max(last, p.date);
      continue;
    }
    p.rank = [+/InDesign/.test(p.tool), p.date, p.pages.length, e - s];
    const k = best ? p.rank.findIndex((v, i) => v !== best.rank[i]) : 0;
    if (k >= 0 && (!best || p.rank[k] > best.rank[k])) best = p; /* prefer InDesign's own, then the latest save, then the most pages */
  }
  const fix = "In InDesign, turn on Preferences > File Handling > Always Save Preview Images with Documents, save the file, and try again.";
  if (!best) throw new Error(`${name} holds no page previews. ${fix}`);
  if (last > best.date) throw new Error(`${name} was last saved without page previews; the ones inside are from an older version. ${fix}`);
  const doc = await PDFDocument.create(),
    bad = [],
    sized = best.max?.every((v) => v > 0 && v < 14400);
  for (const p of best.pages) {
    let img;
    try {
      img = await doc.embedJpg(Uint8Array.from(atob(p.b64.replace(/\s+/g, "")), (c) => c.charCodeAt(0)));
    } catch {
      bad.push(p.n || "?");
      continue;
    }
    const [mw, mh] = sized ? best.max : [612, 792],
      k = Math.min(mw / img.width, mh / img.height);
    doc.addPage([img.width * k, img.height * k]).drawImage(img, { x: 0, y: 0, width: img.width * k, height: img.height * k });
  }
  if (!doc.getPageCount()) throw new Error(`${name}: its page previews could not be read. The file may be damaged.`);
  const n = doc.getPageCount(),
    shown = best.pages.map((p) => p.n).filter((x) => x && !bad.includes(x));
  if (best.total > n)
    report?.info.push(
      `${name} has ${best.total} pages but holds a preview of only ${n}${shown.length ? ` (page${shown.length === 1 ? "" : "s"} ${shown.join(", ")})` : ""}, so the PDF has ${n} page${n === 1 ? "" : "s"}`,
    );
  if (bad.length) report?.info.push(`${name}: the preview of page ${bad.join(", ")} could not be read and is left out`);
  if (!sized) report?.info.push(`${name} does not record its page size, so the pages are sized to fit US Letter`);
  else if (n > 1) report?.info.push(`${name}: every page is sized from the document's largest page, keeping each preview's shape`);
  return await doc.save();
}
