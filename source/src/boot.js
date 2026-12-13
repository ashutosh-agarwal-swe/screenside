/* ---------- routing ---------- */
const VIEWS = ["home", "tool", "organize", "editor"];
App.show = v => { for (const n of VIEWS) $("v-" + n).classList.toggle("on", n === v); $("allTools").hidden = v === "home"; };
App.go = () => {
  TV.job?.abort(); TV.job = null; TV.busy = false;
  TV.gen++;   /* whatever the previous tool was still doing no longer belongs on screen */
  App.editor.release();
  let id = "home"; try { id = decodeURIComponent(location.hash.slice(1)) || "home"; } catch {}
  const t = Object.hasOwn(TOOL, id) ? TOOL[id] : null, files = App.pending; App.pending = null; App.route = t ? id : "home";
  if (!t) { App.show("home"); return; }
  if (t.link) { location.href = t.link; return; }
  if (t.view === "organize") { App.show("organize"); App.organize.enter(files); return; }
  App.show("tool"); openTool(t, files); $("v-tool").firstElementChild.scrollTop = 0;
};
addEventListener("hashchange", App.go);
/* Clear session: forget every file, result, password and signature by loading the page afresh, on the home screen */
$("clearSession").onclick = () => {
  if (!confirm("Clear this session? Every file, result, password and signature open in this page will be forgotten. Download anything you need first.")) return;
  TV.job?.abort(); App.editor.release(); releaseUrls(); releaseFiles(TV.files); Object.assign(TV, { files: [], opts: {}, out: null, x: {}, dyn: null });
  location.replace(location.href.split("#")[0]);
};
for (const ev of ["dragover", "drop"]) addEventListener(ev, e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
buildHome(); App.go();
