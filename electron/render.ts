// 공식 공지 화면 읽기: 스크립트로 목록을 그리는 공식 페이지를 화면에 보이지 않는 창으로 열고,
// 목록이 다 그려지면 링크(주소·글자)만 꺼내 온다. 일정·건강 등 사용자 데이터는 싣지 않고,
// 매번 새 임시 세션(쿠키·로그인 없음)으로 연다. 팝업·다운로드·권한 요청은 모두 막는다.
import { BrowserWindow, session } from 'electron';
import { renderedAdapter, RenderedSnapshot } from '../src/services/adapters';

const LOAD_TIMEOUT_MS = 30_000;
const SETTLE_MAX_MS = 20_000;
const POLL_MS = 1_000;

// 페이지 안에서 실행: 링크와 그 줄의 글자, 가까운 영역 제목만 모은다.
const SNAPSHOT_JS = `(() => {
  const clip = (s, n) => String(s || '').replace(/[ \\t]+/g, ' ').trim().slice(0, n);
  const sectionOf = (a) => {
    let el = a.parentElement;
    for (let i = 0; el && i < 8; i++, el = el.parentElement) {
      const hs = el.querySelectorAll('h1,h2,h3,h4,[class*="title" i],[class*="tit" i]');
      for (const h of hs) {
        if (h.contains(a) || a.contains(h)) continue;
        if (h.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) {
          const t = clip(h.innerText, 60);
          if (t && t.length <= 40) return t;
        }
      }
    }
    return '';
  };
  const links = [];
  for (const a of Array.from(document.querySelectorAll('a[href]')).slice(0, 1500)) {
    const href = a.href;
    if (!/^https?:/i.test(href)) continue;
    const row = a.closest('li,tr,article,[role="listitem"],[class*="item" i],[class*="row" i]') || a.parentElement || a;
    links.push({ href, text: clip(a.innerText, 400), ctx: clip(row.innerText, 500), section: sectionOf(a) });
  }
  return { url: location.href, text: clip(document.body ? document.body.innerText : '', 5000), links };
})()`;

const PARTITION = 'duru-render'; // 'persist:'가 없어 디스크에 남지 않는 메모리 전용 세션
let prepared = false;
let queue: Promise<unknown> = Promise.resolve();

function renderSession() {
  const ses = session.fromPartition(PARTITION);
  if (!prepared) {
    prepared = true;
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (e) => e.preventDefault());
  }
  return ses;
}

/** 한 번에 한 페이지씩 연다(새로고침이 겹쳐도 창이 여러 개 뜨지 않게). */
export function renderPage(url: string): Promise<{ status: number; body: string; contentType: string }> {
  const run = queue.then(() => renderOnce(url));
  queue = run.catch(() => undefined);
  return run;
}

async function renderOnce(url: string): Promise<{ status: number; body: string; contentType: string }> {
  const ses = renderSession();
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 2000,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, images: false, backgroundThrottling: false, spellcheck: false },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  let status = 0;
  win.webContents.on('did-navigate', (_e, _u, code) => { status = code || status; });
  ses.webRequest.onHeadersReceived((d, cb) => { if (d.resourceType === 'mainFrame' && d.webContentsId === win.webContents.id) status = d.statusCode; cb({}); });
  try {
    await Promise.race([
      win.loadURL(url).catch((e: any) => { if (e?.code !== 'ERR_ABORTED' && status < 400) throw new Error(`페이지를 열지 못했어요 (${e?.code ?? e?.message ?? e})`); }),
      new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('시간 초과'), { name: 'AbortError' })), LOAD_TIMEOUT_MS)),
    ]);
    if (status >= 400) return { status, body: '', contentType: 'text/html' };
    const until = Date.now() + SETTLE_MAX_MS;
    let snap: RenderedSnapshot | null = null;
    while (true) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      if (win.isDestroyed()) throw new Error('화면 읽기 창이 닫혔어요.');
      snap = (await win.webContents.executeJavaScript(SNAPSHOT_JS, true)) as RenderedSnapshot;
      let ready = false;
      try { ready = renderedAdapter.parse(JSON.stringify(snap), url).length > 0; } catch { /* 아직 그리는 중 */ }
      if (ready || Date.now() > until) break;
    }
    return { status: status || 200, body: JSON.stringify(snap), contentType: 'application/json' };
  } finally {
    // 불러오기 실패 직후 같은 틱에서 창을 없애면 Electron이 멈출 수 있어 한 박자 뒤에 정리한다.
    setTimeout(() => {
      if (!win.isDestroyed()) win.destroy();
      ses.clearStorageData().catch(() => undefined); // 쿠키·저장소를 매번 비운다
    }, 0);
  }
}
