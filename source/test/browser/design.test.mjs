/* node --test source/test/browser/*.test.mjs  —  how the pages help someone along: search, choices, file pictures, paste, progress, results, contents */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { serve, launch, open, goTool, goHash, addFiles, pdf } from "./helper.mjs";

let site, browser, page;
before(async () => {
  site = await serve();
  browser = await launch();
  page = await open(browser, site.url);
});
after(async () => {
  await browser?.close();
  await site?.close();
});
const home = async (ask = "") => {
  await goHash(page, "home");
  await page.fill("#search", ask);
};
const names = () => page.locator("#homeBody .tcard b").allTextContents();
/* puts a file on the clipboard and presses paste, as copying a file or taking a screenshot does */
const paste = (target, name, type, bytes) =>
  page.evaluate(
    ([sel, name, type, bytes]) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], name, { type }));
      /* the clipboard is put on the event by hand, since not every browser takes one through ClipboardEvent's constructor */
      const e = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: data });
      document.querySelector(sel).dispatchEvent(e);
      return e.defaultPrevented;
    },
    [target, name, type, [...bytes]],
  );

test("search puts the best match first, marks it, and Enter opens it", async () => {
  await home("compress");
  assert.equal((await names())[0], "Compress PDF");
  assert.equal(await page.locator(".tcard.first mark").first().innerText(), "Compress");
  await page.press("#search", "Enter");
  await page.waitForFunction(() => document.getElementById("toolTitle")?.textContent === "Compress PDF");
});
test("the arrow keys walk from the search box through the results and back", async () => {
  await home("rotate");
  await page.focus("#search");
  await page.keyboard.press("ArrowDown");
  const first = await page.evaluate(() => document.activeElement.className);
  assert.match(first, /tcard first/);
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("#homeBody .tcard")].indexOf(document.activeElement)), 1);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.evaluate(() => document.activeElement.id), "search");
});
test("a mistyped search offers what was probably meant, and nonsense offers nothing", async () => {
  await home("comprss pdf");
  assert.match(await page.locator("#homeBody .none").innerText(), /Did you mean/);
  assert.equal((await names())[0], "Compress PDF");
  await home("watermrak");
  assert.ok((await names()).some((n) => /Watermark/.test(n)));
  await home("xqzvw");
  assert.equal((await names()).length, 0);
  assert.match(await page.locator("#homeBody .none").innerText(), /shorter word/);
});
test("on a phone the results come straight under the search box", async () => {
  const phone = await open(browser, site.url, { context: { viewport: { width: 390, height: 844 } } });
  await phone.fill("#search", "merge");
  const box = await phone.locator("#search").boundingBox(),
    hit = await phone.locator(".tcard.first").boundingBox();
  assert.ok(hit.y - (box.y + box.height) < 140, `the first result is ${Math.round(hit.y - box.y - box.height)} px below the box`);
  await phone.context().close();
});
test("a file pasted on the first screen lands on the sheet; pasted in a tool, in its list; in a text box, nowhere", async () => {
  await home();
  const a = await pdf("copied.pdf", ["one", "two"]);
  assert.ok(await paste("body", "copied.pdf", "application/pdf", a.buffer));
  await page.waitForSelector("#leaf.has canvas");
  assert.match(await page.locator("#leafTag").innerText(), /copied\.pdf/);
  await page.click("#leafClear");
  await goTool(page, "compress");
  assert.ok(await paste("body", "copied.pdf", "application/pdf", a.buffer));
  await page.waitForSelector("#bench .files .frow");
  await goTool(page, "json");
  assert.equal(await paste("#u-in", "copied.pdf", "application/pdf", a.buffer), false);
  assert.equal(await page.locator("#bench .files").count(), 0);
});
test("each file shows its first page, and the picture survives a change of order", async () => {
  await goTool(page, "merge");
  await addFiles(page, [await pdf("tall.pdf", ["a"], { size: [300, 600] }), await pdf("wide.pdf", ["b"], { size: [600, 300] })]);
  await page.waitForFunction(() => document.querySelectorAll("#bench .files canvas").length === 2);
  const shapes = () =>
    page.evaluate(() => [...document.querySelectorAll("#bench .files canvas")].map((c) => (c.width > c.height ? "wide" : "tall")).join());
  assert.equal(await shapes(), "tall,wide");
  await page.click("#f-dn-0");
  await page.waitForFunction(() => document.querySelectorAll("#bench .files canvas").length === 2);
  assert.equal(await shapes(), "wide,tall");
});
test("a few choices are laid out, work from the keyboard, and take the old result away", async () => {
  await goTool(page, "compress");
  await addFiles(page, [await pdf("a.pdf", ["one"])]);
  assert.equal(await page.locator("#o-level input[type=radio]").count(), 3);
  await page.click("#tvRun");
  await page.waitForSelector(".tvres");
  await page.focus("#o-level input:checked");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator("#o-level input:checked").inputValue(), "strong");
  assert.equal(await page.evaluate(() => document.activeElement.value), "strong", "the keyboard stays on the choice just made");
  assert.equal(await page.locator(".tvres").count(), 0);
});
test("the result comes into view with Download first, and goes on to another tool in one press", async () => {
  await goTool(page, "merge");
  await addFiles(page, [await pdf("a.pdf", ["one"]), await pdf("b.pdf", ["two"])]);
  await page.click("#tvRun");
  await page.waitForSelector(".tvres canvas");
  assert.match(await page.locator(".tvres button").first().innerText(), /Download/);
  const r = await page.locator(".tvres .btn.primary").boundingBox(),
    { height } = page.viewportSize();
  assert.ok(r.y > 0 && r.y + r.height <= height, "Download is on the screen");
  await page.locator(".tvres .nextin button", { hasText: "Compress PDF" }).click();
  await page.waitForFunction(() => document.getElementById("toolTitle")?.textContent === "Compress PDF");
  await page.waitForSelector("#bench .files .frow");
  assert.match(await page.locator("#bench .files .nm").innerText(), /merged\.pdf/);
});
test("a similar tool takes the files along", async () => {
  await goTool(page, "delete-pages");
  await addFiles(page, [await pdf("letter.pdf", ["one", "two"])]);
  await page.locator(".more a", { hasText: "Rotate PDF" }).click();
  await page.waitForFunction(() => document.getElementById("toolTitle")?.textContent === "Rotate PDF");
  await page.waitForSelector("#bench .files .frow");
  assert.equal(await page.locator("#bench .files .nm").innerText(), "letter.pdf");
});
test("the bar follows the count in the message", async () => {
  await goTool(page, "pdf-to-jpg");
  await addFiles(page, [await pdf("long.pdf", Array(30).fill("page"))]);
  await page.evaluate(() => {
    window.seen = [];
    new MutationObserver(() => {
      const m = document.querySelector(".meter.counts");
      if (m) window.seen.push(+m.style.getPropertyValue("--part"));
    }).observe(document.getElementById("bench"), { subtree: true, childList: true, attributes: true });
  });
  await page.click("#tvRun");
  await page.waitForSelector(".tvres", { timeout: 60000 });
  const seen = await page.evaluate(() => window.seen);
  assert.ok(seen.length > 3 && seen.at(-1) > seen[0] && seen.every((n) => n > 0 && n <= 1), JSON.stringify(seen));
  assert.equal(await page.locator(".meter").count(), 0, "the bar goes when the work is done");
});
test("dropping more files on a list says where they will go", async () => {
  await goTool(page, "merge");
  await addFiles(page, [await pdf("a.pdf", ["one"])]);
  const shade = () => page.locator("#bench .files").evaluate((e) => getComputedStyle(e).boxShadow),
    before = await shade();
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["x"], "x.pdf"));
    document.body.dispatchEvent(new DragEvent("dragenter", { dataTransfer, bubbles: true, cancelable: true }));
  });
  assert.notEqual(await shade(), before);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["x"], "x.pdf"));
    document.body.dispatchEvent(new DragEvent("dragleave", { dataTransfer, bubbles: true, cancelable: true }));
  });
  assert.equal(await shade(), before);
});
test("the long pages list their parts, and every entry leads to its heading", async () => {
  for (const path of ["/privacy/", "/fr/privacy/"]) {
    const doc = await browser.newPage();
    await doc.goto(site.url + path);
    const bad = await doc.evaluate(() =>
      [...document.querySelectorAll(".toc a")]
        .filter((a) => document.querySelector(a.hash)?.textContent !== a.textContent)
        .map((a) => a.hash),
    );
    assert.deepEqual(bad, []);
    assert.ok((await doc.locator("nav.toc a").count()) >= 6);
    await doc.close();
  }
});
