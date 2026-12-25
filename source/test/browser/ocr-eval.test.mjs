/* An eval, not a unit test: text recognition is a model, so what counts is how much it gets right. The bar is set a little below what it scored when this was written (100%, 85% and 100%). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { launch, serve, open, run } from "./helper.mjs";

let b, s, page;
before(async () => (([b, s] = [await launch(), await serve()]), (page = await open(b, s.url))));
after(async () => (await b?.close(), await s?.close()));

const EN = [
  "The quarterly report shows that revenue rose by 12.5% to $4,380,000,",
  "while operating costs fell for the third year in a row. The board",
  "approved a dividend of 0.85 per share, payable on 14 March 2026.",
  "Questions should be sent to the office before Friday at 17:30.",
];
const FR = [
  "Le conseil a approuvé le procès-verbal de la réunion précédente.",
  "Les élèves reçoivent leurs résultats à la fin du mois de février,",
  "où qu'ils se trouvent. Le coût total s'élève à 1 250 dollars.",
];
const CASES = {
  "clean English": [EN, "eng", {}, 0.97],
  "small, tilted, grey and noisy": [EN, "eng", { size: 26, tilt: 0.6, ink: "#555", bg: "#e8e4da", noise: 6000 }, 0.8],
  "French with accents": [FR, "fra", {}, 0.95],
};
/* the share of the expected words found in order, by longest common subsequence */
function score(want, got) {
  const w = want.join(" ").split(/\s+/),
    g = got.split(/\s+/);
  let prev = new Array(g.length + 1).fill(0);
  for (const x of w) prev = g.reduce((cur, y, j) => (cur.push(x === y ? prev[j] + 1 : Math.max(prev[j + 1], cur[j])), cur), [0]);
  return prev[g.length] / w.length;
}
for (const [name, [lines, lang, look, bar]] of Object.entries(CASES))
  test(`${name}: at least ${bar * 100}% of words`, { timeout: 240000 }, async (t) => {
    const png = await page.evaluate(
      ({ lines, look: { size = 38, tilt = 0, ink = "#111", bg = "#fff", noise = 0 } }) => {
        const cv = document.createElement("canvas");
        [cv.width, cv.height] = [1700, 700];
        const c = cv.getContext("2d");
        c.fillStyle = bg;
        c.fillRect(0, 0, 1700, 700);
        c.fillStyle = ink;
        c.font = `${size}px Georgia, "Liberation Serif", "DejaVu Serif", serif`;
        c.rotate((tilt * Math.PI) / 180);
        lines.forEach((l, i) => c.fillText(l, 90, 140 + i * size * 2));
        let seed = 5;
        const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
        for (let i = 0; i < noise; i++) {
          c.fillStyle = `rgba(0,0,0,${rnd(30) / 100})`;
          c.fillRect(rnd(1700), rnd(700), 2, 2);
        }
        return cv.toDataURL("image/png").split(",")[1];
      },
      { lines, look },
    );
    const r = await run(page, "ocr", [{ name: "scan.png", buffer: Buffer.from(png, "base64") }], { lang }, { timeout: 200000 });
    assert.equal(r.err, undefined, r.err);
    const text = Buffer.from(r.files.find((f) => f.name.endsWith(".txt")).data).toString(),
      got = score(lines, text);
    t.diagnostic(`${name}: ${(got * 100).toFixed(1)}% of words`);
    assert.ok(got >= bar, `${(got * 100).toFixed(1)}% of words\n${text}`);
  });
