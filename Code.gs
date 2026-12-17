/**
 * ============================================================
 *  QR 출퇴근 (타임클록) — Google Apps Script 백엔드  v1.9.4
 * ============================================================
 *  구성
 *   - Google 스프레드시트: 탭 "직원" / "打刻로그" / "근무집계" / "직원별 합계" / "월별 합계" / "연도별 합계"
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
 *  v1.9.4 변경 (2026-12-17 지윤 님 요청: 근무집계에 휴게(분)·실근무(분) 열)
 *   1. 근무집계 탭에 **휴게(분)**(J열)과 **실근무(분)**(K열)을 더했다 — 맨 오른쪽이라 기존 9열(A~I)과 데이터는 그대로다.
 *      실근무(분) = 근무시간(분) − 휴게(분) (0 아래로는 내려가지 않는다).
 *   2. 휴게(분) 계산 규칙은 화면(qr-tc-core.js)과 같다 — 날짜별 보정(dayst:<연월> breakMinutes)이 있으면
 *      그 값(0 포함), 없으면 CFG.BREAK_MODE 자동 차감(기본 'emp' = 직원별 기본 휴게, 근무 6시간 초과 시).
 *      직원별 기본 휴게는 empmeta(defaultBreakMinutes), 없으면 CFG.BREAK_MINUTES(60).
 *   3. 값은 다음 때 자동으로 다시 적힌다: 퇴근 打刻(closeShift_) · 관리자 보정(correct) ·
 *      날짜별 휴게 보정(setDayStatus) · 직원 기본 휴게 변경(setEmpMeta) · refreshTotals() · setup().
 *      기존 근무집계 줄은 setup() 또는 refreshTotals() 를 한 번 실행하면 휴게·실근무가 채워진다(데이터는 그대로).
 *   4. 합계 탭(직원별·월별·연도별)에 **총 휴게(분)**·**총 실근무(분)** 열을 더했다.
 *      기존 '총 근무시간(분)'은 예전처럼 근무시간(분)(F) 합계다 — 숫자가 갑자기 바뀌지 않게 두었다.
 *   5. 시트 머리글은 setup()/refreshTotals() 가 자동으로 넓힌다(기존 데이터 보존). Code.gs 1.9.4 필요.
 *   fix(2026-12-17): 옛 9열 시트에서 refreshTotals() 만 돌리면 근무집계 1행 제목 J1·K1(휴게(분)·실근무(분))이
 *      빈칸으로 남았다. 이제 ensureWorkHeader_() 가 refreshTotals() 안에서 머리글을 채운다(데이터는 건드리지 않는다).
 *
 *  v1.9.2 변경 (2026-12-17 지윤 님 요청: 휴게시간 — 기본 1시간 · 직원별 · 관리자 보정)
 *   1. 일별 근태 구분(dayst:<YYYY-MM>)에 breakMinutes(휴게 보정 분)를 같이 저장한다.
 *      action=setDayStatus body 에 breakMinutes 를 넣고, null/빈값이면 '자동'(직원 기본 휴게로 계산).
 *      0 은 '그 날은 휴게 차감 없음'이라는 뜻이라 빈값과 구분한다. 기존 문자열만 있던 기록은 그대로 읽힌다.
 *   2. 직원별 급여 조건(empmeta)에 defaultBreakMinutes(기본 60, 0~240분)를 더한다.
 *      실제 차감(6시간 초과 시 직원 기본 휴게 · 날짜별 보정 우선)은 화면(qr-tc-core.js)이 계산한다.
 *   3. CFG.BREAK_MODE 기본값을 'emp'(직원별 기본 휴게)로, CFG.BREAK_MINUTES(60) 를 추가했다.
 *   4. 시트 구조(6탭)·setup() 재실행 불필요. admin.html 은 v1.9.2 부터 이 버전이 필요하다(휴게 보정 전송).
 *
 *  v1.9.0 변경 (지윤 님 요청: 직원별 급여 조건 · 법정 연차 · 단말 보안)
 *   1. 직원별 급여 조건 — 스크립트 속성 empmeta = {"E001":{"hireDate":"2020-04-01", …}}
 *      action=empMeta (읽기) / action=setEmpMeta (관리자 키 · 쓰기). 시트 탭을 늘리지 않는다(setup() 그대로).
 *      담는 값: hireDate(入社日) · payType(monthly|hourly) · baseSalary · hourlyWage ·
 *              monthlyScheduledHours(기본 160) · commuteNonTax · commuteTax · weeklyDays(주 소정근로일수, 기본 5).
 *   2. 단말 전용 키 — 스크립트 속성 KIOSK_KEY 가 있으면 action=punch 에 kioskKey 가 맞아야 한다.
 *      없으면 예전과 똑같이 통과(하위 호환). action=setKioskKey(관리자 키)로 넣고 지울 수 있다.
 *      (회사 GPS 반경 제한은 지윤 님이 '하지 말라'고 해서 v1.9.0 범위에서 뺐다)
 *   3. action=dayStatus 가 from/to 범위를 받는다 — 관리자 화면이 연차 사용일수(年休·半休)를
 *      1년 치에서 세기 위한 것. 마감 기간(month) 요청은 예전과 같다.
 *   4. action=employees 응답에 meta(급여 조건)를 함께 넣는다(없으면 {}).
 *   5. 시트 구조(6탭)·setup() 재실행 불필요. admin.html/index.html 은 v1.9.0 부터 필요.
 *
 *  v1.8.1 변경 (2026-12-17 — 관리자 보정이 '오늘 현황'에 안 보이던 버그)
 *   1. action=today 가 근무집계(근무일)의 그 날 줄을 함께 읽는다 — summarizeDay_(…, workRows) 5번째 인자.
 *      관리자 보정(action=correct)은 근무집계는 고치지만 打刻로그는 '지우지 않고 보정 줄을 덧붙이기'만 하므로,
 *      로그만 세던 오늘 현황에는 보정 전 첫 출근 시각이 그대로 남았다. 이제 근무집계 시각이 우선이다.
 *   2. readWorkRowsForDate_(날짜) — 오늘 현황용으로 근무집계에서 그 근무일 줄만 읽는다(최근 1000줄).
 *   3. 시트 구조·setup() 그대로. admin.html/index.html 은 v1.8.0d 그대로 써도 된다(응답 형식 동일).
 *
 *  v1.8.0 변경 (지윤 님 요청: 회사 근태 요약표 · 연차 · 급여명세서)
 *   1. 일별 근태 구분 — action=setDayStatus (관리자 키 · POST) / action=dayStatus (읽기).
 *      하루에 出勤·年休(有給)·半休·欠勤·特休·特無·遅早·外出(분) 중 하나를 적는다.
 *      시트에 탭을 더하지 않고 스크립트 속성(dayst:<YYYY-MM>)에 저장한다 → 6탭 구조·setup() 그대로.
 *      action=monthly 응답에 dayStatuses 를 더해 admin 이 요약표를 바로 그린다.
 *   2. CFG.WORK_MINUTES_PER_DAY(480) · BREAK_MODE(기본 none) · MONTH60_LIMIT_MIN(3600) —
 *      근태 요약의 계산 기준 기본값. 실제 소정시간·휴게·잔업 규정은 회사마다 달라 admin 에서 고친다.
 *   3. 급여명세서(給与明細書) 계산·PDF 는 화면 쪽(admin.html · qr-tc-core.js)에서 한다 —
 *      서버는 기록과 근태 구분만 돌려주고, 금액·공제는 관리자가 넣은 값을 쓴다(요율 추측 금지).
 *   4. 시트 구조(6탭)는 그대로다. setup() 재실행 불필요.
 *
 *  v1.7.0 변경 (지윤 님 요청: 마감일 · 심야근무 · 실수 방지 3종)
 *   1. 급여 마감일(締め日) — action=monthly 가 closingDay 를 받는다.
 *      0=말일(기본) · 10 · 15 · 20 · 25. 20일이면 기간은 '전월 21일 ~ 당월 20일'.
 *      응답에 period{startDate,endDate,label,name} 을 넣고, 일자별·합계는 그 기간만 센다.
 *   2. 심야근무(22:00~다음날 05:00) — 근로기준법의 고정 시간대분을 분으로 센다.
 *      nightMinutes_(출근,퇴근) 순수 함수로 자정 넘김·24시간 이상·낮밤 걸침을 모두 정확히 계산해
 *      action=monthly 의 날짜별 nightMinutes 와 totals.nightMinutes 로 돌려준다. (할증률은 회사 규정 — 여기서 정하지 않는다)
 *   3. 직전 타각 취소(誤打刻取消) — action=undoPunch.
 *      본인 토큰이 맞고 그 打刻이 UNDO_WINDOW_SEC(60초) 안이면 취소한다.
 *      打刻로그 줄은 지우지 않고 구분을 '출근(취소)' 로 바꾸고 D칸 메모를 남긴다(기록 보존).
 *      근무집계는 되돌린다 — 출근 취소=열린 줄 비우기, 퇴근 취소=퇴근·근무시간 비우기(이미 마감된 줄은 건드리지 않는다).
 *      취소된 로그 줄은 today·monthly·lastPunch 계산에서 빼진다(출퇴근 토글이 엉키지 않는다).
 *   4. 월 마감 잠금(締め処理) — action=lockMonth / unlockMonth (관리자 키 필수).
 *      기간 키 'YYYY-MM_closingDay' 를 스크립트 속성(lock:…)에 저장하고,
 *      잠긴 기간의 날짜는 action=correct 에서 수정을 막는다(MONTH_LOCKED — 해제 후 수정 가능).
 *   5. 시트 구조(6탭)는 그대로다. setup() 재실행 불필요 — 새 탭·새 열을 만들지 않는다.
 *
 *  v1.6.0 변경 (지윤 님 요청: 효과음 · 근태 보정 · CSV · 회사명)
 *   1. action=correct (관리자 키 필요, POST) — 관리자 근태 보정.
 *      빠진 출근·퇴근을 넣거나 시각을 고친다. 근무집계 그 줄을 고치고(없으면 새 줄),
 *      打刻로그에 보정 기록을 1줄 더하며 '일시' 칸 메모에 이유를 남긴다.
 *      합계(직원별·월별·연도별)는 수식이라 근무집계가 고쳐지면 그대로 따라온다(새 달·해면 기간 줄 생성).
 *   2. 이상 기록 표시 — 未退勤(퇴근 없음) · 退勤のみ(출근 없이 퇴근) · 長時間(12시간 이상).
 *      today·monthly 응답의 직원/날짜에 issues 배열을 더했다(기존 칸 그대로 → 하위 호환).
 *      규정 판단이 아니라 '기록이 온전한가'만 본다.
 *   3. sendMissingOutAlert — 전날 미퇴근자를 모아 ALERT_TO 로 요약 메일. 시트 메뉴/트리거로 실행.
 *      createMissingOutTrigger 로 매일 09:00(JST) 자동 실행을 걸 수 있다(기본은 수동).
 *   4. 효과음·CSV·회사명은 화면 쪽(index.html·admin.html·qr-tc-core.js)에서 처리한다. 시트 구조는 그대로.
 *
 *  v1.5.0 변경 (지윤 님 요청: "월별 마감표" — 승인된 기능)
 *   1. action=monthly (관리자 키 필요) — 연월(2026-12)과 직원(선택)을 받아
 *      직원별 일자별 출근·퇴근·근무시간(분/시간)·비고와 월 합계를 돌려준다.
 *      admin.html 의 '월별 마감표' 탭이 이 값으로 月次出勤簿(A4)를 그린다.
 *   2. 비고(備考)에 사실만 적는다 — 오프라인 補記 · 未退勤(퇴근 미기록) · 退勤のみ · 複数回 · 打刻のみ.
 *      휴게시간·잔업·유급 같은 회사 규정은 서버가 정하지 않는다(임의 가정 금지).
 *   3. 응답에 version 을 넣어, admin.html 이 "새 Code.gs 배포가 필요합니다"를 안내할 수 있게 했다.
 *      (today·employees 응답에도 version 을 더했다 — 기존 칸은 그대로라 하위 호환)
 *   4. 시트 구조(6탭)는 그대로다. 새 탭을 만들지 않고 근무집계·打刻로그를 읽기만 한다.
 *
 *  v1.4.0 변경 (실사용 안정성 — 태블릿의 오프라인 큐를 받아 주는 쪽)
 *   1. 태블릿이 통신이 끊긴 채 찍은 打刻을 "찍은 시각"과 함께 다시 보낸다(offlineAt).
 *      서버는 그 시각을 받아 기록하되, 허용 창(기본 과거 3일·미래 10분)을 벗어나면
 *      서버 시각으로 기록하고 warnings 로 알린다. 응답에 offline:true 가 붙는다.
 *   2. 그렇게 들어온 줄은 打刻로그 '일시' 칸에 셀 메모(補記 — 오프라인)를 남긴다.
 *      열을 늘리지 않으므로 기존 4열 구조·수식은 그대로다.
 *   3. action=today (관리자 키 필요) — 그날의 직원별 출근·퇴근·상태(근무 중/퇴근 완료/미출근).
 *      admin.html의 '오늘 현황'이 이 값을 쓴다. health 에도 todayPunches·todayWorking을 더했다.
 *   4. 서버 오류는 Logger 에 남기고, 태블릿이 다시 보낼 수 있도록 BUSY·SERVER_ERROR 에 retryAfterSec 를 붙였다.
 *
 *  v1.3.0 변경 (지윤 님 요청: "더해서 월별, 연도별로도 나누어서 확인할 수 있는 기능을 추가하면 좋겠는데")
 *   1. 근무집계에 '연도'(H열)·'연월'(I열) 칸을 더했다(7열 → 9열). 근무일에서 자동으로 채운다.
 *      월별·연도별 합계가 이 두 칸을 기준으로 세므로, 시트에서 필터·피벗으로도 바로 나눠 볼 수 있다.
 *   2. '월별 합계' 탭 — 연월(2026-12) × 사번: 근무횟수 · 총 근무시간(분) · 총 근무시간(시간)
 *      '연도별 합계' 탭 — 연도(2026) × 사번: 같은 항목.
 *      둘 다 COUNTIFS/SUMIFS 수식이라 타각이 들어오는 즉시 숫자가 올라간다. (새 달·새 해가 시작되면 줄이 자동 생성)
 *   3. 시트를 열면 'QR 출퇴근' 메뉴가 생긴다 — 합계 새로고침 · 처음 준비 · 자체 점검.
 *   4. onEdit — 관리자가 근무집계를 손으로 고치면 그 줄의 '연도'·'연월'을 다시 채운다(시트에 붙은 스크립트일 때만).
 *   5. setup()이 기존 시트에서도 두 탭을 만들고 '연도'·'연월' 빈칸을 채운다. 이미 쌓인 기록은 건드리지 않는다.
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
  SHEET_MONTH: '월별 합계',         // v1.3 신규: 연월 × 사번 합계
  SHEET_YEAR: '연도별 합계',        // v1.3 신규: 연도 × 사번 합계
  REQUIRE_PIN: false,              // false면 QR만으로 打刻 (직원 PIN 입력 없음)
  SEND_MAIL: true,                 // 본인 메일로 打刻 알림
  MAIL_SENDER_NAME: 'QR 출퇴근',
  MAIL_FROM: '',                   // 회사 메일 주소(별칭). 비우면 기본 발신자(시트 주인 계정)
  DUP_WINDOW_SEC: 60,              // 같은 직원 재打刻 → 중복으로 무시 (분 단위 저장이라 같은 분·바로 다음 분까지)
  PIN_MAX_FAILS: 5,                // 창(아래) 안에서 PIN 5회 실패 → 잠금
  PIN_FAIL_WINDOW_SEC: 600,        // 실패 횟수 집계 창 10분
  PIN_LOCK_SEC: 300,               // 잠금 5분
  OFFLINE_MAX_AGE_MIN: 4320,       // v1.4: 오프라인 補記로 받아 주는 최대 과거(분) = 3일
  OFFLINE_FUTURE_MIN: 10,          // v1.4: 태블릿 시계가 앞서 있어도 받아 주는 한도(분)
  LONG_SHIFT_MIN: 720,             // v1.6: 이 시간(분) 이상 한 줄은 '長時間' 으로 표시 (사실 표시만, 규정 아님)
  ALERT_TO: '',                    // v1.6: 미퇴근 알림 받을 주소. 비우면 "스크립트 속성 ALERT_TO"
  UNDO_WINDOW_SEC: 60,             // v1.7: 직전 타각 취소(誤打刻取消)를 받아 주는 시간(초)
  DEFAULT_CLOSING_DAY: 0,          // v1.7: 급여 마감일 기본값 — 0=말일(末日), 10/15/20/25
  NIGHT_START_HOUR: 22,            // v1.7: 심야(深夜) 시작 — 22:00
  NIGHT_END_HOUR: 5,               // v1.7: 심야 끝 — 다음날 05:00
  WORK_MINUTES_PER_DAY: 480,       // v1.8: 1일 소정근로 8시간 — 근태 요약·급여명세서 기준
  BREAK_MODE: 'emp',               // v1.9.2: 휴게 자동 차감 — 'emp'(직원별 기본·기본값) 'none' 'b45' 'b60' 'legal'
  BREAK_MINUTES: 60,               // v1.9.2: 직원별 기본 휴게가 비었을 때 쓰는 기본값(분) — 6시간 초과 근무에 뺌
  MONTH60_LIMIT_MIN: 3600,         // v1.8: 월 잔업 60시간 초과 기준(분) — 月60H超時
  ADMIN_KEY: '',                   // 비우면 "스크립트 속성 ADMIN_KEY"를 본다
  KIOSK_KEY: '',                   // v1.9: 비우면 "스크립트 속성 KIOSK_KEY". 설정하면 action=punch 에 kioskKey 가 필요
  VERSION: '1.9.4'
};

var EMPLOYEE_HEADER = ['사번', '이름', '이메일', 'PIN', 'QR토큰', '사용여부'];
var LOG_HEADER = ['일시(JST)', '사번', '이름', '구분'];                                   // v1.2: 4열
var WORK_HEADER = ['근무일', '사번', '이름', '출근시각', '퇴근시각', '근무시간(분)', '근무시간(시간)', '연도', '연월', '휴게(분)', '실근무(분)'];   // v1.2.1: 근무시간 분 단위 / v1.3: 연도·연월 / v1.9.4: 휴게(분)·실근무(분)
var WORK_COL_BREAK = 10;            // J열 — 휴게(분)
var WORK_COL_NET = 11;              // K열 — 실근무(분) = 근무시간(분) − 휴게(분)
var TOTAL_HEADER = ['사번', '이름', '총 근무횟수', '총 근무시간(분)', '총 근무시간(시간)', '총 휴게(분)', '총 실근무(분)'];  // v1.9.4: 휴게·실근무 합계
var MONTH_HEADER = ['연월', '사번', '이름', '근무횟수', '총 근무시간(분)', '총 근무시간(시간)', '총 휴게(분)', '총 실근무(분)'];  // v1.9.4
var YEAR_HEADER = ['연도', '사번', '이름', '근무횟수', '총 근무시간(분)', '총 근무시간(시간)', '총 휴게(분)', '총 실근무(분)'];   // v1.9.4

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

/**
 * v1.9: 단말 전용 키 비교 — need 가 비어 있으면 통과(하위 호환).
 * 길이·시간 차이로 값을 알아내기 어렵게 끝까지 비교한다.
 */
function kioskKeyOk_(need, got) {
  var a = String(need == null ? '' : need).trim();
  var b = String(got == null ? '' : got).trim();
  if (!a) { return true; }
  if (!b || a.length !== b.length) { return false; }
  var diff = 0;
  for (var i = 0; i < a.length; i++) { diff |= (a.charCodeAt(i) ^ b.charCodeAt(i)); }
  return diff === 0;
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

/**
 * 오프라인 補記 시각 해석 (v1.4).
 *   v     : 태블릿이 큐에 적어 둔 JST 문자열 "2026-12-15 09:01" (초가 있어도 된다)
 *   nowMs : 서버 현재 시각(ms)
 *   cfg   : OFFLINE_MAX_AGE_MIN(과거 허용 분) · OFFLINE_FUTURE_MIN(미래 허용 분)
 * 반환: { ok, timeJst, ms, reason } — reason: '' | 'empty' | 'format' | 'too_old' | 'future'
 *
 *  왜 필요한가: 통신이 끊긴 사이에 찍은 打刻을 나중에 받으면, 서버 시각으로 적으면 근무시간이 틀어진다.
 *  그래서 '찍은 시각'을 받아 주되, 틀린 시계/장난으로 오래된 시각이 들어오는 것은 창으로 막는다.
 */
function parseOfflineAt_(v, nowMs, cfg) {
  cfg = cfg || CFG;
  var s = String(v == null ? '' : v).trim();
  if (!s) { return { ok: false, timeJst: '', ms: NaN, reason: 'empty' }; }
  var ms = parseJst_(s);
  if (!isFinite(ms)) { return { ok: false, timeJst: '', ms: NaN, reason: 'format' }; }
  var now = Number(nowMs);
  if (!isFinite(now)) { now = Date.now(); }
  var maxAgo = Number(cfg.OFFLINE_MAX_AGE_MIN || 0) * 60000;
  var maxAhead = Number(cfg.OFFLINE_FUTURE_MIN || 0) * 60000;
  if (maxAgo > 0 && (now - ms) > maxAgo) { return { ok: false, timeJst: '', ms: ms, reason: 'too_old' }; }
  if (maxAhead > 0 && (ms - now) > maxAhead) { return { ok: false, timeJst: '', ms: ms, reason: 'future' }; }
  return { ok: true, timeJst: formatJst_(ms), ms: ms, reason: '' };
}

/**
 * 하루치 직원 요약에 붙는 이상 표시 (v1.6) — 순수 함수.
 *   open   未退勤 : 출근만 있고 퇴근이 없다 (지난 날짜). 오늘 근무 중은 정상이라 넣지 않는다.
 *   orphan 退勤のみ : 출근 없이 퇴근만 있다.
 *   long   長時間 : 출근~퇴근(또는 지금)이 LONG_SHIFT_MIN(기본 720분=12시간) 이상.
 * 회사 규정(휴게·잔업) 판단은 하지 않는다 — 기록이 온전한지만 본다.
 */
function dayIssuesFor_(s, day, todayStr, nowMs, cfg) {
  cfg = cfg || CFG;
  var out = [];
  if (!s || !s.count) { return out; }
  var longMin = Number(cfg.LONG_SHIFT_MIN || 720);
  var firstMs = s.firstIn ? parseJst_(s.firstIn) : NaN;
  var lastMs = s.lastOut ? parseJst_(s.lastOut) : NaN;
  if (s.firstIn && !s.lastOut) {
    if (day && todayStr && day < todayStr) { out.push('open'); }
    else if (isFinite(firstMs) && (nowMs - firstMs) >= longMin * 60000) { out.push('long'); }
    return out;
  }
  if (!s.firstIn && s.lastOut) { out.push('orphan'); }
  if (isFinite(firstMs) && isFinite(lastMs) && (lastMs - firstMs) >= longMin * 60000) { out.push('long'); }
  return out;
}

/**
 * 하루치 직원별 출퇴근 요약 — 순수 함수 (시트 없이 테스트). (v1.4, action=today / health)
 *   logRows : 打刻로그 데이터 행 [['일시(JST)','사번','이름','구분'], ...]
 *   dateStr : '2026-12-15'
 *   empList : 직원 시트 ['사번','이름'] (미출근자도 표에 나오게 하려고 받는다)
 *   nowMs   : (선택) 지금 시각 — 오늘 근무 중인 사람의 장시간 판정에 쓴다. 없으면 Date.now()
 *   workRows: (선택 · v1.8.1) 근무집계 데이터 행 [['근무일','사번','이름','출근시각','퇴근시각',…], …]
 *             그 날·그 직원 줄이 있으면 그 출근·퇴근 시각을 로그보다 먼저 믿는다.
 *             (관리자 보정은 근무집계를 고치고 打刻로그에는 보정 줄을 덧붙이기만 해서, 로그만 보면 옛 시각이 남는다)
 * 반환: { date, employees:[{id,name,firstIn,lastOut,lastKind,count,status,issues}], counts:{...,issues,anomalyRows} }
 *   status: 'working'(마지막 기록이 출근) | 'done'(퇴근으로 끝남) | 'absent'(그날 기록 없음)
 *   issues: v1.6 — ['open'|'orphan'|'long'] (없으면 [])
 */
function summarizeDay_(logRows, dateStr, empList, nowMs, workRows) {
  var day = String(dateStr == null ? '' : dateStr).trim();
  var now = Number(nowMs);
  if (!isFinite(now)) { now = Date.now(); }
  var todayStr = formatJst_(now).slice(0, 10);
  var map = {}, order = [];
  function slot(id, name) {
    if (!map[id]) {
      map[id] = { id: id, name: name || '', firstIn: '', lastOut: '', firstKind: '', lastKind: '',
        firstMs: -1, lastMs: -1, count: 0, status: 'absent', issues: [] };
      order.push(id);
    }
    return map[id];
  }
  var emps = empList || [];
  for (var i = 0; i < emps.length; i++) {
    var er = emps[i] || [];
    var eid = String(er[0] == null ? '' : er[0]).trim();
    if (!eid) { continue; }
    slot(eid, String(er[1] == null ? '' : er[1]).trim());
  }
  if (day) {
    var rows = logRows || [];
    for (var j = 0; j < rows.length; j++) {
      var r = rows[j] || [];
      var t = cellToJstString_(r[0]);
      if (t.slice(0, 10) !== day) { continue; }
      var id = String(r[1] == null ? '' : r[1]).trim();
      if (!id) { continue; }
      var s = slot(id, String(r[2] == null ? '' : r[2]).trim());
      var kind = String(r[3] == null ? '' : r[3]).trim();
      if (isCanceledKind_(kind)) { continue; }            // v1.7: 취소된 打刻은 그날 기록에서 뺀다
      var ms = parseJst_(t);
      s.count++;
      if (kind === '출근' && !s.firstIn) { s.firstIn = t; }
      if (kind === '퇴근') { s.lastOut = t; }
      // 마지막 기록은 '시간이 가장 늦은 것'으로 본다(오프라인 補記가 뒤늦게 들어와도 순서가 안 뒤집히게)
      if (isFinite(ms)) {
        if (s.firstMs < 0 || ms < s.firstMs) { s.firstMs = ms; s.firstKind = kind; }
        if (ms >= s.lastMs) { s.lastMs = ms; s.lastKind = kind; }
      } else {
        s.lastKind = kind;
        if (!s.firstKind) { s.firstKind = kind; }
      }
    }
  }
  // v1.8.1: 근무집계(그 근무일) 줄이 있으면 그 출근·퇴근 시각을 쓴다 — 관리자 보정 반영
  //   같은 날 여러 줄(휴게로 나눈 근무 등)이면 출근은 가장 이른 것, 퇴근은 가장 늦은 것을 보여 준다.
  //   로그에 그 줄보다 늦은 기록이 있으면(보정 뒤 다시 찍은 打刻 등) 마지막 구분은 로그 쪽을 따른다.
  var wrowsIn = (day && workRows) ? (workRows || []) : [];
  var wacc = {}, worder = [];
  for (var w = 0; w < wrowsIn.length; w++) {
    var wrw = wrowsIn[w] || [];
    if (cellToJstString_(wrw[0]).slice(0, 10) !== day) { continue; }
    var wId = String(wrw[1] == null ? '' : wrw[1]).trim();
    if (!wId) { continue; }
    var wa = wacc[wId];
    if (!wa) {
      wa = wacc[wId] = { id: wId, name: '', firstIn: '', lastOut: '', lastMs: -1, lastKind: '', filled: 0 };
      worder.push(wId);
    }
    if (!wa.name) { wa.name = String(wrw[2] == null ? '' : wrw[2]).trim(); }
    var wIn = cellToJstString_(wrw[3]);
    var wOut = cellToJstString_(wrw[4]);
    if (wIn) {
      wa.filled++;
      if (!wa.firstIn || wIn < wa.firstIn) { wa.firstIn = wIn; }
      var wInMs = parseJst_(wIn);
      if (isFinite(wInMs) && wInMs >= wa.lastMs) { wa.lastMs = wInMs; wa.lastKind = '출근'; }
    }
    if (wOut) {
      wa.filled++;
      if (!wa.lastOut || wOut > wa.lastOut) { wa.lastOut = wOut; }
      var wOutMs = parseJst_(wOut);
      if (isFinite(wOutMs) && wOutMs >= wa.lastMs) { wa.lastMs = wOutMs; wa.lastKind = '퇴근'; }
    }
  }
  for (var wi = 0; wi < worder.length; wi++) {
    var wv = wacc[worder[wi]];
    if (!wv || !wv.filled) { continue; }
    var wslot = slot(wv.id, wv.name);
    if (wv.firstIn) { wslot.firstIn = wv.firstIn; }
    if (wv.lastOut) { wslot.lastOut = wv.lastOut; }
    if (wv.lastKind && wv.lastMs >= wslot.lastMs) { wslot.lastMs = wv.lastMs; wslot.lastKind = wv.lastKind; }
    if (wslot.count < wv.filled) { wslot.count = wv.filled; }   // 로그가 없어도 근무집계에 기록이 있으면 '미출근'은 아니다
  }
  var out = [];
  for (var k = 0; k < order.length; k++) {
    var slotv = map[order[k]];
    slotv.status = !slotv.count ? 'absent' : (slotv.lastKind === '출근' ? 'working' : 'done');
    slotv.issues = dayIssuesFor_(slotv, day, todayStr, now, CFG);
    out.push(slotv);
  }
  var counts = { total: out.length, working: 0, done: 0, absent: 0, punches: 0,
    issues: { open: 0, orphan: 0, long: 0 }, anomalyRows: 0 };
  for (var m = 0; m < out.length; m++) {
    counts[out[m].status] = (counts[out[m].status] || 0) + 1;
    counts.punches += out[m].count;
    var flagged = false;
    for (var q = 0; q < out[m].issues.length; q++) {
      var key = out[m].issues[q];
      if (counts.issues[key] != null) { counts.issues[key]++; }
      flagged = true;
    }
    if (flagged) { counts.anomalyRows++; }
  }
  return { date: day, employees: out, counts: counts };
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
 * 근무일/타각 문자열 → 연월('2026-12'). 형식이 아니면 ''.
 * Date 셀(관리자가 손으로 날짜를 넣은 경우)도 받아 준다.
 */
function monthOfJst_(v) {
  var s = (v instanceof Date) ? formatJst_(v) : String(v == null ? '' : v).trim();
  var m = /^(\d{4})-(\d{2})/.exec(s);
  if (!m) { return ''; }
  var mo = +m[2];
  if (!(mo >= 1 && mo <= 12)) { return ''; }
  return m[1] + '-' + m[2];
}

/** 근무일/타각 문자열 → 연도('2026'). 형식이 아니면 ''. */
function yearOfJst_(v) {
  var s = (v instanceof Date) ? formatJst_(v) : String(v == null ? '' : v).trim();
  var m = /^(\d{4})-/.exec(s);
  return m ? m[1] : '';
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

/**
 * 기간 목록 뽑기 (v1.3) — 근무집계 행들에서 '2026-12' 또는 '2026' 같은 기간을 모아
 * 내림차순(최근이 위)으로 돌려준다. keyFn(행) 이 기간 문자열을 만든다.
 */
function collectPeriods_(rows, keyFn) {
  var seen = {}, out = [];
  rows = rows || [];
  for (var i = 0; i < rows.length; i++) {
    var k = String(keyFn(rows[i] || []) || '').trim();
    if (!k || seen[k]) { continue; }
    seen[k] = true;
    out.push(k);
  }
  out.sort();
  out.reverse();                                   // '2026-12' > '2026-11' > '2026-01' > '2025-12'
  return out;
}

/**
 * 한 기간(연월 또는 연도)의 직원별 합계 — 시트에 넣는 COUNTIFS/SUMIFS 와 **같은 규칙**의 참조 구현 (v1.3).
 *   근무횟수 = 그 사번·그 기간의 줄 중 '퇴근시각'이 채워진 줄 수(미퇴근 줄은 빼고 센다 — 수식의 "<>" 와 같음)
 *   총 근무시간(분) = 그 사번·그 기간 '근무시간(분)' 합
 * 반환: { 'E001': { count, minutes, hours } } — hours 는 분÷60 (소수 둘째 자리)
 */
function sumPeriodRows_(rows, period, keyFn) {
  var out = {};
  rows = rows || [];
  var want = String(period == null ? '' : period).trim();
  if (!want) { return out; }
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || [];
    if (String(keyFn(r) || '').trim() !== want) { continue; }
    var id = String(r[1] == null ? '' : r[1]).trim();
    if (!id) { continue; }
    var acc = out[id] || (out[id] = { count: 0, minutes: 0, hours: 0 });
    var outStr = (r[4] instanceof Date) ? formatJst_(r[4]) : String(r[4] == null ? '' : r[4]).trim();
    if (outStr) { acc.count++; }
    var min = durationTextToMinutes_(r[5]);
    if (min != null) { acc.minutes += min; }
  }
  for (var k in out) {
    if (out.hasOwnProperty(k)) { out[k].hours = Math.round(out[k].minutes / 60 * 100) / 100; }
  }
  return out;
}

/**
 * 기간별 표에 넣을 직원 목록 — 직원 명부 순서대로, 명부에 없는 사번(퇴사자 등)은 뒤에 붙인다.
 * empList: [['E001','山田 太郎'], ...] · rows: 근무집계 데이터 행
 */
function periodEmployees_(empList, rows) {
  var out = [], seen = {};
  empList = empList || [];
  for (var i = 0; i < empList.length; i++) {
    var r = empList[i] || [];
    var id = String(r[0] == null ? '' : r[0]).trim();
    if (!id || seen[id]) { continue; }
    seen[id] = true;
    out.push({ id: id, name: String(r[1] == null ? '' : r[1]).trim() });
  }
  rows = rows || [];
  for (var j = 0; j < rows.length; j++) {
    var w = rows[j] || [];
    var wid = String(w[1] == null ? '' : w[1]).trim();
    if (!wid || seen[wid]) { continue; }
    seen[wid] = true;
    out.push({ id: wid, name: String(w[2] == null ? '' : w[2]).trim() });
  }
  return out;
}

/** 기간별 표의 '근무횟수' 수식 — 그 사번·그 기간 · 퇴근시각이 있는 줄 (v1.3) */
function periodCountFormula_(periodCol, rn) {
  var q = "'" + CFG.SHEET_WORK + "'";
  return '=COUNTIFS(' + q + '!$B:$B, $B' + rn + ', ' + q + '!$E:$E, "<>", ' +
    q + '!$' + periodCol + ':$' + periodCol + ', $A' + rn + ')';
}

/** 기간별 표의 '총 근무시간(분)' 수식 — SUMIFS (v1.3) */
function periodMinutesFormula_(periodCol, rn) {
  var q = "'" + CFG.SHEET_WORK + "'";
  return '=SUMIFS(' + q + '!$F:$F, ' + q + '!$B:$B, $B' + rn + ', ' +
    q + '!$' + periodCol + ':$' + periodCol + ', $A' + rn + ')';
}

/** 기간별 표의 '총 근무시간(시간)' 수식 — 분÷60 (v1.3) */
function periodHoursFormula_(rn) {
  return '=IF($E' + rn + '="", "", ROUND($E' + rn + ' / 60, 2))';
}

/** 기간별 표의 '총 휴게(분)' 수식 — SUMIFS · 근무집계 J열 (v1.9.4) */
function periodBreakFormula_(periodCol, rn) {
  var q = "'" + CFG.SHEET_WORK + "'";
  return '=SUMIFS(' + q + '!$J:$J, ' + q + '!$B:$B, $B' + rn + ', ' +
    q + '!$' + periodCol + ':$' + periodCol + ', $A' + rn + ')';
}

/** 기간별 표의 '총 실근무(분)' 수식 — SUMIFS · 근무집계 K열 (v1.9.4) */
function periodNetFormula_(periodCol, rn) {
  var q = "'" + CFG.SHEET_WORK + "'";
  return '=SUMIFS(' + q + '!$K:$K, ' + q + '!$B:$B, $B' + rn + ', ' +
    q + '!$' + periodCol + ':$' + periodCol + ', $A' + rn + ')';
}

/* ------------------------------------------------------------------
 * v1.5 — 월별 마감표(月次出勤簿) 자료 만들기 (순수 함수 · 시트 없이 테스트)
 *   회사 규정(휴게·잔업·유급)은 여기서 정하지 않는다.
 *   출근/퇴근/근무시간/비고(사실)와 월 합계만 만든다.
 * ------------------------------------------------------------------ */

/** 'YYYY-MM' 검사 → 정규화된 문자열, 틀리면 '' */
function parseMonth_(v) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(v == null ? '' : v).trim());
  if (!m) { return ''; }
  var y = +m[1], mo = +m[2];
  if (mo < 1 || mo > 12 || y < 2000 || y > 2200) { return ''; }
  return y + '-' + p2_(mo);
}

/** 시트 셀의 시각 → 'HH:MM' (없으면 '') */
function hmOf_(v) {
  var s = cellToJstString_(v);
  var m = /(\d{1,2}):(\d{2})/.exec(s.length >= 16 ? s.slice(11) : s);
  if (!m) { return ''; }
  return p2_(+m[1]) + ':' + m[2];
}

/* ------------------------------------------------------------------
 * v1.7 — 급여 마감일(締め日) · 심야(深夜) 시간 (순수 함수 · 시트 없이 테스트)
 *   회사 규정(할증률·휴게)은 여기서 정하지 않는다. '기간'과 '몇 분'만 센다.
 * ------------------------------------------------------------------ */

var CLOSING_DAYS_ = [0, 10, 15, 20, 25];

/** 0(말일) · 10 · 15 · 20 · 25 만 허용. 그 밖의 값·빈 값은 0(말일). */
function normalizeClosingDay_(v) {
  if (v == null) { return 0; }
  var s = String(v).trim();
  if (!s) { return 0; }
  var n = parseInt(s, 10);
  if (!isFinite(n)) { return 0; }
  return CLOSING_DAYS_.indexOf(n) >= 0 ? n : 0;
}

/** 0 → '末日', 20 → '20日締め' */
function closingNameJa_(closingDay) {
  var cd = normalizeClosingDay_(closingDay);
  return cd ? (cd + '日締め') : '末日';
}

/** 그 달의 일수 (UTC로 계산 — 서머타임 없음) */
function daysInMonth_(y, m) {
  y = Number(y); m = Number(m);
  if (!(y > 0) || !(m >= 1 && m <= 12)) { return 0; }
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * 'YYYY-MM' + 마감일 → { month, closingDay, startDate, endDate, days:['YYYY-MM-DD', …] }
 * month 는 '기간이 끝나는 달'이다. 20일 마감 · 2026-12 → 2026-11-21 ~ 2026-12-20.
 * 형식이 틀리면 null.
 */
function closingPeriod_(monthStr, closingDay) {
  var m = parseMonth_(monthStr);
  if (!m) { return null; }
  var y = +m.slice(0, 4), mo = +m.slice(5, 7);
  var cd = normalizeClosingDay_(closingDay);
  var startDate, endDate;
  if (!cd) {
    startDate = m + '-01';
    endDate = m + '-' + p2_(daysInMonth_(y, mo));
  } else {
    endDate = m + '-' + p2_(Math.min(cd, daysInMonth_(y, mo)));
    var py = y, pm = mo - 1;
    if (pm < 1) { pm = 12; py--; }
    startDate = py + '-' + p2_(pm) + '-' + p2_(Math.min(cd + 1, daysInMonth_(py, pm)));
  }
  var days = [];
  var t0 = Date.UTC(+startDate.slice(0, 4), +startDate.slice(5, 7) - 1, +startDate.slice(8, 10));
  var t1 = Date.UTC(+endDate.slice(0, 4), +endDate.slice(5, 7) - 1, +endDate.slice(8, 10));
  for (var i = 0; i < 400 && t0 + i * 86400000 <= t1; i++) {
    var d = new Date(t0 + i * 86400000);
    days.push(d.getUTCFullYear() + '-' + p2_(d.getUTCMonth() + 1) + '-' + p2_(d.getUTCDate()));
  }
  return { month: m, closingDay: cd, startDate: startDate, endDate: endDate, days: days };
}

/** '2026年11月21日～2026年12月20日' — 마감표·CSV·인쇄의 対象期間 */
function periodLabelJa_(monthStr, closingDay) {
  var p = closingPeriod_(monthStr, closingDay);
  if (!p) { return ''; }
  var f = function (s) { return (+s.slice(0, 4)) + '年' + (+s.slice(5, 7)) + '月' + (+s.slice(8, 10)) + '日'; };
  return f(p.startDate) + '～' + f(p.endDate);
}

/** 'YYYY-MM-DD HH:MM' / 'HH:MM' → JST ms. 틀리면 NaN. */
function parseTimeMs_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) { return NaN; }
  var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    var y = +m[1], mo = +m[2], da = +m[3], hh = +m[4], mi = +m[5];
    if (mo < 1 || mo > 12 || da < 1 || da > daysInMonth_(y, mo) || hh > 23 || mi > 59) { return NaN; }
    return Date.UTC(y, mo - 1, da, hh, mi, +(m[6] || 0)) - 9 * 3600 * 1000;
  }
  m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m) {
    if (+m[1] > 23 || +m[2] > 59) { return NaN; }
    return Date.UTC(2000, 0, 1, +m[1], +m[2], 0) - 9 * 3600 * 1000;
  }
  return NaN;
}

function isHmOnly_(v) { return /^\d{1,2}:\d{2}$/.test(String(v == null ? '' : v).trim()); }

/**
 * 출근~퇴근 사이의 심야(深夜 22:00~05:00) 분 — 순수 함수.
 *   · 자정 넘김·24시간 이상·낮밤 걸침·여러 날 근무 모두 그대로 센다.
 *   · 'HH:MM' 두 값만 주면 자정 넘김으로 본다(퇴근이 출근보다 이르면 +24시간).
 *   · 날짜 포함 값과 'HH:MM' 을 섞거나 퇴근이 출근보다 이르면(날짜 포함) 0 — 틀린 값을 만들지 않는다.
 *   ※ 할증률(예: 25% 이상)은 회사·법 해석에 따라 달라 여기서 계산하지 않는다. '몇 분'만 센다.
 */
function nightMinutes_(inVal, outVal) {
  var a = parseTimeMs_(inVal), b = parseTimeMs_(outVal);
  if (!isFinite(a) || !isFinite(b)) { return 0; }
  if (isHmOnly_(inVal) !== isHmOnly_(outVal)) { return 0; }
  if (b <= a) {
    if (isHmOnly_(inVal) && isHmOnly_(outVal)) { b += 86400000; }
    else { return 0; }
  }
  var A = a + 9 * 3600 * 1000, B = b + 9 * 3600 * 1000;
  var first = Math.floor(A / 86400000) - 1;
  var last = Math.floor(B / 86400000) + 1;
  if (last - first > 400) { last = first + 400; }
  var startH = Number(CFG.NIGHT_START_HOUR == null ? 22 : CFG.NIGHT_START_HOUR);
  var endH = Number(CFG.NIGHT_END_HOUR == null ? 5 : CFG.NIGHT_END_HOUR);
  var total = 0;
  for (var k = first; k <= last; k++) {
    var s = k * 86400000 + startH * 3600000;
    var e = k * 86400000 + (24 + endH) * 3600000;
    var lo = Math.max(A, s), hi = Math.min(B, e);
    if (hi > lo) { total += (hi - lo); }
  }
  return Math.round(total / 60000);
}

/** 打刻로그의 구분이 취소된 줄인가 ('출근(취소)' / '출근(取消)') — v1.7 */
function isCanceledKind_(kind) {
  var k = String(kind == null ? '' : kind).trim();
  return k.indexOf('취소') >= 0 || k.indexOf('取消') >= 0;
}

/**
 * 월별 마감표 자료 — 순수 함수 (v1.5 · v1.7 확장)
 *   month      : 'YYYY-MM' (마감 기간이 끝나는 달)
 *   workRows   : 근무집계 데이터 행 (A~I: 근무일,사번,이름,출근,퇴근,분,시간,연도,연월)
 *   logRows    : 打刻로그 데이터 행 (A~D) — 5번째에 셀 메모가 있으면 함께 본다(오프라인 補記 표시용)
 *   empList    : 직원 시트 ['사번','이름'] (표 순서는 명부 순서)
 *   empId      : '' 이면 전원
 *   closingDay : v1.7 — 0(말일) · 10 · 15 · 20 · 25 (기간만 바뀌고 계산 규칙은 같다)
 * 반환: { month, closingDay, period, employees:[...], totals:{...} }
 *   days[] = { date, in:'HH:MM', out:'HH:MM', minutes, hours, nightMinutes, nightHours, shifts, punches, note, issues }
 *   note 는 사실만: 補記(オフライン) / 未退勤 / 退勤のみ / 複数回 / 打刻のみ / 翌日 / 長時間
 *   v1.7: 기간이 두 달에 걸칠 수 있다(마감일 20일 → 전월 21일~당월 20일). 深夜(22:00~05:00) 분을 줄마다 센다.
 */
function buildMonthlyReport_(month, workRows, logRows, empList, empId, closingDay) {
  var want = parseMonth_(month);
  var cd = normalizeClosingDay_(closingDay);
  var per = want ? closingPeriod_(want, cd) : null;
  var out = {
    month: want, closingDay: cd,
    period: per ? { month: per.month, closingDay: per.closingDay, startDate: per.startDate, endDate: per.endDate,
      label: periodLabelJa_(want, cd), name: closingNameJa_(cd), days: per.days.length } : null,
    employees: [],
    totals: { employees: 0, daysWorked: 0, closedDays: 0, minutes: 0, hours: 0,
      nightMinutes: 0, nightHours: 0, nightDays: 0,
      openDays: 0, offlineDays: 0, orphanDays: 0, longDays: 0, anomalyDays: 0 }
  };
  if (!want || !per) { return out; }
  var inPeriod = function (date) { return !!date && date >= per.startDate && date <= per.endDate; };
  var wantEmp = String(empId == null ? '' : empId).trim();

  var order = [], map = {};
  function slot(id, name) {
    if (!id) { return null; }
    if (!map[id]) {
      map[id] = { id: id, name: String(name == null ? '' : name).trim(), days: {}, count: 0 };
      order.push(id);
    } else if (name && !map[id].name) {
      map[id].name = String(name).trim();
    }
    return map[id];
  }

  // 직원 순서 — 명부 먼저, 명부에 없는 사번은 뒤에
  (empList || []).forEach(function (r) {
    var row = r || [];
    slot(String(row[0] == null ? '' : row[0]).trim(), String(row[1] == null ? '' : row[1]).trim());
  });

  function dayOf(acc, date) {
    if (!acc.days[date]) {
      acc.days[date] = { in: '', out: '', minutes: 0, night: 0, shifts: 0, punches: 0, open: false, orphanOut: false, offline: false };
    }
    return acc.days[date];
  }

  // 1) 근무집계 — 출근~퇴근 짝과 근무시간·심야
  (workRows || []).forEach(function (r) {
    var row = r || [];
    var date = cellToJstString_(row[0]).slice(0, 10);
    if (!inPeriod(date)) { return; }
    var id = String(row[1] == null ? '' : row[1]).trim();
    if (!id) { return; }
    var acc = slot(id, String(row[2] == null ? '' : row[2]).trim());
    var d = dayOf(acc, date);
    var inFull = cellToJstString_(row[3]), outFull = cellToJstString_(row[4]);
    var tin = hmOf_(row[3]), tout = hmOf_(row[4]);
    d.shifts++;
    if (tin) { d.in = (!d.in || tin < d.in) ? tin : d.in; }
    if (tout) { d.out = (!d.out || tout > d.out) ? tout : d.out; }
    if (tin && !tout) { d.open = true; }
    if (tout && !tin) { d.orphanOut = true; }
    var min = durationTextToMinutes_(row[5]);
    if (min != null && min > 0) { d.minutes += min; }
    var nn = nightMinutes_(inFull, outFull);                  // v1.7: 22:00~05:00
    if (nn > 0) { d.night += nn; }
  });

  // 2) 打刻로그 — 건수와 오프라인 補記 여부 (취소된 줄은 빼고 센다 · v1.7)
  (logRows || []).forEach(function (r) {
    var row = r || [];
    var date = cellToJstString_(row[0]).slice(0, 10);
    if (!inPeriod(date)) { return; }
    if (isCanceledKind_(row[3])) { return; }
    var id = String(row[1] == null ? '' : row[1]).trim();
    if (!id) { return; }
    var acc = slot(id, String(row[2] == null ? '' : row[2]).trim());
    var d = dayOf(acc, date);
    d.punches++;
    var note = String(row[4] == null ? '' : row[4]);
    if (note.indexOf('오프라인') >= 0 || note.indexOf('補記') >= 0) { d.offline = true; }
  });

  // 3) 직원별로 줄 만들기
  order.forEach(function (id) {
    if (wantEmp && id !== wantEmp) { return; }
    var acc = map[id];
    var dates = Object.keys(acc.days).sort();
    // 기록이 하나도 없는 직원은 표에서 뺀다 — 단, 그 직원을 콕 집어 요청했으면 빈 표로라도 넣어 준다
    if (!dates.length && id !== wantEmp) { return; }
    var days = [];
    var tot = { daysWorked: 0, closedDays: 0, minutes: 0, hours: 0,
      nightMinutes: 0, nightHours: 0, nightDays: 0,
      openDays: 0, offlineDays: 0, orphanDays: 0, longDays: 0, anomalyDays: 0 };
    var longMin = Number(CFG.LONG_SHIFT_MIN || 720);
    dates.forEach(function (date) {
      var d = acc.days[date];
      var notes = [], issues = [];
      if (d.offline) { notes.push('補記(オフライン)'); issues.push('offline'); }
      if (d.open) { notes.push('未退勤'); issues.push('open'); }
      if (d.orphanOut) { notes.push('退勤のみ'); issues.push('orphan'); }
      if (d.shifts > 1) { notes.push('複数回'); issues.push('multi'); }
      if (d.shifts === 0 && d.punches > 0) { notes.push('打刻のみ'); issues.push('punchOnly'); }
      if (d.in && d.out && d.out <= d.in) { notes.push('翌日'); issues.push('nextDay'); }
      // v1.6: 12시간 이상은 '長時間' — 사실 표시일 뿐, 잔업·유급 같은 규정 계산은 하지 않는다
      var isLong = (d.minutes >= longMin);
      if (isLong) { notes.push('長時間'); issues.push('long'); }
      days.push({
        date: date, in: d.in, out: d.out,
        minutes: d.minutes,
        hours: Math.round(d.minutes / 60 * 100) / 100,
        nightMinutes: d.night,
        nightHours: Math.round(d.night / 60 * 100) / 100,
        shifts: d.shifts, punches: d.punches,
        note: notes.join(' / '),
        issues: issues
      });
      tot.daysWorked++;
      if (d.minutes > 0) { tot.closedDays++; }
      tot.minutes += d.minutes;
      if (d.night > 0) { tot.nightMinutes += d.night; tot.nightDays++; }
      if (d.open) { tot.openDays++; }
      if (d.offline) { tot.offlineDays++; }
      if (d.orphanOut) { tot.orphanDays++; }
      if (isLong) { tot.longDays++; }
      if (d.open || d.orphanOut || isLong) { tot.anomalyDays++; }
    });
    tot.hours = Math.round(tot.minutes / 60 * 100) / 100;
    tot.nightHours = Math.round(tot.nightMinutes / 60 * 100) / 100;
    out.employees.push({ id: id, name: acc.name, days: days, totals: tot });
    out.totals.employees++;
    out.totals.daysWorked += tot.daysWorked;
    out.totals.closedDays += tot.closedDays;
    out.totals.minutes += tot.minutes;
    out.totals.nightMinutes += tot.nightMinutes;
    out.totals.nightDays += tot.nightDays;
    out.totals.openDays += tot.openDays;
    out.totals.offlineDays += tot.offlineDays;
    out.totals.orphanDays += tot.orphanDays;
    out.totals.longDays += tot.longDays;
    out.totals.anomalyDays += tot.anomalyDays;
  });
  out.totals.hours = Math.round(out.totals.minutes / 60 * 100) / 100;
  out.totals.nightHours = Math.round(out.totals.nightMinutes / 60 * 100) / 100;
  return out;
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

/* ------------------------------------------------------------------
 * v1.6 — 관리자 근태 보정 (순수 함수 · 시트 없이 테스트)
 *   빠진 출근·퇴근을 넣거나 시각을 고칠 때, 근무집계의 어느 줄을 어떻게 바꿀지 '계획'만 세운다.
 *   실제 시트 쓰기는 correctApi_ 가 한다.
 * ------------------------------------------------------------------ */

/** '2026-12-15 09:00' / '2026-12-15T09:00' / 초 포함 → 분 단위 문자열. 틀리면 '' */
function parseTimeInput_(v) {
  var s = String(v == null ? '' : v).trim().replace('T', ' ');
  var m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) { return ''; }
  var y = +m[1], mo = +m[2], da = +m[3], hh = +m[4], mi = +m[5];
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || hh > 23 || mi > 59) { return ''; }
  var norm = y + '-' + p2_(mo) + '-' + p2_(da) + ' ' + p2_(hh) + ':' + p2_(mi);
  var ms = parseJst_(norm);
  if (!isFinite(ms)) { return ''; }
  if (formatJst_(ms) !== norm) { return ''; }        // 2026-02-31 같은 없는 날짜
  return norm;
}

/**
 * 보정 계획 — workRows(근무집계 데이터 행)에서 그 직원·그 날짜 줄을 찾아
 * 출근(D)/퇴근(E) 중 하나를 바꾸고, 둘 다 있으면 근무시간(분/시간)을 다시 계산한다.
 *   · 출근 보정: 출근이 비어 있는 줄(퇴근만 있던 줄)을 우선 채우고, 없으면 그 날 마지막 줄을 고친다.
 *   · 퇴근 보정: 열려 있는 줄(출근 있고 퇴근 빈 줄)을 우선 마감하고, 없으면 그 날 마지막 줄을 고친다.
 *   · 그 날 줄이 아예 없으면 새 줄을 만든다(빠진 打刻 추가).
 * 요청(req): { empId, kind:'출근'|'퇴근', time:'YYYY-MM-DD HH:mm', name } (name은 새 줄에 쓸 이름)
 * 반환: { ok, code, message, action:'update'|'append', rowIndex, sheetRow, values, row,
 *         empId, name, kind, timeJst, workDate, minutes, hours, warnings }
 */
function planCorrection_(workRows, req) {
  req = req || {};
  var empId = String(req.empId == null ? '' : req.empId).trim();
  var kind = String(req.kind == null ? '' : req.kind).trim();
  var timeJst = parseTimeInput_(req.time);
  var out = {
    ok: false, code: 'BAD_INPUT', message: '', action: '', rowIndex: -1, sheetRow: -1,
    values: null, row: null, empId: empId, name: String(req.name == null ? '' : req.name).trim(),
    kind: kind, timeJst: timeJst, workDate: '', minutes: null, hours: null, warnings: []
  };
  if (!empId) { out.message = '사번을 확인하세요.'; return out; }
  if (kind !== '출근' && kind !== '퇴근') { out.message = '구분은 출근 또는 퇴근이어야 합니다.'; return out; }
  if (!timeJst) { out.message = '시각은 2026-12-15 09:00 형식으로 넣어 주세요.'; return out; }

  var date = timeJst.slice(0, 10);
  var rows = workRows || [];
  var sameEmp = function (r) { return String((r || [])[1] == null ? '' : (r || [])[1]).trim() === empId; };
  var sameDay = function (r) { return cellToJstString_((r || [])[0]).slice(0, 10) === date; };
  var inOf = function (r) { return cellToJstString_((r || [])[3]); };
  var outOf = function (r) { return cellToJstString_((r || [])[4]); };

  var idx = -1;
  var i;
  if (kind === '출근') {
    for (i = rows.length - 1; i >= 0; i--) {                       // 퇴근만 있던 줄을 먼저 채운다
      if (sameEmp(rows[i]) && sameDay(rows[i]) && !inOf(rows[i])) { idx = i; break; }
    }
  } else {
    for (i = rows.length - 1; i >= 0; i--) {                       // 열린 줄을 먼저 마감한다
      if (sameEmp(rows[i]) && sameDay(rows[i]) && inOf(rows[i]) && !outOf(rows[i])) { idx = i; break; }
    }
  }
  if (idx < 0) {
    for (i = rows.length - 1; i >= 0; i--) {
      if (sameEmp(rows[i]) && sameDay(rows[i])) { idx = i; break; }
    }
  }

  var d = '', e = '';
  if (idx >= 0) {
    var r = rows[idx] || [];
    d = inOf(r);
    e = outOf(r);
    if (!out.name) { out.name = String(r[2] == null ? '' : r[2]).trim(); }
  }
  if (kind === '출근') { d = timeJst; } else { e = timeJst; }

  var dur = (d && e) ? workDuration_(d, e) : null;
  if (d && e && !dur) { out.warnings.push('퇴근이 출근보다 빠르거나 같습니다 — 근무시간은 비워 두었습니다.'); }
  out.minutes = dur ? dur.minutes : null;
  out.hours = dur ? dur.hours : null;
  out.workDate = (d || e || timeJst).slice(0, 10);

  if (idx >= 0) {
    out.ok = true;
    out.code = 'OK';
    out.action = 'update';
    out.rowIndex = idx;
    out.sheetRow = idx + 2;                                        // 머리글 1행 + 데이터 시작 2행
    out.values = [d, e, dur ? dur.minutes : '', dur ? dur.hours : ''];
  } else {
    out.ok = true;
    out.code = 'OK';
    out.action = 'append';
    out.row = [
      out.workDate, empId, out.name, d, e,
      dur ? dur.minutes : '', dur ? dur.hours : '',
      yearOfJst_(out.workDate), monthOfJst_(out.workDate)
    ];
  }
  return out;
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
  var nowJst = formatJst_(now);

  // v1.4: 오프라인 큐가 보낸 打刻 — 태블릿이 적어 둔 '찍은 시각'(offlineAt)을 쓴다.
  //       허용 창(과거 3일·미래 10분)을 벗어나면 서버 시각으로 기록하고 warnings 로 알린다.
  var offReq = String(payload.offlineAt == null ? '' : payload.offlineAt).trim();
  var off = parseOfflineAt_(offReq, nowMs, cfg);
  var offline = !!off.ok;
  var timeJst = offline ? off.timeJst : nowJst;
  var punchMs = offline ? off.ms : nowMs;

  var token = parseQrPayload_(payload.qr || payload.token || '');
  if (!token) { return fail_('BAD_QR', 'QR을 읽을 수 없습니다.'); }

  // v1.9: 단말 전용 키 — 서버에 KIOSK_KEY 가 있을 때만 검사한다(없으면 예전과 똑같이 통과).
  //   QR 카드를 집에서 찍어도 회사 태블릿이 아니면 서버가 거부한다.
  var needKiosk = String((cfg && cfg.KIOSK_KEY) || '').trim();
  if (needKiosk && !kioskKeyOk_(needKiosk, payload.kioskKey)) {
    return fail_('BAD_KIOSK', '이 단말에서는 打刻할 수 없습니다. (단말 키 불일치 — 관리자에게 문의)');
  }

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

  if (isDuplicate_(last, timeJst, punchMs, cfg.DUP_WINDOW_SEC)) {
    return {
      ok: true, duplicate: true, code: 'DUPLICATE', name: emp.name,
      kind: String(last.kind || ''), timeJst: String(last.timeStr || timeJst),
      mailSent: false, message: '이미 기록되어 있습니다.'
    };
  }

  var kind = decideKind_(last && last.kind);
  var warnings = [];

  if (offReq && !offline) {
    warnings.push('offline: ' + String(off.reason || 'invalid') + ' → 서버 시각으로 기록');
  }
  if (offline && last && isFinite(Number(last.ms)) && punchMs < Number(last.ms)) {
    // 큐가 늦게 풀리면서 순서가 뒤바뀐 경우 — 기록은 남기되 관리자가 확인할 수 있게 알린다
    warnings.push('offline: 순서가 뒤바뀐 기록입니다(확인 필요)');
  }

  // v1.2: 打刻로그는 4열만. device·photo·ip 는 받아도 저장하지 않는다.
  var rec = {
    timeJst: timeJst,
    id: emp.id,
    name: emp.name,
    kind: kind
  };
  if (offline) { rec.offline = true; rec.sentJst = nowJst; }     // realCtx_ 의 appendLog_ 가 셀 메모로 남긴다
  var logRow = 0;
  try {
    if (ctx.appendLog_) { logRow = Number(ctx.appendLog_(rec)) || 0; }   // v1.7: 줄 번호 → logId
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

  // v1.3: 새 달·새 해가 시작되어 '월별 합계'·'연도별 합계'에 그 기간 줄이 없으면 만들어 둔다.
  // (실패해도 打刻 자체는 성공 — 다음 새로고침에서 다시 만들어진다)
  try {
    if (ctx.ensurePeriods_) { ctx.ensurePeriods_(rec.timeJst); }
  } catch (ePeriod) {
    warnings.push('period: ' + ePeriod);
  }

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
    offline: offline, offlineReason: (offReq && !offline) ? String(off.reason || '') : '',
    logId: logRow ? ('L' + logRow) : '', logRow: logRow,          // v1.7: 직전 타각 취소용
    undoable: !!(logRow && !offline), undoWindowSec: Number(cfg.UNDO_WINDOW_SEC || 60),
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
    } else if (action === 'today') {
      out = todayApi_(p);
    } else if (action === 'monthly') {
      out = monthlyApi_(p);
    } else if (action === 'correct') {
      // 쓰기 동작 — GET 으로는 받지 않는다. 키 검증은 correctApi_ 안에서 한다.
      out = withLock_(function () { return correctApi_(p); });
    } else if (action === 'undoPunch') {
      // v1.7: 직전 타각 취소 — 태블릿이 방금 찍은 打刻을 본인 토큰으로 되돌린다.
      out = withLock_(function () { return undoPunchApi_(p); });
    } else if (action === 'lockMonth') {
      // v1.7: 월 마감 잠금(締め処理) — 관리자 키 필요
      out = withLock_(function () { return lockMonthApi_(p); });
    } else if (action === 'unlockMonth') {
      // v1.7: 마감 잠금 해제 — 관리자 키 필요
      out = withLock_(function () { return unlockMonthApi_(p); });
    } else if (action === 'setDayStatus') {
      // v1.8: 하루 근태 구분(年休·欠勤 등) 저장 — 관리자 키 필요
      out = withLock_(function () { return setDayStatusApi_(p); });
    } else if (action === 'setEmpMeta') {
      // v1.9: 직원별 급여 조건 저장 — 관리자 키 필요
      out = withLock_(function () { return setEmpMetaApi_(p); });
    } else if (action === 'setKioskKey') {
      // v1.9: 단말 전용 키 저장·삭제 — 관리자 키 필요
      out = withLock_(function () { return setKioskKeyApi_(p); });
    } else {
      out = fail_('UNKNOWN_ACTION', '알 수 없는 요청입니다: ' + action);
    }
  } catch (err) {
    // 태블릿은 이 응답을 받으면 큐에 녕아 두었다가 다시 보낸다(retryAfterSec)
    try { Logger.log('doPost SERVER_ERROR: ' + ((err && err.stack) || err)); } catch (eLog) {}
    out = fail_('SERVER_ERROR', '서버 오류: ' + err, { retryAfterSec: 5 });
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
    else if (action === 'today') { out = todayApi_(p); }
    else if (action === 'monthly') { out = monthlyApi_(p); }
    else if (action === 'dayStatus') { out = dayStatusApi_(p); }
    else if (action === 'empMeta') { out = empMetaApi_(p); }
    else { out = fail_('UNKNOWN_ACTION', '알 수 없는 요청입니다: ' + action); }
  } catch (err) {
    try { Logger.log('doGet SERVER_ERROR: ' + ((err && err.stack) || err)); } catch (eLog) {}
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
  if (!got) { return fail_('BUSY', '잠시 후 다시 시도해 주세요.', { retryAfterSec: 3 }); }
  try { return fn(); } finally { try { lock.releaseLock(); } catch (e2) {} }
}

function health_() {
  var out = {
    ok: true, code: 'OK', version: CFG.VERSION,
    serverTimeJst: formatJst_(new Date()), timezone: 'Asia/Tokyo',
    requirePin: !!CFG.REQUIRE_PIN, savePhoto: false,
    mailFrom: !!String(CFG.MAIL_FROM || '').trim(),
    kiosk: !!kioskKey_()          // v1.9: 단말 전용 키 검사 중인가(키 자체는 보내지 않는다)
  };
  try {
    var emp = sheet_(CFG.SHEET_EMPLOYEES);
    out.employees = Math.max(0, emp.getLastRow() - 1);
    out.logRows = Math.max(0, sheet_(CFG.SHEET_LOG).getLastRow() - 1);
    out.workRows = Math.max(0, sheet_(CFG.SHEET_WORK).getLastRow() - 1);
  } catch (e) {
    out.ok = false; out.code = 'SHEET_ERROR'; out.message = String(e);
  }
  // v1.3 탭은 없을 수도 있으므로 따로 읽는다(없으면 null — 구버전 시트에 setup 전)
  try { out.monthRows = Math.max(0, sheet_(CFG.SHEET_MONTH).getLastRow() - 1); } catch (e2) { out.monthRows = null; }
  try { out.yearRows = Math.max(0, sheet_(CFG.SHEET_YEAR).getLastRow() - 1); } catch (e3) { out.yearRows = null; }
  // v1.4: 태블릿 대기화면에 '오늘 몇 건'만 보여 주기 위한 값(이름 없음)
  try {
    var daySum = summarizeDay_(readLogTail_(400), formatJst_(new Date()).slice(0, 10), []);
    out.todayPunches = daySum.counts.punches;
    out.todayWorking = daySum.counts.working;
  } catch (e4) { out.todayPunches = null; out.todayWorking = null; }
  return out;
}

function adminKey_() {
  var k = String(CFG.ADMIN_KEY || '').trim();
  if (k) { return k; }
  try {
    return String(PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '').trim();
  } catch (e) { return ''; }
}

/** v1.9: 단말 전용 키 — CFG.KIOSK_KEY → 스크립트 속성 KIOSK_KEY → ''(=검사 안 함) */
function kioskKey_() {
  var k = String(CFG.KIOSK_KEY || '').trim();
  if (k) { return k; }
  try {
    return String(PropertiesService.getScriptProperties().getProperty('KIOSK_KEY') || '').trim();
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
  var meta = readEmpMetaAll_();      // v1.9: 급여 조건(없으면 {})
  return {
    ok: true, code: 'OK', version: CFG.VERSION,
    employees: rows.map(function (r) {
      var id = String(r[0] == null ? '' : r[0]);
      return {
        id: id, name: String(r[1] == null ? '' : r[1]),
        email: String(r[2] == null ? '' : r[2]), pin: String(r[3] == null ? '' : r[3]),
        token: String(r[4] == null ? '' : r[4]), active: isActive_(r[5]),
        meta: meta[id] || null
      };
    })
  };
}

/**
 * action=today : 그날의 직원별 출근·퇴근·상태. 관리자 키가 있어야 응답한다(이름이 들어가므로).
 *   ?action=today&key=ADMIN_KEY[&date=2026-12-15]
 * admin.html '오늘 현황' 이 이 값을 쓴다 — 누가 근무 중이고 누가 퇴근을 안 찍었는지 한눈에.
 */
function todayApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var today = String((p && p.date) || '').trim();
  if (!today) { today = formatJst_(new Date()).slice(0, 10); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) { return fail_('BAD_DATE', '날짜는 2026-12-15 형식으로 넣어 주세요.'); }
  // v1.8.1: 근무집계의 그 날 줄도 함께 본다 — 관리자 보정(시각 수정)이 화면에 바로 반영되게.
  //   근무집계를 못 읽어도(권한·탭 문제) 오늘 현황 자체는 로그만으로 보여 준다.
  var dayWork = [];
  try { dayWork = readWorkRowsForDate_(today); } catch (eWork) { dayWork = []; }
  var sum = summarizeDay_(readLogTail_(3000), today, readEmployees_(ss_()), Date.now(), dayWork);
  return {
    ok: true, code: 'OK', version: CFG.VERSION, date: sum.date,
    employees: sum.employees, counts: sum.counts,
    serverTimeJst: formatJst_(new Date())
  };
}

/**
 * action=monthly : 한 달치(마감 기간) 직원별 일자별 출근·퇴근·근무시간·심야와 월 합계 (v1.5 · v1.7)
 *   ?action=monthly&key=ADMIN_KEY&month=2026-12[&empId=E001][&closingDay=20]
 *   closingDay: 0(말일, 기본) · 10 · 15 · 20 · 25 — 기간이 두 달에 걸칠 수 있다(전월 21일~당월 20일)
 * admin.html '월별 마감표' 탭이 이 값으로 月次出勤簿(A4)를 그린다.
 * 읽기만 한다 — 시트를 바꾸지 않는다. (잠금 여부도 함께 알려 준다)
 */
function monthlyApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var raw = String((p && p.month) || '').trim();
  var month = raw ? parseMonth_(raw) : formatJst_(new Date()).slice(0, 7);
  if (!month) { return fail_('BAD_MONTH', '연월은 2026-12 형식으로 넣어 주세요.'); }
  var empId = String((p && p.empId) || '').trim();
  var cd = normalizeClosingDay_((p && p.closingDay) != null ? p.closingDay : CFG.DEFAULT_CLOSING_DAY);
  var rep = buildMonthlyReport_(month, readWorkRows_(), readLogRowsWithNotes_(5000), readEmployees_(ss_()), empId, cd);
  var lock = lockOfPeriod_(rep.month, rep.closingDay);
  // v1.8: 그 기간의 일별 근태 구분(年休·欠勤 등)도 함께 준다 — admin 이 요약표를 그릴 때 쓴다
  var dayStatuses = {};
  if (rep.period) {
    try { dayStatuses = readDayStatusesForPeriod_(rep.period.startDate, rep.period.endDate); } catch (eDs) { dayStatuses = {}; }
  }
  return {
    ok: true, code: 'OK', version: CFG.VERSION,
    month: rep.month, closingDay: rep.closingDay, period: rep.period,
    generatedJst: formatJst_(new Date()),
    locked: !!lock, lockedAt: lock ? String(lock.lockedAt || '') : '',
    dayStatuses: dayStatuses,
    employees: rep.employees, totals: rep.totals
  };
}

/**
 * action=correct : 관리자 근태 보정 (v1.6 · POST 전용 · 관리자 키 필요)
 *   body { action:'correct', key, empId, kind:'출근'|'퇴근', time:'2026-12-15 18:30', memo }
 *   1) 근무집계의 그 직원·그 날짜 줄의 출근/퇴근 시각을 고친다(그 날 줄이 없으면 새 줄).
 *   2) 둘 다 있으면 근무시간(분/시간)을 다시 계산한다.
 *   3) 打刻로그에 보정 기록을 1줄 더하고 '일시' 칸 메모에 이유·기록 시각을 남긴다(원래 打刻은 지우지 않는다).
 *   4) 새 달·새 해면 기간별 합계 줄을 만든다 — 합계는 수식이라 근무집계가 고쳐지면 바로 따라온다.
 */
function correctApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var empId = String((p && (p.empId || p.id)) || '').trim();
  if (!empId) { return fail_('BAD_EMP', '사번을 확인하세요.'); }
  var emp = null;
  try {
    var er = readEmployeeRows_() || [];
    for (var i = 0; i < er.length; i++) {
      var row = er[i] || [];
      if (String(row[0] == null ? '' : row[0]).trim() === empId) {
        emp = { id: empId, name: String(row[1] == null ? '' : row[1]).trim() };
        break;
      }
    }
  } catch (eEmp) { emp = null; }
  if (!emp) { return fail_('UNKNOWN_EMP', '직원 명부에 없는 사번입니다: ' + empId); }

  var plan = planCorrection_(readWorkRows_(), { empId: empId, kind: p && p.kind, time: p && p.time, name: emp.name });
  if (!plan.ok) { return fail_(plan.code, plan.message); }

  // v1.7: 마감 확정(잠금)된 기간은 고칠 수 없다 — 해제하면 다시 고칠 수 있다
  var lk = lockForDate_(plan.timeJst);
  if (lk) {
    return fail_('MONTH_LOCKED',
      '마감 확정된 기간이라 보정할 수 없습니다. (' + periodLabelJa_(lk.month, lk.closingDay) + ')' +
      ' — 관리자 화면에서 「마감 해제」를 한 뒤 보정하세요.',
      { lockedPeriod: { month: lk.month, closingDay: lk.closingDay, startDate: lk.startDate, endDate: lk.endDate } });
  }

  var sh = sheet_(CFG.SHEET_WORK);
  // readWorkRows_ 는 최근 20000줄부터 읽는다 — 그 시작 행을 더해야 실제 시트 행번호가 된다
  if (plan.action === 'update') { plan.sheetRow = plan.rowIndex + Math.max(2, sh.getLastRow() - 20000 + 1); }
  try {
    if (plan.action === 'append') {
      sh.appendRow(plan.row);
      plan.sheetRow = sh.getLastRow();
    } else {
      sh.getRange(plan.sheetRow, 4, 1, 4).setValues([plan.values]);
    }
  } catch (eWork) {
    return fail_('SAVE_FAILED', '근무집계 저장에 실패했습니다: ' + eWork);
  }

  // v1.9.4: 그 줄의 휴게(분)·실근무(분)도 지금 설정(날짜별 보정 > 직원 기본 휴게)으로 다시 적는다
  var breakWarn = '';
  try {
    var cb = (plan.minutes == null) ? { brk: '', net: '' } : breakForWork_(empId, plan.workDate, plan.minutes);
    sh.getRange(plan.sheetRow, WORK_COL_BREAK, 1, 2).setValues([[cb.brk, cb.net]]);
  } catch (eBrk) { breakWarn = 'break: ' + eBrk; }

  // 打刻로그 — 보정했다는 사실을 남긴다 (원래 打刻 줄은 지우지 않는다)
  var memo = String((p && (p.memo || p.reason)) || '').trim().slice(0, 120);
  var noteText = '관리자 보정 — ' + (memo || '이유 미기재') + ' (기록 ' + formatJst_(new Date()) + ')';
  var logSaved = false;
  try {
    var logSh = sheet_(CFG.SHEET_LOG);
    logSh.appendRow([plan.timeJst, empId, plan.name || emp.name, plan.kind]);
    try { logSh.getRange(logSh.getLastRow(), 1).setNote(noteText); } catch (eNote) {}
    logSaved = true;
  } catch (eLog) { /* 로그를 못 남겨도 근무집계 보정은 살린다 */ }

  var warnings = plan.warnings.slice();
  if (breakWarn) { warnings.push(breakWarn); }
  if (!logSaved) { warnings.push('log: 打刻로그에 보정 기록을 남기지 못했습니다.'); }
  try { ensurePeriodRows_(plan.timeJst); } catch (ePeriod) { warnings.push('period: ' + ePeriod); }

  return {
    ok: true, code: 'OK', corrected: true, version: CFG.VERSION,
    empId: empId, name: plan.name || emp.name, kind: plan.kind, timeJst: plan.timeJst,
    workDate: plan.workDate, action: plan.action, sheetRow: plan.sheetRow,
    workMinutes: plan.minutes, hours: plan.hours, memo: memo, logSaved: logSaved,
    warnings: warnings, message: (plan.name || emp.name) + ' ' + plan.timeJst + ' ' + plan.kind + ' 보정'
  };
}

/* ------------------------------------------------------------------
 * v1.7 — 월 마감 잠금(締め処理)
 *   마감을 확정한 기간의 날짜는 action=correct 로 고칠 수 없다(해제하면 다시 고칠 수 있다).
 *   저장: 스크립트 속성  lock:<YYYY-MM>_<closingDay>  = {month,closingDay,startDate,endDate,lockedAt}
 *          + lockIndex = 그 키들의 배열(목록을 읽기 위한 색인)
 *   기간 키는 지윤 님이 말한 'YYYY-MM_closingDay' 규칙 그대로다.
 * ------------------------------------------------------------------ */

var LOCK_PREFIX_ = 'lock:';
var LOCK_INDEX_KEY_ = 'lockIndex';

/** '2026-12' + 20 → 'lock:2026-12_20' */
function lockKeyOf_(month, closingDay) {
  return LOCK_PREFIX_ + parseMonth_(month) + '_' + normalizeClosingDay_(closingDay);
}

/** 잠긴 기간들 — [{month, closingDay, startDate, endDate, lockedAt}] (읽기 실패는 빈 배열) */
function listLocks_() {
  var out = [];
  try {
    var sp = PropertiesService.getScriptProperties();
    var keys = [];
    try { keys = JSON.parse(String(sp.getProperty(LOCK_INDEX_KEY_) || '[]')) || []; } catch (eK) { keys = []; }
    for (var i = 0; i < keys.length; i++) {
      var raw = sp.getProperty(String(keys[i]));
      if (!raw) { continue; }
      try {
        var o = JSON.parse(raw);
        if (o && o.startDate && o.endDate) { out.push(o); }
      } catch (eP) { /* 깨진 값은 건너뛴다 */ }
    }
  } catch (e) { out = []; }
  return out;
}

/** 그 날짜가 잠긴 기간에 들어 있는가 → 기간 객체 또는 null. locks 를 주면 그것으로만 본다(순수 테스트용) */
function lockForDate_(dateStr, locks) {
  var d = String(dateStr == null ? '' : dateStr).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { return null; }
  var list = locks || listLocks_();
  for (var i = 0; i < list.length; i++) {
    var o = list[i] || {};
    if (o.startDate && o.endDate && o.startDate <= d && d <= o.endDate) { return o; }
  }
  return null;
}

/** 그 달·그 마감일의 잠금 기록 (정확히 같은 기간만) */
function lockOfPeriod_(month, closingDay, locks) {
  var m = parseMonth_(month);
  if (!m) { return null; }
  var cd = normalizeClosingDay_(closingDay);
  var list = locks || listLocks_();
  for (var i = 0; i < list.length; i++) {
    var o = list[i] || {};
    if (o.month === m && normalizeClosingDay_(o.closingDay) === cd) { return o; }
  }
  return null;
}

/** 기간을 잠근다 → 기록 객체 (저장 실패면 null) */
function lockPeriod_(month, closingDay) {
  var per = closingPeriod_(month, closingDay);
  if (!per) { return null; }
  var key = lockKeyOf_(per.month, per.closingDay);
  var rec = {
    month: per.month, closingDay: per.closingDay,
    startDate: per.startDate, endDate: per.endDate,
    lockedAt: formatJst_(new Date())
  };
  try {
    var sp = PropertiesService.getScriptProperties();
    sp.setProperty(key, JSON.stringify(rec));
    var keys = [];
    try { keys = JSON.parse(String(sp.getProperty(LOCK_INDEX_KEY_) || '[]')) || []; } catch (eK) { keys = []; }
    if (keys.indexOf(key) < 0) { keys.push(key); }
    sp.setProperty(LOCK_INDEX_KEY_, JSON.stringify(keys));
  } catch (e) { return null; }
  return rec;
}

/** 잠금을 해제한다 → 해제한 기간 (저장 실패면 null) */
function unlockPeriod_(month, closingDay) {
  var per = closingPeriod_(month, closingDay);
  if (!per) { return null; }
  var key = lockKeyOf_(per.month, per.closingDay);
  try {
    var sp = PropertiesService.getScriptProperties();
    sp.deleteProperty(key);
    var keys = [];
    try { keys = JSON.parse(String(sp.getProperty(LOCK_INDEX_KEY_) || '[]')) || []; } catch (eK) { keys = []; }
    var keep = keys.filter(function (k) { return String(k) !== key; });
    sp.setProperty(LOCK_INDEX_KEY_, JSON.stringify(keep));
  } catch (e) { return null; }
  return { month: per.month, closingDay: per.closingDay, startDate: per.startDate, endDate: per.endDate };
}

/**
 * action=lockMonth : 이 기간을 마감 확정으로 잠근다 (관리자 키 · POST)
 *   body { action:'lockMonth', key, month:'2026-12', closingDay:20 }
 */
function lockMonthApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var month = parseMonth_((p && p.month) || '');
  if (!month) { return fail_('BAD_MONTH', '연월은 2026-12 형식으로 넣어 주세요.'); }
  var cd = normalizeClosingDay_(p && p.closingDay);
  var rec = lockPeriod_(month, cd);
  if (!rec) { return fail_('LOCK_FAILED', '마감 잠금을 저장하지 못했습니다.'); }
  return {
    ok: true, code: 'OK', version: CFG.VERSION, locked: true,
    month: rec.month, closingDay: rec.closingDay, startDate: rec.startDate, endDate: rec.endDate,
    lockedAt: rec.lockedAt, periodLabel: periodLabelJa_(rec.month, rec.closingDay),
    message: periodLabelJa_(rec.month, rec.closingDay) + ' 마감 확정 — 이 기간은 보정이 잠깁니다.'
  };
}

/**
 * action=unlockMonth : 마감 잠금을 해제한다 (관리자 키 · POST) — 해제하면 다시 보정할 수 있다.
 */
function unlockMonthApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var month = parseMonth_((p && p.month) || '');
  if (!month) { return fail_('BAD_MONTH', '연월은 2026-12 형식으로 넣어 주세요.'); }
  var cd = normalizeClosingDay_(p && p.closingDay);
  var rec = unlockPeriod_(month, cd);
  if (!rec) { return fail_('LOCK_FAILED', '마감 잠금을 해제하지 못했습니다.'); }
  return {
    ok: true, code: 'OK', version: CFG.VERSION, locked: false,
    month: rec.month, closingDay: rec.closingDay, startDate: rec.startDate, endDate: rec.endDate,
    periodLabel: periodLabelJa_(rec.month, rec.closingDay),
    message: periodLabelJa_(rec.month, rec.closingDay) + ' 마감 잠금을 해제했습니다.'
  };
}

/**
 * action=undoPunch : 직전 打刻 취소(誤打刻取消) — v1.7 (POST · 본인 QR 토큰)
 *   body { action:'undoPunch', qr:'PKL:<토큰>'[, logId:'L42'][, memo] }
 *   · 본인 토큰이 맞고, 그 打刻이 UNDO_WINDOW_SEC(기본 60초) 안이어야 한다.
 *   · 打刻로그 줄은 지우지 않고 구분을 '출근(취소)' 로 바꾸고 D칸에 메모를 남긴다(기록 보존).
 *   · 근무집계는 되돌린다 — 출근 취소=열린 줄 비우기, 퇴근 취소=퇴근·근무시간 비우기.
 *     이미 다른 打刻이 붙은 줄은 건드리지 않는다(workRollback:'kept').
 */
/* ============================================================
 * 3-B. 일별 근태 구분 (v1.8) — 年休·半休·欠勤·特休·特無·遅早·外出
 *   시트 탭을 늘리지 않는다(6탭 구조 유지 · setup() 재실행 불필요).
 *   스크립트 속성에만 적는다:
 *     dayst:<YYYY-MM> = {"E001|2026-12-15":{"status":"年休","lateEarlyMin":0,"outingMin":0,"memo":""}}
 *     daystIndex      = ['dayst:2026-12', …]  (목록용 색인)
 *   하루에 한 상태만. ''(빈값) = '기록대로'. 기록이 비면 그 키를 지운다.
 * ============================================================ */

var DAY_STATUSES_ = ['', '出勤', '年休', '半休', '欠勤', '特休', '特無'];
var DAYSTAT_PREFIX_ = 'dayst:';
var DAYSTAT_INDEX_ = 'daystIndex';
var DAY_STATUS_PAID_DAYS_ = { '年休': 1, '半休': 0.5, '特休': 1 };
var DAY_STATUS_ALIAS_ = { '출근': '出勤', '연차': '年休', '반차': '半休', '결근': '欠勤', '특휴': '特休', '특무': '特無', '무급': '特無' };

/** 어떤 표기든 7가지 중 하나로. 모르는 값은 '' (기록대로) */
function normalizeDayStatus_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) { return ''; }
  for (var i = 0; i < DAY_STATUSES_.length; i++) {
    if (DAY_STATUSES_[i] === s) { return s; }
  }
  return DAY_STATUS_ALIAS_[s] || '';
}

/** 근태 구분 한 줄 — { status, lateEarlyMin, outingMin, breakMinutes, memo }
 *  breakMinutes: v1.9.2 — 그 날만 적용할 휴게시간(분). null = 자동(직원 기본 휴게). 0 = 그 날은 차감 없음.
 */
function normalizeDayRecord_(o) {
  // v1.9.2: 아주 옛 값이 문자열('年休')로만 저장돼 있어도 받아 준다
  if (typeof o === 'string') { o = { status: o }; }
  o = o || {};
  var le = Math.round(Number(o.lateEarlyMin));
  if (!isFinite(le) || le < 0) { le = 0; }
  if (le > 1440) { le = 1440; }
  var out = Math.round(Number(o.outingMin));
  if (!isFinite(out) || out < 0) { out = 0; }
  if (out > 1440) { out = 1440; }
  return {
    status: normalizeDayStatus_(o.status),
    lateEarlyMin: le,
    outingMin: out,
    breakMinutes: normalizeBreakOverride_(o.breakMinutes),
    memo: String(o.memo == null ? '' : o.memo).replace(/[\r\n|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  };
}

/** 날짜별 휴게 보정값 — 숫자면 그 값(0 포함), 빈값·음수·글자는 null(= 자동). 0~1440분 */
function normalizeBreakOverride_(v) {
  if (v == null || String(v).trim() === '') { return null; }
  var n = Math.round(Number(v));
  if (!isFinite(n) || n < 0) { return null; }
  return n > 1440 ? 1440 : n;
}

/** 직원별 기본 휴게시간(분) — 0~240, 비었거나 이상하면 60 */
function normalizeBreakMinutes_(v) {
  if (v == null || String(v).trim() === '') { return 60; }
  var n = Math.round(Number(v));
  if (!isFinite(n) || n < 0 || n > 240) { return 60; }
  return n;
}

/** 휴게 차감 모드 — 'none' 'b45' 'b60' 'legal' 'emp'. 빈 값·모르는 값은 CFG.BREAK_MODE(기본 'emp') */
var BREAK_MODES_ = ['none', 'b45', 'b60', 'legal', 'emp'];
var BREAK_MODE_ALIAS_ = { fixed60: 'emp', fixed: 'emp', custom: 'emp', peremp: 'emp', empdefault: 'emp' };
function normalizeBreakMode_(v) {
  var dflt = (BREAK_MODES_.indexOf(String(CFG.BREAK_MODE || '').trim().toLowerCase()) >= 0) ? String(CFG.BREAK_MODE).trim().toLowerCase() : 'emp';
  var s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) { return dflt; }
  if (BREAK_MODES_.indexOf(s) >= 0) { return s; }
  return BREAK_MODE_ALIAS_[s] || dflt;
}

/**
 * v1.9.4: 그 날 차감할 휴게(분) — 화면(qr-tc-core.js breakMinutesFor)과 **같은 규칙** (순수 함수).
 *   breakMinutesFor_(540, 'emp', 60)      → 60   (6시간 초과 → 직원 기본 60분)
 *   breakMinutesFor_(420, 'emp', 30)      → 30   (문경아 님 같은 30분 직원)
 *   breakMinutesFor_(300, 'emp', 60)      → 0    (6시간 이하 — 필요하면 날짜별 보정으로)
 *   breakMinutesFor_(540, 'emp', 60, 0)   → 0    (그 날 보정 0분이 우선)
 *   breakMinutesFor_(540, 'none', 60, 90) → 90   (보정이 있으면 모드와 상관없이 그 값)
 *   breakMinutesFor_(30, 'none', 60, 90)  → 30   (보정이 근무보다 크면 실근무 0까지만)
 */
function breakMinutesFor_(workedMin, mode, empBreakMin, overrideBreakMin) {
  var w = Number(workedMin) || 0;
  if (w < 0) { w = 0; }
  var ov = normalizeBreakOverride_(overrideBreakMin);
  if (ov != null) { return ov > w ? Math.round(w) : ov; }
  if (mode == null || mode === '') { return 0; }        // 모드를 주지 않은 옛 호출 = 차감 없음
  var m = normalizeBreakMode_(mode);
  if (m === 'b45') { return w > 360 ? 45 : 0; }
  if (m === 'b60') { return w > 480 ? 60 : 0; }
  if (m === 'legal') { return w > 480 ? 60 : (w > 360 ? 45 : 0); }
  if (m === 'emp') { return w > 360 ? normalizeBreakMinutes_(empBreakMin) : 0; }
  return 0;
}

/** v1.9.4: 실근무(분) = 근무시간(분) − 휴게(분). 근무시간이 없으면 '' (순수) */
function netWorkMinutes_(workedMin, brk) {
  if (workedMin == null || String(workedMin).trim() === '') { return ''; }
  var w = Number(workedMin);
  if (!isFinite(w) || w < 0) { return ''; }
  var b = Math.round(Number(brk));
  if (!isFinite(b) || b < 0) { b = 0; }
  return Math.max(0, Math.round(w) - b);
}

function isBlankDayRecord_(r) {
  return !r || (!r.status && !r.lateEarlyMin && !r.outingMin && !r.memo && r.breakMinutes == null);
}

/** 'YYYY-MM-DD' → {y,m,d} (없는 날짜면 null) — 순수 */
function dayInfoParts_(date) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date == null ? '' : date).trim());
  if (!m) { return null; }
  var y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth_(y, mo)) { return null; }
  return { y: y, m: mo, d: d };
}

/** 저장 키 — 'E001|2026-12-15'. 형식이 틀리면 '' */
function dayStatusKey_(empId, date) {
  var id = String(empId == null ? '' : empId).trim();
  var d = String(date == null ? '' : date).trim().slice(0, 10);
  if (!id) { return ''; }
  if (!dayInfoParts_(d)) { return ''; }
  return id + '|' + d;
}

/** 아무 모양의 map → { '사번|날짜': record } (빈 값은 버린다) */
function normalizeDayStatusMap_(obj) {
  var out = {};
  if (!obj || typeof obj !== 'object') { return out; }
  Object.keys(obj).forEach(function (k) {
    var m = /^([^|]+)\|(\d{4}-\d{2}-\d{2})$/.exec(String(k == null ? '' : k).trim());
    if (!m) { return; }
    var key = dayStatusKey_(m[1], m[2]);
    if (!key) { return; }
    var rec = normalizeDayRecord_(obj[k]);
    if (isBlankDayRecord_(rec)) { return; }
    out[key] = rec;
  });
  return out;
}

/** 두 map 합치기 — over 가 이긴다 */
function mergeDayStatusMap_(base, over) {
  var out = normalizeDayStatusMap_(base);
  var add = normalizeDayStatusMap_(over);
  Object.keys(add).forEach(function (k) { out[k] = add[k]; });
  return out;
}

/** '2026-12-15' → '2026-12' */
function dayStatusMonthOf_(date) {
  var p = dayInfoParts_(date);
  return p ? (p.y + '-' + p2_(p.m)) : '';
}

function dayStatKeyFor_(month) {
  var mm = parseMonth_(month);
  return mm ? (DAYSTAT_PREFIX_ + mm) : '';
}

/** 그 달의 근태 구분 map (없거나 깨져 있으면 {}) */
function readDayStatusesOfMonth_(month) {
  var key = dayStatKeyFor_(month);
  if (!key) { return {}; }
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(key);
    if (!raw) { return {}; }
    return normalizeDayStatusMap_(JSON.parse(raw));
  } catch (e) { return {}; }
}

/** 마감 기간(두 달에 걸칠 수 있다)의 근태 구분 map */
function readDayStatusesForPeriod_(startDate, endDate) {
  var out = {};
  var sp = dayInfoParts_(startDate), ep = dayInfoParts_(endDate);
  if (!sp || !ep) { return out; }
  var y = sp.y, mo = sp.m;
  // v1.9: 최대 14개월까지(연차 1년 치 + 여유). 예전엔 4개월이었다.
  for (var i = 0; i < 14; i++) {
    var mm = (mo < 10 ? '0' : '') + mo;
    var part = readDayStatusesOfMonth_(y + '-' + mm);
    Object.keys(part).forEach(function (k) {
      var d = k.slice(k.indexOf('|') + 1);
      if (d >= startDate && d <= endDate) { out[k] = part[k]; }
    });
    if (y === ep.y && mo === ep.m) { break; }
    mo++;
    if (mo > 12) { mo = 1; y++; }
  }
  return out;
}

function dayStatIndex_(sp) {
  try {
    var list = JSON.parse(String(sp.getProperty(DAYSTAT_INDEX_) || '[]')) || [];
    return list.filter(function (k) { return typeof k === 'string'; });
  } catch (e) { return []; }
}

/**
 * 하루 근태 구분을 저장한다 (그 달 map 에 merge). 빈 기록이면 키를 지운다.
 * 반환: { ok, key, month, record } / 실패면 { ok:false, code, message }
 */
function writeDayStatus_(empId, date, rec) {
  var key = dayStatusKey_(empId, date);
  if (!key) { return { ok: false, code: 'BAD_DATE' }; }
  var month = dayStatusMonthOf_(date);
  var statKey = dayStatKeyFor_(month);
  if (!statKey) { return { ok: false, code: 'BAD_DATE' }; }
  var record = normalizeDayRecord_(rec);
  try {
    var sp = PropertiesService.getScriptProperties();
    var map = readDayStatusesOfMonth_(month);
    if (isBlankDayRecord_(record)) { delete map[key]; } else { map[key] = record; }
    sp.setProperty(statKey, JSON.stringify(map));
    var idx = dayStatIndex_(sp);
    if (idx.indexOf(statKey) < 0) { idx.push(statKey); }
    sp.setProperty(DAYSTAT_INDEX_, JSON.stringify(idx));
  } catch (e) { return { ok: false, code: 'SAVE_FAILED', message: String(e) }; }
  return { ok: true, key: key, month: month, record: record };
}

/**
 * action=dayStatus : 그 달(마감 기간)의 근태 구분 map (관리자 키 · 읽기)
 *   ?action=dayStatus&key=ADMIN_KEY&month=2026-12[&closingDay=20][&empId=E001]
 */
function dayStatusApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var month = parseMonth_((p && p.month) || formatJst_(new Date()).slice(0, 7));
  var fromRaw = String((p && (p.from || p.startDate)) || '').trim().slice(0, 10);
  var toRaw = String((p && (p.to || p.endDate)) || '').trim().slice(0, 10);
  if (fromRaw || toRaw) {
    // v1.9: 기간 범위 읽기 — 연차 사용일수(年休·半休)를 1년 치에서 세기 위한 것
    if (!dayInfoParts_(fromRaw) || !dayInfoParts_(toRaw)) {
      return fail_('BAD_DATE', 'from·to 는 2026-12-15 형식으로 넣어 주세요.');
    }
    if (fromRaw > toRaw) { return fail_('BAD_DATE', 'from 이 to 보다 늦습니다.'); }
    var rangeMap = readDayStatusesForPeriod_(fromRaw, toRaw);
    var rangeEmp = String((p && (p.empId || p.id)) || '').trim();
    if (rangeEmp) {
      var onlyRange = {};
      Object.keys(rangeMap).forEach(function (k) { if (k.indexOf(rangeEmp + '|') === 0) { onlyRange[k] = rangeMap[k]; } });
      rangeMap = onlyRange;
    }
    return {
      ok: true, code: 'OK', version: CFG.VERSION,
      from: fromRaw, to: toRaw, dayStatuses: rangeMap, count: Object.keys(rangeMap).length
    };
  }
  if (!month) { return fail_('BAD_MONTH', '연월은 2026-12 형식으로 넣어 주세요.'); }
  var cd = normalizeClosingDay_((p && p.closingDay) != null ? p.closingDay : CFG.DEFAULT_CLOSING_DAY);
  var per = closingPeriod_(month, cd);
  var map = per ? readDayStatusesForPeriod_(per.startDate, per.endDate) : readDayStatusesOfMonth_(month);
  var empId = String((p && p.empId) || '').trim();
  if (empId) {
    var only = {};
    Object.keys(map).forEach(function (k) { if (k.indexOf(empId + '|') === 0) { only[k] = map[k]; } });
    map = only;
  }
  return {
    ok: true, code: 'OK', version: CFG.VERSION,
    month: month, closingDay: cd, dayStatuses: map, count: Object.keys(map).length
  };
}

/**
 * action=setDayStatus : 하루 근태 구분 저장 (관리자 키 · POST)
 *   body { action:'setDayStatus', key, empId:'E001', date:'2026-12-15',
 *          status:'年休'|'半休'|'欠勤'|'特休'|'特無'|'出勤'|'', lateEarlyMin, outingMin, breakMinutes, memo }
 *   status '' + 분·메모 없음 = 그 날 기록 지우기('기록대로').
 *   breakMinutes 는 그 날만 적용할 휴게시간(분) — 빈값/null 이면 '자동'(직원 기본), 0 은 '차감 없음'.
 */
function setDayStatusApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var empId = String((p && (p.empId || p.id)) || '').trim();
  var date = String((p && p.date) || '').trim().slice(0, 10);
  if (!empId) { return fail_('BAD_EMP', '사번을 확인하세요.'); }
  if (!dayInfoParts_(date)) { return fail_('BAD_DATE', '날짜는 2026-12-15 형식으로 넣어 주세요.'); }
  var rawStatus = String((p && p.status) == null ? '' : p.status).trim();
  var status = normalizeDayStatus_(rawStatus);
  if (rawStatus && !status) { return fail_('BAD_STATUS', '근태 구분은 出勤·年休·半休·欠勤·特休·特無 중 하나입니다.'); }
  var w = writeDayStatus_(empId, date, {
    status: status,
    lateEarlyMin: p && p.lateEarlyMin,
    outingMin: p && p.outingMin,
    breakMinutes: p && p.breakMinutes,
    memo: p && p.memo
  });
  if (!w.ok) { return fail_(w.code || 'SAVE_FAILED', '근태 구분을 저장하지 못했습니다.'); }
  // v1.9.4: 그 날 근무집계 줄의 휴게(분)·실근무(분)를 새 보정값으로 다시 적는다
  var workRowsFixed = 0;
  try { resetBreakEnv_(); workRowsFixed = recalcWorkBreaks_({ empId: empId, date: date }); } catch (eBrk) { workRowsFixed = -1; }
  var breakText = (w.record.breakMinutes == null) ? '' : (' · 휴게 ' + w.record.breakMinutes + '분');
  return {
    ok: true, code: 'OK', version: CFG.VERSION,
    empId: empId, date: date, dayStatus: w.record, cleared: isBlankDayRecord_(w.record),
    workRowsFixed: Math.max(0, workRowsFixed),
    message: '근태 구분을 저장했습니다 — ' + date + ' ' + (w.record.status || '기록대로') + breakText +
      (workRowsFixed > 0 ? (' (근무집계 휴게·실근무 ' + workRowsFixed + '줄 갱신)') : '')
  };
}

/* ------------------------------------------------------------------
 * v1.9 — 직원별 급여 조건(給与条件) — 스크립트 속성 empmeta
 *   empmeta = { "E001": { hireDate, payType, baseSalary, hourlyWage,
 *                          monthlyScheduledHours, commuteNonTax, commuteTax, weeklyDays, defaultBreakMinutes }, … }
 *   시트 탭을 늘리 지 않는다(6탭 구조·setup() 재실행 불필요).
 *   급여명세서·법정 연차 계산은 화면(admin.html · qr-tc-core.js)이 이 값으로 한다.
 * ------------------------------------------------------------------ */

var EMPMETA_KEY_ = 'empmeta';
var PAY_TYPES_ = ['monthly', 'hourly'];

function money0_(v) {
  var n = Math.round(Number(v));
  if (!isFinite(n) || n < 0) { return 0; }
  return n;
}

/** 'YYYY-MM-DD' 만 (형식·달력 확인). 아니면 '' */
function cleanDateStr_(v) {
  var s = String(v == null ? '' : v).trim().slice(0, 10);
  return dayInfoParts_(s) ? s : '';
}

/** 직원별 급여 조건 정리 — 화면(qr-tc-core.js)의 normalizeEmpMeta 와 같은 모양 */
function normalizeEmpMeta_(o) {
  o = o || {};
  var base = money0_(o.baseSalary);
  var wage = money0_(o.hourlyWage);
  var pt = String(o.payType == null ? '' : o.payType).trim().toLowerCase();
  if (PAY_TYPES_.indexOf(pt) < 0) { pt = (base > 0 && wage <= 0) ? 'monthly' : 'hourly'; }
  var hours = Number(o.monthlyScheduledHours);
  if (!isFinite(hours) || hours <= 0 || hours > 400) { hours = 160; }
  hours = Math.round(hours * 100) / 100;
  var wd = Math.round(Number(o.weeklyDays));
  if (!isFinite(wd) || wd <= 0 || wd > 7) { wd = 5; }
  return {
    hireDate: cleanDateStr_(o.hireDate),
    payType: pt,
    baseSalary: base,
    hourlyWage: wage,
    monthlyScheduledHours: hours,
    commuteNonTax: money0_(o.commuteNonTax),
    commuteTax: money0_(o.commuteTax),
    weeklyDays: wd,
    defaultBreakMinutes: normalizeBreakMinutes_(o.defaultBreakMinutes)   // v1.9.2: 직원별 기본 휴게(0~240분)
  };
}

/** empmeta 전체 (없거나 깨져 있으면 {}) */
function readEmpMetaAll_() {
  try {
    var raw = PropertiesService.getScriptProperties().getProperty(EMPMETA_KEY_);
    if (!raw) { return {}; }
    var obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object') { return {}; }
    var out = {};
    Object.keys(obj).forEach(function (id) {
      var k = String(id == null ? '' : id).trim();
      if (!k) { return; }
      out[k] = normalizeEmpMeta_(obj[id]);
    });
    return out;
  } catch (e) { return {}; }
}

/** 한 직원의 급여 조건 저장 — 반환 { ok, empId, meta } / 실패면 { ok:false, code } */
function writeEmpMeta_(empId, meta) {
  var id = String(empId == null ? '' : empId).trim();
  if (!id) { return { ok: false, code: 'BAD_EMP' }; }
  var all = readEmpMetaAll_();
  var rec = normalizeEmpMeta_(meta);
  all[id] = rec;
  try {
    PropertiesService.getScriptProperties().setProperty(EMPMETA_KEY_, JSON.stringify(all));
  } catch (e) { return { ok: false, code: 'SAVE_FAILED', message: String(e) }; }
  return { ok: true, empId: id, meta: rec };
}

/**
 * action=empMeta : 직원별 급여 조건 전부 (관리자 키 · 읽기)
 *   ?action=empMeta&key=ADMIN_KEY[&empId=E001]
 */
function empMetaApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var all = readEmpMetaAll_();
  var empId = String((p && (p.empId || p.id)) || '').trim();
  if (empId) {
    var one = {};
    if (all[empId]) { one[empId] = all[empId]; }
    all = one;
  }
  return {
    ok: true, code: 'OK', version: CFG.VERSION,
    meta: all, count: Object.keys(all).length
  };
}

/**
 * action=setEmpMeta : 한 직원의 급여 조건 저장 (관리자 키 · POST)
 *   body { action:'setEmpMeta', key, empId:'E001', hireDate:'2020-04-01', payType:'monthly',
 *          baseSalary:220000, hourlyWage:0, monthlyScheduledHours:160,
 *          commuteNonTax:10000, commuteTax:0, weeklyDays:5 }
 *   meta 객체로 한번에 보내도 된다(meta:{…}).
 */
function setEmpMetaApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var empId = String((p && (p.empId || p.id)) || '').trim();
  if (!empId) { return fail_('BAD_EMP', '사번을 확인하세요.'); }
  var src = (p && p.meta && typeof p.meta === 'object') ? p.meta : p;
  var hireRaw = String((src && src.hireDate) == null ? '' : src.hireDate).trim();
  if (hireRaw && !cleanDateStr_(hireRaw)) {
    return fail_('BAD_DATE', '입사일은 2020-04-01 형식으로 넣어 주세요.');
  }
  var w = writeEmpMeta_(empId, src);
  if (!w.ok) { return fail_(w.code || 'SAVE_FAILED', '급여 조건을 저장하지 못했습니다.'); }
  // v1.9.4: 기본 휴게시간이 바뀌었을 수 있으니 그 직원 근무집계 줄의 휴게(분)·실근무(분)를 다시 계산한다
  var workRowsFixed = 0;
  try { resetBreakEnv_(); workRowsFixed = recalcWorkBreaks_({ empId: empId }); } catch (eBrk) { workRowsFixed = -1; }
  return {
    ok: true, code: 'OK', version: CFG.VERSION, empId: empId, meta: w.meta,
    workRowsFixed: Math.max(0, workRowsFixed),
    message: empId + ' 급여 조건을 저장했습니다.' +
      (workRowsFixed > 0 ? (' (근무집계 휴게·실근무 ' + workRowsFixed + '줄 갱신)') : '')
  };
}

/**
 * action=setKioskKey : 단말 전용 키 저장·삭제 (관리자 키 · POST)
 *   body { action:'setKioskKey', key:ADMIN_KEY, kioskKey:'…' }  — 빈 값이면 검사를 끈다(삭제).
 */
function setKioskKeyApi_(p) {
  var need = adminKey_();
  if (!need) { return fail_('NO_ADMIN_KEY', '서버에 ADMIN_KEY가 설정되지 않았습니다.'); }
  if (String((p && p.key) || '') !== need) { return fail_('FORBIDDEN', '관리자 키가 맞지 않습니다.'); }
  var v = String((p && (p.kioskKey || p.kk)) || '').trim();
  if (v && !/^[A-Za-z0-9_-]{8,64}$/.test(v)) {
    return fail_('BAD_KIOSK_KEY', '단말 키는 영문·숫자 8~64자입니다.');
  }
  try {
    var sp = PropertiesService.getScriptProperties();
    if (v) { sp.setProperty('KIOSK_KEY', v); } else { sp.deleteProperty('KIOSK_KEY'); }
  } catch (e) { return fail_('SAVE_FAILED', '단말 키를 저장하지 못했습니다: ' + e); }
  return {
    ok: true, code: 'OK', version: CFG.VERSION, kiosk: !!v, kioskKeySet: !!v,
    message: v ? '단말 키를 저장했습니다. (이제 그 키가 없는 打刻은 거부됩니다)' : '단말 키 검사를 생했습니다.'
  };
}

function undoPunchApi_(p) {
  var token = parseQrPayload_((p && (p.qr || p.token)) || '');
  if (!token) { return fail_('BAD_QR', 'QR을 읽을 수 없습니다.'); }
  var emp = null;
  try { emp = employeeFromRows_(readEmployeeRows_(), token); } catch (eEmp) { emp = null; }
  if (!emp) { return fail_('UNKNOWN_QR', '등록되지 않은 QR입니다.'); }

  var target = null;
  var logId = String((p && p.logId) || '').trim();
  try {
    if (/^L\d+$/.test(logId)) { target = readLogRow_(+logId.slice(1)); }
    else { target = readLogRow_(lastLogRowNumber_()); }
  } catch (eRead) { return fail_('SHEET_ERROR', '打刻로그를 읽지 못했습니다: ' + eRead); }
  if (!target) { return fail_('NO_PUNCH', '취소할 打刻이 없습니다.'); }
  if (String(target.id) !== String(emp.id)) { return fail_('FORBIDDEN', '다른 직원의 打刻은 취소할 수 없습니다.'); }
  if (isCanceledKind_(target.kind)) { return fail_('ALREADY_CANCELED', '이미 취소된 打刻입니다.'); }

  var tMs = parseJst_(target.timeJst);
  var ageMs = isFinite(tMs) ? (Date.now() - tMs) : -1;
  var windowSec = Number(CFG.UNDO_WINDOW_SEC || 60);
  if (!(ageMs >= -60000 && ageMs <= windowSec * 1000)) {
    return fail_('TOO_LATE', '취소할 수 있는 시간(' + windowSec + '초)이 지났습니다. 관리자 보정을 이용하세요.');
  }

  var kind = String(target.kind).trim();
  var memo = String((p && (p.memo || p.reason)) || '').trim().slice(0, 60);
  try {
    var logSh = sheet_(CFG.SHEET_LOG);
    logSh.getRange(target.row, 4).setValue(kind + '(취소)');
    try {
      logSh.getRange(target.row, 4).setNote('誤打刻取消 — ' + formatJst_(new Date()) + ' 취소' + (memo ? ' (' + memo + ')' : ''));
    } catch (eNote) { /* 메모를 못 남겨도 구분은 바뀐다 */ }
  } catch (eWrite) {
    return fail_('SAVE_FAILED', '打刻로그를 고지지 못했습니다: ' + eWrite);
  }

  var rollback = 'none';
  var warnings = [];
  try { rollback = undoWork_(emp.id, kind, target.timeJst); }
  catch (eWork) { rollback = 'none'; warnings.push('work: ' + eWork); }
  if (rollback === 'kept') { warnings.push('그 줄에 다른 打刻이 붙어 있어 근무집계는 그대로 두었습니다.'); }

  return {
    ok: true, code: 'OK', canceled: true, version: CFG.VERSION,
    logId: 'L' + target.row, logRow: target.row,
    empId: emp.id, name: target.name || emp.name,
    kind: kind, timeJst: target.timeJst, workRollback: rollback, warnings: warnings,
    message: (target.name || emp.name) + ' ' + String(target.timeJst).slice(11, 16) + ' ' + kind + ' 취소'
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

/**
 * 打刻로그 최근 n줄 + '일시' 칸의 셀 메모(오프라인 補記 표시용, v1.5).
 * 메모가 있는 줄은 5번째 값으로 메모 문자열이 붙는다. 메모를 못 읽으면 4개 값만.
 */
function readLogRowsWithNotes_(n) {
  var sh = sheet_(CFG.SHEET_LOG);
  var last = sh.getLastRow();
  if (last < 2) { return []; }
  var start = Math.max(2, last - (n || 3000) + 1);
  var rng = sh.getRange(start, 1, last - start + 1, LOG_HEADER.length);
  var vals = rng.getValues();
  var notes = [];
  try { notes = rng.getNotes(); } catch (e) { notes = []; }
  for (var i = 0; i < vals.length; i++) {
    var nt = notes[i] && notes[i][0];
    if (nt) { vals[i].push(String(nt)); }
  }
  return vals;
}

/** 근무집계 전체(기본 최근 20000줄까지) — 월별 마감표용 (v1.5) · v1.8.1: n 으로 읽는 줄 수를 줄일 수 있다 */
function readWorkRows_(n) {
  var sh = sheet_(CFG.SHEET_WORK);
  var last = sh.getLastRow();
  if (last < 2) { return []; }
  var take = Number(n) > 0 ? Math.floor(Number(n)) : 20000;
  var start = Math.max(2, last - take + 1);
  return sh.getRange(start, 1, last - start + 1, WORK_HEADER.length).getValues();
}

/**
 * 근무집계에서 특정 근무일(YYYY-MM-DD)의 줄만 — action=today 가 보정된 시각을 읽을 때 쓴다 (v1.8.1)
 *   근무집계는 근무일 순서로 아래에 쌓이므로 최근 n줄(기본 1000줄)에서 찾으면 충분하다.
 *   (보정으로 나중에 생긴 지난 날짜 줄도 맨 아래에 붙으므로 이 범위에 들어온다)
 */
function readWorkRowsForDate_(dateStr, n) {
  var day = String(dateStr == null ? '' : dateStr).trim();
  if (!day) { return []; }
  var rows = readWorkRows_(Number(n) > 0 ? n : 1000);
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    if (cellToJstString_((rows[i] || [])[0]).slice(0, 10) === day) { out.push(rows[i]); }
  }
  return out;
}

/**
 * v1.9.4 — 근무집계의 휴게 계산에 쓰는 설정 (한 번의 실행 동안만 캐시).
 *   emp  : 사번 → 직원 기본 휴게(분) — empmeta.defaultBreakMinutes, 없으면 CFG.BREAK_MINUTES
 *   day  : '연월' → { '사번|날짜': 보정분 } — dayst:<연월> 에서 그 달만 읽어 둔다
 */
var _breakEnv_ = null;
function breakEnv_() {
  if (_breakEnv_) { return _breakEnv_; }
  var emp = {};
  var all = readEmpMetaAll_();
  Object.keys(all).forEach(function (id) {
    emp[id] = normalizeBreakMinutes_(all[id] && all[id].defaultBreakMinutes);
  });
  _breakEnv_ = { mode: normalizeBreakMode_(CFG.BREAK_MODE), emp: emp, day: {} };
  return _breakEnv_;
}

/** v1.9.4: 그 직원·그 날의 휴게 보정값 (dayst:<연월> — 없으면 null = 자동) */
function breakOverrideOf_(empId, dateStr) {
  var env = breakEnv_();
  var month = dayStatusMonthOf_(dateStr);
  var key = dayStatusKey_(empId, dateStr);
  if (!month || !key) { return null; }
  if (!env.day[month]) {
    var map = readDayStatusesOfMonth_(month);
    var flat = {};
    Object.keys(map).forEach(function (k) { flat[k] = map[k].breakMinutes; });
    env.day[month] = flat;
  }
  var v = env.day[month][key];
  return (v == null) ? null : v;
}

/** v1.9.4: 근무집계 한 줄의 휴게(분)·실근무(분) — { brk, net, override } */
function breakForWork_(empId, dateStr, workedMin) {
  var env = breakEnv_();
  var id = String(empId == null ? '' : empId).trim();
  var empMin = env.emp[id];
  var ov = breakOverrideOf_(id, dateStr);
  var brk = breakMinutesFor_(workedMin, env.mode, empMin, ov);
  return { brk: brk, net: netWorkMinutes_(workedMin, brk), override: ov };
}

/** v1.9.4: 설정(휴게 모드·직원 기본·날짜 보정)이 바뀌면 캐시를 버려 다음 계산이 새 값을 읽게 한다 */
function resetBreakEnv_() { _breakEnv_ = null; }

/**
 * v1.9.4: 근무집계의 휴게(분)·실근무(분)를 다시 계산해 적는다.
 *   opts = { empId:'E001', date:'2026-12-15' } — 둘 다 없으면 전체 줄.
 *   근무시간(분)이 빈 줄(미퇴근·출근만)은 둘 다 빈칸으로 둔다.
 * 반환: 바뀐 줄 수 (0이면 쓰지 않는다)
 */
function recalcWorkBreaks_(opts) {
  opts = opts || {};
  var onlyEmp = String(opts.empId == null ? '' : opts.empId).trim();
  var onlyDate = String(opts.date == null ? '' : opts.date).trim().slice(0, 10);
  var sh = sheet_(CFG.SHEET_WORK);
  var last = sh.getLastRow();
  if (last < 2) { return 0; }
  var vals = sh.getRange(2, 1, last - 1, WORK_HEADER.length).getValues();
  var out = [], changed = 0;
  for (var i = 0; i < vals.length; i++) {
    var r = vals[i] || [];
    var id = String(r[1] == null ? '' : r[1]).trim();
    var day = cellToJstString_(r[0]).slice(0, 10);
    var keepB = (r[WORK_COL_BREAK - 1] == null) ? '' : r[WORK_COL_BREAK - 1];
    var keepN = (r[WORK_COL_NET - 1] == null) ? '' : r[WORK_COL_NET - 1];
    if (!id || !day || (onlyEmp && id !== onlyEmp) || (onlyDate && day !== onlyDate)) { out.push([keepB, keepN]); continue; }
    var worked = durationTextToMinutes_(r[5]);
    var brk = '', net = '';
    if (worked != null) {
      var b = breakForWork_(id, day, worked);
      brk = b.brk; net = b.net;
    }
    if (String(keepB) !== String(brk) || String(keepN) !== String(net)) { changed++; }
    out.push([brk, net]);
  }
  if (changed) { sh.getRange(2, WORK_COL_BREAK, out.length, 2).setValues(out); }
  return changed;
}

/** 그 직원의 가장 마지막 로그 (아래에서 위로) — 취소된 줄은 건너뛴다(v1.7) */
function lastPunchFor_(empId) {
  var rows = readLogTail_(400);
  var want = String(empId == null ? '' : empId).trim();
  for (var i = rows.length - 1; i >= 0; i--) {
    var r = rows[i] || [];
    if (String(r[1] == null ? '' : r[1]).trim() !== want) { continue; }
    if (isCanceledKind_(r[3])) { continue; }
    var tstr = cellToJstString_(r[0]);
    return { ms: cellToMs_(r[0], tstr), timeStr: tstr, kind: String(r[3] == null ? '' : r[3]).trim() };
  }
  return null;
}

/** 打刻로그 마지막 줄 번호 (데이터가 없으면 0) */
function lastLogRowNumber_() {
  var sh = sheet_(CFG.SHEET_LOG);
  var last = sh.getLastRow();
  return last >= 2 ? last : 0;
}

/** 打刻로그 한 줄 읽기 → { row, timeJst, id, name, kind } | null */
function readLogRow_(row) {
  var rn = Number(row);
  if (!(rn >= 2)) { return null; }
  var sh = sheet_(CFG.SHEET_LOG);
  if (rn > sh.getLastRow()) { return null; }
  var v = sh.getRange(rn, 1, 1, LOG_HEADER.length).getValues()[0] || [];
  return {
    row: rn,
    timeJst: cellToJstString_(v[0]),
    id: String(v[1] == null ? '' : v[1]).trim(),
    name: String(v[2] == null ? '' : v[2]).trim(),
    kind: String(v[3] == null ? '' : v[3]).trim()
  };
}

/**
 * 직전 타각 취소의 근무집계 되돌리기 (v1.7) — 순수하게 시트만 본다.
 *   출근 취소: 그 시각에 열린 줄을 통째로 비운다(퇴근이 이미 있으면 건드리지 않고 'kept').
 *   퇴근 취소: 그 시각으로 마감된 줄의 퇴근·근무시간을 비워 다시 '근무 중'으로 되돌린다.
 *              출근도 없던 줄(짝 없는 퇴근)이면 그 줄을 통째로 비운다.
 * 반환: 'removed' | 'reopened' | 'kept' | 'none'
 */
function undoWork_(empId, kind, timeJst) {
  var sh = sheet_(CFG.SHEET_WORK);
  var last = sh.getLastRow();
  if (last < 2) { return 'none'; }
  var start = Math.max(2, last - 2000);
  var vals = sh.getRange(start, 1, last - start + 1, WORK_HEADER.length).getValues();
  var want = String(empId == null ? '' : empId).trim();
  var t = String(timeJst == null ? '' : timeJst).trim();
  var blank = [];
  for (var b = 0; b < WORK_HEADER.length; b++) { blank.push(''); }
  for (var i = vals.length - 1; i >= 0; i--) {
    var r = vals[i] || [];
    if (String(r[1] == null ? '' : r[1]).trim() !== want) { continue; }
    var row = start + i;
    var inStr = cellToJstString_(r[3]);
    var outStr = cellToJstString_(r[4]);
    if (kind === '출근' && inStr === t) {
      if (outStr) { return 'kept'; }                 // 이미 퇴근까지 적힌 줄 — 손대지 않는다
      sh.getRange(row, 1, 1, WORK_HEADER.length).setValues([blank]);
      return 'removed';
    }
    if (kind === '퇴근' && outStr === t) {
      if (!inStr) {
        sh.getRange(row, 1, 1, WORK_HEADER.length).setValues([blank]);
        return 'removed';
      }
      sh.getRange(row, 5, 1, 3).setValues([['', '', '']]);
      sh.getRange(row, WORK_COL_BREAK, 1, 2).setValues([['', '']]);   // v1.9.4: 휴게·실근무도 지운다
      return 'reopened';
    }
  }
  return 'none';
}

/** 打刻로그 1행 (v1.2: 4열 고정). v1.4: 오프라인 補記로 들어온 줄은 '일시' 칸에 셀 메모를 남긴다.
 *  v1.7: 쓴 줄 번호를 돌려준다(태블릿의 직전 타각 취소용 logId). */
function appendLog_(rec) {
  var sh = sheet_(CFG.SHEET_LOG);
  sh.appendRow([rec.timeJst, rec.id, rec.name, rec.kind]);
  var row = sh.getLastRow();
  if (rec && rec.offline) {
    try {
      sh.getRange(row, 1).setNote(
        '오프라인 補記 — 태블릿이 적어 둔 시각입니다. 서버 수신 ' + String(rec.sentJst || formatJst_(new Date()))
      );
    } catch (eNote) { /* 메모를 못 남겨도 기록 자체는 그대로 */ }
  }
  return row;
}

/** 근무집계: 출근 줄 열기 (v1.3: 연도·연월도 함께 적는다) */
function appendShift_(rec) {
  sheet_(CFG.SHEET_WORK).appendRow([
    shiftDate_(rec.timeJst), rec.id, rec.name, rec.timeJst, '', '', '',
    yearOfJst_(rec.timeJst), monthOfJst_(rec.timeJst)
  ]);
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
      // v1.9.4: 휴게 보정은 '근무일'(A열 — 야간근무는 출근한 날)로 찾는다
      var workDay = cellToJstString_(r[0]).slice(0, 10) || shiftDate_(rec.timeJst);
      sh.getRange(row, 5, 1, 3).setValues([[rec.timeJst, d ? d.minutes : '', d ? d.hours : '']]);
      // v1.9.4: 그 줄의 휴게(분)·실근무(분)도 같이 적는다(날짜별 보정·직원 기본 휴게 지금 설정으로)
      var b = d ? breakForWork_(rec.id, workDay, d.minutes) : null;
      sh.getRange(row, WORK_COL_BREAK, 1, 2).setValues([[b ? b.brk : '', b ? b.net : '']]);
      return { matched: true, row: row, minutes: d ? d.minutes : null, hours: d ? d.hours : null };
    }
  }
  sh.appendRow([shiftDate_(rec.timeJst), rec.id, rec.name, '', rec.timeJst, '', '',
    rec.timeJst ? yearOfJst_(rec.timeJst) : '', rec.timeJst ? monthOfJst_(rec.timeJst) : '']);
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
  // v1.9: CFG.KIOSK_KEY 가 비어 있으면 스크립트 속성 KIOSK_KEY 를 쓴다(설정하면 단말 키 검사).
  var cfg = {};
  for (var k in CFG) { if (CFG.hasOwnProperty(k)) { cfg[k] = CFG[k]; } }
  cfg.KIOSK_KEY = kioskKey_();
  return {
    rows: readEmployeeRows_(),
    now: new Date(),
    cfg: cfg,
    lastPunch_: lastPunchFor_,
    appendLog_: appendLog_,
    appendShift_: appendShift_,
    closeShift_: closeShift_,
    notify_: sendMail_,
    getPinState_: getPinState_,
    setPinState_: setPinState_,
    ensurePeriods_: ensurePeriodRows_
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
  work.getRange('H2:I').setNumberFormat('@');       // 연도·연월 글자 그대로 (v1.3)
  work.getRange('J2:K').setNumberFormat('0');       // 휴게(분)·실근무(분) 정수 (v1.9.4)
  work.setFrozenRows(1);
  var periodFilled = (work.getLastRow() > 1) ? migrateWorkPeriods_(work) : 0;   // v1.3: 연도·연월 빈칸 채우기
  resetBreakEnv_();
  var breakFilled = (work.getLastRow() > 1) ? recalcWorkBreaks_({}) : 0;         // v1.9.4: 휴게(분)·실근무(분) 채우기

  // --- 직원별 합계 탭 (v1.2 신규, 수식) ---
  var totalRows = syncTotals_(ss);
  // --- 월별·연도별 합계 탭 (v1.3 신규, 수식) ---
  var monthRows = syncPeriodTotals_(ss, 'month');
  var yearRows = syncPeriodTotals_(ss, 'year');

  var msg = '준비 완료. 직원 ' + Math.max(0, emp.getLastRow() - 1) + '명, 로그 ' + Math.max(0, log.getLastRow() - 1) +
    '행, 근무집계 ' + Math.max(0, work.getLastRow() - 1) + '행, 합계 ' + totalRows + '명, 월별 ' + monthRows +
    '줄, 연도별 ' + yearRows + '줄.' +
    (migrated ? ' (打刻로그를 4열로 정리했습니다)' : '') +
    (workConverted ? ' (근무집계 근무시간 ' + workConverted + '줄을 분 단위로 바꿨습니다)' : '') +
    (periodFilled ? ' (근무집계 연도·연월 ' + periodFilled + '줄을 채웠습니다)' : '') +
    (breakFilled ? ' (근무집계 휴게·실근무 ' + breakFilled + '줄을 채웠습니다)' : '');
  Logger.log(msg);
  return msg;
}

/**
 * v1.9.4 fix: 근무집계 탭의 1행 머리글을 지금 스펙(WORK_HEADER 11열)으로 맞춘다.
 *   v1.9.2까지의 9열 시트에서 setup() 없이 "합계 새로고침"만 실행해도
 *   J1='휴게(분)', K1='실근무(분)' 제목이 생기게 한다. 데이터 줄은 건드리지 않는다.
 * 반환: 머리글을 새로 채웠으면 true (이미 맞으면 false)
 */
function ensureWorkHeader_(ss) {
  var sh = (ss || ss_()).getSheetByName(CFG.SHEET_WORK);
  if (!sh) { return false; }
  var head = sh.getRange(1, 1, 1, WORK_HEADER.length).getValues()[0] || [];
  var same = true;
  for (var i = 0; i < WORK_HEADER.length; i++) {
    var cell = String(head[i] == null ? '' : head[i]).trim();
    if (cell !== WORK_HEADER[i]) { same = false; break; }
  }
  if (!same) { sh.getRange(1, 1, 1, WORK_HEADER.length).setValues([WORK_HEADER]); }
  sh.getRange(1, 1, 1, WORK_HEADER.length).setFontWeight('bold').setBackground('#eeeeee');
  sh.getRange('J2:K').setNumberFormat('0');     // 휴게(분)·실근무(분) 정수
  sh.setFrozenRows(1);
  return !same;
}

/**
 * 합계 탭을 전부 다시 맞춘다 — 직원별 합계 · 월별 합계 · 연도별 합계 (수식).
 * 직원을 새로 추가하거나 근무집계를 손으로 고친 뒤 이 함수를 한 번 실행하면 된다.
 */
function refreshTotals() {
  var ss = ss_();
  // v1.9.4 fix: 합계를 맞추기 전에 근무집계 1행 머리글이 비어 있으면 먼저 채운다
  var h = false;
  try { h = ensureWorkHeader_(ss); } catch (eH) { h = false; }
  // v1.9.4: 근무집계의 휴게(분)·실근무(분)도 지금 설정으로 다시 계산한다
  resetBreakEnv_();
  var b = 0;
  try { b = recalcWorkBreaks_({}); } catch (eB) { b = -1; }
  var n = syncTotals_(ss);
  var m = syncPeriodTotals_(ss, 'month');
  var y = syncPeriodTotals_(ss, 'year');
  var msg = '합계 ' + n + '명, 월별 ' + m + '줄, 연도별 ' + y + '줄 갱신.' +
    (b > 0 ? (' 근무집계 휴게·실근무 ' + b + '줄 다시 계산.') : '') +
    (h ? ' 근무집계 머리글 11열(휴게·실근무)을 채웠습니다.' : '');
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
      '=IF($D' + rn + '="", "", ROUND($D' + rn + ' / 60, 2))',
      '=SUMIF(' + q + '!$B:$B, $A' + rn + ', ' + q + '!$J:$J)',    // v1.9.4: 총 휴게(분)
      '=SUMIF(' + q + '!$B:$B, $A' + rn + ', ' + q + '!$K:$K)'     // v1.9.4: 총 실근무(분)
    ]);
  }
  if (values.length) {
    tot.getRange(2, 1, values.length, TOTAL_HEADER.length).setValues(values);
  }
  tot.getRange('A2:A').setNumberFormat('@');
  tot.getRange('C2:C').setNumberFormat('0');
  tot.getRange('D2:D').setNumberFormat('0');        // 총 근무시간(분)
  tot.getRange('E2:E').setNumberFormat('0.00');     // 총 근무시간(시간)
  tot.getRange('F2:G').setNumberFormat('0');        // 총 휴게(분)·총 실근무(분) (v1.9.4)
  return values.length;
}

/**
 * '월별 합계' / '연도별 합계' 탭을 근무집계 데이터에 맞춰 다시 채운다 (v1.3, 수식).
 *   kind = 'month' → 연월(2026-12) × 사번 · 'year' → 연도(2026) × 사번
 *   기간은 근무집계 '근무일'에서 뜯어(최근 달·해가 위), 직원은 명부 순서대로.
 *   숫자는 COUNTIFS/SUMIFS 수식이라 타각이 들어오면 바로 올라간다.
 * 반환: 쓴 줄 수
 */
function syncPeriodTotals_(ss, kind) {
  var isMonth = String(kind == null ? '' : kind).trim() !== 'year';
  var sheetName = isMonth ? CFG.SHEET_MONTH : CFG.SHEET_YEAR;
  var header = isMonth ? MONTH_HEADER : YEAR_HEADER;
  var periodCol = isMonth ? 'I' : 'H';                 // 근무집계 연월(I) / 연도(H)

  var sh = ss.getSheetByName(sheetName);
  if (!sh) { sh = ss.insertSheet(sheetName); }

  var work = ss.getSheetByName(CFG.SHEET_WORK);
  var rows = [];
  if (work && work.getLastRow() > 1) {
    rows = work.getRange(2, 1, work.getLastRow() - 1, WORK_HEADER.length).getValues();
  }
  var keyFn = function (r) {
    var day = cellToJstString_((r || [])[0]);         // 근무일(출근한 날짜) 기준
    return isMonth ? monthOfJst_(day) : yearOfJst_(day);
  };
  var periods = collectPeriods_(rows, keyFn);
  var emps = periodEmployees_(readEmployees_(ss), rows);

  sh.getRange(1, 1, 1, header.length).setValues([header])
    .setFontWeight('bold').setBackground('#eeeeee');
  sh.setFrozenRows(1);
  var need = periods.length * emps.length;
  if (sh.getMaxRows() < need + 1) {
    sh.insertRowsAfter(sh.getMaxRows(), need + 1 - sh.getMaxRows());
  }
  sh.getRange(2, 1, Math.max(1, sh.getMaxRows() - 1), header.length).clearContent();
  // 연월·연도·사번은 글자 그대로 — 값보다 먼저 서식을 잡아야 '2026-12' 가 날짜로 바뀌지 않는다
  sh.getRange('A2:A').setNumberFormat('@');
  sh.getRange('B2:B').setNumberFormat('@');
  sh.getRange('D2:D').setNumberFormat('0');           // 근무횟수
  sh.getRange('E2:E').setNumberFormat('0');           // 총 근무시간(분)
  sh.getRange('F2:F').setNumberFormat('0.00');        // 총 근무시간(시간)
  sh.getRange('G2:H').setNumberFormat('0');           // 총 휴게(분)·총 실근무(분) (v1.9.4)

  var values = [];
  for (var p = 0; p < periods.length; p++) {
    for (var e = 0; e < emps.length; e++) {
      var rn = values.length + 2;
      values.push([
        periods[p], emps[e].id, emps[e].name,
        periodCountFormula_(periodCol, rn),
        periodMinutesFormula_(periodCol, rn),
        periodHoursFormula_(rn),
        periodBreakFormula_(periodCol, rn),        // v1.9.4: 총 휴게(분)
        periodNetFormula_(periodCol, rn)           // v1.9.4: 총 실근무(분)
      ]);
    }
  }
  if (values.length) {
    var body = sh.getRange(2, 1, values.length, header.length);
    body.setValues(values);
  }
  return values.length;
}

/** 근무집계 '연도'·'연월'의 빈칸을 근무일에서 채운다 (손으로 고친 값은 그대로 둔다). 바꾼 줄 수 반환. */
function migrateWorkPeriods_(sh) {
  var last = sh.getLastRow();
  if (last < 2) { return 0; }
  var days = sh.getRange(2, 1, last - 1, 1).getValues();          // A=근무일
  var target = sh.getRange(2, 8, last - 1, 2);                    // H=연도, I=연월
  var cur = target.getValues();
  var out = [], changed = 0;
  for (var i = 0; i < days.length; i++) {
    var day = cellToJstString_(days[i][0]);
    var yHave = String(cur[i][0] == null ? '' : cur[i][0]).trim();
    var mHave = String(cur[i][1] == null ? '' : cur[i][1]).trim();
    var yOut = yHave || yearOfJst_(day);
    var mOut = mHave || monthOfJst_(day);
    if (yOut !== yHave || mOut !== mHave) { changed++; }
    out.push([yOut, mOut]);
  }
  if (changed) { target.setValues(out); }
  return changed;
}

/**
 * 새 달·새 해가 처음 들어왔을 때 그 기간 줄을 만들어 둔다 (v1.3).
 * 이미 그 기간 줄이 하나라도 있으면 아무것도 하지 않는다. 만든 탭 이름을 돌려준다.
 */
function ensurePeriodRows_(timeJst) {
  var m = monthOfJst_(timeJst), y = yearOfJst_(timeJst);
  if (!m || !y) { return ''; }
  var ss = ss_();
  var made = [];
  if (!periodSheetHas_(ss, CFG.SHEET_MONTH, m)) {
    syncPeriodTotals_(ss, 'month');
    made.push(CFG.SHEET_MONTH);
  }
  if (!periodSheetHas_(ss, CFG.SHEET_YEAR, y)) {
    syncPeriodTotals_(ss, 'year');
    made.push(CFG.SHEET_YEAR);
  }
  return made.join(',');
}

/** 그 탭 A열(연월·연도)에 해당 값이 들어 있는 줄이 있는지 */
function periodSheetHas_(ss, name, value) {
  var want = String(value == null ? '' : value).trim();
  if (!want) { return false; }
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) { return false; }
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) {
    var cell = vals[i][0];
    var t = (cell instanceof Date) ? monthOfJst_(cell) : String(cell == null ? '' : cell).trim();
    if (t === want) { return true; }
    if (want.length === 4 && t.slice(0, 4) === want) { return true; }   // 연도 탭에서 Date로 읽힌 경우
  }
  return false;
}

/** 직원 명부의 ['사번','이름'] 목록 */
function readEmployees_(ss) {
  var emp = ss.getSheetByName(CFG.SHEET_EMPLOYEES);
  if (!emp || emp.getLastRow() < 2) { return []; }
  return emp.getRange(2, 1, emp.getLastRow() - 1, 2).getValues();
}

/* ------------------------------------------------------------------
 * v1.6 — 전날 미퇴근자 요약 알림 (관리자가 원할 때 실행)
 *   sendMissingOutAlert() : 어제(또는 지정한 날) 근무집계에서 퇴근이 비어 있는 줄을 모아
 *     ALERT_TO(CFG.ALERT_TO 또는 스크립트 속성) 로 요약 메일을 보낸다.
 *   createMissingOutTrigger() : 매일 09:00(JST) 자동 실행을 건다. deleteMissingOutTrigger() 로 해제.
 *   시트 메뉴 'QR 출퇴근' 에서도 실행할 수 있다. 기본은 수동 — 트리거는 관리자가 원할 때만 건다.
 * ------------------------------------------------------------------ */

/** 알림 받을 주소 — CFG.ALERT_TO, 없으면 스크립트 속성 ALERT_TO */
function alertTo_() {
  var v = String(CFG.ALERT_TO || '').trim();
  if (v) { return v; }
  try { return String(PropertiesService.getScriptProperties().getProperty('ALERT_TO') || '').trim(); } catch (e) { return ''; }
}

/** 그 날 퇴근이 비어 있는 근무집계 줄 — 직원별로 묶어 { id, name, firstIn, count } 배열 (순수 함수) */
function openShiftsOf_(workRows, date) {
  var day = String(date == null ? '' : date).trim();
  var out = [], byId = {};
  var rows = workRows || [];
  if (!day) { return out; }
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i] || [];
    if (cellToJstString_(r[0]).slice(0, 10) !== day) { continue; }
    var inStr = cellToJstString_(r[3]);
    var outStr = cellToJstString_(r[4]);
    if (!inStr || outStr) { continue; }              // 출근이 없거나 이미 마감된 줄
    var id = String(r[1] == null ? '' : r[1]).trim();
    if (!id) { continue; }
    var rec = byId[id];
    if (!rec) {
      rec = byId[id] = { id: id, name: String(r[2] == null ? '' : r[2]).trim(), firstIn: inStr, count: 0 };
      out.push(rec);
    }
    rec.count++;
    if (inStr < rec.firstIn) { rec.firstIn = inStr; }
  }
  return out;
}

/**
 * 전날 미퇴근자 요약 메일. opts: { date:'2026-12-14'(없으면 어제 JST), to:'메일', dryRun:true(안 보냄) }
 * 반환: 사람이 읽는 한 줄 요약. 메일 제목·본문은 Logger 에도 남긴다.
 */
function sendMissingOutAlert(opts) {
  opts = opts || {};
  var date = String(opts.date || '').trim();
  if (!date) { date = formatJst_(new Date(Date.now() - 86400000)).slice(0, 10); }
  var parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!parsed) { return '날짜는 2026-12-14 형식으로 넣어 주세요.'; }
  var list = openShiftsOf_(readWorkRows_(), date);
  var subject = '[QR打刻] 未退勤のお知らせ（' + date + '）';
  var lines = list.map(function (f) {
    var t = String(f.firstIn || '').slice(11, 16);
    return '・' + f.name + '（' + f.id + '） 出勤 ' + t + (f.count > 1 ? ' ほか' + (f.count - 1) + '件' : '');
  });
  var body = list.length
    ? (date + ' の未退勤（退勤打刻なし）は ' + list.length + '名です。\n\n' + lines.join('\n') +
      '\n\n退勤時刻が分かっている場合は管理画面（admin.html）の「補正」で記録してください。')
    : (date + ' の未退勤者はいません。');
  Logger.log(subject + '\n' + body);

  var to = String(opts.to || alertTo_() || '').trim();
  var names = list.map(function (f) { return f.name + '(' + f.id + ')'; }).join(', ');
  if (!list.length) { return date + ' 미퇴근자 없음' + (to ? '' : ' (ALERT_TO 없음)'); }
  if (!to) { return date + ' 미퇴근 ' + list.length + '명 — 수신 주소(ALERT_TO)가 없어 메일은 보내지 않았습니다: ' + names; }
  if (opts.dryRun) { return date + ' 미퇴근 ' + list.length + '명 (미리보기 — ' + to + ' 로 보낼 예정): ' + names; }
  var sent = false, err = '';
  try { sent = !!sendMail_(to, subject, body); } catch (e) { err = String(e); sent = false; }
  return date + ' 미퇴근 ' + list.length + '명 — ' + (sent ? (to + ' 로 알림을 보냈습니다.') : ('메일 발송 실패' + (err ? ' (' + err + ')' : '')));
}

function menuMissingOut_() { toast_(sendMissingOutAlert()); }

/** 매일 09:00(JST) 미퇴근 알림 트리거 설치 (관리자가 원할 때 편집기에서 한 번 실행) */
function createMissingOutTrigger() {
  try {
    var ts = ScriptApp.getProjectTriggers() || [];
    for (var i = 0; i < ts.length; i++) {
      if (ts[i].getHandlerFunction && ts[i].getHandlerFunction() === 'menuMissingOut_') { ScriptApp.deleteTrigger(ts[i]); }
    }
    ScriptApp.newTrigger('menuMissingOut_').timeBased().atHour(9).nearMinute(0).everyDays(1).inTimezone('Asia/Tokyo').create();
    return '매일 09:00(JST) 미퇴근 알림 트리거를 설치했습니다. (해제: deleteMissingOutTrigger) — 받을 주소: ' + (alertTo_() || '(없음 — ALERT_TO 를 설정하세요)');
  } catch (e) { return '트리거 설치 실패: ' + e; }
}

function deleteMissingOutTrigger() {
  try {
    var n = 0, ts = ScriptApp.getProjectTriggers() || [];
    for (var i = 0; i < ts.length; i++) {
      if (ts[i].getHandlerFunction && ts[i].getHandlerFunction() === 'menuMissingOut_') { ScriptApp.deleteTrigger(ts[i]); n++; }
    }
    return '미퇴근 알림 트리거 ' + n + '개를 해제했습니다.';
  } catch (e) { return '트리거 해제 실패: ' + e; }
}

/* ------------------------------------------------------------------
 * 시트 메뉴·편의 트리거 (v1.3)
 * ------------------------------------------------------------------ */

/** 시트를 열면 'QR 출퇴근' 메뉴가 생긴다 */
function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('QR 출퇴근')
      .addItem('합계 새로고침 (월별·연도별 포함)', 'menuRefreshTotals_')
      .addItem('미퇴근 알림 보내기 (전날)', 'menuMissingOut_')
      .addItem('미퇴근 알림 트리거 설치 (매일 09:00)', 'createMissingOutTrigger')
      .addItem('처음 준비 (setup)', 'menuSetup_')
      .addItem('자체 점검 (selfTest)', 'menuSelfTest_')
      .addToUi();
  } catch (e) { /* 웹앱 실행·UI 없는 환경에서는 그냥 넘어간다 */ }
}

function toast_(text) {
  try { SpreadsheetApp.getActiveSpreadsheet().toast(String(text || ''), 'QR 출퇴근', 6); }
  catch (e) { Logger.log(String(text || '')); }
}

function menuRefreshTotals_() { toast_(refreshTotals()); }
function menuSetup_() { toast_(setup()); }
function menuSelfTest_() {
  var out = selfTest();
  var fails = String(out).split('\n').filter(function (l) { return l.indexOf('FAIL') === 0; });
  toast_(fails.length ? ('자체 점검 실패 ' + fails.length + '건 — 로그를 보세요') : '자체 점검 전부 OK');
}

/**
 * (편의) 관리자가 근무집계를 손으로 고쳤을 때 그 줄의 '연도'·'연월'을 다시 채운다.
 * 심플 트리거라 시트에 붙은(bound) 스크립트에서만 동작하고, 실패해도 조용히 넘어간다.
 * 합계 탭 숫자는 수식이라 이 값이 채워지면 바로 맞춰진다.
 */
function onEdit(e) {
  try {
    var r = e && e.range;
    if (!r) { return; }
    var sh = r.getSheet();
    if (!sh || sh.getName() !== CFG.SHEET_WORK) { return; }
    var row = r.getRow();
    if (row < 2) { return; }                       // 머리글
    if (r.getColumn() > 7) { return; }             // 연도·연월(H:I)을 고칠 때는 건드리지 않는다(되돌이 방지)
    var day = cellToJstString_(sh.getRange(row, 1).getValue());
    var y = yearOfJst_(day), m = monthOfJst_(day);
    if (!y || !m) { return; }
    var cur = sh.getRange(row, 8, 1, 2).getValues()[0];
    if (String(cur[0] == null ? '' : cur[0]).trim() !== y || String(cur[1] == null ? '' : cur[1]).trim() !== m) {
      sh.getRange(row, 8, 1, 2).setValues([[y, m]]);   // 같은 값을 다시 쓰지 않아 되돌이 호출을 막는다
    }
  } catch (err) { /* 편의 기능 — 실패는 무시 */ }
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

  t('설정: 버전 1.9.4', CFG.VERSION === '1.9.4');
  t('설정: 1일 소정근로 480분', CFG.WORK_MINUTES_PER_DAY === 480);
  t('설정: 휴게 자동 차감 기본 = 직원별(emp)·60분', CFG.BREAK_MODE === 'emp' && CFG.BREAK_MINUTES === 60);
  t('설정: 월 60시간 초과 기준(3600분)', CFG.MONTH60_LIMIT_MIN === 3600);
  t('설정: 직전 타각 취소 창 60초', CFG.UNDO_WINDOW_SEC === 60);
  t('설정: 심야 22:00~05:00', CFG.NIGHT_START_HOUR === 22 && CFG.NIGHT_END_HOUR === 5);
  t('설정: 마감일 기본 말일(0)', CFG.DEFAULT_CLOSING_DAY === 0);
  t('설정: 장시간 기준 12시간(720분)', CFG.LONG_SHIFT_MIN === 720);
  t('설정: 미퇴근 알림 주소 자리 있음', CFG.ALERT_TO === '' && typeof alertTo_ === 'function');
  t('설정: 오프라인 補記 허용 창(3일·10분)', CFG.OFFLINE_MAX_AGE_MIN === 4320 && CFG.OFFLINE_FUTURE_MIN === 10);
  t('설정: PIN 없이 打刻 (REQUIRE_PIN=false)', CFG.REQUIRE_PIN === false);
  t('설정: 打刻로그 4열', LOG_HEADER.length === 4 && LOG_HEADER.join(',') === '일시(JST),사번,이름,구분');
  t('설정: 근무집계 11열 · 근무시간(분) · 연도·연월 · 휴게·실근무', WORK_HEADER.length === 11 &&
    WORK_HEADER[5] === '근무시간(분)' && WORK_HEADER[7] === '연도' && WORK_HEADER[8] === '연월' &&
    WORK_HEADER[9] === '휴게(분)' && WORK_HEADER[10] === '실근무(분)');
  t('설정: 직원별 합계 7열 · 총 휴게·실근무(분)', TOTAL_HEADER.length === 7 && TOTAL_HEADER[3] === '총 근무시간(분)' &&
    TOTAL_HEADER[5] === '총 휴게(분)' && TOTAL_HEADER[6] === '총 실근무(분)');
  t('설정: 월별 합계 8열', MONTH_HEADER.join(',') === '연월,사번,이름,근무횟수,총 근무시간(분),총 근무시간(시간),총 휴게(분),총 실근무(분)');
  t('설정: 연도별 합계 8열', YEAR_HEADER.join(',') === '연도,사번,이름,근무횟수,총 근무시간(분),총 근무시간(시간),총 휴게(분),총 실근무(분)');

  // --- v1.9.4: 휴게(분)·실근무(분) 계산 (순수) — 화면(qr-tc-core.js)과 같은 규칙 ---
  t('v1.9.4 휴게: 6시간 초과 → 직원 기본 60분', breakMinutesFor_(361, 'emp', 60) === 60 && breakMinutesFor_(540, 'emp', 60) === 60);
  t('v1.9.4 휴게: 6시간 이하는 0분', breakMinutesFor_(360, 'emp', 60) === 0 && breakMinutesFor_(300, 'emp', 30) === 0);
  t('v1.9.4 휴게: 30분 직원은 30분', breakMinutesFor_(420, 'emp', 30) === 30);
  t('v1.9.4 휴게: 날짜별 보정이 우선(0분 포함)', breakMinutesFor_(540, 'none', 60, 90) === 90 && breakMinutesFor_(540, 'emp', 60, 0) === 0);
  t('v1.9.4 휴게: 보정이 근무보다 크면 근무까지만', breakMinutesFor_(30, 'none', 60, 90) === 30);
  t('v1.9.4 휴게: 차감 없음(none)·법정(legal)', breakMinutesFor_(540, 'none', 60) === 0 && breakMinutesFor_(400, 'legal', 60) === 45 && breakMinutesFor_(500, 'legal', 60) === 60);
  t('v1.9.4 실근무: 근무 − 휴게', netWorkMinutes_(540, 60) === 480 && netWorkMinutes_(420, 30) === 390 && netWorkMinutes_(30, 90) === 0);
  t('v1.9.4 실근무: 근무시간이 없으면 빈칸', netWorkMinutes_('', 60) === '' && netWorkMinutes_(null, 0) === '');
  t('설정: 기간 탭 이름', CFG.SHEET_MONTH === '월별 합계' && CFG.SHEET_YEAR === '연도별 합계');
  t('QR 파싱: PKL: 접두사 제거', parseQrPayload_('PKL:abcdef0123456789abcdef0123456789') === 'abcdef0123456789abcdef0123456789');
  t('QR 파싱: 이상한 문자열 거부', parseQrPayload_('hello world!') === '');

  // --- v1.4: 오프라인 補記 시각 ---
  var oNow = Date.UTC(2026, 11, 15, 9, 30, 0);                     // JST 2026-12-15 18:30
  var oOk = parseOfflineAt_('2026-12-15 17:55', oNow, CFG);
  t('오프라인 시각: 35분 전은 받아들임', oOk.ok === true && oOk.timeJst === '2026-12-15 17:55', JSON.stringify(oOk));
  t('오프라인 시각: 초가 있어도 분 단위로', parseOfflineAt_('2026-12-15 17:55:42', oNow, CFG).timeJst === '2026-12-15 17:55');
  t('오프라인 시각: 3일 넘게 지난 값은 거부(too_old)', parseOfflineAt_('2026-12-10 09:00', oNow, CFG).reason === 'too_old');
  t('오프라인 시각: 10분 이상 미래는 거부(future)', parseOfflineAt_('2026-12-15 18:45', oNow, CFG).reason === 'future');
  t('오프라인 시각: 형식 오류·빈칸', parseOfflineAt_('어제 밤', oNow, CFG).reason === 'format' &&
    parseOfflineAt_('', oNow, CFG).reason === 'empty');

  // --- v1.4: 하루 요약(출근 중·퇴근 완료·미출근) ---
  var dRows = [
    ['2026-12-15 09:02', 'E001', '테스트', '출근'],
    ['2026-12-15 12:00', 'E002', '둘째', '출근'],
    ['2026-12-15 18:10', 'E002', '둘째', '퇴근'],
    ['2026-12-14 09:00', 'E001', '테스트', '출근'],       // 어제 것
    ['2026-12-15 18:20', 'E003', '셋째', '퇴근']           // 짝 없는 퇴근
  ];
  var dSum = summarizeDay_(dRows, '2026-12-15', [['E001', '테스트'], ['E002', '둘째'], ['E003', '셋째'], ['E004', '넷째']]);
  var dById = {};
  dSum.employees.forEach(function (e) { dById[e.id] = e; });
  t('하루 요약: 직원 순서대로 4명(미출근 포함)', dSum.employees.length === 4 && dSum.employees[0].id === 'E001');
  t('하루 요약: 출근만 있으면 근무 중', dById.E001.status === 'working' && dById.E001.firstIn === '2026-12-15 09:02' && dById.E001.lastOut === '');
  t('하루 요약: 퇴근으로 끝나면 퇴근 완료', dById.E002.status === 'done' && dById.E002.lastOut === '2026-12-15 18:10');
  t('하루 요약: 짝 없는 퇴근도 퇴근 완료', dById.E003.status === 'done' && dById.E003.count === 1);
  t('하루 요약: 기록 없으면 미출근', dById.E004.status === 'absent' && dById.E004.count === 0);
  t('하루 요약: 건수 집계', dSum.counts.punches === 4 && dSum.counts.working === 1 &&
    dSum.counts.done === 2 && dSum.counts.absent === 1 && dSum.counts.total === 4, JSON.stringify(dSum.counts));
  t('하루 요약: 다른 날짜는 안 섮인다', summarizeDay_(dRows, '2026-12-14', []).counts.punches === 1);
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

  // --- v1.3: 연월·연도·기간별 합계 ---
  t('연월: 2026-12-15 09:01 → 2026-12', monthOfJst_('2026-12-15 09:01') === '2026-12');
  t('연월: 연말 야간근무는 출근일 기준 (2026-12-31)', monthOfJst_('2026-12-31 23:30') === '2026-12');
  t('연도: 2027-01-01 07:15 → 2027', yearOfJst_('2027-01-01 07:15') === '2027');
  t('연월·연도: 형식 오류는 빈칸', monthOfJst_('') === '' && monthOfJst_('abc') === '' &&
    monthOfJst_('2026-13-01') === '' && yearOfJst_('12/15') === '');
  t('연월·연도: Date 셀도 읽음', monthOfJst_(new Date(Date.UTC(2026, 11, 15, 0, 0, 0))) === '2026-12' &&
    yearOfJst_(new Date(Date.UTC(2026, 11, 15, 0, 0, 0))) === '2026');

  var pRows = [
    ['2026-12-15', 'E001', '테스트', '2026-12-15 09:00', '2026-12-15 17:30', 510, 8.5, '2026', '2026-12'],
    ['2026-12-16', 'E001', '테스트', '2026-12-16 22:00', '2026-12-17 06:00', 480, 8, '2026', '2026-12'],
    ['2026-12-18', 'E002', '둘째', '2026-12-18 09:00', '', '', '', '2026', '2026-12'],   // 미퇴근
    ['2026-11-30', 'E001', '테스트', '2026-11-30 09:00', '2026-11-30 18:00', 540, 9, '2026', '2026-11'],
    ['2027-01-05', 'E001', '테스트', '2027-01-05 09:00', '2027-01-05 17:00', 480, 8, '2027', '2027-01']
  ];
  var keyM = function (r) { return monthOfJst_((r || [])[0]); };
  var keyY = function (r) { return yearOfJst_((r || [])[0]); };
  t('기간 목록: 월 내림차순', collectPeriods_(pRows, keyM).join(',') === '2027-01,2026-12,2026-11',
    collectPeriods_(pRows, keyM).join(','));
  t('기간 목록: 연도 내림차순', collectPeriods_(pRows, keyY).join(',') === '2027,2026', collectPeriods_(pRows, keyY).join(','));

  var sDec = sumPeriodRows_(pRows, '2026-12', keyM);
  t('월 합계 2026-12 E001: 2회 990분 16.5시간', !!sDec['E001'] && sDec['E001'].count === 2 &&
    sDec['E001'].minutes === 990 && sDec['E001'].hours === 16.5, JSON.stringify(sDec['E001']));
  t('월 합계 2026-12 E002: 미퇴근은 횟수에서 뺀다(0회 0분)', !!sDec['E002'] && sDec['E002'].count === 0 && sDec['E002'].minutes === 0);
  t('월 합계 2026-11 E001: 1회 540분', sumPeriodRows_(pRows, '2026-11', keyM)['E001'].count === 1 &&
    sumPeriodRows_(pRows, '2026-11', keyM)['E001'].minutes === 540);
  t('월 합계 2027-01 E001: 480분 (해가 다르면 따로)', !!sumPeriodRows_(pRows, '2027-01', keyM)['E001'] &&
    sumPeriodRows_(pRows, '2027-01', keyM)['E001'].minutes === 480);
  t('월 합계: 없는 기간은 빈 객체', Object.keys(sumPeriodRows_(pRows, '2026-10', keyM)).length === 0);
  var sY26 = sumPeriodRows_(pRows, '2026', keyY);
  t('연 합계 2026 E001: 3회 1,530분 25.5시간', sY26['E001'].count === 3 && sY26['E001'].minutes === 1530 && sY26['E001'].hours === 25.5,
    JSON.stringify(sY26['E001']));
  t('연 합계 2027 E001: 480분', sumPeriodRows_(pRows, '2027', keyY)['E001'].minutes === 480);

  var pEmps = periodEmployees_([['E001', '테스트']], pRows);
  t('기간 직원 목록: 명부 순서 + 명부에 없는 사번 추가', pEmps.length === 2 && pEmps[0].id === 'E001' && pEmps[1].id === 'E002');
  t('월 합계 수식: 연월(I열) 기준 COUNTIFS', periodCountFormula_('I', 2) ===
    '=COUNTIFS(\'근무집계\'!$B:$B, $B2, \'근무집계\'!$E:$E, "<>", \'근무집계\'!$I:$I, $A2)', periodCountFormula_('I', 2));
  t('연도 합계 수식: 연도(H열) 기준 SUMIFS', periodMinutesFormula_('H', 3) ===
    '=SUMIFS(\'근무집계\'!$F:$F, \'근무집계\'!$B:$B, $B3, \'근무집계\'!$H:$H, $A3)', periodMinutesFormula_('H', 3));
  t('기간 합계 시간 수식', periodHoursFormula_(2) === '=IF($E2="", "", ROUND($E2 / 60, 2))');
  t('기간 합계 휴게·실근무 수식 (J·K열)', periodBreakFormula_('H', 3) ===
    '=SUMIFS(\'근무집계\'!$J:$J, \'근무집계\'!$B:$B, $B3, \'근무집계\'!$H:$H, $A3)' &&
    periodNetFormula_('I', 4) === '=SUMIFS(\'근무집계\'!$K:$K, \'근무집계\'!$B:$B, $B4, \'근무집계\'!$I:$I, $A4)',
    periodBreakFormula_('H', 3) + ' | ' + periodNetFormula_('I', 4));

  // --- v1.5: 월별 마감표 (月次出勤簿) ---
  t('연월 검사: 2026-12만 통과', parseMonth_('2026-12') === '2026-12' && parseMonth_('2026-13') === '' &&
    parseMonth_('12월') === '' && parseMonth_('') === '');
  var mRows = [
    ['2026-12-15', 'E001', '테스트', '2026-12-15 09:00', '2026-12-15 17:30', 510, 8.5, '2026', '2026-12'],
    ['2026-12-16', 'E001', '테스트', '2026-12-16 09:05', '', '', '', '2026', '2026-12'],
    ['2026-12-17', 'E002', '둘째', '', '2026-12-17 18:00', '', '', '2026', '2026-12'],
    ['2026-12-19', 'E001', '테스트', '2026-12-19 22:00', '2026-12-20 06:00', 480, 8, '2026', '2026-12'],
    ['2026-11-30', 'E001', '테스트', '2026-11-30 09:00', '2026-11-30 18:00', 540, 9, '2026', '2026-11']
  ];
  var mLogs = [
    ['2026-12-15 09:00', 'E001', '테스트', '출근'],
    ['2026-12-15 17:30', 'E001', '테스트', '퇴근'],
    ['2026-12-16 09:05', 'E001', '테스트', '출근'],
    ['2026-12-17 18:00', 'E002', '둘째', '퇴근', '오프라인 補記 — 태블릿이 적어 둔 시각'],
    ['2026-12-19 22:00', 'E001', '테스트', '출근']
  ];
  var mRep = buildMonthlyReport_('2026-12', mRows, mLogs, [['E001', '테스트'], ['E002', '둘째'], ['E003', '셋째']], '');
  var mBy = {};
  mRep.employees.forEach(function (e) { mBy[e.id] = e; });
  t('월별: 명부 순서 · 기록 없는 직원은 뺀다', mRep.employees.length === 2 && mRep.employees[0].id === 'E001', mRep.employees.length);
  t('월별: 15일 510분 / 8.5시간', !!mBy.E001 && mBy.E001.days[0].date === '2026-12-15' &&
    mBy.E001.days[0].minutes === 510 && mBy.E001.days[0].hours === 8.5, JSON.stringify(mBy.E001 && mBy.E001.days[0]));
  t('월별: 퇴근 없는 날은 未退勤', !!mBy.E001 && mBy.E001.days[1].note.indexOf('未退勤') >= 0, mBy.E001 && mBy.E001.days[1].note);
  t('월별: 짝 없는 퇴근은 退勤のみ', !!mBy.E002 && mBy.E002.days[0].note.indexOf('退勤のみ') >= 0, mBy.E002 && mBy.E002.days[0].note);
  t('월별: 오프라인 補記 표시', !!mBy.E002 && mBy.E002.days[0].note.indexOf('補記') >= 0, mBy.E002 && mBy.E002.days[0].note);
  t('월별: 자정 넘김은 翌日', !!mBy.E001 && mBy.E001.days[2].note.indexOf('翌日') >= 0, mBy.E001 && mBy.E001.days[2].note);
  t('월별: 다른 달 기록은 안 섞임', !!mBy.E001 && mBy.E001.days.length === 3, mBy.E001 && mBy.E001.days.length);
  t('월별: 합계 (E001 990분)', !!mBy.E001 && mBy.E001.totals.minutes === 990 && mBy.E001.totals.hours === 16.5 &&
    mBy.E001.totals.closedDays === 2, JSON.stringify(mBy.E001 && mBy.E001.totals));
  t('월별: 전체 합계', mRep.totals.employees === 2 && mRep.totals.minutes === 990 && mRep.totals.openDays === 1, JSON.stringify(mRep.totals));
  var mOne = buildMonthlyReport_('2026-12', mRows, mLogs, [['E001', '테스트'], ['E002', '둘째']], 'E002');
  t('월별: empId 지정이면 1명만', mOne.employees.length === 1 && mOne.employees[0].id === 'E002');
  t('월별: 기록 없는 직원을 지정하면 빈 표', buildMonthlyReport_('2026-12', mRows, mLogs, [['E003', '셋째']], 'E003').employees.length === 1);
  t('월별: 잘못된 연월은 빈 결과', buildMonthlyReport_('2026-13', mRows, mLogs, [], '').employees.length === 0);

  // --- v1.6: 이상 기록(未退勤·退勤のみ·長時間) ---
  var dayRows16 = [
    ['2026-12-14 09:00', 'E001', '테스트', '출근'],
    ['2026-12-14 18:00', 'E002', '둘째', '퇴근'],
    ['2026-12-14 09:10', 'E003', '셋째', '출근'],
    ['2026-12-14 22:40', 'E003', '셋째', '퇴근']
  ];
  var s16 = summarizeDay_(dayRows16, '2026-12-14', [['E001', '테스트'], ['E002', '둘째'], ['E003', '셋째']], parseJst_('2026-12-15 09:00'));
  var by16 = {};
  s16.employees.forEach(function (e) { by16[e.id] = e; });
  t('v1.6 하루: 지난날 출근만 → 未退勤(open)', by16.E001.issues.join(',') === 'open', JSON.stringify(by16.E001.issues));
  t('v1.6 하루: 출근 없이 퇴근 → 退勤のみ(orphan)', by16.E002.issues.join(',') === 'orphan', JSON.stringify(by16.E002.issues));
  t('v1.6 하루: 13시간30분 → 長時間(long)', by16.E003.issues.join(',') === 'long', JSON.stringify(by16.E003.issues));
  t('v1.6 하루: 이상 집계', s16.counts.anomalyRows === 3 && s16.counts.issues.open === 1 &&
    s16.counts.issues.orphan === 1 && s16.counts.issues.long === 1, JSON.stringify(s16.counts));
  var s16Today = summarizeDay_([['2026-12-15 09:00', 'E001', '테스트', '출근']], '2026-12-15', [], parseJst_('2026-12-15 12:00'));
  t('v1.6 하루: 오늘 근무 중은 이상 아님', s16Today.employees[0].issues.length === 0 && s16Today.employees[0].status === 'working');

  // --- v1.8.1: 관리자 보정(근무집계)이 오늘 현황에 반영된다 ---
  var dRows81 = [
    ['2026-12-15 09:00', 'E001', '테스트', '출근'],        // 보정 전 원래 打刻 (로그는 지우지 않는다)
    ['2026-12-15 17:40', 'E001', '테스트', '퇴근'],
    ['2026-12-15 08:30', 'E001', '테스트', '출근'],        // 관리자 보정 줄
    ['2026-12-15 09:00', 'E002', '둘째', '출근']
  ];
  var wRows81 = [
    ['2026-12-15', 'E001', '테스트', '2026-12-15 08:30', '2026-12-15 17:40', 550, 9.17, '2026', '2026-12'],
    ['2026-12-15', 'E002', '둘째', '2026-12-15 09:00', '', '', '', '2026', '2026-12']
  ];
  var s81 = summarizeDay_(dRows81, '2026-12-15', [['E001', '테스트'], ['E002', '둘째'], ['E003', '셋째']],
    parseJst_('2026-12-15 20:00'), wRows81);
  var by81 = {};
  s81.employees.forEach(function (e) { by81[e.id] = e; });
  t('v1.8.1 하루: 보정한 출근 시각(08:30)이 오늘 현황에 나온다', by81.E001.firstIn === '2026-12-15 08:30', by81.E001.firstIn);
  t('v1.8.1 하루: 보정한 퇴근 시각도 그대로', by81.E001.lastOut === '2026-12-15 17:40' && by81.E001.status === 'done');
  t('v1.8.1 하루: 근무집계에 출근만 있으면 근무 중', by81.E002.status === 'working' && by81.E002.firstIn === '2026-12-15 09:00');
  t('v1.8.1 하루: 근무집계에 없는 사람은 로그·명부대로', by81.E003.status === 'absent' && s81.counts.total === 3);
  t('v1.8.1 하루: 근무집계만 있고 로그가 없어도 보인다', (function () {
    var only = summarizeDay_([], '2026-12-15', [['E001', '테스트']], parseJst_('2026-12-15 20:00'), wRows81);
    return only.employees[0].firstIn === '2026-12-15 08:30' && only.employees[0].lastOut === '2026-12-15 17:40' &&
      only.employees[0].status === 'done' && only.counts.punches === 3 && only.counts.absent === 0;
  })());
  t('v1.8.1 하루: 근무집계 인자를 안 주면 예전과 똑같다', (function () {
    var old = summarizeDay_(dRows81, '2026-12-15', [['E001', '테스트']], parseJst_('2026-12-15 20:00'));
    return old.employees[0].firstIn === '2026-12-15 09:00' && old.employees[0].count === 3;
  })());
  t('v1.8.1 하루: 같은 날 여러 줄이면 가장 이른 출근·늦은 퇴근', (function () {
    var wSplit = [
      ['2026-12-15', 'E001', '테스트', '2026-12-15 13:00', '2026-12-15 18:00', 300, 5, '2026', '2026-12'],
      ['2026-12-15', 'E001', '테스트', '2026-12-15 09:00', '2026-12-15 12:00', 180, 3, '2026', '2026-12']
    ];
    var sp = summarizeDay_([], '2026-12-15', [['E001', '테스트']], parseJst_('2026-12-15 20:00'), wSplit);
    return sp.employees[0].firstIn === '2026-12-15 09:00' && sp.employees[0].lastOut === '2026-12-15 18:00' &&
      sp.employees[0].status === 'done' && sp.employees[0].count === 4;
  })());
  t('v1.8.1 하루: 지난 날 퇴근 없는 보정은 未退勤(open)', (function () {
    var wPast = [['2026-12-14', 'E001', '테스트', '2026-12-14 09:30', '', '', '', '2026', '2026-12']];
    var sPast = summarizeDay_([], '2026-12-14', [['E001', '테스트']], parseJst_('2026-12-15 10:00'), wPast);
    return sPast.employees[0].issues.join(',') === 'open' && sPast.counts.issues.open === 1;
  })());
  t('v1.8.1 하루: 보정 뒤 다시 찍은 늦은 打刻은 로그 쪽 구분을 따른다', (function () {
    var wAhead = [['2026-12-15', 'E001', '테스트', '2026-12-15 08:30', '2026-12-15 17:00', 510, 8.5, '2026', '2026-12']];
    var logs = [['2026-12-15 08:30', 'E001', '테스트', '출근'], ['2026-12-15 19:00', 'E001', '테스트', '출근']];
    var sAhead = summarizeDay_(logs, '2026-12-15', [['E001', '테스트']], parseJst_('2026-12-15 20:00'), wAhead);
    return sAhead.employees[0].firstIn === '2026-12-15 08:30' && sAhead.employees[0].status === 'working';
  })());

  var lRows = [['2026-12-21', 'E001', '테스트', '2026-12-21 08:00', '2026-12-21 21:00', 780, 13, '2026', '2026-12']];
  var lLogs = [['2026-12-21 08:00', 'E001', '테스트', '출근'], ['2026-12-21 21:00', 'E001', '테스트', '퇴근']];
  var lRep = buildMonthlyReport_('2026-12', lRows, lLogs, [['E001', '테스트']], '');
  t('v1.6 월별: 12시간 이상은 長時間', lRep.employees[0].days[0].note.indexOf('長時間') >= 0 &&
    lRep.employees[0].days[0].issues.indexOf('long') >= 0, lRep.employees[0].days[0].note);
  t('v1.6 월별: 이상 일수 합계', lRep.totals.longDays === 1 && lRep.totals.anomalyDays === 1 &&
    lRep.employees[0].totals.longDays === 1, JSON.stringify(lRep.totals));

  // --- v1.6: 관리자 보정 ---
  t('v1.6 보정: 시각 형식', parseTimeInput_('2026-12-15 09:00') === '2026-12-15 09:00' &&
    parseTimeInput_('2026-12-15T09:00') === '2026-12-15 09:00' &&
    parseTimeInput_('2026-12-15 9:05:33') === '2026-12-15 09:05');
  t('v1.6 보정: 없는 날짜·형식 거부', parseTimeInput_('2026-02-31 09:00') === '' &&
    parseTimeInput_('어제 밤') === '' && parseTimeInput_('2026-12-15') === '');

  var cRows = [
    ['2026-12-15', 'E001', '테스트', '2026-12-15 09:00', '', '', '', '2026', '2026-12'],
    ['2026-12-16', 'E001', '테스트', '', '2026-12-16 18:00', '', '', '2026', '2026-12']
  ];
  var pClose = planCorrection_(cRows, { empId: 'E001', kind: '퇴근', time: '2026-12-15 18:30' });
  t('v1.6 보정: 열린 줄 마감(update)', pClose.ok && pClose.action === 'update' && pClose.sheetRow === 2 &&
    pClose.values[1] === '2026-12-15 18:30' && pClose.minutes === 570 && pClose.hours === 9.5, JSON.stringify(pClose));
  var pIn = planCorrection_(cRows, { empId: 'E001', kind: '출근', time: '2026-12-16 09:15' });
  t('v1.6 보정: 퇴근만 있던 줄에 출근 채움 + 시간 재계산', pIn.ok && pIn.sheetRow === 3 &&
    pIn.values[0] === '2026-12-16 09:15' && pIn.minutes === 525, JSON.stringify(pIn));
  var pAdd = planCorrection_(cRows, { empId: 'E002', kind: '출근', time: '2026-12-15 10:00', name: '둘째' });
  t('v1.6 보정: 줄이 없으면 새 줄(append)', pAdd.ok && pAdd.action === 'append' && pAdd.row[0] === '2026-12-15' &&
    pAdd.row[1] === 'E002' && pAdd.row[2] === '둘째' && pAdd.row[3] === '2026-12-15 10:00' && pAdd.row[7] === '2026', JSON.stringify(pAdd.row));
  var pBad = planCorrection_(cRows, { empId: 'E001', kind: '퇴근', time: '2026-12-15 08:00' });
  t('v1.6 보정: 퇴근이 출근보다 이르면 경고 + 시간 비움', pBad.ok && pBad.minutes === null && pBad.warnings.length === 1, JSON.stringify(pBad));
  t('v1.6 보정: 잘못된 입력 거부', planCorrection_(cRows, { empId: '', kind: '출근', time: '2026-12-15 09:00' }).ok === false &&
    planCorrection_(cRows, { empId: 'E001', kind: '점심', time: '2026-12-15 09:00' }).ok === false &&
    planCorrection_(cRows, { empId: 'E001', kind: '출근', time: '12/15' }).ok === false);

  // --- v1.7: 마감일(締め日) ---
  t('v1.7 마감일: 허용값만 통과(그 밖은 말일)', normalizeClosingDay_('20') === 20 && normalizeClosingDay_(25) === 25 &&
    normalizeClosingDay_('5') === 0 && normalizeClosingDay_('') === 0 && normalizeClosingDay_(null) === 0);
  var cpEnd = closingPeriod_('2026-12', 0);
  t('v1.7 마감일: 말일은 1일~말일', !!cpEnd && cpEnd.startDate === '2026-12-01' && cpEnd.endDate === '2026-12-31' && cpEnd.days.length === 31);
  var cp20 = closingPeriod_('2026-12', 20);
  t('v1.7 마감일: 20일은 전월21~당월20', !!cp20 && cp20.startDate === '2026-11-21' && cp20.endDate === '2026-12-20' && cp20.days.length === 30);
  t('v1.7 마감일: 해를 넘기는 1월 20일 마감', closingPeriod_('2026-01', 20).startDate === '2025-12-21');
  var cpFeb = closingPeriod_('2028-02', 25);
  t('v1.7 마감일: 윤년 2월도 그대로', !!cpFeb && cpFeb.endDate === '2028-02-25' && cpFeb.startDate === '2028-01-26' && cpFeb.days.length === 31);
  t('v1.7 마감일: 잘못된 연월은 null', closingPeriod_('2026-13', 20) === null && closingPeriod_('12', 20) === null);
  t('v1.7 마감일: 対象期間 문자열', periodLabelJa_('2026-12', 20) === '2026年11月21日～2026年12月20日');
  t('v1.7 마감일: 기간 이름', closingNameJa_(0) === '末日' && closingNameJa_(20) === '20日締め');

  // --- v1.7: 심야(22:00~05:00) ---
  t('v1.7 심야: 22:00~05:00 = 420분', nightMinutes_('2026-12-15 22:00', '2026-12-16 05:00') === 420);
  t('v1.7 심야: 낮 근무는 0분', nightMinutes_('2026-12-15 09:00', '2026-12-15 17:30') === 0);
  t('v1.7 심야: 21:00~23:00 = 60분', nightMinutes_('2026-12-15 21:00', '2026-12-15 23:00') === 60);
  t('v1.7 심야: 23:00~01:00 = 120분', nightMinutes_('2026-12-15 23:00', '2026-12-16 01:00') === 120);
  t('v1.7 심야: 05:00 정각에 끝나면 그날은 0분', nightMinutes_('2026-12-15 23:00', '2026-12-16 05:00') === 360);
  t('v1.7 심야: 24시간 근무는 420분', nightMinutes_('2026-12-15 22:00', '2026-12-16 22:00') === 420);
  t('v1.7 심야: 30시간 넘게 걸쳐도 그대로(2회 = 660분)', nightMinutes_('2026-12-15 20:00', '2026-12-17 02:00') === 660);
  t('v1.7 심야: HH:MM 만 줘도 자정 넘김으로 본다', nightMinutes_('22:00', '06:00') === 420 && nightMinutes_('09:00', '17:30') === 0);
  t('v1.7 심야: 형식 오류·섮인 형식은 0', nightMinutes_('', '2026-12-15 09:00') === 0 &&
    nightMinutes_('22:00', '2026-12-16 06:00') === 0);
  t('v1.7 취소 구분 판별', isCanceledKind_('출근(취소)') === true && isCanceledKind_('퇴근(取消)') === true &&
    isCanceledKind_('출근') === false && isCanceledKind_('') === false);
  t('v1.7 잠금 기간 조회(순수)', (function () {
    var locks = [{ month: '2026-12', closingDay: 20, startDate: '2026-11-21', endDate: '2026-12-20' }];
    return !!lockForDate_('2026-11-21', locks) && !!lockForDate_('2026-12-20', locks) &&
      lockForDate_('2026-12-21', locks) === null && lockForDate_('2026-11-20', locks) === null &&
      lockForDate_('', locks) === null;
  })());

  var oList = openShiftsOf_(cRows, '2026-12-15');  t('v1.6 미퇴근: 출근만 있는 줄만 모음', oList.length === 1 && oList[0].id === 'E001' &&
    oList[0].firstIn === '2026-12-15 09:00', JSON.stringify(oList));
  t('v1.6 미퇴근: 날짜가 다르면 빈 목록', openShiftsOf_(cRows, '2026-12-16').length === 0 &&
    openShiftsOf_(cRows, '').length === 0);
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

  // --- v1.4: 오프라인 큐가 보낸 打刻 (찍은 시각을 그대로 기록) ---
  var offLog = [];
  var offCtx = function (ms) {
    var c = ctxOf(ms, null);
    c.appendLog_ = function (x) { offLog.push(x); };
    c.lastPunch_ = function () { return null; };
    c.appendShift_ = function () {};
    c.closeShift_ = function () { return { matched: false }; };
    c.notify_ = function () { return true; };          // 메일 검사(mail.length)를 건드리지 않는다
    return c;
  };
  var rOff = handlePunch_({ qr: 'PKL:' + TOK, offlineAt: '2026-12-15 08:58' }, offCtx(T0 + 2 * 3600 * 1000));
  t('오프라인 打刻: 찍은 시각으로 기록', rOff.ok === true && rOff.offline === true && rOff.timeJst === '2026-12-15 08:58', JSON.stringify(rOff));
  t('오프라인 打刻: 로그에 offline 표시', offLog.length === 1 && offLog[0].timeJst === '2026-12-15 08:58' && offLog[0].offline === true);
  var rOld = handlePunch_({ qr: 'PKL:' + TOK, offlineAt: '2026-12-01 09:00' }, offCtx(T0 + 3 * 3600 * 1000));
  t('오프라인 打刻: 너무 오래된 값은 서버 시각 + 경고', rOld.ok === true && rOld.offline === false &&
    rOld.timeJst === '2026-12-15 12:00' && String(rOld.warnings.join('|')).indexOf('offline') >= 0, JSON.stringify(rOld));
  var rFut = handlePunch_({ qr: 'PKL:' + TOK, offlineAt: '2026-12-16 09:00' }, offCtx(T0 + 3 * 3600 * 1000));
  t('오프라인 打刻: 미래 시각도 거부(서버 시각)', rFut.offline === false && String(rFut.warnings.join('|')).indexOf('future') >= 0, JSON.stringify(rFut));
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

  // --- v1.8: 일별 근태 구분 (年休·半休·欠勤·特休·特無) ---
  t('v1.8 근태: 구분 7가지', DAY_STATUSES_.length === 7 && DAY_STATUSES_[1] === '出勤' && DAY_STATUSES_[6] === '特無');
  t('v1.8 근태: 한글 별칭', normalizeDayStatus_('연차') === '年休' && normalizeDayStatus_('반차') === '半休' &&
    normalizeDayStatus_('결근') === '欠勤' && normalizeDayStatus_('특무') === '特無');
  t('v1.8 근태: 모르는 값은 기록대로', normalizeDayStatus_('') === '' && normalizeDayStatus_('휴가') === '');
  t('v1.8 근태: 키 형식', dayStatusKey_('E001', '2026-12-15') === 'E001|2026-12-15' &&
    dayStatusKey_('', '2026-12-15') === '' && dayStatusKey_('E001', '2026-02-30') === '');
  var recDs = normalizeDayRecord_({ status: '半休', lateEarlyMin: '30', outingMin: -5, memo: ' 오전 반차 ' });
  t('v1.8 근태: 레코드 정리', recDs.status === '半休' && recDs.lateEarlyMin === 30 && recDs.outingMin === 0 &&
    recDs.memo === '오전 반차', JSON.stringify(recDs));
  t('v1.8 근태: 분 상한 1440', normalizeDayRecord_({ lateEarlyMin: 9999 }).lateEarlyMin === 1440);
  var dsMap = normalizeDayStatusMap_({ 'E001|2026-12-15': { status: '年休' }, 'E001|2026-12-16': { status: '' }, 'bad': { status: '年休' } });
  t('v1.8 근태: map 정리(빈 값·엉뚱한 키 버림)', Object.keys(dsMap).length === 1 && !!dsMap['E001|2026-12-15']);
  t('v1.8 근태: map 병합(뒤가 이긴다)', mergeDayStatusMap_(dsMap, { 'E001|2026-12-15': { status: '欠勤' } })['E001|2026-12-15'].status === '欠勤');
  t('v1.8 근태: 유급 일수', DAY_STATUS_PAID_DAYS_['年休'] === 1 && DAY_STATUS_PAID_DAYS_['半休'] === 0.5 &&
    DAY_STATUS_PAID_DAYS_['特休'] === 1 && DAY_STATUS_PAID_DAYS_['特無'] === undefined);
  t('v1.8 근태: 저장·조회 함수 연결', typeof readDayStatusesOfMonth_ === 'function' && typeof readDayStatusesForPeriod_ === 'function' &&
    typeof writeDayStatus_ === 'function' && typeof setDayStatusApi_ === 'function' && typeof dayStatusApi_ === 'function');
  t('v1.8 근태: 빈 기록 판별', isBlankDayRecord_(normalizeDayRecord_({})) === true &&
    isBlankDayRecord_(normalizeDayRecord_({ status: '欠勤' })) === false);

  // --- v1.9: 직원별 급여 조건 · 단말 키 · 기간 근태 읽기 ---
  t('v1.9 설정: 단말 키 기본 비어 있음(검사 안 함)', typeof CFG.KIOSK_KEY === 'string');
  var pm = normalizeEmpMeta_({ hireDate: '2020-04-01', baseSalary: '220000', weeklyDays: '5' });
  t('v1.9 급여조건: 월급제·입사일·주5일', pm.hireDate === '2020-04-01' && pm.payType === 'monthly' &&
    pm.baseSalary === 220000 && pm.weeklyDays === 5 && pm.monthlyScheduledHours === 160, JSON.stringify(pm));
  t('v1.9 급여조건: 시급제는 시급이 있을 때', normalizeEmpMeta_({ hourlyWage: 1200 }).payType === 'hourly');
  t('v1.9 급여조건: 이상값 정리', normalizeEmpMeta_({ hireDate: '2020-02-30', monthlyScheduledHours: 0, weeklyDays: 99 }).hireDate === '' &&
    normalizeEmpMeta_({ monthlyScheduledHours: 0 }).monthlyScheduledHours === 160 &&
    normalizeEmpMeta_({ weeklyDays: 99 }).weeklyDays === 5);
  t('v1.9 단말키: 비교(비었으면 통과·같으면 통과·다르면 거부)', kioskKeyOk_('', 'x') === true &&
    kioskKeyOk_('abc12345', 'abc12345') === true && kioskKeyOk_('abc12345', 'abc12346') === false &&
    kioskKeyOk_('abc12345', '') === false);
  t('v1.9 단말키: 저장·조회 함수 연결', typeof kioskKey_ === 'function' && typeof readEmpMetaAll_ === 'function' &&
    typeof writeEmpMeta_ === 'function' && typeof empMetaApi_ === 'function' && typeof setEmpMetaApi_ === 'function' &&
    typeof setKioskKeyApi_ === 'function');

  Logger.log(lines.join('\n'));
  return lines.join('\n');
}
