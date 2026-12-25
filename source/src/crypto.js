/* ---------- PDF password protection: standard security handler, V5 / R6, AES-256 ---------- */
const catBytes = (...a) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of a) {
    o.set(x, p);
    p += x.length;
  }
  return o;
};
const hexOf = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const pdfSha = async (alg, d) => new Uint8Array(await crypto.subtle.digest(alg, d));
const aesCbcEnc = async (key, iv, data, pad) => {
  const ck = await crypto.subtle.importKey("raw", key.slice(), "AES-CBC", false, ["encrypt"]),
    ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, ck, data));
  return pad ? ct : ct.slice(0, data.length);
};
/* AES-CBC without padding: one extra block that decrypts to full padding lets WebCrypto do the work */
const aesCbcRaw = async (key, iv, ct) => {
  if (!ct.length) return new Uint8Array(0);
  const extra = await aesCbcEnc(key, ct.slice(-16), new Uint8Array(16).fill(16), false);
  const ck = await crypto.subtle.importKey("raw", key.slice(), "AES-CBC", false, ["decrypt"]);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv: iv.slice() }, ck, catBytes(ct, extra)));
};
/* ISO 32000-2, algorithm 2.B: the hardened password hash */
async function pdfPwHash(pw, salt, u = new Uint8Array(0)) {
  let k = await pdfSha("SHA-256", catBytes(pw, salt, u));
  for (let i = 0; ;) {
    const block = catBytes(pw, k, u),
      k1 = new Uint8Array(block.length * 64);
    for (let j = 0; j < 64; j++) k1.set(block, j * block.length);
    const e = await aesCbcEnc(k.subarray(0, 16), k.subarray(16, 32), k1, false);
    let m = 0;
    for (let j = 0; j < 16; j++) m += e[j];
    k = await pdfSha(["SHA-256", "SHA-384", "SHA-512"][m % 3], e);
    i++;
    if (i >= 64 && e[e.length - 1] <= i - 32) break;
  }
  return k.slice(0, 32);
}
/* AES-256 PDF passwords are cut to their first 127 bytes after normalizing; a longer one is refused rather than cut without telling */
const PW_MAX_BYTES = 127;
const pwBytes = (pw) => new TextEncoder().encode(String(pw).normalize("NFKC")).length;
function checkPwLength(pw, what = "The password") {
  if (String(pw).includes("\0")) throw new Error(`${what} cannot contain a NUL character.`);
  const n = pwBytes(pw);
  if (n > PW_MAX_BYTES)
    throw new Error(
      `${what} is ${n} bytes long, but a PDF password can be at most ${PW_MAX_BYTES} bytes (about 127 plain letters, fewer with accents or other scripts). Choose a shorter one.`,
    );
}
const PW_HINT = "Up to 127 bytes: about 127 plain letters, fewer with accents or other scripts.";
async function encryptPdf(bytes, userPw, ownerPw = userPw, P = -4) {
  checkPwLength(userPw);
  checkPwLength(ownerPw);
  const te = new TextEncoder(),
    pwb = (p) => te.encode(p.normalize("NFKC")).slice(0, 127),
    rnd = (n) => crypto.getRandomValues(new Uint8Array(n)),
    Z = new Uint8Array(16);
  const cbc = aesCbcEnc,
    hash = pdfPwHash;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }),
    ctx = doc.context;
  const id = rnd(16),
    fk = rnd(32),
    up = pwb(userPw),
    op = pwb(ownerPw),
    uvs = rnd(8),
    uks = rnd(8),
    ovs = rnd(8),
    oks = rnd(8);
  try {
    const U = catBytes(await hash(up, uvs), uvs, uks),
      UE = await cbc(await hash(up, uks), Z, fk, false);
    const O = catBytes(await hash(op, ovs, U), ovs, oks),
      OE = await cbc(await hash(op, oks, U), Z, fk, false);
    const pm = new Uint8Array(16);
    new DataView(pm.buffer).setInt32(0, P, true);
    pm.set([255, 255, 255, 255, 84, 97, 100, 98], 4);
    pm.set(rnd(4), 12);
    const Perms = await cbc(fk, Z, pm, false);
    const aes = async (k, data) => {
      const iv = rnd(16);
      return catBytes(iv, await cbc(fk, iv, data, true));
    };
    const objKey = () => fk;
    const isStr = (v) => v instanceof PDFString || v instanceof PDFHexString;
    const encStr = async (v, k) => PDFHexString.of(hexOf(await aes(k, v.asBytes())));
    async function walk(obj, k, depth = 0) {
      if (depth > 128) throw new Error("This PDF has too many nested objects to encrypt safely.");
      if (obj instanceof PDFDict) {
        for (const [name, v] of obj.entries()) {
          if (isStr(v)) obj.set(name, await encStr(v, k));
          else if (v instanceof PDFDict || v instanceof PDFArray) await walk(v, k, depth + 1);
        }
      } else if (obj instanceof PDFArray) {
        for (let i = 0; i < obj.size(); i++) {
          const v = obj.get(i);
          if (isStr(v)) obj.set(i, await encStr(v, k));
          else if (v instanceof PDFDict || v instanceof PDFArray) await walk(v, k, depth + 1);
        }
      }
    }
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      const k = objKey(ref);
      if (obj instanceof PL.PDFStream) {
        await walk(obj.dict, k);
        ctx.assign(ref, PDFRawStream.of(obj.dict, await aes(k, obj instanceof PDFRawStream ? obj.contents : obj.getContents())));
      } else if (isStr(obj)) ctx.assign(ref, await encStr(obj, k));
      else await walk(obj, k);
    }
    const enc = ctx.obj({
      Filter: "Standard",
      V: 5,
      R: 6,
      Length: 256,
      P,
      EncryptMetadata: true,
      StmF: "StdCF",
      StrF: "StdCF",
      CF: { StdCF: { Type: "CryptFilter", CFM: "AESV3", AuthEvent: "DocOpen", Length: 32 } },
    });
    for (const [k, v] of Object.entries({ O, U, OE, UE, Perms })) enc.set(PDFName.of(k), PDFHexString.of(hexOf(v)));
    ctx.trailerInfo.Encrypt = ctx.register(enc);
    ctx.trailerInfo.ID = ctx.obj([PDFHexString.of(hexOf(id)), PDFHexString.of(hexOf(id))]);
    return await PL.PDFWriter.forContext(ctx, 50).serializeToBuffer();
  } finally {
    fk.fill(0);
    up.fill(0);
    op.fill(0);
  }
}

/* standard security handler, R2 to R6 with RC4 or AES: decrypting the objects in place keeps forms, links and tags, which a Ghostscript rewrite drops */
async function decryptStd(bytes, pw) {
  const md5 = (d) => {
    const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0),
      S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const nb = ((d.length + 8) >>> 6) + 1,
      b = new Uint8Array(nb * 64),
      dv = new DataView(b.buffer);
    b.set(d);
    b[d.length] = 0x80;
    dv.setUint32(b.length - 8, (d.length * 8) >>> 0, true);
    dv.setUint32(b.length - 4, Math.floor(d.length / 2 ** 29), true);
    let h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
    for (let o = 0; o < b.length; o += 64) {
      let [A, B, C, D] = h;
      for (let i = 0; i < 64; i++) {
        const r = i >> 4,
          F = r === 0 ? (B & C) | (~B & D) : r === 1 ? (D & B) | (~D & C) : r === 2 ? B ^ C ^ D : C ^ (B | ~D);
        const g = r === 0 ? i : r === 1 ? (5 * i + 1) & 15 : r === 2 ? (3 * i + 5) & 15 : (7 * i) & 15,
          s = S[r * 4 + (i & 3)];
        const x = (F + A + K[i] + dv.getInt32(o + g * 4, true)) | 0;
        [A, D, C] = [D, C, B];
        B = (B + ((x << s) | (x >>> (32 - s)))) | 0;
      }
      h = [(h[0] + A) | 0, (h[1] + B) | 0, (h[2] + C) | 0, (h[3] + D) | 0];
    }
    const out = new Uint8Array(16),
      ov = new DataView(out.buffer);
    h.forEach((v, i) => ov.setInt32(i * 4, v, true));
    return out;
  };
  const rc4 = (k, d) => {
    const s = new Uint8Array(256).map((_, i) => i),
      o = new Uint8Array(d.length);
    for (let i = 0, j = 0; i < 256; i++) {
      j = (j + s[i] + k[i % k.length]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
    }
    for (let n = 0, i = 0, j = 0; n < d.length; n++) {
      i = (i + 1) & 255;
      j = (j + s[i]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
      o[n] = d[n] ^ s[(s[i] + s[j]) & 255];
    }
    return o;
  };
  const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]),
    none = new Uint8Array(0);
  const N = (k) => PDFName.of(k),
    nameOf = (v) => (v instanceof PDFName ? v.decodeText() : undefined);

  /* pdf-lib cannot read encrypted object streams, so collect them and unpack them after decrypting.
     Only this one parser is changed: it hands each object stream over under another type, so pdf-lib keeps it as a plain object
     instead of unpacking it. Every other PDF read at the same time uses pdf-lib untouched. */
  const packed = [],
    held = new Set(),
    forStream = (s) => PL.PDFObjectStreamParser.forStream(s);
  const parser = PL.PDFParser.forBytesWithOptions(bytes, PL.ParseSpeeds.Slow, false, false),
    parseObject = parser.parseObject;
  parser.parseObject = function () {
    const o = parseObject.call(this);
    if (!(o instanceof PDFRawStream) || o.dict.lookup(N("Type")) !== N("ObjStm")) return o;
    packed.push(o);
    const dict = o.dict.clone();
    dict.set(N("Type"), N("ScreensideHeldObjStm"));
    const stand = PDFRawStream.of(dict, o.contents);
    held.add(stand);
    return stand;
  };
  const ctx = repairStreams({ context: await parser.parseDocument() }).context;
  for (const [ref, o] of [...ctx.enumerateIndirectObjects()]) if (held.has(o)) ctx.delete(ref);
  const encRef = ctx.trailerInfo.Encrypt,
    E = ctx.lookup(encRef);
  if (!(E instanceof PDFDict) || nameOf(E.lookup(N("Filter"))) !== "Standard") throw new Error("Not a standard password handler.");
  const num = (k, d) => E.lookup(N(k))?.asNumber?.() ?? d,
    str = (k) => E.lookup(N(k))?.asBytes?.() || none;
  const V = num("V", 0),
    R = num("R", 0),
    P = num("P", -4) | 0,
    O = str("O"),
    U = str("U"),
    encMeta = E.lookup(N("EncryptMetadata")) !== PL.PDFBool.False;
  const id0 = ctx.lookup(ctx.trailerInfo.ID)?.get?.(0)?.asBytes?.() || none;
  const method = (f) => {
    if (V < 4) return "V2";
    const name = nameOf(E.lookup(N(f))) || "Identity";
    if (name === "Identity") return "None";
    const cfm = nameOf(E.lookup(N("CF"))?.lookup?.(N(name))?.lookup?.(N("CFM"))) || "None";
    if (!["None", "V2", "AESV2", "AESV3"].includes(cfm)) throw new Error("Unsupported crypt filter " + cfm);
    return cfm;
  };
  const stmM = method("StmF"),
    strM = method("StrF"),
    effM = E.has(N("EFF")) ? method("EFF") : stmM;

  let key;
  if (R >= 5) {
    const pwb = new TextEncoder().encode(pw.normalize("NFKC")).slice(0, 127),
      Z = new Uint8Array(16);
    const h = R === 5 ? (p, s, u = none) => pdfSha("SHA-256", catBytes(p, s, u)) : pdfPwHash;
    if (eq(await h(pwb, U.subarray(32, 40)), U.subarray(0, 32))) key = await aesCbcRaw(await h(pwb, U.subarray(40, 48)), Z, str("UE"));
    else if (eq(await h(pwb, O.subarray(32, 40), U.subarray(0, 48)), O.subarray(0, 32)))
      key = await aesCbcRaw(await h(pwb, O.subarray(40, 48), U.subarray(0, 48)), Z, str("OE"));
  } else if (R >= 2) {
    const PAD = Uint8Array.from([
      40, 191, 78, 94, 78, 117, 138, 65, 100, 0, 78, 86, 255, 250, 1, 8, 46, 46, 0, 182, 208, 104, 62, 128, 47, 12, 169, 254, 100, 83, 105,
      122,
    ]);
    const n = R === 2 ? 5 : num("Length", 40) / 8,
      padded = (p) => catBytes(p, PAD).slice(0, 32),
      pwb = Uint8Array.from(pw, (c) => c.charCodeAt(0) & 255);
    const pm = new Uint8Array(4);
    new DataView(pm.buffer).setInt32(0, P, true);
    const userKey = (p) => {
      let k = md5(catBytes(padded(p), O, pm, id0, R >= 4 && !encMeta ? new Uint8Array(4).fill(255) : none));
      if (R >= 3) for (let i = 0; i < 50; i++) k = md5(k.subarray(0, n));
      return k.slice(0, n);
    };
    const isUser = (k) => {
      if (R === 2) return eq(rc4(k, PAD), U.subarray(0, 32));
      let x = rc4(k, md5(catBytes(PAD, id0)));
      for (let i = 1; i <= 19; i++)
        x = rc4(
          k.map((b) => b ^ i),
          x,
        );
      return eq(x, U.subarray(0, 16));
    };
    let k = userKey(pwb);
    if (isUser(k)) key = k;
    else {
      let ok = md5(padded(pwb));
      if (R >= 3) for (let i = 0; i < 50; i++) ok = md5(ok);
      ok = ok.slice(0, n);
      let up = O;
      if (R === 2) up = rc4(ok, O);
      else
        for (let i = 19; i >= 0; i--)
          up = rc4(
            ok.map((b) => b ^ i),
            up,
          );
      k = userKey(up);
      if (isUser(k)) key = k;
    }
  }
  if (!key) throw new Error("Password not accepted by the standard handler.");

  const objKey = (ref, m) =>
    R >= 5
      ? key
      : md5(
          catBytes(
            key,
            [ref.objectNumber, ref.objectNumber >> 8, ref.objectNumber >> 16, ref.generationNumber, ref.generationNumber >> 8].map(
              (x) => x & 255,
            ),
            m === "AESV2" ? [115, 65, 108, 84] : none,
          ),
        ).slice(0, Math.min(key.length + 5, 16));
  const dec = async (m, ref, d) => {
    if (m === "None") return d;
    if (m === "V2") return rc4(objKey(ref, m), d);
    if (d.length < 32) return none;
    if (d.length % 16) throw new Error("Damaged encrypted data.");
    const out = await aesCbcRaw(objKey(ref, m), d.subarray(0, 16), d.subarray(16)),
      p = out[out.length - 1];
    return p >= 1 && p <= 16 ? out.subarray(0, out.length - p) : out;
  };
  const isStr = (v) => v instanceof PDFString || v instanceof PDFHexString;
  const decStr = async (v, ref) => PDFHexString.of(hexOf(await dec(strM, ref, v.asBytes())));
  async function walk(obj, ref) {
    if (obj instanceof PDFDict) {
      if (obj.has(N("ByteRange"))) return;
      for (const [name, v] of obj.entries()) {
        if (isStr(v)) obj.set(name, await decStr(v, ref));
        else if (v instanceof PDFDict || v instanceof PDFArray) await walk(v, ref);
      }
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) {
        const v = obj.get(i);
        if (isStr(v)) obj.set(i, await decStr(v, ref));
        else if (v instanceof PDFDict || v instanceof PDFArray) await walk(v, ref);
      }
    }
  }
  const typeOf = (s) => nameOf(s.dict?.lookup?.(N("Type")));
  /* attached files can use their own crypt filter (/EFF) */
  const files = new Set();
  for (const [, o] of ctx.enumerateIndirectObjects()) {
    const ef = o instanceof PDFDict && o.lookup(N("EF"));
    if (ef instanceof PDFDict) for (const [, v] of ef.entries()) if (v instanceof PDFRef) files.add(v.tag);
  }
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (ref === encRef) continue;
    if (obj instanceof PDFRawStream) {
      const t = typeOf(obj);
      if (t === "XRef") {
        ctx.delete(ref);
        continue;
      }
      if (t === "Metadata" && !encMeta) continue;
      const f = obj.dict.lookup(N("Filter"));
      if (nameOf(f) === "Crypt" || (f instanceof PDFArray && f.asArray().some((x) => nameOf(x) === "Crypt")))
        throw new Error("Per-stream crypt filters are not supported.");
      await walk(obj.dict, ref);
      ctx.assign(ref, PDFRawStream.of(obj.dict, await dec(t === "EmbeddedFile" || files.has(ref.tag) ? effM : stmM, ref, obj.contents)));
    } else if (isStr(obj)) ctx.assign(ref, await decStr(obj, ref));
    else await walk(obj, ref);
  }
  /* object streams carry no reference of their own, so match each to its "n g obj" header in file order.
     An incremental save can replace a packed object with a plain one later in the file; the later one is kept */
  if (packed.length) {
    const text = new TextDecoder("latin1").decode(bytes),
      last = new Map(),
      loose = [...ctx.enumerateIndirectObjects()];
    for (const m of text.matchAll(/(\d+)\s+(\d+)\s+obj\b/g)) last.set(`${+m[1]} ${+m[2]} R`, m.index);
    const heads = [...text.matchAll(/(\d+)\s+(\d+)\s+obj\s*<<((?:(?!endobj|stream)[^])*?)>>\s*stream/g)].filter((m) =>
      /\/Type\s*\/ObjStm\b/.test(m[3]),
    );
    if (heads.length !== packed.length) throw new Error("Could not place the object streams.");
    for (const [i, s] of packed.entries()) {
      const lv = s.dict.get(N("Length")),
        len = lv instanceof PDFRef && ctx.lookup(lv),
        data = len instanceof PDFNumber && len.asNumber() - s.contents.length === 1 ? catBytes(s.contents, [13]) : s.contents;
      const ref = PDFRef.of(+heads[i][1], +heads[i][2]),
        n = (heads[i][3].match(/\/N\s+(\d+)/) || [])[1];
      if (n != null && +n !== s.dict.lookup(N("N"))?.asNumber?.()) throw new Error("Could not place the object streams.");
      await forStream(PDFRawStream.of(s.dict, await dec(stmM, ref, data))).parseIntoContext();
      for (const [r, o] of loose) if (last.get(r.tag) > heads[i].index) ctx.assign(r, o);
    }
  }
  if (encRef instanceof PDFRef) ctx.delete(encRef);
  delete ctx.trailerInfo.Encrypt;
  return await PL.PDFWriter.forContext(ctx, 50).serializeToBuffer();
}
