/**
 * ============================================================
 *  QR 출퇴근 (타임클록) — Google Apps Script 백엔드  v1.1.0
 * ============================================================
 *  구성
 *   - Google 스프레드시트: 탭 "직원" / "打刻로그"
 *   - 이 스크립트를 웹앱으로 배포(실행: 나 / 액세스: 모든 사용자)하면
 *     태블릿(index.html)이 JSON으로 打刻을 보낸다.
 *
 *  처음 한 번만 하면 되는 일 (자세한 순서는 README.md)
 *   1) 스프레드시트를 만들고 [확장 프로그램 > Apps Script]로 이 파일을 붙여넣기
 *   2) 아래 CFG.SHEET_ID 를 채우거나, 이 스크립트를 시트에 붙인(bound) 상태로 두기
 *   3) 편집기에서 setup() 한 번 실행 → 탭·머리글·샘플 5명·서식 준비
 *   4) (권장) 스크립트 속성 ADMIN_KEY 에 관리자용 임의 문자열 저장
 *   5) 배포 > 새 배포 > 웹앱 > 실행: 나 / 액세스: 모든 사용자 → /exec URL 복사
 *
 *  v1.1.0 변경 (지윤 님 요청)
 *   - REQUIRE_PIN: false → 태블릿이 QR만 읽으면 PIN 없이 바로 打刻된다.
 *   - SAVE_PHOTO: false → 打刻 순간 스냅숏 사진을 더 이상 찍거나 저장하지 않는다.
 *   - 시트 구조("직원" 6열 / "打刻로그" 7열)는 그대로다. 사진링크 칸은 빈칸으로 남는다.
 *   - PIN 검증 코드(evaluatePin_)는 남겨 두었다. CFG.REQUIRE_PIN = true 로 되돌리면
 *     예전처럼 PIN을 확인한다(그때는 index.html도 PIN 화면이 있는 v1.0.0을 써야 한다).
 *
 *  설계 원칙
 *   - 시각은 항상 서버(이 스크립트)가 정하고 일본 시간(JST, UTC+9)으로 기록한다.
 *     태블릿 시계는 절대 믿지 않는다.
 *   - QR에는 개인정보를 넣지 않는다. "PKL:" + 32자 랜덤 토큰뿐.
 *   - 메일 발송이 실패해도 打刻 자체는 성공으로 남긴다.
 *   - 출퇴근 구분은 "그 직원의 오늘 마지막 기록이 출근이면 퇴근, 아니면 출근" 자동 토글.
 *
 *  ⚠ 이 파일은 Apps Script에서 바로 쓰는 코드다. Node 문법검사/단위테스트는
 *    handlePunch_ 등 순수 함수를 모킹해서 수행했다(README "검증" 참고).
 */

/* ============================================================
 * 0. 설정 — 여기만 고치면 된다
 * ============================================================ */
var CFG = {
  SHEET_ID: '',                    // 비워 두면 "이 스크립트가 붙은 시트"를 쓴다
  SHEET_EMPLOYEES: '직원',
  SHEET_LOG: '打刻로그',
  PHOTO_FOLDER: 'QR출퇴근-사진',    // Drive 폴더 이름 (없으면 자동 생성)
  SAVE_PHOTO: false,               // 打刻 순간 스냅숏 저장 — v1.1.0부터 기본 끔
  PHOTO_MAX_BYTES: 300 * 1024,     // 이보다 큰 사진은 저장 생략(打刻은 계속)
  REQUIRE_PIN: false,              // false면 QR만으로 打刻 (직원 PIN 입력 없음)
  SEND_MAIL: true,                 // 본인 메일로 打刻 알림
  MAIL_SENDER_NAME: 'QR 출퇴근',
  DUP_WINDOW_SEC: 60,              // 같은 직원 60초 내 재打刻 → 중복으로 무시
  PIN_MAX_FAILS: 5,                // 창(아래) 안에서 PIN 5회 실패 → 잠금
  PIN_FAIL_WINDOW_SEC: 600,        // 실패 횟수 집계 창 10분
  PIN_LOCK_SEC: 300,               // 잠금 5분
  ADMIN_KEY: '',                   // 비우면 "스크립트 속성 ADMIN_KEY"를 본다
  VERSION: '1.1.0'
};

var EMPLOYEE_HEADER = ['사번', '이름', '이메일', 'PIN', 'QR토큰', '사용여부'];
var LOG_HEADER = ['일시(JST)', '사번', '이름', '구분', '기기', '사진링크', 'IP'];

/* ============================================================
 * 1. 순수 로직 (Apps Script API를 쓰지 않는다 → Node에서 단위 테스트함)
 * ============================================================ */

/** QR 원문 → 토큰. "PKL:" 접두사가 없어도 되고, 형식이 틀리면 ''. */
function parseQrPayload_(text) {
  var s = String(text == null ? '' : text).trim();
  if (!s) { return ''; }
  if (s.indexOf('PKL:') === 0) { s = s.slice(4).trim(); }
  if (!/^[A-Za-z0-9_-]+$/.test(s)) { return ''; }
  if (s.length < 16 || s.length > 64) { return ''; }
  return s;
}

/** 사용여부 칸 해석: 빈칸/TRUE = 사용, FALSE/0/NO/사용안함 = 정지 */
function isActive_(v) {
  if (v === true) { return true; }
  if (v === false) { return false; }
  var s = String(v == null ? '' : v).trim().toLowerCase();
  if (s === '') { return true; }
  if (s === 'false' || s === '0' || s === 'no' || s === 'n' || s === '사용안함' || s === '×' || s === '無効') { return false; }
  return true;
}

/** 직원 시트 데이터 행 배열에서 토큰으로 직원 찾기 */
function employeeFromRows_(rows, token) {
  var t = String(token == null ? '' : token).trim();
  if (!t) { return null; }
  rows = rows || [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || [];
    var rowToken = String(r[4] == null ? '' : r[4]).trim();
    if (rowToken && rowToken === t) {
      return {
        rowIndex: i + 2,                       // 시트 실제 행번호(머리글 1행 제외)
        id: String(r[0] == null ? '' : r[0]).trim(),
        name: String(r[1] == null ? '' : r[1]).trim(),
        email: String(r[2] == null ? '' : r[2]).trim(),
        pin: String(r[3] == null ? '' : r[3]).trim(),
        token: rowToken,
        active: isActive_(r[5])
      };
    }
  }
  return null;
}

/** 마지막 기록 구분 → 이번 구분 */
function decideKind_(lastKind) {
  var k = String(lastKind == null ? '' : lastKind).trim();
  return k === '출근' ? '퇴근' : '출근';
}

/** UTC 기준 Date/ms → JST 각 부분 */
function toJstParts_(input) {
  var ms = (input instanceof Date) ? input.getTime() : Number(input);
  if (!isFinite(ms)) { ms = Date.now(); }
  var d = new Date(ms + 9 * 3600 * 1000);   // 일본은 1951년 이후 서머타임 없음(고정 +9)
  return {
    y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(),
    h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay()
  };
}

function p2_(n) { return (n < 10 ? '0' : '') + n; }

/** 서버 시각 → "2026-12-14 08:31:02" (JST) */
function formatJst_(input) {
  var p = toJstParts_(input);
  return p.y + '-' + p2_(p.mo) + '-' + p2_(p.d) + ' ' + p2_(p.h) + ':' + p2_(p.mi) + ':' + p2_(p.s);
}

/** "2026-12-14 08:31:02"(JST) → ms. 형식이 아니면 NaN. */
function parseJst_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s == null ? '' : s).trim());
  if (!m) { return NaN; }
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - 9 * 3600 * 1000;
}

/** 시트 셀 값 → JST 문자열 (Date로 저장됐든 문자열이든) */
function cellToJstString_(v) {
  if (v instanceof Date) { return formatJst_(v); }
  return String(v == null ? '' : v).trim();
}

function cellToMs_(v, jstString) {
  if (v instanceof Date) { return v.getTime(); }
  return parseJst_(jstString == null ? String(v == null ? '' : v) : jstString);
}

/** 중복 打刻 판정: 같은 분이거나, 60초 창 안이면 중복 */
function isDuplicate_(last, nowStr, nowMs, windowSec) {
  if (!last) { return false; }
  var lastStr = String(last.timeStr == null ? '' : last.timeStr);
  if (lastStr && nowStr && lastStr.length >= 16 && lastStr.slice(0, 16) === nowStr.slice(0, 16)) { return true; }
  var lms = Number(last.ms);
  if (isFinite(lms) && lms > 0) {
    var diff = nowMs - lms;
    if (diff >= 0 && diff < windowSec * 1000) { return true; }
    if (diff < 0 && diff > -windowSec * 1000) { return true; }   // 시계 오차 수준
  }
  return false;
}

/** PIN 실패 상태를 한 번 올린다 */
function bumpFail_(st, nowMs, cfg) {
  var out = { n: 1, first: nowMs, lockUntil: 0 };
  if (st && st.first && (nowMs - st.first) <= cfg.PIN_FAIL_WINDOW_SEC * 1000 && st.n > 0) {
    out = { n: st.n + 1, first: st.first, lockUntil: 0 };
  }
  if (out.n >= cfg.PIN_MAX_FAILS) {
    out.lockUntil = nowMs + cfg.PIN_LOCK_SEC * 1000;
  }
  return out;
}

/**
 * PIN 검증 + 시도 횟수 제한 (서버측).
 * 반환: { status: 'ok' | 'wrong' | 'locked', state, remaining, retryAfterSec }
 */
function evaluatePin_(emp, pin, state, nowMs, cfg) {
  cfg = cfg || CFG;
  nowMs = Number(nowMs) || Date.now();
  var st = (state && typeof state === 'object')
    ? { n: Number(state.n) || 0, first: Number(state.first) || 0, lockUntil: Number(state.lockUntil) || 0 }
    : { n: 0, first: 0, lockUntil: 0 };

  if (st.lockUntil && st.lockUntil > nowMs) {
    return { status: 'locked', state: st, remaining: 0, retryAfterSec: Math.ceil((st.lockUntil - nowMs) / 1000) };
  }
  if (st.lockUntil && st.lockUntil <= nowMs) { st = { n: 0, first: 0, lockUntil: 0 }; }   // 잠금 만료

  var given = String(pin == null ? '' : pin).trim();
  var expected = String((emp && emp.pin) == null ? '' : emp.pin).trim();
  // 시트가 0123 을 숫자 123 으로 바꿔 저장한 경우까지 받아 준다(같은 사람의 PIN이므로 보안 약화 없음)
  var sameDigits = /^[0-9]{4}$/.test(given) && expected !== '' &&
    String(Number(given)) === String(Number(expected));
  if (expected && (given === expected || sameDigits)) {
    return { status: 'ok', state: { n: 0, first: 0, lockUntil: 0 }, remaining: cfg.PIN_MAX_FAILS, retryAfterSec: 0 };
  }
  var next = bumpFail_(st, nowMs, cfg);
  var locked = next.lockUntil > nowMs;
  return {
    status: locked ? 'locked' : 'wrong',
    state: next,
    remaining: Math.max(0, cfg.PIN_MAX_FAILS - next.n),
    retryAfterSec: locked ? Math.ceil((next.lockUntil - nowMs) / 1000) : 0
  };
}

function fail_(code, message, extra) {
  var o = { ok: false, code: code, message: message };
  if (extra) { for (var k in extra) { if (extra.hasOwnProperty(k)) { o[k] = extra[k]; } } }
  return o;
}

/**
 * 打刻 한 건 처리 — 이 함수가 심장부다.
 * ctx (실서비스에서는 realCtx_(), 테스트에서는 목):
 *   rows            직원 시트 데이터 행 배열
 *   now             Date
 *   cfg             (선택) 설정 덮어쓰기. 없으면 전역 CFG를 쓰다.
 *   lastPunch_(id)  { ms, timeStr, kind } | null
 *   appendLog_(rec) 로그 1행 추가
 *   savePhoto_(dataUrl, info) → url | ''
 *   notify_(to, subject, body) → boolean
 *   getPinState_(token) / setPinState_(token, state|null)
 */
function handlePunch_(payload, ctx) {
  payload = payload || {};
  ctx = ctx || {};
  var cfg = (ctx.cfg && typeof ctx.cfg === 'object') ? ctx.cfg : CFG;
  var now = (ctx.now instanceof Date) ? ctx.now : new Date(ctx.now == null ? Date.now() : ctx.now);
  var nowMs = now.getTime();
  var timeJst = formatJst_(now);

  var token = parseQrPayload_(payload.qr || payload.token || '');
  if (!token) { return fail_('BAD_QR', 'QR을 읽을 수 없습니다.'); }

  var emp = employeeFromRows_(ctx.rows || [], token);
  if (!emp) { return fail_('UNKNOWN_QR', '등록되지 않은 QR입니다.'); }
  if (!emp.active) { return fail_('INACTIVE', '사용이 중지된 카드입니다.'); }

  // PIN 검증은 CFG.REQUIRE_PIN이 true일 때만 한다. (v1.1.0 기본값 false — QR만으로 打刻)
  if (cfg.REQUIRE_PIN) {
    var pinState = ctx.getPinState_ ? ctx.getPinState_(token) : null;
    var pr = evaluatePin_(emp, payload.pin, pinState, nowMs, cfg);
    if (ctx.setPinState_) { ctx.setPinState_(token, pr.status === 'ok' ? null : pr.state); }
    if (pr.status === 'locked') {
      return fail_('PIN_LOCKED', 'PIN을 여러 번 틀렸습니다. 잠시 후 다시 시도해 주세요.', { retryAfterSec: pr.retryAfterSec });
    }
    if (pr.status !== 'ok') {
      return fail_('WRONG_PIN', 'PIN이 맞지 않습니다.', { remaining: pr.remaining, retryAfterSec: 0 });
    }
  }

  var last = null;
  try { last = ctx.lastPunch_ ? ctx.lastPunch_(emp.id) : null; } catch (eLast) { last = null; }

  if (isDuplicate_(last, timeJst, nowMs, cfg.DUP_WINDOW_SEC)) {
    return {
      ok: true, duplicate: true, code: 'DUPLICATE', name: emp.name,
      kind: String(last.kind || ''), timeJst: String(last.timeStr || timeJst),
      photoUrl: '', mailSent: false, message: '이미 기록되어 있습니다.'
    };
  }

  var kind = decideKind_(last && last.kind);
  var warnings = [];

  var photoUrl = '';
  if (payload.photo && cfg.SAVE_PHOTO) {
    try { photoUrl = ctx.savePhoto_ ? (ctx.savePhoto_(payload.photo, { emp: emp, timeJst: timeJst, kind: kind }) || '') : ''; }
    catch (ePhoto) { warnings.push('photo: ' + ePhoto); }        // 사진 실패해도 打刻은 계속
  }

  var rec = {
    timeJst: timeJst,
    id: emp.id,
    name: emp.name,
    kind: kind,
    device: String(payload.device == null ? '' : payload.device).slice(0, 180),
    photoUrl: photoUrl,
    ip: String(payload.ip == null ? '' : payload.ip).slice(0, 60)
  };
  try {
    if (ctx.appendLog_) { ctx.appendLog_(rec); }
  } catch (eLog) {
    return fail_('SAVE_FAILED', '기록 저장에 실패했습니다. 관리자에게 알려 주세요.');
  }

  var mailSent = false;
  if (emp.email && cfg.SEND_MAIL && ctx.notify_) {
    try {
      mailSent = !!ctx.notify_(
        emp.email,
        '[打刻] ' + timeJst.slice(11, 16) + ' ' + kind,
        emp.name + ' 님\n\n' + timeJst + ' (JST) 에 ' + kind + ' 으로 기록되었습니다.\n' +
        '사번: ' + emp.id + '\n기기: ' + rec.device + '\n' +
        (photoUrl ? '사진: ' + photoUrl + '\n' : '') +
        '\n본인이 打刻하지 않았다면 회사 관리자에게 바로 알려 주세요.'
      );
    } catch (eMail) { warnings.push('mail: ' + eMail); }          // 메일 실패해도 打刻은 계속
  }

  return {
    ok: true, duplicate: false, code: 'OK',
    name: emp.name, kind: kind, timeJst: timeJst,
    photoUrl: photoUrl, mailSent: mailSent, warnings: warnings,
    message: emp.name + ' ' + timeJst.slice(11, 16) + ' ' + kind
  };
}

/* ============================================================
 * 2. 웹앱 진입점
 * ============================================================ */

function doPost(e) {
  var out;
  try {
    var p = readPayload_(e);
    var action = String(p.action || 'punch');
    if (action === 'punch') {
      out = withLock_(function () { return handlePunch_(p, realCtx_()); });
    } else if (action === 'health') {
      out = health_();
    } else {
      out = fail_('UNKNOWN_ACTION', '알 수 없는 요청입니다: ' + action);
    }
  } catch (err) {
    out = fail_('SERVER_ERROR', '서버 오류: ' + err);
  }
  return jsonOut_(out);
}

function doGet(e) {
  var out;
  try {
    var p = (e && e.parameter) || {};
    var action = String(p.action || 'health');
    if (action === 'health') { out = health_(); }
    else if (action === 'employees') { out = employeesApi_(p); }
    else { out = fail_('UNKNOWN_ACTION', '알 수 없는 요청입니다: ' + action); }
  } catch (err) {
    out = fail_('SERVER_ERROR', '서버 오류: ' + err);
  }
  return jsonOut_(out);
}

/** POST 본문(JSON 문자열) 또는 폼 파라미터 읽기 */
function readPayload_(e) {
  var raw = (e && e.postData && e.postData.contents) ? String(e.postData.contents) : '';
  if (raw) {
    try { return JSON.parse(raw); } catch (err) { /* 폼 전송일 수 있다 */ }
  }
  var p = (e && e.parameter) || {};
  return {
    action: p.action || 'punch',
    qr: p.qr || p.token || '',
    pin: p.pin || '',
    photo: '',
    device: p.device || ''
  };
}

function jsonOut_(obj) {
  var o = obj || {};
  if (o.serverTimeJst == null) { o.serverTimeJst = formatJst_(new Date()); }
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  var got = false;
  try { got = lock.tryLock(10000); } catch (e) { got = false; }
  if (!got) { return fail_('BUSY', '잠시 후 다시 시도해 주세요.'); }
  try { return fn(); } finally { try { lock.releaseLock(); } catch (e2) {} }
}

function health_() {
  var out = {
    ok: true, code: 'OK', version: CFG.VERSION,
    serverTimeJst: formatJst_(new Date()), timezone: 'Asia/Tokyo',
    requirePin: !!CFG.REQUIRE_PIN, savePhoto: !!CFG.SAVE_PHOTO
  };
  try {
    var emp = sheet_(CFG.SHEET_EMPLOYEES);
    var rows = Math.max(0, emp.getLastRow() - 1);
    out.employees = rows;
    var log = sheet_(CFG.SHEET_LOG);
    out.logRows = Math.max(0, log.getLastRow() - 1);
  } catch (e) {
    out.ok = false; out.code = 'SHEET_ERROR'; out.message = String(e);
  }
  return out;
}

function adminKey_() {
  var k = String(CFG.ADMIN_KEY || '').trim();
  if (k) { return k; }
  try {
    return String(PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '').trim();
  } catch (e) { return ''; }
}

/**
 * action=employees : 관리자 키가 있어야 응답한다. (토큰이 새면 대리打刻이 가능해지므로)
 *   ?action=employees&key=ADMIN_KEY
 */
function employeesApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var rows = readEmployeeRows_();
  return {
    ok: true, code: 'OK',
    employees: rows.map(function (r) {
      return {
        id: String(r[0] == null ? '' : r[0]), name: String(r[1] == null ? '' : r[1]),
        email: String(r[2] == null ? '' : r[2]), pin: String(r[3] == null ? '' : r[3]),
        token: String(r[4] == null ? '' : r[4]), active: isActive_(r[5])
      };
    })
  };
}

/* ============================================================
 * 3. Apps Script 연결부 (시트·드라이브·메일)
 * ============================================================ */

function ss_() {
  var id = String(CFG.SHEET_ID || '').trim();
  if (!id) {
    try { id = String(PropertiesService.getScriptProperties().getProperty('SHEET_ID') || '').trim(); } catch (e) {}
  }
  if (id) { return SpreadsheetApp.openById(id); }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) { return active; }
  throw new Error('SHEET_ID가 설정되지 않았습니다. CFG.SHEET_ID 또는 스크립트 속성 SHEET_ID를 채워 주세요.');
}

function sheet_(name) {
  var s = ss_().getSheetByName(name);
  if (!s) { throw new Error('시트가 없습니다: ' + name + ' — setup()을 먼저 실행하세요.'); }
  return s;
}

function readEmployeeRows_() {
  var sh = sheet_(CFG.SHEET_EMPLOYEES);
  var last = sh.getLastRow();
  if (last < 2) { return []; }
  return sh.getRange(2, 1, last - 1, EMPLOYEE_HEADER.length).getValues();
}

function readLogTail_(n) {
  var sh = sheet_(CFG.SHEET_LOG);
  var last = sh.getLastRow();
  if (last < 2) { return []; }
  var start = Math.max(2, last - (n || 400) + 1);
  return sh.getRange(start, 1, last - start + 1, LOG_HEADER.length).getValues();
}

/** 그 직원의 가장 마지막 로그 (아래에서 위로) */
function lastPunchFor_(empId) {
  var rows = readLogTail_(400);
  var want = String(empId == null ? '' : empId).trim();
  for (var i = rows.length - 1; i >= 0; i--) {
    var r = rows[i] || [];
    if (String(r[1] == null ? '' : r[1]).trim() !== want) { continue; }
    var tstr = cellToJstString_(r[0]);
    return { ms: cellToMs_(r[0], tstr), timeStr: tstr, kind: String(r[3] == null ? '' : r[3]).trim() };
  }
  return null;
}

function appendLog_(rec) {
  sheet_(CFG.SHEET_LOG).appendRow([
    rec.timeJst, rec.id, rec.name, rec.kind, rec.device, rec.photoUrl, rec.ip || ''
  ]);
}

var PHOTO_FOLDER_CACHE_ = null;
function photoFolder_() {
  if (PHOTO_FOLDER_CACHE_) { return PHOTO_FOLDER_CACHE_; }
  var it = DriveApp.getFoldersByName(CFG.PHOTO_FOLDER);
  PHOTO_FOLDER_CACHE_ = it.hasNext() ? it.next() : DriveApp.createFolder(CFG.PHOTO_FOLDER);
  return PHOTO_FOLDER_CACHE_;
}

function savePhoto_(dataUrl, info) {
  if (!CFG.SAVE_PHOTO || !dataUrl) { return ''; }
  var m = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+\/=]+)$/.exec(String(dataUrl));
  if (!m) { return ''; }
  var bin = Utilities.base64Decode(m[2]);
  if (bin.length > CFG.PHOTO_MAX_BYTES) { return ''; }
  var ext = (m[1] === 'png') ? 'png' : 'jpg';
  var mime = (ext === 'png') ? 'image/png' : 'image/jpeg';
  var stamp = String((info && info.timeJst) || formatJst_(new Date())).replace(/[-: ]/g, '');
  var name = stamp + '_' + String((info && info.emp && info.emp.id) || 'NA') + '.' + ext;
  var file = photoFolder_().createFile(Utilities.newBlob(bin, mime, name));
  return file.getUrl();
}

function sendMail_(to, subject, body) {
  if (!CFG.SEND_MAIL || !to) { return false; }
  MailApp.sendEmail({ to: to, subject: subject, body: body, name: CFG.MAIL_SENDER_NAME });
  return true;
}

function getPinState_(token) {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty('pinfail:' + token);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

function setPinState_(token, state) {
  try {
    var sp = PropertiesService.getScriptProperties();
    var key = 'pinfail:' + token;
    if (!state || (!state.n && !state.lockUntil)) { sp.deleteProperty(key); }
    else { sp.setProperty(key, JSON.stringify(state)); }
  } catch (e) { /* 잠금 저장 실패는 打刻을 막지 않는다 */ }
}

function realCtx_() {
  return {
    rows: readEmployeeRows_(),
    now: new Date(),
    lastPunch_: lastPunchFor_,
    appendLog_: appendLog_,
    savePhoto_: savePhoto_,
    notify_: sendMail_,
    getPinState_: getPinState_,
    setPinState_: setPinState_
  };
}

/* ============================================================
 * 4. 최초 준비 (편집기에서 한 번만 실행)
 * ============================================================ */

function setup() {
  var ss = ss_();
  try { ss.setSpreadsheetTimeZone('Asia/Tokyo'); } catch (e) {}

  var emp = ss.getSheetByName(CFG.SHEET_EMPLOYEES);
  if (!emp) { emp = ss.insertSheet(CFG.SHEET_EMPLOYEES); }
  if (emp.getLastRow() === 0) {
    emp.getRange(1, 1, 1, EMPLOYEE_HEADER.length).setValues([EMPLOYEE_HEADER]);
    emp.getRange(2, 1, 5, EMPLOYEE_HEADER.length).setValues([
      ['E001', '山田 太郎', 'yamada.taro@example.com', '1234', randomToken_(), 'TRUE'],
      ['E002', '佐藤 花子', 'sato.hanako@example.com', '1234', randomToken_(), 'TRUE'],
      ['E003', '鈴木 一郎', 'suzuki.ichiro@example.com', '1234', randomToken_(), 'TRUE'],
      ['E004', '高橋 美咲', 'takahashi.misaki@example.com', '1234', randomToken_(), 'TRUE'],
      ['E005', '田中 健', 'tanaka.ken@example.com', '1234', randomToken_(), 'TRUE']
    ]);
  }
  emp.getRange(1, 1, 1, EMPLOYEE_HEADER.length).setFontWeight('bold').setBackground('#eeeeee');
  emp.getRange('A2:F').setNumberFormat('@');       // 사번/토큰이 숫자·날짜로 변형되지 않게
  emp.setFrozenRows(1);

  var log = ss.getSheetByName(CFG.SHEET_LOG);
  if (!log) { log = ss.insertSheet(CFG.SHEET_LOG); }
  if (log.getLastRow() === 0) {
    log.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]);
  }
  log.getRange(1, 1, 1, LOG_HEADER.length).setFontWeight('bold').setBackground('#eeeeee');
  log.getRange('A2:A').setNumberFormat('@');        // 일시를 문자열 그대로 보존
  log.getRange('G2:G').setNumberFormat('@');
  log.setFrozenRows(1);

  var msg = '준비 완료. 직원 ' + Math.max(0, emp.getLastRow() - 1) + '명, 로그 ' + Math.max(0, log.getLastRow() - 1) + '행.';
  Logger.log(msg);
  return msg;
}

/**
 * 32자 랜덤 토큰.
 * Utilities.getUuid() = UUID v4 는 122비트 무작위라 추측 불가능한 값으로 쓸 수 있다.
 * (Math.random 은 암호학적으로 안전하지 않으므로 토큰에 쓰지 않는다.)
 */
function randomToken_() {
  return Utilities.getUuid().replace(/-/g, '').toLowerCase();
}

/* ============================================================
 * 5. 자체 점검 (편집기에서 실행 → 로그에 결과)
 * ============================================================ */
function selfTest() {
  var lines = [];
  var t = function (name, cond) { lines.push((cond ? 'OK   ' : 'FAIL ') + name); };

  t('설정: PIN 없이 打刻 (REQUIRE_PIN=false)', CFG.REQUIRE_PIN === false);
  t('설정: 사진 저장 꺼짐 (SAVE_PHOTO=false)', CFG.SAVE_PHOTO === false);
  t('QR 파싱: PKL: 접두사 제거', parseQrPayload_('PKL:abcdef0123456789abcdef0123456789') === 'abcdef0123456789abcdef0123456789');
  t('QR 파싱: 이상한 문자열 거부', parseQrPayload_('hello world!') === '');
  t('출근/퇴근 토글', decideKind_('') === '출근' && decideKind_('출근') === '퇴근' && decideKind_('퇴근') === '출근');
  t('JST 변환 (UTC 2026-12-14T00:00:00Z → 09:00)', formatJst_(Date.UTC(2026, 11, 14, 0, 0, 0)) === '2026-12-14 09:00:00');
  t('JST 역변환', parseJst_('2026-12-14 09:00:00') === Date.UTC(2026, 11, 14, 0, 0, 0));

  var TOK = 'tok00000000000000000000000000001';
  var rows = [['E001', '테스트', 'a@example.com', '1234', TOK, 'TRUE']];
  t('토큰 조회', !!employeeFromRows_(rows, TOK));
  t('없는 토큰', employeeFromRows_(rows, 'nope') === null);

  var log = [];
  var mem = {};
  var ctxOf = function (ms, cfg) {
    return {
      rows: rows, now: new Date(ms), cfg: cfg,
      lastPunch_: function (id) {
        for (var i = log.length - 1; i >= 0; i--) {
          if (log[i].id === id) { return { ms: parseJst_(log[i].timeJst), timeStr: log[i].timeJst, kind: log[i].kind }; }
        }
        return null;
      },
      appendLog_: function (r) { log.push(r); },
      savePhoto_: function () { return 'https://example.com/p.jpg'; },
      notify_: function () { return true; },
      getPinState_: function (k) { return mem[k] || null; },
      setPinState_: function (k, v) { if (v) { mem[k] = v; } else { delete mem[k]; } }
    };
  };
  var T0 = Date.UTC(2026, 11, 14, 0, 0, 0);   // JST 09:00

  // --- v1.1.0 기본 모드: PIN 없이 打刻 ---
  var r1 = handlePunch_({ qr: 'PKL:' + TOK, photo: 'data:image/jpeg;base64,AA==' }, ctxOf(T0));
  t('PIN 없이 打刻: 출근', r1.ok === true && r1.kind === '출근' && log.length === 1);
  t('사진 저장 꺼진 상태에서는 photoUrl 없음', r1.photoUrl === '');
  t('응답에 직원 이름 포함', r1.name === '테스트');

  var r2 = handlePunch_({ qr: 'PKL:' + TOK }, ctxOf(T0 + 10 * 1000));
  t('60초 내 중복은 기록하지 않음', r2.ok === true && r2.duplicate === true && log.length === 1);

  var r3 = handlePunch_({ qr: 'PKL:' + TOK }, ctxOf(T0 + 5 * 3600 * 1000));
  t('PIN 없이 打刻: 다음에는 퇴근', r3.ok === true && r3.kind === '퇴근' && log.length === 2);

  // --- PIN 요구 모드 (예전 동작 복기) ---
  var pinCfg = {
    REQUIRE_PIN: true, SAVE_PHOTO: false, SEND_MAIL: true, DUP_WINDOW_SEC: 60,
    PIN_MAX_FAILS: 5, PIN_FAIL_WINDOW_SEC: 600, PIN_LOCK_SEC: 300
  };
  var r4 = handlePunch_({ qr: 'PKL:' + TOK, pin: '9999' }, ctxOf(T0 + 6 * 3600 * 1000, pinCfg));
  t('PIN 요구 모드: 틀린 PIN 거부', r4.ok === false && r4.code === 'WRONG_PIN');
  var lastLocked = null;
  for (var i = 0; i < 4; i++) {
    lastLocked = handlePunch_({ qr: 'PKL:' + TOK, pin: '0000' }, ctxOf(T0 + 6 * 3600 * 1000 + 1000 + i, pinCfg));
  }
  t('PIN 요구 모드: 5회 실패 시 잠금', lastLocked.ok === false && lastLocked.code === 'PIN_LOCKED');
  var r5 = handlePunch_({ qr: 'PKL:' + TOK, pin: '1234' }, ctxOf(T0 + 7 * 3600 * 1000, pinCfg));
  t('PIN 요구 모드: 맞는 PIN 통과', r5.ok === true && r5.kind === '출근');

  // --- 기타 거절 ---
  var r6 = handlePunch_({ qr: 'PKL:zzzzzzzzzzzzzzzz' }, ctxOf(T0 + 8 * 3600 * 1000));
  t('없는 QR 거부', r6.ok === false && r6.code === 'UNKNOWN_QR');
  var r7 = handlePunch_({ qr: 'not-a-qr' }, ctxOf(T0 + 8 * 3600 * 1000));
  t('이상한 QR 거부', r7.ok === false && r7.code === 'BAD_QR');

  var inactive = [['E001', '테스트', 'a@example.com', '1234', TOK, 'FALSE']];
  var r8 = handlePunch_({ qr: 'PKL:' + TOK }, { rows: inactive, now: new Date(T0 + 9 * 3600 * 1000), appendLog_: function () { }, lastPunch_: function () { return null; } });
  t('사용 중지 카드 거부', r8.ok === false && r8.code === 'INACTIVE');

  var brokenCtx = ctxOf(T0 + 10 * 3600 * 1000);
  brokenCtx.appendLog_ = function () { throw new Error('sheet down'); };
  var r9 = handlePunch_({ qr: 'PKL:' + TOK }, brokenCtx);
  t('시트 저장 실패 처리', r9.ok === false && r9.code === 'SAVE_FAILED');

  Logger.log(lines.join('\n'));
  return lines.join('\n');
}
