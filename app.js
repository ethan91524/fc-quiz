import { firebaseConfig, firebaseEnabled } from './config.js';
import * as fx from './fx.js?v=1';
import {initBooks} from './books.js?v=5';
import {addLocalDays,buildDailyPlan,classifyQuestion,daysBetween,dueIds,fcKey,localDateKey,queueBuckets,speedStats,subjectStats,updateSrs} from './learning-core.js?v=10';
import {baseOf,CLOUD_FIELDS,fromCloud,mergeStates,stripHistory,toCloud} from './sync-core.js?v=2';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const STORAGE_KEY='fc-quiz-state-v2',SESSION_KEY='fc-quiz-session-v2',SETTINGS_KEY='fc-quiz-settings',THEME_KEY='fc-quiz-theme';
const ASSET_BASE='./';
// 概念卡：只有答完題要看詳解時才用得到，所以不進開機的必要路徑（questions.json 已經 7 MB）。
// 失敗就退回 {}，讓 renderConceptCards 靜靜不渲染——概念卡載不到不該讓整題看不了詳解。
// 詳解裡有 95 處寫成 **粗體** 的 markdown（各科作者用來標重點），
// 但渲染是純 escapeHtml，線上會原樣顯示成星號。先跳脫再把 ** 轉成 <strong>：
// 順序很重要——escapeHtml 在前，所以資料裡的角括號永遠進不了 HTML。
function mdBold(s){return escapeHtml(s).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')}
let conceptData=null,conceptPending=null;
function loadConcepts(){if(conceptData)return Promise.resolve(conceptData);
 if(!conceptPending)conceptPending=fetch(`${ASSET_BASE}concepts.json`).then(r=>r.ok?r.json():{}).catch(()=>({})).then(j=>{conceptData=j;return j});
 return conceptPending}
const THEMES=['dig','dignight','room','day','paper','night','lab','ink','or','term'];
const THEME_NAMES={dig:'地層',dignight:'地層夜間',room:'判讀室',day:'日間',paper:'考卷紙',night:'深夜自習',lab:'檢驗報告',ink:'墨水屏',or:'手術房綠',term:'終端機'};
// 每次開啟隨機一句。醫學諧音梗，刻意不勵志到肉麻。
const SLOGANS=['今天「腎」下幾題？','「血」無止境。','「肌」不可失。','「胰」如反掌。','「脈」有問題，繼續。',
 '「淋」危不亂。','「瘤」得青山在。','「鉀」油！','「鈉」麼認真，一定會過。','「氧」精蓄銳，再戰一回。',
 '「酶」關係，錯了再來。','「疫」不容辭。','「腺」在不做，什麼時候做？','「疹」的假不了。','「骨」起勇氣，再來一題。',
 '「醫」鼓作氣。','「醫」路順風。','「肝」願再刷十題。','別「肺」話了，開始刷。','「胃」你加油。',
 '不「藥」放棄。','「藥」不要再來一題？','「腸」保安康，也「腸」保及格。','「皮」一下，很開心。','大「膽」假設，小心求證。',
 '「膜」急，把選項看完。','「炎」重懷疑我讀過這題。','「鈣」念很重要。','「髓」時都能刷。','「痔」在必得。'];
// 年份色：砂→石板灰的單一漸層（新→老；Ethan 嫌多彩版太花），首頁剖面、題號標籤、模擬考清單共用
const YEAR_COLORS={115:'#e6e1d3',114:'#dcd5c2',113:'#cfc8b6',112:'#c2c1b4',111:'#b5bbb3',110:'#a9b5b3',109:'#9dadb0',108:'#91a3aa',107:'#8599a3',106:'#798e9b'};
const yearColor=y=>YEAR_COLORS[y]||'#cfd6da';
const LOOK=143;
const sessionSlogan=SLOGANS[Math.floor(Math.random()*SLOGANS.length)];
const STATUS=[['new','沒做過'],['wrong','做錯過'],['flagged','已標記'],['noted','有註記'],['figure','有附圖'],['bonus','送分／複選'],['outdated','⚠ 答案依當年標準'],['updated','ℹ 指引更新']];
let questions=[],state=loadState(),session=null,timer=null,currentUser=null,firebase=null,touchStart=null;
let filters={years:new Set(),sessions:new Set(),subjects:new Set(),specialties:new Set(),statuses:new Set()};
let settings={count:20,reveal:'instant',random:true,weak:false,timed:false};
try{settings={...settings,...JSON.parse(localStorage.getItem(SETTINGS_KEY)||'{}')}}catch{}
function defaultState(){return{attempts:[],wrong:{},exams:[],conquered:{},flags:{},notes:{},noteLevels:{},highlights:{},srs:{},examDate:'',dailyCompletions:{},theme:'room'}}
function loadState(){try{const s={...defaultState(),...JSON.parse(localStorage.getItem(STORAGE_KEY)||'{}')};s.srs=stripHistory(s.srs);return s}catch{return defaultState()}}
let stateRev=0,storageWarned=false;
function saveState(){stateRev++;storeState();queueSync()}
// 存不進去時不能丟例外：會卡住作答流程，而且使用者不知道紀錄沒存到
function storeState(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(state));storageWarned=false}catch{if(!storageWarned)toast('這台的儲存空間滿了，新的紀錄存不進去。請先到帳號選單匯出備份');storageWarned=true}}
// 未完成的練習存 localStorage（2026-12-22；原本是 sessionStorage，手機把 App 收掉就整卷不見）。
// temp＝搜尋／註記這種只看一題的，不可以蓋掉還沒交的卷。
function saveSession(){if(!session||session.temp)return;if(session.submitted||sessionDone(session)){localStorage.removeItem(SESSION_KEY);return}session.savedAt=Date.now();try{localStorage.setItem(SESSION_KEY,JSON.stringify(session))}catch{}}
function answeredCount(s){return Object.keys(s.answers||{}).length}
function sessionDone(s){return !s.batch&&answeredCount(s)>=s.ids.length}
function savedSession(){try{const s=JSON.parse(localStorage.getItem(SESSION_KEY));return s?.ids?.length&&!s.submitted&&answeredCount(s)&&!sessionDone(s)&&s.ids.every(id=>qById(id))?s:null}catch{return null}}
// 離開作答畫面：進度留著，首頁可以接著做。已交卷的不動，讓「上一頁」還回得到成績。
function leaveSession(quiet){if(!session||session.submitted)return;stopTimer();commitQuestionTime();const keep=!session.temp&&answeredCount(session)&&!sessionDone(session);saveSession();if(!session.temp&&!answeredCount(session))localStorage.removeItem(SESSION_KEY);session=null;if(keep&&!quiet)toast('進度已保留，可以從首頁接著做')}
function resumeSession(){const s=savedSession();if(!s)return renderResume();s.startedAt+=Date.now()-(s.savedAt||Date.now());s.enteredAt=Date.now();session=s;showView('quizView');startTimer();renderQuestion()}
function renderResume(){const box=$('#resumeCard');if(!box)return;const s=savedSession();box.classList.toggle('hidden',!s);if(!s)return;const n=answeredCount(s);box.innerHTML=`<div><span class="lbl">還沒做完</span><b>${escapeHtml(s.title)}</b><span class="tiny">已作答 ${n}／${s.ids.length} 題${s.batch?'，尚未交卷':''}</span><i style="--w:${Math.round(n/s.ids.length*100)}%"></i></div><button class="btn solid" id="resumeGo">繼續 →</button><button class="btn" id="resumeDrop">放棄</button>`;$('#resumeGo').onclick=resumeSession;$('#resumeDrop').onclick=()=>{if(s.batch&&!confirm(`放棄「${s.title}」？已作答的 ${n} 題不會計分。`))return;localStorage.removeItem(SESSION_KEY);renderResume()}}
function escapeHtml(v=''){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
function toast(message){const el=$('#toast');el.textContent=message;el.classList.add('show');clearTimeout(el.t);el.t=setTimeout(()=>el.classList.remove('show'),2200)}
// 迴圈條件原本是 `i`，空陣列時 i 從 -1 開始且 -1 是 truthy，會一路往負數跑，
// 對陣列寫入 a[-1]、a[-2]… 直到 V8 丟 RangeError: Too many properties to enumerate。
// 2026-09-06 實際踩到：讀書計畫補題時剛好沒題可補，整個「開始今天的配額」靜靜失效。
function shuffle(a){a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function isCorrect(q,a){return Boolean(a&&q.answer.includes(a))}
function formatTime(s){return`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`}
function figureUrl(path){return`${ASSET_BASE}${path}`}
function paperLabel(q){return`${q.year}-${q.session} · ${q.subject} · ${q.number}`}
function setTheme(theme,persist=true){if(!THEMES.includes(theme))theme='room';document.documentElement.dataset.t=theme;$('.ui').dataset.t=theme;$$('[data-set]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.set===theme));document.querySelector('meta[name=theme-color]').content=getComputedStyle($('.ui')).getPropertyValue('--paper').trim();const nm=$('#themeName');if(nm)nm.textContent=THEME_NAMES[theme];const sw=$('#themeSwatch'),src=$(`[data-set="${theme}"] .sw`);if(sw&&src)sw.style.cssText=src.style.cssText;themeMenu(false);if(persist){state.theme=theme;localStorage.setItem(THEME_KEY,theme);saveState()}}
function themeMenu(open){const m=$('#themeMenu'),t=$('#themeToggle');if(!m||!t)return;const want=open===undefined?m.hidden:open;m.hidden=!want;t.setAttribute('aria-expanded',String(want))}
// 新主視覺第一次開啟時換到對應明暗的新主題；之後使用者自己選什麼就是什麼
function adoptLook(){if((state.look||0)>=LOOK)return;const old=localStorage.getItem(THEME_KEY),dark=old?['room','night','term'].includes(old):matchMedia('(prefers-color-scheme: dark)').matches;state.look=LOOK;state.theme=dark?'dignight':'dig';localStorage.setItem(THEME_KEY,state.theme);localStorage.setItem(STORAGE_KEY,JSON.stringify(state))}
async function boot(){adoptLook();setTheme(localStorage.getItem(THEME_KEY)||state.theme||'dig',false);bindEvents();try{const r=await fetch(`${ASSET_BASE}questions.json`);if(!r.ok)throw Error(`HTTP ${r.status}`);questions=await r.json();if(questions.length!==6400)throw Error(`題庫只有 ${questions.length} 題`);initFilters();renderHome();showView('homeView');registerServiceWorker();loadExams();initFirebase()}catch(e){$('#loadingView').innerHTML=`<b>題庫載入失敗</b><span class="tiny">${escapeHtml(e.message)}</span>`}}
function bindEvents(){
  $$('[data-set]').forEach(b=>b.onclick=()=>setTheme(b.dataset.set));$$('[data-go-home]').forEach(b=>b.onclick=goHome);
  const tt=$('#themeToggle');if(tt)tt.onclick=e=>{e.stopPropagation();themeMenu()};
  // 點外面或按 Esc 收起主題選單
  document.addEventListener('click',e=>{if(!e.target.closest('.switch'))themeMenu(false)});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')themeMenu(false)});
  const rs=$('#resetStatsButton');if(rs)rs.onclick=resetStats;
  const eb=$('#exportButton');if(eb)eb.onclick=exportBackup;
  const ii=$('#importInput');if(ii)ii.onchange=e=>{const f=e.target.files&&e.target.files[0];if(f)importBackup(f);e.target.value=''};
  $$('[data-select]').forEach(b=>b.onclick=()=>toggleAll(b.dataset.select));$$('[data-reveal]').forEach(b=>b.onclick=()=>{settings.reveal=b.dataset.reveal;renderControls()});$$('[data-setting]').forEach(b=>b.onclick=()=>{settings[b.dataset.setting]=!settings[b.dataset.setting];renderControls()});
  $('#countSlider').oninput=e=>{settings.count=Number(e.target.value);renderControls()};$('#startButton').onclick=startPractice;$('#mockButton').onclick=openMock;$('#wrongButton').onclick=startWrong;$('#analysisButton').onclick=renderAnalysis;$$('[data-tab]').forEach(b=>b.onclick=()=>$('#'+b.dataset.tab).click());$('#barStart').onclick=startPractice;$('#barSetup').onclick=()=>$('#homeView .side').scrollIntoView({behavior:'smooth'});watchStartBar();window.addEventListener('popstate',onPop);const keepNow=()=>{if(session&&!session.submitted&&!session.pausedAt){commitQuestionTime();saveSession()}};window.addEventListener('pagehide',keepNow);document.addEventListener('visibilitychange',()=>{if(document.hidden)keepNow()});$('#pauseButton').onclick=pauseSession;$('#pauseDialog').addEventListener('close',unpause);$('#pauseGo').onclick=()=>$('#pauseDialog').close();$('#startReviewButton').onclick=startDueReview;$('#startPlanButton').onclick=startDailyPlan;$('#examDateButton').onclick=openExamDate;$('#saveExamDate').onclick=saveExamDate;
  {const sb=$('#soundButton');if(sb){const sync=()=>{sb.setAttribute('aria-pressed',String(fx.soundOn()));sb.textContent='♪';sb.title=fx.soundOn()?'音效開':'音效關';sb.setAttribute('aria-label',sb.title)};sync();sb.onclick=()=>{fx.setSound(!fx.soundOn());sync()}}}
  $('#cardsButton').onclick=openCards;initBooks({showView,escapeHtml,toast,getHL:k=>(state.highlights||{})[k]||[],setHL:(k,v)=>{state.highlights=state.highlights||{};if(v.length)state.highlights[k]=v;else delete state.highlights[k];saveState()},label:id=>{const q=qById(id);return q?paperLabel(q):id},status:id=>{if(!qById(id))return'';const a=[...state.attempts].reverse().find(x=>x.id===id);return a?(a.correct?'ok':'no'):'new'},openQuestions:(ids,title)=>{const pool=ids.map(qById).filter(Boolean);if(!pool.length)return toast('題庫裡找不到這幾題');startSession(pool,'book',title,false)}});$('#cardSearch').oninput=e=>{cardFilter.q=e.target.value;cardFilter.limit=40;clearTimeout(cardFilter.t);cardFilter.t=setTimeout(renderCardsView,120)};
  $('#searchButton').onclick=()=>{$('#searchDialog').showModal();$('#searchInput').focus()};$('#searchInput').oninput=()=>{clearTimeout(renderSearch.t);renderSearch.t=setTimeout(renderSearch,140)};const se=$('#searchInExpl');if(se)se.onchange=renderSearch;$$('dialog [data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
  $('#accountButton').onclick=()=>$('#accountDialog').showModal();$('#googleButton').onclick=()=>authenticate('google');$('#appleButton').onclick=()=>authenticate('apple');$('#signOutButton').onclick=signOut;
  $('#exitQuiz').onclick=goHome;$('#prevButton').onclick=()=>navigate(-1);$('#nextButton').onclick=()=>nextAction();$('#submitButton').onclick=submitSession;(function(){const nav=$('#qnav'),btn=$('#qnavToggle');
 if(!nav||!btn)return;
 const apply=v=>{nav.classList.toggle('collapsed',v);btn.textContent=v?'展開':'收合';
   btn.setAttribute('aria-expanded',String(!v));localStorage.setItem('fc-qnav',v?'1':'0')};
 apply(localStorage.getItem('fc-qnav')==='1');
 btn.onclick=()=>apply(!nav.classList.contains('collapsed'));
})();
$('#flagButton').onclick=toggleFlag;$('#noteButton').onclick=openNote;$$('[data-qlevel]').forEach(b=>b.onclick=()=>quickLevel(b.dataset.qlevel));$('#saveNote').onclick=saveNote;$$('[data-level]').forEach(b=>b.onclick=()=>setNoteLevel(b.dataset.level));$('#reviewButton').onclick=()=>startReview(false);$('#reviewWrongButton').onclick=()=>startReview(true);$('#redoWrongButton').onclick=redoWrong;
  $('#installNote button').onclick=()=>{$('#installNote').remove();localStorage.setItem('fc-install-note','dismissed')};$('#closeImage').onclick=()=>$('#imageDialog').close();$('#imageDialog').onclick=e=>{if(e.target===$('#imageDialog'))e.currentTarget.close()};
  document.addEventListener('keydown',keyboard);$('#questionCard').addEventListener('touchstart',e=>{const t=e.changedTouches[0];touchStart=e.touches.length>1||e.target.closest('.ctable')?null:{x:t.screenX,y:t.screenY}},{passive:true});$('#questionCard').addEventListener('touchend',e=>{if(!touchStart)return;const t=e.changedTouches[0],dx=t.screenX-touchStart.x,dy=t.screenY-touchStart.y;touchStart=null;if(Math.abs(dx)>75&&Math.abs(dx)>2*Math.abs(dy)&&!String(getSelection()))navigate(dx>0?-1:1)},{passive:true});
}
// 預設一個都不勾：空集合＝不設限（filteredQuestions 的 any() 已是這個語意），
// 所以進來仍是全部 3,840 題，但要練單一科別時是「點 1 個」而不是「取消 36 個」。
function initFilters(){filters.years=new Set();filters.sessions=new Set();filters.subjects=new Set();filters.specialties=new Set();renderFilters()}
function chip(group,value,label,count,on=true,done=null){return`<button class="chip ${on?'on':''}${count===0?' dim':''}${done==null?'':' tile'}" aria-pressed="${on}"${done==null?'':` style="--p:${done}%"`} data-group="${group}" data-value="${escapeHtml(value)}"><i>✓</i>${escapeHtml(label)}${count==null?'':`<em>${count.toLocaleString()}</em>`}</button>`}
function renderFilters(){
  const any=(set,v)=>!set.size||set.has(v);const counts=(key,val)=>{const skip={year:'years',session:'sessions',subject:'subjects',specialty:'specialties'}[key];return questions.filter(q=>(skip==='years'||any(filters.years,q.year))&&(skip==='sessions'||any(filters.sessions,q.session))&&(skip==='subjects'||any(filters.subjects,q.subject))&&(skip==='specialties'||any(filters.specialties,q.specialty||'未分類'))&&(key==='specialty'?(q.specialty||'未分類')===val:q[key]===val)).length};
  const seen=new Set(state.attempts.map(a=>a.id)),tally=k=>{const m=new Map();for(const q of questions){const v=m.get(q[k])||{n:0,d:0};v.n++;if(seen.has(q.id))v.d++;m.set(q[k],v)}return m},byYear=tally('year'),bySpec=tally('specialty'),pct=v=>v&&v.d?Math.max(1.5,v.d/v.n*100).toFixed(1):0;
  $('#yearChips').classList.toggle('picked',filters.years.size>0);
  $('#yearChips').innerHTML=[...byYear.keys()].sort((a,b)=>b-a).map((y,i)=>{const v=byYear.get(y),on=filters.years.has(y),c=counts('year',y);return`<button class="st st${i%5}" data-group="years" data-value="${y}" aria-pressed="${on}" aria-label="${y} 年，${c} 題，做過 ${v.d} 題" style="--c:${yearColor(y)};--p:${pct(v)}%;--k:${i}"><svg viewBox="0 0 1200 16" preserveAspectRatio="none" aria-hidden="true"><path d="${WAVES[i%WAVES.length]}"/></svg><b>${y}</b><span class="st-on">✓ 已選</span><span class="st-n">${v.d?`做過 ${v.d}／`:''}${c.toLocaleString()} 題</span></button>`}).join('');
  $('#sessionChips').innerHTML=[1,2].map(v=>chip('sessions',v,`第 ${v===1?'一':'二'}次`,counts('session',v),filters.sessions.has(v))).join('');
  $('#subjectChips').innerHTML=[...new Set(questions.map(q=>q.subject))].sort((a,b)=>subjectRank(a)-subjectRank(b)).map(v=>chip('subjects',v,v,counts('subject',v),filters.subjects.has(v))).join('');
  const specialties=[...new Set(questions.map(q=>q.specialty).filter(Boolean))].sort().concat(questions.some(q=>!q.specialty)?['未分類']:[]);$('#specialtyChips').innerHTML=specialties.length?specialties.map(v=>chip('specialties',v,v,counts('specialty',v),filters.specialties.has(v),pct(bySpec.get(v)))).join(''):'<span class="tiny">尚未分類；資料補上後會自動啟用。</span>';
  $('#statusChips').innerHTML=STATUS.map(([v,l])=>chip('statuses',v,l,statusPool(v).length,filters.statuses.has(v))).join('');$$('[data-group]').forEach(b=>b.onclick=()=>toggleChip(b));updateMatch();try{renderHero()}catch(e){}
}
// 地層邊界：四種起伏輪流用
const WAVES=['M0 16V8C150 0 260 12 420 9S700 1 860 6s240 8 340 2V16Z','M0 16V5C120 12 300 13 470 6S780 3 930 10s200 1 270-3V16Z','M0 16V10C200 3 330 2 520 8s300 6 420-1 180-4 260 2V16Z','M0 16V4C90 3 240 13 400 11S640 2 800 4s280 9 400 4V16Z'];
function specialtySubjects(sp){const r=new Set();for(const q of questions)if(q.specialty===sp)r.add(q.subject);return r}
function specialtySubject(sp){const r=specialtySubjects(sp);return r.size===1?[...r][0]:null}
function toggleChip(b){const group=b.dataset.group,set=filters[group],raw=b.dataset.value,value=['years','sessions'].includes(group)?Number(raw):raw;set.has(value)?set.delete(value):set.add(value);renderFilters()}
function toggleAll(group){const prop={years:'year',sessions:'session',subjects:'subject',specialties:'specialty'}[group],values=[...new Set(questions.map(q=>q[prop]).filter(v=>v!=null))];filters[group]=filters[group].size===values.length?new Set():new Set(values);renderFilters()}
// 狀態判定集中一份：原本 statusPool 與 filteredQuestions 各寫一串三元運算子，
// 兩邊必須手動保持同步，而且結尾是「其餘都當 bonus」——多一個狀態就會靜靜地判錯。
// 2026-09-06 抽成表，順便加上「有註記」。
const STATUS_TEST={
 new:(q,ctx)=>!ctx.attempted.has(q.id),
 wrong:q=>Boolean(state.wrong[q.id]),
 flagged:q=>Boolean(state.flags[q.id]),
 noted:q=>Boolean(state.notes[q.id]||state.noteLevels?.[q.id]),
 figure:q=>q.figures.length>0,
 bonus:q=>q.answer.length>1,
 // 106–109 年寫詳解時逐題判斷：照現行指引官方答案已不成立者，summary 開頭標 ⚠️（A5）
 outdated:q=>/^⚠/.test(q.explanation?.summary||''),updated:q=>/^ℹ/.test(q.explanation?.summary||'')};
function statusCtx(){return{attempted:new Set(state.attempts.map(a=>a.id))}}
function statusPool(status){const ctx=statusCtx();return questions.filter(q=>Boolean(STATUS_TEST[status]&&STATUS_TEST[status](q,ctx)))}
function filteredQuestions(){const ctx=statusCtx();const any=(set,v)=>!set.size||set.has(v);return questions.filter(q=>any(filters.years,q.year)&&any(filters.sessions,q.session)&&any(filters.subjects,q.subject)&&any(filters.specialties,q.specialty||'未分類')&&[...filters.statuses].every(s=>Boolean(STATUS_TEST[s]&&STATUS_TEST[s](q,ctx))))}
function names(set,all,label){return set.size===all.length?'全部':set.size?([...set].join('、')):'不限'}
function emptyReason(){
 // 交集為 0 時指出是哪一組把題目篩光了，並提供一鍵修正
 // 這裡也要用「空集合＝不設限」，否則預設沒勾任何年度時會誤報是年度把題目篩光了
 const any=(set,v)=>!set.size||set.has(v);
 const base=q=>any(filters.years,q.year)&&any(filters.sessions,q.session);
 if(!questions.some(base))return['沒有選到任何年度或梯次','years'];
 const bySub=questions.filter(q=>base(q)&&any(filters.subjects,q.subject));
 if(!bySub.length)return['選到的年度／梯次底下沒有這些考卷','subjects'];
 if(filters.specialties.size){
  const want=[...filters.specialties];
  const miss=want.filter(sp=>!bySub.some(q=>q.specialty===sp));
  if(miss.length===want.length)return[`「${want[0]}」的題目不在目前選到的考卷或年度裡`,'specialties'];
 }
 if(!filters.specialties.size)return['一個科別都沒有選到','specialties'];
 if(!filters.subjects.size)return['一個考卷都沒有選到','subjects'];
 if(filters.statuses.size)return['目前的狀態條件（沒做過／做錯過…）沒有符合的題目','statuses'];
 return ['目前的條件組合沒有題目','specialties'];
}
function updateMatch(){const pool=filteredQuestions(),max=Math.max(1,pool.length);$('#matchCount').textContent=pool.length.toLocaleString();
 const hint=$('#emptyHint');
 if(hint){const on=pool.length===0;hint.hidden=!on;
  if(on){const[msg,grp]=emptyReason();
   hint.innerHTML=`<b>符合 0 題</b>　${escapeHtml(msg)}。<button type="button" data-fix="${grp}">放寬這組條件</button>`;
   const fix=hint.querySelector('[data-fix]');
   if(fix)fix.onclick=()=>{const g=fix.dataset.fix;
    if(g==='statuses')filters.statuses.clear();
    else if(g==='specialties')filters.specialties=new Set(questions.map(q=>q.specialty||'未分類'));
    else if(g==='subjects')filters.subjects=new Set(questions.map(q=>q.subject));
    else if(g==='years'){filters.years=new Set(questions.map(q=>q.year));filters.sessions=new Set(questions.map(q=>q.session))}
    renderFilters()};
  }}
$('#countSlider').max=max;renderControls()}
function renderControls(){const pool=filteredQuestions(),max=Math.max(1,pool.length);try{localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings))}catch{}$('#barCount').textContent=`符合 ${pool.length.toLocaleString()} 題`;$('#barStart').textContent=`開始 ${Math.min(settings.count,pool.length)} 題 →`;$('#barStart').disabled=!pool.length;const values=[10,20,40,80,max];$('#quickCounts').innerHTML=values.map((v,i)=>`<button data-count="${v}" class="${Math.min(settings.count,max)===v?'on':''}${pool.length&&v>max?' dim':''}">${i===4?'全部':v}</button>`).join('');$$('[data-count]').forEach(b=>b.onclick=()=>{settings.count=Math.min(Number(b.dataset.count)||20,Math.max(1,filteredQuestions().length))||Number(b.dataset.count);renderControls()});$('#countSlider').value=Math.min(settings.count,max);$('#countLabel').textContent=`${Math.min(settings.count,pool.length)} 題`;$$('[data-reveal]').forEach(b=>b.classList.toggle('on',b.dataset.reveal===settings.reveal));$$('[data-setting]').forEach(b=>b.classList.toggle('on',settings[b.dataset.setting]));const ys=[...new Set(questions.map(q=>q.year))],ss=[1,2],subs=[...new Set(questions.map(q=>q.subject))];$('#setupSummary').innerHTML=`<div><span>年度</span><b>${names(filters.years,ys,'年度')}</b></div><div><span>梯次</span><b>${names(filters.sessions,ss,'梯次')}</b></div><div><span>考卷</span><b>${names(filters.subjects,subs,'考卷')}</b></div><div><span>科別</span><b>${filters.specialties.size?`${filters.specialties.size} 科`:'不限'}</b></div><div><span>狀態</span><b>${filters.statuses.size?[...filters.statuses].map(s=>STATUS.find(x=>x[0]===s)[1]).join('、'):'不限'}</b></div><div><span>題數</span><b>${Math.min(settings.count,pool.length)} 題</b></div>`}
function renderHome(){renderFilters();renderLearningHome();renderResume();{const n=questions.filter(q=>state.wrong[q.id]&&!state.conquered[q.id]).length;$('#wrongButton').textContent=n?`錯題 ${n}`:'錯題'}if(localStorage.getItem('fc-install-note')==='dismissed')$('#installNote')?.remove()}
function renderLearningHome(){const b=queueBuckets(state.srs),cells=[['today','今天'],['tomorrow','明天'],['3','2–3 天'],['7','4–7 天'],['21','8 天以後']];$('#srsQueue').innerHTML=cells.map(([k,label])=>`<div><b>${b[k]}</b><small class="tiny">${label}</small></div>`).join('');$('#startReviewButton').disabled=!b.today;if(!state.examDate){$('#countdownDays').textContent='—';$('#countdownCopy').textContent='設定日期後自動安排每日進度';$('#homePlan').innerHTML='<p class="tiny">尚未設定考試日期。</p>';$('#startPlanButton').disabled=true;return}const p=currentPlan(),done=state.dailyCompletions[p.today];$('#countdownDays').textContent=p.remainingDays;$('#countdownCopy').textContent=`天 · 還有 ${p.unseen.toLocaleString()} 題沒做過`;$('#homePlan').innerHTML=`<div class="prow"><span class="dt">複習</span><span>今天到期</span><b class="mono">${p.review} 題</b></div><div class="prow"><span class="dt">主攻</span><span>${escapeHtml(p.weak)}</span><b class="mono">${p.attack} 題</b></div><div class="prow"><span class="dt">維持</span><span>${escapeHtml(p.strong)} 隨機</span><b class="mono">${p.maintain} 題</b></div>`;$('#startPlanButton').disabled=Boolean(done)||!p.total;$('#startPlanButton').textContent=done?'今天的配額已完成 ✓':`開始今天的 ${p.total} 題 →`;renderHero()}
function currentPlan(){return buildDailyPlan({questions,attempts:state.attempts,srs:state.srs,examDate:state.examDate})}
function renderHero(){
 const p=currentPlan(),done=state.attempts.length,seen=new Set(state.attempts.map(a=>a.id)).size,
  correct=state.attempts.filter(a=>a.correct).length,
  due=dueIds(state.srs).length;
 const set=(id,v)=>{const e=$('#'+id);if(e)e.textContent=v};
 set('heroDone',seen.toLocaleString());
 set('heroRate',done?Math.round(correct/done*100)+'%':'—');
 set('heroDue',due);
 set('heroQuota',state.examDate?p.total:'—');
 set('heroDays',state.examDate?p.remainingDays:'—');
 set('heroExamText',state.examDate?'天後考試':'設定考試日期');$('#heroExam').classList.toggle('unset',!state.examDate);
 // 標語每次開 App 抽一次就固定，不要每次重繪都換（重繪很頻繁，會閃）
 set('heroLine', sessionSlogan);
 if(done)fx.playHero($('#hero'),[[$('#heroDone'),seen],[$('#heroRate'),Math.round(correct/done*100),v=>v+'%'],[$('#heroDue'),due]]);else fx.playHero($('#hero'),[]);
 const ex=$('#heroExam'); if(ex)ex.onclick=openExamDate;
 const go=$('#heroGo');
 // 沒設考試日期（或今天配額已完成）時，退回一般練習。
 // 原本退回的是 #randomButton，那個 id 在 HTML 裡不存在，加上 ?. 之後就變成靜靜地什麼都不做——
 // 首頁最大顆的按鈕按了沒反應。2026-09-06 改指向真的存在的 #startButton。
 if(go)go.onclick=()=>{const b=$('#startPlanButton');
   if(state.examDate&&b&&!b.disabled)b.click(); else $('#startButton')?.click()};
}
// ── 考試日期 ──
// exams.json 由 tools/update_exams.py 每週從考選部抓。選過官方場次的人只記場次代號，
// 日期改了會自動跟著更新；自己填的日期 examPick 是空的，不會被動到。
let examList=null;
async function loadExams(){if(examList)return examList;try{const r=await fetch(`${ASSET_BASE}exams.json`);if(!r.ok)throw 0;const j=await r.json();examList=j.exams;examList.source=j.source}catch{return[]}followExam();return examList}
function followExam(){const e=state.examPick&&(examList||[]).find(x=>x.id===state.examPick);if(!e||e.start===state.examDate)return;const had=state.examDate;state.examDate=e.start;saveState();renderLearningHome();renderHero();if(had)toast(`${e.name}考試日期已更新為 ${examDay(e.start)}`)}
function examDay(k,short){const[y,m,d]=k.split('-').map(Number),w='日一二三四五六'[new Date(y,m-1,d).getDay()];return`${short?'':y+'/'}${m}/${d}（${w}）`}
function examReg(e){const t=localDateKey();return t<e.regStart?`報名 ${examDay(e.regStart,1)}–${examDay(e.regEnd,1)}`:t<=e.regEnd?`報名中，到 ${examDay(e.regEnd,1)} 截止`:'報名已截止'}
async function openExamDate(){const today=localDateKey();$('#examDateInput').min=addLocalDays(today,1);$('#examDateInput').value=state.examPick?'':state.examDate||'';
 const list=(await loadExams()).filter(e=>e.start>today);
 $('#examOptions').innerHTML=list.map(e=>`<button class="exam-opt" data-exam="${escapeHtml(e.id)}" aria-pressed="${state.examPick===e.id}"><span><b>${escapeHtml(e.name)}</b><span>${examDay(e.start)}${e.end!==e.start?'–'+examDay(e.end,1):''}</span><small>${examReg(e)}</small></span><em>${daysBetween(e.start,today)}<small>天後</small></em></button>`).join('')||'<p class="tiny">目前沒有已公布的場次，請先自己填日期。</p>';
 $('#examSource').classList.toggle('hidden',!list.length);if(list.length)$('#examSource a').href=examList.source;
 $('#examCustom').open=!list.length||!!(state.examDate&&!state.examPick);
 $$('[data-exam]').forEach(b=>b.onclick=()=>{const e=list.find(x=>x.id===b.dataset.exam);setExam(e.start,e.id)});
 if(!$('#examDateDialog').open)$('#examDateDialog').showModal()}
function setExam(date,pick){state.examDate=date;state.examPick=pick;saveState();$('#examDateDialog').close();renderLearningHome();renderHero();toast('讀書計畫已重算')}
function saveExamDate(){const v=$('#examDateInput').value;if(!v||v<=localDateKey())return toast('請選擇未來的日期');setExam(v,'')}

function showView(id){if(id!=='quizView'&&id!=='resultView')leaveSession();document.body.classList.toggle('quizzing',id==='quizView');document.body.dataset.view=id;$$('[data-nav]').forEach(b=>{const on=b.dataset.nav===id;b.classList.toggle('on',on);on?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current')});if(!history.state?.v)history.replaceState({v:id},'');else if(history.state.v!==id)history.pushState({v:id},'');['loadingView','homeView','quizView','resultView','analysisView','mockView','cardsView','booksView'].forEach(v=>{const el=$('#'+v);if(el)el.classList.toggle('hidden',v!==id)});window.scrollTo(0,0);
 // 進場動畫：移除再強制 reflow 才會重播（同一個元素連續切換時 class 沒變就不會觸發）
 const cur=$('#'+id);if(cur){cur.classList.remove('view-in');void cur.offsetWidth;cur.classList.add('view-in')}}
// 返回鍵／返回手勢：回到上一個畫面，而不是直接跳出 App
function onPop(e){const open=$$('dialog[open]');if(open.length){open.forEach(d=>d.close());history.pushState({v:document.body.dataset.view},'');return}
 const v=e.state?.v||'homeView',home=()=>{history.replaceState({v:'homeView'},'');leaveSession();renderHome();showView('homeView')};
 if(v==='quizView'){if(session?.review){showView('quizView');return renderQuestion()}return savedSession()?resumeSession():home()}
 if(v==='resultView')return session?.submitted?showResults():home();
 ({mockView:openMock,cardsView:openCards,analysisView:renderAnalysis,booksView:()=>$('#booksButton').click()}[v]||home)()}
// 手機：主按鈕捲出畫面時，底部才出現開始列
function watchStartBar(){const bar=$('#startBar'),vis=new Map(),els=[$('#heroGo'),$('#startButton')];const io=new IntersectionObserver(es=>{es.forEach(x=>vis.set(x.target,x.isIntersecting));bar.classList.toggle('show',!els.some(x=>vis.get(x)))},{rootMargin:'0px 0px -70px 0px'});els.forEach(x=>io.observe(x))}

function weightedSample(pool,count){const rates={};state.attempts.forEach(a=>{const k=a.specialty||a.subject;(rates[k]??={n:0,c:0}).n++;if(a.correct)rates[k].c++});const bag=pool.map(q=>({q,w:1+(rates[q.specialty||q.subject]?1-rates[q.specialty||q.subject].c/rates[q.specialty||q.subject].n:0)}));const out=[];while(bag.length&&out.length<count){let total=bag.reduce((s,x)=>s+x.w,0),r=Math.random()*total,i=0;for(;i<bag.length;i++){r-=bag[i].w;if(r<=0)break}out.push(bag.splice(Math.min(i,bag.length-1),1)[0].q)}return out}
function startPractice(){let pool=filteredQuestions();if(!pool.length)return toast('目前篩選沒有符合題目');const count=Math.min(settings.count,pool.length);pool=settings.weak?weightedSample(pool,count):settings.random?shuffle(pool).slice(0,count):pool.slice(0,count);startSession(pool,'practice','自訂練習',settings.reveal==='end')}
function startWrong(){const pool=questions.filter(q=>state.wrong[q.id]&&!state.conquered[q.id]);if(!pool.length)return toast('目前沒有待複習的錯題');startSession(shuffle(pool).slice(0,Math.min(20,pool.length)),'wrong','錯題複習',false)}
function startDueReview(){const ids=new Set(dueIds(state.srs)),pool=questions.filter(q=>ids.has(q.id));if(!pool.length)return toast('今天沒有到期題目');startSession(pool,'srs','今日間隔複習',false)}
// 2026-09-06 修：補題那一段原本只排除 review 與 attack，**沒有把已選進 maintain 的題加進 seen**，
// 所以弱／強科的未做題不夠時，補題會把剛選過的同一題再放一次——同一場配額裡出現重複題。
// 實測（只留 5 題未做的情境）：修正前 7 題只有 5 個不重複。順便拿掉 attack.includes 的線性搜尋。
function startDailyPlan(){if(!state.examDate)return openExamDate();const p=currentPlan(),review=new Set(p.reviewIds),seen=new Set(review),unseen=questions.filter(q=>!state.attempts.some(a=>a.id===q.id)&&!seen.has(q.id)),by=k=>unseen.filter(q=>(q.specialty||q.subject||'尚未分類')===k),attack=shuffle(by(p.weak)).slice(0,p.attack);attack.forEach(q=>seen.add(q.id));let maintain=shuffle(by(p.strong).filter(q=>!seen.has(q.id))).slice(0,p.maintain);maintain.forEach(q=>seen.add(q.id));const need=p.attack+p.maintain-attack.length-maintain.length;if(need>0)maintain=maintain.concat(shuffle(unseen.filter(q=>!seen.has(q.id))).slice(0,need));const pool=[...questions.filter(q=>review.has(q.id)),...attack,...maintain];if(!pool.length)return toast('今天沒有待完成題目');startSession(pool,'plan','今天的讀書計畫',false)}
// 模擬考改成完整頁面（原本是彈窗的下拉選單，看不到哪幾份做過）：
// 依年度→梯次分組列出 48 份考卷，每份直接顯示做過沒、上次幾分。
// 醫學(三)(四)(五)(六) 的順序不能靠 localeCompare——中文數字排出來是 三五六四
const SUBJECT_ORDER=['醫學(三)','醫學(四)','醫學(五)','醫學(六)'];
const subjectRank=s=>{const i=SUBJECT_ORDER.indexOf(s);return i<0?99:i};
function fillOnce(sel,values,allLabel,fmt=v=>v){const el=$(sel);if(!el||el.dataset.filled)return;
 el.innerHTML=`<option value="">${allLabel}</option>`+values.map(v=>`<option value="${v}">${fmt(v)}</option>`).join('');
 el.dataset.filled='1';el.onchange=openMock}
function openMock(){
 // exams 的 id 是 randomUUID，對不到考卷；用 startMock 寫入的 title 當鍵，取最後一次
 const done=new Map(state.exams.map(e=>[e.title,e]));
 fillOnce('#mockYear',[...new Set(questions.map(q=>q.year))].sort((a,b)=>b-a),'全部年度',v=>`${v} 年`);
 fillOnce('#mockSession',[...new Set(questions.map(q=>q.session))].sort(),'全部梯次',v=>`第 ${v===1?'一':'二'}次`);
 fillOnce('#mockSubject',[...new Set(questions.map(q=>q.subject))].sort((a,b)=>subjectRank(a)-subjectRank(b)),'全部考卷');
 const fy=$('#mockYear')?.value,fs=$('#mockSession')?.value,fb=$('#mockSubject')?.value;
 const papers=[...new Set(questions.map(q=>`${q.year}|${q.session}|${q.subject}`))]
   .map(k=>{const [year,ses,subject]=k.split('|');return{key:k,year:+year,session:+ses,subject,
     n:questions.filter(q=>q.year===+year&&q.session===+ses&&q.subject===subject).length}})
   .filter(p=>(!fy||p.year===+fy)&&(!fs||p.session===+fs)&&(!fb||p.subject===fb))
   .sort((a,b)=>b.year-a.year||b.session-a.session||subjectRank(a.subject)-subjectRank(b.subject));
 const groups=[...new Set(papers.map(p=>`${p.year}-${p.session}`))];
 $('#mockPapers').innerHTML=groups.map(g=>{const [y,s]=g.split('-');
  return`<div class="paper-group" style="--yc:${yearColor(+y)}"><div class="paper-group-head"><span class="lbl">${y} 年 第 ${s==='1'?'一':'二'}次</span></div>${
   papers.filter(p=>`${p.year}-${p.session}`===g).map(p=>{const rec=done.get(`${p.year}-${p.session} · ${p.subject}`);
    return`<div class="paper-row"><span class="paper-tag">醫師</span><b class="paper-name">${p.year}-${p.session} · 醫師二階 · ${escapeHtml(p.subject)}</b><span class="paper-meta">${p.n} 題</span>${
     rec?`<span class="paper-score">上次 ${rec.correct}/${rec.total}</span>`:'<span class="paper-score none">未作答</span>'
    }<button class="btn solid paper-go" data-mock="${p.key}">開始計時 →</button></div>`}).join('')}</div>`}).join('');
 if(!papers.length)$('#mockPapers').innerHTML='<p class="tiny">這個條件下沒有考卷。</p>';
 $$('[data-mock]').forEach(b=>b.onclick=()=>startMock(b.dataset.mock));
 showView('mockView');
}
function startMock(key){const [year,sessionNo,subject]=key.split('|'),pool=questions.filter(q=>q.year===+year&&q.session===+sessionNo&&q.subject===subject).sort((a,b)=>a.number-b.number);if(pool.length!==80)return toast(`這份試卷有 ${pool.length} 題`);startSession(pool,'mock',`${year}-${sessionNo} · ${subject}`,true)}
// 重設統計：清作答/錯題/複習/成績，但保留主題、考試日期與登入狀態（那些不是「統計」）
// ── 備份與還原 ──────────────────────────────────────────────────────────
// 所有讀書紀錄都只存在 localStorage。首頁那張安裝提示自己就寫著
// 「iOS 長期未使用仍可能清除網站資料」——真的被清掉就全沒了。
// Firebase 同步在今天之前一直是壞的（handleUser 丟例外，mergeCloud 從沒跑過），
// 所以這裡補一個不依賴任何服務的離線備份。
function exportBackup(){const blob=new Blob([JSON.stringify({app:'fc-quiz',version:2,exportedAt:new Date().toISOString(),state},null,1)],{type:'application/json'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);
 a.download=`fc-quiz-備份-${localDateKey()}.json`;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),3000);
 toast(`已匯出 ${state.attempts.length} 筆作答紀錄`)}
function importBackup(file){const r=new FileReader();
 r.onload=()=>{let data;
  try{data=JSON.parse(String(r.result))}catch{return toast('檔案不是有效的 JSON')}
  const s=data&&data.state;
  if(!s||!Array.isArray(s.attempts))return toast('這不是科內考古的備份檔');
  // 合併而不是覆蓋：同一題在兩邊都做過時，用 id+時間戳去重，兩邊的紀錄都留著。
  // resetAt 要清掉，否則「重設後再匯入」的舊紀錄會在下次同步被當成重設前的而刪除。
  const before=state.attempts.length;
  state={...mergeStates({...state,resetAt:''},{...fromCloud(s,qById,classifyQuestion),resetAt:''},null),look:LOOK,theme:state.theme};
  saveState();setTheme(state.theme,false);renderHome();
  toast(`已匯入：作答紀錄 ${before} → ${state.attempts.length} 筆`)};
 r.readAsText(file)}
function resetStats(){
 if(!confirm('確定要清除所有作答紀錄、錯題本、複習進度與模擬考成績？\n主題與考試日期會保留。此動作無法復原。'))return;
 const keep={look:LOOK,theme:state.theme,examDate:state.examDate,examPick:state.examPick,resetAt:new Date().toISOString()};
 state={...defaultState(),...keep};
 localStorage.removeItem(SESSION_KEY);session=null;
 saveState();if(currentUser)syncToCloud();
 $('#accountDialog').close();renderHome();goHome();toast('統計資料已重設');
}
function startSession(pool,mode,title,batch){leaveSession(true);const old=savedSession(),pending=old&&old.batch,temp=['search','note'].includes(mode)||Boolean(pending&&['concept','book'].includes(mode));
 if(pending&&!temp&&!confirm(`「${old.title}」還沒交卷（已作答 ${answeredCount(old)} 題）。\n開始新的練習會放棄它，確定嗎？`)){goHome();return}
 session={temp,timed:settings.timed,ids:pool.map(q=>q.id),index:0,answers:{},flags:{...state.flags},times:{},enteredAt:Date.now(),startedAt:Date.now(),mode,title,batch,submitted:false,review:false};saveSession();showView('quizView');startTimer();renderQuestion()}
function currentQuestion(){return questions.find(q=>q.id===session.ids[session.index])}function sessionQuestions(){return session.ids.map(id=>questions.find(q=>q.id===id)).filter(Boolean)}
function commitQuestionTime(){if(!session?.enteredAt)return;const q=currentQuestion();session.times[q.id]=(session.times[q.id]||0)+Math.max(0,Math.round((Date.now()-session.enteredAt)/1000));session.enteredAt=Date.now()}
function renderQuestion(){const q=currentQuestion();if(!q)return;$('#pauseButton').classList.toggle('hidden',session.review);$('#submitButton').classList.toggle('hidden',session.review);$('#timer').classList.toggle('hidden',session.review);$('#questionTimer').classList.toggle('hidden',session.review);const selected=session.answers[q.id],reveal=session.review||(!session.batch&&Boolean(selected));$('#quizTitle').textContent=session.title;$('#quizSubtitle').textContent=session.review?'逐題檢討':session.batch?'全部寫完再看':'作答後立即核對';$('#questionNumber').textContent=paperLabel(q);$('#questionCard').style.setProperty('--yc',yearColor(q.year));$('#questionStem').textContent=q.stem;$('#specialtyTag').classList.toggle('hidden',!q.specialty);$('#specialtyTag').textContent=q.specialty||'';$('#figureTag').classList.toggle('hidden',!q.figures.length);$('#flagButton').textContent=session.flags[q.id]?'⚑ 已標記':'⚑ 稍後再看';renderQuickLevels(q);$('#noteButton').textContent=state.notes[q.id]?'✎ 已有註記':'✎ 加註記';$('#questionFigures').innerHTML=q.figures.map((src,i)=>`<button class="figure-button" data-src="${escapeHtml(figureUrl(src))}"><img src="${escapeHtml(figureUrl(src))}" alt="第 ${i+1} 張題目附圖"></button>`).join('');$$('.figure-button').forEach(b=>b.onclick=()=>openImage(b.dataset.src));$('#options').innerHTML=Object.entries(q.options).map(([k,v])=>{const c=['option'];if(selected===k)c.push('selected');if(reveal&&q.answer.includes(k))c.push('correct');if(reveal&&selected===k&&!q.answer.includes(k))c.push('wrong');return`<button class="${c.join(' ')}" data-answer="${k}" ${reveal?'disabled':''}><span class="letter">${k}</span><span>${escapeHtml(v)}</span></button>`}).join('');$$('[data-answer]').forEach(b=>b.onclick=()=>selectAnswer(b.dataset.answer));fx.decorateOptions($('#options'));renderFeedback(q,reveal,selected);renderQgrid();$('#prevButton').disabled=session.index===0;$('#nextButton').textContent=session.review?(session.index===session.ids.length-1?'回成績':'下一題 →'):(session.index===session.ids.length-1?(session.batch?'交卷':'完成練習'):selected?'下一題 →':'略過 →');$('#nextButton').classList.toggle('solid',Boolean(session.review||selected));saveSession()}
function renderQgrid(){const answered=Object.keys(session.answers).length;$('#progressText').textContent=`${answered} / ${session.ids.length}`;$('#qgrid').innerHTML=session.ids.map((id,i)=>`<button class="${qgridClass(id,i)}" data-jump="${i}" aria-label="第 ${i+1} 題">${i+1}</button>`).join('');$$('[data-jump]').forEach(b=>b.onclick=()=>jump(Number(b.dataset.jump)));$('#qnav .legend').innerHTML=(session.batch&&!session.review?[['sig','已答'],['flag','標記'],['hair','未答']]:[['ok','答對'],['no','答錯'],['flag','標記']]).map(([c,l])=>`<span><b style="background:var(--${c})"></b>${l}</span>`).join('');const g=$('#qgrid'),n=g.querySelector('.n');if(n&&g.scrollWidth>g.clientWidth)g.scrollLeft+=n.getBoundingClientRect().left-g.getBoundingClientRect().left-(g.clientWidth-n.offsetWidth)/2}
function qgridClass(id,i){const a=session.answers[id],q=qById(id),shown=a&&(session.review||!session.batch),c=[shown?(isCorrect(q,a)?'ok':'ng'):a?'d':''];if(session.flags[id])c.push('f');if(i===session.index)c.push('n');return c.join(' ').trim()}
function selectAnswer(letter){if(!session||session.review)return;const q=currentQuestion();if(!q||!(letter in q.options))return;if(!session.batch&&session.answers[q.id])return;/* 詳解已經看到，不能再改答案，否則成績會虛高 */session.answers[q.id]=letter;let first=false;if(!session.batch&&!session.recorded?.[q.id]){session.recorded??={};session.recorded[q.id]=true;first=true;commitQuestionTime();recordAttempt(q,letter,session.times[q.id])}renderQuestion();if(first)fx.playReveal($('#questionCard'),isCorrect(q,letter))}
function renderFeedback(q,reveal,selected){const el=$('#feedback');if(!reveal){el.classList.add('hidden');return}const correct=isCorrect(q,selected),exp=q.explanation;let details='<p>詳解撰寫中</p>';if(exp&&typeof exp==='object'){const summary=exp.summary?`<div class="summary"><span class="lbl">考點</span><p class="pt"><span class="mk">${mdBold(exp.summary)}</span></p></div>`:'',list=`<ul class="explanation-list">${Object.keys(q.options).map(k=>`<li class="${q.answer.includes(k)?'key':''}"><b>${k}.</b> ${mdBold(exp[k]||'詳解撰寫中')}</li>`).join('')}</ul>`,guideline=exp.guideline?`<p class="guideline"><span class="lbl">依據</span>　${escapeHtml(exp.guideline)}</p>`:'';const ap=exp.approach,approach=ap&&ap.k?`<div class="approach"><span class="lbl">思路</span><dl><dt>關鍵字</dt><dd>${mdBold(ap.k)}</dd><dt>想到</dt><dd>${mdBold(ap.t||'')}</dd><dt>排除</dt><dd>${mdBold(ap.x||'')}</dd></dl></div>`:'';details=approach+summary+list+guideline}const ref=q.fc_ref?formatFcRef(q.fc_ref):'',note=state.notes[q.id]?`<p class="note-copy lv-${noteLevel(q.id)}"><b>我的註記 · ${NOTE_LEVELS.find(l=>l[0]===noteLevel(q.id))[1]}</b><br>${escapeHtml(state.notes[q.id])}</p>`:'';el.innerHTML=`<h2 class="${correct?'correct-copy':'wrong-copy'}">${correct?'答對了':'這題答錯了'}</h2><p>正確答案：<b>${q.answer.join('／')}</b></p>${q.answer_note?`<p><b>官方更正：</b>${escapeHtml(q.answer_note)}</p>`:''}${details}${renderConceptCards(q)}${ref}${note}${renderConceptLinks(q)}`;fx.decorateFeedback(el);el.querySelectorAll('details.card>summary').forEach(x=>x.addEventListener('click',()=>localStorage.setItem('fc-cards-open',x.parentElement.open?'0':'1')));el.classList.remove('hidden')
 // 概念卡還沒載到就先渲染其他部分，載完再重畫一次。載失敗時 conceptData 會是 {}，不會無限重試。
 if(!conceptData&&exp&&typeof exp==='object'&&Array.isArray(exp.concepts)&&exp.concepts.length)loadConcepts().then(()=>renderFeedback(q,reveal,selected))}
// 概念卡：資料早就有（263 張、500 題掛卡），2026-09-04 前一直沒有介面出口。
function renderConceptCards(q){const exp=q.explanation;if(!exp||typeof exp!=='object')return'';
 const ids=Array.isArray(exp.concepts)?exp.concepts:[];if(!ids.length||!conceptData)return'';
 // 先找該科自己的卡，再退到 _shared 共用池（CD vs UC 這種對照同時被兩科考到，不該複製兩份）
 const pool=conceptData[q.specialty]||{},shared=conceptData._shared||{},cards=ids.map(id=>pool[id]||shared[id]).filter(Boolean);if(!cards.length)return'';
 return`<section class="cards"><span class="lbl">概念卡</span>${cards.map(c=>renderCard(c,cardsOpen())).join('')}</section>`}
// 概念卡佔詳解約七成高度，預設收合只露標題與問題；上次展開或收合會記住
function cardsOpen(){return localStorage.getItem('fc-cards-open')==='1'}
// 卡片內文也走 mdBold：卡片和詳解一樣用 **粗體** 標重點（2026-09-06 起共 51 處），
// 只用 escapeHtml 的話線上會原樣顯示成星號——和先前詳解踩過的是同一個坑。
// data-col 是屬性值，仍用 escapeHtml，不能讓 <strong> 跑進屬性裡。
function renderCard(c,open){return`<details class="card k-${escapeHtml(c.kind||'definition')}"${open?' open':''}><summary>${cardHead(c)}</summary>${cardInner(c)}</details>`}
function cardHead(c){const en=c.en&&c.en!==c.zh?`<em>${escapeHtml(c.en)}</em>`:'';return`<h3>${escapeHtml(c.zh||'')} ${en}</h3>${c.q?`<span class="cq">${escapeHtml(c.q)}</span>`:''}`}
function cardInner(c){const body=c.body?`<p class="cbody">${mdBold(c.body)}</p>`:'',
 items=Array.isArray(c.items)&&c.items.length?`<ul class="citems">${c.items.map(i=>`<li>${mdBold(i)}</li>`).join('')}</ul>`:'',
 table=c.kind==='compare'&&Array.isArray(c.columns)&&Array.isArray(c.rows)?`<div class="ctable"><table><thead><tr>${c.columns.map(h=>`<th>${mdBold(h||'')}</th>`).join('')}</tr></thead><tbody>${c.rows.map(r=>`<tr>${r.map((cell,i)=>i?`<td data-col="${escapeHtml(c.columns[i]||'')}">${mdBold(cell)}</td>`:`<th scope="row">${mdBold(cell)}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`:'',
 secs=Array.isArray(c.sections)?c.sections.map(x=>`<section class="csec">${x.h?`<h4>${mdBold(c.kind==='flow'?String(x.h).replace(/^\s*\d+[.、]\s*/,''):x.h)}</h4>`:''}${x.p?String(x.p).split(String.fromCharCode(10)).map(t=>`<p>${mdBold(t)}</p>`).join(''):''}${x.table?`<div class="ctable"><table><thead><tr>${x.table.columns.map(h=>`<th>${mdBold(h)}</th>`).join('')}</tr></thead><tbody>${x.table.rows.map(r=>`<tr>${r.map((cell,i)=>i?`<td data-col="${escapeHtml(x.table.columns[i]||'')}">${mdBold(cell)}</td>`:`<th scope="row">${mdBold(cell)}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`:''}${x.box?`<div class="cbox">${mdBold(x.box)}</div>`:''}</section>`).join(''):'',
 note=c.note?`<p class="cnote">${mdBold(c.note)}</p>`:'',
 src=c.source?`<p class="csrc">${escapeHtml(c.source)}</p>`:'';
 return`<div class="cin">${body}${table}${secs}${items}${note}${src}</div>`}
// ── 概念卡瀏覽 ──────────────────────────────────────────────────────────
// 272 張卡本來只有「答到那 567 題其中一題」才看得到，等於整份資產沒有入口。
// 這個頁面把它們攤開來查，並且每張卡都能直接練它考過的那幾題。
// 索引以 key 去重：同一張卡可能同時放在兩科的檔案裡（例如 brown-sequard-syndrome）。
function conceptIndex(){const idx=new Map();
 for(const [sp,pool] of Object.entries(conceptData||{}))
  for(const [key,card] of Object.entries(pool||{}))
   if(!idx.has(key))idx.set(key,{key,card,home:sp,ids:[],specs:new Set()});
 questions.forEach(q=>{const ks=(q.explanation&&q.explanation.concepts)||[];
  ks.forEach(k=>{const e=idx.get(k);if(e){e.ids.push(q.id);e.specs.add(q.specialty||'未分類')}})});
 return idx}
function cardText(c){return[c.zh,c.en,c.body,c.note,(c.items||[]).join(' '),(c.columns||[]).join(' '),
 (c.rows||[]).flat().join(' ')].join(' ').toLowerCase()}
const cardFilter={spec:'',q:'',sort:'freq',limit:40};
// 每張卡的作答成績：只看每題「最後一次」作答，才反映現在的掌握度而不是歷史累積。
function cardStat(e,last){let done=0,ok=0;e.ids.forEach(id=>{const a=last.get(id);if(a){done++;if(a.correct)ok++}});
 return{done,n:e.ids.length,ok,rate:done?Math.round(ok/done*100):null}}
function lastAttempts(){const m=new Map();state.attempts.forEach(a=>m.set(a.id,a));return m}
const CARD_SORTS=[['freq','最常考'],['weak','我最弱'],['todo','還沒做']];
function openCards(){loadConcepts().then(()=>{showView('cardsView');renderCardsView();fx.playCards($('#cardsList'))})}
function renderCardsView(){const idx=conceptIndex(),all=[...idx.values()].filter(e=>e.ids.length);
 // 科別用「有掛這張卡的題目」算，比卡片放在哪個檔案更貼近使用者的心智
 const counts={};all.forEach(e=>e.specs.forEach(s=>counts[s]=(counts[s]||0)+1));
 $('#cardSpecChips').innerHTML=[`<button class="cchip ${cardFilter.spec?'':'on'}" data-spec="">全部<em>${all.length}</em></button>`]
  .concat(Object.keys(counts).sort().map(s=>`<button class="cchip ${cardFilter.spec===s?'on':''}" data-spec="${escapeHtml(s)}">${escapeHtml(s)}<em>${counts[s]}</em></button>`)).join('');
 $$('#cardSpecChips .cchip').forEach(b=>b.onclick=()=>{cardFilter.spec=b.dataset.spec;cardFilter.limit=40;renderCardsView()});
 $('#cardSorts').innerHTML=CARD_SORTS.map(([v,l])=>`<button class="${cardFilter.sort===v?'on':''}" data-sort="${v}">${l}</button>`).join('');
 $$('#cardSorts button').forEach(b=>b.onclick=()=>{cardFilter.sort=b.dataset.sort;cardFilter.limit=40;renderCardsView()});
 const last=lastAttempts();all.forEach(e=>e.stat=cardStat(e,last));
 const kw=cardFilter.q.trim().toLowerCase(),
  byName=(a,b)=>String(a.card.zh||'').localeCompare(String(b.card.zh||''),'zh-Hant'),
  // 「我最弱」把還沒做過的排到最後——沒資料不等於弱，混在一起會誤導；
  // 「還沒做」則反過來，優先列出這張卡底下還有題目沒碰過的。
  sorter={freq:(a,b)=>b.ids.length-a.ids.length||byName(a,b),
   weak:(a,b)=>(a.stat.done?0:1)-(b.stat.done?0:1)||(a.stat.rate??101)-(b.stat.rate??101)||b.stat.done-a.stat.done||byName(a,b),
   todo:(a,b)=>(b.stat.n-b.stat.done)-(a.stat.n-a.stat.done)||b.ids.length-a.ids.length||byName(a,b)}[cardFilter.sort],
  rows=all.filter(e=>(!cardFilter.spec||e.specs.has(cardFilter.spec))&&(!kw||cardText(e.card).includes(kw))).sort(sorter);
 $('#cardsCount').textContent=`${rows.length} 張${rows.length===all.length?'':` · 共 ${all.length} 張`}`;
 $('#cardsList').innerHTML=rows.length?rows.slice(0,cardFilter.limit).map(e=>{const s=e.stat,
   score=s.done?`<b class="cscore ${s.rate>=80?'good':s.rate>=60?'mid':'bad'}">${s.rate}%</b><span class="tiny">做過 ${s.done}／${s.n}</span>`
    :`<span class="tiny">還沒做過這 ${s.n} 題</span>`;
   return`<details class="card-wrap card k-${escapeHtml(e.card.kind||'definition')}" data-card="${escapeHtml(e.key)}"><summary>${cardHead(e.card)}<span class="card-meta"><span class="tiny">${[...e.specs].map(escapeHtml).join('、')} · 考過 ${e.ids.length} 題</span><span class="card-score">${score}</span></span></summary></details>`}).join('')+(rows.length>cardFilter.limit?`<button class="btn full" id="cardsMore">再顯示 ${Math.min(40,rows.length-cardFilter.limit)} 張（還有 ${rows.length-cardFilter.limit} 張）</button>`:''):'<p class="tiny">沒有符合的概念卡。換個關鍵字或選「全部」。</p>';
 const more=$('#cardsMore');if(more)more.onclick=()=>{cardFilter.limit+=40;renderCardsView()};
 // 內容點開才產生：504 張一次攤開，手機上會有 75 萬 px 高
 const fill=d=>{if(d.dataset.full)return;d.dataset.full='1';const e=idx.get(d.dataset.card);d.insertAdjacentHTML('beforeend',cardInner(e.card)+`<div class="card-foot"><button class="btn solid" data-cardkey="${escapeHtml(e.key)}">練這 ${e.ids.length} 題 →</button></div>`);fx.decorateFeedback(d);d.querySelector('[data-cardkey]').onclick=()=>practiceCard(e)};
 $$('#cardsList details').forEach(d=>d.querySelector('summary').addEventListener('click',()=>fill(d)));
 if(rows.length===1){const d=$('#cardsList details');fill(d);d.open=true}}
function practiceCard(e){const pool=e.ids.map(qById).filter(Boolean);if(!pool.length)return toast('找不到對應題目');startSession(pool,'concept',`概念卡：${e.card.zh||e.key}`,false)}
function renderConceptLinks(q){const key=fcKey(q.fc_ref);if(!key)return'';const related=questions.filter(x=>x.id!==q.id&&fcKey(x.fc_ref)===key),years=new Set([q,...related].map(x=>x.year));if(!related.length)return'';const done=new Map(state.attempts.map(a=>[a.id,a]));return`<section class="concept-links"><span class="lbl">這個考點 ${years.size} 年考過 ${related.length+1} 次</span><div class="link">${related.slice(0,8).map(x=>`<div class="lrow"><span class="stem3">${escapeHtml(paperLabel(x))}　${escapeHtml(x.stem)}</span><em>${done.has(x.id)?(done.get(x.id).correct?'你答對了':'曾答錯'):'還沒做過'}</em></div>`).join('')}</div></section>`}
function formatFcRef(ref){const volume=ref.volume||ref.book||ref['冊別']||'',chapter=ref.chapter||ref['章節']||ref.specialty||'',page=ref.page||ref['頁次']||'';return`<div class="ref"><span class="lbl">FC 原文</span><br><b>${escapeHtml(volume)} · ${escapeHtml(chapter)} · <span class="fc-page" title="長按可複製">p.${escapeHtml(page)}</span></b></div>`}
function jump(index){commitQuestionTime();session.index=index;session.enteredAt=Date.now();renderQuestion();$('#quizView').scrollIntoView()}function navigate(d){const n=session.index+d;if(n>=0&&n<session.ids.length)jump(n)}
function nextAction(fromKey){if(session.review){return session.index===session.ids.length-1?showResults():navigate(1)}if(fromKey&&!session.answers[currentQuestion().id])return toast('還沒作答；要略過請按 →');session.index===session.ids.length-1?submitSession():navigate(1)}
function toggleFlag(){const id=currentQuestion().id;session.flags[id]=!session.flags[id];state.flags[id]=session.flags[id];if(!state.flags[id])delete state.flags[id];saveState();renderQuestion()}
// 註記分三級。存成獨立的 noteLevels，不動 notes 的字串格式——舊資料才不會壞。
const NOTE_LEVELS=[['red','要命','完全不會，考前一定要回來'],['yellow','沒把握','記得但不確定'],['green','小提醒','只是補一句備忘']];
const noteLevel=id=>state.noteLevels?.[id]||'yellow';
function quickLevel(v){const q=currentQuestion();if(!q)return;if(!state.noteLevels)state.noteLevels={};const on=state.noteLevels[q.id]===v;if(on)delete state.noteLevels[q.id];else state.noteLevels[q.id]=v;saveState();renderQuickLevels(q);toast(on?'已取消標記':'已標記為「'+(NOTE_LEVELS.find(l=>l[0]===v)?.[1]||'')+'」')}
function renderQuickLevels(q){const cur=state.noteLevels?.[q.id]||'';$$('[data-qlevel]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.qlevel===cur)))}
function setNoteLevel(v){$$('[data-level]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.level===v)))}
function currentNoteLevel(){return $$('[data-level]').find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.level||'yellow'}
function openNote(){const q=currentQuestion();$('#noteTitle').textContent=paperLabel(q);$('#noteText').value=state.notes[q.id]||'';setNoteLevel(noteLevel(q.id));$('#noteDialog').showModal()}
function saveNote(){const id=currentQuestion().id,text=$('#noteText').value.trim();
 if(!state.noteLevels)state.noteLevels={};
 if(text)state.notes[id]=text;else delete state.notes[id];state.noteLevels[id]=currentNoteLevel()
 saveState();$('#noteDialog').close();renderQuestion();toast('註記已儲存')}
function submitSession(){if(!session||session.submitted)return;commitQuestionTime();const pool=sessionQuestions(),unanswered=pool.filter(q=>!session.answers[q.id]).length;if(unanswered&&!confirm(`還有 ${unanswered} 題未作答，確定交卷？\n按「取消」會帶你到第一題沒作答的題目。`))return jump(pool.findIndex(q=>!session.answers[q.id]));if(session.batch)pool.forEach(q=>{if(session.answers[q.id])recordAttempt(q,session.answers[q.id],session.times[q.id]||0)});session.submitted=true;session.elapsed=Math.round((Date.now()-session.startedAt)/1000);stopTimer();const correct=pool.filter(q=>isCorrect(q,session.answers[q.id])).length;if(session.mode==='mock'){state.exams.push({id:crypto.randomUUID(),title:session.title,date:new Date().toISOString(),score:Math.round(correct/pool.length*100),correct,total:pool.length,seconds:session.elapsed});saveState()}saveSession();showResults()}
function recordAttempt(q,selected,seconds){const a={id:q.id,selected,correct:isCorrect(q,selected),at:new Date().toISOString(),seconds,year:q.year,subject:q.subject,specialty:q.specialty,type:classifyQuestion(q)};state.attempts.push(a);const next=updateSrs(state.srs[q.id],a.correct,localDateKey(),{selected,seconds,at:a.at});if(next)state.srs[q.id]=next;if(!a.correct){state.wrong[q.id]=(state.wrong[q.id]||0)+1;delete state.conquered[q.id]}else if(next?.graduated){state.conquered[q.id]=true;delete state.wrong[q.id]}saveState()}
function showResults(){if(session.allIds)session.ids=session.allIds;const pool=sessionQuestions(),correct=pool.filter(q=>isCorrect(q,session.answers[q.id])).length,score=Math.round(correct/pool.length*100),blankN=pool.filter(q=>!session.answers[q.id]).length,wrongN=pool.length-correct-blankN;$('#reviewWrongButton').classList.toggle('hidden',correct===pool.length);$('#redoWrongButton').classList.toggle('hidden',correct===pool.length);if(session.mode==='plan'&&pool.every(q=>session.answers[q.id])){state.dailyCompletions[localDateKey()]={completedAt:new Date().toISOString(),total:pool.length};saveState()}fx.rollNumber($('#scoreNumber'),score);$('#scoreArc').style.strokeDashoffset=327-327*score/100;$('#scoreArc').classList.toggle('low',score<60);$('#passStamp').textContent=score>=60?'過 60':'未過';$('#passStamp').classList.toggle('no',score<60);$('#scoreTitle').textContent=session.mode==='plan'?'今天的配額完成 ✓':score>=80?'表現很穩，繼續保持！':score>=60?'已經接近目標，再複習一下。':'先從錯題找出弱點。';$('#scoreSummary').textContent=`答對 ${correct} 題，共 ${pool.length} 題。`;$('#resultStats').innerHTML=`<div class="hc"><b>${correct}</b><small>答對</small></div><div class="hc"><b class="gl" data-t="${wrongN}">${wrongN}</b><small>答錯</small></div><div class="hc"><b>${blankN}</b><small>未答</small></div><div class="hc"><b>${formatTime(session.elapsed||0)}</b><small>用時</small></div>`;$('#specBars').innerHTML=specBars(pool);showView('resultView');fx.playResult($('#resultView'))}
// 各科正確率長條：題數 ≥2 的科別才列，最多 6 列；最弱一科紅筆圈起來
function specBars(pool){const m=new Map();pool.forEach(q=>{const k=q.specialty||q.subject,v=m.get(k)||{n:0,c:0};v.n++;if(isCorrect(q,session.answers[q.id]))v.c++;m.set(k,v)});const rows=[...m].filter(([,v])=>v.n>=2).map(([k,v])=>[k,Math.round(v.c/v.n*100)]).sort((a,b)=>b[1]-a[1]).slice(0,6);if(rows.length<2)return'';const worst=rows[rows.length-1][1]<rows[0][1]?rows.length-1:-1;return rows.map(([k,r],i)=>`<div class="${i===worst?'worst':''}" style="--w:${Math.max(r,2)}%;--k:${i}"><span>${escapeHtml(k)}${i===worst?fx.RING2:''}</span><i></i><b>${r}%</b></div>`).join('')}
function missed(){return sessionQuestions().filter(q=>!isCorrect(q,session.answers[q.id]))}
function redoWrong(){startSession(shuffle(missed()),'wrong','重做錯題',false)}
function startReview(onlyWrong){session.allIds??=session.ids;session.ids=onlyWrong?missed().map(q=>q.id):session.allIds;session.review=true;session.index=0;session.enteredAt=Date.now();showView('quizView');renderQuestion()}function goHome(){const back=session?.mode==='book';stopTimer();leaveSession();session=null;if(back){$('#booksButton').click();return}renderHome();showView('homeView')}
function pauseSession(){if(!session||session.review)return;commitQuestionTime();saveSession();session.pausedAt=Date.now();stopTimer();document.body.classList.add('paused');$('#pauseInfo').textContent=`已作答 ${answeredCount(session)}／${session.ids.length} 題 · 用時 ${$('#timer').textContent}`;$('#pauseDialog').showModal()}
function unpause(){document.body.classList.remove('paused');if(!session?.pausedAt)return;session.startedAt+=Date.now()-session.pausedAt;session.enteredAt=Date.now();delete session.pausedAt;saveSession();startTimer()}
function startTimer(){stopTimer();const tick=()=>{if(!session)return;$('#timer').textContent=formatTime(Math.round((Date.now()-session.startedAt)/1000));const qsec=(session.times[currentQuestion().id]||0)+Math.round((Date.now()-session.enteredAt)/1000);const el=$('#questionTimer'),id=currentQuestion().id,open=session.timed&&!session.answers[id];el.textContent=open?(qsec<90?`剩 ${formatTime(90-qsec)}`:`超時 ${formatTime(qsec-90)}`):`本題 ${formatTime(qsec)}`;el.classList.toggle('late',Boolean(open&&qsec>=80));if(open&&qsec>=90&&!session.warned?.[id]){(session.warned??={})[id]=true;toast('本題已達 90 秒')}};tick();timer=setInterval(tick,1000)}function stopTimer(){clearInterval(timer);timer=null}
function keyboard(e){if(e.ctrlKey||e.metaKey||e.altKey||document.querySelector('dialog[open]'))return;if(!$('#quizView').classList.contains('hidden')&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)){const key=e.key.toLowerCase();if(['a','b','c','d','e'].includes(key)){e.preventDefault();selectAnswer(key.toUpperCase())}else if(e.key==='ArrowLeft'){e.preventDefault();navigate(-1)}else if(e.key==='ArrowRight'){e.preventDefault();navigate(1)}else if(key==='f'){e.preventDefault();toggleFlag()}else if(e.code==='Space'){e.preventDefault();nextAction(true)}}}
// 搜尋原本只看題幹與選項。詳解全部重寫成 v3 之後，機制、口訣與鑑別點都寫在詳解裡
// （「whirl sign」「膝胸位」這種字只出現在詳解），不讓它可搜等於把最有用的一層藏起來。
// 索引只在第一次用到時建，建好就快取；沒有勾選詳解時完全不碰它。
let searchIndex=null;
let qMap=null;function qById(id){if(!qMap||qMap.size!==questions.length)qMap=new Map(questions.map(q=>[q.id,q]));return qMap.get(id)}
function buildSearchIndex(){if(searchIndex)return searchIndex;
 searchIndex=questions.map(q=>{const e=q.explanation||{},parts=[q.stem,...Object.values(q.options||{})];
  for(const k of ['A','B','C','D','E','summary','guideline'])if(typeof e[k]==='string')parts.push(e[k]);
  return{q,base:(q.stem+' '+Object.values(q.options||{}).join(' ')).toLocaleLowerCase(),
   full:parts.join(' · ').toLocaleLowerCase(),raw:parts.join(' · ')}});
 return searchIndex}
// 命中處前後各留 34 字，讓使用者看得出來為什麼這題被找出來
// 命中處前後各留 34 字，讓使用者看得出來為什麼這題被找出來。
// 回傳分段而不是把標記字元塞進字串——先 escapeHtml 再組 <mark>，才不會有跳脫順序的坑。
function snippet(raw,lower,term){const i=lower.indexOf(term);if(i<0)return null;
 const s=Math.max(0,i-34),t=Math.min(raw.length,i+term.length+34);
 return{lead:s?'…':'',before:raw.slice(s,i),hit:raw.slice(i,i+term.length),
  after:raw.slice(i+term.length,t),tail:t<raw.length?'…':''}}
function markSnippet(p){return p?`${p.lead}${escapeHtml(p.before)}<mark>${escapeHtml(p.hit)}</mark>${escapeHtml(p.after)}${p.tail}`:''}
function renderSearch(){const terms=$('#searchInput').value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),term=terms[0];
 const box=$('#searchResults');
 if(!term){box.innerHTML='<p class="tiny">輸入關鍵字開始搜尋；用空格分開可以同時找兩個詞。</p>';return}
 const inExpl=$('#searchInExpl')?.checked!==false,rows=buildSearchIndex();
 const hits=rows.filter(r=>{const t=inExpl?r.full:r.base;return terms.every(w=>t.includes(w))});
 box.innerHTML=`<span class="tiny">命中 ${hits.length} 題${hits.length>100?'（只列前 100）':''}</span>`+
  hits.slice(0,100).map(r=>{const miss=terms.find(w=>!r.base.includes(w)),hitInStem=!miss,
    snip=hitInStem?'':markSnippet(snippet(r.raw,r.full,miss));
   return`<button class="lrow" data-search-id="${r.q.id}"><span><span class="stem3">${escapeHtml(r.q.stem)}</span>${snip?`<small class="hitsnip">${snip}</small>`:''}</span><em class="mono">${paperLabel(r.q)}</em></button>`}).join('');
 $$('[data-search-id]').forEach(b=>b.onclick=()=>{$('#searchDialog').close();startSession([questions.find(q=>q.id===b.dataset.searchId)],'search','搜尋結果',false)})}
function renderAnalysis(){const attempts=state.attempts,correct=attempts.filter(a=>a.correct).length,rate=attempts.length?Math.round(correct/attempts.length*100):0,speeds=speedStats(attempts,new Map(questions.map(q=>[q.id,q]))),subjects=subjectStats(attempts),speedRows=speeds.map(x=>`<div class="lrow ${x.slowButAccurate?'needs-speed':''}"><span>${x.label}${x.slowButAccurate?' · 要練速度':''}</span><em class="mono">平均 ${x.average}s　正確率 ${x.rate}%　${x.n} 題</em></div>`).join(''),subjectRows=subjects.length?subjects.map(x=>`<button class="lrow rated" style="--p:${x.rate}%" data-spec-go="${escapeHtml(x.name)}"><span>${escapeHtml(x.name)}</span><em class="mono">平均 ${x.average}s　正確率 ${x.rate}% ›</em></button>`).join(''):'<p class="tiny">完成題目後顯示。</p>';$('#analysisContent').innerHTML=`<div class="heat"><div class="metric"><b>${attempts.length}</b><span>累積作答</span></div><div class="metric"><b>${rate}%</b><span>累積正確率</span></div><div class="metric"><b>${attempts.length?Math.round(attempts.reduce((s,a)=>s+(a.seconds||0),0)/attempts.length):0}s</b><span>平均每題</span></div></div><div class="analysis-card"><span class="lbl">作答速度 · 國考目標每題 90 秒</span><div class="link">${speedRows}</div><p class="tiny">有附圖＝影像；無圖且題幹 ≥ 120 字＝長題幹；其餘＝一般。正確率 ≥ 60% 且平均超過 90 秒會標示要練速度。</p></div><div class="analysis-card"><span class="lbl">單科平均作答時間 · 最弱的先出現</span><div class="link">${subjectRows}</div></div><div class="analysis-card" id="weakCards"><span class="lbl">最弱的概念卡 · 載入中</span></div>${renderExamTrend()}${renderNoteList()}`;showView('analysisView');renderWeakCards();$$('[data-spec-go]').forEach(b=>b.onclick=()=>{const n=b.dataset.specGo,spec=questions.some(q=>q.specialty===n);Object.values(filters).forEach(s=>s.clear());(spec?filters.specialties:filters.subjects).add(n);goHome();toast(`已選好「${n}」，按開始就能練`)});
 $$('[data-note-id]').forEach(b=>b.onclick=()=>{const q=questions.find(x=>x.id===b.dataset.noteId);
  if(q)startSession([q],'note','我的註記',false)})}
// 註記本來只在答完那一題時才看得到，考前想「把我標過的東西整個看一遍」沒有地方去。
// 依重要程度排（要命→沒把握→小提醒），點一則就直接開那題。
function renderNoteList(){const ids=[...new Set([...Object.keys(state.notes||{}).filter(id=>String(state.notes[id]).trim()),...Object.keys(state.noteLevels||{})])];
 if(!ids.length)return`<div class="analysis-card"><span class="lbl">我的註記</span><p class="tiny">還沒有註記。作答時按題目上方的「要命／沒把握／小提醒」標記，或按「✎ 加註記」寫下易混淆處，這裡會集中列出。</p></div>`;
 const order={red:0,yellow:1,green:2},byId=new Map(questions.map(q=>[q.id,q]));
 const rows=ids.map(id=>({id,q:byId.get(id),lv:noteLevel(id),text:String(state.notes[id]||'')}))
  .sort((a,b)=>order[a.lv]-order[b.lv]||String(a.id).localeCompare(String(b.id)));
 const count=l=>rows.filter(r=>r.lv===l).length;
 return`<div class="analysis-card"><span class="lbl">我的註記 · 要命 ${count('red')}　沒把握 ${count('yellow')}　小提醒 ${count('green')}</span><div class="link">${
  rows.map(r=>`<button class="lrow note-row" data-note-id="${escapeHtml(r.id)}"><span><b class="ndot lv-${r.lv}"></b>${escapeHtml(r.q?paperLabel(r.q):r.id)}　${escapeHtml((r.q?.stem||'').slice(0,26))}${(r.q?.stem||'').length>26?'…':''}<small class="hitsnip">${escapeHtml(r.text.slice(0,70))}${r.text.length>70?'…':''}</small></span><em class="mono">${NOTE_LEVELS.find(l=>l[0]===r.lv)?.[1]||''}</em></button>`).join('')
 }</div></div>`}
// 模擬考成績趨勢：state.exams 只收 mode==='mock' 的整卷，本來只被模擬考列表拿去顯示
// 「上次幾分」，沒有地方看得出來到底有沒有進步——那是備考時最想知道的一件事。
function renderExamTrend(){const ex=[...(state.exams||[])].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 if(!ex.length)return`<div class="analysis-card"><span class="lbl">模擬考成績</span><p class="tiny">還沒有整卷模擬考紀錄。到「模擬考」做完一整卷並交卷後，這裡會畫出趨勢。</p></div>`;
 const avg=Math.round(ex.reduce((s,e)=>s+e.score,0)/ex.length),last=ex.at(-1),
  best=Math.max(...ex.map(e=>e.score)),
  bars=ex.slice(-16).map(e=>`<div class="ebar" title="${escapeHtml(e.title)}　${e.score}%"><b style="height:${Math.max(2,e.score)}%" class="${e.score>=60?'pass':'fail'}"></b><small>${e.score}</small></div>`).join(''),
  rows=[...ex].reverse().slice(0,8).map(e=>`<div class="lrow"><span>${escapeHtml(String(e.date).slice(0,10))}　${escapeHtml(e.title||'')}</span><em class="mono">${e.score}%　${e.correct}／${e.total}　${Math.round((e.seconds||0)/60)} 分鐘</em></div>`).join('');
 return`<div class="analysis-card"><span class="lbl">模擬考成績 · 60 分是及格線</span><div class="heat"><div class="metric"><b>${last.score}%</b><span>最近一次</span></div><div class="metric"><b>${avg}%</b><span>平均</span></div><div class="metric"><b>${best}%</b><span>最佳</span></div></div><div class="ebars">${bars}</div><div class="link">${rows}</div></div>`}
// 概念卡層級的弱點：科別太粗（一科上百題），單題又太細。概念卡剛好是「一個考點」的粒度，
// 而且點下去就有整理好的卡可以讀——比只告訴使用者「你某科很弱」有用。
function renderWeakCards(){const box=$('#weakCards');if(!box)return;
 loadConcepts().then(()=>{const last=lastAttempts(),
  rows=[...conceptIndex().values()].filter(e=>e.ids.length).map(e=>({e,s:cardStat(e,last)}))
   .filter(x=>x.s.done>=3&&x.s.rate<100).sort((a,b)=>a.s.rate-b.s.rate||b.s.done-a.s.done).slice(0,8);
  box.innerHTML=`<span class="lbl">最弱的概念卡 · 至少做過 3 題才列入</span>`+(rows.length
   ?`<div class="link">${rows.map(({e,s})=>`<button class="lrow" data-weak="${escapeHtml(e.card.zh||'')}"><span>${escapeHtml(e.card.zh||e.key)}</span><em class="mono">正確率 ${s.rate}%　做過 ${s.done}／${s.n} ›</em></button>`).join('')}</div><p class="tiny">點一列就能讀那張卡，並用「練這 N 題」重做。</p>`
   :'<p class="tiny">還沒有任何概念卡累積到 3 題作答。</p>');$$('[data-weak]').forEach(b=>b.onclick=()=>{cardFilter.q=b.dataset.weak.toLowerCase();cardFilter.spec='';$('#cardSearch').value=b.dataset.weak;openCards()})})}
function openImage(src){$('#largeImage').src=src;$('#imageDialog').showModal()}
function registerServiceWorker(){if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{})}
async function initFirebase(){ $('#firebaseNotice').textContent=firebaseEnabled?'用 Google 或 Apple 登入，主題與進度會跨裝置同步。':'Firebase 尚未設定，目前使用訪客模式。';if(!firebaseEnabled){['#googleButton','#appleButton'].forEach(k=>{const b=$(k);if(b)b.disabled=true});return}try{const [{initializeApp},{getAuth,onAuthStateChanged,GoogleAuthProvider,OAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,signOut:fbSignOut},{getFirestore,doc,runTransaction,deleteField}]=await Promise.all([import('https://www.gstatic.com/firebasejs/10.13.1/firebase-app.js'),import('https://www.gstatic.com/firebasejs/10.13.1/firebase-auth.js'),import('https://www.gstatic.com/firebasejs/10.13.1/firebase-firestore.js')]);const app=initializeApp(firebaseConfig),auth=getAuth(app),db=getFirestore(app);firebase={auth,db,doc,runTransaction,deleteField,GoogleAuthProvider,OAuthProvider,signInWithPopup,signInWithRedirect,fbSignOut};onAuthStateChanged(auth,handleUser);getRedirectResult(auth).catch(()=>{})}catch(e){$('#authMessage').textContent='Firebase 初始化失敗：'+(e&&(e.code||e.message)||'未知錯誤');console.error('[firebase init]',e)}}
// 2026-09-06 修：這裡本來還去抓 #signInButton／#signUpButton，但登入介面早就換成
// Google／Apple 兩顆（class="signin-btn"），那兩個 id 在 HTML 裡根本不存在。
// $() 回 null → .classList 直接丟例外，而且是在 mergeCloud() 之前——
// 所以每次 onAuthStateChanged 都噴一個 uncaught promise，**登入後的雲端合併從來沒跑過**。
// console 看起來只是紅字，實際上跨裝置同步是壞的。
async function handleUser(user){currentUser=user;
 $('#accountButton').textContent=user?user.email:'訪客';
 $('#signOutButton').classList.toggle('hidden',!user);
 $$('.signin-btn').forEach(b=>b.classList.toggle('hidden',!!user));
 if(user)await syncToCloud()}
async function authenticate(kind){
 if(!firebase)return;
 const msg=$('#authMessage'); if(msg)msg.textContent='';
 let provider;
 if(kind==='google'){provider=new firebase.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'})}
 else{provider=new firebase.OAuthProvider('apple.com');provider.addScope('email');provider.addScope('name')}
 try{
  await firebase.signInWithPopup(firebase.auth,provider);
  $('#accountDialog').close();
 }catch(e){
  // iPad Safari 常擋彈出視窗；改用整頁轉址，回來後由 getRedirectResult 收尾
  if(['auth/popup-blocked','auth/popup-closed-by-user','auth/cancelled-popup-request','auth/operation-not-supported-in-this-environment'].includes(e.code)){
   try{ await firebase.signInWithRedirect(firebase.auth,provider); return }catch(e2){ if(msg)msg.textContent=authError(e2) }
  }else if(msg) msg.textContent=authError(e);
 }
}
function authError(e){
 const c=e&&e.code||'';
 if(c==='auth/unauthorized-domain')return '這個網域還沒加進 Firebase 的授權清單（Authentication → Settings → 已授權網域）。';
 if(c==='auth/operation-not-allowed')return '這個登入方式在 Firebase 尚未啟用。';
 if(c==='auth/account-exists-with-different-credential')return '這個 Email 已用另一種方式登入過，請改用原本那種。';
 return c||'登入失敗';
}
async function signOut(){if(firebase)await firebase.fbSignOut(firebase.auth);$('#accountDialog').close()}
// 雲端同步：每次都在同一個交易裡「讀雲端 → 合併 → 寫回」，合併規則在 sync-core.js。
// 讀不到就不寫，所以不會用這台的紀錄蓋掉雲端；連續作答合併成一次，切到背景時立刻送出。
const BASE_KEY='fc-sync-base';
let cloudReady='',cloudBusy=false,syncTimer=0,syncWarned=false;
function queueSync(ms=4000){if(!currentUser||!firebase)return;clearTimeout(syncTimer);syncTimer=setTimeout(syncToCloud,ms)}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&syncTimer)syncToCloud()});
function syncBase(uid){try{const b=JSON.parse(localStorage.getItem(BASE_KEY)||'null');return b&&b.uid===uid?b.base:null}catch{return null}}
async function syncToCloud(){
 clearTimeout(syncTimer);syncTimer=0;if(!currentUser||!firebase)return;if(cloudBusy)return queueSync();
 cloudBusy=true;const uid=currentUser.uid,rev=stateRev,start=JSON.parse(JSON.stringify(state)),base=syncBase(uid);let again=0;
 try{
  const ref=firebase.doc(firebase.db,'users',uid);
  const merged=await firebase.runTransaction(firebase.db,async t=>{const snap=await t.get(ref),m=snap.exists()?mergeStates(start,fromCloud(snap.data(),qById,classifyQuestion),base):start;
   // attempts、srs 是舊格式欄位，內容已併入 attemptsV2、srsV2
   t.set(ref,{...toCloud(m,qById),attempts:firebase.deleteField(),srs:firebase.deleteField()},{mergeFields:[...CLOUD_FIELDS,'attempts','srs']});return m});
  if(currentUser?.uid!==uid)return;
  // 交易途中可能又答了題：以出發時的樣子為 base，把途中的變更疊上去
  if(stateRev===rev)state=merged;else{state=mergeStates(state,merged,baseOf(start));again=4000}
  storeState();try{localStorage.setItem(BASE_KEY,JSON.stringify({uid,base:baseOf(merged)}))}catch{localStorage.removeItem(BASE_KEY)}
  followExam();if(cloudReady!==uid){cloudReady=uid;setTheme(state.theme,false);renderHome()}
  syncWarned=false}
 catch(e){console.warn('sync',e);if(!syncWarned)toast('雲端同步失敗，紀錄先存在這台，稍後再試');syncWarned=true;again=30000}
 finally{cloudBusy=false;if(again)queueSync(again)}}
function dedupe(a,key){const s=new Set;return a.filter(x=>{const k=key(x);if(s.has(k))return false;s.add(k);return true})}
boot();
