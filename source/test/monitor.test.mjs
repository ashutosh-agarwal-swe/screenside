/* The site monitor, run against a copy of the site served the way GitHub Pages serves it: everything compressed, the 404 page too */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { gzipSync } from "node:zlib";

const root = new URL("../../", import.meta.url).pathname;

test("the monitor accepts the site as GitHub Pages serves it, and notices when a page is missing", { timeout: 60000 }, async () => {
  let hidden = "";
  const server = createServer((req, res) => {
    let file = root + decodeURIComponent(new URL(req.url, "http://x").pathname.slice(1));
    if (existsSync(file) && statSync(file).isDirectory()) file = file.replace(/\/?$/, "/index.html");
    const found = existsSync(file) && !(hidden && file.endsWith(hidden));
    res.writeHead(found ? 200 : 404, { "content-encoding": "gzip" });
    res.end(req.method === "HEAD" ? "" : gzipSync(readFileSync(found ? file : root + "404.html"), { level: 1 }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const monitor = () =>
    new Promise((r) => {
      const p = spawn("python3", [root + "source/tools/monitor.py", "--quick", `http://127.0.0.1:${server.address().port}`], {
        env: { ...process.env, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" },
      });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("exit", (code) => r([code, out]));
    });
  try {
    const [code, out] = await monitor();
    assert.equal(code, 0, out);
    hidden = "fr/merge/index.html";
    const [bad, report] = await monitor();
    assert.equal(bad, 1);
    assert.match(report, /FAIL {2}other pages: .*\/fr\/merge\/ answers 404/);
  } finally {
    server.close();
  }
});
