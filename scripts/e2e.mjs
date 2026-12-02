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
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const feedUrl = `http://127.0.0.1:${port}/feed`;

async function launch() {
  const app = await electron.launch({
    executablePath: electronBin,
    args: ['--no-sandbox', root],
    env: { ...process.env, DURU_USER_DATA: userData, DURU_SHOW: '1', NODE_OPTIONS: '' },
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
  await win.locator('.sidebar').getByRole('button', { name: '컨디션 기록' }).click();
  await win.getByLabel('수면(시간, 선택)').fill('5');
  await win.getByRole('group', { name: '피로' }).getByRole('button', { name: /^4$/ }).click();
  await win.getByRole('dialog').getByRole('button', { name: '저장' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  await win.waitForTimeout(400);
  const brief = (await callApi(win, 'today.get')).result.briefing.top;
  check('피로 체크인 후 브리핑 배려 표정', brief.expression === 'empathy' || brief.expression === 'focus', `${brief.expression}: ${brief.line}`);

  // 5. 운동 추천 검토·편집·적용 (이유 표시 확인)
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
  await win.locator('.sidebar').getByRole('button', { name: '식사 기록' }).click();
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
  await win.locator('.sidebar').getByRole('button', { name: '계획', exact: true }).click();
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
  await win.getByRole('tab', { name: '관심 게임' }).click();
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
  const seededLink = ['nikke-lounge', 'azur-news', 'mongil-forum', 'hsr-site', 'zzz-site', 'trickcal-lounge'];
  check('기본 링크 모드 소스 6개 상태 표시', seededLink.every((id) => srcs.find((x) => x.id === id)?.lastStatus === 'link'));
  const er = srcs.find((x) => x.id === 'er-news');
  check('이터널 리턴 실서비스 접근 시도 결과 기록', er.lastStatus !== 'never', `${er.lastStatus}: ${er.lastMessage}`);
  await shot(win, '10-games-config-after');

  // 10. 게임 브리핑 → 일정 연계
  await win.locator('.sidebar').getByRole('button', { name: '게임 브리핑' }).click();
  await win.getByText('겨울 출석 이벤트 안내').waitFor();
  await shot(win, '11-games-news');
  await win.locator('li', { hasText: '겨울 출석 이벤트 안내' }).getByRole('button', { name: '일정 등록' }).click();
  await win.getByRole('dialog').getByText('종료 2026.12.15 23:59 KST').waitFor();
  await shot(win, '12-game-to-event');
  await win.getByRole('button', { name: '일정으로 등록' }).click();
  await win.getByRole('dialog').waitFor({ state: 'detached' });
  const evs = (await callApi(win, 'events.range', '2026-12-15', '2026-12-15')).result.occurrences;
  check('게임 이벤트 마감 → 일정 등록(마감 1시간 전)', evs.some((o) => o.time === '22:59'), JSON.stringify(evs.map((o) => o.time)));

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
