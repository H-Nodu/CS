/* 写真の文字を端末の中だけで読み取り、予定の候補にする部分。画像はどこにも送りません。
   文字の読み取りには Tesseract.js (Apache-2.0) を使い、部品だけを最初にダウンロードします。 */
window.KAZOKU_OCR = (() => {
  const LIB = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
  const WD = '日月火水木金土', HOLI = /^(元日|成人の日|建国記念の?日|天皇誕生日|春分の日|昭和の日|憲法記念日|みどりの日|こどもの日|海の日|山の日|敬老の日|秋分の日|スポーツの日|文化の日|勤労感謝の日|振替休日|国民の休日|祝日?)$/;
  const NAV = /^(ホーム|設定|メニュー|お知らせ|連絡|スケジュール|マイページ|戻る|閉じる|今日|予定|月|週|日|一覧|カレンダー)$/;
  const p2 = n => String(n).padStart(2, '0');

  /* ---- 画像を読みやすくする ---- */
  /* 画像を開く。createImageBitmap が苦手な形式（iPhoneのHEICなど）は、ブラウザの画像表示で開いてみる */
  const decode = file => createImageBitmap(file).catch(() => new Promise((ok, no) => { const i = new Image(), u = URL.createObjectURL(file), end = () => URL.revokeObjectURL(u); i.onload = () => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); end(); ok(c); }; i.onerror = () => { end(); no({ code: 'image_rejected' }); }; i.src = u; }));
  const png = (c, name) => new Promise((ok, no) => c.toBlob(b => b ? ok(new File([b], name, { type: 'image/png' })) : no({ code: 'image_rejected' }), 'image/png'));
  async function picture(file) {
    const im = await decode(file); if (!im.width || !im.height) throw { code: 'image_rejected' };
    if (/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
    const k = Math.min(1, 3400 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return png(c, (file.name || '画像') + '.png');
  }
  /* PDFも端末の中で開く。pdf.js (Apache-2.0) を使い、ページを画像にする */
  const PDF = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/'; let pdfLib = null;
  async function pdf(file, max) {
    /* 部品を同じ画面の中で動かす（別スレッドが許されないページでも開けるように） */
    const L = await (pdfLib ??= Promise.all([import(PDF + 'legacy/build/pdf.min.mjs'), import(PDF + 'legacy/build/pdf.worker.min.mjs')]).then(([m, w]) => { globalThis.pdfjsWorker ??= w; return m; }).catch(() => { pdfLib = null; throw { code: 'ocr_load' }; }));
    const task = L.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, cMapUrl: PDF + 'cmaps/', cMapPacked: true, standardFontDataUrl: PDF + 'standard_fonts/' });
    try {
      const d = await Promise.race([task.promise, new Promise((_, no) => setTimeout(() => no({}), 45000))]), out = [];
      for (let n = 1; n <= Math.min(d.numPages, max); n++) { const p = await d.getPage(n), a = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: Math.min(2000 / Math.min(a.width, a.height), 3400 / Math.max(a.width, a.height)) }), c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height); await p.render({ canvasContext: c.getContext('2d'), viewport: v, background: '#fff' }).promise; out.push(await png(c, `${file.name}-${n}.png`)); p.cleanup(); }
      return { files: out, pages: d.numPages };
    } catch (e) { throw { code: e?.name === 'PasswordException' ? 'pdf_pass' : 'image_rejected' }; } finally { task.destroy().catch(() => {}); }
  }
  async function load(file, size = 1500) {
    const im = await decode(file);
    const long = Math.max(im.width, im.height), short = Math.min(im.width, im.height);
    const k = Math.min(size / short, 3400 / long, 3), c = document.createElement('canvas');
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, c.width, c.height); return c;
  }
  /* まわりとの明るさの差だけを残す。影・暗い画面・色付きの帯の白文字も、白地に黒の文字になる。長い罫線は消す */
  function flatten(src, div = 45) {
    if (div === 'clean') return clean(src);
    const w = src.width, h = src.height, x = src.getContext('2d', { willReadFrequently: true }), d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = .3 * d[i * 4] + .59 * d[i * 4 + 1] + .11 * d[i * 4 + 2];
    const S = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let r = 0; for (let i = 0; i < w; i++) { r += g[y * w + i]; S[(y + 1) * (w + 1) + i + 1] = S[y * (w + 1) + i + 1] + r; } }
    const R = Math.round(Math.min(w, h) / (+div || 45)), out = new Uint8Array(w * h), ink = new Uint8Array(w * h), sign = S[S.length - 1] / (w * h) < 110 ? -1 : 1;
    for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
      const a = Math.max(0, i - R), b = Math.min(w, i + R + 1), t = Math.max(0, y - R), u = Math.min(h, y + R + 1);
      const m = (S[u * (w + 1) + b] - S[t * (w + 1) + b] - S[u * (w + 1) + a] + S[t * (w + 1) + a]) / ((b - a) * (u - t));
      ink[y * w + i] = (m - g[y * w + i]) * sign > 24 ? 1 : 0;
      out[y * w + i] = Math.min(255, Math.max(0, Math.abs(g[y * w + i] - m) * 3 - 40));
    }
    /* 縦と横の長い線を両方見つけてから、まとめて消す（斜めの線も切れ目を2画素まで許す） */
    const L = Math.round(+div < 45 ? w * .7 : Math.min(w, h) / 14), rm = new Uint8Array(w * h);
    /* 長さに対して切れ目がほとんどないものだけを線とみなす（文字の並びは切れ目が多い） */
    const dk = i => ink[i], find = (n, m, at) => { for (let a = 1; a < n - 1; a++) { let s = -1, e = -1, k = 0; for (let b = 0; b <= m; b++) { const on = b < m && (dk(at(a, b)) || dk(at(a - 1, b)) && dk(at(a + 1, b))); if (on) { if (s < 0) { s = b; k = 0; } e = b; k++; } else if (s >= 0 && (b - e > 9 || b === m)) { if (e - s > L && k > (e - s) * .9) for (let q = s; q <= e; q++) for (let t = -1; t < 2; t++) rm[at(a + t, q)] = 1; s = -1; } } } };
    find(h, w, (a, b) => a * w + b); find(w, h, (a, b) => b * w + a);
    for (let i = 0; i < out.length; i++) if (rm[i]) out[i] = 0;
    if (div === 'x') return { g, rm, S, w, h };
    const c = document.createElement('canvas'); c.width = w; c.height = h; const y = c.getContext('2d'), o = y.createImageData(w, h);
    for (let i = 0; i < out.length; i++) { o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = 255 - out[i]; o.data[i * 4 + 3] = 255; }
    y.putImageData(o, 0, 0); return c;
  }

  /* 紙の影をならし、表の線だけを紙の色で塗りつぶす。文字の濃さはそのまま残す */
  function clean(src) {
    const { g, rm, S, w, h } = flatten(src, 'x'), R = Math.round(Math.min(w, h) / 30), T = new Float64Array((w + 1) * (h + 1)), N = new Float64Array((w + 1) * (h + 1));
    const box = (A, x, y) => { const a = Math.max(0, x - R), b = Math.min(w, x + R + 1), t = Math.max(0, y - R), u = Math.min(h, y + R + 1); return [A[u * (w + 1) + b] - A[t * (w + 1) + b] - A[u * (w + 1) + a] + A[t * (w + 1) + a], (b - a) * (u - t)]; };
    for (let y = 0; y < h; y++) { let p = 0, q = 0; for (let x = 0; x < w; x++) { const [m, k] = box(S, x, y), v = g[y * w + x]; if (v >= m / k) { p += v; q++; } T[(y + 1) * (w + 1) + x + 1] = T[y * (w + 1) + x + 1] + p; N[(y + 1) * (w + 1) + x + 1] = N[y * (w + 1) + x + 1] + q; } }
    const c = document.createElement('canvas'); c.width = w; c.height = h; const X = c.getContext('2d', { willReadFrequently: true }), o = X.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, v = rm[i] ? 255 : Math.min(255, Math.max(0, (g[i] / (box(T, x, y)[0] / Math.max(1, box(N, x, y)[0])) * 1.25 - .25) * 262)); o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = v; o.data[i * 4 + 3] = 255; }
    X.putImageData(o, 0, 0); return c;
  }

  /* ---- 文字のかたまりにする ---- */
  const norm = s => s.normalize('NFKC').replace(/\s+/g, '').replace(/(\d)[;：](\d)/g, '$1:$2').replace(/[|｜\[\]「」『』_=~^*]+$/g, '');
  function segments(data, flat) {
    const out = [], sl = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
      const bl = l.baseline; if (bl && bl.x1 - bl.x0 > 150) sl.push((bl.y1 - bl.y0) / (bl.x1 - bl.x0));
      let cur = null;
      for (const w of l.words) { const o = w.bbox, h = l.bbox.y1 - l.bbox.y0;
        if (cur && o.x0 - cur.x1 < h * 1.1) { cur.s += w.text; cur.x1 = Math.max(cur.x1, o.x1); cur.y0 = Math.min(cur.y0, o.y0); cur.y1 = Math.max(cur.y1, o.y1); cur.c.push(w.confidence); }
        else out.push(cur = { s: w.text, x0: o.x0, x1: o.x1, y0: o.y0, y1: o.y1, c: [w.confidence] }); }
    }
    sl.sort((a, b) => a - b); const k = !flat && sl.length > 2 ? sl[sl.length >> 1] : 0;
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
    for (const s of seg) { const m = s.t.match(/令和(\d{1,2}|元)年(度?)(?:.*?)(\d{1,2})月/); if (m && +m[3] >= 1 && +m[3] <= 12) { const y = 2018 + (m[1] === '元' ? 1 : +m[1]); return { y: m[2] && +m[3] < 4 ? y + 1 : y, m: +m[3] }; } }
    for (const s of seg) { const m = s.t.match(/(20\d\d)[年\/.\-](\d{1,2})(?:月|$)/); if (m && +m[2] >= 1 && +m[2] <= 12) return { y: +m[1], m: +m[2] }; }
    for (const s of seg) { const m = s.t.match(/(?:^|\D)(\d{1,2})月(?!\d)/); if (m && +m[1] >= 1 && +m[1] <= 12) return { m: +m[1] }; }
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

  /* ---- 学校の予定表（日にち・曜日・行事が縦に並ぶ表） ---- */
  const DAY = new RegExp('^(\\d{1,2})日?(?:\\(?([' + WD + '])(?:曜日?)?\\)?)?(?!\\d|[:月/.年時])');
  /* 1,2,3…と下へ増えていく数字の列を見つける。左右2段の表なら2つ見つかる */
  function columns(seg, min = 6) {
    let pool = seg.map(s => { const m = s.t.match(DAY); return m && +m[1] >= 1 && +m[1] <= 31 ? { n: +m[1], w: m[2] || '', s } : null; }).filter(Boolean); const out = [];
    for (let guard = 0; guard < 3 && pool.length >= min; guard++) {
      let best = [];
      for (const a of pool) {
        const P = pool.filter(p => Math.abs(p.s.x0 - a.s.x0) < a.s.h * 1.6).sort((x, y) => x.s.cy - y.s.cy), L = P.map(() => 1), B = P.map(() => -1);
        for (let i = 0; i < P.length; i++) for (let j = 0; j < i; j++) if (P[j].n < P[i].n && P[i].s.cy - P[j].s.cy > (P[i].n - P[j].n) * a.s.h * .7 && L[j] + 1 > L[i]) { L[i] = L[j] + 1; B[i] = j; }
        let i = L.indexOf(Math.max(...L)); const ch = []; while (i >= 0) { ch.unshift(P[i]); i = B[i]; }
        if (ch.length > best.length) best = ch;
      }
      if (best.length < min || min > 5 && best.at(-1).n - best[0].n + 1 > best.length * 1.9) break;
      out.push(best); const x = best.map(p => p.s.x0).sort((a, b) => a - b)[best.length >> 1]; pool = pool.filter(p => Math.abs(p.s.x0 - x) > p.s.h * 2.5);
    }
    return out.sort((a, b) => a[0].s.x0 - b[0].s.x0);
  }
  const turn = (c, k) => { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; const x = o.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, o.width, o.height); x.translate(c.width / 2, c.height / 2); x.rotate(-Math.atan(k)); x.drawImage(c, -c.width / 2, -c.height / 2); return o; };
  const slope = data => { const l = []; for (const b of data.blocks || []) for (const p of b.paragraphs) for (const q of p.lines) if (q.baseline && q.baseline.x1 - q.baseline.x0 > 90 && q.confidence > 50) l.push((q.baseline.y1 - q.baseline.y0) / (q.baseline.x1 - q.baseline.x0)); l.sort((a, b) => a - b); return l.length > 4 ? l[l.length >> 1] : 0; };
  async function school(w, src, now, month, force) {
    const rec = async (im, psm = '11', only = '') => { await w.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: only }); return (await w.recognize(im, {}, { text: false, blocks: true })).data; };
    const cut = (im, x, y, W, H, z) => { const o = document.createElement('canvas'), pad = 16; o.width = W * z + pad * 2; o.height = H * z + pad * 2; const q = o.getContext('2d', { willReadFrequently: true }); q.fillStyle = '#fff'; q.fillRect(0, 0, o.width, o.height); q.imageSmoothingQuality = 'high'; q.drawImage(im, x, y, W, H, pad, pad, W * z, H * z); return o; };
    const back = (l, x, y, z) => l.map(s => ({ ...s, x0: (s.x0 - 16) / z + x, x1: (s.x1 - 16) / z + x, cx: (s.cx - 16) / z + x, y0: (s.y0 - 16) / z + y, y1: (s.y1 - 16) / z + y, cy: (s.cy - 16) / z + y, h: s.h / z }));
    let raw = src, d = await rec(raw); const k = slope(d);
    if (Math.abs(k) > .004 && Math.abs(k) < .25) { raw = turn(src, k); d = await rec(raw); }
    const c = clean(raw); let seg = union(segments(d, true), segments(await rec(c), true));
    /* 日にちの列を拡大し、数字だけとして読み直す */
    const tmp = columns(seg, 3).filter(ch => ch.length > 2); if (!tmp.length) return null;
    const md_ = l => [...l].sort((a, b) => a - b)[l.length >> 1], extra = [];
    for (const ch of tmp) { const hh = md_(ch.map(p => p.s.h)), a = Math.max(0, Math.round(Math.min(...ch.map(p => p.s.x0)) - hh * .9)), W = Math.round(Math.max(...ch.map(p => p.w ? p.s.x0 + hh * 1.3 : Math.min(p.s.x1, p.s.x0 + hh * 1.6))) + hh * .5 - a), y = Math.max(0, Math.round(ch[0].s.cy - hh * 3 * ch[0].n)), H = c.height - y;
      for (const z of [1, 1.4]) extra.push(...back(segments(await rec(cut(c, a, y, W, H, z), '6', '0123456789'), true), a, y, z).filter(s => /^\d{1,2}$/.test(s.t) && s.c > 30)); }
    seg = union(seg.filter(s => !extra.some(e => /^[^\d]?.$/.test(s.t) && Math.abs(e.cx - s.cx) < s.h && Math.abs(e.cy - s.cy) < s.h)), extra);
    const cols = columns(seg).filter(ch => ch.length > 5);
    if (!cols.length || cols.flat().length < (force ? 6 : 10)) { await rec(cut(c, 0, 0, 20, 20, 1)); return null; }
    /* 曜日の列：数字の右で、ほとんどの行に1文字ずつ並んでいる所 */
    const pix = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, dark = (x, y) => pix[(y * c.width + x) * 4] < 130;
    for (const ch of cols) { const hh = md_(ch.map(p => p.s.h)), a = Math.round(Math.max(...ch.map(p => p.w ? p.s.x0 + hh * 1.3 : Math.min(p.s.x1, p.s.x0 + hh * 1.8))) + hh * .15), N = []; 
      for (let x = a; x < Math.min(c.width, a + hh * 7); x++) { let n = 0; for (const p of ch) { let v = 0; for (let y = Math.round(p.s.cy - hh * .5); y < p.s.cy + hh * .5; y++) if (y >= 0 && y < c.height && dark(x, y)) { v = 1; break; } n += v; } N.push(n / ch.length); }
      let l = N.findIndex(v => v > .45); if (l < 0) continue; while (l > 0 && N[l - 1] > .08) l--; let e = l, gap = 0; for (let q = l; q < N.length && gap < hh * .2; q++) if (N[q] > .12) { e = q; gap = 0; } else gap++;
      if (e - l > hh * .4 && e - l < hh * 2.2) ch.wd = { l: a + l, r: a + e }; }
    for (const ch of cols) { const hh = md_(ch.map(p => p.s.h)), a = Math.round(ch.wd ? ch.wd.l - hh * .3 : md_(ch.map(p => p.s.x1)) + hh * .25), y = Math.max(0, Math.round(ch[0].s.cy - hh)), H = Math.min(c.height - y, Math.round(ch.at(-1).s.cy + hh - y));
      const got = back(segments(await rec(cut(c, a, y, Math.round(ch.wd ? ch.wd.r - ch.wd.l + hh * .6 : hh * 3.2), H, 1.4), '6', WD + '()'), true), a, y, 1.4).filter(s => s.c > 35).map(s => ({ ...s, t: s.t.replace(/[()]/g, '') })).filter(s => s.t.length === 1 && WD.includes(s.t));
      if (got.length > ch.length * .5) seg = [...seg.filter(s => !(s.t.length < 4 && got.some(e => Math.abs(e.cx - s.cx) < hh && Math.abs(e.cy - s.cy) < hh * .7))), ...got]; }
    const med = l => [...l].sort((a, b) => a - b)[l.length >> 1], h = med(cols.flat().map(p => p.s.h)), top = Math.min(...cols.flat().map(p => p.s.cy));
    /* 曜日の並びから、何月の表かを確かめる */
    const wds = cols.flatMap(ch => ch.map(p => { const q = p.w ? null : seg.find(s => s.t.length <= 3 && WD.includes(s.t.replace(/[()]/g, '')[0]) && s.x0 > p.s.cx && s.x0 - p.s.x1 < h * 5 && Math.abs(s.cy - p.s.cy) < h * .8); return { n: p.n, w: p.w || (q ? q.t.replace(/[()]/g, '')[0] : ''), q }; })).filter(o => o.w);
    const fit = (y, m) => wds.filter(o => WD[new Date(y, m - 1, o.n).getDay()] === o.w).length, hd = header(seg.filter(s => s.cy < top + h)), cand = [];
    for (let i = -11; i <= 12; i++) { const a = new Date(now.getFullYear(), now.getMonth() + i, 1), y = a.getFullYear(), m = a.getMonth() + 1; if (hd.m ? hd.m === m && (!hd.y || hd.y === y) : i >= -1 && i <= 3) cand.push({ y, m, v: fit(y, m) - Math.abs(i) * .1 }); }
    let at = month ? { y: +month.slice(0, 4), m: +month.slice(5, 7) } : cand.sort((a, b) => b.v - a.v)[0] || (hd.y ? hd : { y: now.getFullYear(), m: now.getMonth() + 1 });
    const sure = !!(month || hd.m) && (!wds.length || fit(at.y, at.m) >= wds.length * .6), last = new Date(at.y, at.m, 0).getDate(), ev = [];
    const lone = seg.filter(s => s.cy > top - h && /^\d{1,2}[:.]?\d\d$/.test(s.t) && s.t.length > 3).map(s => s.cx), tcol = lone.find(x => lone.filter(v => Math.abs(v - x) < h * 1.2).length >= 6);
    const heads = seg.filter(s => s.cy < top && s.cy > top - h * 6).map(s => ({ ...s, m: s.t.match(/下校|登校|給食|備考|時程|弁当/) })).filter(s => s.m);
    if (tcol && !heads.some(v => Math.abs(v.cx - tcol) < h * 2)) heads.push({ cx: tcol, x0: tcol - h, x1: tcol + h, m: ['下校'] });
    try { for (const [ci, ch] of cols.entries()) {
      /* 読めなかった日にちは、前後の行から位置を補う */
      const Y = {}; for (const p of ch) Y[p.n] = p.s.cy; const step = med(ch.slice(1).map((p, i) => (p.s.cy - ch[i].s.cy) / (p.n - ch[i].n)));
      for (let i = 1; i < ch.length; i++) for (let n = ch[i - 1].n + 1; n < ch[i].n; n++) Y[n] = ch[i - 1].s.cy + (ch[i].s.cy - ch[i - 1].s.cy) * (n - ch[i - 1].n) / (ch[i].n - ch[i - 1].n);
      const nx = cols[ci + 1], pv = cols[ci - 1], from = pv ? pv.at(-1).n + 1 : 1, to = nx ? nx[0].n - 1 : last;
      for (let n = ch[0].n - 1; n >= from && Y[n + 1] - step > h; n--) Y[n] = Y[n + 1] - step;
      for (let n = ch.at(-1).n + 1; n <= to && Y[n - 1] + step < c.height - h * .5; n++) Y[n] = Y[n - 1] + step;
      const my = wds.filter(o => o.q && ch.some(p => p.n === o.n && o.q.x0 > p.s.x0 && o.q.x0 - p.s.x0 < h * 8)), sep = !!ch.wd || my.length > ch.length * .3;
      const x0 = Math.round(ch.wd ? ch.wd.r + h * .15 : sep ? med(my.map(o => o.q.cx)) + h * .75 : Math.min(...ch.map(p => p.s.x0)) - h * .3), x1 = Math.round(nx ? Math.min(...nx.map(p => p.s.x0)) - h * .6 : c.width), inH = heads.filter(v => v.x0 > x0 && v.x0 < x1), tk = seg.filter(s => s.c > 80 && s.cx > x0 && s.cx < x1 && s.cy > top - h && word(s.t)), xr = Math.round(Math.min(x1, ...inH.map(v => v.x0 - h * .3), tk.length ? Math.max(...tk.map(s => s.x1)) + h * 2 : x1)), days = Object.keys(Y).map(Number).sort((a, b) => a - b);
      for (const n of days) { if (n > last) continue;
        const up = Y[n - 1] ?? Y[n] - step, dn = Y[n + 1] ?? Y[n] + step, a = Math.max(0, Math.round((up + Y[n]) / 2 + 2)), b = Math.min(c.height, Math.round((Y[n] + dn) / 2 - 2)), W = x1 - x0, H = b - a; if (H < h * .8 || W < h * 2) continue;
        let ink = 0; for (let y = a; y < b; y++) for (let x = x0 + (y & 1); x < xr; x += 2) if (dark(x, y)) ink++; if (ink < h * h * .05) continue;
        let line = seg.filter(s => s.cy > a && s.cy < b && s.cx > x0 && s.cx < x1 && s.c > 45).map(s => ({ ...s }));
        const chars = line.reduce((n, s) => n + s.t.length, 0);
        if (!line.some(s => word(s.t)) || ink > chars * h * h * .3 || line.some(s => word(s.t) && s.c < 75)) { const z = 1.4, m = back(segments(await rec(cut(c, x0, a, W, H, z), '6'), true), x0, a, z).filter(s => s.c > 45); line = line.length ? union(line, m) : m; }
        line.sort((p, q) => Math.abs(p.cy - q.cy) > h * .8 ? p.cy - q.cy : p.x0 - q.x0);
        for (const t of line) t.t = t.t.replace(/[|｜¦]/g, ''); line = line.filter(t => t.t);
        if (line[0]) line[0].t = sep ? line[0].t : line[0].t.replace(DAY, '');
        if (line[0] && /^\(?[日月火水木金土]\)?$/.test(line[0].t)) line.shift();
        const memo = [], body = [];
        for (const t of line) { const T = trim(t.t.replace(/^(\d{1,2})[.]?(\d\d)$/, '$1:$2')); if (!T || t.c < 30) continue; const hh = heads.find(v => v.x0 > x0 - h && v.x0 < x1 && Math.abs(v.cx - t.cx) < Math.max(h * 1.8, (v.x1 - v.x0) * .8)); if (hh) { if (/\d:\d\d|なし|有|無|弁当|[\u4e00-\u9fff]{2}/.test(T)) memo.push(hh.m[0] + ' ' + T); } else body.push({ ...t, t: T }); }
        let text = body.map(t => t.t).join(' '), start = '', end = ''; const v = text.match(TIME);
        if (v && !/^\s*(下校|登校)/.test(text.slice(v.index + v[0].length)) && !/(下校|登校)\s*$/.test(text.slice(0, v.index))) { const t = time(text); if (t && word(t.rest)) { start = t.start; end = t.end; text = t.rest; } }
        let words = text.split(/\s+/).map(trim).filter(t => word(t) && !/^[ー一ニロへハいりト二三エコノ]+$/.test(t)); const big = sep && ink > h * h * .45 && !line.some(t => HOLI.test(trim(t.t)));
        if (words.join('').length < 2) { if (!big) continue; words = ['（読み取れませんでした）']; }
        const cf = Math.min(...body.map(t => t.c)), rw = wds.find(o => o.n === n);
        ev.push({ date: `${at.y}-${p2(at.m)}-${p2(n)}`, start, end, title: words.join(' ').slice(0, 80), place: '', memo: memo.join('、'), c: cf, unsure: !sure || words[0][0] === '（' || cf < 72 || !!rw && WD[new Date(at.y, at.m - 1, n).getDay()] !== rw.w, cancelled: false });
      }
    } } finally { await w.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' }); }
    return ev.length ? { kind: 'school', ev, n: cols.flat().length } : null;
  }

  /* 2回の読み取りを合わせる。重なった所は、確からしいほうを残す */
  const union = (a, b) => { const hit = (p, q) => { const w = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0), h = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0); return w > 0 && h > 0 && w * h > .4 * Math.min((p.x1 - p.x0) * p.h, (q.x1 - q.x0) * q.h); }, out = []; for (const s of [...a, ...b].sort((p, q) => q.c - p.c)) if (!out.some(o => hit(o, s))) out.push(s); return out; };
  let wk = null;
  async function worker() {
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = LIB; s.onload = ok; s.onerror = () => { s.remove(); no({ code: 'ocr_load' }); }; document.head.append(s); });
    wk ??= Tesseract.createWorker('jpn', 1, { errorHandler: () => {} }).then(async w => { await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' }); return w; });
    try { return await wk; } catch { wk = null; throw { code: 'ocr_load' }; }
  }
  /* 元の画像と前処理した画像の両方を読み、予定がよりはっきり取れたほうを使う */
  async function read(files, { kind = '', month = '', now = new Date() } = {}) {
    const w = await worker(), all = [];
    for (const f of files) {
      if (kind !== 'app') {
        const r = kind === 'school' ? await school(w, await load(f, 2000), now, month, true) : null;
        if (r) { all.push(...r.ev); read.kind = r.kind; continue; }
      }
      const c = await load(f); let best = null;
      const S = [], tryIt = seg => { const r = parse(seg, c.width, now); r.s = score(r); if (!best || r.s > best.s + .01) best = r; };
      for (const im of [c, flatten(c)]) { const { data } = await w.recognize(im, {}, { text: false, blocks: true }); S.push(segments(data)); tryIt(S.at(-1)); }
      tryIt(union(S[0], S[1]));
      const dated = best.ev.filter(e => e.date).length, cl = columns(union(S[0], S[1])).flat().length, sch = [...S[0], ...S[1]].some(s => /行事|下校|給食|学校|学年|校長/.test(s.t) && s.c > 50);
      if (!kind && !best.at && (sch || dated < 3 || cl >= 12 && cl > dated * 2)) { const r = await school(w, await load(f, 2000), now, month); if (r) { all.push(...r.ev); read.kind = r.kind; continue; } } read.seg = S;
      if (best.at) { const by = {}; for (const e of best.ev) (by[e.date] ??= []).push(e); const v = l => l.reduce((n, e) => n + (e.start ? 2 : 0) + (e.title ? 1 : 0) + (e.end ? .5 : 0), 0), nw = {}; for (const e of await cells(w, c, best.at)) (nw[e.date] ??= []).push(e); for (const d in nw) if (!by[d] || v(nw[d]) >= v(by[d])) by[d] = nw[d]; best.ev = Object.values(by).flat().filter(e => e.start || e.title); }
      all.push(...best.ev); read.kind = best.kind;
    }
    return { kind: read.kind, events: all.map(({ date, start, end, title, place, memo, unsure, cancelled }) => ({ date, start, end, title: title.replace(/^数[字池宇掌]/, '数学').replace(/^[央莫]語/, '英語'), place: place || '', memo: memo || '', unsure, cancelled: cancelled && kind !== 'school' })) };
  }
  return { read, parse, flatten, load, clean, pdf, picture };
})();
