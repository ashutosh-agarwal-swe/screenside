/* ---------- printing from the reader and the comment tool, with or without the comments ---------- */
{
  /* Pages go to the printer as pictures, so every browser prints the same thing. A sheet takes the size of the first page;
     a page that lies the other way is turned to fill it. The comments' words follow on sheets of their own. */
  const DPI = 200,
    BADGE = "#0f1b45";
  let withNotes = true,
    job = null,
    urls = [],
    title = "";

  const hasWords = (o) => !o.gone && ((o.text.trim() && o.kind !== "FreeText") || o.replies.some((r) => !r.gone && r.text.trim()));
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const byPlace = (a, b) => a.page - b.page || a.y - b.y || a.x - b.x;

  function clearPaper() {
    if (!document.body.classList.contains("printing")) return;
    document.body.classList.remove("printing");
    $("paper").replaceChildren();
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    document.title = title;
  }
  /* some phones say "printed" while their print window still reads the page, so it is cleared at the visitor's next touch or key instead */
  for (const k of ["pointerdown", "keydown"]) addEventListener(k, clearPaper, true);

  function badge(c, n, x, y, r) {
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fillStyle = BADGE;
    c.fill();
    c.lineWidth = r * 0.16;
    c.strokeStyle = "#fff";
    c.stroke();
    c.fillStyle = "#fff";
    c.font = `700 ${r * (n > 99 ? 0.85 : 1.15)}px ${getComputedStyle(document.body).fontFamily}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(String(n), x, y + r * 0.06);
  }
  /* the comments written out, as many sheets as they need */
  function wordSheets(list, name, W, H) {
    const k = Math.min(W, H) / 612,
      S = Math.min(DPI / 72, Math.sqrt(24e6 / (W * H))),
      edge = 50 * k,
      face = getComputedStyle(document.body).fontFamily,
      out = [];
    let c, y;
    const sheet = () => {
      const cv = h("canvas", { width: Math.round(W * S), height: Math.round(H * S) });
      c = cv.getContext("2d");
      c.fillStyle = "#fff";
      c.fillRect(0, 0, cv.width, cv.height);
      c.scale(S, S);
      out.push(cv);
      y = edge;
    };
    const room = (need) => {
      if (y + need > H - edge) sheet();
    };
    const write = (text, { size = 11, weight = 400, indent = 0, color = "#111", bar } = {}) => {
      const font = `${weight} ${size * k}px ${face}`,
        x = edge + indent * k,
        max = W - edge - x,
        step = size * 1.4 * k;
      c.font = font;
      const fits = (s) => c.measureText(s).width <= max,
        lines = [];
      for (const para of text.split("\n")) {
        let line = "";
        for (const word of para.split(/(?<=\s)/)) {
          if (fits((line + word).trimEnd())) {
            line += word;
            continue;
          }
          if (line) lines.push(line);
          line = "";
          /* a word longer than the line, or writing without spaces, breaks where it has to */
          for (const ch of word) {
            if (line && !fits(line + ch)) {
              lines.push(line);
              line = "";
            }
            line += ch;
          }
        }
        lines.push(line);
      }
      for (const line of lines) {
        room(step);
        c.font = font;
        c.textAlign = "left";
        c.textBaseline = "alphabetic";
        if (bar) {
          c.fillStyle = "#c8c8c8";
          c.fillRect(x - 8 * k, y, 2 * k, step);
        }
        c.fillStyle = color;
        c.fillText(line.trimEnd(), x, y + size * 1.05 * k);
        y += step;
      }
    };
    sheet();
    write("Comments", { size: 20, weight: 700 });
    write(name, { size: 10, color: "#555" });
    list.forEach((o, i) => {
      y += 16 * k;
      room(48 * k);
      badge(c, i + 1, edge + 9 * k, y + 8 * k, 9 * k);
      const who = (r) => [r.by, App.editor.when(r.at)].filter(Boolean).join(", ");
      write(`Page ${o.page + 1}. ${who(o)}`, { indent: 28, weight: 700 });
      if (o.said) write(o.said, { indent: 38, size: 10, color: "#555", bar: true });
      write(o.text.trim() || COMMENT_KINDS[o.kind] || "Highlight", { indent: 28 });
      for (const r of o.replies) {
        if (r.gone || !r.text.trim()) continue;
        y += 6 * k;
        room(32 * k);
        write(who(r), { indent: 48, weight: 700, size: 10 });
        write(r.text.trim(), { indent: 48 });
      }
    });
    return out;
  }
  async function preparePaper(J, tell, live) {
    const drawn = J.objs.filter((o) => o.type !== "note" || o.text.trim()),
      list = J.notes ? drawn.filter(hasWords).sort(byPlace) : [],
      now = J.notes && J.changed ? await writeComments(J.bytes, J.js, drawn) : J.bytes,
      copy = await printCopy(now, J.notes),
      images = [];
    let W, H;
    const keep = async (cv) => {
      const img = h("img", { alt: "", src: URL.createObjectURL(await canvasBlob(cv, "image/jpeg", 0.93)) });
      images.push(img);
      cv.width = cv.height = 0;
      await img.decode();
    };
    try {
      await document.fonts.ready;
      await withJs(copy, async (js) => {
        for (let i = 0; i < js.numPages; i++) {
          if (!live()) return;
          tell(`Getting page ${i + 1} of ${js.numPages} ready…`);
          let { cv, w, h: high, scale } = await renderPage(js, i + 1, { scale: DPI / 72, intent: "print" });
          const c = cv.getContext("2d"),
            r = (Math.min(w, high) / 612) * 8 * scale;
          list.forEach((o, n) => {
            if (o.page !== i) return;
            const x = clamp((o.x + o.w) * scale, r * 1.2, cv.width - r * 1.2),
              y = clamp(o.y * scale, r * 1.2, cv.height - r * 1.2);
            badge(c, n + 1, x, y, r);
          });
          if (!i) [W, H] = [w, high];
          else if (w !== high && w > high !== W > H) {
            const turned = h("canvas", { width: cv.height, height: cv.width }),
              t = turned.getContext("2d");
            t.translate(turned.width, 0);
            t.rotate(Math.PI / 2);
            t.drawImage(cv, 0, 0);
            cv.width = cv.height = 0;
            cv = turned;
          }
          await keep(cv);
          await sleep0();
        }
      });
      if (list.length && live()) for (const cv of wordSheets(list, J.name, W, H)) await keep(cv);
    } catch (e) {
      for (const img of images) URL.revokeObjectURL(img.src);
      throw e;
    }
    return { images, W, H };
  }

  const closePrint = () => {
    job = null;
    closeVeil("printVeil");
  };
  function explain() {
    withNotes = $("prNotes").checked;
    const boxes = job.objs.some((o) => !o.gone && ["FreeText", "Stamp"].includes(o.kind));
    $("prSay").textContent = withNotes
      ? "Each comment gets a number on its page. What it says is printed on sheets at the end."
      : "The pages print without any comment or highlight. Nothing is deleted from the file." +
        (boxes ? " Text boxes and stamps that were added as comments are left out too." : "");
  }
  async function go() {
    const mine = job;
    if (!mine || mine.busy) return;
    mine.busy = true;
    $("prGo").disabled = $("prNotes").disabled = true;
    const live = () => job === mine;
    try {
      const paper = await preparePaper({ ...mine, notes: mine.any && withNotes }, (m) => live() && ($("prNote").textContent = m), live);
      if (!live()) {
        for (const img of paper.images) URL.revokeObjectURL(img.src);
        return;
      }
      closePrint();
      clearPaper();
      title = document.title;
      document.title = baseName(mine.name);
      urls = paper.images.map((img) => img.src);
      $("paper").replaceChildren(
        h("style", {}, `@page { size: ${paper.W.toFixed(2)}pt ${paper.H.toFixed(2)}pt; margin: 0; }`),
        ...paper.images.map((img) => h("div", { class: "printed" }, img)),
      );
      document.body.classList.add("printing");
      window.print();
    } catch (e) {
      console.warn(e);
      Diag.add("print", e);
      if (!live()) return;
      mine.busy = false;
      $("prGo").disabled = $("prNotes").disabled = false;
      $("prNote").textContent = "This PDF could not be prepared for printing. " + (e.message || "");
    }
  }
  /* what is on the screen is what prints, comments not saved yet included */
  App.print = async () => {
    const ED = App.editor.state;
    if (!ED.js || job) return;
    if (typeof window.print !== "function") return toast("This browser cannot print. Save the PDF and print it from another app.");
    const mine = (job = { name: ED.entry.name, bytes: ED.entry.bytes, js: ED.js, objs: [], changed: false });
    try {
      mine.objs = ED.mode === "comment" ? JSON.parse(JSON.stringify(ED.objs)) : await readComments(ED.entry.bytes, ED.js);
    } catch (e) {
      /* a list that cannot be read must not stop the pages from printing */
      Diag.add("print", e);
    }
    if (job !== mine || App.editor.state !== ED) return void (job === mine && (job = null));
    mine.changed = ED.mode === "comment" && App.editor.dirty;
    mine.any = mine.objs.some((o) => !o.gone);
    $("prNotes").checked = withNotes;
    $("prNotes").disabled = $("prGo").disabled = false;
    $("prChoice").hidden = !mine.any;
    $("prNote").textContent = "";
    if (mine.any) explain();
    openVeil("printVeil", mine.any ? $("prNotes") : $("prCancel"));
    /* nothing to choose: straight on */
    if (!mine.any) go();
  };
  $("prNotes").onchange = explain;
  $("prGo").onclick = go;
  $("prCancel").onclick = closePrint;
  $("printVeil").addEventListener("keydown", (e) => e.key === "Escape" && closePrint());
  $("printVeil").addEventListener("click", (e) => e.target.id === "printVeil" && closePrint());
  /* the browser's own print key would print the screen, buttons and all */
  addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "p") return;
    if (!$("v-editor").classList.contains("on") || !["read", "comment"].includes(App.editor.state.mode)) return;
    e.preventDefault();
    if (!dialogOpen()) App.print();
  });
}
