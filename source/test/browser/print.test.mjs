/* node --test source/test/browser/*.test.mjs  —  printing from the reader and the comment tool, with the comments or without them */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { serve, launch, open, goTool, makePdf, PL } from "./helper.mjs";

let site, browser, page;
before(async () => {
  site = await serve();
  browser = await launch();
  page = await open(browser, site.url);
  /* no print window in a test: count the calls, then look at the sheets */
  await page.evaluate(() => {
    window.prints = 0;
    window.print = () => window.prints++;
  });
});
after(async () => {
  await browser?.close();
  await site?.close();
});
const start = async (tool, doc) => {
  await goTool(page, tool);
  await page.setInputFiles("#toolFile", { name: "lease.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) });
  await page.waitForSelector("#v-editor.on .pg canvas");
  await page.waitForFunction(() => document.querySelector(".pg canvas").height > 200);
};
const press = () => page.locator("#edBar .btn", { hasText: "Print" }).click();
const printed = async (act) => {
  const n = await page.evaluate(() => window.prints);
  await act();
  await page.waitForFunction((n) => window.prints > n, n);
  return page.locator("#paper img").count();
};
/* how many dots of a sheet are close to a colour */
const dots = (sheet, [r, g, b], area = [0, 0, 1, 1]) =>
  page.evaluate(
    ([sheet, r, g, b, area]) => {
      const img = document.querySelectorAll("#paper img")[sheet],
        c = document.createElement("canvas"),
        x = c.getContext("2d");
      [c.width, c.height] = [img.naturalWidth, img.naturalHeight];
      x.drawImage(img, 0, 0);
      const d = x.getImageData(area[0] * c.width, area[1] * c.height, area[2] * c.width, area[3] * c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) < 24) n++;
      return n;
    },
    [sheet, r, g, b, area],
  );
const NAVY = [15, 27, 69],
  YELLOW = [255, 214, 64],
  BLACK = [0, 0, 0],
  INK = [17, 17, 17],
  WHITE = [255, 255, 255];
const S = (s) => PL.PDFHexString.fromText(s);
const annot = (doc, p, o) => {
  const ref = doc.context.register(doc.context.obj({ Type: "Annot", ...o }));
  doc.getPage(p).node.addAnnot(ref);
  return ref;
};
/* two pages, a filled form field, and a yellow highlight with a comment and an answer from someone else */
const commented = async () => {
  const doc = await makePdf([["Terms"], ["Signatures"]], { size: [612, 792] }),
    field = doc.getForm().createTextField("who");
  field.setText("Ada Lovelace");
  field.addToPage(doc.getPage(0), { x: 60, y: 200, width: 300, height: 40, borderWidth: 0 });
  const look = doc.context.register(
      doc.context.stream("1 .84 .25 rg 300 500 100 30 re f", { Type: "XObject", Subtype: "Form", BBox: [300, 500, 400, 530] }),
    ),
    first = annot(doc, 0, {
      Subtype: "Highlight",
      Rect: [300, 500, 400, 530],
      QuadPoints: [300, 530, 400, 530, 300, 500, 400, 500],
      C: [1, 0.84, 0.25],
      Contents: S("Too long"),
      T: S("Blaise"),
      AP: { N: look },
    });
  annot(doc, 0, { Subtype: "Text", Rect: [300, 500, 320, 520], Contents: S("동의합니다"), T: S("Marie"), IRT: first, F: 30 });
  return doc;
};

test("with the comments: numbers on the pages, marks printed though the file does not ask for it, and the words on a sheet at the end", async () => {
  await start("comment", await commented());
  await press();
  assert.equal(await page.locator("#prNotes").isChecked(), true);
  assert.match(await page.locator("#prSay").innerText(), /number on its page/);
  assert.equal(await printed(() => page.click("#prGo")), 3);
  assert.ok((await dots(0, YELLOW)) > 1000, "the highlight is there");
  assert.ok((await dots(0, NAVY)) > 200, "and its number");
  assert.equal(await dots(1, NAVY), 0);
  assert.ok((await dots(2, INK)) > 500, "the last sheet has the words");
  assert.ok((await dots(0, WHITE)) > 3e6, "white paper is white, so the printer leaves it alone");
});
test("without the comments: only the pages, clean, with form answers kept and nothing removed from the file", async () => {
  await start("comment", await commented());
  await press();
  await page.uncheck("#prNotes");
  assert.match(await page.locator("#prSay").innerText(), /Nothing is deleted/);
  assert.equal(await printed(() => page.click("#prGo")), 2);
  assert.equal(await dots(0, YELLOW), 0);
  assert.equal(await dots(0, NAVY), 0);
  assert.ok((await dots(0, BLACK, [0.08, 0.68, 0.55, 0.08])) > 300, "the answer in the form still prints");
  assert.match(await page.locator("#edNotes").innerText(), /Too long[\s\S]*동의합니다/);
  /* the choice is kept for the next print, and can be turned back */
  await press();
  assert.equal(await page.locator("#prNotes").isChecked(), false);
  await page.check("#prNotes");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#printVeil.open").count(), 0);
});
test("on paper each sheet is one page of the right size, and nothing of the site prints", async (t) => {
  if (browser.browserType().name() !== "chromium") return t.skip("only Chromium can print to a file here");
  await start("comment", await commented());
  await printed(async () => {
    await press();
    await page.check("#prNotes");
    await page.click("#prGo");
  });
  const doc = await PL.PDFDocument.load(await page.pdf({ preferCSSPageSize: true }));
  assert.equal(doc.getPageCount(), 3);
  for (const p of doc.getPages())
    assert.deepEqual(
      [p.getWidth(), p.getHeight()].map((n) => Math.round(n)),
      [612, 792],
    );
});
test("the sheets are thrown away at the next key or click, and the page gets its title back", async () => {
  await start("reader", await makePdf([["One"]]));
  await printed(press);
  assert.equal(await page.title(), "lease");
  assert.equal(await page.locator("#paper img").count(), 1);
  await page.keyboard.press("Shift");
  assert.equal(await page.locator("#paper img").count(), 0);
  assert.match(await page.title(), /Screenside/);
});
test("a comment not saved yet prints, an empty one does not", async () => {
  await start("comment", await makePdf([["One"]]));
  const box = await page.locator(".pg").first().boundingBox();
  await page.mouse.click(box.x + 200, box.y + 200);
  await page.waitForSelector(".cm textarea");
  assert.equal(
    await printed(async () => {
      await press();
      await page.click("#prGo");
    }),
    1,
  );
  assert.equal(await dots(0, NAVY), 0);
  await page.locator(".cm textarea").fill("Now with words");
  assert.equal(
    await printed(async () => {
      await press();
      await page.click("#prGo");
    }),
    2,
  );
  assert.ok((await dots(0, NAVY)) > 200);
});
test("the reader prints too, many comments run on to more sheets, and a page lying the other way is turned to fill its sheet", async () => {
  const doc = await makePdf([["One"], ["Two"]], { size: [612, 792] });
  doc.getPage(1).setSize(792, 612);
  for (let i = 0; i < 40; i++)
    annot(doc, i % 2, {
      Subtype: "Text",
      Rect: [100, 100 + i * 10, 120, 120 + i * 10],
      Contents: S(`Remark ${i} ` + "word ".repeat(40)),
      T: S("Ada"),
    });
  await start("reader", doc);
  const n = await printed(async () => {
    await page.keyboard.press("Control+p");
    await page.click("#prGo");
  });
  assert.ok(n >= 5, `${n} sheets`);
  const shapes = await page.evaluate(() => [...document.querySelectorAll("#paper img")].map((i) => i.naturalWidth < i.naturalHeight));
  assert.ok(shapes.every(Boolean), "every sheet stands upright");
});
test("a file without comments goes straight to the printer; text boxes are named when they would be left out", async () => {
  await start("reader", await makePdf([["One"], ["Two"]]));
  assert.equal(await printed(press), 2);
  const doc = await makePdf([["Form"]]);
  annot(doc, 0, { Subtype: "FreeText", Rect: [50, 50, 200, 80], Contents: S("typed answer"), DA: PL.PDFString.of("/Helv 12 Tf 0 g") });
  await start("reader", doc);
  await press();
  await page.uncheck("#prNotes");
  assert.match(await page.locator("#prSay").innerText(), /Text boxes and stamps/);
  await page.click("#prCancel");
  assert.deepEqual(page.faults, []);
});
test("Cancel stops the work", async () => {
  await start("reader", await makePdf(Array(40).fill(["page"])));
  const n = await page.evaluate(() => window.prints);
  await press();
  await page.waitForFunction(() => /\d+ of 40/.test(document.getElementById("prNote").textContent));
  await page.click("#prCancel");
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.prints), n);
  assert.equal(await page.locator("#paper img").count(), 0);
});
