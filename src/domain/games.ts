// 게임 소식 정규화·시각 파싱·정렬·중복 제거. 네트워크와 저장은 다루지 않는다.
import { KST_OFFSET_MS } from './dates';

export type SourceType = 'rss' | 'html-er' | 'hoyo-json' | 'rendered' | 'link';
export type SourceStatus = 'ok' | 'empty' | 'preparing' | 'network' | 'blocked' | 'parse' | 'link' | 'never';
export type Category = 'event' | 'update' | 'broadcast' | 'other';

export const CATEGORY_LABEL: Record<Category, string> = { event: '이벤트·보상', update: '업데이트', broadcast: '방송·출시', other: '소식' };
export const STATUS_LABEL: Record<SourceStatus, string> = {
  ok: '자동 수집 정상',
  empty: '가져올 글 없음',
  preparing: '준비 중 페이지',
  network: '네트워크 실패',
  blocked: '접근 제한',
  parse: '형식 해석 실패',
  link: '링크 모드',
  never: '아직 확인 안 함',
};

export interface Game {
  id: string;
  name: string;
  officialUrl: string;
  enabled: boolean;
  builtin: boolean;
  sort: number;
}

export interface GameSource {
  id: string;
  gameId: string;
  type: SourceType;
  url: string;
  enabled: boolean;
  note: string;
  lastStatus: SourceStatus;
  lastMessage: string;
  lastCheckedAt: number | null;
  lastOkAt: number | null;
}

/** 어댑터가 원문에서 그대로 뽑은 값. 요약은 원문 문장 발췌이며 생성하지 않는다. */
export interface ParsedItem {
  extId: string | null;
  url: string | null;
  title: string;
  excerpt: string;
  publishedAt: number | null;
  /** 공지 본문 텍스트(공개 원문). AI 요약 입력과 원문 버전 비교에만 쓴다. */
  body?: string | null;
}

export interface GameItem {
  id: string;
  sourceId: string | null; // 수동 등록은 null
  gameId: string;
  extId: string | null;
  normUrl: string | null;
  url: string | null;
  title: string;
  summary: string;
  category: Category;
  publishedAt: number | null;
  startsAt: number | null;
  endsAt: number | null;
  timeText: string | null; // 원문에서 발견했지만 확정하지 못한 시각 표현
  manual: boolean;
  fetchedAt: number;
  body?: string | null;
}

// ---------- URL ----------

const TRACKING = /^(utm_|fbclid$|gclid$|ref$|ref_src$|spm$)/i;

export function normalizeUrl(raw: string | null | undefined, base?: string): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.protocol = 'https:';
  u.hash = '';
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  if ((u.port === '443' || u.port === '80')) u.port = '';
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = '';
  for (const [k, v] of params) u.searchParams.append(k, v);
  let path = u.pathname.replace(/\/+$/, '');
  if (!path) path = '';
  return `${u.protocol}//${u.host}${path}${u.search}`;
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

// ---------- HTML → 텍스트 (실행하지 않음) ----------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|template|iframe)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** 원문 발췌: 앞부분 1~2문장, 최대 120자. 새 문장을 만들지 않는다. */
export function excerpt(text: string, max = 120): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('다. '), cut.lastIndexOf('요. '));
  return (lastStop > 40 ? cut.slice(0, lastStop + 1) : cut).trim() + '…';
}

// ---------- 분류 ----------

export function classify(title: string): Category {
  if (/(이벤트|보상|출석|교환|기간\s*한정|쿠폰|선물|미션|픽업|모집)/.test(title)) return 'event';
  if (/(업데이트|패치|점검|핫픽스|버전|개선|수정 사항|개발자\s*노트)/.test(title)) return 'update';
  if (/(방송|라이브|생방송|쇼케이스|출시|사전\s*등록|오픈|론칭|런칭|발표)/.test(title)) return 'broadcast';
  return 'other';
}

// ---------- 시각 파싱 ----------

export interface ParsedTimes {
  startsAt: number | null;
  endsAt: number | null;
  timeText: string | null; // 시각 표현이 있었지만 확정 못 했을 때 원문 그대로
  confidence: 'explicit' | 'ambiguous' | 'none';
}

const DOW = '(?:\\s*\\((?:[월화수목금토일]|mon|tue|wed|thu|fri|sat|sun)\\)|\\s*[월화수목금토일]요일)?';
const TIME = '\\s*(오전|오후|AM|PM)?\\s*(\\d{1,2})(?::(\\d{2})|\\s*시(?:\\s*(\\d{1,2})\\s*분)?)(?!\\d)';
const FULL = `(\\d{4})\\s*[.\\-/년]\\s*(\\d{1,2})\\s*[.\\-/월]\\s*(\\d{1,2})\\s*일?\\.?${DOW}${TIME}`;
const SHORT = `(\\d{1,2})\\s*[.\\-/월]\\s*(\\d{1,2})\\s*일?\\.?${DOW}${TIME}`;
const RANGE_SEP = '\\s*(?:~|〜|∼|–|—|-|부터)\\s*';

/** 텍스트에서 명시된 시간대 오프셋(분)을 찾는다. 없거나 모호하면 null. */
export function detectTzOffsetMin(text: string): number | null {
  if (/(KST|한국\s*시간|한국\s*표준시|대한민국\s*시간)/i.test(text)) return 540;
  const m = text.match(/(?:UTC|GMT)\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?/i);
  if (m) {
    const sign = m[1] === '+' ? 1 : -1;
    return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  }
  return null;
}

function toHour(ampm: string | undefined, h: number): number | null {
  if (h > 24) return null;
  if (!ampm) return h === 24 ? 24 : h;
  const pm = /오후|PM/i.test(ampm);
  if (h > 12) return null;
  if (pm) return h === 12 ? 12 : h + 12;
  return h === 12 ? 0 : h;
}

function toEpoch(y: number, mo: number, d: number, h: number, mi: number, tzMin: number): number | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || mi > 59) return null;
  const t = Date.UTC(y, mo - 1, d, h, mi) - tzMin * 60000;
  const check = new Date(t + tzMin * 60000);
  if (check.getUTCDate() !== d && !(h === 24)) return null; // 2월 30일 같은 잘못된 날짜
  return t;
}

/**
 * 연·월·일·시각과 시간대가 모두 원문에 있을 때만 시각을 확정한다.
 * 연도가 없거나 시간대 표기가 없으면 원문 표현만 남긴다(ambiguous).
 */
export function parseEventTimes(text: string): ParsedTimes {
  const t = text.replace(/\s+/g, ' ');
  const tz = detectTzOffsetMin(t);
  const range = new RegExp(`${FULL}(?:${RANGE_SEP}(?:${FULL}|${SHORT}))?`, 'i');
  const m = t.match(range);
  if (!m) {
    const loose = t.match(new RegExp(`(?:\\d{4}\\s*[.\\-/년]\\s*)?\\d{1,2}\\s*[.\\-/월]\\s*\\d{1,2}\\s*일?[^\\n]{0,40}?(?:\\d{1,2}:\\d{2}|\\d{1,2}\\s*시)`));
    if (loose) return { startsAt: null, endsAt: null, timeText: loose[0].trim(), confidence: 'ambiguous' };
    return { startsAt: null, endsAt: null, timeText: null, confidence: 'none' };
  }
  const raw = m[0].trim();
  if (tz == null) return { startsAt: null, endsAt: null, timeText: raw, confidence: 'ambiguous' };
  const y1 = +m[1], mo1 = +m[2], d1 = +m[3];
  const h1 = toHour(m[4], +m[5]);
  const mi1 = +(m[6] ?? m[7] ?? 0);
  if (h1 == null) return { startsAt: null, endsAt: null, timeText: raw, confidence: 'ambiguous' };
  const first = toEpoch(y1, mo1, d1, h1, mi1, tz);
  let second: number | null = null;
  if (m[8]) {
    const h2 = toHour(m[11], +m[12]);
    second = h2 == null ? null : toEpoch(+m[8], +m[9], +m[10], h2, +(m[13] ?? m[14] ?? 0), tz);
  } else if (m[15]) {
    const mo2 = +m[15], d2 = +m[16];
    const y2 = mo2 < mo1 ? y1 + 1 : y1;
    const h2 = toHour(m[17], +m[18]);
    second = h2 == null ? null : toEpoch(y2, mo2, d2, h2, +(m[19] ?? m[20] ?? 0), tz);
  }
  if (first == null) return { startsAt: null, endsAt: null, timeText: raw, confidence: 'ambiguous' };
  const after = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 8);
  if (second == null && /^\s*\(?[^)]*\)?\s*까지/.test(after)) {
    return { startsAt: null, endsAt: first, timeText: raw, confidence: 'explicit' };
  }
  if (second != null && second < first) return { startsAt: null, endsAt: null, timeText: raw, confidence: 'ambiguous' };
  return { startsAt: first, endsAt: second, timeText: raw, confidence: 'explicit' };
}

export function fmtKst(ms: number): string {
  const d = new Date(ms + KST_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} KST`;
}

// ---------- 정규화·중복 제거·정렬 ----------

export function normalizeItem(p: ParsedItem, src: { id: string; gameId: string; url: string }, now: number, newId: () => string): GameItem | null {
  const title = p.title.replace(/\s+/g, ' ').trim();
  if (!title) return null;
  const url = p.url ? normalizeUrl(p.url, src.url) : null;
  const times = parseEventTimes(`${title}\n${p.excerpt}`);
  return {
    id: newId(),
    sourceId: src.id,
    gameId: src.gameId,
    extId: p.extId,
    normUrl: url,
    url,
    title: title.slice(0, 200),
    summary: excerpt(p.excerpt),
    category: classify(title),
    publishedAt: p.publishedAt,
    startsAt: times.startsAt,
    endsAt: times.endsAt,
    timeText: times.confidence === 'explicit' ? null : times.timeText,
    manual: false,
    fetchedAt: now,
    body: p.body ? p.body.slice(0, 20000) : null,
  };
}

export function dedupeKey(i: Pick<GameItem, 'sourceId' | 'extId' | 'normUrl'>): string[] {
  const keys: string[] = [];
  if (i.sourceId && i.extId) keys.push(`id:${i.sourceId}:${i.extId}`);
  if (i.normUrl) keys.push(`url:${i.normUrl}`);
  return keys;
}

/** 기존 목록과 새 목록을 합칠 때 새 항목 중 처음 보는 것만 돌려준다. */
export function newOnly(existing: GameItem[], incoming: GameItem[]): GameItem[] {
  const seen = new Set(existing.flatMap(dedupeKey));
  const out: GameItem[] = [];
  for (const it of incoming) {
    const keys = dedupeKey(it);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    out.push(it);
  }
  return out;
}

const CAT_ORDER: Record<Category, number> = { event: 0, update: 1, broadcast: 2, other: 3 };

/** 이벤트·보상 마감 > 업데이트 > 방송·출시 > 기타. 같은 분류에선 마감 임박, 그다음 최신 게시. */
export function sortItems(items: GameItem[], now: number): GameItem[] {
  return [...items].sort((a, b) => {
    const ae = a.endsAt != null && a.endsAt > now ? 0 : 1;
    const be = b.endsAt != null && b.endsAt > now ? 0 : 1;
    if (CAT_ORDER[a.category] !== CAT_ORDER[b.category]) return CAT_ORDER[a.category] - CAT_ORDER[b.category];
    if (ae !== be) return ae - be;
    if (ae === 0 && be === 0 && a.endsAt !== b.endsAt) return a.endsAt! - b.endsAt!;
    return (b.publishedAt ?? b.fetchedAt) - (a.publishedAt ?? a.fetchedAt);
  });
}
