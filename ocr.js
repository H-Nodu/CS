/* 写真の文字を端末の中だけで読み取り、予定の候補にする部分。画像はどこにも送りません。
   文字の読み取りには Tesseract.js (Apache-2.0) を使い、部品だけを最初にダウンロードします。 */
window.KAZOKU_OCR = (() => {
  const LIB = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
  const WD = '日月火水木金土', HOLI = /^(元日|成人の日|建国記念の?日|天皇誕生日|春分の日|昭和の日|憲法記念日|みどりの日|こどもの日|海の日|山の日|敬老の日|秋分の日|スポーツの日|文化の日|勤労感謝の日|振替休日|国民の休日|祝日?)$/;
  const NAV = /^(ホーム|設定|メニュー|お知らせ|連絡|スケジュール|マイページ|戻る|閉じる|今日|予定|月|週|日|一覧|カレンダー)$/;
  const p2 = n => String(n).padStart(2, '0');

  /* ---- 画像を読みやすくする ---- */
  async function load(file) {
    const im = await createImageBitmap(file).catch(() => { throw { code: 'image_rejected' }; });
    const long = Math.max(im.width, im.height), short = Math.min(im.width, im.height);
    const k = Math.min(1500 / short, 3400 / long, 3), c = document.createElement('canvas');
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, c.width, c.height); return c;
  }
  /* まわりとの明るさの差だけを残す。影・暗い画面・色付きの帯の白文字も、白地に黒の文字になる。長い罫線は消す */
  function flatten(src, div = 45) {
    const w = src.width, h = src.height, x = src.getContext('2d', { willReadFrequently: true }), d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = .3 * d[i * 4] + .59 * d[i * 4 + 1] + .11 * d[i * 4 + 2];
    const S = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let r = 0; for (let i = 0; i < w; i++) { r += g[y * w + i]; S[(y + 1) * (w + 1) + i + 1] = S[y * (w + 1) + i + 1] + r; } }
    const R = Math.round(Math.min(w, h) / div), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
      const a = Math.max(0, i - R), b = Math.min(w, i + R + 1), t = Math.max(0, y - R), u = Math.min(h, y + R + 1);
      const m = (S[u * (w + 1) + b] - S[t * (w + 1) + b] - S[u * (w + 1) + a] + S[t * (w + 1) + a]) / ((b - a) * (u - t));
      out[y * w + i] = Math.min(255, Math.max(0, Math.abs(g[y * w + i] - m) * 3 - 40));
    }
    const L = Math.round(div < 45 ? w * .7 : Math.min(w, h) / 14), kill = (n, m, at) => { for (let a = 0; a < n; a++) { let s = -1; for (let b = 0; b <= m; b++) { const on = b < m && out[at(a, b)] > 50; if (on && s < 0) s = b; if (!on && s >= 0) { if (b - s > L) for (let q = s; q < b; q++) out[at(a, q)] = 0; s = -1; } } } };
    kill(h, w, (a, b) => a * w + b); kill(w, h, (a, b) => b * w + a);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const y = c.getContext('2d'), o = y.createImageData(w, h);
    for (let i = 0; i < out.length; i++) { o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = 255 - out[i]; o.data[i * 4 + 3] = 255; }
    y.putImageData(o, 0, 0); return c;
  }

  /* ---- 文字のかたまりにする ---- */
  const norm = s => s.normalize('NFKC').replace(/\s+/g, '').replace(/(\d)[;：](\d)/g, '$1:$2').replace(/[|｜\[\]「」『』_=~^*]+$/g, '');
  function segments(data) {
    const out = [], sl = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
      const bl = l.baseline; if (bl && bl.x1 - bl.x0 > 150) sl.push((bl.y1 - bl.y0) / (bl.x1 - bl.x0));
      let cur = null;
      for (const w of l.words) { const o = w.bbox, h = l.bbox.y1 - l.bbox.y0;
        if (cur && o.x0 - cur.x1 < h * 1.1) { cur.s += w.text; cur.x1 = Math.max(cur.x1, o.x1); cur.y0 = Math.min(cur.y0, o.y0); cur.y1 = Math.max(cur.y1, o.y1); cur.c.push(w.confidence); }
        else out.push(cur = { s: w.text, x0: o.x0, x1: o.x1, y0: o.y0, y1: o.y1, c: [w.confidence] }); }
    }
    sl.sort((a, b) => a - b); const k = sl.length > 2 ? sl[sl.length >> 1] : 0;
    return out.map(o => { const cx = (o.x0 + o.x1) / 2, dy = Math.abs(k) > .005 ? k * cx : 0; return { t: norm(o.s), x0: o.x0, x1: o.x1, cx, y0: o.y0 - dy, y1: o.y1 - dy, cy: (o.y0 + o.y1) / 2 - dy, h: o.y1 - o.y0, c: o.c.reduce((a, b) => a + b, 0) / o.c.length }; }).filter(o => o.t);
  }

  const TIME = /(午前|午後|AM|PM)?(\d{1,2})(?::(\d{2})|時(\d{2})分|時半|時)(?:[^\d]{0,5}?(午前|午後|AM|PM)?(\d{1,2})(?::(\d{2})|時(\d{2})分|時半|時))?/i;
  function time(t) {
    const m = t.match(TIME); if (!m) return null;
    const mk = (ap, h, a, b, half) => { h = +h; if (/午後|PM/i.test(ap || '') && h < 12) h += 12; const n = +(a || b || (half ? 30 : 0)); return h < 24 && n < 60 ? p2(h) + ':' + p2(n) : ''; };
    const halves = m[0].split(/時半/), start = mk(m[1], m[2], m[3], m[4], /^\D*\d{1,2}時半/.test(m[0])), end = m[6] ? mk(m[5] || m[1], m[6], m[7], m[8], halves.length > 1 && /時半$/.test(m[0])) : '';
    return start ? { start, end: end > start ? end : '', bad: !!m[6] && !(end > start), rest: t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length) } : null;
  }
  const trim = s => s.replace(/^[\s\-–—~〜・:、。.,()]+|[\s\-–—~〜・:、。.,(]+$/g, '').trim();
  const word = s => trim(s).length > 0 && /[\u3040-\u30ff\u4e00-\u9fffA-Za-z]/.test(s) && !NAV.test(trim(s)) && !HOLI.test(trim(s)) && !(trim(s).length === 1 && WD.includes(trim(s)));
  const OFF = /欠席|休講|休み|休校|キャンセル/;

  /* ---- 年月を決める ---- */
  function header(seg) {
    for (const s of seg) { const m = s.t.match(/(20\d\d)[年\/.\-](\d{1,2})(?:月|$)/); if (m && +m[2] >= 1 && +m[2] <= 12) return { y: +m[1], m: +m[2] }; }
    for (const s of seg) { const m = s.t.match(/^(\d{1,2})月(?!\d)/); if (m && +m[1] >= 1 && +m[1] <= 12) return { m: +m[1] }; }
    return {};
  }
  function date(y, m, d, wd, hd, now) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const near = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].sort((a, b) => Math.abs(new Date(a, m - 1, d) - now) - Math.abs(new Date(b, m - 1, d) - now));
    let l = y ? [y] : hd.y && hd.m ? [m - hd.m > 6 ? hd.y - 1 : hd.m - m > 6 ? hd.y + 1 : hd.y] : near;
    l = l.filter(v => new Date(v, m - 1, d).getDate() === d); if (!l.length) return null;
    const ok = wd ? l.find(v => WD[new Date(v, m - 1, d).getDay()] === wd) : l[0], v = ok || l[0];
    return { d: `${v}-${p2(m)}-${p2(d)}`, bad: !ok };
  }

  /* ---- マス目のカレンダー ---- */
  function grid(seg, hd, now, W) {
    const nums = seg.map(s => ({ s, n: /^\d{1,2}$/.test(s.t) ? +s.t : 0 })).filter(o => o.n >= 1 && o.n <= 31);
    if (nums.length < 7) return null;
    const cand = []; for (let k = -12; k <= 12; k++) { const a = new Date(now.getFullYear(), now.getMonth() + k, 1), y = a.getFullYear(), m = a.getMonth() + 1; if (hd.m ? hd.m === m && (!hd.y || hd.y === y) : k >= -1 && k <= 2) cand.push({ y, m, k: Math.abs(k) }); }
    if (hd.y && hd.m && !cand.length) cand.push({ y: hd.y, m: hd.m, k: 0 });
    let best = null;
    for (const q of cand) for (const ws of [0, 1]) {
      const f = (new Date(q.y, q.m - 1, 1).getDay() - ws + 7) % 7, last = new Date(q.y, q.m, 0).getDate();
      const P = nums.filter(o => o.n <= last).map(o => ({ x: o.s.cx, y: o.s.y0, c: (o.n - 1 + f) % 7, r: Math.floor((o.n - 1 + f) / 7) }));
      for (let i = 0; i < P.length; i++) for (let j = 0; j < i; j++) { const A = P[i], B = P[j]; if (A.c === B.c || A.r === B.r) continue;
        const b = (A.x - B.x) / (A.c - B.c), e = (A.y - B.y) / (A.r - B.r); if (b < W / 16 || e < W / 30) continue;
        const a = A.x - b * A.c, c = A.y - e * A.r; let n = 0; for (const p of P) if (Math.abs(p.x - a - b * p.c) < b * .22 && Math.abs(p.y - c - e * p.r) < e * .18) n++;
        const sc = n - q.k * .01 - ws * .005; if (!best || sc > best.sc) best = { sc, n, a, b, c, e, f, last, ...q }; }
    }
    if (!best || best.n < 7 || best.n < nums.length * .45) return null;
    const G = best, wk = seg.filter(s => s.t.length === 1 && WD.includes(s.t) && s.cy < G.c);
    const left = G.b * 7 > W * .82 ? (W - G.b * 7) / 2 : wk.length > 3 ? null : G.a - G.b / 2, ev = [], cells = {};
    const wkL = left === null ? wk.map(s => s.cx).sort((a, b) => a - b)[0] - G.b / 2 : left;
    for (const s of seg) { if (/^\d{1,2}$/.test(s.t)) continue; const r = Math.floor((s.cy - G.c + G.e * .06) / G.e), c = Math.floor((s.cx - wkL) / G.b), d = r * 7 + c - G.f + 1; if (r < 0 || c < 0 || c > 6 || d < 1 || d > G.last || s.x1 - s.x0 > G.b * 1.6) continue; (cells[d] ??= []).push(s); }
    for (const [d, l] of Object.entries(cells)) {
      const D = `${G.y}-${p2(G.m)}-${p2(d)}`; let o = null, pre = '';
      for (const s of l.sort((a, b) => a.cy - b.cy || a.x0 - b.x0)) { const t = time(s.t.replace(new RegExp('^' + d + '(?=\\D)'), ''));
        if (t) { o = { date: D, start: t.start, end: t.end, title: word(t.rest) ? trim(t.rest) : pre, c: s.c, unsure: true }; pre = ''; ev.push(o); }
        else if (s.c > 45 && word(s.t)) { if (o) o.title += s.t; else pre += s.t; } }
      if (pre && !o) ev.push({ date: D, start: '', end: '', title: pre, c: 40, unsure: true });
    }
    const out = ev.map(e => ({ ...e, title: trim(e.title), cancelled: OFF.test(e.title) }));
    const nh = nums.map(o => o.s.h).sort((a, b) => a - b)[nums.length >> 1];
    out.at_ = { y: G.y, m: G.m, last: G.last, n: G.n, box: d => { const i = d - 1 + G.f; return { x: wkL + (i % 7 + .02) * G.b, y: G.c + Math.floor(i / 7) * G.e + nh * 1.15, w: G.b * .96, h: G.e - nh * 1.5 }; } };
    return out;
  }
  /* マスを1日ずつ切り出して読み直す */
  async function cells(w, c, at) {
    const ev = [], x = c.getContext('2d', { willReadFrequently: true }); await w.setParameters({ tessedit_pageseg_mode: '6' });
    try { for (let d = 1; d <= at.last; d++) {
      const b = at.box(d), X = Math.max(0, Math.round(b.x)), Y = Math.round(b.y), W = Math.round(Math.min(b.w, c.width - X)), H = Math.round(Math.min(b.h, c.height - Y)); if (W < 20 || H < 14) continue;
      const p = x.getImageData(X + (W >> 4), Y, W - (W >> 3), H).data; let lo = 255, hi = 0; for (let i = 0; i < p.length; i += 16) { const v = (p[i] + p[i + 1] * 2 + p[i + 2]) / 4; if (v < lo) lo = v; if (v > hi) hi = v; } if (hi - lo < 45) continue;
      const k = 2, cc = document.createElement('canvas'); cc.width = W * k; cc.height = H * k; const q = cc.getContext('2d', { willReadFrequently: true }); q.imageSmoothingQuality = 'high'; q.drawImage(c, X, Y, W, H, 0, 0, W * k, H * k);
      let got = null; for (const im of [cc, flatten(cc, 16)]) { const { data } = await w.recognize(im, {}, { text: false, blocks: true }), L = [];
        for (const s of segments(data).sort((a, b) => a.cy - b.cy)) { const l = L.at(-1); if (l && Math.abs(l.cy - s.cy) < s.h * .5) l.t += ' ' + s.t; else L.push({ ...s }); }
        let o = null, pre = ''; const es = [];
        for (const s of L) { if (s.c < 35) continue; const t = time(s.t); if (t) { es.push(o = { date: `${at.y}-${p2(at.m)}-${p2(d)}`, start: t.start, end: t.end, title: word(t.rest) ? trim(t.rest) : pre, c: s.c, unsure: true }); pre = ''; } else if (word(s.t) && s.c > 50) { if (o) o.title += trim(s.t); else pre += trim(s.t); } }
        if (pre && !es.length && pre.length > 1) es.push({ date: `${at.y}-${p2(at.m)}-${p2(d)}`, start: '', end: '', title: pre, c: 40, unsure: true });
        const v = es.reduce((n, e) => n + (e.start ? 2 : 0) + (e.title ? 1 : 0) + e.c / 200, 0); if (es.length && (!got || v > got.v)) got = { v, es }; }
      if (got) ev.push(...got.es.map(e => ({ ...e, title: trim(e.title), cancelled: OFF.test(e.title) })));
    } } finally { await w.setParameters({ tessedit_pageseg_mode: '11' }); }
    return ev;
  }

  /* ---- 一覧・表 ---- */
  function list(seg, hd, now) {
    const rows = [];
    for (const s of [...seg].sort((a, b) => a.cy - b.cy)) { const r = rows.find(r => Math.abs(r.cy - s.cy) < Math.min(r.h, s.h) * .55); if (r) r.l.push(s); else rows.push({ cy: s.cy, h: s.h, l: [s] }); }
    const ev = []; let cur = null, open = null, pre = '';
    const flush = () => { if (cur && pre && !cur.used) ev.push({ date: cur.d, start: '', end: '', title: pre, place: '', c: 40, unsure: true }); pre = ''; };
    for (const r of rows.sort((a, b) => a.cy - b.cy)) {
      let t = r.l.sort((a, b) => a.x0 - b.x0).map(s => s.t).join(' '); const c = Math.min(...r.l.map(s => s.c));
      if (/^\s*(20\d\d年)?\d{1,2}月(の予定|のスケジュール|分)?\s*$/.test(t)) continue;
      let m, D = null; const W = '\\s*\\(?\\s*([日月火水木金土])(?:曜日?)?\\s*\\)?';
      if ((m = t.match(new RegExp('(?:(20\\d\\d)\\s*[年/.\\-]\\s*)?(\\d{1,2})\\s*[月/]\\s*(\\d{1,2})(?:日)?(?!\\d|:)(?:' + W + '(?![\\u4e00-\\u9fff]))?')))) D = date(+m[1] || 0, +m[2], +m[3], m[4], hd, now);
      if (!D && (m = t.match(new RegExp('(?:^|\\s)(1[0-2]|[1-9])\\/?[71](\\d{1,2})\\s*\\(\\s*([日月火水木金土])\\s*\\)')))) { D = date(0, +m[1], +m[2], m[3], hd, now); if (D?.bad) D = null; }
      if (!D && hd.m && (m = t.match(new RegExp('^\\s*(\\d{1,2})(?:日)?' + W + '(?![\\u4e00-\\u9fff\\u3040-\\u30ff])')))) D = date(hd.y || 0, hd.m, +m[1], m[2], hd, now);
      if (!D && hd.m && (m = t.match(/^\s*(\d{1,2})日(?=\s|$)/))) D = date(hd.y || 0, hd.m, +m[1], '', hd, now);
      if (D) { flush(); cur = { ...D, used: false }; open = null; t = t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length); }
      const T = time(t);
      if (T) { if (!cur) { if (!T.end) continue; } const rest = word(T.rest) ? trim(T.rest).split(/\s+/) : [];
        open = { date: cur?.d || '', start: T.start, end: T.end, title: rest.length ? rest[0] : pre, place: rest.slice(1).join(' '), c, unsure: !cur || cur.bad || T.bad || c < 70 }; pre = ''; if (cur) cur.used = true; ev.push(open); }
      else if (word(t) && c > 35 && (cur || open)) { const x = trim(t); if (OFF.test(x) && open) open.off = true; if (open && !open.title) { open.title = x; if (c < 70) open.unsure = true; } else if (open && !open.place && /教室|校|駅|ホール|センター|室|場/.test(x)) open.place = x; else if (!open) pre = pre ? pre + ' ' + x : x; }
    }
    flush();
    return ev.map(e => ({ ...e, title: trim(e.title), cancelled: !!e.off || OFF.test(e.title) }));
  }

  function parse(seg, W, now = new Date()) { seg = [...seg].sort((a, b) => a.cy - b.cy); const hd = header(seg), l = list(seg, hd, now), g = grid(seg, hd, now, W); const G = g && (g.at_.n >= 14 || g.length >= l.filter(e => e.date).length); return { kind: G ? 'grid' : 'list', at: G ? g.at_ : null, ev: G ? g : l }; }
  const score = r => (r.at ? r.at.n / 3 : 0) + r.ev.reduce((n, e) => n + (e.date ? 2 : 0) + (e.start ? 1 : 0) + (e.end ? .5 : 0) + (word(e.title) ? 1.5 : 0) - (e.unsure ? .3 : 0) + e.c / 300, 0);

  /* 2回の読み取りを合わせる。重なった所は、確からしいほうを残す */
  const union = (a, b) => { const hit = (p, q) => { const w = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0), h = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0); return w > 0 && h > 0 && w * h > .4 * Math.min((p.x1 - p.x0) * p.h, (q.x1 - q.x0) * q.h); }, out = []; for (const s of [...a, ...b].sort((p, q) => q.c - p.c)) if (!out.some(o => hit(o, s))) out.push(s); return out; };
  let wk = null;
  async function worker() {
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = LIB; s.onload = ok; s.onerror = () => { s.remove(); no({ code: 'ocr_load' }); }; document.head.append(s); });
    wk ??= Tesseract.createWorker('jpn', 1, { errorHandler: () => {} }).then(async w => { await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' }); return w; });
    try { return await wk; } catch { wk = null; throw { code: 'ocr_load' }; }
  }
  /* 元の画像と前処理した画像の両方を読み、予定がよりはっきり取れたほうを使う */
  async function read(files, now) {
    const w = await worker(), all = [];
    for (const f of files) {
      const c = await load(f); let best = null;
      const S = [], tryIt = seg => { const r = parse(seg, c.width, now); r.s = score(r); if (!best || r.s > best.s + .01) best = r; };
      for (const im of [c, flatten(c)]) { const { data } = await w.recognize(im, {}, { text: false, blocks: true }); S.push(segments(data)); tryIt(S.at(-1)); }
      tryIt(union(S[0], S[1])); read.seg = S;
      if (best.at) { const by = {}; for (const e of best.ev) (by[e.date] ??= []).push(e); const v = l => l.reduce((n, e) => n + (e.start ? 2 : 0) + (e.title ? 1 : 0) + (e.end ? .5 : 0), 0), nw = {}; for (const e of await cells(w, c, best.at)) (nw[e.date] ??= []).push(e); for (const d in nw) if (!by[d] || v(nw[d]) >= v(by[d])) by[d] = nw[d]; best.ev = Object.values(by).flat().filter(e => e.start || e.title); }
      all.push(...best.ev); read.kind = best.kind;
    }
    return { events: all.map(({ date, start, end, title, place, unsure, cancelled }) => ({ date, start, end, title: title.replace(/^数[字池宇掌]/, '数学').replace(/^[央莫]語/, '英語'), place: place || '', memo: '', unsure, cancelled })) };
  }
  return { read, parse, flatten, load };
})();
