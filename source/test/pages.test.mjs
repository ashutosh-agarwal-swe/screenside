/* node --test source/test  —  checks for static tool pages, /about/, robots.txt, sitemap.xml, and the For students link */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readRoot = (...p) => readFileSync(join(root, ...p), "utf8");

const sitemap = readRoot("sitemap.xml");
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const toolSlugs = locs
  .filter((u) => !["", "about/", "privacy/", "terms/", "accessibility/"].includes(u.replace("https://screenside.ca/", "")))
  .map((u) => u.replace(/^https:\/\/screenside\.ca\/|\/$/g, ""));

const STUDENT_EXPECTED = new Set([
  "compress",
  "fit-size",
  "merge",
  "ocr",
  "to-pdf",
  "word-to-pdf",
  "excel-to-pdf",
  "ppt-to-pdf",
  "jpg-to-pdf",
  "converter",
]);

test("robots.txt and sitemap.xml list home, the four information pages and every tool", () => {
  const robots = readRoot("robots.txt");
  assert.match(robots, /^User-agent: \*/m);
  assert.match(robots, /^Sitemap: https:\/\/screenside\.ca\/sitemap\.xml$/m);
  assert.ok(locs.includes("https://screenside.ca/"));
  assert.ok(locs.includes("https://screenside.ca/about/"));
  assert.equal(new Set(locs).size, locs.length, "sitemap URLs must be unique");
  for (const p of ["privacy", "terms", "accessibility"]) assert.ok(locs.includes(`https://screenside.ca/${p}/`), p);
  assert.ok(toolSlugs.length >= 109, "tools must not disappear");
  assert.match(sitemap, /<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/);
});

test("every tool has a small static landing page with unique title, description, CSP and /#<id> link", () => {
  const titles = new Set();
  const descs = new Set();
  for (const slug of toolSlugs) {
    const rel = join(slug, "index.html");
    const abs = join(root, rel);
    assert.ok(existsSync(abs), `missing ${rel}`);
    assert.ok(statSync(abs).size < 16_000, `${rel} should stay tiny`);
    const html = readFileSync(abs, "utf8");
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const desc = html.match(/<meta name="description" content="([^"]+)">/)?.[1];
    assert.ok(title && !titles.has(title), `duplicate or missing title on ${rel}`);
    assert.ok(desc && !descs.has(desc), `duplicate or missing description on ${rel}`);
    titles.add(title);
    descs.add(desc);
    assert.ok(html.includes(`<link rel="canonical" href="https://screenside.ca/${slug}/">`), `missing canonical on ${rel}`);
    assert.ok(html.includes(`href="/#${slug}"`), `missing /#${slug} link on ${rel}`);
    assert.ok(html.includes("Open the tool"), `missing Open the tool CTA on ${rel}`);
    assert.ok(html.includes("connect-src 'none'"), `missing connect-src 'none' on ${rel}`);
    assert.ok(html.includes("script-src 'none'"), `missing script-src 'none' on ${rel}`);
    const hasStudent = html.includes("https://joinscreenside.com");
    assert.equal(hasStudent, STUDENT_EXPECTED.has(slug), `For students link mismatch on ${rel}`);
  }
});

test("/about/ lists all three products with strict CSP", () => {
  const about = readRoot("about", "index.html");
  assert.match(about, /<title>About Screenside \| Screenside<\/title>/);
  assert.ok(about.includes('<link rel="canonical" href="https://screenside.ca/about/">'));
  assert.ok(about.includes("Screenside tools"));
  assert.ok(about.includes("Screenside Campus"));
  assert.ok(about.includes("https://joinscreenside.com"));
  assert.ok(about.includes("Draftboard"));
  assert.ok(about.includes("https://draftboard.screenside.ca"));
  assert.ok(about.includes("https://github.com/ashutosh-agarwal-swe/draftboard"));
  assert.ok(!about.includes("Launching at draftboard.screenside.ca"));
  assert.ok(about.includes("connect-src 'none'"));
  assert.ok(about.includes("script-src 'none'"));
});

test("toolview.js STUDENT_TOOLS matches the expected student application tools", () => {
  const tv = readRoot("source", "src", "toolview.js");
  const m = tv.match(/const STUDENT_TOOLS = new Set\(\[([^\]]+)\]\)/);
  assert.ok(m, "STUDENT_TOOLS not found in toolview.js");
  const found = new Set([...m[1].matchAll(/"([a-z0-9-]+)"/g)].map((x) => x[1]));
  assert.deepEqual(found, STUDENT_EXPECTED);
});

test("indd-to-pdf landing page keeps its own preview note instead of inheriting TOPDF_NOTE", () => {
  const html = readRoot("indd-to-pdf", "index.html");
  assert.ok(html.includes("low resolution and no selectable text"));
  assert.ok(!html.includes("Rebuilds text, headings"));
});

test("public contact address uses owner domain with no university email", () => {
  for (const rel of [["source", "site.json"], ["README.md"], ["index.html"], ["about", "index.html"]]) {
    const text = readRoot(...rel);
    assert.ok(!text.includes("unb.ca"), `found university email in ${rel.join("/")}`);
  }
  assert.ok(readRoot("README.md").includes("founder@joinscreenside.com"));
  assert.ok(readRoot("about", "index.html").includes("Screenside Signals"));
  assert.ok(!readRoot("about", "index.html").includes("Ashutosh Agarwal"));
});

test("SHA256SUMS matches index.html", () => {
  const sums = readRoot("SHA256SUMS").trim();
  const [expected, file] = sums.split(/\s+/);
  assert.equal(file, "index.html");
  const actual = createHash("sha256")
    .update(readFileSync(join(root, "index.html")))
    .digest("hex");
  assert.equal(actual, expected);
});
