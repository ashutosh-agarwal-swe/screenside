/* ---------- PDF/A: Ghostscript compiled to WebAssembly, run in a worker so the page keeps responding ---------- */
/* the sRGB output intent every PDF/A file needs, using the colour profile built into Ghostscript */
const PDFA_DEF = `%!
[/_objdef {icc_PDFA} /type /stream /OBJ pdfmark
[{icc_PDFA} <</N 3>> /PUT pdfmark
[{icc_PDFA} (%rom%iccprofiles/srgb.icc) (r) file /PUT pdfmark
[/_objdef {OutputIntent_PDFA} /type /dict /OBJ pdfmark
[{OutputIntent_PDFA} << /Type /OutputIntent /S /GTS_PDFA1 /DestOutputProfile {icc_PDFA} /OutputConditionIdentifier (sRGB) /Info (sRGB IEC61966-2.1) >> /PUT pdfmark
[{Catalog} <</OutputIntents [ {OutputIntent_PDFA} ]>> /PUT pdfmark
`;
/* The converter is a large C program reading untrusted files. It already runs walled off in WebAssembly, in its own worker, under the page's
   policy; before it starts, the worker also gives up every way to reach a network, storage or another worker. */
const GS_WORKER = `for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "WebTransport", "EventSource", "importScripts", "indexedDB", "caches", "Worker", "BroadcastChannel", "RTCPeerConnection"])
  for (let o = self; o; o = Object.getPrototypeOf(o)) try { delete o[k]; } catch {}
onmessage = async ({ data: { wasm, args, files } }) => {
  /* the log is cut to its last 200 lines, so anything the result depends on is noted as it goes by */
  const log = [], seen = { damaged: false, password: false };
  const note = s => { s = String(s); if (/This file had errors that were repaired or ignored/.test(s)) seen.damaged = true; if (/password/i.test(s)) seen.password = true; log.push(s); if (log.length > 200) log.shift(); };
  try {
    const gs = await self.GSModule({ wasmBinary: wasm, print: s => { note(s); const m = /^Page (\\d+)/.exec(s); if (m) postMessage({ page: +m[1] }); }, printErr: note });
    for (const [n, b] of Object.entries(files)) gs.FS.writeFile(n, b);
    let rc; try { rc = gs.callMain(args); } catch (e) { rc = e?.status ?? -1; }
    let out = null; try { out = gs.FS.readFile("/out.pdf"); } catch {}
    postMessage({ done: true, rc, out, log, ...seen }, out ? [out.buffer] : []);
  } catch (e) { postMessage({ done: true, rc: -1, log: [...log, String(e?.message || e)], ...seen }); }
};`;
/* stops after `ms` or when the running tool is stopped, and always ends the worker */
async function ghostscript(args, files, onPage, { signal = TV.job?.signal, ms = 20 * 60e3 } = {}) {
  if (signal?.aborted) throw abortErr();
  const [js, wasm] = await Promise.all([lazyBytes("gs/gs.js"), lazyBytes("gs/gs.wasm")]);
  /* gs.js is an ES module; it is joined to the worker as a classic script, since a worker started from a page opened as a file cannot load another blob */
  let src = new TextDecoder().decode(js);
  if (!src.includes("export default Module")) throw new Error("The bundled PDF/A converter is not the expected build.");
  src = src.replace("export default Module", "self.GSModule = Module").replaceAll("import.meta.url", "'file:///gs.js'");
  const wUrl = URL.createObjectURL(new Blob([src, "\n;\n", GS_WORKER], { type: "text/javascript" }));
  const w = new Worker(wUrl);
  try {
    let timer, stop;
    return await new Promise((res, rej) => {
      timer = setTimeout(() => rej(new Error("The converter took longer than 20 minutes and was stopped. Try a smaller file.")), ms);
      stop = () => rej(abortErr());
      signal?.addEventListener("abort", stop);
      w.onmessage = ({ data: d }) => {
        if (d.done) res(d);
        else
          try {
            onPage?.(d.page);
          } catch {}
      };
      w.onerror = (e) => rej(new Error("The PDF/A converter could not start in this browser." + (e.message ? ` (${e.message})` : "")));
      w.postMessage({ wasm: wasm.slice(), args, files });
    }).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    });
  } finally {
    w.terminate();
    URL.revokeObjectURL(wUrl);
  }
}
/* what Ghostscript leaves non-conforming or drops: annotations not marked for printing (it removes them, links included),
   attachments in PDF/A-1 and -2 (forbidden there) and attachments in PDF/A-3 without the date and relationship it requires */
/* takes out every script: in the document, its pages, fields, links and bookmarks, and in what each of those runs next */
function dropScripts(doc) {
  const ctx = doc.context,
    N = PDFName.of,
    script = (v) => {
      const a = ctx.lookup(v);
      return a instanceof PDFDict && (a.lookup(N("S")) === N("JavaScript") || a.has(N("JS")));
    };
  let n = 0;
  const visit = (o) => {
    if (o instanceof PL.PDFStream) o = o.dict;
    if (o instanceof PDFArray) {
      for (let i = o.size() - 1; i >= 0; i--)
        if (script(o.get(i))) {
          o.remove(i);
          n++;
        } else visit(o.get(i));
    } else if (o instanceof PDFDict)
      for (const [k, v] of o.entries()) {
        if (k === N("AA") || script(v)) {
          o.delete(k);
          n++;
        } else visit(v);
      }
  };
  const names = doc.catalog.lookup(N("Names"));
  if (names instanceof PDFDict && names.has(N("JavaScript"))) {
    names.delete(N("JavaScript"));
    n++;
  }
  for (const [, o] of ctx.enumerateIndirectObjects()) visit(o);
  return n;
}
async function pdfaPrep(bytes, level) {
  let doc;
  try {
    doc = repairStreams(await PDFDocument.load(bytes, { updateMetadata: false }));
  } catch {
    return bytes;
  }
  const N = PDFName.of,
    ctx = doc.context,
    specs = [];
  let changed = dropScripts(doc) > 0;
  const names = doc.catalog.lookup(N("Names"));
  const tree = names instanceof PDFDict ? names.lookup(N("EmbeddedFiles")) : null;
  if (tree instanceof PDFDict) {
    if (level < 3) {
      names.delete(N("EmbeddedFiles"));
      changed = true;
    } else
      (function walk(node, depth) {
        const kv = node.lookup(N("Names"));
        if (kv instanceof PDFArray) for (let i = 1; i < kv.size(); i += 2) specs.push(kv.get(i));
        const kids = node.lookup(N("Kids"));
        if (kids instanceof PDFArray && depth < 32)
          for (let i = 0; i < kids.size(); i++) {
            const k = kids.lookup(i);
            if (k instanceof PDFDict) walk(k, depth + 1);
          }
      })(tree, 0);
  }
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    const keep = [];
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) {
        keep.push(annots.get(i));
        continue;
      }
      const sub = a.lookup(N("Subtype"))?.asString?.() ?? "";
      if (sub === "/FileAttachment") {
        if (level < 3) {
          changed = true;
          continue;
        }
        const fs = a.get(N("FS"));
        if (fs) specs.push(fs);
      }
      const fl = a.lookup(N("F"))?.asNumber?.() ?? 0;
      /* Print on for links and for annotations that carry their own appearance; the rest (and hidden ones) are left for Ghostscript to drop */
      if ((sub === "/Link" || a.has(N("AP"))) && !(fl & 4) && !(fl & 35)) {
        a.set(N("F"), PDFNumber.of(fl | 4));
        changed = true;
      }
      keep.push(annots.get(i));
    }
    if (keep.length !== annots.size()) page.node.set(N("Annots"), ctx.obj(keep));
  }
  const af = [];
  for (const ref of specs) {
    const fs = ctx.lookup(ref);
    if (!(fs instanceof PDFDict)) continue;
    const ef = fs.lookup(N("EF")),
      st = ef instanceof PDFDict ? ef.lookup(N("F")) : null;
    if (!st?.dict) continue;
    if (!fs.has(N("AFRelationship"))) fs.set(N("AFRelationship"), N("Unspecified"));
    const fn = fs.get(N("UF")) ?? fs.get(N("F")) ?? PDFString.of("attachment");
    if (!fs.has(N("F"))) fs.set(N("F"), fn);
    if (!fs.has(N("UF"))) fs.set(N("UF"), fn);
    if (!st.dict.has(N("Subtype"))) st.dict.set(N("Subtype"), N("application/octet-stream"));
    let pm = st.dict.lookup(N("Params"));
    if (!(pm instanceof PDFDict)) st.dict.set(N("Params"), (pm = ctx.obj({})));
    if (!pm.has(N("ModDate"))) pm.set(N("ModDate"), PDFString.fromDate(new Date()));
    af.push(ref);
    changed = true;
  }
  if (af.length && !doc.catalog.has(N("AF"))) doc.catalog.set(N("AF"), ctx.obj(af));
  if (changed) dropUnreachable(doc);
  return changed ? await doc.save({ useObjectStreams: false, updateFieldAppearances: false }) : bytes;
}
tool({
  id: "pdf-to-pdfa",
  name: "PDF to PDF/A",
  cat: "conv",
  icon: "check",
  keys: "pdfa pdf/a archive archival iso 19005 long-term",
  desc: "Make an archival PDF/A copy, with every font embedded and colours fixed, for courts, libraries and records offices.",
  note: "Made by Ghostscript running inside this page. Fonts that were left out of the file are replaced by similar ones, and parts PDF/A does not allow, such as JavaScript, are left out. Attached files are kept only in PDF/A-3. Check the copy before you delete the original. If an office asks for a version, PDF/A-2b is the usual choice.",
  accept: ["pdf"],
  multi: true,
  verb: "Convert to PDF/A",
  options: [
    {
      id: "level",
      label: "Version",
      type: "select",
      default: "2",
      choices: [
        ["2", "PDF/A-2b (recommended)"],
        ["1", "PDF/A-1b (oldest, widest support)"],
        ["3", "PDF/A-3b"],
      ],
    },
  ],
  async run({ files, opts: o, progress }) {
    const out = [];
    for (const f of files) {
      try {
        await PDFDocument.load(f.bytes, { updateMetadata: false });
      } catch (e) {
        if (/encrypt/i.test(String(e?.message))) throw pdfError(e);
      }
      progress(files.length > 1 ? `Converting ${f.name}…` : "Starting the converter…");
      const r = await ghostscript(
        [
          `-dPDFA=${o.level}`,
          "-dPDFACompatibilityPolicy=1",
          "-sColorConversionStrategy=RGB",
          "-dAutoRotatePages=/None",
          "-sDEVICE=pdfwrite",
          "-dNOPAUSE",
          "-dBATCH",
          "-dSAFER",
          "-sOutputFile=/out.pdf",
          "/pdfa.ps",
          "/in.pdf",
        ],
        { "/in.pdf": await pdfaPrep(f.bytes.slice(), +o.level), "/pdfa.ps": new TextEncoder().encode(PDFA_DEF) },
        (n) => progress(`Converting ${files.length > 1 ? f.name + ", " : ""}page ${n}…`),
      );
      if (r.rc !== 0 || !r.out?.length) {
        console.warn(r.log.join("\n"));
        throw new Error(
          r.password || /password/i.test(r.log.join(" "))
            ? `${f.name} is password-protected. Run it through Unlock PDF first.`
            : `${f.name} could not be converted to PDF/A. It may be damaged; try Repair PDF first.`,
        );
      }
      /* Ghostscript skips parts it cannot read and still succeeds, so say so rather than hand over a copy that looks complete */
      const damaged = r.damaged || r.log.some((l) => /This file had errors that were repaired or ignored/.test(l));
      out.push(one(f, "-pdfa", r.out, "pdf", damaged ? "parts of the original were damaged and may be missing" : undefined));
    }
    const bad = out.filter((x) => x.note).length;
    return {
      files: out,
      warn: bad > 0,
      note: bad
        ? `Converted, but ${bad === 1 && files.length === 1 ? "the file" : bad + " of the files"} had damaged parts that could not be read. Compare the copy with the original before relying on it.`
        : undefined,
    };
  },
});
