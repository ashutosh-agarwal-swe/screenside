/* node --test source/test  —  checks the HWP 5 record reader behind HWP to PDF */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/hwp.js", import.meta.url), "utf8");
const { hwpRecords, hwpText, hwpParas, hwpBlocks } = new Function(src + "\nreturn { hwpRecords, hwpText, hwpParas, hwpBlocks };")();

const rec = (tag, lv, d) => {
  const big = d.length >= 0xfff,
    h = new Uint8Array(big ? 8 : 4),
    v = new DataView(h.buffer);
  v.setUint32(0, (tag | (lv << 10) | ((big ? 0xfff : d.length) << 20)) >>> 0, true);
  if (big) v.setUint32(4, d.length, true);
  return [...h, ...d];
};
const u16 = (s) => [...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]);
const ctrl = (code, id) => [code, 0, ...[...id].reverse().flatMap((c) => [c.charCodeAt(0), 0]), 0, 0, 0, 0, code, 0];
const para = (lv, text, brk = 0) => [...rec(0x42, lv, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, brk]), ...rec(0x43, lv + 1, text)];
const ctrlHeader = (lv, id) =>
  rec(
    0x47,
    lv,
    [...id].reverse().map((c) => c.charCodeAt(0)),
  );
const cell = (lv, col, row) => rec(0x48, lv, [0, 0, 0, 0, 0, 0, 0, 0, col, 0, row, 0, 1, 0, 1, 0, ...Array(18).fill(0)]);

test("hwpRecords reads short and extended record sizes", () => {
  const long = new Array(5000).fill(7),
    r = hwpRecords(new Uint8Array([...rec(0x42, 0, [1, 2]), ...rec(0x43, 1, long)]));
  assert.deepEqual(
    r.map((x) => [x.tag, x.lv, x.d.length]),
    [
      [0x42, 0, 2],
      [0x43, 1, 5000],
    ],
  );
});

test("hwpRecords stops at a truncated record", () => {
  const r = hwpRecords(new Uint8Array([...rec(0x42, 0, [1, 2, 3, 4]).slice(0, 6)]));
  assert.equal(r.length, 1);
  assert.equal(r[0].d.length, 2);
});

test("hwpText skips 8-unit controls and keeps tabs and line breaks", () => {
  const t = hwpText(
    new Uint8Array([...u16("가나"), ...ctrl(11, "tbl "), 9, 0, ...Array(14).fill(0), ...u16("다"), 10, 0, ...u16("라"), 13, 0]),
  );
  assert.equal(t.t, "가나\t다\n라");
  assert.deepEqual(t.pos, [0, 1, 10, 18, 19, 20]);
});

test("hwpParas reads paragraphs, page breaks and table cells", () => {
  const R = hwpRecords(
    new Uint8Array([
      ...para(0, u16("첫 문단")),
      ...para(0, [...ctrl(11, "tbl "), 13, 0]),
      ...ctrlHeader(1, "tbl "),
      ...cell(2, 0, 0),
      ...para(2, u16("가")),
      ...cell(2, 1, 0),
      ...para(2, u16("나")),
      ...cell(2, 0, 1),
      ...para(2, u16("다")),
      ...para(0, u16("다음 쪽"), 4),
    ]),
  );
  const out = [];
  hwpParas(R, 0, 0, out, []);
  assert.deepEqual(
    out.map((b) => b.type),
    ["p", "table", "break", "p"],
  );
  assert.equal(out[0].runs.map((r) => r.text).join(""), "첫 문단");
  assert.deepEqual(out[1].rows, [["가", "나"], ["다"]]);
  assert.equal(out[3].runs.map((r) => r.text).join(""), "다음 쪽");
});

test("hwpBlocks names old HWP 3 files and damaged files", async () => {
  await assert.rejects(hwpBlocks(new TextEncoder().encode("HWP Document File V3.00 \x1a\x01\x02\x03\x04\x05"), "a.hwp"), /old HWP 3 file/);
  await assert.rejects(hwpBlocks(new Uint8Array(600), "b.hwp"), /could not be opened/);
});

test("cfbStreams gives up quickly on a file whose sector lists repeat forever", () => {
  const { cfbStreams } = new Function(src + "\nreturn { cfbStreams };")();
  const u8 = new Uint8Array(2048),
    v = new DataView(u8.buffer);
  u8.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setUint32(0x44, 0, true);
  v.setUint32(0x48, 1e9, true); /* the extra FAT list points at itself, a billion times */
  const t = performance.now();
  assert.throws(() => cfbStreams(u8), /no root/);
  assert.ok(performance.now() - t < 1000);
});
