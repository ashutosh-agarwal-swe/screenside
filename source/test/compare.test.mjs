/* node --test source/test  —  checks the sequence matcher behind Compare PDFs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/compare.js", import.meta.url), "utf8");
const pick = (re) => {
  const m = src.match(re);
  assert.ok(m, `not found in compare.js: ${re}`);
  return m[0];
};
const { seqMatch, anchoredMatch, diffWords } = new Function(
  ["seqMatch", "anchoredMatch", "diffWords"].map((n) => pick(new RegExp(`^function ${n}\\([\\s\\S]*?^\\}$`, "m"))).join("\n") +
    "\nreturn { seqMatch, anchoredMatch, diffWords };",
)();

let seed = 7;
const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const lcs = (a, b) => {
  let prev = new Int32Array(b.length + 1);
  for (const x of a) {
    const cur = new Int32Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) cur[j] = x === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[b.length];
};
const valid = (a, b, m) => m.every(([i, j], k) => a[i] === b[j] && (!k || (i > m[k - 1][0] && j > m[k - 1][1])));

test("seqMatch finds a longest common subsequence", () => {
  for (let t = 0; t < 5000; t++) {
    const K = 1 + rnd(5),
      a = Array.from({ length: rnd(30) }, () => rnd(K)),
      b = Array.from({ length: rnd(30) }, () => rnd(K)),
      m = seqMatch(a, b);
    assert.ok(valid(a, b, m), JSON.stringify({ a, b }));
    assert.equal(m.length, lcs(a, b), JSON.stringify({ a, b }));
  }
});

test("anchoredMatch returns increasing pairs of equal items", () => {
  for (let t = 0; t < 5000; t++) {
    const K = 1 + rnd(8),
      a = Array.from({ length: rnd(40) }, () => rnd(K)),
      b = Array.from({ length: rnd(40) }, () => rnd(K));
    assert.ok(valid(a, b, anchoredMatch(a, b)), JSON.stringify({ a, b }));
  }
});

test("two very different long files finish quickly", () => {
  const a = Array.from({ length: 100000 }, () => rnd(50000)),
    b = Array.from({ length: 100000 }, () => rnd(50000)),
    t = performance.now();
  assert.ok(valid(a, b, anchoredMatch(a, b)));
  assert.ok(performance.now() - t < 5000);
});

test("a repeated footer does not pair up the wrong text", () => {
  const W = (s, page) => s.split(" ").map((t) => ({ t, page }));
  const A = [...W("The quick brown fox jumps Footer", 0), ...W("Second page text Footer", 1)];
  const B = [...W("New cover Footer", 0), ...W("The quick red fox jumps Footer", 1), ...W("Second page text Footer", 2)];
  const h = diffWords(A, B).map((x) => [x.del.map((w) => w.t).join(" "), x.ins.map((w) => w.t).join(" ")]);
  assert.deepEqual(h, [
    ["", "New cover Footer"],
    ["brown", "red"],
  ]);
});
