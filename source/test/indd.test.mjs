/* node --test source/test/*.mjs  —  checks how InDesign to PDF finds the XMP packets in an .indd file */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/indd.js", import.meta.url), "utf8");
const { xmpPackets, inddToPdf } = new Function(src + "\nreturn { xmpPackets, inddToPdf };")();
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const pkt = (body) => `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>${body}<?xpacket end="r"?>`;

test("xmpPackets finds each packet", () => {
  const s = "junk" + pkt("<a/>") + "\0\0" + pkt("<b/>") + "tail",
    u8 = bytes(s);
  const got = xmpPackets(u8).map(([a, b]) => s.slice(a, b));
  assert.deepEqual(got, [pkt("<a/>").replace(/<\?xpacket end.*$/, ""), pkt("<b/>").replace(/<\?xpacket end.*$/, "")]);
});

test("xmpPackets skips a copy cut short instead of swallowing the next packet", () => {
  const s = pkt("<a/>").slice(0, 60) + "\0".repeat(40) + pkt("<good/>"),
    u8 = bytes(s);
  const got = xmpPackets(u8).map(([a, b]) => s.slice(a, b));
  assert.equal(got.length, 1);
  assert.match(got[0], /<good\/>$/);
});

test("xmpPackets ignores a packet with no end", () => {
  assert.deepEqual(xmpPackets(bytes("x" + pkt("<a/>").slice(0, 58))), []);
});

test("inddToPdf rejects files that are not InDesign documents", async () => {
  await assert.rejects(inddToPdf(bytes("version https://git-lfs.github.com/spec/v1"), "a.indd"), /a\.indd is not an InDesign document/);
  await assert.rejects(inddToPdf(new Uint8Array(4), "b.indd"), /not an InDesign document/);
});
