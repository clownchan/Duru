// 식약처 음식·가공식품 DB 연결을 실제 Electron 창에서 검증한다 (Linux에서는 xvfb-run으로 실행).
// 사용: xvfb-run -a node scripts/e2e-food.mjs <음식DB.xlsx> <가공식품DB.xlsx> [스크린샷 폴더]
// 흐름: 파일 가져오기(대화상자 대신 경로 주입) → 검색 → 선택 → 분량 변경 → 저장 → 재시작 → 오프라인 검색 → 다시 가져오기 → 기록·합계 유지 → 손상 파일 거절
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const [foodFile, procFile, shotArg] = process.argv.slice(2);
if (!foodFile || !procFile) { console.error('사용: node scripts/e2e-food.mjs <음식DB.xlsx> <가공식품DB.xlsx> [스크린샷 폴더]'); process.exit(2); }
const shots = path.resolve(shotArg ?? path.join(os.tmpdir(), 'duru-food-e2e'));
fs.mkdirSync(shots, { recursive: true });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'duru-food-'));
const electronBin = require('electron');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const today = kstToday();

async function launch() {
  const app = await electron.launch({ executablePath: electronBin, args: ['--no-sandbox', root], env: { ...process.env, DURU_USER_DATA: userData, DURU_SHOW: '1', NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1320, height: 860 }).catch(() => {});
  await win.waitForSelector('.sidebar');
  return { app, win };
}
const quit = async (a) => { await a.app.evaluate(({ app }) => { app.emit('before-quit'); app.quit(); }).catch(() => {}); await a.app.close().catch(() => {}); };
const shot = (win, name) => win.screenshot({ path: path.join(shots, `${name}.png`) });
const callApi = async (win, m, ...a) => { const r = await win.evaluate(([mm, aa]) => window.duru.call(mm, ...aa), [m, a]); if (!r.ok) throw new Error(r.error); return r.result; };
const mockDialog = (app, files) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }); }, files);

async function importViaUi(a, files, name) {
  await mockDialog(a.app, files);
  await a.win.locator('.sidebar').getByRole('button', { name: '식단', exact: true }).click();
  await a.win.getByRole('tab', { name: '식품 DB' }).click();
  await a.win.getByRole('button', { name: '파일 가져오기' }).first().click();
  const t0 = Date.now();
  await a.win.getByRole('dialog').getByRole('button', { name: '파일 가져오기' }).click();
  await a.win.getByRole('status').waitFor({ timeout: 10000 }).catch(() => {});
  await a.win.waitForTimeout(3000);
  await shot(a.win, `${name}-progress`);
  await a.win.getByText('가져온 결과').waitFor({ timeout: 600000 });
  const secs = Math.round((Date.now() - t0) / 1000);
  await shot(a.win, `${name}-result`);
  const text = await a.win.getByRole('dialog').innerText();
  await a.win.keyboard.press('Escape');
  return { secs, text };
}

async function pickAndSave(win, { query, match, mode, value, expectKcal, slot }) {
  await win.locator('.sidebar').getByRole('button', { name: '식단', exact: true }).click();
  await win.getByRole('tab', { name: '하루 기록' }).click();
  await win.keyboard.press('Control+Shift+M');
  const t0 = Date.now();
  await win.getByLabel('식품 검색').fill(query);
  await win.locator('.picker-group', { hasText: '검색 결과' }).waitFor();
  const ms = Date.now() - t0;
  const item = win.locator('.picker-item').filter({ hasText: match }).first();
  await item.click();
  if (slot) await win.getByRole('dialog').getByRole('button', { name: slot, exact: true }).click();
  const before = await win.locator('.total-box').innerText();
  if (mode) await win.getByRole('button', { name: mode }).click();
  const input = win.locator('.amount input');
  await input.fill(String(value));
  const after = await win.locator('.total-box').innerText();
  return { ms, before, after, ok: after.includes(`${expectKcal}kcal`) };
}

try {
  // 1. 두 파일 가져오기
  let a = await launch();
  // 첫 실행 설정 화면은 기본값으로 넘긴다
  await a.win.getByRole('dialog', { name: /처음 설정/ }).waitFor({ timeout: 8000 }).then(async () => {
    await a.win.getByRole('button', { name: '시작하기' }).click();
    await a.win.getByRole('dialog').waitFor({ state: 'detached' });
  }).catch(() => {});
  const imp = await importViaUi(a, [foodFile, procFile], '01-import');
  console.log(imp.text);
  const st = await callApi(a.win, 'foods.status');
  const byKind = Object.fromEntries(st.catalog.map((c) => [c.kind, c]));
  check('음식 DB·가공식품 DB 가져오기', byKind['음식']?.count > 0 && byKind['가공식품']?.count > 0, `음식 ${byKind['음식']?.count} (건너뜀 ${byKind['음식']?.skipped}) · 가공식품 ${byKind['가공식품']?.count} (건너뜀 ${byKind['가공식품']?.skipped}) · ${imp.secs}초`);
  const catSize = fs.statSync(path.join(userData, 'food-catalog.sqlite')).size;
  const mainSize = fs.statSync(path.join(userData, 'duru.sqlite')).size;
  check('카탈로그는 별도 파일, 개인 기록 DB는 작게 유지', mainSize < 2_000_000, `카탈로그 ${(catSize / 1e6).toFixed(1)}MB · 기록 DB ${(mainSize / 1e3).toFixed(0)}KB`);

  // 2. 일반 음식: 김치찌개(외식, 100g 기준·1인분 400g) → 200g로 바꿔 기록
  const stewFood = (await callApi(a.win, 'foods.search', '김치찌개')).find((f) => f.kind === '음식' && f.basisUnit === 'g' && f.totalAmount);
  check('김치찌개 검색: 음식 후보(기원명으로 구분)', !!stewFood, stewFood && `${stewFood.name} · ${stewFood.origin} · 100g당 ${stewFood.kcal}kcal · 1인분 ${stewFood.totalAmount}g`);
  const r1 = await pickAndSave(a.win, { query: '김치찌개', match: stewFood.origin, mode: 'g로 입력', value: 200, expectKcal: Math.round(stewFood.kcal * 2), slot: '점심' });
  check('김치찌개 선택 → 1인분 자동 채움 → 200g로 변경 시 재계산', r1.ok && r1.before.includes(`${stewFood.totalAmount}g`), `검색 ${r1.ms}ms · 처음: ${r1.before.split('\n').join(' ')} → 바꾼 뒤: ${r1.after.split('\n').join(' ')}`);
  await shot(a.win, '02-stew-picker');
  await a.win.getByRole('dialog').getByRole('button', { name: '기록', exact: true }).click();
  await a.win.getByRole('dialog').waitFor({ state: 'detached' });

  // 3. 가공식품: 컵라면 → 총내용량 1개 → 2개로 변경
  const cups = await callApi(a.win, 'foods.search', '컵라면');
  const cup = cups.find((f) => f.kind === '가공식품' && f.totalAmount && f.maker && f.carb != null);
  check('컵라면 검색: 가공식품 후보(브랜드 표시)', !!cup, cup && `${cups.length}개 중 ${cup.name} · ${cup.maker} · 100g당 ${cup.kcal}kcal · 총내용량 ${cup.totalAmount}g`);
  const expectCup = Math.round(cup.kcal * (cup.totalAmount * 2) / cup.basisAmount);
  const r2 = await pickAndSave(a.win, { query: '컵라면', match: cup.name, mode: '총내용량(1개) 배수', value: 2, expectKcal: expectCup, slot: '저녁' });
  check('컵라면 선택 → 총내용량 1개 → 2개로 변경 시 재계산', r2.ok, `검색 ${r2.ms}ms · ${r2.after.split('\n').join(' ')}`);
  await shot(a.win, '03-cup-picker');
  await a.win.getByRole('dialog').getByRole('button', { name: '기록', exact: true }).click();
  await a.win.getByRole('dialog').waitFor({ state: 'detached' });
  const day1 = await callApi(a.win, 'diet.day', today);
  const expTotal = Math.round(stewFood.kcal * 2) + expectCup;
  check('저장 후 오늘 합계', day1.sum.totals.kcal === expTotal, `${day1.sum.totals.kcal}kcal (기대 ${expTotal})`);
  const lunch = day1.meals.find((m) => m.slot === 'lunch');
  check('기록에 음식명·섭취량·당시 영양값·출처 저장', lunch.name === '김치찌개' && lunch.nutrition.amount === 200 && lunch.nutrition.source === 'kfind' && /식품영양성분DB/.test(lunch.nutrition.sourceName) && lunch.nutrition.basis?.kcal === stewFood.kcal, `${lunch.portion} · ${lunch.nutrition.kcal}kcal · ${lunch.nutrition.sourceName}`);
  await a.win.locator('.sidebar').getByRole('button', { name: '식단', exact: true }).click();
  await a.win.getByRole('tab', { name: '하루 기록' }).click();
  await shot(a.win, '04-diet-day');

  // 4. 검색에 없는 음식 → 기존 수동 입력
  await a.win.keyboard.press('Control+Shift+M');
  await a.win.getByLabel('식품 검색').fill('두루표 비밀 반찬');
  await a.win.getByText(/검색 결과가 없어요/).waitFor();
  check('검색에 없으면 직접 입력 안내', await a.win.getByRole('button', { name: '직접 입력' }).last().isVisible());
  await a.win.keyboard.press('Escape');
  await quit(a);

  // 5. 재시작 + 오프라인
  a = await launch();
  await a.app.evaluate(async ({ session }) => {
    session.defaultSession.enableNetworkEmulation({ offline: true });
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, cb) => cb({ cancel: true }));
  });
  const off = await a.win.evaluate(() => navigator.onLine);
  const t0 = Date.now();
  const again = await callApi(a.win, 'foods.search', '컵라면');
  check('재시작 후 오프라인에서도 검색', again.length > 0 && again.some((f) => f.key === cup.key), `navigator.onLine=${off} · ${again.length}개 · ${Date.now() - t0}ms`);
  const r3 = await pickAndSave(a.win, { query: '신라면', match: '농심', mode: null, value: 1, expectKcal: '' });
  check('오프라인 자동완성 화면', r3.after.length > 0, r3.after.split('\n').join(' '));
  await shot(a.win, '05-offline-search');
  await a.win.keyboard.press('Escape');
  const day2 = await callApi(a.win, 'diet.day', today);
  check('재시작 후 기록·합계 그대로', day2.sum.totals.kcal === expTotal, `${day2.sum.totals.kcal}kcal`);

  // 6. 같은 음식 DB를 다시 가져오기 → 중복 없음, 기록·합계 그대로
  const imp2 = await importViaUi(a, [foodFile], '06-reimport');
  const st2 = await callApi(a.win, 'foods.status');
  const food2 = st2.catalog.find((c) => c.kind === '음식');
  check('같은 파일 다시 가져오기 → 중복 없음', food2.count === byKind['음식'].count && st2.officialCount === st.officialCount, `음식 ${food2.count} · 전체 ${st2.officialCount} · ${imp2.secs}초`);
  const day3 = await callApi(a.win, 'diet.day', today);
  check('다시 가져온 뒤에도 이전 식단·합계 유지', day3.sum.totals.kcal === expTotal && JSON.stringify(day3.meals.map((m) => m.nutrition)) === JSON.stringify(day1.meals.map((m) => m.nutrition)), `${day3.sum.totals.kcal}kcal`);

  // 7. 손상된 파일로 갱신 실패 → 기존 검색 DB 계속 사용
  const broken = path.join(userData, 'broken.xlsx');
  fs.writeFileSync(broken, fs.readFileSync(foodFile).subarray(0, 200000));
  await mockDialog(a.app, [broken]);
  await a.win.locator('.sidebar').getByRole('button', { name: '식단', exact: true }).click();
  await a.win.getByRole('tab', { name: '식품 DB' }).click();
  await a.win.getByRole('button', { name: '파일 가져오기' }).first().click();
  await a.win.getByRole('dialog').getByRole('button', { name: '파일 가져오기' }).click();
  await a.win.getByText(/기존 식품 DB는 그대로/).waitFor({ timeout: 60000 });
  await shot(a.win, '07-broken-file');
  await a.win.keyboard.press('Escape');
  const st3 = await callApi(a.win, 'foods.status');
  const s3 = await callApi(a.win, 'foods.search', '김치찌개');
  check('손상 파일 거절 후에도 기존 검색 DB 사용', st3.officialCount === st.officialCount && s3.length > 0, `전체 ${st3.officialCount} · 김치찌개 ${s3.length}개`);
  await quit(a);
} catch (e) {
  check('예외', false, String(e?.stack ?? e));
}
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(shots, 'results.json'), JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
