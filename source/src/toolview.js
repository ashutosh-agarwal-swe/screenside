/* ---------- tool registry and the generic tool bench ---------- */
const TOOLS = [],
  TOOL = {};
const STUDENT_TOOLS = new Set([
  "compress",
  "fit-size",
  "merge",
  "ocr",
  "to-pdf",
  "word-to-pdf",
  "excel-to-pdf",
  "ppt-to-pdf",
  "jpg-to-pdf",
  "converter",
]);
const CATS = {
  org: ["Organize", "--c-org"],
  conv: ["Compress and convert", "--c-conv"],
  edit: ["View and edit", "--c-edit"],
  sec: ["Sign and protect", "--c-sec"],
  img: ["Images", "--c-img"],
  text: ["Text", "--c-text"],
  dev: ["Developer", "--c-dev"],
};
function tool(def) {
  TOOLS.push(def);
  TOOL[def.id] = def;
  return def;
}
const alias = (base, over) => tool({ ...TOOL[base], ...over });
const MIME = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  zip: "application/zip",
  txt: "text/plain",
  csv: "text/csv",
  webp: "image/webp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  json: "application/json",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const accepts = (t, kind) => t.accept.includes("*") || t.accept.includes(kind);
const acceptAttr = (t) =>
  t.accept.includes("*")
    ? ""
    : t.accept
        .map((k) => (k === "pdf" ? ".pdf,application/pdf" : k === "image" ? "image/*,.tif,.tiff,.heic,.heif,.psd" : "." + k))
        .join(",");
const acceptText = (t) =>
  t.accept.includes("*")
    ? "PDF, images, Office and text files"
    : t.accept.map((k) => (k === "pdf" ? "PDF" : k === "image" ? "JPG, PNG, HEIC, TIFF, PSD, WebP, GIF, BMP" : k.toUpperCase())).join(", ");
const bytesOf = async (e) => e.bytes || (e.bytes = await readBytes(e.file));
const freshDoc = async (e) => loadDoc(await bytesOf(e));

/* gen changes whenever the open tool session ends (another tool, the same tool again, home); rev whenever its inputs change.
   Async work captures both and drops its result if either moved on. */
const TV = { t: null, files: [], opts: {}, out: null, err: "", busy: false, dyn: null, statusEl: null, x: {}, gen: 0, rev: 0 };
/* object URLs made for thumbnails and previews of the current inputs; released whenever those inputs or the tool change */
const tempUrls = new Set();
const tempUrl = (blob) => {
  const u = URL.createObjectURL(blob);
  tempUrls.add(u);
  return u;
};
const releaseUrls = () => {
  for (const u of tempUrls) URL.revokeObjectURL(u);
  tempUrls.clear();
};
/* pdf.js documents opened for files no longer in the list */
const releaseFiles = (old, keep = []) => {
  for (const e of old)
    if (!keep.includes(e) && e.js) {
      Promise.resolve(e.js).then(
        (j) => j.destroy?.(),
        () => {},
      );
      e.js = null;
    }
};
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const abortErr = () => Object.assign(new Error("Stopped."), { name: "AbortError" });
/* runs fn on every item, at most n at a time */
async function inPool(items, n, fn) {
  const it = items[Symbol.iterator]();
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      for (const x of it) await fn(x);
    }),
  );
}
function openTool(t, files) {
  TV.job?.abort();
  releaseUrls();
  releaseFiles(TV.files);
  Object.assign(TV, {
    t,
    files: [],
    opts: {},
    out: null,
    err: "",
    busy: false,
    job: null,
    dyn: null,
    x: {},
    loading: false,
    gen: TV.gen + 1,
  });
  for (const o of t.options || []) if (o.id) TV.opts[o.id] = o.default;
  Object.assign(TV.opts, t.preset || {});
  drawBench();
  if (files?.length) tvAdd(files);
}
async function prepPdf(e, t) {
  try {
    e.bytes = await readBytes(e.file);
    e.doc = await loadDoc(e.bytes);
    e.pages = e.doc.getPageCount();
  } catch (err) {
    if (err?.code === "encrypted" && t.allowLocked) e.locked = true;
    else if (err?.code !== "encrypted" && t.allowBroken) {
      e.broken = true;
      e.doc = null;
    } else e.err = friendlyError(err);
  }
}
async function tvAdd(list) {
  const t = TV.t;
  let added = 0;
  for (const f of list) {
    const kind = kindOf(f);
    if (!accepts(t, kind)) {
      const old = /^(doc|xls|ppt)$/.test(kind) && t.accept.includes(kind + "x");
      toast(
        old
          ? `${f.name}: old binary Office files cannot be read here. Open it in Office or LibreOffice and save it as .${kind}x first.`
          : `${f.name}: ${t.name} takes ${acceptText(t)} files.`,
      );
      continue;
    }
    if (!t.multi) TV.files = [];
    TV.files.push({ file: f, name: f.name, size: f.size, kind });
    added++;
  }
  if (added) tvPrep();
}
/* (Re)loads the current file list; a file-list edit while loading restarts it, so the latest call always clears TV.loading. */
async function tvPrep() {
  const t = TV.t,
    gen = TV.gen,
    rev = ++TV.rev,
    files = TV.files,
    live = () => TV.gen === gen && TV.rev === rev;
  releaseUrls();
  releaseFiles(TV.prepped || [], files);
  TV.prepped = [...files];
  /* an option marked reset is a consent given for the files it was shown for, so a changed file list clears it */
  for (const o of t.options || []) if (o.reset) TV.opts[o.id] = o.default;
  TV.out = null;
  TV.err = "";
  TV.dyn = null;
  TV.x = {};
  TV.loading = true;
  drawBench();
  try {
    /* two files are read at a time, so a large batch does not hold every file in memory at once */
    await inPool(
      files.filter((e) => e.kind === "pdf" && (e.prep || !e.bytes)),
      2,
      (e) => (e.prep ||= prepPdf(e, t)),
    );
    if (live() && t.prepare && files.every((e) => !e.err)) {
      const opts = { ...TV.opts };
      try {
        const dyn = await t.prepare(files, opts);
        if (live()) TV.dyn = dyn;
      } finally {
        if (live()) Object.assign(TV.opts, opts);
      }
    }
  } catch (e) {
    console.warn(e);
    Diag.add("tool", e);
    if (live()) TV.err = friendlyError(e);
  }
  if (!live()) return;
  TV.loading = false;
  if (t.editor && files[0] && !files[0].err && !TV.err) return App.editor.open(t, files[0]);
  drawBench();
}
function pickFiles(camera) {
  const i = $("toolFile");
  i.accept = acceptAttr(TV.t);
  i.multiple = !!TV.t.multi && !camera;
  camera ? i.setAttribute("capture", "environment") : i.removeAttribute("capture");
  i.value = "";
  i.click();
}
function canShare(f) {
  try {
    return !!navigator.canShare?.({ files: [new File([f.blob], f.name, { type: f.blob.type })] });
  } catch {
    return false;
  }
}
async function shareFile(f) {
  try {
    await navigator.share({ files: [new File([f.blob], f.name, { type: f.blob.type })], title: f.name });
  } catch (e) {
    if (e?.name !== "AbortError") toast("Sharing is not available here. Download the file instead.");
  }
}
$("toolFile").addEventListener("change", (e) => tvAdd([...e.target.files]));
const progress = (msg) => {
  if (TV.statusEl) TV.statusEl.textContent = msg;
};
const inputsChanged = () => {
  if (TV.loading) return tvPrep();
  cancelRun("The files changed, so the run was stopped. Run it again.");
  TV.rev++;
  TV.out = null;
};
/* a result belongs to the options it was made with: changing one takes the result (and its Download, Preview, Share and
   hand-off buttons) off the page at once, and a run still going is dropped when it ends */
const optsChanged = () => {
  if (TV.loading) return;
  TV.rev++;
  cancelRun("The options changed, so the run was stopped. Run it again.");
  if (TV.out) {
    TV.out = null;
    $("bench").querySelector(".panel.res.tvres")?.remove();
  }
};
/* stops the running job: its signal aborts workers, its progress calls throw, and whatever it returns is dropped */
function cancelRun(msg) {
  const ac = TV.job;
  if (!ac) return;
  ac.abort();
  TV.job = null;
  TV.busy = false;
  TV.rev++;
  TV.err = msg;
  drawBench();
}
function normOut(res) {
  const o = Array.isArray(res) ? { files: res } : res;
  o.files = (o.files || []).map((f) => {
    const blob = toBlob(f.data, MIME[extOf(f.name)]);
    return { ...f, blob, size: blob.size };
  });
  return o;
}
async function tvRun() {
  const t = TV.t;
  if (TV.busy) return;
  if (TV.files.length < (t.min || 1)) {
    TV.err = `Add at least ${t.min} files.`;
    return drawBench();
  }
  const gen = TV.gen,
    rev = TV.rev,
    ac = new AbortController(),
    job = { files: [...TV.files], opts: { ...TV.opts }, dyn: TV.dyn, x: TV.x };
  const mine = () => TV.gen === gen && TV.rev === rev && !ac.signal.aborted;
  TV.busy = true;
  TV.job = ac;
  TV.err = "";
  TV.out = null;
  drawBench();
  progress("Working…");
  await sleep0();
  const t0 = performance.now();
  try {
    const res = await t.run({
      ...job,
      signal: ac.signal,
      progress: (msg) => {
        if (ac.signal.aborted) throw abortErr();
        if (mine()) progress(msg);
      },
    });
    if (mine()) {
      TV.out = normOut(res);
      for (const o of [...(t.options || []), ...(TV.dyn || [])]) if (o.type === "password") TV.opts[o.id] = "";
    }
  } catch (e) {
    if (!ac.signal.aborted) {
      console.warn(e);
      Diag.add("tool", e);
    }
    if (mine()) TV.err = friendlyError(e);
  }
  if (TV.job !== ac) return;
  TV.job = null;
  TV.busy = false;
  drawBench();
  if (TV.out) Diag.time(t.id, performance.now() - t0);
  announce(TV.err || (TV.out ? `Finished. ${TV.out.note || "Done"}. The result is below.` : ""));
}
/* the tools word their own refusals; anything else is a fault, and "x is undefined" helps nobody */
function friendlyError(e) {
  if (e instanceof RangeError || /out of memory|allocation|Array buffer/i.test(e?.message || ""))
    return "This device ran out of memory. Close other tabs, or try a smaller file or fewer pages.";
  if (e instanceof TypeError || e instanceof ReferenceError)
    return "Something in this file could not be handled, so nothing was saved. If it is a PDF, try Repair PDF first.";
  return e?.message || String(e);
}
function tvFinish(res) {
  TV.out = normOut(res);
  TV.err = "";
  App.show("tool");
  drawBench();
  $("toolTitle")?.focus({ preventScroll: true });
  announce(`Finished. ${TV.out.note || "Done"}. The result is below.`);
}
function handoff(id, files) {
  App.pending = files;
  if (location.hash.slice(1) === id) App.go();
  else location.hash = id;
}
async function tryDownload(name, data) {
  try {
    await saveFile(name, data);
  } catch (e) {
    toast(saveErrorText(e));
  }
}

function fieldEl(o) {
  const id = "o-" + o.id,
    v = TV.opts[o.id],
    set = (val, redraw) => {
      if (Object.is(TV.opts[o.id], val)) return;
      TV.opts[o.id] = val;
      optsChanged();
      if (redraw) drawBench();
    };
  let input;
  if (o.type === "info") return h("div", { class: "field wide" }, h("small", {}, o.label));
  if (o.type === "select")
    input = h(
      "select",
      { id, onchange: (e) => set(e.target.value, true) },
      o.choices.map(([val, lab]) => h("option", { value: val, selected: String(v) === String(val) }, lab)),
    );
  else if (o.type === "multi")
    input = h(
      "select",
      {
        id,
        multiple: true,
        size: Math.min(8, Math.max(3, o.choices.length)),
        onchange: (e) => set([...e.target.selectedOptions].map((x) => x.value)),
      },
      o.choices.map(([val, lab]) => h("option", { value: val, selected: (v || []).includes(val) }, lab)),
    );
  else if (o.type === "check")
    return h(
      "div",
      { class: "field" + (o.wide ? " wide" : "") },
      h(
        "label",
        { class: "ck", for: id },
        h("input", { type: "checkbox", id, checked: !!v, onchange: (e) => set(e.target.checked, true) }),
        o.label,
      ),
      o.hint && h("small", {}, o.hint),
    );
  else if (o.type === "range") {
    const lab = h("small", {}, (o.fmt || String)(v));
    input = h("input", {
      type: "range",
      id,
      min: o.min,
      max: o.max,
      step: o.step || 1,
      value: v,
      oninput: (e) => {
        set(+e.target.value);
        lab.textContent = (o.fmt || String)(+e.target.value);
      },
    });
    return h("div", { class: "field" }, h("label", { for: id }, o.label), input, lab);
  } else if (o.type === "textarea")
    input = h("textarea", { id, rows: o.rows, placeholder: o.placeholder || "", oninput: (e) => set(e.target.value) }, v || "");
  else
    input = h("input", {
      type: o.type || "text",
      id,
      value: v ?? "",
      placeholder: o.placeholder || "",
      min: o.min,
      max: o.max,
      step: o.step,
      autocomplete: "off",
      spellcheck: false,
      oninput: (e) => set(o.type === "number" ? +e.target.value : e.target.value),
    });
  return h(
    "div",
    { class: "field" + (o.wide ? " wide" : "") },
    h("label", { for: id }, o.label),
    input,
    o.hint && h("small", {}, typeof o.hint === "function" ? o.hint(TV) : o.hint),
  );
}
/* The bench is drawn afresh on every change, which would drop the keyboard focus to the top of the page: put it back where it was. */
function drawBench() {
  const on = document.activeElement,
    id = TV.focus || ($("bench").contains(on) ? on.id : "");
  TV.focus = "";
  paintBench();
  /* Run gives way to Stop while a job is going, and the other way round */
  const el = id && ((id === "tvRun" && TV.busy && $("tvStop")) || (id === "tvStop" && !TV.busy && $("tvRun")) || $(id));
  if (!el) return;
  (el.disabled ? [...(el.closest(".frow")?.querySelectorAll("button") || [])].find((b) => !b.disabled) || $("toolTitle") : el).focus({
    preventScroll: true,
  });
}
function paintBench() {
  const t = TV.t,
    B = $("bench");
  B.style.setProperty("--c", `var(${CATS[t.cat][1]})`);
  const head = [
    h("div", {}, h("a", { class: "crumb", href: "#home", html: ic("back") + " All tools" })),
    h(
      "div",
      { class: "thead" },
      h("h1", { id: "toolTitle", tabindex: "-1" }, t.name),
      h("p", {}, t.desc),
      t.note && h("p", { class: "note" }, t.note),
    ),
  ];
  const kids = [];
  /* the tool's name on its category colour, and the work beside it */
  const lay = (work) =>
    B.replaceChildren(h("div", { class: "side" }, h("div", { class: "side-in" }, head)), h("div", { class: "work" }, work));
  if (t.page) return lay(t.page(TV));
  if (!TV.files.length) {
    kids.push(
      h(
        "div",
        { class: "drop" },
        h(
          "div",
          { class: "runrow", style: { justifyContent: "center" } },
          t.camera && h("button", { class: "btn primary big", html: ic("scan") + "Take a photo", onclick: () => pickFiles(true) }),
          h("button", {
            class: "btn big" + (t.camera ? "" : " primary"),
            id: "tvPick",
            html: ic("plus") + (t.multi ? "Choose files" : "Choose file"),
            onclick: () => pickFiles(),
          }),
        ),
        h("div", {}, "or drop ", t.multi ? "files" : "a file", " here"),
        h("small", {}, "Takes: " + acceptText(t)),
      ),
    );
  } else {
    const rows = TV.files.map((e, i) =>
      h(
        "div",
        { class: "frow" },
        h("span", { class: "nm", title: e.name }, e.name),
        e.err
          ? h("span", { class: "er" }, e.err)
          : h(
              "span",
              { class: "mt" },
              [fmtSize(e.size), e.pages && plural(e.pages, "page"), e.locked && "locked", e.broken && "damaged"].filter(Boolean).join(", "),
            ),
        t.multi &&
          TV.files.length > 1 && [
            h("button", {
              class: "x",
              id: "f-up-" + i,
              title: "Move up",
              "aria-label": "Move up " + e.name,
              disabled: i === 0,
              html: ic("up"),
              onclick: () => {
                TV.files.splice(i - 1, 0, TV.files.splice(i, 1)[0]);
                TV.focus = "f-up-" + (i - 1);
                inputsChanged();
                drawBench();
              },
            }),
            h("button", {
              class: "x",
              id: "f-dn-" + i,
              title: "Move down",
              "aria-label": "Move down " + e.name,
              disabled: i === TV.files.length - 1,
              html: ic("dn"),
              onclick: () => {
                TV.files.splice(i + 1, 0, TV.files.splice(i, 1)[0]);
                TV.focus = "f-dn-" + (i + 1);
                inputsChanged();
                drawBench();
              },
            }),
          ],
        h("button", {
          class: "x",
          title: "Remove",
          "aria-label": "Remove " + e.name,
          html: ic("x"),
          onclick: () => {
            TV.files.splice(i, 1);
            inputsChanged();
            TV.dyn = null;
            drawBench();
          },
        }),
      ),
    );
    kids.push(
      h(
        "div",
        { class: "panel" },
        h("h2", {}, t.listTitle || (t.multi ? "Files, in output order" : "File")),
        rows,
        h(
          "div",
          { class: "runrow" },
          t.camera && h("button", { class: "btn", html: ic("scan") + "Take another photo", onclick: () => pickFiles(true) }),
          h("button", {
            class: "btn",
            id: "tvPick",
            html: ic("plus") + (t.multi ? "Add more" : "Choose another file"),
            onclick: () => pickFiles(),
          }),
        ),
      ),
    );
    const blocked = TV.files.some((e) => e.err) || TV.loading;
    if (t.panel && !blocked) kids.push(t.panel(TV));
    else if (!t.editor) {
      const opts = [...(t.options || []), ...(TV.dyn || [])].filter((o) => !o.show || o.show(TV.opts, TV));
      if (opts.length) kids.push(h("div", { class: "panel" }, h("h2", {}, "Options"), h("div", { class: "fields" }, opts.map(fieldEl))));
      if (t.preview && !blocked) kids.push(t.preview(TV));
      TV.statusEl = h("span", { class: "status" + (TV.err ? " err" : ""), role: "status" }, TV.err || (TV.loading ? "Reading…" : ""));
      kids.push(
        h(
          "div",
          { class: "runrow" },
          h(
            "button",
            { class: "btn primary big", id: "tvRun", disabled: TV.busy || blocked, onclick: tvRun },
            TV.busy ? "Working…" : t.verb || t.name,
          ),
          TV.busy && h("button", { class: "btn", id: "tvStop", onclick: () => cancelRun("Stopped. Nothing was saved.") }, "Stop"),
          TV.statusEl,
        ),
      );
    }
    if (t.editor && TV.err) kids.push(h("p", { class: "status err" }, TV.err));
    if (TV.out) kids.push(resultPanel(t, TV.out));
  }
  if (SITE.campus && STUDENT_TOOLS.has(t.id)) {
    kids.push(
      h(
        "p",
        { class: "student-note" },
        h("b", {}, "For students: "),
        "Applying for internships or co-op? ",
        h("a", { href: SITE.campus, target: "_blank", rel: "noopener noreferrer" }, "Screenside Campus"),
        " keeps track of your applications and the people you meet.",
      ),
    );
  }
  lay(kids.filter(Boolean));
}
function resultPanel(t, o) {
  const next = TOOLS.filter((x) => x.accept.includes("pdf") && x.id !== t.id && !x.base && !x.link);
  const rows = o.files.map((f) =>
    h(
      "div",
      { class: "frow" },
      h("span", { class: "nm", title: f.name }, f.name),
      h(
        "span",
        { class: "mt" },
        [f.sizeText || fmtSize(f.size), f.note, f.locked && "opens only with its password"].filter(Boolean).join(", "),
      ),
      extOf(f.name) === "pdf" &&
        /* choosing only picks: a list that jumps away at the first arrow key cannot be used from the keyboard */
        h(
          "span",
          { class: "nextin" },
          h(
            "select",
            {
              "aria-label": `Continue with ${f.name} in another tool`,
              onchange: (e) => (e.target.nextElementSibling.hidden = !e.target.value),
            },
            h("option", { value: "" }, "Continue in…"),
            next.map((x) => h("option", { value: x.id }, x.name)),
          ),
          h(
            "button",
            {
              class: "btn",
              hidden: true,
              onclick: (e) => handoff(e.target.previousElementSibling.value, [new File([f.blob], f.name, { type: "application/pdf" })]),
            },
            "Go",
          ),
        ),
      extOf(f.name) === "pdf" &&
        !f.locked &&
        h("button", {
          class: "btn",
          html: ic("eye") + "Preview",
          onclick: async () => App.editor.open(TOOL.reader, { name: f.name, bytes: new Uint8Array(await f.blob.arrayBuffer()) }),
        }),
      canShare(f) && h("button", { class: "btn", onclick: () => shareFile(f) }, "Share"),
      h("button", { class: "btn primary", html: ic("down") + "Download", onclick: () => tryDownload(f.name, f.blob) }),
    ),
  );
  return h(
    "div",
    { class: "panel res tvres" },
    h("div", { class: "ok" + (o.warn ? " warn" : ""), html: ic(o.warn ? "x" : "check") + esc(o.note || "Done") }),
    o.el,
    rows,
    o.text != null && h("div", { class: "textout", tabindex: 0 }, o.text),
    h(
      "div",
      { class: "runrow" },
      o.files.length > 1 &&
        h("button", {
          class: "btn",
          html: ic("down") + "Download all (.zip)",
          onclick: async () => tryDownload(t.id + ".zip", await makeZip(o.files.map((f) => ({ name: f.name, data: f.blob })))),
        }),
      o.text != null &&
        h("button", {
          class: "btn",
          html: ic("copy") + "Copy text",
          onclick: async (e) => {
            try {
              await navigator.clipboard.writeText(o.text);
              toast("Copied.");
            } catch {
              toast("Copy was blocked. Select the text and copy it by hand.");
            }
          },
        }),
      h("button", { class: "btn", onclick: () => openTool(t) }, "Start over"),
    ),
  );
}
/* dropping files on the bench */
let tvDepth = 0;
const tvDragOk = (e) => $("v-tool").classList.contains("on") && [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => {
  if (tvDragOk(e)) {
    e.preventDefault();
    tvDepth++;
    document.body.classList.add("tooldrag");
  }
});
addEventListener("dragover", (e) => {
  if (tvDragOk(e)) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }
});
addEventListener("dragleave", (e) => {
  if (tvDragOk(e) && --tvDepth <= 0) {
    tvDepth = 0;
    document.body.classList.remove("tooldrag");
  }
});
addEventListener("drop", (e) => {
  if (!tvDragOk(e)) return;
  e.preventDefault();
  tvDepth = 0;
  document.body.classList.remove("tooldrag");
  tvAdd([...e.dataTransfer.files]);
});

/* home: the markup is written into the page by build.py; this makes the search box, the category tabs and the sheet of paper work */
let homeCat = "";
/* The files lying on the home sheet. They stay there while one tool after another is tried, and are only ever held in memory. */
const Leaf = { files: [], state: "", gen: 0 };
/* can this tool start with the files on the sheet? a locked or damaged PDF leaves only the tools that can deal with one */
const fitsLeaf = (t) =>
  !Leaf.files.length ||
  (!t.link &&
    t.accept.length > 0 &&
    (t.multi || t.view === "organize" || Leaf.files.length === 1) &&
    Leaf.files.every((f) => accepts(t, kindOf(f))) &&
    (Leaf.state !== "locked" || t.allowLocked) &&
    (Leaf.state !== "damaged" || t.allowBroken));
function drawHome(q = $("search").value) {
  q = q.trim().toLowerCase();
  const activeCat = q ? "" : homeCat,
    fit = TOOLS.filter(fitsLeaf),
    onLeaf = Leaf.files.length > 0;
  for (const b of $("catBar").children) {
    const on = b.dataset.cat === activeCat,
      n = b.dataset.cat ? fit.filter((t) => t.cat === b.dataset.cat).length : fit.length;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.querySelector(".n").textContent = n;
    b.hidden = !n && !on;
  }
  let shown = 0;
  const secs = Object.entries(CATS)
    .map(([cat, [title, c]]) => {
      if (activeCat && activeCat !== cat) return false;
      const list = fit.filter((t) => t.cat === cat && (!q || matchesTool(t, q)));
      shown += list.length;
      return (
        list.length &&
        h(
          "section",
          { class: "cat", style: { "--c": `var(${c})` } },
          h("h2", {}, title, h("span", { class: "cat-n" }, String(list.length))),
          h(
            "div",
            { class: "tgrid" },
            list.map((t) =>
              h(
                "a",
                { class: "tcard", href: t.link || "#" + t.id },
                h("span", { class: "ti", html: ic(t.icon) }),
                h("span", {}, h("b", {}, t.name), h("small", {}, t.desc)),
              ),
            ),
          ),
        )
      );
    })
    .filter(Boolean);
  const what = Leaf.files.length === 1 ? Leaf.files[0].name : `these ${Leaf.files.length} files`;
  $("homeBody").replaceChildren(
    ...(secs.length
      ? secs
      : [
          h(
            "p",
            { class: "none" },
            q
              ? "No tool matches that search. Try a shorter word, or clear the box."
              : `None of the tools can open ${what}. They take ${acceptText({ accept: ["*"] })}.`,
          ),
        ]),
  );
  $("homeCount").replaceChildren(
    ...(q || onLeaf
      ? [
          h("span", {}, onLeaf ? `${plural(shown, "tool")} can open ${what}` : `${plural(shown, "tool")} found`),
          h(
            "button",
            {
              type: "button",
              class: "btn",
              onclick: () => {
                homeCat = $("search").value = "";
                setLeaf([]);
              },
            },
            "Show all tools",
          ),
        ]
      : []),
  );
}
/* puts files on the sheet, or clears it */
async function setLeaf(files) {
  const gen = ++Leaf.gen;
  Object.assign(Leaf, { files, state: "" });
  if (files.length) homeCat = $("search").value = "";
  paintLeaf();
  drawHome();
  if (!files.length) return $("leafPick").focus({ preventScroll: true });
  const f = files[0],
    kind = kindOf(f);
  let cv = null,
    pages = 0;
  try {
    if (kind === "pdf")
      await withJs(await readBytes(f), async (js) => {
        pages = js.numPages;
        cv = (await renderPage(js, 1, { maxSide: 900 })).cv;
      });
    else if (kind === "image") cv = await toCanvas(f);
  } catch (e) {
    if (kind === "pdf") Leaf.state = e?.code === "password" ? "locked" : "damaged";
  }
  if (gen !== Leaf.gen) return;
  paintLeaf(cv, pages);
  if (Leaf.state) drawHome();
  /* on a phone the headline would hide the list that just changed */
  if (matchMedia("(max-width: 760px)").matches) $("leaf").scrollIntoView();
}
function paintLeaf(cv, pages) {
  const { files, state } = Leaf,
    f = files[0],
    page = $("leafPage"),
    tag = $("leafTag");
  $("leaf").classList.toggle("has", !!f);
  $("leaf").classList.toggle("many", files.length > 1);
  tag.hidden = !f;
  page.style.aspectRatio = "";
  if (!f) return page.replaceChildren(...Leaf.blank);
  if (cv) {
    /* the sheet takes the shape of the page, within reason */
    page.style.aspectRatio = String(Math.min(1.5, Math.max(0.68, cv.width / cv.height)));
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", (pages ? "First page of " : "Picture: ") + f.name);
    page.replaceChildren(cv);
  } else
    page.replaceChildren(
      h(
        "span",
        { class: "kind", "aria-hidden": "true" },
        state ? { locked: "Locked", damaged: "Damaged" }[state] : extOf(f.name) || "File",
      ),
    );
  const size = fmtSize(files.reduce((n, x) => n + x.size, 0));
  tag.replaceChildren(
    h(
      "div",
      {},
      h("b", { title: f.name }, files.length > 1 ? `${files.length} files` : f.name),
      h(
        "small",
        {},
        [size, pages && files.length === 1 && plural(pages, "page"), state && (state === "locked" ? "needs its password" : "damaged")]
          .filter(Boolean)
          .join(", "),
      ),
    ),
    h("button", {
      type: "button",
      id: "leafClear",
      "aria-label": "Take the file off the sheet",
      title: "Remove",
      html: ic("x"),
      onclick: () => setLeaf([]),
    }),
  );
}
/* every word typed must appear somewhere in the tool's name, description or keywords, in any order */
const matchesTool = (t, q) => {
  /* accents do not matter: "numeriser" finds "Numériser" */
  const plain = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'"),
    text = plain(t.name + " " + t.desc + " " + (t.keys || ""));
  return plain(q)
    .split(/\s+/)
    .every((w) => text.includes(w));
};
function buildHome() {
  const pills = [...$("catBar").children],
    search = $("search");
  Leaf.blank = [...$("leafPage").childNodes];
  $("leafPick").disabled = false;
  $("leafPick").onclick = () => {
    $("homeFile").value = "";
    $("homeFile").click();
  };
  $("homeFile").addEventListener("change", (e) => e.target.files.length && setLeaf([...e.target.files]));
  /* opening a tool takes the files on the sheet along; a click that opens a new tab does not */
  $("homeBody").addEventListener("click", (e) => {
    const a = e.target.closest("a.tcard");
    if (a && Leaf.files.length && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) App.pending = [...Leaf.files];
  });
  let depth = 0;
  const ok = (e) => App.route === "home" && !dialogOpen() && [...(e.dataTransfer?.types || [])].includes("Files"),
    over = (n) => document.body.classList.toggle("homedrag", (depth = Math.max(0, n)) > 0);
  addEventListener("dragenter", (e) => ok(e) && over(depth + 1));
  addEventListener("dragleave", (e) => ok(e) && over(depth - 1));
  addEventListener("drop", (e) => {
    if (!ok(e)) return;
    over(0);
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    setLeaf(files);
    $("home").parentElement.scrollTo({ top: 0 });
  });
  for (const b of pills)
    b.onclick = () => {
      homeCat = b.dataset.cat;
      search.value = "";
      drawHome("");
      /* on a long list the tabs stay in view while the list starts again above the fold */
      const box = $("home").parentElement,
        top = $("catBar").parentElement.offsetTop;
      if (box.scrollTop > top) box.scrollTop = top;
    };
  $("catBar").onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const at = pills.indexOf(e.target),
      n = pills.length,
      to = { ArrowRight: (at + 1) % n, ArrowLeft: (at - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (at < 0 || to == null) return;
    e.preventDefault();
    pills[to].focus();
  };
  search.oninput = () => drawHome();
  /* Enter opens the tool when the search leaves only one */
  search.onkeydown = (e) => {
    const cards = $("homeBody").querySelectorAll(".tcard");
    if (e.key === "Enter" && search.value.trim() && cards.length === 1) cards[0].click();
  };
  addEventListener("keydown", (e) => {
    if (e.key !== "/" || App.route !== "home" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || dialogOpen()) return;
    e.preventDefault();
    search.focus();
  });
  $("openReport").onclick = () => Diag.open();
  if (search.value.trim()) drawHome();
}
