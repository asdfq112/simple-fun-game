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
    sampleRoster: sampleRoster
  };
});
