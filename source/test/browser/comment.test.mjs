/* node --test source/test/browser/*.test.mjs  —  Comment on PDF: comments made here are real PDF comments, and those already in a file can be read, answered and removed */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serve, launch, open, goTool, makePdf, run, PL, N } from "./helper.mjs";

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
const start = async (p, bytes, name = "a.pdf") => {
  await goTool(p, "comment");
  await p.setInputFiles("#toolFile", { name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });
  await p.waitForSelector("#edNotes:not([hidden]) h2");
  await p.waitForFunction(() => document.querySelector(".pg canvas")?.width > 300 || document.querySelector(".pg canvas")?.height > 200);
};
const finish = async (p) => {
  await p.click("#edFinish");
  await p.waitForSelector(".tvres");
  const [d] = await Promise.all([p.waitForEvent("download"), p.click(".tvres .fileacts .btn.primary")]);
  return new Uint8Array(readFileSync(await d.path()));
};
/* a point of the first page, in points from its top left, as a place on the screen */
const at = async (p, x, y) => {
  const [b, w] = await Promise.all([p.locator(".pg").first().boundingBox(), p.locator(".pg svg.ov").first().getAttribute("viewBox")]),
    k = b.width / +w.split(" ")[2];
  return [b.x + x * k, b.y + y * k];
};
const drag = async (p, a, b) => {
  await p.mouse.move(...(await at(p, ...a)));
  await p.mouse.down();
  await p.mouse.move(...(await at(p, ...b)), { steps: 4 });
  await p.mouse.up();
};
const tool = (p, label) => p.click(`#edBar [aria-label="${label}"]`);
const say = (d, k) => d.lookup(N(k))?.decodeText?.();
const nums = (d, k) =>
  d
    .lookup(N(k))
    .asArray()
    .map((n) => n.asNumber());
const comments = async (bytes) => {
  const doc = await PL.PDFDocument.load(bytes);
  return doc.getPages().flatMap((p, i) =>
    (p.node.Annots()?.asArray() ?? []).map((r) => {
      const d = doc.context.lookup(r);
      return { d, ref: r, page: i, kind: d.lookup(N("Subtype")).decodeText(), text: say(d, "Contents"), by: say(d, "T") };
    }),
  );
};
/* a file as another program leaves it: a comment with its pop-up window, an answer, and a "completed" mark */
const reviewed = async () => {
  const doc = await makePdf([["Terms", "Payment is due in thirty days."]]),
    ctx = doc.context,
    p = doc.getPage(0),
    S = (s) => PL.PDFHexString.fromText(s),
    base = { Type: "Annot", Subtype: "Text", Rect: [300, 400, 320, 420], P: p.ref, M: PL.PDFString.of("D:20260301100000Z") };
  const pop = ctx.nextRef(),
    first = ctx.register(ctx.obj({ ...base, Contents: S("Too long, says accounting"), T: S("Blaise"), Popup: pop }));
  ctx.assign(pop, ctx.obj({ Type: "Annot", Subtype: "Popup", Rect: [330, 300, 430, 400], Parent: first }));
  const answer = ctx.register(ctx.obj({ ...base, Contents: S("Sixty is usual"), T: S("Marie"), IRT: first, F: 30 })),
    state = ctx.register(
      ctx.obj({ ...base, Contents: S("Completed set by Marie"), IRT: answer, StateModel: S("Review"), State: S("Completed") }),
    ),
    other = ctx.register(ctx.obj({ ...base, Rect: [100, 100, 120, 120], Contents: S("Fine by me"), T: S("Marie") }));
  p.node.set(N("Annots"), ctx.obj([first, pop, answer, state, other]));
  return doc.save();
};

test("a comment on a spot and one on words are saved as real PDF comments, in any alphabet, with a name", async () => {
  await start(page, await (await makePdf([["Lease", "The tenant pays rent monthly."]], { size: [612, 792] })).save());
  await page.fill("#cmName", "Ada Lovelace");
  await page.mouse.click(...(await at(page, 300, 250)));
  await page.keyboard.type("Très bien, 한국어, ≥ 2");
  await tool(page, "Highlight words and comment");
  await drag(page, [80, 84], [165, 86]);
  await page.waitForFunction(() => document.querySelector(".cm-said"));
  assert.equal(await page.locator(".cm-said").innerText(), "tenant pays", "whole words are taken");
  await page.keyboard.type("Which day?");
  const got = await comments(await finish(page));
  assert.deepEqual(
    got.map((c) => [c.kind, c.text, c.by]),
    [
      ["Text", "Très bien, 한국어, ≥ 2", "Ada Lovelace"],
      ["Highlight", "Which day?", "Ada Lovelace"],
    ],
  );
  const [x0, y0, x1, y1] = nums(got[0].d, "Rect");
  assert.ok(Math.abs(x0 - 295) < 2 && Math.abs(792 - y1 - 232) < 2 && x1 - x0 === 20 && y1 - y0 === 20, [x0, y0, x1, y1].join());
  const q = nums(got[1].d, "QuadPoints");
  assert.ok(q[0] < q[2] && q[4] < q[6] && q[1] > q[5] && q[1] === q[3] && q[5] === q[7], "corners in the order Acrobat reads: " + q);
  for (const c of got) assert.ok(c.d.lookup(N("AP")).lookup(N("N")), "it is drawn the same everywhere");
});
test("on a page stored on its side the comment lands where it was put, the right way up", async () => {
  const doc = await makePdf([["Sideways"]], { size: [400, 600] });
  doc.getPage(0).setRotation(PL.degrees(90));
  await start(page, await doc.save());
  await page.mouse.click(...(await at(page, 105, 58)));
  await page.keyboard.type("here");
  const [c] = await comments(await finish(page));
  /* seen turned a quarter to the right, 100 across and 40 down is x 40 and y 100 of the page itself */
  assert.deepEqual(
    nums(c.d, "Rect").map((n) => Math.round(n / 4) * 4),
    [40, 100, 60, 120],
  );
  assert.deepEqual(nums(c.d.lookup(N("AP")).lookup(N("N")).dict, "Matrix"), [0, 1, -1, 0, 0, 0]);
});
test("comments already in a file are listed with their answers, and program marks are left out", async () => {
  await start(page, await reviewed());
  assert.equal(await page.locator(".cm").count(), 2);
  const text = await page.locator("#edNotes").innerText();
  for (const s of ["Blaise", "Too long, says accounting", "Marie", "Sixty is usual", "Fine by me"]) assert.match(text, new RegExp(s));
  assert.doesNotMatch(text, /Completed set/);
  assert.equal(await page.locator(".cm textarea").count(), 0, "what others wrote cannot be reworded");
});
test("an answer is tied to the comment it answers", async () => {
  await start(page, await reviewed());
  await page.fill("#cmName", "Ada");
  /* pressed as a person does it: a tenth of a second between down and up, straight from the name box */
  await page.locator(".cm", { hasText: "Too long" }).getByRole("button", { name: "Answer" }).click({ delay: 120 });
  await page.keyboard.type("Agreed, sixty.");
  const got = await comments(await finish(page)),
    mine = got.find((c) => c.text === "Agreed, sixty."),
    asked = got.find((c) => c.text === "Too long, says accounting");
  assert.equal(got.length, 6);
  assert.equal(mine.d.get(N("IRT")), asked.ref);
  assert.equal(mine.by, "Ada");
});
test("a name typed late appears on the comments made before it, and only on those", async () => {
  await start(page, await reviewed());
  await page.fill("#cmName", "");
  await page.locator(".cm", { hasText: "Fine by me" }).getByRole("button", { name: "Answer" }).click({ delay: 120 });
  await page.keyboard.type("Good");
  assert.deepEqual(await page.locator(".cm-head .mine").allInnerTexts(), ["You"]);
  await page.fill("#cmName", "Grace");
  assert.deepEqual(await page.locator(".cm-head .mine").allInnerTexts(), ["Grace"]);
  assert.match(await page.locator("#edNotes").innerText(), /Blaise[\s\S]*Marie/);
  assert.equal((await comments(await finish(page))).find((c) => c.text === "Good").by, "Grace");
});
test("a deleted comment leaves the file with its answers and pop-up, words included; Keep it changes that", async () => {
  await start(page, await reviewed());
  const first = page.locator(".cm", { hasText: "Too long" });
  await first.getByRole("button", { name: "Delete" }).last().click();
  assert.match(await first.innerText(), /Leaves the file when you save/);
  await first.getByRole("button", { name: "Keep it" }).click();
  assert.doesNotMatch(await first.innerText(), /Leaves the file/);
  await first.getByRole("button", { name: "Delete" }).last().click();
  const bytes = await finish(page);
  assert.deepEqual(
    (await comments(bytes)).map((c) => c.text),
    ["Fine by me"],
  );
  const doc = await PL.PDFDocument.load(bytes),
    left = doc.context
      .enumerateIndirectObjects()
      .map(([, o]) => (o instanceof PL.PDFDict ? say(o, "Contents") : ""))
      .filter(Boolean);
  assert.deepEqual(left, ["Fine by me"], "nothing of it stays behind in the file");
});
test("an empty comment is not saved, Undo takes steps back, and a mistake can be deleted", async () => {
  await start(page, await (await makePdf([["One"]])).save());
  await page.mouse.click(...(await at(page, 200, 200)));
  await page.click("#edFinish");
  await page.waitForSelector(".toast");
  assert.match(await page.locator(".toast").last().innerText(), /no words yet/);
  assert.ok(await page.evaluate(() => document.activeElement.matches(".cm textarea")), "the keyboard goes to the box to fill in");
  await page.keyboard.type("words");
  await tool(page, "Undo");
  assert.equal(await page.locator(".cm textarea").inputValue(), "");
  await tool(page, "Undo");
  assert.equal(await page.locator(".cm").count(), 0);
});
test("it all works from the keyboard", async () => {
  await start(page, await (await makePdf([["One"], ["Two"]])).save());
  await page.locator(".pg").nth(1).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.type("from the keyboard");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.i), "1", "Escape goes back to the page");
  await page.keyboard.press("Space");
  assert.match(await page.locator("#edTip").innerText(), /from the keyboard/);
  const [c] = await comments(await finish(page));
  assert.deepEqual([c.page, c.text], [1, "from the keyboard"]);
});
test("on a scan, which has no words, the highlighter keeps the box that was drawn", async () => {
  await start(page, await (await makePdf([[""]])).save());
  await tool(page, "Highlight words and comment");
  await drag(page, [100, 100], [200, 130]);
  await page.waitForSelector(".cm textarea");
  const [c] = await comments(await finish(page));
  assert.deepEqual(
    nums(c.d, "Rect").map((n) => Math.round(n / 5) * 5),
    [100, 370, 200, 400],
  );
});
test("on a phone a tap leaves a comment and a swipe only scrolls", async () => {
  const phone = await open(browser, site.url, { context: { viewport: { width: 390, height: 844 }, hasTouch: true } });
  await start(phone, await (await makePdf([["One"], ["Two"], ["Three"]])).save());
  await phone.evaluate(() => {
    const svg = document.querySelector(".pg svg.ov"),
      go = (type, y) =>
        svg.dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 5, clientX: 150, clientY: y }),
        );
    go("pointerdown", 300);
    go("pointermove", 250);
    go("pointercancel", 250);
  });
  assert.equal(await phone.locator(".cm").count(), 0);
  await phone.touchscreen.tap(150, 250);
  await phone.waitForSelector(".cm textarea");
  assert.equal(await phone.locator(".cm").count(), 1);
  await phone.context().close();
});
test("other tools keep the comments, and Sanitize takes them out", async () => {
  const file = { name: "r.pdf", buffer: await reviewed() };
  const merged = await run(page, "merge", [file, { name: "b.pdf", buffer: await (await makePdf([["b"]])).save() }]);
  assert.ok((await comments(merged.files[0].data)).some((c) => c.text === "Sixty is usual"));
  assert.equal((await comments((await run(page, "sanitize", [file])).files[0].data)).length, 0);
  assert.deepEqual(page.faults, []);
});
