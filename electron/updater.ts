// 자동 업데이트: GitHub Releases(clownchan/Duru)에서 새 버전을 확인하고 내려받는다.
// - 설치본: 백그라운드로 내려받은 뒤 "지금 재시작할까요?"를 묻는다. 미루면 앱을 끌 때 설치한다.
// - 포터블(zip): 스스로 바꿀 수 없으니 새 버전이 있다는 것만 알리고 다운로드 페이지를 연다.
// 사용자 데이터(%APPDATA%\Duru)는 설치 폴더와 분리돼 있어 업데이트로 지워지지 않는다.
import { app, BrowserWindow, dialog, Notification, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';

export const RELEASES_URL = 'https://github.com/clownchan/Duru/releases/latest';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export type UpdateState = 'disabled' | 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error';
export interface UpdateStatus {
  state: UpdateState;
  current: string;
  version?: string;
  percent?: number;
  message?: string;
  portable: boolean;
  checkedAt?: number;
}

interface Hooks {
  getWindow: () => BrowserWindow | null;
  onChange: () => void;
  /** 새 버전을 받아 둔 직후 호출(설치 전 데이터 백업). */
  onDownloaded: (version: string) => void;
  /** 설치를 위해 종료하기 직전에 호출(트레이에 남지 않고 실제로 종료되게). */
  beforeQuit: () => void;
}

const isPortable = () => !fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall Duru.exe'));

let status: UpdateStatus = { state: 'disabled', current: app.getVersion(), portable: false };
let hooks: Hooks;
let asked = false;

function set(p: Partial<UpdateStatus>) {
  status = { ...status, ...p };
  hooks?.onChange();
}

export const updateStatus = () => status;

export function setupUpdater(h: Hooks) {
  hooks = h;
  // 개발 실행·리눅스 검증 빌드에서는 끈다(Windows 배포본에서만 동작).
  if (!app.isPackaged || process.platform !== 'win32' || process.env.DURU_NO_UPDATE) return;
  const portable = isPortable();
  status = { state: 'idle', current: app.getVersion(), portable };
  autoUpdater.autoDownload = !portable;
  autoUpdater.autoInstallOnAppQuit = !portable;
  autoUpdater.allowPrerelease = false;
  autoUpdater.disableDifferentialDownload = true;
  autoUpdater.logger = null;

  autoUpdater.on('checking-for-update', () => set({ state: 'checking', message: undefined }));
  autoUpdater.on('update-not-available', () => set({ state: 'latest', checkedAt: Date.now(), version: undefined }));
  autoUpdater.on('update-available', (info) => {
    set({ state: portable ? 'available' : 'downloading', version: info.version, percent: 0, checkedAt: Date.now() });
    if (portable) notify('새 버전이 나왔어요', `두루 ${info.version}이 나왔어요. 설정 > 업데이트에서 받을 수 있어요.`);
  });
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    try { hooks.onDownloaded(info.version); } catch (e) { console.error('pre-update backup failed', e); }
    set({ state: 'ready', version: info.version, percent: 100 });
    promptRestart(info.version);
  });
  autoUpdater.on('error', (e) => {
    console.error('update failed', e);
    set({ state: 'error', message: friendly(e), checkedAt: Date.now() });
  });

  setTimeout(() => checkNow(), 15_000);
  setInterval(() => { if (status.state !== 'ready' && status.state !== 'downloading') checkNow(); }, CHECK_EVERY_MS);
}

function friendly(e: unknown): string {
  const m = String((e as any)?.message ?? e);
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|net::|getaddrinfo/i.test(m)) return '인터넷에 연결할 수 없어 확인하지 못했어요.';
  if (/sha512|checksum/i.test(m)) return '받은 파일이 손상돼 설치하지 않았어요. 다음에 다시 받아요.';
  if (/404|No published versions|Unable to find latest version/i.test(m)) return '아직 올라온 업데이트가 없어요.';
  return '업데이트를 확인하지 못했어요. 나중에 다시 시도할게요.';
}

function notify(title: string, body: string) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on('click', () => { const w = hooks.getWindow(); w?.show(); w?.focus(); });
  n.show();
}

async function promptRestart(version: string) {
  if (asked) return;
  asked = true;
  const w = hooks.getWindow();
  if (!w || !w.isVisible()) {
    notify('업데이트 준비 완료', `두루 ${version}을 받아 뒀어요. 앱을 다시 켤 때 자동으로 바뀌어요.`);
    return;
  }
  const r = await dialog.showMessageBox(w, {
    type: 'info',
    title: '두루 업데이트',
    message: `새 버전(${version})을 받아 뒀어요.`,
    detail: '지금 재시작하면 바로 새 버전으로 바뀌어요. 기록한 데이터는 그대로 남아요.\n나중에를 고르면 두루를 종료할 때 설치돼요.',
    buttons: ['지금 재시작', '나중에'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (r.response === 0) installNow();
}

export async function checkNow(): Promise<UpdateStatus> {
  if (status.state === 'disabled') return status;
  if (status.state === 'ready') { asked = false; promptRestart(status.version!); return status; }
  try { await autoUpdater.checkForUpdates(); } catch { /* error 이벤트에서 처리 */ }
  return status;
}

export function installNow() {
  if (status.portable) { shell.openExternal(RELEASES_URL); return false; }
  if (status.state !== 'ready') return false;
  hooks.beforeQuit();
  // 조용히 설치한 뒤 새 버전을 다시 실행한다.
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
  return true;
}
