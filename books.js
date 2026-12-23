// 讀書分頁（2026-12-11）：@slave_pgy 授權的 31 本次專科教科書，離線可讀。
// 資料由 scripts/fc/build_textbook.py 產生：books/index.json（目錄＋熱度）、books/<書>.json（全文）。
// 每本書打開時才下載；sw.js 把 books/ 存進獨立的 fc-books 快取，改版不會被清掉。
// 與 app.js 的介面只走 initBooks(ctx) 傳進來的函式，不碰 app.js 的全域。
const HEAT = {red: ['紅', '多年反覆考'], purple: ['紫', '近兩年新考點'], yellow: ['黃', '考過數次'], green: ['綠', '考過一次'], none: ['', '尚無考題']};
const POS_KEY = 'fc-books-pos';
const QID_RE = /\b(1\d{2})-([12])-醫([三四五六])-(\d{1,2})\b/g;
let ctx, index = null, book = null, ch = 0, heatOnly = '', mode = 'read';
const cache = new Map();
const $ = s => document.querySelector(s);
const esc = s => ctx.escapeHtml(s ?? '');

export function initBooks(c) {
  ctx = c;
  $('#booksButton').onclick = openBooks;
  $('#booksView').addEventListener('click', onClick);
  $('#bkBook').onchange = e => loadBook(e.target.value, 0);
  $('#bkOffline').onclick = downloadAll;
  initHL();
  bootExport();
}

async function getJSON(url) {
  if (cache.has(url)) return cache.get(url);
  const r = await fetch(url); if (!r.ok) throw new Error(r.status);
  const j = await r.json(); cache.set(url, j); return j;
}

export function openBook(name) { want = name; return openBooks(); }
let want = '';
async function openBooks() {
  ctx.showView('booksView');
  try { index = index || await getJSON('books/index.json'); }
  catch { $('#bkMain').innerHTML = '<p class="tiny">目錄載不到。第一次使用要連網；之後離線也能讀。</p>'; return; }
  const pos = readPos();
  $('#bkBook').innerHTML = index.books.map(b => `<option value="${esc(b.name)}">${esc(b.title)}（${b.chapters.length} 章）</option>`).join('');
  const name = want || book?.name || pos.book || index.books[0].name; want = '';
  $('#bkBook').value = name;
  await loadBook(name, book?.name === name ? ch : (pos.book === name ? pos.ch : 0));
}

async function loadBook(name, chapter) {
  $('#bkMain').innerHTML = '<p class="tiny">載入中…</p>';
  try { book = await getJSON(`books/${encodeURIComponent(name)}.json`); }
  catch { $('#bkMain').innerHTML = '<p class="tiny">這本書還沒下載過，請先連網打開一次，或用「下載全部離線」。</p>'; return; }
  ch = Math.min(chapter || 0, book.chapters.length - 1); mode = 'read';
  renderToc(); renderMain();
}

function meta() { return index.books.find(b => b.name === book.name); }

function renderToc() {
  const m = meta(); let part = '';
  const cnt = k => m.chapters.filter(c => c.heat === k).length;
  $('#bkHeat').innerHTML = ['', 'red', 'purple', 'yellow', 'green'].map(k =>
    `<button class="bk-hchip${heatOnly === k ? ' on' : ''}" data-heat="${k}">${k ? `<i class="bk-dot ${k}"></i>${HEAT[k][0]} ${cnt(k)}` : '全部'}</button>`).join('');
  $('#bkToc').innerHTML = `<button class="bk-tocitem bk-sprint${mode === 'sprint' ? ' on' : ''}" data-sprint>⚡ 考前速記</button>` + m.chapters.map((c, i) => {
    if (heatOnly && c.heat !== heatOnly) return '';
    const head = c.part !== part ? `<div class="bk-part">${esc(part = c.part)}</div>` : '';
    return `${head}<button class="bk-tocitem${mode === 'read' && i === ch ? ' on' : ''}" data-ch="${i}" style="--i:${i % 20}"><i class="bk-dot ${c.heat}" title="${HEAT[c.heat][1]}"></i><span>${i + 1}. ${esc(c.title)}</span><em>${c.qcount || ''}</em></button>`;
  }).join('');
}

// ---------- 內文渲染 ----------
function inline(s, gl) {
  let h = esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  h = h.replace(QID_RE, id => qlink(id));
  if (gl) for (const term of gl.terms) {
    if (gl.used.has(term)) continue;
    const at = h.indexOf(esc(term));
    // 只包第一次出現，且不能包在標籤裡面（避開 data-qid、strong 屬性等）
    if (at >= 0 && h.lastIndexOf('<', at) <= h.lastIndexOf('>', at)) {
      h = h.slice(0, at) + `<button class="bk-g" data-term="${esc(term)}">${esc(term)}</button>` + h.slice(at + esc(term).length);
      gl.used.add(term);
    }
  }
  return h;
}
function qlink(id) {
  const st = ctx.status(id); if (!st) return id;
  return `<button class="bk-q ${st}" data-qid="${id}" title="${st === 'ok' ? '你答對了' : st === 'no' ? '曾答錯' : '還沒做過'}">${ctx.label(id)}<i>${st === 'ok' ? '✓' : st === 'no' ? '✗' : '·'}</i></button>`;
}
function algo(n) {
  return `<li>${n.label ? `<span class="bk-al">${esc(n.label)}</span>` : ''}<span class="bk-at">${inline(n.text)}</span>${n.children?.length ? `<ul>${n.children.map(algo).join('')}</ul>` : ''}</li>`;
}
function block(b, gl) {
  const items = (arr, tag = 'ul') => `<${tag}>${(arr || []).map(x => `<li>${inline(x, gl)}</li>`).join('')}</${tag}>`;
  switch (b.type) {
    case 'text': return `<p>${inline(b.text, gl)}</p>`;
    case 'h': return `<h4>${esc(b.text)}</h4>`;
    case 'bullets': return items(b.items);
    case 'keypoint': return `<div class="bk-box key"><b>重點</b>${inline(b.text, gl)}</div>`;
    case 'pitfall': return `<div class="bk-box pit"><b>易錯</b>${inline(b.text.replace(/^易錯[:：]\s*/, ''), gl)}</div>`;
    case 'mnemonic': return `<div class="bk-box mne"><b>口訣</b>${inline(b.text, gl)}</div>`;
    case 'update': return `<div class="bk-box upd"><b>⚠ 指引更新</b>${inline(b.text.replace(/^新舊指引差異[:：]\s*/, ''), gl)}</div>`;
    case 'exam': return `<div class="bk-box exam"><b>國考怎麼考</b>${items(b.items)}</div>`;
    case 'steps': return `<div class="bk-steps">${b.title ? `<b>${esc(b.title)}</b>` : ''}${items(b.items, 'ol')}</div>`;
    case 'case': return `<details class="bk-case"><summary>${esc(b.title || '臨床案例')}</summary><p>${inline(b.text, gl)}</p>${items(b.items, 'ol')}</details>`;
    case 'algo': return `<div class="bk-algo">${b.title ? `<b>${esc(b.title)}</b>` : ''}<ul>${algo(b.tree)}</ul></div>`;
    case 'table': return `<div class="bk-table">${b.caption ? `<b>${esc(b.caption)}</b>` : ''}<table><thead><tr>${(b.head || []).map(x => `<th>${inline(x)}</th>`).join('')}</tr></thead><tbody>${(b.rows || []).map(r => `<tr>${r.map(x => `<td>${inline(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    case 'figure': {
      const n = (b.src || '').split(':')[1], c = b.credit || {};
      return `<figure class="bk-fig"><img src="books/figs/${n}.webp" alt="${esc(b.want || b.caption)}" loading="lazy" onerror="this.closest('figure').classList.add('miss')"><figcaption>${inline(b.caption)}<small>圖：<a href="${esc(c.page)}" target="_blank" rel="noopener">${esc(c.author || c.file)}</a>・${esc(c.license)}・Wikimedia Commons</small></figcaption></figure>`;
    }
    default: return b.text ? `<p>${inline(b.text, gl)}</p>` : '';
  }
}

function renderMain() {
  if (mode === 'sprint') return renderSprint();
  const c = book.chapters[ch], m = meta().chapters[ch];
  const gl = {terms: Object.keys(c.glossary || {}).sort((a, b) => b.length - a.length), used: new Set()};
  savePos();
  $('#bkMain').innerHTML = `
    <header class="bk-head"><span class="lbl">${esc(book.title)}・第 ${ch + 1} 章・${esc(c.part)}</span><h2>${esc(c.title)}</h2>
      <div class="bk-meta"><span class="bk-heat ${m.heat}"><i class="bk-dot ${m.heat}"></i>${HEAT[m.heat][1]}</span><button class="bk-btn bk-export" data-export>匯出這章 PDF</button>${m.qcount ? `<span>相關考題 ${m.qcount} 題</span><button class="bk-btn" data-practice="ch">練這章的題 →</button>` : ''}</div></header>
    ${c.intro ? `<p class="bk-intro bk-hlroot">${inline(c.intro)}</p>` : ''}
    ${c.summary?.length ? `<details class="bk-sum bk-hlroot" open><summary>本章速記（${c.summary.length} 條）</summary><ol>${c.summary.map(s => `<li>${inline(s)}</li>`).join('')}</ol></details>` : ''}
    <nav class="bk-secnav">${c.sections.map((s, i) => `<a href="#bk-s${i}"><i class="bk-dot ${s.heat}"></i>${esc(s.title)}</a>`).join('')}</nav>
    ${c.sections.map((s, i) => `<section class="bk-sec bk-hlroot" id="bk-s${i}"><h3><i class="bk-dot ${s.heat}" title="${HEAT[s.heat][1]}"></i>${esc(s.title)}</h3>
      ${s.blocks.map(b => block(b, gl)).join('')}
      ${s.qids?.length ? `<div class="bk-qids"><span class="lbl">本節考題</span>${s.qids.map(qlink).join('')}<button class="bk-btn" data-practice="${i}">一次練 ${s.qids.length} 題</button></div>` : ''}</section>`).join('')}
    ${c.review?.length ? `<section class="bk-sec"><h3>章末自測（點卡片翻面）</h3><div class="bk-flips">${c.review.map(r => `<button class="bk-flip"><span class="f">${inline(r.q)}</span><span class="b">${inline(r.a)}</span></button>`).join('')}</div></section>` : ''}
    ${c.refs?.length ? `<details class="bk-refs"><summary>參考資料（${c.refs.length}）</summary><ul>${c.refs.map(r => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a>　<small>${esc(r.source)}</small></li>`).join('')}</ul></details>` : ''}
    <div class="bk-pager">${ch > 0 ? `<button class="bk-btn" data-ch="${ch - 1}">← ${esc(book.chapters[ch - 1].title)}</button>` : '<span></span>'}${ch < book.chapters.length - 1 ? `<button class="bk-btn" data-ch="${ch + 1}">${esc(book.chapters[ch + 1].title)} →</button>` : ''}</div>
    ${credit()}`;
  $('#bkMain').scrollTop = 0; window.scrollTo({top: 0});
  paintHL();
}

// 考前速記：依章熱度與題數排序，紅章取 2 條、其他取 1 條，湊滿 25 條。
function renderSprint() {
  const ms = meta().chapters, order = {red: 0, purple: 1, yellow: 2, green: 3, none: 4};
  const ranked = ms.map((m, i) => ({m, i})).filter(x => x.m.qcount).sort((a, b) => order[a.m.heat] - order[b.m.heat] || b.m.qcount - a.m.qcount);
  const out = [];
  for (const {m, i} of ranked) {
    const s = book.chapters[i].summary || [];
    s.slice(0, m.heat === 'red' ? 2 : 1).forEach(t => out.length < 25 && out.push({t, i, m}));
    if (out.length >= 25) break;
  }
  $('#bkMain').innerHTML = `<header class="bk-head"><span class="lbl">${esc(book.title)}・考前速記</span><h2>最常考的 ${out.length} 條</h2>
    <p class="tiny">依各章考題數排序（紅色章各取 2 條）。點「第 N 章」回到原文。</p></header>
    <ol class="bk-sprintlist">${out.map(x => `<li><i class="bk-dot ${x.m.heat}"></i><div>${inline(x.t)}<button class="bk-src" data-ch="${x.i}">第 ${x.i + 1} 章・${x.m.qcount} 題</button></div></li>`).join('')}</ol>${credit()}`;
}

function credit() {
  return `<footer class="bk-credit">內容出處：Threads @slave_pgy 以 AI 撰寫之教材，經作者授權收錄；圖片取自 Wikimedia Commons，各依其授權標示。AI 撰寫可能有誤，請以原典與最新指引核對；國考答案以官方公告為準。</footer>`;
}

// ---------- 互動 ----------
let pop = null;
function onClick(e) {
  const mk = e.target.closest('mark.bk-hl');
  if (mk && !e.target.closest('button,a') && document.getSelection().isCollapsed) { closePop(); return showHLBar(mk.getBoundingClientRect(), +mk.dataset.i); }
  const t = e.target.closest('button,a'); if (!t) return closePop();
  if (t.dataset.term !== undefined) { e.preventDefault(); return showDef(t); }
  closePop();
  if (t.dataset.heat !== undefined) { heatOnly = t.dataset.heat; return renderToc(); }
  if (t.dataset.sprint !== undefined) { mode = 'sprint'; renderToc(); return renderMain(); }
  if (t.dataset.ch !== undefined) { mode = 'read'; ch = +t.dataset.ch; renderToc(); renderMain(); closeTocOnMobile(); return; }
  if (t.dataset.qid) return ctx.openQuestions([t.dataset.qid], ctx.label(t.dataset.qid));
  if (t.dataset.practice) {
    const c = book.chapters[ch];
    const ids = t.dataset.practice === 'ch' ? [...new Set(c.sections.flatMap(s => s.qids))] : c.sections[+t.dataset.practice].qids;
    return ctx.openQuestions(ids, `${book.title}・${c.title}`);
  }
  if (t.dataset.export !== undefined) return exportChapter();
  if (t.classList.contains('bk-flip')) return t.classList.toggle('on');
  if (t.id === 'bkTocToggle') return $('#booksView').classList.toggle('toc-open');
}
function closeTocOnMobile() { $('#booksView').classList.remove('toc-open'); }
function showDef(el) {
  closePop();
  const def = book.chapters[ch].glossary?.[el.dataset.term]; if (!def) return;
  pop = document.createElement('div'); pop.className = 'bk-pop';
  pop.innerHTML = `<b>${esc(el.dataset.term)}</b>${inline(def)}`;
  document.body.appendChild(pop);
  const r = el.getBoundingClientRect(), w = Math.min(320, innerWidth - 24);
  pop.style.width = w + 'px';
  pop.style.left = Math.max(12, Math.min(r.left, innerWidth - w - 12)) + 'px';
  pop.style.top = (r.bottom + scrollY + 6) + 'px';
}
function closePop() { pop?.remove(); pop = null; }

function savePos() { try { localStorage.setItem(POS_KEY, JSON.stringify({book: book.name, ch})); } catch {} }
function readPos() { try { return JSON.parse(localStorage.getItem(POS_KEY)) || {}; } catch { return {}; } }

// 下載全部離線：逐本、逐圖抓一次，sw.js 會把回應存進 fc-books 快取。
async function downloadAll() {
  const btn = $('#bkOffline'); if (btn.disabled) return;
  if (!confirm('下載 31 本書與約 1,700 張圖（約 60 MB）供離線閱讀？建議用 Wi-Fi。')) return;
  btn.disabled = true;
  try {
    index = index || await getJSON('books/index.json');
    const figs = new Set(), books = index.books;
    for (let i = 0; i < books.length; i++) {
      btn.textContent = `書 ${i + 1}/${books.length}`;
      const b = await getJSON(`books/${encodeURIComponent(books[i].name)}.json`);
      b.chapters.forEach(c => c.sections.forEach(s => s.blocks.forEach(x => x.type === 'figure' && x.src && figs.add(x.src.split(':')[1]))));
    }
    const list = [...figs]; let done = 0;
    const worker = async () => { while (list.length) { const n = list.pop(); await fetch(`books/figs/${n}.webp`).catch(() => {}); btn.textContent = `圖 ${++done}/${figs.size}`; } };
    await Promise.all(Array.from({length: 6}, worker));
    btn.textContent = '✓ 已可離線'; ctx.toast('教科書已全部存到這台裝置');
  } catch { btn.textContent = '下載中斷，再按一次'; btn.disabled = false; }
}

// ---------- 螢光筆（2026-12-15）：選取文字 → 選顏色；點已畫的重點可換色／擦掉 ----------
// 位置以「每個 .bk-hlroot 區塊內的文字字元位置」記錄，考題按鈕（✓✗ 會變）不計入，
// 存在 state.highlights[`書|章`]，跟著帳號雲端同步。
const HL_COLORS = [['y', '黃'], ['g', '綠'], ['p', '粉'], ['b', '藍']];
const HL_LAST = 'fc-books-hlc';
let hlBar = null, hlTimer = 0;
const hlKey = () => `${book.name}|${ch}`;
const hlRoots = () => [...document.querySelectorAll('#bkMain .bk-hlroot')];
function hlTexts(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {acceptNode: n =>
    n.parentElement.closest('.bk-q,.bk-qids,summary') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
  const out = []; while (w.nextNode()) out.push(w.currentNode); return out;
}
function hlOffset(root, node, off) {
  const br = document.createRange(); br.setStart(node, off);
  let acc = 0;
  for (const t of hlTexts(root)) {
    if (t === node) return acc + off;
    if (br.comparePoint(t, t.length) <= 0) acc += t.length; else break;
  }
  return acc;
}
function initHL() {
  document.addEventListener('selectionchange', () => { clearTimeout(hlTimer); hlTimer = setTimeout(onSel, 300); });
  addEventListener('scroll', () => { if (hlBar && document.getSelection().isCollapsed) closeHLBar(); }, {passive: true});
}
function selInfo() {
  const s = document.getSelection(); if (!s.rangeCount || s.isCollapsed) return null;
  const r = s.getRangeAt(0), roots = hlRoots();
  const ri = roots.findIndex(x => x.contains(r.startContainer)); if (ri < 0) return null;
  const root = roots[ri];
  // 跨區塊選取時只取第一個區塊內的部分
  const endIn = root.contains(r.endContainer);
  const st = hlOffset(root, r.startContainer, r.startOffset);
  const en = endIn ? hlOffset(root, r.endContainer, r.endOffset) : hlTexts(root).reduce((n, t) => n + t.length, 0);
  return en > st ? {r: ri, s: st, e: en, rect: r.getBoundingClientRect()} : null;
}
function onSel() {
  if ($('#booksView').classList.contains('hidden')) return;
  const info = selInfo();
  if (info) showHLBar(info.rect, -1, info);
  else if (hlBar && hlBar.dataset.mode === 'new') closeHLBar();
}
function showHLBar(rect, idx, info) {
  closeHLBar();
  hlBar = document.createElement('div'); hlBar.className = 'bk-hlbar'; hlBar.dataset.mode = idx < 0 ? 'new' : 'edit';
  const last = localStorage.getItem(HL_LAST) || 'y';
  hlBar.innerHTML = HL_COLORS.map(([c, n]) => `<button class="hl-${c}${idx < 0 && c === last ? ' last' : ''}" data-c="${c}" aria-label="${n}色螢光筆"></button>`).join('') +
    (idx >= 0 ? '<button class="hl-del" data-del aria-label="擦掉這段重點">擦掉</button>' : '');
  // 按工具列時不要讓瀏覽器把選取取消
  hlBar.addEventListener('pointerdown', e => e.preventDefault());
  hlBar.addEventListener('mousedown', e => e.preventDefault());
  hlBar.addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    e.stopPropagation();
    const list = [...ctx.getHL(hlKey())];
    if (btn.dataset.del !== undefined) list.splice(idx, 1);
    else if (idx >= 0) list[idx] = {...list[idx], c: btn.dataset.c};
    else {
      const cur = info || selInfo(); if (!cur) return closeHLBar();
      localStorage.setItem(HL_LAST, btn.dataset.c);
      // 和同一區塊重疊的舊重點合併成一段
      let s = cur.s, e2 = cur.e;
      for (let i = list.length - 1; i >= 0; i--) {
        const h = list[i];
        if (h.r === cur.r && h.s < e2 && h.e > s) { s = Math.min(s, h.s); e2 = Math.max(e2, h.e); list.splice(i, 1); }
      }
      list.push({r: cur.r, s, e: e2, c: btn.dataset.c});
      document.getSelection().removeAllRanges();
    }
    ctx.setHL(hlKey(), list); paintHL(); closeHLBar();
  });
  document.body.appendChild(hlBar);
  const w = hlBar.offsetWidth, h = hlBar.offsetHeight;
  // 放在選取範圍下方（手機上方是系統的複製選單）；放不下就放上方
  let top = rect.bottom + 10; if (top + h > innerHeight - 8) top = rect.top - h - 10;
  hlBar.style.left = Math.max(8, Math.min(rect.left + rect.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
  hlBar.style.top = (Math.max(8, top) + scrollY) + 'px';
}
function closeHLBar() { hlBar?.remove(); hlBar = null; }
function paintHL() {
  if (mode !== 'read' || !book) return;
  const roots = hlRoots();
  document.querySelectorAll('#bkMain mark.bk-hl').forEach(m => { const p = m.parentNode; m.replaceWith(...m.childNodes); p.normalize(); });
  ctx.getHL(hlKey()).forEach((h, i) => {
    const root = roots[h.r]; if (!root) return;
    let acc = 0;
    for (const t of hlTexts(root)) {
      const a = acc, z = acc + t.length; acc = z;
      if (z <= h.s) continue; if (a >= h.e) break;
      const from = Math.max(0, h.s - a), to = Math.min(t.length, h.e - a);
      if (!t.nodeValue.slice(from, to).trim()) continue;
      const mid = t.splitText(from); mid.splitText(to - from);
      const m = document.createElement('mark'); m.className = `bk-hl hl-${h.c}`; m.dataset.i = i;
      mid.replaceWith(m); m.appendChild(mid);
    }
  });
}

// ---------- 匯出這章 PDF（2026-12-15 v2）----------
// 流程：按「匯出」→ 頂端出現進度條、先把本章圖片全部載完 → 變成「存成 PDF」按鈕，
// 使用者再按一次才呼叫 print()（iOS Safari 只接受在點擊當下呼叫列印，不能等完圖再自動叫）。
// 主畫面 App（standalone）模式 iOS 不支援列印 → 改用 Safari 開 ?bkexport=書&ch=章。
const HEAT_EMOJI = {red: '🔴', purple: '🟣', yellow: '🟡', green: '🟢', none: ''};
let pbar = null, pclosed = [], ptitle = '';
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function exportChapter() {
  if (standalone()) {
    const u = new URL(location.href); u.search = ''; u.hash = '';
    u.searchParams.set('bkexport', book.name); u.searchParams.set('ch', ch);
    window.open(u.href, '_blank');
    return ctx.toast('主畫面模式不能列印，已改用 Safari 打開這章');
  }
  enterPrintMode();
}
async function enterPrintMode() {
  if (pbar) return;
  const c = book.chapters[ch], m = meta().chapters[ch];
  closeHLBar(); closePop();
  pclosed = [...document.querySelectorAll('#bkMain details:not([open])')]; pclosed.forEach(d => d.open = true);
  ptitle = document.title;
  document.title = `${HEAT_EMOJI[m.heat]}${book.title} ${String(ch + 1).padStart(2, '0')} ${c.title}`.trim();
  document.body.classList.add('bk-printing');
  pbar = document.createElement('div'); pbar.className = 'bk-printbar';
  pbar.innerHTML = `<div class="bk-pmsg">正在準備 PDF…</div><div class="bk-pprog"><i></i></div><div class="bk-pbtns"><button class="bk-pgo" disabled>存成 PDF</button><button class="bk-pcancel">取消</button></div><small>按「存成 PDF」→ 右上角分享 → 選 GoodNotes</small>`;
  document.body.appendChild(pbar); scrollTo(0, 0);
  pbar.querySelector('.bk-pcancel').onclick = exitPrintMode;
  pbar.querySelector('.bk-pgo').onclick = () => {
    let fired = false; const bp = () => { fired = true; }; addEventListener('beforeprint', bp, {once: true});
    window.print();
    setTimeout(() => { removeEventListener('beforeprint', bp); if (fired || !pbar) return;
      pbar.querySelector('.bk-pmsg').textContent = 'Safari 沒跳出列印：按網址列的分享鈕 →「列印」也可以（版面一樣），或重新整理頁面再匯出一次';
    }, 1500);
  };
  addEventListener('afterprint', exitPrintMode);
  const imgs = [...document.querySelectorAll('#bkMain .bk-fig:not(.miss) img')];
  let done = 0;
  const tick = () => {
    if (!pbar) return;
    pbar.querySelector('.bk-pprog i').style.width = (imgs.length ? done / imgs.length * 100 : 100) + '%';
    pbar.querySelector('.bk-pmsg').textContent = done < imgs.length ? `正在準備 PDF…（圖 ${done}/${imgs.length}）` : '✓ 準備好了';
  };
  tick();
  await Promise.all(imgs.map(img => {
    img.loading = 'eager';
    const p = img.complete ? Promise.resolve() : new Promise(r => { img.addEventListener('load', r, {once: true}); img.addEventListener('error', r, {once: true}); setTimeout(r, 20000); });
    return p.then(() => { done++; tick(); });
  }));
  if (!pbar) return;
  tick(); const go = pbar.querySelector('.bk-pgo'); go.disabled = false; go.classList.add('ready');
}
function exitPrintMode() {
  removeEventListener('afterprint', exitPrintMode);
  pbar?.remove(); pbar = null;
  if (!document.body.classList.contains('bk-printing')) return;
  document.body.classList.remove('bk-printing'); document.title = ptitle;
  pclosed.forEach(d => d.open = false); pclosed = [];
}
// Safari 用 ?bkexport= 打開時：直接跳到那章並進入準備畫面
function bootExport() {
  const q = new URLSearchParams(location.search), name = q.get('bkexport'); if (!name) return;
  try { localStorage.setItem(POS_KEY, JSON.stringify({book: name, ch: +q.get('ch') || 0})); } catch {}
  history.replaceState(null, '', location.pathname);
  setTimeout(async () => { book = null; await openBooks(); if (book) enterPrintMode(); }, 1200);
}
