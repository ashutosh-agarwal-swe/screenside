/* The same page on the sizes and kinds of device people use. These are emulated: size, pixel density, touch and browser name, not the hardware. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { devices, engine, launch, serve, open, goTool, run, pdf, PL } from "./helper.mjs";

let b, s;
before(async () => ([b, s] = [await launch(), await serve()]));
after(async () => (await b?.close(), await s?.close()));
const LIST = ["iPhone SE", "iPhone 15 Pro", "Pixel 7", "Galaxy S9+", "iPad Mini", "iPad Pro 11 landscape", "Desktop Chrome"];
const setups = [
  ...LIST.map((n) => [n, devices[n]]),
  ["320 pixels wide (400% zoom)", { viewport: { width: 320, height: 640 } }],
  ["wide screen", { viewport: { width: 2560, height: 1300 } }],
];
/* The controls are as wide as the device's fonts make them, so try every awkward width with wider ones too */
test("no toolbar button is covered, whatever the width of the window and the fonts", async () => {
  const page = await open(b, s.url);
  await goTool(page, "edit");
  await page.setInputFiles("#toolFile", [
    { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from((await pdf("a", ["1"])).buffer) },
  ]);
  await page.waitForSelector(".pg");
  for (const extra of [0, 40, 120])
    for (const width of [900, 1240, 1241, 1280, 1366, 1440]) {
      await page.setViewportSize({ width, height: 720 });
      const covered = await page.evaluate((extra) => {
        for (const e of document.querySelectorAll("#edBar select")) e.style.paddingRight = extra + "px";
        return [...document.querySelectorAll("#edBar button, #edBar select")]
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return r.width && !e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          })
          .map((e) => e.getAttribute("aria-label") || e.title || e.textContent);
      }, extra);
      assert.deepEqual(covered, [], `${width} pixels, controls ${extra} wider`);
    }
  await page.context().close();
});
for (const [name, d] of setups)
  test(name, async () => {
    const { defaultBrowserType, isMobile, ...ctx } = d;
    const page = await open(b, s.url, { context: { ...ctx, ...(engine === "firefox" ? {} : { isMobile }) } });
    const fits = async (where) => {
      const over = await page.evaluate(() => {
        const w = document.documentElement.clientWidth,
          on = document.querySelector(".view.on .scroll") || document.querySelector(".view.on") || document.documentElement;
        const wide = [...document.querySelectorAll("header, main, .view.on, .home > *, .bench > *, footer")]
          .filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > w + 1)
          .map((e) => e.className || e.tagName);
        return { page: document.documentElement.scrollWidth - w, view: on.scrollWidth - on.clientWidth, wide };
      });
      assert.deepEqual(over, { page: 0, view: 0, wide: [] }, `${where} runs off the side`);
    };
    await fits("home");
    for (const id of ["merge", "header-footer", "json", "password", "hash"]) (await goTool(page, id), await fits(id));
    const r = await run(page, "merge", [
      await pdf("a rather long file name that has to be cut short somewhere, final version (3).pdf", ["1"]),
      await pdf("b.pdf", ["2"]),
    ]);
    assert.equal((await PL.PDFDocument.load(r.files[0].data)).getPageCount(), 2);
    await fits("merge result");
    await goTool(page, "organize");
    await page.waitForSelector(".card img[src]");
    /* every button of the two toolbars must be on screen and not under another one */
    const hidden = (bar) =>
      page.evaluate(
        (bar) =>
          [...document.querySelectorAll(`${bar} button, ${bar} select`)]
            .filter(
              (e) =>
                e.getClientRects().length &&
                ((r) => !e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))(e.getBoundingClientRect()),
            )
            .map((e) => e.getAttribute("aria-label") || e.textContent),
        bar,
      );
    assert.deepEqual(await hidden(".bar"), [], "organizer buttons out of reach");
    await goTool(page, "edit");
    await page.setInputFiles("#toolFile", [
      { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from((await pdf("a", ["1"])).buffer) },
    ]);
    await page.waitForSelector(".pg");
    assert.deepEqual(await hidden(".ed-bar"), [], "editor buttons out of reach");
    for (const p of ["merge/", "privacy/", "404.html"]) (await page.goto(`${s.url}/${p}`), await fits(p));
    assert.deepEqual(page.faults, []);
    await page.context().close();
  });
