/* What a computer can check about accessibility, plus the keyboard paths through the harder tools. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launch, serve, open, goTool, addFiles, optional, pdf, PL, run } from "./helper.mjs";
import { readFileSync } from "node:fs";

let b, s;
const axe = optional("axe-core");
before(async () => ([b, s] = [await launch(), await serve()]));
after(async () => (await b?.close(), await s?.close()));

/* .pn, the page number, is left out: it is drawn above the white page it belongs to */
/* our own checks, so there is something to run without axe-core: names, ids, levels, and contrast of every piece of text */
const audit = (page) =>
  page.evaluate(() => {
    const bad = [],
      shown = (e) => e.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false && e.getClientRects().length > 0;
    const say = (why, e) => bad.push(`${why}: ${e.outerHTML.replace(/\s+/g, " ").slice(0, 110)}`);
    const ids = new Map();
    for (const e of document.querySelectorAll("[id]")) (ids.has(e.id) ? say("id used twice", e) : 0, ids.set(e.id, e));
    for (const e of document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea")) {
      if (!shown(e) || e.closest("[aria-hidden=true]") || e.getAttribute("aria-hidden") === "true") continue;
      const label =
        e.getAttribute("aria-label") ||
        (e.getAttribute("aria-labelledby") && document.getElementById(e.getAttribute("aria-labelledby"))?.textContent) ||
        [...(e.labels || [])].map((l) => l.textContent).join("") ||
        (/^(A|BUTTON)$/.test(e.tagName) ? e.textContent || e.title : "");
      if (!label.trim()) say("no name", e);
      const r = e.getBoundingClientRect();
      if (e.tagName === "BUTTON" && (r.width < 24 || r.height < 24) && !e.classList.contains("linkbtn"))
        say(`small target ${Math.round(r.width)}x${Math.round(r.height)}`, e);
    }
    for (const e of document.querySelectorAll("img")) if (!e.hasAttribute("alt")) say("no alt", e);
    let last = 0;
    for (const e of document.querySelectorAll("h1, h2, h3, h4"))
      if (shown(e)) (+e.tagName[1] > last + 1 && last ? say("heading level skipped", e) : 0, (last = +e.tagName[1]));
    const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgba = (c) => (
      cv.clearRect(0, 0, 1, 1),
      (cv.fillStyle = c),
      cv.fillRect(0, 0, 1, 1),
      [...cv.getImageData(0, 0, 1, 1).data].map((v, i) => (i === 3 ? v / 255 : v))
    );
    const over = (f, g) => [0, 1, 2].map((i) => f[i] * f[3] + g[i] * (1 - f[3])).concat(1);
    const lum = (c) =>
      c
        .slice(0, 3)
        .map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
        .reduce((t, x, i) => t + x * [0.2126, 0.7152, 0.0722][i], 0);
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT),
      done = new Set();
    for (let n; (n = walk.nextNode());) {
      const e = n.parentElement;
      if (!n.nodeValue.trim() || done.has(e) || !shown(e) || e.closest("script, style, noscript, .sr, :disabled, [inert], .pg svg, .pn"))
        continue;
      done.add(e);
      const st = getComputedStyle(e),
        chain = [];
      let img = false;
      for (let p = e; p; p = p.parentElement) {
        const c = getComputedStyle(p);
        if (c.backgroundImage !== "none") img = true;
        chain.push(rgba(c.backgroundColor));
      }
      if (img) continue;
      const bg = chain.reverse().reduce((g, f) => over(f, g), [255, 255, 255, 1]),
        fg = over(rgba(st.color), bg),
        [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p),
        ratio = (x + 0.05) / (y + 0.05),
        px = parseFloat(st.fontSize),
        large = px >= 24 || (px >= 18.66 && +st.fontWeight >= 700);
      if (ratio < (large ? 3 : 4.5)) say(`contrast ${ratio.toFixed(2)}`, e);
    }
    return [...new Set(bad)];
  });
async function check(page, where) {
  assert.deepEqual(await audit(page), [], where);
  if (!axe) return;
  const r = await page.evaluate(`${axe.source}; axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })`);
  assert.deepEqual(
    r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .slice(0, 3)
          .map((n) => n.target)
          .join(" ; ")}`,
    ),
    [],
    where,
  );
}

for (const colorScheme of ["light", "dark"])
  test(`names, headings, targets and contrast, ${colorScheme}`, { timeout: 180000 }, async () => {
    const page = await open(b, s.url, { context: { colorScheme } });
    await check(page, "home");
    for (const id of ["merge", "split", "compress", "protect", "json", "color", "qr-code", "convert-image"])
      (await goTool(page, id), await check(page, id));
    await run(page, "merge", [await pdf("a.pdf", ["1"]), await pdf("b.pdf", ["2"])]);
    await check(page, "merge result");
    await run(page, "inspect", [await pdf("a.pdf", ["1"])]);
    await check(page, "inspect result");
    await goTool(page, "organize");
    await page.waitForSelector(".card img[src]");
    await check(page, "organize");
    await goTool(page, "edit");
    await page.setInputFiles("#toolFile", [
      { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from((await pdf("a", ["1"])).buffer) },
    ]);
    await page.waitForSelector(".pg");
    await check(page, "edit");
    for (const p of ["about/", "privacy/", "terms/", "accessibility/", "merge/", "404.html"])
      (await page.goto(`${s.url}/${p}`), await check(page, p));
    await page.context().close();
  });

test("dialogs hold the focus, close with Escape and give the focus back", async () => {
  const page = await open(b, s.url);
  await page.focus("#openReport");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#reportVeil.open");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    assert.ok(
      await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest("#reportVeil")),
      `after ${i + 1} tabs`,
    );
  }
  assert.match(await page.inputValue("#rpText"), /Screenside problem report[\s\S]*Browser:/);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#reportVeil.open").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), "openReport");
  /* the Back button, or a link, must not leave a dialog lying over the next screen */
  await page.keyboard.press("Enter");
  await page.waitForSelector("#reportVeil.open");
  await goTool(page, "json");
  assert.equal(await page.locator(".veil.open").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "H1");
  await page.context().close();
});

test("a PDF can be marked up and saved with the keyboard alone", async () => {
  const page = await open(b, s.url, { hash: "edit" });
  await page.setInputFiles("#toolFile", [
    { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from((await pdf("a", ["Base"])).buffer) },
  ]);
  await page.waitForSelector(".pg");
  await page.focus('#edBar [aria-label="Rectangle"]');
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Rectangle", "the focus stays on the tool");
  await page.focus(".pg");
  await page.keyboard.press("Enter");
  const x = () => page.evaluate(() => +document.querySelector("#edPages g rect:nth-child(2)").getAttribute("x"));
  const x0 = await x();
  await page.keyboard.press("Shift+ArrowRight");
  assert.equal(Math.round((await x()) - x0), 20);
  assert.match(await page.textContent("#edTip"), /Rectangle selected/);
  await page.focus('#edBar [aria-label="Add text"]');
  await page.keyboard.press("Enter");
  await page.focus(".pg");
  await page.keyboard.press("Enter");
  await page.waitForSelector("textarea.te");
  await page.keyboard.type("Typed by keyboard");
  await page.keyboard.press("Escape");
  await page.focus("#edFinish");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".tvres");
  const [d] = await Promise.all([page.waitForEvent("download"), page.click(".tvres .frow .btn.primary")]);
  const t = await run(page, "pdf-to-text", [{ name: "o.pdf", buffer: readFileSync(await d.path()) }]);
  assert.match(Buffer.from(t.files[0].data).toString(), /Typed by keyboard/);
  await page.context().close();
});

test("pages can be moved and deleted from the keyboard, and the focus stays on a page", async () => {
  const page = await open(b, s.url, { hash: "organize" });
  await page.waitForSelector(".card img[src]");
  const order = () => page.evaluate(() => [...document.querySelectorAll(".card .src")].map((x) => x.title.match(/p(\d)/)[1]).join(""));
  await page.locator(".card").nth(2).focus();
  await page.keyboard.press("Alt+ArrowRight");
  assert.equal(await order(), "124356");
  await page.keyboard.press("Delete");
  assert.equal(await order(), "12456");
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("card")));
  await page.keyboard.press("Control+z");
  assert.equal(await order(), "124356");
  await page.context().close();
});

test("the skip link works and results are announced", async () => {
  const page = await open(b, s.url, { hash: "rotate" });
  await page.focus("#skip");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "main");
  assert.ok(await page.locator("#v-tool.on").count(), "skipping must not leave the tool");
  await addFiles(page, [await pdf("a.pdf", ["1"])]);
  await page.click("#tvRun");
  await page.waitForFunction(() => /Finished\. Rotated 1 page/.test(document.getElementById("live").textContent));
  await page.context().close();
});
