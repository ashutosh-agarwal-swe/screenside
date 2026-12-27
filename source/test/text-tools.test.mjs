/* node --test source/test  —  text and developer tools, and helpers they share */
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

/* textdev.js runs with every page helper stubbed out; textTool hands back each tool's definition */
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
const td = new Function(
  "scope",
  `with (scope) { ${read("textdev.js")}\n return { regexTask, pwSpaceBits, decKey, lossyNum, parseDelimited, guessVal, over, contrast }; }`,
)(scope);
const run = (id, input, opts = {}) => {
  const d = tools[id],
    o = Object.fromEntries((d.options || []).map((x) => [x.id, x.default]));
  const r = d.fn({ in: input }, { ...o, ...opts });
  return typeof r === "string" ? { text: r } : r;
};

test("find and replace expands $1 like String.replace and counts matches", () => {
  const rep = (s, src, rep, flags = "gu") => td.regexTask({ kind: "replace", src, flags, s, rep, literal: false });
  assert.deepEqual(rep("abc", "b", "$1"), { text: "a$1c", n: 1 });
  for (const [s, src, r] of [
    ["abc", "(b)", "[$1]"],
    ["abcabc", "(a)(b)", "$2$1$$"],
    ["2024-01-05", "(?<y>\\d+)-(?<m>\\d+)", "$<m>/$<y>"],
    ["abc", "(b)", "$10"],
    ["abc", "b", "$&$&$`$'"],
    ["x", "(x)", "$0$00"],
  ])
    assert.equal(rep(s, src, r).text, s.replace(new RegExp(src, "gu"), r), `${src} → ${r}`);
  assert.equal(td.regexTask({ kind: "replace", src: "a", flags: "g", s: "aaa", rep: "$1", literal: true }).text, "$1$1$1");
});

test("regex tester stops collecting at the limit and says there are more", () => {
  const r = td.regexTask({ kind: "match", src: ".", flags: "g", s: "x".repeat(20), max: 5 });
  assert.equal(r.ms.length, 5);
  assert.equal(r.more, true);
  assert.equal(td.regexTask({ kind: "match", src: "(x)", flags: "g", s: "xx", max: 5 }).more, false);
});

test("regexTask uses nothing from outside itself, so it can run in a worker", () => {
  const alone = new Function(`return (${td.regexTask})`)();
  assert.equal(alone({ kind: "replace", src: "(b)", flags: "g", s: "abc", rep: "<$1>" }).text, "a<b>c");
});

test("byte decoder: prefixes only at the start, digits checked for the base", () => {
  const dec = (s, base) => run("text-binary", s, { dir: "dec", base });
  assert.equal(dec("0x41 0B", "16").text, "A\u000b");
  assert.equal(dec("0B 41", "16").text, "\u000bA");
  assert.equal(dec("0b01000001", "2").text, "A");
  assert.throws(() => dec("10A", "10"), /not a byte/);
  assert.throws(() => dec("12", "2"), /not a byte/);
  assert.throws(() => dec("8", "8"), /not a byte/);
  assert.throws(() => dec("414", "16"), /do not divide/);
  assert.equal(dec("4142", "16").text, "AB");
});

test("password strength counts only passwords the generator can give", () => {
  const brute = (sizes, len) => {
    const N = sizes.reduce((a, b) => a + b);
    let ok = 0;
    const walk = (k, seen) => {
      if (k === len) {
        if (seen === (1 << sizes.length) - 1) ok++;
        return;
      }
      let at = 0;
      sizes.forEach((n, i) => {
        for (let c = 0; c < n; c++) walk(k + 1, seen | (1 << i));
        at += n;
      });
    };
    walk(0, 0);
    return Math.log2(ok);
  };
  for (const [sizes, len] of [
    [[2, 3], 4],
    [[1, 2, 3], 5],
    [[4], 3],
    [[2, 2, 2, 2], 6],
  ])
    assert.ok(Math.abs(td.pwSpaceBits(sizes, len) - brute(sizes, len)) < 1e-9, JSON.stringify(sizes));
  assert.ok(td.pwSpaceBits([26, 26, 10, 27], 20) < 20 * Math.log2(89));
  assert.ok(Number.isFinite(td.pwSpaceBits([26, 26, 10, 27], 256)));
});

test("JSON formatter keeps numbers a double would change", { skip: !JSON.rawJSON && "this Node has no JSON.rawJSON" }, () => {
  const fmt = (s, o) => run("json", s, { mode: "min", ...o }).text;
  assert.equal(
    fmt('{"a":1e-400,"b":1.0000000000000001,"c":12345678901234567890,"d":1e400}'),
    '{"a":1e-400,"b":1.0000000000000001,"c":12345678901234567890,"d":1e400}',
  );
  assert.equal(fmt('{"b":1e-400,"a":[1.0000000000000001]}', { sort: true }), '{"a":[1.0000000000000001],"b":1e-400}');
  assert.equal(fmt("[1.50, 0.1, 1e2, -0.0, 100]"), "[1.5,0.1,100,-0.0,100]");
});

test("decKey compares decimal values, not spellings", () => {
  for (const [a, b] of [
    ["1.50", "1.5"],
    ["1e2", "100"],
    ["0.000", "0"],
    ["12e-1", "1.2"],
  ])
    assert.equal(td.decKey(a), td.decKey(b));
  for (const v of ["1e-400", "1.0000000000000001", "9007199254740993", "-0"]) assert.ok(td.lossyNum(+v, v), v);
});

test("CSV to JSON: generated names never overwrite real headings", () => {
  const r = run("convert-data", "x,x,x_2\n1,2,3", { mode: "c2j" });
  assert.deepEqual(JSON.parse(r.text), [{ x: 1, x_3: 2, x_2: 3 }]);
  assert.match(r.note, /x \(column 2\) → x_3/);
  assert.deepEqual(Object.keys(JSON.parse(run("convert-data", ",column1\n1,2", { mode: "c2j" }).text)[0]), ["column1_2", "column1"]);
});

test("CSV: extra values and open quotes stop the conversion and name the row", () => {
  assert.throws(() => run("convert-data", "a,b\n1,2\n1,2,3", { mode: "c2j" }), /line 3 has 3 values/);
  assert.deepEqual(JSON.parse(run("convert-data", "a,b\n1,2,3", { mode: "c2j", extra: "keep" }).text), [{ a: 1, b: 2, column3: 3 }]);
  assert.throws(() => run("convert-data", 'a,b\n1,"2\n3,4', { mode: "c2j" }), /line 2 opens a quote/);
  assert.match(run("convert-data", "a,b\n1", { mode: "c2j" }).note, /fewer values/);
});

test("CSV type guessing keeps numbers JSON cannot hold as text", () => {
  assert.deepEqual(JSON.parse(run("convert-data", "a,b,c,d\n1e400,1e-400,12345678901234567890,1.5", { mode: "c2j" }).text), [
    { a: "1e400", b: "1e-400", c: "12345678901234567890", d: 1.5 },
  ]);
});

test("CSV to Markdown keeps a data row that starts with --- and escapes pipes and backslashes", () => {
  assert.equal(run("convert-data", "a,b\n---,keep", { mode: "c2m" }).text, "| a | b |\n| --- | --- |\n| --- | keep |");
  assert.equal(
    run("convert-data", "a,b\nx\\y,x|y\nx\\|y,z\\", { mode: "c2m" }).text,
    "| a | b |\n| --- | --- |\n| x\\\\y | x\\|y |\n| x\\\\\\|y | z\\\\ |",
  );
});

test("contrast blends a see-through colour over the background first", () => {
  const W = [255, 255, 255, 1];
  assert.ok(Math.abs(td.contrast(td.over([0, 0, 0, 0], W), W) - 1) < 1e-9);
  assert.ok(Math.abs(td.contrast(td.over([0, 0, 0, 1], W), W) - 21) < 1e-9);
  const half = td.contrast(td.over([0, 0, 0, 0.5], W), W);
  assert.ok(half > 3 && half < 5, String(half));
});

test("RTF \\ucN sets how many fallback characters follow each \\u, per group", () => {
  const rtfText = new Function(`${fnSrc(read("convert.js"), "rtfText")}\nreturn rtfText;`)();
  assert.equal(rtfText("{\\rtf1 \\uc0\\u233X}"), "éX");
  assert.equal(rtfText("{\\rtf1 \\u233?X}"), "éX");
  assert.equal(rtfText("{\\rtf1 \\uc2\\u233\\'e9?X}"), "éX");
  assert.equal(rtfText("{\\rtf1 {\\uc0\\u233X}\\u233?Y}"), "éXéY");
  assert.equal(rtfText("{\\rtf1 \\uc3\\u233{b}}"), "éb");
});

test("page ranges reject numbers with no comma or hyphen between them", () => {
  const parseRanges = new Function(`${fnSrc(read("core.js"), "parseRanges")}\nreturn parseRanges;`)();
  const p = (s) => parseRanges(s, 10).map((i) => i + 1);
  assert.deepEqual(p("1, 3"), [1, 3]);
  assert.deepEqual(p("2-4"), [2, 3, 4]);
  assert.deepEqual(p("4-2"), [4, 3, 2]);
  assert.deepEqual(p("9-"), [9, 10]);
  assert.deepEqual(p("last"), [10]);
  for (const s of ["1 3", "1 last", "2  5"]) assert.throws(() => p(s), /comma/, s);
});

test("build gzip blocks are byte-for-byte reproducible", () => {
  const build = readFileSync(new URL("../build.py", import.meta.url), "utf8");
  assert.match(build, /\\x1f\\x8b\\x08\\x00\\x00\\x00\\x00\\x00\\x02\\xff/);
  assert.doesNotMatch(build, /gzip\.compress\(/);
});

test("unlocking a PDF does not change how other PDFs read at the same time", async () => {
  const lib = {};
  new Function("exports", "module", readFileSync(new URL("../vendor/pdf-lib.min.js", import.meta.url), "utf8"))(lib, { exports: lib });
  const names = ["PDFDocument", "PDFName", "PDFRawStream", "PDFDict", "PDFRef", "PDFNumber", "PDFString", "PDFHexString", "PDFArray"];
  const env = new Function(
    "PL",
    `const { ${names.join(", ")} } = PL;\n${fnSrc(read("core.js"), "repairStreams")}\n${read("crypto.js")}\nreturn { encryptPdf, decryptStd };`,
  )(lib);
  const doc = await lib.PDFDocument.create();
  for (let i = 0; i < 300; i++) doc.addPage().drawText(`page ${i + 1}`);
  const packed = await doc.save({ useObjectStreams: true }),
    locked = await env.encryptPdf(packed, "pw");
  const pages = async (b) => (await lib.PDFDocument.load(b)).getPageCount();
  const [unlocked, refused, ...counts] = await Promise.all([
    env.decryptStd(locked, "pw"),
    env.decryptStd(packed, "pw").catch((e) => e),
    ...Array.from({ length: 6 }, () => pages(packed)),
  ]);
  assert.deepEqual(counts, Array(6).fill(300));
  assert.match(String(refused), /Not a standard password handler/);
  assert.equal(await pages(unlocked), 300);
  assert.equal(await pages(packed), 300);
});

test("unlocking still unpacks encrypted object streams", async () => {
  const lib = {};
  new Function("exports", "module", readFileSync(new URL("../vendor/pdf-lib.min.js", import.meta.url), "utf8"))(lib, { exports: lib });
  const names = ["PDFDocument", "PDFName", "PDFRawStream", "PDFDict", "PDFRef", "PDFNumber", "PDFString", "PDFHexString", "PDFArray"];
  const env = new Function(
    "PL",
    `const { ${names.join(", ")} } = PL;\n${fnSrc(read("core.js"), "repairStreams")}\n${read("crypto.js")}\nreturn { decryptStd };`,
  )(lib);
  /* made by qpdf (through pikepdf): 40 pages, AES-256, every object it can pack inside object streams */
  const d = await lib.PDFDocument.load(await env.decryptStd(readFileSync(new URL("fixtures/aes256-objstm.pdf", import.meta.url)), "pw"));
  assert.equal(d.getPageCount(), 40);
  assert.equal(d.getTitle(), "secret title");
});
