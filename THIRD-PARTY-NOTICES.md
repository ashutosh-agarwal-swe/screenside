# Third-party notices

Screenside bundles the libraries below inside `index.html`. All are unmodified except for one documented change to Tesseract.js and the cut-down fonts, described further down. The same files are in `source/vendor/`. Each keeps its own licence; the full texts are in the `licenses/` folder.

| Library | Version | Used for | Licence | Licence text |
|---|---|---|---|---|
| [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`), Mozilla Foundation | 6.2.108 | Reading and drawing PDF pages | Apache-2.0 | `licenses/pdfjs-LICENSE.txt` |
| [pdf-lib](https://github.com/Hopding/pdf-lib), Andrew Dillon | 1.17.1 | Writing and changing PDFs | MIT | `licenses/pdf-lib-LICENSE.md` |
| [JSZip](https://github.com/Stuk/jszip), Stuart Knightley and contributors | 3.10.1 | Reading and writing ZIP-based files | MIT (dual-licensed MIT or GPLv3; used here under MIT) | `licenses/jszip-LICENSE.md` |
| [PptxGenJS](https://github.com/gitbrent/PptxGenJS), Brent Ely | 4.0.1 | Writing PowerPoint files | MIT | `licenses/pptxgenjs-LICENSE.txt` |
| [UTIF.js](https://github.com/photopea/UTIF.js), Photopea | 3.1.0 | Reading TIFF pictures | MIT | `licenses/utif-LICENSE.txt` |
| [ag-psd](https://github.com/Agamnentzar/ag-psd), Agamnentzar | 34.2.4 | Reading Photoshop (PSD) files | MIT | `licenses/ag-psd-LICENSE.txt` |
| [pako](https://github.com/nodeca/pako), Vitaly Puzrin and Andrei Tuputcyn | 2.1.0 | Inflating compressed data inside TIFF and PSD files | MIT and Zlib | `licenses/pako-LICENSE.txt` |
| [libheif](https://github.com/strukturag/libheif), struktur AG, built for browsers by [libheif-js](https://github.com/catdad-experiments/libheif-js) | libheif-js 1.23.5 (`libheif-wasm/libheif.js` and `libheif.wasm`) | Reading HEIC and HEIF photos | LGPL-3.0 | `licenses/libheif-LICENSE.txt` |
| [Ghostscript](https://www.ghostscript.com/) (GhostPDL), Artifex Software, built for browsers by [ghostpdl-wasm](https://github.com/okathira/ghostpdl-wasm) | Ghostscript 10.06.0 (`@okathira/ghostpdl-wasm` 1.1.0, `dist/gs.js` and `dist/gs.wasm`) | Making PDF/A copies; its built-in sRGB colour profile is the one written into them | AGPL-3.0 | `licenses/ghostscript-LICENSE.txt` |
| [fontkit](https://github.com/foliojs/fontkit), Devon Govett, in the [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) build by Andrew Dillon | @pdf-lib/fontkit 1.1.1 (`dist/fontkit.umd.min.js`) | Putting the Korean font into PDFs made from HWP files | MIT | `licenses/fontkit-LICENSE.txt` |
| [Noto Sans KR](https://github.com/notofonts/noto-cjk), Google | Google Fonts variable release, cut down as described below | Korean text in PDFs made from HWP files | SIL Open Font License 1.1 | `licenses/noto-sans-kr-OFL.txt` |
| [Bricolage Grotesque](https://github.com/ateliertriay/bricolage), the Bricolage Grotesque Project Authors | Google Fonts release, commit `ba5b6e57`, cut down as described below | Headings on the site | SIL Open Font License 1.1 | `licenses/bricolage-grotesque-OFL.txt` |
| [Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next), the Atkinson Hyperlegible Next Project Authors | Google Fonts release, commit `ba5b6e57`, cut down as described below | All other text on the site | SIL Open Font License 1.1 | `licenses/atkinson-hyperlegible-next-OFL.txt` |
| [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) (`qrcode-generator`), Kazuhiko Arase | 1.4.4 (`qrcode.js`) | Making QR codes | MIT | `licenses/qrcode-generator-LICENSE.txt` |

PDF.js ships three image and colour decoders, which are bundled as well:

| Decoder | Used for | Licence text |
|---|---|---|
| JBIG2 decoder (from PDFium) | Scanned black-and-white pages | `licenses/pdfjs-wasm-LICENSE_JBIG2.txt`, `licenses/pdfjs-wasm-LICENSE_PDFJS_JBIG2.txt` |
| OpenJPEG | JPEG 2000 pictures | `licenses/pdfjs-wasm-LICENSE_OPENJPEG.txt`, `licenses/pdfjs-wasm-LICENSE_PDFJS_OPENJPEG.txt` |
| qcms | Colour profiles | `licenses/pdfjs-wasm-LICENSE_QCMS.txt`, `licenses/pdfjs-wasm-LICENSE_PDFJS_QCMS.txt` |

The PptxGenJS bundle contains its own copy of JSZip 3.10.1, under the same licence as above.

UTIF.js, ag-psd and pako are joined into one minified file, `source/vendor/img/imgdec.min.js`, with esbuild 0.24.2 and no other changes. To make it again, install the versions above from npm and bundle this entry file with `esbuild entry.js --bundle --minify --format=iife --platform=browser --target=es2020 --legal-comments=none`:

```js
import pako from "pako";
self.pako = pako;
const UTIF = require("utif");
import { readPsd } from "ag-psd";
self.imgDecoders = { UTIF, readPsd };
```

The two site typefaces (`source/vendor/fonts/`) are cut down with fontTools: Bricolage Grotesque to weights 600 to 800 at optical size 48 and width 86, Atkinson Hyperlegible Next to weights 400 to 700, both to Latin letters, figures and common punctuation. Neither licence reserves a font name. They are used only to draw the site, never put into a visitor's document.

libheif is kept as its own unchanged files (`source/vendor/img/libheif.js` and `libheif.wasm`) so it can be swapped for another build of the same version, as the LGPL allows.

### Ghostscript

The PDF/A converter is the prebuilt Ghostscript 10.06.0 from `@okathira/ghostpdl-wasm` 1.1.0, the newest release of that package when this was written. It is not rebuilt here, so Ghostscript fixes released after 10.06.0 are not in it until that package publishes a newer build. `source/build.py` checks both files against these SHA-256 digests and stops if either differs:

- `gs.js`: `5e7e3b3dfc7afc5e60de8dd6dab66145c75afb74f7d671f711f390b3bb69c6d0`
- `gs.wasm`: `e8aaf3af75da65fe0af8d49b30fa717e4ff13eedbbdc0cdd5700f54fb8f667e6`

It runs in its own worker on files you choose, is stopped after 20 minutes or when you press Stop, and Screenside does not check that its output conforms to PDF/A. Check files that must conform with a validator such as veraPDF.

### The Korean font

`source/vendor/kr/NotoSansKR-Regular.ttf` and `NotoSansKR-Bold.ttf` are made from the Noto Sans KR variable font with fontTools: pinned to weight 400 and 700 (`fontTools.varLib.instancer`), then cut down with `pyftsubset` to Hangul syllables and jamo, Latin, Greek, Cyrillic, kana, punctuation, currency, maths, arrows, box drawing, units such as ㎡ and other common symbols, plus about 4,900 common Hanja in the regular weight only. Both are saved with their glyphs padded to 4 bytes (`font["glyf"].padding = 4`), because fontkit misreads glyphs that are not. The result is still licensed under the SIL Open Font License; nothing else is changed.

### HWP

The HWP reader was written by following Hancom's published format documents. Hancom asks for this line: 본 제품은 한글과컴퓨터의 한/글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다. (This product was developed with reference to the public HWP file format documents of Hancom Inc.)

To get the original, unminified source of any library, install the listed version from npm or follow the link in the table.

## Text recognition

| Component | Version | Used for | Licence | Licence text |
|---|---|---|---|---|
| [Tesseract.js](https://github.com/naptha/tesseract.js) | 7.0.0 | Runs text recognition in the browser | Apache-2.0 | `licenses/tesseract.js-LICENSE.md` |
| [tesseract.js-core](https://github.com/naptha/tesseract.js-core) | 7.0.0 | The Tesseract engine compiled for browsers (the `simd-lstm` build) | Apache-2.0 | `licenses/tesseract.js-core-LICENSE.txt` |
| [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) English and French models | converted, see below | The language data the engine reads with | Apache-2.0 | same text as the Tesseract.js licence |

The Tesseract.js worker file also contains small libraries under MIT and BSD licences. Their notices are in `licenses/tesseract.js-worker-bundled-notices.txt`.

### The change made to the language models

The English and French models in `source/vendor/ocr/` started as the `tessdata_best` files. They were converted to Tesseract's compact integer form with its own tool, `combine_tessdata -c`, then compressed with gzip. This shrinks them to about a fifth of their size so the whole site fits in one file. On eight deliberately difficult test pages, the converted models reproduced the same share of words as the originals, to within one percentage point.

### The one change made to Tesseract.js

`source/vendor/ocr/worker.min.js` is the original, unmodified file. When the pages are built, `source/build.py` changes one token in the copy it embeds:

- **What:** in the start-up routine, `t.data` becomes `t.code`.
- **Why:** when language data is handed to the engine directly, instead of being downloaded, Tesseract.js 7.0.0 reads the language code from the wrong field and fails to start. Handing the data over directly is what lets Screenside run with every outgoing connection blocked.
- **Where:** the `lib_bytes` function in `source/build.py`, which refuses to build if the file is not the expected one.
