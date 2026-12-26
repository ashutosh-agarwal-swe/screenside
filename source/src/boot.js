/* ---------- routing ---------- */
const VIEWS = ["home", "tool", "organize", "editor"],
  HOME_TITLE = document.title;
App.show = (v) => {
  for (const n of VIEWS) $("v-" + n).classList.toggle("on", n === v);
  $("allTools").hidden = v === "home";
};
App.go = () => {
  TV.job?.abort();
  TV.job = null;
  TV.busy = false;
  TV.gen++; /* whatever the previous tool was still doing no longer belongs on screen */
  for (const v of VEILS) closeVeil(v); /* the Back button can be pressed while a dialog is open */
  App.editor.release();
  let id = "home";
  try {
    id = decodeURIComponent(location.hash.slice(1)) || "home";
  } catch {}
  const t = Object.hasOwn(TOOL, id) ? TOOL[id] : null,
    files = App.pending;
  App.pending = null;
  App.route = t ? id : "home";
  document.title = t ? `${t.name} | Screenside` : HOME_TITLE;
  /* the other language opens on the same tool */
  $("otherLang").hash = t ? id : "";
  /* moving to another screen puts a keyboard or screen reader user at its heading; the first screen is left alone */
  const moveTo = (el) => App.started && el.focus({ preventScroll: true });
  if (!t) {
    App.show("home");
    /* places on the home page, not tools */
    if (id === "promise") {
      $("promise").scrollIntoView();
      return moveTo($("promise"));
    }
    if (id !== "home" && id !== "main") toast(`There is no tool called "${id.slice(0, 40)}". Here is the full list.`);
    if (App.started) moveTo($("main"));
    return;
  }
  if (t.link) {
    location.href = t.link;
    return;
  }
  if (t.view === "organize") {
    App.show("organize");
    App.organize.enter(files);
    moveTo($("orgTitle"));
    return;
  }
  App.show("tool");
  openTool(t, files);
  $("v-tool").firstElementChild.scrollTop = 0;
  moveTo($("toolTitle"));
};
addEventListener("hashchange", App.go);
/* "#main" is a place on the page, not a tool: skipping to it must not close what is open */
$("skip").onclick = (e) => {
  e.preventDefault();
  $("main").focus();
};
/* Clear session: forget every file, result, password and signature by loading the page afresh, on the home screen */
$("clearSession").onclick = () => {
  if (
    !confirm(
      "Clear this session? Every file, result, password and signature open in this page will be forgotten. Download anything you need first.",
    )
  )
    return;
  App.leaving = true;
  TV.job?.abort();
  App.editor.release();
  releaseUrls();
  releaseFiles(TV.files);
  Object.assign(TV, { files: [], opts: {}, out: null, x: {}, dyn: null });
  location.replace(location.href.split("#")[0]);
};
/* nothing is stored, so leaving by accident loses the work: the browser asks first when there is a result or an unfinished edit */
addEventListener("beforeunload", (e) => {
  if (App.leaving || !(TV.busy || App.editor.state.objs?.length)) return;
  e.preventDefault();
});
for (const ev of ["dragover", "drop"])
  addEventListener(ev, (e) => {
    if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault();
  });
buildHome();
App.go();
App.started = true;
ScreensideEarly.ready = true;
$("boot").remove();
Diag.time("start-up", performance.now());
for (const e of ScreensideEarly.errors) Diag.add("page", e);
