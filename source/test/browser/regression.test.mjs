/* One test for each fault fixed in December 2026. Each failed on the version before it. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launch, serve, open, run, look, goTool, addFiles, makePdf, pdf, PL, N } from "./helper.mjs";

let b, s, page, photo;
before(async () => {
  [b, s] = [await launch(), await serve()];
  page = await open(b, s.url);
  /* a phone photo: upright it is red on top and blue below; it is stored lying on its side with EXIF value 6 */
  const jpg = await page.evaluate(async () => {
    const cv = document.createElement("canvas");
    [cv.width, cv.height] = [1200, 900];
    const c = cv.getContext("2d");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, 1200, 900);
    c.fillStyle = "#dd1414";
    c.fillRect(0, 0, 300, 900);
    c.fillStyle = "#1414dd";
    c.fillRect(900, 0, 300, 900);
    for (let i = 0; i < 9000; i++) {
      c.fillStyle = `hsl(${i % 360} 80% 60% / .25)`;
      c.fillRect(300 + ((i * 37) % 600), (i * 91) % 900, 3, 3);
    }
    const u = new Uint8Array(await (await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.95))).arrayBuffer());
    return Array.from(u);
  });
  const exif = [
    0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
  ];
  photo = { name: "IMG_1.jpg", buffer: Uint8Array.from([0xff, 0xd8, ...exif, ...jpg.slice(2)]) };
});
after(async () => (await b?.close(), await s?.close()));
const shot = async (file, dpi = "72") =>
  await look(page, (await run(page, "pdf-to-png", [{ name: "x.pdf", buffer: file }], { dpi })).files[0].data, 4, 4);
const UP = ["RRRR", "....", "....", "BBBB"],
  SIDE = ["R..B", "R..B", "R..B", "R..B"];
const clean = (rows) => rows.map((r) => r.replace(/\?/g, "."));

/* on a new page each time, because WebKit used to lose only the first photo; the message says enough to find the cause from a log */
test("a picture in a PDF is drawn, at every size and turn, also when it is the first one", async () => {
  const wrong = [];
  for (const [kind, ratio, turn] of [
    ["jpg", 1.1, 0],
    ["jpg", 1.33, 90],
    ["jpg", 0.6, 0],
    ["jpg", 3.5, 180],
    ["png", 1.1, 0],
    ["png", 2.5, 270],
  ]) {
    const fresh = await open(b, s.url);
    const bytes = await fresh.evaluate(async (kind) => {
      const cv = Object.assign(document.createElement("canvas"), { width: 800, height: 600 }),
        c = cv.getContext("2d");
      [
        ["#dd1414", 0, 0],
        ["#1414dd", 400, 0],
        ["#14aa14", 0, 300],
        ["#111", 400, 300],
      ].forEach(([f, x, y]) => ((c.fillStyle = f), c.fillRect(x, y, 400, 300)));
      const blob = await new Promise((r) => cv.toBlob(r, kind === "jpg" ? "image/jpeg" : "image/png", 0.95));
      window.framesDrawn = 0;
      const real = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (img, ...a) {
        if (globalThis.VideoFrame && img instanceof VideoFrame) window.framesDrawn++;
        return real.call(this, img, ...a);
      };
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    }, kind);
    const d = await PL.PDFDocument.create(),
      img = await (kind === "jpg" ? d.embedJpg(Uint8Array.from(bytes)) : d.embedPng(Uint8Array.from(bytes))),
      [w, h] = [800 / ratio, 600 / ratio],
      p = d.addPage([w, h]);
    p.drawImage(img, { x: 0, y: 0, width: w, height: h });
    p.setRotation(PL.degrees(turn));
    const r = await run(fresh, "pdf-to-png", [{ name: "x.pdf", buffer: await d.save() }], { dpi: "72" }),
      got = (await look(fresh, r.files[0].data, 2, 2)).rows.join("/"),
      want = { 0: "RB/GK", 90: "GR/KB", 180: "KG/BR", 270: "BK/RG" }[turn];
    if (got !== want) {
      const about = await fresh.evaluate(
        () =>
          `${navigator.vendor}, ImageDecoder ${typeof ImageDecoder}, OffscreenCanvas ${typeof OffscreenCanvas}, frames ${window.framesDrawn}`,
      );
      wrong.push(`${kind} shrunk ${ratio} turned ${turn}: got ${got}, not ${want} (${about})`);
    }
    await fresh.context().close();
  }
  assert.deepEqual(wrong, []);
});

test("a phone photo goes into a PDF upright, in every tool that takes photos", async () => {
  for (const id of ["jpg-to-pdf", "merge", "fit-size", "add-logo"]) {
    const files = id === "merge" || id === "add-logo" ? [photo, await pdf("z.pdf", [""])] : [photo];
    const r = await run(page, id, files, id === "add-logo" ? { pos: "mc", size: 100, gap: 0 } : {});
    const im = await shot(r.files[0].data);
    if (id !== "add-logo") assert.ok(im.h > im.w, `${id}: page should be tall`);
    assert.equal(
      clean(im.rows).filter((x) => x === "RRRR").length >= 1 && clean(im.rows).indexOf("RRRR") < clean(im.rows).indexOf("BBBB"),
      true,
      `${id}: ${im.rows}`,
    );
  }
});

test("compressing leaves a picture with camera details the way round the PDF shows it", async () => {
  const d = await PL.PDFDocument.create(),
    img = await d.embedJpg(photo.buffer);
  d.addPage([600, 450]).drawImage(img, { x: 0, y: 0, width: 600, height: 450 });
  const src = await d.save(),
    r = await run(page, "compress", [{ name: "p.pdf", buffer: src }], { level: "strong" });
  assert.ok(r.files[0].data.length < src.length, "it should be smaller, or this tests nothing");
  assert.deepEqual(clean((await shot(src)).rows), SIDE);
  assert.deepEqual(clean((await shot(r.files[0].data)).rows), SIDE);
});

test("compressing keeps a soft mask a grey mask", async () => {
  const d = await PL.PDFDocument.create(),
    c = d.context,
    W = 600,
    H = 600;
  /* a little noise, as in a real cut-out photo: a mask that packs very small is left alone anyway */
  let seed = 7;
  const noise = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 27;
  const grey = new Uint8Array(W * H).map((_, i) => ((i % W) * 235) / W + noise()),
    rgb = new Uint8Array(W * H * 3).map((_, i) => (i * 31) % 251);
  const im = (data, cs, x) =>
    c.register(c.flateStream(data, { Type: "XObject", Subtype: "Image", Width: W, Height: H, BitsPerComponent: 8, ColorSpace: cs, ...x }));
  const pic = im(rgb, "DeviceRGB", { SMask: im(grey, "DeviceGray", {}) }),
    p = d.addPage([W, H]);
  p.node.set(N("Resources"), c.obj({ XObject: { I: pic } }));
  p.node.set(N("Contents"), c.register(c.stream("q 600 0 0 600 0 0 cm /I Do Q")));
  const r = await run(page, "compress", [{ name: "m.pdf", buffer: await d.save() }], { level: "strong" }),
    again = await PL.PDFDocument.load(r.files[0].data);
  const masks = again.context
    .enumerateIndirectObjects()
    .map(([, o]) => o)
    .filter((o) => o instanceof PL.PDFRawStream && o.dict.has(N("SMask")))
    .map((o) => o.dict.lookup(N("SMask")).dict.lookup(N("ColorSpace")));
  assert.deepEqual(masks, [N("DeviceGray")]);
});

test("merging keeps bookmarks and working links, and carries no stray copy of a page", async () => {
  const doc = async (t) => {
    const d = await makePdf([`${t} 1`, `${t} 2`]),
      c = d.context,
      [p1, p2] = d.getPages();
    p1.node.set(N("Annots"), c.obj([c.register(c.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 99, 99], Dest: [p2.ref, "Fit"] }))]));
    const root = c.nextRef(),
      item = c.register(c.obj({ Title: PL.PDFHexString.fromText(`${t} end`), Parent: root, Dest: [p2.ref, "Fit"] }));
    c.assign(root, c.obj({ Type: "Outlines", First: item, Last: item, Count: 1 }));
    d.catalog.set(N("Outlines"), root);
    return { name: `${t}.pdf`, buffer: await d.save() };
  };
  const r = await run(page, "merge", [await doc("A"), await doc("B")], { marks: false }),
    d = await PL.PDFDocument.load(r.files[0].data),
    at = new Map(d.getPages().map((p, i) => [p.ref.tag, i]));
  assert.deepEqual(
    [0, 2].map((i) => at.get(d.getPage(i).node.Annots().lookup(0).lookup(N("Dest")).get(0).tag)),
    [1, 3],
  );
  const first = d.catalog.lookup(N("Outlines")).lookup(N("First"));
  assert.deepEqual(
    [first, first.lookup(N("Next"))].map((o) => [o.lookup(N("Title")).decodeText(), at.get(o.lookup(N("Dest")).get(0).tag)]),
    [
      ["A end", 1],
      ["B end", 3],
    ],
  );
  assert.equal(
    d.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PL.PDFDict && o.lookup(N("Type")) === N("Page")).length,
    4,
  );
});

test("Repair PDF accepts a file whose page tree is damaged and gets its pages back", async () => {
  const raw = await (await makePdf(["one", "two"])).save({ useObjectStreams: false });
  const broken = Buffer.from(Buffer.from(raw).toString("latin1").replace("/Type /Pages", "/Type /Pagez"), "latin1");
  await assert.rejects(async () => (await PL.PDFDocument.load(broken)).getPageCount());
  const r = await run(page, "repair", [{ name: "broken.pdf", buffer: broken }]);
  assert.equal(r.err, undefined, r.err);
  assert.equal((await PL.PDFDocument.load(r.files[0].data)).getPageCount(), 2);
  assert.match((await run(page, "repair", [{ name: "n.pdf", buffer: Buffer.from("not a pdf at all") }])).err, /does not look like a PDF/);
});

test("the keyboard focus stays put when the page redraws", async () => {
  await goTool(page, "merge");
  await addFiles(page, [await pdf("a.pdf", ["1"]), await pdf("b.pdf", ["2"]), await pdf("c.pdf", ["3"])]);
  const focused = () => page.evaluate(() => document.activeElement.id);
  await page.focus("#f-dn-0");
  await page.keyboard.press("Enter");
  assert.equal(await focused(), "f-dn-1", "the button moves with its file");
  await page.focus("#tvRun");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".tvres");
  assert.equal(await focused(), "tvRun");
  await goTool(page, "split");
  await addFiles(page, [await pdf("a.pdf", ["1", "2"])]);
  await page.selectOption("#o-mode", "ranges");
  await page.focus("#o-mode");
  await page.selectOption("#o-mode", "every");
  assert.equal(await focused(), "o-mode");
});
