/**
 * 개찰알림 서버 (Google Apps Script)
 *
 * 하는 일
 *  - 앱(github.io)의 요청 처리: 입찰공고 검색, 감시 목록, 설정(확인 간격 등), 결과 목록, 업체별 순위
 *  - 정해진 간격마다 나라장터 개찰결과를 확인해 감시 공고·키워드·기관에 맞으면
 *    결과를 저장하고 Gmail·텔레그램으로 알림 (위젯과 앱은 저장된 결과를 읽음)
 *
 * 처음 설정: README.md 의 순서대로
 *  1) 스크립트 속성 G2B_KEY = 공공데이터포털 서비스키
 *  2) 배포 → 새 배포 → 웹 앱 (실행: 나, 액세스: 모든 사용자)
 *  3) setup 실행 → 실행 기록에 나온 "앱 연결 링크"를 휴대폰에서 열기
 */

const APP_URL = 'https://friese8807.github.io/g2b/';
const TZ = 'Asia/Seoul';
const SCRS = 'https://apis.data.go.kr/1230000/as/ScsbidInfoService/';
// 입찰공고정보서비스는 2026-11 개편으로 이름 끝에 02가 붙었다(옛 주소는 2027-02 초까지 유지). 되는 쪽을 기억해 쓴다
const BID_APIS = [
  { base: 'https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/', suffix: '02' },
  { base: 'https://apis.data.go.kr/1230000/ad/BidPublicInfoService/', suffix: '' },
];
const P = PropertiesService.getScriptProperties();
const DEFAULTS = {
  interval: 1, startHour: 8, endHour: 20, weekends: false, kinds: ['Servc'],
  // 개찰결과 알림 대상: ★감시 공고 + 우리 회사가 참여한 개찰 + 동종업체가 참여한 개찰 (2026-11-16 사용자 지정)
  myCompanies: ['올포랜드', '엘티메트릭'],
  rivals: ['UST21', '유에스티21', '해양정보기술', '그린블루', '지오스토리', '파이텍'],
  keywords: [], institutions: [], exclude: [],
  // 관심 없음: 동종업체만 참여한 개찰 중 사업명에 이 단어가 있거나(exclude) 이 기관(excludeOrgs)이면 알리지 않는다
  excludeOrgs: [],
  myName: '올포랜드', myBizno: '', mail: true, email: '', telegram: true,
};
// 예전 설정(키워드 감시)에서 넘어올 때 한 번: 키워드 알림은 쓰지 않는다
const RULE_VER = '2';
// 사용자정보서비스: 조달업체 기본정보(업체명→사업자번호)·부정당제재업체 조회
const USR = 'https://apis.data.go.kr/1230000/ao/UsrInfoService02/';
const KIND_NM = { Servc: '용역', Thng: '물품', Cnstwk: '공사', Frgcpt: '외자' };

// ════════════════════════ 앱 요청 처리 ════════════════════════

/* 속도(2026-12, 올포오션과 같은 방법): Utilities.formatDate 는 부를 때마다 구글 서버를 거쳐 느리다(목록 수백 줄이면 수십 초).
   1990년 이후 한국 시각은 늘 UTC+9 라 계산으로 바로 만들고, 그 전(시트의 '시각만' 칸 = 1899-12-30)이나 처음 보는 형식은 Utilities 로 하고 결과를 기억한다 */
var kstF0_ = {};
function kstFmt_(d, f) {
  var t = (d instanceof Date ? d : new Date(d)).getTime();
  if (t > 6.3e11) {
    var z = new Date(t + 324e5), x = z.toISOString(), Y = x.slice(0, 4), M = x.slice(5, 7), D = x.slice(8, 10), h = x.slice(11, 13), m = x.slice(14, 16), s = x.slice(17, 19);
    switch (f) {
      case 'yyyy-MM-dd': return Y + '-' + M + '-' + D;
      case 'yyyyMMdd': return Y + M + D;
      case 'yyyyMMddHHmm': return Y + M + D + h + m;
      case 'yyyy-MM-dd HH:mm': return Y + '-' + M + '-' + D + ' ' + h + ':' + m;
      case 'yyyy-MM-dd HH:mm:ss': return Y + '-' + M + '-' + D + ' ' + h + ':' + m + ':' + s;
      case "yyyy-MM-dd'T'HH:mm": return Y + '-' + M + '-' + D + 'T' + h + ':' + m;
      case "yyyy-MM-dd'T'HH:mm:ss": return Y + '-' + M + '-' + D + 'T' + h + ':' + m + ':' + s;
      case 'MM/dd HH:mm': return M + '/' + D + ' ' + h + ':' + m;
      case 'MM-dd HH:mm': return M + '-' + D + ' ' + h + ':' + m;
      case 'HH:mm': return h + ':' + m;
      case 'HH:mm:ss': return h + ':' + m + ':' + s;
      case 'H': return String(+h);
      case 'u': return String(z.getUTCDay() || 7);
    }
  }
  var k = f + '|' + t;
  return kstF0_[k] || (kstF0_[k] = Utilities.formatDate(new Date(t), 'Asia/Seoul', f));
}

function doPost(e) {
  let req = {};
  try { req = JSON.parse(e.postData.contents || '{}'); } catch (x) {}
  return out_(handle_(req));
}

/** GET: JSONP(?callback=&p=) 또는 위젯(?action=widget&token=) */
function doGet(e) {
  const q = e.parameter || {};
  if (!q.callback && !q.p && !q.action) return HtmlService.createHtmlOutput('<meta http-equiv="refresh" content="0;url=' + APP_URL + '">');
  let req = q;
  if (q.p) { try { req = JSON.parse(q.p); } catch (x) { req = {}; } }
  const res = handle_(req);
  if (q.callback && /^[\w$.]+$/.test(q.callback)) {
    return ContentService.createTextOutput(q.callback + '(' + JSON.stringify(res) + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return out_(res);
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function handle_(req) {
  try {
    const tok = P.getProperty('APP_TOKEN');
    if (!tok || req.token !== tok) return { ok: false, code: 'auth', message: '연결 암호가 맞지 않아요. 설정에서 다시 연결해 주세요' };
    const a = req.action;
    const pr = pushRoute_(req, 'me', ''); if (pr) return ok_(pr);
    if (a === 'load') return ok_(snapshot_());
    if (a === 'rivalLoad') { try { rivalInstall_(); } catch (e) {} return ok_(rivalLoad_()); }
    if (a === 'rivalSettings') { rivalSettings_(req); return ok_(rivalLoad_()); }
    if (a === 'widget') return ok_(widget_());
    if (a === 'noticeFiles') return ok_(noticeFiles_(String(req.no || '').trim().toUpperCase()));
    if (a === 'search') return ok_(search_(req.text || '', Number(req.days) || 30, req.kinds || settings_().kinds));
    if (a === 'preSearch') return ok_(preSearch_(req.text || '', Number(req.days) || 30));
    if (a === 'watch') { addWatch_(req.item); return ok_(snapshot_()); }
    if (a === 'unwatch') { removeWatch_(req.no); return ok_(snapshot_()); }
    if (a === 'watchLead') { setLead_(String(req.no || ''), String(req.lead || '').trim()); return ok_(snapshot_()); }
    if (a === 'saveSettings') { saveSettings_(req.settings || {}); return ok_(snapshot_()); }
    if (a === 'dismiss') { const n = dismiss_(req); const sn = snapshot_(); sn.hidden = n; return ok_(sn); }
    if (a === 'read') { markRead_(req.all ? null : req.keys || []); return ok_({ done: true }); }
    if (a === 'detail') return ok_(detail_(req.key, req.no, req.ord));
    if (a === 'debar') return ok_(debar_(String(req.text || '')));
    if (a === 'corpIndustry') return ok_(corpIndustry_(String(req.bizno || req.text || '')));
    if (a === 'notice') return ok_(notice_(String(req.no || ''), req.kind));
    if (a === 'test') { const sent = testNotify(); const sn = snapshot_(); sn.sent = sent; return ok_(sn); }
    if (a === 'checkNow') { const n = check_(true); const s = snapshot_(); s.newCount = n; return ok_(s); }
    return { ok: false, code: 'bad', message: '알 수 없는 요청이에요' };
  } catch (e) {
    console.error(e);
    return { ok: false, code: 'err', message: plain_(e) };
  }
}
function ok_(data) { return { ok: true, data: data }; }

/** 서버 오류를 쉬운 말로 */
function plain_(e) {
  const m = String(e && e.message || e);
  if (/LIMITED|한도|exceeds/i.test(m)) return '오늘 공공데이터 호출 한도를 넘었어요. 내일 풀리거나 운영계정을 신청해 주세요';
  if (/SERVICE_KEY|등록되지 않은|인증/i.test(m)) return '공공데이터 인증키가 아직 등록되지 않았어요 (활용신청 승인 후 1~2시간 걸릴 수 있어요)';
  if (/G2B_KEY/.test(m)) return m;
  if (/Timeout|timed out|시간/i.test(m)) return '나라장터 응답이 늦어요. 잠시 후 다시 해 주세요';
  return '처리하지 못했어요: ' + m.slice(0, 120);
}

function snapshot_() {
  if (P.getProperty('rivalExact') !== '1') { try { rivalExactFix_(); } catch (e) { console.warn('동종업체 다시 맞추기 실패: ' + e); } }
  const s = settings_();
  s.tgReady = !!(P.getProperty('TG_TOKEN') && P.getProperty('TG_CHAT_ID'));
  return {
    settings: s,
    watches: watches_(),
    results: results_(100),
    status: {
      lastRun: P.getProperty('lastRunText') || '',
      lastError: P.getProperty('lastErrText') || '',
      callsToday: Number(P.getProperty('calls|' + day_()) || 0),
      trigger: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'check'),
    },
  };
}

// ════════════════════════ 설정 ════════════════════════

function settings_() {
  let s = {};
  try { s = JSON.parse(P.getProperty('settings') || '{}'); } catch (e) {}
  if (s.ruleVer !== RULE_VER) {
    s.keywords = []; s.institutions = []; s.exclude = []; s.ruleVer = RULE_VER;
    if (!s.myCompanies) s.myCompanies = DEFAULTS.myCompanies.slice();
    if (!s.rivals) s.rivals = DEFAULTS.rivals.slice();
    P.setProperty('settings', JSON.stringify(s));
  }
  return Object.assign({}, DEFAULTS, s);
}

function saveSettings_(inp) {
  const old = settings_();
  const list = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(Boolean).slice(0, 50);
  const s = Object.assign({}, old);
  if ('interval' in inp && [1, 5, 10, 15, 30, 60].indexOf(Number(inp.interval)) >= 0) s.interval = Number(inp.interval);
  if ('startHour' in inp) s.startHour = Math.max(0, Math.min(24, Number(inp.startHour) || 0));
  if ('endHour' in inp) s.endHour = Math.max(0, Math.min(24, Number(inp.endHour) || 24));
  ['weekends', 'mail', 'telegram'].forEach(k => { if (k in inp) s[k] = !!inp[k]; });
  ['keywords', 'institutions', 'exclude', 'excludeOrgs', 'myCompanies', 'rivals'].forEach(k => { if (k in inp) s[k] = list(inp[k]); });
  if ('kinds' in inp) { const k = list(inp.kinds).filter(x => KIND_NM[x]); if (k.length) s.kinds = k; }
  ['myName', 'myBizno', 'email'].forEach(k => { if (k in inp) s[k] = String(inp[k] || '').trim().slice(0, 80); });
  if (s.startHour >= s.endHour) { s.startHour = old.startHour; s.endHour = old.endHour; }
  P.setProperty('settings', JSON.stringify(s));
  // 확인 간격이 바뀌었거나 트리거가 없으면 다시 건다
  const has = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'check');
  if (s.interval !== old.interval || !has) installTrigger_(s.interval);
}

function installTrigger_(min) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'check').forEach(t => ScriptApp.deleteTrigger(t));
  const b = ScriptApp.newTrigger('check').timeBased();
  if (min >= 60) b.everyHours(1); else b.everyMinutes(min);
  b.create();
}

// ════════════════════════ 저장소 (구글 시트) ════════════════════════
// 감시 목록과 받은 결과는 '개찰알림 데이터' 시트에 둔다 (스크립트 속성은 칸당 9KB 제한)

function book_() {
  const id = P.getProperty('SHEET_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  const ss = SpreadsheetApp.create('개찰알림 데이터');
  ss.getSheets()[0].setName('감시').appendRow(['공고번호', '사업명', '기관', '개찰일시', '상태', '추가', 'json']);
  ss.insertSheet('결과').appendRow(['받은 시각', '키', '상태', '사업명', '기관', '1순위', '투찰률', '우리 순위', '읽음', 'json']);
  P.setProperty('SHEET_ID', ss.getId());
  return ss;
}
function sheet_(name) { return book_().getSheetByName(name); }
function rows_(sh) { const n = sh.getLastRow(); return n < 2 ? [] : sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues(); }

function watches_() {
  return rows_(sheet_('감시')).map(r => { try { return JSON.parse(r[6]); } catch (e) { return null; } }).filter(Boolean);
}
function writeWatches_(list) {
  const sh = sheet_('감시');
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 7).clearContent();
  if (!list.length) return;
  sh.getRange(2, 1, list.length, 7).setValues(list.map(w => ["'" + w.no, w.name, w.demand || w.org, w.opengDt, w.status, w.addedAt, JSON.stringify(w)]));
}
function addWatch_(item) {
  if (!item || !item.no) throw new Error('공고 정보가 없어요');
  const list = watches_().filter(w => w.no !== item.no);
  list.unshift({ no: item.no, ord: item.ord || '', name: item.name, org: item.org, demand: item.demand, opengDt: item.opengDt,
    closeDt: item.closeDt, price: item.price, kind: item.kind || 'Servc', urgent: !!item.urgent, url: item.url || '', info: item.info || [],
    status: '대기', addedAt: now_(), lead: item.lead || '' });
  writeWatches_(list);
}
/** 감시 공고에 '우리 컨소시엄 대표사'를 적어 두고, 이미 받은 결과도 바로 다시 맞춘다 */
function setLead_(no, lead) {
  const W = watches_(), w = W.find(x => x.no === no);
  if (!w) throw new Error('감시 중인 공고가 아니에요');
  w.lead = lead; writeWatches_(W);
  consortFix_(no);
}

/* ── 컨소시엄: 대표사 이름으로 투찰한 개찰을 '우리' 것으로 바꾼다 ──
   나라장터 개찰결과에는 대표사 이름만 나와서, 우리가 구성원이면 알 수 없다.
   A) 감시 공고에 적어 둔 대표사(lead)가 참가업체에 있으면 그 업체 순위를 우리 순위로
   B) 1순위의 계약정보(공동수급 구성사, 계약 뒤에 나옴)에 우리 회사가 있으면 1순위를 우리 것으로 */
const CNTRCT = 'https://apis.data.go.kr/1230000/ao/CntrctInfoService/getCntrctInfoListServc';
function consortMembers_(no) {
  const out = [];
  fetchAll_(CNTRCT, { inqryDiv: '4', bidNtceNo: no }, 5, 1).forEach(x => {
    // "[1^주계약업체^공동^업체명^대표자^국적^지분율…][2^…]" 꼴: 칸마다 업체명을 꺼낸다
    const raw = Object.keys(x).filter(k => /corp/i.test(k)).map(k => String(x[k] || '')).join('');
    raw.split(/\]\s*\[|\[|\]/).filter(Boolean).forEach(seg => {
      const f = seg.split('^').map(t => t.trim());
      const name = f[3] && /[가-힣A-Za-z]/.test(f[3]) ? f[3] : f.find(t => /주식회사|\(주\)|㈜|법인/.test(t));
      if (name) out.push(name);
    });
  });
  return out;
}
function consortMark_(r, hit) {
  const nm = coNorm_(hit.name);
  (r.bidders || []).forEach(b => { if (coNorm_(b.name) === nm) { b.mine = true; b.rival = false; b.cons = true; } });
  r.mine = { rank: hit.rank || 0, amount: hit.amount || 0, rate: hit.rate || 0, name: hit.name, cons: true };
  r.ours = [{ name: hit.name, rank: hit.rank || 0, rate: hit.rate || 0, cons: true }];
  r.rivals = (r.rivals || []).filter(b => coNorm_(b.name) !== nm);
  r.via = '우리 컨소시엄';
}
function consortFix_(onlyNo) {
  const s = settings_(), sh = sheet_('결과'), rs = rows_(sh), leads = {};
  watches_().forEach(w => { if (w.lead) leads[w.no] = coNorm_(w.lead); });
  const from = kstFmt_(new Date(Date.now() - 90 * 864e5), 'yyyy-MM-dd');
  const today = kstFmt_(new Date(), 'yyyy-MM-dd');
  let calls = 0;
  rs.forEach((row, i) => {
    let r; try { r = JSON.parse(row[9]); } catch (e) { return; }
    if ((onlyNo && r.no !== onlyNo) || r.mine || r.status !== '개찰완료' || !r.top || String(r.at).slice(0, 10) < from) return;
    let hit = null, touched = false;
    if (leads[r.no]) hit = (r.bidders || []).find(b => coNorm_(b.name).indexOf(leads[r.no]) >= 0) || null;
    // B는 하루 한 번, 한 번에 10건까지 (계약은 개찰 며칠 뒤에 올라온다)
    if (!hit && !onlyNo && calls < 10 && (!r.cons || r.cons < today)) {
      calls++; touched = true; r.cons = today;
      let mem = []; try { mem = consortMembers_(r.no); } catch (e) { console.warn('계약정보 ' + r.no + ': ' + e); }
      if (mem.length > 1 && mem.some(m => markCo_({ name: m }, s).mine)) hit = (r.bidders || []).find(b => b.rank === 1) || Object.assign({ rank: 1 }, r.top);
    }
    if (hit) { consortMark_(r, hit); touched = true; }
    if (touched) sh.getRange(i + 2, 8, 1, 3).setValues([[r.mine ? r.mine.rank : '', hit && row[8] !== 'H' ? 'N' : row[8], JSON.stringify(r)]]);
  });
}
/* ── 관심 없음 ──
   앱에서 개찰결과를 '관심 없음'으로 고르면 이유를 받는다.
   field: 이 분야가 아님 → 고른 단어를 제외 단어(exclude)에 / org: 이 기관은 관심 없음 → 제외 기관(excludeOrgs)에 / one: 이 사업만 숨김
   제외 단어·기관은 '동종업체만 참여한 개찰'에만 쓴다. ★감시 공고와 우리 회사가 참여한 개찰은 그대로 알린다 */
function excluded_(name, org, s) {
  const n = String(name || '').replace(/\s/g, '').toLowerCase(), o = String(org || '').replace(/\s/g, '').toLowerCase();
  const w = (s.exclude || []).find(x => x && n.indexOf(String(x).replace(/\s/g, '').toLowerCase()) >= 0);
  if (w) return '단어 ' + w;
  const g = (s.excludeOrgs || []).find(x => x && o.indexOf(String(x).replace(/\s/g, '').toLowerCase()) >= 0);
  return g ? '기관 ' + g : '';
}
/** 돌려주는 값: 숨긴 결과 수 (고른 결과 + 새 제외 조건에 걸리는 지난 동종업체 결과) */
function dismiss_(req) {
  const s = settings_(), patch = {};
  const words = (Array.isArray(req.words) ? req.words : []).map(x => String(x).trim().slice(0, 30)).filter(x => x.length >= 2);
  const org = String(req.org || '').trim().slice(0, 60);
  if (req.reason === 'field' && words.length) patch.exclude = [...new Set((s.exclude || []).concat(words))];
  if (req.reason === 'org' && org) patch.excludeOrgs = [...new Set((s.excludeOrgs || []).concat([org]))];
  if (Object.keys(patch).length) saveSettings_(patch);
  const s2 = settings_(), sh = sheet_('결과'), rs = rows_(sh);
  let n = 0;
  const col = rs.map(row => {
    if (row[8] === 'H') return ['H'];
    let r = {}; try { r = JSON.parse(row[9]); } catch (e) {}
    const hit = row[1] === req.key || (Object.keys(patch).length && r.via === '동종업체 참여' && excluded_(r.name, (r.org || '') + ' ' + (r.demand || ''), s2));
    if (hit) { n++; return ['H']; }
    return [row[8]];
  });
  if (col.length) sh.getRange(2, 9, col.length, 1).setValues(col);
  return n;
}
/** 한 번만: 업체 이름 일부만 같아 '동종업체 참여'로 받은 지난 결과를 다시 맞춘다 (GC 로 MGC 가 걸린 것 등).
 *  동종업체가 하나도 안 남으면 목록에서 숨기고, 남으면 동종업체 표시만 고친다 */
function rivalExactFix_() {
  const s = settings_(), sh = sheet_('결과'), rs = rows_(sh);
  rs.forEach((row, i) => {
    let r; try { r = JSON.parse(row[9]); } catch (e) { return; }
    if (!r.rivals || !r.rivals.length) return;
    const keep = r.rivals.filter(b => markCo_({ name: b.name }, s).rival);
    if (keep.length === r.rivals.length) return;
    (r.bidders || []).forEach(b => { if (b.rival && !markCo_({ name: b.name }, s).rival) b.rival = false; });
    r.rivals = keep;
    const hide = r.via === '동종업체 참여' && !keep.length && !r.mine;
    sh.getRange(i + 2, 9, 1, 2).setValues([[hide ? 'H' : row[8], JSON.stringify(r)]]);
  });
  P.setProperty('rivalExact', '1');
}
/* ── 올포오션 → 감시 ──
   올포오션 시트에서 누군가 '참여'를 눌렀거나(투표), 별표(관심)를 했거나, 담당자가 정해진 입찰공고를 감시 목록에 넣는다.
   개찰 시각은 공고에 없어 입찰 마감 시각으로 둔다(개찰은 보통 마감 직후) — 마감이 지난 뒤 30분마다 결과를 확인한다.
   마감이 14일 넘게 지난 공고는 넣지 않는다. 한번 넣은 감시는 사람이 감시 탭에서 뺄 때까지 둔다 */
const OCEAN_BOOK = '16JNgBpbwJA0ANLNXqpqCiw6vo3OsR8RiwbeISH42_0c';   // 올포오션 데이터 시트
function oceanSync_(W) {
  const ss = SpreadsheetApp.openById(P.getProperty('OCEAN_BOOK') || OCEAN_BOOK);
  const tab = name => { const sh = ss.getSheetByName(name), n = sh ? sh.getLastRow() : 0; if (n < 2) return [];
    const v = sh.getRange(1, 1, n, sh.getLastColumn()).getValues(), h = v[0].map(String);
    return v.slice(1).map(r => { const o = {}; h.forEach((k, i) => { o[k] = r[i]; }); return o; }); };
  const why = {};
  tab('투표').forEach(x => { if (x.vote === '참여') why[x.bidId] = '참여'; });
  tab('관심').forEach(x => { if (!why[x.bidId]) why[x.bidId] = '관심'; });
  const d = (x, f) => x instanceof Date ? kstFmt_(x, f) : String(x == null ? '' : x).trim();
  const old = kstFmt_(new Date(Date.now() - 14 * 864e5), 'yyyy-MM-dd');
  let added = 0;
  tab('공고').forEach(b => {
    const no = d(b.no), owner = d(b.owner);
    if (d(b.kind) !== '입찰공고' || !no || (!why[b.id] && !owner) || W.some(w => w.no === no)) return;
    const close = d(b.close, 'yyyy-MM-dd').slice(0, 10), tm = d(b.closeTime, 'HH:mm').replace(/^(\d):/, '0$1:');
    if (!close || close < old) return;
    const dt = close + ' ' + (tm || '23:59');
    W.unshift({ no: no, ord: '', name: d(b.title), org: d(b.org), demand: d(b.demand), opengDt: dt, closeDt: dt, price: Number(d(b.budget)) || 0,
      kind: 'Servc', urgent: false, url: d(b.url), info: [], status: '대기', addedAt: now_(), lead: '', from: '올포오션 ' + (why[b.id] || '담당') });
    added++;
  });
  if (added) console.log('올포오션에서 감시 ' + added + '건 추가');
  return added;
}
function removeWatch_(no) { writeWatches_(watches_().filter(w => w.no !== no)); }

function results_(limit) {
  const rs = rows_(sheet_('결과'));
  const out = [];
  for (let i = rs.length - 1; i >= 0 && out.length < limit; i--) {
    if (rs[i][8] === 'H') continue;   // 관심 없음으로 숨긴 결과
    try { const r = JSON.parse(rs[i][9]); r.read = rs[i][8] === true || rs[i][8] === 'Y'; out.push(r); } catch (e) {}
  }
  return out;
}
function addResult_(r) {
  const sh = sheet_('결과');
  sh.appendRow([r.at, r.key, r.status, r.name, r.org, r.top ? r.top.name : '', r.top ? r.top.rate : '', r.mine ? r.mine.rank : '', 'N', JSON.stringify(r)]);
  if (sh.getLastRow() > 501) sh.deleteRows(2, sh.getLastRow() - 501);   // 최근 500건만 둔다
}
function markRead_(keys) {
  const sh = sheet_('결과'), rs = rows_(sh);
  if (!rs.length) return;
  const col = rs.map(r => [r[8] === 'H' ? 'H' : r[8] === 'Y' || !keys || keys.indexOf(r[1]) >= 0 ? 'Y' : r[8]]);
  sh.getRange(2, 9, col.length, 1).setValues(col);
}

// ════════════════════════ 검색 (입찰공고) ════════════════════════

function search_(text, days, kinds) {
  text = String(text || '').trim();
  days = Math.max(1, Math.min(90, days));
  const now = new Date(), map = {};
  TRACE = [];
  const add = r => {
    const n = mapNotice_(r); if (!n.no) return;
    const old = map[n.no];
    if (!old || String(n.ord) > String(old.ord)) map[n.no] = n;   // 같은 공고는 최신 차수만
  };
  // 공고번호로 찾기 (예: R26BK01777014, R26BK01777014-000)
  const noM = text.replace(/\s/g, '').match(/^([A-Za-z]\d{2}[A-Za-z]{2}\d{6,10}|\d{10,14})(-\d{3})?$/);
  if (noM) {
    kinds.forEach(k => bidCall_(k, { inqryDiv: '2', bidNtceNo: noM[1].toUpperCase() }, 10, 1, '').forEach(add));
    const items = Object.keys(map).map(k => map[k]);
    return { items: items, total: items.length, note: items.length ? '' : traceText_() };
  }
  // 입찰공고 API(2026-11 개편 후)는 긴 기간을 주면 오류 없이 0건을 준다(1일은 되고 7·30일은 0건이었다).
  // → 되는 기간 길이를 알아내(bidWindow_) 그 길이로 잘라 한꺼번에 부른다
  const W = bidWindow_(kinds[0]), wins = [];
  for (let end = +now; end > +now - days * 864e5; end -= W * 864e5) wins.push([new Date(Math.max(end - W * 864e5, +now - days * 864e5)), new Date(end)]);
  const run = field => {
    const list = [];
    kinds.forEach(k => wins.forEach(([b, e]) => {
      const prm = { numOfRows: 100, pageNo: 1, inqryDiv: '1', inqryBgnDt: fmt_(b), inqryEndDt: fmt_(e) };
      if (field) prm[field] = text;
      list.push({ k: k, params: prm });
    }));
    let pref = Number(P.getProperty('bidApi') || 0);
    for (let tryN = 0; tryN < 2; tryN++) {
      const api = BID_APIS[pref], label = api.suffix ? '새 주소(02)' : '옛 주소';
      const res = fetchMany_(list.map(x => ({ url: api.base + 'getBidPblancListInfo' + x.k + 'PPSSrch' + api.suffix, params: x.params })));
      let n = 0, errs = 0, lastErr = '';
      res.forEach((r, i) => {
        if (r.err) { errs++; lastErr = r.err; return; }
        const it = r.body.items, items = Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : [];
        items.forEach(x => { x._kind = list[i].k; add(x); }); n += items.length;
      });
      TRACE.push({ api: label + ' ' + W + '일씩', n: n, calls: res.length, err: errs ? errs + '번 실패: ' + lastErr : '' });
      if (n > 0) { P.setProperty('bidApi', String(pref)); return; }
      pref = 1 - pref;   // 0건이거나 전부 실패면 다른 주소로 한 번 더 (개편 직후 한쪽만 자료가 있을 수 있다)
    }
  };
  if (!text) run(null);
  else {
    run('bidNtceNm');
    // 공고명으로 못 찾았거나 기관 이름처럼 보이면 공고기관·수요기관으로도 찾는다
    if (!Object.keys(map).length || /(부|청|원|처|청|공사|공단|시|군|구|도|센터|연구소|재단|대학교|위원회)$/.test(text)) { run('dminsttNm'); run('ntceInsttNm'); }
  }
  const items = Object.keys(map).map(k => map[k]).sort((a, b) => String(b.postDt).localeCompare(String(a.postDt))).slice(0, 150);
  return { items: items, total: items.length, note: items.length ? '' : traceText_() };
}

/** 사전규격(용역) 검색 — 제안실이 공고 검색 때 함께 보여 준다.
 *  조달청_나라장터 사전규격정보서비스. 개편(02) 주소와 옛 주소를 차례로 해 보고 되는 쪽을 기억한다. 기간은 7일씩 잘라 부른다 */
const PRE_APIS = [
  { base: 'https://apis.data.go.kr/1230000/ao/HrcspSsstndrdInfoService02/', op: 'getPublicPrcureRqstInfoServcPPSSrch02' },
  { base: 'https://apis.data.go.kr/1230000/ao/HrcspSsstndrdInfoService/', op: 'getPublicPrcureRqstInfoServcPPSSrch' },
];
function preSearch_(text, days) {
  text = String(text || '').trim().slice(0, 60);
  days = Math.max(1, Math.min(60, days));
  if (!text) return { items: [], total: 0, note: '' };
  const now = new Date(), wins = [], map = {}, trace = [];
  for (let end = +now; end > +now - days * 864e5; end -= 7 * 864e5) wins.push([new Date(Math.max(end - 7 * 864e5, +now - days * 864e5)), new Date(end)]);
  const fields = ['prdctClsfcNoNm'].concat(/(부|청|원|처|공사|공단|시|군|구|도|센터|연구소|재단|대학교|위원회)$/.test(text) ? ['rlDminsttNm', 'orderInsttNm'] : []);
  let pref = Number(P.getProperty('preApi') || 0);
  for (let tryN = 0; tryN < 2; tryN++) {
    const api = PRE_APIS[pref], list = [];
    fields.forEach(f => wins.forEach(([b, e]) => list.push({ url: api.base + api.op, params: { numOfRows: 100, pageNo: 1, inqryDiv: '1', inqryBgnDt: fmt_(b), inqryEndDt: fmt_(e), [f]: text } })));
    let n = 0, errs = 0, lastErr = '';
    fetchMany_(list).forEach(r => {
      if (r.err) { errs++; lastErr = r.err; return; }
      const it = r.body.items, items = Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : [];
      items.forEach(x => { const m = mapPre_(x); if (m.no) map[m.no] = m; }); n += items.length;
    });
    trace.push((pref ? '옛 주소' : '새 주소(02)') + ' ' + list.length + '번 ' + n + '건' + (errs ? ' (오류: ' + lastErr.slice(0, 60) + ')' : ''));
    if (n > 0 || (!errs && tryN)) { if (n > 0) P.setProperty('preApi', String(pref)); break; }
    pref = 1 - pref;
  }
  const items = Object.keys(map).map(k => map[k]).sort((a, b) => String(b.postDt).localeCompare(String(a.postDt))).slice(0, 100);
  return { items: items, total: items.length, note: items.length ? '' : '사전규격 조회: ' + trace.join(' · ') };
}
function mapPre_(r) {
  const files = [1, 2, 3, 4, 5].map(i => r['specDocFileUrl' + i]).filter(Boolean);
  const dt = v => String(v || '').replace(/^(\d{4})-?(\d{2})-?(\d{2})[ T]?(\d{2}):?(\d{2}).*$/, '$1-$2-$3 $4:$5').slice(0, 16);
  return { pre: true, no: String(r.bfSpecRgstNo || '').trim(), name: String(r.prdctClsfcNoNm || r.bsnsNm || ''), org: String(r.orderInsttNm || ''),
    demand: String(r.rlDminsttNm || ''), price: Number(r.asignBdgtAmt) || 0, postDt: dt(r.rcptDt || r.rgstDt), closeDt: dt(r.opninRgstClseDt),
    bidNos: String(r.bidNtceNoList || '').trim(), files: files.length };
}

/** 입찰공고 API가 받아 주는 기간 길이(일). 조건 없이 1일치 건수를 기준으로, 더 긴 기간이 그 이상을 주면 된다고 본다.
 *  알아낸 값은 1주일 동안 기억한다. 1일치가 0건(연휴 새벽 등)이면 판단하지 않고 1일로 */
function bidWindow_(kind) {
  const memo = String(P.getProperty('bidWin') || '').split('|');
  if (memo[0] && memo[1] && Date.now() - Number(memo[1]) < 7 * 864e5) return Number(memo[0]);
  const api = BID_APIS[Number(P.getProperty('bidApi') || 0)], now = new Date();
  const total = d => { try { return Number(call_(api.base + 'getBidPblancListInfo' + (kind || 'Servc') + 'PPSSrch' + api.suffix,
    { numOfRows: 1, pageNo: 1, inqryDiv: '1', inqryBgnDt: fmt_(new Date(now - d * 864e5)), inqryEndDt: fmt_(now) }).totalCount || 0); } catch (e) { return -1; } };
  const c1 = total(1);
  if (c1 <= 0) return 1;
  const tries = [31, 15, 7, 3, 2];
  for (let i = 0; i < tries.length; i++) {
    if (total(tries[i]) >= c1) { P.setProperty('bidWin', tries[i] + '|' + Date.now()); return tries[i]; }
  }
  P.setProperty('bidWin', '1|' + Date.now());
  return 1;
}

/** 0건일 때 앱에 보여 줄 '서버가 실제로 받은 것' 요약 */
let TRACE = [];
function traceText_() {
  const g = {};
  TRACE.forEach(t => { const k = t.api; g[k] = g[k] || { n: 0, calls: 0, err: '' }; g[k].calls += t.calls || 1; g[k].n += t.n; if (t.err) g[k].err = t.err; });
  return '서버 조회 결과: ' + Object.keys(g).map(k => k + ' ' + g[k].calls + '번 ' + g[k].n + '건' + (g[k].err ? ' (오류: ' + g[k].err.slice(0, 60) + ')' : '')).join(' · ');
}

function mapNotice_(r) {
  const d = noticeInfo_(r);
  return {
    no: String(r.bidNtceNo || '').trim(), ord: String(r.bidNtceOrd || '').trim(), name: r.bidNtceNm || '',
    org: r.ntceInsttNm || '', demand: r.dminsttNm || '', postDt: r.bidNtceDt || '', closeDt: r.bidClseDt || '',
    opengDt: r.opengDt || '', price: Number(r.presmptPrce || r.asignBdgtAmt || 0) || 0, kind: r._kind || 'Servc',
    urgent: d.urgent, url: d.url, info: d.sections, files: specFiles_(r),
  };
}
/** 공고 하나의 첨부파일 전부: 공고 첨부(ntceSpecDoc) + e발주 첨부(제안요청서·과업지시서가 주로 여기) — 제안실이 부른다.
 *  e발주 첨부 조회 이름은 문서마다 달라 새 주소/옛 주소를 차례로 시도하고, 받은 칸 이름을 dbg 로 돌려준다 */
function noticeFiles_(no) {
  const files = [], dbg = [], seen = {};
  const add = (n, u) => { u = String(u || '').trim(); if (u && !seen[u]) { seen[u] = 1; files.push([String(n || '첨부').trim(), u]); } };
  if (!/^[A-Z0-9]{8,20}$/.test(no)) return { files, dbg: ['공고번호가 이상해요'] };
  for (let i = 0; i < BID_APIS.length; i++) {
    try { const it = fetchAll_(BID_APIS[i].base + 'getBidPblancListInfoServc' + BID_APIS[i].suffix, { inqryDiv: '2', bidNtceNo: no }, 10, 1);
      if (it.length) { it.sort((a, b) => String(b.bidNtceOrd).localeCompare(String(a.bidNtceOrd))); specFiles_(it[0]).forEach(f => add(f[0], f[1])); break; } }
    catch (e) { dbg.push('공고' + i + ': ' + String(e.message).slice(0, 80)); }
  }
  for (let i = 0; i < BID_APIS.length; i++) {
    try { const it = fetchAll_(BID_APIS[i].base + 'getBidPblancListInfoEorderAtchFileInfo' + BID_APIS[i].suffix, { inqryDiv: '2', bidNtceNo: no }, 50, 1);
      if (it.length) dbg.push('e발주' + i + ' 칸: ' + Object.keys(it[0]).join(','));
      it.forEach(r => add(r.eorderAtchFileNm || r.atchFileNm || r.fileNm, r.eorderAtchFileUrl || r.atchFileUrl || r.fileUrl || r.eorderDocUrl));
      if (it.length) break; else dbg.push('e발주' + i + ': 0건');
    } catch (e) { dbg.push('e발주' + i + ': ' + String(e.message).replace(/serviceKey=[^&\s]+/gi, '***').slice(0, 80)); }
  }
  return { files, dbg };
}
/** 공고 첨부파일(공고문·제안요청서 등) 이름·주소 — 제안실(friese8807/proposal-room)이 공고문 본문을 읽어 평가항목·요구사항을 채울 때 쓴다 */
function specFiles_(r) {
  const out = [];
  for (let i = 1; i <= 10; i++) {
    const u = String(r['ntceSpecDocUrl' + i] || '').trim(), n = String(r['ntceSpecFileNm' + i] || '').trim();
    if (u) out.push([n || ('첨부' + i), u]);
  }
  if (r.stdNtceDocUrl) out.push(['표준공고서', String(r.stdNtceDocUrl)]);
  return out;
}

/** 나라장터 '공고일반' 표처럼 정리한 공고 정보.
 *  API 필드 이름이 확실하지 않은 칸(검사·검수·낙찰방법세부기준·계약구분)은 후보 이름을 차례로 보고, 값이 없으면 칸을 숨긴다.
 *  실제 필드 이름은 inspectNotice('공고번호') 를 실행하면 실행 기록에 모두 찍힌다 */
function noticeInfo_(r) {
  const pick = keys => { for (let i = 0; i < keys.length; i++) { const v = r[keys[i]]; if (v != null && String(v).trim() !== '') return String(v).trim(); } return ''; };
  const yn = (v, y, n) => v === 'Y' ? y : v === 'N' ? n : '';
  const money = v => { const n = Number(v); return n ? n.toLocaleString('ko-KR') + '원' : ''; };
  const kind = pick(['ntceKindNm']), rgst = pick(['rgstTyNm']);
  const allText = [r.bidNtceNm, kind, rgst, pick(['ntceDivNm', 'bidNtceSttusNm'])].join(' ');
  const urgent = /긴급/.test(allText) || pick(['emrgncyNtceYn', 'urgntNtceYn', 'emrgncyYn']) === 'Y';
  const intl = pick(['intrntnlDivNm', 'intrbidDivNm']) || yn(pick(['intrbidYn']), '국제입찰', '국내입찰');
  const ofcl = [pick(['ntceInsttOfclNm']), pick(['ntceInsttOfclTelNo'])].filter(Boolean).join(' · ');
  const sections = [
    { title: '공고일반', rows: [
      ['공고종류', kind && rgst && kind !== rgst ? kind + '(' + rgst + ')' : kind || rgst],
      ['게시일시', pick(['bidNtceDt', 'rgstDt'])],
      ['입찰공고번호', (r.bidNtceNo || '') + (r.bidNtceOrd ? ' - ' + r.bidNtceOrd : '')],
      ['참조번호', pick(['refNo'])],
      ['검사', pick(['inspctInsttNm', 'insptInsttNm', 'inspctNm', 'chckInsttNm', 'exmnInsttNm'])],
      ['검수', pick(['acptncInsttNm', 'inspctAcptncInsttNm', 'acptnInsttNm', 'gdsAcptncInsttNm'])],
      ['입찰방식', pick(['bidMethdNm'])],
      ['낙찰방법', pick(['sucsfbidMthdNm', 'bidwinrDcsnMthdNm'])],
      ['낙찰방법세부기준', pick(['sucsfbidMthdDtlNm', 'bidwinrDcsnMthdDtlNm', 'sucsfbidDtlMthdNm', 'sucsfbidMthdDtlCntnts'])],
      ['계약방법', pick(['cntrctCnclsMthdNm'])],
      ['계약구분', pick(['cntrctDivNm', 'cntrctTyNm', 'cntrctKindNm', 'lngtrmCtnuDivNm'])],
      ['국제입찰구분', intl],
      ['채권자명', pick(['crdtrNm'])],
    ] },
    { title: '기관·담당자', rows: [
      ['공고기관', pick(['ntceInsttNm'])], ['수요기관', pick(['dminsttNm'])], ['집행관', pick(['exctvNm'])], ['담당자', ofcl],
    ] },
    { title: '일정·금액', rows: [
      ['입찰개시', pick(['bidBeginDt'])], ['입찰마감', pick(['bidClseDt'])], ['개찰일시', pick(['opengDt'])], ['개찰장소', pick(['opengPlce'])],
      ['추정가격', money(pick(['presmptPrce']))], ['배정예산', money(pick(['asignBdgtAmt']))],
      ['낙찰하한율', pick(['sucsfbidLwltRate']) ? pick(['sucsfbidLwltRate']) + '%' : ''],
      ['업무구분', pick(['srvceDivNm'])], ['예정가격 방식', pick(['prearngPrceDcsnMthdNm'])],
    ] },
  ].map(sec => ({ title: sec.title, rows: sec.rows.filter(x => x[1]) })).filter(sec => sec.rows.length);
  return { urgent: urgent, url: pick(['bidNtceDtlUrl', 'bidNtceUrl']), sections: sections };
}

/** 공고 하나의 정보 (감시 목록에 있으면 그것, 없으면 나라장터에서 공고번호로 조회) */
function notice_(no, kind) {
  const w = watches_().filter(x => x.no === no && x.info)[0];
  if (w) return { info: w.info, url: w.url || '', urgent: !!w.urgent };
  const pref = Number(P.getProperty('bidApi') || 0), order = [pref, 1 - pref];
  for (let i = 0; i < order.length; i++) {
    const api = BID_APIS[order[i]];
    try {
      const items = fetchAll_(api.base + 'getBidPblancListInfo' + (kind || 'Servc') + api.suffix, { inqryDiv: '2', bidNtceNo: no }, 10, 1);
      if (!items.length) continue;
      items.sort((a, b) => String(b.bidNtceOrd).localeCompare(String(a.bidNtceOrd)));
      const d = noticeInfo_(items[0]);
      return { info: d.sections, url: d.url, urgent: d.urgent };
    } catch (e) { if (/LIMITED|한도|SERVICE_KEY|등록되지/i.test(String(e.message))) throw e; }
  }
  return { info: [], url: '', urgent: false };
}

/** 필드 이름 확인용: 공고 하나의 원본 필드를 모두 실행 기록에 찍는다 (예: inspectNotice('R26BK01777014')) */
function inspectNotice(no) {
  no = no || 'R26BK01777014';
  const api = BID_APIS[Number(P.getProperty('bidApi') || 0)];
  const items = fetchAll_(api.base + 'getBidPblancListInfoServc' + api.suffix, { inqryDiv: '2', bidNtceNo: no }, 10, 1);
  if (!items.length) { console.log('공고를 찾지 못했어요: ' + no); return; }
  const r = items[items.length - 1];
  Object.keys(r).filter(k => r[k] !== '' && r[k] != null).forEach(k => console.log(k + ' = ' + r[k]));
}

/** 입찰공고 PPSSrch 호출 — 새 이름(02) → 옛 이름 순서로 시도하고 되는 쪽을 기억 */
/** 입찰공고 호출 — 새 주소(02)와 옛 주소를 차례로. '오류'뿐 아니라 '0건'이어도 다음 주소를 시도한다
 *  (개편 직후에는 한쪽이 정상 응답 + 0건을 줄 수 있다). 자료가 나온 쪽을 기억해 다음부터 먼저 쓴다.
 *  op: 'PPSSrch'(검색 조건) 또는 ''(공고번호 조회) */
function bidCall_(kind, params, rows, pages, op) {
  op = op == null ? 'PPSSrch' : op;
  const pref = Number(P.getProperty('bidApi') || 0), order = [pref, 1 - pref];
  let lastErr = null, anyOk = false;
  for (let i = 0; i < order.length; i++) {
    const api = BID_APIS[order[i]], label = api.suffix ? '새 주소(02)' : '옛 주소';
    try {
      const items = fetchAll_(api.base + 'getBidPblancListInfo' + kind + op + api.suffix, params, rows, pages);
      TRACE.push({ api: label, n: items.length });
      anyOk = true;
      if (!items.length) continue;
      if (order[i] !== pref) P.setProperty('bidApi', String(order[i]));
      items.forEach(x => { x._kind = kind; });
      return items;
    } catch (e) {
      lastErr = e; TRACE.push({ api: label, n: 0, err: String(e.message || e) });
      if (/LIMITED|한도/i.test(String(e.message))) throw e;
    }
  }
  if (!anyOk && lastErr) throw lastErr;
  return [];
}

/** 검색이 안 될 때 실행: 주소·조건별로 실제 응답을 실행 기록에 찍는다 (예: debugSearch('해양예보')) */
function debugSearch(text) {
  text = text || '해양예보';
  const now = new Date(), d1 = new Date(now - 864e5), d7 = new Date(now - 7 * 864e5), d30 = new Date(now - 30 * 864e5);
  // 하루치 결과에서 낱말 하나를 뽑아 '이름 조건'이 동작하는지 본다
  let word = '', sample = '';
  try {
    const b = call_(BID_APIS[0].base + 'getBidPblancListInfoServcPPSSrch02', { numOfRows: 5, pageNo: 1, inqryDiv: '1', inqryBgnDt: fmt_(d1), inqryEndDt: fmt_(now) });
    const it = b.items, items = Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : [];
    if (items[0]) { sample = items[0].bidNtceNm; word = String(sample).replace(/[^가-힣A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 2).pop() || ''; }
  } catch (e) { console.log('하루치 조회 실패: ' + e.message); }
  console.log('시험 낱말: "' + word + '" (원래 공고명: ' + sample + ')');
  const tries = [
    ['30일 · 조건 없음', { inqryDiv: '1', inqryBgnDt: fmt_(d30), inqryEndDt: fmt_(now) }],
    ['7일 · 조건 없음', { inqryDiv: '1', inqryBgnDt: fmt_(d7), inqryEndDt: fmt_(now) }],
    ['1일 · 공고명 "' + word + '"', { inqryDiv: '1', inqryBgnDt: fmt_(d1), inqryEndDt: fmt_(now), bidNtceNm: word }],
    ['30일 · 공고명 "' + word + '"', { inqryDiv: '1', inqryBgnDt: fmt_(d30), inqryEndDt: fmt_(now), bidNtceNm: word }],
    ['30일 · 공고명 "' + text + '"', { inqryDiv: '1', inqryBgnDt: fmt_(d30), inqryEndDt: fmt_(now), bidNtceNm: text }],
    ['30일 · 공고명 "유지관리"', { inqryDiv: '1', inqryBgnDt: fmt_(d30), inqryEndDt: fmt_(now), bidNtceNm: '유지관리' }],
    ['30일 · 공고기관 "부산지방조달청"', { inqryDiv: '1', inqryBgnDt: fmt_(d30), inqryEndDt: fmt_(now), ntceInsttNm: '부산지방조달청' }],
    ['30일 · 수요기관 "국립해양조사원"', { inqryDiv: '1', inqryBgnDt: fmt_(d30), inqryEndDt: fmt_(now), dminsttNm: '국립해양조사원' }],
  ];
  tries.forEach(([label, prm]) => {
    try {
      const body = call_(BID_APIS[0].base + 'getBidPblancListInfoServcPPSSrch02', Object.assign({ numOfRows: 3, pageNo: 1 }, prm));
      const it = body.items, items = Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : [];
      console.log('✓ ' + label + ' → 전체 ' + (body.totalCount || 0) + '건 ' + items.slice(0, 2).map(x => '[' + x.bidNtceNo + '] ' + x.bidNtceNm).join(' / '));
    } catch (e) { console.log('✗ ' + label + ' → ' + e.message); }
  });
  // 공고번호로 받은 이 공고의 게시일·등록일 (기간 조건과 비교용)
  try {
    const b = call_(BID_APIS[0].base + 'getBidPblancListInfoServc02', { numOfRows: 3, pageNo: 1, inqryDiv: '2', bidNtceNo: 'R26BK01777014' });
    const it = b.items, x = (Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : [])[0] || {};
    console.log('이 공고: 게시 ' + x.bidNtceDt + ' · 등록 ' + x.rgstDt + ' · 변경 ' + (x.chgDt || '-') + ' · 공고기관 ' + x.ntceInsttNm + ' · 수요기관 ' + x.dminsttNm);
  } catch (e) { console.log('공고번호 조회 실패: ' + e.message); }
}

// ════════════════════════ 개찰결과 감시 ════════════════════════

/** 트리거가 부르는 함수 */
function check() { try { ourIndustryDaily_(); } catch (e) { console.warn('우리 업종', e); } check_(false); }   // 우리 업종은 하루 한 번만 실제로 부른다

function check_(force) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(force ? 20000 : 1000)) return 0;
  let newCount = 0;
  try {
    const now = new Date(), s = settings_();
    if (!force && !activeNow_(now, s)) return 0;
    const W = watches_();
    const found = {};
    const add = (r, via) => { const k = keyOf_(r); if (!found[k]) { r._via = via; found[k] = r; } else if (via && !found[k]._via) found[k]._via = via; };

    // 1) 빠른 감시: 지난 확인 이후 입력된 개찰결과 전체 (10분 겹치게)
    const last = Number(P.getProperty('lastRun') || 0);
    const from = new Date(Math.max(last ? last - 10 * 60e3 : 0, now - 90 * 60e3));
    s.kinds.forEach(k => {
      fetchAll_(SCRS + 'getOpengResultListInfo' + k, { inqryDiv: '1', inqryBgnDt: fmt_(from), inqryEndDt: fmt_(now) }, 20, 15)
        .forEach(r => add(r, W.some(w => w.no === String(r.bidNtceNo).trim()) ? '감시 공고' : ''));
    });

    // 2) 안전망: 감시 공고 중 개찰 시각이 지난 것 (30분마다)
    const lastSweep = Number(P.getProperty('lastSweep') || 0);
    if (force || now - lastSweep >= 30 * 60e3) {
      // 올포오션에서 참여·관심·담당인 입찰공고를 감시에 더한다 (같은 잠금 안이라 감시 목록이 엇갈리지 않는다)
      try { if (oceanSync_(W)) writeWatches_(W); } catch (e) { console.warn('올포오션 감시 가져오기 실패: ' + e); }
      const old = fmt_(new Date(now - 14 * 864e5));
      W.filter(w => { const o = String(w.opengDt || '').replace(/\D/g, '').slice(0, 12); return w.status === '대기' && (!o || (o <= fmt_(now) && o >= old)); })
        .forEach(w => {
          fetchAll_(SCRS + 'getOpengResultListInfo' + (w.kind || 'Servc') + 'PPSSrch', { inqryDiv: '3', bidNtceNo: w.no }, 20, 1)
            .forEach(r => { r._via = ''; add(r, '감시 공고'); });
        });
      P.setProperty('lastSweep', String(now.getTime()));
    }
    P.setProperty('lastRun', String(now.getTime()));
    P.setProperty('lastRunText', kstFmt_(now, 'yyyy-MM-dd HH:mm'));

    // 3) 처음 보는 결과만. 감시 공고가 아니면 참가업체 목록을 받아 우리 회사·동종업체가 있을 때만 알린다
    const seen = {};
    rows_(sheet_('결과')).forEach(r => { seen[r[1] + '|' + r[2]] = 1; });
    const cache = CacheService.getScriptCache();   // 확인했지만 알릴 것이 없던 결과 (6시간 기억 → 같은 결과를 다시 묻지 않음)
    const todo = Object.keys(found).filter(k => {
      const st = found[k].progrsDivCdNm || '개찰';
      return !seen[k + '|' + st] && !cache.get('chk|' + k + '|' + st);
    });
    // 참가업체 목록이 필요한 것(개찰완료)을 한꺼번에(병렬로) 받는다
    const need = todo.filter(k => (found[k].progrsDivCdNm || '') === '개찰완료');
    const lists = biddersMany_(need.map(k => found[k]), s);
    // 업체 사전: 참가업체·1순위의 업체명과 사업자번호를 모아 둔다 (부정당업체 검색에서 이름→사업자번호)
    try {
      const pairs = [];
      Object.keys(lists).forEach(k => lists[k].forEach(b => pairs.push([b.bizno, b.name])));
      Object.keys(found).forEach(k => { const t = parseTop_(found[k].opengCorpInfo); if (t) pairs.push([t.bizno, t.name]); });
      coDictAdd_(pairs);
    } catch (e) { console.warn('업체 사전 저장 실패: ' + e); }
    let changed = false;
    const rivalNew = [];
    todo.forEach(k => {
      const raw = found[k], status = raw.progrsDivCdNm || '개찰';
      let bd = lists[k];
      // 유찰·재입찰은 참가업체 목록 대신 1순위 정보(opengCorpInfo)만 본다
      if (!bd) { const t = parseTop_(raw.opengCorpInfo); bd = t ? [markCo_({ rank: 1, name: t.name, amount: Number(t.amount) || 0, rate: Number(t.rate) || 0, rmrk: '' }, s)] : []; }
      // 감시 공고에 적어 둔 컨소시엄 대표사는 우리로 본다 (알림 보내기 전에)
      const lw = W.find(w => w.lead && w.no === String(raw.bidNtceNo).trim());
      const pw = W.find(w => w.no === String(raw.bidNtceNo).trim() && Number(w.price));
      if (pw) raw._price = Number(pw.price);
      if (lw) bd.forEach(b => { if (coNorm_(b.name).indexOf(coNorm_(lw.lead)) >= 0) { b.mine = true; b.rival = false; b.cons = true; } });
      const hasMine = bd.some(b => b.mine), hasRival = bd.some(b => b.rival);
      // 경쟁사 수첩: 참가업체 전체 순위를 '전적'에 쌓는다 (추가 호출 없음)
      if ((hasMine || hasRival) && lists[k] && lists[k].length) rivalNew.push(rivalRow_(raw, lists[k]));
      if (!raw._via) raw._via = hasMine ? '우리 회사 참여' : hasRival && !excluded_(raw.bidNtceNm, (raw.ntceInsttNm || '') + ' ' + (raw.dminsttNm || ''), s) ? '동종업체 참여' : '';
      if (!raw._via) { cache.put('chk|' + k + '|' + status, '1', 21600); return; }
      const r = buildResult_(raw, s, bd);
      addResult_(r);
      notify_(r, s);
      newCount++;
      W.forEach(w => { if (w.no === r.no) { w.status = status; changed = true; } });
    });
    if (changed) writeWatches_(W);
    if (rivalNew.length) { try { rivalAppend_(rivalNew); } catch (e) { console.warn('전적 저장 실패: ' + e); } }
    try { consortFix_(); } catch (e) { console.warn('컨소시엄 확인 실패: ' + e); }
    P.deleteProperty('lastErrText');
  } catch (e) {
    console.error(e);
    P.setProperty('lastErrText', kstFmt_(new Date(), 'MM/dd HH:mm') + ' ' + plain_(e));
    reportError_(e);
    if (force) throw e;
  } finally {
    lock.releaseLock();
  }
  return newCount;
}


function buildResult_(raw, s, given) {
  const top = parseTop_(raw.opengCorpInfo);
  const r = {
    key: keyOf_(raw), at: kstFmt_(new Date(), 'yyyy-MM-dd HH:mm'),
    no: String(raw.bidNtceNo).trim(), ord: raw.bidNtceOrd || '', cls: raw.bidClsfcNo || '', rbid: raw.rbidNo || '',
    name: raw.bidNtceNm || '', org: raw.ntceInsttNm || '', demand: raw.dminsttNm || '', opengDt: raw.opengDt || '',
    status: raw.progrsDivCdNm || '개찰', prtcpt: Number(raw.prtcptCnum || 0), via: raw._via || '',
    top: top ? { name: top.name, amount: Number(top.amount) || 0, rate: Number(top.rate) || 0 } : null, mine: null, bidders: [],
    price: Number(raw.presmptPrce || raw.asignBdgtAmt || raw._price || 0) || 0,
  };
  if (!r.price) r.price = noticePrice_(r.no, raw._kind);
  const all = given || (r.status === '개찰완료' ? bidders_(r, s) : []);
  const mine = all.filter(b => b.mine)[0];
  if (mine) r.mine = { rank: mine.rank, amount: mine.amount, rate: mine.rate, name: mine.name, cons: !!mine.cons };
  r.ours = all.filter(b => b.mine).map(b => ({ name: b.name, rank: b.rank, amount: b.amount, rate: b.rate, cons: !!b.cons }));
  r.rivals = all.filter(b => b.rival).map(b => ({ name: b.name, rank: b.rank, amount: b.amount, rate: b.rate }));
  // 상위 10곳 + 그 밖의 우리·동종업체
  r.bidders = all.slice(0, 10).concat(all.slice(10).filter(b => b.mine || b.rival));
  return r;
}

/** 업체 이름 비교용: (주)·주식회사·빈칸·대소문자를 빼고 비교 */
function coNorm_(x) { return String(x || '').replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\s/g, '').toLowerCase(); }
/** 동종업체 비교용: 회사 형태·기호까지 빼고 '이름 전체가 같을 때만' 같은 업체로 본다 (GC ≠ MGC, 2026-12 사용자 요청) */
function coKey_(x) {
  return coNorm_(x).replace(/\(사\)|\(재\)|\(합\)|\(유한\)|사단법인|재단법인|합자회사|합명회사|유한책임회사|협동조합|co\.?,?ltd\.?|inc\.?|corp\.?|corporation|company|[.,·&\-_'"()\[\]]/g, '');
}
function markCo_(b, s) {
  const n = coNorm_(b.name), biz = String(s.myBizno || '').replace(/\D/g, '');
  const mineList = (s.myCompanies && s.myCompanies.length ? s.myCompanies : [s.myName]).map(coNorm_).filter(Boolean);
  b.mine = (biz && String(b.bizno || '').replace(/\D/g, '') === biz) || mineList.some(m => n.indexOf(m) >= 0);
  const k = coKey_(b.name);
  b.rival = !b.mine && (s.rivals || []).map(coKey_).filter(Boolean).some(m => k === m);
  return b;
}

/** 여러 개찰결과의 참가업체 목록을 한꺼번에(10개씩 병렬). 결과: { 키: [업체…] } */
function biddersMany_(raws, s) {
  const out = {};
  if (!raws.length) return out;
  const res = fetchMany_(raws.map(r => ({ url: SCRS + 'getOpengResultListInfoOpengCompt',
    params: Object.assign({ numOfRows: 200, pageNo: 1, bidNtceNo: String(r.bidNtceNo).trim() }, r.bidNtceOrd ? { bidNtceOrd: r.bidNtceOrd } : {}) })));
  res.forEach((x, i) => {
    if (x.err) { console.warn('참가업체 조회 실패 ' + raws[i].bidNtceNo + ': ' + x.err); return; }
    const r = raws[i], it = x.body.items, items = Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : [];
    out[keyOf_(r)] = items
      .filter(b => (!r.bidClsfcNo || !b.bidClsfcNo || b.bidClsfcNo === r.bidClsfcNo) && (!r.rbidNo || !b.rbidNo || b.rbidNo === r.rbidNo))
      .map(b => markCo_({ rank: Number(b.opengRank) || 0, name: b.prcbdrNm || '', bizno: b.prcbdrBizno || '', amount: Number(b.bidprcAmt) || 0,
        rate: Number(b.bidprcrt) || 0, rmrk: String(b.rmrk || '').trim() }, s))
      .sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9));
  });
  return out;
}

/** 업체별 개찰순위 */
function bidders_(r, s) {
  try {
    const p = { bidNtceNo: r.no };
    if (r.ord) p.bidNtceOrd = r.ord;
    return fetchAll_(SCRS + 'getOpengResultListInfoOpengCompt', p, 100, 3)
      .filter(b => (!r.cls || !b.bidClsfcNo || b.bidClsfcNo === r.cls) && (!r.rbid || !b.rbidNo || b.rbidNo === r.rbid))
      .map(b => markCo_({ rank: Number(b.opengRank) || 0, name: b.prcbdrNm || '', bizno: b.prcbdrBizno || '', amount: Number(b.bidprcAmt) || 0,
        rate: Number(b.bidprcrt) || 0, rmrk: String(b.rmrk || '').trim() }, s))
      .sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9));
  } catch (e) { console.warn('업체별 순위 조회 실패: ' + e); return []; }
}

/** 앱에서 상세를 열 때 업체별 순위가 없으면 그때 받는다 */
function detail_(key, no, ord) {
  const s = settings_();
  const parts = String(key || '').split('|');
  return bidders_({ no: no || parts[0], ord: ord || parts[1] || '', cls: parts[2] || '', rbid: parts[3] || '' }, s).slice(0, 30);
}

// ════════════════════════ 알림 보내기 ════════════════════════

function notify_(r, s) {
  const sent = { mail: false, tg: false, tgErr: '' };
  const subject = '[' + r.status + '] ' + r.name
    + (r.top ? ' — 1순위 ' + r.top.name + (r.top.rate ? ' (' + rate_(r.top.rate) + ')' : '') : '')
    + (r.mine ? ' / 우리 ' + (r.mine.rank || '-') + '위' : '')
    + (!r.mine && (r.rivals || []).length ? ' / 동종 ' + r.rivals[0].name.replace(/\(주\)|주식회사/g, '').trim() + ' ' + (r.rivals[0].rank || '-') + '위' : '');
  const lines = [
    '공고번호: ' + r.no + '-' + (r.ord || '000') + ' · ' + r.via,
    '기관: ' + r.org + (r.demand && r.demand !== r.org ? ' / ' + r.demand : ''),
    '개찰: ' + r.opengDt + ' · 참가 ' + r.prtcpt + '개사',
  ];
  if (r.price) lines.push('사업금액: ' + won_(r.price) + ' (' + eok_(r.price) + ')');
  const noAmt = !(r.bidders || []).some(b => b.amount) && !(r.top && r.top.amount);
  if (noAmt && r.status === '개찰완료') lines.push('투찰금액: 나라장터에 아직 공개되지 않았어요');
  if (r.top) lines.push('1순위: ' + r.top.name + amt_(r.top));
  if ((r.ours || []).length) lines.push('우리 회사: ' + r.ours.map(b => b.name + ' ' + (b.rank || '순위없음') + '위' + amt_(b)).join(' · '));
  else if (r.mine) lines.push('우리 회사: ' + (r.mine.rank || '순위없음') + '위' + amt_(r.mine));
  if ((r.rivals || []).length) lines.push('동종업체: ' + r.rivals.map(b => b.name + ' ' + (b.rank || '순위없음') + '위' + amt_(b)).join(' · '));

  if (s.mail) {
    const table = r.bidders.length && !noAmt ? '<table cellpadding="5" style="border-collapse:collapse;font-size:13px">'
      + '<tr style="background:#e9f2fa"><th>순위</th><th align="left">업체</th><th align="right">투찰금액</th><th align="right">투찰률</th></tr>'
      + r.bidders.map(b => '<tr style="border-top:1px solid #ddd' + (b.mine ? ';background:#fff4c2;font-weight:bold' : b.rival ? ';background:#e1eefb' : '') + '"><td>' + (b.rank || '-') + '</td><td>'
        + esc_(b.name) + (b.rmrk && b.rmrk !== '정상' ? ' <small>(' + esc_(b.rmrk) + ')</small>' : '') + '</td><td align="right">' + won_(b.amount) + '</td><td align="right">' + rate_(b.rate) + '</td></tr>').join('')
      + '</table>' : '';
    MailApp.sendEmail({
      to: s.email || Session.getEffectiveUser().getEmail(), subject: subject.slice(0, 250),
      body: lines.join('\n') + '\n\n' + APP_URL,
      htmlBody: '<div style="font-family:sans-serif"><h3 style="color:#2b6ca3;margin:0 0 8px">' + esc_(r.name) + '</h3><p>'
        + lines.map(esc_).join('<br>') + '</p>' + table + '<p><a href="' + APP_URL + '">개찰알림 앱에서 보기</a></p></div>',
    });
    sent.mail = true;
  }
  if (s.telegram) {
    sent.tg = tg_(subject + '\n\n' + lines.join('\n') + (r.bidders.length ? '\n\n' + r.bidders.slice(0, 5).map(b =>
      (b.rank || '-') + '. ' + b.name + amt_(b) + (b.mine ? ' ◀ 우리' : b.rival ? ' ◀ 동종' : '')).join('\n') : '') + '\n\n' + APP_URL);
    if (!sent.tg) sent.tgErr = P.getProperty('TG_TOKEN') ? '봇에게 먼저 말을 걸고 testTelegram 을 실행해 보세요' : 'TG_TOKEN 이 없어요';
  }
  if (pushCount_()) {   // 휴대폰 알림: 켜 둔 휴대폰 모두에
    const res = pushTo_(() => true, ('[' + r.status + '] ' + r.name).slice(0, 60),
      [r.top ? '1순위 ' + r.top.name + (r.top.amount ? ' ' + eok_(r.top.amount) : '') : '', r.mine ? '우리 ' + (r.mine.rank || '-') + '위' + (r.mine.amount ? ' ' + eok_(r.mine.amount) : '') : '',
       r.price && !(r.top && r.top.amount) ? '사업 ' + eok_(r.price) : '',
       !r.mine && (r.rivals || []).length ? '동종 ' + r.rivals[0].name.replace(/\(주\)|주식회사/g, '').trim() + ' ' + (r.rivals[0].rank || '-') + '위' : '',
       '참가 ' + r.prtcpt + '개사'].filter(Boolean).join(' · '));
    sent.push = res.some(x => /^20[01]/.test(x));
    if (!sent.push) sent.pushErr = res[0] || '';
  }
  return sent;
}

/** 텔레그램 (스크립트 속성 TG_TOKEN · TG_CHAT_ID). 채팅 번호가 없으면 봇에게 온 메시지에서 찾아 기억한다 */
function tg_(text) {
  const token = P.getProperty('TG_TOKEN'); if (!token) return false;
  let chat = P.getProperty('TG_CHAT_ID');
  if (!chat) {
    try {
      const u = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates', { muteHttpExceptions: true }).getContentText());
      const m = (u.result || []).map(x => x.message || x.channel_post).filter(Boolean).pop();
      if (m) { chat = String(m.chat.id); P.setProperty('TG_CHAT_ID', chat); }
    } catch (e) {}
  }
  if (!chat) return false;
  const r = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'post', muteHttpExceptions: true, payload: { chat_id: chat, text: text.slice(0, 4000), disable_web_page_preview: 'true' },
  });
  if (r.getResponseCode() !== 200) console.warn('텔레그램 보내기 실패: ' + r.getContentText());
  return r.getResponseCode() === 200;
}

/** 텔레그램만 따로 시험 (나라장터 API 없이). 실패하면 이유를 쉬운 말로 로그에 남긴다 */
function testTelegram() {
  const token = (P.getProperty('TG_TOKEN') || '').trim();
  if (!token) throw new Error('스크립트 속성에 TG_TOKEN(봇 토큰)이 없어요');
  const me = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getMe', { muteHttpExceptions: true }).getContentText());
  if (!me.ok) throw new Error('봇 토큰이 맞지 않아요. BotFather가 준 토큰 전체(숫자:영문)를 앞뒤 빈칸 없이 넣어 주세요');
  console.log('봇 확인: @' + me.result.username);
  let chat = (P.getProperty('TG_CHAT_ID') || '').trim();
  if (!chat) {
    const u = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/getUpdates', { muteHttpExceptions: true }).getContentText());
    const m = (u.result || []).map(x => x.message || x.channel_post).filter(Boolean).pop();
    if (!m) throw new Error('@' + me.result.username + ' 대화방에서 시작(/start)을 누르거나 아무 말이나 보낸 뒤 다시 실행해 주세요');
    chat = String(m.chat.id); P.setProperty('TG_CHAT_ID', chat);
    console.log('대화방 번호를 찾아 저장했어요: ' + chat);
  }
  const r = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'post', muteHttpExceptions: true, payload: { chat_id: chat, text: '[개찰알림] 텔레그램 연결 시험이에요. 이 메시지가 보이면 성공!' },
  }).getContentText());
  if (r.ok) { console.log('보냈어요. @' + me.result.username + ' 대화방을 확인하세요'); return; }
  const d = String(r.description || '');
  if (/chat not found/i.test(d)) throw new Error('대화방(' + chat + ')을 못 찾았어요. @' + me.result.username + ' 대화방에서 시작(/start)을 누른 뒤, TG_CHAT_ID를 지우고 다시 실행해 주세요');
  if (/blocked/i.test(d)) throw new Error('봇이 차단돼 있어요. 텔레그램에서 @' + me.result.username + ' 차단을 풀어 주세요');
  throw new Error('텔레그램 오류: ' + d);
}

/** 같은 오류는 하루 한 번만 메일로 */
function reportError_(e) {
  const msg = plain_(e), key = day_() + '|' + msg.slice(0, 60);
  if (P.getProperty('lastErrMail') === key) return;
  P.setProperty('lastErrMail', key);
  const s = settings_();
  try { MailApp.sendEmail(s.email || Session.getEffectiveUser().getEmail(), '[개찰알림 오류] ' + msg.slice(0, 80), msg + '\n\n' + (e && e.stack || '')); } catch (x) {}
  if (s.telegram) tg_('[개찰알림 오류] ' + msg);
}

// ════════════════════════ 위젯 ════════════════════════

function widget_() {
  const R = results_(20), W = watches_(), today = kstFmt_(new Date(), 'yyyy-MM-dd');
  const next = W.filter(w => w.status === '대기' && w.opengDt && String(w.opengDt) >= kstFmt_(new Date(), 'yyyy-MM-dd HH:mm'))
    .sort((a, b) => String(a.opengDt).localeCompare(String(b.opengDt)))[0];
  return {
    unread: R.filter(r => !r.read).length,
    today: R.filter(r => String(r.at).indexOf(today) === 0).length,
    waiting: W.filter(w => w.status === '대기').length,
    next: next ? { name: next.name, opengDt: next.opengDt } : null,
    items: R.slice(0, 6).map(r => ({ key: r.key, name: r.name, org: r.org, status: r.status, at: r.at, read: r.read,
      top: r.top ? r.top.name : '', rate: r.top ? r.top.rate : 0, mine: r.mine ? r.mine.rank : 0 })),
    lastRun: P.getProperty('lastRunText') || '',
  };
}

// ════════════════════════ 부정당업체 검색 ════════════════════════

/** 업체 이름(또는 사업자번호 10자리)으로 부정당제재 여부를 확인한다.
 *  이름이면 ① 조달업체 기본정보에서 사업자번호를 찾고 ② 그 번호마다 제재 내역을 조회한다.
 *  ③ 최근 3년 제재 목록에서 이름이 맞는 업체도 함께 붙인다(기본정보에 없는 업체 대비) */
function debar_(text) {
  text = String(text || '').trim();
  if (!text) throw new Error('업체 이름이나 사업자번호를 넣어 주세요');
  TRACE = [];
  const digits = text.replace(/[^\d]/g, ''), byNo = {};
  const put = (bizno, info) => {
    bizno = String(bizno || '').replace(/[^\d]/g, ''); if (bizno.length !== 10) return null;
    const o = byNo[bizno] = byNo[bizno] || { bizno: bizno, name: '', ceo: '', addr: '', kind: '', sanctions: [] };
    Object.keys(info || {}).forEach(k => { if (info[k] && !o[k]) o[k] = info[k]; });
    return o;
  };
  const isNo = /^\d{10}$/.test(digits) && !/[가-힣A-Za-z]/.test(text);
  const key = coNorm_(text);
  if (isNo) put(digits, {});
  else {
    // ① 업체 사전(개찰 참가업체·제재 이력에서 모은 이름)에서 같은 이름·이름이 들어간 업체
    const dict = companies_();
    dict.forEach(c => { const n = coNorm_(c.name); if (n === key || (key.length >= 2 && n.indexOf(key) >= 0)) put(c.bizno, { name: c.name, match: n === key ? 'exact' : 'part' }); });
    TRACE.push({ api: '업체 사전(' + dict.length + '곳)', n: Object.keys(byNo).length, calls: 0 });
    // ② 같은 이름이 없으면 나라장터 조달업체 기본정보에서 (주)·주식회사를 붙여 가며 찾는다
    if (!Object.keys(byNo).some(b => byNo[b].match === 'exact')) {
      corpByName_(text).forEach(c => put(c.bizno, { name: c.corpNm, ceo: c.ceoNm, addr: [c.rgnNm || '', c.adrs || ''].join(' ').trim(), kind: c.corpBsnsDivNm,
        match: coNorm_(c.corpNm) === key ? 'exact' : 'part' }));
      Object.keys(byNo).forEach(b => { if (byNo[b].name && dict.every(c => c.bizno !== b)) coDictAdd_([[b, byNo[b].name]]); });
    }
    // ③ 오타 대비: 같은 이름이 없으면 비슷한 이름(한두 글자 다른 것)도 보여 준다
    if (!Object.keys(byNo).some(b => byNo[b].match === 'exact')) {
      dict.map(c => ({ c: c, sc: similar_(key, coNorm_(c.name)) })).filter(x => x.sc >= 0.5 && !byNo[x.c.bizno])
        .sort((a, b) => b.sc - a.sc).slice(0, 6).forEach(x => put(x.c.bizno, { name: x.c.name, match: 'similar' }));
    }
  }
  // 같은 이름 → 이름이 들어간 것 → 비슷한 이름 순, 최대 15곳
  const rank = o => o.match === 'exact' || coNorm_(o.name) === key ? 0 : o.match === 'similar' ? 2 : 1;
  let list = Object.keys(byNo).map(k => byNo[k])
    .sort((a, b) => rank(a) - rank(b) || String(a.name).length - String(b.name).length).slice(0, 15);
  // 사업자번호마다 제재 내역 (조회 시점에 유효한 제재)
  const res = fetchMany_(list.map(o => ({ url: USR + 'getUnptRsttCorpInfo02', params: { numOfRows: 100, pageNo: 1, inqryDiv: '1', bizno: o.bizno } })));
  let errs = 0, lastErr = '';
  res.forEach((r, i) => {
    if (r.err) { errs++; lastErr = r.err; list[i].error = '제재 조회 실패'; return; }
    items_(r.body).forEach(x => { list[i].name = list[i].name || x.corpNm || ''; list[i].sanctions.push(sanction_(x)); });
  });
  TRACE.push({ api: '제재 조회(사업자번호)', n: list.length, calls: res.length, err: errs ? errs + '번 실패: ' + lastErr : '' });
  // 사업자번호로 넣었는데 이름을 모르면 기본정보에서 채운다
  if (isNo && list[0] && !list[0].ceo) {
    try { const c = items_(call_(USR + 'getPrcrmntCorpBasicInfo02', { numOfRows: 1, pageNo: 1, inqryDiv: '3', bizno: digits }))[0];
      if (c) Object.assign(list[0], { name: list[0].name || c.corpNm, ceo: c.ceoNm, addr: [c.rgnNm || '', c.adrs || ''].join(' ').trim(), kind: c.corpBsnsDivNm }); } catch (e) {}
  }
  // 지난 제재까지: 이력 시트에서 같은 사업자번호를 붙인다
  let hist = []; try { hist = history_(); } catch (e) {}
  list.forEach(o => hist.forEach(h => { if (h.bizno === o.bizno) { o.sanctions.push(h); if (!o.name) o.name = h.corpNm; } }));
  const today = kstFmt_(new Date(), 'yyyy-MM-dd');
  list.forEach(o => {
    const seen = {};
    o.sanctions = o.sanctions.filter(x => { const k = [x.start, x.end, x.instt, x.doc].join('|'); if (seen[k]) return false; seen[k] = 1; return true; })
      .sort((a, b) => ((b.end >= today) - (a.end >= today)) || String(b.start).localeCompare(String(a.start)));
    o.active = o.sanctions.some(x => !x.end || x.end >= today);
  });
  list.forEach(o => { o.match = rank(o) === 0 ? 'exact' : o.match === 'similar' ? 'similar' : 'part'; });
  list.sort((a, b) => (rank(a) - rank(b)) || (b.active - a.active) || (b.sanctions.length - a.sanctions.length));
  return { items: list, today: today, note: list.length ? '' : traceText_() };
}

function items_(body) { const it = body && body.items; return Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : []; }

function sanction_(x) {
  const d = v => { const m = String(v || '').match(/(\d{4})[-.\/]?(\d{2})[-.\/]?(\d{2})/); return m ? m[1] + '-' + m[2] + '-' + m[3] : ''; };
  return { doc: x.unptRsttDocNm || '', start: d(x.rsttBgnDate), end: d(x.rsttEndDate),
    instt: x.insttNm || '', law: x.lawordNm || '', clause: x.lawordArtclClause || '', reason: x.lawordArtclClauseCdNm || x.enfcPrvNm || '',
    status: x.rsttProgrsNm || '', months: x.rsttPrdMonthNum || '', days: x.rsttPrdDayNum || '', posted: String(x.ntfcnDt || '').slice(0, 10) };
}

/** 업체명 → 조달업체 기본정보 목록. 업체명은 조회구분 1(등록일)·2(변경일)에서만 받으므로 기간을 아주 길게 준다.
 *  긴 기간을 주면 0건이 와서 1년씩 나눠 부른다 */
function corpByName_(name) {
  const now = new Date(), clean = String(name).replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, '').trim();
  const seen = {}, out = [];
  const take = (res, label, calls) => {
    let n = 0, errs = 0, lastErr = '';
    res.forEach(r => { if (r.err) { errs++; lastErr = r.err; return; }
      items_(r.body).forEach(c => { const b = String(c.bizno || ''); n++; if (b && !seen[b]) { seen[b] = 1; out.push(c); } }); });
    TRACE.push({ api: label, n: n, calls: calls, err: errs ? errs + '번 실패: ' + lastErr : '' });
  };
  const call = (names, div, from, to) => names.map(nm => ({ url: USR + 'getPrcrmntCorpBasicInfo02', params: { numOfRows: 100, pageNo: 1, inqryDiv: div, inqryBgnDt: fmt_(from), inqryEndDt: fmt_(to), corpNm: nm } }));
  // 이 API는 기간을 길게 주면 0건이 온다(시험: 1년은 되고 1990년~지금은 0건). 그래서 1년씩 나눠 묻는다.
  // 업체명은 '포함' 검색이라 '올포랜드'로 '주식회사 올포랜드'가 나온다.
  const yearAgo = k => { const d = new Date(now); d.setFullYear(d.getFullYear() - k); return d; };
  const run = (names, label, divs, k0, k1) => {
    const L = [];
    for (let k = k0; k < k1; k++) divs.forEach(dv => L.push.apply(L, call(names, dv, yearAgo(k + 1), k ? yearAgo(k) : now)));
    take(fetchMany_(L), '기본정보 ' + label, L.length);
  };
  const names = [...new Set([clean || name, name].filter(Boolean))];
  const q = '"' + names[0] + '"';
  // 1) 최근 3년 안에 정보를 바꾼 업체(대부분 해마다 갱신한다)
  run(names, q + ' 변경일 최근 3년', ['2'], 0, 3);
  // 2) 없으면 등록일·변경일 10년까지
  if (!out.length) run(names, q + ' 등록·변경 3~10년', ['1', '2'], 3, 10);
  if (!out.length) run(names, q + ' 등록 최근 3년', ['1'], 0, 3);
  return out;
}

// ════════════════════════ 등록 업종 (입찰참가자격) ════════════════════════
/* 조달청 사용자정보 서비스의 '조달업체 업종정보'로 업체가 나라장터에 등록한 업종(정보통신공사업 0036, 소프트웨어사업자 1468 등)을 본다.
   사업자번호(10자리) 또는 업체명. 업체명이면 기본정보에서 같은 이름의 사업자번호를 먼저 찾는다. 6시간 기억 */
function corpIndustry_(text) {
  text = String(text || '').trim(); if (!text) throw new Error('업체 이름이나 사업자번호를 넣어 주세요');
  TRACE = [];
  let bizno = text.replace(/[^\d]/g, ''), name = '';
  if (!(bizno.length === 10 && !/[가-힣A-Za-z]/.test(text))) {
    const key = coNorm_(text), L = corpByName_(text), c = L.find(x => coNorm_(x.corpNm) === key) || L[0];
    if (!c) return { bizno: '', name: text, items: [], note: '나라장터에서 이 이름의 업체를 찾지 못했어요. 사업자번호로 찾아 보세요' };
    bizno = String(c.bizno).replace(/[^\d]/g, ''); name = c.corpNm;
  }
  const C = CacheService.getScriptCache(), ck = 'ind|' + bizno, hit = C.get(ck);
  if (hit) return JSON.parse(hit);
  // 조회구분은 서비스 판에 따라 달라 차례로 해 본다 (사업자번호로 받는 조합이 나오면 그만)
  const tries = [{ inqryDiv: '3', bizno: bizno }, { inqryDiv: '2', bizno: bizno }, { inqryDiv: '1', bizno: bizno }, { bizno: bizno }];
  let rows = [], used = null, lastErr = '';
  for (let i = 0; i < tries.length && !rows.length; i++) {
    try { rows = items_(call_(USR + 'getPrcrmntCorpIndstrytyInfo02', Object.assign({ numOfRows: 100, pageNo: 1 }, tries[i]))); used = tries[i]; }
    catch (e) { lastErr = String(e.message || e); if (/LIMITED|한도|SERVICE_KEY|인증/i.test(lastErr)) break; }
  }
  rows = rows.filter(x => !x.bizno || String(x.bizno).replace(/[^\d]/g, '') === bizno);
  const d = v => { const m = String(v || '').match(/(\d{4})[-.\/]?(\d{2})[-.\/]?(\d{2})/); return m ? m[1] + '-' + m[2] + '-' + m[3] : ''; };
  const pick = (x, re) => { const k = Object.keys(x).find(k => re.test(k)); return k ? String(x[k] == null ? '' : x[k]).trim() : ''; };
  const items = rows.map(x => ({ cd: pick(x, /^indstrytyCd$|indstryty.*Cd$|indutyCd/i), nm: pick(x, /^indstrytyNm$|indstryty.*Nm$|indutyNm/i),
    reg: d(pick(x, /rgstDt|rgstDate/i)), exp: d(pick(x, /vldPrd.*(Exprt|End)|exprtnDt|vldPrdExprtDt/i)), main: /^(Y|대표)/.test(pick(x, /rprsnt/i)),
    status: pick(x, /stts|stat|sttus/i) }))
    .filter(x => x.nm || x.cd).sort((a, b) => (b.main - a.main) || a.cd.localeCompare(b.cd));
  if (!name && rows[0]) name = rows[0].corpNm || '';
  const out = { bizno: bizno, name: name, items: items, at: now_(), fields: rows[0] ? Object.keys(rows[0]) : [],
    note: items.length ? '' : (lastErr ? '업종 조회 실패: ' + lastErr.slice(0, 120) : '나라장터에 등록된 업종을 받지 못했어요') + (used ? '' : '') };
  if (items.length) { try { C.put(ck, JSON.stringify(out), 21600); } catch (e) {} }
  return out;
}
/* 우리 회사(설정 '우리 회사' 이름·사업자번호) 등록 업종을 하루 한 번 '업종' 탭에 적어 둔다 — 다른 앱·사무실이 읽기만 한다 */
function ourIndustryDaily_(force) {
  if (!force && P.getProperty('ourIndDay') === day_()) return;
  const s = settings_(), r = corpIndustry_(String(s.myBizno || '').replace(/[^\d]/g, '').length === 10 ? s.myBizno : (s.myName || '올포랜드'));
  const ss = book_(), sh = ss.getSheetByName('업종') || ss.insertSheet('업종');
  const head = ['확인 시각', '사업자번호', '업체명', '업종코드', '업종명', '등록일', '유효기간 끝', '대표업종', '상태'];
  const rows = r.items.length ? r.items.map(x => [r.at, "'" + r.bizno, r.name, "'" + x.cd, x.nm, x.reg, x.exp, x.main ? 'Y' : '', x.status])
    : [[r.at, "'" + r.bizno, r.name, '', '(없음) ' + (r.note || ''), '', '', '', '']];
  sh.clearContents(); sh.getRange(1, 1, 1, head.length).setValues([head]); sh.getRange(2, 1, rows.length, head.length).setValues(rows);
  sh.getRange(rows.length + 3, 1).setValue('받은 칸: ' + (r.fields || []).join(', '));
  P.setProperty('ourIndDay', day_());
  return r;
}
/** 편집기에서 바로 확인할 때: 우리 회사 업종을 지금 받아 '업종' 탭에 적는다 */
function checkOurIndustry() { const r = ourIndustryDaily_(true); Logger.log(JSON.stringify(r, null, 1)); }

/** 업체 사전 ('업체' 시트: 사업자번호 | 업체명). 개찰 참가업체·제재 이력에서 모은다 */
let CODICT = null;
function coSheet_() {
  const ss = book_();
  let sh = ss.getSheetByName('업체');
  if (!sh) { sh = ss.insertSheet('업체'); sh.appendRow(['사업자번호', '업체명', '모은 날']); }
  return sh;
}
function companies_() {
  if (CODICT) return CODICT;
  const map = {};
  rows_(coSheet_()).forEach(r => { const b = String(r[0]).replace(/\D/g, '').padStart(10, '0'); if (b !== '0000000000' && r[1]) map[b] = String(r[1]); });
  try { history_().forEach(h => { if (h.bizno && !map[h.bizno]) map[h.bizno] = h.corpNm; }); } catch (e) {}
  CODICT = Object.keys(map).map(b => ({ bizno: b, name: map[b] }));
  return CODICT;
}
function coDictAdd_(pairs) {
  const sh = coSheet_(), n = sh.getLastRow();
  const have = {};
  if (n > 1) sh.getRange(2, 1, n - 1, 1).getValues().forEach(r => have[String(r[0]).replace(/\D/g, '').padStart(10, '0')] = 1);
  const today = kstFmt_(new Date(), 'yyyy-MM-dd'), add = [];
  pairs.forEach(([b, nm]) => { b = String(b || '').replace(/\D/g, ''); if (b.length !== 10 || !nm || have[b]) return; have[b] = 1; add.push([b, String(nm).trim(), today]); });
  if (!add.length) return 0;
  const rg = sh.getRange(n + 1, 1, add.length, 3);
  try { rg.setNumberFormat('@'); } catch (e) {}
  rg.setValues(add);
  CODICT = null;
  return add.length;
}

/** 이름이 얼마나 비슷한지 0~1: 두 글자씩 묶어 겹치는 비율, 한 글자 오타는 0.8 이상 */
function similar_(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (Math.abs(a.length - b.length) <= 1 && a.length >= 3) {   // 한 글자 다르거나 빠진 것
    let i = 0, j = 0, diff = 0;
    while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } diff++; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } if (diff > 1) break; }
    diff += (a.length - i) + (b.length - j);
    if (diff <= 1) return 0.85;
  }
  const bg = t => { const o = {}; for (let k = 0; k < t.length - 1; k++) o[t.substr(k, 2)] = (o[t.substr(k, 2)] || 0) + 1; return o; };
  const A = bg(a), B = bg(b); let inter = 0, na = 0, nb = 0;
  Object.keys(A).forEach(k => { na += A[k]; if (B[k]) inter += Math.min(A[k], B[k]); });
  Object.keys(B).forEach(k => nb += B[k]);
  return na + nb ? 2 * inter / (na + nb) : 0;
}

/** 처음 한 번: 업체 사전을 채운다 — 받은 결과 시트의 참가업체 + 최근 30일 개찰 1순위 업체 + 제재 이력 */
function seedCompanies_() {
  const pairs = [];
  rows_(sheet_('결과')).forEach(r => { try { const o = JSON.parse(r[r.length - 1] || '{}'); (o.bidders || []).concat(o.ours || [], o.rivals || [], o.top ? [o.top] : []).forEach(b => pairs.push([b.bizno, b.name])); } catch (e) {} });
  const now = new Date(), L = [];
  ['Servc', 'Thng', 'Cnstwk'].forEach(k => { for (let d = 0; d < 30; d += 7) L.push({ url: SCRS + 'getOpengResultListInfo' + k, params: { numOfRows: 999, pageNo: 1, inqryDiv: '1', inqryBgnDt: fmt_(new Date(now - (d + 7) * 864e5)), inqryEndDt: fmt_(new Date(now - d * 864e5)) } }); });
  fetchMany_(L).forEach(r => { if (!r.err) items_(r.body).forEach(x => { const t = parseTop_(x.opengCorpInfo); if (t) pairs.push([t.bizno, t.name]); }); });
  try { history_().forEach(h => pairs.push([h.bizno, h.corpNm])); } catch (e) {}
  return coDictAdd_(pairs);
}

/** 부정당제재 전체 이력(2016-09 이후, 끝난 제재 포함)을 '제재이력' 시트에 모아 두고 쓴다.
 *  사업자번호 조회(조회구분 1)는 지금 유효한 제재만 주므로, 지난 이력은 제재시작일자 조회(조회구분 2)로 모은다.
 *  처음·7일마다 전체를 다시 모으고, 12시간마다 최근 400일만 새로 받아 합친다 */
const HIST_COLS = ['bizno', 'corpNm', 'start', 'end', 'instt', 'law', 'clause', 'reason', 'status', 'doc', 'days', 'posted'];
let HIST = null;
function history_(force) {
  if (HIST && !force) return HIST;
  const ss = book_();
  let sh = ss.getSheetByName('제재이력');
  if (!sh) { sh = ss.insertSheet('제재이력'); sh.appendRow(HIST_COLS); }
  // 시트가 '2025-12-17'을 날짜로, 사업자번호를 숫자로 바꿔 버리므로 읽을 때 글자로 되돌린다
  const cell = v => v instanceof Date ? kstFmt_(v, 'yyyy-MM-dd') : String(v == null ? '' : v);
  const old = rows_(sh).map(r => { const o = {}; HIST_COLS.forEach((k, i) => o[k] = cell(r[i])); o.bizno = o.bizno.replace(/\D/g, '').padStart(10, '0'); return o; });
  const age = Date.now() - Number(P.getProperty('histAt') || 0);
  let list = old;
  if (force || !old.length || age > 7 * 864e5) list = sanctionsBetween_(new Date(2016, 8, 1), new Date(), old);
  else if (age > 12 * 3600e3) list = sanctionsBetween_(new Date(Date.now() - 400 * 864e5), new Date(), old);
  if (list !== old) {
    if (old.length) sh.getRange(2, 1, old.length, HIST_COLS.length).clearContent();
    if (list.length) { try { sh.getRange(2, 1, list.length, HIST_COLS.length).setNumberFormat('@'); } catch (e) {} }   // 글자 그대로 저장
    if (list.length) sh.getRange(2, 1, list.length, HIST_COLS.length).setValues(list.map(o => HIST_COLS.map(k => o[k] || '')));
  }
  HIST = list;
  return list;
}
function sanctionsBetween_(from, to, old) {
  const key = o => [o.bizno, o.start, o.end, o.instt, o.doc].join('|');
  const map = {}; (old || []).forEach(o => map[key(o)] = o);
  let W = Number(P.getProperty('histWin') || 92), got = 0, errs = 0, lastErr = '', calls = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const L = [];
    for (let e = +to; e > +from; e -= W * 864e5) {
      const b = new Date(Math.max(+from, e - W * 864e5 + 6e4));
      L.push({ url: USR + 'getUnptRsttCorpInfo02', params: { numOfRows: 999, pageNo: 1, inqryDiv: '2', inqryBgnDt: fmt_(b), inqryEndDt: fmt_(new Date(e)) } });
    }
    const eat = res => res.forEach(r => { if (r.err) { errs++; lastErr = r.err; return; }
      items_(r.body).forEach(x => { if (!x.bizno) return; got++; const o = sanction_(x); o.bizno = String(x.bizno); o.corpNm = x.corpNm || ''; map[key(o)] = o; }); });
    const first = fetchMany_(L), more = [];
    calls += L.length; eat(first);
    first.forEach((r, i) => { const t = Number(r.body && r.body.totalCount || 0);
      for (let pg = 2; pg <= Math.min(10, Math.ceil(t / 999)); pg++) more.push({ url: L[i].url, params: Object.assign({}, L[i].params, { pageNo: pg }) }); });
    if (more.length) { calls += more.length; eat(fetchMany_(more)); }
    if (got || errs || W <= 31) break;
    W = 31;   // 긴 기간에 0건을 주는 API가 있어 한 번은 짧게 잘라 다시
  }
  TRACE.push({ api: '제재 이력(' + W + '일씩)', n: got, calls: calls, err: errs ? errs + '번 실패: ' + lastErr : '' });
  if (got) P.setProperty('histWin', String(W));
  if (!errs && got) P.setProperty('histAt', String(Date.now()));
  return Object.keys(map).map(k => map[k]);
}

/** 직접 실행(처음 한 번 권장): 부정당제재 이력을 시트에 모은다. 1분 안팎 걸려요 */
function buildDebarHistory() {
  TRACE = [];
  const list = history_(true);
  console.log(traceText_());
  console.log('제재 이력 ' + list.length + '건을 「제재이력」 시트에 모았어요');
  const added = seedCompanies_();
  console.log('업체 사전에 ' + added + '곳을 더했어요 (지금 ' + companies_().length + '곳). 이후 개찰결과를 받을 때마다 참가업체가 자동으로 더해져요');
}

/** 직접 실행: 부정당업체 검색이 서버에서 어떻게 되는지 로그로 본다. 이름을 바꿔 실행해도 돼요 */
function debugDebar(name) {
  name = name || '올포랜드';
  // 조달업체 기본정보 API가 업체명 검색에 왜 0건을 주는지: 조건을 하나씩 바꿔 전체 건수(totalCount)를 본다
  const now = new Date(), clean = String(name).replace(/\(주\)|㈜|주식회사/g, '').trim();
  const probe = (label, prm) => {
    try { const b = call_(USR + 'getPrcrmntCorpBasicInfo02', Object.assign({ numOfRows: 3, pageNo: 1 }, prm));
      console.log('[시험] ' + label + ' → ' + (b.totalCount || 0) + '건 ' + items_(b).map(c => c.corpNm + '(' + c.bizno + ')').join(', ')); }
    catch (e) { console.log('[시험] ' + label + ' → 오류: ' + e.message); }
  };
  const ago = d => fmt_(new Date(now - d * 864e5));
  probe('업체명 없이 최근 1일 등록', { inqryDiv: '1', inqryBgnDt: ago(1), inqryEndDt: fmt_(now) });
  probe('업체명 없이 최근 30일 등록', { inqryDiv: '1', inqryBgnDt: ago(30), inqryEndDt: fmt_(now) });
  probe('업체명 없이 1990년부터 등록', { inqryDiv: '1', inqryBgnDt: '199001010000', inqryEndDt: fmt_(now) });
  probe('"' + clean + '" 1990년부터 등록', { inqryDiv: '1', inqryBgnDt: '199001010000', inqryEndDt: fmt_(now), corpNm: clean });
  probe('"(주)' + clean + '" 1990년부터 등록', { inqryDiv: '1', inqryBgnDt: '199001010000', inqryEndDt: fmt_(now), corpNm: '(주)' + clean });
  probe('"주식회사 ' + clean + '" 1990년부터 등록', { inqryDiv: '1', inqryBgnDt: '199001010000', inqryEndDt: fmt_(now), corpNm: '주식회사 ' + clean });
  probe('"' + clean + '" 최근 1년 변경', { inqryDiv: '2', inqryBgnDt: ago(365), inqryEndDt: fmt_(now), corpNm: clean });
  probe('"' + clean + '" 최근 30일 변경', { inqryDiv: '2', inqryBgnDt: ago(30), inqryEndDt: fmt_(now), corpNm: clean });
  probe('사업자번호 1098636323(지오스토리)', { inqryDiv: '3', bizno: '1098636323' });
  console.log('업체 사전: ' + companies_().filter(c => coNorm_(c.name).indexOf(coNorm_(clean)) >= 0).map(c => c.name + '(' + c.bizno + ')').join(', ') || '업체 사전에 없음');
  const r = debar_(name);
  TRACE.forEach(t => console.log('· ' + t.api + ': ' + (t.calls || 0) + '번 호출, ' + t.n + '건' + (t.err ? ' · 오류 ' + t.err : '')));
  r.items.forEach(o => console.log([o.match === 'similar' ? '(비슷)' : '', o.bizno, o.name, o.ceo, o.active ? '제재 중' : o.sanctions.length ? '지난 제재 ' + o.sanctions.length + '건' : '제재 없음'].join(' | ')));
  if (!r.items.length) console.log('찾은 업체가 없어요');
}

// ════════════════════════ 나라장터 API ════════════════════════

function fetchAll_(url, params, rows, pages) {
  rows = rows || 50; pages = pages || 5;
  let out = [];
  for (let page = 1; page <= pages; page++) {
    const body = call_(url, Object.assign({ numOfRows: rows, pageNo: page }, params));
    const it = body.items;
    const items = Array.isArray(it) ? it : it && it.item ? [].concat(it.item) : [];
    out = out.concat(items);
    if (items.length < rows || out.length >= Number(body.totalCount || 0)) break;
  }
  return out;
}

function url_(url, params) {
  // 다른 앱(올포오션 등)과 같은 인증키를 쓰므로 속성 이름은 둘 다 받는다
  const key = P.getProperty('G2B_KEY') || P.getProperty('DATA_GO_KR_KEY');
  if (!key) throw new Error('스크립트 속성 G2B_KEY(공공데이터포털 인증키)가 없어요');
  const q = Object.keys(params).filter(k => params[k] !== '' && params[k] != null).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  return url + '?serviceKey=' + (key.indexOf('%') >= 0 ? key : encodeURIComponent(key)) + '&type=json&' + q;
}
function count_(n) { const ck = 'calls|' + day_(); P.setProperty(ck, String(Number(P.getProperty(ck) || 0) + n)); }

/** 여러 조회를 한꺼번에(병렬로) — 10개씩 묶어 보낸다. 결과는 [{ body } 또는 { err }] */
function fetchMany_(list) {
  const out = [];
  for (let i = 0; i < list.length; i += 10) {
    const part = list.slice(i, i + 10);
    count_(part.length);
    let res;
    try { res = UrlFetchApp.fetchAll(part.map(x => ({ url: url_(x.url, x.params), muteHttpExceptions: true }))); }
    catch (e) {
      // 한 건이라도 시간 초과면 묶음 전체가 예외 → 하나씩 다시 부른다
      part.forEach(x => {
        try { out.push({ body: call_(x.url, x.params) }); }
        catch (e2) { if (/LIMITED|한도/i.test(String(e2.message))) throw e2; out.push({ err: String(e2.message || e2) }); }
      });
      continue;
    }
    res.forEach((r, k) => {
      try { out.push({ body: parse_(r, part[k].url) }); }
      catch (e) {
        if (/LIMITED|한도/i.test(String(e.message))) throw e;
        out.push({ err: String(e.message || e) });
      }
    });
  }
  return out;
}

function call_(url, params) {
  const full = url_(url, params);
  count_(1);
  let res = null, lastErr = null;
  for (let i = 0; i < 3; i++) {
    try { res = UrlFetchApp.fetch(full, { muteHttpExceptions: true }); lastErr = null; }
    catch (e) { res = null; lastErr = e; }               // 시간 초과·연결 끊김은 예외로 온다 → 잠시 뒤 다시
    if (res && res.getResponseCode() < 500) break;
    if (i < 2) Utilities.sleep(1500 * (i + 1));
  }
  if (!res) throw netErr_(lastErr, url);
  return parse_(res, url);
}

/** 네트워크 오류를 쉬운 말로 바꾸고, 메시지에 섞인 인증키(serviceKey=…)는 지운다 */
function netErr_(e, url) {
  const m = String(e && e.message || e).replace(/serviceKey=[^&\s]+/gi, 'serviceKey=***');
  const op = String(url || '').split('/').pop();
  if (/시간 초과|timed? ?out|Timeout/i.test(m)) return new Error('나라장터 응답 시간 초과 (' + op + ')');
  return new Error('나라장터 연결 실패 (' + op + '): ' + m.slice(0, 100));
}

function parse_(res, url) {
  const text = res.getContentText();
  if (res.getResponseCode() === 404) throw new Error('없는 주소 (404): ' + String(url).split('/').pop());
  if (res.getResponseCode() >= 500) throw new Error('나라장터 서버 오류 ' + res.getResponseCode());
  // 키 오류·호출 한도는 JSON 대신 XML로 온다
  if (/^\s*</.test(text)) { const m = text.match(/<(returnAuthMsg|errMsg|resultMsg)>([^<]*)</); throw new Error(m ? m[2] : 'XML 응답: ' + text.slice(0, 120)); }
  const j = JSON.parse(text);
  const g = j.OpenAPI_ServiceResponse && j.OpenAPI_ServiceResponse.cmmMsgHeader;
  if (g) throw new Error(g.returnAuthMsg || g.errMsg || '인증 오류');
  const h = (j.response || j).header || {};
  if (h.resultCode && !/^0?0$/.test(String(h.resultCode))) throw new Error(h.resultCode + ' ' + (h.resultMsg || ''));
  return (j.response || j).body || {};
}

// ════════════════════════ 도우미 ════════════════════════

function keyOf_(r) { return [String(r.bidNtceNo).trim(), r.bidNtceOrd || '', r.bidClsfcNo || '', r.rbidNo || ''].join('|'); }
function parseTop_(s) {
  if (!s) return null;
  const p = String(s).split('^');
  return { name: p[0] || '', bizno: p[1] || '', ceo: p[2] || '', amount: p[3] || '', rate: p[4] || '' };
}
function activeNow_(d, s) {
  if (s.weekends) return true;
  const dow = Number(kstFmt_(d, 'u')), h = Number(kstFmt_(d, 'H'));
  return dow <= 5 && h >= s.startHour && h < s.endHour;
}
function fmt_(d) { return kstFmt_(d, 'yyyyMMddHHmm'); }
function day_() { return kstFmt_(new Date(), 'yyyyMMdd'); }
function now_() { return kstFmt_(new Date(), 'yyyy-MM-dd HH:mm'); }
function won_(v) { const n = Number(v); return n ? n.toLocaleString('ko-KR') + '원' : '-'; }
/** 금액·투찰률 꼬리: 값이 있을 때만 ' 123,000,000원 (87.7%)' */
function amt_(b) { return (b.amount ? ' ' + won_(b.amount) : '') + (b.rate ? ' (' + rate_(b.rate) + ')' : ''); }
/** 12.3억 · 8,500만 */
function eok_(v) { const n = Number(v) || 0; return n >= 1e8 ? (Math.round(n / 1e6) / 100).toLocaleString('ko-KR') + '억' : Math.round(n / 1e4).toLocaleString('ko-KR') + '만'; }
/** 공고의 추정가격(없으면 배정예산). 개찰결과에 금액이 없을 때만 한 번 조회 */
function noticePrice_(no, kind) {
  try {
    const n = notice_(no, kind), rows = [].concat.apply([], (n.info || []).map(x => x.rows || []));
    const row = rows.filter(x => x[0] === '추정가격')[0] || rows.filter(x => x[0] === '배정예산')[0];
    return row ? Number(String(row[1]).replace(/\D/g, '')) || 0 : 0;
  } catch (e) { console.warn('사업금액 조회 실패: ' + e); return 0; }
}
function rate_(v) { const n = Number(v); return n ? n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + '%' : '-'; }
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ════════════════════════ 직접 실행하는 함수 ════════════════════════

/** ① 처음 한 번: 연결 암호·데이터 시트·자동 확인을 만들고, 휴대폰에서 누를 연결 링크를 보여 줌 */
function setup() {
  if (!P.getProperty('G2B_KEY') && !P.getProperty('DATA_GO_KR_KEY')) throw new Error('먼저 프로젝트 설정 → 스크립트 속성에 G2B_KEY(공공데이터포털 인증키)를 넣어 주세요');
  if (!P.getProperty('APP_TOKEN')) P.setProperty('APP_TOKEN', Utilities.getUuid().replace(/-/g, '').slice(0, 20));
  book_();
  installTrigger_(settings_().interval);
  P.setProperty('lastRun', String(Date.now()));
  const url = ScriptApp.getService().getUrl();
  if (!url) { console.log('아직 웹 앱으로 배포하지 않았어요. 배포 → 새 배포 → 웹 앱(실행: 나, 액세스: 모든 사용자) 후 setup을 다시 실행하세요.'); return; }
  const link = APP_URL + '#setup=' + encodeURIComponent(Utilities.base64Encode(JSON.stringify({ url: url, token: P.getProperty('APP_TOKEN') }), Utilities.Charset.UTF_8));
  console.log('자동 확인을 켰어요 (' + settings_().interval + '분마다).');
  console.log('▼ 아래 링크를 휴대폰에서 열면 앱이 서버에 연결돼요 (홈 화면 앱은 앱 안 설정 탭에 주소·암호를 넣어도 돼요)');
  console.log(link);
  console.log('서버 주소: ' + url);
  console.log('연결 암호: ' + P.getProperty('APP_TOKEN'));
  console.log('데이터 시트: ' + book_().getUrl());
}

/** ② 키 확인: 최근 24시간 용역 개찰결과 몇 건을 로그에 찍음 */
function testApi() {
  const now = new Date();
  // 하나가 실패해도 나머지는 계속 확인한다
  try {
    const items = fetchAll_(SCRS + 'getOpengResultListInfoServcPPSSrch', { inqryDiv: '2', inqryBgnDt: fmt_(new Date(now - 864e5)), inqryEndDt: fmt_(now) }, 10, 1);
    console.log('개찰결과 API 정상 · 최근 24시간 ' + items.length + '건(첫 페이지)');
    items.forEach(r => console.log([r.opengDt, r.progrsDivCdNm, r.bidNtceNo, r.bidNtceNm].join(' | ')));
  } catch (e) { console.log('개찰결과 API 오류: ' + e.message); }
  try {
    const found = search_('', 3, ['Servc']);
    console.log('입찰공고 검색 API 정상 · 최근 3일 ' + found.total + '건 (' + (P.getProperty('bidApi') === '1' ? '옛 주소' : '새 주소 02') + ')' + (found.total ? '' : ' · ' + found.note));
  } catch (e) { console.log('입찰공고 검색 API 오류: ' + e.message); }
  try { const c = call_(USR + 'getUnptRsttCorpInfo02', { numOfRows: 1, pageNo: 1, inqryDiv: '2', inqryBgnDt: fmt_(new Date(now - 30 * 864e5)), inqryEndDt: fmt_(now) });
    console.log('부정당업체 API 정상 · 최근 30일 제재 ' + (c.totalCount || 0) + '건'); }
  catch (e) { console.log('부정당업체 API 오류: ' + e.message + ' → data.go.kr에서 「조달청_나라장터 사용자정보 서비스」 활용신청을 확인하세요'); }
  console.log('※ "시간 초과"는 나라장터 서버가 잠깐 느린 거예요. 1~2분 뒤 다시 실행해 보세요');
}

/** ③ 시험 알림: 최근 개찰결과 1건으로 메일·텔레그램을 보내 봄 (결과 목록에는 저장하지 않음) */
function testNotify() {
  const now = new Date(), s = settings_();
  let items = [];
  for (let d = 0; d < 4 && !items.length; d++) items = fetchAll_(SCRS + 'getOpengResultListInfoServcPPSSrch', { inqryDiv: '2', inqryBgnDt: fmt_(new Date(now - (d + 1) * 864e5)), inqryEndDt: fmt_(new Date(now - d * 864e5)) }, 10, 1);
  const raw = items.filter(x => x.progrsDivCdNm === '개찰완료')[0] || items[0];
  let r;
  if (raw) { raw._via = '시험'; r = buildResult_(raw, s); r.name = '[시험] ' + r.name; }
  else {
    // 주말·연휴처럼 최근 개찰결과가 없으면 예시 내용으로 보낸다 (알림 경로만 확인)
    r = { key: 'TEST', at: now_(), no: 'TEST', ord: '000', name: '[시험] 개찰알림 연결 확인', org: '개찰알림', demand: '', opengDt: now_(),
      status: '시험', prtcpt: 0, via: '시험', top: null, mine: null, bidders: [] };
  }
  return notify_(r, Object.assign({}, s, { mail: s.mail || !s.telegram }));
}

/** 자동 확인 끄기 */
function stop() { ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'check').forEach(t => ScriptApp.deleteTrigger(t)); }

// ════════════════════════ 경쟁사 수첩 (friese8807/rival-book) ════════════════════════
// 우리 회사·동종업체가 참여한 개찰을 참가업체 전체 순위와 함께 '전적' 시트에 쌓는다.
//  - 새 개찰: check_() 가 이미 받아 온 참가업체 목록을 그대로 저장 (나라장터 추가 호출 없음)
//  - 지난 1년: rivalFill() 이 매시 한 번, 1분 남짓씩 하루치씩 거꾸로 채운다
//    · 공공데이터 개발계정 한도(하루 약 1,000회)를 개찰알림 1분 감시가 평일에 거의 다 쓴다
//      → 평일은 새벽 0~6시에 150회까지만, 감시가 쉬는 주말은 하루 종일 800회까지 (오늘 전체 호출이 900회를 넘으면 멈춤)
//    · 운영계정으로 한도를 늘렸으면 스크립트 속성 RF_DAILY_CALLS(하루 채우기 호출 수)를 크게 하면 빨리 끝난다
//    · 실행 시간: 평일 7분 안쪽(감시는 8~20시라 겹치지 않음), 주말 최대 24분 — 무료 계정 하루 90분 안
//  - 동종업체·우리 회사 목록은 개찰알림 알림 설정과 같은 목록을 쓴다
const RIVAL_APP_URL = 'https://friese8807.github.io/rival-book/';
const RIVAL_COLS = ['키', '공고번호', '사업명', '기관', '개찰일시', '참가', '상태', '추정가격', 'json'];
// 지난 자료를 채울 때 참가업체 목록을 받아 볼 개찰(해양·공간정보 쪽). 1순위가 우리·동종이면 이 조건과 상관없이 본다
const RIVAL_FIELD = /해양|바다|해도|수로|항만|항로|연안|어항|어촌|수산|해저|해상|조석|조류|해류|파랑|관측|공간정보|지리정보|GIS|지도|측량|3차원|디지털\s*트윈|위성|해역|도서|갯벌|해안|선박|해사/i;
const RIVAL_ORG = /해양|수산|조사원|지리정보원|해양경찰|해경|항만/;

function rivalSheet_() {
  const ss = book_();
  let sh = ss.getSheetByName('전적');
  if (!sh) { sh = ss.insertSheet('전적'); sh.appendRow(RIVAL_COLS); sh.getRange('A:H').setNumberFormat('@'); }
  return sh;
}

/** 개찰결과 한 건 + 참가업체 목록 → '전적' 시트 한 줄 */
function rivalRow_(raw, list) {
  const b = list.map(x => [x.rank || 0, x.name, Number(x.rate) || 0, Number(x.amount) || 0, x.rmrk || '']);
  return [keyOf_(raw), String(raw.bidNtceNo || '').trim(), raw.bidNtceNm || '', raw.dminsttNm || raw.ntceInsttNm || '',
    String(raw.opengDt || '').slice(0, 16), String(raw.prtcptCnum || list.length), raw.progrsDivCdNm || '개찰완료',
    String(Number(raw.presmptPrce || raw.asignBdgtAmt || 0) || ''), JSON.stringify(b)];
}

/** 처음 보는 키만 덧붙인다 (have: 이미 있는 키) */
function rivalAppend_(rows, have) {
  const sh = rivalSheet_();
  if (!have) { have = {}; rows_(sh).forEach(r => { have[r[0]] = 1; }); }
  const add = rows.filter(r => !have[r[0]] && (have[r[0]] = 1));
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, RIVAL_COLS.length).setValues(add);
  return add.length;
}

/** 동종업체 묶음 ('유에스티21/UST21' 처럼 다른 이름은 / 로). 앱에서 고친 것이 있으면 그것, 없으면 알림 설정에서 만든다 */
function rivalGroups_(s) {
  try { const g = JSON.parse(P.getProperty('rivalGroups') || 'null'); if (g && g.length) return g; } catch (e) {}
  const list = (s.rivals || []).slice(), out = [];
  const iU = list.indexOf('UST21'), iY = list.indexOf('유에스티21');
  if (iU >= 0 && iY >= 0) { out.push('유에스티21/UST21'); list.splice(Math.max(iU, iY), 1); list.splice(Math.min(iU, iY), 1); }
  return out.concat(list);
}
function rivalSettings_(inp) {
  const clean = v => (Array.isArray(v) ? v : []).map(x => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, 30);
  const patch = {};
  if (inp.rivals) { const g = clean(inp.rivals); P.setProperty('rivalGroups', JSON.stringify(g)); patch.rivals = [].concat.apply([], g.map(x => x.split('/'))).map(x => x.trim()).filter(Boolean); }
  if (inp.ours) { const o = clean(inp.ours); if (o.length) patch.myCompanies = o; }
  if (Object.keys(patch).length) saveSettings_(patch);
  try { rivalShare_(); } catch (e) {}
}

/** 처음 한 번: 개찰알림이 이미 받아 둔 결과(결과 시트, 최근 500건)에서 우리·동종이 참여한 것을 '전적'으로 옮긴다.
 *  결과 시트에는 상위 10곳 + 우리·동종만 있어 '다른 업체' 수는 조금 적게 잡히지만, 승패·투찰률은 바로 보인다 */
function rivalSeed_() {
  if (P.getProperty('rfSeeded') === '1') return 0;
  const s = settings_(), rows = [];
  rows_(sheet_('결과')).forEach(r => {
    let o; try { o = JSON.parse(r[r.length - 1] || '{}'); } catch (e) { return; }
    const bd = (o.bidders || []).map(b => markCo_({ rank: b.rank, name: b.name, bizno: b.bizno, rate: b.rate, amount: b.amount, rmrk: b.rmrk }, s));
    if (o.status !== '개찰완료' || !bd.some(b => b.mine || b.rival)) return;
    rows.push([o.key, o.no, o.name || '', o.demand || o.org || '', String(o.opengDt || '').slice(0, 16), String(o.prtcpt || bd.length), o.status, '',
      JSON.stringify(bd.map(b => [b.rank || 0, b.name, Number(b.rate) || 0, Number(b.amount) || 0, b.rmrk || '']))]);
  });
  const n = rivalAppend_(rows);
  P.setProperty('rfSeeded', '1');
  return n;
}

/** 앱이 부르는 자료: 최근 1년 전적 + 채우기 진행 + 목록 */
function rivalLoad_() {
  try { rivalSeed_(); } catch (e) { console.warn('결과 옮기기 실패: ' + e); }
  const s = settings_(), today = kstFmt_(new Date(), 'yyyy-MM-dd');
  const cut = kstFmt_(new Date(Date.now() - 366 * 864e5), 'yyyy-MM-dd');
  const bids = [], cons = {};
  // 컨소시엄 대표사로 들어간 개찰: 그 대표사를 '우리'로 센다 (감시 공고의 대표사, 계약정보로 확인한 결과)
  try { watches_().forEach(w => { if (w.lead) cons[w.no] = w.lead; }); } catch (e) {}
  try { rows_(sheet_('결과')).forEach(r => { try { const o = JSON.parse(r[9]); if (o.mine && o.mine.cons) cons[o.no] = o.mine.name; } catch (e) {} }); } catch (e) {}
  rows_(rivalSheet_()).forEach(r => {
    const dt = String(r[4] || '');
    if (dt.slice(0, 10) <= cut) return;
    let b = []; try { b = JSON.parse(r[8] || '[]'); } catch (e) {}
    bids.push({ key: String(r[0]), no: String(r[1]), ord: String(r[0]).split('|')[1] || '', name: String(r[2]), org: String(r[3]), dt: dt,
      prtcpt: Number(r[5]) || b.length, status: String(r[6] || '개찰완료'), base: Number(r[7]) || 0, b: b, cons: cons[String(r[1])] || '' });
  });
  bids.sort((a, b) => b.dt.localeCompare(a.dt));
  const done = Math.max(0, Number(P.getProperty('rfDays') || 1) - 1);
  return {
    bids: bids, today: today,
    fill: { from: kstFmt_(new Date(Date.now() - done * 864e5), 'yyyy-MM-dd'), to: today, pct: Math.min(100, Math.round(done / 365 * 100)),
      bids: bids.length, at: P.getProperty('rfAt') || '',
      note: done >= 365 ? '지난 1년치를 다 채웠어요. 새 개찰은 개찰알림이 받을 때마다 더해져요.'
        : (P.getProperty('rfErr') ? '마지막 채우기 오류: ' + P.getProperty('rfErr') : '지난 1년치를 평일 새벽과 주말에 조금씩 채우고 있어요(개찰알림 호출 한도를 남겨 두려고요). 새 개찰은 바로 더해져요.') },
    settings: { rivals: rivalGroups_(s), ours: s.myCompanies && s.myCompanies.length ? s.myCompanies : [s.myName] },
  };
}

/** 하루치 개찰결과(용역)에서 우리·동종이 참여한 것을 찾아 줄로 만든다. 돌려주는 값: { rows, calls, seen } */
function rivalDay_(ymd, s, have) {
  const p = { inqryDiv: '3', inqryBgnDt: ymd + '0000', inqryEndDt: ymd + '2359' };
  const first = call_(SCRS + 'getOpengResultListInfoServc', Object.assign({ numOfRows: 20, pageNo: 1 }, p));
  let items = items_(first), calls = 1;
  const pages = Math.min(40, Math.ceil(Number(first.totalCount || 0) / 20));
  if (pages > 1) {
    const more = [];
    for (let pg = 2; pg <= pages; pg++) more.push({ url: SCRS + 'getOpengResultListInfoServc', params: Object.assign({ numOfRows: 20, pageNo: pg }, p) });
    fetchMany_(more).forEach(x => { if (x.body) items = items.concat(items_(x.body)); });
    calls += more.length;
  }
  const isUs = name => { const b = markCo_({ name: name }, s); return b.mine || b.rival; };
  const cand = items.filter(r => (r.progrsDivCdNm || '') === '개찰완료' && !have[keyOf_(r)]
    && (RIVAL_FIELD.test(r.bidNtceNm || '') || RIVAL_ORG.test((r.ntceInsttNm || '') + ' ' + (r.dminsttNm || '')) || (parseTop_(r.opengCorpInfo) && isUs(parseTop_(r.opengCorpInfo).name))));
  const lists = biddersMany_(cand, s);
  calls += cand.length;
  const rows = cand.filter(r => (lists[keyOf_(r)] || []).some(b => b.mine || b.rival)).map(r => rivalRow_(r, lists[keyOf_(r)]));
  return { rows: rows, calls: calls, seen: items.length, cand: cand.length };
}

/** 트리거(매시): 새벽 0~6시에만 지난 자료를 하루씩 거꾸로 채운다 */
function rivalFill() { rivalFill_(false); try { rivalShare_(); } catch (e) { console.warn('전적 공유', e); } try { ourIndustryDaily_(); } catch (e) { console.warn('우리 업종', e); } }
/** 올포오션(직원 앱)이 읽을 수 있게 전적 자료를 '공유' 탭에 써 둔다. 셀 하나에 5만 자까지라 4만 자씩 나눠 A열에 */
function rivalShare_() {
  const j = JSON.stringify(rivalLoad_()), ss = book_();
  const sh = ss.getSheetByName('공유') || ss.insertSheet('공유');
  const parts = []; for (let i = 0; i < j.length; i += 40000) parts.push([j.slice(i, i + 40000)]);
  sh.clearContents(); sh.getRange(1, 1, parts.length, 1).setNumberFormat('@').setValues(parts);
}
/** 편집기에서 바로 한 번 돌려 보기 (시간대 상관없이) */
function rivalFillNow() { rivalFill_(true); console.log(JSON.stringify(rivalLoad_().fill)); }

function rivalFill_(force) {
  const t0 = Date.now(), now = new Date(), s0 = settings_();
  const rest = !activeNow_(now, s0) && Number(kstFmt_(now, 'u')) >= 6;   // 주말(감시 쉬는 날)
  if (!force && !rest && Number(kstFmt_(now, 'H')) >= 7) return;
  let cur = Number(P.getProperty('rfDays') || 1);
  if (cur > 365) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const s = s0, sh = rivalSheet_(), have = {};
    rows_(sh).forEach(r => { have[r[0]] = 1; });
    const own = P.getProperty('RF_DAILY_CALLS'), cap = Number(own || (rest ? 800 : 150)), ck = 'rfCalls|' + day_();
    let used = Number(P.getProperty(ck) || 0);
    const roomy = () => own || Number(P.getProperty('calls|' + day_()) || 0) < 900;   // 개찰알림 몫을 남긴다
    // 한 번에 1분 남짓만 (하루치를 시작했으면 끝까지)
    while (cur <= 365 && Date.now() - t0 < 60e3 && used < cap && roomy()) {
      const ymd = kstFmt_(new Date(now - cur * 864e5), 'yyyyMMdd');
      const res = rivalDay_(ymd, s, have);
      rivalAppend_(res.rows, have);
      used += res.calls; cur++;
      P.setProperty('rfDays', String(cur)); P.setProperty(ck, String(used));
      console.log(ymd + ' 개찰 ' + res.seen + '건 · 살펴본 것 ' + res.cand + '건 · 저장 ' + res.rows.length + '건');
    }
    P.setProperty('rfAt', now_());
    P.deleteProperty('rfErr');
  } catch (e) {
    console.error(e);
    P.setProperty('rfErr', kstFmt_(new Date(), 'MM/dd HH:mm') + ' ' + plain_(e));
  } finally {
    lock.releaseLock();
  }
}

/** 매시 채우기 트리거 (없으면 건다). 다 채우면 rivalFill_ 이 바로 끝나므로 그대로 둬도 된다 */
function rivalInstall_() {
  if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'rivalFill')) return;
  ScriptApp.newTrigger('rivalFill').timeBased().everyHours(1).create();
}

/** 경쟁사 수첩 연결 링크를 실행 기록에 찍는다 (휴대폰에서 열면 앱이 이 서버에 연결된다) */
function rivalLink() {
  rivalSheet_(); rivalInstall_();
  const url = ScriptApp.getService().getUrl();
  console.log(RIVAL_APP_URL + '#setup=' + encodeURIComponent(Utilities.base64Encode(JSON.stringify({ url: url, token: P.getProperty('APP_TOKEN') }), Utilities.Charset.UTF_8)));
}

const PUSH_SUB_URL = APP_URL;
// ════════════════════════ 휴대폰 푸시 알림 ════════════════════════
// friese-mobile-webapp-kit · web-push. 내용 없는 푸시를 VAPID 서명으로 보내고, 휴대폰(sw.js)이 pushMsg 로 문구를 받아 띄운다.
// 구독 목록·열쇠는 스크립트 속성(PUSH_SUBS·VAPID_*). 처음 한 번 편집기에서 allowPush() 실행 → 외부 연결 권한 허용.
// route: pushKey · pushMsg · pushSub · pushOff · pushTest (아래 pushRoute_ 한 줄로 연결)

/** 편집기에서 한 번 실행: '외부 서비스 연결' 권한 허용 창을 띄운다 */
function allowPush() {
  UrlFetchApp.fetch('https://web.push.apple.com/', { muteHttpExceptions: true });
  Logger.log('알림 권한이 허용돼 있어요. 이제 앱에서 휴대폰 알림을 켜 보세요.');
}
/** route 에서: const pr = pushRoute_(req, who, name); if (pr) return pr; — 푸시 요청이 아니면 null */
function pushRoute_(req, who, name) {
  const a = req.action, ep = String(req.endpoint || '');
  if (a === 'pushKey') return { key: vapid_().pub };
  if (a === 'pushMsg') return { msg: popMsg_(ep) };
  if (a === 'pushSub') { pushSub_(ep, who, name); return { on: true }; }
  if (a === 'pushOff') { pushOff_(ep); return { on: false }; }
  if (a === 'pushTest') return { res: pushTo_(function (x) { return x.endpoint === ep; }, '알림이 잘 와요 🔔', (name ? name + ' ' : '') + '휴대폰에 알림이 켜져 있어요') };
  return null;
}
function pushList_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('PUSH_SUBS') || '[]'); } catch (e) { return []; } }
function pushSave_(l) { PropertiesService.getScriptProperties().setProperty('PUSH_SUBS', JSON.stringify(l.slice(-30))); }
function pushSub_(ep, who, name) {
  if (!/^https:\/\/[^\s]{10,900}$/.test(ep)) throw new Error('알림 주소가 올바르지 않아요');
  const l = pushList_().filter(function (x) { return x.endpoint !== ep; });
  l.push({ endpoint: ep, who: String(who || ''), name: String(name || '').slice(0, 20), at: kstFmt_(new Date(), 'yyyy-MM-dd HH:mm') });
  pushSave_(l);
}
function pushOff_(ep) { pushSave_(pushList_().filter(function (x) { return x.endpoint !== ep; })); }
function pushCount_() { return pushList_().length; }
function msgKey_(ep) { return 'pm_' + pBig_(pSha_(String(ep))).toString(16); }
function popMsg_(ep) {
  const c = CacheService.getScriptCache(), k = msgKey_(ep); let list = [];
  try { list = JSON.parse(c.get(k) || '[]'); } catch (e) { list = []; }
  const m = list.shift() || null; c.put(k, JSON.stringify(list), 21600);
  return m;
}
/** 조건에 맞는 휴대폰마다 문구를 맡기고 내용 없는 푸시를 보낸다. 결과 문자열 배열. 오류는 삼킨다(본래 동작을 막지 않게). */
function pushTo_(match, title, body) {
  const out = [];
  try {
    const all = pushList_(), targets = all.filter(match); if (!targets.length) return out;
    const v = vapid_(), c = CacheService.getScriptCache(), gone = {};
    targets.forEach(function (t) {
      const k = msgKey_(t.endpoint); let list = [];
      try { list = JSON.parse(c.get(k) || '[]'); } catch (e) {}
      list.push({ title: String(title).slice(0, 80), body: String(body).slice(0, 300) }); c.put(k, JSON.stringify(list.slice(-5)), 21600);
      const res = UrlFetchApp.fetch(t.endpoint, { method: 'post', payload: '', muteHttpExceptions: true,
        headers: { TTL: '86400', Urgency: 'high', Authorization: 'vapid t=' + jwt_(v, t.endpoint.match(/^https:\/\/[^\/]+/)[0]) + ', k=' + v.pub } });
      const code = res.getResponseCode(), txt = code + ' ' + String(res.getContentText() || '').slice(0, 120);
      out.push(txt); t.last = kstFmt_(new Date(), 'MM-dd HH:mm') + ' ' + txt;
      if (code === 404 || code === 410) gone[t.endpoint] = 1;
    });
    pushSave_(all.filter(function (x) { return !gone[x.endpoint]; }));
  } catch (e) { out.push('오류 ' + e); }
  return out;
}
// ---- VAPID (ES256, P-256) — Apps Script V8 의 BigInt 로 직접 서명 ----
function pB64u_(x) { return (typeof x === 'string' ? Utilities.base64EncodeWebSafe(x, Utilities.Charset.UTF_8) : Utilities.base64EncodeWebSafe(x)).replace(/=+$/, ''); }
function pSha_(x) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, x); }
function pBig_(bytes) { var h = '0x0'; bytes.forEach(function (b) { h += ('0' + ((b + 256) % 256).toString(16)).slice(-2); }); return BigInt(h); }
function pBytes_(x, n) { var h = x.toString(16); while (h.length < n * 2) h = '0' + h; var o = []; for (var i = 0; i < n; i++) { var v = parseInt(h.substr(i * 2, 2), 16); o.push(v > 127 ? v - 256 : v); } return o; }
var P256_ = null;
function p256_() {
  if (!P256_) P256_ = { p: BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'), n: BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
    G: [BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')] };
  return P256_;
}
function pMod_(a, m) { a = a % m; return a < BigInt(0) ? a + m : a; }
function pInv_(a, m) { var t = BigInt(0), nt = BigInt(1), r = m, nr = pMod_(a, m), q, x; while (nr !== BigInt(0)) { q = r / nr; x = t - q * nt; t = nt; nt = x; x = r - q * nr; r = nr; nr = x; } return pMod_(t, m); }
function pAdd_(P, Q) {
  if (!P) return Q; if (!Q) return P;
  var p = p256_().p, l;
  if (P[0] === Q[0]) { if (pMod_(P[1] + Q[1], p) === BigInt(0)) return null; l = pMod_(BigInt(3) * P[0] * P[0] - BigInt(3), p) * pInv_(BigInt(2) * P[1], p) % p; }
  else l = pMod_(Q[1] - P[1], p) * pInv_(Q[0] - P[0], p) % p;
  var x = pMod_(l * l - P[0] - Q[0], p);
  return [x, pMod_(l * (P[0] - x) - P[1], p)];
}
function pMul_(k, P) { var R = null; while (k > BigInt(0)) { if (k % BigInt(2) === BigInt(1)) R = pAdd_(R, P); P = pAdd_(P, P); k = k / BigInt(2); } return R; }
function pRnd_(extra) { return pBig_(pSha_(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + String(extra || '') + Date.now())); }
function vapid_() {
  const P_ = PropertiesService.getScriptProperties();
  var d = P_.getProperty('VAPID_D'), pub = P_.getProperty('VAPID_PUB');
  if (!d || !pub) {
    var n = p256_().n, D = pMod_(pRnd_(), n - BigInt(1)) + BigInt(1), Q = pMul_(D, p256_().G);
    d = D.toString(16); pub = pB64u_([4].concat(pBytes_(Q[0], 32), pBytes_(Q[1], 32)));
    P_.setProperties({ VAPID_D: d, VAPID_PUB: pub });
  }
  return { d: BigInt('0x' + d), pub: pub };
}
function jwt_(v, aud) {
  var msg = pB64u_(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + pB64u_(JSON.stringify({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PUSH_SUB_URL }));
  var c = p256_(), e = pBig_(pSha_(msg)), r = BigInt(0), s = BigInt(0);
  while (r === BigInt(0) || s === BigInt(0)) {
    var k = pMod_(pRnd_(v.d.toString(16) + msg), c.n - BigInt(1)) + BigInt(1);
    r = pMod_(pMul_(k, c.G)[0], c.n);
    s = pMod_(pInv_(k, c.n) * (e + r * v.d), c.n);
  }
  return msg + '.' + pB64u_(pBytes_(r, 32).concat(pBytes_(s, 32)));
}
