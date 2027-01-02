# Screenside

Free PDF tools that run entirely in your browser. Nothing is uploaded.

Merge, split, organize, rotate, compress, convert (including iPhone HEIC photos, multi-page TIFFs, Photoshop files, Korean HWP documents and InDesign page previews), compare two versions, edit, annotate, comment on and answer comments in, print with or without the comments, sign, redact (including finding words, emails or phone numbers to black out), crop, number, watermark, stamp Bates numbers, add headers and footers, fill forms, protect and unlock PDFs, change a password, block printing or copying, inspect or wipe the personal details stored inside a file, see what a file is made of (fonts, page sizes, pictures, attachments), pull embedded pictures out, arrange pages for print or a booklet, fit every page to one paper size, convert to greyscale, make archival PDF/A copies, repair damaged files, fit a file under an upload limit, straighten crooked scans, and make scans searchable in English or French. Also edit bookmarks, remove blank pages, trim margins, lay one PDF over another, add a logo, strip scripts and hidden content, attach files, convert to Markdown or HTML, and check a file for accessibility barriers.

It also has picture, text and developer tools that work the same way: convert, resize, compress, crop, rotate, watermark and adjust pictures, remove photo location and camera details, make favicons and QR codes, change case, count words, compare and clean up text, format JSON and XML, convert JSON, CSV and YAML, encode and hash, decode JWTs, test regular expressions and convert colours, timestamps and number bases. <!--count-->110<!--/count--> tools in all.

**Site:** https://screenside.ca

The whole site is also in French, at [screenside.ca/fr](https://screenside.ca/fr/).

## How your files are handled

- Files are opened and changed on your device only. The tools have no server to send files to, no account and no tracking.
- The page carries a security policy (`connect-src 'none'` and others) under which the browser refuses network requests from the page's own code: uploads, background requests, images, frames, forms and sockets.
- That policy does not cover WebRTC or pop-up windows, so the page removes both before anything else runs. Where the browser supports it, it also blocks leaving for another site unless you clicked a link.
- `source/test/browser/promises.test.mjs` uses the tools and fails if the page asks the network for anything or stores anything.
- A file leaves your device only when you send it: by downloading it, by using Share (your device's share sheet, where the browser offers one), or by attaching it to an email yourself. The support, contact and source links open other sites only when you click them.
- Nothing is saved in the browser's storage. Files, results, passwords and signatures stay in the open page until you press **Clear session** or close the tab.
- The whole site is one file, `index.html`, of about <!--size-->30 MB<!--/size-->. Most of that is the PDF/A converter (Ghostscript), which is unpacked only when PDF/A is used, and the text-recognition engine with its English and French data. It loads nothing from anywhere else. The page can be read at once and used after the first 2 MB; the rest arrives in the background, and a tool that needs a later part waits for it.

### What Screenside cannot protect against

- No browser policy can completely stop a page from sending itself to another address. If that matters for your documents, use a saved copy with the internet connection off.
- Malware or browser extensions already on your device. Those can read anything you open in any page.
- A weak password on a protected PDF. The encryption is AES-256, but a short password can still be guessed.
- What the web host sees. GitHub Pages receives and logs the IP address of anyone who loads the page. See the [privacy policy](https://screenside.ca/privacy/).
- A copy of this site hosted by someone else. Check the fingerprint below before trusting a copy.

Screenside has not been independently audited.

## Using it

Drop a file on the home page and the list shows only the tools that can open it, or find a tool first by name or category. The file stays on the sheet while you go from one tool to the next, until you take it off, press **Clear session** or close the tab.

## Verify your copy

The fingerprints (SHA-256) of the official `index.html` and of the French `fr/index.html` are in [`SHA256SUMS`](SHA256SUMS).

To check a copy, compute its fingerprint and compare it with that file:

| System | Command |
|---|---|
| Windows (PowerShell) | `Get-FileHash index.html -Algorithm SHA256` |
| macOS | `shasum -a 256 index.html` |
| Other systems | `sha256sum index.html` |

If the two values differ, the copy is not the official one.

## Use it offline

Download `index.html` and open it in a browser. It holds every tool, including text recognition, and works without an internet connection.

## Build it yourself

The site is built from the files in `source/`. You need Python 3.8 or newer and nothing else.

```
python3 source/build.py
```

This rewrites `index.html`, `fr/index.html`, `SHA256SUMS`, `fonts/`, the tool and information pages, and the files for search engines. The same checkout gives the same fingerprint on every machine: a bundled library whose packed copy in `index.html` still unpacks to exactly the pinned file keeps that copy. `--fresh` packs them all again, which gives the same bytes only where Python uses stock zlib.

- `source/src/` is the application code. `source/src/pages/` holds the about, privacy, terms, accessibility and 404 pages.
- `source/vendor/` holds the bundled libraries and the two typefaces, pinned by SHA-256 in `build.py`.
- `source/site.json` holds the release date, the support link, the contact address and the links to related sites. Change `updated` when you release.
- `source/package.json` only lists the bundled library versions so that GitHub can raise security alerts for them.

### French

The French site is built from the same source as the English one. Every French word is in [`source/fr.json`](source/fr.json) (scripts, page markup and page text) or in `source/src/pages/fr/` (about, privacy, terms and accessibility). Change the French there and build. If you add or change English text, the build stops and lists what has no French yet; [`source/i18n.py`](source/i18n.py) explains how it works.

## Tests

```
node --test source/test/*.test.mjs                 # parsers, helpers and the built pages; nothing to install
npm --prefix source/test/browser install           # once: Playwright and axe-core
npx --prefix source/test/browser playwright install
node --test source/test/browser/*.test.mjs         # the real page in a real browser (BROWSER=firefox or webkit for the others)
npx prettier@3.10.2 --check .                      # formatting
```

The browser tests cover start-up, every tool opening, fixed bugs, the privacy promises, redaction, accessibility, phone and tablet sizes, slow connections and text-recognition accuracy. `.github/workflows/` runs all of it on every change. To report a security problem, see [SECURITY.md](SECURITY.md).

## Request a feature or report a problem

Open an [issue on GitHub](https://github.com/ashutosh-agarwal-swe/screenside/issues). Please do not attach private documents.

## Support

Screenside is free and stays free. If it saved you time, you can leave a tip at https://ko-fi.com/screenside. This is entirely optional and unlocks nothing.

## How this was built

I designed, tested and shipped this project. Much of the code was written with AI tools under my direction and review.

## Licence

Screenside is published under the GNU Affero General Public License v3.0. See `LICENSE`.

It bundles third-party libraries under their own licences. See [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

Screenside is my independent project and is not affiliated with any other PDF service. It is provided as is, without warranty.
