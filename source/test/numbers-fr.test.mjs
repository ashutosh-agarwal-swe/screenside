/* French numbers in words, traditional spelling, against forms checked by hand */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/textdev.js", import.meta.url), "utf8");
const words = new Function(src.slice(src.indexOf("const ONES_FR"), src.indexOf("const ROMAN = [")) + "return numberWordsFr;")();

test("numbers are written out as French spelling asks", () => {
  for (const [n, text] of Object.entries({
    0: "zéro",
    1: "un",
    16: "seize",
    17: "dix-sept",
    21: "vingt et un",
    22: "vingt-deux",
    31: "trente et un",
    70: "soixante-dix",
    71: "soixante et onze",
    72: "soixante-douze",
    77: "soixante-dix-sept",
    80: "quatre-vingts",
    81: "quatre-vingt-un",
    90: "quatre-vingt-dix",
    91: "quatre-vingt-onze",
    99: "quatre-vingt-dix-neuf",
    100: "cent",
    101: "cent un",
    180: "cent quatre-vingts",
    200: "deux cents",
    201: "deux cent un",
    300: "trois cents",
    999: "neuf cent quatre-vingt-dix-neuf",
    1000: "mille",
    1001: "mille un",
    2000: "deux mille",
    80000: "quatre-vingt mille",
    200000: "deux cent mille",
    1999: "mille neuf cent quatre-vingt-dix-neuf",
    1000000: "un million",
    2000001: "deux millions un",
    200000000: "deux cents millions",
    80000000: "quatre-vingts millions",
    1000000000: "un milliard",
    3000000000000: "trois billions",
    "-5": "moins cinq",
    "1 234,50": "mille deux cent trente-quatre virgule cinq zéro",
    "1,234,567": "un million deux cent trente-quatre mille cinq cent soixante-sept",
    3.14: "trois virgule un quatre",
  }))
    assert.equal(words(n), text, n);
  assert.throws(() => words("douze"), /not a number/);
});
