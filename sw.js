const CACHE = 'fc-quiz-v149';
// 教科書（books/）另放一個快取：31 本＋1,700 張圖約 60 MB，不能跟著每次改版被清掉重抓。
const BOOKS = 'fc-books-v1';

// 不會變動的資源 → cache-first
// 2026-09-06：拿掉 vendor/pdf.min.mjs 與 pdf.worker.min.mjs。那是「Phase 0：FC 儲存與跳頁
// 可行性測試頁」留下的，app.js 完全沒有引用（全庫只有這一行提到 vendor/），
// 卻讓每次安裝都先下載並常駐 1.7 MB。檔案留在 repo 裡，之後真的做 PDF 檢視器再掛回來。
const IMMUTABLE = ['./icon.svg', './manifest.webmanifest', './icon-180.png', './fonts/noto-serif-tc-sub.woff2?v=2'];
// 會改版的文件 → network-first（離線時才回快取）
// 首頁只存 './'：Cloudflare 會把 /index.html 轉址到 /，轉址過的回應拿來開頁面會被瀏覽器拒絕。
const DOCS = ['./', './styles.css?v=38', './app.js?v=54', './books.js?v=6', './books.css?v=8', './fx.js?v=1', './handout.css?v=9', './look.css?v=6', './ui.css?v=1', './learning-core.js?v=11', './sync-core.js?v=3', './config.js'];
const DATA = ['./questions.json', './concepts.json', './exams.json'];

// GitHub Pages 對所有檔案回 Cache-Control: max-age=600，所以 SW 的 fetch() 本身
// 也可能被「瀏覽器 HTTP 快取」擋下，拿到最多 10 分鐘前的舊檔——network-first 就
// 名存實亡。2026-09-06 實際踩到：concepts.json 已經部署了新的 4 張卡，app 拿到的
// 卻還是舊版（ETag 差一版、last-modified 差 28 分鐘），概念卡整區靜靜不顯示。
// cache:'no-cache' 會帶 If-None-Match 向伺服器重新驗證：沒變就回 304（幾百 bytes），
// 變了才真的重新下載，代價很小但保證拿到最新版。
const revalidate = req => new Request(req, { cache: 'no-cache' });

// 先連網路，但有本機副本時最多等 ms 毫秒：醫院等慢速網路下不要卡在載入畫面。
// 逾時先用副本，網路那份到了仍會寫回快取，下次開就是新的。
async function netFirst(e, ms) {
  const c = await caches.open(CACHE), nav = e.request.mode === 'navigate';
  const hit = await c.match(e.request) || (nav ? await c.match(abs('./')) : undefined);
  const net = fetch(revalidate(e.request)).then(res => {
    if (res.ok) { c.put(e.request, res.clone()).catch(() => {}); return res; }
    return hit || res;
  });
  if (!hit) return net;
  e.waitUntil(net.catch(() => {}));
  return Promise.race([net.catch(() => hit), new Promise(r => setTimeout(() => r(hit), ms))]);
}

const abs = p => new URL(p, self.registration.scope).pathname;
const IMMUTABLE_SET = new Set(IMMUTABLE.map(abs));
const DOCS_SET = new Set(DOCS.map(abs));
const DATA_SET = new Set(DATA.map(abs));

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll([...IMMUTABLE, ...DOCS, ...DATA])).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== BOOKS).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // 排版預覽頁不進快取（2026-12-11）
  if (/\/preview-[^/]*$/.test(url.pathname)) return;

  const isDoc = e.request.mode === 'navigate' || DOCS_SET.has(url.pathname);

  // 文件：先連網路拿最新版，成功就順手更新快取；離線才用快取。
  if (isDoc) {
    e.respondWith(netFirst(e, 3000));
    return;
  }

  // 題庫文字可離線使用，但仍以網路最新版優先；附圖與 PDF 不進 Cache。
  if (DATA_SET.has(url.pathname)) {
    e.respondWith(netFirst(e, 3000));
    return;
  }

  // 固定資源：快取優先。
  if (IMMUTABLE_SET.has(url.pathname)) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
    return;
  }

  // 教科書：打開一本才存。圖片快取優先；書的 JSON 先給快取、背景再更新（stale-while-revalidate）。
  if (url.pathname.startsWith(abs('./books/'))) {
    const isFig = url.pathname.includes('/books/figs/');
    e.respondWith(caches.open(BOOKS).then(async c => {
      const hit = await c.match(e.request);
      const net = fetch(isFig ? e.request : revalidate(e.request)).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; });
      if (hit) { if (!isFig) net.catch(() => {}); return hit; }
      return net;
    }));
    return;
  }

  // 其他一律不碰。PDF 只存 IndexedDB —— 若讓 SW 也快取一份，
  // 68 MB 的書會佔掉 136 MB（2026-08-17 實測過這個 bug）。
});
