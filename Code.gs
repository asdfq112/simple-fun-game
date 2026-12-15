/**
 * ============================================================
 *  QR 출퇴근 (타임클록) — Google Apps Script 백엔드  v1.2.1
 * ============================================================
 *  구성
 *   - Google 스프레드시트: 탭 "직원" / "打刻로그" / "근무집계" / "직원별 합계"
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
 *  v1.2.1 변경 (지윤 님 요청: "근무시간은 분단위로 기록하고 타각 시간도 초 단위는 필요없어 분단위로 간다")
 *   1. 타각 시각은 분 단위까지 — 打刻로그 '일시(JST)', 근무집계 '출근시각'·'퇴근시각', 메일 본문,
 *      응답 timeJst 가 모두 "2026-12-15 09:01" 형식(초 없음)이다. 초는 기록하지 않는다.
 *   2. 근무시간은 분 단위 — 근무집계 '근무시간(분)'(정수), 직원별 합계 '총 근무시간(분)'(SUMIF).
 *      예전 '근무시간' 글자(8시간 30분) 자리를 분(510)이 대신한다. '근무시간(시간)'(8.50)은
 *      분÷60 파생값으로 남겨 두어 급여 계산에 그대로 쓸 수 있다.
 *   3. 중복 打刻 판정을 분 단위 저장에 맞춘다 — 같은 분이거나 바로 다음 분이면 중복으로 본다.
 *      (연달아 두 번 찍혔을 때 곧바로 '퇴근'으로 넘어가 출근 기록이 깨지는 것을 막는다)
 *   4. setup() 이 기존 근무집계의 '8시간 30분' 글자를 분(510)으로 바꾸고 머리글을 맞춘다. 바꾼 줄 수를 로그로 알린다.
 *
 *  v1.2.0 변경 (지윤 님 요청)
 *   1. 打刻로그 간소화 — '일시(JST)', '사번', '이름', '구분' 4열만 남긴다.
 *      기기·사진링크·IP 열은 없앴다. 태블릿이 device/photo 를 보내와도 읽지 않고 버린다.
 *   2. 근무집계 탭 추가 — 출근할 때 한 줄 열고, 퇴근할 때 그 줄의 퇴근시각·근무시간을 채운다.
 *      자정을 넘기는 야간근무도 parseJst_ 로 밀리초 차이를 구해 정확히 계산한다.
 *   3. 직원별 합계 탭 추가 — 사번별 총 근무횟수·총 근무시간을 수식(COUNTIFS/SUMIF)으로 자동 합산.
 *   4. 메일은 일본어 한 줄 안내만 (이름·출근/퇴근·시각). 사번·기기·사진·IP 없음.
 *   5. CFG.MAIL_FROM — 회사 메일 별칭이 GmailApp.getAliases() 에 있으면 그 주소로 보낸다.
 *      (발신자가 개인 지메일로 보이지 않게 하려는 요청. 없으면 예전처럼 MailApp.)
 *   6. 사진 저장 코드(SAVE_PHOTO·savePhoto_)는 v1.2에서 완전히 뺐다. 기록할 열이 없다.
 *
 *  v1.1.0 (참고)
 *   - REQUIRE_PIN: false → QR만 읽으면 PIN 없이 바로 打刻. PIN 검증 코드는 남겨 두었다.
 *
 *  설계 원칙
 *   - 시각은 항상 서버(이 스크립트)가 정하고 일본 시간(JST, UTC+9)으로 기록한다.
 *     태블릿 시계는 절대 믿지 않는다.
 *   - QR에는 개인정보를 넣지 않는다. "PKL:" + 32자 랜덤 토큰뿐.
 *   - 메일 발송이 실패해도 打刻 자체는 성공으로 남긴다. (집계 시트 실패도 warnings 로만 알린다)
 *   - 출퇴근 구분은 "그 직원의 오늘 마지막 기록이 출근이면 퇴근, 아니면 출근" 자동 토글.
 *
 *  ⚠ 이 파일은 Apps Script에서 바로 쓰는 코드다. Node 문법검사/단위테스트는
 *    handlePunch_ 등 순수 함수와 시트를 모킹해서 수행했다(README "검증" 참고).
 */

/* ============================================================
 * 0. 설정 — 여기만 고치면 된다
 * ============================================================ */
var CFG = {
  SHEET_ID: '',                    // 비워 두면 "이 스크립트가 붙은 시트"를 쓴다
  SHEET_EMPLOYEES: '직원',
  SHEET_LOG: '打刻로그',
  SHEET_WORK: '근무집계',           // v1.2 신규: 출근-퇴근 짝과 근무시간
  SHEET_TOTAL: '직원별 합계',       // v1.2 신규: 사번별 합계
  REQUIRE_PIN: false,              // false면 QR만으로 打刻 (직원 PIN 입력 없음)
  SEND_MAIL: true,                 // 본인 메일로 打刻 알림
  MAIL_SENDER_NAME: 'QR 출퇴근',
  MAIL_FROM: '',                   // 회사 메일 주소(별칭). 비우면 기본 발신자(시트 주인 계정)
  DUP_WINDOW_SEC: 60,              // 같은 직원 재打刻 → 중복으로 무시 (분 단위 저장이라 같은 분·바로 다음 분까지)
  PIN_MAX_FAILS: 5,                // 창(아래) 안에서 PIN 5회 실패 → 잠금
  PIN_FAIL_WINDOW_SEC: 600,        // 실패 횟수 집계 창 10분
  PIN_LOCK_SEC: 300,               // 잠금 5분
  ADMIN_KEY: '',                   // 비우면 "스크립트 속성 ADMIN_KEY"를 본다
  VERSION: '1.2.1'
};

var EMPLOYEE_HEADER = ['사번', '이름', '이메일', 'PIN', 'QR토큰', '사용여부'];
var LOG_HEADER = ['일시(JST)', '사번', '이름', '구분'];                                   // v1.2: 4열
var WORK_HEADER = ['근무일', '사번', '이름', '출근시각', '퇴근시각', '근무시간(분)', '근무시간(시간)'];   // v1.2.1: 근무시간 → 분 단위 정수
var TOTAL_HEADER = ['사번', '이름', '총 근무횟수', '총 근무시간(분)', '총 근무시간(시간)'];            // v1.2.1: 총 근무시간(분) 추가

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

/** 서버 시각 → "2026-12-14 08:31" (JST, 분 단위 — v1.2.1에서 초를 뺐다) */
function formatJst_(input) {
  var p = toJstParts_(input);
  return p.y + '-' + p2_(p.mo) + '-' + p2_(p.d) + ' ' + p2_(p.h) + ':' + p2_(p.mi);
}

/** "2026-12-14 08:31"(JST) → ms(초=0). 초가 적힌 예전 값("...08:31:02")도 읽는다. 형식이 아니면 NaN. */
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

/** 중복 打刻 판정 — 시각을 분 단위까지만 저장하므로 그에 맞춰 본다.
 *  같은 분이면 중복이고, 저장된 분(초=0)과 비교해 DUP_WINDOW_SEC(60초) + 1분 안쪽도 중복으로 본다.
 *  (같은 사람이 연달아 두 번 찍혔을 때 바로 '퇴근'으로 넘어가 근무기록이 깨지는 것을 막는다)
 */
function isDuplicate_(last, nowStr, nowMs, windowSec) {
  if (!last) { return false; }
  var lastStr = String(last.timeStr == null ? '' : last.timeStr);
  var nowS = String(nowStr == null ? '' : nowStr);
  if (lastStr && nowS && lastStr.length >= 16 && nowS.length >= 16 && lastStr.slice(0, 16) === nowS.slice(0, 16)) { return true; }
  var lms = Number(last.ms);
  if (isFinite(lms) && lms > 0) {
    var toleranceMs = (Number(windowSec) || 0) * 1000 + 60000;   // 분 단위 저장에 따른 최대 1분 여유
    var diff = nowMs - lms;
    if (diff >= 0 && diff < toleranceMs) { return true; }
    if (diff < 0 && diff > -toleranceMs) { return true; }        // 시계 오차 수준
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

/** 출근/퇴근 → 일본어 ('出勤' / '退勤') */
function kindJa_(kind) {
  var k = String(kind == null ? '' : kind).trim();
  if (k === '출근') { return '出勤'; }
  if (k === '퇴근') { return '退勤'; }
  return k;
}

/** 打刻 시각 → 근무일(YYYY-MM-DD). 야간근무는 출근한 날짜를 쓴다. */
function shiftDate_(timeJst) {
  return String(timeJst == null ? '' : timeJst).slice(0, 10);
}

/**
 * 출근시각·퇴근시각(JST 문자열) → 근무시간.
 * 자정을 넘기는 야간근무도 밀리초 차이로 계산한다 (예: 22:00 → 다음날 06:00 = 8시간).
 * 반환: { ms, minutes, hours, text: '8시간 05분' } | null(형식 오류·역순)
 * v1.2.1: 근무시간은 분 단위 정수(minutes)가 기준이다. hours 는 minutes÷60 (소수 둘째 자리).
 */
function workDuration_(inJst, outJst) {
  var a = parseJst_(inJst);
  var b = parseJst_(outJst);
  if (!isFinite(a) || !isFinite(b)) { return null; }
  var ms = b - a;
  if (!(ms > 0)) { return null; }                     // 0분·역순은 계산하지 않는다
  var minutes = Math.floor(ms / 60000);
  var h = Math.floor(minutes / 60);
  var mi = minutes % 60;
  return {
    ms: ms,
    minutes: minutes,
    hours: Math.round(minutes / 60 * 100) / 100,       // 분을 기준으로 환산 (8.50)
    text: h + '시간 ' + p2_(mi) + '분'
  };
}

/**
 * 근무시간 칸 값 → 분(정수). 510 / '510' / '8시간 30분' / '8時間 30分' / '8:30' 을 읽는다.
 * (v1.2.1 이전 시트의 '8시간 30분' 글자를 분으로 바꿀 때 쓴다) 읽을 수 없으면 null.
 */
function durationTextToMinutes_(v) {
  if (v == null || v === '') { return null; }
  if (typeof v === 'number') { return isFinite(v) ? Math.round(v) : null; }
  var s = String(v).trim();
  if (!s) { return null; }
  if (/^\d+(\.\d+)?$/.test(s)) { return Math.round(Number(s)); }
  var m = /^(\d+)\s*(?:시간|時間)\s*(\d+)\s*(?:분|分)?$/.exec(s);
  if (!m) { m = /^(\d{1,3}):(\d{2})$/.exec(s); }
  if (!m) { return null; }
  return (+m[1]) * 60 + (+m[2]);
}

/** 일본어 메일 제목 — 예: [打刻] 09:01 出勤（山田 太郎） */
function mailSubject_(kind, timeJst, name) {
  return '[打刻] ' + String(timeJst == null ? '' : timeJst).slice(11, 16) + ' ' +
    kindJa_(kind) + '（' + String(name == null ? '' : name) + '）';
}

/** 일본어 메일 본문 — 이름·출근/퇴근·시각만. 사번·기기·사진·IP 없음. */
function mailBody_(kind, timeJst, name) {
  return String(name == null ? '' : name) + ' 様\n\n' +
    String(timeJst == null ? '' : timeJst) + ' (JST) に「' + kindJa_(kind) + '」として記録されました。';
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
 *   appendLog_(rec) 로그 1행 추가 (4열)
 *   appendShift_(rec)        근무집계에 출근 줄 열기
 *   closeShift_(rec)         근무집계에서 짝 찾아 퇴근시각·근무시간 채우기 → { matched, minutes, hours }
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
      mailSent: false, message: '이미 기록되어 있습니다.'
    };
  }

  var kind = decideKind_(last && last.kind);
  var warnings = [];

  // v1.2: 打刻로그는 4열만. device·photo·ip 는 받아도 저장하지 않는다.
  var rec = {
    timeJst: timeJst,
    id: emp.id,
    name: emp.name,
    kind: kind
  };
  try {
    if (ctx.appendLog_) { ctx.appendLog_(rec); }
  } catch (eLog) {
    return fail_('SAVE_FAILED', '기록 저장에 실패했습니다. 관리자에게 알려 주세요.');
  }

  // 근무집계: 출근 → 새 줄, 퇴근 → 짝이 되는 미퇴근 줄 마감 (실패해도 打刻은 성공)
  var workMinutes = null;
  var hours = null;
  var paired = null;
  try {
    if (kind === '출근') {
      if (ctx.appendShift_) { ctx.appendShift_(rec); paired = 'opened'; }
    } else if (ctx.closeShift_) {
      var closed = ctx.closeShift_(rec) || {};
      paired = closed.matched ? 'closed' : 'orphan';
      workMinutes = closed.matched ? (closed.minutes == null ? null : closed.minutes) : null;
      hours = workMinutes == null ? null : Math.round(workMinutes / 60 * 100) / 100;
    }
  } catch (eShift) {
    warnings.push('shift: ' + eShift);
  }
  if (paired === 'orphan') { warnings.push('shift: 짝이 되는 출근 기록이 없어 퇴근만 기록했습니다.'); }

  var mailSent = false;
  if (emp.email && cfg.SEND_MAIL && ctx.notify_) {
    try {
      mailSent = !!ctx.notify_(emp.email, mailSubject_(kind, timeJst, emp.name), mailBody_(kind, timeJst, emp.name));
    } catch (eMail) { warnings.push('mail: ' + eMail); }          // 메일 실패해도 打刻은 계속
  }

  return {
    ok: true, duplicate: false, code: 'OK',
    name: emp.name, kind: kind, kindJa: kindJa_(kind), timeJst: timeJst,
    workDate: shiftDate_(timeJst), workMinutes: workMinutes, hours: hours,
    mailSent: mailSent, warnings: warnings,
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
    requirePin: !!CFG.REQUIRE_PIN, savePhoto: false,
    mailFrom: !!String(CFG.MAIL_FROM || '').trim()
  };
  try {
    var emp = sheet_(CFG.SHEET_EMPLOYEES);
    out.employees = Math.max(0, emp.getLastRow() - 1);
    out.logRows = Math.max(0, sheet_(CFG.SHEET_LOG).getLastRow() - 1);
    out.workRows = Math.max(0, sheet_(CFG.SHEET_WORK).getLastRow() - 1);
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
 * 3. Apps Script 연결부 (시트·메일)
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

/** 打刻로그 1행 (v1.2: 4열 고정) */
function appendLog_(rec) {
  sheet_(CFG.SHEET_LOG).appendRow([rec.timeJst, rec.id, rec.name, rec.kind]);
}

/** 근무집계: 출근 줄 열기 */
function appendShift_(rec) {
  sheet_(CFG.SHEET_WORK).appendRow([shiftDate_(rec.timeJst), rec.id, rec.name, rec.timeJst, '', '', '']);
}

/**
 * 근무집계: 그 직원의 "퇴근시각이 비어 있는" 가장 마지막 출근 줄을 찾아 마감한다.
 * 채우는 값: 퇴근시각(분 단위) · 근무시간(분) · 근무시간(시간)
 * 찾으면 { matched: true, row, minutes, hours } · 없으면 퇴근만 새 줄로 남기고 { matched: false, orphan: true }
 */
function closeShift_(rec) {
  var sh = sheet_(CFG.SHEET_WORK);
  var last = sh.getLastRow();
  if (last >= 2) {
    var start = Math.max(2, last - 1999);              // 최근 2000줄만 본다
    var vals = sh.getRange(start, 1, last - start + 1, WORK_HEADER.length).getValues();
    var want = String(rec.id == null ? '' : rec.id).trim();
    for (var i = vals.length - 1; i >= 0; i--) {
      var r = vals[i] || [];
      if (String(r[1] == null ? '' : r[1]).trim() !== want) { continue; }
      var out = r[4];
      var outStr = (out instanceof Date) ? formatJst_(out) : String(out == null ? '' : out).trim();
      if (outStr) { continue; }                        // 이미 마감된 줄
      var inStr = cellToJstString_(r[3]);
      var d = workDuration_(inStr, rec.timeJst);
      var row = start + i;
      sh.getRange(row, 5, 1, 3).setValues([[rec.timeJst, d ? d.minutes : '', d ? d.hours : '']]);
      return { matched: true, row: row, minutes: d ? d.minutes : null, hours: d ? d.hours : null };
    }
  }
  sh.appendRow([shiftDate_(rec.timeJst), rec.id, rec.name, '', rec.timeJst, '', '']);
  return { matched: false, orphan: true };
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

/**
 * 메일 발송. CFG.MAIL_FROM 이 GmailApp 별칭에 있으면 그 주소로 보낸다.
 * 별칭이 없거나 GmailApp 을 못 쓰면 예전처럼 MailApp (발신자 = 시트 주인 계정).
 */
function sendMail_(to, subject, body) {
  if (!CFG.SEND_MAIL || !to) { return false; }
  var from = String(CFG.MAIL_FROM || '').trim();
  if (from) {
    try {
      var aliases = GmailApp.getAliases() || [];
      for (var i = 0; i < aliases.length; i++) {
        if (String(aliases[i] == null ? '' : aliases[i]).toLowerCase() === from.toLowerCase()) {
          GmailApp.sendEmail(to, subject, body, { name: CFG.MAIL_SENDER_NAME, from: from });
          return true;
        }
      }
    } catch (eAlias) { /* 별칭 조회 실패 → 아래 기본 발신자로 */ }
  }
  MailApp.sendEmail({ to: to, subject: subject, body: body, name: CFG.MAIL_SENDER_NAME });
  return true;
}

function realCtx_() {
  return {
    rows: readEmployeeRows_(),
    now: new Date(),
    lastPunch_: lastPunchFor_,
    appendLog_: appendLog_,
    appendShift_: appendShift_,
    closeShift_: closeShift_,
    notify_: sendMail_,
    getPinState_: getPinState_,
    setPinState_: setPinState_
  };
}

/* ============================================================
 * 4. 최초 준비 (편집기에서 한 번만 실행 — v1.1 시트에서 올 때도 이걸 다시)
 * ============================================================ */

function setup() {
  var ss = ss_();
  try { ss.setSpreadsheetTimeZone('Asia/Tokyo'); } catch (e) {}

  // --- 직원 탭 ---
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

  // --- 打刻로그 탭 (v1.2: 4열 / v1.1의 7열이면 머리글·잔여 열 정리) ---
  var log = ss.getSheetByName(CFG.SHEET_LOG);
  if (!log) { log = ss.insertSheet(CFG.SHEET_LOG); }
  var migrated = false;
  if (log.getLastRow() === 0) {
    log.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]);
  } else {
    var width = Math.max(LOG_HEADER.length, log.getLastColumn());
    var old = log.getRange(1, 1, 1, width).getValues()[0] || [];
    for (var c = 0; c < width; c++) {
      var cell = String(old[c] == null ? '' : old[c]).trim();
      var want = c < LOG_HEADER.length ? LOG_HEADER[c] : '';
      if (cell !== want) { migrated = true; }
    }
    if (migrated) {
      log.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]);
      if (log.getLastColumn() > LOG_HEADER.length) {
        log.getRange(1, LOG_HEADER.length + 1, Math.max(1, log.getMaxRows()), log.getLastColumn() - LOG_HEADER.length).clearContent();
      }
    }
  }
  log.getRange(1, 1, 1, LOG_HEADER.length).setFontWeight('bold').setBackground('#eeeeee');
  log.getRange('A2:A').setNumberFormat('@');        // 일시를 문자열 그대로 보존
  log.setFrozenRows(1);

  // --- 근무집계 탭 (v1.2 신규 / v1.2.1: 근무시간을 분 단위로) ---
  var work = ss.getSheetByName(CFG.SHEET_WORK);
  if (!work) { work = ss.insertSheet(CFG.SHEET_WORK); }
  var workConverted = (work.getLastRow() > 1) ? migrateWorkMinutes_(work) : 0;
  work.getRange(1, 1, 1, WORK_HEADER.length).setValues([WORK_HEADER]);
  work.getRange(1, 1, 1, WORK_HEADER.length).setFontWeight('bold').setBackground('#eeeeee');
  work.getRange('A2:B').setNumberFormat('@');       // 근무일·사번 글자 그대로
  work.getRange('D2:E').setNumberFormat('@');       // 출근·퇴근시각 글자 그대로
  work.getRange('F2:F').setNumberFormat('0');       // 근무시간(분) 정수
  work.getRange('G2:G').setNumberFormat('0.00');    // 근무시간(시간) 소수 둘째 자리
  work.setFrozenRows(1);

  // --- 직원별 합계 탭 (v1.2 신규, 수식) ---
  var totalRows = syncTotals_(ss);

  var msg = '준비 완료. 직원 ' + Math.max(0, emp.getLastRow() - 1) + '명, 로그 ' + Math.max(0, log.getLastRow() - 1) +
    '행, 근무집계 ' + Math.max(0, work.getLastRow() - 1) + '행, 합계 ' + totalRows + '명.' +
    (migrated ? ' (打刻로그를 4열로 정리했습니다)' : '') +
    (workConverted ? ' (근무집계 근무시간 ' + workConverted + '줄을 분 단위로 바꿨습니다)' : '');
  Logger.log(msg);
  return msg;
}

/**
 * 직원별 합계 탭을 직원 명부에 맞춰 다시 채운다 (수식).
 * 직원을 새로 추가한 뒤 이 함수를 한 번 실행하면 합계 줄이 늘어난다.
 */
function refreshTotals() {
  var msg = '합계 ' + syncTotals_(ss_()) + '명 갱신.';
  Logger.log(msg);
  return msg;
}

/**
 * v1.2.1 이전 근무집계의 '근무시간' 글자('8시간 30분')를 분 정수(510)로 바꾼다.
 * '근무시간(시간)'이 빈칸이면 분÷60으로 같이 채운다. 바꾼 줄 수를 돌려준다.
 * 숫자로 이미 들어 있는 칸은 그대로 둔다(여러 번 실행해도 안전).
 */
function migrateWorkMinutes_(sh) {
  var last = sh.getLastRow();
  if (last < 2) { return 0; }
  var range = sh.getRange(2, 6, last - 1, 2);            // F=근무시간(분), G=근무시간(시간)
  var vals = range.getValues();
  var out = [];
  var changed = 0;
  for (var i = 0; i < vals.length; i++) {
    var f = vals[i][0];
    var g = vals[i][1];
    var min = durationTextToMinutes_(f);
    if (min == null) { out.push([f, g]); continue; }     // 빈칸·읽을 수 없는 값은 그대로
    var gOut = (g === '' || g == null) ? Math.round(min / 60 * 100) / 100 : g;
    if (String(f) !== String(min) || String(g) !== String(gOut)) { changed++; }
    out.push([min, gOut]);
  }
  if (changed) { range.setValues(out); }
  return changed;
}

/** 직원 목록 → 직원별 합계 시트의 사번/이름 + COUNTIFS/SUMIF 수식 (v1.2.1: 근무시간은 분 합계 기준) */
function syncTotals_(ss) {
  var emp = ss.getSheetByName(CFG.SHEET_EMPLOYEES);
  var tot = ss.getSheetByName(CFG.SHEET_TOTAL);
  if (!tot) { tot = ss.insertSheet(CFG.SHEET_TOTAL); }

  var list = [];
  if (emp && emp.getLastRow() > 1) {
    list = emp.getRange(2, 1, emp.getLastRow() - 1, 2).getValues();
  }

  tot.getRange(1, 1, 1, TOTAL_HEADER.length).setValues([TOTAL_HEADER])
    .setFontWeight('bold').setBackground('#eeeeee');
  tot.setFrozenRows(1);
  if (tot.getMaxRows() < list.length + 1) {
    tot.insertRowsAfter(tot.getMaxRows(), list.length + 1 - tot.getMaxRows());
  }
  tot.getRange(2, 1, Math.max(1, tot.getMaxRows() - 1), TOTAL_HEADER.length).clearContent();

  var q = "'" + CFG.SHEET_WORK + "'";
  var values = [];
  for (var i = 0; i < list.length; i++) {
    var id = String((list[i] || [])[0] == null ? '' : list[i][0]).trim();
    var name = String((list[i] || [])[1] == null ? '' : list[i][1]).trim();
    if (!id) { continue; }
    var rn = values.length + 2;
    values.push([
      id, name,
      '=COUNTIFS(' + q + '!$B:$B, $A' + rn + ', ' + q + '!$E:$E, "<>")',
      '=SUMIF(' + q + '!$B:$B, $A' + rn + ', ' + q + '!$F:$F)',
      '=IF($D' + rn + '="", "", ROUND($D' + rn + ' / 60, 2))'
    ]);
  }
  if (values.length) {
    tot.getRange(2, 1, values.length, TOTAL_HEADER.length).setValues(values);
  }
  tot.getRange('A2:A').setNumberFormat('@');
  tot.getRange('C2:C').setNumberFormat('0');
  tot.getRange('D2:D').setNumberFormat('0');        // 총 근무시간(분)
  tot.getRange('E2:E').setNumberFormat('0.00');     // 총 근무시간(시간)
  return values.length;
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

  t('설정: 버전 1.2.1', CFG.VERSION === '1.2.1');
  t('설정: PIN 없이 打刻 (REQUIRE_PIN=false)', CFG.REQUIRE_PIN === false);
  t('설정: 打刻로그 4열', LOG_HEADER.length === 4 && LOG_HEADER.join(',') === '일시(JST),사번,이름,구분');
  t('설정: 근무집계 7열 · 근무시간(분)', WORK_HEADER.length === 7 && WORK_HEADER[5] === '근무시간(분)');
  t('설정: 직원별 합계 5열 · 총 근무시간(분)', TOTAL_HEADER.length === 5 && TOTAL_HEADER[3] === '총 근무시간(분)');
  t('QR 파싱: PKL: 접두사 제거', parseQrPayload_('PKL:abcdef0123456789abcdef0123456789') === 'abcdef0123456789abcdef0123456789');
  t('QR 파싱: 이상한 문자열 거부', parseQrPayload_('hello world!') === '');
  t('출근/퇴근 토글', decideKind_('') === '출근' && decideKind_('출근') === '퇴근' && decideKind_('퇴근') === '출근');
  t('JST 변환 (UTC 2026-12-14T00:00:00Z → 09:00, 초 없음)', formatJst_(Date.UTC(2026, 11, 14, 0, 0, 0)) === '2026-12-14 09:00');
  t('JST 변환: 초는 버린다 (00:00:59 → 09:00)', formatJst_(Date.UTC(2026, 11, 14, 0, 0, 59)) === '2026-12-14 09:00');
  t('JST 역변환', parseJst_('2026-12-14 09:00') === Date.UTC(2026, 11, 14, 0, 0, 0));
  t('JST 역변환: 예전 초 값도 읽음', parseJst_('2026-12-14 09:00:02') === Date.UTC(2026, 11, 14, 0, 0, 2));

  var d46 = workDuration_('2026-12-15 08:46', '2026-12-15 17:16');
  t('근무시간 510분 / 8시간 30분', !!d46 && d46.minutes === 510 && d46.text === '8시간 30분' && d46.hours === 8.5);
  var dSec = workDuration_('2026-12-15 09:00:30', '2026-12-15 17:30:20');
  t('분 단위 내림 (8시간 29분 = 509분)', !!dSec && dSec.minutes === 509);
  var dNight = workDuration_('2026-12-15 22:00', '2026-12-16 06:00');
  t('야간근무(자정 넘김) 480분', !!dNight && dNight.minutes === 480 && dNight.text === '8시간 00분' && dNight.hours === 8);
  t('근무시간 역순은 계산 안 함', workDuration_('2026-12-15 17:00', '2026-12-15 09:00') === null);
  t('근무시간 칸 해석 (8시간 30분 → 510)', durationTextToMinutes_('8시간 30분') === 510 && durationTextToMinutes_(496) === 496 && durationTextToMinutes_('8:05') === 485);
  t('일본어 구분', kindJa_('출근') === '出勤' && kindJa_('퇴근') === '退勤');
  t('일본어 메일 제목', mailSubject_('출근', '2026-12-15 09:01', '山田 太郎') === '[打刻] 09:01 出勤（山田 太郎）');
  t('일본어 메일 본문 (분 단위)', mailBody_('퇴근', '2026-12-15 18:03', '山田 太郎') ===
    '山田 太郎 様\n\n2026-12-15 18:03 (JST) に「退勤」として記録されました。');

  var TOK = 'tok00000000000000000000000000001';
  var rows = [['E001', '테스트', 'a@example.com', '1234', TOK, 'TRUE']];
  t('토큰 조회', !!employeeFromRows_(rows, TOK));
  t('없는 토큰', employeeFromRows_(rows, 'nope') === null);

  var log = [];
  var work = [];
  var mail = [];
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
      appendShift_: function (r) { work.push({ open: r.timeJst, id: r.id, closed: '', minutes: null }); },
      closeShift_: function (r) {
        for (var i = work.length - 1; i >= 0; i--) {
          if (work[i].id === r.id && !work[i].closed) {
            work[i].closed = r.timeJst;
            var d = workDuration_(work[i].open, r.timeJst);
            work[i].minutes = d ? d.minutes : null;
            return { matched: true, minutes: work[i].minutes, hours: d ? d.hours : null };
          }
        }
        work.push({ open: '', id: r.id, closed: r.timeJst, minutes: null });
        return { matched: false };
      },
      notify_: function (to, subject, body) { mail.push({ to: to, subject: subject, body: body }); return true; },
      getPinState_: function (k) { return mem[k] || null; },
      setPinState_: function (k, v) { if (v) { mem[k] = v; } else { delete mem[k]; } }
    };
  };
  var T0 = Date.UTC(2026, 11, 15, 0, 0, 0);   // JST 2026-12-15 09:00

  // --- v1.1 기본 모드: PIN 없이 打刻 ---
  var r1 = handlePunch_({ qr: 'PKL:' + TOK, device: 'Mozilla/5.0', photo: 'data:image/jpeg;base64,AA==' }, ctxOf(T0));
  t('PIN 없이 打刻: 출근', r1.ok === true && r1.kind === '출근' && log.length === 1);
  t('打刻로그에 4개 값만 (일시는 분 단위)', log[0].timeJst === '2026-12-15 09:00' && log[0].id === 'E001' &&
    log[0].name === '테스트' && log[0].kind === '출근');
  t('기기·사진·IP 저장 안 함', log[0].device === undefined && log[0].photoUrl === undefined && log[0].ip === undefined);
  t('출근하면 근무집계 줄 열림', work.length === 1 && work[0].open === '2026-12-15 09:00' && !work[0].closed);
  t('응답에 직원 이름 포함', r1.name === '테스트');

  var r2 = handlePunch_({ qr: 'PKL:' + TOK }, ctxOf(T0 + 10 * 1000));
  t('±60초 내 중복은 기록하지 않음', r2.ok === true && r2.duplicate === true && log.length === 1);
  var r2b = handlePunch_({ qr: 'PKL:' + TOK }, ctxOf(T0 + 65 * 1000));       // 09:01:05 — 바로 다음 분
  t('바로 다음 분 재打刻도 중복', r2b.ok === true && r2b.duplicate === true && log.length === 1);

  var r3 = handlePunch_({ qr: 'PKL:' + TOK }, ctxOf(T0 + 8 * 3600 * 1000 + 30 * 60 * 1000));   // 17:30
  t('PIN 없이 打刻: 다음에는 퇴근', r3.ok === true && r3.kind === '퇴근' && log.length === 2);
  t('퇴근하면 근무시간 510분 / 8시간 30분', r3.workMinutes === 510 && r3.hours === 8.5 &&
    work.length === 1 && work[0].closed === '2026-12-15 17:30' && work[0].minutes === 510);
  t('메일은 일본어 제목·본문', mail.length === 2 &&
    mail[0].subject === '[打刻] 09:00 出勤（테스트）' &&
    mail[0].body === '테스트 様\n\n2026-12-15 09:00 (JST) に「出勤」として記録されました。');
  t('메일에 사번·기기·IP 없음', mail[0].body.indexOf('E001') < 0 && mail[0].body.indexOf('Mozilla') < 0);

  // --- 짝 없는 퇴근: 마지막 기록이 출근인데 근무집계에 미퇴근 줄이 없을 때 ---
  var work2 = [];
  var orphanCtx = {
    rows: rows, now: new Date(T0),
    lastPunch_: function () { return { ms: parseJst_('2026-12-14 18:00:00'), timeStr: '2026-12-14 18:00:00', kind: '출근' }; },
    appendLog_: function () { },
    appendShift_: function () { throw new Error('출근 줄을 열면 안 됨'); },
    closeShift_: function (r) { work2.push(r.timeJst); return { matched: false }; },
    notify_: function () { return true; }
  };
  var rOr = handlePunch_({ qr: 'PKL:' + TOK }, orphanCtx);
  t('짝 없는 퇴근: 퇴근만 기록 + 경고', rOr.ok === true && rOr.kind === '퇴근' &&
    rOr.hours === null && work2.length === 1 && String(rOr.warnings.join('|')).indexOf('shift') >= 0);

  // --- PIN 요구 모드 (예전 동작 복기) ---
  var pinCfg = {
    REQUIRE_PIN: true, SEND_MAIL: true, DUP_WINDOW_SEC: 60,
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
