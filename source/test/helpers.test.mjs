/* node --test source/test/*.test.mjs  —  helpers added with bookmarks, photo orientation, redaction search and split */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const pick = (src, re) => {
  const m = src.match(re);
  assert.ok(m, `not found: ${re}`);
  return m[0];
};
const fn = (src, name) => pick(src, new RegExp(`^(async )?function ${name}\\([\\s\\S]*?^\\}$`, "m"));
const konst = (src, name) => pick(src, new RegExp(`^const ${name} =[\\s\\S]*?;\\n(?=\\S|$)`, "m"));
const PL = {};
new Function("exports", "module", readFileSync(new URL("../vendor/pdf-lib.min.js", import.meta.url), "utf8"))(PL, { exports: PL });
const N = PL.PDFName.of;
const names =
  "PDFDocument, PDFName, PDFString, PDFHexString, PDFDict, PDFArray, PDFRef, PDFNumber, PDFNull, PDFRawStream, pushGraphicsState, popGraphicsState, concatTransformationMatrix";
const core = read("core.js");
const lib = new Function(
  "PL",
  `const { ${names} } = PL; const krFonts = null; const console = { warn() {} };
  ${konst(core, "cleanText")} ${konst(core, "RES_OPS")} ${konst(core, "STREAM_MAX_BYTES")}
  ${["copyPagesClean", "subsetPdf", "keepForms", "decodeStreamBounded", "streamData", "resourceNames", "trimToPages", "uprightImage"].map((n) => fn(core, n)).join("\n")}
  ${read("outline.js")}
  return { readOutline, writeOutline, moveOutline, appendPages, subsetPdf, uprightImage };`,
)(PL);

async function chapters(n, named = false) {
  const d = await PL.PDFDocument.create();
  for (let i = 0; i < n; i++) d.addPage([200, 200]).drawText(`p${i + 1}`);
  const pages = d.getPages(),
    c = d.context;
  if (named) d.catalog.set(N("Dests"), c.obj({ end: [pages[n - 1].ref, "Fit"] }));
  pages[0].node.set(
    N("Annots"),
    c.obj([
      c.register(c.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 50, 50], Dest: named ? N("end") : [pages[n - 1].ref, "Fit"] })),
    ]),
  );
  lib.writeOutline(
    d,
    pages.map((_, i) => ({ title: `Chapter ${i + 1} é 한`, page: i, kids: i === 0 ? [{ title: "Inside", page: 1, kids: [] }] : [] })),
  );
  return PL.PDFDocument.load(await d.save());
}
const flat = (items) => items.flatMap((b) => [[b.title, b.page], ...flat(b.kids)]);

test("bookmarks survive being written and read, with their levels and accents", async () => {
  const o = lib.readOutline(await chapters(3));
  assert.deepEqual(flat(o), [
    ["Chapter 1 é 한", 0],
    ["Inside", 1],
    ["Chapter 2 é 한", 1],
    ["Chapter 3 é 한", 2],
  ]);
  assert.equal(o[0].kids.length, 1);
});

test("joining two files moves each file's bookmarks and links to its own pages and brings no stray page along", async () => {
  for (const named of [false, true]) {
    const out = await PL.PDFDocument.create(),
      marks = [];
    for (const d of [await chapters(3, named), await chapters(2, named)]) marks.push(...(await lib.appendPages(out, d)).outline);
    lib.writeOutline(out, marks);
    const again = await PL.PDFDocument.load(await out.save());
    assert.deepEqual(
      lib.readOutline(again).map((b) => b.page),
      [0, 1, 2, 3, 4],
    );
    const at = new Map(again.getPages().map((p, i) => [p.ref.tag, i]));
    const link = (i) => at.get(again.getPage(i).node.Annots().lookup(0).lookup(N("Dest")).get(0).tag);
    assert.equal(link(0), 2);
    assert.equal(link(3), 4);
    assert.equal(
      again.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PL.PDFDict && o.lookup(N("Type")) === N("Page")).length,
      5,
    );
  }
});

test("taking pages out keeps only the bookmarks that still have a page", async () => {
  const again = await PL.PDFDocument.load(await lib.subsetPdf(await chapters(4), [2, 1]));
  /* chapter 1 lost its page but still groups "Inside", so it stays and opens at that page */
  assert.deepEqual(flat(lib.readOutline(again)), [
    ["Chapter 1 é 한", 1],
    ["Inside", 1],
    ["Chapter 2 é 한", 1],
    ["Chapter 3 é 한", 0],
  ]);
});

test("a bookmark list that points back at itself ends", async () => {
  const d = await PL.PDFDocument.create();
  d.addPage();
  const c = d.context,
    a = c.nextRef();
  c.assign(a, c.obj({ Title: PL.PDFHexString.fromText("Loop"), Next: a, First: a }));
  d.catalog.set(N("Outlines"), c.obj({ First: a }));
  assert.equal(lib.readOutline(d).length, 1);
});

test("a picture's EXIF turn becomes the right matrix for all eight values", () => {
  /* where the stored picture's top-left corner must end up in the upright one: [from the left, from the top] */
  const want = { 1: [0, 0], 2: [1, 0], 3: [1, 1], 4: [0, 1], 5: [0, 0], 6: [1, 0], 7: [1, 1], 8: [0, 1] };
  /* and the direction its top edge then runs */
  const edge = { 1: [1, 0], 2: [-1, 0], 3: [-1, 0], 4: [1, 0], 5: [0, 1], 6: [0, 1], 7: [0, -1], 8: [0, -1] };
  for (let o = 2; o <= 8; o++) {
    const ops = [],
      u = lib.uprightImage({ width: 40, height: 20 }, o),
      w = u.width,
      h = u.height;
    assert.deepEqual([w, h], o >= 5 ? [20, 40] : [40, 20]);
    u.draw({ pushOperators: (...x) => ops.push(...x), drawImage: (_, a) => assert.equal(a.width, 1) }, { x: 0, y: 0, width: w, height: h });
    const [a, b, c, d, e, f] = String(ops[1]).split(" ").slice(0, 6).map(Number),
      at = (x, y) => [(a * x + c * y + e) / w, 1 - (b * x + d * y + f) / h];
    const tl = at(0, 1),
      tr = at(1, 1);
    assert.deepEqual(tl.map(Math.round), want[o], `value ${o}: corner`);
    assert.deepEqual([Math.sign(Math.round(tr[0] - tl[0])), Math.sign(Math.round(tr[1] - tl[1]))], edge[o], `value ${o}: edge`);
  }
});

test("bookmark text: levels, and errors that name the line", () => {
  const src = read("tools4.js"),
    t = new Function(`${konst(core, "cleanText")}\n${fn(src, "textToOutline")}\nreturn textToOutline;`)();
  assert.deepEqual(flat(t("A | 1\n  B | 2\n    C | 2\nD|3", 3)), [
    ["A", 0],
    ["B", 1],
    ["C", 1],
    ["D", 2],
  ]);
  assert.deepEqual(t("", 3), []);
  assert.throws(() => t("A | 1\nB", 3), /Line 2 needs a title/);
  assert.throws(() => t("A | 9", 3), /has 3 pages/);
  assert.throws(() => t("A | 1\n    B | 1", 3), /Line 2 is set in too far/);
});

test("redaction finds real card and insurance numbers and not other long numbers", () => {
  const F = new Function(`${konst(core, "luhn")}\n${konst(core, "REDACT_FIND")}\nreturn REDACT_FIND;`)();
  const find = (k, s) => [...s.matchAll(F[k].re)].map((m) => m[0]).filter((x) => !F[k].ok || F[k].ok(x));
  assert.deepEqual(find("card", "Visa 4111 1111 1111 1111, order 4111 1111 1111 1112, Amex 378282246310005"), [
    "4111 1111 1111 1111",
    "378282246310005",
  ]);
  assert.deepEqual(find("sin", "SIN 046 454 286 and part no. 123 456 789"), ["046 454 286"]);
  assert.deepEqual(find("email", "a.b+c@example.co.uk"), ["a.b+c@example.co.uk"]);
  assert.deepEqual(find("date", "Born 1990-04-23, hired 3 March 2020, on March 5, 2021 and 01/02/2024; room 12-34"), [
    "1990-04-23",
    "3 March 2020",
    "March 5, 2021",
    "01/02/2024",
  ]);
});

test("problem reports never hold the names of open files", () => {
  const src = read("diag.js"),
    D = new Function("performance", "TV", "App", "extOf", "baseName", `${src.slice(0, src.indexOf('$("rpClose")'))}\nreturn Diag;`)(
      { now: () => 0 },
      { files: [{ name: "Jane Doe divorce.pdf" }] },
      { route: "merge" },
      (n) => n.split(".").pop(),
      (n) => n.replace(/\.[^.]+$/, ""),
    );
  D.add("tool", new Error("Jane Doe divorce.pdf could not be read"));
  D.add("tool", new TypeError("x of Jane Doe divorce-2 is undefined"));
  assert.doesNotMatch(JSON.stringify(D.list), /Jane|divorce/);
});
