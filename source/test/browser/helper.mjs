/* A small web server for the built site, a browser, and a way to run a tool as a visitor would. */
import http from "node:http";
import zlib from "node:zlib";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

/* PLAYWRIGHT_FROM lets a machine that already has Playwright use it instead of installing it here */
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const playwright = require("playwright");
export const { devices } = playwright;
export const root = fileURLToPath(new URL("../../../", import.meta.url));
export const engine = process.env.BROWSER || "chromium";
export const launch = (opts) => playwright[engine].launch(opts);
export const optional = (name) => {
  try {
    return require(name);
  } catch {
    return null;
  }
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
const packed = {};
/* answers like GitHub Pages: compressed, 404.html for what does not exist */
export async function serve({ cutAt } = {}) {
  const server = http.createServer((q, r) => {
    let p = join(root, decodeURIComponent(new URL(q.url, "http://x").pathname));
    if (existsSync(p) && statSync(p).isDirectory()) p = join(p, "index.html");
    const found = p.startsWith(root) && existsSync(p);
    if (!found) p = join(root, "404.html");
    let body = readFileSync(p);
    if (/^(fr\/)?index\.html$/.test(p.slice(root.length))) {
      if (cutAt) body = zlib.gzipSync(body.subarray(0, cutAt), { level: 1 });
      else body = packed[p] ||= zlib.gzipSync(body, { level: 6 });
      r.setHeader("content-encoding", "gzip");
    }
    r.writeHead(found ? 200 : 404, { "content-type": TYPES[extname(p)] || "application/octet-stream", "content-length": body.length });
    r.end(body);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((ok) => (server.close(ok), server.closeAllConnections())),
  };
}
/* a page that is ready to use, with every fault it reports collected in page.faults */
export async function open(browser, url, { hash = "", context = {}, at = "/" } = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, ...context });
  const page = await ctx.newPage();
  page.faults = [];
  page.on("pageerror", (e) => page.faults.push(e.message));
  await page.goto(url + at + (hash && "#" + hash));
  await ready(page);
  return page;
}
export const ready = (page) => page.waitForFunction(() => window.ScreensideEarly?.ready === true, null, { timeout: 60000 });
/* Safari's engine ignores changes of address that come too fast for a person to have made them, so try again after a pause */
export async function goHash(page, id) {
  for (let i = 0; i < 20; i++) {
    if (await page.evaluate((h) => ((location.hash = h), location.hash === "#" + h), id)) return;
    await page.waitForTimeout(1000);
  }
  throw new Error(`the browser would not change the address to #${id}`);
}
export async function goTool(page, id) {
  await goHash(page, "home");
  await page.waitForSelector("#v-home.on").catch((e) => {
    throw new Error(`before ${id}: ${e.message}`);
  });
  await goHash(page, id);
  await page.waitForSelector("#v-home:not(.on)", { state: "attached" });
}
const asUpload = (f) =>
  typeof f === "string"
    ? f
    : {
        mimeType:
          { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", txt: "text/plain" }[f.name.split(".").pop()] ||
          "application/octet-stream",
        ...f,
        buffer: Buffer.from(f.buffer),
      };
export async function addFiles(page, files) {
  await page.evaluate(() => {
    const i = document.getElementById("toolFile");
    i.value = "";
    i.multiple = true;
  });
  await page.setInputFiles("#toolFile", files.map(asUpload));
  await page.waitForFunction(
    () => document.querySelector("#bench .frow") && !document.querySelector("#bench .status")?.textContent.match(/Reading|Lecture/),
  );
}
/* runs a tool and returns { note, err, files: [{ name, data }] } */
export async function run(page, id, files, opts = {}, { timeout = 90000 } = {}) {
  await goTool(page, id);
  await addFiles(page, files);
  for (const [k, v] of Object.entries(opts)) {
    const el = page.locator("#o-" + k),
      type = await el.evaluate((e) => e.type);
    if (type === "fieldset") await el.locator(`input[value=${JSON.stringify(String(v))}]`).check();
    else if (type.startsWith("select")) await el.selectOption(String(v));
    else if (type === "checkbox") await el.setChecked(v);
    else await el.fill(String(v));
  }
  if (await page.locator("#tvRun").isDisabled()) return { err: await page.locator("#bench").innerText(), files: [] };
  await page.click("#tvRun");
  await page.waitForFunction(() => document.querySelector(".tvres") || document.querySelector("#bench .runrow .status.err"), null, {
    timeout,
  });
  if (!(await page.locator(".tvres").count())) return { err: await page.locator("#bench .runrow .status.err").textContent(), files: [] };
  const out = [],
    buttons = page.locator(".tvres .frow .btn.primary");
  for (let i = 0; i < (await buttons.count()); i++) {
    const [d] = await Promise.all([page.waitForEvent("download"), buttons.nth(i).click()]);
    out.push({ name: d.suggestedFilename(), data: new Uint8Array(readFileSync(await d.path())) });
  }
  return { note: await page.locator(".tvres .ok").textContent(), files: out };
}
/* how a picture, or page n of a PDF, looks: a grid of colours, read by the browser rather than by the code under test */
export async function look(page, png, cols = 8, rows = 8) {
  return await page.evaluate(
    async ([b64, cols, rows]) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))])),
        cv = document.createElement("canvas");
      cv.width = bmp.width;
      cv.height = bmp.height;
      const c = cv.getContext("2d");
      c.drawImage(bmp, 0, 0);
      const name = (x, y) => {
        const [r, g, b] = c.getImageData(Math.floor(((x + 0.5) * cv.width) / cols), Math.floor(((y + 0.5) * cv.height) / rows), 1, 1).data;
        return r > 200 && g > 200 && b > 200
          ? "."
          : r > 150 && g < 100 && b < 100
            ? "R"
            : b > 150 && r < 100 && g < 100
              ? "B"
              : g > 100 && r < 100 && b < 100
                ? "G"
                : r < 60 && g < 60 && b < 60
                  ? "K"
                  : "?";
      };
      return {
        w: cv.width,
        h: cv.height,
        rows: Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => name(x, y)).join("")),
      };
    },
    [Buffer.from(png).toString("base64"), cols, rows],
  );
}

/* pdf-lib, from the bundled copy, to make test files and to read results */
export const PL = {};
new Function("exports", "module", readFileSync(join(root, "source/vendor/pdf-lib.min.js"), "utf8"))(PL, { exports: PL });
export const N = PL.PDFName.of;
export async function makePdf(texts, { size = [400, 500], fs = 18 } = {}) {
  const d = await PL.PDFDocument.create();
  for (const t of texts) {
    const p = d.addPage(size);
    [].concat(t).forEach((s, i) => s && p.drawText(s, { x: 40, y: size[1] - 60 - i * fs * 1.6, size: fs }));
  }
  return d;
}
export const pdf = async (name, texts, o) => ({ name, buffer: await (await makePdf(texts, o)).save() });
