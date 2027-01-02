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
const locSet = new Set(locs);
const hrefsOf = (html) => new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]));
const toolSlugs = locs
  .filter((u) => !["", "about/", "privacy/", "terms/", "accessibility/"].includes(u.replace(/^https:\/\/screenside\.ca\/(fr\/)?/, "")))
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
  assert.ok(locSet.has("https://screenside.ca/"));
  assert.ok(locSet.has("https://screenside.ca/about/"));
  assert.equal(locSet.size, locs.length, "sitemap URLs must be unique");
  for (const p of ["privacy", "terms", "accessibility"]) assert.ok(locSet.has(`https://screenside.ca/${p}/`), p);
  const inFrench = toolSlugs.filter((x) => x.startsWith("fr/"));
  assert.ok(inFrench.length >= 110, "tools must not disappear");
  assert.equal(toolSlugs.length, inFrench.length * 2, "both languages list the same tools");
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
    const fr = slug.startsWith("fr/"),
      id = slug.replace("fr/", "");
    assert.ok(html.includes(`href="/${fr ? "fr/" : ""}#${id}"`), `missing link to #${id} on ${rel}`);
    assert.ok(html.includes(fr ? "Ouvrir l’outil" : "Open the tool"), `missing link text on ${rel}`);
    /* the same page in the other language */
    assert.ok(html.includes(`href="/${fr ? "" : "fr/"}${id}/" hreflang="${fr ? "en" : "fr"}-CA"`), `missing language link on ${rel}`);
    assert.ok(html.includes("connect-src 'none'"), `missing connect-src 'none' on ${rel}`);
    assert.ok(html.includes("script-src 'none'"), `missing script-src 'none' on ${rel}`);
    const hasStudent = hrefsOf(html).has("https://joinscreenside.com");
    assert.equal(hasStudent, STUDENT_EXPECTED.has(id), `For students link mismatch on ${rel}`);
  }
});

test("/about/ lists all three products with strict CSP", () => {
  const about = readRoot("about", "index.html");
  const hrefs = hrefsOf(about);
  assert.match(about, /<title>About Screenside \| Screenside<\/title>/);
  assert.ok(about.includes('<link rel="canonical" href="https://screenside.ca/about/">'));
  assert.ok(about.includes("Screenside tools"));
  assert.ok(about.includes("Screenside Campus"));
  assert.ok(hrefs.has("https://joinscreenside.com"));
  assert.ok(about.includes("Draftboard"));
  assert.ok(hrefs.has("https://draftboard.screenside.ca"));
  assert.ok(hrefs.has("https://github.com/ashutosh-agarwal-swe/draftboard"));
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
  /* the README sends people to GitHub issues, which are public, so a private way in must stay on these */
  for (const rel of [
    ["about", "index.html"],
    ["fr", "about", "index.html"],
    ["privacy", "index.html"],
    ["fr", "privacy", "index.html"],
    ["SECURITY.md"],
  ])
    assert.ok(readRoot(...rel).includes("founder@joinscreenside.com"), `no contact address in ${rel.join("/")}`);
  assert.ok(readRoot("about", "index.html").includes("Screenside Signals"));
  assert.ok(!readRoot("about", "index.html").includes("Ashutosh Agarwal"));
});

test("SHA256SUMS matches both editions of the site", () => {
  const sums = readRoot("SHA256SUMS").trim().split("\n");
  assert.deepEqual(
    sums.map((l) => l.split(/\s+/)[1]),
    ["index.html", "fr/index.html"],
  );
  for (const line of sums) {
    const [expected, file] = line.split(/\s+/);
    assert.equal(
      createHash("sha256")
        .update(readFileSync(join(root, file)))
        .digest("hex"),
      expected,
      file,
    );
  }
});
