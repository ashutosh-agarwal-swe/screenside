/* Budgets. A change that makes the page slower to start fails here instead of being noticed by a visitor on a phone. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { devices, engine, launch, serve, makePdf, open, run } from "./helper.mjs";

let b, s;
before(async () => ([b, s] = [await launch(), await serve()]));
after(async () => (await b?.close(), await s?.close()));

test(
  "on slow 4G the tool list shows within 2 seconds and a tool can be used within 10",
  { skip: engine !== "chromium" && "only Chromium can slow a connection" },
  async (t) => {
    const ctx = await b.newContext(devices["Pixel 7"]),
      page = await ctx.newPage(),
      cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 200_000,
      uploadThroughput: 200_000,
    });
    const t0 = Date.now();
    page.goto(s.url + "/#merge", { waitUntil: "commit" }).catch(() => {});
    await page.waitForSelector("#boot.big, .tcard", { timeout: 60000 });
    const seen = Date.now() - t0;
    assert.match(await page.locator("#bootMsg").textContent(), /Opening Merge PDF|Getting the tools ready/);
    await page.waitForSelector("#v-tool.on #tvPick", { timeout: 60000 });
    const used = Date.now() - t0;
    t.diagnostic(`something to read after ${seen} ms, tool usable after ${used} ms`);
    assert.ok(seen < 2000, `${seen} ms`);
    assert.ok(used < 10000, `${used} ms`);
    await ctx.close();
  },
);

test("a 300-page file is merged and split in reasonable time", async (t) => {
  const page = await open(b, s.url),
    buffer = await (await makePdf(Array.from({ length: 300 }, (_, i) => `Page ${i + 1}`))).save(),
    f = { name: "big.pdf", buffer };
  for (const [id, files, opts, max] of [
    ["merge", [f, { ...f, name: "c.pdf" }], {}, 20000],
    ["extract-pages", [f], { pages: "1-150" }, 15000],
    ["compress", [f], {}, 15000],
  ]) {
    const t0 = Date.now(),
      r = await run(page, id, files, opts);
    t.diagnostic(`${id}: ${Date.now() - t0} ms`);
    assert.equal(r.err, undefined, id);
    assert.ok(Date.now() - t0 < max, `${id} took ${Date.now() - t0} ms`);
  }
  await page.context().close();
});
