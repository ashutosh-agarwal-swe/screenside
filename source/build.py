#!/usr/bin/env python3
"""Builds the Screenside site.

    python3 source/build.py            build everything
    python3 source/build.py --fresh    also compress every bundled library again instead of reusing the packed copies

Reads source/src, source/vendor and source/site.json. Writes, in the repository root:

    index.html      the whole site in one file, including the text-recognition engine and its English and French data
    fr/index.html   the same in French; the words come from source/fr.json (see source/i18n.py)
    SHA256SUMS      the fingerprints of those two files

Also writes the tool pages, the about, privacy, terms and accessibility pages (in both languages), the 404 page,
robots.txt, sitemap.xml, llms.txt and .well-known/security.txt, and the page size and tool count in README.md.

Needs Python 3.8+ and nothing else. The same checkout always gives the same page and the same
fingerprint on every machine: a library whose packed copy in the current index.html still unpacks
to exactly the pinned vendor file keeps that copy. Compressing again (--fresh) gives the same bytes
only where Python uses stock zlib; forks such as zlib-ng, which some systems ship, pack differently.
"""
import base64, binascii, gzip, hashlib, html as html_mod, json, pathlib, re, struct, sys, unicodedata, zlib

import i18n


class BuildError(Exception):
    pass


def check(ok, message):
    # a mandatory build check; unlike assert, it still runs under python -O
    if not ok:
        raise BuildError(message)

here = pathlib.Path(__file__).resolve().parent
root, src, vendor = here.parent, here / "src", here / "vendor"

site = json.loads((here / "site.json").read_text(encoding="utf-8"))
check(re.fullmatch(r"\d{4}-\d\d-\d\d", site.get("updated", "")), "site.json: updated must be a date like 2026-12-25")
FRESH = "--fresh" in sys.argv[1:]
for key in ("kofi", "source", "campus", "draftboard", "draftboard_source"):
    val = site.get(key, "")
    check(val == "" or val.startswith("https://"), f"site.json: {key} must be empty or an https:// link")

PARTS = ["core.js", "outline.js", "diag.js", "toolview.js", "convert.js", "hwp.js", "indd.js", "crypto.js", "tools.js", "tools2.js", "tools3.js", "pdfa.js", "compare.js", "ocr.js", "comment.js", "editor.js", "print.js", "organize.js", "../vendor/qr/qrcode.js", "tools4.js", "textdev.js", "images.js", "boot.js"]

# The site is built once in each language. LANG is the one being built; everything below that writes words asks T for them.
FRENCH = i18n.Translation(json.loads((here / "fr.json").read_text(encoding="utf-8")))
LANG = "en"
LOCALES = {"en": "en-CA", "fr": "fr-CA"}


def T(english):
    """A sentence in the language being built."""
    return english if LANG == "en" else FRENCH.text(english)


def read_source(part):
    """A script from source/src, with its words in the language being built."""
    text = (src / part).read_text(encoding="utf-8")
    return text if LANG == "en" or part.startswith("..") else FRENCH.javascript(text, part)


def app_source():
    app = "\n".join(f"/* ===== {p} ===== */\n" + read_source(p) for p in PARTS)
    return re.sub(r"/\*SITE\*/.*?/\*ENDSITE\*/", lambda m: json.dumps(site), app, flags=re.S)


def head_source():
    text = (src / "head.html").read_text(encoding="utf-8")
    return text if LANG == "en" else FRENCH.markup(text)


# Libraries are stored inside the page as inert base64 blocks and started from memory,
# so the page never has to fetch anything. Everything that is not already compressed is
# gzip-packed first, which nearly halves the page; the script below inflates it on load.
#
# Order matters. CORE_LIBS and the app script come first, so the page works after about 1.6 MB.
# Everything else follows the script and is waited for only by the tools that need it.
CORE_LIBS = ("pdf-lib.min.js", "jszip.min.js", "pdf.min.js", "pdf.worker.min.js")
LIBS = {
    "pdf-lib.min.js": "lib:pdflib", "jszip.min.js": "lib:jszip", "pdf.min.js": "lib:pdfjs", "pdf.worker.min.js": "lib:worker",
    "pptxgen.bundle.js": "lib:./vendor/pptxgen.bundle.js",
    "wasm/jbig2.wasm": "lib:wasm/jbig2.wasm", "wasm/openjpeg.wasm": "lib:wasm/openjpeg.wasm", "wasm/qcms_bg.wasm": "lib:wasm/qcms_bg.wasm",
    "img/imgdec.min.js": "lib:./vendor/img/imgdec.min.js", "img/libheif.js": "lib:./vendor/img/libheif.js", "img/libheif.wasm": "lib:img/libheif.wasm",
    "gs/gs.js": "lib:gs/gs.js", "gs/gs.wasm": "lib:gs/gs.wasm",
    "kr/fontkit.umd.min.js": "lib:kr/fontkit.js", "kr/NotoSansKR-Regular.ttf": "lib:kr/regular.ttf", "kr/NotoSansKR-Bold.ttf": "lib:kr/bold.ttf",
}
OCR_LIBS = {
    "ocr/tesseract.min.js": "lib:./vendor/ocr/tesseract.min.js", "ocr/worker.min.js": "lib:./vendor/ocr/worker.min.js",
    "ocr/tesseract-core-simd-lstm.wasm.js": "lib:./vendor/ocr/tesseract-core-simd-lstm.wasm.js",
    "ocr/eng.traineddata.gz": "lib:ocr/eng.traineddata.gz", "ocr/fra.traineddata.gz": "lib:ocr/fra.traineddata.gz",
}

def lib_bytes(name):
    data = (vendor / name).read_bytes()
    if name == "ocr/worker.min.js":
        # One-token fix to Tesseract.js 7.0.0. When language data is handed over directly instead of being
        # downloaded, start-up reads the language code from the wrong field ("data" instead of "code") and fails.
        # Handing the data over directly is what lets this page run with every outgoing connection blocked.
        bad, good = b'"string"==typeof t?t:t.data})).join("+")', b'"string"==typeof t?t:t.code})).join("+")'
        check(data.count(bad) == 1, "worker.min.js is not the expected Tesseract.js 7.0.0 build")
        data = data.replace(bad, good)
    return data

def gz(data):
    # A fixed gzip header (no name, mtime 0, "unknown" OS) around a raw zlib level-9 deflate stream.
    # gzip.compress writes a different OS byte depending on the Python version (255 before 3.12, 3 after), which changed the fingerprint.
    c = zlib.compressobj(9, zlib.DEFLATED, -15, 8)
    return b"\x1f\x8b\x08\x00\x00\x00\x00\x00\x02\xff" + c.compress(data) + c.flush() + struct.pack("<II", zlib.crc32(data), len(data) & 0xFFFFFFFF)

def committed_blocks():
    """The packed blocks of the index.html already in the repository, by element id."""
    page = root / "index.html"
    if FRESH or not page.exists():
        return {}
    rx = re.compile(r'<script type="application/octet-stream" id="([^"]+)" data-gz(?: data-lazy)?>([^<]*)</script>')
    return dict(rx.findall(page.read_text(encoding="utf-8")))


COMMITTED = committed_blocks()


def packed(block_id, data):
    """Base64 of gzip-packed data, reusing the committed block when it unpacks to exactly this data."""
    old = COMMITTED.get(block_id)
    if old:
        try:
            if gzip.decompress(base64.b64decode(old, validate=True)) == data:
                return old
        except (OSError, EOFError, zlib.error, binascii.Error):
            pass
    return base64.b64encode(gz(data)).decode()


def embed(libs):
    tags = []
    for f, i in libs.items():
        data = lib_bytes(f)
        if f.endswith(".gz"):   # already compressed: packing it again would only grow it
            tags.append(f'<script type="application/octet-stream" id="{i}">{base64.b64encode(data).decode()}</script>')
        else:
            lazy = "" if f in CORE_LIBS else " data-lazy"   # unpacked only when first needed
            tags.append(f'<script type="application/octet-stream" id="{i}" data-gz{lazy}>{packed(i, data)}</script>')
    return "\n".join(tags)

PROLOGUE = '''const PUBLIC_BUILD = true, OCR_EMBEDDED = %s;
const libRaw = new Map();
const b64bytes = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
const embeddedBytes = id => libRaw.get(id) ?? (el => { if (!el) return null; const u = b64bytes(el.textContent); libRaw.set(id, u); el.textContent = ""; return u; })(document.getElementById("lib:" + id));
const embeddedLib = id => { const u = embeddedBytes(id.replace(/^lib:/, "")); return u && URL.createObjectURL(new Blob([u], { type: "text/javascript" })); };
const addLib = id => new Promise((res, rej) => { const el = document.createElement("script"); el.src = embeddedLib(id); el.onload = res; el.onerror = rej; document.head.append(el); });
const unpack = async el => {
  const stream = new Blob([b64bytes(el.textContent)]).stream().pipeThrough(new DecompressionStream("gzip"));
  const u = new Uint8Array(await new Response(stream).arrayBuffer()); libRaw.set(el.id.slice(4), u); el.textContent = ""; return u;
};
/* This script runs while the larger parts below it are still arriving. A part has arrived in full once something follows it. */
const arrived = async id => {
  for (let waited = false; ; ) {
    const el = document.getElementById("lib:" + id), done = document.readyState !== "loading";
    if (el?.nextSibling) return el;
    if (done && !document.getElementById("lib:end")) throw new Error("This page did not finish downloading, so the part this tool needs is missing. Check your connection and reload the page.");
    if (done) return el;
    if (!waited) { waited = true; progress("Waiting for the rest of the page to arrive. This tool needs a part that is still downloading…"); }
    await new Promise(r => setTimeout(r, 100));
  }
};
const lazyJobs = new Map();
const lazyBytes = id => {
  if (libRaw.has(id)) return Promise.resolve(libRaw.get(id));
  if (!lazyJobs.has(id)) lazyJobs.set(id, arrived(id).then(el => el && (el.hasAttribute("data-gz") ? unpack(el) : embeddedBytes(id))).finally(() => lazyJobs.delete(id)));
  return lazyJobs.get(id);
};
const lazyLib = async id => { const u = await lazyBytes(id.replace(/^lib:/, "")); return u && URL.createObjectURL(new Blob([u], { type: "text/javascript" })); };
if (typeof DecompressionStream !== "function") throw new Error("no DecompressionStream");
await Promise.all([...document.querySelectorAll("script[data-gz]:not([data-lazy])")].map(unpack));
await addLib("pdflib"); await addLib("jszip");
const pdfjsLib = await import(embeddedLib("pdfjs"));
pdfjsLib.GlobalWorkerOptions.workerSrc = embeddedLib("worker");
const PDFJS_EXTRA = { wasmUrl: "embedded/", useWorkerFetch: false, BinaryDataFactory: class { async fetch({ filename }) { const u = await lazyBytes("wasm/" + filename); if (!u) throw new Error("not bundled: " + filename); return u; } } };
'''

# Every vendored library and binary is pinned by SHA-256 so builds fail if any vendor file changes unexpectedly.
# Update these only together with THIRD-PARTY-NOTICES.md.
PINNED = {
    "pdf-lib.min.js": "0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f",
    "jszip.min.js": "acc7e41455a80765b5fd9c7ee1b8078a6d160bbbca455aeae854de65c947d59e",
    "pdf.min.js": "9fab0c910bf1484835c5c2aeb68f7eb3dfce7f9eb435a004526c5af86d70890c",
    "pdf.worker.min.js": "bc0d1b88ea0b66196b1d36a58ac243c6d92adfe725624e2a9fdd381bdf8ef434",
    "pptxgen.bundle.js": "4fb9eac5cfefb213e2d8743c2b7151025f31bfb3f834c73c12062916daa0f3f8",
    "wasm/jbig2.wasm": "e6bee67724a7b5436fe8162638e3708cfc8d52b6342db69a49715e30ff27cfdc",
    "wasm/openjpeg.wasm": "004a0e62db930ba9ff2a22212f4554d0bb57a0635a8287caf70f98117cee14ba",
    "wasm/qcms_bg.wasm": "663d86126d5f5fcb1c61490f94353e2a8375660b8c5498ab3ebab5a34b08800e",
    "img/imgdec.min.js": "2bf1c3a85c672b9e76d8716bfcd12b1ed9e580542560e93327a385a5dda5a424",
    "img/libheif.js": "376c0bb483c23ac458cd22d718074693748ea75eddc3e4929353d4153e365a2e",
    "img/libheif.wasm": "184d3d20f8323877f13e9f5254f9c6a0ce272c9a3a2f823b0b2bcd2ee9f73f80",
    "gs/gs.js": "5e7e3b3dfc7afc5e60de8dd6dab66145c75afb74f7d671f711f390b3bb69c6d0",
    "gs/gs.wasm": "e8aaf3af75da65fe0af8d49b30fa717e4ff13eedbbdc0cdd5700f54fb8f667e6",
    "kr/fontkit.umd.min.js": "d8df561b9fba98e24f2e5130e40948809281bbbc55a20c412359f1a0a5eb35a6",
    "kr/NotoSansKR-Regular.ttf": "fafe0eae0060f6cce43641878845ccab90f53ab74aef16619e4d077fa1b841e0",
    "kr/NotoSansKR-Bold.ttf": "b60b7ff2350b7460c5fc9ba08bdd108ca49d73a228fdaf5a31f846eee0fd58fa",
    "ocr/tesseract.min.js": "000c27d9cd0def655f77b36c72a389c0ab13793aa31cb4d7aab56d09c0afbc7e",
    "ocr/worker.min.js": "576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d",
    "ocr/tesseract-core-simd-lstm.wasm.js": "c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38",
    "ocr/eng.traineddata.gz": "d477f0dd1dbd2297eb09564411dddd5a5cbba3533dc238469d72cde4923b8829",
    "ocr/fra.traineddata.gz": "f7b7a7f0e989351f35dd63d4570f2fe4590a93a07bced7fcb185111a863a6d66",
    "fonts/display.woff2": "d75a2453df816ba0d17f50726752ecdaef396b125b4019e938795dc7682602ea",
    "fonts/text.woff2": "87b96198fcd1d41e905dab12d2cd0eff1e660c7148cd29f056a6f59a5f98b2e5",
    "qr/qrcode.js": "18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780",
}
for f, digest in PINNED.items():
    check(hashlib.sha256((vendor / f).read_bytes()).hexdigest() == digest, f"vendor/{f} is not the pinned build (see PINNED in build.py)")


def write_page(rel, text):
    out = root / rel
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(text.encode("utf-8"))


def sha256_src(text):
    return "'sha256-" + base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode() + "'"


def build(name, with_ocr):
    prologue, early = (PROLOGUE, read_source("early.js")) if LANG == "en" else (FRENCH.javascript(PROLOGUE, "build.py"), read_source("early.js"))
    js = re.sub(r"/\*PROLOGUE\*/.*?/\*END\*/", lambda m: prologue % ("true" if with_ocr else "false"), app_source(), flags=re.S)
    js = i18n.without_indents(js)
    html = home_page(head_source())
    libs = dict(LIBS, **OCR_LIBS) if with_ocr else LIBS
    core = {f: libs[f] for f in CORE_LIBS}
    late = {f: i for f, i in libs.items() if f not in core}
    check(not re.search(r"""<(?:script|img|iframe|link(?! rel="(?:canonical|alternate)"))[^>]*(?:src|href)=["'](?!data:|#)""", html), "head.html loads something from outside the page")
    # The policy names the two inline scripts by their hashes, so nothing else inline can run, and forbids every connection it can govern.
    csp = ("default-src 'none'; script-src %s %s 'wasm-unsafe-eval' blob:; worker-src blob:; child-src blob:; style-src 'unsafe-inline'; img-src blob: data:; "
           "connect-src 'none'; font-src data:; media-src 'none'; object-src 'none'; frame-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'") % (
        sha256_src("\n" + early + "\n"), sha256_src("\n" + js + "\n"))
    for mark, value in (("<!--CSP-->", f'<meta http-equiv="Content-Security-Policy" content="{csp}">'), ("/*__EARLY__*/", early)):
        check(html.count(mark) == 1, f"head.html: {mark} must appear exactly once")
        html = html.replace(mark, value)
    before, after = html.split("/*__SCRIPT__*/")
    check(before.endswith('<script type="module" async>\n') and after.startswith("\n</script>"), "head.html: the script placeholder is not alone in its <script>")
    head_part, tail_part = before.split("<!--CORE_LIBS-->")
    mid, end = after.split("<!--LATE_LIBS-->")
    data = (head_part + embed(core) + tail_part + js + mid + embed(late) + '\n<script type="application/octet-stream" id="lib:end"></script>' + end).encode("utf-8")
    # every embedded block must decode back to the vendor file it was built from
    text = data.decode("utf-8")
    for f, i in libs.items():
        m = re.search(r'<script type="application/octet-stream" id="' + re.escape(i) + r'"( data-gz)?(?: data-lazy)?>([^<]*)</script>', text)
        check(m, f"{name}: embedded block {i} is missing")
        raw = base64.b64decode(m.group(2))
        check((gzip.decompress(raw) if m.group(1) else raw) == lib_bytes(f), f"{name}: embedded block {i} does not round-trip")
    # search engines read only the first 2 MB of a page, and visitors wait for this much before a tool can open
    ready = len(text[:text.index("</script>", text.index('<script type="module" async>'))].encode("utf-8"))
    check(ready < 2_000_000, f"{name}: the tools start only after {ready / 1e6:.2f} MB; keep that under 2 MB")
    write_page(name, data.decode("utf-8"))
    fingerprint = hashlib.sha256(data).hexdigest()
    print(f"{name}: {len(data) / 1e6:.1f} MB, usable after {ready / 1e6:.2f} MB  SHA-256 {fingerprint}")
    return f"{fingerprint}  {name}\n"

SITE_URL = "https://" + (root / "CNAME").read_text(encoding="utf-8").strip()


def base(lang=None):
    """The address of the home page in a language, without the last slash."""
    return SITE_URL + ("/fr" if (lang or LANG) == "fr" else "")


def home_path():
    return "/" if LANG == "en" else "/fr/"


def alternates(path):
    """Tells search engines that the page exists in both languages. path is the address within one language, such as /merge/."""
    return "\n".join(f'<link rel="alternate" hreflang="{code}" href="{ESC(base(lang) + path)}">' for code, lang in (("en-CA", "en"), ("fr-CA", "fr"), ("x-default", "en")))


def switch_link(path, extra=""):
    """The link to the same page in the other language, written in that language."""
    lang, word = ("fr", "Français") if LANG == "en" else ("en", "English")
    return (f'<a class="btn"{extra} href="{ESC(path)}" hreflang="{LOCALES[lang]}" lang="{LOCALES[lang]}" aria-label="{word}">'
            f'<span class="long">{word}</span><span class="short">{lang.upper()}</span></a>')


STATIC_CSP = (
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self'; "
    "connect-src 'none'; font-src 'self'; media-src 'none'; object-src 'none'; "
    "frame-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'"
)
CAT_TITLES = {
    "org": ("Organize", "--c-org"),
    "conv": ("Compress and convert", "--c-conv"),
    "edit": ("View and edit", "--c-edit"),
    "sec": ("Sign and protect", "--c-sec"),
    "img": ("Images", "--c-img"),
    "text": ("Text", "--c-text"),
    "dev": ("Developer", "--c-dev"),
}
RESERVED_SLUGS = {"fr", "fonts", "about", "licenses", "source", "privacy", "terms", "accessibility", "404", "index"}
STATIC_PAGES = ("about", "privacy", "terms", "accessibility")


def _skip_js_string(text, i):
    """Advances past a JS string literal starting at text[i]."""
    q = text[i]
    j = i + 1
    n = len(text)
    while j < n:
        ch = text[j]
        if ch == "\\":
            j += 2
        elif ch == q:
            return j + 1
        else:
            j += 1
    raise BuildError("unterminated string literal in source/src")


def _read_js_string(text, i):
    """Reads a single- or double-quoted JS string literal starting at text[i]."""
    end = _skip_js_string(text, i)
    q, body = text[i], text[i + 1:end - 1]
    if q == "'":
        body = body.replace("\\'", "'")
        body = re.sub(r'(?<!\\)"', r'\\"', body)
    else:
        body = body.replace("\\'", "'")
    return json.loads('"' + body + '"'), end


def _parse_top_props(text, brace_pos, consts):
    """Extracts top-level string properties from the JS object literal at brace_pos."""
    props = {}
    i = brace_pos + 1
    n = len(text)
    depth = 1
    while i < n and depth > 0:
        ch = text[i]
        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            i = n if end == -1 else end + 2
        elif ch == "/" and i + 1 < n and text[i + 1] == "/":
            end = text.find("\n", i + 2)
            i = n if end == -1 else end + 1
        elif ch in ('"', "'", "`"):
            i = _skip_js_string(text, i)
        elif ch in "{([":
            depth += 1
            i += 1
        elif ch in "})]":
            depth -= 1
            i += 1
        elif depth == 1 and (ch.isalpha() or ch == "_"):
            if re.match(r"(?:async\s+)?(?:run|fn|panel|preview|prepare|page)\s*[:(]", text[i:]):
                break
            m = re.match(r"([A-Za-z_][A-Za-z0-9_]*)\s*:\s*", text[i:])
            if not m:
                i += 1
                continue
            key = m.group(1)
            j = i + m.end()
            # Parse a string expression: literal or known const, optionally joined with '+'
            parts = []
            ok = True
            while True:
                if j < n and text[j] in "\"'":
                    val, j = _read_js_string(text, j)
                    parts.append(val)
                else:
                    cm = re.match(r"([A-Z_][A-Z0-9_]*)", text[j:])
                    if cm and cm.group(1) in consts:
                        parts.append(consts[cm.group(1)])
                        j += cm.end()
                    else:
                        ok = False
                        break
                pm = re.match(r"\s*\+\s*", text[j:])
                if pm:
                    j += pm.end()
                else:
                    break
            if ok and parts and key in ("id", "name", "cat", "desc", "note", "link", "base", "icon", "keys", "verb", "editor", "view"):
                props[key] = "".join(parts)
                i = j
            else:
                i += m.end()
        else:
            i += 1
    return props


def extract_tools():
    tools = []
    by_id = {}
    for part in PARTS:
        if not part.endswith(".js") or part.startswith(".."):
            continue
        text = read_source(part)
        consts = {}
        for cm in re.finditer(r'^\s*const\s+([A-Z_][A-Z0-9_]*)\s*=\s*("(?:[^"\\]|\\.)*")\s*;', text, re.M):
            consts[cm.group(1)] = json.loads(cm.group(2))
        for m in re.finditer(r"(?:^|\n)[ \t]*(tool|alias|textTool|imgTool)\(", text):
            kind = m.group(1)
            pos = m.end()
            base_id = None
            if kind == "alias":
                bm = re.match(r'\s*("(?:[^"\\]|\\.)*")\s*,\s*', text[pos:])
                check(bm, f"{part}: could not parse alias base")
                base_id = json.loads(bm.group(1))
                pos += bm.end()
            while pos < len(text) and text[pos].isspace():
                pos += 1
            if pos >= len(text) or text[pos] != "{":
                continue
            props = _parse_top_props(text, pos, consts)
            if props.get("link"):
                continue  # skip non-OCR fallback link
            if base_id:
                base = by_id.get(base_id, {})
                props.setdefault("cat", base.get("cat"))
                if "note" not in props and "note" in base:
                    props["note"] = base["note"]
            if kind == "imgTool" and "cat" not in props:
                props["cat"] = "img"
            if kind == "imgTool":
                props.setdefault("verb", props.get("name"))
            tid = props.get("id")
            if not tid:
                continue
            am = re.match(r"(?:(?!\n\s*(?:async )?run\b)[\s\S])*?\baccept: \[([^\]]*)\]", text[pos:pos + 4000])
            props["accept"] = re.findall(r'"([^"]+)"', am.group(1)) if am and kind != "textTool" else ["image"] if kind == "imgTool" else []
            props["kind"] = kind
            if base_id:
                for k in ("verb", "icon"):
                    if by_id[base_id].get(k):
                        props.setdefault(k, by_id[base_id][k])
            check(tid not in by_id, f"duplicate tool id: {tid}")
            check(re.fullmatch(r"[a-z0-9-]+", tid), f"invalid tool slug: {tid}")
            check(tid not in RESERVED_SLUGS, f"tool slug collides with reserved path: {tid}")
            for req in ("name", "cat", "desc", "icon"):
                check(props.get(req), f"tool {tid} missing {req}")
            check(props["cat"] in CAT_TITLES, f"tool {tid} has unknown category {props['cat']}")
            by_id[tid] = props
            tools.append(props)
    check(len(tools) >= 100, f"expected at least 100 tools, found {len(tools)}")
    return tools


def extract_student_tools():
    tv = (src / "toolview.js").read_text(encoding="utf-8")
    m = re.search(r"const\s+STUDENT_TOOLS\s*=\s*new\s+Set\(\[([^\]]+)\]\)", tv)
    check(m, "STUDENT_TOOLS not found in toolview.js")
    return set(re.findall(r'"([a-z0-9-]+)"', m.group(1)))


ESC = lambda t: html_mod.escape(t, quote=True)
PAGES = src / "pages"
PAGE_CSS = (PAGES / "page.css").read_text(encoding="utf-8").strip()
ORG = {"@type": "Organization", "@id": f"{SITE_URL}/#organization", "name": "Screenside", "legalName": "Screenside Signals", "url": f"{SITE_URL}/",
       "logo": f"{SITE_URL}/icon-512.png", "email": "@".join(site["mail"]), "address": {"@type": "PostalAddress", "addressRegion": "NB", "addressCountry": "CA"},
       "sameAs": [site["source"]] if site.get("source") else []}
FREE = {"@type": "Offer", "price": "0", "priceCurrency": "CAD"}


def json_ld(*nodes):
    """Structured data. It is a data block, not a script the browser runs, so the security policy leaves it alone."""
    text = json.dumps({"@context": "https://schema.org", "@graph": list(nodes)}, ensure_ascii=False, separators=(",", ":"))
    return '<script type="application/ld+json">' + text.replace("<", "\\u003c") + "</script>"


def social(title, desc, url):
    return "\n".join(f'<meta {k}="{n}" content="{ESC(v)}">' for k, n, v in (
        ("property", "og:type", "website"), ("property", "og:site_name", "Screenside"), ("property", "og:locale", LOCALES[LANG].replace("-", "_")), ("property", "og:title", title),
        ("property", "og:description", desc), ("property", "og:url", url), ("property", "og:image", f"{SITE_URL}/og{'' if LANG == 'en' else '-fr'}.png"),
        ("property", "og:image:width", "1200"), ("property", "og:image:height", "630"), ("property", "og:image:alt", T("Screenside: PDF tools that run on your side of the screen")),
        ("name", "twitter:card", "summary_large_image")))


def crumbs(*items):
    return {"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": n, "item": u} for i, (n, u) in enumerate(items)]}


def footer_links():
    at = home_path()
    parts = [f'<a href="{at}">{T("All tools")}</a>'] + [f'<a href="{at}{p}/">{T(n)}</a>' for p, n in (("about", "About"), ("privacy", "Privacy"), ("terms", "Terms"), ("accessibility", "Accessibility"))]
    if site.get("kofi"):
        parts.append(f'<a href="{ESC(site["kofi"])}" target="_blank" rel="noopener noreferrer">{T("Support on Ko-fi")}</a>')
    if site.get("source"):
        parts.append(f'<a href="{ESC(site["source"])}" target="_blank" rel="noopener noreferrer">{T("Source code (AGPL-3.0)")}</a>')
    return "\n    ".join(parts)


def contents(work):
    """A long page gets a list of its parts: beside the text on a wide screen, folded away above it on a small one."""
    heads = []

    def mark(m):
        plain = re.sub(r"<[^>]+>", "", m.group(1))
        flat = unicodedata.normalize("NFD", plain).encode("ascii", "ignore").decode().lower()
        slug = re.sub(r"[^a-z0-9]+", "-", flat).strip("-")
        check(slug and slug not in [s for s, _ in heads], f"two headings would share the address #{slug}")
        heads.append((slug, plain))
        return f'<h2 id="{slug}">{m.group(1)}</h2>'

    marked = re.sub(r"<h2>(.*?)</h2>", mark, work)
    if len(heads) < 6:
        return "", work
    items = "".join(f'<li><a href="#{s}">{t}</a></li>' for s, t in heads)
    name = T("On this page")
    fold = f'    <details class="toc fold"><summary>{name}</summary><ol>{items}</ol></details>\n'
    return f'\n    <nav class="toc" aria-label="{name}"><ol>{items}</ol></nav>', fold + marked


def static_page(title, desc, path, body, ld=(), cat_var=None, indexed=True):
    """One small page with no scripts at all. What comes before <!--WORK--> goes on the coloured side."""
    check(body.count("<!--WORK-->") == 1, f"{path}: the body needs one <!--WORK--> mark")
    side, work = (x.strip("\n") for x in body.split("<!--WORK-->"))
    toc, work = contents(work)
    side += toc
    url = f"{base()}{path}"
    other = ("/fr" if LANG == "en" else "") + (path if indexed else "/")
    head = f'<link rel="canonical" href="{ESC(url)}">\n{alternates(path)}\n{social(title, desc, url)}\n{json_ld(*ld)}' if indexed else '<meta name="robots" content="noindex">'
    return f"""<!DOCTYPE html>
<html lang="{LOCALES[LANG]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{ESC(title)}</title>
<meta name="description" content="{ESC(desc)}">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="{STATIC_CSP}">
<meta name="theme-color" content="#f5b91f" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#14235c" media="(prefers-color-scheme: dark)">
{head}
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/text.woff2" as="font" type="font/woff2" crossorigin>
<style>
{font_css(lambda f: "/fonts/" + f)}
{PAGE_CSS if toc else PAGE_CSS.split("/*CONTENTS")[0].rstrip()}
</style>
</head>
<body>
<a class="skip" href="#main">{T("Skip to content")}</a>

<header class="top">
  <a class="brand" href="{home_path()}"><b>Screenside</b></a>
  <span class="tagline">{T("Tools that run on your side of the screen")}</span>
  {switch_link(other)}
  <a class="btn" href="{home_path()}">{T("All tools")}</a>
  <a class="btn about" href="{home_path()}about/">{T("About")}</a>
</header>

<main id="main"{f' class="tool" style="--c: var({cat_var})"' if cat_var else ""}>
  <div class="side"><div class="side-in">
{side}
  </div></div>
  <div class="work">
{work}
  </div>
</main>
<footer class="foot">
    {footer_links()}
</footer>

</body>
</html>
"""


KIND_NAMES = {"pdf": "PDF", "image": "picture (JPG, PNG, HEIC, TIFF, PSD, WebP, GIF or BMP)", "*": "PDF, picture, Office or text file"}


def steps_for(t):
    """How to use a tool, from what its definition says it takes and what its button is called."""
    opening = T("Open the tool. It loads once, and then works even if you go offline.")
    if t["kind"] == "textTool" or not t["accept"]:
        return [opening, T("Type or paste into the box, or change the options."), T("The result updates as you go. Copy it or download it.")]
    kinds = [T(KIND_NAMES[k]) if k in KIND_NAMES else "." + k for k in t["accept"]]
    what = kinds[0] if len(kinds) == 1 else ", ".join(kinds[:-1]) + T(" or ") + kinds[-1]
    first = [opening, T("Choose or drop your file. It takes: {what}. The file stays on your device.").format(what=what)]
    if t.get("editor") == "read":
        return first + [T("Scroll to read, and use the zoom buttons to change the size.")]
    if t.get("editor"):
        return first + [T("Make your marks on the pages."), T("Press the button at the top right to build the finished PDF, then download it.")]
    if t.get("view"):
        return first + [T("Drag pages into the order you want. Rotate, duplicate or delete as you go."), T("Press Finish and download the new PDF.")]
    return first + [T("Check the options and press “{verb}”.").format(verb=t.get("verb") or t["name"]), T("Download the result. Your original file is not changed.")]


def build_tool_pages(tools):
    student_tools = extract_student_tools()
    by_cat = {}
    for t in tools:
        by_cat.setdefault(t["cat"], []).append(t)
    for t in tools:
        tid, name = t["id"], t["name"]
        cat_title, cat_var = T(CAT_TITLES[t["cat"]][0]), CAT_TITLES[t["cat"]][1]
        url = f"{base()}/{tid}/"
        note_html = f'\n    <p class="note">{ESC(t["note"])}</p>' if t.get("note") else ""
        student_html = ""
        if site.get("campus") and tid in student_tools:
            student_html = (
                '\n  <p class="student-note"><b>' + T("For students:") + "</b> " + T("Applying for internships or co-op?") + " "
                f'<a href="{ESC(site["campus"])}" target="_blank" rel="noopener noreferrer">Screenside Campus</a> '
                + T("keeps track of your applications and the people you meet.") + "</p>"
            )
        # the next eight in the category, wrapping round, so every tool page is linked from others
        group = by_cat[t["cat"]]
        at = group.index(t)
        siblings = [group[(at + k) % len(group)] for k in range(1, min(9, len(group)))]
        more_html = "".join(f'<li><a href="{home_path()}{ESC(x["id"])}/">{ESC(x["name"])}</a></li>' for x in siblings)
        steps = steps_for(t)
        steps_html = "".join(f"<li>{ESC(x)}</li>" for x in steps)
        body = f"""    <a class="crumb" href="{home_path()}">&larr; {T("All {n} tools").format(n=len(tools))}</a>
    <h1>{ESC(name)}</h1>
    <p class="desc">{ESC(t["desc"])}</p>{note_html}
    <a class="btn primary big" href="{home_path()}#{ESC(tid)}">{T("Open the tool")}</a>
<!--WORK-->
  <section>
    <h2>{T("How to use it")}</h2>
    <ol class="steps">{steps_html}</ol>
  </section>
  <section>
    <h2>{T("It runs on your device")}</h2>
    <p>{ESC(T("{name} works inside your browser. Your files are not uploaded, no account is needed, and there is no tracking.").format(name=name))} <a href="{home_path()}privacy/">{T("Privacy policy")}</a></p>
  </section>{student_html}
  <section>
    <h2>{ESC(T("More in {cat}").format(cat=cat_title))}</h2>
    <ul class="names">{more_html}</ul>
  </section>"""
        ld = [ORG, {"@type": "WebApplication", "@id": url + "#app", "name": name, "url": url, "description": t["desc"], "applicationCategory": "DeveloperApplication" if t["cat"] == "dev" else "MultimediaApplication" if t["cat"] == "img" else "UtilitiesApplication",
                    "operatingSystem": "Any", "browserRequirements": T("A current version of Chrome, Edge, Firefox or Safari"), "inLanguage": LOCALES[LANG], "isAccessibleForFree": True, "offers": FREE, "publisher": {"@id": ORG["@id"]}},
              crumbs(("Screenside", f"{SITE_URL}/"), (name, url))]
        page = static_page(T("{name}: free, no upload | Screenside").format(name=name), T("{desc} Free, with no upload and no account: it runs in your browser.").format(desc=t["desc"]), f"/{tid}/", body, ld, cat_var)
        write_page(f"{home_path()[1:]}{tid}/index.html", page)
    print(f"tool pages ({LANG}): {len(tools)} written")


def fill(name, text, tools):
    values = {"COUNT": str(len(tools)), "MAIL": "@".join(site["mail"]), "UPDATED": updated_text(name), "BASE": base(), "SOURCE": ESC(site.get("source", "")), "CAMPUS": ESC(site.get("campus", ""))}
    out = re.sub(r"\{\{([A-Z]+)\}\}", lambda m: values[m.group(1)], text)
    return out


def page_date(name):
    """The day the text of a page last changed, which for a policy is not the day of the last release."""
    return site.get("page_dates", {}).get(name, site["updated"])


def updated_text(name):
    """That date, written out."""
    months = T("January February March April May June July August September October November December").split()
    y, m, d = page_date(name).split("-")
    return T("{month} {day}, {year}").format(month=months[int(m) - 1], day=int(d), year=y)


def build_static_pages(tools):
    """about, privacy, terms, accessibility and 404: each is a title, a description and a body in source/src/pages.
    The host shows the one 404 page for both languages."""
    for name in STATIC_PAGES + (("404",) if LANG == "en" else ()):
        text = fill(name, (PAGES / ("" if LANG == "en" else "fr") / f"{name}.html").read_text(encoding="utf-8"), tools)
        m = re.match(r"<!--\s*title: (.+)\n\s*description: (.+?)\s*-->\n", text)
        check(m, f"pages/{name}.html must start with a comment holding its title and description")
        body = text[m.end():].rstrip("\n")
        if name == "404":
            cats = "".join(f'<li><a href="/{t["id"]}/">{ESC(t["name"])}</a></li>' for t in tools)
            write_page("404.html", static_page(m.group(1), m.group(2), "/404.html", body.replace("<!--TOOLS-->", cats), indexed=False))
            continue
        if name == "about":
            body = about_links(body)
        url = f"{base()}/{name}/"
        kind = "AboutPage" if name == "about" else "WebPage"
        ld = [ORG, {"@type": kind, "@id": url, "url": url, "name": m.group(1), "description": m.group(2), "inLanguage": LOCALES[LANG], "dateModified": page_date(name), "publisher": {"@id": ORG["@id"]}}, crumbs(("Screenside", f"{SITE_URL}/"), (m.group(1).split(" | ")[0], url))]
        write_page(f"{home_path()[1:]}{name}/index.html", static_page(m.group(1), m.group(2), f"/{name}/", body, ld))
    print(f"static pages ({LANG}): {', '.join(STATIC_PAGES)}{', 404' if LANG == 'en' else ''}")


def about_links(about):
    ext = 'target="_blank" rel="noopener noreferrer"'
    link = lambda key, text, cls="btn": f'<a class="{cls}" href="{ESC(site[key])}" {ext}>{text}</a>' if site.get(key) else ""
    board = [x for x in (link("draftboard", T("Open Draftboard"), "btn primary"), link("draftboard_source", T("Source code (GitHub)"))) if x]
    about = about.replace("<!--TOOLS_SOURCE-->", link("source", T("Source code (GitHub)")))
    about = about.replace("<!--CAMPUS_LINK-->", link("campus", T("Visit Screenside Campus"), "btn primary"))
    return about.replace("<!--DRAFTBOARD_LINKS-->", "\n        ".join(board) or '<span class="status">' + T("Coming soon.") + '</span>')


def icon_svg(name, icons):
    return f'<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="{icons[name]}"/></svg>'


def font_css(url):
    """The two typefaces. url turns a file name into the address the page loads it from."""
    face = lambda family, file, weights: (f'@font-face {{ font-family: "{family}"; src: url({url(file)}) format("woff2"); font-weight: {weights}; font-display: swap; }}')
    return face("Bricolage Grotesque", "display.woff2", "600 800") + "\n" + face("Atkinson Hyperlegible Next", "text.woff2", "400 700")


STARTS = ("merge", "compress", "jpg-to-pdf", "pdf-to-word", "sign")


def home_page(html):
    """Writes the whole home screen into the page itself, so it can be read before (or without) any script, by people and by search engines."""
    core = (src / "core.js").read_text(encoding="utf-8")
    block = core[core.index("const ICON = {"):core.index("};", core.index("const ICON = {"))]
    icons = {k: v for k, v in re.findall(r'(\w+):\s*"([^"]+)"', block)}
    sections, pills = [], [f'<button type="button" class="cat-pill on" data-cat="" aria-pressed="true">{T("All tools")}<span class="n">{len(ALL_TOOLS)}</span></button>']
    for cat, (title, var) in CAT_TITLES.items():
        title = T(title)
        group = [t for t in ALL_TOOLS if t["cat"] == cat]
        for t in group:
            check(t["icon"] in icons, f"tool {t['id']} names an icon that does not exist: {t['icon']}")
        cards = "".join(f'<a class="tcard" href="#{t["id"]}"><span class="ti">{icon_svg(t["icon"], icons)}</span><span><b>{ESC(t["name"])}</b><small>{ESC(t["desc"])}</small></span></a>' for t in group)
        sections.append(f'<section class="cat" style="--c:var({var})"><h2>{title}<span class="cat-n">{len(group)}</span></h2><div class="tgrid">{cards}</div></section>')
        pills.append(f'<button type="button" class="cat-pill" data-cat="{cat}" aria-pressed="false" style="--c:var({var})">{title}<span class="n">{len(group)}</span></button>')
    directory = "".join(f'<li><a href="{base()}/{t["id"]}/">{ESC(t["name"])}</a></li>' for t in ALL_TOOLS)
    title = T("Free PDF tools that run in your browser, no upload | Screenside")
    desc = T("{n} free tools to merge, split, compress, convert, sign, redact and OCR PDFs, plus picture, text and developer tools. Files stay on your device. No account, no tracking.").format(n=len(ALL_TOOLS))
    ld = json_ld(ORG, {"@type": "WebSite", "@id": f"{base()}/#website", "url": f"{base()}/", "name": "Screenside", "inLanguage": LOCALES[LANG], "publisher": {"@id": ORG["@id"]}},
                 {"@type": "WebApplication", "@id": f"{base()}/#app", "name": "Screenside", "url": f"{base()}/", "description": desc, "applicationCategory": "UtilitiesApplication", "operatingSystem": "Any",
                  "browserRequirements": T("A current version of Chrome, Edge, Firefox or Safari"), "inLanguage": LOCALES[LANG], "isAccessibleForFree": True, "offers": FREE, "license": "https://www.gnu.org/licenses/agpl-3.0.html",
                  "featureList": [t["name"] for t in ALL_TOOLS], "publisher": {"@id": ORG["@id"]}})
    icon = "data:image/svg+xml;base64," + base64.b64encode((root / "favicon.svg").read_bytes()).decode()
    ext = 'target="_blank" rel="noopener noreferrer"'
    for mark, value in {
        "<!--META-->": f'<title>{ESC(title)}</title>\n<meta name="description" content="{ESC(desc)}">\n<link rel="canonical" href="{base()}/">\n{alternates("/")}\n{social(title, desc, base() + "/")}\n{ld}\n<link rel="icon" type="image/svg+xml" href="{icon}">',
        # five everyday jobs, one press away; an editorial choice, since the page counts nothing
        "<!--STARTS-->": "".join(f'<a href="#{t["id"]}">{ESC(t["name"])}</a>' for i in STARTS for t in ALL_TOOLS if t["id"] == i),
        "<!--PILLS-->": "\n      ".join(pills), "<!--TOOLS-->": "\n      ".join(sections), "<!--DIRECTORY-->": directory,
        "<!--KOFI-->": f'<div><h3>{T("Support, if you like")}</h3><p>' + T("Screenside is free and stays free. If it saved you time, you can {link}leave a tip on Ko-fi</a>. This is entirely optional and unlocks nothing.").format(link=f'<a href="{ESC(site["kofi"])}" {ext}>') + f'</p></div>' if site.get("kofi") else "",
        # after the home screen, so the page can be read before the typefaces have arrived
        "<!--FONTS-->": "<style>\n" + font_css(lambda f: "data:font/woff2;base64," + base64.b64encode((vendor / "fonts" / f).read_bytes()).decode()) + "\n</style>",
        "<!--SWITCH-->": switch_link(base("fr" if LANG == "en" else "en") + "/", extra=' id="otherLang"'),
        "<!--SOURCE-->": f'<a href="{ESC(site["source"])}" {ext}>{T("Source code (GNU AGPL v3)")}</a>' if site.get("source") else "",
    }.items():
        check(html.count(mark) == 1, f"head.html: {mark} must appear exactly once")
        html = html.replace(mark, value)
    html = re.sub(r"<!--ICON:(\w+)-->", lambda m: icon_svg(m.group(1), icons), html)
    return fill("home", html, ALL_TOOLS)


def build_crawl_files(tools):
    write_page("robots.txt", f"User-agent: *\nAllow: /\n\nSitemap: {SITE_URL}/sitemap.xml\n")
    paths = ["/"] + [f"/{p}/" for p in STATIC_PAGES] + [f'/{t["id"]}/' for t in tools]
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for lang in LOCALES:
        for p in paths:
            pair = "".join(f'<xhtml:link rel="alternate" hreflang="{LOCALES[x]}" href="{base(x)}{p}"/>' for x in LOCALES)
            lines.append(f"  <url><loc>{base(lang)}{p}</loc><lastmod>{site['updated']}</lastmod>{pair}</url>")
    lines.append("</urlset>\n")
    write_page("sitemap.xml", "\n".join(lines))
    # a plain summary for AI assistants and answer engines
    out = ["# Screenside", "", f"> {len(tools)} free PDF, image, text and developer tools that run entirely in the browser. Files are opened and changed on the visitor's own device and are never uploaded. No account, no cookies, no tracking. Open source under the AGPL-3.0. Works offline as a single HTML file. The whole site is also in French at {SITE_URL}/fr/, with the same page names.", "",
           "Screenside is made by Screenside Signals, an independent studio in New Brunswick, Canada.", ""]
    for cat, (title, _) in CAT_TITLES.items():
        out += [f"## {title}", ""] + [f'- [{t["name"]}]({SITE_URL}/{t["id"]}/): {t["desc"]}' for t in tools if t["cat"] == cat] + [""]
    out += ["## About", ""] + [f"- [{n}]({SITE_URL}/{p}/)" for n, p in (("About", "about"), ("Privacy policy", "privacy"), ("Terms of use", "terms"), ("Accessibility statement", "accessibility"))] + [f'- [Source code]({site["source"]})', ""]
    write_page("llms.txt", "\n".join(out))
    # RFC 9116 asks for an expiry within a year: it is a year less a day after the last release date
    y, rest = int(site["updated"][:4]), site["updated"][4:]
    expires = f"{y + 1}{rest if rest != '-02-29' else '-02-28'}T00:00:00Z"
    write_page(".well-known/security.txt", f'Contact: mailto:{"@".join(site["mail"])}\nExpires: {expires}\nPreferred-Languages: en, fr\nCanonical: {SITE_URL}/.well-known/security.txt\nPolicy: {site["source"]}/security/policy\n')
    print(f"robots.txt, sitemap.xml ({len(paths) * len(LOCALES)} URLs), llms.txt, security.txt")


def update_readme(tools):
    readme = root / "README.md"
    text = readme.read_text(encoding="utf-8")
    new = re.sub(r"<!--size-->.*?<!--/size-->", f"<!--size-->{(root / 'index.html').stat().st_size / 1e6:.0f} MB<!--/size-->", text)
    new = re.sub(r"<!--count-->.*?<!--/count-->", f"<!--count-->{len(tools)}<!--/count-->", new)
    if new != text:
        readme.write_text(new, encoding="utf-8")


def prune(tools):
    """Removes the page of a tool that no longer exists."""
    known = {t["id"] for t in tools} | set(STATIC_PAGES) | {"licenses", "source", "node_modules", "fonts", "fr"}
    for d in [*root.iterdir(), *((root / "fr").iterdir() if (root / "fr").is_dir() else [])]:
        if d.is_dir() and not d.name.startswith(".") and d.name not in known and [x.name for x in d.iterdir()] == ["index.html"]:
            (d / "index.html").unlink()
            d.rmdir()
            print(f"removed {d.relative_to(root)}/, which is no longer a tool")


if __name__ == "__main__":
    for name in ("display.woff2", "text.woff2"):   # for the small pages; index.html carries its own copy
        (root / "fonts").mkdir(exist_ok=True)
        (root / "fonts" / name).write_bytes((vendor / "fonts" / name).read_bytes())
    sums = ""
    for LANG in LOCALES:
        ALL_TOOLS = extract_tools()
        if LANG == "en":
            prune(ALL_TOOLS)
            build_crawl_files(ALL_TOOLS)
            english = [(t["id"], t["cat"], t["icon"], t["accept"]) for t in ALL_TOOLS]
        check([(t["id"], t["cat"], t["icon"], t["accept"]) for t in ALL_TOOLS] == english, "fr.json changes something other than the words of a tool")
        build_tool_pages(ALL_TOOLS)
        build_static_pages(ALL_TOOLS)
        sums += build(f"{home_path()[1:]}index.html", True)
    missing, unused = FRENCH.problems()
    for title, found in (("has no French yet (add it to source/fr.json, or list it there under \"same\")", missing), ("is in source/fr.json but no longer in the code", unused)):
        check(not found, f"{len(set(found))} text(s) where the English {title}:\n  " + "\n  ".join(sorted(set(found))))
    (root / "SHA256SUMS").write_text(sums, encoding="utf-8")
    update_readme(ALL_TOOLS)
