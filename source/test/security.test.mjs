/* node --test source/test  —  regression tests for security, memory, and edge-case hardening */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../src/" + p, import.meta.url), "utf8");
const fnSrc = (src, name) => {
  const i = src.indexOf("function " + name + "(");
  let d = 0,
    j = src.indexOf("{", i);
  for (; j < src.length; j++) {
    if (src[j] === "{") d++;
    else if (src[j] === "}" && --d === 0) break;
  }
  return src.slice(i, j + 1);
};

test("kindOf rejects SVG files even with image/svg+xml MIME type", () => {
  const core = read("core.js");
  const kindOf = new Function(`
    const extOf = n => (n.match(/\\.([^.]+)$/)?.[1] || "").toLowerCase();
    const IMG_EXT = /^(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|psd)$/;
    ${fnSrc(core, "kindOf")}
    return kindOf;
  `)();
  assert.equal(kindOf({ name: "pic.svg", type: "image/svg+xml" }), "svg");
  assert.equal(kindOf({ name: "renamed.bin", type: "image/svg+xml" }), "svg");
  assert.equal(kindOf({ name: "photo.png", type: "image/png" }), "image");
});

test("parseRanges caps excessively repeated page ranges", () => {
  const parseRanges = new Function(`${fnSrc(read("core.js"), "parseRanges")}; return parseRanges;`)();
  const huge = Array(300).fill("1-10").join(",");
  assert.throws(() => parseRanges(huge, 10), /Too many pages requested/);
});

test("checkPwLength rejects NUL bytes", () => {
  const cryptoSrc = read("crypto.js");
  const checkPwLength = new Function(`
    const PW_MAX_BYTES = 127;
    const pwBytes = pw => new TextEncoder().encode(String(pw).normalize("NFKC")).length;
    ${fnSrc(cryptoSrc, "checkPwLength")}
    return checkPwLength;
  `)();
  assert.throws(() => checkPwLength("abc\0def"), /NUL character/);
  assert.doesNotThrow(() => checkPwLength("valid-password-123"));
});

test("toYaml and toXml stop on deeply nested objects instead of overflowing the stack", () => {
  const tdSrc = read("textdev.js");
  const { toYaml, toXml } = new Function(`
    class RawNum { constructor(s) { this.s = s; } }
    const yamlStr = s => JSON.stringify(s);
    const xmlEsc = s => String(s);
    const xmlName = k => String(k);
    const size = (v) => (Array.isArray(v) ? v.length : v instanceof Map ? v.size : 0);
    ${fnSrc(tdSrc, "toYaml")}
    ${fnSrc(tdSrc, "toXml")}
    return { toYaml, toXml };
  `)();
  /* objects are read as Maps, which keep the order of keys such as "10" */
  let deep = new Map([["v", 1]]);
  for (let i = 0; i < 140; i++) deep = new Map([["a", deep]]);
  assert.throws(() => toYaml(deep), /nested too deeply/);
  assert.throws(() => toXml(deep, "root"), /nested too deeply/);
});
