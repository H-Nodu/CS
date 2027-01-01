/* 保存・共有・ログイン・画像の読み取りの部分。画面は index.html、設定は config.js にあります。 */
(() => {
  const C = window.KAZOKU_CONFIG || {}, F = C.firebase || {};
  const shared = !!(F.apiKey && F.projectId && F.appId);
  const V = '13.5.1', CDN = n => import(`https://www.gstatic.com/firebasejs/${V}/firebase-${n}.js`);
  const clone = x => JSON.parse(JSON.stringify(x));
  const newKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');

  /* ---------- 上の細い帯（ログインと閲覧用リンク） ---------- */
  const css = document.createElement('style');
  css.textContent = `#kzbar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;padding:8px max(3vw,16px);font-size:14px;background:var(--soft)}
#kzbar span{flex:1 1 220px;overflow-wrap:anywhere}#kzbar button{font-size:14px}#kzbar:empty{display:none}
html.kzwait #note{display:none}`;
  document.head.append(css);
  const bar = document.createElement('div');
  bar.id = 'kzbar'; bar.setAttribute('role', 'status');
  document.body.prepend(bar);
  const wait = b => document.documentElement.classList.toggle('kzwait', b);
  function say(text, ...buttons) {
    const s = document.createElement('span'); s.textContent = text;
    bar.replaceChildren(s, ...buttons.map(([label, fn]) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => fn(b); return b;
    }));
  }

  /* ---------- 設定前：この端末だけに保存 ---------- */
  function localDb() {
    const K = 'kazoku-data', subs = [], md = { fromCache: false };
    let last = null, held = {};
    const read = () => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch { return {}; } };
    const write = o => { try { localStorage.setItem(K, JSON.stringify(o)); } catch { throw { code: 'quota_exceeded' }; } fire(); };
    const list = c => ({ docs: Object.entries(read()).filter(([p]) => p.startsWith(c + '/')).map(([p, v]) => ({ id: p.slice(c.length + 1), data: () => v })), metadata: md });
    const fire = () => subs.forEach(([c, f]) => f(list(c)));
    addEventListener('storage', e => { if (e.key === K) fire(); });
    return {
      doc: p => ({
        get: async () => { const v = read()[p]; return { exists: !!v, data: () => v, metadata: md }; },
        set: async d => { const o = read(); o[p] = clone(d); write(o); },
        delete: async () => { const o = read(); delete o[p]; write(o); },
        acquire: async ({ holder, ttlMs }) => {
          const k = 'kazoku-lock', n = Date.now(); let l = null;
          try { l = JSON.parse(localStorage.getItem(k)); } catch {}
          if (l && l.holder !== holder && l.until > n) return { acquired: false, expiresAt: new Date(l.until).toISOString() };
          try { localStorage.setItem(k, JSON.stringify({ holder, until: ttlMs <= 1000 ? 0 : n + ttlMs })); } catch { throw { code: 'quota_exceeded' }; }
          return { acquired: true, expiresAt: new Date(n + ttlMs).toISOString() };
        }
      }),
      collection: c => ({ get: async () => list(c), onSnapshot(f) { subs.push([c, f]); setTimeout(() => f(list(c)), 0); } })
    };
  }

  /* ---------- 設定後：Firebaseで共有 ---------- */
  const err = e => {
    if (e && ['locked'].includes(e.code)) return e;
    const c = String(e?.code || '');
    return { code: c.includes('permission-denied') ? 'invalid_argument' : c.includes('resource-exhausted') ? 'resource_exhausted' : 'unavailable', message: c };
  };
  const limit = (p, ms = 20000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no({ code: 'unavailable' }), ms))]);
  let fbApp;

  async function fireDb() {
    const [{ initializeApp }, A, S] = await Promise.all([CDN('app'), CDN('auth'), CDN('firestore')]);
    fbApp = initializeApp(F);
    if (C.recaptchaKey) {
      const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await CDN('app-check');
      initializeAppCheck(fbApp, { provider: new ReCaptchaEnterpriseProvider(C.recaptchaKey), isTokenAutoRefreshEnabled: true });
    }
    const auth = A.getAuth(fbApp), fs = S.getFirestore(fbApp), ref = p => S.doc(fs, p);
    auth.languageCode = 'ja';
    const role = await access(auth, A, S, ref);
    wait(false);

    let me = null, nonce = null, seen = null;
    const lockRef = ref('locks/save');
    /* 書き込みのたびに「今も自分の順番か」を同じトランザクションで確かめる */
    const guarded = fn => limit(S.runTransaction(fs, async t => {
      const l = await t.get(lockRef);
      if (!l.exists() || l.data().holder !== me || l.data().nonce !== nonce || l.data().free) throw { code: 'locked' };
      fn(t);
    })).catch(e => { throw err(e); });
    const snap = d => ({ id: d.id, exists: d.exists(), data: () => d.data(), metadata: { fromCache: d.metadata.fromCache } });
    const qsnap = q => ({ docs: q.docs.map(snap), metadata: { fromCache: q.metadata.fromCache } });
    const db = {
      doc: p => ({
        get: () => limit(S.getDocFromServer(ref(p))).then(snap, e => { throw err(e); }),
        set: d => guarded(t => t.set(ref(p), clone(d))),
        delete: () => guarded(t => t.delete(ref(p))),
        /* 端末の時計がずれていても安全なように、同じ順番札が一定時間動かないときだけ引き継ぐ */
        acquire: ({ holder, ttlMs }) => limit(S.runTransaction(fs, async t => {
          const l = await t.get(lockRef), x = l.exists() ? l.data() : null, n = performance.now();
          if (x && !x.free && x.holder !== holder) {
            if (!seen || seen.nonce !== x.nonce) seen = { nonce: x.nonce, at: n };
            if (n - seen.at < (Number(x.ttl) || 8000) + 1000) return { acquired: false, expiresAt: new Date(Date.now() + 700).toISOString() };
          }
          const next = newKey();
          t.set(lockRef, { holder, nonce: next, ttl: ttlMs, free: ttlMs <= 1000 });
          return { acquired: true, next, expiresAt: new Date(Date.now() + ttlMs).toISOString() };
        })).then(r => { if (r.acquired) { me = holder; nonce = r.next; } return r; }, e => { throw err(e); })
      }),
      collection: c => ({
        get: () => limit(S.getDocsFromServer(S.collection(fs, c))).then(qsnap, e => { throw err(e); }),
        onSnapshot: (f, bad) => S.onSnapshot(S.collection(fs, c), { includeMetadataChanges: true }, q => f(qsnap(q)), e => bad?.(err(e)))
      })
    };
    return { db, role };
  }

  /* だれが開いているかを確かめる。編集者→閲覧用リンク→ログイン案内 の順 */
  async function access(auth, A, S, ref) {
    wait(true);
    const inHash = new URLSearchParams(location.hash.slice(1)).get('k');
    let key = inHash; try { if (key) localStorage.setItem('kazoku-key', key); else key = localStorage.getItem('kazoku-key'); } catch {}
    const login = ['Googleでログイン', async b => {
      b.disabled = true;
      try { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); location.reload(); }
      catch (e) {
        b.disabled = false; const c = String(e?.code || '');
        if (/closed|cancelled/.test(c)) return;
        bar.firstChild.textContent = c.includes('unauthorized-domain') ? 'このサイトのアドレスが、Firebaseの「承認済みドメイン」に登録されていません（設定手順の3）。' : c.includes('popup-blocked') ? 'ログイン画面が開けませんでした。ポップアップを許可して、もう一度押してください。' : 'ログインできませんでした。もう一度試してください。（' + c + '）';
      }
    }];
    const logout = ['ログアウト', async () => { await A.signOut(auth); location.reload(); }];
    const never = () => new Promise(() => {});
    say('読み込んでいます…');
    let user = await new Promise(r => { const off = A.onAuthStateChanged(auth, u => { off(); r(u); }); });

    if (user && !user.isAnonymous) {
      try {
        const share = ref('settings/share'); let s = await limit(S.getDocFromServer(share));
        if (!s.exists()) { await S.setDoc(share, { key: newKey() }); s = await S.getDocFromServer(share); }
        editorBar(s.data().key, S, share, user, logout);
        return 'editor';
      } catch (e) {
        if (!String(e?.code).includes('permission-denied')) { say('保存先につながりませんでした。通信と設定を確認して、開き直してください。', logout); return never(); }
      }
    }
    if (key) {
      try {
        if (!user) user = (await A.signInAnonymously(auth)).user;
        await limit(S.setDoc(ref('viewers/' + user.uid), { key }));
        say('閲覧用リンクで見ています。', ...(user.isAnonymous ? [['編集する人はログイン', login[1]]] : [logout]));
        return 'viewer';
      } catch (e) {
        if (String(e?.code).includes('permission-denied')) { try { localStorage.removeItem('kazoku-key'); } catch {} say(user && !user.isAnonymous ? `${user.email} には編集の許可がありません。開いた閲覧用リンクも使えなくなっています。` : 'この閲覧用リンクは使えません。新しいリンクを家族からもらってください。', user && !user.isAnonymous ? logout : login); return never(); }
        say('予定を読み込めませんでした。通信と設定を確認して、開き直してください。', login); return never();
      }
    }
    if (user && !user.isAnonymous) say(`${user.email} には編集の許可がありません。設定した人に確認してください。`, logout);
    else say('予定を見るには、ログインするか、家族からもらった閲覧用リンクで開いてください。', login);
    return never();
  }
  function editorBar(key, S, share, user, logout) {
    const url = () => location.href.split('#')[0] + '#k=' + key;
    let armed = false;
    const draw = text => say(text || `${user.email} で編集できます。`,
      ['閲覧用リンクをコピー', async () => { try { await navigator.clipboard.writeText(url()); draw('閲覧用リンクをコピーしました。知っている人はだれでも予定を見られます。'); } catch { draw('このリンクをコピーしてください：' + url()); } }],
      [armed ? '本当に作り直す' : 'リンクを作り直す', async () => {
        if (!armed) { armed = true; draw('作り直すと、今までの閲覧用リンクは使えなくなります。'); return; }
        armed = false; const k = newKey();
        try { await limit(S.setDoc(share, { key: k })); key = k; draw('閲覧用リンクを作り直しました。新しいリンクを配ってください。'); } catch { draw('作り直せませんでした。もう一度試してください。'); }
      }], logout);
    draw();
  }

  /* ---------- 画像の読み取り（任意・Gemini） ---------- */
  async function shrink(file) {
    const im = await createImageBitmap(file).catch(() => { throw { code: 'image_rejected' }; });
    const k = Math.min(1, 2200 / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return { inlineData: { mimeType: 'image/jpeg', data: c.toDataURL('image/jpeg', .9).split(',')[1] } };
  }
  const reader = Object.assign(() => {}, {
    limits: async () => ({ images: { maxCount: 5 } }),
    json: async (prompt, { images, signal } = {}) => {
      const stop = new Promise((_, no) => signal?.addEventListener('abort', () => no({ code: 'cancelled' })));
      const work = (async () => {
        const parts = await Promise.all([...images].map(shrink));
        const { getAI, getGenerativeModel, GoogleAIBackend } = await CDN('ai');
        const model = getGenerativeModel(getAI(fbApp, { backend: new GoogleAIBackend() }), { model: C.aiModel, generationConfig: { responseMimeType: 'application/json' } });
        let text;
        try { text = (await model.generateContent([prompt, ...parts])).response.text(); }
        catch (e) { throw { code: /429|quota|exhausted/i.test(String(e?.message)) ? 'rate_limited' : /app ?check|403|permission/i.test(String(e?.message)) ? 'not_granted' : 'upstream_error' }; }
        try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw { code: 'invalid_json' }; }
      })();
      return Promise.race([work, stop]);
    }
  });

  /* 端末の中だけで読み取る（ふだんはこちら。ocr.js） */
  const local = Object.assign(() => {}, { local: true, limits: async () => ({ images: { maxCount: 5 } }),
    json: async (_, { images, signal, kind, month } = {}) => Promise.race([
      KAZOKU_OCR.read([...images], { kind, month }).catch(e => { throw e?.code ? e : { code: 'upstream_error' }; }),
      new Promise((_, no) => signal?.addEventListener('abort', () => no({ code: 'cancelled' })))
    ]) });

  /* ---------- index.html へ渡す ---------- */
  const files = { save: async ({ filename, data }) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } };
  let started;
  const start = () => started ??= shared
    ? fireDb().catch(() => { say('保存先につながりませんでした。config.js の値と通信を確認して、開き直してください。'); return new Promise(() => {}); })
    : (say('お試し中（2027年1月版・スクリーンショットのボタンでカメラが起動します）：予定はこの端末のこのブラウザだけに保存されます。家族と共有するには config.js の設定が必要です。'), Promise.resolve({ db: localDb(), role: 'editor' }));
  window.claude = { use: async name => {
    if (name === 'downloads') return files;
    const { db, role } = await start();
    if (name === 'db') return db;
    if (name === 'user') return { canEdit: async () => role === 'editor' };
    if (name === 'sample') return role !== 'editor' ? null : C.readImages && shared ? reader : local;
    return null;
  } };
})();
