/* ---------- Compare PDFs ---------- */
/* longest common subsequence of two int arrays as matched [i, j] pairs, by Myers' bisection.
   budget.n caps the total work; a range that runs out is reported as wholly changed. */
function seqMatch(a, b, budget = { n: 4e7 }) {
  const out = [];
  const bisect = (a0, N, b0, M) => {
    const max = Math.ceil((N + M) / 2),
      off = max,
      len = 2 * max + 2,
      v1 = new Int32Array(len).fill(-1),
      v2 = new Int32Array(len).fill(-1);
    v1[off + 1] = 0;
    v2[off + 1] = 0;
    const delta = N - M,
      front = delta % 2 !== 0;
    let k1s = 0,
      k1e = 0,
      k2s = 0,
      k2e = 0;
    for (let d = 0; d < max; d++) {
      if ((budget.n -= 2 * d + 1) < 0) return null;
      for (let k1 = -d + k1s; k1 <= d - k1e; k1 += 2) {
        const o1 = off + k1;
        let x1 = k1 === -d || (k1 !== d && v1[o1 - 1] < v1[o1 + 1]) ? v1[o1 + 1] : v1[o1 - 1] + 1,
          y1 = x1 - k1;
        while (x1 < N && y1 < M && a[a0 + x1] === b[b0 + y1]) {
          x1++;
          y1++;
          budget.n--;
        }
        v1[o1] = x1;
        if (x1 > N) k1e += 2;
        else if (y1 > M) k1s += 2;
        else if (front) {
          const o2 = off + delta - k1;
          if (o2 >= 0 && o2 < len && v2[o2] !== -1 && x1 >= N - v2[o2]) return [x1, y1];
        }
      }
      for (let k2 = -d + k2s; k2 <= d - k2e; k2 += 2) {
        const o2 = off + k2;
        let x2 = k2 === -d || (k2 !== d && v2[o2 - 1] < v2[o2 + 1]) ? v2[o2 + 1] : v2[o2 - 1] + 1,
          y2 = x2 - k2;
        while (x2 < N && y2 < M && a[a0 + N - x2 - 1] === b[b0 + M - y2 - 1]) {
          x2++;
          y2++;
          budget.n--;
        }
        v2[o2] = x2;
        if (x2 > N) k2e += 2;
        else if (y2 > M) k2s += 2;
        else if (!front) {
          const o1 = off + delta - k2;
          if (o1 >= 0 && o1 < len && v1[o1] !== -1) {
            const x1 = v1[o1],
              y1 = off + x1 - o1;
            if (x1 >= N - x2) return [x1, y1];
          }
        }
      }
    }
    return null;
  };
  const todo = [[0, a.length, 0, b.length]];
  while (todo.length) {
    let [a0, a1, b0, b1] = todo.pop();
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) out.push([--a1, --b1]);
    if (a0 === a1 || b0 === b1 || budget.n < 0) continue;
    const s = bisect(a0, a1 - a0, b0, b1 - b0);
    if (!s) continue;
    todo.push([a0, a0 + s[0], b0, b0 + s[1]], [a0 + s[0], a1, b0 + s[1], b1]);
  }
  return out.sort((p, q) => p[0] - q[0]);
}
/* unique shared items anchor the match (patience diff), which keeps repeated lines such as footers from pairing up the wrong text; Myers fills the gaps */
function anchoredMatch(a, b, budget = { n: 4e7 }) {
  const out = [],
    todo = [[0, a.length, 0, b.length]];
  while (todo.length) {
    let [a0, a1, b0, b1] = todo.pop();
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) out.push([--a1, --b1]);
    if (a0 === a1 || b0 === b1) continue;
    const ca = new Map(),
      cb = new Map();
    for (let i = a0; i < a1; i++) ca.set(a[i], ca.has(a[i]) ? -1 : i);
    for (let j = b0; j < b1; j++) cb.set(b[j], cb.has(b[j]) ? -1 : j);
    const cand = [];
    for (const [v, i] of ca) {
      const j = cb.get(v);
      if (i >= 0 && j >= 0) cand.push([i, j]);
    }
    if (!cand.length) {
      for (const [i, j] of seqMatch(a.slice(a0, a1), b.slice(b0, b1), budget)) out.push([a0 + i, b0 + j]);
      continue;
    }
    cand.sort((p, q) => p[0] - q[0]);
    const tails = [],
      prev = new Int32Array(cand.length);
    cand.forEach(([, j], k) => {
      let lo = 0,
        hi = tails.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (cand[tails[m]][1] < j) lo = m + 1;
        else hi = m;
      }
      prev[k] = lo ? tails[lo - 1] : -1;
      tails[lo] = k;
    });
    const lis = [];
    for (let k = tails[tails.length - 1]; k >= 0; k = prev[k]) lis.push(cand[k]);
    let pa = a0,
      pb = b0;
    for (const [i, j] of lis.reverse()) {
      todo.push([pa, i, pb, j]);
      out.push([i, j]);
      pa = i + 1;
      pb = j + 1;
    }
    todo.push([pa, a1, pb, b1]);
  }
  return out.sort((p, q) => p[0] - q[0]);
}
/* the words of a page in reading order with their boxes, in top-left page units; turned text is read along its own direction */
async function pageWords(js, n) {
  const pg = await js.getPage(n),
    vp = pg.getViewport({ scale: 1 }),
    tc = await pg.getTextContent(),
    [A, B, C, D, E, F] = vp.transform,
    out = [];
  const fwd = [(x, y) => [x, y], (x, y) => [y, -x], (x, y) => [-x, -y], (x, y) => [-y, x]],
    back = [(u, v) => [u, v], (u, v) => [-v, u], (u, v) => [-u, -v], (u, v) => [v, -u]];
  const groups = [[], [], [], []];
  let ln = 0;
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const [a, b, c, d, e, f] = it.transform,
      ma = A * a + C * b,
      mb = B * a + D * b,
      x = A * e + C * f + E,
      y = B * e + D * f + F;
    const q = ((Math.round(Math.atan2(mb, ma) / (Math.PI / 2)) % 4) + 4) % 4,
      [u, v] = fwd[q](x, y);
    groups[q].push({ u, v, w: it.width, size: Math.hypot(A * c + C * d, B * c + D * d) || it.height || 10, str: it.str });
  }
  groups.forEach((items, q) => {
    items.sort((p, r) => p.v - r.v || p.u - r.u);
    const lines = [];
    for (const it of items) {
      const L = lines[lines.length - 1];
      if (L && Math.abs(L.v - it.v) < Math.max(2, it.size * 0.45)) L.items.push(it);
      else lines.push({ v: it.v, items: [it] });
    }
    for (const L of lines) {
      L.items.sort((p, r) => p.u - r.u);
      const ch = [];
      let prev = null;
      for (const it of L.items) {
        if (prev && it.u - (prev.u + prev.w) > it.size * 0.15) ch.push(null);
        const cs = [...it.str],
          k = it.w / (cs.length || 1);
        cs.forEach((c, j) =>
          ch.push(
            /\s/.test(c) ? null : { c, u0: it.u + j * k, u1: it.u + (j + 1) * k, v0: it.v - it.size * 0.85, v1: it.v + it.size * 0.25 },
          ),
        );
        prev = it;
      }
      let cur = null;
      for (const c of [...ch, null]) {
        if (cur && !c) {
          const pts = [
            [cur.u0, cur.v0],
            [cur.u1, cur.v1],
          ].map(([u, v]) => back[q](u, v));
          out.push({
            t: cur.t,
            page: n - 1,
            ln,
            x0: Math.min(pts[0][0], pts[1][0]),
            x1: Math.max(pts[0][0], pts[1][0]),
            y0: Math.min(pts[0][1], pts[1][1]),
            y1: Math.max(pts[0][1], pts[1][1]),
          });
          cur = null;
        }
        if (!c) continue;
        if (!cur) cur = { t: "", u0: c.u0, u1: c.u1, v0: c.v0, v1: c.v1 };
        cur.t += c.c;
        cur.u0 = Math.min(cur.u0, c.u0);
        cur.u1 = Math.max(cur.u1, c.u1);
        cur.v0 = Math.min(cur.v0, c.v0);
        cur.v1 = Math.max(cur.v1, c.v1);
      }
      ln++;
    }
  });
  return { words: out, w: vp.width, h: vp.height };
}
/* The top or bottom two lines of a page that repeat on most pages of both files, such as running heads and page numbers.
   A number that differs from page to page (a page number) is ignored; a number that stays the same must match in both files. */
function runningLines(sides) {
  const per = sides.map((S) => {
    const occ = new Map();
    for (const P of S.pages) {
      const lines = new Map();
      for (const w of P.words) (lines.get(w.ln) || lines.set(w.ln, []).get(w.ln)).push(w);
      const ls = [...lines.values()].sort((p, q) => Math.min(...p.map((w) => w.y0)) - Math.min(...q.map((w) => w.y0))),
        here = new Map();
      for (const L of new Set([...ls.slice(0, 2), ...ls.slice(-2)])) {
        const t = L.map((w) => w.t).join(" "),
          shape = t.replace(/\d+/g, "#");
        (here.get(shape) || here.set(shape, []).get(shape)).push({ L, nums: t.match(/\d+/g) || [] });
      }
      for (const [shape, list] of here) (occ.get(shape) || occ.set(shape, []).get(shape)).push(list);
    }
    const keys = new Map();
    for (const [shape, pages] of occ) {
      if (pages.length < 2 || pages.length < S.pages.length / 2) continue;
      const all = pages.flat();
      let k = 0;
      const key = shape.replace(/#/g, () => {
        const n = k++;
        return all.every((o) => o.nums[n] === all[0].nums[n]) ? all[0].nums[n] : "#";
      });
      keys.set(key, all);
    }
    return keys;
  });
  for (const [key, all] of per[0]) if (per[1].has(key)) for (const o of [...all, ...per[1].get(key)]) for (const w of o.L) w.run = true;
}
/* the words of a whole file in reading order without its running lines, with words broken by a hyphen at a line end joined again */
function docWords(pages) {
  const out = [];
  for (const P of pages) {
    const lines = new Map();
    for (const w of P.words) (lines.get(w.ln) || lines.set(w.ln, []).get(w.ln)).push(w);
    for (const L of lines.values()) {
      if (L[0].run) continue;
      const last = out[out.length - 1],
        head = L[0];
      if (last?.end && /\p{L}-$/u.test(last.t) && /^\p{Ll}/u.test(head.t)) {
        last.t = last.t.slice(0, -1) + head.t;
        (last.more ||= []).push(head);
        L.shift();
      }
      if (last) last.end = false;
      out.push(...L);
      if (out.length) out[out.length - 1].end = true;
    }
  }
  return out;
}
/* every word of both files marked kept or changed, then runs of changed words grouped into changes */
function diffWords(A, B) {
  const ids = new Map(),
    id = (s) => {
      let v = ids.get(s);
      if (v == null) ids.set(s, (v = ids.size));
      return v;
    };
  for (const w of [...A, ...B]) w.same = null;
  const ka = A.map((w) => id(w.t.normalize("NFKC"))),
    kb = B.map((w) => id(w.t.normalize("NFKC"))),
    budget = { n: 3e7 };
  let m = seqMatch(ka, kb, budget);
  if (budget.n < 0) m = anchoredMatch(ka, kb);
  for (const [i, j] of m) {
    A[i].same = B[j];
    B[j].same = A[i];
  }
  const hunks = [];
  let i = 0,
    j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i].same === B[j]) {
      i++;
      j++;
      continue;
    }
    const i0 = i,
      j0 = j;
    while (i < A.length && !A[i].same) i++;
    while (j < B.length && !B[j].same) j++;
    if (i === i0 && j === j0) break;
    const p = hunks[hunks.length - 1],
      gap = p ? i0 - p.i1 : Infinity;
    /* a word or three left unchanged between two larger changes reads better as part of one change */
    if (gap <= 3 && gap * 2 <= Math.max(p.i1 - p.i0 + p.j1 - p.j0, i - i0 + j - j0)) {
      p.i1 = i;
      p.j1 = j;
    } else hunks.push({ i0, i1: i, j0, j1: j });
  }
  return hunks.map((h) => {
    const del = A.slice(h.i0, h.i1),
      ins = B.slice(h.j0, h.j1);
    for (const w of [...del, ...ins]) w.same = null;
    return { del, ins };
  });
}
/* pair the pages: follow where most of each page's unchanged words went, then pair the pages in between by position */
function pagePairs(A, B, nA, nB) {
  const votes = [...Array(nA)].map(() => new Map());
  for (const w of A) if (w.same) votes[w.page].set(w.same.page, (votes[w.page].get(w.same.page) || 0) + 1);
  const anchors = [[-1, -1]];
  votes.forEach((m, a) => {
    let best = -1,
      n = 0;
    for (const [b, c] of m)
      if (c > n) {
        best = b;
        n = c;
      }
    if (best > anchors[anchors.length - 1][1]) anchors.push([a, best]);
  });
  anchors.push([nA, nB]);
  const pairs = [];
  for (let k = 1; k < anchors.length; k++) {
    const [a0, b0] = anchors[k - 1],
      [a1, b1] = anchors[k],
      ga = a1 - a0 - 1,
      gb = b1 - b0 - 1;
    for (let t = 0; t < Math.max(ga, gb); t++) pairs.push([t < ga ? a0 + 1 + t : null, t < gb ? b0 + 1 + t : null]);
    if (a1 < nA) pairs.push([a1, b1]);
  }
  return pairs;
}
/* areas that render differently, as boxes in page units */
/* areas whose pixels differ, leaving out the `skip` boxes so a change next to them is still found */
function pixelBoxes(ca, cb, scale, skip = []) {
  const W = Math.min(ca.width, cb.width),
    H = Math.min(ca.height, cb.height),
    C = 8,
    gw = Math.ceil(W / C),
    gh = Math.ceil(H / C);
  const da = ca.getContext("2d").getImageData(0, 0, W, H).data,
    db = cb.getContext("2d").getImageData(0, 0, W, H).data,
    hit = new Uint8Array(gw * gh),
    cnt = new Uint16Array(gw * gh);
  const off = new Uint8Array(W * H),
    pad = 1.5;
  for (const r of skip) {
    const x0 = Math.max(0, Math.floor((r.x0 - pad) * scale)),
      x1 = Math.min(W - 1, Math.ceil((r.x1 + pad) * scale));
    for (let y = Math.max(0, Math.floor((r.y0 - pad) * scale)), y1 = Math.min(H - 1, Math.ceil((r.y1 + pad) * scale)); y <= y1; y++)
      off.fill(1, y * W + x0, y * W + x1 + 1);
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      if (off[y * W + x]) continue;
      if (Math.abs(da[p] - db[p]) > 48 || Math.abs(da[p + 1] - db[p + 1]) > 48 || Math.abs(da[p + 2] - db[p + 2]) > 48) {
        const c = ((y / C) | 0) * gw + ((x / C) | 0);
        if (++cnt[c] === 3) hit[c] = 1;
      }
    }
  const seen = new Uint8Array(gw * gh),
    boxes = [];
  for (let s = 0; s < hit.length; s++) {
    if (!hit[s] || seen[s]) continue;
    let x0 = gw,
      y0 = gh,
      x1 = 0,
      y1 = 0;
    const st = [s];
    seen[s] = 1;
    while (st.length) {
      const c = st.pop(),
        cx = c % gw,
        cy = (c / gw) | 0;
      x0 = Math.min(x0, cx);
      y0 = Math.min(y0, cy);
      x1 = Math.max(x1, cx);
      y1 = Math.max(y1, cy);
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx,
            ny = cy + dy,
            q = ny * gw + nx;
          if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && hit[q] && !seen[q]) {
            seen[q] = 1;
            st.push(q);
          }
        }
    }
    boxes.push({
      x0: (x0 * C) / scale,
      y0: (y0 * C) / scale,
      x1: Math.min(W, (x1 + 1) * C) / scale,
      y1: Math.min(H, (y1 + 1) * C) / scale,
    });
  }
  return boxes;
}
const boxesOf = (w) => [w, ...(w.more || [])];
const safeText = (font, s) => [...s].map((c) => (canEncode(font, c) ? c : "?")).join("");
function wrapText(s, font, size, width) {
  const out = [];
  let cur = "";
  for (let w of s.split(/\s+/).filter(Boolean)) {
    while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
      let n = w.length - 1;
      while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
      if (cur) {
        out.push(cur);
        cur = "";
      }
      out.push(w.slice(0, n));
      w = w.slice(n);
    }
    const t = cur ? cur + " " + w : w;
    if (cur && font.widthOfTextAtSize(t, size) > width) {
      out.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) out.push(cur);
  return out;
}
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
tool({
  id: "compare",
  name: "Compare PDFs",
  cat: "edit",
  icon: "cmp",
  keys: "diff difference changes versions",
  desc: "Find what changed between two versions of a PDF: text added or removed, and anything that looks different.",
  note: "Add the original first and the changed version second. Use the arrows to swap them. Headers and footers that repeat on most pages, such as page numbers, are left out of the text comparison. Scans hold no text, so only how their pages look is compared.",
  accept: ["pdf"],
  multi: true,
  min: 2,
  listTitle: "Original first, then the changed version",
  verb: "Compare files",
  options: [
    {
      id: "visual",
      label: "Also compare how pages look",
      type: "check",
      default: true,
      wide: true,
      hint: "Finds changed pictures, drawings and layout too. Slower on long files.",
    },
    {
      id: "pages",
      label: "Pages in the report",
      type: "select",
      default: "diff",
      choices: [
        ["diff", "Only pages with differences"],
        ["all", "Every page"],
      ],
    },
  ],
  async run({ files, opts: o, progress }) {
    if (files.length !== 2) throw new Error("Keep exactly two files: the original first and the changed version second.");
    const [FA, FB] = files,
      side = [],
      hunksOut = [];
    try {
      for (const [s, f] of [FA, FB].entries()) {
        const js = await openJs(f.bytes),
          pages = [];
        for (let n = 1; n <= js.numPages; n++) {
          progress(`Reading ${s ? "the changed file" : "the original"}: page ${n} of ${js.numPages}…`);
          pages.push(await pageWords(js, n));
        }
        side.push({ f, js, pages });
      }
      runningLines(side);
      for (const S of side) S.words = docWords(S.pages);
      const [SA, SB] = side;
      progress("Comparing the text…");
      await sleep0();
      const hunks = diffWords(SA.words, SB.words),
        pairs = pagePairs(SA.words, SB.words, SA.pages.length, SB.pages.length);
      const marks = side.map((S) => S.pages.map(() => ({ text: [], look: [] })));
      for (const hk of hunks) {
        for (const w of hk.del) marks[0][w.page].text.push(w);
        for (const w of hk.ins) marks[1][w.page].text.push(w);
      }
      const sized = [];
      if (o.visual)
        for (const [k, [a, b]] of pairs.entries()) {
          if (a == null || b == null) continue;
          const pa = SA.pages[a],
            pb = SB.pages[b];
          if (Math.abs(pa.w - pb.w) > 1 || Math.abs(pa.h - pb.h) > 1) {
            sized.push(k);
            continue;
          }
          progress(`Comparing how page ${a + 1} looks (${k + 1} of ${pairs.length})…`);
          const scale = Math.min(1.5, 1400 / Math.max(pa.w, pa.h)),
            ra = await renderPage(SA.js, a + 1, { scale }),
            rb = await renderPage(SB.js, b + 1, { scale });
          /* text is compared as text; only text that stayed in place is also compared by how it looks */
          /* a word stayed in place when its match is at the same spot, or, for a running line or half of a split word, when the other page has the same text there */
          const at = (P) => new Set(P.words.map((w) => `${w.t}@${Math.round(w.x0)},${Math.round(w.y0)}`));
          const atA = at(pa),
            atB = at(pb);
          const still = (w, other, there) =>
            w.same
              ? w.same.page === other && Math.abs(w.x0 - w.same.x0) <= 1 && Math.abs(w.y0 - w.same.y0) <= 1
              : there.has(`${w.t}@${Math.round(w.x0)},${Math.round(w.y0)}`);
          /* neighbouring words of one line are joined, since the edges between words inside a text run are only estimated */
          const runs = (P, other, there) => {
            const out = [];
            let last = null;
            for (const w of P.words) {
              if (still(w, other, there)) {
                last = null;
                continue;
              }
              if (last && last.ln === w.ln) {
                last.x0 = Math.min(last.x0, w.x0);
                last.x1 = Math.max(last.x1, w.x1);
                last.y0 = Math.min(last.y0, w.y0);
                last.y1 = Math.max(last.y1, w.y1);
              } else out.push((last = { ln: w.ln, x0: w.x0, x1: w.x1, y0: w.y0, y1: w.y1 }));
              for (const m of w.more || []) out.push({ ...m });
            }
            return out;
          };
          const skip = [...runs(pa, b, atB), ...runs(pb, a, atA)];
          /* a small leftover beside skipped text is the edge of its letters, not a change */
          const spill = (bx) =>
            skip.some((r) => {
              const e = (r.y1 - r.y0) * 0.6;
              return bx.x0 >= r.x0 - e && bx.x1 <= r.x1 + e && bx.y0 >= r.y0 - 3 && bx.y1 <= r.y1 + 3;
            });
          for (const bx of pixelBoxes(ra.cv, rb.cv, ra.scale, skip))
            if (!spill(bx)) {
              marks[0][a].look.push(bx);
              marks[1][b].look.push(bx);
            }
          ra.cv.width = ra.cv.height = rb.cv.width = rb.cv.height = 0;
        }
      const differs = ([a, b], k) =>
        a == null ||
        b == null ||
        sized.includes(k) ||
        [
          [0, a],
          [1, b],
        ].some(([s, p]) => marks[s][p].text.length || marks[s][p].look.length);
      const shown = pairs.map((p, k) => [p, k]).filter(([p, k]) => o.pages === "all" || differs(p, k)),
        lookPages = pairs.filter(([a, b]) => a != null && b != null && marks[0][a].look.length).length;
      const pg = (S, w) => (w ? `p${w.page + 1}` : ""),
        where = (hk) =>
          [pg(SA, hk.del[0]) && "original " + pg(SA, hk.del[0]), pg(SB, hk.ins[0]) && "changed " + pg(SB, hk.ins[0])]
            .filter(Boolean)
            .join(", ");
      for (const hk of hunks)
        hunksOut.push(
          `${where(hk)}:` +
            (hk.del.length ? `\n  Removed: ${clip(hk.del.map((w) => w.t).join(" "), 1000)}` : "") +
            (hk.ins.length ? `\n  Added: ${clip(hk.ins.map((w) => w.t).join(" "), 1000)}` : ""),
        );
      for (const [a, b] of pairs) {
        if (a == null) hunksOut.push(`changed p${b + 1}: page only in the changed file`);
        else if (b == null) hunksOut.push(`original p${a + 1}: page only in the original`);
      }
      for (const k of sized) hunksOut.push(`original p${pairs[k][0] + 1}, changed p${pairs[k][1] + 1}: the page size changed`);
      if (lookPages)
        hunksOut.push(
          `${lookPages} page${lookPages === 1 ? " looks" : "s look"} different in places the text does not explain. They are outlined in orange in the report.`,
        );

      progress("Writing the report…");
      await sleep0();
      const out = await PDFDocument.create(),
        font = await out.embedFont(StandardFonts.Helvetica),
        bold = await out.embedFont(StandardFonts.HelveticaBold);
      const RED = rgb(0.86, 0.15, 0.15),
        GREEN = rgb(0.1, 0.62, 0.3),
        ORANGE = rgb(0.95, 0.55, 0.05),
        INK = rgb(0.1, 0.1, 0.15),
        GREY = rgb(0.45, 0.45, 0.5);
      let p = out.addPage(PAPER.a4),
        y = 800;
      const line = (s, { f = font, size = 10, color = INK, indent = 0 } = {}) => {
        for (const part of wrapText(safeText(f, s), f, size, 595.28 - 96 - indent)) {
          if (y < 48) {
            p = out.addPage(PAPER.a4);
            y = 800;
          }
          p.drawText(part, { x: 48 + indent, y, size, font: f, color });
          y -= size * 1.35;
        }
      };
      line("Comparison report", { f: bold, size: 18 });
      y -= 6;
      line(`Original: ${FA.name} (${SA.pages.length} page${SA.pages.length === 1 ? "" : "s"})`);
      line(`Changed: ${FB.name} (${SB.pages.length} page${SB.pages.length === 1 ? "" : "s"})`);
      line("Made on this device by Screenside. Neither file was changed.", { color: GREY });
      y -= 8;
      line(
        `${hunks.length} text change${hunks.length === 1 ? "" : "s"}` +
          (o.visual ? `, ${lookPages} page${lookPages === 1 ? "" : "s"} with other visual differences` : ""),
        { f: bold, size: 12 },
      );
      line("Red: text removed from the original. Green: text added in the changed file. Orange outline: looks different.", { color: GREY });
      y -= 8;
      for (const s of hunksOut.slice(0, 400)) {
        for (const [i, part] of s.split("\n").entries())
          line(clip(part, 600), { indent: i ? 12 : 0, color: i ? (part.startsWith("  Removed") ? RED : GREEN) : INK, f: i ? font : bold });
        y -= 3;
      }
      if (hunksOut.length > 400) line(`and ${hunksOut.length - 400} more.`, { color: GREY });
      const [LW, LH] = [PAPER.a4[1], PAPER.a4[0]],
        M = 24,
        paneW = (LW - 3 * M) / 2,
        paneH = LH - 2 * M - 22;
      const place = async (pp, S, s, i, x0) => {
        const P = S.pages[i];
        let ep = null;
        try {
          ep = await embedPage(out, S.f.doc.getPage(i));
        } catch (e) {
          console.warn(e);
        }
        const k = Math.min(paneW / P.w, paneH / P.h),
          w = P.w * k,
          hh = P.h * k,
          px = x0 + (paneW - w) / 2,
          top = LH - M - 22,
          py = top - hh;
        if (ep) pp.drawPage(ep, { x: px, y: py, width: w, height: hh });
        else {
          const r = await renderPage(S.js, i + 1, { scale: 2 });
          pp.drawImage(await out.embedJpg(await canvasBytes(r.cv, "image/jpeg", 0.85)), { x: px, y: py, width: w, height: hh });
          r.cv.width = r.cv.height = 0;
        }
        pp.drawRectangle({ x: px, y: py, width: w, height: hh, borderColor: GREY, borderWidth: 0.5 });
        const box = (b, opt) =>
          pp.drawRectangle({
            x: px + b.x0 * k,
            y: top - b.y1 * k,
            width: Math.max(1, (b.x1 - b.x0) * k),
            height: Math.max(1, (b.y1 - b.y0) * k),
            ...opt,
          });
        for (const b of marks[s][i].text.flatMap(boxesOf)) box(b, { color: s ? GREEN : RED, opacity: 0.3 });
        for (const b of marks[s][i].look)
          box({ x0: b.x0 - 3, y0: b.y0 - 3, x1: b.x1 + 3, y1: b.y1 + 3 }, { borderColor: ORANGE, borderWidth: 1.2 });
      };
      for (const [[a, b], k] of shown) {
        progress(`Writing the report: page ${out.getPageCount()}…`);
        const pp = out.addPage([LW, LH]),
          head = (s, x) => pp.drawText(safeText(bold, s), { x, y: LH - M - 10, size: 10, font: bold, color: INK });
        head(a == null ? "Not in the original" : `Original, page ${a + 1}`, M);
        head(
          b == null ? "Not in the changed file" : `Changed, page ${b + 1}` + (sized.includes(k) ? " (page size changed)" : ""),
          2 * M + paneW,
        );
        if (a != null) await place(pp, SA, 0, a, M);
        if (b != null) await place(pp, SB, 1, b, 2 * M + paneW);
      }
      const none = !hunksOut.length;
      const name = `${baseName(FA.name)}-vs-${baseName(FB.name)}-comparison.pdf`;
      return {
        files: [{ name, data: await out.save() }],
        warn: false,
        text: none ? "No differences found." : hunksOut.join("\n"),
        note: none
          ? "No differences found"
          : `${hunks.length} text change${hunks.length === 1 ? "" : "s"}` +
            (o.visual ? ` and ${lookPages} page${lookPages === 1 ? "" : "s"} with other visual differences` : ""),
      };
    } finally {
      for (const S of side) S.js?.destroy?.();
    }
  },
});
