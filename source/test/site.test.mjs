/* node --test source/test/*.test.mjs  —  what search engines, browsers and visitors get from the built site */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(root + p, "utf8");
const home = read("index.html");
const inside = (d) => readdirSync(root + d).filter((x) => existsSync(`${root}${d}${x}/index.html`) && statSync(root + d + x).isDirectory());
const french = read("fr/index.html");
/* every small page of both languages; the two big ones are home and french */
const pages = [...inside("").filter((d) => d !== "fr"), ...inside("fr/").map((d) => "fr/" + d)];
const both = [
  ["home", home],
  ["fr", french],
];
const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const scriptsOf = (html) => {
  const lower = html.toLowerCase(),
    out = [];
  for (let i = 0; (i = lower.indexOf("<script", i)) !== -1;) {
    const gt = html.indexOf(">", i),
      end = lower.indexOf("</script", gt + 1),
      close = html.indexOf(">", end);
    if (gt === -1 || end === -1 || close === -1) break;
    out.push({ start: i, open: html.slice(i, gt + 1), body: html.slice(gt + 1, end), end: close + 1 });
    i = close + 1;
  }
  return out;
};

test("the home page can be read, and its tools started, within the 2 MB search engines fetch", () => {
  const frenchEnd = Buffer.byteLength(french.slice(0, french.indexOf("</script>", french.indexOf('<script type="module" async>'))));
  assert.ok(frenchEnd < 2_000_000, `the French app ends at ${frenchEnd} bytes`);
  assert.match(french.slice(0, 200_000), /<h1>Des outils PDF qui ne téléversent jamais vos fichiers<\/h1>/);
  const app = home.indexOf('<script type="module" async>');
  assert.ok(app > 0);
  const end = Buffer.byteLength(home.slice(0, home.indexOf("</script>", app)));
  assert.ok(end < 2_000_000, `the app ends at ${end} bytes`);
  const text = home.slice(0, 200_000);
  assert.match(text, /<h1>PDF tools that never upload your files<\/h1>/);
  for (const id of ["merge", "compress", "redact", "ocr", "qr-code", "json"])
    assert.ok(text.includes(`href="#${id}"`) && text.includes(`https://screenside.ca/${id}/`), id);
});

test("nothing on the home page is loaded from outside it", () => {
  for (const [, html] of both) {
    let shell = "",
      pos = 0;
    for (const s of scriptsOf(html)) {
      shell += html.slice(pos, s.start) + s.open;
      pos = s.end;
    }
    shell += html.slice(pos);
    assert.doesNotMatch(shell, /<(script|img|iframe|source|video|audio)[^>]*\ssrc=["'](?!data:|#)/);
    assert.doesNotMatch(shell, /<link(?![^>]*rel="(?:canonical|alternate)")[^>]*href="(?!data:)/);
  }
});

test("the security policy names exactly the two inline scripts and allows no connection", () => {
  for (const [, html] of both) {
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
    const inline = scriptsOf(html)
      .filter((s) => s.open === "<script>" || s.open === '<script type="module" async>')
      .map((s) => s.body);
    assert.equal(inline.length, 2);
    for (const s of inline) assert.ok(csp.includes(`'sha256-${createHash("sha256").update(s).digest("base64")}'`));
    assert.equal(csp.match(/'sha256-/g).length, 2);
    for (const d of ["default-src", "connect-src", "object-src", "frame-src", "form-action", "base-uri"])
      assert.ok(csp.includes(`${d} 'none'`), d);
    /* the typefaces are inside the page, so nothing may be fetched for them either */
    assert.match(csp, /; font-src data:;/);
    assert.doesNotMatch(csp, /'unsafe-eval'|script-src[^;]*'unsafe-inline'|https?:/);
  }
});

test("every page has a title, description, social image, language and icon, and valid structured data", () => {
  for (const [name, html] of [...both, ...pages.map((p) => [p, read(`${p}/index.html`)])]) {
    const fr = /^fr\b/.test(name),
      path = name === "home" ? "" : fr ? name.slice(2).replace(/^\//, "") : name,
      address = path && path + "/";
    assert.match(html, fr ? /<html lang="fr-CA">/ : /<html lang="en-CA">/, name);
    /* each page names itself and its twin in the other language */
    assert.ok(html.includes(`<link rel="canonical" href="https://screenside.ca/${fr ? "fr/" : ""}${address}">`), name);
    assert.ok(html.includes(`<link rel="alternate" hreflang="en-CA" href="https://screenside.ca/${address}">`), name);
    assert.ok(html.includes(`<link rel="alternate" hreflang="fr-CA" href="https://screenside.ca/fr/${address}">`), name);
    const title = html.match(/<title>([^<]+)<\/title>/)[1];
    assert.ok(title.length <= (fr ? 100 : 75), `${name}: title of ${title.length} characters`);
    assert.match(html, /<meta name="description" content="[^"]{40,}">/, name);
    assert.match(
      html,
      fr
        ? /property="og:image" content="https:\/\/screenside\.ca\/og-fr\.png"/
        : /property="og:image" content="https:\/\/screenside\.ca\/og\.png"/,
      name,
    );
    assert.match(html, /<link rel="icon"/, name);
    assert.equal((html.match(/<h1[ >]/g) || []).length, /^(home|fr)$/.test(name) ? 3 : 1, `${name}: h1`);
    const graph = ldOf(html).flatMap((x) => x["@graph"]);
    assert.ok(
      graph.some((x) => x["@type"] === "Organization"),
      name,
    );
    for (const x of graph) {
      assert.ok(x["@type"], name);
      if (x["@type"] === "WebApplication") assert.ok(x.name && x.url && x.applicationCategory && x.offers.price === "0", name);
      if (x["@type"] === "BreadcrumbList")
        x.itemListElement.forEach((i, k) => assert.ok(i.position === k + 1 && i.name && i.item.startsWith("https://"), name));
    }
  }
});

test("every internal link leads somewhere", () => {
  const ids = new Set([...home.matchAll(/class="tcard" href="#([\w-]+)"/g)].map((m) => m[1]));
  for (const p of [...pages.map((x) => `${x}/index.html`), "404.html", "index.html", "fr/index.html"]) {
    const big = { "index.html": home, "fr/index.html": french }[p],
      html = big ? big.slice(0, big.indexOf("<script>")) : read(p);
    for (const [, href] of html.matchAll(/(?:href|src)="((?:https:\/\/screenside\.ca)?\/[^"]*)"/g)) {
      const [path, hash] = href.replace("https://screenside.ca", "").split("#");
      assert.ok(existsSync(root + path.slice(1) + (path.endsWith("/") ? "index.html" : "")), `${p} links to ${href}`);
      if (hash && /^\/(fr\/)?$/.test(path)) assert.ok(ids.has(hash), `${p} opens a tool that does not exist: ${hash}`);
    }
  }
});

test("every page is linked from another page of the site, so none is an orphan", () => {
  const linked = new Set(
    ["home", "fr", ...pages].flatMap((p) =>
      [
        ...({ home, fr: french }[p]?.slice(0, 200_000) ?? read(`${p}/index.html`)).matchAll(
          /href="(?:https:\/\/screenside\.ca)?\/((?:fr\/)?[\w-]+)\/"/g,
        ),
      ]
        .map((m) => m[1])
        .filter((x) => x !== p),
    ),
  );
  for (const p of pages) assert.ok(linked.has(p), p);
});

test("the number of tools is the same everywhere it is quoted", () => {
  const n = [...home.matchAll(/class="tcard"/g)].length;
  for (const [f, re] of [
    ["README.md", /<!--count-->(\d+)<!--\/count-->/],
    ["about/index.html", /(\d+) free PDF/],
    ["404.html", /See all (\d+) tools/],
    ["llms.txt", /(\d+) free PDF/],
    ["merge/index.html", /All (\d+) tools/],
    ["fr/merge/index.html", /Les (\d+) outils/],
    ["fr/about/index.html", /(\d+) outils gratuits/],
  ])
    assert.equal(+read(f).match(re)[1], n, f);
});

test("security.txt has a contact and has not expired", () => {
  const s = read(".well-known/security.txt");
  assert.match(s, /^Contact: mailto:\S+@\S+$/m);
  const until = new Date(s.match(/^Expires: (\S+)$/m)[1]);
  assert.ok(until > new Date(), "security.txt has expired: set a new date in source/site.json and build again");
});

test("the privacy policy tells people what the law asks for, the same in both languages", () => {
  const [en, fr] = ["privacy/index.html", "fr/privacy/index.html"].map(read);
  for (const html of [en, fr]) {
    /* who answers, and every regulator that a visitor may turn to */
    assert.match(html, /mailto:founder@joinscreenside\.com/);
    for (const site of ["www.priv.gc.ca", "www.cai.gouv.qc.ca", "oipc.ab.ca", "www.oipc.bc.ca", "ico.org.uk"])
      assert.ok(html.includes(`href="https://${site}/`), site);
  }
  for (const words of [
    /person in charge/,
    /within 30 days/,
    /outside Canada/,
    /24 months/,
    /withdraw your consent/,
    /legitimate interest/,
    /Complaints/,
  ])
    assert.match(en, words);
  for (const words of [
    /personne responsable/,
    /dans les 30 jours/,
    /du Canada, y compris/,
    /24 mois/,
    /retirer votre consentement/,
    /intérêt légitime/,
    /Plaintes/,
  ])
    assert.match(fr, words);
  const shape = (html) => [...html.matchAll(/<(h2|p|li)[ >]/g)].map((m) => m[1]).join();
  assert.equal(shape(fr), shape(en), "a paragraph or point is missing in one language");
});

test("nothing claims a certificate or a compliance that nobody has audited", () => {
  for (const p of ["README.md", "SECURITY.md", "llms.txt", ...pages.map((x) => `${x}/index.html`)])
    assert.doesNotMatch(read(p), /\b(SOC ?2|ISO.?(IEC )?27001|(GDPR|PIPEDA|RGPD|LPRPDE)[- ](compliant|certified|conforme))/i, p);
});

test("no page makes the absolute claims that testing showed to be untrue", () => {
  for (const [name, html] of [
    ["home", home.slice(0, 200_000)],
    ["fr", french.slice(0, 200_000)],
    ["README", read("README.md")],
    ...pages.map((p) => [p, read(`${p}/index.html`)]),
  ])
    assert.doesNotMatch(
      html,
      /cannot leave this device|could not send a file anywhere|refuses every network request|100% (secure|private)|fully compliant|100\s?% (sécuri|privé|confidentiel)|entièrement conforme/i,
      name,
    );
});

test("no credential is committed", () => {
  const walk = (d) =>
    readdirSync(root + d, { withFileTypes: true }).flatMap((e) =>
      /^(\.git|node_modules|vendor|licenses)$/.test(e.name) ? [] : e.isDirectory() ? walk(`${d}${e.name}/`) : [`${d}${e.name}`],
    );
  const bad =
    /AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{50}|sk_live_\w{10}|sk-(ant|proj)-[\w-]{20}|-----BEGIN [A-Z ]*PRIVATE KEY|xox[baprs]-[\w-]{10}/;
  for (const f of walk(""))
    if (!/^(fr\/)?index\.html$/.test(f) && !/\.(png|ico|pdf)$/.test(f) && f !== "source/test/site.test.mjs")
      assert.doesNotMatch(read(f), bad, f);
});
