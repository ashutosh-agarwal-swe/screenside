/* ---------- text and developer tools: type or paste, and the result updates as you go ---------- */
function textTool(def) {
  const inputs =
    def.inputs || (def.noInput ? [] : [{ id: "in", label: def.inLabel || "Text", placeholder: def.placeholder || "Type or paste here" }]);
  return tool({ accept: [], ...def, page: (TV) => textPage(def, inputs, TV) });
}
const copyText = async (s) => {
  try {
    await navigator.clipboard.writeText(s);
    toast("Copied.");
  } catch {
    toast("Copy was blocked. Select the text and copy it by hand.");
  }
};
const copyBtn = (s) => h("button", { class: "btn small", html: ic("copy") + "Copy", onclick: () => copyText(s) });
const kv = (rows) =>
  h(
    "table",
    { class: "kv" },
    rows.filter(Boolean).map(([k, v, copy]) => h("tr", {}, h("th", {}, k), h("td", {}, v), copy ? h("td", {}, copyBtn(String(v))) : null)),
  );
const lines = (s) => s.split(/\r?\n/);
function textPage(def, inputs, TV) {
  TV.x.v ??= Object.fromEntries(inputs.map((i) => [i.id, ""]));
  const out = h("textarea", { class: "uout", readonly: true, "aria-label": "Result", spellcheck: false });
  const extra = h("div", { class: "uextra" }),
    status = h("span", { class: "status", role: "status" });
  const copyB = h("button", { class: "btn", html: ic("copy") + "Copy result", onclick: () => copyText(out.value) });
  const dlB = h("button", {
    class: "btn",
    html: ic("down") + "Download",
    onclick: () =>
      tryDownload(
        (def.outName || def.id) + "." + (typeof def.ext === "function" ? def.ext(TV.opts) : def.ext || "txt"),
        new Blob([out.value], { type: "text/plain" }),
      ),
  });
  let seq = 0,
    timer;
  const update = async () => {
    const my = ++seq;
    let r;
    try {
      r = await def.fn(TV.x.v, TV.opts, TV);
    } catch (e) {
      if (my !== seq) return;
      status.className = "status err";
      status.textContent = e.message;
      out.value = "";
      extra.replaceChildren();
      return;
    }
    if (my !== seq) return;
    r = typeof r === "string" ? { text: r } : r || {};
    status.className = "status";
    status.textContent = r.note || "";
    out.value = r.text ?? "";
    out.hidden = copyB.hidden = dlB.hidden = r.text == null;
    extra.replaceChildren(...[].concat(r.el || []).filter(Boolean));
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(update, 120);
  };
  const opts = (def.options || []).filter((o) => !o.show || o.show(TV.opts, TV));
  const fileIn = h("input", {
    type: "file",
    hidden: true,
    onchange: async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (def.onFile) return def.onFile(f, TV, update);
      TV.x.v[inputs[0].id] = await f.text();
      drawBench();
    },
  });
  const boxes = inputs.map((i, k) =>
    h(
      "div",
      { class: "field wide" },
      h("label", { for: "u-" + i.id }, i.label),
      h("textarea", {
        id: "u-" + i.id,
        class: "uin",
        placeholder: i.placeholder || "Type or paste here",
        spellcheck: false,
        value: TV.x.v[i.id] ?? "",
        oninput: (e) => {
          TV.x.v[i.id] = e.target.value;
          later();
        },
      }),
    ),
  );
  const options =
    opts.length > 0 &&
    h("div", { class: "panel", oninput: later, onchange: later }, h("h2", {}, "Options"), h("div", { class: "fields" }, opts.map(fieldEl)));
  const source =
    inputs.length > 0 &&
    h(
      "div",
      { class: "panel" },
      h("div", { class: "uins", style: { "--n": inputs.length } }, boxes),
      h(
        "div",
        { class: "runrow" },
        h("button", {
          class: "btn",
          html: ic("plus") + (def.fileLabel || "Open a file"),
          onclick: () => {
            fileIn.value = "";
            fileIn.click();
          },
        }),
        fileIn,
        h(
          "button",
          {
            class: "btn",
            onclick: () => {
              for (const i of inputs) TV.x.v[i.id] = "";
              drawBench();
            },
          },
          "Clear",
        ),
      ),
    );
  const result = h(
    "div",
    { class: "panel res" },
    h("h2", {}, "Result"),
    status,
    extra,
    out,
    h(
      "div",
      { class: "runrow" },
      copyB,
      dlB,
      def.noInput && h("button", { class: "btn primary", onclick: update }, def.again || "Make new ones"),
    ),
  );
  update();
  /* what goes in, how to change it, what comes out: in that order for reading and for the keyboard, with the result alongside on a wide screen */
  return h("div", { class: "io" + (inputs.length === 1 ? " two" : "") }, h("div", {}, source, options), h("div", {}, result));
}

/* ---------- text ---------- */
const wordsOf = (s) =>
  s
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const noAccents = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "");
/* letters that are not a plain letter plus an accent, as they are usually written in A to Z */
const AZ = { œ: "oe", æ: "ae", ß: "ss", ł: "l", ø: "o", đ: "d", ð: "d", þ: "th", ħ: "h", ı: "i", ŋ: "ng" };
const toAz = (s) =>
  noAccents(s).replace(/[œæßłøđðþħıŋ]/giu, (c) => {
    const low = c.toLowerCase(),
      az = AZ[low];
    return az === undefined ? c : c === low ? az : az[0].toUpperCase() + az.slice(1);
  });
const cap = (w) => w.charAt(0).toLocaleUpperCase() + w.slice(1).toLocaleLowerCase();
const CASES = {
  upper: ["UPPER CASE", (s) => s.toLocaleUpperCase()],
  lower: ["lower case", (s) => s.toLocaleLowerCase()],
  title: ["Title Case", (s) => s.toLocaleLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase())],
  sentence: ["Sentence case", (s) => s.toLocaleLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase())],
  camel: [
    "camelCase",
    (s) =>
      wordsOf(s)
        .map((w, i) => (i ? cap(w) : w.toLocaleLowerCase()))
        .join(""),
  ],
  pascal: ["PascalCase", (s) => wordsOf(s).map(cap).join("")],
  snake: ["snake_case", (s) => wordsOf(s).join("_").toLocaleLowerCase()],
  constant: ["CONSTANT_CASE", (s) => wordsOf(s).join("_").toLocaleUpperCase()],
  kebab: ["kebab-case", (s) => wordsOf(s).join("-").toLocaleLowerCase()],
  dot: ["dot.case", (s) => wordsOf(s).join(".").toLocaleLowerCase()],
  slug: ["url-slug", (s) => wordsOf(toAz(s)).join("-").toLowerCase()],
  alt: [
    "aLtErNaTiNg",
    (s) => {
      let k = 0;
      return [...s].map((c) => (/\p{L}/u.test(c) ? (k++ % 2 ? c.toLocaleUpperCase() : c.toLocaleLowerCase()) : c)).join("");
    },
  ],
  inverse: ["iNVERSE", (s) => [...s].map((c) => (c === c.toLocaleUpperCase() ? c.toLocaleLowerCase() : c.toLocaleUpperCase())).join("")],
};
textTool({
  id: "case",
  name: "Change Case",
  cat: "text",
  icon: "text",
  keys: "upper lower title sentence camel pascal snake kebab constant slug",
  desc: "Upper, lower, title or sentence case, or camelCase, snake_case, kebab-case and URL slugs for code.",
  options: [{ id: "mode", label: "Change to", type: "select", default: "title", choices: Object.entries(CASES).map(([k, [l]]) => [k, l]) }],
  fn: ({ in: s }, o) => {
    const f = CASES[o.mode][1];
    return ["upper", "lower", "title", "sentence", "alt", "inverse"].includes(o.mode) ? f(s) : lines(s).map(f).join("\n");
  },
});

const HAN = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]/u,
  WORDS = (() => {
    const east = HAN.source,
      rest = `(?:(?!${east})[\\p{L}\\p{M}\\p{N}'’-])*`;
    return new RegExp(`\\p{N}+(?:[.,:'\u00a0\u202f]\\p{N}+)+${rest}|${east}\\p{M}*|(?!${east})[\\p{L}\\p{N}]${rest}`, "gu");
  })();
const syllables = (w) => {
  w = w.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  return Math.max(1, (w.match(/[aeiouy]{1,2}/g) || []).length);
};
textTool({
  id: "word-count",
  name: "Word Counter",
  cat: "text",
  icon: "hash",
  keys: "characters letters sentences reading time readability frequency",
  desc: "Count words, characters, sentences and paragraphs, with reading time, readability and the most used words.",
  fn: ({ in: s }) => {
    /* a number with its separators is one word. Chinese and Japanese are written without spaces, and as in word processors each character counts. */
    const words = s.match(WORDS) || [],
      cjk = HAN.test(s),
      sentences = s.split(/[.!?…]+(?:\s|$)|[。！？｡]+/u).filter((x) => /[\p{L}\p{N}]/u.test(x)).length;
    const freq = new Map();
    for (const w of words)
      if (w.length > 2) {
        const k = w.toLocaleLowerCase();
        freq.set(k, (freq.get(k) || 0) + 1);
      }
    const syl = words.reduce((n, w) => n + syllables(w), 0),
      fre = !cjk && words.length && sentences ? 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syl / words.length) : null;
    const mins = (n) => (n < 1 ? "under a minute" : `${Math.round(n)} min`);
    return {
      el: [
        kv([
          ["Words", words.length.toLocaleString()],
          ["Characters", [...s].length.toLocaleString()],
          ["Characters without spaces", [...s.replace(/\s/g, "")].length.toLocaleString()],
          ["Sentences", sentences.toLocaleString()],
          [
            "Paragraphs",
            s
              .split(/\n\s*\n/)
              .filter((p) => p.trim())
              .length.toLocaleString(),
          ],
          ["Lines", (s ? lines(s).length : 0).toLocaleString()],
          ["Reading time", mins(words.length / 238)],
          ["Speaking time", mins(words.length / 150)],
          fre != null && [
            "Readability (Flesch, English)",
            `${Math.round(fre)}: ${fre >= 80 ? "easy" : fre >= 60 ? "plain English" : fre >= 40 ? "fairly hard" : "hard"}`,
          ],
        ]),
        freq.size &&
          h(
            "div",
            { class: "chk" },
            h("h3", {}, "Most used words"),
            h(
              "p",
              {},
              [...freq]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 12)
                .map(([w, n]) => `${w} (${n})`)
                .join(", "),
            ),
          ),
      ],
    };
  },
});

/* the first number in a line. A - after a letter or digit joins words (item-10), and thousands may be grouped: 1,000 in English, 1 000 and 3,5 in French */
function firstNumber(l, french = document.documentElement.lang === "fr-CA") {
  const m = l.match(
    french
      ? /(?<![\p{L}\p{N}])[-−]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)|\d+)(?:[.,]\d+)?|\d+(?:[.,]\d+)?/u
      : /(?<![\p{L}\p{N}])[-−]?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?/u,
  );
  if (!m) return null;
  const t = m[0].replace("−", "-").replace(/[\s\u00a0\u202f]/g, "");
  return +(french ? t.replace(",", ".") : t.replaceAll(",", ""));
}
textTool({
  id: "sort-lines",
  name: "Sort Lines",
  cat: "text",
  icon: "bar",
  keys: "alphabetical order shuffle randomize reverse unique",
  desc: "Put lines in alphabetical or number order, by length, reversed or shuffled, and drop duplicates.",
  options: [
    {
      id: "order",
      label: "Order",
      type: "select",
      default: "az",
      choices: [
        ["az", "A to Z"],
        ["za", "Z to A"],
        ["num", "Smallest number first"],
        ["numd", "Largest number first"],
        ["len", "Shortest first"],
        ["lend", "Longest first"],
        ["rev", "Reverse current order"],
        ["shuf", "Shuffle"],
      ],
    },
    { id: "icase", label: "Ignore upper and lower case", type: "check", default: true },
    { id: "uniq", label: "Remove duplicate lines", type: "check", default: false },
    { id: "empty", label: "Remove empty lines", type: "check", default: true },
  ],
  fn: ({ in: s }, o) => {
    let L = lines(s);
    if (o.empty) L = L.filter((l) => l.trim());
    if (o.uniq) {
      const seen = new Set();
      L = L.filter((l) => {
        const k = o.icase ? l.toLocaleLowerCase() : l;
        return !seen.has(k) && seen.add(k);
      });
    }
    const col = new Intl.Collator(undefined, { numeric: true, sensitivity: o.icase ? "base" : "variant" }),
      num = (l) => firstNumber(l) ?? Infinity;
    const sorters = {
      az: (a, b) => col.compare(a, b),
      za: (a, b) => col.compare(b, a),
      num: (a, b) => num(a) - num(b),
      numd: (a, b) => num(b) - num(a),
      len: (a, b) => a.length - b.length,
      lend: (a, b) => b.length - a.length,
    };
    if (sorters[o.order]) L.sort(sorters[o.order]);
    else if (o.order === "rev") L.reverse();
    else
      for (let i = L.length - 1; i > 0; i--) {
        const j = randInt(i + 1);
        [L[i], L[j]] = [L[j], L[i]];
      }
    return { text: L.join("\n"), note: plural(L.length, "line") };
  },
});

/* Two invisible characters do a job: U+200D holds family and job emoji together, and both it and U+200C shape words in Persian, Hindi and others */
const joins = (c, s, at) => {
  if (c !== "\u200C" && c !== "\u200D") return false;
  const a = s.slice(Math.max(0, at - 2), at),
    b = String.fromCodePoint(s.codePointAt(at + 1) || 0),
    letter = /^[\p{L}\p{M}]$/u,
    west = /[\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}]/u;
  if (c === "\u200D" && /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]$/u.test(a) && /\p{Extended_Pictographic}/u.test(b))
    return true;
  return letter.test(a.slice(-1)) && !west.test(a.slice(-1)) && letter.test(b) && !west.test(b);
};
/* The text of some HTML as a page would show it: blocks and <br> start a new line, cells are kept apart, and <b> or <span> inside a word adds nothing */
const BLOCK_TAGS = new Set(
  "address article aside blockquote body dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol option p pre section summary table tr ul".split(
    " ",
  ),
);
function withoutTags(html) {
  let out = "";
  const newLine = () => {
    if (out && !/\n[ \t]*$/.test(out)) out += "\n";
  };
  const walk = (n) => {
    for (const k of n.childNodes) {
      if (k.nodeType === 3) {
        /* the line breaks between two blocks are only how the code is laid out */
        if (/\S/.test(k.nodeValue) || !(k.nodeValue.includes("\n") && (!out || /\n[ \t]*$/.test(out)))) out += k.nodeValue;
        continue;
      }
      const tag = k.nodeType === 1 ? k.localName : "";
      if (!tag || tag === "script" || tag === "style") continue;
      if (tag === "br") {
        out += "\n";
        continue;
      }
      const block = BLOCK_TAGS.has(tag);
      if (block) newLine();
      if ((tag === "td" || tag === "th") && k.previousElementSibling) out += " ";
      walk(k);
      if (block) newLine();
    }
  };
  walk(new DOMParser().parseFromString(html, "text/html").body);
  return out.replace(/\n$/, "");
}
textTool({
  id: "clean-text",
  name: "Clean Up Text",
  cat: "text",
  icon: "white",
  keys: "remove spaces line breaks duplicates html tags accents smart quotes trim",
  desc: "Remove extra spaces, empty or repeated lines, line breaks, HTML tags, accents and curly quotes.",
  options: [
    ["trim", "Trim spaces at the start and end of lines", true],
    ["spaces", "Turn runs of spaces into one", true],
    ["empty", "Remove empty lines", false],
    ["dupes", "Remove repeated lines", false],
    ["join", "Remove line breaks (join into one paragraph)", false],
    ["tags", "Remove HTML tags", false],
    ["quotes", "Make curly quotes and dashes plain", false],
    ["accents", "Remove accents (é becomes e)", false],
    ["nonprint", "Remove invisible characters", true],
  ].map(([id, label, d]) => ({ id, label, type: "check", default: d, wide: true })),
  fn: ({ in: s }, o) => {
    if (o.tags) s = withoutTags(s);
    if (o.nonprint) s = s.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, (c, at) => (joins(c, s, at) ? c : ""));
    if (o.quotes)
      s = s
        .replace(/[‘’‚‛]/g, "'")
        .replace(/[“”„‟]/g, '"')
        .replace(/[–—]/g, "-")
        .replace(/…/g, "...")
        .replace(/\u00A0/g, " ");
    if (o.accents) s = noAccents(s);
    let L = lines(s);
    if (o.spaces) L = L.map((l) => l.replace(/[ \t\u00A0]+/g, " "));
    if (o.trim) L = L.map((l) => l.trim());
    if (o.empty) L = L.filter((l) => l.trim());
    if (o.dupes) {
      const seen = new Set();
      L = L.filter((l) => !l.trim() || (!seen.has(l) && seen.add(l)));
    }
    return o.join
      ? L.filter((l) => l.trim())
          .join(" ")
          .replace(/ {2,}/g, " ")
      : L.join("\n");
  },
});

const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/* Patterns are written by the user, and a badly written one can take minutes (nested repeats like (a+)+).
   They run in a worker that is stopped after REGEX_MS, so the page never freezes. regexTask must use nothing from outside itself. */
const REGEX_MS = 2000,
  REGEX_MAX = 5000;
function regexTask({ kind, src, flags, s, rep, literal, max }) {
  const re = new RegExp(src, flags);
  if (kind === "replace") {
    const ncap = new RegExp(src + "|", flags.replace(/[gy]/g, "")).exec("").length - 1;
    let n = 0;
    const text = s.replace(re, (...a) => {
      n++;
      if (literal) return rep;
      const m = a[0],
        caps = a.slice(1, 1 + ncap),
        at = a[1 + ncap],
        groups = a[3 + ncap];
      /* the same substitutions as String.prototype.replace: $$ $& $` $' $1-$99 $<name>; and \n \t \\, since the box holds only one line */
      return rep.replace(/\$(\$|&|`|'|\d\d?|<([^>]*)>)|\\([nt\\])/g, (t, k, name, code) => {
        if (code) return { n: "\n", t: "\t", "\\": "\\" }[code];
        if (k === "$") return "$";
        if (k === "&") return m;
        if (k === "`") return s.slice(0, at);
        if (k === "'") return s.slice(at + m.length);
        if (name !== undefined) return groups ? (groups[name] ?? "") : t;
        if (k.length === 2 && +k >= 1 && +k <= ncap) return caps[+k - 1] ?? "";
        if (+k[0] >= 1 && +k[0] <= ncap) return (caps[+k[0] - 1] ?? "") + k.slice(1);
        return t;
      });
    });
    return { text, n };
  }
  const ms = [];
  let more = false;
  for (const m of s.matchAll(re)) {
    if (ms.length === max) {
      more = true;
      break;
    }
    ms.push({ index: m.index, text: m[0], caps: m.slice(1), groups: m.groups ? { ...m.groups } : null });
  }
  return { ms, more };
}
const REGEX_WORKER = `onmessage = e => { try { postMessage({ ok: true, r: (${regexTask})(e.data) }); } catch (err) { postMessage({ ok: false, msg: String(err && err.message || err) }); } };`;
let regexJob = null;
function runRegex(job) {
  regexJob?.cancel();
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(new Blob([REGEX_WORKER], { type: "text/javascript" })),
      w = new Worker(url);
    const me = {},
      end = () => {
        clearTimeout(timer);
        w.terminate();
        URL.revokeObjectURL(url);
        if (regexJob === me) regexJob = null;
      };
    me.cancel = () => {
      end();
      rej(Object.assign(new Error("Replaced by a newer run."), { stale: true }));
    };
    const timer = setTimeout(() => {
      end();
      rej(
        new Error(
          `This pattern took more than ${REGEX_MS / 1000} seconds on this text, so it was stopped. Patterns with nested repeats such as (a+)+ can run for ever; try a simpler one.`,
        ),
      );
    }, REGEX_MS);
    w.onmessage = ({ data }) => {
      end();
      data.ok ? res(data.r) : rej(new Error(data.msg));
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      end();
      rej(new Error("The pattern could not run: " + (e.message || "unknown error")));
    };
    regexJob = me;
    w.postMessage(job);
  });
}
textTool({
  id: "find-replace",
  name: "Find and Replace",
  cat: "text",
  icon: "zoom",
  keys: "search substitute regex",
  desc: "Replace every match of a word or pattern, with options for whole words, upper and lower case, and regular expressions.",
  options: [
    { id: "find", label: "Find", type: "text", default: "" },
    {
      id: "rep",
      label: "Replace with",
      type: "text",
      default: "",
      hint: "With regular expressions, $1 puts back the first group, $& the whole match, $$ a dollar sign, \\n a line break and \\t a tab.",
    },
    { id: "icase", label: "Ignore upper and lower case", type: "check", default: true },
    { id: "whole", label: "Whole words only", type: "check", default: false },
    { id: "regex", label: "Regular expression", type: "check", default: false, hint: "^ and $ match the start and end of every line." },
  ],
  fn: async ({ in: s }, o) => {
    if (!o.find) return { text: s, note: "Write what to find." };
    let src = o.regex ? o.find : reEscape(o.find);
    if (o.whole) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
    const flags = "gu" + (o.regex ? "m" : "") + (o.icase ? "i" : "");
    try {
      new RegExp(src, flags);
    } catch (e) {
      throw new Error("That pattern is not valid: " + e.message);
    }
    const { text, n } = await runRegex({ kind: "replace", src, flags, s, rep: o.rep, literal: !o.regex });
    return { text, note: `Replaced ${plural(n, "match")}`.replace("matchs", "matches") };
  },
});

textTool({
  id: "text-diff",
  name: "Compare Text",
  cat: "text",
  icon: "cmp",
  keys: "diff difference changes",
  desc: "Paste two versions and see what was added and removed, by line, word or letter.",
  inputs: [
    { id: "a", label: "Original" },
    { id: "b", label: "Changed" },
  ],
  options: [
    {
      id: "by",
      label: "Compare by",
      type: "select",
      default: "words",
      choices: [
        ["lines", "Lines"],
        ["words", "Words"],
        ["chars", "Letters"],
      ],
    },
  ],
  fn: ({ a = "", b = "" }, o) => {
    const tok = (s) => (o.by === "lines" ? s.split(/(?<=\n)/) : o.by === "words" ? s.split(/(\s+)/).filter(Boolean) : [...s]);
    const A = tok(a),
      B = tok(b),
      ids = new Map(),
      id = (t) => {
        let v = ids.get(t);
        if (v == null) ids.set(t, (v = ids.size));
        return v;
      };
    const budget = { n: 3e7 },
      ka = A.map(id),
      kb = B.map(id);
    let m = seqMatch(ka, kb, budget);
    if (budget.n < 0) m = anchoredMatch(ka, kb);
    const segs = [],
      push = (k, t) => {
        const l = segs[segs.length - 1];
        if (l && l[0] === k) l[1] += t;
        else segs.push([k, t]);
      };
    let i = 0,
      j = 0;
    for (const [x, y] of [...m, [A.length, B.length]]) {
      while (i < x) push("d", A[i++]);
      while (j < y) push("i", B[j++]);
      if (x < A.length) {
        push("s", A[i++]);
        j++;
      }
    }
    const add = segs.filter((s) => s[0] === "i").length,
      del = segs.filter((s) => s[0] === "d").length;
    return {
      note: a === b ? "The two texts are the same." : `${plural(add, "addition")}, ${plural(del, "removal")}`,
      el: h(
        "div",
        { class: "textout" },
        segs.map(([k, t]) => (k === "s" ? t : h(k === "i" ? "ins" : "del", { class: k === "i" ? "dins" : "ddel" }, t))),
      ),
      text:
        o.by === "lines"
          ? segs
              .flatMap(([k, t]) =>
                t
                  .replace(/\n$/, "")
                  .split("\n")
                  .map((l) => ({ s: "  ", i: "+ ", d: "- " })[k] + l),
              )
              .join("\n")
          : undefined,
    };
  },
});

const LOREM =
  "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum".split(
    " ",
  );
const randInt = (n) => {
  const a = new Uint32Array(1),
    lim = Math.floor(2 ** 32 / n) * n;
  do crypto.getRandomValues(a);
  while (a[0] >= lim);
  return a[0] % n;
};
textTool({
  id: "lorem",
  name: "Lorem Ipsum",
  cat: "text",
  icon: "text",
  noInput: true,
  keys: "placeholder dummy filler text generator",
  desc: "Make placeholder text: paragraphs, sentences or words.",
  options: [
    {
      id: "kind",
      label: "Make",
      type: "select",
      default: "p",
      choices: [
        ["p", "Paragraphs"],
        ["s", "Sentences"],
        ["w", "Words"],
      ],
    },
    { id: "n", label: "How many", type: "number", default: 3, min: 1, max: 500 },
    { id: "classic", label: 'Start with "Lorem ipsum dolor sit amet"', type: "check", default: true },
  ],
  fn: (v, o) => {
    const n = Math.min(500, Math.max(1, Math.floor(o.n) || 1)),
      word = () => LOREM[randInt(LOREM.length)];
    const sentence = () => {
      const w = Array.from({ length: 7 + randInt(9) }, word);
      if (w.length > 9) w[4 + randInt(3)] += ",";
      return cap(w.join(" ")) + ".";
    };
    let out =
      o.kind === "w"
        ? Array.from({ length: n }, word).join(" ")
        : o.kind === "s"
          ? Array.from({ length: n }, sentence).join(" ")
          : Array.from({ length: n }, () => Array.from({ length: 4 + randInt(4) }, sentence).join(" ")).join("\n\n");
    if (o.classic)
      out =
        o.kind === "w"
          ? ["lorem", "ipsum", "dolor", "sit", "amet"].slice(0, n).concat(out.split(" ").slice(5)).join(" ")
          : "Lorem ipsum dolor sit amet, consectetur adipiscing elit. " +
            out
              .split(/(?<=\.) /)
              .slice(1)
              .join(" ")
              .replace(/^\s*/, "");
    return out;
  },
});

const FLIP = Object.fromEntries(
  [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?'\"()[]{}<>&_;"].map((c, i) => [
    c,
    [..."ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz∀ꓭƆꓷƎℲ⅁HIſꓘ⅂WNOԀꝹꓤSꓕՈΛMX⅄Z0⇂ᄅƐㄣϛ9ㄥ86˙'¡¿,„)(][}{><⅋‾؛"][i],
  ]),
);
const graphemes = (s) => (typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter().segment(s)].map((x) => x.segment) : [...s]);
textTool({
  id: "reverse-text",
  name: "Reverse Text",
  cat: "text",
  icon: "swap",
  keys: "backwards upside down flip mirror",
  desc: "Write text backwards, reverse the order of words or lines, or turn it upside down.",
  options: [
    {
      id: "mode",
      label: "Reverse",
      type: "select",
      default: "chars",
      choices: [
        ["chars", "Letters"],
        ["words", "Words on each line"],
        ["lines", "Order of lines"],
        ["flip", "Upside down"],
      ],
    },
  ],
  fn: ({ in: s }, o) =>
    o.mode === "chars"
      ? lines(s)
          .map((l) => graphemes(l).reverse().join(""))
          .join("\n")
      : o.mode === "words"
        ? lines(s)
            .map((l) => l.split(/(\s+)/).reverse().join(""))
            .join("\n")
        : o.mode === "lines"
          ? lines(s).reverse().join("\n")
          : lines(s)
              .reverse()
              .map((l) =>
                graphemes(l)
                  .reverse()
                  .map((c) => FLIP[c] ?? c)
                  .join(""),
              )
              .join("\n"),
});

textTool({
  id: "line-tools",
  name: "Add to Lines",
  cat: "text",
  icon: "bar",
  keys: "prefix suffix number lines wrap bullets",
  desc: "Number each line, add text before or after it, or wrap long lines at a set width.",
  options: [
    { id: "pre", label: "Before each line", type: "text", default: "" },
    { id: "suf", label: "After each line", type: "text", default: "" },
    { id: "num", label: "Number the lines", type: "check", default: false },
    { id: "start", label: "First number", type: "number", default: 1, show: (o) => o.num },
    { id: "sep", label: "After the number", type: "text", default: ". ", show: (o) => o.num },
    { id: "skip", label: "Leave empty lines alone", type: "check", default: true },
    { id: "wrap", label: "Wrap lines longer than (letters)", type: "number", default: 0, hint: "0 means don't wrap." },
  ],
  fn: ({ in: s }, o) => {
    let L = lines(s);
    const W = Math.floor(o.wrap) || 0;
    if (W > 0)
      L = L.flatMap((l) => {
        const out = [];
        let cur = "";
        for (const w of l.split(/ +/)) {
          if (cur && (cur + " " + w).length > W) {
            out.push(cur);
            cur = w;
          } else cur = cur ? cur + " " + w : w;
        }
        out.push(cur);
        return out;
      });
    let n = Math.floor(o.start) || 0;
    return L.map((l) => (o.skip && !l.trim() ? l : (o.num ? `${n++}${o.sep}` : "") + o.pre + l + o.suf)).join("\n");
  },
});

const STYLES = (() => {
  const seq =
    (A, a, d, ex = {}) =>
    (c) => {
      if (ex[c]) return String.fromCodePoint(ex[c]);
      const k = c.charCodeAt(0);
      return k >= 65 && k <= 90 && A
        ? String.fromCodePoint(A + k - 65)
        : k >= 97 && k <= 122 && a
          ? String.fromCodePoint(a + k - 97)
          : k >= 48 && k <= 57 && d
            ? String.fromCodePoint(d + k - 48)
            : c;
    };
  const sc = "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ";
  return [
    ["Bold", seq(0x1d400, 0x1d41a, 0x1d7ce)],
    ["Italic", seq(0x1d434, 0x1d44e, 0, { h: 0x210e })],
    ["Bold italic", seq(0x1d468, 0x1d482, 0)],
    [
      "Script",
      seq(0x1d49c, 0x1d4b6, 0, {
        B: 0x212c,
        E: 0x2130,
        F: 0x2131,
        H: 0x210b,
        I: 0x2110,
        L: 0x2112,
        M: 0x2133,
        R: 0x211b,
        e: 0x212f,
        g: 0x210a,
        o: 0x2134,
      }),
    ],
    ["Bold script", seq(0x1d4d0, 0x1d4ea, 0)],
    ["Gothic", seq(0x1d504, 0x1d51e, 0, { C: 0x212d, H: 0x210c, I: 0x2111, R: 0x211c, Z: 0x2128 })],
    ["Double-struck", seq(0x1d538, 0x1d552, 0x1d7d8, { C: 0x2102, H: 0x210d, N: 0x2115, P: 0x2119, Q: 0x211a, R: 0x211d, Z: 0x2124 })],
    ["Sans bold", seq(0x1d5d4, 0x1d5ee, 0x1d7ec)],
    ["Sans italic", seq(0x1d608, 0x1d622, 0)],
    ["Monospace", seq(0x1d670, 0x1d68a, 0x1d7f6)],
    [
      "Circled",
      seq(0x24b6, 0x24d0, 0, {
        0: 0x24ea,
        1: 0x2460,
        2: 0x2461,
        3: 0x2462,
        4: 0x2463,
        5: 0x2464,
        6: 0x2465,
        7: 0x2466,
        8: 0x2467,
        9: 0x2468,
      }),
    ],
    ["Wide", (c) => (c === " " ? "\u3000" : c > " " && c <= "~" ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)],
    ["Small capitals", (c) => (/[a-z]/.test(c) ? sc[c.charCodeAt(0) - 97] : c)],
    ["Struck through", (c) => (c === "\n" ? c : c + "\u0336")],
    ["Underlined", (c) => (c === "\n" ? c : c + "\u0332")],
  ];
})();
textTool({
  id: "fancy-text",
  name: "Fancy Text",
  cat: "text",
  icon: "text",
  keys: "unicode bold italic font generator instagram bio",
  desc: "Turn plain letters into bold, italic, script, gothic and other Unicode styles you can paste anywhere.",
  note: "These are special Unicode characters, not fonts. Screen readers may read them letter by letter, so avoid them for important text.",
  fn: ({ in: s }) => {
    const t = s || "Screenside";
    return { el: kv(STYLES.map(([n, f]) => [n, [...t].map(f).join(""), true])) };
  },
});

const MORSE = {
  a: ".-",
  b: "-...",
  c: "-.-.",
  d: "-..",
  e: ".",
  f: "..-.",
  g: "--.",
  h: "....",
  i: "..",
  j: ".---",
  k: "-.-",
  l: ".-..",
  m: "--",
  n: "-.",
  o: "---",
  p: ".--.",
  q: "--.-",
  r: ".-.",
  s: "...",
  t: "-",
  u: "..-",
  v: "...-",
  w: ".--",
  x: "-..-",
  y: "-.--",
  z: "--..",
  0: "-----",
  1: ".----",
  2: "..---",
  3: "...--",
  4: "....-",
  5: ".....",
  6: "-....",
  7: "--...",
  8: "---..",
  9: "----.",
  ".": ".-.-.-",
  ",": "--..--",
  "?": "..--..",
  "'": ".----.",
  "!": "-.-.--",
  "/": "-..-.",
  "(": "-.--.",
  ")": "-.--.-",
  "&": ".-...",
  ":": "---...",
  ";": "-.-.-.",
  "=": "-...-",
  "+": ".-.-.",
  "-": "-....-",
  _: "..--.-",
  '"': ".-..-.",
  $: "...-..-",
  "@": ".--.-.",
};
const NATO =
  "Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu".split(
    " ",
  );
const DIGITS = "Zero One Two Three Four Five Six Seven Eight Nine".split(" ");
textTool({
  id: "morse",
  name: "Morse Code and NATO Alphabet",
  cat: "text",
  icon: "text",
  keys: "phonetic spelling alpha bravo",
  desc: "Turn text into Morse code and back, or spell it out with the NATO phonetic alphabet.",
  options: [
    {
      id: "mode",
      label: "Change",
      type: "select",
      default: "to",
      choices: [
        ["to", "Text to Morse code"],
        ["from", "Morse code to text"],
        ["nato", "Text to NATO alphabet"],
      ],
    },
  ],
  fn: ({ in: s }, o) => {
    if (o.mode === "from") {
      const rev = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
      return lines(s)
        .map((l) =>
          l
            .trim()
            .split(/\s*[/|]\s*|\s{3,}/)
            .map((w) =>
              w
                .split(/\s+/)
                .map((c) => (c ? (rev[c.replace(/[–—_]/g, "-").replace(/[·•]/g, ".")] ?? "�") : ""))
                .join(""),
            )
            .join(" "),
        )
        .join("\n")
        .toUpperCase();
    }
    if (o.mode === "nato")
      return lines(s)
        .map((l) =>
          [...toAz(l)]
            .map((c) => (/[a-z]/i.test(c) ? NATO[c.toLowerCase().charCodeAt(0) - 97] : /\d/.test(c) ? DIGITS[c] : c === " " ? "/" : c))
            .join(" "),
        )
        .join("\n");
    const skipped = new Set();
    const text = lines(s)
      .map((l) =>
        toAz(l)
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean)
          .map((w) =>
            graphemes(w)
              .map((c) => MORSE[c] || (skipped.add(c), ""))
              .filter(Boolean)
              .join(" "),
          )
          .filter(Boolean)
          .join(" / "),
      )
      .join("\n");
    return { text, note: skipped.size ? `Left out, because Morse code has no sign for it: ${[...skipped].slice(0, 20).join(" ")}` : "" };
  },
});

const utf8 = (s) => new TextEncoder().encode(s),
  fromUtf8 = (b) => {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(b);
    } catch {
      throw new Error("These bytes are not UTF-8 text.");
    }
  };
textTool({
  id: "text-binary",
  name: "Text to Binary",
  cat: "text",
  icon: "hash",
  keys: "hex hexadecimal octal decimal ascii bytes code",
  desc: "Turn text into binary, hex, octal or decimal byte codes, and back again.",
  options: [
    {
      id: "dir",
      label: "Direction",
      type: "select",
      default: "enc",
      choices: [
        ["enc", "Text to codes"],
        ["dec", "Codes to text"],
      ],
    },
    {
      id: "base",
      label: "Codes",
      type: "select",
      default: "2",
      choices: [
        ["2", "Binary"],
        ["16", "Hex"],
        ["8", "Octal"],
        ["10", "Decimal"],
      ],
    },
  ],
  fn: ({ in: s }, o) => {
    const b = +o.base,
      w = { 2: 8, 16: 2, 8: 3, 10: 0 }[b];
    if (o.dir === "enc") return [...utf8(s)].map((x) => x.toString(b).toUpperCase().padStart(w, "0")).join(" ");
    /* a 0x, 0b or 0o prefix is dropped only at the start of a code and only for its own base, so hex 0B stays a byte */
    const pre = { 16: /^0x/i, 2: /^0b/i, 8: /^0o/i }[b],
      digits = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[0-9a-f]+$/i }[b];
    const parts = s
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((p) => (pre ? p.replace(pre, "") : p));
    let split = parts;
    if (b !== 10 && parts.length === 1 && parts[0].length > w) {
      if (parts[0].length % w)
        throw new Error(`Without spaces, each byte must be exactly ${w} digits, and ${parts[0].length} digits do not divide evenly.`);
      split = parts[0].match(new RegExp(`.{${w}}`, "g"));
    }
    const bytes = split.map((p) => {
      const n = parseInt(p, b);
      if (!digits.test(p) || n > 255) throw new Error(`"${p}" is not a byte in this base.`);
      return n;
    });
    return fromUtf8(new Uint8Array(bytes));
  },
});

textTool({
  id: "cipher",
  name: "Caesar Cipher and ROT13",
  cat: "text",
  icon: "lock",
  keys: "rot47 atbash shift encode puzzle",
  desc: "Shift letters with a Caesar cipher, ROT13, ROT47 or Atbash. For puzzles and games, not for secrets.",
  options: [
    {
      id: "mode",
      label: "Cipher",
      type: "select",
      default: "rot13",
      choices: [
        ["rot13", "ROT13"],
        ["caesar", "Caesar shift"],
        ["rot47", "ROT47"],
        ["atbash", "Atbash"],
      ],
    },
    { id: "shift", label: "Shift by", type: "number", default: 3, show: (o) => o.mode === "caesar" },
    { id: "dec", label: "Decode (shift back)", type: "check", default: false, show: (o) => o.mode === "caesar" },
  ],
  fn: ({ in: s }, o) => {
    const rot = (k) =>
      s.replace(/[a-z]/gi, (c) => {
        const b = c <= "Z" ? 65 : 97;
        return String.fromCharCode(b + ((((c.charCodeAt(0) - b + k) % 26) + 26) % 26));
      });
    if (o.mode === "rot13") return rot(13);
    if (o.mode === "caesar") return rot((Math.floor(o.shift) || 0) * (o.dec ? -1 : 1));
    if (o.mode === "rot47") return s.replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) + 14) % 94)));
    return s.replace(/[a-z]/gi, (c) => {
      const b = c <= "Z" ? 65 : 97;
      return String.fromCharCode(b + 25 - (c.charCodeAt(0) - b));
    });
  },
});

const unesc = (d) => d.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
textTool({
  id: "split-join",
  name: "Split and Join",
  cat: "text",
  icon: "split",
  keys: "comma separated list lines delimiter",
  desc: "Split a comma-separated list into lines, or join lines into one list with any separator.",
  options: [
    {
      id: "mode",
      label: "Do",
      type: "select",
      default: "split",
      choices: [
        ["split", "Split into lines"],
        ["join", "Join lines"],
      ],
    },
    { id: "sep", label: "Separator", type: "text", default: ", ", hint: "\\n is a line break and \\t a tab." },
    {
      id: "quote",
      label: "Put each item in",
      type: "select",
      default: "",
      choices: [
        ["", "Nothing"],
        ['"', "Double quotes"],
        ["'", "Single quotes"],
      ],
      hint: "A quote inside an item is doubled, as CSV and SQL expect.",
    },
    { id: "trim", label: "Trim spaces and skip empty items", type: "check", default: true },
  ],
  fn: ({ in: s }, o) => {
    const sep = unesc(o.sep);
    let items = o.mode === "split" ? (sep.trim() && o.trim ? s.split(sep.trim()) : s.split(sep || ",")) : lines(s);
    if (o.trim) items = items.map((x) => x.trim()).filter(Boolean);
    if (o.quote) items = items.map((x) => o.quote + x.replaceAll(o.quote, o.quote + o.quote) + o.quote);
    return { text: items.join(o.mode === "split" ? "\n" : sep), note: plural(items.length, "item") };
  },
});

const ONES =
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
      " ",
    ),
  TENS = "  twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion", "quintillion", "sextillion", "septillion", "octillion"];
function numberWords(s) {
  const m = s.replace(/[,_ ]/g, "").match(/^(-)?(\d+)(?:\.(\d+))?$/);
  if (!m) throw new Error(`"${s}" is not a number.`);
  const under1000 = (n) => {
    const hn = Math.floor(n / 100),
      r = n % 100,
      parts = [];
    if (hn) parts.push(ONES[hn] + " hundred");
    if (r) parts.push(r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? "-" + ONES[r % 10] : ""));
    return parts.join(" and ");
  };
  let n = BigInt(m[2]);
  const parts = [];
  if (n === 0n) parts.push("zero");
  for (let i = 0; n > 0n; i++, n /= 1000n) {
    if (i >= SCALES.length) throw new Error("That number is too large to write out.");
    const c = Number(n % 1000n);
    if (c) parts.unshift(under1000(c) + (SCALES[i] ? " " + SCALES[i] : ""));
  }
  return (m[1] ? "minus " : "") + parts.join(" ") + (m[3] ? " point " + [...m[3]].map((d) => ONES[d]).join(" ") : "");
}
/* French numbers in the traditional spelling. A comma is the decimal sign, spaces group the digits. */
const ONES_FR =
    "zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf".split(" "),
  TENS_FR = "  vingt trente quarante cinquante soixante".split(" "),
  SCALES_FR = ["", "mille", "million", "milliard", "billion", "billiard", "trillion", "trilliard", "quadrillion", "quadrilliard"];
function numberWordsFr(s) {
  let t = s.replace(/[\s_\u00a0\u202f]/g, "");
  t = (t.match(/,/g) || []).length === 1 && !t.includes(".") ? t.replace(",", ".") : t.replace(/,/g, "");
  const m = t.match(/^(-)?(\d+)(?:\.(\d+))?$/);
  if (!m) throw new Error(`"${s}" is not a number.`);
  const under100 = (n) => {
    if (n < 20) return ONES_FR[n];
    const base = n >= 80 ? 80 : n >= 60 ? 60 : Math.floor(n / 10) * 10,
      rest = n - base,
      word = base === 80 ? "quatre-vingt" : TENS_FR[base / 10];
    if (!rest) return base === 80 ? "quatre-vingts" : word;
    return word + (base !== 80 && (rest === 1 || rest === 11) ? " et " : "-") + ONES_FR[rest];
  };
  /* before "mille", cent and vingt take no s; before million and the rest, which are nouns, they do */
  const under1000 = (n, beforeMille) => {
    const hundreds = Math.floor(n / 100),
      rest = n % 100,
      words = [hundreds > 1 && ONES_FR[hundreds], hundreds && (hundreds > 1 && !rest ? "cents" : "cent"), rest && under100(rest)];
    const text = words.filter(Boolean).join(" ");
    return beforeMille ? text.replace(/(cent|vingt)s$/, "$1") : text;
  };
  let n = BigInt(m[2]);
  const parts = [];
  if (n === 0n) parts.push("zéro");
  for (let i = 0; n > 0n; i++, n /= 1000n) {
    if (i >= SCALES_FR.length) throw new Error("That number is too large to write out.");
    const c = Number(n % 1000n);
    if (!c) continue;
    if (i === 1) parts.unshift(c === 1 ? "mille" : under1000(c, true) + " mille");
    else parts.unshift(under1000(c) + (i ? ` ${SCALES_FR[i]}${c > 1 ? "s" : ""}` : ""));
  }
  return (m[1] ? "moins " : "") + parts.join(" ") + (m[3] ? " virgule " + [...m[3]].map((d) => ONES_FR[d]).join(" ") : "");
}
const ROMAN = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];
textTool({
  id: "number-words",
  name: "Numbers to Words",
  cat: "text",
  icon: "hash",
  keys: "spell out cheque roman numerals",
  desc: "Write numbers out in English or French words, as on a cheque, or convert to and from Roman numerals.",
  placeholder: "One number per line",
  options: [
    {
      id: "mode",
      label: "Change to",
      type: "select",
      default: "words",
      choices: [
        ["words", "English words"],
        ["mots", "French words"],
        ["roman", "Roman numerals"],
        ["arabic", "Roman numerals to numbers"],
      ],
    },
  ],
  fn: ({ in: s }, o) =>
    lines(s)
      .map((l) => l.trim())
      .map((l) => {
        if (!l) return "";
        if (o.mode === "words") return numberWords(l);
        if (o.mode === "mots") return numberWordsFr(l);
        if (o.mode === "roman") {
          let n = +l.replace(/[, ]/g, "");
          if (!Number.isInteger(n) || n < 1 || n > 3999) throw new Error(`"${l}": Roman numerals go from 1 to 3999.`);
          return ROMAN.reduce((r, [v, c]) => {
            while (n >= v) {
              r += c;
              n -= v;
            }
            return r;
          }, "");
        }
        const u = l.toUpperCase();
        if (!/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(u)) throw new Error(`"${l}" is not a Roman numeral.`);
        let n = 0,
          i = 0;
        for (const [v, c] of ROMAN)
          while (u.startsWith(c, i)) {
            n += v;
            i += c.length;
          }
        return String(n);
      })
      .join("\n"),
});

const EXTRACT = {
  email: ["Email addresses", /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu],
  /* brackets belong to the address when they come in pairs, as in /wiki/Foo_(bar) */
  url: ["Web addresses", /\b(?:https?:\/\/|www\.)(?:[^\s<>"'()]|\([^\s<>"'()]*\))*(?:[^\s<>"'().,;:!?]|\([^\s<>"'()]*\))/giu],
  phone: ["Phone numbers"],
  num: ["Numbers", /-?\d+(?:[.,]\d+)*/g],
  tag: ["Hashtags", /(?<![\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu],
  at: ["@mentions", /(?<![\p{L}\p{N}_.])@[A-Za-z0-9_.]{1,30}[A-Za-z0-9_]/gu],
  ip: ["IP addresses", /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g],
};
/* Runs of digits that look like telephone numbers. Dates, card numbers and IP addresses are recognised first and passed over.
   [pattern, most digits it may hold]; a pattern that ran on into the next number gives back whole groups until it fits. */
const NOT_PHONE =
    /(?:(?:1[5-9]|2\d)\d\d[-.]\d{1,2}[-.]\d{1,2}|\d{1,2}[-.]\d{1,2}[-.](?:1[5-9]|2\d)\d\d|(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|\d{1,3}(?:\.\d{1,3}){3}|\d{4}(?:[ -]\d{4}){3}(?:[ -]\d{1,3})?|3\d{3}[ -]\d{6}[ -]\d{5}|\d{13,})(?![\w])/y,
  PHONE = [
    [/(?:\+?1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-]?)\d{3}[ .-]?\d{4}/y, 11],
    [/\+\d{8,15}/y, 15],
    [/\+\d{1,3}(?:[ .-]?\(?\d{1,5}\)?){2,7}/y, 13],
    [/\(?0\d{1,4}\)?(?:[ .-]?\d{2,4}){2,5}/y, 11],
    [/\d{3}[.-]\d{4}|[2-9]\d{3}[ -]\d{4}|\d{2}(?: \d{2}){3,4}|\d{7,12}/y, 12],
  ];
function findPhones(s) {
  const out = [],
    try_ = (re, i) => ((re.lastIndex = i), re.exec(s)?.[0]),
    count = (x) => x.replace(/\D/g, "").length;
  for (let i = 0; i < s.length; i++) {
    if (!/[\d+(]/.test(s[i]) || (i && /[\w.,+]/.test(s[i - 1]))) continue;
    const skip = try_(NOT_PHONE, i);
    if (skip) {
      i += skip.length;
      continue;
    }
    for (const [re, most] of PHONE) {
      let m = try_(re, i);
      while (m && count(m) > most) m = /[ .-]/.test(m) ? m.replace(/[ .-]+\(?\d+\)?$/, "") : "";
      if (!m || count(m) < 7 || /^(?:\w|[.,-]\d)/.test(s.slice(i + m.length))) continue;
      out.push(m);
      i += m.length - 1;
      break;
    }
  }
  return out;
}
textTool({
  id: "extract",
  name: "Extract from Text",
  cat: "text",
  icon: "zoom",
  keys: "find emails urls links phone numbers hashtags ip",
  desc: "Pull every email address, web address, phone number, hashtag or number out of a block of text.",
  options: [
    { id: "what", label: "Find", type: "select", default: "email", choices: Object.entries(EXTRACT).map(([k, [l]]) => [k, l]) },
    { id: "uniq", label: "Each one only once", type: "check", default: true },
  ],
  fn: ({ in: s }, o) => {
    let m = o.what === "phone" ? findPhones(s) : [...s.matchAll(EXTRACT[o.what][1])].map((x) => x[0]);
    if (o.uniq) m = [...new Set(m)];
    return { text: m.join("\n"), note: `Found ${m.length.toLocaleString()}` };
  },
});

/* ---------- developer ---------- */
const jsonErr = (s, e) => {
  const p = +(/position (\d+)/.exec(e.message)?.[1] ?? NaN),
    lc = !isNaN(p) ? s.slice(0, p).split("\n") : null;
  return new Error(
    "Not valid JSON" +
      (lc ? ` (line ${lc.length}, column ${lc[lc.length - 1].length + 1})` : "") +
      ": " +
      e.message.replace(/^JSON\.parse: |^Unexpected/, (m) => (m === "Unexpected" ? "unexpected" : "")),
  );
};
/* numbers a double cannot hold exactly (64-bit IDs, 1e400, 1e-400, long decimals, -0) keep the digits as written.
   decKey writes a decimal as sign, significant digits and exponent, so "1.50" and 1.5 compare equal and "1.0000000000000001" and 1 do not */
const decKey = (t) => {
  const m = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([-+]?\d+))?$/.exec(t);
  if (!m) return t;
  const frac = m[3] || "",
    d = (m[2] + frac).replace(/^0+/, ""),
    sig = d.replace(/0+$/, "");
  return sig ? `${m[1]}${sig}e${+(m[4] || 0) - frac.length + d.length - sig.length}` : m[1] + "0";
};
const lossyNum = (v, src) => !isFinite(v) || decKey(src) !== decKey(String(v));
class RawNum {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
/* JSON read without losing anything JavaScript objects would: keys stay in the order written, even "10" before "2", and numbers too long
   to hold keep their digits. Objects become Maps. s has already been checked by JSON.parse, so this only has to follow it. */
function jsonTree(s) {
  const re = /\s*(?:("[^"\\]*(?:\\.[^"\\]*)*")|(-?\d[\d.eE+-]*)|(true|false|null)|([[{\]},:]))/y;
  const next = () => re.exec(s);
  const value = (m) => {
    if (m[1]) return JSON.parse(m[1]);
    if (m[2]) return lossyNum(+m[2], m[2]) ? new RawNum(m[2]) : +m[2];
    if (m[3]) return { true: true, false: false, null: null }[m[3]];
    const list = m[4] === "[",
      out = list ? [] : new Map();
    for (let t = next(); t[4] !== "]" && t[4] !== "}"; t = next()) {
      if (t[4] === ",") continue;
      if (list) out.push(value(t));
      else {
        next();
        out.set(JSON.parse(t[1]), value(next()));
      }
    }
    return out;
  };
  return value(next());
}
/* checks with JSON.parse, which words its mistakes well, then reads */
const readJson = (s) => {
  try {
    JSON.parse(s);
  } catch (e) {
    throw jsonErr(s, e);
  }
  try {
    return jsonTree(s);
  } catch (e) {
    throw e instanceof RangeError ? new Error("This JSON is nested too deeply to convert.") : e;
  }
};
function jsonText(v, step = "", pad = "") {
  if (v instanceof RawNum) return v.s;
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  const list = Array.isArray(v),
    [open, close] = list ? "[]" : "{}",
    inner = pad + step,
    parts = list
      ? v.map((x) => jsonText(x, step, inner))
      : [...v].map(([k, x]) => JSON.stringify(k) + (step ? ": " : ":") + jsonText(x, step, inner));
  return !parts.length
    ? open + close
    : step
      ? `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${pad}${close}`
      : open + parts.join(",") + close;
}
const sortKeys = (v) =>
  Array.isArray(v) ? v.map(sortKeys) : v instanceof Map ? new Map([...v.keys()].sort().map((k) => [k, sortKeys(v.get(k))])) : v;
textTool({
  id: "json",
  name: "JSON Formatter",
  cat: "dev",
  icon: "form",
  keys: "beautify pretty print minify validate lint",
  desc: "Format, check or minify JSON, with the line and column of any mistake.",
  ext: "json",
  outName: "formatted",
  options: [
    {
      id: "mode",
      label: "Do",
      type: "select",
      default: "fmt",
      choices: [
        ["fmt", "Format"],
        ["min", "Minify"],
      ],
    },
    {
      id: "ind",
      label: "Indent",
      type: "select",
      default: "2",
      choices: [
        ["2", "2 spaces"],
        ["4", "4 spaces"],
        ["t", "Tabs"],
      ],
      show: (o) => o.mode === "fmt",
    },
    { id: "sort", label: "Sort keys A to Z", type: "check", default: false },
    {
      id: "dups",
      label: "A key that appears twice in one object",
      type: "select",
      default: "stop",
      choices: [
        ["stop", "Stop and show where"],
        ["last", "Keep only its last value"],
      ],
    },
  ],
  fn: ({ in: s }, o) => {
    if (!s.trim()) return "";
    let v = readJson(s);
    const dup = dupKey(s);
    if (dup && o.dups !== "last")
      throw new Error(
        `The key "${dup.key}" appears twice in the same object (line ${dup.line}). Formatting keeps only one of them, so nothing was changed. Rename or remove one, or choose to keep only the last value.`,
      );
    if (o.sort) v = sortKeys(v);
    return {
      text: jsonText(v, o.mode === "min" ? "" : o.ind === "t" ? "\t" : " ".repeat(o.ind)),
      note: dup ? `Valid JSON. Keys that appeared twice, such as "${dup.key}", kept only their last value` : "Valid JSON",
    };
  },
});
/* the first key repeated within one object, if any; JSON.parse keeps only the last. s is already known to be valid JSON */
function dupKey(s) {
  const st = [];
  let line = 1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i],
      top = st[st.length - 1];
    if (c === "\n") line++;
    else if (c === '"') {
      let j = i + 1;
      while (s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
      if (top?.obj && top.key) {
        const k = JSON.parse(s.slice(i, j + 1));
        if (top.keys.has(k)) return { key: k, line };
        top.keys.add(k);
        top.key = false;
      }
      i = j;
    } else if (c === "{") st.push({ obj: true, keys: new Set(), key: true });
    else if (c === "[") st.push({ obj: false });
    else if (c === "}" || c === "]") st.pop();
    else if (c === "," && top?.obj) top.key = true;
  }
  return null;
}

/* each row carries .line, the line of the file it starts on */
function parseDelimited(s, d) {
  const rows = [];
  let row = [],
    f = "",
    q = false,
    quoted = false,
    line = 1,
    start = 1;
  /* a line with nothing on it is skipped; "," or "" on a line is a row of empty values */
  const end = () => {
    row.push(f);
    row.line = start;
    if (row.length > 1 || f || quoted) rows.push(row);
    row = [];
    f = "";
    quoted = false;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else {
        if (c === "\n") line++;
        f += c;
      }
    } else if (c === '"' && !f) q = quoted = true;
    else if (c === d) {
      row.push(f);
      f = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      end();
      start = ++line;
    } else f += c;
  }
  if (q)
    throw new Error(
      `The row starting on line ${start} opens a quote that is never closed, so everything after it would become one value. Fix that row and try again.`,
    );
  if (f || row.length || quoted) end();
  return rows;
}
const csvField = (v, d, safe) => {
  let s = v == null ? "" : typeof v === "object" ? jsonText(v) : String(v);
  if (safe && typeof v === "string" && /^[=+\-@\t\r]/.test(s) && isNaN(s)) s = "'" + s;
  return /["\r\n]/.test(s) || s.includes(d) || /^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
/* only plain words are left unquoted; anything else (digits first, dates, : # and other punctuation, line breaks) is double-quoted,
   with the characters YAML would read as line breaks or forbids written as escapes */
const yamlStr = (s) =>
  /^[A-Za-z_][\w .\/-]*$/.test(s) && !/\s$/.test(s) && !/^(true|false|yes|no|on|off|y|n|null)$/i.test(s)
    ? s
    : JSON.stringify(s).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
/* how many things a list or object holds; 0 for anything else */
const size = (v) => (Array.isArray(v) ? v.length : v instanceof Map ? v.size : 0);
function toYaml(v, ind = "", depth = 0) {
  if (depth > 128) throw new Error("This JSON is nested too deeply to convert.");
  if (v === null) return "null";
  if (v instanceof RawNum) return v.s;
  if (typeof v !== "object") return typeof v === "string" ? yamlStr(v) : String(v);
  if (Array.isArray(v))
    return v.length
      ? v.map((x) => `${ind}- ${size(x) ? toYaml(x, ind + "  ", depth + 1).trimStart() : toYaml(x, ind + "  ", depth + 1)}`).join("\n")
      : "[]";
  if (!v.size) return "{}";
  return [...v]
    .map(([k, x]) => {
      const key = yamlStr(k);
      return size(x) ? `${ind}${key}:\n${toYaml(x, ind + "  ", depth + 1)}` : `${ind}${key}: ${toYaml(x, ind + "  ", depth + 1)}`;
    })
    .join("\n");
}
const NOT_XML = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/* reversible, as in .NET's XmlConvert.EncodeName: a character a name cannot hold becomes _xHHHH_, and so does an "_" that would
   otherwise read as the start of one, so "a b" (a_x0020_b) and "a_b" stay two different names */
const xmlName = (k) => {
  k = String(k);
  if (!k) return "_x0000_";
  let out = "",
    i = 0;
  for (const ch of k) {
    const ok = (i ? /[\p{L}\p{N}_.-]/u : /[\p{L}_]/u).test(ch) && !(ch === "_" && /^_x[\da-fA-F]{4}_/.test(k.slice(i)));
    out += ok
      ? ch
      : Array.from({ length: ch.length }, (_, j) => "_x" + ch.charCodeAt(j).toString(16).toUpperCase().padStart(4, "0") + "_").join("");
    i += ch.length;
  }
  return out;
};
function toXml(v, name, ind = "", depth = 0) {
  if (depth > 128) throw new Error("This JSON is nested too deeply to convert.");
  if (Array.isArray(v)) return v.length ? v.map((x) => toXml(x, name, ind, depth + 1)).join("\n") : `${ind}<${name} type="array"/>`;
  if (v instanceof Map) {
    return v.size
      ? `${ind}<${name}>\n${[...v].map(([k, x]) => toXml(x, xmlName(k), ind + "  ", depth + 1)).join("\n")}\n${ind}</${name}>`
      : `${ind}<${name}/>`;
  }
  return v == null ? `${ind}<${name}/>` : `${ind}<${name}>${xmlEsc(v)}</${name}>`;
}
const toRows = (v) => {
  const arr = Array.isArray(v) ? v : [v];
  if (arr.every((r) => Array.isArray(r))) return { rows: arr, head: false };
  const rec = (r) => r instanceof Map || Array.isArray(r),
    /* a list among objects is spread over columns named 0, 1, 2 */
    of = (r) => (Array.isArray(r) ? new Map(r.map((x, i) => [String(i), x])) : r),
    keys = [...new Set(arr.flatMap((r) => (rec(r) ? [...of(r).keys()] : ["value"])))];
  return {
    rows: [keys, ...arr.map((r) => keys.map((k) => (rec(r) ? (of(r).get(k) ?? null) : k === "value" ? r : null)))],
    head: true,
  };
};
/* a number becomes a JSON number only if it survives the trip exactly; 1e400, 1e-400 and long IDs stay text */
const guessVal = (s) =>
  s === ""
    ? s
    : /^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?$/.test(s) && !lossyNum(+s, s)
      ? +s
      : s === "true"
        ? true
        : s === "false"
          ? false
          : s === "null"
            ? null
            : s;
const DELIMS = { ",": ",", ";": ";", "\t": "\t", "|": "|" };
textTool({
  id: "convert-data",
  name: "Convert Data",
  cat: "dev",
  icon: "table",
  keys: "json csv yaml xml markdown table tsv converter",
  desc: "Convert between JSON and CSV, or turn JSON into YAML or XML, and CSV into a Markdown table.",
  options: [
    {
      id: "mode",
      label: "Convert",
      type: "select",
      default: "j2c",
      choices: [
        ["j2c", "JSON to CSV"],
        ["c2j", "CSV to JSON"],
        ["j2y", "JSON to YAML"],
        ["j2x", "JSON to XML"],
        ["c2m", "CSV to Markdown table"],
      ],
    },
    {
      id: "delim",
      label: "CSV separator",
      type: "select",
      default: ",",
      choices: [
        [",", "Comma"],
        [";", "Semicolon"],
        ["\t", "Tab"],
        ["|", "Pipe"],
      ],
      show: (o) => o.mode[0] === "c" || o.mode === "j2c",
    },
    { id: "guess", label: "Turn numbers and true/false into values", type: "check", default: true, show: (o) => o.mode === "c2j" },
    {
      id: "extra",
      label: "Rows with more values than headings",
      type: "select",
      default: "stop",
      choices: [
        ["stop", "Stop and show the row"],
        ["keep", "Keep the extra values in added columns"],
      ],
      show: (o) => o.mode === "c2j",
    },
    {
      id: "safe",
      label: "Stop spreadsheets running formulas",
      type: "check",
      default: true,
      hint: "Text starting with = + - or @ gets a ' in front.",
      show: (o) => o.mode === "j2c",
    },
  ],
  ext: (o) => ({ j2c: "csv", c2j: "json", j2y: "yaml", j2x: "xml", c2m: "md" })[o.mode],
  outName: "converted",
  fn: ({ in: s }, o) => {
    if (!s.trim()) return "";
    const d = DELIMS[o.delim] || ",";
    if (o.mode === "c2j" || o.mode === "c2m") {
      const rows = parseDelimited(s, d);
      if (!rows.length) return "";
      const [head, ...body] = rows;
      if (o.mode === "c2m") {
        const w = rows.reduce((m, r) => Math.max(m, r.length), 0),
          cell = (x) => (x ?? "").replace(/[\\|]/g, "\\$&").replace(/\n/g, " "),
          md = (r) => "| " + Array.from({ length: w }, (_, i) => cell(r[i])).join(" | ") + " |";
        return [md(head), "| " + Array(w).fill("---").join(" | ") + " |", ...body.map(md)].join("\n");
      }
      const wide = body.find((r) => r.length > head.length);
      if (wide && o.extra !== "keep")
        throw new Error(
          `The row on line ${wide.line} has ${wide.length} values but there ${head.length === 1 ? "is only 1 heading" : `are only ${head.length} headings`}. Fix the file, or choose to keep the extra values in added columns.`,
        );
      const cols = body.reduce((m, r) => Math.max(m, r.length), head.length),
        short = body.filter((r) => r.length < head.length).length;
      /* every heading in the file is reserved first, so a made-up name like x_2 never overwrites a real column called x_2 */
      const taken = new Set(head),
        used = new Set(),
        renamed = [];
      const keys = Array.from({ length: cols }, (_, i) => {
        const k = head[i] ?? "";
        let name = k || `column${i + 1}`;
        if (used.has(name) || (!k && taken.has(name))) {
          let n = 2;
          while (taken.has(`${name}_${n}`) || used.has(`${name}_${n}`)) n++;
          name = `${name}_${n}`;
        }
        if (name !== k) renamed.push(k ? `${k} (column ${i + 1}) → ${name}` : `column ${i + 1} → ${name}`);
        used.add(name);
        return name;
      });
      const note = [
        plural(body.length, "row"),
        renamed.length && `renamed ${renamed.join(", ")}`,
        short && `${plural(short, "row")} had fewer values than headings; the missing ones are empty`,
      ]
        .filter(Boolean)
        .join(". ");
      return {
        text: jsonText(
          body.map((r) => new Map(keys.map((k, i) => [k, o.guess ? guessVal(r[i] ?? "") : (r[i] ?? "")]))),
          "  ",
        ),
        note,
      };
    }
    const v = readJson(s),
      dup = dupKey(s);
    if (dup)
      throw new Error(
        `The key "${dup.key}" appears twice in the same object (line ${dup.line}), and converting would keep only one. Rename or remove one first.`,
      );
    if (o.mode === "j2y") return toYaml(v);
    if (o.mode === "j2x") {
      /* XML has no way to write these, not even as a code, so a file that holds one cannot be opened */
      let lost = 0;
      const text =
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        (Array.isArray(v) ? (v.length ? `<root>\n${toXml(v, "item", "  ")}\n</root>` : `<root type="array"/>`) : toXml(v, "root"));
      return {
        text: text.replace(NOT_XML, () => (lost++, "\ufffd")),
        note: lost ? `${plural(lost, "control character")} XML cannot hold became \ufffd` : "",
      };
    }
    const { rows, head } = toRows(v);
    return {
      text: rows.map((r) => r.map((x) => csvField(x, d, o.safe)).join(d)).join("\n"),
      note: plural(rows.length - (head ? 1 : 0), "row"),
    };
  },
});

const b64 = {
  enc: (bytes) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  },
  dec: (s) => {
    s = s.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
    s += "===".slice((s.length + 3) % 4);
    try {
      return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    } catch {
      throw new Error("This is not valid Base64.");
    }
  },
};
textTool({
  id: "base64",
  name: "Base64",
  cat: "dev",
  icon: "swap",
  keys: "encode decode base64url",
  desc: "Encode text or a file as Base64, or decode Base64 back to text.",
  fileLabel: "Encode a file",
  options: [
    {
      id: "dir",
      label: "Direction",
      type: "select",
      default: "enc",
      choices: [
        ["enc", "Encode"],
        ["dec", "Decode"],
      ],
    },
    { id: "url", label: "URL-safe (base64url, no padding)", type: "check", default: false, show: (o) => o.dir === "enc" },
  ],
  onFile: async (f, TV, update) => {
    TV.x.file = { name: f.name, bytes: await readBytes(f) };
    TV.opts.dir = "enc";
    drawBench();
  },
  fn: ({ in: s }, o, TV) => {
    if (o.dir === "dec") return fromUtf8(b64.dec(s.trim()));
    const file = TV.x.file && !s ? TV.x.file : null;
    let r = b64.enc(file ? file.bytes : utf8(s));
    if (o.url) r = r.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return { text: r, note: file ? `${file.name}, ${fmtSize(file.bytes.length)}` : "" };
  },
});

/* An address in plain letters. Codes that stand for /, ?, # and the like stay as codes, because there they mean something else
   (a%2Fb is one name, a/b is two), and so does a % that starts no valid code. */
const plainUrl = (s) =>
  s.replace(/(?:%[\da-f]{2})+/gi, (m) => {
    try {
      return decodeURI(m.replace(/%25/g, "%2525"));
    } catch {
      return m;
    }
  });
textTool({
  id: "url",
  name: "URL Encoder and Parser",
  cat: "dev",
  icon: "swap",
  keys: "percent encode decode query string parameters uri",
  desc: "Percent-encode or decode text for links, or split a web address into its parts and query parameters.",
  options: [
    {
      id: "mode",
      label: "Do",
      type: "select",
      default: "enc",
      choices: [
        ["enc", "Encode a part (encodeURIComponent)"],
        ["dec", "Decode"],
        ["encu", "Encode a whole address (encodeURI)"],
        ["parse", "Split an address into parts"],
      ],
    },
    {
      id: "plus",
      label: "Read + as a space",
      type: "check",
      default: true,
      hint: "Forms write a space as +. Turn this off for text such as C++.",
      show: (o) => o.mode === "dec",
    },
  ],
  fn: ({ in: s }, o) => {
    if (o.mode === "enc") return encodeURIComponent(s);
    /* codes already in the address stay as they are, so %20 does not become %2520 */
    if (o.mode === "encu") return encodeURI(s).replace(/%25(?=[\da-f]{2})/gi, "%");
    if (o.mode === "dec") {
      try {
        return decodeURIComponent(o.plus ? s.replace(/\+/g, " ") : s);
      } catch {
        throw new Error("This contains a % that is not followed by a valid code.");
      }
    }
    if (!s.trim()) return {};
    let u;
    try {
      u = new URL(s.trim());
    } catch {
      throw new Error("This is not a full web address. It needs to start with something like https://");
    }
    const qs = [...u.searchParams];
    return {
      el: [
        kv([
          ["Scheme", u.protocol.replace(/:$/, "")],
          ["Host", u.hostname],
          u.port && ["Port", u.port],
          u.username && ["User", u.username],
          ["Path", plainUrl(u.pathname)],
          u.hash && ["Fragment", plainUrl(u.hash.slice(1))],
        ]),
        qs.length && h("div", { class: "chk" }, h("h3", {}, "Query parameters"), kv(qs.map(([k, v]) => [k, v, true]))),
      ],
      text: jsonText(
        /* a parameter given more than once becomes a list */
        qs.reduce((m, [k, v]) => m.set(k, m.has(k) ? [].concat(m.get(k), v) : v), new Map()),
        "  ",
      ),
    };
  },
});

textTool({
  id: "html-entities",
  name: "HTML Entities",
  cat: "dev",
  icon: "text",
  keys: "escape unescape encode decode &amp;",
  desc: "Escape text for HTML (&amp;, &lt; …) or turn entities back into characters.",
  options: [
    {
      id: "dir",
      label: "Direction",
      type: "select",
      default: "enc",
      choices: [
        ["enc", "Escape"],
        ["dec", "Unescape"],
      ],
    },
    { id: "all", label: "Also escape every non-ASCII character", type: "check", default: false, show: (o) => o.dir === "enc" },
  ],
  fn: ({ in: s }, o) => {
    if (o.dir === "dec")
      return (
        new DOMParser().parseFromString(`<textarea>\n${s.replace(/</g, "&lt;")}</textarea>`, "text/html").querySelector("textarea")
          ?.value ?? ""
      );
    const e = esc(s);
    return o.all ? [...e].map((c) => (c.codePointAt(0) > 126 ? `&#${c.codePointAt(0)};` : c)).join("") : e;
  },
});

function md5(bytes) {
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0),
    S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const n = bytes.length,
    total = (((n + 8) >>> 6) + 1) * 64,
    buf = new Uint8Array(total);
  buf.set(bytes);
  buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, (n * 8) >>> 0, true);
  dv.setUint32(total - 4, Math.floor(n / 2 ** 29), true);
  let a0 = 0x67452301,
    b0 = 0xefcdab89,
    c0 = 0x98badcfe,
    d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + 4 * j, true);
    let A = a0,
      B = b0,
      C = c0,
      D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16),
    ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true));
  return out;
}
const HASHES = [
  ["MD5", 64, async (b) => md5(b)],
  ["SHA-1", 64],
  ["SHA-256", 64],
  ["SHA-384", 128],
  ["SHA-512", 128],
].map(([n, block, f]) => ({ n, block, f: f || (async (b) => new Uint8Array(await crypto.subtle.digest(n, b))) }));
async function hmac(H, key, msg) {
  let k = key.length > H.block ? await H.f(key) : key;
  const kp = new Uint8Array(H.block);
  kp.set(k);
  const ip = kp.map((x) => x ^ 0x36),
    op = kp.map((x) => x ^ 0x5c),
    cat = (a, b) => {
      const r = new Uint8Array(a.length + b.length);
      r.set(a);
      r.set(b, a.length);
      return r;
    };
  return H.f(cat(op, await H.f(cat(ip, msg))));
}
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
textTool({
  id: "hash",
  name: "Hash Generator",
  cat: "dev",
  icon: "hash",
  keys: "md5 sha1 sha256 sha512 checksum hmac file verify",
  desc: "Get the MD5, SHA-1, SHA-256, SHA-384 and SHA-512 of text or a file, with an optional HMAC key.",
  fileLabel: "Hash a file",
  note: "MD5 and SHA-1 are broken for security. Use them only to match old checksums.",
  options: [
    { id: "key", label: "HMAC key (optional)", type: "text", default: "" },
    {
      id: "fmt",
      label: "Show as",
      type: "select",
      default: "hex",
      choices: [
        ["hex", "Hex"],
        ["HEX", "Hex, upper case"],
        ["b64", "Base64"],
      ],
    },
  ],
  onFile: async (f, TV) => {
    TV.x.file = { name: f.name, bytes: await readBytes(f) };
    TV.x.v.in = "";
    drawBench();
  },
  fn: async ({ in: s }, o, TV) => {
    const file = TV.x.file && !s ? TV.x.file : null,
      data = file ? file.bytes : utf8(s),
      key = o.key ? utf8(o.key) : null;
    const rows = [];
    for (const H of HASHES) {
      const d = key ? await hmac(H, key, data) : await H.f(data);
      rows.push([(key ? "HMAC-" : "") + H.n, o.fmt === "b64" ? b64.enc(d) : o.fmt === "HEX" ? hex(d).toUpperCase() : hex(d), true]);
    }
    return { el: kv(rows), note: file ? `${file.name}, ${fmtSize(file.bytes.length)}. Type in the box to hash text instead.` : "" };
  },
});

const uuid4 = () => {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  return b;
};
const uuid7 = () => {
  const b = crypto.getRandomValues(new Uint8Array(16)),
    t = Date.now();
  for (let i = 0; i < 6; i++) b[i] = Math.floor(t / 2 ** (8 * (5 - i))) & 255;
  b[6] = (b[6] & 15) | 112;
  b[8] = (b[8] & 63) | 128;
  return b;
};
const uuidStr = (b) => hex(b).replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
textTool({
  id: "uuid",
  name: "UUID Generator",
  cat: "dev",
  icon: "hash",
  noInput: true,
  keys: "guid unique id random v4 v7",
  desc: "Make random version 4 UUIDs, or time-ordered version 7 ones for database keys.",
  options: [
    {
      id: "ver",
      label: "Version",
      type: "select",
      default: "4",
      choices: [
        ["4", "Version 4 (random)"],
        ["7", "Version 7 (time-ordered)"],
      ],
    },
    { id: "n", label: "How many", type: "number", default: 5, min: 1, max: 1000 },
    { id: "up", label: "Upper case", type: "check", default: false },
    { id: "dash", label: "Without hyphens", type: "check", default: false },
  ],
  fn: (v, o) =>
    Array.from({ length: Math.min(1000, Math.max(1, Math.floor(o.n) || 1)) }, () => {
      let s = uuidStr(o.ver === "7" ? uuid7() : uuid4());
      if (o.dash) s = s.replace(/-/g, "");
      return o.up ? s.toUpperCase() : s;
    }).join("\n"),
});

/* log2 of a BigInt, accurate to about 15 digits */
const log2Big = (x) => {
  const t = x.toString(2);
  return t.length > 53 ? Math.log2(parseInt(t.slice(0, 53), 2)) + t.length - 53 : Math.log2(Number(x));
};
/* how many passwords of this length the generator can give: it throws away any that miss a ticked kind of character (inclusion-exclusion over the kinds) */
const pwSpaceBits = (sizes, len) => {
  const N = sizes.reduce((a, n) => a + n, 0);
  if (len < sizes.length) return len * Math.log2(N);
  let total = 0n;
  for (let mask = 0; mask < 1 << sizes.length; mask++) {
    let left = N,
      odd = false;
    sizes.forEach((n, i) => {
      if ((mask >> i) & 1) {
        left -= n;
        odd = !odd;
      }
    });
    total += (odd ? -1n : 1n) * BigInt(left) ** BigInt(len);
  }
  return log2Big(total);
};
const PW_SETS = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.<>/?~",
};
textTool({
  id: "password",
  name: "Password Generator",
  cat: "dev",
  icon: "lock",
  noInput: true,
  keys: "random strong secure generate",
  desc: "Make strong random passwords with the letters, numbers and symbols you choose.",
  note: "Made with your browser's secure random number generator. Nothing is stored or sent.",
  options: [
    { id: "len", label: "Length", type: "number", default: 20, min: 4, max: 256 },
    { id: "n", label: "How many", type: "number", default: 5, min: 1, max: 200 },
    ...[
      ["lower", "Lower-case letters"],
      ["upper", "Capital letters"],
      ["digits", "Numbers"],
      ["symbols", "Symbols"],
    ].map(([id, label]) => ({ id, label, type: "check", default: true })),
    { id: "similar", label: "Leave out look-alikes (I l 1 O 0 o)", type: "check", default: false },
  ],
  fn: (v, o) => {
    const len = Math.min(256, Math.max(4, Math.floor(o.len) || 20)),
      sets = Object.keys(PW_SETS)
        .filter((k) => o[k])
        .map((k) => (o.similar ? PW_SETS[k].replace(/[Il1O0o]/g, "") : PW_SETS[k]));
    if (!sets.length) throw new Error("Tick at least one kind of character.");
    const pool = sets.join(""),
      make = () => {
        for (;;) {
          const p = Array.from({ length: len }, () => pool[randInt(pool.length)]).join("");
          if (len < sets.length || sets.every((s) => [...p].some((c) => s.includes(c)))) return p;
        }
      };
    return {
      text: Array.from({ length: Math.min(200, Math.max(1, Math.floor(o.n) || 1)) }, make).join("\n"),
      note: `About ${Math.floor(
        pwSpaceBits(
          sets.map((x) => x.length),
          len,
        ),
      )} bits of strength each`,
    };
  },
});

textTool({
  id: "jwt",
  name: "JWT Decoder",
  cat: "dev",
  icon: "eye",
  keys: "json web token decode inspect claims exp",
  desc: "Read the header and claims inside a JSON Web Token, with expiry times as dates.",
  note: "Decoding only: the signature is not checked, so do not trust the claims for anything that matters.",
  placeholder: "Paste a token (eyJ…)",
  fn: ({ in: s }) => {
    if (!s.trim()) return {};
    const parts = s
      .trim()
      .replace(/^Bearer\s+/i, "")
      .split(".");
    if (parts.length < 2) throw new Error("A JWT has two or three parts separated by dots.");
    const dec = (p) => {
      try {
        const v = readJson(fromUtf8(b64.dec(p)));
        if (v instanceof Map) return v;
        throw new Error();
      } catch {
        throw new Error("A part of this token is not valid Base64 JSON.");
      }
    };
    const head = dec(parts[0]),
      body = dec(parts[1]),
      exp = body.get("exp"),
      now = Date.now() / 1000,
      when = (t) => (typeof t === "number" ? `${new Date(t * 1000).toLocaleString()} (${t < now ? "past" : "future"})` : null),
      show = (v) => (v && typeof v === "object" ? jsonText(v) : (v ?? ""));
    return {
      text: jsonText(
        new Map([
          ["header", head],
          ["payload", body],
        ]),
        "  ",
      ),
      el: kv([
        ["Algorithm", show(head.get("alg")) || "?"],
        body.get("iss") && ["Issuer", show(body.get("iss"))],
        body.get("sub") && ["Subject", show(body.get("sub"))],
        body.get("iat") && ["Issued", when(body.get("iat"))],
        body.get("nbf") && ["Not before", when(body.get("nbf"))],
        body.get("exp") && ["Expires", when(body.get("exp"))],
      ]),
      note: exp ? (exp < now ? "This token has expired." : "Not expired yet.") : "",
    };
  },
});

const relTime = (ms) => {
  const d = (ms - Date.now()) / 1000,
    a = Math.abs(d),
    rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [u, s] of [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ])
    if (a >= s) return rtf.format(Math.round(d / s), u);
  return rtf.format(Math.round(d), "second");
};
textTool({
  id: "timestamp",
  name: "Timestamp Converter",
  cat: "dev",
  icon: "hash",
  keys: "unix epoch time date iso 8601 milliseconds",
  desc: "Turn Unix timestamps into dates and dates into timestamps, in your time zone and UTC.",
  placeholder: "A timestamp or a date on each line, for example 1700000000 or 2026-12-06 09:00",
  options: [
    {
      id: "unit",
      label: "Timestamps are in",
      type: "select",
      default: "auto",
      choices: [
        ["auto", "Work it out from its length"],
        ["s", "Seconds"],
        ["ms", "Milliseconds"],
        ["us", "Microseconds"],
      ],
    },
  ],
  fn: ({ in: s }, o) => {
    const L = lines(s)
        .map((l) => l.trim())
        .filter(Boolean),
      rows = [];
    const show = (d, label) => [
      label,
      `${d.toISOString()} · ${d.toLocaleString()} · ${relTime(+d)} · Unix ${Math.floor(+d / 1000)} (${+d} ms)`,
    ];
    if (!L.length) rows.push(show(new Date(), "Now"));
    for (const l of L) {
      let d,
        label = l;
      if (/^-?\d+(\.\d+)?$/.test(l)) {
        const n = +l,
          /* seconds reach 11 digits in the year 5138, so a longer number is a finer unit */
          size = Math.abs(n),
          unit = o.unit !== "auto" ? o.unit : size < 1e11 ? "s" : size < 1e14 ? "ms" : size < 1e17 ? "us" : "ns";
        d = new Date(n * { s: 1000, ms: 1, us: 1e-3, ns: 1e-6 }[unit]);
        if (o.unit === "auto")
          label = `${l} (read as ${{ s: "seconds", ms: "milliseconds", us: "microseconds", ns: "nanoseconds" }[unit]})`;
      } else {
        const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?)?\s*(Z|UTC|GMT|[+-]\d\d(?::?\d\d)?)?$/i.exec(l);
        if (m) {
          const [y, mo, da, hh, mm, ss] = m.slice(1, 7).map((x) => +(x ?? 0)),
            zone = m[8];
          if (!(mo >= 1 && mo <= 12 && da >= 1 && da <= new Date(Date.UTC(y, mo, 0)).getUTCDate() && hh <= 23 && mm <= 59 && ss <= 59)) {
            rows.push([l, "Not a real date or time"]);
            continue;
          }
          /* without a zone it is the time on this clock, for a bare date as well */
          d = new Date(0);
          d.setFullYear(y, mo - 1, da);
          d.setHours(hh, mm, ss, +`0.${m[7] || 0}` * 1000);
          if (zone) {
            const [, sign, zh, zm] = /([+-])(\d\d):?(\d\d)?/.exec(zone) || [];
            d = new Date(
              new Date(0).setUTCFullYear(y, mo - 1, da) +
                ((hh * 60 + mm) * 60 + ss) * 1000 +
                +`0.${m[7] || 0}` * 1000 -
                (sign ? (sign === "-" ? -1 : 1) * (+zh * 60 + +(zm || 0)) * 60000 : 0),
            );
          }
        } else d = new Date(l);
      }
      rows.push(isNaN(d) ? [l, "Not a date or timestamp this can read"] : show(d, label));
    }
    return { el: kv(rows), text: rows.map((r) => r.join(": ")).join("\n") };
  },
});

textTool({
  id: "number-base",
  name: "Number Base Converter",
  cat: "dev",
  icon: "hash",
  keys: "binary hex hexadecimal octal decimal radix",
  desc: "Convert whole numbers of any size between binary, octal, decimal and hex.",
  placeholder: "One number per line, like 255, 0xff or 0b1010",
  options: [
    {
      id: "from",
      label: "Numbers are in",
      type: "select",
      default: "auto",
      choices: [
        ["auto", "Work it out (0x, 0b, 0o prefixes)"],
        ["2", "Binary"],
        ["8", "Octal"],
        ["10", "Decimal"],
        ["16", "Hex"],
      ],
    },
  ],
  fn: ({ in: s }, o) => {
    const rows = lines(s)
      .map((l) => l.trim().replace(/[_\s,]/g, ""))
      .filter(Boolean)
      .map((l) => {
        const neg = l.startsWith("-"),
          t = l.replace(/^[-+]/, ""),
          base = o.from !== "auto" ? +o.from : /^0x/i.test(t) ? 16 : /^0b/i.test(t) ? 2 : /^0o/i.test(t) ? 8 : 10;
        const digits = (
          o.from === "auto"
            ? t.replace(/^0[xbo]/i, "")
            : t.replace(/^0[xbo]/i, (m) =>
                (base === 16 && /x/i.test(m)) || (base === 2 && /b/i.test(m)) || (base === 8 && /o/i.test(m)) ? "" : m,
              )
        ).toLowerCase();
        if (
          !digits ||
          ![...digits].every((c) => {
            const v = parseInt(c, 36);
            return v < base;
          })
        )
          throw new Error(`"${l}" is not a base ${base} number.`);
        let n = 0n;
        for (const c of digits) n = n * BigInt(base) + BigInt(parseInt(c, 36));
        if (neg) n = -n;
        return [l, n];
      });
    return {
      el: rows.map(([l, n]) =>
        h(
          "div",
          { class: "chk" },
          h("h3", {}, l),
          kv([
            ["Binary", n.toString(2), true],
            ["Octal", n.toString(8), true],
            ["Decimal", n.toString(10), true],
            ["Hex", n.toString(16).toUpperCase(), true],
          ]),
        ),
      ),
      text: rows
        .map(([l, n]) => `${l}: bin ${n.toString(2)}, oct ${n.toString(8)}, dec ${n}, hex ${n.toString(16).toUpperCase()}`)
        .join("\n"),
    };
  },
});

textTool({
  id: "regex",
  name: "Regex Tester",
  cat: "dev",
  icon: "zoom",
  keys: "regular expression match test groups",
  desc: "Try a regular expression on sample text and see every match and capture group highlighted.",
  inLabel: "Test text",
  options: [
    { id: "pat", label: "Pattern", type: "text", default: "\\b\\w+@\\w+\\.\\w+\\b" },
    {
      id: "flags",
      label: "Flags",
      type: "text",
      default: "gi",
      hint: "g all matches, i ignore case, m multi-line, s dot matches line breaks, u Unicode.",
    },
  ],
  fn: async ({ in: s }, o) => {
    if (!o.pat) return {};
    const flags = [...new Set((o.flags || "") + "g")].filter((f) => "dgimsuyv".includes(f)).join("");
    try {
      new RegExp(o.pat, flags);
    } catch (e) {
      throw new Error("Not a valid pattern: " + e.message);
    }
    const { ms, more } = await runRegex({ kind: "match", src: o.pat, flags, s, max: REGEX_MAX }),
      parts = [];
    let at = 0;
    for (const m of ms) {
      if (m.index < at) continue;
      parts.push(s.slice(at, m.index), h("mark", {}, m.text || "⸱"));
      at = m.index + m.text.length;
    }
    parts.push(s.slice(at));
    return {
      note: more
        ? `Showing the first ${REGEX_MAX.toLocaleString()} matches; there are more.`
        : `${plural(ms.length, "match")}`.replace("matchs", "matches"),
      el: [
        h("div", { class: "textout" }, parts),
        ms.some((m) => m.caps.length) &&
          kv(
            ms.slice(0, 100).map((m, i) => [
              `Match ${i + 1}`,
              m.caps.map((g, k) => `$${k + 1} = ${g ?? "(none)"}`).join(" · ") +
                (m.groups
                  ? " · " +
                    Object.entries(m.groups)
                      .map(([k, v]) => `${k} = ${v}`)
                      .join(" · ")
                  : ""),
            ]),
          ),
      ],
    };
  },
});

const CRON_F = [
  ["minute", 0, 59],
  ["hour", 0, 23],
  ["day of the month", 1, 31],
  ["month", 1, 12],
  ["day of the week", 0, 7],
];
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" "),
  WDAYS = "sun mon tue wed thu fri sat".split(" ");
function parseCron(expr) {
  const macro = {
    "@yearly": "0 0 1 1 *",
    "@annually": "0 0 1 1 *",
    "@monthly": "0 0 1 * *",
    "@weekly": "0 0 * * 0",
    "@daily": "0 0 * * *",
    "@midnight": "0 0 * * *",
    "@hourly": "0 * * * *",
  }[expr.trim().toLowerCase()];
  const f = (macro || expr).trim().split(/\s+/);
  if (f.length !== 5) throw new Error("A cron schedule has five parts: minute, hour, day of the month, month and day of the week.");
  return f.map((p, i) => {
    const [name, lo, hi] = CRON_F[i],
      set = new Set(),
      num = (t) => {
        const k = i === 3 ? MONTHS.indexOf(t.toLowerCase()) + 1 : i === 4 ? WDAYS.indexOf(t.toLowerCase()) : -1;
        const v = k > 0 || (i === 4 && k === 0) ? k : /^\d+$/.test(t) ? +t : NaN;
        if (!(v >= lo && v <= hi)) throw new Error(`"${t}" is not a valid ${name}.`);
        return v;
      };
    for (const part of p.split(",")) {
      const bits = part.split("/"),
        [rng, st] = bits,
        ends = rng.split("-");
      if (bits.length > 2 || ends.length > 2 || (st != null && !/^\d+$/.test(st)))
        throw new Error(`"${part}" is not a valid ${name}: write a value, a range like 1-5, or a step like */15 with a whole number.`);
      const step = st == null ? 1 : +st;
      if (step < 1) throw new Error(`"${part}" has a step of 0. Use 1 or more.`);
      const [a, b] = rng === "*" ? [lo, hi] : ends.length === 2 ? ends.map(num) : [num(rng), st != null ? hi : num(rng)];
      if (a > b) throw new Error(`"${part}" runs backwards. Put the smaller ${name} first.`);
      for (let v = a; v <= b; v += step) set.add(i === 4 && v === 7 ? 0 : v);
    }
    /* star: the field starts with *, which is what makes cron require both day fields instead of either */
    return { set, any: p === "*", star: p.startsWith("*"), raw: p };
  });
}
textTool({
  id: "cron",
  name: "Cron Explainer",
  cat: "dev",
  icon: "hash",
  keys: "crontab schedule next run",
  desc: "Read a cron schedule in plain words and see the next times it will run.",
  placeholder: "*/15 9-17 * * mon-fri",
  fn: ({ in: s }) => {
    if (!s.trim()) return {};
    const [mi, hr, dom, mon, dow] = parseCron(s);
    const list = (x, names) =>
        [...x.set]
          .sort((a, b) => a - b)
          .map((v) => (names ? names[v] : v))
          .join(", "),
      pad = (n) => String(n).padStart(2, "0");
    const time =
      mi.set.size === 1 && hr.set.size === 1
        ? `at ${pad([...hr.set][0])}:${pad([...mi.set][0])}`
        : `${mi.any || mi.raw === "*/1" ? "every minute" : /^\*\/\d+$/.test(mi.raw) && 60 % +mi.raw.slice(2) === 0 ? `every ${mi.raw.slice(2)} minutes` : `at minute ${list(mi)}`}${hr.any ? "" : `, during hour ${list(hr)}`}`;
    const days = [
      !dom.any && `on day ${list(dom)} of the month`,
      !dow.any && `on ${list(dow, ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"])}`,
    ]
      .filter(Boolean)
      .join(dom.star || dow.star ? " and " : " or ");
    const desc =
      ((t) => t.charAt(0).toUpperCase() + t.slice(1))(
        [
          time,
          days,
          !mon.any &&
            `in ${list(mon, [, ..."January February March April May June July August September October November December".split(" ")])}`,
        ]
          .filter(Boolean)
          .join(", "),
      ) + ".";
    const next = [],
      d = new Date();
    d.setSeconds(0, 0);
    d.setMinutes(d.getMinutes() + 1);
    const dayOk = (x) => {
      const a = dom.set.has(x.getDate()),
        b = dow.set.has(x.getDay());
      return mon.set.has(x.getMonth() + 1) && (dom.star || dow.star ? a && b : a || b);
    };
    for (let day = 0; day < 366 * 5 && next.length < 8; day++) {
      const base = new Date(d.getFullYear(), d.getMonth(), d.getDate() + day);
      if (!dayOk(base)) continue;
      for (const hh of [...hr.set].sort((a, b) => a - b))
        for (const mm of [...mi.set].sort((a, b) => a - b)) {
          const t = new Date(base);
          t.setHours(hh, mm, 0, 0);
          if (t >= d && next.length < 8) next.push(t);
        }
    }
    return {
      text: desc,
      el: h(
        "div",
        { class: "chk" },
        h("h3", {}, "Next runs, in your time zone"),
        next.length
          ? h(
              "ul",
              {},
              next.map((t) =>
                h(
                  "li",
                  {},
                  t.toLocaleString(undefined, {
                    weekday: "short",
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                ),
              ),
            )
          : h("p", {}, "Never in the next five years."),
      ),
    };
  },
});

/* browsers report a parse failure as a <parsererror> element in their own namespace (HTML in Chromium and WebKit, Mozilla's in
   Firefox); a document that merely has an element of that name is still valid */
const xmlParseError = (doc) =>
  [...doc.getElementsByTagName("parsererror")].find((e) =>
    ["http://www.w3.org/1999/xhtml", "http://www.mozilla.org/newlayout/xml/parsererror.xml"].includes(e.namespaceURI),
  );
/* The DOCTYPE as written. The browser's own copy leaves out the part in [ ], where entities are declared. */
function doctypeOf(s) {
  const plain = s.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g, (m) => " ".repeat(m.length)),
    from = plain.indexOf("<!DOCTYPE");
  if (from < 0) return "";
  let quote = "",
    deep = 0;
  for (let i = from + 9; i < s.length; i++) {
    const c = plain[i];
    if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === "[" || c === "]") deep += c === "[" ? 1 : -1;
    else if (c === ">" && !deep) return s.slice(from, i + 1);
  }
  return "";
}
function fmtXml(node, ind, min, doctype) {
  const out = [],
    nl = min ? "" : "\n",
    step = min ? "" : "  ";
  const exact = (n, pre, attrs) => {
    const x = new XMLSerializer().serializeToString(n),
      e = x.indexOf(">");
    return out.push(pre + x.slice(0, e).replace(/ xmlns(:[\w.-]+)?="[^"]*"/g, (m) => (attrs.includes(m) ? m : "")) + x.slice(e));
  };
  const walk = (n, pre, keep = false) => {
    if (n.nodeType === 3) {
      if (n.nodeValue.trim()) out.push(pre + xmlEsc(n.nodeValue).replace(/&quot;/g, '"'));
      return;
    }
    if (n.nodeType === 4) return out.push(pre + `<![CDATA[${n.nodeValue}]]>`);
    if (n.nodeType === 8) return min ? null : out.push(pre + `<!--${n.nodeValue}-->`);
    if (n.nodeType === 7) return out.push(pre + `<?${n.target} ${n.data}?>`);
    if (n.nodeType === 10) return out.push(pre + doctype);
    if (n.nodeType !== 1) return;
    const sp = n.getAttribute("xml:space");
    keep = sp === "preserve" ? true : sp === "default" ? false : keep;
    const attrs = [...n.attributes]
      .map((a) => ` ${a.name}="${xmlEsc(a.value).replace(/[\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`)}"`)
      .join("");
    /* xml:space="preserve", set here or on a parent, means every space inside counts */
    if (keep) return exact(n, pre, attrs);
    /* a value that is only a space is still a value; one that holds a line break is taken for layout */
    if (n.childNodes.length && !n.children.length && !n.textContent.trim() && !/[\r\n]/.test(n.textContent)) return exact(n, pre, attrs);
    const kids = [...n.childNodes].filter((k) => !(k.nodeType === 3 && !k.nodeValue.trim()));
    if (!kids.length) return out.push(`${pre}<${n.nodeName}${attrs}/>`);
    /* text next to tags is part of the document, so mixed content is copied exactly as written, and so is CDATA */
    if (kids.some((k) => k.nodeType === 4 || (k.nodeType === 3 && k.nodeValue.trim()))) return exact(n, pre, attrs);
    out.push(`${pre}<${n.nodeName}${attrs}>`);
    for (const k of kids) walk(k, pre + step, keep);
    out.push(`${pre}</${n.nodeName}>`);
  };
  for (const k of node.childNodes) walk(k, ind);
  return out.join(nl);
}
textTool({
  id: "xml",
  name: "XML Formatter",
  cat: "dev",
  icon: "form",
  keys: "pretty print beautify minify validate svg",
  desc: "Indent or minify XML and check that it is well formed.",
  ext: "xml",
  outName: "formatted",
  options: [
    {
      id: "mode",
      label: "Do",
      type: "select",
      default: "fmt",
      choices: [
        ["fmt", "Format"],
        ["min", "Minify"],
      ],
    },
  ],
  fn: ({ in: s }, o) => {
    if (!s.trim()) return "";
    const doc = new DOMParser().parseFromString(s, "application/xml"),
      err = xmlParseError(doc);
    if (err)
      throw new Error(
        "Not well-formed XML: " + (err.textContent.split("\n").find((l) => /line|error/i.test(l)) || err.textContent).trim().slice(0, 200),
      );
    const decl = /^\s*<\?xml[^>]*\?>/.exec(s)?.[0].trim();
    return {
      text: (decl ? decl + (o.mode === "min" ? "" : "\n") : "") + fmtXml(doc, "", o.mode === "min", doctypeOf(s)),
      note: "Well-formed XML",
    };
  },
});

textTool({
  id: "escape",
  name: "Escape Strings",
  cat: "dev",
  icon: "text",
  keys: "json string javascript sql regex unicode unescape quotes backslash",
  desc: "Escape or unescape text for JSON and JavaScript strings, SQL, regular expressions and Unicode codes.",
  options: [
    {
      id: "mode",
      label: "Do",
      type: "select",
      default: "json",
      choices: [
        ["json", "Escape for a JSON or JavaScript string"],
        ["unjson", "Unescape a JSON string"],
        ["sql", "Escape for an SQL string (double single quotes)"],
        ["regex", "Escape for a regular expression"],
        ["uni", "Non-ASCII to \\u codes"],
        ["ununi", "\\u codes to characters"],
      ],
    },
  ],
  fn: ({ in: s }, o) => {
    if (o.mode === "json") return JSON.stringify(s).slice(1, -1);
    if (o.mode === "unjson") {
      try {
        /* quotes around the whole string come off; any other quote belongs to the text */
        const body = /^"[^"\\]*(?:\\[\s\S][^"\\]*)*"$/.test(s) ? s.slice(1, -1) : s;
        return JSON.parse(
          `"${body.replace(/\\[\s\S]|["\0-\x1f]/g, (c) => (c === '"' ? '\\"' : c.length > 1 ? c : JSON.stringify(c).slice(1, -1)))}"`,
        );
      } catch {
        throw new Error("This has a backslash code that is not valid in JSON.");
      }
    }
    if (o.mode === "sql") return s.replaceAll("'", "''");
    if (o.mode === "regex") return reEscape(s);
    if (o.mode === "uni")
      return [...s]
        .map((c) => {
          const k = c.codePointAt(0);
          return k < 128 ? c : k > 0xffff ? `\\u{${k.toString(16)}}` : "\\u" + k.toString(16).padStart(4, "0");
        })
        .join("");
    return s.replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})/gi, (m, a, b) => String.fromCodePoint(parseInt(a || b, 16)));
  },
});

function parseColor(s) {
  const c = document.createElement("canvas").getContext("2d");
  s = s.trim();
  /* an unreadable colour leaves each probe in place; a readable one replaces both with the same value, even when it equals one probe */
  const got = ["#000001", "#000002"].map((probe) => {
    c.fillStyle = probe;
    c.fillStyle = s;
    return c.fillStyle;
  });
  if (got[0] !== got[1]) return null;
  const nums = (t) =>
    t
      .replace(/^[^(]*\((?:\s*[a-z][\w-]*\s)?/, "")
      .match(/-?[\d.]+(?:e[-+]?\d+)?|none/gi)
      .map((x) => (x === "none" ? 0 : +x));
  /* oklch(), lab(), color() and the like can be past what sRGB holds. Firefox's canvas cuts them down without a word, so the page's own
     styles are asked for the same colour in sRGB, which they give uncut */
  if (/^(?!rgb|hsl|hwb)[a-z-]+\(/i.test(s)) {
    const e = document.createElement("i");
    e.style.color = `color(from ${s} srgb r g b / alpha)`;
    document.body.append(e);
    const t = e.style.color && getComputedStyle(e).color;
    e.remove();
    if (t.startsWith("color(srgb ")) {
      const m = nums(t),
        out = m.slice(0, 3).map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255));
      /* the nearest sRGB can show */
      return Object.assign([...out, m[3] ?? 1], { beyond: m.slice(0, 3).some((x) => x < -0.002 || x > 1.002) });
    }
  }
  const v = got[0];
  if (v.startsWith("#")) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).concat(1);
  if (!v.startsWith("rgb")) return null;
  const m = nums(v);
  return [m[0], m[1], m[2], m[3] ?? 1];
}
const lum = ([r, g, b]) => {
  const f = (x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
/* a see-through colour as it looks over a solid one */
const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
textTool({
  id: "color",
  name: "Color Converter and Contrast",
  cat: "dev",
  icon: "drop",
  keys: "colour hex rgb hsl hsv cmyk wcag accessibility contrast checker",
  desc: "Convert a colour between HEX, RGB, HSL, HSV and CMYK, and check its contrast against another for accessibility.",
  inLabel: "Colour",
  placeholder: "#16296b, rgb(22 41 107), hsl(227 66% 25%), oklch(0.3 0.12 265) or a name like teal",
  options: [{ id: "bg", label: "Check contrast against", type: "text", default: "#ffffff" }],
  fn: ({ in: s }, o) => {
    const c = parseColor(s || "#16296b");
    if (!c) throw new Error("That is not a colour this can read.");
    const [r, g, b, a] = c,
      R = r / 255,
      G = g / 255,
      B = b / 255,
      mx = Math.max(R, G, B),
      mn = Math.min(R, G, B),
      d = mx - mn,
      l = (mx + mn) / 2;
    const hue = d === 0 ? 0 : mx === R ? 60 * (((G - B) / d) % 6) : mx === G ? 60 * ((B - R) / d + 2) : 60 * ((R - G) / d + 4),
      H = Math.round((hue + 360) % 360);
    const sl = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)),
      sv = mx === 0 ? 0 : d / mx,
      k = 1 - mx,
      pc = (x) => Math.round(x * 100);
    const hx =
      "#" +
      [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("") +
      (a < 1
        ? Math.round(a * 255)
            .toString(16)
            .padStart(2, "0")
        : "");
    const bgIn = parseColor(o.bg || "#ffffff"),
      bg = bgIn && over(bgIn, [255, 255, 255, 1]),
      rows = [
        ["HEX", hx, true],
        ["RGB", `rgb(${r}, ${g}, ${b}${a < 1 ? ", " + a : ""})`, true],
        ["HSL", `hsl(${H}, ${pc(sl)}%, ${pc(l)}%)`, true],
        ["HSV", `hsv(${H}, ${pc(sv)}%, ${pc(mx)}%)`, true],
        [
          "CMYK",
          k === 1
            ? "cmyk(0%, 0%, 0%, 100%)"
            : `cmyk(${pc((1 - R - k) / (1 - k))}%, ${pc((1 - G - k) / (1 - k))}%, ${pc((1 - B - k) / (1 - k))}%, ${pc(k)}%)`,
          true,
        ],
      ];
    const rate = (x) =>
      `${dec(x, 2)} : 1 · ${x >= 7 ? "passes AAA" : x >= 4.5 ? "passes AA" : x >= 3 ? "passes AA for large text only" : "fails"}`;
    /* the colour is checked as text, blended over each background the way a screen shows it */
    const vs = (bk) => rate(contrast(over(c, bk), bk)),
      W = [255, 255, 255, 1],
      K = [0, 0, 0, 1];
    return {
      note: c.beyond ? "This colour is more vivid than sRGB can show. These are the nearest values." : "",
      el: [
        h(
          "div",
          {
            class: "swatch",
            style: { background: `rgb(${(bg || W).slice(0, 3).map(Math.round).join(",")})`, color: `rgba(${r},${g},${b},${a})` },
          },
          "Sample text Aa",
        ),
        kv(rows),
        h(
          "div",
          { class: "chk" },
          h("h3", {}, "Contrast (WCAG 2)"),
          kv([bg ? [`Against ${o.bg}`, vs(bg)] : [o.bg, "Not a colour this can read"], ["Against white", vs(W)], ["Against black", vs(K)]]),
        ),
      ],
    };
  },
});

textTool({
  id: "chmod",
  name: "Chmod Calculator",
  cat: "dev",
  icon: "lock",
  keys: "unix linux file permissions octal rwx",
  desc: "Turn Unix file permissions like 755 into rwxr-xr-x and back, with who can read, write and run the file.",
  placeholder: "755 or rwxr-xr-x",
  fn: ({ in: s }) => {
    const t = (s || "644").trim();
    let bits;
    if (/^[0-7]{3,4}$/.test(t)) bits = parseInt(t, 8);
    else if (/^[-dl]?[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(t)) {
      const p = t.length === 10 ? t.slice(1) : t;
      bits = 0;
      [...p].forEach((c, i) => {
        const exec = i % 3 === 2;
        if (c !== "-" && !(exec && /[ST]/.test(c))) bits |= 1 << (8 - i);
        if (exec && /[sStT]/i.test(c)) bits |= 1 << (11 - Math.floor(i / 3));
      });
    } else throw new Error("Write three or four octal digits like 755, or nine letters like rwxr-xr-x.");
    const sym = [0, 1, 2]
      .map((g) => {
        const v = (bits >> (6 - 3 * g)) & 7,
          sp = (bits >> (11 - g)) & 1,
          x = v & 1;
        return (v & 4 ? "r" : "-") + (v & 2 ? "w" : "-") + (sp ? (g === 2 ? (x ? "t" : "T") : x ? "s" : "S") : x ? "x" : "-");
      })
      .join("");
    const oct = (bits >> 9 ? (bits >> 9).toString(8) : "") + [6, 3, 0].map((sh) => (bits >> sh) & 7).join("");
    const who = (g, n) => {
      const v = (bits >> (6 - 3 * g)) & 7;
      return [n, ["read", "write", "run"].filter((_, i) => v & (4 >> i)).join(", ") || "nothing"];
    };
    return {
      el: kv([
        ["Octal", oct, true],
        ["Letters", sym, true],
        ["Command", `chmod ${oct} file`, true],
        who(0, "Owner can"),
        who(1, "Group can"),
        who(2, "Everyone else can"),
      ]),
    };
  },
});
