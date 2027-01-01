/* node --test source/test/*.test.mjs  —  one test for each earlier fix */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const pick = (src, re) => {
  const m = src.match(re);
  assert.ok(m, `not found: ${re}`);
  return m[0];
};
const fnSrc = (src, name) => pick(src, new RegExp(`^(async )?function ${name}\\([\\s\\S]*?^\\}$`, "m"));
const constSrc = (src, name) => pick(src, new RegExp(`^const ${name} = (?:.*;$|[\\s\\S]*?^[}\\])]+;$)`, "m"));

const tools = {};
const stub = new Proxy(
  function () {
    return stub;
  },
  { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : stub) },
);
const scope = new Proxy(
  { tool: (d) => (tools[d.id] = d), tools, plural: (n, word) => `${n} ${word}${n === 1 ? "" : "s"}` },
  {
    has: (t, k) => (typeof k === "string" && !(k in globalThis)) || k in t,
    get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k] : k in globalThis ? globalThis[k] : stub),
  },
);
const td = new Function("scope", `with (scope) { ${read("textdev.js")}\n return { dupKey, xmlName, toYaml, parseDelimited, parseCron }; }`)(
  scope,
);
const run = (id, input, opts = {}) => {
  const d = tools[id],
    o = Object.fromEntries((d.options || []).map((x) => [x.id, x.default]));
  const r = d.fn({ in: input }, { ...o, ...opts });
  return typeof r === "string" ? { text: r } : r;
};

const core = read("core.js");
const parseRanges = new Function(`${fnSrc(core, "parseRanges")}; return parseRanges;`)();

test("19 CSV: a line holding only a separator is a row of empty values; a blank line is not a row", () => {
  assert.deepEqual(
    td.parseDelimited("a,b\n,\n\nx,y\n", ",").map((r) => [...r]),
    [
      ["a", "b"],
      ["", ""],
      ["x", "y"],
    ],
  );
  assert.deepEqual(
    td.parseDelimited('a\n""\n', ",").map((r) => [...r]),
    [["a"], [""]],
  );
  assert.equal(
    run("convert-data", "a,b\n,\n1,2", { mode: "c2j" }).text,
    JSON.stringify(
      [
        { a: "", b: "" },
        { a: 1, b: 2 },
      ],
      null,
      2,
    ),
  );
});

test("19 JSON to CSV: a missing key is empty even when it is named like an Object method, and rows are counted without a heading", () => {
  const r = run("convert-data", '[{"constructor":1},{"toString":2}]', { mode: "j2c" });
  assert.equal(r.text, "constructor,toString\n1,\n,2");
  assert.match(r.note, /^2 rows/);
  assert.match(run("convert-data", "[[1,2],[3,4]]", { mode: "j2c" }).note, /^2 rows/);
});

test("20 YAML: anything but a plain word is quoted, so #, :, line breaks, dates and numbers-as-text survive", () => {
  const y = (v) => run("convert-data", JSON.stringify(v), { mode: "j2y" }).text;
  assert.equal(
    y({ a: "x #y", b: "key:", c: "a\rb", d: "2024-01-01", e: "007", f: "yes", g: "plain words", "h i": "-", j: "\u2028" }),
    'a: "x #y"\nb: "key:"\nc: "a\\rb"\nd: "2024-01-01"\ne: "007"\nf: "yes"\ng: plain words\nh i: "-"\nj: "\\u2028"',
  );
});

test("21 XML: key names are encoded reversibly, empty lists are kept", () => {
  assert.equal(td.xmlName("a b"), "a_x0020_b");
  assert.equal(td.xmlName("a_b"), "a_b");
  assert.equal(td.xmlName("1x"), "_x0031_x");
  assert.equal(td.xmlName("_x0020_"), "_x005F_x0020_");
  assert.notEqual(td.xmlName("a:b"), td.xmlName("a_b"));
  const x = run("convert-data", '{"list":[],"a b":1,"a_b":2}', { mode: "j2x" }).text;
  assert.match(x, /<list type="array"\/>/);
  assert.match(x, /<a_x0020_b>1<\/a_x0020_b>/);
  assert.match(x, /<a_b>2<\/a_b>/);
});

test("22 timestamps: impossible dates are refused and the unit read is shown", () => {
  const t = (s, unit = "auto") => run("timestamp", s, { unit }).text;
  assert.match(t("2025-02-30"), /Not a real date/);
  assert.match(t("2024-02-29 25:00"), /Not a real date/);
  assert.match(t("2024-02-29"), /^2024-02-29: 2024-02-2/);
  assert.match(t("1700000000"), /read as seconds/);
  assert.match(t("1700000000000"), /read as milliseconds/);
  assert.match(t("1700000000", "ms"), /^1700000000: 1970-01-20/);
  assert.match(t("99999999999", "auto"), /read as seconds/);
  assert.match(t("100000000000", "auto"), /read as milliseconds/);
});

test("23 cron: whole-number steps, ranges in order, and either-day only when neither day field starts with *", () => {
  for (const bad of ["*/1.5 * * * *", "*/0 * * * *", "30-10 * * * *", "1-2-3 * * * *", "*/5/2 * * * *", "* * * * sat-sun"])
    assert.throws(() => td.parseCron(bad), Error, bad);
  const [, , dom, , dow] = td.parseCron("0 0 */2 * 1");
  assert.equal(dom.star, true);
  assert.equal(dow.star, false);
  assert.match(run("cron", "0 0 */2 * 1").text, / and on Monday/);
  assert.match(run("cron", "0 0 1 * 1").text, / or on Monday/);
  assert.doesNotMatch(run("cron", "*/7 * * * *").text, /every 7 minutes/);
  assert.match(run("cron", "*/15 * * * *").text, /^Every 15 minutes/);
});

test("24 JSON: a repeated key stops a lossy rewrite and is found at any depth", () => {
  assert.deepEqual(td.dupKey('{"a":{"b":1,"c":[{"x":1},{"x":2}],\n"b":2}}'), { key: "b", line: 2 });
  assert.equal(td.dupKey('{"a":"\\"a\\"","b":{"a":1}}'), null);
  assert.deepEqual(td.dupKey('{"\\u0061":1,"a":2}'), { key: "a", line: 1 });
  assert.throws(() => run("json", '{"a":1,"a":2}'), /appears twice/);
  assert.equal(run("json", '{"a":1,"a":2}', { dups: "last", mode: "min" }).text, '{"a":2}');
  assert.throws(() => run("convert-data", '[{"a":1,"a":2}]', { mode: "j2c" }), /appears twice/);
});

test("25 page selections that match no page are refused", () => {
  assert.throws(() => parseRanges("even", 1), /matches no page/);
  assert.throws(() => parseRanges(", ,", 4), /names no pages/);
  assert.deepEqual(parseRanges("", 3), [0, 1, 2]);
  assert.deepEqual(parseRanges("even", 4), [1, 3]);
});

test("05 Excel numbers: the stored digits are kept unless a double's noise shows past 15 digits", () => {
  const xlNum = new Function(`${fnSrc(read("convert.js"), "xlNum")}; return xlNum;`)();
  assert.equal(xlNum("0.000012"), "0.000012");
  assert.equal(xlNum("1E-7"), "1E-7");
  assert.equal(xlNum("0.30000000000000004"), "0.3");
  assert.equal(xlNum("123456789012345678"), "123456789012345678");
  assert.equal(xlNum("12.50"), "12.50");
});

test("14 PowerPoint relationship targets resolve from the part's folder", () => {
  const zipPath = new Function(`${constSrc(read("convert.js"), "zipPath")}; return zipPath;`)();
  assert.equal(zipPath("ppt/presentation.xml", "slides/slide3.xml"), "ppt/slides/slide3.xml");
  assert.equal(zipPath("ppt/slides/slide1.xml", "../media/a.png"), "ppt/media/a.png");
  assert.equal(zipPath("ppt/presentation.xml", "/ppt/slides/x.xml"), "ppt/slides/x.xml");
});

/* pdf-lib in Node, for the form helpers in core.js */
const PL = {};
new Function("exports", "module", readFileSync(new URL("../vendor/pdf-lib.min.js", import.meta.url), "utf8"))(PL, { exports: PL });
const formHelpers = new Function(
  "PL",
  `const { PDFDocument, PDFName, PDFString, PDFHexString, PDFDict, PDFArray, PDFRef } = PL;
  const krFonts = async () => { throw new Error("no fonts in this test"); };
  ${fnSrc(core, "keepForms")}\n${fnSrc(core, "pruneDeadAnnots")}\n${fnSrc(core, "flattenForm")}\n return { keepForms, pruneDeadAnnots, flattenForm };`,
)(PL);
async function formPdf(name = "name", value = "Bob") {
  const doc = await PL.PDFDocument.create(),
    p1 = doc.addPage([300, 300]),
    p2 = doc.addPage([300, 300]),
    form = doc.getForm();
  const t = form.createTextField(name);
  t.setText(value);
  t.addToPage(p1, { x: 10, y: 10 });
  form.createCheckBox("ok").addToPage(p2, { x: 50, y: 50 });
  const link = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 10, 10] }));
  p1.node.Annots().push(link);
  return PL.PDFDocument.load(await doc.save());
}

test("12 flattening leaves no reference to a deleted widget, and keeps links", async () => {
  const doc = await formPdf();
  await formHelpers.flattenForm(doc);
  const again = await PL.PDFDocument.load(await doc.save());
  for (const p of again.getPages())
    for (const r of p.node.lookup(PL.PDFName.of("Annots"))?.asArray() ?? [])
      assert.ok(again.context.lookup(r) instanceof PL.PDFDict, `dangling ${r}`);
  assert.equal(again.getPage(0).node.lookup(PL.PDFName.of("Annots")).size(), 1);
  assert.equal(again.getPage(1).node.lookup(PL.PDFName.of("Annots")), undefined);
});

test("13 merged pages keep working form fields, and clashing names are split", async () => {
  const a = await formPdf("name", "Ann"),
    b = await formPdf("name", "Ben"),
    out = await PL.PDFDocument.create();
  for (const d of [a, b]) for (const p of await out.copyPages(d, d.getPageIndices())) out.addPage(p);
  const { fields, renamed } = formHelpers.keepForms(out, [a, b]);
  assert.equal(fields, 4);
  assert.equal(renamed, 2);
  const form = (await PL.PDFDocument.load(await out.save())).getForm();
  assert.deepEqual(
    form
      .getFields()
      .map((f) => f.getName())
      .sort(),
    ["name", "name_2", "ok", "ok_2"],
  );
  assert.equal(form.getTextField("name").getText(), "Ann");
  assert.equal(form.getTextField("name_2").getText(), "Ben");
});

test("13 copied pages keep the calculation order of their own fields, and only when no field was renamed", async () => {
  const calcPdf = async (y = 10, order = ["total"]) => {
    const doc = await PL.PDFDocument.create(),
      p = doc.addPage([300, 300]),
      form = doc.getForm();
    for (const [i, n] of ["a", "b", "total"].entries()) form.createTextField(n).addToPage(p, { x: 10, y: y + 40 * i });
    form.acroForm.dict.set(PL.PDFName.of("CO"), doc.context.obj(order.map((n) => form.getTextField(n).ref)));
    return PL.PDFDocument.load(await doc.save());
  };
  const coNames = async (out) => {
    const again = await PL.PDFDocument.load(await out.save()),
      co = again.catalog.lookup(PL.PDFName.of("AcroForm")).lookup(PL.PDFName.of("CO"));
    return co ? co.asArray().map((r) => again.context.lookup(r).lookup(PL.PDFName.of("T")).decodeText()) : null;
  };
  const copy = async (docs, from) => {
    const out = await PL.PDFDocument.create();
    for (const d of from) out.addPage((await out.copyPages(d, [0]))[0]);
    formHelpers.keepForms(out, docs);
    return coNames(out);
  };
  const a = await calcPdf(),
    b = await calcPdf();
  assert.deepEqual(await copy([a], [a]), ["total"]);
  assert.equal(await copy([a, b], [a, b]), null, "renamed fields: no calculation order");
  const other = await calcPdf(150, ["a", "total"]);
  assert.deepEqual(await copy([other, b], [b]), ["total"], "a field of a page left out is not matched to a same-named field elsewhere");
  const two = await PL.PDFDocument.create(),
    p1 = two.addPage([300, 300]),
    p2 = two.addPage([300, 300]),
    f2 = two.getForm(),
    t = f2.createTextField("total");
  t.addToPage(p1, { x: 10, y: 10 });
  t.addToPage(p2, { x: 10, y: 200 });
  f2.acroForm.dict.set(PL.PDFName.of("CO"), two.context.obj([t.ref]));
  const src = await PL.PDFDocument.load(await two.save()),
    out = await PL.PDFDocument.create();
  out.addPage((await out.copyPages(src, [1]))[0]);
  const kids = out.context.lookup(out.getPage(0).node.Annots().get(0)).lookup(PL.PDFName.of("Parent")).lookup(PL.PDFName.of("Kids"));
  kids.remove(0);
  formHelpers.keepForms(out, [src]);
  assert.deepEqual(await coNames(out), ["total"], "a field copied with only its second widget keeps its place in the order");
  const helper = await PL.PDFDocument.create(),
    hp = helper.addPage([300, 300]),
    hf = helper.getForm(),
    hc = helper.context,
    N = PL.PDFName.of;
  hf.createTextField("box.shown").addToPage(hp, { x: 10, y: 10 });
  const boxRef = hf.getTextField("box.shown").acroField.dict.get(N("Parent")),
    sum = hc.register(hc.obj({ T: PL.PDFHexString.fromText("sum"), FT: N("Tx"), Parent: boxRef }));
  hc.lookup(boxRef).lookup(N("Kids")).push(sum);
  hf.acroForm.dict.set(N("CO"), hc.obj([sum]));
  const hsrc = await PL.PDFDocument.load(await helper.save({ updateFieldAppearances: false })),
    hout = await PL.PDFDocument.create();
  hout.addPage((await hout.copyPages(hsrc, [0]))[0]);
  formHelpers.keepForms(hout, [hsrc]);
  assert.deepEqual(await coNames(hout), ["sum"], "a calculated field with no widget stays in the order");
  const hout2 = await PL.PDFDocument.create();
  hout2.addPage((await hout2.copyPages(hsrc, [0]))[0]);
  formHelpers.keepForms(hout2, [hsrc, hsrc]);
  assert.equal(await coNames(hout2), null, "a field that matches more than one source form is left out");
});
