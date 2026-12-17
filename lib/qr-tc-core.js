/*!
 * qr-tc-core.js — QR 출퇴근(타임클록) 공통 로직
 * index.html(태블릿) 과 admin.html(관리자) 이 함께 쓰는 순수 함수 모음.
 * 브라우저에서는 window.QRTC, Node 테스트에서는 module.exports 로 쓴다.
 * 이 파일은 화면(DOM)을 건드리지 않는다. → Node에서 그대로 단위 테스트 가능.
 *
 * 라이선스: 이 프로젝트 파일 (자유 사용)
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) { module.exports = api; }
  if (root) { root.QRTC = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var QR_PREFIX = 'PKL:';       // QR 문자열 접두사
  var TOKEN_HEX_LEN = 32;       // 16바이트 = 32 hex = 128비트
  var TOKEN_MIN_LEN = 16;

  var CORE_VERSION = '1.9.3';          // 이 파일(qr-tc-core.js)의 버전 (1.9.3: 키오스크 스캔 가이드 크롭 계산)
  var SERVER_MIN_VERSION = '1.9.2';    // 이 화면들이 필요로 하는 Code.gs 최소 버전 (v1.9.2: 날짜별 휴게 보정(dayStatus breakMinutes)·직원별 기본 휴게(empmeta defaultBreakMinutes))

  /* ------------------------------------------------------------------
   * 1. 토큰 / QR 문자열
   * ------------------------------------------------------------------ */

  function cryptoObj_() {
    if (root && root.crypto && typeof root.crypto.getRandomValues === 'function') { return root.crypto; }
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') { return crypto; }
    return null;
  }

  function hasStrongRandom() {
    return !!cryptoObj_();
  }

  /** hexLen 길이의 16진 문자열을 만든다. (hexLen 32 → 128비트) */
  function randomHex(hexLen) {
    var need = Math.ceil((hexLen || TOKEN_HEX_LEN) / 2);
    var bytes = new Uint8Array(need);
    var c = cryptoObj_();
    if (c) {
      c.getRandomValues(bytes);
    } else {
      // 최후의 수단. 암호학적으로 안전하지 않음(예측 가능). admin.html이 경고를 띄운다.
      for (var i = 0; i < need; i++) { bytes[i] = Math.floor(Math.random() * 256); }
    }
    var s = '';
    for (var j = 0; j < bytes.length; j++) { s += ('0' + bytes[j].toString(16)).slice(-2); }
    return s.slice(0, hexLen || TOKEN_HEX_LEN);
  }

  /** 직원 QR 토큰 (32자 hex) */
  function makeToken() {
    return randomHex(TOKEN_HEX_LEN);
  }

  /** 4자리 PIN. 0000~9999 균등. (연속/반복 회피 같은 규칙은 넣지 않는다 — 단순 유지) */
  function makePin() {
    var bytes = new Uint8Array(4);
    var c = cryptoObj_();
    if (c) { c.getRandomValues(bytes); } else {
      for (var i = 0; i < 4; i++) { bytes[i] = Math.floor(Math.random() * 256); }
    }
    var d = '';
    for (var k = 0; k < 4; k++) { d += String(Math.floor(bytes[k] / 256 * 10) % 10); }
    return d;
  }

  function makeQrPayload(token) {
    return QR_PREFIX + String(token || '').trim();
  }

  /**
   * QR에서 읽은 원문 → 토큰. 규칙에 안 맞으면 빈 문자열.
   * 허용: "PKL:<16~64자 영숫자/_->" 또는 접두사 없이 토큰만 있는 경우도 허용(수동 입력 대비).
   */
  function parseQrPayload(text) {
    var s = String(text == null ? '' : text).trim();
    if (!s) { return ''; }
    if (s.indexOf(QR_PREFIX) === 0) { s = s.slice(QR_PREFIX.length).trim(); }
    if (!/^[A-Za-z0-9_-]+$/.test(s)) { return ''; }
    if (s.length < TOKEN_MIN_LEN || s.length > 64) { return ''; }
    return s;
  }

  function isToken(t) {
    return /^[0-9a-f]{32}$/.test(String(t || ''));
  }

  function isPin(p) {
    return /^[0-9]{4}$/.test(String(p || ''));
  }

  /* ------------------------------------------------------------------
   * 2. 시간 표시 (화면용 — 실제 기록 시각은 서버가 정한다)
   * ------------------------------------------------------------------ */

  function pad2(n) {
    n = Number(n) || 0;
    return (n < 10 ? '0' : '') + n;
  }

  function formatClock(d) {           // 09:05
    d = d || new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function formatClockSec(d) {        // 09:05:07
    d = d || new Date();
    return formatClock(d) + ':' + pad2(d.getSeconds());
  }

  /**
   * 기기 시계 → 일본 시간(JST) 문자열 "2026-12-15 09:01" (초 없음).
   * 태블릿 시간대가 도쿄가 아니어도 JST로 맞춰 준다(UTC+9 고정).
   * 오프라인 큐가 "몇 시에 찍었는지"를 스스로 적어 둘 때 쓴다.
   * (실제 기록 시각은 평소처럼 서버가 정한다 — 이 값은 통신이 끊겼을 때만 쓴다)
   */
  function formatJstDateTime(d) {
    d = (d instanceof Date) ? d : new Date(d == null ? Date.now() : d);
    var t = new Date(d.getTime() + 9 * 3600 * 1000);
    return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate()) +
      ' ' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
  }

  var WEEK = { ja: ['日', '月', '火', '水', '木', '金', '土'], ko: ['일', '월', '화', '수', '목', '금', '토'] };

  function formatDate(d, lang) {
    d = d || new Date();
    var w = (WEEK[lang] || WEEK.ja)[d.getDay()];
    if (lang === 'ko') {
      return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + w + ')';
    }
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 (' + w + ')';
  }

  /* ------------------------------------------------------------------
   * 3. CSV (직원 명부) — 엑셀 호환
   * ------------------------------------------------------------------ */

  function csvEscape(v) {
    var s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) { return '"' + s.replace(/"/g, '""') + '"'; }
    return s;
  }

  function toCsv(rows) {
    return (rows || []).map(function (r) {
      return (r || []).map(csvEscape).join(',');
    }).join('\r\n');
  }

  /** 엑셀이 UTF-8로 알아보도록 BOM을 붙인다. */
  function toCsvBom(rows) {
    return '\ufeff' + toCsv(rows);
  }

  /** 간단 CSV 파서 (따옴표, 콤마, CRLF, BOM 지원). 배열의 배열을 돌려준다. */
  function parseCsv(text) {
    var s = String(text == null ? '' : text);
    if (s.charCodeAt(0) === 0xFEFF) { s = s.slice(1); }
    var rows = [], row = [], field = '', inQ = false, i = 0;
    while (i < s.length) {
      var ch = s.charAt(i);
      if (inQ) {
        if (ch === '"') {
          if (s.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"') { inQ = true; i++; continue; }
      if (ch === ',') { row.push(field); field = ''; i++; continue; }
      if (ch === '\r') { i++; continue; }
      if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
      field += ch; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    // 완전히 빈 줄 제거
    return rows.filter(function (r) {
      return r.some(function (c) { return String(c).trim() !== ''; });
    });
  }

  /* ------------------------------------------------------------------
   * 4. 명부(roster) 모델
   *    employee = { id, name, email, pin, token, active }
   * ------------------------------------------------------------------ */

  var SHEET_HEADER = ['사번', '이름', '이메일', 'PIN', 'QR토큰', '사용여부'];

  function normalizeEmployee(o) {
    o = o || {};
    return {
      id: String(o.id == null ? '' : o.id).trim(),
      name: String(o.name == null ? '' : o.name).trim(),
      email: String(o.email == null ? '' : o.email).trim(),
      pin: String(o.pin == null ? '' : o.pin).trim(),
      token: String(o.token == null ? '' : o.token).trim().toLowerCase(),
      active: o.active === false || String(o.active).toUpperCase() === 'FALSE' ? false : true
    };
  }

  function nextEmployeeId(existingIds) {
    var max = 0;
    (existingIds || []).forEach(function (id) {
      var m = /^[A-Za-z]?(\d+)$/.exec(String(id || '').trim());
      if (m) { max = Math.max(max, parseInt(m[1], 10)); }
    });
    return 'E' + ('00' + (max + 1)).slice(-3);
  }

  function validateEmployee(emp, others) {
    var e = normalizeEmployee(emp);
    var errors = {};
    if (!e.id) { errors.id = 'empty'; }
    if (!e.name) { errors.name = 'empty'; }
    if (e.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.email)) { errors.email = 'format'; }
    if (!isPin(e.pin)) { errors.pin = 'format'; }
    if (!isToken(e.token)) { errors.token = 'format'; }
    (others || []).forEach(function (o) {
      if (o === emp) { return; }
      if (String(o.id) === e.id) { errors.id = 'dup'; }
      if (String(o.token).toLowerCase() === e.token) { errors.token = 'dup'; }
    });
    return { ok: Object.keys(errors).length === 0, errors: errors };
  }

  /** 직원 시트에 붙여넣을 형태(헤더 포함) */
  function rosterToSheetRows(roster) {
    var rows = [SHEET_HEADER.slice()];
    (roster || []).forEach(function (e) {
      var x = normalizeEmployee(e);
      rows.push([x.id, x.name, x.email, x.pin, x.token, x.active ? 'TRUE' : 'FALSE']);
    });
    return rows;
  }

  function rosterToSheetCsv(roster) {
    return toCsvBom(rosterToSheetRows(roster));
  }

  var HEAD_ALIASES = {
    id: ['사번', 'id', 'employee id', 'employeeid', '社員番号', '番号'],
    name: ['이름', 'name', '氏名', '名前'],
    email: ['이메일', 'email', 'mail', 'メール', 'メールアドレス'],
    pin: ['pin', 'pin번호', '暗証番号'],
    token: ['qr토큰', 'token', 'qr token', 'qtoken', '토큰'],
    active: ['사용여부', 'active', 'enabled', '有効']
  };

  function headerKey_(h) {
    var s = String(h == null ? '' : h).replace(/[\s_()\-]/g, '').toLowerCase();
    for (var k in HEAD_ALIASES) {
      if (!HEAD_ALIASES.hasOwnProperty(k)) { continue; }
      for (var i = 0; i < HEAD_ALIASES[k].length; i++) {
        var a = HEAD_ALIASES[k][i].replace(/[\s_()\-]/g, '').toLowerCase();
        if (s === a) { return k; }
      }
    }
    return '';
  }

  /**
   * 직원 시트 CSV(또는 명부 CSV) → roster 배열.
   * 머리글 순서가 달라도 되고, 머리글이 없으면 사번,이름,이메일,PIN 순으로 본다.
   * 토큰/PIN 이 비어 있으면 새로 발급한다.
   */
  function sheetRowsToRoster(rows, opts) {
    opts = opts || {};
    rows = rows || [];
    var map = {}, start = 0, headerSeen = 0;
    if (rows.length) {
      for (var c = 0; c < rows[0].length; c++) {
        var k = headerKey_(rows[0][c]);
        if (k) { map[k] = c; headerSeen++; }
      }
      if (headerSeen >= 2) { start = 1; } else { map = {}; }
    }
    if (!start) { map = { id: 0, name: 1, email: 2, pin: 3, token: 4, active: 5 }; }

    var pick = function (r, k) { var i = map[k]; return (i == null ? '' : String(r[i] == null ? '' : r[i])).trim(); };
    var out = [];
    for (var i = start; i < rows.length; i++) {
      var r = rows[i] || [];
      var emp = normalizeEmployee({
        id: pick(r, 'id'), name: pick(r, 'name'), email: pick(r, 'email'),
        pin: pick(r, 'pin'), token: pick(r, 'token'), active: pick(r, 'active')
      });
      if (!emp.id && !emp.name) { continue; }
      if (!emp.id) { emp.id = nextEmployeeId(out.map(function (x) { return x.id; })); }
      if (!isPin(emp.pin)) { emp.pin = makePin(); }
      if (!isToken(emp.token)) { emp.token = makeToken(); }
      if (!pick(r, 'active')) { emp.active = true; }
      out.push(emp);
    }
    if (opts.keepTokens === false) {
      out.forEach(function (e) { e.token = makeToken(); });
    }
    return out;
  }

  /* ------------------------------------------------------------------
   * 5. 일본 공휴일·주말 (v1.5)
   *    규정(휴게·잔업·유급 등)은 여기서 정하지 않는다. '그날이 평일인지 토·일·축일인지'만
   *    사실대로 알려 주고, 화면에서 색과 이름으로 구분해 보여 준다.
   *    · 国民の祝日(고정일·해피 먼데이·춘분/추분)
   *    · 振替休日 (축일이 일요일과 겹칠 때 다음 비축일)
   *    · 国民の休日 (앞뒤가 모두 축일인 평일 — 예: 2026-09-22)
   *    · 2020·2021 올림픽 특례, 2019 즉위 특례만 표로 보정
   * ------------------------------------------------------------------ */

  var JP_WD = ['日', '月', '火', '水', '木', '金', '土'];
  var DAY_TYPE_LABEL = { weekday: '平日', sat: '土', sun: '日', holiday: '祝' };
  var JP_CACHE = {};

  function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

  function daysInMonth(y, m) {
    y = Number(y); m = Number(m);
    if (!(y > 0) || !(m >= 1 && m <= 12)) { return 0; }
    return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  }

  /** 'YYYY-MM-DD' → { y, m, d }. 형식이 아니거나 없는 날짜면 null. */
  function parseDateStr(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
    if (!m) { return null; }
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) { return null; }
    return { y: y, m: mo, d: d };
  }

  /** 춘분·추분 (1980~2099 근사식). kind: 'spring' | 'autumn' */
  function jpEquinoxDay(year, kind) {
    var y = Number(year);
    if (!isFinite(y)) { return 0; }
    var base = (kind === 'autumn') ? 23.2488 : 20.8431;
    return Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
  }

  /** 그 달 n번째 월요일 (1~5) */
  function nthMonday(y, m, n) {
    var firstWd = new Date(Date.UTC(Number(y), Number(m) - 1, 1)).getUTCDay();
    var day = 1 + ((8 - firstWd) % 7) + (Number(n) - 1) * 7;
    return day;
  }

  // 올림픽(2020·2021)·즉위(2019) 특례 — 규칙으로 표현되지 않는 해만 표로 둔다
  var JP_EXTRA = {
    2019: { '2019-05-01': '天皇の即位の日', '2019-10-22': '即位礼正殿の儀' },
    2020: { '2020-07-23': '海の日', '2020-07-24': 'スポーツの日', '2020-08-10': '山の日' },
    2021: { '2021-07-22': '海の日', '2021-07-23': 'スポーツの日', '2021-08-08': '山の日' }
  };

  /** 그 해의 国民の祝日(振替·国民の休日 제외) — { 'YYYY-MM-DD': 이름 } */
  function jpBaseHolidays(year) {
    var y = Number(year), map = {};
    var add = function (m, d, name) {
      if (!(m >= 1 && m <= 12) || !(d >= 1) || d > daysInMonth(y, m)) { return; }
      map[y + '-' + pad2(m) + '-' + pad2(d)] = name;
    };
    add(1, 1, '元日');
    add(2, 11, '建国記念の日');
    if (y >= 2020) { add(2, 23, '天皇誕生日'); }
    else if (y >= 1989 && y <= 2018) { add(12, 23, '天皇誕生日'); }
    add(4, 29, y >= 2007 ? '昭和の日' : 'みどりの日');
    add(5, 3, '憲法記念日');
    add(5, 4, 'みどりの日');
    add(5, 5, 'こどもの日');
    add(11, 3, '文化の日');
    add(11, 23, '勤労感謝の日');
    if (y >= 2016 && y !== 2020 && y !== 2021) { add(8, 11, '山の日'); }

    add(1, y >= 2000 ? nthMonday(y, 1, 2) : 15, '成人の日');                 // 2번째 월요일 (2000~)
    if (y >= 2003) {
      if (y !== 2020 && y !== 2021) { add(7, nthMonday(y, 7, 3), '海の日'); } // 3번째 월요일
    } else if (y >= 1996) { add(7, 20, '海の日'); }
    add(9, y >= 2003 ? nthMonday(y, 9, 3) : 15, '敬老の日');
    if (y >= 2000) {
      if (y !== 2020 && y !== 2021) { add(10, nthMonday(y, 10, 2), 'スポーツの日'); }
    } else if (y >= 1966) { add(10, 10, '体育の日'); }
    add(3, jpEquinoxDay(y, 'spring'), '春分の日');
    add(9, jpEquinoxDay(y, 'autumn'), '秋分の日');

    var ex = JP_EXTRA[y];
    if (ex) { for (var k in ex) { if (ex.hasOwnProperty(k)) { map[k] = ex[k]; } } }
    return map;
  }

  /** 그 해의 공휴일 전체 — 振替休日·国民の休日 포함. { 'YYYY-MM-DD': 이름 } */
  function jpHolidays(year) {
    var y = Number(year), key = String(y);
    if (JP_CACHE[key]) { return JP_CACHE[key]; }
    var map = jpBaseHolidays(y);
    var baseMap = {};
    for (var b in map) { if (map.hasOwnProperty(b)) { baseMap[b] = map[b]; } }
    var total = isLeap(y) ? 366 : 365;
    var start = Date.UTC(y, 0, 1);
    var dateKey = function (i) {
      var dt = new Date(start + i * 86400000);
      return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
    };
    var wdOf = function (i) { return new Date(start + i * 86400000).getUTCDay(); };

    // 国民の休日 — 앞뒤가 모두 축일이고 일요일이 아닌 날 (예: 2026-09-22)
    for (var i = 1; i < total - 1; i++) {
      var k = dateKey(i);
      if (map[k] || wdOf(i) === 0) { continue; }
      if (map[dateKey(i - 1)] && map[dateKey(i + 1)]) { map[k] = '国民の休日'; }
    }
    // 振替休日 — 祝日이 일요일과 겹치면 다음 비축일 (国民の休日은 振替을 만들지 않는다)
    for (var j = 0; j < total; j++) {
      if (!baseMap[dateKey(j)] || wdOf(j) !== 0) { continue; }
      for (var n = j + 1; n < total; n++) {
        var nk = dateKey(n);
        if (map[nk]) { continue; }
        map[nk] = '振替休日';
        break;
      }
    }
    JP_CACHE[key] = map;
    return map;
  }

  /** 'YYYY-MM-DD' 가 공휴일이면 이름, 아니면 '' */
  function jpHolidayName(dateStr) {
    var p = parseDateStr(dateStr);
    if (!p) { return ''; }
    var map = jpHolidays(p.y);
    return map[p.y + '-' + pad2(p.m) + '-' + pad2(p.d)] || '';
  }

  /**
   * 하루 정보 — { date, y, m, d, weekday(0=일), weekdayJa, isSat, isSun, isHoliday, holidayName, type, label }
   *   type : 'holiday' | 'sun' | 'sat' | 'weekday'  (공휴일이면 요일보다 먼저 'holiday')
   */
  function dayInfo(dateStr) {
    var p = parseDateStr(dateStr);
    if (!p) { return null; }
    var date = p.y + '-' + pad2(p.m) + '-' + pad2(p.d);
    var wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    var name = jpHolidayName(date);
    var type = name ? 'holiday' : (wd === 0 ? 'sun' : (wd === 6 ? 'sat' : 'weekday'));
    return {
      date: date, y: p.y, m: p.m, d: p.d,
      weekday: wd, weekdayJa: JP_WD[wd],
      isSat: wd === 6, isSun: wd === 0,
      isHoliday: !!name, holidayName: name,
      type: type, label: DAY_TYPE_LABEL[type]
    };
  }

  /** 'YYYY-MM' 의 모든 날 (1일~말일) */
  function monthDays(monthStr) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(monthStr == null ? '' : monthStr).trim());
    if (!m) { return []; }
    var y = +m[1], mo = +m[2];
    if (mo < 1 || mo > 12 || y < 1900 || y > 2200) { return []; }
    var out = [], n = daysInMonth(y, mo);
    for (var d = 1; d <= n; d++) { out.push(dayInfo(y + '-' + pad2(mo) + '-' + pad2(d))); }
    return out;
  }

  /** 지금(또는 준 시각)의 일본 기준 연월 'YYYY-MM' */
  function currentMonthJst(d) {
    var ms = (d instanceof Date) ? d.getTime() : (d == null ? Date.now() : Number(d));
    if (!isFinite(ms)) { ms = Date.now(); }
    var t = new Date(ms + 9 * 3600 * 1000);
    return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1);
  }

  /** 분 → '8:30' (0·빈값은 '') */
  function hmText(minutes) {
    var m = Number(minutes);
    if (!isFinite(m) || m <= 0) { return ''; }
    return Math.floor(m / 60) + ':' + pad2(m % 60);
  }

  /** 분 → '8時間30分' (0·빈값은 '') */
  function durationJa(minutes) {
    var m = Number(minutes);
    if (!isFinite(m) || m <= 0) { return ''; }
    var h = Math.floor(m / 60), mi = m % 60;
    return (h > 0 ? h + '時間' : '') + (mi > 0 || h === 0 ? mi + '分' : '');
  }

  /** 'YYYY-MM-DD HH:MM' 이나 'HH:MM' → 'HH:MM' */
  function hmOnly(v) {
    var s = String(v == null ? '' : v).trim();
    var m = /(\d{1,2}):(\d{2})/.exec(s.length >= 16 ? s.slice(11) : s);
    if (!m) { return ''; }
    return pad2(+m[1]) + ':' + m[2];
  }

  /* ------------------------------------------------------------------
   * 5-B. 마감일(締め日) — v1.7
   *    회사마다 급여를 끊는 날이 다르다. 여기서는 일본에서 흔한
   *    末日(말일) · 10일 · 15일 · 20일 · 25일만 다룬다. (규정 계산이 아니라 '기간'만 정한다)
   *      · 末日(0)   : 그 달 1일 ~ 그 달 말일
   *      · 20일      : 지난달 21일 ~ 그 달 20일   ← month 는 '기간이 끝나는 달'
   *    10·15·25일도 같은 방식이다.
   * ------------------------------------------------------------------ */

  var CLOSING_DAYS = [0, 10, 15, 20, 25];

  /** 0(말일) · 10 · 15 · 20 · 25 만 허용. 그 밖의 값·빈 값은 0(말일). */
  function normalizeClosingDay(v) {
    if (v == null) { return 0; }
    var s = String(v).trim();
    if (!s) { return 0; }
    var n = parseInt(s, 10);
    if (!isFinite(n)) { return 0; }
    return CLOSING_DAYS.indexOf(n) >= 0 ? n : 0;
  }

  /** 0 → '末日', 20 → '20日締め' (마감표·CSV 머리) */
  function closingNameJa(closingDay) {
    var cd = normalizeClosingDay(closingDay);
    return cd ? (cd + '日締め') : '末日';
  }

  /** 관리자 화면용 한국어 설명 */
  function closingNameKo(closingDay) {
    var cd = normalizeClosingDay(closingDay);
    return cd ? (cd + '일 마감 (전월 ' + (cd + 1) + '일 ~ 당월 ' + cd + '일)') : '말일 마감 (1일 ~ 말일)';
  }

  function ymd_(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }

  /**
   * 'YYYY-MM' + 마감일 → { month, closingDay, startDate, endDate, days:['YYYY-MM-DD', …] }
   * 형식이 틀리면 null. month 는 '기간이 끝나는 달'이다.
   */
  function closingPeriod(monthStr, closingDay) {
    var mm = /^(\d{4})-(\d{2})$/.exec(String(monthStr == null ? '' : monthStr).trim());
    if (!mm) { return null; }
    var y = +mm[1], mo = +mm[2];
    if (mo < 1 || mo > 12 || y < 1900 || y > 2200) { return null; }
    var cd = normalizeClosingDay(closingDay);
    var startDate, endDate;
    if (!cd) {
      startDate = ymd_(y, mo, 1);
      endDate = ymd_(y, mo, daysInMonth(y, mo));
    } else {
      endDate = ymd_(y, mo, Math.min(cd, daysInMonth(y, mo)));
      var py = y, pm = mo - 1;
      if (pm < 1) { pm = 12; py--; }
      startDate = ymd_(py, pm, Math.min(cd + 1, daysInMonth(py, pm)));
    }
    var days = [];
    var t0 = Date.UTC(+startDate.slice(0, 4), +startDate.slice(5, 7) - 1, +startDate.slice(8, 10));
    var t1 = Date.UTC(+endDate.slice(0, 4), +endDate.slice(5, 7) - 1, +endDate.slice(8, 10));
    for (var i = 0; i < 400 && t0 + i * 86400000 <= t1; i++) {
      var d = new Date(t0 + i * 86400000);
      days.push(ymd_(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()));
    }
    return { month: y + '-' + pad2(mo), closingDay: cd, startDate: startDate, endDate: endDate, days: days };
  }

  /** '2026年11月21日～2026年12月20日' (마감표·CSV 의 対象期間) */
  function periodLabelJa(monthStr, closingDay) {
    var p = closingPeriod(monthStr, closingDay);
    if (!p) { return ''; }
    var f = function (s) { return (+s.slice(0, 4)) + '年' + (+s.slice(5, 7)) + '月' + (+s.slice(8, 10)) + '日'; };
    return f(p.startDate) + '～' + f(p.endDate);
  }

  /** 그 마감 기간의 모든 날 — dayInfo 배열 (두 달에 걸치면 두 달이 이어진다) */
  function periodDays(monthStr, closingDay) {
    var p = closingPeriod(monthStr, closingDay);
    if (!p) { return []; }
    return p.days.map(dayInfo).filter(function (x) { return !!x; });
  }

  /* ------------------------------------------------------------------
   * 5-C. 일본 법정 심야(深夜) 시간 — v1.7 · 22:00 ~ 다음날 05:00
   *    근로기준법의 '고정 시간대'일 뿐이고, 할증률·계산 규정은 여기서 정하지 않는다.
   *    (몇 %를 더 주는지는 회사 규정이다 — 이 프로그램은 '몇 분이 심야였는지'만 센다)
   * ------------------------------------------------------------------ */

  var NIGHT_START_H = 22;      // 22:00
  var NIGHT_END_H = 5;         // 다음날 05:00

  function isHmOnly_(v) { return /^\d{1,2}:\d{2}$/.test(String(v == null ? '' : v).trim()); }

  /**
   * 'YYYY-MM-DD HH:MM' / 'YYYY-MM-DDTHH:MM[:SS]' / 'HH:MM' → JST 기준 ms. 틀리면 NaN.
   * (시트·서버의 시각은 모두 JST 벽시계 문자열이다)
   */
  function parseTimeMs(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) { return NaN; }
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
    if (m) {
      var p = parseDateStr(m[1] + '-' + m[2] + '-' + m[3]);
      if (!p || +m[4] > 23 || +m[5] > 59) { return NaN; }
      return Date.UTC(p.y, p.m - 1, p.d, +m[4], +m[5], +(m[6] || 0)) - 9 * 3600 * 1000;
    }
    m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (m) {
      if (+m[1] > 23 || +m[2] > 59) { return NaN; }
      return Date.UTC(2000, 0, 1, +m[1], +m[2], 0) - 9 * 3600 * 1000;   // 기준일 2000-01-01
    }
    return NaN;
  }

  /**
   * 출근~퇴근 사이에 22:00~다음날 05:00 이 몇 분 있었는지 — 순수 함수.
   *   · 자정 넘김, 24시간 이상, 낮·밤 걸침, 여러 날에 걸친 근무 모두 그대로 센다.
   *   · 'HH:MM' 두 값만 주면 자정을 넘긴 근무로 본다(퇴근이 출근보다 이르면 +24시간).
   *   · 형식이 틀리거나 퇴근이 출근보다 이르면(날짜 포함) 0.
   */
  function nightMinutes(inVal, outVal) {
    var a = parseTimeMs(inVal), b = parseTimeMs(outVal);
    if (!isFinite(a) || !isFinite(b)) { return 0; }
    // 'HH:MM' 과 'YYYY-MM-DD HH:MM' 을 섞어 주면 날짜를 알 수 없다 → 0 (조용히 틀린 값을 만들지 않는다)
    if (isHmOnly_(inVal) !== isHmOnly_(outVal)) { return 0; }
    if (b <= a) {
      if (isHmOnly_(inVal) && isHmOnly_(outVal)) { b += 86400000; }
      else { return 0; }
    }
    // JST 벽시계로 옮기면 하루 경계가 86400000 의 배수가 된다
    var A = a + 9 * 3600 * 1000, B = b + 9 * 3600 * 1000;
    var first = Math.floor(A / 86400000) - 1;
    var last = Math.floor(B / 86400000) + 1;
    if (last - first > 400) { last = first + 400; }
    var total = 0;
    for (var k = first; k <= last; k++) {
      var s = k * 86400000 + NIGHT_START_H * 3600000;
      var e = k * 86400000 + (24 + NIGHT_END_H) * 3600000;    // 다음날 05:00
      var lo = Math.max(A, s), hi = Math.min(B, e);
      if (hi > lo) { total += (hi - lo); }
    }
    return Math.round(total / 60000);
  }

  /**
   * 월별 마감표의 한 기간 줄 — 순수 함수.
   *   month      : 'YYYY-MM' (마감 기간이 끝나는 달)
   *   records    : [{ date:'YYYY-MM-DD', in:'HH:MM'|'YYYY-MM-DD HH:MM', out:..., minutes:Number, nightMinutes:Number, note:'' }]
   *   closingDay : 0(말일) · 10 · 15 · 20 · 25 — 생략하면 말일(예전과 같다)
   * 같은 날짜가 여러 개 오면(여러 번 출퇴근) 가장 이른 출근·가장 늦은 퇴근으로 묶고 분을 더한다.
   *   심야(深夜)는 줄마다 22:00~05:00 을 세어 더한다(서버가 nightMinutes 를 주면 그 값을 쓴다).
   * 반환: 그 기간의 모든 날 — 기록이 없는 날도 hasData:false 로 들어 있다.
   */
  function monthlyRows(monthStr, records, closingDay) {
    var days = periodDays(monthStr, closingDay);
    var byDate = {};
    (records || []).forEach(function (r) {
      if (!r) { return; }
      var p = parseDateStr(String(r.date == null ? '' : r.date).slice(0, 10));
      if (!p) { return; }
      var k = p.y + '-' + pad2(p.m) + '-' + pad2(p.d);
      var a = byDate[k] || (byDate[k] = { in: '', out: '', minutes: 0, night: 0, closed: 0, notes: [], punches: 0 });
      var tIn = hmOnly(r.in), tOut = hmOnly(r.out);
      if (tIn && (!a.in || tIn < a.in)) { a.in = tIn; }
      if (tOut && (!a.out || tOut > a.out)) { a.out = tOut; }
      var mm = Number(r.minutes);
      if (isFinite(mm) && mm > 0) { a.minutes += mm; }
      var nn = (r.nightMinutes == null || r.nightMinutes === '') ? nightMinutes(r.in, r.out) : Number(r.nightMinutes);
      if (isFinite(nn) && nn > 0) { a.night += nn; }
      var note = String(r.note == null ? '' : r.note).trim();
      if (note && a.notes.indexOf(note) < 0) { a.notes.push(note); }
      a.punches += (Number(r.punches) > 0 ? Number(r.punches) : (tIn ? 1 : 0) + (tOut ? 1 : 0));
    });
    return days.map(function (d) {
      var a = byDate[d.date];
      var row = {
        date: d.date, day: d.d, month: d.m, weekday: d.weekday, weekdayJa: d.weekdayJa,
        type: d.type, label: d.label, isHoliday: d.isHoliday, holidayName: d.holidayName,
        in: '', out: '', minutes: 0, nightMinutes: 0, inText: '', outText: '', durationText: '', hoursText: '',
        nightText: '', note: '', hasData: false, punches: 0
      };
      if (a) {
        row.in = a.in; row.out = a.out;
        row.inText = a.in; row.outText = a.out;
        row.minutes = a.minutes;
        row.nightMinutes = a.night;
        row.durationText = hmText(a.minutes);
        row.hoursText = durationJa(a.minutes);
        row.nightText = hmText(a.night);
        row.note = a.notes.join(' / ');
        row.punches = a.punches;
        // 자정을 넘긴 근무는 퇴근 시각이 출근보다 이르다 — 사실만 표시(규정 판단 아님)
        if (a.in && a.out && a.out <= a.in && row.note.indexOf('翌日') < 0) {
          row.note = row.note ? row.note + ' / 翌日' : '翌日';
        }
        row.hasData = !!(a.in || a.out || a.minutes || a.night || a.notes.length);
      }
      return row;
    });
  }

  /* ------------------------------------------------------------------
   * 6. 버전 비교 (v1.5) — admin.html 의 "새 Code.gs 배포 필요" 안내
   * ------------------------------------------------------------------ */

  function parseVersion(v) {
    var s = String(v == null ? '' : v).trim().replace(/^v/i, '');
    if (!/^\d+(\.\d+)*$/.test(s)) { return null; }
    return s.split('.').map(function (x) { return parseInt(x, 10); });
  }

  /** a<b → -1, a===b → 0, a>b → 1. 비교할 수 없으면 0 */
  function compareVersion(a, b) {
    var A = parseVersion(a), B = parseVersion(b);
    if (!A || !B) { return 0; }
    var n = Math.max(A.length, B.length);
    for (var i = 0; i < n; i++) {
      var x = A[i] || 0, y = B[i] || 0;
      if (x < y) { return -1; }
      if (x > y) { return 1; }
    }
    return 0;
  }

  /** 서버(Code.gs) 버전이 이 화면이 요구하는 최소 버전보다 낮은가?  버전이 없으면 옛 서버로 본다. */
  function needsServerUpdate(serverVersion, minVersion) {
    if (!parseVersion(serverVersion)) { return true; }
    return compareVersion(serverVersion, minVersion || SERVER_MIN_VERSION) < 0;
  }

  /* ------------------------------------------------------------------
   * 7. 태블릿 설정 QR (v1.5)
   *    출퇴근 QR("PKL:" + 토큰)과 절대 섞이지 않도록 전용 접두사를 쓴다:
   *      PKLSET1:https://script.google.com/macros/s/xxx/exec
   *    index.html 은 이 값을 打刻로 보내지 않고, 관리 비밀번호를 지난
   *    설정 화면에서만 받아들인다(확인 창에서 새 주소를 보여 준 뒤 적용).
   * ------------------------------------------------------------------ */

  var SETUP_PREFIX = 'PKLSET1:';

  function isSetupPayload(text) {
    return String(text == null ? '' : text).trim().indexOf(SETUP_PREFIX) === 0;
  }

  /** 설정 값 한 칸 — 줄바꿈·'|' 는 구분자와 섞이므로 공백으로 바꾸고 40자로 자른다 */
  function setupValue_(v) {
    return String(v == null ? '' : v).replace(/[\r\n|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  }

  function safeDecode_(v) {
    try { return decodeURIComponent(String(v == null ? '' : v)); } catch (e) { return String(v == null ? '' : v); }
  }

  /**
   * 설정 QR 문자열 만들기. URL 이 http(s) 가 아니면 ''.
   *   PKLSET1:<url>[|lang=ko][|co=회사명][|br=거점명][|kk=단말키]
   *   (v1.6: 회사명·거점 / v1.9: 단말 전용 키 — 부분 선택)
   * 넣지 않은 값은 예전과 똑같이 빠진다(옛 태블릿과 호환).
   */
  function makeSetupPayload(url, opts) {
    var u = String(url == null ? '' : url).trim();
    if (!/^https?:\/\/[^\s]+$/.test(u)) { return ''; }
    opts = opts || {};
    var q = [];
    if (opts.lang === 'ko' || opts.lang === 'ja') { q.push('lang=' + opts.lang); }
    var co = setupValue_(opts.company);
    var br = setupValue_(opts.location);
    if (co) { q.push('co=' + encodeURIComponent(co)); }
    if (br) { q.push('br=' + encodeURIComponent(br)); }
    var kk = String(opts.kioskKey == null ? '' : opts.kioskKey).trim();
    if (isKioskKey(kk)) { q.push('kk=' + encodeURIComponent(kk)); }
    return SETUP_PREFIX + u + (q.length ? '|' + q.join('|') : '');
  }

  /** 설정 QR 문자열 → { ok, url, lang, company, location, kioskKey, reason }  reason: '' | 'prefix' | 'url' */
  function parseSetupPayload(text) {
    var s = String(text == null ? '' : text).trim();
    var out = { ok: false, url: '', lang: '', company: '', location: '', kioskKey: '', reason: 'prefix' };
    if (s.indexOf(SETUP_PREFIX) !== 0) { return out; }
    var parts = s.slice(SETUP_PREFIX.length).split('|');
    var u = String(parts.shift() || '').trim();
    out.reason = 'url';
    for (var i = 0; i < parts.length; i++) {
      var p = String(parts[i] == null ? '' : parts[i]);
      var eq = p.indexOf('=');
      if (eq < 0) { continue; }
      var k = p.slice(0, eq).trim().toLowerCase();
      var v = p.slice(eq + 1).trim();
      if (k === 'lang') { out.lang = (v === 'ko') ? 'ko' : 'ja'; }
      else if (k === 'co' || k === 'company') { out.company = setupValue_(safeDecode_(v)); }
      else if (k === 'br' || k === 'loc' || k === 'location') { out.location = setupValue_(safeDecode_(v)); }
      else if (k === 'kk' || k === 'kiosk') {
        var kk = setupValue_(safeDecode_(v));
        out.kioskKey = isKioskKey(kk) ? kk : '';
      }
    }
    if (!/^https?:\/\/[^\s]+$/.test(u)) { return out; }
    out.ok = true; out.url = u; out.reason = '';
    return out;
  }

  /** 같은 설정을 링크로도 줄 수 있게 — index.html?cfg=<payload> */
  function makeSetupLink(baseHref, payload) {
    var base = String(baseHref == null ? '' : baseHref).replace(/[#?].*$/, '').replace(/[^/]*$/, '');
    return base + 'index.html?cfg=' + encodeURIComponent(String(payload == null ? '' : payload));
  }

  /** '?cfg=...' 문자열에서 설정 정보를 꺼낸다. 없거나 틀리면 null */
  function setupFromQuery(search) {
    var m = /[?&]cfg=([^&#]+)/.exec(String(search == null ? '' : search));
    if (!m) { return null; }
    var raw = '';
    try { raw = decodeURIComponent(m[1]); } catch (e) { return null; }
    var cfg = parseSetupPayload(raw);
    return cfg.ok ? cfg : null;
  }

  /* ------------------------------------------------------------------
   * 8. 타각 효과음 (v1.6) — 소리 정의만 여기서 갖고, 실제 재생은 화면(index.html)
   *    Web Audio 로 만드는 소리라 오디오 파일이 필요 없다.
   *    cues: [{ f:주파수(Hz), d:길이(초), at:시작 지연(초), type:파형, g:볼륨 }]
   *      in      출근 성공 — 경쾌한 2음 상행 (A5 → E6)
   *      out     퇴근 성공 — 2음 하행 (C6 → G5)  (출근과 귀로 구분된다)
   *      offline 큐 저장 — 부드러운 2음 (통신 없음, 나중에 전송)
   *      dup     이미 기록됨 — 같은 음 두 번
   *      error   오류·거부 — 낮은 2음 하행 (사각파)
   * ------------------------------------------------------------------ */

  var SOUND_CUES = {
    in: [
      { f: 880.0, d: 0.09, at: 0.00, type: 'sine', g: 0.07 },
      { f: 1318.5, d: 0.14, at: 0.10, type: 'sine', g: 0.07 }
    ],
    out: [
      { f: 1046.5, d: 0.09, at: 0.00, type: 'sine', g: 0.07 },
      { f: 784.0, d: 0.16, at: 0.10, type: 'sine', g: 0.07 }
    ],
    offline: [
      { f: 659.3, d: 0.10, at: 0.00, type: 'triangle', g: 0.05 },
      { f: 523.3, d: 0.18, at: 0.12, type: 'triangle', g: 0.05 }
    ],
    dup: [
      { f: 587.3, d: 0.08, at: 0.00, type: 'sine', g: 0.05 },
      { f: 587.3, d: 0.08, at: 0.14, type: 'sine', g: 0.05 }
    ],
    error: [
      { f: 311.1, d: 0.14, at: 0.00, type: 'square', g: 0.045 },
      { f: 233.1, d: 0.22, at: 0.16, type: 'square', g: 0.045 }
    ]
  };

  var SOUND_NAMES = ['in', 'out', 'offline', 'dup', 'error'];

  /** 이름 → 소리 정의 복사본. 모르는 이름이면 [] (조용히 넘어간다) */
  function soundCues(name) {
    var list = SOUND_CUES[String(name == null ? '' : name)] || [];
    return list.map(function (c) { return { f: c.f, d: c.d, at: c.at, type: c.type, g: c.g }; });
  }

  /** 결과 종류 → 소리 이름. 성공(출근/퇴근)·중복·오프라인·오류 */
  function soundFor(kind) {
    var k = String(kind == null ? '' : kind).trim();
    if (k === '퇴근' || k === 'out') { return 'out'; }
    if (k === '출근' || k === 'in') { return 'in'; }
    if (k === 'dup' || k === 'duplicate') { return 'dup'; }
    if (k === 'offline' || k === 'queue') { return 'offline'; }
    return 'error';
  }

  /** 소리 켜짐/꺼짐 표기 (대기화면 칩·설정 버튼) */
  function soundLabel(on, lang) {
    if (lang === 'ko') { return on ? '🔊 소리 켜짐' : '🔇 음소거'; }
    return on ? '🔊 音あり' : '🔇 消音';
  }

  /* ------------------------------------------------------------------
   * 9. 이상 기록 (v1.6) — 퇴근 누락·퇴근만·장시간
   *    서버가 준 day.issues 를 우선 쓰고, 없으면(구버전 서버) 비고 글자에서 읽는다.
   *    규정 판단이 아니라 "기록이 온전한가"만 본다.
   * ------------------------------------------------------------------ */

  var LONG_SHIFT_MIN = 720;             // 12시간 이상이면 '長時間' (사실 표시용)
  var ISSUE_LABEL = {
    open: '未退勤',        // 출근만 있고 퇴근 없음
    orphan: '退勤のみ',    // 출근 없이 퇴근만
    long: '長時間',        // 12시간 이상
    offline: '補記',       // 오프라인으로 나중에 들어온 기록
    multi: '複数回',       // 하루에 여러 번
    punchOnly: '打刻のみ', // 근무집계에 짝이 없이 打刻만
    nextDay: '翌日'        // 자정을 넘긴 퇴근
  };
  var MAIN_ISSUES = ['open', 'orphan', 'long'];

  function issueLabel(key) { return ISSUE_LABEL[String(key == null ? '' : key)] || String(key == null ? '' : key); }

  function isMainIssue(key) { return MAIN_ISSUES.indexOf(String(key)) >= 0; }

  /** 비고 글자 → issue key 배열 (구버전 서버 응답 대비) */
  function issuesFromNote(note) {
    var s = String(note == null ? '' : note);
    var out = [];
    for (var k in ISSUE_LABEL) {
      if (!ISSUE_LABEL.hasOwnProperty(k)) { continue; }
      if (s.indexOf(ISSUE_LABEL[k]) >= 0) { out.push(k); }
    }
    return out;
  }

  /** 하루 기록의 issue key 배열 — 서버 issues 우선 */
  function dayIssues(day) {
    if (!day) { return []; }
    if (Object.prototype.toString.call(day.issues) === '[object Array]' && day.issues.length) {
      return day.issues.slice();
    }
    return issuesFromNote(day.note);
  }

  /** 그 날이 손봐야 할 기록인가 (未退勤·退勤のみ·長時間) */
  function dayNeedsFix(day) {
    return dayIssues(day).some(isMainIssue);
  }

  /** 직원 한 명의 이상 기록 집계 { open, orphan, long, total } */
  function employeeAnomalies(emp) {
    var out = { open: 0, orphan: 0, long: 0, total: 0 };
    var days = (emp && emp.days) || [];
    days.forEach(function (d) {
      var hit = 0;
      dayIssues(d).forEach(function (k) {
        if (out[k] == null) { return; }
        if (isMainIssue(k)) { out[k]++; hit++; }
      });
      if (hit) { out.total++; }
    });
    return out;
  }

  /** 마감표 전체의 이상 기록 집계 */
  function reportAnomalies(employees) {
    var out = { open: 0, orphan: 0, long: 0, total: 0, employees: 0 };
    (employees || []).forEach(function (e) {
      var a = employeeAnomalies(e);
      out.open += a.open; out.orphan += a.orphan; out.long += a.long;
      out.total += a.total;
      if (a.total) { out.employees++; }
    });
    return out;
  }

  /* ------------------------------------------------------------------
   * 10. 마감표 CSV (v1.6) — 엑셀에서 그대로 열리는 月次出勤簿
   *    UTF-8 BOM 을 붙여 일본어·한국어가 깨지지 않게 한다.
   *    머리 3줄(회사명·거점·연월), 빈 줄, 표 머리글, 직원별 기록, 직원 합계, 전체 합계.
   * ------------------------------------------------------------------ */

  function monthLabelJa(monthStr) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(monthStr == null ? '' : monthStr).trim());
    return m ? (m[1] + '年' + (+m[2]) + '月分') : String(monthStr == null ? '' : monthStr);
  }

  var CSV_HEADER = ['日付', '曜日', '区分', '祝日', '社員番号', '氏名', '出勤', '退勤', '勤務時間(分)', '勤務時間(時)', '深夜(分)', '深夜(時)', '備考'];

  /**
   * 마감표 CSV 행 배열.
   *   month     : 'YYYY-MM' (마감 기간이 끝나는 달)
   *   employees : [{ id, name, days:[{date,in,out,minutes,nightMinutes,note,issues}], totals:{...} }]
   *   opts      : { company, location, generated, closingDay }
   *   v1.7: 머리에 対象期間(마감 기간)을 넣고 深夜(分/時) 열을 더했다.
   */
  function monthlyCsvRows(month, employees, opts) {
    opts = opts || {};
    var cd = normalizeClosingDay(opts.closingDay);
    var rows = [];
    rows.push(['月次出勤簿']);
    rows.push(['会社名', String(opts.company == null ? '' : opts.company), '', '拠点', String(opts.location == null ? '' : opts.location)]);
    rows.push(['対象年月', monthLabelJa(month), '締め日', closingNameJa(cd), '出力', String(opts.generated == null ? '' : opts.generated)]);
    rows.push(['対象期間', periodLabelJa(month, cd)]);
    rows.push([]);
    rows.push(CSV_HEADER.slice());

    var grand = { minutes: 0, days: 0, night: 0 };
    (employees || []).forEach(function (emp) {
      var e = emp || {};
      var days = monthlyRows(month, e.days || [], cd);
      var empMin = 0, empDays = 0, empNight = 0;
      days.forEach(function (r) {
        if (!r.hasData) { return; }
        var mins = Number(r.minutes) || 0;
        var night = Number(r.nightMinutes) || 0;
        rows.push([
          r.date, r.weekdayJa, r.label, r.holidayName || '',
          String(e.id == null ? '' : e.id), String(e.name == null ? '' : e.name),
          r.inText || '', r.outText || '', mins, Number((mins / 60).toFixed(2)),
          night, Number((night / 60).toFixed(2)),
          r.note || ''
        ]);
        empMin += mins;
        empNight += night;
        if (mins > 0) { empDays++; }
      });
      var tot = e.totals || {};
      var minutes = (tot.minutes == null) ? empMin : Number(tot.minutes);
      var closed = (tot.closedDays == null) ? empDays : Number(tot.closedDays);
      var nightTot = (tot.nightMinutes == null) ? empNight : Number(tot.nightMinutes);
      rows.push(['合計', '', '', '', String(e.id == null ? '' : e.id), String(e.name == null ? '' : e.name),
        '', '', minutes, Number((minutes / 60).toFixed(2)), nightTot, Number((nightTot / 60).toFixed(2)),
        '勤務日数 ' + closed + '日']);
      grand.minutes += minutes;
      grand.days += closed;
      grand.night += nightTot;
    });
    rows.push(['全体合計', '', '', '', '', '', '', '', grand.minutes, Number((grand.minutes / 60).toFixed(2)),
      grand.night, Number((grand.night / 60).toFixed(2)), '勤務日数 ' + grand.days + '日']);
    return rows;
  }

  /** 마감표 CSV 문자열 (UTF-8 BOM 포함) */
  function monthlyCsv(month, employees, opts) {
    return toCsvBom(monthlyCsvRows(month, employees, opts));
  }

  function sampleRoster() {
    // README/화면에 "예시 데이터"라고 표시되는 샘플. 실제 직원으로 반드시 교체할 것.
    return [
      ['E001', '山田 太郎', 'yamada.taro@example.com'],
      ['E002', '佐藤 花子', 'sato.hanako@example.com'],
      ['E003', '鈴木 一郎', 'suzuki.ichiro@example.com'],
      ['E004', '高橋 美咲', 'takahashi.misaki@example.com'],
      ['E005', '田中 健', 'tanaka.ken@example.com']
    ].map(function (r) {
      return normalizeEmployee({ id: r[0], name: r[1], email: r[2], pin: '1234', token: makeToken(), active: true });
    });
  }

  /* ------------------------------------------------------------------
   * 11. 일별 근태 구분 (v1.8) — 年休(有給)·半休·欠勤·特休(有給)·特無(無給)·遅早·外出
   *    하루에 한 가지 상태만 고른다. ''(빈값) = '기록대로'(打刻만 보고 판단).
   *    이 값은 시트를 늘리지 않고 서버 스크립트 속성(dayst:<YYYY-MM>)에 저장한다.
   *    (기존 6개 시트 탭 구조 유지 — setup() 재실행 필요 없음)
   * ------------------------------------------------------------------ */

  var DAY_STATUSES = ['', '出勤', '年休', '半休', '欠勤', '特休', '特無'];
  var DAY_STATUS_LABEL_KO = {
    '': '기록대로', '出勤': '출근', '年休': '연차(有給)', '半休': '반차(半休)',
    '欠勤': '결근(欠勤)', '特休': '특휴·유급(特休)', '特無': '특휴·무급(特無)'
  };
  // 유급으로 인정하는 휴가의 '일수' (年休=1, 半休=0.5, 特休=1) — 特無·欠勤은 0
  var DAY_STATUS_PAID_DAYS = { '年休': 1, '半休': 0.5, '特休': 1 };
  var DAY_STATUS_ALIAS = {
    '출근': '出勤', '연차': '年休', '반차': '半休', '결근': '欠勤',
    '특휴': '特休', '특무': '特無', '무급': '特無', '없음': ''
  };

  /** 어떤 표기든 7가지 중 하나로. 모르는 값은 '' (기록대로) */
  function normalizeDayStatus(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) { return ''; }
    if (DAY_STATUSES.indexOf(s) >= 0) { return s; }
    return DAY_STATUS_ALIAS[s] || '';
  }

  /** 근태 구분 한 줄 — { status, lateEarlyMin, outingMin, breakMinutes, memo } */
  function blankDayRecord() {
    return { status: '', lateEarlyMin: 0, outingMin: 0, breakMinutes: null, memo: '' };
  }

  function clampMin_(v, max) {
    var n = Math.round(Number(v));
    if (!isFinite(n) || n < 0) { return 0; }
    return n > max ? max : n;
  }

  function normalizeDayRecord(o) {
    // v1.9.2: 아주 옛 값이 문자열('年休')로만 저장돼 있어도 받아 준다
    if (typeof o === 'string') { o = { status: o }; }
    o = o || {};
    return {
      status: normalizeDayStatus(o.status),
      lateEarlyMin: clampMin_(o.lateEarlyMin, 1440),      // 遅刻·早退 분 (관리자가 직접 적는다)
      outingMin: clampMin_(o.outingMin, 1440),            // 私用外出 분
      breakMinutes: normalizeBreakOverride(o.breakMinutes), // v1.9.2: 그 날 휴게 보정(분) — null = 자동
      memo: String(o.memo == null ? '' : o.memo).replace(/[\r\n|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
    };
  }

  function isBlankDayRecord(r) {
    return !r || (!r.status && !r.lateEarlyMin && !r.outingMin && !r.memo && r.breakMinutes == null);
  }

  /** 저장 키 — 'E001|2026-12-15' (사번·날짜) */
  function dayKey(empId, date) {
    var d = String(date == null ? '' : date).trim().slice(0, 10);
    var id = String(empId == null ? '' : empId).trim();
    if (!id || !parseDateStr(d)) { return ''; }
    return id + '|' + d;
  }

  /** 서버·localStorage 에서 온 아무 모양의 map → { '사번|날짜': record } (빈 값은 버린다) */
  function normalizeDayStatusMap(obj) {
    var out = {};
    if (!obj || typeof obj !== 'object') { return out; }
    Object.keys(obj).forEach(function (k) {
      var m = /^([^|]+)\|(\d{4}-\d{2}-\d{2})$/.exec(String(k == null ? '' : k).trim());
      if (!m) { return; }
      var key = dayKey(m[1], m[2]);
      if (!key) { return; }
      var rec = normalizeDayRecord(obj[k]);
      if (isBlankDayRecord(rec)) { return; }
      out[key] = rec;
    });
    return out;
  }

  /** 두 map 합치기 — over 가 이긴다(서버 값 위에 화면에서 방금 고친 값을 덮을 때) */
  function mergeDayStatuses(base, over) {
    var out = normalizeDayStatusMap(base);
    var add = normalizeDayStatusMap(over);
    Object.keys(add).forEach(function (k) { out[k] = add[k]; });
    return out;
  }

  /** 그 직원·그 날의 기록 (없으면 빈 기록) */
  function dayStatusOf(map, empId, date) {
    var key = dayKey(empId, date);
    var rec = key && map ? map[key] : null;
    return rec ? normalizeDayRecord(rec) : blankDayRecord();
  }

  /* ------------------------------------------------------------------
   * 12. 근태 상세 요약 (v1.8) — 사진1(勤怠集計表)과 같은 항목
   *    계산 기준(기본값 — 지윤 님 2026-11 明細에서 확인):
   *      · 1일 소정근로 8시간(480분)                         → opts.dayMinutes
   *      · 휴게 자동 차감 없음(0분) — 설정에서 6시간초과 45분 / 8시간초과 60분
   *      · 1일 8시간 초과분 = 所定外割増時間
   *      · 일·토·공휴일 근무 = 休日勤務時間 (所定 내·외로 나누지 않는다)
   *      · 월 잔업 60시간 초과분 = 月60H超時 (所定外割増時間의 부분집합)
   *      · 総労働時間 = 所定内 + 所定外 + 休日勤務 (유급휴가 시간은 넣지 않는다 — 明細와 같은 방식)
   *      · 出勤率 = (出勤 + 年休/半休/特休 환산일) ÷ 所定日数 × 100  (欠勤·特無는 빠진다)
   *    여기서 정하지 않는 것: 할증률·수당 금액(급여명세서 쪽)·회사 고유 휴일.
   * ------------------------------------------------------------------ */

  /* ---------------- v1.9.2: 휴게시간 (休憩) ----------------
   *   기본은 'emp' — 근무 6시간 초과(360분 초과)면 **그 직원의 기본 휴게시간**(기본 60분)을 뺀다.
   *   직원별 기본값은 admin.html 직원 등록/급여 설정 → empmeta.defaultBreakMinutes (0~240분).
   *   날짜별 관리자 보정(dayStatus.breakMinutes)이 있으면 모드와 무관하게 그 값(0분 포함)을 쓴다.
   *   실제 차감은 net = max(0, worked - brk) 이므로 18분짜리 짧은 타각이 마이너스가 되지 않는다.
   * ------------------------------------------------------------------ */
  var ATT_DEFAULTS = { dayMinutes: 480, breakMode: 'emp', breakMinutes: 60, month60LimitMin: 3600, annualLeaveGranted: 0 };
  var BREAK_MODES = ['none', 'b45', 'b60', 'legal', 'emp'];
  var BREAK_MODE_ALIAS = { fixed60: 'emp', fixed: 'emp', custom: 'emp', peremp: 'emp', empdefault: 'emp' };
  var BREAK_EMP_MAX_MIN = 240;     // 직원별 기본 휴게시간 입력 한도(분)
  var BREAK_DAY_MAX_MIN = 1440;    // 날짜별 보정 한도(분)
  var BREAK_LABEL = {
    none: '차감 없음 (0분)',
    b45: '6시간 초과 → 45분',
    b60: '8시간 초과 → 60분',
    legal: '법정 (6시간 초과 45분 · 8시간 초과 60분)',
    emp: '직원별 기본 (6시간 초과 시)'
  };
  // 인쇄물(일본어)에는 일본어 표기를 쓴다
  var BREAK_LABEL_JA = {
    none: 'なし（0分）',
    b45: '6時間超→45分',
    b60: '8時間超→60分',
    legal: '法定（6時間超45分・8時間超60分）',
    emp: '従業員別の所定休憩（6時間超）'
  };

  /** 화면·저장값 해석 — 빈 값이면 기본('emp'), 모르는 값도 기본으로 */
  function normalizeBreakMode(v) {
    var s = String(v == null ? '' : v).trim();
    var lower = s.toLowerCase();
    if (!lower) { return ATT_DEFAULTS.breakMode; }
    if (BREAK_MODES.indexOf(lower) >= 0) { return lower; }
    return BREAK_MODE_ALIAS[lower] || ATT_DEFAULTS.breakMode;
  }

  function normalizeDayMinutes(v) {
    var n = Math.round(Number(v));
    if (!isFinite(n) || n <= 0 || n > 1440) { return ATT_DEFAULTS.dayMinutes; }
    return n;
  }

  /** 직원별 기본 휴게시간(분) — 0~240. 비었거나 이상하면 dflt(없으면 60) */
  function normalizeBreakMinutes(v, dflt) {
    var d = Math.round(Number(dflt));
    if (!isFinite(d) || d < 0 || d > BREAK_EMP_MAX_MIN) { d = ATT_DEFAULTS.breakMinutes; }
    if (v == null || String(v).trim() === '') { return d; }
    var n = Math.round(Number(v));
    if (!isFinite(n) || n < 0 || n > BREAK_EMP_MAX_MIN) { return d; }
    return n;
  }

  /** 날짜별 관리자 보정 휴게 — 숫자면 그 값(0 포함), 비었거나 이상하면 null(= 자동) */
  function normalizeBreakOverride(v) {
    if (v == null || String(v).trim() === '') { return null; }
    var n = Math.round(Number(v));
    if (!isFinite(n) || n < 0) { return null; }
    return n > BREAK_DAY_MAX_MIN ? BREAK_DAY_MAX_MIN : n;
  }

  /**
   * 그 날 차감할 휴게 분 — v1.9.2 시그니처 확장(옛 호출 그대로 동작).
   *   breakMinutesFor(workedMin)                  → 0        (모드 없음 = 예전 기본, 하위 호환)
   *   breakMinutesFor(600, 'none')               → 0
   *   breakMinutesFor(361, 'b45')                → 45       (6시간 초과)
   *   breakMinutesFor(481, 'b60')                → 60       (8시간 초과)
   *   breakMinutesFor(400, 'legal')              → 45 · (500,'legal') → 60
   *   breakMinutesFor(361, 'emp', 60)            → 60       (직원 기본 60분)
   *   breakMinutesFor(361, 'emp', 30)            → 30       (문경아 님 같은 30분 직원)
   *   breakMinutesFor(300, 'emp', 30)            → 0        (6시간 이하 — 관리자 보정으로 넣는다)
   *   breakMinutesFor(540, 'emp', 60, 0)         → 0        (그 날 보정 0분이 우선)
   *   breakMinutesFor(540, 'none', 60, 90)       → 90       (모드와 무관하게 보정 우선)
   */
  function breakMinutesFor(workedMin, mode, empBreakMin, overrideBreakMin) {
    var w = Number(workedMin) || 0;
    if (w < 0) { w = 0; }
    var ov = normalizeBreakOverride(overrideBreakMin);
    if (ov != null) { return ov > w ? Math.round(w) : ov; }   // 보정이 근무보다 크면 실근무 0까지
    if (mode == null || mode === '') { return 0; }            // 모드를 주지 않은 옛 호출은 차감 없음
    var m = (typeof mode === 'number') ? mode : normalizeBreakMode(mode);
    if (m === 'b45' || m === 45) { return w > 360 ? 45 : 0; }
    if (m === 'b60' || m === 60) { return w > 480 ? 60 : 0; }
    if (m === 'legal') { return w > 480 ? 60 : (w > 360 ? 45 : 0); }
    if (m === 'emp') { return w > 360 ? normalizeBreakMinutes(empBreakMin) : 0; }
    return 0;
  }

  /** 분 → '8:00' (0도 '0:00' 으로 적는다 — 요약표용) */
  function hmColon(minutes) {
    var m = Math.round(Number(minutes));
    if (!isFinite(m) || m < 0) { m = 0; }
    return Math.floor(m / 60) + ':' + pad2(m % 60);
  }

  /** 분 → "02'37" (사진1의 표기) */
  function hmApos(minutes) {
    var m = Math.round(Number(minutes));
    if (!isFinite(m) || m < 0) { m = 0; }
    return pad2(Math.floor(m / 60)) + "'" + pad2(m % 60);
  }

  /** 일수 → '19.00' (사진1·明細의 표기) */
  function daysText(n) {
    var v = Number(n);
    if (!isFinite(v)) { v = 0; }
    return v.toFixed(2);
  }

  /** 요약표의 항목 정의 — [key, 日本語, 한국어, 종류] (종류: day=일수, time=시간, pct=비율) */
  var SUMMARY_FIELDS = [
    ['holidayDays', '休日日数', '휴일일수', 'day'],
    ['scheduledDays', '所定日数', '소정일수', 'day'],
    ['attendanceDays', '出勤日数', '출근일수', 'day'],
    ['sunHolidayWorkDays', '日祝日数', '일·공휴일 근무일수', 'day'],
    ['annualLeaveDays', '年休日数', '연차 사용일수', 'day'],
    ['absenceDays', '欠勤日数', '결근일수', 'day'],
    ['specialLeaveDays', '特休日数', '특휴(유급)일수', 'day'],
    ['specialUnpaidDays', '特無日数', '특휴(무급)일수', 'day'],
    ['lateEarlyCount', '遅早回数', '지각·조퇴 횟수', 'day'],
    ['outingCount', '外出回数', '외출 횟수', 'day'],
    ['attendanceRate', '出勤率', '출근율', 'pct'],
    ['annualLeaveLeft', '年休残数', '연차 잔여일수', 'day'],
    ['regularMinutes', '所定内勤務時間', '소정 내 근무시간', 'time'],
    ['overtimeMinutes', '所定外割増時間', '소정외(법외) 잔업시간', 'time'],
    ['holidayWorkMinutes', '休日勤務時間', '휴일 근무시간', 'time'],
    ['nightMinutes', '深夜時間', '심야시간', 'time'],
    ['over60Minutes', '月60H超時', '월 60시간 초과', 'time'],
    ['breakMinutes', '休憩時間', '휴게시간', 'time'],
    ['paidLeaveMinutes', '有休時間', '유급휴가 시간', 'time'],
    ['totalMinutes', '総労働時間', '총 노동시간', 'time'],
    ['lateEarlyMinutes', '遅早時間', '지각·조퇴 시간', 'time'],
    ['outingMinutes', '私用外出', '사용 외출시간', 'time']
  ];

  /**
   * 한 직원의 한 달(마감 기간) 근태 요약 — 순수 함수.
   *   monthStr : 'YYYY-MM' (마감 기간이 끝나는 달)
   *   emp      : { id, name, days:[{date,in,out,minutes,nightMinutes,note,issues}] } — Code.gs monthly 응답의 한 사람
   *   opts     : { closingDay, dayMinutes, breakMode, breakMinutes, month60LimitMin, annualLeaveGranted, statuses }
   *              breakMode 생략 = 예전과 같은 차감 없음(옛 호출 호환) · 'emp' = 직원별 기본 휴게
   *              breakMinutes = 그 직원의 기본 휴게시간(분, 기본 60) · statuses 의 breakMinutes = 그 날 보정
   * 반환: { month, closingDay, empId, name, days:[…], counts:{…}, minutes:{…}, rate, annualLeave:{…} }
   */
  function attendanceSummary(monthStr, emp, opts) {
    opts = opts || {};
    var cd = normalizeClosingDay(opts.closingDay);
    var dayMinutes = normalizeDayMinutes(opts.dayMinutes == null ? ATT_DEFAULTS.dayMinutes : opts.dayMinutes);
    // v1.9.2: opts.breakMode 를 주지 않은 옛 호출은 예전처럼 차감 없음(하위 호환).
    //   관리자 화면은 항상 att.breakMode('emp' 기본)와 그 직원의 기본 휴게를 넘긴다.
    var breakMode = (opts.breakMode == null) ? 'none' : normalizeBreakMode(opts.breakMode);
    var empBreakMinutes = normalizeBreakMinutes(opts.breakMinutes);
    var limit60 = Number(opts.month60LimitMin);
    if (!isFinite(limit60) || limit60 < 0) { limit60 = ATT_DEFAULTS.month60LimitMin; }
    var grantedRaw = opts.annualLeaveGranted;
    var grantedSet = !(grantedRaw == null || grantedRaw === '');
    var granted = Number(grantedRaw);
    if (!isFinite(granted) || granted < 0) { granted = 0; }
    var statuses = opts.statuses || {};
    var empId = String((emp && emp.id) || '').trim();
    var rows = monthlyRows(monthStr, (emp && emp.days) || [], cd);

    var days = [];
    var c = {
      holidayDays: 0, scheduledDays: 0, attendanceDays: 0, sunHolidayWorkDays: 0,
      annualLeaveDays: 0, absenceDays: 0, specialLeaveDays: 0, specialUnpaidDays: 0,
      halfDays: 0, lateEarlyCount: 0, outingCount: 0
    };
    var m = {
      worked: 0, break: 0, regular: 0, overtime: 0, holidayWork: 0,
      night: 0, over60: 0, paidLeave: 0, total: 0, lateEarly: 0, outing: 0
    };

    rows.forEach(function (r) {
      var rec = dayStatusOf(statuses, empId, r.date);
      var worked = Number(r.minutes) || 0;
      // v1.9.2: 그 날 관리자 보정(breakMinutes)이 있으면 모드와 무관하게 그 값(0분 포함)을 뺀다
      var brk = breakMinutesFor(worked, breakMode, empBreakMinutes, rec.breakMinutes);
      var net = Math.max(0, worked - brk);
      var isScheduled = r.type === 'weekday';               // 所定日 (토·일·공휴일 제외)
      if (isScheduled) { c.scheduledDays++; } else { c.holidayDays++; }
      var half = rec.status === '半休';
      var quota = isScheduled ? Math.round(dayMinutes * (half ? 0.5 : 1)) : 0;
      var regular = isScheduled ? Math.min(net, quota) : 0;
      var overtime = isScheduled ? Math.max(0, net - quota) : 0;
      var holidayWork = isScheduled ? 0 : net;
      var night = Number(r.nightMinutes) || 0;
      var paidDays = DAY_STATUS_PAID_DAYS[rec.status] || 0;
      var paidMin = Math.round(dayMinutes * paidDays);
      // 出勤日数 = 所定日(평일)에 근무한 날. 토·일·공휴일 근무는 日祝日数·休日勤務時間으로 따로 센다
      // (회사 明細의 出勤日数 19.00 = 所定時間 152:00 ÷ 8시간 과 같은 방식)
      // 종일 휴가·결근(年休·特休·特無·欠勤)으로 표시한 날은 打刻이 있어도 出勤日数에 넣지 않는다(이중 계산 방지)
      var fullDayLeave = rec.status === '年休' || rec.status === '特休' || rec.status === '特無' || rec.status === '欠勤';
      if (worked > 0 && isScheduled && !fullDayLeave) { c.attendanceDays++; }
      if (!isScheduled && net > 0 && (r.type === 'sun' || r.type === 'holiday')) { c.sunHolidayWorkDays++; }
      if (rec.status === '年休' || half) { c.annualLeaveDays += paidDays; }
      if (half) { c.halfDays++; }
      if (rec.status === '欠勤') { c.absenceDays++; }
      if (rec.status === '特休') { c.specialLeaveDays++; }
      if (rec.status === '特無') { c.specialUnpaidDays++; }
      if (rec.lateEarlyMin > 0) { c.lateEarlyCount++; m.lateEarly += rec.lateEarlyMin; }
      if (rec.outingMin > 0) { c.outingCount++; m.outing += rec.outingMin; }
      m.worked += worked; m.break += brk;
      m.regular += regular; m.overtime += overtime; m.holidayWork += holidayWork;
      m.night += night; m.paidLeave += paidMin;
      days.push({
        date: r.date, day: r.day, type: r.type, label: r.label, weekdayJa: r.weekdayJa,
        holidayName: r.holidayName, status: rec.status, statusKo: DAY_STATUS_LABEL_KO[rec.status],
        in: r.in, out: r.out, hasData: r.hasData, note: r.note,
        worked: worked, breakMin: brk, breakOverride: rec.breakMinutes, net: net,
        regular: regular, overtime: overtime, holidayWork: holidayWork,
        night: night, paidLeaveMin: paidMin,
        lateEarlyMin: rec.lateEarlyMin, outingMin: rec.outingMin, memo: rec.memo
      });
    });

    m.over60 = Math.max(0, m.overtime - limit60);
    m.total = m.regular + m.overtime + m.holidayWork;
    var paidDayEquiv = c.attendanceDays + c.annualLeaveDays + c.specialLeaveDays;
    var rate = c.scheduledDays > 0 ? Math.round(paidDayEquiv / c.scheduledDays * 1000) / 10 : 0;
    if (rate > 100) { rate = 100; }      // 所定日보다 많이 세어지는 이상한 경우에도 100% 를 넘지 않게
    var used = c.annualLeaveDays;

    return {
      month: String(monthStr == null ? '' : monthStr), closingDay: cd,
      empId: empId, name: String((emp && emp.name) || ''),
      days: days,
      counts: c,
      minutes: m,
      rate: rate,
      annualLeave: {
        granted: granted, grantedSet: grantedSet, used: used,
        left: grantedSet ? (granted - used) : 0,
        leftKnown: grantedSet
      },
      dayMinutes: dayMinutes, breakMode: breakMode, breakMinutes: empBreakMinutes, month60LimitMin: limit60
    };
  }

  /** 요약표의 표시 값 (사진1과 같은 문자열) */
  function summaryValueText(sum, key) {
    if (!sum) { return ''; }
    var c = sum.counts || {}, m = sum.minutes || {};
    if (key === 'attendanceRate') { return (Number(sum.rate) || 0).toFixed(1) + '%'; }
    if (key === 'annualLeaveLeft') { return sum.annualLeave && sum.annualLeave.leftKnown ? daysText(sum.annualLeave.left) : '—'; }
    if (key === 'regularMinutes') { return hmApos(m.regular); }
    if (key === 'overtimeMinutes') { return hmApos(m.overtime); }
    if (key === 'holidayWorkMinutes') { return hmApos(m.holidayWork); }
    if (key === 'nightMinutes') { return hmApos(m.night); }
    if (key === 'over60Minutes') { return hmApos(m.over60); }
    if (key === 'breakMinutes') { return hmApos(m.break); }
    if (key === 'paidLeaveMinutes') { return hmApos(m.paidLeave); }
    if (key === 'totalMinutes') { return hmApos(m.total); }
    if (key === 'lateEarlyMinutes') { return hmApos(m.lateEarly); }
    if (key === 'outingMinutes') { return hmApos(m.outing); }
    return daysText(c[key]);
  }

  /* ------------------------------------------------------------------
   * 13. 급여명세서 (v1.8) — 사진2(ネットde顧問 給与明細書) 양식
   *    · 기본급(월급제) 또는 시급 → 시급이 비면 기본급 ÷ 월 소정근로시간
   *    · 법외 잔업수당 = 시급 × 1.25 × 所定外時間 / 60H초과분은 × 1.50
   *    · 심야수당 = 시급 × 0.25 × 深夜時間 / 휴일근무 = 시급 × 1.35 × 休日時間
   *    · 공제(건강보험·육아지원·후생연금·고용보험·소득세·연말정산)는 요율을 추측하지 않고
   *      관리자가 넣은 금액을 그대로 쓴다 (법령·개인별로 다르고, 틀린 자동 계산은 위험하다)
   * ------------------------------------------------------------------ */

  var PAY_DEFAULT_RATES = { overtime: 1.25, over60: 1.5, night: 0.25, holiday: 1.35 };
  var PAY_DEDUCTION_FIELDS = [
    { key: 'health', label: '健康保険', ko: '건강보험' },
    { key: 'childcare', label: '子ども・子育て支援金', ko: '어린이·육아지원' },
    { key: 'pension', label: '厚生年金', ko: '후생연금' },
    { key: 'employment', label: '雇用保険', ko: '고용보험' },
    { key: 'incomeTax', label: '所得税', ko: '소득세' },
    { key: 'yearEnd', label: '年末調整額', ko: '연말정산액(조정)' }
  ];
  var PAY_OTHER_SLOTS = 2;

  function money_(v) {
    var n = Math.round(Number(v));
    if (!isFinite(n)) { return 0; }
    return n;
  }

  function normalizeRate_(v, dflt) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0 || n > 5) { return dflt; }
    return n;
  }

  /* ---------------- v1.9: 직원별 급여 조건 (給与条件) ----------------
   *   입사일·고용형태·기본급/시급·월 소정근로시간·통근수당·주 소정근로일수.
   *   admin.html 직원 등록/편집에서 넣고, 급여명세서가 자동으로 채운다.
   *   서버(Code.gs)는 같은 모양을 스크립트 속성 empmeta 에 보관한다(시트 탭 추가 없음).
   * ------------------------------------------------------------------ */

  var PAY_TYPES = ['monthly', 'hourly'];
  var PAY_TYPE_LABEL = { monthly: '월급(정직원)', hourly: '시급(파트·알바)' };
  var EMP_META_FIELDS = ['hireDate', 'payType', 'baseSalary', 'hourlyWage', 'monthlyScheduledHours',
    'commuteNonTax', 'commuteTax', 'weeklyDays', 'defaultBreakMinutes'];

  /** 'YYYY-MM-DD' 만 (형식·달력 확인). 아니면 '' */
  function cleanDate_(v) {
    var s = String(v == null ? '' : v).trim();
    var p = parseDateStr(s);
    return p ? (p.y + '-' + pad2(p.m) + '-' + pad2(p.d)) : '';
  }

  /** 주 소정근로일수 — 1~7, 기본 5일(풀타임) */
  function normalizeWeeklyDays_(v) {
    if (v == null || String(v).trim() === '') { return 5; }
    var n = Math.round(Number(v));
    if (!isFinite(n) || n <= 0 || n > 7) { return 5; }
    return n;
  }

  function normalizeMonthlyHours_(v) {
    if (v == null || String(v).trim() === '') { return 160; }
    var h = Number(v);
    if (!isFinite(h) || h <= 0 || h > 400) { return 160; }
    return Math.round(h * 100) / 100;
  }

  /**
   * 직원별 급여 조건 — 이 모양 하나로 브라우저(localStorage)와 서버 속성(empmeta)에 같이 둔다.
   *   { hireDate:'YYYY-MM-DD', payType:'monthly'|'hourly', baseSalary, hourlyWage,
   *     monthlyScheduledHours(기본 160), commuteNonTax, commuteTax, weeklyDays(기본 5),
   *     defaultBreakMinutes(기본 60 — v1.9.2: 이 직원이 6시간 초과 근무할 때 뺄 휴게, 0~240) }
   */
  function normalizeEmpMeta(o) {
    o = o || {};
    var base = Math.max(0, money_(o.baseSalary));
    var wage = Math.max(0, money_(o.hourlyWage));
    var pt = String(o.payType == null ? '' : o.payType).trim().toLowerCase();
    if (PAY_TYPES.indexOf(pt) < 0) { pt = (base > 0 && wage <= 0) ? 'monthly' : 'hourly'; }
    return {
      hireDate: cleanDate_(o.hireDate),
      payType: pt,
      baseSalary: base,
      hourlyWage: wage,
      monthlyScheduledHours: normalizeMonthlyHours_(o.monthlyScheduledHours),
      commuteNonTax: Math.max(0, money_(o.commuteNonTax)),
      commuteTax: Math.max(0, money_(o.commuteTax)),
      weeklyDays: normalizeWeeklyDays_(o.weeklyDays),
      defaultBreakMinutes: normalizeBreakMinutes(o.defaultBreakMinutes)
    };
  }

  /** 직원 급여 조건 → 급여명세서 설정 (가산율·공제·연말정산은 기존 저장값을 그대로 둔다) */
  function empMetaToPaySettings(meta, base) {
    var m = normalizeEmpMeta(meta);
    var st = normalizePaySettings(base || {});
    st.hireDate = m.hireDate; st.payType = m.payType;
    st.baseSalary = m.baseSalary; st.hourlyWage = m.hourlyWage;
    st.monthlyScheduledHours = m.monthlyScheduledHours;
    st.commuteNonTax = m.commuteNonTax; st.commuteTax = m.commuteTax;
    st.weeklyDays = m.weeklyDays;
    st.defaultBreakMinutes = m.defaultBreakMinutes;
    return st;
  }

  /** 급여 설정 → 직원 급여 조건만 (서버 empmeta 로 보낼 모양) */
  function empMetaOf(settings) { return normalizeEmpMeta(settings); }

  /** 급여 조건이 서로 안 맞을 때 화면에 띄울 안내 ([] = 문제 없음) */
  function empMetaIssues(meta) {
    var m = normalizeEmpMeta(meta);
    var out = [];
    if (m.payType === 'monthly' && m.baseSalary <= 0) { out.push('월급제인데 기본급이 비어 있습니다.'); }
    if (m.payType === 'hourly' && m.hourlyWage <= 0) { out.push('시급제인데 시급이 비어 있습니다.'); }
    if (!m.hireDate) { out.push('입사일이 없어 법정 연차를 계산할 수 없습니다.'); }
    return out;
  }

  /** 급여 기초 설정 한 사람분 — 모두 이 브라우저(localStorage)에 저장한다 */
  function normalizePaySettings(o) {
    o = o || {};
    var rates = o.rates || {};
    var ded = o.deductions || {};
    var others = [];
    var src = o.others || [];
    for (var i = 0; i < PAY_OTHER_SLOTS; i++) {
      var x = src[i] || {};
      others.push({ label: String(x.label == null ? '' : x.label).trim().slice(0, 20), amount: money_(x.amount) });
    }
    var st = {
      baseSalary: Math.max(0, money_(o.baseSalary)),
      hourlyWage: Math.max(0, money_(o.hourlyWage)),
      monthlyScheduledHours: (function () {
        var h = Number(o.monthlyScheduledHours);
        if (!isFinite(h) || h <= 0 || h > 400) { return 160; }
        return Math.round(h * 100) / 100;
      })(),
      commuteNonTax: Math.max(0, money_(o.commuteNonTax)),
      commuteTax: Math.max(0, money_(o.commuteTax)),
      annualLeaveGranted: Math.max(0, Number(o.annualLeaveGranted) || 0),
      empCode: String(o.empCode == null ? '' : o.empCode).trim().slice(0, 20),
      rates: {
        overtime: normalizeRate_(rates.overtime, PAY_DEFAULT_RATES.overtime),
        over60: normalizeRate_(rates.over60, PAY_DEFAULT_RATES.over60),
        night: normalizeRate_(rates.night, PAY_DEFAULT_RATES.night),
        holiday: normalizeRate_(rates.holiday, PAY_DEFAULT_RATES.holiday)
      },
      others: others,
      deductions: {
        health: money_(ded.health), childcare: money_(ded.childcare),
        pension: money_(ded.pension), employment: money_(ded.employment),
        incomeTax: money_(ded.incomeTax), yearEnd: money_(ded.yearEnd)
      },
      carry: {
        taxable: money_((o.carry || {}).taxable),
        social: money_((o.carry || {}).social),
        incomeTax: money_((o.carry || {}).incomeTax)
      }
    };
    // v1.9: 직원별 급여 조건(입사일·고용형태·주 소정근로일수)도 같은 곳에 둔다
    var meta = normalizeEmpMeta(o);
    st.hireDate = meta.hireDate;
    st.payType = meta.payType;
    st.weeklyDays = meta.weeklyDays;
    st.defaultBreakMinutes = meta.defaultBreakMinutes;   // v1.9.2: 직원별 기본 휴게(분)
    return st;
  }

  /** 시급 — 시급이 있으면 그 값, 없으면 기본급 ÷ 월 소정근로시간(시간) */
  function hourlyWageOf(s) {
    var st = normalizePaySettings(s);
    if (st.hourlyWage > 0) { return st.hourlyWage; }
    if (st.baseSalary > 0 && st.monthlyScheduledHours > 0) {
      return Math.round(st.baseSalary / st.monthlyScheduledHours * 100) / 100;
    }
    return 0;
  }

  /**
   * 근태 요약 + 급여 설정 → 급여명세서 값.
   *   sum  : attendanceSummary() 결과
   *   set  : normalizePaySettings() 결과(또는 원본 객체)
   *   opts : { month:'2026-11', payDate:'2026-12-15', closingDate:'2026-11-30', empCode:'005098', deptCode:'01020101' }
   */
  function payrollFromSummary(sum, set, opts) {
    opts = opts || {};
    var st = normalizePaySettings(set);
    var hourly = hourlyWageOf(st);
    var perMin = hourly / 60;
    var m = (sum && sum.minutes) || {};
    var overtimeMin = Math.max(0, (Number(m.overtime) || 0) - (Number(m.over60) || 0));
    var over60Min = Number(m.over60) || 0;
    var nightMin = Number(m.night) || 0;
    var holidayMin = Number(m.holidayWork) || 0;
    var paidLeaveMin = Number(m.paidLeave) || 0;
    // v1.9.1: 시급제는 基本給을 (시급 ÷ 60) × 所定内勤務時間 으로 낸다.
    //   월급제(baseSalary)만 월급을 그대로 쓰고, 시급제는 근무한 만큼이 기본급이다.
    var regularMin = Number(m.regular) || 0;
    var isHourly = (st.payType === 'hourly') || (st.baseSalary <= 0 && st.hourlyWage > 0);

    var earnings = [];
    var push = function (key, label, ko, amount, note) {
      earnings.push({ key: key, label: label, ko: ko, amount: money_(amount), note: note || '' });
    };
    if (isHourly) {
      push('base', '基本給', '기본급', perMin * regularMin, hmColon(regularMin) + ' × ¥' + hourly);
    } else {
      push('base', '基本給', '기본급', st.baseSalary, st.baseSalary > 0 ? '월급' : '');
    }
    push('commuteNon', '非課税通勤手当', '비과세 통근수당', st.commuteNonTax, '非課税');
    push('commuteTax', '課税通勤手当', '과세 통근수당', st.commuteTax, '');
    push('overtime', '法定残業手当', '법외 잔업수당', perMin * overtimeMin * st.rates.overtime,
      hmColon(overtimeMin) + ' × ' + st.rates.overtime);
    push('over60', '60H超割増', '월60H초과 할증', perMin * over60Min * st.rates.over60,
      hmColon(over60Min) + ' × ' + st.rates.over60);
    push('night', '深夜割増', '심야수당', perMin * nightMin * st.rates.night,
      hmColon(nightMin) + ' × ' + st.rates.night);
    push('holiday', '休日勤務手当', '휴일근무수당', perMin * holidayMin * st.rates.holiday,
      hmColon(holidayMin) + ' × ' + st.rates.holiday);
    push('paidLeave', '有給手当', '유급휴가수당', isHourly ? perMin * paidLeaveMin : 0,
      isHourly ? hmColon(paidLeaveMin) : '월급제는 基本給에 포함');
    st.others.forEach(function (o, i) {
      if (!o.label && !o.amount) { return; }
      push('other' + (i + 1), o.label || ('その他' + (i + 1)), o.label || ('기타수당' + (i + 1)), o.amount, '');
    });

    var earningsTotal = 0;
    earnings.forEach(function (e) { earningsTotal += e.amount; });
    var nonTaxTotal = st.commuteNonTax;
    var taxableTotal = earningsTotal - nonTaxTotal;

    var deductions = PAY_DEDUCTION_FIELDS.map(function (f) {
      return { key: f.key, label: f.label, ko: f.ko, amount: money_(st.deductions[f.key]) };
    });
    var deductionsTotal = 0;
    deductions.forEach(function (d) { deductionsTotal += d.amount; });
    var socialTotal = money_(st.deductions.health + st.deductions.childcare + st.deductions.pension + st.deductions.employment);
    var netPay = earningsTotal - deductionsTotal;

    return {
      month: String(opts.month == null ? '' : opts.month),
      payDate: String(opts.payDate == null ? '' : opts.payDate),
      closingDate: String(opts.closingDate == null ? '' : opts.closingDate),
      empId: String((sum && sum.empId) || opts.empId || ''),
      name: String((sum && sum.name) || opts.name || ''),
      empCode: String(opts.empCode == null ? '' : opts.empCode),
      deptCode: String(opts.deptCode == null ? '' : opts.deptCode),
      hourlyWage: hourly,
      settings: st,
      attendance: {
        attendanceDays: sum ? sum.counts.attendanceDays : 0,
        scheduledMinutes: sum ? sum.minutes.regular : 0,
        breakMinutes: sum ? (sum.minutes.break || 0) : 0,
        workedMinutes: sum ? (sum.minutes.worked || 0) : 0,
        paidLeaveDays: sum ? (sum.counts.annualLeaveDays || 0) : 0,
        paidLeaveMinutes: paidLeaveMin,
        overtimeMinutes: overtimeMin,
        over60Minutes: over60Min,
        nightMinutes: nightMin,
        holidayMinutes: holidayMin,
        totalMinutes: sum ? sum.minutes.total : 0,
        annualLeaveLeft: sum ? sum.annualLeave : null
      },
      earnings: earnings,
      earningsTotal: earningsTotal,
      nonTaxTotal: nonTaxTotal,
      taxableTotal: taxableTotal,
      deductions: deductions,
      deductionsTotal: deductionsTotal,
      socialTotal: socialTotal,
      netPay: netPay,
      carry: { taxable: st.carry.taxable, social: st.carry.social, incomeTax: st.carry.incomeTax },
      transferPay: netPay,
      cashPay: 0
    };
  }

  /** 급여명세서 CSV — 한 사람분 (엑셀 호환, UTF-8 BOM) */
  function payrollCsvRows(pay, opts) {
    opts = opts || {};
    var p = pay || {};
    var rows = [];
    rows.push(['給与明細書']);
    rows.push(['会社名', String(opts.company == null ? '' : opts.company), '', '拠点', String(opts.location == null ? '' : opts.location)]);
    rows.push(['対象年月', monthLabelJa(p.month) || String(p.month || ''), '支払日', String(p.payDate || ''), '締め日', String(p.closingDate || '')]);
    rows.push(['部署コード', String(p.deptCode || ''), '従業員コード', String(p.empCode || ''), '氏名', String(p.name || '')]);
    rows.push([]);
    rows.push(['区分', '項目', '金額']);
    (p.earnings || []).forEach(function (e) { rows.push(['支給', e.label, e.amount]); });
    rows.push(['支給', '支給額合計', p.earningsTotal]);
    (p.deductions || []).forEach(function (d) { rows.push(['控除', d.label, d.amount]); });
    rows.push(['控除', '控除額合計', p.deductionsTotal]);
    rows.push([]);
    rows.push(['勤怠', '出勤日数', daysText(p.attendance.attendanceDays)]);
    rows.push(['勤怠', '所定内勤務時間', hmColon(p.attendance.scheduledMinutes)]);
    rows.push(['勤怠', '所定外(法定外)勤務', hmColon(p.attendance.overtimeMinutes)]);
    rows.push(['勤怠', '深夜勤務', hmColon(p.attendance.nightMinutes)]);
    rows.push(['勤怠', '総勤務時間', hmColon(p.attendance.totalMinutes)]);
    rows.push(['勤怠', '有給残日数', p.attendance.annualLeaveLeft && p.attendance.annualLeaveLeft.leftKnown ? daysText(p.attendance.annualLeaveLeft.left) : '']);
    rows.push([]);
    rows.push(['支給額合計', p.earningsTotal, '控除額合計', p.deductionsTotal, '差引支給額', p.netPay]);
    rows.push(['社会保険合計', p.socialTotal, '課税対象額', p.taxableTotal, '非課税総額', p.nonTaxTotal]);
    return rows;
  }

  function payrollCsv(pay, opts) {
    return toCsvBom(payrollCsvRows(pay, opts));
  }

  /* ------------------------------------------------------------------
   * 14. 일본 법정 연차(年次有給休暇) — v1.9
   *    근로기준법 제39조 (풀타임 주5일): 6개월 10일, 1.5년 11, 2.5년 12, 3.5년 14,
   *    4.5년 16, 5.5년 18, 6.5년 이후 1년마다 20일.
   *    주 소정근로일수가 5일 미만인 단시간 근로자는 비례 부여(4일 7일 … 1일 1일).
   *    회사가 법정보다 더 주는 규정은 여기서 정하지 않는다 — 관리자 화면에서 고칠 수 있다.
   *    부여일(기산일)부터 1년이 유효기간이고, 그 1년 안에 5일을 안 쓰면 年5日取得義務 위반이다.
   * ------------------------------------------------------------------ */

  var LEAVE_FULL_DAYS = [10, 11, 12, 14, 16, 18, 20];          // 회차 0(6개월) ~ 6(6.5년)
  var LEAVE_GRANT_MONTHS = [6, 18, 30, 42, 54, 66, 78];         // 입사 후 개월
  var LEAVE_PART_DAYS = {                                      // 단시간(주 소정근로일수별)
    4: [7, 8, 9, 10, 12, 13, 15],
    3: [5, 6, 6, 8, 9, 10, 11],
    2: [3, 4, 4, 5, 6, 6, 7],
    1: [1, 2, 2, 2, 3, 3, 3]
  };
  var LEAVE_OBLIGATION_DAYS = 5;                                // 年5日取得義務 (부여 10일 이상)

  /** 회차(0=6개월 … 6=6.5년) + 주 소정근로일수 → 부여일수 */
  function leaveGrantDaysAt(round, weeklyDays) {
    var wd = normalizeWeeklyDays_(weeklyDays);
    var idx = Math.round(Number(round));
    if (!isFinite(idx) || idx < 0) { idx = 0; }
    if (idx > LEAVE_FULL_DAYS.length - 1) { idx = LEAVE_FULL_DAYS.length - 1; }
    if (wd >= 5) { return LEAVE_FULL_DAYS[idx]; }
    var row = LEAVE_PART_DAYS[wd] || LEAVE_PART_DAYS[1];
    return row[idx];
  }

  /** 'YYYY-MM-DD' + n개월 (그 달에 없는 날은 말일로). 형식이 틀리면 '' */
  function addMonths(dateStr, n) {
    var p = parseDateStr(dateStr);
    if (!p) { return ''; }
    var total = (p.y * 12) + (p.m - 1) + Math.round(Number(n) || 0);
    var y = Math.floor(total / 12), m = (total % 12) + 1;
    if (m < 1) { m = 1; }
    var d = Math.min(p.d, daysInMonth(y, m));
    return y + '-' + pad2(m) + '-' + pad2(d);
  }

  /** 'YYYY-MM-DD' 에서 n일 뒤(음수면 앞). 형식이 틀리면 '' */
  function addDays(dateStr, n) {
    var p = parseDateStr(dateStr);
    if (!p) { return ''; }
    var t = Date.UTC(p.y, p.m - 1, p.d) + Math.round(Number(n) || 0) * 86400000;
    var dt = new Date(t);
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  /** 두 날짜 사이 개월 수 (달력 기준, b−a) */
  function monthsBetween(a, b) {
    var p = parseDateStr(a), q = parseDateStr(b);
    if (!p || !q) { return 0; }
    var m = (q.y - p.y) * 12 + (q.m - p.m);
    if (q.d < p.d) { m -= 1; }
    return m > 0 ? m : 0;
  }

  /** 오늘(일본 시간) 'YYYY-MM-DD' */
  function todayJst(d) {
    var ms = (d instanceof Date) ? d.getTime() : (d == null ? Date.now() : Number(d));
    if (!isFinite(ms)) { ms = Date.now(); }
    var t = new Date(ms + 9 * 3600 * 1000);
    return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
  }

  /**
   * 입사일 → 부여 이력 [{ round, months, grantDate, days } …]
   *   6.5년 이후는 1년마다 같은 20일(단시간은 그에 준하는 일수).
   *   limitDate 까지 필요한 만큼만 만든다(기본: 입사 후 40년).
   */
  function leaveGrants(hireDate, weeklyDays, limitDate) {
    var hire = cleanDate_(hireDate);
    if (!hire) { return []; }
    var out = [];
    for (var i = 0; i < LEAVE_GRANT_MONTHS.length; i++) {
      out.push({
        round: i, months: LEAVE_GRANT_MONTHS[i],
        grantDate: addMonths(hire, LEAVE_GRANT_MONTHS[i]), days: leaveGrantDaysAt(i, weeklyDays)
      });
    }
    var limit = cleanDate_(limitDate) || addMonths(hire, 480);
    var last = out[out.length - 1];
    var guard = 0;
    while (guard++ < 60) {
      var d = addMonths(last.grantDate, 12);
      if (!d || d > limit) { break; }
      last = {
        round: LEAVE_GRANT_MONTHS.length + guard - 1, months: last.months + 12,
        grantDate: d, days: leaveGrantDaysAt(LEAVE_FULL_DAYS.length - 1, weeklyDays)
      };
      out.push(last);
    }
    return out;
  }

  /**
   * 기준일(기본 오늘 JST) 현재의 연차 부여 상태 — 순수.
   * 반환: { known, hireDate, asOf, weeklyDays, months, years, pending,
   *         granted, grantDate, currentRound, nextGrantDate, nextGranted, deadline, obligation }
   *   granted     지금 유효한 부여일수 (6개월 전이면 0)
   *   grantDate   그 부여일
   *   deadline    그 부여분의 마지막 날(= 다음 부여일 하루 전)
   *   obligation  연 5일 취득 의무 대상인가 (부여 10일 이상)
   */
  function leaveInfo(meta, asOfDate) {
    var m = normalizeEmpMeta(meta);
    var asOf = cleanDate_(asOfDate) || todayJst();
    var base = {
      known: false, hireDate: m.hireDate, asOf: asOf, weeklyDays: m.weeklyDays,
      months: 0, years: 0, pending: false, granted: 0, grantDate: '', currentRound: -1,
      nextGrantDate: '', nextGranted: 0, deadline: '', obligation: false
    };
    if (!m.hireDate) { return base; }
    var grants = leaveGrants(m.hireDate, m.weeklyDays, addMonths(asOf, 13));
    if (!grants.length) { return base; }
    var idx = -1;
    for (var i = 0; i < grants.length; i++) {
      if (grants[i].grantDate <= asOf) { idx = i; } else { break; }
    }
    var months = monthsBetween(m.hireDate, asOf);
    if (idx < 0) {
      var first = grants[0];
      return {
        known: true, hireDate: m.hireDate, asOf: asOf, weeklyDays: m.weeklyDays,
        months: months, years: Math.round(months / 12 * 100) / 100,
        pending: true, granted: 0, grantDate: '', currentRound: -1,
        nextGrantDate: first.grantDate, nextGranted: first.days, deadline: '', obligation: false
      };
    }
    var cur = grants[idx];
    var nxt = grants[idx + 1] || null;
    var nextDate = nxt ? nxt.grantDate : addMonths(cur.grantDate, 12);
    var nextDays = nxt ? nxt.days : leaveGrantDaysAt(LEAVE_FULL_DAYS.length - 1, m.weeklyDays);
    return {
      known: true, hireDate: m.hireDate, asOf: asOf, weeklyDays: m.weeklyDays,
      months: months, years: Math.round(months / 12 * 100) / 100,
      pending: false, granted: cur.days, grantDate: cur.grantDate, currentRound: cur.round,
      nextGrantDate: nextDate, nextGranted: nextDays,
      deadline: addDays(nextDate, -1),
      obligation: cur.days >= 10
    };
  }

  /**
   * 근태 구분 map 에서 그 직원의 기간 내 연차 사용일수 — 年休 1일 · 半休 0.5일.
   * (特休·特無·欠勤은 법정 연차가 아니므로 세지 않는다)
   * 반환: { days, full, half, dates:['YYYY-MM-DD', …] }
   */
  function leaveUsedDays(statuses, empId, fromDate, toDate) {
    var map = normalizeDayStatusMap(statuses);
    var id = String(empId == null ? '' : empId).trim();
    var from = cleanDate_(fromDate), to = cleanDate_(toDate);
    var out = { days: 0, full: 0, half: 0, dates: [] };
    if (!id) { return out; }
    Object.keys(map).forEach(function (k) {
      var cut = k.indexOf('|');
      if (cut < 0) { return; }
      if (k.slice(0, cut) !== id) { return; }
      var d = k.slice(cut + 1);
      if (from && d < from) { return; }
      if (to && d > to) { return; }
      var st = map[k].status;
      if (st === '年休') { out.days += 1; out.full += 1; out.dates.push(d); }
      else if (st === '半休') { out.days += 0.5; out.half += 1; out.dates.push(d); }
    });
    out.days = Math.round(out.days * 10) / 10;
    out.dates.sort();
    return out;
  }

  /**
   * 한 사람의 연차 현황 — 법정 부여 + 실제 사용(年休·半休) → 잔여·5일 취득 의무.
   *   meta     : { hireDate, weeklyDays, annualLeaveGranted? }  (annualLeaveGranted 를 넣으면 법정 대신 그 값)
   *   statuses : 근태 구분 map
   *   asOfDate : 기준일(기본 오늘 JST)
   *   opts     : { empId, lang }
   */
  function leaveSummary(meta, statuses, asOfDate, opts) {
    opts = opts || {};
    meta = meta || {};
    var m = normalizeEmpMeta(meta);
    var info = leaveInfo(m, asOfDate);
    var raw = meta.annualLeaveGranted;
    // 0·빈값은 '회사 규정값 없음' — 법정 자동 계산값을 쓴다
    var overridden = !(raw == null || raw === '') && isFinite(Number(raw)) && Number(raw) > 0;
    var granted = overridden ? Math.round(Number(raw) * 10) / 10 : info.granted;
    // 사용을 세는 기간 — 부여일부터 기한까지. 입사일이 없으면(회사 규정값만 넣은 경우) 최근 1년으로 본다
    var from = info.grantDate || addMonths(info.asOf, -12);
    var to = info.deadline || info.asOf;
    var used = leaveUsedDays(statuses, opts.empId, from, to);
    var left = Math.round((granted - used.days) * 10) / 10;
    // 5일 취득 의무는 '부여일이 있는 사람'(입사일을 넣은 사람)만 판단할 수 있다
    var obeys = granted >= 10 && !!info.grantDate;
    var short = obeys ? Math.max(0, Math.round((LEAVE_OBLIGATION_DAYS - used.days) * 10) / 10) : 0;
    return {
      known: !!(info.known || overridden), empId: String(opts.empId || ''), name: String(opts.name || ''),
      hireDate: m.hireDate, asOf: info.asOf, weeklyDays: m.weeklyDays, years: info.years,
      pending: info.pending, granted: granted, grantedSet: !!(info.known || overridden),
      statutory: info.granted, overridden: overridden,
      grantDate: info.grantDate, nextGrantDate: info.nextGrantDate, nextGranted: info.nextGranted,
      deadline: info.deadline,
      used: used.days, usedFull: used.full, usedHalf: used.half, usedDates: used.dates,
      left: left, obligation: obeys, obligationRequired: obeys ? LEAVE_OBLIGATION_DAYS : 0,
      obligationShort: short, warning: !!(obeys && short > 0)
    };
  }

  /** 5일 취득 의무 경고 문구 — 예: '年休5日未達 (あと2日 · 期限 2027-06-14)' */
  function leaveWarningText(sum, lang) {
    if (!sum || !sum.warning || !sum.obligationShort) { return ''; }
    var n = sum.obligationShort;
    var dead = sum.deadline ? (lang === 'ko' ? (' · 기한 ' + sum.deadline) : (' · 期限 ' + sum.deadline)) : '';
    if (lang === 'ko') { return '연차 5일 미달 (앞으로 ' + n + '일' + dead + ')'; }
    return '年休5日未達 (あと' + n + '日' + dead + ')';
  }

  /** 직원 목록·오늘 현황용 짧은 표기 — '残18.5 / 20' (모르면 '—') */
  function leaveShortText(sum, lang) {
    if (!sum || !sum.known) { return '—'; }
    var left = Math.round(Number(sum.left) * 10) / 10;
    if (!isFinite(left)) { left = 0; }
    return lang === 'ko' ? (left + '일 남음 / ' + sum.granted + '일') : ('残' + left + ' / ' + sum.granted);
  }

  /* ------------------------------------------------------------------
   * 15. 단말 전용 키(KIOSK_KEY) — v1.9
   *    '선택' 기능이다. 설정하지 않으면 예전과 똑같이 QR만으로 打刻한다.
   *    서버가 아는 값과 태블릿이 보낸 값이 같아야 打刻을 받는다.
   *    (QR 카드 사진을 집에서 찍어도 회사 태블릿이 아니면 서버가 거부한다)
   * ------------------------------------------------------------------ */

  var KIOSK_KEY_LEN = 24;

  /** 단말 전용 키 (24자 hex = 96비트) */
  function makeKioskKey() { return randomHex(KIOSK_KEY_LEN); }

  function isKioskKey(v) { return /^[A-Za-z0-9_-]{8,64}$/.test(String(v == null ? '' : v).trim()); }

  /**
   * 두 단말 키가 같은가. need 가 비어 있으면 통과(하위 호환) —
   * 길이·시간 차이로 값을 알아내기 어렵게 끝까지 비교한다.
   */
  function kioskKeyOk(need, got) {
    var a = String(need == null ? '' : need).trim();
    var b = String(got == null ? '' : got).trim();
    if (!a) { return true; }
    if (!b || a.length !== b.length) { return false; }
    var diff = 0;
    for (var i = 0; i < a.length; i++) { diff |= (a.charCodeAt(i) ^ b.charCodeAt(i)); }
    return diff === 0;
  }

  /* ------------------------------------------------------------------
   * 16. 스캔 가이드 크롭 (v1.9.3) — 화면의 네모 박스 안쪽만 QR로 읽는다
   *    키오스크 화면은 <video> 를 object-fit: cover 로 채우고 그 위에 가이드 박스(.reticle)를
   *    얹는다. 영상 전체를 읽으면 박스 밖의 QR(옆 사람 카드·벽에 붙은 QR)까지 찍히므로,
   *    '화면에 보이는 박스'에 해당하는 영상 픽셀 영역만 계산해 잘라서 인식기에 넘긴다.
   *
   *      computeGuideCropRect({ videoRect, guideRect, videoWidth, videoHeight, fit })
   *        videoRect  : <video> 의 getBoundingClientRect() ({left,top,width,height})
   *        guideRect  : 가이드 박스의 getBoundingClientRect()
   *        videoWidth/Height : video.videoWidth / video.videoHeight (영상 원본 픽셀)
   *        fit        : 'cover'(기본, 화면을 가득 채우고 넘치는 부분은 잘림) | 'contain'(레터박스)
   *      반환: null(잴 수 없음) 또는
   *        { ok, fit, x, y, w, h,            ← 잘라 낼 영상 픽셀 영역(정수)
   *          scale, offsetX, offsetY,        ← 영상 1픽셀 = 화면 scale px, 영상 원점이 화면에서 놓인 자리
   *          contentWidth, contentHeight, videoWidth, videoHeight,
   *          exact: { x, y, w, h } }        ← 반올림 전(소수) 영역 — 테스트·디버그용
   *
   *    · 박스는 '안쪽으로' 반올림한다(ceil/floor). 가이드 바로 밖 1픽셀도 넘기지 않는다.
   *      (화면에서 1영상픽셀은 1화면픽셀보다 작으므로 눈에 보이는 차이는 없다)
   *    · 영상 영역을 넘어서는 부분은 잘라 낸다(레터박스의 검은 띠는 영상이 아니다).
   *    · 계산이 안 되는 경우(숨김·크기 0·잘못된 값)는 null → 화면은 예전처럼 영상 전체를 쓴다.
   * ------------------------------------------------------------------ */

  var SCAN_FITS = ['cover', 'contain'];

  /** DOMRect/일반 객체 → { left, top, width, height }. 잴 수 없으면 null */
  function rectOf_(r) {
    if (!r) { return null; }
    var left = Number(r.left != null ? r.left : r.x);
    var top = Number(r.top != null ? r.top : r.y);
    var w = Number(r.width);
    var h = Number(r.height);
    if (!isFinite(w) && r.right != null) { w = Number(r.right) - left; }
    if (!isFinite(h) && r.bottom != null) { h = Number(r.bottom) - top; }
    if (!isFinite(left) || !isFinite(top) || !isFinite(w) || !isFinite(h)) { return null; }
    return { left: left, top: top, width: w, height: h };
  }

  function computeGuideCropRect(opts) {
    opts = opts || {};
    var vw = Number(opts.videoWidth), vh = Number(opts.videoHeight);
    if (!(vw > 0) || !(vh > 0)) { return null; }
    var v = rectOf_(opts.videoRect), g = rectOf_(opts.guideRect);
    if (!v || !g) { return null; }
    if (!(v.width > 0) || !(v.height > 0)) { return null; }
    if (!(g.width > 0) || !(g.height > 0)) { return null; }
    var fit = String(opts.fit == null ? 'cover' : opts.fit).toLowerCase();
    if (SCAN_FITS.indexOf(fit) < 0) { fit = 'cover'; }

    // 영상이 화면에서 차지하는 배율 — cover 는 큰 쪽, contain 은 작은 쪽
    var scale = (fit === 'cover')
      ? Math.max(v.width / vw, v.height / vh)
      : Math.min(v.width / vw, v.height / vh);
    if (!(scale > 0) || !isFinite(scale)) { return null; }
    var contentW = vw * scale, contentH = vh * scale;
    var offsetX = v.left + (v.width - contentW) / 2;      // 영상 원점(0,0)이 화면에서 놓인 자리
    var offsetY = v.top + (v.height - contentH) / 2;

    // 가이드 박스 → 영상 픽셀
    var ex0 = (g.left - offsetX) / scale;
    var ey0 = (g.top - offsetY) / scale;
    var ex1 = (g.left + g.width - offsetX) / scale;
    var ey1 = (g.top + g.height - offsetY) / scale;
    // 소수 계산 오차로 1픽셀을 잃지 않게 아주 작은 여유(영상 100만분의 1픽셀)만 두고 안쪽으로 반올림
    var EPS = 1e-6;
    var x0 = Math.ceil(ex0 - EPS), y0 = Math.ceil(ey0 - EPS);
    var x1 = Math.floor(ex1 + EPS), y1 = Math.floor(ey1 + EPS);
    if (x0 < 0) { x0 = 0; }
    if (y0 < 0) { y0 = 0; }
    if (x1 > vw) { x1 = Math.floor(vw); }
    if (y1 > vh) { y1 = Math.floor(vh); }
    var w = x1 - x0, h = y1 - y0;
    if (!(w > 0) || !(h > 0)) { return null; }           // 박스가 영상 밖(검은 띠)에만 있으면 읽을 것이 없다

    return {
      ok: true, fit: fit,
      x: x0, y: y0, w: w, h: h,
      scale: scale, offsetX: offsetX, offsetY: offsetY,
      contentWidth: contentW, contentHeight: contentH,
      videoWidth: vw, videoHeight: vh,
      exact: { x: ex0, y: ey0, w: ex1 - ex0, h: ey1 - ey0 }
    };
  }

  return {
    QR_PREFIX: QR_PREFIX,
    TOKEN_HEX_LEN: TOKEN_HEX_LEN,
    CORE_VERSION: CORE_VERSION,
    SERVER_MIN_VERSION: SERVER_MIN_VERSION,
    SETUP_PREFIX: SETUP_PREFIX,
    DAY_TYPE_LABEL: DAY_TYPE_LABEL,
    SHEET_HEADER: SHEET_HEADER,
    hasStrongRandom: hasStrongRandom,
    randomHex: randomHex,
    makeToken: makeToken,
    makePin: makePin,
    makeQrPayload: makeQrPayload,
    parseQrPayload: parseQrPayload,
    isToken: isToken,
    isPin: isPin,
    pad2: pad2,
    formatClock: formatClock,
    formatClockSec: formatClockSec,
    formatJstDateTime: formatJstDateTime,
    formatDate: formatDate,
    csvEscape: csvEscape,
    toCsv: toCsv,
    toCsvBom: toCsvBom,
    parseCsv: parseCsv,
    normalizeEmployee: normalizeEmployee,
    nextEmployeeId: nextEmployeeId,
    validateEmployee: validateEmployee,
    rosterToSheetRows: rosterToSheetRows,
    rosterToSheetCsv: rosterToSheetCsv,
    sheetRowsToRoster: sheetRowsToRoster,
    sampleRoster: sampleRoster,
    // v1.5 — 공휴일·주말
    isLeap: isLeap,
    daysInMonth: daysInMonth,
    parseDateStr: parseDateStr,
    jpEquinoxDay: jpEquinoxDay,
    nthMonday: nthMonday,
    jpBaseHolidays: jpBaseHolidays,
    jpHolidays: jpHolidays,
    jpHolidayName: jpHolidayName,
    dayInfo: dayInfo,
    monthDays: monthDays,
    currentMonthJst: currentMonthJst,
    hmText: hmText,
    durationJa: durationJa,
    hmOnly: hmOnly,
    monthlyRows: monthlyRows,
    // v1.7 — 마감일(締め日) · 심야(深夜)
    CLOSING_DAYS: CLOSING_DAYS,
    NIGHT_START_H: NIGHT_START_H,
    NIGHT_END_H: NIGHT_END_H,
    normalizeClosingDay: normalizeClosingDay,
    closingNameJa: closingNameJa,
    closingNameKo: closingNameKo,
    closingPeriod: closingPeriod,
    periodLabelJa: periodLabelJa,
    periodDays: periodDays,
    parseTimeMs: parseTimeMs,
    nightMinutes: nightMinutes,
    // v1.5 — 버전
    parseVersion: parseVersion,
    compareVersion: compareVersion,
    needsServerUpdate: needsServerUpdate,
    // v1.5 — 설정 QR
    isSetupPayload: isSetupPayload,
    makeSetupPayload: makeSetupPayload,
    parseSetupPayload: parseSetupPayload,
    makeSetupLink: makeSetupLink,
    setupFromQuery: setupFromQuery,
    // v1.6 — 타각 효과음
    SOUND_CUES: SOUND_CUES,
    SOUND_NAMES: SOUND_NAMES,
    soundCues: soundCues,
    soundFor: soundFor,
    soundLabel: soundLabel,
    // v1.6 — 이상 기록
    LONG_SHIFT_MIN: LONG_SHIFT_MIN,
    ISSUE_LABEL: ISSUE_LABEL,
    MAIN_ISSUES: MAIN_ISSUES,
    issueLabel: issueLabel,
    isMainIssue: isMainIssue,
    issuesFromNote: issuesFromNote,
    dayIssues: dayIssues,
    dayNeedsFix: dayNeedsFix,
    employeeAnomalies: employeeAnomalies,
    reportAnomalies: reportAnomalies,
    // v1.6 — 마감표 CSV
    monthLabelJa: monthLabelJa,
    CSV_HEADER: CSV_HEADER,
    monthlyCsvRows: monthlyCsvRows,
    monthlyCsv: monthlyCsv,
    // v1.8 — 일별 근태 구분
    DAY_STATUSES: DAY_STATUSES,
    DAY_STATUS_LABEL_KO: DAY_STATUS_LABEL_KO,
    DAY_STATUS_PAID_DAYS: DAY_STATUS_PAID_DAYS,
    normalizeDayStatus: normalizeDayStatus,
    blankDayRecord: blankDayRecord,
    normalizeDayRecord: normalizeDayRecord,
    isBlankDayRecord: isBlankDayRecord,
    dayKey: dayKey,
    normalizeDayStatusMap: normalizeDayStatusMap,
    mergeDayStatuses: mergeDayStatuses,
    dayStatusOf: dayStatusOf,
    // v1.8 — 근태 상세 요약
    ATT_DEFAULTS: ATT_DEFAULTS,
    BREAK_MODES: BREAK_MODES,
    BREAK_MODE_ALIAS: BREAK_MODE_ALIAS,
    BREAK_LABEL: BREAK_LABEL,
    BREAK_LABEL_JA: BREAK_LABEL_JA,
    SUMMARY_FIELDS: SUMMARY_FIELDS,
    normalizeBreakMode: normalizeBreakMode,
    normalizeBreakMinutes: normalizeBreakMinutes,
    normalizeBreakOverride: normalizeBreakOverride,
    normalizeDayMinutes: normalizeDayMinutes,
    breakMinutesFor: breakMinutesFor,
    hmColon: hmColon,
    hmApos: hmApos,
    daysText: daysText,
    attendanceSummary: attendanceSummary,
    summaryValueText: summaryValueText,
    // v1.8 — 급여명세서
    PAY_DEFAULT_RATES: PAY_DEFAULT_RATES,
    PAY_DEDUCTION_FIELDS: PAY_DEDUCTION_FIELDS,
    PAY_OTHER_SLOTS: PAY_OTHER_SLOTS,
    normalizePaySettings: normalizePaySettings,
    hourlyWageOf: hourlyWageOf,
    payrollFromSummary: payrollFromSummary,
    payrollCsvRows: payrollCsvRows,
    payrollCsv: payrollCsv,
    // v1.9 — 직원별 급여 조건
    PAY_TYPES: PAY_TYPES,
    PAY_TYPE_LABEL: PAY_TYPE_LABEL,
    EMP_META_FIELDS: EMP_META_FIELDS,
    normalizeEmpMeta: normalizeEmpMeta,
    empMetaToPaySettings: empMetaToPaySettings,
    empMetaOf: empMetaOf,
    empMetaIssues: empMetaIssues,
    // v1.9 — 법정 연차(年次有給休暇) · 年5日取得義務
    LEAVE_FULL_DAYS: LEAVE_FULL_DAYS,
    LEAVE_GRANT_MONTHS: LEAVE_GRANT_MONTHS,
    LEAVE_PART_DAYS: LEAVE_PART_DAYS,
    LEAVE_OBLIGATION_DAYS: LEAVE_OBLIGATION_DAYS,
    leaveGrantDaysAt: leaveGrantDaysAt,
    addMonths: addMonths,
    addDays: addDays,
    monthsBetween: monthsBetween,
    todayJst: todayJst,
    leaveGrants: leaveGrants,
    leaveInfo: leaveInfo,
    leaveUsedDays: leaveUsedDays,
    leaveSummary: leaveSummary,
    leaveWarningText: leaveWarningText,
    leaveShortText: leaveShortText,
    // v1.9 — 단말 전용 키(KIOSK_KEY) — GPS 반경은 범위에서 제외
    KIOSK_KEY_LEN: KIOSK_KEY_LEN,
    makeKioskKey: makeKioskKey,
    isKioskKey: isKioskKey,
    kioskKeyOk: kioskKeyOk,
    // v1.9.3 — 스캔 가이드(네모 박스) 안쪽만 크롭
    SCAN_FITS: SCAN_FITS,
    computeGuideCropRect: computeGuideCropRect
  };
});
