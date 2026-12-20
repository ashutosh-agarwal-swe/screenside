# Screenside

Free PDF tools that run entirely in your browser. Nothing is uploaded.

Merge, split, organize, rotate, compress, convert (including iPhone HEIC photos, multi-page TIFFs, Photoshop files, Korean HWP documents and InDesign page previews), compare two versions, edit, annotate, sign, redact (including finding words, emails or phone numbers to black out), crop, number, watermark, stamp Bates numbers, add headers and footers, fill forms, protect and unlock PDFs, change a password, block printing or copying, inspect or wipe the personal details stored inside a file, see what a file is made of (fonts, page sizes, pictures, attachments), pull embedded pictures out, arrange pages for print or a booklet, fit every page to one paper size, convert to greyscale, make archival PDF/A copies, repair damaged files, fit a file under an upload limit, straighten crooked scans, and make scans searchable in English or French.

It also has picture, text and developer tools that work the same way: convert, resize, compress, crop, rotate, watermark and adjust pictures, remove photo location and camera details, make favicons and QR codes, change case, count words, compare and clean up text, format JSON and XML, convert JSON, CSV and YAML, encode and hash, decode JWTs, test regular expressions and convert colours, timestamps and number bases. 100 tools.

**Site:** https://screenside.ca

## How your files are handled

- Files are opened and changed on your device only. There is no server, no account and no tracking.
- The page carries a security policy (`connect-src 'none'`) under which the browser refuses every network request its scripts try to make, so the page's own code cannot upload a file.
- A file leaves your device only when you send it: by downloading it, by using Share (your device's share sheet, where the browser offers one), or by attaching it to an email yourself. The support, contact and source links open other sites only when you click them.
- Nothing is saved in the browser's storage. Files, results, passwords and signatures stay in the open page until you press **Clear session** or close the tab.
- The whole site is one file, `index.html`, of about <!--size-->30 MB<!--/size-->. Most of that is the PDF/A converter (Ghostscript), which is unpacked only when PDF/A is used, and the text-recognition engine with its English and French data. It loads nothing from anywhere else.

### What Screenside cannot protect against

- Malware or browser extensions already on your device. Those can read anything you open in any page.
- A weak password on a protected PDF. The encryption is AES-256, but a short password can still be guessed.
- A copy of this site hosted by someone else. Check the fingerprint below before trusting a copy.

Screenside has not been independently audited.

## Verify your copy

The fingerprint (SHA-256) of the official `index.html` is in [`SHA256SUMS`](SHA256SUMS).

To check a copy, compute its fingerprint and compare it with that file:

| System | Command |
|---|---|
| Windows (PowerShell) | `Get-FileHash index.html -Algorithm SHA256` |
| macOS | `shasum -a 256 index.html` |
| Linux | `sha256sum index.html` |

If the two values differ, the copy is not the official one.

## Use it offline

Download `index.html` and open it in a browser. It holds every tool, including text recognition, and works without an internet connection.

## Build it yourself

The site is built from the files in `source/`. You need Python 3.8 or newer and nothing else.

```
python3 source/build.py
```

This rewrites `index.html` and `SHA256SUMS`. The build is deterministic: the same source gives the same fingerprint.

- `source/src/` is the application code.
- `source/vendor/` holds the bundled libraries, unmodified.
- `source/site.json` holds the support link, the contact address and the link to this repository.
- `source/package.json` only lists the bundled library versions so that GitHub can raise security alerts for them.
- `build.py` stops if the bundled PDF/A engine (`source/vendor/gs/`) differs from the pinned build.

To run the tests (tested with Node.js 24; nothing to install):

```
node --test source/test/*.test.mjs
```

They cover the parsers and helpers that can run outside a browser. They do not load the built page, so after a change also try the tools you touched in a browser.

## Request a feature or report a problem

Email founder@joinscreenside.com. Please do not attach private documents.

## Support

Screenside is free and stays free. If it saved you time, you can leave a tip at https://ko-fi.com/screenside. This is entirely optional and unlocks nothing.

## Licence

Screenside is published under the GNU Affero General Public License v3.0. See `LICENSE`.

It bundles third-party libraries under their own licences. See [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

Screenside (registered as Screenside Signals) is an independent project and is not affiliated with Smallpdf or any other PDF service. It is provided as is, without warranty.
