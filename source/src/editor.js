/* ---------- page editor: edit, annotate, sign, redact, crop, read ---------- */
{
  const SVGNS = "http://www.w3.org/2000/svg";
  const MODES = {
    edit: {
      tools: ["select", "text", "draw", "highlight", "rect", "ellipse", "white", "image", "sign"],
      start: "select",
      finish: "Apply changes",
      suffix: "-edited",
      tip: "Pick a tool, then click or drag on a page. Double-click text to change it. Whiteout covers what is underneath.",
    },
    annotate: {
      tools: ["select", "highlight", "draw", "text", "rect", "ellipse"],
      start: "highlight",
      finish: "Save annotations",
      suffix: "-annotated",
      tip: "Drag across text to highlight it, or pick the pen to draw. Double-click a note to change it.",
    },
    comment: {
      tools: ["select", "note", "mark"],
      start: "note",
      finish: "Save comments",
      suffix: "-commented",
      tip: "Click on a page to comment there, or pick the highlighter and drag across words. The comments are listed beside the pages.",
    },
    sign: {
      tools: ["select", "sign", "text"],
      start: "sign",
      finish: "Finish signing",
      suffix: "-signed",
      tip: "Click where your signature goes, then drag it into place. Drag the corner square to resize.",
    },
    redact: {
      tools: ["select", "redact"],
      start: "redact",
      finish: "Redact for good",
      suffix: "-redacted",
      tip: "Drag a box over everything that must disappear. Marked pages are rebuilt as pictures, so the hidden content is removed from the file.",
    },
    crop: {
      tools: ["crop"],
      start: "crop",
      finish: "Crop pages",
      suffix: "-cropped",
      tip: "Drag a box around the part to keep. Drag again to redraw it.",
    },
    read: { tools: [], start: "pan", finish: null, tip: "Scroll to read. Use the zoom buttons to change size." },
  };
  const TOOLS_UI = {
    select: ["cursor", "Select and move"],
    text: ["text", "Add text"],
    draw: ["pen", "Draw freehand"],
    highlight: ["mark", "Highlight"],
    note: ["comment", "Comment on a spot"],
    mark: ["mark", "Highlight words and comment"],
    rect: ["rect", "Rectangle"],
    ellipse: ["circle", "Ellipse"],
    white: ["white", "Whiteout"],
    image: ["image", "Add a picture"],
    sign: ["sign", "Place signature"],
    redact: ["bar", "Redaction box"],
    crop: ["crop", "Crop box"],
  };
  const BOX = new Set(["rect", "ellipse", "highlight", "mark", "white", "redact", "crop"]);
  const COLORS = ["#101b3f", "#16296b", "#c8102e", "#4b5320", "#f5c518"];
  let ED = {};
  /* the name put on comments; remembered only while the page is open */
  let myName = "";
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const uid = () => "o" + ++ED.seq;
  const snapshot = () => {
    ED.undo.push(JSON.stringify(ED.objs));
    if (ED.undo.length > 100) ED.undo.shift();
  };
  const setTip = (t) => {
    $("edTip").textContent = t;
  };

  async function makeAsset(blob) {
    const bmp = await pictureOf(blob, blob.name || "picture");
    const turned = blob.type === "image/jpeg" && jpegOrientation(new Uint8Array(await blob.arrayBuffer())) !== 1;
    let type = blob.type === "image/jpeg" && !turned ? "jpg" : "png";
    if (turned || (blob.type !== "image/jpeg" && blob.type !== "image/png")) {
      const cv = document.createElement("canvas");
      cv.width = bmp.width;
      cv.height = bmp.height;
      cv.getContext("2d").drawImage(bmp, 0, 0);
      blob = await canvasBlob(cv);
      type = "png";
    }
    const a = {
      id: "a" + ++ED.seq,
      type,
      bytes: new Uint8Array(await blob.arrayBuffer()),
      url: URL.createObjectURL(blob),
      ratio: bmp.height / bmp.width,
    };
    ED.assets.set(a.id, a);
    return a;
  }
  /* frees the open document, its pictures and any signature: called when another document opens or the tool is left */
  function release() {
    const old = ED;
    ED = {};
    if (old.js) old.js.destroy?.();
    $("edNotes").replaceChildren();
    for (const a of old.assets?.values?.() || []) URL.revokeObjectURL(a.url);
    SG.text = "";
    SG.file = null;
    SG.ink = false;
    SG.cv = null;
  }
  async function open(t, entry) {
    release();
    const gen = TV.gen,
      mine = (ED = {
        t,
        mode: t.editor,
        m: MODES[t.editor],
        entry,
        js: null,
        pages: [],
        zoom: 1,
        objs: [],
        sel: null,
        cur: MODES[t.editor].start,
        color: COLORS[0],
        width: 2,
        fsz: 14,
        assets: new Map(),
        undo: [],
        cropAll: true,
        sig: null,
        img: null,
        seq: 0,
        act: null,
        edit: null,
      });
    App.show("editor");
    $("edBar").replaceChildren();
    $("edPages").replaceChildren(h("p", { class: "status" }, "Opening…"));
    $("edNotes").hidden = true;
    $("edNotes").replaceChildren();
    setTip("");
    try {
      ED.js = await openJs(entry.bytes);
      for (let i = 1; i <= ED.js.numPages; i++) {
        const vp = (await ED.js.getPage(i)).getViewport({ scale: 1 });
        ED.pages.push({ w: vp.width, h: vp.height });
      }
      if (mine.mode === "comment") {
        const found = await readComments(entry.bytes, mine.js);
        for (const o of found) o.id = "o" + ++mine.seq;
        mine.objs = found;
      }
    } catch (e) {
      if (ED !== mine || TV.gen !== gen) return;
      TV.err = e.message;
      App.show("tool");
      drawBench();
      return;
    }
    if (ED !== mine || TV.gen !== gen) return;
    $("edNotes").hidden = ED.mode !== "comment";
    ED.zoom = clamp(Math.round((($("edPages").clientWidth - 48) / ED.pages[0].w) * 20) / 20, 0.4, 1.5);
    buildBar();
    buildPages();
    setTip(ED.m.tip);
    if (ED.mode === "sign" && !ED.sig) openSig();
    if (ED.mode === "comment") drawNotes();
  }

  /* ---- comments: the list beside the pages ---- */
  /* a comment made now can be changed in place; one that was in the file can be answered or removed, not reworded */
  const changedHere = (o) => o.type !== "old" || o.gone || o.replies.some((r) => !r.key || r.gone);
  const byPlace = (a, b) => a.page - b.page || a.y - b.y || a.x - b.x;
  const when = (t) => (t ? new Date(t).toLocaleString(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" }) : "");
  function writeBox(c, id, label) {
    let was = null;
    return h("textarea", {
      id,
      value: c.text,
      "aria-label": label,
      placeholder: label,
      /* one step of Undo for everything typed in one go */
      onfocus: () => (was = JSON.stringify(ED.objs)),
      oninput: (e) => {
        if (was) {
          ED.undo.push(was);
          was = null;
          buildBar();
        }
        c.text = e.target.value;
      },
    });
  }
  function drawNotes() {
    const root = $("edNotes"),
      list = [...ED.objs].sort(byPlace),
      top = root.scrollTop;
    const head = (c, go) =>
      h(
        "div",
        { class: "cm-head" },
        h("b", {}, c.by || (c.type === "old" || c.key ? "No name" : "You")),
        h("span", {}, when(c.at)),
        go && h("button", { class: "cm-go", onclick: () => pickNote(go.id, "page") }, `Page ${go.page + 1}`),
      );
    const flip = (c, id) => h("button", { class: "btn small", id, onclick: () => removeNote(c, id) }, c.gone ? "Keep it" : "Delete");
    const thread = (o) =>
      h(
        "li",
        { class: "cm" + (o.id === ED.sel ? " sel" : "") + (o.gone ? " gone" : ""), "data-id": o.id, onfocusin: () => pickNote(o.id) },
        head(o, o),
        o.said && h("p", { class: "cm-said" }, o.said),
        o.type === "old"
          ? h("p", {}, o.text || `${COMMENT_KINDS[o.kind]}, no words`)
          : writeBox(o, "cm-" + o.id, o.type === "note" ? "Write your comment" : "Write your comment, or leave only the highlight"),
        o.replies.map((r, k) =>
          h(
            "div",
            { class: "cm-re" + (r.gone ? " gone" : "") },
            head(r),
            r.key ? h("p", {}, r.text) : writeBox(r, `cm-${o.id}-${k}`, "Write your answer"),
            !o.gone && h("div", { class: "cm-do" }, flip(r, `rm-${o.id}-${k}`)),
          ),
        ),
        o.gone && h("p", { class: "say" }, "Leaves the file when you save, with its answers."),
        h(
          "div",
          { class: "cm-do" },
          !o.gone && h("button", { class: "btn small", onclick: () => answer(o) }, "Answer"),
          flip(o, "rm-" + o.id),
        ),
      );
    root.replaceChildren(
      h("h2", {}, list.length ? `Comments (${list.length})` : "Comments"),
      h(
        "label",
        { class: "cm-name", for: "cmName" },
        "Your name, shown on your comments",
        h("input", {
          type: "text",
          id: "cmName",
          value: myName,
          autocomplete: "name",
          placeholder: "Optional",
          oninput: (e) => {
            myName = e.target.value.trim();
            for (const o of ED.objs) for (const c of [o, ...o.replies]) if (!c.key) c.by = myName;
          },
          /* the names in the list follow once the name is written */
          onchange: () => setTimeout(() => ED.mode === "comment" && drawNotesKeepingPlace()),
        }),
      ),
      list.length
        ? h("ul", { class: "cm-list" }, list.map(thread))
        : h("p", { class: "say" }, "No comments yet. Click on the page where you want to say something."),
      (list.length && h("button", { class: "btn", html: ic("copy") + "Copy all as text", onclick: () => copyText(notesAsText()) })) || "",
    );
    root.scrollTop = top;
  }
  function drawNotesKeepingPlace() {
    const id = $("edNotes").contains(document.activeElement) && document.activeElement.id;
    drawNotes();
    if (id) $(id)?.focus({ preventScroll: true });
  }
  const notesAsText = () =>
    [...ED.objs]
      .sort(byPlace)
      .filter((o) => !o.gone)
      .map((o) => {
        const line = (c) => [c.by, when(c.at)].filter(Boolean).join(", ");
        return [
          `Page ${o.page + 1}. ${line(o)}`,
          o.said && `"${o.said}"`,
          o.text || (o.kind ? COMMENT_KINDS[o.kind] : ""),
          ...o.replies.filter((r) => !r.gone && r.text).map((r) => `    ${line(r)}: ${r.text}`),
        ]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n");
  /* marks one comment in the list and on its page, and brings the other of the two into view */
  function pickNote(id, show) {
    const o = ED.objs.find((x) => x.id === id);
    if (!o) return;
    if (ED.sel !== id) {
      ED.sel = id;
      for (const li of $("edNotes").querySelectorAll(".cm")) li.classList.toggle("sel", li.dataset.id === id);
      buildBar();
      redrawAll();
    }
    if (show === "page") {
      const root = $("edPages"),
        el = ED.pages[o.page].el;
      root.scrollTo({ top: el.offsetTop - root.offsetTop + o.y * ED.zoom - root.clientHeight / 3 });
      el.focus({ preventScroll: true });
    } else if (show === "list") $("edNotes").querySelector(".cm.sel")?.scrollIntoView({ block: "nearest" });
  }
  function startWriting(id) {
    drawNotes();
    $(id)?.closest(".cm").scrollIntoView({ block: "nearest" });
    $(id)?.focus({ preventScroll: true });
  }
  function answer(o) {
    snapshot();
    o.replies.push({ text: "", by: myName, at: Date.now() });
    ED.sel = o.id;
    buildBar();
    redrawAll();
    startWriting(`cm-${o.id}-${o.replies.length - 1}`);
  }
  /* one that was in the file is only crossed out until the file is saved, so it can be kept after all; one made now just goes */
  function removeNote(c, id) {
    snapshot();
    if (c.key) c.gone = !c.gone;
    else {
      ED.objs = ED.objs.filter((o) => o !== c);
      for (const o of ED.objs) o.replies = o.replies.filter((r) => r !== c);
      if (ED.sel === c.id) ED.sel = null;
    }
    buildBar();
    redrawAll();
    drawNotes();
    ($(id) || $("edNotes").querySelector(".btn") || $("cmName")).focus({ preventScroll: true });
  }
  const newNote = (o) => ({ ...o, text: "", by: myName, at: Date.now(), replies: [] });
  function putNote(i, x, y) {
    const P = ED.pages[i],
      o = newNote({ id: uid(), type: "note", page: i, x: clamp(x, 0, P.w - 20), y: clamp(y, 0, P.h - 20), w: 20, h: 20 });
    snapshot();
    ED.objs.push(o);
    ED.sel = o.id;
    buildBar();
    redrawAll();
    startWriting("cm-" + o.id);
  }
  $("edNotes").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const o = ED.objs.find((x) => x.id === ED.sel);
    ED.pages[o ? o.page : 0]?.el.focus({ preventScroll: true });
  });
  /* the highlighter takes the words under the box; on a scan, which has none, it keeps the box */
  async function takeWords(o) {
    const mine = ED,
      page = await mine.js.getPage(o.page + 1),
      got = wordsUnder(await page.getTextContent(), page.getViewport({ scale: 1 }), o);
    if (ED !== mine || !ED.objs.includes(o)) return;
    if (got.quads.length) {
      o.quads = got.quads;
      o.said = got.said.slice(0, 300);
      const x = Math.min(...o.quads.map((q) => q[0])),
        y = Math.min(...o.quads.map((q) => q[1]));
      Object.assign(o, { w: Math.max(...o.quads.map((q) => q[0] + q[2])) - x, h: Math.max(...o.quads.map((q) => q[1] + q[3])) - y, x, y });
    } else if (o.h < 6) o.h = 12;
    redrawAll();
    startWriting("cm-" + o.id);
  }

  /* toolbar */
  function buildBar() {
    const m = ED.m,
      bar = [];
    bar.push(
      h("button", {
        class: "btn",
        html: ic("back") + "Close",
        onclick: () => {
          commitText();
          App.show("tool");
          drawBench();
        },
      }),
      h("span", { class: "ttl", title: ED.entry.name }, ED.entry.name),
    );
    if (m.tools.length)
      bar.push(
        h("span", { class: "sep" }),
        ...m.tools.map((k) =>
          h("button", {
            class: "btn icon" + (ED.cur === k ? " on" : ""),
            title: TOOLS_UI[k][1],
            "aria-label": TOOLS_UI[k][1],
            "aria-pressed": String(ED.cur === k),
            html: ic(TOOLS_UI[k][0]),
            onclick: () => pickTool(k),
          }),
        ),
      );
    if (m.tools.includes("text") || m.tools.includes("draw")) {
      bar.push(
        h("span", { class: "sep" }),
        ...COLORS.map((c) =>
          h("button", {
            class: "sw" + (ED.color === c ? " on" : ""),
            style: { background: c },
            title: "Colour",
            "aria-label": "Colour " + c,
            onclick: () => setProp("color", c),
          }),
        ),
      );
      if (m.tools.includes("text"))
        bar.push(
          h(
            "select",
            { "aria-label": "Text size", title: "Text size", onchange: (e) => setProp("fsz", +e.target.value) },
            [10, 12, 14, 18, 24, 36].map((s) => h("option", { value: s, selected: ED.fsz === s }, s + " pt")),
          ),
        );
      if (m.tools.includes("draw"))
        bar.push(
          h(
            "select",
            { "aria-label": "Line thickness", title: "Line thickness", onchange: (e) => setProp("width", +e.target.value) },
            [
              [1, "Thin"],
              [2, "Medium"],
              [4, "Thick"],
              [8, "Marker"],
            ].map(([v, l]) => h("option", { value: v, selected: ED.width === v }, l)),
          ),
        );
    }
    if (ED.mode === "sign")
      bar.push(
        h("button", { class: "btn", onclick: openSig }, ED.sig ? "Change signature" : "Create signature"),
        h("button", { class: "btn", onclick: addDate }, "Add date"),
      );
    if (ED.mode === "redact")
      bar.push(
        h("span", { class: "sep" }),
        h(
          "select",
          {
            id: "rdKind",
            "aria-label": "What to find",
            onchange: (e) => {
              $("rdText").hidden = e.target.value !== "text";
            },
          },
          [
            ["text", "Text"],
            ["email", "Email addresses"],
            ["phone", "Phone numbers"],
            ["sin", "Social insurance numbers"],
            ["card", "Payment card numbers"],
            ["date", "Dates"],
          ].map(([v, l]) => h("option", { value: v }, l)),
        ),
        h("input", {
          id: "rdText",
          type: "search",
          placeholder: "Words to find",
          "aria-label": "Words to find",
          style: { width: "150px" },
          onkeydown: (e) => {
            e.stopPropagation();
            if (e.key === "Enter") markMatches();
          },
        }),
        h("button", { class: "btn", onclick: markMatches }, "Mark all"),
      );
    if (ED.mode === "crop")
      bar.push(
        h(
          "label",
          { class: "ck", style: { display: "flex", gap: "6px", alignItems: "center" } },
          h("input", {
            type: "checkbox",
            id: "cropAll",
            checked: ED.cropAll,
            onchange: (e) => {
              ED.cropAll = e.target.checked;
              ED.objs = ED.objs.slice(-1);
              redrawAll();
            },
          }),
          "Same crop on every page",
        ),
      );
    if (m.finish)
      bar.push(
        h("span", { class: "sep" }),
        h("button", {
          class: "btn icon",
          title: "Undo (Ctrl+Z)",
          "aria-label": "Undo",
          disabled: !ED.undo.length,
          html: ic("undo"),
          onclick: undo,
        }),
        h("button", {
          class: "btn icon danger",
          title: "Delete selected (Del)",
          "aria-label": "Delete selected",
          disabled: !ED.sel,
          html: ic("trash"),
          onclick: delSel,
        }),
      );
    bar.push(
      h("span", { class: "grow" }),
      h("button", {
        class: "btn icon",
        title: "Zoom out",
        "aria-label": "Zoom out",
        html: ic("minus"),
        onclick: () => setZoom(ED.zoom - 0.15),
      }),
      h("span", { class: "status", style: { minWidth: "44px", textAlign: "center" } }, Math.round(ED.zoom * 100) + "%"),
      h("button", {
        class: "btn icon",
        title: "Zoom in",
        "aria-label": "Zoom in",
        html: ic("plus"),
        onclick: () => setZoom(ED.zoom + 0.15),
      }),
    );
    if (["read", "comment"].includes(ED.mode))
      bar.push(h("button", { class: "btn", title: "Print (Ctrl+P)", html: ic("print") + "Print", onclick: () => App.print() }));
    if (m.finish)
      bar.push(
        h("button", { class: "btn primary", id: "edFinish", html: ic("check") + m.finish, onclick: finish, disabled: !!ED.building }),
      );
    const had =
      $("edBar").contains(document.activeElement) &&
      (document.activeElement.getAttribute("aria-label") || document.activeElement.textContent);
    $("edBar").replaceChildren(...bar);
    /* the bar is drawn afresh on every change: keep the focus on the same button */
    if (had)
      [...$("edBar").querySelectorAll("button, select")]
        .find((b) => (b.getAttribute("aria-label") || b.textContent) === had)
        ?.focus({ preventScroll: true });
  }
  function pickTool(k) {
    commitText();
    if (k === "image") {
      $("imgFile").value = "";
      $("imgFile").click();
      return;
    }
    if (k === "sign" && !ED.sig) return openSig();
    ED.cur = k;
    if (k !== "select") ED.sel = null;
    buildBar();
    redrawAll();
  }
  $("imgFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f || !ED.t) return;
    try {
      ED.img = await makeAsset(f);
      ED.cur = "image";
      ED.sel = null;
      buildBar();
      setTip("Click on a page to place the picture.");
    } catch (err) {
      toast(err.message);
    }
  });
  function setProp(k, v) {
    ED[k] = v;
    const o = ED.objs.find((x) => x.id === ED.sel);
    if (o) {
      snapshot();
      if (k === "color" && o.type !== "image" && o.type !== "white" && o.type !== "redact") o.color = v;
      if (k === "fsz" && o.type === "text") {
        o.size = v;
        measure(o);
      }
      if (k === "width" && "width" in o) o.width = v;
      drawObjs(o.page);
    }
    buildBar();
  }
  function setZoom(z) {
    commitText();
    ED.zoom = clamp(Math.round(z * 20) / 20, 0.25, 3);
    buildBar();
    buildPages();
  }
  function undo() {
    if (!ED.undo.length) return;
    commitText();
    ED.objs = JSON.parse(ED.undo.pop());
    ED.sel = null;
    buildBar();
    redrawAll();
    if (ED.mode === "comment") drawNotes();
  }
  function delSel() {
    if (!ED.sel) return;
    if (ED.mode === "comment")
      return removeNote(
        ED.objs.find((o) => o.id === ED.sel),
        "rm-" + ED.sel,
      );
    snapshot();
    ED.objs = ED.objs.filter((o) => o.id !== ED.sel);
    ED.sel = null;
    buildBar();
    redrawAll();
  }
  function addDate() {
    const root = $("edPages"),
      mid = root.getBoundingClientRect().top + root.clientHeight / 2;
    let i = ED.pages.findIndex((p) => {
      const r = p.el.getBoundingClientRect();
      return r.top <= mid && r.bottom >= mid;
    });
    if (i < 0) i = 0;
    snapshot();
    const o = {
      id: uid(),
      type: "text",
      page: i,
      x: ED.pages[i].w / 2 - 40,
      y: ED.pages[i].h / 2,
      text: new Date().toLocaleDateString(),
      size: ED.fsz,
      color: ED.color,
    };
    measure(o);
    ED.objs.push(o);
    ED.sel = o.id;
    ED.cur = "select";
    buildBar();
    redrawAll();
  }

  /* find text and cover every match with a redaction box; boxes follow each text run's direction, and right-to-left runs are measured from their right end */
  async function markMatches() {
    const kind = $("rdKind").value,
      q = $("rdText").value.trim();
    if (kind === "text" && !q) return toast("Write the words to find first.");
    const re = REDACT_FIND[kind]?.re || new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "giu");
    let n = 0;
    const mc = document.createElement("canvas").getContext("2d");
    snapshot();
    setTip("Searching…");
    for (let i = 0; i < ED.pages.length; i++) {
      const page = await ED.js.getPage(i + 1),
        vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent(),
        k = Math.hypot(vp.transform[0], vp.transform[1]);
      /* group runs on the same line so matches split by kerning or style changes are still caught */
      const lines = [];
      let cur = null;
      for (const it of tc.items) {
        if (!it.str) {
          if (it.hasEOL) cur = null;
          continue;
        }
        const t = pdfjsLib.Util.transform(vp.transform, it.transform),
          len = Math.hypot(t[0], t[1]) || 1,
          ux = t[0] / len,
          uy = t[1] / len,
          vx = t[2],
          vy = t[3];
        const W = it.width * k || len * it.str.length * 0.5,
          H = Math.hypot(vx, vy) || len;
        if (/^\s+$/.test(it.str) && W >= H * 2) {
          cur = null;
          continue;
        }
        const prev = cur?.spans[cur.spans.length - 1];
        const gap = prev ? (t[4] - (prev.t[4] + prev.ux * prev.W)) * prev.ux + (t[5] - (prev.t[5] + prev.uy * prev.W)) * prev.uy : 0;
        const maxH = prev ? Math.max(prev.H, H) : H;
        const sameLine =
          prev &&
          prev.it.dir === it.dir &&
          Math.abs((t[4] - prev.t[4]) * -prev.uy + (t[5] - prev.t[5]) * prev.ux) < maxH * 0.5 &&
          gap > -maxH * 0.5 &&
          gap < maxH * 2;
        if (!sameLine) lines.push((cur = { str: "", spans: [] }));
        else if (!/\s$/.test(cur.str) && !/^\s/.test(it.str) && gap > Math.min(prev.H, H) * 0.25) cur.str += " ";
        const s = cur.str.length;
        cur.str += it.str;
        cur.spans.push({ s, e: cur.str.length, it, t, ux, uy, vx, vy, W, H });
        if (it.hasEOL) cur = null;
      }
      for (const line of lines) {
        for (const m of line.str.matchAll(re)) {
          if (REDACT_FIND[kind]?.ok && !REDACT_FIND[kind].ok(m[0])) continue;
          const ms = m.index,
            me = ms + m[0].length;
          for (const sp of line.spans) {
            if (sp.e <= ms || sp.s >= me) continue;
            const lo = Math.max(0, ms - sp.s),
              hi = Math.min(sp.it.str.length, me - sp.s);
            mc.font = `100px ${tc.styles[sp.it.fontName]?.fontFamily || "sans-serif"}`;
            const full = mc.measureText(sp.it.str).width || 1,
              pad = 0.12 * sp.H;
            let a = (mc.measureText(sp.it.str.slice(0, lo)).width / full) * sp.W - pad,
              b = (mc.measureText(sp.it.str.slice(0, hi)).width / full) * sp.W + pad;
            const pts = [];
            if (sp.it.dir === "rtl") [a, b] = [sp.W - b, sp.W - a];
            for (const d of [a, b])
              for (const up of [-0.25, 1]) pts.push([sp.t[4] + sp.ux * d + sp.vx * up, sp.t[5] + sp.uy * d + sp.vy * up]);
            const xs = pts.map((p) => p[0]),
              ys = pts.map((p) => p[1]),
              x = Math.min(...xs) - 1,
              y = Math.min(...ys) - 1;
            ED.objs.push({ id: uid(), type: "redact", page: i, x, y, w: Math.max(...xs) - x + 1, h: Math.max(...ys) - y + 1 });
          }
          n++;
        }
      }
    }
    if (!n) ED.undo.pop();
    buildBar();
    redrawAll();
    setTip(
      n
        ? `Marked ${n} match${n === 1 ? "" : "es"}. Check every page: matches split across two lines, and text inside pictures or form fields, are not found. Then redact.`
        : "Nothing found. Scanned pages have no text to search: draw the boxes by hand.",
    );
  }

  /* pages */
  function buildPages() {
    const root = $("edPages");
    ED.io?.disconnect();
    ED.io = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) paintPage(+e.target.dataset.i);
      },
      { root, rootMargin: "600px 0px" },
    );
    root.replaceChildren(
      ...ED.pages.map((p, i) => {
        const svg = document.createElementNS(SVGNS, "svg");
        svg.setAttribute("class", "ov" + (ED.mode === "read" ? " pan" : ""));
        svg.setAttribute("viewBox", `0 0 ${p.w} ${p.h}`);
        svg.dataset.i = i;
        p.svg = svg;
        p.canvas = h("canvas");
        p.painted = 0;
        p.painting = 0;
        p.el = h(
          "div",
          {
            class: "pg",
            "data-i": i,
            tabindex: "0",
            role: "group",
            "aria-label":
              `Page ${i + 1} of ${ED.pages.length}` +
              (ED.mode === "read" ? "" : ". Press Enter to place something here, Space to go through what is on the page."),
            style: { width: p.w * ED.zoom + "px", height: p.h * ED.zoom + "px" },
          },
          p.canvas,
          svg,
          h("span", { class: "pn" }, `${i + 1} / ${ED.pages.length}`),
        );
        ED.io.observe(p.el);
        return p.el;
      }),
    );
    redrawAll();
  }
  async function paintPage(i) {
    const p = ED.pages[i],
      key = ED.zoom,
      js = ED.js;
    if (!p || p.painted === key || p.painting === key) return;
    p.painting = key;
    try {
      const { cv } = await renderPage(js, i + 1, { scale: key * Math.min(devicePixelRatio || 1, 2) });
      if (ED.js === js && ED.zoom === key) {
        p.canvas.width = cv.width;
        p.canvas.height = cv.height;
        p.canvas.getContext("2d").drawImage(cv, 0, 0);
        p.painted = key;
      }
    } catch (e) {
      console.warn(e);
    }
    p.painting = 0;
  }
  const inkPath = (o) => o.pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  function bbox(o) {
    if (o.type !== "ink") return o;
    const xs = o.pts.map((p) => p[0]),
      ys = o.pts.map((p) => p[1]),
      x = Math.min(...xs),
      y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  function measure(o) {
    const lines = o.text.split("\n");
    measureCtx.font = `${o.size}px Helvetica, Arial, sans-serif`;
    o.w = Math.max(10, ...lines.map((l) => measureCtx.measureText(l).width));
    o.h = lines.length * o.size * 1.2;
  }
  function objSvg(o, P) {
    const b = bbox(o),
      sel = o.id === ED.sel,
      box = `x="${b.x}" y="${b.y}" width="${Math.max(0, b.w)}" height="${Math.max(0, b.h)}"`;
    let s = "";
    if (o.type === "text")
      s = `<text font-size="${o.size}" fill="${o.color}" font-family="Helvetica, Arial, sans-serif" style="white-space:pre">${o.text
        .split("\n")
        .map((l, k) => `<tspan x="${o.x}" y="${o.y + o.size * 0.95 + k * o.size * 1.2}">${esc(l) || " "}</tspan>`)
        .join("")}</text>`;
    else if (o.type === "ink")
      s = `<path d="${inkPath(o)}${o.pts.length === 1 ? " l0.01 0" : ""}" fill="none" stroke="${o.color}" stroke-width="${o.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
    else if (o.type === "rect") s = `<rect ${box} fill="none" stroke="${o.color}" stroke-width="${o.width}"/>`;
    else if (o.type === "ellipse")
      s = `<ellipse cx="${b.x + b.w / 2}" cy="${b.y + b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" fill="none" stroke="${o.color}" stroke-width="${o.width}"/>`;
    else if (o.type === "highlight") s = `<rect ${box} fill="${o.color}" fill-opacity=".38" style="mix-blend-mode:multiply"/>`;
    else if (o.type === "mark")
      s = (o.quads || [[b.x, b.y, b.w, b.h]])
        .map((q) => `<rect x="${q[0]}" y="${q[1]}" width="${q[2]}" height="${q[3]}" fill="#ffd640" style="mix-blend-mode:multiply"/>`)
        .join("");
    else if (o.type === "note")
      s = `<g transform="translate(${b.x} ${b.y}) scale(${b.w / 20})"><path d="M1.5 14V1.5h17V14H10l-4.5 4.500V14z" fill="#ffcc38" stroke="#0f1b45" stroke-linejoin="round"/><path d="M5 5.500h10M5 9.500h7" stroke="#0f1b45"/></g>`;
    else if (o.type === "old" && o.gone)
      s = `<rect ${box} fill="#fff" fill-opacity=".75"/><path d="M${b.x} ${b.y}l${b.w} ${b.h}M${b.x + b.w} ${b.y}l${-b.w} ${b.h}" stroke="#c8102e" stroke-width="1.5"/>`;
    else if (o.type === "white") s = `<rect ${box} fill="#fff" stroke="#b9c0cf" stroke-width=".6" stroke-dasharray="3 2"/>`;
    else if (o.type === "redact") s = `<rect ${box} fill="#000"/>`;
    else if (o.type === "crop")
      s = `<path d="M0 0H${P.w}V${P.h}H0Z M${b.x} ${b.y}h${b.w}v${b.h}h${-b.w}Z" fill="rgba(10,14,30,.55)" fill-rule="evenodd" pointer-events="none"/><rect ${box} fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="6 4"/>`;
    else if (o.type === "image") s = `<image href="${ED.assets.get(o.asset)?.url || ""}" ${box} preserveAspectRatio="none"/>`;
    const hit =
      o.type === "crop"
        ? ""
        : `<rect x="${b.x - 3}" y="${b.y - 3}" width="${b.w + 6}" height="${b.h + 6}" fill="none" pointer-events="all"/>`;
    const mark = sel
      ? `<rect x="${b.x - 3}" y="${b.y - 3}" width="${b.w + 6}" height="${b.h + 6}" fill="none" stroke="#16296b" stroke-width="1" stroke-dasharray="4 3" pointer-events="none"/>${o.type === "ink" || o.replies ? "" : `<rect data-h="1" x="${b.x + b.w - 3}" y="${b.y + b.h - 3}" width="10" height="10" rx="2" fill="#16296b" stroke="#fff" stroke-width="1" style="cursor:nwse-resize"/>`}`
      : "";
    return `<g data-id="${o.id}" style="cursor:${ED.cur === "select" || sel ? "move" : "inherit"};touch-action:none">${hit}${s}${mark}</g>`;
  }
  function drawObjs(i) {
    const P = ED.pages[i];
    if (!P?.svg) return;
    P.svg.classList.toggle("pan", ED.mode === "read" || (ED.mode === "comment" && ED.cur !== "mark"));
    P.svg.style.cursor = ED.mode === "read" ? "" : ED.cur === "select" ? "default" : ED.cur === "text" ? "text" : "crosshair";
    P.svg.innerHTML = ED.objs
      .filter((o) => (o.page === i || (o.type === "crop" && ED.cropAll)) && ED.edit?.o !== o)
      .map((o) => objSvg(o, P))
      .join("");
  }
  const redrawAll = () => ED.pages.forEach((_, i) => drawObjs(i));

  /* text editing */
  function editText(o) {
    const z = ED.zoom,
      P = ED.pages[o.page];
    const ta = h("textarea", {
      class: "te",
      value: o.text,
      "aria-label": "Text",
      style: { left: o.x * z + "px", top: o.y * z + "px", fontSize: o.size * z + "px", color: o.color },
    });
    const fit = () => {
      const lines = ta.value.split("\n");
      measureCtx.font = `${o.size}px Helvetica, Arial, sans-serif`;
      ta.style.width = (Math.max(40, ...lines.map((l) => measureCtx.measureText(l).width)) + o.size) * z + "px";
      ta.style.height = lines.length * o.size * 1.2 * z + 4 + "px";
    };
    ta.addEventListener("input", fit);
    ta.addEventListener("blur", () => setTimeout(commitText));
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") commitText();
    });
    ta.addEventListener("pointerdown", (e) => e.stopPropagation());
    ED.edit = { o, ta };
    P.el.append(ta);
    fit();
    drawObjs(o.page);
    ta.focus({ preventScroll: true });
    setTimeout(() => ta.focus({ preventScroll: true }));
  }
  function commitText() {
    if (!ED.edit) return;
    const { o, ta } = ED.edit;
    ED.edit = null;
    o.text = ta.value.replace(/\s+$/, "");
    const held = document.activeElement === ta || document.activeElement === document.body;
    ta.remove();
    if (held) ED.pages[o.page]?.el?.focus({ preventScroll: true });
    if (!o.text) {
      ED.objs = ED.objs.filter((x) => x !== o);
      if (ED.sel === o.id) ED.sel = null;
    } else measure(o);
    drawObjs(o.page);
    buildBar();
  }

  /* pointer work */
  function pt(e, svg) {
    const r = svg.getBoundingClientRect(),
      P = ED.pages[+svg.dataset.i];
    return { x: clamp(((e.clientX - r.left) / r.width) * P.w, 0, P.w), y: clamp(((e.clientY - r.top) / r.height) * P.h, 0, P.h) };
  }
  $("edPages").addEventListener("pointerdown", (e) => {
    const svg = e.target.closest("svg.ov");
    if (!svg || ED.mode === "read" || e.button) return;
    if (ED.edit) {
      commitText();
      return;
    }
    const i = +svg.dataset.i,
      p = pt(e, svg),
      g = e.target.closest("g[data-id]"),
      hit = g && ED.objs.find((o) => o.id === g.dataset.id),
      cur = ED.cur;
    /* a click on a comment picks it. Only one made now can be moved, and one on words stays on its words. */
    if (ED.mode === "comment" && hit && (cur === "select" || hit.type === "note" || hit.kind === "Text")) {
      pickNote(hit.id, "list");
      if (hit.type !== "note") return;
    } else if (ED.mode === "comment" && cur === "select") {
      ED.sel = null;
      drawNotes();
    }
    if (cur === "note" && !hit?.replies) {
      /* the comment is placed when the finger or button comes up, so a page can still be scrolled by swiping it */
      ED.act = { kind: "tap", i, p0: p, at: [e.clientX, e.clientY] };
      return;
    }
    if (hit && (cur === "select" || hit.id === ED.sel)) {
      snapshot();
      ED.sel = hit.id;
      ED.act = {
        kind: e.target.dataset.h ? "resize" : "move",
        o: hit,
        p0: p,
        s: JSON.parse(JSON.stringify(hit)),
        i: hit.type === "crop" ? i : hit.page,
        svg,
        moved: false,
      };
    } else if (cur === "select") ED.sel = null;
    else if (cur === "text") {
      snapshot();
      const o = {
        id: uid(),
        type: "text",
        page: i,
        x: p.x,
        y: p.y - ED.fsz * 0.6,
        text: "",
        size: ED.fsz,
        color: ED.color,
        w: 40,
        h: ED.fsz * 1.2,
      };
      ED.objs.push(o);
      ED.sel = null;
      e.preventDefault();
      editText(o);
      return;
    } else if (cur === "draw") {
      snapshot();
      const o = { id: uid(), type: "ink", page: i, pts: [[p.x, p.y]], color: ED.color, width: ED.width };
      ED.objs.push(o);
      ED.act = { kind: "ink", o, i, svg };
    } else if (BOX.has(cur)) {
      snapshot();
      if (cur === "crop") ED.objs = ED.objs.filter((o) => !(o.type === "crop" && (ED.cropAll || o.page === i)));
      let o = {
        id: uid(),
        type: cur,
        page: i,
        x: p.x,
        y: p.y,
        w: 0,
        h: 0,
        color: cur === "highlight" ? (ED.color === COLORS[0] ? "#f5c518" : ED.color) : ED.color,
        width: ED.width,
      };
      if (cur === "mark") {
        o = newNote(o);
        ED.sel = o.id;
      }
      ED.objs.push(o);
      ED.act = { kind: "box", o, p0: p, i, svg };
    } else if (cur === "image" || cur === "sign") {
      const a = cur === "sign" ? ED.sig : ED.img;
      if (!a) return;
      snapshot();
      const P = ED.pages[i],
        w = Math.min(cur === "sign" ? 170 : 240, P.w * 0.6),
        hh = w * a.ratio;
      const o = {
        id: uid(),
        type: "image",
        page: i,
        asset: a.id,
        x: clamp(p.x - w / 2, 0, P.w - w),
        y: clamp(p.y - hh / 2, 0, Math.max(0, P.h - hh)),
        w,
        h: hh,
      };
      ED.objs.push(o);
      ED.sel = o.id;
      ED.cur = "select";
    }
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {}
    e.preventDefault();
    buildBar();
    redrawAll();
  });
  $("edPages").addEventListener("pointermove", (e) => {
    const a = ED.act;
    if (!a) return;
    if (a.kind === "tap") {
      if (Math.hypot(e.clientX - a.at[0], e.clientY - a.at[1]) > 8) ED.act = null;
      return;
    }
    const p = pt(e, a.svg),
      o = a.o;
    if (a.kind === "move") {
      const dx = p.x - a.p0.x,
        dy = p.y - a.p0.y;
      if (Math.hypot(dx, dy) > 1) a.moved = true;
      if (o.type === "ink") o.pts = a.s.pts.map((q) => [q[0] + dx, q[1] + dy]);
      else {
        o.x = a.s.x + dx;
        o.y = a.s.y + dy;
      }
    } else if (a.kind === "resize") {
      a.moved = true;
      if (o.type === "image") {
        o.w = Math.max(14, p.x - o.x);
        o.h = o.w * (a.s.h / a.s.w);
      } else if (o.type === "text") {
        o.size = clamp((p.y - o.y) / (o.text.split("\n").length * 1.2), 6, 144);
        measure(o);
      } else {
        o.w = Math.max(6, p.x - o.x);
        o.h = Math.max(6, p.y - o.y);
      }
    } else if (a.kind === "ink") {
      const l = o.pts[o.pts.length - 1];
      if (Math.hypot(p.x - l[0], p.y - l[1]) > 0.8) o.pts.push([p.x, p.y]);
    } else if (a.kind === "box") {
      o.x = Math.min(a.p0.x, p.x);
      o.y = Math.min(a.p0.y, p.y);
      o.w = Math.abs(p.x - a.p0.x);
      o.h = Math.abs(p.y - a.p0.y);
    }
    o.type === "crop" ? redrawAll() : drawObjs(a.i);
  });
  const endAct = (e) => {
    const a = ED.act;
    if (!a) return;
    ED.act = null;
    if (a.kind === "tap") return e.type === "pointerup" ? putNote(a.i, a.p0.x - 5, a.p0.y - 18) : undefined;
    if (a.kind === "box" && (a.o.w < 4 || (a.o.h < 4 && a.o.type !== "mark"))) {
      ED.objs = ED.objs.filter((o) => o !== a.o);
      ED.undo.pop();
      if (ED.sel === a.o.id) ED.sel = null;
    } else if (a.o.type === "mark") takeWords(a.o).catch(() => startWriting("cm-" + a.o.id));
    if ((a.kind === "move" || a.kind === "resize") && !a.moved) ED.undo.pop();
    buildBar();
    redrawAll();
  };
  $("edPages").addEventListener("pointerup", endAct);
  $("edPages").addEventListener("pointercancel", endAct);
  $("edPages").addEventListener("dblclick", (e) => {
    const g = e.target.closest("g[data-id]"),
      o = g && ED.objs.find((x) => x.id === g.dataset.id);
    if (o?.type === "text") {
      snapshot();
      editText(o);
    }
  });
  /* everything the mouse does here except freehand drawing can be done from the keyboard:
     Enter places, Space goes from one object to the next, arrows move it, + and - resize it */
  const NAMES = {
    text: "Text",
    ink: "Drawing",
    rect: "Rectangle",
    ellipse: "Ellipse",
    highlight: "Highlight",
    white: "Whiteout",
    redact: "Redaction box",
    crop: "Crop box",
    image: "Picture",
  };
  const say = (o) => {
    const b = bbox(o);
    if (o.replies) {
      pickNote(o.id, "list");
      return setTip(
        `Comment selected: ${o.text || o.said || COMMENT_KINDS[o.kind] || "no words yet"}. Enter goes to it in the list, Delete removes it.`,
      );
    }
    setTip(
      `${NAMES[o.type]}${o.type === "text" ? ` "${o.text.slice(0, 40)}"` : ""} selected, ${Math.round(b.x)} points from the left and ${Math.round(b.y)} from the top. Arrow keys move it, Shift moves further, + and - resize, Delete removes.`,
    );
  };
  function placeAtCentre(i) {
    const P = ED.pages[i],
      cur = ED.cur;
    let o = null;
    if (BOX.has(cur)) {
      const [w, hh] =
        cur === "crop" ? [P.w * 0.8, P.h * 0.8] : cur === "rect" || cur === "ellipse" ? [P.w * 0.3, P.w * 0.2] : [P.w * 0.4, 20];
      snapshot();
      if (cur === "crop") ED.objs = ED.objs.filter((x) => !(x.type === "crop" && (ED.cropAll || x.page === i)));
      o = {
        id: uid(),
        type: cur,
        page: i,
        x: (P.w - w) / 2,
        y: (P.h - hh) / 2,
        w,
        h: hh,
        color: cur === "highlight" && ED.color === COLORS[0] ? "#f5c518" : ED.color,
        width: ED.width,
      };
    } else if (cur === "note") {
      putNote(i, P.w / 2 - 10, P.h / 2 - 10);
      return true;
    } else if (cur === "text") {
      snapshot();
      o = { id: uid(), type: "text", page: i, x: P.w * 0.3, y: P.h / 2, text: "", size: ED.fsz, color: ED.color, w: 40, h: ED.fsz * 1.2 };
      ED.objs.push(o);
      ED.sel = o.id;
      editText(o);
      return true;
    } else if (cur === "image" || cur === "sign") {
      const a = cur === "sign" ? ED.sig : ED.img;
      if (!a) return false;
      snapshot();
      const w = Math.min(cur === "sign" ? 170 : 240, P.w * 0.6);
      o = { id: uid(), type: "image", page: i, asset: a.id, x: (P.w - w) / 2, y: (P.h - w * a.ratio) / 2, w, h: w * a.ratio };
    } else {
      setTip(
        cur === "draw"
          ? "Freehand drawing needs a mouse, pen or finger. The rectangle, ellipse and text tools work from the keyboard."
          : "Pick a tool in the bar above first, then press Enter on a page to place it.",
      );
      return true;
    }
    if (cur === "mark") o = newNote({ ...o, h: 14 });
    ED.objs.push(o);
    ED.sel = o.id;
    if (ED.m.tools.includes("select")) ED.cur = "select";
    if (cur === "mark") drawNotes();
    buildBar();
    redrawAll();
    say(o);
    return true;
  }
  function keyOnPage(e, i) {
    const here = ED.objs.filter((o) => o.page === i || (o.type === "crop" && ED.cropAll)),
      o = here.find((x) => x.id === ED.sel);
    if (e.key === "Enter") {
      if (o?.replies) {
        ($("cm-" + o.id) || $("edNotes").querySelector(".cm.sel .btn"))?.focus();
        return true;
      }
      if (o?.type === "text" && ED.cur === "select") {
        snapshot();
        editText(o);
        return true;
      }
      return placeAtCentre(i);
    }
    if (e.key === " " && here.length) {
      const next = here[(here.indexOf(o) + (e.shiftKey ? here.length - 1 : 1)) % here.length];
      ED.sel = next.id;
      buildBar();
      redrawAll();
      say(next);
      return true;
    }
    const step = e.shiftKey ? 20 : 2,
      d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key],
      grow = { "+": 1.05, "=": 1.05, "-": 1 / 1.05, _: 1 / 1.05 }[e.key];
    if (!o || (!d && !grow)) return false;
    /* a comment on words, or one that was in the file, stays where it is */
    if (o.quads || o.type === "old" || (o.type === "note" && grow)) return true;
    snapshot();
    const P = ED.pages[i];
    if (d) {
      const b = bbox(o),
        dx = clamp(d[0], -b.x, Math.max(0, P.w - b.x - b.w)),
        dy = clamp(d[1], -b.y, Math.max(0, P.h - b.y - b.h));
      if (o.type === "ink") o.pts = o.pts.map((q) => [q[0] + dx, q[1] + dy]);
      else {
        o.x += dx;
        o.y += dy;
      }
    } else if (o.type === "text") {
      o.size = clamp(o.size * grow, 6, 144);
      measure(o);
    } else if (o.type !== "ink") {
      o.w = Math.max(6, o.w * grow);
      o.h = Math.max(6, o.h * grow);
    }
    redrawAll();
    say(o);
    return true;
  }
  addEventListener("keydown", (e) => {
    if (!$("v-editor").classList.contains("on") || $("sigVeil").classList.contains("open") || e.target.matches?.("input, textarea, select"))
      return;
    const pageEl = e.target.closest?.(".pg");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
    } else if (pageEl && ED.mode !== "read" && !e.ctrlKey && !e.metaKey && !e.altKey && keyOnPage(e, +pageEl.dataset.i)) {
      e.preventDefault();
    } else if ((e.key === "Delete" || e.key === "Backspace") && ED.sel) {
      e.preventDefault();
      delSel();
    } else if (e.key === "Escape") {
      ED.sel = null;
      if (ED.m?.tools.includes("select")) ED.cur = "select";
      buildBar();
      redrawAll();
    }
  });

  /* signature dialog */
  const SG = { tab: "draw", font: "Caveat", text: "", ink: false, cv: null, file: null };
  const SIGFONTS = [
    ["Caveat", '"Caveat", cursive'],
    ["Dancing Script", '"Dancing Script", cursive'],
    ["Classic", '"Brush Script MT", "Snell Roundhand", cursive'],
  ];
  /* none of these fonts is bundled, so only those installed on this device are offered; without any, the browser's own handwriting style is */
  const fontReady = (css) =>
    css
      .split(",")
      .map((f) => f.trim())
      .filter((f) => f !== "cursive")
      .some((fam) =>
        ["monospace", "serif"].some((fb) => {
          const s = "Signature Hamburgefonstiv 0123";
          measureCtx.font = `40px ${fb}`;
          const a = measureCtx.measureText(s).width;
          measureCtx.font = `40px ${fam}, ${fb}`;
          return measureCtx.measureText(s).width !== a;
        }),
      );
  const sigFonts = () => {
    const ok = SIGFONTS.filter(([, css]) => fontReady(css));
    return ok.length ? ok : [["Handwriting", "cursive"]];
  };
  function openSig() {
    SG.ink = false;
    SG.file = null;
    openVeil("sigVeil");
    drawSig();
    $("sigTabs").firstElementChild.focus();
  }
  const closeSig = () => closeVeil("sigVeil");
  function drawSig() {
    $("sigTabs").replaceChildren(
      ...[
        ["draw", "Draw"],
        ["type", "Type"],
        ["upload", "Upload"],
      ].map(([k, l]) =>
        h(
          "button",
          {
            class: "btn" + (SG.tab === k ? " on" : ""),
            "aria-pressed": String(SG.tab === k),
            onclick: () => {
              SG.tab = k;
              drawSig();
              $("sigTabs").querySelector(".on").focus();
            },
          },
          l,
        ),
      ),
    );
    const body = $("sigBody");
    $("sigNote").textContent = "Your signature is used for this document only and is not saved.";
    $("sigNote").className = "note";
    if (SG.tab === "draw") {
      const cv = (SG.cv = h("canvas", { class: "sigpad", "aria-label": "Draw your signature here" }));
      body.replaceChildren(
        cv,
        h(
          "div",
          { style: { marginTop: "8px" } },
          h(
            "button",
            {
              class: "btn",
              onclick: () => {
                cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
                SG.ink = false;
              },
            },
            "Clear",
          ),
        ),
      );
      cv.width = cv.clientWidth * 2;
      cv.height = cv.clientHeight * 2;
      const c = cv.getContext("2d");
      c.lineWidth = 5;
      c.lineCap = c.lineJoin = "round";
      c.strokeStyle = "#141a2e";
      let last = null;
      const at = (e) => {
        const r = cv.getBoundingClientRect();
        return [(e.clientX - r.left) * 2, (e.clientY - r.top) * 2];
      };
      cv.onpointerdown = (e) => {
        last = at(e);
        cv.setPointerCapture(e.pointerId);
        c.beginPath();
        c.arc(last[0], last[1], 2.5, 0, 7);
        c.fillStyle = "#141a2e";
        c.fill();
        SG.ink = true;
      };
      cv.onpointermove = (e) => {
        if (!last) return;
        const p = at(e);
        c.beginPath();
        c.moveTo(...last);
        c.lineTo(...p);
        c.stroke();
        last = p;
      };
      cv.onpointerup = cv.onpointercancel = () => {
        last = null;
      };
    } else if (SG.tab === "type") {
      const fonts = h("div", { class: "sigfonts" }),
        list = sigFonts();
      if (!list.some((f) => f[0] === SG.font)) SG.font = list[0][0];
      $("sigNote").textContent =
        "Only the handwriting styles installed on this device are shown. Your signature is used for this document only and is not saved.";
      const paint = () =>
        fonts.replaceChildren(
          ...list.map(([n, css]) =>
            h(
              "button",
              {
                class: SG.font === n ? "on" : "",
                style: { fontFamily: css },
                onclick: () => {
                  SG.font = n;
                  paint();
                },
              },
              SG.text || "Your name",
            ),
          ),
        );
      body.replaceChildren(
        h(
          "label",
          { class: "f", for: "sigText" },
          "Your name",
          h("input", {
            type: "text",
            id: "sigText",
            value: SG.text,
            autocomplete: "name",
            oninput: (e) => {
              SG.text = e.target.value;
              paint();
            },
          }),
        ),
        h("div", { style: { height: "10px" } }),
        fonts,
      );
      paint();
    } else {
      const info = h("p", { class: "note" }, SG.file ? SG.file.name : "A photo or scan of your signature on white paper works best.");
      const inp = h("input", {
        type: "file",
        class: "sr",
        id: "sigFile",
        accept: "image/*",
        onchange: (e) => {
          SG.file = e.target.files[0];
          info.textContent = SG.file?.name || "";
        },
      });
      body.replaceChildren(h("button", { class: "btn", html: ic("plus") + "Choose a picture", onclick: () => inp.click() }), inp, info);
    }
  }
  function trimCanvas(cv) {
    const c = cv.getContext("2d"),
      d = c.getImageData(0, 0, cv.width, cv.height).data;
    let x0 = cv.width,
      y0 = cv.height,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < cv.height; y++)
      for (let x = 0; x < cv.width; x++)
        if (d[(y * cv.width + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    if (x1 < 0) return null;
    const out = document.createElement("canvas");
    out.width = x1 - x0 + 9;
    out.height = y1 - y0 + 9;
    out.getContext("2d").drawImage(cv, x0 - 4, y0 - 4, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }
  $("sigVeil").addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSig();
  });
  $("sigCancel").onclick = closeSig;
  $("sigVeil").addEventListener("click", (e) => {
    if (e.target.id === "sigVeil") closeSig();
  });
  $("sigUse").onclick = async () => {
    const fail = (m) => {
      $("sigNote").textContent = m;
      $("sigNote").className = "note err";
    };
    let blob;
    try {
      if (SG.tab === "draw") {
        const t = SG.ink && trimCanvas(SG.cv);
        if (!t) return fail("Draw your signature in the box first.");
        blob = await canvasBlob(t);
      } else if (SG.tab === "type") {
        if (!SG.text.trim()) return fail("Type your name first.");
        const css = (sigFonts().find((f) => f[0] === SG.font) || sigFonts()[0])[1],
          font = `500 110px ${css}`;
        try {
          await document.fonts.load(font, SG.text);
        } catch {}
        const cv = document.createElement("canvas");
        let c = cv.getContext("2d");
        c.font = font;
        cv.width = Math.ceil(c.measureText(SG.text).width) + 80;
        cv.height = 260;
        c = cv.getContext("2d");
        c.font = font;
        c.fillStyle = "#141a2e";
        c.textBaseline = "middle";
        c.fillText(SG.text, 40, 130);
        blob = await canvasBlob(trimCanvas(cv) || cv);
      } else {
        if (!SG.file) return fail("Choose a picture of your signature first.");
        blob = SG.file;
      }
      ED.sig = await makeAsset(blob);
      closeSig();
      ED.cur = "sign";
      ED.sel = null;
      buildBar();
      redrawAll();
      setTip("Click on the page where your signature goes.");
    } catch (e) {
      fail(e.message);
    }
  };

  /* export */
  /* Each export works on J, a copy of the editor state taken when Finish was pressed, so an undo, a moved box or another file
     opened while it runs cannot change what it builds; finish() drops the result if the editor moved on meanwhile. */
  async function exportEdits(J) {
    const doc = await loadDoc(J.entry.bytes),
      font = await doc.embedFont(StandardFonts.Helvetica),
      emb = new Map();
    for (const i of J.pages.keys()) {
      const objs = J.objs.filter((o) => o.page === i);
      if (!objs.length) continue;
      const page = doc.getPage(i);
      await inView(page, async (v) => {
        const H = v.H;
        for (const o of objs) {
          const r = { x: o.x, y: H - o.y - o.h, width: o.w, height: o.h };
          if (o.type === "text") {
            for (const [k, line] of o.text.split("\n").entries())
              await drawTextSmart(page, doc, font, line, {
                x: o.x,
                y: H - (o.y + o.size * 0.95 + k * o.size * 1.2),
                size: o.size,
                color: o.color,
              });
          } else if (o.type === "ink") {
            if (o.pts.length < 2) page.drawCircle({ x: o.pts[0][0], y: H - o.pts[0][1], size: o.width / 2, color: hexRgb(o.color) });
            else
              page.drawSvgPath(inkPath(o), {
                x: 0,
                y: H,
                borderColor: hexRgb(o.color),
                borderWidth: o.width,
                borderLineCap: LineCapStyle.Round,
              });
          } else if (o.type === "rect") page.drawRectangle({ ...r, borderColor: hexRgb(o.color), borderWidth: o.width });
          else if (o.type === "ellipse")
            page.drawEllipse({
              x: o.x + o.w / 2,
              y: H - o.y - o.h / 2,
              xScale: o.w / 2,
              yScale: o.h / 2,
              borderColor: hexRgb(o.color),
              borderWidth: o.width,
            });
          else if (o.type === "highlight")
            page.drawRectangle({ ...r, color: hexRgb(o.color), opacity: 0.38, blendMode: BlendMode.Multiply });
          else if (o.type === "white") page.drawRectangle({ ...r, color: rgb(1, 1, 1) });
          else if (o.type === "image") {
            const a = J.assets.get(o.asset);
            if (!emb.has(a.id)) emb.set(a.id, a.type === "jpg" ? await doc.embedJpg(a.bytes) : await doc.embedPng(a.bytes));
            page.drawImage(emb.get(a.id), r);
          }
        }
      });
    }
    return await doc.save();
  }
  /* copyPages follows every reference on a page. A link, an annotation's /P or a form field can lead back into the
     source page tree and drag every original page, redacted ones included, into the output. So before copying, cut
     each reference to a page, a page-tree node or an annotation on a marked page, and keep only the form-field kids
     that lead to a widget on a copied page (a field that loses kids also loses its value, which a redacted widget
     may have shown). Page links become placeholders that relinkPages points at the matching
     output page. */
  function isolatePages(src, keep, marked, tag) {
    const ctx = src.context,
      pages = src.getPages(),
      N = (k) => PDFName.of(k),
      at = new Map(pages.map((p, i) => [p.ref.tag, i]));
    const cut = new Set(),
      own = new Set(),
      seen = new Set(),
      TREE = new Set(["Page", "Pages", "Catalog"].map(N));
    const annots = (list) =>
      list.flatMap((i) => {
        const a = pages[i].node.lookup(N("Annots"));
        return a instanceof PDFArray ? a.asArray().filter((r) => r instanceof PDFRef) : [];
      });
    const cutRefs = annots([...marked]),
      ownRefs = annots(keep),
      fields = new Set();
    for (const r of cutRefs) cut.add(r.tag);
    for (const r of ownRefs) own.add(r.tag);
    for (const r of [...cutRefs, ...ownRefs])
      for (
        let d = ctx.lookup(r), p;
        d instanceof PDFDict && (p = d.get(N("Parent"))) instanceof PDFRef && !fields.has(p.tag);
        d = ctx.lookup(p)
      )
        fields.add(p.tag);
    const live = (r, done = new Set()) => {
      if (!(r instanceof PDFRef) || done.has(r.tag)) return false;
      if (own.has(r.tag)) return true;
      done.add(r.tag);
      const k = ctx.lookup(r)?.lookup?.(N("Kids"));
      return k instanceof PDFArray && k.asArray().some((x) => live(x, done));
    };
    const swap = (v) => {
      if (!(v instanceof PDFRef)) {
        walk(v);
        return v;
      }
      if (at.has(v.tag)) return N(tag + at.get(v.tag));
      const o = ctx.lookup(v);
      if (cut.has(v.tag) || (o instanceof PDFDict && TREE.has(o.lookup(N("Type"))))) return PDFNull;
      if (!seen.has(v.tag)) {
        seen.add(v.tag);
        walk(o, fields.has(v.tag));
      }
      return v;
    };
    const fixDict = (d, skip) => {
      for (const [k, v] of d.entries()) {
        if (k === skip) continue;
        const w = swap(v);
        if (w === PDFNull) d.delete(k);
        else d.set(k, w);
      }
    };
    const walk = (o, field) => {
      if (o?.dict instanceof PDFDict) o = o.dict;
      if (o instanceof PDFDict) {
        const kids = field && o.lookup(N("Kids"));
        if (kids instanceof PDFArray) {
          const k = PDFArray.withContext(ctx);
          for (const r of kids.asArray()) if (live(r)) k.push(r);
          if (k.size() < kids.size()) for (const x of ["V", "DV", "RV"]) o.delete(N(x));
          o.set(N("Kids"), k);
        }
        fixDict(o);
      } else if (o instanceof PDFArray) for (let j = 0; j < o.size(); j++) o.set(j, swap(o.get(j)));
    };
    for (const i of keep) {
      const node = pages[i].node;
      for (const k of ["Resources", "MediaBox", "CropBox", "Rotate"])
        if (!node.get(N(k))) {
          const v = node.getInheritableAttribute(N(k));
          if (v) node.set(N(k), v);
        }
      fixDict(node, N("Parent"));
    }
  }
  /* A rebuilt page has a new, unrotated box, so a destination's old view coordinates would land in the wrong place: show the whole page instead. */
  function relinkPages(out, tag, keep) {
    const to = new Map(out.getPages().map((p, i) => [PDFName.of(tag + i), p.ref])),
      rebuilt = new Set(
        out
          .getPages()
          .map((_, i) => i)
          .filter((i) => !keep.includes(i))
          .map((i) => PDFName.of(tag + i)),
      );
    const walk = (o) => {
      if (o?.dict instanceof PDFDict) o = o.dict;
      if (o instanceof PDFDict) {
        for (const [k, v] of o.entries()) {
          if (to.has(v)) o.set(k, to.get(v));
          else walk(v);
        }
      } else if (o instanceof PDFArray) {
        if (rebuilt.has(o.get(0)) && o.size() > 1) {
          while (o.size() > 1) o.remove(1);
          o.push(PDFName.of("Fit"));
        }
        for (let j = 0; j < o.size(); j++) {
          const v = o.get(j);
          if (to.has(v)) o.set(j, to.get(v));
          else walk(v);
        }
      }
    };
    for (const [, o] of out.context.enumerateIndirectObjects()) walk(o);
  }
  const redactBoxes = (J, i) =>
    J.objs.filter((o) => o.page === i && o.type === "redact" && [o.x, o.y, o.w, o.h].every(Number.isFinite) && o.w > 0 && o.h > 0);
  async function buildRedacted(J, marked, all) {
    const src = await loadDoc(J.entry.bytes),
      out = await PDFDocument.create(),
      tag = "ScreensidePage" + Math.random().toString(36).slice(2) + "_";
    const keep = all ? [] : J.pages.map((_, i) => i).filter((i) => !marked.has(i));
    isolatePages(src, keep, marked, tag);
    for (const [i, P] of J.pages.entries()) {
      if (keep.includes(i)) {
        const [p] = await out.copyPages(src, [i]);
        out.addPage(p);
        continue;
      }
      J.tip(`Rebuilding page ${i + 1}…`);
      const boxes = redactBoxes(J, i);
      if (marked.has(i) && !boxes.length) throw new Error(`Page ${i + 1} is marked but has no usable redaction box, so nothing was saved.`);
      const { cv, scale } = await renderPage(J.js, i + 1, { scale: 2.2 }),
        c = cv.getContext("2d");
      c.fillStyle = "#000";
      for (const b of boxes) c.fillRect(b.x * scale, b.y * scale, b.w * scale, b.h * scale);
      const img = await out.embedJpg(await canvasBytes(cv, "image/jpeg", 0.9));
      out.addPage([P.w, P.h]).drawImage(img, { x: 0, y: 0, width: P.w, height: P.h });
    }
    relinkPages(out, tag, keep);
    if (!(await trimToPages(out))) return null;
    keepForms(out, [src]);
    return out;
  }
  /* Opens the saved file again: a marked page must hold no text, and every box must come out dark when the page is drawn. */
  async function verifyRedacted(J, data, marked) {
    const js = await openJs(data);
    try {
      for (const i of marked) {
        J.tip(`Checking page ${i + 1}…`);
        if ((await (await js.getPage(i + 1)).getTextContent()).items.some((t) => t.str.trim()))
          throw new Error(`Page ${i + 1} still holds text after redaction, so nothing was saved.`);
        const { cv, scale } = await renderPage(js, i + 1, { scale: 2 }),
          c = cv.getContext("2d", { willReadFrequently: true });
        for (const b of redactBoxes(J, i)) {
          const x0 = clamp(Math.floor(b.x * scale) + 2, 0, cv.width),
            y0 = clamp(Math.floor(b.y * scale) + 2, 0, cv.height),
            x1 = clamp(Math.ceil((b.x + b.w) * scale) - 2, 0, cv.width),
            y1 = clamp(Math.ceil((b.y + b.h) * scale) - 2, 0, cv.height);
          if (x1 <= x0 || y1 <= y0) continue;
          const d = c.getImageData(x0, y0, x1 - x0, y1 - y0).data;
          let sum = 0;
          for (let k = 0; k < d.length; k += 4) sum += d[k] + d[k + 1] + d[k + 2];
          if (sum / ((d.length / 4) * 3) > 48)
            throw new Error(`A redaction box on page ${i + 1} did not come out black in the saved file, so nothing was saved.`);
        }
        cv.width = cv.height = 0;
      }
    } finally {
      js.destroy?.();
    }
  }
  async function exportRedact(J) {
    const marked = new Set(J.objs.filter((o) => o.type === "redact").map((o) => o.page)),
      n = marked.size;
    let out = await buildRedacted(J, marked, false),
      all = false;
    if (!out) {
      out = await buildRedacted(J, marked, true);
      all = true;
    }
    if (!out) throw new Error("This PDF could not be redacted safely.");
    const data = await out.save();
    await verifyRedacted(J, data, marked);
    return {
      data,
      note: `Redacted ${n} page${n === 1 ? "" : "s"}${all ? ". Every page was rebuilt as a picture" : ""}. The hidden content is removed`,
    };
  }
  async function exportCrop(J) {
    const doc = await loadDoc(J.entry.bytes);
    let n = 0;
    doc.getPages().forEach((page, i) => {
      const o = J.objs.find((x) => x.type === "crop" && (J.cropAll || x.page === i));
      if (!o) return;
      const v = viewInfo(page),
        x = clamp(o.x, 0, v.W),
        y = clamp(o.y, 0, v.H),
        w = Math.min(o.w, v.W - x),
        hh = Math.min(o.h, v.H - y);
      if (w < 4 || hh < 4) return;
      const [ax, ay] = viewToPdf(v, x, v.H - y),
        [bx, by] = viewToPdf(v, x + w, v.H - y - hh),
        box = [Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)];
      page.setMediaBox(...box);
      page.setCropBox(...box);
      n++;
    });
    return {
      data: await doc.save(),
      note: `Cropped ${n} page${n === 1 ? "" : "s"}. The content outside the box is hidden, not removed. Use Redact PDF to remove it`,
    };
  }
  async function exportComments(J) {
    const n = J.objs.filter((o) => !o.gone).length;
    return {
      data: await writeComments(J.entry.bytes, J.js, J.objs),
      note: n ? `Saved with ${plural(n, "comment")}` : "Every comment was removed",
    };
  }
  async function finish() {
    commitText();
    if (ED.mode === "comment") {
      const blank = ED.objs.find((o) => o.type === "note" && !o.text.trim());
      if (blank) {
        pickNote(blank.id, "list");
        $("cm-" + blank.id).focus();
        return toast("This comment has no words yet. Write it, or delete it.");
      }
      if (!ED.objs.some(changedHere)) return toast("Nothing has been added yet.");
    }
    const mode = ED.mode,
      need = mode === "redact" ? "redact" : mode === "crop" ? "crop" : null;
    if (need ? !ED.objs.some((o) => o.type === need) : !ED.objs.length)
      return toast(
        mode === "crop"
          ? "Drag a box around the part to keep first."
          : mode === "redact"
            ? "Drag a box over what to hide first."
            : "Nothing has been added yet.",
      );
    if (ED.building) return;
    const mine = ED,
      gen = TV.gen,
      state = () => JSON.stringify([mine.objs, mine.cropAll]),
      key = state(),
      here = () => ED === mine && TV.gen === gen;
    const J = {
      entry: ED.entry,
      js: ED.js,
      pages: ED.pages.map((p) => ({ w: p.w, h: p.h })),
      objs: JSON.parse(JSON.stringify(ED.objs)),
      assets: new Map(ED.assets),
      cropAll: ED.cropAll,
      tip: (m) => {
        if (here()) setTip(m);
      },
    };
    const done = () => {
      mine.building = false;
      const b = $("edFinish");
      if (b && here()) b.disabled = false;
    };
    ED.building = true;
    const btn = $("edFinish");
    if (btn) btn.disabled = true;
    setTip("Building your PDF…");
    try {
      const r =
        mode === "redact"
          ? await exportRedact(J)
          : mode === "crop"
            ? await exportCrop(J)
            : mode === "comment"
              ? await exportComments(J)
              : { data: await exportEdits(J), note: "Changes applied" };
      if (!here()) return;
      if (state() !== key) {
        done();
        setTip(ED.m.tip);
        return toast("The marks changed while the PDF was being built, so it was not saved. Press the button again.");
      }
      tvFinish({ files: [one(J.entry, ED.m.suffix, r.data)], note: r.note });
    } catch (e) {
      console.warn(e);
      Diag.add("editor", e);
      if (!here()) return;
      done();
      toast(e.message || "The PDF could not be built.");
      setTip(ED.m.tip);
    } finally {
      mine.building = false;
    }
  }
  App.editor = {
    open,
    release,
    get state() {
      return ED;
    },
    when,
    /* is there work here that leaving would lose? */
    get dirty() {
      return ED.mode === "comment" ? ED.objs.some(changedHere) : !!ED.objs?.length;
    },
  };
}
