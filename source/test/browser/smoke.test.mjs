/* Does it start, does every tool open, and do the main ones give a valid file? */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { engine, launch, serve, open, ready, goTool, run, pdf, PL, root } from "./helper.mjs";

let b, s, page;
before(async () => {
  [b, s] = [await launch(), await serve()];
  page = await open(b, s.url);
});
after(async () => (await b?.close(), await s?.close()));

test("starts without a fault and shows every tool", async () => {
  assert.deepEqual(page.faults, []);
  assert.ok((await page.locator(".tcard").count()) >= 109);
  assert.equal(await page.locator("#boot").count(), 0, "the loading notice must go away");
});

test("every tool opens with its own title and heading and without a fault", async () => {
  const ids = await page.evaluate(() => [...document.querySelectorAll(".tcard")].map((a) => a.getAttribute("href").slice(1)));
  const titles = new Set();
  for (const id of ids) {
    await goTool(page, id);
    const got = await page.evaluate(() => ({
      title: document.title,
      h1: [...document.querySelectorAll(".view.on h1")].map((x) => x.textContent),
      focus: document.activeElement?.tagName,
    }));
    assert.equal(got.h1.length, 1, id);
    assert.ok(got.title.startsWith(got.h1[0]), `${id}: ${got.title}`);
    assert.equal(got.focus, "H1", `${id}: the focus should move to the heading`);
    titles.add(got.title);
    assert.deepEqual(page.faults, [], id);
  }
  assert.equal(titles.size, ids.length);
});

test("the main tools give a PDF that opens, with the right number of pages", async () => {
  const a = await pdf("a.pdf", ["one", "two", "three"]),
    c = await pdf("c.pdf", ["four"]);
  for (const [id, files, opts, pages] of [
    ["merge", [a, c], {}, 4],
    ["rotate", [a], {}, 3],
    ["delete-pages", [a], { pages: "2" }, 2],
    ["extract-pages", [a], { pages: "3,1" }, 2],
    ["compress", [a], {}, 3],
    ["number-pages", [a], {}, 3],
    ["watermark", [a], {}, 3],
    ["stamp", [a], {}, 3],
    ["header-footer", [a], {}, 3],
    ["nup", [a], {}, 2],
    ["resize", [a], {}, 3],
    ["grayscale", [a], {}, 3],
    ["metadata", [a], { m_title: "x" }, 3],
    ["repair", [a], {}, 3],
    ["two-sided", [a, c], {}, 4],
    ["fit-size", [a], {}, 3],
  ]) {
    const r = await run(page, id, files, opts);
    assert.equal(r.err, undefined, `${id}: ${r.err}`);
    assert.equal((await PL.PDFDocument.load(r.files[0].data)).getPageCount(), pages, id);
  }
  assert.deepEqual(page.faults, []);
});

test("conversions give the kind of file they promise", async () => {
  const a = await pdf("a.pdf", [["Heading words", "Body text to pull out"]]);
  const starts = (d, s) => Buffer.from(d.subarray(0, 8)).toString("latin1").startsWith(s);
  for (const [id, magic] of [
    ["pdf-to-jpg", "\xff\xd8"],
    ["pdf-to-png", "\x89PNG"],
    ["pdf-to-word", "PK"],
    ["pdf-to-excel", "PK"],
    ["pdf-to-ppt", "PK"],
    ["pdf-to-pdfa", "%PDF"],
  ]) {
    const r = await run(page, id, [a]);
    assert.ok(r.files[0] && starts(r.files[0].data, magic), `${id}: ${r.err || "wrong kind of file"}`);
  }
  const t = await run(page, "pdf-to-text", [a]);
  assert.match(Buffer.from(t.files[0].data).toString(), /Body text to pull out/);
  const back = await run(page, "word-to-pdf", [{ name: "w.docx", buffer: (await run(page, "pdf-to-word", [a])).files[0].data }]);
  assert.ok(starts(back.files[0].data, "%PDF"));
});

test("a file protected here opens with its password, is refused with another, and can be unlocked", async () => {
  const locked = await run(page, "protect", [await pdf("a.pdf", ["secret"])], { pw: "correct horse é", pw2: "correct horse é" });
  const file = { name: "l.pdf", buffer: locked.files[0].data };
  assert.match(Buffer.from(locked.files[0].data).toString("latin1"), /AESV3/);
  assert.match((await run(page, "unlock", [file], { pw: "wrong" })).err, /not correct/);
  const open1 = await run(page, "unlock", [file], { pw: "correct horse é" });
  assert.equal((await PL.PDFDocument.load(open1.files[0].data)).getPageCount(), 1);
});

test("search finds words in any order and says when there is nothing", async () => {
  await page.evaluate(() => (location.hash = "home"));
  await page.fill("#search", "pdf merge");
  assert.ok((await page.locator(".tcard b").allTextContents()).includes("Merge PDF"));
  await page.fill("#search", "zzzz");
  assert.match(await page.locator("#homeBody").innerText(), /No tool matches/);
  await page.fill("#search", "");
});

test("an address with an unknown tool shows the list and says so", async () => {
  await page.evaluate(() => (location.hash = "no-such-tool"));
  await page.waitForSelector(".toast");
  assert.match(await page.locator(".toast").first().textContent(), /no tool called "no-such-tool"/);
});

test(
  "a saved copy works from disk with no network at all",
  { skip: engine === "webkit" && "WebKit limits blob workers on file: pages" },
  async () => {
    const ctx = await b.newContext({ offline: true }),
      p = await ctx.newPage();
    await p.goto("file://" + root + "index.html#merge");
    await ready(p);
    const r = await run(p, "merge", [await pdf("a.pdf", ["1"]), await pdf("b.pdf", ["2"])]);
    assert.equal((await PL.PDFDocument.load(r.files[0].data)).getPageCount(), 2);
    await ctx.close();
  },
);

test("an unknown address gets our own 404 page with a way back", async () => {
  const p = await b.newPage(),
    r = await p.goto(s.url + "/nothing-here/");
  assert.equal(r.status(), 404);
  assert.match(await p.title(), /Page not found/);
  await p.click('.names a[href="/merge/"]');
  assert.match(await p.title(), /Merge PDF/);
  await p.close();
});

test("a download cut short says so instead of leaving dead buttons", async () => {
  const size = readFileSync(root + "index.html").length;
  /* cut inside the core: nothing can start */
  const s1 = await serve({ cutAt: 900_000 }),
    p = await b.newPage();
  await p.goto(s1.url);
  await p.waitForSelector("#boot.bad");
  assert.match(await p.locator("#boot").innerText(), /did not finish downloading/);
  assert.ok(await p.locator("#bootRetry").isVisible());
  await s1.close();
  /* cut after it: ordinary tools work, and one that needs a missing part explains */
  const s2 = await serve({ cutAt: Math.floor(size * 0.6) });
  await p.goto(s2.url);
  await ready(p);
  const a = await pdf("a.pdf", ["x"]);
  assert.equal((await run(p, "rotate", [a])).err, undefined);
  assert.match((await run(p, "pdf-to-pdfa", [a])).err, /did not finish downloading/);
  await (p.close(), s2.close());
});

test("a file dropped on the home page shows the tools that open it, and goes with you into one", async () => {
  const page = await open(b, s.url);
  const count = () => page.locator(".tcard").count();
  const all = await count();
  const two = Buffer.from((await pdf("two.pdf", ["first", "second"])).buffer);
  await page.setInputFiles("#homeFile", [{ name: "two.pdf", mimeType: "application/pdf", buffer: two }]);
  await page.waitForSelector("#leaf canvas");
  assert.match(await page.locator("#leafTag").innerText(), /two\.pdf[\s\S]*2 pages/);
  const some = await count();
  assert.ok(some > 20 && some < all, `${some} of ${all}`);
  assert.equal(await page.locator("#homeCount span").innerText(), `${some} tools can open two.pdf`);
  assert.equal(await page.locator('.tcard[href="#json"]').count(), 0);
  await page.click('.tcard[href="#rotate"]');
  await page.waitForSelector("#tvRun:not([disabled])");
  assert.match(await page.locator("#bench .frow").innerText(), /two\.pdf/);
  /* it is still there for the next tool, until it is taken off */
  await page.click("#allTools");
  await page.waitForSelector("#v-home.on #leaf canvas");
  await page.click("#leafClear");
  assert.equal(await count(), all);
  assert.equal(await page.evaluate(() => document.activeElement.id), "leafPick");
  await page.click('.tcard[href="#rotate"]');
  await page.waitForSelector("#tvPick");
  assert.equal(await page.locator("#bench .frow").count(), 0);
  assert.deepEqual(page.faults, []);
  await page.context().close();
});

test("several files, a damaged PDF and a file nothing opens each leave the right tools", async () => {
  const page = await open(b, s.url);
  const has = (id) => page.locator(`.tcard[href="#${id}"]`).count();
  const file = (name, buffer, mimeType = "application/pdf") => ({ name, mimeType, buffer });
  const one = Buffer.from((await pdf("a.pdf", ["1"])).buffer);
  await page.setInputFiles("#homeFile", [file("a.pdf", one), file("b.pdf", one)]);
  await page.waitForSelector("#leaf.many canvas");
  assert.deepEqual([await has("merge"), await has("edit")], [1, 0]);
  await page.setInputFiles("#homeFile", [file("bad.pdf", Buffer.from("%PDF-1.4\nnothing here"))]);
  await page.waitForFunction(() => /damaged/.test(document.getElementById("leafTag").textContent));
  assert.deepEqual([await has("repair"), await has("merge")], [1, 0]);
  await page.setInputFiles("#homeFile", [file("a.pdf", one)]);
  await page.fill("#search", "merge");
  assert.ok((await page.locator(".tcard").count()) >= 1);
  await page.click("#homeCount .btn");
  assert.equal(await page.locator("#leaf.has").count(), 0);
  assert.deepEqual(page.faults, []);
  await page.context().close();
});
