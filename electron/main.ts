// Electron 메인 프로세스: 창·트레이·알림·예약 스캔·게임 자동 갱신·백업.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, safeStorage, shell, Tray } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { SqlJsStatic } from 'sql.js';
import { DuruApi, ValidationError } from '../src/services/api';
import { SCHEMA_VERSION, Store } from '../src/storage/db';
import { decodeKorean } from '../src/domain/foodImport';
import { FoodCatalog } from '../src/catalog/catalog';
import { importKfindFile, ImportReport } from '../src/catalog/importer';
import { AiError, Summarizer, testSummarizer } from '../src/services/ai';
import { ANTHROPIC_MODELS, anthropicSummarizer } from '../src/services/anthropic';
import { defaultFetch } from '../src/services/collector';
import { runScan, ReminderSlot } from '../src/domain/reminders';
import { kstDate, kstToEpoch } from '../src/domain/dates';
import { isSafeHttpUrl } from '../src/domain/games';
import { checkNow, installNow, setupUpdater, updateStatus } from './updater';
import { renderPage } from './render';

const APP_ID = 'app.duru.assistant';
const isDev = !app.isPackaged;
const startHidden = process.argv.includes('--hidden');
// 테스트·검증용: 데이터 디렉터리를 바꿀 수 있다.
if (process.env.DURU_USER_DATA) app.setPath('userData', process.env.DURU_USER_DATA);

const resDir = isDev ? path.join(__dirname, '..', 'resources') : process.resourcesPath;
const charDir = path.join(resDir, 'characters', 'duru');
const wasmPath = isDev ? path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm') : path.join(process.resourcesPath, 'sql-wasm.wasm');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let api: DuruApi;
let SQL: SqlJsStatic;
let quitting = false;
let refreshing = false;
let trayHintShown = false;

const dataDir = () => app.getPath('userData');
const dbPath = () => path.join(dataDir(), 'duru.sqlite');
const backupDir = () => path.join(dataDir(), 'backups');

function writeAtomic(file: string, data: Uint8Array) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

// ---------- 식약처 식품 카탈로그(별도 파일) ----------
const catalogPath = () => path.join(dataDir(), 'food-catalog.sqlite');
let catalog: FoodCatalog | null = null;

/** 저장된 카탈로그를 연다. 파일이 손상됐으면 옆으로 치워 두고 빈 상태로 시작한다(식사 기록과는 무관). */
function openCatalog() {
  const file = catalogPath();
  if (!fs.existsSync(file)) return;
  const data = fs.readFileSync(file);
  if (FoodCatalog.check(SQL, data)) { catalog = FoodCatalog.open(SQL, data); return; }
  fs.renameSync(file, `${file}.broken-${Date.now()}`);
}

interface ImportState { running: boolean; fileName: string; index: number; files: number; ratio: number; rows: number; reports: ImportReport[]; error: string | null; finishedAt: number | null }
let importState: ImportState = { running: false, fileName: '', index: 0, files: 0, ratio: 0, rows: 0, reports: [], error: null, finishedAt: null };

/**
 * K-FIND 엑셀 파일들을 차례로 가져온다. 파일마다: 지금 카탈로그 사본에 그 구분(음식·가공식품)만 통째로 바꿔 넣고
 * → 임시 파일에 쓰고 → 이름을 바꿔 교체 → 메모리의 카탈로그를 바꾼다. 어느 단계에서든 실패하면 기존 카탈로그를 그대로 쓴다.
 */
async function importCatalogFiles(files: string[]): Promise<ImportState> {
  if (importState.running) throw new ValidationError('이미 가져오는 중이에요.');
  importState = { running: true, fileName: '', index: 0, files: files.length, ratio: 0, rows: 0, reports: [], error: null, finishedAt: null };
  try {
    for (const [i, file] of files.entries()) {
      importState = { ...importState, index: i, fileName: path.basename(file), ratio: 0, rows: 0 };
      const current = fs.existsSync(catalogPath()) ? fs.readFileSync(catalogPath()) : null;
      const { bytes, report } = await importKfindFile(SQL, current, file, { onProgress: (ratio, rows) => { importState = { ...importState, ratio, rows }; } });
      fs.mkdirSync(dataDir(), { recursive: true });
      writeAtomic(catalogPath(), bytes);
      const next = FoodCatalog.open(SQL, bytes);
      const prev = catalog;
      catalog = next;
      prev?.close();
      importState = { ...importState, reports: [...importState.reports, report], ratio: 1 };
      notifyChanged();
    }
  } catch (e: any) {
    importState = { ...importState, error: e instanceof ValidationError || e?.name === 'Error' ? String(e.message) : String(e?.message ?? e) };
    throw new ValidationError(`${importState.fileName}: ${e?.message ?? e} (기존 식품 DB는 그대로 쓸 수 있어요)`);
  } finally {
    importState = { ...importState, running: false, finishedAt: Date.now() };
  }
  return importState;
}

function persist(data: Uint8Array) {
  writeAtomic(dbPath(), data);
}

function openStore(): Store {
  fs.mkdirSync(dataDir(), { recursive: true });
  const file = dbPath();
  let data: Uint8Array | null = null;
  if (fs.existsSync(file)) data = fs.readFileSync(file);
  // 스키마를 올리기 전에 원본을 그대로 보관한다(업데이트 전 상태로 되돌릴 수 있게).
  if (data) {
    const info = Store.inspect(SQL, data);
    if (info.ok && info.version < SCHEMA_VERSION) {
      fs.mkdirSync(backupDir(), { recursive: true });
      fs.writeFileSync(path.join(backupDir(), `pre-migrate-v${info.version}-${kstDate(Date.now())}.sqlite`), data);
    }
  }
  const store = Store.create(SQL, data, persist);
  persist(store.export());
  return store;
}

/** 하루 한 번 자동 백업(최근 7개 보관) */
function autoBackup() {
  fs.mkdirSync(backupDir(), { recursive: true });
  const name = `auto-${kstDate(Date.now())}.sqlite`;
  const file = path.join(backupDir(), name);
  if (!fs.existsSync(file)) writeAtomic(file, api.store.export());
  const autos = fs.readdirSync(backupDir()).filter((f) => f.startsWith('auto-')).sort();
  for (const f of autos.slice(0, Math.max(0, autos.length - 7))) fs.rmSync(path.join(backupDir(), f), { force: true });
}

function notifyChanged() {
  win?.webContents.send('duru:changed');
}

function showWindow(target?: string) {
  if (!win) createWindow();
  if (win!.isMinimized()) win!.restore();
  win!.show();
  win!.focus();
  if (target) win!.webContents.send('duru:navigate', target);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Duru – 일상 계획 어시스턴트',
    backgroundColor: '#f4f1ea',
    icon: path.join(resDir, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => { if (!startHidden || process.env.DURU_SHOW) win?.show(); });
  // 외부 페이지는 앱 안에서 열지 않는다(공지 HTML을 실행하지 않음). 기본 브라우저로만 연다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (isSafeHttpUrl(url)) shell.openExternal(url); }
  });
  win.on('close', (e) => {
    if (quitting) return;
    if (api.store.getSettings().closeToTray) {
      e.preventDefault();
      win?.hide();
      if (!trayHintShown && Notification.isSupported()) {
        trayHintShown = true;
        new Notification({ title: '두루', body: '트레이에서 계속 알림을 챙길게요. 종료는 트레이 메뉴에서 할 수 있어요.', silent: true }).show();
      }
    }
  });
  win.on('closed', () => { win = null; });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(resDir, process.platform === 'win32' ? 'tray.png' : 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Duru – 일상 계획 어시스턴트');
  const menu = Menu.buildFromTemplate([
    { label: '두루 열기', click: () => showWindow() },
    { label: '일정 추가', click: () => showWindow('event.add') },
    { label: '컨디션 기록', click: () => showWindow('checkin') },
    { label: '식사 기록', click: () => showWindow('meal.add') },
    { type: 'separator' },
    { label: '게임 소식 새로고침', click: () => refreshGames(true) },
    { label: '알림 확인(지금 스캔)', click: () => tick() },
    { type: 'separator' },
    { label: '종료', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => showWindow());
  tray.on('double-click', () => showWindow());
}

function sendNotification(slot: ReminderSlot) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: slot.title, body: slot.body, icon: path.join(charDir, 'portraits', 'default.png') });
  n.on('click', () => showWindow(slot.kind === 'anniversary' ? 'anniv' : 'today'));
  n.show();
}

/** 예약 스캔. 발송 이력을 먼저 저장한 뒤 알린다. */
function tick() {
  const now = Date.now();
  const s = api.store.getSettings();
  const today = kstDate(now);
  const briefings = [
    { id: `briefing-morning-${today}`, title: '두루 아침 브리핑', at: kstToEpoch(today, s.briefingMorning) },
    { id: `briefing-evening-${today}`, title: '두루 저녁 체크인', at: kstToEpoch(today, s.briefingEvening) },
  ].map((b) => ({ ...b, body: '' }));
  const lastScan = s.lastScanAt || now; // 첫 실행에는 과거 알림을 쏟아내지 않는다
  let changed = false;
  const res = runScan(
    { events: api.store.listEvents(), anniversaries: api.store.listAnniversaries(), customs: [...api.store.listCustomReminders(), ...briefings], todos: api.store.listTodos() },
    lastScan,
    now,
    s.dnd,
    { tryRecord: (slot, status) => api.store.tryRecordReminder(slot, status, now) },
    (slot) => {
      if (slot.refId.startsWith('briefing-')) {
        const t = api['today.get']();
        sendNotification({ ...slot, body: t.briefing.top.line });
      } else sendNotification(slot);
    },
  );
  if (res.processed.length) changed = true;
  api.store.updateSettings({ lastScanAt: now });
  // 하루 한 번 자동 갱신: 예정 시각이 지났는데 오늘 갱신하지 않았다면(꺼져 있었던 경우 포함) 실행
  const due = kstToEpoch(today, s.gameRefreshTime);
  if (now >= due && s.lastGameRefreshAt < due) refreshGames(false);
  if (kstDate(s.lastScanAt || now) !== today) { autoBackup(); changed = true; }
  if (changed) notifyChanged();
}

// ---------- AI 키: OS 보안 저장소(Windows DPAPI)로 암호화해 파일에 둔다. 평문·로그에 남기지 않는다. ----------
const aiKeyPath = () => path.join(dataDir(), 'ai-key.bin');
function readAiKey(): string | null {
  try {
    if (!fs.existsSync(aiKeyPath()) || !safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(fs.readFileSync(aiKeyPath()));
  } catch { return null; }
}
let summarizerCache: { key: string; model: string; s: Summarizer } | null = null;
// 화면 검증 전용: DURU_TEST_AI=1이면 실제 호출 없이 정해진 '테스트 응답'을 돌려준다(배포본에는 이 변수가 없다).
const TEST_AI = process.env.DURU_TEST_AI === '1'
  ? testSummarizer((n) => ({ summary: `[테스트 응답] ${n.title.slice(0, 40)} 공지예요.`, deadline_quote: (n.body.match(/\d{4}\/\d{2}\/\d{2} \d{2}:\d{2} ~ \d{4}\/\d{2}\/\d{2} \d{2}:\d{2} \(UTC[+-]\d+\)/) ?? [''])[0] }), 'test-response')
  : null;
function currentSummarizer(): Summarizer | null {
  if (TEST_AI) return TEST_AI;
  const key = readAiKey();
  if (!key) return null;
  const model = api.store.getSettings().ai.model;
  if (!summarizerCache || summarizerCache.key !== key || summarizerCache.model !== model) summarizerCache = { key, model, s: anthropicSummarizer(key, model) };
  return summarizerCache.s;
}

async function refreshGames(manual: boolean) {
  if (refreshing) return;
  refreshing = true;
  try {
    await api['games.refresh']();
    await api['ai.summarizePending']().catch(() => undefined); // 켜져 있고 키가 있을 때만 동작
  } catch (e) {
    console.error('game refresh failed', e);
    if (!manual) api.store.updateSettings({ lastGameRefreshAt: Date.now() }); // 실패해도 하루 한 번만 재시도
  } finally {
    refreshing = false;
    notifyChanged();
  }
}

// ---------- IPC ----------
const MAIN_ONLY: Record<string, (...a: any[]) => any> = {
  'app.info': () => ({ version: app.getVersion(), dataDir: dataDir(), dbPath: dbPath(), platform: process.platform }),
  'app.character': () => {
    const meta = JSON.parse(fs.readFileSync(path.join(charDir, 'character.json'), 'utf8'));
    const portraits: Record<string, string> = {};
    for (const [k, v] of Object.entries<any>(meta.expressions)) {
      portraits[k] = `data:image/png;base64,${fs.readFileSync(path.join(charDir, v.file)).toString('base64')}`;
    }
    return { meta, portraits };
  },
  'app.openExternal': (url: string) => {
    if (!isSafeHttpUrl(url)) throw new ValidationError('http(s) 링크만 열 수 있어요.');
    return shell.openExternal(url);
  },
  'app.openDataDir': () => shell.openPath(dataDir()),
  'app.setAutoLaunch': (on: boolean) => {
    if (process.platform === 'win32' || process.platform === 'darwin') app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
    return api.store.updateSettings({ autoLaunch: on });
  },
  'app.testNotification': () => {
    sendNotification({ key: 'test', kind: 'custom', refId: 'test', fireAt: Date.now(), title: '두루 알림 테스트', body: '알림이 잘 보이면 준비 완료예요.' });
    return Notification.isSupported();
  },
  'app.scanNow': () => tick(),
  'update.status': () => updateStatus(),
  'update.check': () => checkNow(),
  'update.install': () => installNow(),
  'games.refreshAll': async () => { await refreshGames(true); return api.store.listSources(); },
  /**
   * 식약처 식품영양성분 DB 파일을 골라 이 PC 안의 검색 DB로 가져온다(여러 개 선택 가능).
   * K-FIND 엑셀(.xlsx: 음식 DB·가공식품 DB)은 별도 카탈로그로, 예전 CSV/JSON은 기존 방식으로 가져온다.
   * paths를 주면 대화상자 없이 그 파일을 쓴다(자동 검증용).
   */
  'foods.importFile': async (paths?: string[]) => {
    let files = Array.isArray(paths) ? paths.map(String) : [];
    if (!files.length) {
      const r = await dialog.showOpenDialog(win!, { title: '식품영양성분 DB 파일 가져오기', properties: ['openFile', 'multiSelections'], filters: [{ name: '식약처 식품영양성분 DB (xlsx, CSV, JSON)', extensions: ['xlsx', 'csv', 'json'] }] });
      if (r.canceled || !r.filePaths.length) return null;
      files = r.filePaths;
    }
    const xlsx = files.filter((f) => /\.xlsx$/i.test(f));
    const legacy = files.filter((f) => !/\.xlsx$/i.test(f));
    const out: { catalog: ImportReport[]; legacy: { fileName: string; count: number; skipped: number }[] } = { catalog: [], legacy: [] };
    for (const file of legacy) {
      if (fs.statSync(file).size > 300 * 1024 * 1024) throw new ValidationError('파일이 너무 커요(300MB 초과).');
      const { text, encoding } = decodeKorean(fs.readFileSync(file));
      const r = api['foods.import'](text, path.basename(file), encoding);
      out.legacy.push({ fileName: path.basename(file), count: r.count, skipped: r.skipped });
    }
    if (xlsx.length) out.catalog = (await importCatalogFiles(xlsx)).reports;
    return out;
  },
  'foodImport.status': () => importState,
  'ai.setKey': (key: string) => {
    const k = String(key ?? '').trim();
    if (k.length < 20 || /\s/.test(k)) throw new ValidationError('API 키 형식을 확인해 주세요.');
    if (!safeStorage.isEncryptionAvailable()) throw new ValidationError('이 PC에서 OS 보안 저장소를 쓸 수 없어 키를 저장하지 않았어요.');
    fs.mkdirSync(dataDir(), { recursive: true });
    writeAtomic(aiKeyPath(), safeStorage.encryptString(k));
    summarizerCache = null;
    return true;
  },
  'ai.clearKey': () => { fs.rmSync(aiKeyPath(), { force: true }); summarizerCache = null; return true; },
  'ai.models': () => ANTHROPIC_MODELS,
  /** 키 확인: 앱에 들어 있는 고정 예시 공지(개인 데이터 없음)로 실제 요청을 한 번 보낸다. */
  'ai.testKey': async () => {
    const sm = currentSummarizer();
    if (!sm) throw new ValidationError('저장된 키가 없어요.');
    try {
      const raw = await sm.summarize({ game: '예시 게임', title: '연결 확인용 예시 공지', publishedDate: '2026-12-01', body: '점검 안내: 12월 10일 오전 점검이 있습니다. 점검 중에는 접속할 수 없습니다. 보상으로 재화 100개를 지급합니다.' });
      return { ok: true, model: sm.model, sample: String(raw.summary ?? '').slice(0, 160) };
    } catch (e) {
      throw new ValidationError(e instanceof AiError ? e.message : '연결 확인에 실패했어요.');
    }
  },
  'backup.export': async () => {
    const r = await dialog.showSaveDialog(win!, { title: '백업 저장', defaultPath: `duru-backup-${kstDate(Date.now())}.sqlite`, filters: [{ name: 'Duru 백업', extensions: ['sqlite'] }] });
    if (r.canceled || !r.filePath) return null;
    writeAtomic(r.filePath, api.store.export());
    return r.filePath;
  },
  'backup.restore': async () => {
    const r = await dialog.showOpenDialog(win!, { title: '백업 복원', properties: ['openFile'], filters: [{ name: 'Duru 백업', extensions: ['sqlite'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return restoreFrom(r.filePaths[0]);
  },
};

function restoreFrom(file: string) {
  const data = fs.readFileSync(file);
  const check = Store.inspect(SQL, data);
  if (!check.ok) throw new ValidationError(check.reason ?? '복원할 수 없는 파일이에요.');
  fs.mkdirSync(backupDir(), { recursive: true });
  writeAtomic(path.join(backupDir(), `pre-restore-${Date.now()}.sqlite`), api.store.export());
  const next = Store.create(SQL, data, persist);
  persist(next.export());
  api.store.db.close();
  api.store = next;
  // 복원 이후 지난 예약을 한꺼번에 팝업하지 않도록 스캔 기준을 지금으로
  api.store.updateSettings({ lastScanAt: Date.now() });
  notifyChanged();
  return file;
}

/** 읽기 전용 호출은 변경 알림을 보내지 않는다(화면 재조회 루프 방지). */
const READ_ONLY = /(\.(get|list|lists|models|range|items|feedback|recommend|suggestTags|parseTimes|info|character|log|today|search|status|energy|day|week|now|aiStatus))$/;

function setupIpc() {
  ipcMain.handle('duru:call', async (_e, method: string, args: unknown[]) => {
    try {
      let fn: any = MAIN_ONLY[method];
      let self: any = null;
      if (!fn) {
        if (!/^[a-z]+(\.[a-zA-Z]+)+$/.test(method)) throw new Error('unknown method');
        fn = (api as any)[method];
        self = api;
      }
      if (typeof fn !== 'function') throw new Error(`unknown method: ${method}`);
      const result = await fn.apply(self, Array.isArray(args) ? args : []);
      if (!READ_ONLY.test(method)) queueMicrotask(() => notifyChanged());
      return { ok: true, result };
    } catch (e: any) {
      return { ok: false, error: e instanceof ValidationError ? e.message : `처리 중 문제가 생겼어요: ${e?.message ?? e}` };
    }
  });
}

// ---------- 시작 ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.setAppUserModelId(APP_ID);
  app.whenReady().then(async () => {
    SQL = await initSqlJs({ locateFile: () => wasmPath });
    const store = openStore();
    try { openCatalog(); } catch (e) { console.error('food catalog open failed', e); }
    api = new DuruApi(store, { catalog: () => catalog, now: () => Date.now(), fetchText: (() => { const plain = defaultFetch(); return (url: string, opts?: { render?: boolean }) => (opts?.render ? renderPage(url) : plain(url)); })(), summarizer: currentSummarizer, hasAiKey: () => TEST_AI != null || readAiKey() != null });
    setupIpc();
    createWindow();
    createTray();
    autoBackup();
    tick();
    setInterval(tick, 30_000);
    powerMonitor.on('resume', () => setTimeout(tick, 2000));
    powerMonitor.on('unlock-screen', () => tick());
    setupUpdater({
      getWindow: () => win,
      onChange: () => notifyChanged(),
      onDownloaded: (v) => {
        fs.mkdirSync(backupDir(), { recursive: true });
        writeAtomic(path.join(backupDir(), `pre-update-${app.getVersion()}-to-${v.replace(/[^0-9a-z.-]/gi, '')}.sqlite`), api.store.export());
      },
      beforeQuit: () => { quitting = true; },
    });
    if (process.env.DURU_SMOKE) runSmoke();
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { /* 트레이에 남는다 */ });
}

/** 자동 검증용: 창을 띄운 뒤 화면을 캡처하고 종료한다. */
async function runSmoke() {
  const out = process.env.DURU_SMOKE!;
  await new Promise((r) => setTimeout(r, 2500));
  for (const view of (process.env.DURU_SMOKE_VIEWS ?? 'today').split(',')) {
    win?.webContents.send('duru:navigate', view);
    await new Promise((r) => setTimeout(r, 900));
    const img = await win!.webContents.capturePage();
    fs.writeFileSync(path.join(out, `${view.replace(/[^a-z.]/g, '_')}.png`), img.toPNG());
  }
  quitting = true;
  app.quit();
}
