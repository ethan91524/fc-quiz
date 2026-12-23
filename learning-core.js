export const SRS_INTERVALS=[1,3,7,21],SPEED_TARGET=90;
export function localDateKey(value=new Date()){const d=value instanceof Date?value:new Date(value);return`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
export function addLocalDays(key,days){const[y,m,d]=key.split('-').map(Number);return localDateKey(new Date(y,m-1,d+days))}
export function daysBetween(a,b){const p=s=>s.split('-').map(Number),x=p(a),y=p(b);return Math.round((Date.UTC(x[0],x[1]-1,x[2])-Date.UTC(y[0],y[1]-1,y[2]))/86400000)}
// 不留 history：作答紀錄裡都有，重存一份會讓手機的儲存空間提早爆掉
export function updateSrs(record,correct,today=localDateKey()){const old=record||{stage:0,due:today,streak:0};if(!correct)return{stage:1,due:addLocalDays(today,1),streak:0};if(!record)return null;if(old.stage===21&&old.streak>=1)return{...old,graduated:true,graduatedAt:today,streak:old.streak+1};const i=Math.max(0,SRS_INTERVALS.indexOf(old.stage)),stage=SRS_INTERVALS[Math.min(i+1,3)];return{stage,due:addLocalDays(today,stage),streak:old.streak+1}}
// 桶子用「區間」不是「剛好等於」：due 是 today+stage，所以剛排進去時 d 正好是 1/3/7/21，
// 但每過一天 d 就少 1——原本只收 d===3/7/21，等於 d 是 2、4、5、6、8…20 的題目
// 完全不會出現在任何桶子裡，佇列面板在大多數日子都少報。2026-09-06 改成互斥區間，
// 0–21 天全覆蓋（due 最遠就是 today+21，不會超出）。
export function queueBuckets(srs,today=localDateKey()){const b={today:0,tomorrow:0,3:0,7:0,21:0};Object.values(srs||{}).filter(r=>r&&!r.graduated).forEach(r=>{const d=daysBetween(r.due,today);if(d<=0)b.today++;else if(d===1)b.tomorrow++;else if(d<=3)b[3]++;else if(d<=7)b[7]++;else b[21]++});return b}
export function dueIds(srs,today=localDateKey()){return Object.entries(srs||{}).filter(([,r])=>r&&!r.graduated&&daysBetween(r.due,today)<=0).map(([id])=>id)}
export function classifyQuestion(q){return q.figures?.length?'image':(q.stem||'').length>=120?'long':'general'}
export const TYPE_LABELS={image:'影像判讀題',long:'長題幹臨床情境',general:'一般題'};
export function speedStats(attempts,qmap){const g={image:{n:0,c:0,s:0},long:{n:0,c:0,s:0},general:{n:0,c:0,s:0}};(attempts||[]).forEach(a=>{const q=qmap.get(a.id);if(!q)return;const x=g[classifyQuestion(q)];x.n++;x.c+=a.correct?1:0;x.s+=Number(a.seconds)||0});return Object.entries(g).map(([type,x])=>({type,label:TYPE_LABELS[type],n:x.n,average:x.n?Math.round(x.s/x.n):0,rate:x.n?Math.round(x.c/x.n*100):0,slowButAccurate:x.n>0&&x.s/x.n>SPEED_TARGET&&x.c/x.n>=.6}))}
export function subjectStats(attempts){const g={};(attempts||[]).forEach(a=>{const k=a.specialty||a.subject||'尚未分類';g[k]??={n:0,c:0,s:0};g[k].n++;g[k].c+=a.correct?1:0;g[k].s+=Number(a.seconds)||0});return Object.entries(g).map(([name,x])=>({name,n:x.n,rate:Math.round(x.c/x.n*100),average:Math.round(x.s/x.n)})).sort((a,b)=>a.rate-b.rate||b.n-a.n)}
export function buildDailyPlan({questions,attempts,srs,examDate,today=localDateKey()}){const seen=new Set((attempts||[]).map(a=>a.id)),unseen=questions.filter(q=>!seen.has(q.id)),remainingDays=Math.max(1,daysBetween(examDate,today)),daily=Math.min(80,Math.max(10,Math.ceil(unseen.length/remainingDays))),reviewIds=dueIds(srs,today),slots=Math.max(0,daily-reviewIds.length),stats=subjectStats(attempts),attack=Math.ceil(slots*.6);return{today,examDate,remainingDays,unseen:unseen.length,daily,total:reviewIds.length+slots,review:reviewIds.length,reviewIds,attack,maintain:slots-attack,weak:stats[0]?.name||'尚未有作答資料',strong:stats.at(-1)?.name||'綜合科目'}}
export function fcKey(ref){return ref?JSON.stringify([ref.volume||ref.book||ref['冊別']||'',ref.chapter||ref['章節']||ref.specialty||'',ref.page||ref['頁次']||'']):null}
// 每科做過幾題（不重複）與正確率（含重做，和分析頁同一種算法）
export function specialtyProgress(questions,attempts){const g=new Map(),spec=new Map(),seen=new Set();for(const q of questions){const k=q.specialty||'未分類';spec.set(q.id,k);if(!g.has(k))g.set(k,{name:k,total:0,done:0,n:0,c:0});g.get(k).total++}
 for(const a of attempts||[]){const x=g.get(spec.get(a.id));if(!x)continue;x.n++;if(a.correct)x.c++;if(!seen.has(a.id)){seen.add(a.id);x.done++}}
 return[...g.values()].map(x=>({...x,rate:x.n?Math.round(x.c/x.n*100):null}))}
export const WEAK_MIN=20;
export function weakest(progress){return progress.filter(x=>x.done>=WEAK_MIN&&x.rate<100).sort((a,b)=>a.rate-b.rate||b.done-a.done)}
// 依可用時間排今天的內容：先複習到期的，再補最弱一科，剩下給沒做過的新題。每題以 90 秒估。
// 某一類不夠就讓給其他類，所以題庫還有題時一定排得滿。
export function buildTimedPlan({questions,attempts,srs,minutes,today=localDateKey()}){
 const total=Math.round(minutes*60/SPEED_TARGET),last=new Map();for(const a of attempts||[])last.set(a.id,a);
 const known=new Set(questions.map(q=>q.id)),due=dueIds(srs,today).filter(id=>known.has(id)).sort((a,b)=>srs[a].due<srs[b].due?-1:srs[a].due>srs[b].due?1:0),dueSet=new Set(due);
 const w=weakest(specialtyProgress(questions,attempts))[0]||null,rest=questions.filter(q=>!dueSet.has(q.id));
 const inWeak=w?rest.filter(q=>(q.specialty||'未分類')===w.name):[];
 const pools={review:due,weak:[...inWeak.filter(q=>!last.has(q.id)),...inWeak.filter(q=>last.has(q.id)&&!last.get(q.id).correct)].map(q=>q.id),fresh:rest.filter(q=>!last.has(q.id)&&(!w||(q.specialty||'未分類')!==w.name)).map(q=>q.id)};
 const n={review:Math.min(due.length,Math.ceil(total*.55))};n.weak=Math.min(pools.weak.length,Math.ceil((total-n.review)*.6));n.fresh=Math.min(pools.fresh.length,total-n.review-n.weak);
 for(const k of['review','weak'])n[k]+=Math.min(pools[k].length-n[k],total-n.review-n.weak-n.fresh);
 return{minutes,counts:n,pools,weak:w,total:n.review+n.weak+n.fresh}}
