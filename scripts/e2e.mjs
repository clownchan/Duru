// 실제 Electron 창을 띄워 주요 흐름을 검증한다 (Linux에서는 xvfb-run으로 실행).
// 사용: xvfb-run -a node scripts/e2e.mjs <스크린샷 폴더>
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const initSqlJs = require('sql.js');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const shots = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), 'duru-e2e'));
fs.mkdirSync(shots, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'duru-ud-'));
const electronBin = require('electron');

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

// 테스트용 공개 피드 서버 (로컬)
const feedXml = fs.readFileSync(path.join(root, 'tests/fixtures/feed.rss.xml'), 'utf8');
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/feed')) { res.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' }); res.end(feedXml); return; }
  if (req.url.startsWith('/blocked')) { res.writeHead(403); res.end('no'); return; }
  if (req.url.startsWith('/content_v2_user/app/3e9196a4b9274bd7/getContentList')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(fs.readFileSync(path.join(root, 'tests/fixtures/hoyo-list.json'))); return; }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const feedUrl = `http://127.0.0.1:${port}/feed`;

async function launch(dir = userData) {
  const app = await electron.launch({
    executablePath: electronBin,
    args: ['--no-sandbox', root],
    // DURU_TEST_AI=1: AI 요약은 실제 호출 없이 '테스트 응답'을 쓴다
    env: { ...process.env, DURU_USER_DATA: dir, DURU_SHOW: '1', NODE_OPTIONS: '', DURU_TEST_AI: '1' },
  });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1320, height: 860 }).catch(() => {});
  await win.waitForSelector('.sidebar');
  return { app, win };
}
const shot = (win, name) => win.screenshot({ path: path.join(shots, `${name}.png`) });
const callApi = (win, method, ...args) => win.evaluate(([m, a]) => window.duru.call(m, ...a), [method, args]);
async function readDb() {
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(path.join(userData, 'duru.sqlite')));
  const q = (sql) => { const r = db.exec(sql); return r[0] ? r[0].values : []; };
  return { q, close: () => db.close() };
}
const kst = (ms) => { const d = new Date(ms + 9 * 3600e3); const p = (n) => String(n).padStart(2, '0'); return { date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`, time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`, dow: d.getUTCDay() }; };

// 0. 0.1.0 DB 사본으로 앱을 열어 이전 확인(원본 픽스처는 그대로)
{
  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duru-v1-'));
  fs.copyFileSync(path.join(root, 'tests/fixtures/duru-v1.sqlite'), path.join(oldDir, 'duru.sqlite'));
  const o = await launch(oldDir);
  try {
    await o.win.waitForTimeout(800);
    const pre = fs.readdirSync(path.join(oldDir, 'backups')).filter((f) => f.startsWith('pre-migrate-v1-'));
    check('이전 DB: 올리기 전 원본을 backups에 보관', pre.length === 1, pre.join());
    const SQL = await initSqlJs();
    const db = new SQL.Database(fs.readFileSync(path.join(oldDir, 'duru.sqlite')));
    const v = db.exec(`SELECT value FROM meta WHERE key='schema_version'`)[0].values[0][0];
    db.close();
    check('이전 DB: 스키마 2로 이전', v === '2', v);
    await o.win.locator('.sidebar').getByRole('button', { name: '캘린더', exact: true }).click();
    await o.win.getByRole('button', { name: '이전 달' }).click().catch(() => {});
    const cal = (await callApi(o.win, 'calendar.range', '2026-11-01', '2026-12-31')).result.days;
    check('이전 DB: 반복 일정·이번만 수정·기념일 유지', cal['2026-11-24']?.some((e) => e.title === '주간 회의' && e.time === '11:00') && cal['2026-12-01']?.some((e) => e.time === '10:00'));
    const d = (await callApi(o.win, 'diet.day', '2026-11-30')).result;
    check('이전 DB: 옛 식사 기록은 영양 미확인', d.meals.length === 1 && d.meals[0].nutrition === null && d.unknownItems === 1);
    await o.win.locator('.sidebar').getByRole('button', { name: '식단', exact: true }).click();
    await o.win.locator('input[type=date]').first().fill('2026-11-30');
    await o.win.getByText('영양 정보 없음').first().waitFor();
    await shot(o.win, '00-migrated-diet');
  } catch (e) { check('이전 DB 확인 예외', false, String(e?.stack ?? e)); }
  finally { await o.app.evaluate(({ app }) => { app.emit('before-quit'); app.quit(); }).catch(() => {}); await o.app.close().catch(() => {}); }
}

let { app, win } = await launch();
try {
  // 1. 첫 설정
  await win.getByRole('dialog', { name: /처음 설정/ }).waitFor();
  await shot(win, '01-onboarding');
  await win.getByLabel('현재 체중(kg, 선택)').fill('62.4');
  await win.getByRole('button', { name: '체력 향상' }).click();
  await win.getByRole('button', { name: '가끔 해 봄' }).click();
  for (const d of ['월', '수', '금']) await win.getByRole('dialog').getByRole('button', { name: d, exact: true }).click();
  await win.getByLabel('한 번에 쓸 수 있는 시간(분)').fill('25');
  await win.getByRole('button', { name: '점프' }).click();
  await win.getByRole('button', { name: '시작하기' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  const s = (await callApi(win, 'settings.get')).result;
  check('첫 설정 저장', s.onboarded && s.profile.goal === 'fitness' && s.profile.avoidTags.includes('jump'));

  // 2. 키보드로 일정 추가 (Ctrl+N) - 매주 반복
  const now = Date.now();
  const t = kst(now);
  await win.keyboard.press('Control+n');
  await win.getByLabel('제목', { exact: true }).fill('저녁 약속');
  await win.getByLabel('시간', { exact: true }).fill('23:50');
  await win.getByLabel('반복').selectOption('weekly');
  await win.keyboard.press('Enter');
  await win.locator('.timeline').getByText('저녁 약속').waitFor();
  check('키보드로 일정 추가(Ctrl+N, Enter)', true);

  // 3. 할 일 빠른 추가와 완료
  await win.getByLabel('할 일 빠르게 추가').fill('택배 보내기');
  await win.keyboard.press('Enter');
  await win.getByLabel('택배 보내기 완료').check();
  await win.waitForTimeout(300);
  check('할 일 추가·완료', (await callApi(win, 'todos.list')).result.some((x) => x.title === '택배 보내기' && x.done));

  // 4. 컨디션 기록 (브리핑과 무관하게 사이드바에서 바로)
  await win.locator('.sidebar').getByRole('button', { name: '건강 체크인' }).click();
  await win.getByLabel('수면(시간, 선택)').fill('5');
  await win.getByRole('group', { name: '피로' }).getByRole('button', { name: /^4$/ }).click();
  await win.getByRole('dialog').getByRole('button', { name: '저장' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  await win.waitForTimeout(400);
  const brief = (await callApi(win, 'today.get')).result.briefing.top;
  check('피로 체크인 후 브리핑 배려 표정', brief.expression === 'empathy' || brief.expression === 'focus', `${brief.expression}: ${brief.line}`);

  // 5. 운동 추천 검토·편집·적용 (이유 표시 확인)
  await win.locator('.sidebar').getByRole('button', { name: '운동', exact: true }).click();
  await win.getByRole('button', { name: '추천 받기' }).first().click();
  await win.getByText('추천 이유', { exact: false }).first().waitFor({ timeout: 3000 }).catch(() => {});
  await shot(win, '05-recommend');
  await win.getByRole('button', { name: '검토하고 편집하기' }).first().click();
  await win.getByText('추천 이유').waitFor();
  const dlg = win.getByRole('dialog', { name: /추천 루틴/ });
  // 오늘 요일도 추가해서 오늘 화면에 나오게 한다
  const todayDow = ['일', '월', '화', '수', '목', '금', '토'][t.dow];
  const pressed = await dlg.getByRole('button', { name: todayDow, exact: true }).getAttribute('aria-pressed');
  if (pressed !== 'true') await dlg.getByRole('button', { name: todayDow, exact: true }).click();
  await dlg.getByLabel('세트').first().fill('4');
  await shot(win, '06-recommend-review');
  await dlg.getByRole('button', { name: '편집한 내용으로 적용' }).click();
  await dlg.waitFor({ state: 'detached' });
  const routines = (await callApi(win, 'routines.list')).result;
  check('추천 편집 후 적용 → 루틴 저장', routines.length === 1 && routines[0].items[0].sets === 4 && routines[0].source.startsWith('template:'));
  check('추천에서 점프 동작 제외', routines[0].items.every((i) => !(i.tags ?? []).includes('jump')));

  // 6. 오늘만 짧게 → 원본 유지
  await win.locator('.sidebar').getByRole('button', { name: '오늘', exact: true }).click();
  await win.locator('#card-workout').getByRole('button', { name: '오늘만 짧게' }).click();
  await win.waitForTimeout(400);
  const wt = (await callApi(win, 'workout.today')).result[0];
  const orig = (await callApi(win, 'routines.list')).result[0];
  check('오늘만 단축해도 원본 루틴 유지', wt.status === 'short' && wt.items[0].sets === 2 && orig.items[0].sets === 4, `오늘 ${wt.items[0].sets}세트 / 원본 ${orig.items[0].sets}세트`);
  await win.locator('#card-workout').getByRole('button', { name: '완료하기' }).click();
  await win.getByRole('group', { name: '체감 난이도' }).getByRole('button', { name: '6', exact: true }).click();
  await win.getByRole('button', { name: '완료로 기록' }).click();
  await win.waitForTimeout(300);
  check('운동 완료와 체감 난이도', (await callApi(win, 'workout.today')).result[0].rpe === 6);

  // 7. 식사 기록 + 태그 제안 확인
  await win.keyboard.press('Control+Shift+M');
  await win.getByRole('button', { name: '이름만 기록(영양 정보 없음)' }).click();
  await win.getByLabel('음식').fill('치킨 배달');
  await win.getByText('제안:').waitFor();
  await shot(win, '07-meal-form');
  await win.getByRole('button', { name: '+ 튀김·기름진' }).click();
  await win.getByRole('dialog').getByRole('button', { name: '저장' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  const meals = (await callApi(win, 'meals.range', t.date, t.date)).result.meals;
  check('식사 기록(확인한 태그만 저장)', meals[0]?.tags.join() === 'fried', meals[0]?.tags.join());
  const fb = (await callApi(win, 'meals.feedback')).result;
  check('기록 부족 시 식사 피드백 보류', fb.status === 'insufficient' && fb.patterns.length === 0);

  // 8. 기념일 (복수 알림)
  await win.locator('.sidebar').getByRole('button', { name: '캘린더', exact: true }).click();
  await win.getByRole('tab', { name: '기념일' }).click();
  await win.getByRole('button', { name: '+ 기념일 추가' }).click();
  await win.getByLabel('이름').fill('지민 생일');
  await win.getByLabel('월(양력)').selectOption('2');
  await win.getByRole('dialog').locator('select').nth(1).selectOption('29');
  await win.getByRole('dialog').getByRole('button', { name: '저장' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  const ann = (await callApi(win, 'anniv.list')).result[0];
  check('기념일 2/29 + 복수 알림', ann.offsetsDays.join() === '7,1,0' && /-02-2[89]$/.test(ann.next), ann.next);

  // 9. 관심 게임: 7개 확인 → 8번째 추가 → 지원 피드 연결 → 갱신·중복 방지
  await win.locator('.sidebar').getByRole('button', { name: '게임 소식', exact: true }).click();
  await win.getByRole('button', { name: '게임·출처 관리' }).click();
  const gcount = await win.locator('.card h4').count();
  check('초기 관심 게임 7개 표시', gcount === 7, String(gcount));
  await shot(win, '09-games-config');
  await win.getByRole('button', { name: '+ 관심 게임 추가' }).click();
  await win.getByLabel('게임 이름').fill('테스트 게임');
  await win.getByLabel('공식 링크').fill(`http://127.0.0.1:${port}/`);
  await win.getByRole('dialog').getByRole('button', { name: '저장' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  await win.locator('.card', { hasText: '테스트 게임' }).getByRole('button', { name: '+ 지원 피드 연결' }).click();
  await win.getByLabel('주소').fill(feedUrl);
  await win.getByRole('button', { name: '저장하고 연결 확인' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  await win.waitForTimeout(800);
  let items = (await callApi(win, 'games.items')).result;
  check('8번째 게임 + RSS 피드 수집', (await callApi(win, 'games.list')).result.length === 8 && items.filter((i) => i.gameName === '테스트 게임').length === 2);
  await callApi(win, 'games.refresh');
  await callApi(win, 'games.refresh');
  items = (await callApi(win, 'games.items')).result;
  check('반복 갱신에도 중복 없음', items.filter((i) => i.gameName === '테스트 게임').length === 2);
  const srcs = (await callApi(win, 'games.list')).result.flatMap((g) => g.sources);
  const seededLink = ['nikke-lounge', 'azur-news', 'mongil-forum', 'trickcal-lounge'];
  check('기본 링크 모드 소스 4개 상태 표시', seededLink.every((id) => srcs.find((x) => x.id === id)?.lastStatus === 'link'));
  const hoyo = ['hsr-json', 'zzz-json'].map((id) => srcs.find((x) => x.id === id));
  check('스타레일·젠레스 공식 목록(실서비스) 접근 시도 결과 기록', hoyo.every((x) => x && x.lastStatus !== 'never'), hoyo.map((x) => `${x?.id}=${x?.lastStatus}`).join(', '));
  const er = srcs.find((x) => x.id === 'er-news');
  check('이터널 리턴 실서비스 접근 시도 결과 기록', er.lastStatus !== 'never', `${er.lastStatus}: ${er.lastMessage}`);
  await shot(win, '10-games-config-after');

  // 10. 게임 브리핑 → 일정 연계
  await win.locator('.sidebar').getByRole('button', { name: '게임 소식', exact: true }).click();
  await win.getByText('겨울 출석 이벤트 안내').waitFor();
  await shot(win, '11-games-news');
  await win.locator('.news-card', { hasText: '겨울 출석 이벤트 안내' }).getByRole('button', { name: '캘린더에 등록' }).click();
  await win.getByRole('dialog').getByText('종료 2026.12.15 23:59 KST').waitFor();
  await shot(win, '12-game-to-event');
  await win.getByRole('button', { name: '일정으로 등록' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  const evs = (await callApi(win, 'events.range', '2026-12-15', '2026-12-15')).result.occurrences;
  check('게임 이벤트 마감 → 일정 등록(마감 1시간 전)', evs.some((o) => o.time === '22:59'), JSON.stringify(evs.map((o) => o.time)));

  // 10-1. 월간 캘린더: 게임에서 온 일정 표시, +N개, 빈 칸 두 번 → 날짜 채운 추가 폼
  await win.locator('.sidebar').getByRole('button', { name: '캘린더', exact: true }).click();
  await win.getByRole('tab', { name: '월간' }).click();
  for (const tt of ['A 회의', 'B 점심', 'C 운동', 'D 통화']) await callApi(win, 'events.create', { title: tt, date: '2026-12-15', time: '1' + (tt.charCodeAt(0) - 60) + ':00', recur: 'none' });
  let calOk = false;
  for (let k = 0; k < 14 && !calOk; k++) { if (await win.locator('[data-date="2026-12-15"]').count()) calOk = true; else await win.getByRole('button', { name: '다음 달' }).click(); }
  const cell = win.locator('[data-date="2026-12-15"]');
  await cell.getByRole('button', { name: /더 보기/ }).click();
  const detailCount = await win.locator('#cal-detail li').count();
  check('+N개 → 그 날짜 전체 목록', detailCount === 5, String(detailCount));
  check('월간 캘린더에 게임 소식 일정 표시', (await win.locator('#cal-detail').getByText('게임 소식', { exact: true }).count()) === 1);
  await win.locator('[data-date="2026-12-16"] .cal-fill').dblclick();
  check('빈 칸 두 번 누르기 → 날짜 채운 일정 폼', (await win.getByLabel('날짜', { exact: true }).inputValue()) === '2026-12-16');
  await win.getByLabel('제목', { exact: true }).fill('캘린더에서 추가');
  await win.keyboard.press('Enter');
  await win.locator('[data-date="2026-12-16"]').getByText('캘린더에서 추가').waitFor();
  check('추가한 일정이 월간 보기에 바로 반영', true);
  await shot(win, '17-calendar');

  // 10-2. 식단: 공식 형식 파일 가져오기 → 검색 → 1회분/g 환산 → 기록·합계
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(root, 'tests/fixtures/foods-standard.csv'));
  await win.locator('.sidebar').getByRole('button', { name: '식단', exact: true }).click();
  await win.getByRole('tab', { name: '식품 DB' }).click();
  await win.getByRole('button', { name: '파일 가져오기' }).first().click();
  await win.getByRole('dialog').getByRole('button', { name: '파일 가져오기' }).click();
  await win.getByText(/3개를 가져왔어요/).waitFor();
  check('식품 파일(공식 머리글 CSV) 가져오기', true);
  await win.keyboard.press('Escape');
  await win.getByRole('tab', { name: '하루 기록' }).click();
  await win.keyboard.press('Control+Shift+M');
  await win.getByLabel('식품 검색').fill('김치');
  await win.locator('.picker-item').first().click();
  await win.getByLabel('몇 회분').fill('2');
  const tb = await win.locator('.total-box').innerText();
  check('1회 참고량 배수 → 양·영양 즉시 환산', /500g/.test(tb) && /250kcal/.test(tb), tb.replace(/\n/g, ' '));
  await win.getByRole('button', { name: 'g로 입력' }).click();
  check('g 입력으로 전환해도 같은 양 유지', (await win.getByLabel('먹은 양(g)').inputValue()) === '500');
  await shot(win, '18-food-picker');
  await win.getByRole('dialog').getByRole('button', { name: '기록', exact: true }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  const dd = (await callApi(win, 'diet.day', t.date)).result;
  check('식단 합계는 확인된 값만 + 미확인 건수 표시', dd.sum.totals.kcal === 250 && dd.unknownItems === 1, `${dd.sum.totals.kcal}kcal, 미확인 ${dd.unknownItems}`);
  await win.getByRole('tab', { name: '목표·프로필' }).click();
  await win.getByRole('button', { name: '여성' }).click();
  await win.getByLabel('출생 연도').fill('1994');
  await win.getByLabel('키(cm)').fill('163');
  await win.getByRole('button', { name: '가벼운 활동' }).click();
  await win.getByRole('button', { name: '프로필 저장' }).click();
  await win.getByText(/프로필을 저장했어요/).waitFor();
  await win.getByRole('button', { name: '이 추정 범위를 목표로 확정' }).click();
  await win.getByText('추정 범위를 목표로 확정했어요.').waitFor();
  const tg1 = (await callApi(win, 'diet.energy')).result.target;
  await callApi(win, 'body.setWeight', t.date, 58);
  const e2 = (await callApi(win, 'diet.energy')).result;
  check('체중이 바뀌어도 확정 목표는 그대로(새 추정 표시만)', JSON.stringify(e2.target) === JSON.stringify(tg1) && e2.stale === true, `${tg1.min}~${tg1.max}`);
  await win.getByRole('tab', { name: '하루 기록' }).click();
  await win.locator('.status-line').waitFor();
  await shot(win, '19-diet-day');

  // 10-3. 게임 AI 요약(테스트 응답) — 켜기 전 안내 확인, 원문 링크 유지, 일정 자동 생성 없음
  const zzz = (await callApi(win, 'games.list')).result.find((g) => g.id === 'zzz').sources.find((x) => x.id === 'zzz-json');
  await callApi(win, 'sources.save', { ...zzz, url: `http://127.0.0.1:${port}/content_v2_user/app/3e9196a4b9274bd7/getContentList?iChanId=288` });
  const zr = (await callApi(win, 'games.refresh', 'zzz-json')).result[0];
  check('HoYoverse 목록(JSON 픽스처) 수집', zr.status === 'ok' && zr.added === 2, `${zr.status} ${zr.message}`);
  const evBefore = (await callApi(win, 'calendar.range', '2026-12-01', '2026-12-31')).result;
  await win.locator('.sidebar').getByRole('button', { name: '설정', exact: true }).click();
  const onBtn = win.getByRole('button', { name: 'AI 요약 켜기' });
  check('안내 확인 전에는 AI 요약을 켤 수 없음', await onBtn.isDisabled());
  await win.getByLabel(/공지 텍스트만 외부 AI로 보낸다는 것을 확인/).check();
  await onBtn.click();
  await win.getByText(/AI 요약을 켰어요/).waitFor();
  await win.locator('.sidebar').getByRole('button', { name: '게임 소식', exact: true }).click();
  const card = win.locator('.news-card', { hasText: '테스트 3.4 버전 내용 일람' });
  await card.getByRole('button', { name: 'AI 요약' }).click();
  await card.getByText('[테스트 응답]').waitFor();
  const it34 = (await callApi(win, 'games.items')).result.find((i) => i.title === '테스트 3.4 버전 내용 일람');
  check('AI 요약 카드: 원문 링크 유지·검증된 마감(KST)', it34.url === 'https://zenless.hoyoverse.com/ko-kr/news/167562' && it34.ai && new Date(it34.ai.deadlineAt + 9 * 3600e3).toISOString().slice(0, 16) === '2026-12-24T04:59');
  const evAfter = (await callApi(win, 'calendar.range', '2026-12-01', '2026-12-31')).result;
  check('AI 요약은 일정을 만들지 않음', JSON.stringify(evBefore.days) === JSON.stringify(evAfter.days));
  await card.getByRole('button', { name: '캘린더에 등록' }).click();
  check('일정 등록 시 날짜·시간은 사용자가 확인(마감 1시간 전 제안)', (await win.getByLabel('날짜(확인 필요)').inputValue()) === '2026-12-24');
  await win.keyboard.press('Escape');
  await shot(win, '20-games-ai');

  // 10-4. 운동: 지금 나에게 맞는 운동 → 오늘 계획에 추가(그날만)
  await win.locator('.sidebar').getByRole('button', { name: '운동', exact: true }).click();
  await win.getByText('이렇게 고른 이유').waitFor();
  const nowR = (await callApi(win, 'workout.now')).result.result;
  check('지금 맞는 운동: 한 가지·이유·시간·가벼운 대안', nowR.ok && nowR.reasons.length >= 3 && nowR.pick.estMinutes > 0 && !!nowR.lighter, nowR.ok ? `${nowR.pick.name} ${nowR.pick.estMinutes}분` : '');
  await shot(win, '21-workout');
  const routinesBefore = JSON.stringify((await callApi(win, 'routines.list')).result);
  await win.getByRole('button', { name: '오늘 계획에 추가', exact: true }).click();
  await win.getByText(/오늘 계획에 넣었어요/).waitFor();
  const ses = (await callApi(win, 'workout.sessions')).result;
  check('추천을 오늘 계획에만 추가(루틴 그대로)', ses.length === 1 && ses[0].date === t.date && JSON.stringify((await callApi(win, 'routines.list')).result) === routinesBefore);

  // 11. 알림: 1분 뒤 일정 → 트레이 상태(창 닫기)에서 발송, 재스캔·절전 복귀에도 1회
  const soon = kst(Date.now() + 60_000);
  const created = (await callApi(win, 'events.create', { title: '알림 테스트', date: soon.date, time: soon.time, recur: 'none', remindOffsets: [0] })).result;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); // 창 닫기 → 트레이로 전환
  await new Promise((r) => setTimeout(r, 2000));
  const stillRunning = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  check('창 닫기 → 트레이로 전환(앱 유지)', stillRunning.length === 1 && stillRunning[0] === false);
  const waitUntil = Date.parse(`${soon.date}T${soon.time}:00+09:00`) + 35_000;
  while (Date.now() < waitUntil) await new Promise((r) => setTimeout(r, 2000));
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('resume'); powerMonitor.emit('unlock-screen'); });
  await new Promise((r) => setTimeout(r, 3000));
  let db = await readDb();
  const rows = db.q(`SELECT key, status FROM reminder_log WHERE ref_id='${created.id}'`);
  db.close();
  check('예약 알림 발송 기록 1건(재스캔·절전 복귀 이벤트 후에도)', rows.length === 1 && rows[0][1] === 'sent', JSON.stringify(rows));

  // 12. 백업 내보내기 (대화상자 대체)
  const backupFile = path.join(userData, 'manual-backup.sqlite');
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, backupFile);
  win = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.show(); return true; }).then(() => app.windows()[0]);
  await callApi(win, 'backup.export');
  check('백업 파일 저장', fs.existsSync(backupFile));
  // 백업 후 데이터 추가 → 복원하면 사라져야 한다
  await callApi(win, 'todos.save', { title: '백업 이후 할 일' });
  await callApi(win, 'backup.restore');
  const afterRestore = (await callApi(win, 'todos.list')).result;
  check('백업 복원 후 데이터가 백업 시점으로', !afterRestore.some((x) => x.title === '백업 이후 할 일') && afterRestore.some((x) => x.title === '택배 보내기'));

  // 13. 오프라인(접근 불가 소스)에서도 일정·기록 사용, 캐시 유지
  const tg = (await callApi(win, 'games.list')).result.find((g) => g.name === '테스트 게임');
  const src = tg.sources.find((x) => x.type === 'rss');
  await callApi(win, 'sources.save', { ...src, url: 'http://127.0.0.1:1/feed' });
  const off = (await callApi(win, 'games.refresh', src.id)).result[0];
  const kept = (await callApi(win, 'games.items')).result.filter((i) => i.gameName === '테스트 게임').length;
  check('네트워크 실패 시 상태 표시·이전 캐시 유지', off.status === 'network' && kept === 2, `${off.status}, ${kept}건`);
  const offEv = await callApi(win, 'events.create', { title: '오프라인 일정', date: t.date, time: '22:00', recur: 'none' });
  check('네트워크 없이 일정 추가', offEv.ok);
  await win.locator('.sidebar').getByRole('button', { name: '오늘', exact: true }).click();
  await win.waitForTimeout(500);
  await shot(win, '13-today-filled');
  await win.locator('.sidebar').getByRole('button', { name: '기록', exact: true }).click();
  await win.waitForTimeout(500);
  await shot(win, '14-records');
  await win.locator('.sidebar').getByRole('button', { name: '설정', exact: true }).click();
  await win.waitForTimeout(500);
  await shot(win, '15-settings');
} catch (e) {
  check('흐름 실행 중 예외', false, String(e?.stack ?? e));
  await shot(win, 'zz-error').catch(() => {});
} finally {
  await app.evaluate(({ app }) => { app.emit('before-quit'); app.quit(); }).catch(() => {});
  await app.close().catch(() => {});
}

// 14. 재시작 후 복구
try {
  ({ app, win } = await launch());
  await win.waitForTimeout(1200);
  const isOnboardingShown = await win.getByRole('dialog', { name: /처음 설정/ }).isVisible().catch(() => false);
  const today = (await callApi(win, 'today.get')).result;
  check('재시작 후 첫 설정 다시 묻지 않음', !isOnboardingShown);
  check('재시작 후 일정 복구', today.occurrences.some((o) => o.title === '저녁 약속'));
  check('재시작 후 루틴·당일 조정 복구', today.workout[0]?.status === 'done');
  const db = await readDb();
  const sent = db.q(`SELECT COUNT(*) FROM reminder_log WHERE title='알림 테스트'`)[0][0];
  db.close();
  check('재시작 후에도 같은 알림 재발송 없음', sent === 1);
  await shot(win, '16-after-restart');
} catch (e) {
  check('재시작 검증 예외', false, String(e?.stack ?? e));
} finally {
  await app.evaluate(({ app }) => { app.emit('before-quit'); app.quit(); }).catch(() => {});
  await app.close().catch(() => {});
  server.close();
}

fs.writeFileSync(path.join(shots, 'e2e-results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
