#!/usr/bin/env python3
"""Builds the Screenside site.

    python3 source/build.py

Reads source/src, source/vendor and source/site.json. Writes, in the repository root:

    index.html   the whole site in one file, including the text-recognition engine and its English and French data
    SHA256SUMS   the fingerprint of that file

Needs Python 3.8+ and nothing else. The output is deterministic: the same inputs always
give the same page and the same fingerprint, as long as Python's zlib produces the same
level-9 deflate stream. Stock zlib does; a fork such as zlib-ng may compress differently.
Also updates the page size quoted in README.md.
"""
import base64, gzip, hashlib, html as html_mod, json, pathlib, re, struct, zlib


class BuildError(Exception):
    pass


def check(ok, message):
    # a mandatory build check; unlike assert, it still runs under python -O
    if not ok:
        raise BuildError(message)

here = pathlib.Path(__file__).resolve().parent
root, src, vendor = here.parent, here / "src", here / "vendor"

site = json.loads((here / "site.json").read_text(encoding="utf-8"))
for key in ("kofi", "source", "campus", "draftboard", "draftboard_source"):
    val = site.get(key, "")
    check(val == "" or val.startswith("https://"), f"site.json: {key} must be empty or an https:// link")

PARTS = ["core.js", "toolview.js", "convert.js", "hwp.js", "indd.js", "crypto.js", "tools.js", "tools2.js", "tools3.js", "pdfa.js", "compare.js", "ocr.js", "editor.js", "organize.js", "../vendor/qr/qrcode.js", "textdev.js", "images.js", "boot.js"]
APP = "\n".join(f"/* ===== {p} ===== */\n" + (src / p).read_text(encoding="utf-8") for p in PARTS)
APP = re.sub(r"/\*SITE\*/.*?/\*ENDSITE\*/", lambda m: json.dumps(site), APP, flags=re.S)
HEAD = (src / "head.html").read_text(encoding="utf-8")

# Libraries are stored inside the page as inert base64 blocks and started from memory,
# so the page never has to fetch anything. Everything that is not already compressed is
# gzip-packed first, which nearly halves the page; the script below inflates it on load.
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

def embed(libs):
    tags = []
    for f, i in libs.items():
        data = lib_bytes(f)
        if f.endswith(".gz"):   # already compressed: packing it again would only grow it
            tags.append(f'<script type="application/octet-stream" id="{i}">{base64.b64encode(data).decode()}</script>')
        else:
            lazy = " data-lazy" if (f.startswith(("gs/", "kr/", "img/", "ocr/")) or f == "pptxgen.bundle.js") else ""   # unpacked only when first needed
            tags.append(f'<script type="application/octet-stream" id="{i}" data-gz{lazy}>{base64.b64encode(gz(data)).decode()}</script>')
    return "\n".join(tags)

PROLOGUE = '''if (window.top !== window.self) { document.body.textContent = "Screenside does not run inside another site's frame. Open it directly."; throw new Error("framed"); }
const PUBLIC_BUILD = true, OCR_EMBEDDED = %s;
const libRaw = new Map();
const b64bytes = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
const embeddedBytes = id => libRaw.get(id) ?? (el => { if (!el) return null; const u = b64bytes(el.textContent); libRaw.set(id, u); el.textContent = ""; return u; })(document.getElementById("lib:" + id));
const embeddedLib = id => { const u = embeddedBytes(id.replace(/^lib:/, "")); return u && URL.createObjectURL(new Blob([u], { type: "text/javascript" })); };
const addLib = id => new Promise((res, rej) => { const el = document.createElement("script"); el.src = embeddedLib(id); el.onload = res; el.onerror = rej; document.head.append(el); });
const unpack = async el => {
  const stream = new Blob([b64bytes(el.textContent)]).stream().pipeThrough(new DecompressionStream("gzip"));
  const u = new Uint8Array(await new Response(stream).arrayBuffer()); libRaw.set(el.id.slice(4), u); el.textContent = ""; return u;
};
const lazyBytes = async id => libRaw.get(id) ?? (el => el && unpack(el))(document.getElementById("lib:" + id));
const lazyLib = async id => { const u = await lazyBytes(id.replace(/^lib:/, "")); return u && URL.createObjectURL(new Blob([u], { type: "text/javascript" })); };
const packed = [...document.querySelectorAll("script[data-gz]")];
if (packed.length) {
  if (typeof DecompressionStream !== "function") { document.body.textContent = "This browser is too old to run this page. Update it and try again."; throw new Error("no DecompressionStream"); }
  await Promise.all(packed.filter(el => !el.hasAttribute("data-lazy")).map(unpack));
}
await addLib("pdflib"); await addLib("jszip");
const pdfjsLib = await import(embeddedLib("pdfjs"));
pdfjsLib.GlobalWorkerOptions.workerSrc = embeddedLib("worker");
const PDFJS_EXTRA = { wasmUrl: "embedded/", useWorkerFetch: false, BinaryDataFactory: class { async fetch({ filename }) { const u = embeddedBytes("wasm/" + filename); if (!u) throw new Error("not bundled: " + filename); return u; } } };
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
    "qr/qrcode.js": "18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780",
}
for f, digest in PINNED.items():
    check(hashlib.sha256((vendor / f).read_bytes()).hexdigest() == digest, f"vendor/{f} is not the pinned build (see PINNED in build.py)")


def build(name, with_ocr):
    js = re.sub(r"/\*PROLOGUE\*/.*?/\*END\*/", lambda m: PROLOGUE % ("true" if with_ocr else "false"), APP, flags=re.S)
    html = re.sub(r"<link[^>]*fonts\.g[^>]*>\n", "", HEAD)   # no web fonts: the page loads nothing from outside
    libs = dict(LIBS, **OCR_LIBS) if with_ocr else LIBS
    html = html.replace('<script src="./vendor/pdf-lib.min.js"></script>\n<script src="./vendor/jszip.min.js"></script>', "<!--LIBS-->")
    check("vendor/pdf-lib" not in html and "fonts.googleapis" not in html, "head.html still links a library or a web font")
    # The policy names the exact script by its hash, so nothing else inline can run, and forbids every outgoing connection.
    script_hash = base64.b64encode(hashlib.sha256(("\n" + js + "\n").encode()).digest()).decode()
    csp = ("default-src 'none'; script-src 'sha256-%s' 'wasm-unsafe-eval' blob:; worker-src blob:; child-src blob:; style-src 'unsafe-inline'; img-src blob: data:; "
           "connect-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; manifest-src 'none'; form-action 'none'; base-uri 'none'") % script_hash
    html = html.replace("<!--CSP-->", f'<meta http-equiv="Content-Security-Policy" content="{csp}">')
    before, after = html.split("/*__SCRIPT__*/")
    check(before.endswith('<script type="module">\n') and after.startswith("\n</script>"), "head.html: the script placeholder is not alone in its <script type=\"module\">")
    head_part, tail_part = before.split("<!--LIBS-->")
    data = (head_part + embed(libs) + tail_part + js + after).encode("utf-8")
    # every embedded block must decode back to the vendor file it was built from
    text = data.decode("utf-8")
    for f, i in libs.items():
        m = re.search(r'<script type="application/octet-stream" id="' + re.escape(i) + r'"( data-gz)?(?: data-lazy)?>([^<]*)</script>', text)
        check(m, f"{name}: embedded block {i} is missing")
        raw = base64.b64decode(m.group(2))
        check((gzip.decompress(raw) if m.group(1) else raw) == lib_bytes(f), f"{name}: embedded block {i} does not round-trip")
    (root / name).write_bytes(data)
    fingerprint = hashlib.sha256(data).hexdigest()
    print(f"{name}: {len(data) / 1e6:.1f} MB  SHA-256 {fingerprint}")
    return f"{fingerprint}  {name}\n"

sums = build("index.html", True)
(root / "SHA256SUMS").write_text(sums, encoding="utf-8")

BASE_URL = "https://" + (root / "CNAME").read_text(encoding="utf-8").strip()
STATIC_CSP = (
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'none'; "
    "connect-src 'none'; font-src 'none'; media-src 'none'; object-src 'none'; "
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
RESERVED_SLUGS = {"about", "licenses", "source"}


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
    """Reads a double-quoted JS string literal starting at text[i] == '\"'."""
    end = _skip_js_string(text, i)
    raw = text[i:end]
    return json.loads(raw.replace(r"\'", "'")), end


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
                if j < n and text[j] == '"':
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
            if ok and parts and key in ("id", "name", "cat", "desc", "note", "link", "base"):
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
        text = (src / part).read_text(encoding="utf-8")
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
            tid = props.get("id")
            if not tid:
                continue
            check(tid not in by_id, f"duplicate tool id: {tid}")
            check(re.fullmatch(r"[a-z0-9-]+", tid), f"invalid tool slug: {tid}")
            check(tid not in RESERVED_SLUGS, f"tool slug collides with reserved path: {tid}")
            for req in ("name", "cat", "desc"):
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


TOOL_PAGE_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{meta_desc}">
<link rel="canonical" href="{canonical}">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="{csp}">
<style>
:root {{
  --desk: #e9ebef; --panel: #ffffff; --ink: #101b3f; --muted: #5a6274; --line: #c7ccd6;
  --accent: #16296b; --accent-ink: #ffffff; --accent-soft: #dfe4f4; --good: #4b5320; --gold: #c79a1b; --navy: #0f1b45;
  --c-org: #16296b; --c-conv: #94700a; --c-edit: #4b5320; --c-sec: #c8102e; --c-img: #5b6478; --c-text: #1f5f8b; --c-dev: #3d4a2f;
  --font-display: "Bricolage Grotesque", "Trebuchet MS", system-ui, sans-serif;
  --font-body: "IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace;
}}
@media (prefers-color-scheme: dark) {{
  :root {{
    color-scheme: dark;
    --desk: #0a1024; --panel: #131b36; --ink: #e9ecf3; --muted: #a9b0c0; --line: #283256;
    --accent: #e0b83c; --accent-ink: #0a1024; --accent-soft: #2a2f4d; --good: #a9b56b; --gold: #e0b83c; --navy: #0c1432;
    --c-org: #8ea2ff; --c-conv: #e0b83c; --c-edit: #a9b56b; --c-sec: #ff5c72; --c-img: #b8c0d0; --c-text: #7fc0ea; --c-dev: #c3cf8a;
  }}
}}
* {{ box-sizing: border-box; }}
body {{ margin: 0; background: var(--desk); color: var(--ink); font: 400 15px/1.55 var(--font-body); }}
a {{ color: var(--accent); }}
:focus-visible {{ outline: 2px solid var(--accent); outline-offset: 2px; }}
.top {{ display: flex; align-items: center; gap: 16px; padding: 10px 20px; background: var(--navy); border-bottom: 3px solid var(--gold); color: #fff; }}
.brand {{ display: flex; align-items: baseline; gap: 10px; margin-right: auto; min-width: 0; text-decoration: none; color: #fff; }}
.brand b {{ font: 700 24px/1 var(--font-display); letter-spacing: -.02em; }}
.top .tagline {{ color: #c3c8d4; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }}
.btn {{ display: inline-flex; align-items: center; gap: 7px; height: 36px; padding: 0 12px; background: transparent; border: 1px solid var(--line); border-radius: 8px; white-space: nowrap; font-weight: 500; text-decoration: none; color: var(--ink); font-size: 14px; }}
.btn:hover {{ background: var(--accent-soft); border-color: var(--accent); }}
.top .btn {{ color: #fff; border-color: rgba(255,255,255,.4); }}
.top .btn:hover {{ background: rgba(255,255,255,.14); border-color: #fff; }}
.btn.primary {{ background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 600; padding: 0 18px; }}
.btn.primary:hover {{ background: var(--accent); filter: brightness(1.1); }}
.btn.big {{ height: 46px; padding: 0 22px; font-size: 16px; }}
main {{ max-width: 820px; margin: 0 auto; padding: 28px 20px 56px; display: flex; flex-direction: column; gap: 18px; --c: var({cat_var}); }}
.crumb {{ color: var(--muted); text-decoration: none; font-size: 13px; }}
.crumb:hover {{ color: var(--accent); }}
.cat {{ display: inline-flex; align-items: center; gap: 8px; font: 700 12px/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }}
.cat::before {{ content: ""; width: 10px; height: 10px; border-radius: 3px; background: var(--c); }}
h1 {{ font: 700 32px/1.1 var(--font-display); letter-spacing: -.025em; margin: 4px 0 8px; }}
.desc {{ margin: 0; font-size: 16px; color: var(--ink); max-width: 66ch; }}
.note {{ margin: 8px 0 0; font-size: 13.5px; color: var(--muted); border-left: 3px solid var(--c); padding: 2px 0 2px 10px; max-width: 66ch; }}
.cta {{ margin-top: 4px; }}
.shield {{ background: var(--panel); border: 1px solid var(--line); border-left: 4px solid var(--good); border-radius: 10px; padding: 12px 14px; font-size: 14px; color: var(--muted); }}
.shield b {{ display: block; color: var(--ink); margin-bottom: 2px; }}
.student-note {{ margin: 0; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--muted); font-size: 13.5px; }}
.student-note b {{ color: var(--ink); }}
.student-note a {{ font-weight: 600; }}
.more {{ background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }}
.more h2 {{ margin: 0 0 10px; font: 700 12px/1 var(--font-mono); letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }}
.more ul {{ list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px 16px; font-size: 14px; }}
footer {{ border-top: 3px solid var(--gold); padding-top: 16px; font-size: 13px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 8px 18px; }}
@media (max-width: 720px) {{ .top .tagline {{ display: none; }} h1 {{ font-size: 27px; }} }}
</style>
</head>
<body>

<header class="top">
  <a class="brand" href="/"><b>Screenside</b></a>
  <span class="tagline">Tools that run on your side of the screen</span>
  <a class="btn" href="/">All tools</a>
  <a class="btn" href="/about/">About</a>
</header>

<main>
  <div>
    <a class="crumb" href="/">&larr; All 100 tools</a>
  </div>
  <div>
    <span class="cat">{cat_title}</span>
    <h1>{name}</h1>
    <p class="desc">{desc}</p>{note_html}
  </div>
  <div class="cta">
    <a class="btn primary big" href="/#{id}">Open the tool</a>
  </div>
  <div class="shield">
    <b>Runs on your device</b>
    {name} runs entirely in your browser. Nothing is uploaded, no account is needed, and there is no tracking.
  </div>{student_html}
  <section class="more">
    <h2>More in {cat_title}</h2>
    <ul>{more_html}</ul>
  </section>
  <footer>
    <a href="/">All tools</a>
    <a href="/about/">About Screenside</a>{footer_links}
  </footer>
</main>

</body>
</html>
"""


def build_tool_pages(tools):
    e = lambda s: html_mod.escape(s, quote=True)
    student_tools = extract_student_tools()
    by_cat = {}
    for t in tools:
        by_cat.setdefault(t["cat"], []).append(t)
    footer_parts = []
    if site.get("kofi"):
        footer_parts.append(f'\n    <a href="{e(site["kofi"])}" target="_blank" rel="noopener noreferrer">Support on Ko-fi</a>')
    if site.get("source"):
        footer_parts.append(f'\n    <a href="{e(site["source"])}" target="_blank" rel="noopener noreferrer">Source code (AGPL-3.0)</a>')
    footer_links = "".join(footer_parts)
    for t in tools:
        tid = t["id"]
        cat_title, cat_var = CAT_TITLES[t["cat"]]
        meta_desc = f'{t["desc"]} Runs entirely in your browser on your device — free, no uploads, no account, and no tracking.'
        note_html = f'\n    <p class="note">{e(t["note"])}</p>' if t.get("note") else ""
        student_html = ""
        if site.get("campus") and tid in student_tools:
            student_html = (
                '\n  <p class="student-note"><b>For students:</b> Applying for internships or co-op? '
                f'<a href="{e(site["campus"])}" target="_blank" rel="noopener noreferrer">Screenside Campus</a> '
                "keeps track of your applications and the people you meet.</p>"
            )
        siblings = [x for x in by_cat[t["cat"]] if x["id"] != tid][:8]
        more_html = "".join(f'<li><a href="/{e(x["id"])}/">{e(x["name"])}</a></li>' for x in siblings)
        page = TOOL_PAGE_TEMPLATE.format(
            title=e(f'{t["name"]} — Screenside'),
            meta_desc=e(meta_desc),
            canonical=e(f"{BASE_URL}/{tid}/"),
            csp=STATIC_CSP,
            cat_var=cat_var,
            cat_title=e(cat_title),
            name=e(t["name"]),
            desc=e(t["desc"]),
            note_html=note_html,
            id=e(tid),
            student_html=student_html,
            more_html=more_html,
            footer_links=footer_links,
        )
        out_dir = root / tid
        out_dir.mkdir(exist_ok=True)
        (out_dir / "index.html").write_bytes(page.encode("utf-8"))
    print(f"tool pages: {len(tools)} written")


def build_about():
    e = lambda s: html_mod.escape(s, quote=True)
    about = (src / "about.html").read_text(encoding="utf-8")
    about = about.replace("<!--CSP-->", f'<meta http-equiv="Content-Security-Policy" content="{STATIC_CSP}">')
    tools_source = f'<a class="btn" href="{e(site["source"])}" target="_blank" rel="noopener noreferrer">Source code (GitHub)</a>' if site.get("source") else ""
    campus_link = f'<a class="btn primary" href="{e(site["campus"])}" target="_blank" rel="noopener noreferrer">Visit Screenside Campus</a>' if site.get("campus") else ""
    db_links = []
    if site.get("draftboard"):
        db_links.append(f'<a class="btn primary" href="{e(site["draftboard"])}" target="_blank" rel="noopener noreferrer">Open Draftboard</a>')
    if site.get("draftboard_source"):
        db_links.append(f'<a class="btn" href="{e(site["draftboard_source"])}" target="_blank" rel="noopener noreferrer">Source code (GitHub)</a>')
    if not db_links:
        db_links.append('<span class="status">Launching at draftboard.screenside.ca in late January 2027.</span>')
    footer_parts = []
    if site.get("kofi"):
        footer_parts.append(f'<a href="{e(site["kofi"])}" target="_blank" rel="noopener noreferrer">Support on Ko-fi</a>')
    if site.get("source"):
        footer_parts.append(f'<a href="{e(site["source"])}" target="_blank" rel="noopener noreferrer">Source code</a>')
    about = about.replace("<!--TOOLS_SOURCE-->", tools_source)
    about = about.replace("<!--CAMPUS_LINK-->", campus_link)
    about = about.replace("<!--DRAFTBOARD_LINKS-->", "\n        ".join(db_links))
    about = about.replace("<!--FOOTER_LINKS-->", "\n    ".join(footer_parts))
    out_dir = root / "about"
    out_dir.mkdir(exist_ok=True)
    (out_dir / "index.html").write_bytes(about.encode("utf-8"))
    print("about/index.html: written")


def build_crawl_files(tools):
    robots = f"User-agent: *\nAllow: /\n\nSitemap: {BASE_URL}/sitemap.xml\n"
    (root / "robots.txt").write_bytes(robots.encode("utf-8"))
    urls = [f"{BASE_URL}/", f"{BASE_URL}/about/"] + [f'{BASE_URL}/{t["id"]}/' for t in tools]
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for u in urls:
        lines.append(f"  <url><loc>{html_mod.escape(u)}</loc></url>")
    lines.append("</urlset>\n")
    (root / "sitemap.xml").write_bytes("\n".join(lines).encode("utf-8"))
    print(f"robots.txt + sitemap.xml: {len(urls)} URLs")


all_tools = extract_tools()
build_tool_pages(all_tools)
build_about()
build_crawl_files(all_tools)

# the size quoted in the README comes from the page just built
readme = root / "README.md"
text = readme.read_text(encoding="utf-8")
new = re.sub(r"<!--size-->.*?<!--/size-->", f"<!--size-->{(root / 'index.html').stat().st_size / 1e6:.0f} MB<!--/size-->", text)
if new != text:
    readme.write_text(new, encoding="utf-8")
