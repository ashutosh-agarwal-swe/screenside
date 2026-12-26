/* What the site promises about files and privacy, checked by using it. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { engine, launch, serve, open, run, goTool, makePdf, pdf, PL, N } from "./helper.mjs";

let b, s, page;
before(async () => {
  [b, s] = [await launch(), await serve()];
  page = await open(b, s.url);
});
after(async () => (await b?.close(), await s?.close()));

for (const at of ["/", "/fr/"])
  test(`using the tools asks the network for nothing and stores nothing (${at})`, async () => {
    const ctx = await b.newContext({ acceptDownloads: true }),
      page = await ctx.newPage(),
      asked = [];
    page.on("request", (r) => /^(blob|data):/.test(r.url()) || asked.push(r.url()));
    await page.goto(s.url + at);
    await page.waitForFunction(() => window.ScreensideEarly?.ready);
    const a = await pdf("private.pdf", ["x"]);
    for (const id of ["compress", "pdf-to-pdfa", "pdf-to-ppt", "protect"])
      await run(page, id, [a], id === "protect" ? { pw: "abcd", pw2: "abcd" } : {});
    assert.deepEqual(
      asked.filter((u) => !u.endsWith("/favicon.ico")),
      [s.url + at],
    );
    assert.deepEqual(await ctx.cookies(), []);
    const stored = await page.evaluate(async () => [
      localStorage.length,
      sessionStorage.length,
      (await indexedDB.databases?.())?.length ?? 0,
      "caches" in window ? (await caches.keys()).length : 0,
      "serviceWorker" in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0,
    ]);
    assert.deepEqual(stored, [0, 0, 0, 0, 0]);
    await ctx.close();
  });

test("the small pages store nothing, set no cookie and load nothing from other sites, in both languages", async () => {
  const ctx = await b.newContext(),
    page = await ctx.newPage(),
    asked = [];
  page.on("request", (r) => asked.push(r.url()));
  for (const p of ["privacy", "terms", "about", "accessibility", "merge"].flatMap((x) => [`/${x}/`, `/fr/${x}/`])) {
    await page.goto(s.url + p);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0, p);
    assert.equal(await page.locator("script:not([type='application/ld+json']), iframe, form, input").count(), 0, p);
  }
  assert.deepEqual(await ctx.cookies(), []);
  assert.deepEqual(
    asked.filter((u) => !u.startsWith(s.url + "/")),
    [],
  );
  await ctx.close();
});

test(
  "the links a visitor clicks still work, and do not say where they came from",
  { skip: engine === "webkit" && "new tabs differ" },
  async () => {
    const page = await open(b, s.url);
    await page
      .context()
      .route("https://screenside.ca/**", (r) =>
        r.fulfill({ contentType: "text/html", body: `<p id=r>${r.request().headers().referer || "none"}</p>` }),
      );
    const [tab] = await Promise.all([page.context().waitForEvent("page"), page.click('.legal a[href$="/privacy/"]')]);
    assert.equal(await tab.textContent("#r"), "none");
    await page.context().close();
  },
);

test("Sanitize PDF removes scripts, actions, attachments, comments and details, and keeps the page", async () => {
  const d = await makePdf(["Visible words"]),
    c = d.context,
    js = (x) => c.obj({ S: "JavaScript", JS: PL.PDFString.of(`HIDDEN${x}`) }),
    pg = d.getPage(0).node;
  d.catalog.set(N("OpenAction"), js(1));
  d.catalog.set(N("AA"), c.obj({ WC: js(2) }));
  d.catalog.set(N("Names"), c.obj({ JavaScript: { Names: [PL.PDFString.of("n"), c.register(js(3))] } }));
  await d.attach(Buffer.from("HIDDEN4"), "HIDDEN5.txt");
  d.setAuthor("HIDDEN6");
  const annot = (x) => c.register(c.obj({ Type: "Annot", Rect: [0, 0, 50, 50], ...x }));
  pg.set(
    N("Annots"),
    c.obj([
      annot({ Subtype: "Text", Contents: PL.PDFString.of("HIDDEN7") }),
      annot({ Subtype: "Link", A: { S: "Launch", F: PL.PDFString.of("HIDDEN8") } }),
      annot({ Subtype: "Link", A: { S: "URI", URI: PL.PDFString.of("https://example.com"), Next: js(9) } }),
      annot({ Subtype: "Link", A: { S: "URI", URI: PL.PDFString.of("https://keep.example") } }),
    ]),
  );
  const r = await run(page, "sanitize", [{ name: "h.pdf", buffer: await d.save({ useObjectStreams: false }) }]);
  const again = await PL.PDFDocument.load(r.files[0].data, { updateMetadata: false });
  const all = again.context
    .enumerateIndirectObjects()
    .map(([, o]) => (o instanceof PL.PDFRawStream ? Buffer.from(PL.decodePDFRawStream(o).decode()).toString("latin1") + o.dict : String(o)))
    .join("\n");
  assert.doesNotMatch(all, /HIDDEN|48494444454E|\/JavaScript|\/Launch/i);
  assert.match(all, /keep\.example/);
  assert.match(
    Buffer.from((await run(page, "pdf-to-text", [{ name: "o.pdf", buffer: r.files[0].data }])).files[0].data).toString(),
    /Visible words/,
  );
});

test("redacted words are gone from the file, on the page and behind it", async () => {
  const d = await makePdf([["Name: Alice Secret", "Card 4111 1111 1111 1111"], "Page two stays text"]);
  d.setTitle("Alice Secret");
  await goTool(page, "redact");
  await page.setInputFiles("#toolFile", [{ name: "r.pdf", mimeType: "application/pdf", buffer: Buffer.from(await d.save()) }]);
  await page.waitForSelector("#rdText");
  await page.fill("#rdText", "Alice Secret");
  await page.click("text=Mark all");
  await page.waitForFunction(() => /Marked 1 match/.test(document.getElementById("edTip").textContent));
  await page.selectOption("#rdKind", "card");
  await page.click("text=Mark all");
  await page.waitForFunction(() => document.querySelectorAll("#edPages rect[fill='#000']").length === 2);
  await page.click("#edFinish");
  /* redaction checks its own result and refuses to save a doubtful one: show its reason */
  await page.waitForFunction(() => document.querySelector(".tvres") || document.querySelector("#toasts .toast"));
  if (!(await page.locator(".tvres").count())) assert.fail(await page.locator("#toasts .toast").last().innerText());
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(".tvres .frow .btn.primary")]),
    out = readFileSync(await dl.path());
  const again = await PL.PDFDocument.load(out, { updateMetadata: false });
  const all = again.context
    .enumerateIndirectObjects()
    .map(([, o]) =>
      o instanceof PL.PDFRawStream && !/DCT/.test(String(o.dict))
        ? Buffer.from(PL.decodePDFRawStream(o).decode()).toString("latin1")
        : String(o),
    )
    .join("\n");
  assert.doesNotMatch(all, /Alice|Secret|4111|416C696365/i);
  const text = Buffer.from((await run(page, "pdf-to-text", [{ name: "o.pdf", buffer: out }])).files[0].data).toString();
  assert.match(text, /Page two stays text/);
  assert.doesNotMatch(text, /Name:/, "the whole marked page becomes a picture");
});
