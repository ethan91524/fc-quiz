// 雲端同步的合併規則與存檔格式。純函式、不碰 DOM 與網路，方便單獨測試。
//
// base＝這台上次成功同步後的樣子。有 base 才分得出「我刪掉了」和「我從來沒有過」；
// 舊做法是兩邊聯集，刪掉的筆記、旗標、已攻克的錯題換台登入就會跑回來。
const EDITED = ['flags', 'notes', 'noteLevels', 'highlights'];
const DERIVED = ['wrong', 'conquered', 'srs'];
// attemptsV2、srsV2 是整包 JSON 字串而不是陣列／物件：Firestore 每份文件除了 1 MB，
// 還限制 40,000 個索引項，每個陣列元素、每個子欄位都算，題庫做完一輪就會超過。
export const CLOUD_FIELDS = ['attemptsV2', 'srsV2', 'exams', ...EDITED, 'wrong', 'conquered', 'dailyCompletions', 'examDate', 'examPick', 'theme', 'look', 'resetAt', 'updatedAt'];

// Firestore 回傳的物件鍵序和寫入時不同，比較前要排序
const stable = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(y => [y, x[y]])) : x);
const same = (a, b) => stable(a) === stable(b);
const clean = v => JSON.parse(JSON.stringify(v));

// 一筆作答 150 位元組 → 約 30：年度、科別、題型都查得到，不必每筆重存。
// 題庫查不到、或有任何欄位還原不了的，照原樣存物件。
export function packAttempt(a, qById) {
  const s = [a.id, a.selected, a.correct ? 1 : 0, Date.parse(a.at).toString(36), a.seconds, ...(a.guess ? ['g'] : [])].join('|');
  const b = qById(a.id) && unpackAttempt(s, qById);
  return b && ['id', 'selected', 'correct', 'at', 'seconds', 'guess'].every(k => a[k] === b[k]) ? s : clean(a);
}
export function unpackAttempt(s, qById, typeOf) {
  if (typeof s !== 'string') return s;
  const [id, selected, ok, at, seconds, g] = s.split('|'), q = qById(id) || {};
  const time = new Date(parseInt(at, 36));
  return { id, selected, correct: ok === '1', at: isNaN(time) ? '' : time.toISOString(), seconds: Number(seconds), year: q.year, subject: q.subject, specialty: q.specialty, ...(typeOf && q.id ? { type: typeOf(q) } : {}), ...(g === 'g' ? { guess: true } : {}) };
}

const packSrs = r => {
  const s = [r.stage, r.due, r.streak, ...(r.graduated ? [r.graduatedAt || ''] : [])].join('|');
  return same(unpackSrs(s), r) ? s : r;
};
const unpackSrs = s => {
  if (typeof s !== 'string') return s;
  const [stage, due, streak, at] = s.split('|');
  return { stage: Number(stage), due, streak: Number(streak), ...(at === undefined ? {} : { graduated: true, graduatedAt: at }) };
};
const mapValues = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));

export function stripHistory(srs) {
  return Object.fromEntries(Object.entries(srs || {}).filter(([, r]) => r).map(([id, { history, ...r }]) => [id, r]));
}

export function toCloud(state, qById) {
  return clean({
    attemptsV2: JSON.stringify(state.attempts.map(a => packAttempt(a, qById))),
    srsV2: JSON.stringify(mapValues(stripHistory(state.srs), packSrs)), exams: state.exams || [],
    ...Object.fromEntries([...EDITED, 'wrong', 'conquered', 'dailyCompletions'].map(k => [k, state[k] || {}])),
    examDate: state.examDate || '', examPick: state.examPick || '', theme: state.theme || '', look: state.look || 0, resetAt: state.resetAt || '',
    updatedAt: new Date().toISOString(),
  });
}

export function fromCloud(cloud, qById, typeOf) {
  // 解不開就讓它丟例外：同步會停下、不寫入，雲端原樣保留
  const { attemptsV2, srsV2, ...c } = cloud || {};
  return { ...c, srs: { ...(c.srs || {}), ...mapValues(JSON.parse(srsV2 || '{}'), unpackSrs) }, attempts: [...JSON.parse(attemptsV2 || '[]').map(s => unpackAttempt(s, qById, typeOf)), ...(c.attempts || [])] };
}

export function baseOf(state) {
  return clean({ ...Object.fromEntries(EDITED.map(k => [k, state[k] || {}])), examDate: state.examDate || '', examPick: state.examPick || '', theme: state.theme || '', resetAt: state.resetAt || '' });
}

const uniq = (list, key) => { const seen = new Set; return list.filter(x => { const k = key(x); return !seen.has(k) && seen.add(k); }); };
const byTime = f => (a, b) => (a[f] || '') < (b[f] || '') ? -1 : (a[f] || '') > (b[f] || '') ? 1 : 0;
const latest = list => { const m = new Map; for (const a of list) if (!m.has(a.id) || (a.at || '') >= (m.get(a.id).at || '')) m.set(a.id, a); return m; };

function mergeEdited(field, l = {}, c = {}, b) {
  const out = {};
  for (const id of new Set([...Object.keys(l), ...Object.keys(c)])) {
    const x = l[id], y = c[id], z = b?.[id];
    let v;
    if (same(x, y)) v = x;
    else if (b && same(x, z)) v = y;          // 只有另一台改過（含刪除）
    else if (b && same(y, z)) v = x;          // 只有這台改過（含刪除）
    else if (x === undefined || y === undefined) v = x ?? y;   // 一邊刪、一邊改：留著改過的
    else if (field === 'notes') v = x.includes(y) ? x : y.includes(x) ? y : `${x}\n${y}`;  // 兩邊都寫了：都留
    else v = x;
    if (v !== undefined) out[id] = v;
  }
  return out;
}

// l＝這台、c＝雲端（已經過 fromCloud）、b＝上次同步的樣子（沒有就 null）
export function mergeStates(l, c, b) {
  const scalar = (k, fallback) => b ? (same(l[k] || '', b[k] || '') ? c[k] ?? l[k] : l[k]) : fallback;
  const resetAt = scalar('resetAt', [l.resetAt || '', c.resetAt || ''].sort()[1]) || '';
  const attempts = uniq([...(l.attempts || []), ...(c.attempts || [])], a => a.id + '|' + a.at).filter(a => !resetAt || (a.at || '') > resetAt).sort(byTime('at'));
  const exams = uniq([...(l.exams || []), ...(c.exams || [])], e => e.id).filter(e => !resetAt || (e.date || '') > resetAt).sort(byTime('date'));
  const out = { ...l, attempts, exams, resetAt, examDate: scalar('examDate', c.examDate || l.examDate) || '', examPick: scalar('examPick', c.examDate ? c.examPick : l.examPick) || '' };
  // 舊版雲端的主題不算數，否則改版後的新外觀會被蓋回去
  if ((c.look || 0) >= (l.look || 0)) { out.theme = scalar('theme', c.theme || l.theme) || l.theme; out.look = c.look || l.look; }
  for (const k of EDITED) out[k] = mergeEdited(k, l[k], c[k], b?.[k]);

  // 錯題、攻克、複習排程都是作答的結果：每題採用「最後作答較新」那一邊的整組狀態
  const la = latest(l.attempts || []), ca = latest(c.attempts || []), last = latest(attempts);
  const wrong = {}, conquered = {}, srs = {};
  const ids = new Set([l, c].flatMap(s => DERIVED.flatMap(k => Object.keys(s[k] || {}))));
  for (const id of ids) {
    const x = la.get(id)?.at || '', y = ca.get(id)?.at || '', a = last.get(id);
    const older = s => (s.resetAt || '') < resetAt;
    if (!a && resetAt && (older(l) || older(c))) continue;
    const has = s => DERIVED.some(k => s[k]?.[id]);
    const s = x > y ? l : y > x ? c : has(l) ? l : c;
    if (s.wrong?.[id]) wrong[id] = s.wrong[id];
    if (s.conquered?.[id]) conquered[id] = true;
    if (s.srs?.[id]) { const { history, ...r } = s.srs[id]; srs[id] = r; }
    // 舊雲端刪不掉鍵，會留下「錯題又已攻克」的矛盾，用最後一次作答判定
    if (a && !a.correct) { delete conquered[id]; if (srs[id]?.graduated) { delete srs[id].graduated; delete srs[id].graduatedAt; } }
    else if (wrong[id] && conquered[id]) delete wrong[id];
  }
  const days = { ...(c.dailyCompletions || {}), ...(l.dailyCompletions || {}) };
  const dailyCompletions = Object.fromEntries(Object.entries(days).filter(([, d]) => !resetAt || (d?.completedAt || '') > resetAt));
  return { ...out, wrong, conquered, srs, dailyCompletions };
}
