/* The French site: is it whole, does it work, and is any English left in it? */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launch, serve, open, goTool, addFiles, run, pdf, PL } from "./helper.mjs";

let b, s, fr, en;
before(async () => {
  [b, s] = [await launch(), await serve()];
  [fr, en] = [await open(b, s.url, { at: "/fr/" }), await open(b, s.url)];
});
after(async () => (await b?.close(), await s?.close()));

/* everything a visitor can read or hear on the screen now */
const words = (page) =>
  page.evaluate(() => {
    const out = new Set(),
      walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      if (n.nodeType === 3) {
        if (!n.parentElement.closest("script, style, [lang]:not(html)")) out.add(n.data.trim());
      } else for (const a of ["title", "aria-label", "placeholder", "alt"]) if (n.hasAttribute(a) && !n.lang) out.add(n.getAttribute(a));
    }
    return [document.title, ...out];
  });
/* words that are the same in both languages, or are not for reading: names, formats, sample values */
const SAME = [
  /^(Images|Options|Pages?|Script|Codes|Action|Version|Original|Quartile.*|Alt|Italic|Documents?|Style|Note|Signature|Orientation|Portrait|Opacity|Police|Format|Position|Max|Min|Total)$/,
  /^(Lorem Ipsum|Base64|Screenside.*|ROT13|ROT47|Atbash|camelCase|PascalCase|snake_case|CONSTANT_CASE|kebab-case|dot\.case|url-slug|@mentions)( \| Screenside)?$/,
  /^[\W\d]*(Rectangle|Ellipse|Dates|PDF|TXT|DOCX|JPG|PNG|GIF|HEX|RGB|HSL|HSV|CMYK|SHA-?\d+|MD5|WebP|BMP|TIFF|ICO|SVG|JSON|CSV|XML|YAML|UTC|Unix|A[345]|px|pt|pages?|modules)?[\W\d]*$/,
  /^OK$|^\[Page 1\]\n|^PDF\/A-\d[a-z]$|^a(-nup|-pdfa)?\.\w+$|^[A-Z]$|^(Octal|.*[ᴀ-ᴢ\u0332\u0336].*)$|@|^#[0-9a-f]{6}$|^[ac]\.pdf$|^Page \d+$|https?:|^[a-z]+\(|^\d+ (pages?|images?|minutes?)$|^[rwx-]{9}$|^[0-9a-f]{32,}$|\*\/15|^=/,
];
const english = (french, theirs) => french.filter((t) => t && theirs.includes(t) && !SAME.some((re) => re.test(t)));

test("the French site starts without a fault, with the same tools", async () => {
  assert.deepEqual(fr.faults, []);
  const ids = (p) => p.evaluate(() => [...document.querySelectorAll(".tcard")].map((a) => a.getAttribute("href")));
  assert.deepEqual(await ids(fr), await ids(en));
  assert.equal(await fr.evaluate(() => document.documentElement.lang), "fr-CA");
});

test("no English is left on any screen", { timeout: 300000 }, async () => {
  const left = {},
    ids = await fr.evaluate(() => ["home", ...[...document.querySelectorAll(".tcard")].map((a) => a.getAttribute("href").slice(1))]);
  for (const id of ids) {
    if (id !== "home") await Promise.all([goTool(fr, id), goTool(en, id)]);
    const found = english(await words(fr), await words(en));
    if (found.length) left[id] = found;
  }
  assert.deepEqual(left, {});
  assert.deepEqual(fr.faults, []);
});

test("tools give the same files in French, and say so in French", { timeout: 300000 }, async () => {
  const left = {},
    a = await pdf("a.pdf", ["one", "two", "three"]),
    c = await pdf("c.pdf", ["four"]);
  for (const [id, files, opts, pages] of [
    ["merge", [a, c], {}, 4],
    ["rotate", [a], {}, 3],
    ["delete-pages", [a], { pages: "2" }, 2],
    ["extract-pages", [a], { pages: "impaires" }, 2],
    ["compress", [a], {}, 3],
    ["number-pages", [a], {}, 3],
    ["watermark", [a], {}, 3],
    ["header-footer", [a], {}, 3],
    ["nup", [a], {}, 2],
    ["grayscale", [a], {}, 3],
    ["metadata", [a], { m_title: "x" }, 3],
    ["two-sided", [a, c], {}, 4],
    ["sanitize", [a], {}, 3],
    ["pdf-to-pdfa", [a], {}, 3],
    ["accessibility-check", [a], {}, 0],
    ["inspect", [a], {}, 0],
    ["file-inspector", [a], {}, 0],
    ["pdf-to-text", [a], {}, 0],
    ["pdf-to-word", [a], {}, 0],
  ]) {
    const [x, y] = await Promise.all([
      run(fr, id, files, opts),
      run(en, id, files, { ...opts, ...(opts.pages === "impaires" && { pages: "odd" }) }),
    ]);
    assert.equal(x.err, undefined, `${id}: ${x.err}`);
    assert.equal(x.files.length, y.files.length, id);
    if (pages) assert.equal((await PL.PDFDocument.load(x.files[0].data)).getPageCount(), pages, id);
    const found = english(await words(fr), await words(en));
    if (found.length) left[id] = found;
  }
  assert.deepEqual(left, {});
  assert.deepEqual(fr.faults, []);
});

test("the screens where a page is worked on are in French, comments and printing included", { timeout: 200000 }, async () => {
  const left = {},
    file = await pdf("a.pdf", ["one", "two"]),
    both = (act) => Promise.all([act(fr), act(en)]),
    look = async (name) => {
      const found = english(await words(fr), await words(en));
      if (found.length) left[name] = found;
    };
  for (const id of ["edit", "annotate", "sign", "redact", "crop", "reader", "comment"]) {
    await both(async (p) => {
      await goTool(p, id);
      await p.setInputFiles("#toolFile", { name: file.name, mimeType: "application/pdf", buffer: Buffer.from(file.buffer) });
      await p.waitForSelector("#v-editor.on .pg canvas");
      if (await p.locator(".veil.open").count()) await p.keyboard.press("Escape");
    });
    await look(id);
  }
  await both(async (p) => {
    await p.locator(".pg").first().focus();
    await p.keyboard.press("Enter");
    await p.locator(".cm textarea").fill("42");
    await p.locator(".cm .cm-do .btn").first().click();
  });
  await look("comment and answer");
  for (const on of [true, false]) {
    await both(async (p) => {
      if (on) await p.keyboard.press("Control+p");
      await p.setChecked("#prNotes", on);
    });
    await look("print " + on);
  }
  await both((p) => p.keyboard.press("Escape"));
  assert.deepEqual(left, {});
  assert.deepEqual(fr.faults, []);
});

test("mistakes are explained in French", async () => {
  const locked = await run(fr, "protect", [await pdf("a.pdf", ["secret"])], { pw: "clé secrète", pw2: "clé secrète" });
  assert.match(locked.note, /Chiffré/);
  assert.match(await fr.locator(".tvres .frow").first().innerText(), /a-protégé\.pdf/);
  assert.match(
    (await run(fr, "unlock", [{ name: "l.pdf", buffer: locked.files[0].data }], { pw: "non" })).err,
    /mot de passe est incorrect/,
  );
  assert.match((await run(fr, "extract-pages", [await pdf("a.pdf", ["1"])], { pages: "7" })).err, /La page 7 n’existe pas/);
  await fr.evaluate(() => (location.hash = "rien-du-tout"));
  await fr.waitForSelector(".toast");
  assert.match(await fr.locator(".toast").last().textContent(), /rien-du-tout/);
});

test("odd and even pages can be named in French, in any order and either gender", async () => {
  const five = await pdf("a.pdf", ["1", "2", "3", "4", "5"]);
  for (const [pages, kept] of [
    ["impaires", ["1", "3", "5"]],
    ["paires", ["2", "4"]],
    ["impairs", ["1", "3", "5"]],
    ["pair", ["2", "4"]],
  ]) {
    const out = (await run(fr, "extract-pages", [five], { pages })).files[0].data,
      text = Buffer.from((await run(fr, "pdf-to-text", [{ name: "x.pdf", buffer: out }])).files[0].data).toString();
    assert.deepEqual(
      text
        .replace(/\[Page \d+\]/g, "")
        .split(/\s+/)
        .filter(Boolean),
      kept,
      pages,
    );
  }
});

test("a count of one reads as one, and a booklet counts sheets of paper", async () => {
  const pages = (n) =>
    pdf(
      "a.pdf",
      Array.from({ length: n }, (_, i) => String(i + 1)),
    );
  for (const [n, french, english] of [
    [4, /^Livret de 1 feuille de papier/, /^Booklet of 1 sheet of paper/],
    [8, /^Livret de 2 feuilles de papier/, /^Booklet of 2 sheets of paper/],
  ]) {
    assert.match((await run(fr, "nup", [await pages(n)], { layout: "booklet" })).note, french);
    assert.match((await run(en, "nup", [await pages(n)], { layout: "booklet" })).note, english);
  }
  const says = async (page, id, text, re) => {
    await goTool(page, id);
    await page.locator("#bench textarea, #bench input[type=text]").first().fill(text);
    await page.waitForFunction(
      (src) =>
        new RegExp(src).test(
          [...document.querySelectorAll("#bench textarea, #bench .status")].map((x) => x.value || x.textContent).join(" "),
        ),
      re.source,
    );
  };
  await says(fr, "cron", "*/1 * * * *", /Chaque minute/);
  await says(en, "cron", "*/1 * * * *", /Every minute/);
});

test("search works in French, with or without accents, and by other names", async () => {
  await fr.evaluate(() => (location.hash = "home"));
  for (const [ask, name] of [
    ["fusionner", "Fusionner des PDF"],
    ["pdf numeriser", "Numériser en PDF"],
    ["dechiffrer", null],
    ["code-barres", "Générateur de code QR"],
    ["merge side", "Combiner des images"],
  ]) {
    await fr.fill("#search", ask);
    const got = await fr.locator(".tcard b").allTextContents();
    if (name) assert.ok(got.includes(name), `${ask}: ${got}`);
    else assert.match(await fr.locator("#homeBody").innerText(), /Aucun outil/);
  }
  await fr.fill("#search", "");
});

test("the language link opens the same tool on the other site", async () => {
  await goTool(fr, "compress");
  assert.equal(await fr.locator("#otherLang").getAttribute("href"), "https://screenside.ca/#compress");
  await goTool(en, "merge");
  assert.equal(await en.locator("#otherLang").getAttribute("href"), "https://screenside.ca/fr/#merge");
  await en.evaluate(() => (location.hash = "home"));
  await en.waitForFunction(() => !document.getElementById("otherLang").hash);
});

test("numbers, sizes and defaults follow French Canada", async () => {
  await goTool(fr, "number-words");
  await fr.locator("#bench textarea").first().fill("1281,50");
  await fr.waitForFunction(() =>
    [...document.querySelectorAll("#bench textarea, #bench pre")].some((x) =>
      (x.value || x.textContent).includes("mille deux cent quatre-vingt-un virgule cinq zéro"),
    ),
  );
  await goTool(fr, "ocr");
  await addFiles(fr, [await pdf("a.pdf", ["x"])]);
  assert.equal(await fr.locator("#o-lang input:checked").inputValue(), "fra");
  assert.match(await fr.locator("#bench .frow").first().innerText(), /\d Ko/);
});
