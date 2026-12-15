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

  var CORE_VERSION = '1.5.0';          // 이 파일(qr-tc-core.js)의 버전
  var SERVER_MIN_VERSION = '1.5.0';    // 이 화면들이 필요로 하는 Code.gs 최소 버전 (v1.5.0: action=monthly)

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

  /**
   * 월별 마감표의 한 달치 줄 — 순수 함수.
   *   month   : 'YYYY-MM'
   *   records : [{ date:'YYYY-MM-DD', in:'HH:MM'|'YYYY-MM-DD HH:MM', out:..., minutes:Number, note:'' }]
   * 같은 날짜가 여러 개 오면(여러 번 출퇴근) 가장 이른 출근·가장 늦은 퇴근으로 묶고 분을 더한다.
   * 반환: 그 달의 모든 날 (1일~말일) — 기록이 없는 날도 hasData:false 로 들어 있다.
   */
  function monthlyRows(monthStr, records) {
    var days = monthDays(monthStr);
    var byDate = {};
    (records || []).forEach(function (r) {
      if (!r) { return; }
      var p = parseDateStr(String(r.date == null ? '' : r.date).slice(0, 10));
      if (!p) { return; }
      var k = p.y + '-' + pad2(p.m) + '-' + pad2(p.d);
      var a = byDate[k] || (byDate[k] = { in: '', out: '', minutes: 0, closed: 0, notes: [], punches: 0 });
      var tIn = hmOnly(r.in), tOut = hmOnly(r.out);
      if (tIn && (!a.in || tIn < a.in)) { a.in = tIn; }
      if (tOut && (!a.out || tOut > a.out)) { a.out = tOut; }
      var mm = Number(r.minutes);
      if (isFinite(mm) && mm > 0) { a.minutes += mm; }
      var note = String(r.note == null ? '' : r.note).trim();
      if (note && a.notes.indexOf(note) < 0) { a.notes.push(note); }
      a.punches += (Number(r.punches) > 0 ? Number(r.punches) : (tIn ? 1 : 0) + (tOut ? 1 : 0));
    });
    return days.map(function (d) {
      var a = byDate[d.date];
      var row = {
        date: d.date, day: d.d, weekday: d.weekday, weekdayJa: d.weekdayJa,
        type: d.type, label: d.label, isHoliday: d.isHoliday, holidayName: d.holidayName,
        in: '', out: '', minutes: 0, inText: '', outText: '', durationText: '', hoursText: '',
        note: '', hasData: false, punches: 0
      };
      if (a) {
        row.in = a.in; row.out = a.out;
        row.inText = a.in; row.outText = a.out;
        row.minutes = a.minutes;
        row.durationText = hmText(a.minutes);
        row.hoursText = durationJa(a.minutes);
        row.note = a.notes.join(' / ');
        row.punches = a.punches;
        // 자정을 넘긴 근무는 퇴근 시각이 출근보다 이르다 — 사실만 표시(규정 판단 아님)
        if (a.in && a.out && a.out <= a.in && row.note.indexOf('翌日') < 0) {
          row.note = row.note ? row.note + ' / 翌日' : '翌日';
        }
        row.hasData = !!(a.in || a.out || a.minutes || a.notes.length);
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

  /** 설정 QR 문자열 만들기. URL 이 http(s) 가 아니면 '' */
  function makeSetupPayload(url, opts) {
    var u = String(url == null ? '' : url).trim();
    if (!/^https?:\/\/[^\s]+$/.test(u)) { return ''; }
    var lang = (opts && (opts.lang === 'ko' || opts.lang === 'ja')) ? opts.lang : '';
    return SETUP_PREFIX + u + (lang ? '|lang=' + lang : '');
  }

  /** 설정 QR 문자열 → { ok, url, lang, reason }  reason: '' | 'prefix' | 'url' */
  function parseSetupPayload(text) {
    var s = String(text == null ? '' : text).trim();
    if (s.indexOf(SETUP_PREFIX) !== 0) { return { ok: false, url: '', lang: '', reason: 'prefix' }; }
    var rest = s.slice(SETUP_PREFIX.length);
    var lang = '';
    var bar = rest.indexOf('|lang=');
    if (bar >= 0) { lang = rest.slice(bar + 6).trim() === 'ko' ? 'ko' : 'ja'; rest = rest.slice(0, bar); }
    var u = rest.trim();
    if (!/^https?:\/\/[^\s]+$/.test(u)) { return { ok: false, url: '', lang: '', reason: 'url' }; }
    return { ok: true, url: u, lang: lang, reason: '' };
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
    // v1.5 — 버전
    parseVersion: parseVersion,
    compareVersion: compareVersion,
    needsServerUpdate: needsServerUpdate,
    // v1.5 — 설정 QR
    isSetupPayload: isSetupPayload,
    makeSetupPayload: makeSetupPayload,
    parseSetupPayload: parseSetupPayload,
    makeSetupLink: makeSetupLink,
    setupFromQuery: setupFromQuery
  };
});
