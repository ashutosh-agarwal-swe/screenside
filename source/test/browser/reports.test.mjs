/* One test for each fault reported on 1 January 2027, in the order of that list. Each failed on the version before it. The ones that need no
   browser are in ../text-tools.test.mjs. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { launch, serve, open, run, goTool, addFiles, pdf, PL, N } from "./helper.mjs";

const JSZip = createRequire(import.meta.url)("../../vendor/jszip.min.js");
let b, s, page;
before(async () => {
  [b, s] = [await launch(), await serve()];
  page = await open(b, s.url, { context: { timezoneId: "America/Halifax" } });
});
after(async () => {
  await b?.close();
  await s?.close();
});

const load = (f) => PL.PDFDocument.load(f.data);
const textOf = async (f) => {
  const r = await run(page, "pdf-to-text", [{ name: "x.pdf", buffer: f.data }]);
  return new TextDecoder().decode(r.files[0].data);
};
const zip = async (name, parts) => {
  const z = new JSZip();
  for (const [k, v] of Object.entries(parts)) z.file(k, v);
  return { name, buffer: await z.generateAsync({ type: "uint8array" }) };
};
const fields = (doc) =>
  Object.fromEntries(
    doc
      .getForm()
      .getFields()
      .map((f) => [f.getName(), f.getText()]),
  );
const annots = (doc, i, kind) =>
  (doc.getPage(i).node.Annots()?.asArray() ?? []).map((r) => doc.context.lookup(r)).filter((a) => a.lookup(N("Subtype")) === N(kind));
const rect = (a) =>
  a
    .lookup(N("Rect"))
    .asArray()
    .map((x) => x.asNumber());
/* types into a text tool and reads its answer */
const type = async (id, input, opts = {}) => {
  await goTool(page, id);
  for (const [k, v] of Object.entries(opts)) {
    const el = page.locator("#o-" + k),
      kind = await el.evaluate((e) => e.type);
    if (kind === "fieldset") await el.locator(`input[value=${JSON.stringify(v)}]`).check();
    else if (kind.startsWith("select")) await el.selectOption(v);
    else if (kind === "checkbox") await el.setChecked(v);
    else await el.fill(v);
  }
  await page.fill("#u-in", input);
  await page.waitForTimeout(450);
  const out = page.locator(".panel.res textarea");
  return { text: (await out.count()) ? await out.inputValue() : "", panel: await page.locator(".panel.res").innerText() };
};

/* three pages: a filled field, a web link and a link to page 3 on the first; the second turned on its side, with a field of its own */
async function form() {
  const d = await PL.PDFDocument.create(),
    c = d.context,
    ps = [0, 1, 2].map((i) => {
      const p = d.addPage([400, 600]);
      p.drawText(`Page ${i + 1} words`, { x: 40, y: 500, size: 20 });
      return p;
    }),
    f = d.getForm();
  for (const [i, name, text] of [
    [0, "name", "Ada Lovelace"],
    [1, "city", "Moncton"],
  ]) {
    const t = f.createTextField(name);
    t.setText(text);
    t.addToPage(ps[i], { x: 40, y: 400, width: 200, height: 30 });
  }
  const link = (o) => ps[0].node.Annots().push(c.register(c.obj({ Type: "Annot", Subtype: "Link", Rect: [40, 300, 140, 320], ...o })));
  link({ A: { S: "URI", URI: PL.PDFString.of("https://example.org/") } });
  link({ Dest: [ps[2].ref, "XYZ", 0, 600, null] });
  ps[1].setRotation(PL.degrees(90));
  const [root, one] = [c.nextRef(), c.nextRef()];
  c.assign(one, c.obj({ Title: PL.PDFString.of("Second"), Parent: root, Dest: [ps[1].ref, "Fit"] }));
  c.assign(root, c.obj({ Type: "Outlines", First: one, Last: one, Count: 1 }));
  d.catalog.set(N("Outlines"), root);
  return { name: "form.pdf", buffer: await d.save() };
}

test("1. resizing keeps form answers, links and bookmarks, at the size of the page", async () => {
  const d = await load((await run(page, "resize", [await form()], { paper: "letter" })).files[0]);
  assert.deepEqual(fields(d), { name: "Ada Lovelace", city: "Moncton" });
  const k = 792 / 600,
    left = (612 - 400 * k) / 2,
    got = rect(annots(d, 0, "Link")[0]);
  [left + 40 * k, 300 * k, left + 140 * k, 320 * k].forEach((v, i) => assert.ok(Math.abs(got[i] - v) < 0.01, `${got}`));
  assert.ok(annots(d, 0, "Widget")[0].lookup(N("AP")), "the answer is still drawn");
  const dest = annots(d, 0, "Link")[1].lookup(N("Dest"));
  assert.equal(dest.get(0), d.getPage(2).ref);
  assert.ok(d.catalog.lookup(N("Outlines")).lookup(N("First")));
});
test("1. pages put on a sheet or in a booklet keep form answers, links and bookmarks", async () => {
  for (const layout of ["2up", "booklet"]) {
    const d = await load((await run(page, "nup", [await form()], { layout })).files[0]);
    assert.deepEqual(fields(d), { name: "Ada Lovelace", city: "Moncton" }, layout);
    const at = d.getPages().findIndex((_, i) => annots(d, i, "Link").length),
      links = annots(d, at, "Link"),
      target = links[1].lookup(N("Dest")).get(0);
    assert.equal(links[0].lookup(N("A")).lookup(N("URI")).decodeText(), "https://example.org/");
    assert.ok(
      d.getPages().some((p) => p.ref === target),
      "the link leads to a sheet that is in the file",
    );
    /* the page on its side: its answer is as tall as it was wide, and turned with it */
    const city = d
      .getPages()
      .flatMap((_, i) => annots(d, i, "Widget"))
      .find((a) => a.lookup(N("T"))?.decodeText() === "city" || a.lookup(N("Parent"))?.lookup(N("T"))?.decodeText() === "city");
    const [x1, y1, x2, y2] = rect(city);
    assert.ok(y2 - y1 > 4 * (x2 - x1), `${rect(city)}`);
  }
});
test("1. a page placed twice shows its answer twice, as one field", async () => {
  const d = await load((await run(page, "nup", [await form()], { layout: "2up", pages: "1, 1" })).files[0]);
  assert.deepEqual(fields(d), { name: "Ada Lovelace" });
  assert.equal(annots(d, 0, "Stamp").length, 1);
  assert.equal(annots(d, 0, "Link").filter((a) => a.has(N("A"))).length, 2);
});

test("2. a page range changes those pages and leaves the others in the file, as they were", async () => {
  const sizes = (d) => d.getPages().map((p) => p.getWidth());
  let r = await run(page, "resize", [await form()], { paper: "letter", pages: "1" });
  assert.deepEqual(sizes(await load(r.files[0])), [612, 400, 400]);
  for (const id of ["grayscale", "deskew"]) {
    r = await run(page, id, [await form()], { pages: "2" });
    const d = await load(r.files[0]);
    assert.equal(d.getPageCount(), 3, id);
    assert.deepEqual(fields(d), { name: "Ada Lovelace" }, "the answer on the page made into a picture is in the picture");
    const t = await textOf(r.files[0]);
    assert.match(t, /Page 1 words[^]*Page 3 words/);
    assert.doesNotMatch(t, /Page 2 words/);
  }
});

const prose = (word) => Array.from({ length: 12 }, (_, i) => `${word} line ${i + 1} of this column of text`.padEnd(38, "."));
async function columns() {
  const d = await PL.PDFDocument.create(),
    p = d.addPage([612, 792]),
    font = await d.embedFont("Helvetica");
  p.drawText("A title that runs right across both of the columns", { x: 60, y: 720, size: 20, font });
  for (const [x, w] of [
    [50, "Left"],
    [320, "Right"],
  ])
    prose(w).forEach((t, i) => p.drawText(t, { x, y: 680 - i * 14, size: 11, font }));
  return { name: "two.pdf", buffer: await d.save() };
}
test("3. text in two columns is read one column after the other, as text, Word and Markdown", async () => {
  const order = /A title[^]*Left line 1 [^]*Left line 12 [^]*Right line 1 [^]*Right line 12 /;
  const t = (await run(page, "pdf-to-text", [await columns()])).files[0].data;
  assert.match(new TextDecoder().decode(t), order);
  const md = (await run(page, "pdf-to-markdown", [await columns()])).files[0].data;
  assert.match(new TextDecoder().decode(md), order);
  const z = await JSZip.loadAsync((await run(page, "pdf-to-word", [await columns()])).files[0].data);
  assert.match((await z.file("word/document.xml").async("string")).replace(/<[^>]+>/g, " "), order);
});
test("3. three narrow columns of justified text, where the gaps between words come close to the gap between columns", async () => {
  const d = await PL.PDFDocument.create(),
    p = d.addPage([612, 792]),
    font = await d.embedFont("Helvetica"),
    words = "sed do eiusmod tempor ut labore et dolore magna aliqua enim ad minim veniam quis nostrud".split(" ");
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < 14; i++) {
      const line = [`c${c}n${i}`, ...[0, 1, 2, 3].map((k) => words[(c * 5 + i * 3 + k) % words.length])],
        free = 156 - line.reduce((n, w) => n + font.widthOfTextAtSize(w, 9), 0);
      let x = 60 + c * 168;
      for (const w of line) {
        p.drawText(w, { x, y: 700 - i * 12 - c * 2, size: 9, font });
        x += font.widthOfTextAtSize(w, 9) + Math.min(free / 4, 8.5);
      }
    }
  const t = new TextDecoder().decode((await run(page, "pdf-to-text", [{ name: "t.pdf", buffer: await d.save() }])).files[0].data);
  assert.deepEqual(
    t.match(/c\dn\d+/g),
    [0, 1, 2].flatMap((c) => Array.from({ length: 14 }, (_, i) => `c${c}n${i}`)),
  );
});
test("3. a table is still read row by row", async () => {
  const d = await PL.PDFDocument.create(),
    p = d.addPage([612, 792]);
  for (let i = 1; i <= 12; i++)
    [`Item number ${i}`, `${i * 10}`, `$${i}.00`].forEach((t, k) => p.drawText(t, { x: [60, 300, 450][k], y: 720 - i * 16, size: 11 }));
  const t = new TextDecoder().decode((await run(page, "pdf-to-text", [{ name: "t.pdf", buffer: await d.save() }])).files[0].data);
  assert.match(t, /Item number 3 30 \$3\.00 Item number 4 40/);
});

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  rels = (...targets) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets.map((t, i) => `<Relationship Id="r${i + 1}" Type="x" Target="${t}"/>`).join("")}</Relationships>`;
test("4. an .xlsx sheet prints dates, percentages and money the way the workbook formats them", async () => {
  const ss = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    cells = [
      [46362, 1],
      [0.256, 2],
      [1234.5, 3],
      [46362.586805556, 4],
      [-1234.567, 5],
      [12, 0],
    ];
  const book = await zip("a.xlsx", {
    "xl/workbook.xml": `<workbook xmlns="${ss}" xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": rels("worksheets/sheet1.xml"),
    "xl/styles.xml": `<styleSheet xmlns="${ss}"><numFmts><numFmt numFmtId="164" formatCode="mmmm d, yyyy"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="167" formatCode="[$-409]h:mm\\ AM/PM;@"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/><xf numFmtId="39"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${ss}"><sheetData>${cells.map(([v, st], i) => `<row r="${i + 1}"><c r="A${i + 1}" s="${st}"><v>${v}</v></c></row>`).join("")}</sheetData></worksheet>`,
  });
  const t = await textOf((await run(page, "excel-to-pdf", [book])).files[0]);
  for (const want of ["December 6, 2026", "25.6%", "$1,234.50", "2:05 PM", "(1,234.57)", "12"])
    assert.ok(t.includes(want), `${want} in ${t}`);
  assert.doesNotMatch(t, /46362|0\.256/);
});

test("5. newer ways to write a colour are converted", async () => {
  const hex = async (c) => /#[0-9a-f]{6}/.exec((await type("color", c)).panel)?.[0];
  /* engines round the last step their own way */
  assert.match(await hex("oklch(0.628 0.2577 29.23)"), /^#f[ef]0[0-3]0[0-3]$/);
  assert.match(await hex("color(srgb 0 0.5 1)"), /^#00(7f|80)ff$/);
  assert.match(await hex("lab(50% 40 59.5)"), /^#b[ef]57[0-9a-f]{2}$/);
  const wide = await type("color", "color(display-p3 0 1 0)");
  assert.match(wide.panel, /more vivid than sRGB/);
});
test("5. a colour past sRGB is reported in a browser whose canvas cuts it down, as Firefox's does", async () => {
  const p = await open(b, s.url);
  await p.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype,
      own = Object.getOwnPropertyDescriptor(proto, "fillStyle"),
      paint = new OffscreenCanvas(1, 1).getContext("2d");
    Object.defineProperty(proto, "fillStyle", {
      ...own,
      get() {
        const v = own.get.call(this);
        if (typeof v !== "string" || v.startsWith("#")) return v;
        paint.fillStyle = v;
        paint.fillRect(0, 0, 1, 1);
        return "#" + [...paint.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((x) => x.toString(16).padStart(2, "0")).join("");
      },
    });
  });
  await goTool(p, "color");
  const read = async (c) => {
    await p.fill("#u-in", c);
    await p.waitForTimeout(450);
    return await p.locator(".panel.res").innerText();
  };
  assert.match(await read("color(display-p3 0 1 0)"), /more vivid than sRGB[^]*#00f[ef]00/);
  assert.match(await read("oklch(0.7 0.15 200)"), /more vivid than sRGB/);
  assert.doesNotMatch(await read("oklch(0.5 0.05 200)"), /more vivid/);
  await p.context().close();
});
test("7. a date without a time is midnight here, not in Greenwich", async () => {
  assert.match((await type("timestamp", "2026-12-06")).panel + (await type("timestamp", "2026-12-06")).text, /2026-12-06T04:00:00/);
});
test("8. formatting XML keeps the document type and a value that is one space", async () => {
  const { text } = await type("xml", '<!DOCTYPE note SYSTEM "note.dtd" [<!ENTITY a "b">]><note><v> </v></note>');
  assert.ok(text.includes('<!DOCTYPE note SYSTEM "note.dtd" [<!ENTITY a "b">]>'), text);
  assert.ok(text.includes("<v> </v>"), text);
});
test("13. taking tags out leaves a break where a block ended, and nothing inside a word", async () => {
  assert.equal((await type("clean-text", "<p>one</p><p>two</p>", { tags: true })).text, "one\ntwo");
  assert.equal((await type("clean-text", "<b>W</b>ord", { tags: true })).text, "Word");
});
test("26. the parts of an address show %2F as a code, since it is not a slash there", async () => {
  const { panel } = await type("url", "https://x.ca/a%2Fb/caf%C3%A9?tag=1&tag=2", { mode: "parse" });
  assert.ok(panel.includes("/a%2Fb/café"), panel);
});

test("14. blocking copying leaves reading aloud allowed", async () => {
  const r = await run(page, "restrict", [await pdf("a.pdf", ["words"])], { pw: "a long owner password", pw2: "a long owner password" });
  const P = +/\/P (-?\d+)/.exec(new TextDecoder("latin1").decode(r.files[0].data))[1];
  assert.equal(P & 16, 0, "copying is blocked");
  assert.equal(P & 512, 512, "screen readers are not");
});
test("15. a PDF/A copy holds no script", async () => {
  const d = await PL.PDFDocument.create(),
    c = d.context,
    p = d.addPage([300, 300]),
    js = (t) => c.obj({ S: "JavaScript", JS: PL.PDFString.of(`app.alert("${t}")`) });
  p.drawText("words", { x: 40, y: 200 });
  d.addJavaScript("start", 'app.alert("named")');
  d.catalog.set(N("OpenAction"), js("opening"));
  p.node.set(N("AA"), c.obj({ O: js("page") }));
  const f = d.getForm().createTextField("total");
  f.addToPage(p, { x: 40, y: 100, width: 100, height: 20 });
  f.acroField.dict.set(N("AA"), c.obj({ K: js("keystroke"), C: c.register(c.stream("x")) }));
  p.node.Annots().push(c.register(c.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 50, 50], A: js("link") })));
  const r = await run(page, "pdf-to-pdfa", [{ name: "js.pdf", buffer: await d.save() }], {}, { timeout: 180000 });
  /* nor in an object the file still holds but nothing uses */
  assert.doesNotMatch(new TextDecoder("latin1").decode(r.files[0].data), /app\.alert/);
  const out = await load(r.files[0]);
  for (const [, o] of out.context.enumerateIndirectObjects()) {
    const t = String(o.dict ?? o);
    assert.doesNotMatch(t, /JavaScript|\/JS\b|app\.alert|\/AA\b/);
    if (o.contents && !/Filter/.test(t)) assert.doesNotMatch(new TextDecoder("latin1").decode(o.contents), /app\.alert/);
  }
  assert.match(await textOf(r.files[0]), /words/);
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  par = (t, pr = "") => `<w:p><w:pPr>${pr}</w:pPr><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`,
  docx = (body, more = {}) => zip("a.docx", { "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`, ...more });
test("16. numbered lists in a Word file keep their numbers", async () => {
  const lvl = (i, fmt, text) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`,
    item = (t, l = 0, id = 1) => par(t, `<w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="${id}"/></w:numPr>`);
  const f = await docx(item("alpha") + item("beta") + item("inner", 1) + item("gamma") + item("dot", 0, 2) + item("again", 0, 3), {
    "word/numbering.xml": `<w:numbering ${W}><w:abstractNum w:abstractNumId="0">${lvl(0, "decimal", "%1.")}${lvl(1, "lowerLetter", "%1.%2)")}</w:abstractNum><w:abstractNum w:abstractNumId="1">${lvl(0, "bullet", "\uf0b7")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num></w:numbering>`,
  });
  const t = (await textOf((await run(page, "word-to-pdf", [f])).files[0])).replace(/\s+/g, " ");
  assert.match(t, /1\. alpha 2\. beta 2\.a\) inner 3\. gamma • dot 1\. again/);
});
test("16. a merged cell keeps the cells after it under their own headings", async () => {
  const tc = (t, pr = "") => `<w:tc><w:tcPr>${pr}</w:tcPr>${par(t)}</w:tc>`,
    tr = (...c) => `<w:tr>${c.join("")}</w:tr>`;
  const f = await docx(
    `<w:tbl>${tr(tc("AA"), tc("BB"), tc("CC"))}${tr(tc("wide", '<w:gridSpan w:val="2"/>'), tc("under"))}${tr(tc("down", '<w:vMerge w:val="restart"/>'), tc("b3, a long cell"), tc("c3, a long cell"))}${tr(tc("", "<w:vMerge/>"), tc("b4"), tc("c4"))}</w:tbl>`,
  );
  const r = await run(page, "word-to-pdf", [f]),
    x = await (
      await JSZip.loadAsync((await run(page, "pdf-to-excel", [{ name: "x.pdf", buffer: r.files[0].data }])).files[0].data)
    )
      .file("xl/worksheets/sheet1.xml")
      .async("string"),
    col = (t) => new RegExp(`r="([A-Z])\\d+"[^>]*><is><t[^>]*>${t}<`).exec(x)?.[1];
  assert.equal(col("under"), col("CC"));
  assert.equal(col("b4"), col("BB"));
  assert.equal(col("c4"), col("CC"));
});
test("17. words in other scripts can be searched, and one Arabic word does not turn a passage around", async () => {
  const f = await docx(
    par("The word سلام means peace in Arabic.") +
      par("مرحبا بالعالم العربي") +
      par("中文内容可以搜索") +
      par("Привет, мир") +
      par("ภาษาไทย"),
  );
  const r = await run(page, "word-to-pdf", [f]),
    t = await textOf(r.files[0]);
  for (const want of ["سلام", "مرحبا", "中文内容可以搜索", "Привет, мир", "ภาษาไทย"]) assert.ok(t.includes(want), `${want} in ${t}`);
  assert.match(t, /The word\s+\S*سلام\S*\s+means peace in Arabic\./);
  /* the English passage starts at the left margin and the Arabic one ends at the right */
  const png = (await run(page, "pdf-to-png", [{ name: "x.pdf", buffer: r.files[0].data }])).files[0].data;
  const starts = await page.evaluate(async (a) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(a)])),
      cv = document.createElement("canvas");
    [cv.width, cv.height] = [bmp.width, bmp.height];
    const c = cv.getContext("2d");
    c.drawImage(bmp, 0, 0);
    const d = c.getImageData(0, 0, cv.width, cv.height).data,
      out = [];
    let blank = 99;
    for (let y = 0; y < cv.height; y++) {
      let x = 0;
      while (x < cv.width && d[(y * cv.width + x) * 4] > 128) x++;
      if (x === cv.width) blank++;
      else {
        if (blank > 8) out.push(1);
        out.push(Math.min(out.pop(), x / cv.width));
        blank = 0;
      }
    }
    return out;
  }, Array.from(png));
  assert.ok(starts[0] < 0.12, `${starts}`);
  assert.ok(starts[1] > 0.4, `${starts}`);
});

const P = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}"`;
test("18. the text of a table on a .pptx slide is included", async () => {
  const cell = (t, at = "") => `<a:tc${at}><a:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></a:txBody></a:tc>`;
  const f = await zip("a.pptx", {
    "ppt/presentation.xml": `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="r1"/></p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels("slides/slide1.xml"),
    "ppt/slides/slide1.xml": `<p:sld ${P}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Budget</a:t></a:r></a:p></p:txBody></p:sp><p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr>${cell("Both", ' gridSpan="2"')}${cell("", ' hMerge="1"')}</a:tr><a:tr>${cell("Rent")}${cell("900")}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`,
  });
  assert.match(await textOf((await run(page, "ppt-to-pdf", [f])).files[0]), /Budget\s+Both\s+Rent\s+900/);
});
test("18. an .odp file gives its slides, without the speaker notes or <number>", async () => {
  const f = await zip("a.odp", {
    "content.xml": `<office:document-content xmlns:office="o" xmlns:draw="d" xmlns:text="t" xmlns:presentation="p"><office:body><office:presentation><draw:page><draw:frame><draw:text-box><text:p>On the slide</text:p><text:p>Page <text:page-number>&lt;number&gt;</text:page-number></text:p></draw:text-box></draw:frame><presentation:notes><draw:frame><draw:text-box><text:p>for the speaker only</text:p></draw:text-box></draw:frame></presentation:notes></draw:page></office:presentation></office:body></office:document-content>`,
  });
  const t = await textOf((await run(page, "ppt-to-pdf", [f])).files[0]);
  assert.match(t, /On the slide/);
  assert.doesNotMatch(t, /speaker only|<number>/);
});
test("19. every bookmark is counted, also those inside a closed one", async () => {
  const d = await PL.PDFDocument.create(),
    p = d.addPage([300, 300]),
    c = d.context,
    [root, one, two] = [c.nextRef(), c.nextRef(), c.nextRef()];
  c.assign(two, c.obj({ Title: PL.PDFString.of("In"), Parent: one, Dest: [p.ref, "Fit"] }));
  c.assign(one, c.obj({ Title: PL.PDFString.of("Top"), Parent: root, First: two, Last: two, Count: -1, Dest: [p.ref, "Fit"] }));
  c.assign(root, c.obj({ Type: "Outlines", First: one, Last: one, Count: 1 }));
  d.catalog.set(N("Outlines"), root);
  await run(page, "file-inspector", [{ name: "a.pdf", buffer: await d.save() }]);
  assert.match(await page.locator(".tvres").innerText(), /Bookmarks: 2/);
});

/* two frames of one dot each */
const GIF = Buffer.from(
  "474946383961010001008000000000ffffff00" +
    "21f9040a000000002c000000000100010000020244010021f9040a000000002c0000000001000100000202440100" +
    "3b",
  "hex",
);
const picture = (w, h) =>
  page.evaluate(
    async ([w, h]) => {
      const cv = document.createElement("canvas");
      [cv.width, cv.height] = [w, h];
      const c = cv.getContext("2d");
      c.fillStyle = "#c00";
      c.fillRect(0, 0, w, h);
      return Array.from(new Uint8Array(await (await new Promise((r) => cv.toBlob(r))).arrayBuffer()));
    },
    [w, h],
  );
test("30. a picture tool says that only the first frame of an animated GIF was kept", async () => {
  for (const id of ["convert-image", "jpg-to-pdf"])
    assert.match(
      (await run(page, id, [{ name: "move.gif", buffer: GIF }])).note,
      /move\.gif is animated: only the first frame was kept/,
      id,
    );
  const still = Buffer.concat([GIF.subarray(0, GIF.length - 24), Buffer.from("3b", "hex")]);
  assert.doesNotMatch((await run(page, "convert-image", [{ name: "still.gif", buffer: still }])).note, /animated/);
});
test("31. splitting a picture into more than 20 columns says it stopped at 20", async () => {
  const f = { name: "a.png", buffer: Buffer.from(await picture(60, 10)) };
  await goTool(page, "split-image");
  await addFiles(page, [f]);
  await page.fill("#o-cols", "30");
  await page.click("#tvRun");
  await page.waitForSelector(".tvres .ok");
  assert.equal(await page.locator(".tvres .frow").count(), 20);
  const r = { note: await page.locator(".tvres .ok").textContent() };
  assert.match(r.note, /20 columns and 20 rows at most/);
  assert.doesNotMatch((await run(page, "split-image", [f], { cols: 2 })).note, /at most/);
});
test("32. a circle cut from a wide picture is a circle", async () => {
  const f = { name: "a.png", buffer: Buffer.from(await picture(300, 100)) },
    r = await run(page, "frame-image", [f], { shape: "circle", border: 0 });
  const got = await page.evaluate(async (a) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(a)])),
      cv = document.createElement("canvas");
    [cv.width, cv.height] = [bmp.width, bmp.height];
    const c = cv.getContext("2d");
    c.drawImage(bmp, 0, 0);
    const clear = (x, y) => c.getImageData(x, y, 1, 1).data[3] === 0;
    return [cv.width, cv.height, clear(5, 5), clear(94, 94), clear(50, 2), clear(2, 50)];
  }, Array.from(r.files[0].data));
  assert.deepEqual(got, [100, 100, true, true, false, false]);
});
