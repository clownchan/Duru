// 공통 수집기: 가져오기 → 어댑터 해석 → 정규화 → 중복 제거 → 캐시 저장.
// 요청에는 일정·건강 등 사용자 데이터를 싣지 않는다(쿠키·식별 헤더 없음, 공개 URL만 GET).
import { GameSource, normalizeItem, SourceStatus } from '../domain/games';
import { newId, Store } from '../storage/db';
import { ADAPTERS, detectPreparing, ParseError, PreparingPageError } from './adapters';

/** render: 스크립트로 그리는 페이지를 숨은 창으로 열어 링크 목록(JSON)을 받아 온다. 지원하지 않는 환경에서는 예외를 던진다. */
export type FetchText = (url: string, opts?: { render?: boolean }) => Promise<{ status: number; body: string; contentType: string }>;

export interface SourceResult {
  sourceId: string;
  status: SourceStatus;
  message: string;
  added: number;
  found: number;
}

export const USER_AGENT = 'Duru/0.3 (desktop; public notice reader)';

export function defaultFetch(timeoutMs = 15000): FetchText {
  return async (url) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: ctrl.signal,
        credentials: 'omit',
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/rss+xml,application/atom+xml,application/xml;q=0.9,application/json;q=0.9,*/*;q=0.5', 'Accept-Language': 'ko-KR,ko;q=0.9' },
      } as RequestInit);
      const body = (await res.text()).slice(0, 3_000_000);
      return { status: res.status, body, contentType: res.headers.get('content-type') ?? '' };
    } finally {
      clearTimeout(t);
    }
  };
}

export async function collectSource(store: Store, src: GameSource, fetchText: FetchText, now = Date.now()): Promise<SourceResult> {
  const adapter = ADAPTERS[src.type];
  const finish = (status: SourceStatus, message: string, added = 0, found = 0): SourceResult => {
    store.setSourceStatus(src.id, status, message, now);
    return { sourceId: src.id, status, message, added, found };
  };
  if (!adapter || !adapter.auto) return finish('link', '링크 모드: 공식 페이지를 열어 확인하고 필요하면 수동으로 등록해요.');
  let res;
  try {
    res = await fetchText(src.url, src.type === 'rendered' ? { render: true } : undefined);
  } catch (e: any) {
    return finish('network', `네트워크 오류: ${e?.name === 'AbortError' ? '시간 초과' : e?.message ?? e}`);
  }
  if (res.status === 401 || res.status === 403 || res.status === 451) return finish('blocked', `접근 제한 (HTTP ${res.status}). 로그인이나 우회 없이 링크 모드로 확인하세요.`);
  if (res.status === 429) return finish('network', '요청이 너무 많다는 응답(HTTP 429)이에요. 나중에 다시 시도해요.');
  if (res.status >= 400) return finish('network', `HTTP ${res.status} 응답`);
  let parsed;
  try {
    parsed = adapter.parse(res.body, src.url);
  } catch (e) {
    if (e instanceof PreparingPageError) return finish('preparing', '공식 페이지가 준비 중이에요. 이전 소식은 그대로 둬요.');
    if (e instanceof ParseError) return finish(detectPreparing(res.body) ? 'preparing' : 'parse', (e as Error).message);
    return finish('parse', `해석 실패: ${(e as Error).message}`);
  }
  if (!parsed.length) return finish('empty', '피드는 정상이지만 글이 없어요.');
  const items = parsed.map((p) => normalizeItem(p, src, now, () => newId('gi_'))).filter((x): x is NonNullable<typeof x> => !!x);
  const added = store.insertGameItems(items);
  return finish('ok', `${items.length}건 확인, 새 소식 ${added}건`, added, items.length);
}

export async function collectAll(store: Store, fetchText: FetchText, now = Date.now(), onlySourceId?: string): Promise<SourceResult[]> {
  const games = new Map(store.listGames().map((g) => [g.id, g]));
  const sources = store.listSources().filter((s) => (onlySourceId ? s.id === onlySourceId : s.enabled && games.get(s.gameId)?.enabled));
  const out: SourceResult[] = [];
  for (const s of sources) out.push(await collectSource(store, s, fetchText, now));
  return out;
}
