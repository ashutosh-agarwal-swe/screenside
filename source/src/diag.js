/* ---------- what went wrong, kept on this device ----------
   The page has no server to report errors to and must not have one, so it keeps a short list in memory. Nothing is stored or sent:
   the visitor can open the list, read it, edit it and send it. It never holds file contents, and file names are taken out. */
const Diag = {
  max: 40,
  list: [],
  started: performance.now(),
  marks: {},
  /* a message can quote the name of an open file; e.g. "tax return 2025.pdf could not be read" becomes "[file 1].pdf could not be read" */
  scrub(s) {
    s = String(s ?? "");
    const names = new Set([...(typeof TV === "object" ? TV.files : []).map((f) => f.name), ...Diag.names]);
    [...names]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)
      .forEach((n, i) => {
        s = s.replaceAll(n, `[file ${i + 1}].${extOf(n) || "?"}`);
        const base = baseName(n);
        if (base.length > 2) s = s.replaceAll(base, `[file ${i + 1}]`);
      });
    return s.replace(/blob:[^\s)]+/g, "page").slice(0, 600);
  },
  names: new Set(),
  add(kind, e) {
    const at = Math.round((performance.now() - Diag.started) / 1000);
    const text = Diag.scrub(e?.message || e);
    /* expected refusals such as "wrong password" need no stack; real faults do */
    const fault = e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || kind === "page";
    const where = fault && e?.stack ? Diag.scrub(String(e.stack).split("\n").slice(1, 5).join(" < ").replace(/\s+/g, " ")) : "";
    const last = Diag.list[Diag.list.length - 1];
    if (last && last.kind === kind && last.text === text && last.tool === App.route) last.n++;
    else Diag.list.push({ at, kind, tool: App.route, text, where, n: 1 });
    if (Diag.list.length > Diag.max) Diag.list.shift();
  },
  /* how long things took on this device, for the same report */
  time(name, ms) {
    const m = (Diag.marks[name] ||= { n: 0, total: 0, max: 0 });
    m.n++;
    m.total += ms;
    m.max = Math.max(m.max, ms);
  },
  text() {
    const mem = navigator.deviceMemory ? `, ${navigator.deviceMemory} GB of memory or more` : "";
    const out = [
      "Screenside problem report",
      `Made: ${new Date().toISOString()}`,
      `Browser: ${navigator.userAgent}`,
      `Window: ${innerWidth} x ${innerHeight}, ${navigator.hardwareConcurrency || "?"} processors${mem}`,
      `Opened from: ${location.protocol === "file:" ? "a saved copy" : location.host}`,
      `Tool: ${App.route}`,
      "",
      "What I was doing:",
      "",
      "",
      "Noticed by the page:",
      ...(Diag.list.length
        ? Diag.list.map(
            (x) => `  ${x.at}s ${x.kind} in ${x.tool}: ${x.text}${x.n > 1 ? ` (${x.n} times)` : ""}${x.where ? `\n      ${x.where}` : ""}`,
          )
        : ["  nothing"]),
      "",
      "Time taken:",
      ...Object.entries(Diag.marks).map(
        ([k, m]) =>
          `  ${k}: ${Math.round(m.total / m.n)} ms on average, ${Math.round(m.max)} ms at most, ${m.n} time${m.n === 1 ? "" : "s"}`,
      ),
    ];
    return out.join("\n");
  },
  open() {
    $("rpText").value = Diag.text();
    $("rpNote").textContent = "";
    openVeil("reportVeil", $("rpText"));
  },
};
$("rpClose").onclick = () => closeVeil("reportVeil");
$("reportVeil").addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeVeil("reportVeil");
});
$("rpCopy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("rpText").value);
    $("rpNote").textContent = "Copied. Paste it into your email.";
  } catch {
    $("rpText").select();
    $("rpNote").textContent = "Copy was blocked. The text is selected: copy it by hand.";
  }
};
$("rpMail").onclick = () => {
  /* long mailto links are cut off by some mail apps, so the report is copied and pasted instead */
  const body = "Paste the report here if you want to include it. Please do not attach private documents.\n\n";
  $("rpMail").href =
    `mailto:${SITE.mail.join("@")}?subject=${encodeURIComponent("Screenside problem report")}&body=${encodeURIComponent(body)}`;
};
/* a fault nobody caught: note it, and say so once rather than leaving a button that seems to do nothing */
let faultShown = 0;
const pageFault = (e) => {
  if (e?.name === "AbortError" || e?.stale) return;
  Diag.add("page", e);
  if (performance.now() - faultShown < 10000 && faultShown) return;
  faultShown = performance.now();
  toast("Something went wrong on this page. Try again, or reload the page if it keeps happening.", 8000, {
    label: "Make a report",
    run: () => Diag.open(),
  });
};
addEventListener("error", (e) => pageFault(e.error || e.message));
addEventListener("unhandledrejection", (e) => pageFault(e.reason));
