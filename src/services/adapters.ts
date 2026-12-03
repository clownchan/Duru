// 소스 어댑터: 공통 계약(parse)만 구현하면 새 채널을 추가할 수 있다.
// 외부 HTML은 실행하지 않고 문자열로만 해석한다.
import { XMLParser } from 'fast-xml-parser';
import { htmlToText, ParsedItem, SourceType } from '../domain/games';

export class PreparingPageError extends Error {}
export class ParseError extends Error {}

export interface SourceAdapter {
  type: SourceType;
  label: string;
  auto: boolean; // 자동 수집 여부 (false = 링크 모드)
  parse(body: string, pageUrl: string): ParsedItem[];
}

const PREPARING = /(준비\s*중입니다|준비중입니다|coming\s*soon|오픈\s*예정|서비스\s*준비\s*중)/i;

function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('#text' in o) return String(o['#text']);
  }
  return '';
}

function toArray<T>(v: T | T[] | undefined): T[] {
  return v == null ? [] : Array.isArray(v) ? v : [v];
}

function parseDateMs(s: string): number | null {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

export const rssAdapter: SourceAdapter = {
  type: 'rss',
  label: '공개 RSS/Atom 피드',
  auto: true,
  parse(body) {
    if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(body)) throw new ParseError('RSS/Atom 문서가 아니에요.');
    const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', processEntities: true, htmlEntities: true }).parse(body);
    const out: ParsedItem[] = [];
    const channel = xml?.rss?.channel ?? xml?.['rdf:RDF'];
    if (channel) {
      for (const it of toArray<any>(channel.item ?? xml?.['rdf:RDF']?.item)) {
        const link = text(it.link);
        out.push({
          extId: text(it.guid) || link || null,
          url: link || null,
          title: htmlToText(text(it.title)),
          excerpt: htmlToText(text(it.description) || text(it['content:encoded'])),
          publishedAt: parseDateMs(text(it.pubDate) || text(it['dc:date'])),
        });
      }
      return out;
    }
    if (xml?.feed) {
      for (const e of toArray<any>(xml.feed.entry)) {
        const links = toArray<any>(e.link);
        const alt = links.find((l) => !l['@rel'] || l['@rel'] === 'alternate') ?? links[0];
        const href = alt ? alt['@href'] ?? text(alt) : '';
        out.push({
          extId: text(e.id) || href || null,
          url: href || null,
          title: htmlToText(text(e.title)),
          excerpt: htmlToText(text(e.summary) || text(e.content)),
          publishedAt: parseDateMs(text(e.published) || text(e.updated)),
        });
      }
      return out;
    }
    throw new ParseError('피드 항목을 찾지 못했어요.');
  },
};

/**
 * 이터널 리턴 공식 새소식(서버 렌더링 목록). /posts/news/<번호> 링크를 텍스트로 읽는다.
 * 게시일은 목록에 날짜가 보일 때만 채운다.
 */
export const eternalReturnAdapter: SourceAdapter = {
  type: 'html-er',
  label: '이터널 리턴 새소식 목록',
  auto: true,
  parse(body, pageUrl) {
    const out: ParsedItem[] = [];
    const seen = new Set<string>();
    const re = /<a\b[^>]*href=["']((?:https?:\/\/(?:www\.)?playeternalreturn\.com)?\/posts\/news\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body))) {
      const id = m[2];
      if (seen.has(id)) continue;
      const inner = m[3];
      const heading = inner.match(/<(h[1-6]|strong)[^>]*>([\s\S]*?)<\/\1>/i) ?? inner.match(/<[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\//i);
      const full = htmlToText(inner);
      if (!full) continue;
      const title = heading ? htmlToText(heading[heading.length - 1]) : full.split('\n')[0];
      const rest = full.startsWith(title) ? full.slice(title.length).trim() : full;
      const dm = full.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
      seen.add(id);
      out.push({
        extId: id,
        url: new URL(m[1], pageUrl).toString(),
        title: title.slice(0, 200),
        excerpt: rest,
        publishedAt: dm ? Date.UTC(+dm[1], +dm[2] - 1, +dm[3]) - 9 * 3600000 : null,
      });
    }
    if (!out.length) {
      if (PREPARING.test(htmlToText(body))) throw new PreparingPageError('준비 중 화면이에요.');
      throw new ParseError('새소식 링크를 찾지 못했어요. 페이지 구조가 바뀌었을 수 있어요.');
    }
    return out;
  },
};

/**
 * HoYoverse 공식 소식 페이지가 쓰는 공개 JSON 목록(getContentList).
 * 글 주소는 앱 ID별 공식 소식 페이지 주소로 만든다. 게시 시각은 시간대가 명시되지 않아 '날짜'만 쓴다(정오 KST로 저장).
 */
const HOYO_APPS: Record<string, string> = {
  '113fe6d3b4514cdd': 'https://hsr.hoyoverse.com/ko-kr/news/',
  '3e9196a4b9274bd7': 'https://zenless.hoyoverse.com/ko-kr/news/',
};
export const hoyoJsonAdapter: SourceAdapter = {
  type: 'hoyo-json',
  label: 'HoYoverse 공식 소식 목록(JSON)',
  auto: true,
  parse(body, pageUrl) {
    const app = pageUrl.match(/\/app\/([0-9a-f]{16})\//i)?.[1];
    const base = app ? HOYO_APPS[app.toLowerCase()] : undefined;
    if (!base) throw new ParseError('알 수 없는 HoYoverse 목록 주소예요.');
    let j: any;
    try { j = JSON.parse(body); } catch { throw new ParseError('JSON 응답이 아니에요.'); }
    if (j?.retcode !== 0) throw new ParseError(`목록 응답 코드 ${j?.retcode ?? '?'}${j?.message ? ` (${String(j.message).slice(0, 60)})` : ''}`);
    const list: any[] = j?.data?.list ?? [];
    const out: ParsedItem[] = [];
    for (const it of list) {
      const id = String(it?.iInfoId ?? '').trim();
      const title = htmlToText(String(it?.sTitle ?? ''));
      if (!/^\d+$/.test(id) || !title) continue;
      const dm = String(it?.dtStartTime ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
      const bodyText = htmlToText(String(it?.sContent ?? ''));
      out.push({
        extId: id,
        url: base + id,
        title,
        excerpt: htmlToText(String(it?.sIntro ?? '')) || bodyText.slice(0, 300),
        publishedAt: dm ? Date.UTC(+dm[1], +dm[2] - 1, +dm[3], 3) : null, // 날짜만(12:00 KST)
        body: bodyText || null,
      });
    }
    return out;
  },
};

// ---------- 공식 공지 화면 읽기(rendered) ----------
// 스크립트로 목록을 그리는 공식 페이지는 앱이 화면에 보이지 않는 창으로 열고,
// 다 그려진 뒤의 링크 목록만 꺼내 온다(electron/render.ts). 여기서는 그 결과(JSON)를 해석만 한다.

export interface RenderedLink {
  href: string; // 절대 주소
  text: string; // 링크 안의 글자
  ctx: string; // 링크가 들어 있는 줄(행) 전체의 글자
  section: string; // 가장 가까운 상위 영역의 제목 글자
}
export interface RenderedSnapshot {
  url: string;
  text: string; // 화면 글자 앞부분(준비 중 화면 판별용)
  links: RenderedLink[];
}

interface RenderedRule {
  /** 공지 글 링크면 글 ID, 아니면 null */
  idOf(u: URL): string | null;
  /** 이 조건을 만족하는 링크만 공지로 본다(없으면 전부) */
  keep?(l: RenderedLink): boolean;
}

const OFFICIAL_HINT = /(공지|업데이트|이벤트|점검|패치|notice|update|event)/i;

/** 목록 페이지 주소에 맞는 '글 링크' 규칙 */
export function renderedRule(pageUrl: string): RenderedRule {
  const page = new URL(pageUrl);
  const host = page.hostname.toLowerCase().replace(/^www\./, '');
  const sameHost = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, '') === host;
  // 네이버 게임 라운지: /lounge/<라운지>/board/detail/<글번호>
  const lounge = host === 'game.naver.com' ? page.pathname.match(/^\/lounge\/([^/]+)/i)?.[1] : undefined;
  if (lounge) {
    const re = new RegExp(`^/lounge/${lounge.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/board/detail/(\\d+)`, 'i');
    const onHome = !/\/board\//i.test(page.pathname);
    return {
      idOf: (u) => (sameHost(u) ? u.pathname.match(re)?.[1] ?? null : null),
      // 라운지 홈에는 이용자 글도 섞여 있어 공지·이벤트·업데이트 영역의 글만 남긴다.
      keep: onHome ? (l) => OFFICIAL_HINT.test(l.section) || OFFICIAL_HINT.test(l.ctx.slice(0, 40)) : undefined,
    };
  }
  // 넷마블 포럼: /<게임>/list/<게시판>/<쪽> → 글은 /<게임>/view/<게시판>/<글번호>
  const nm = host === 'forum.netmarble.com' ? page.pathname.match(/^\/([^/]+)\/list\/(\d+)/i) : null;
  if (nm) {
    const re = new RegExp(`^/${nm[1]}/view/${nm[2]}/(\\d+)`, 'i');
    return { idOf: (u) => (sameHost(u) ? u.pathname.match(re)?.[1] ?? null : null) };
  }
  // 그 밖(넥슨 공식 사이트 등): 같은 사이트, 같은 첫 경로(/news 등) 아래에서 번호가 붙은 글 주소
  const first = page.pathname.split('/').filter(Boolean)[0] ?? '';
  const listPath = page.pathname.replace(/\/+$/, '');
  return {
    idOf(u) {
      if (!sameHost(u)) return null;
      const path = u.pathname.replace(/\/+$/, '');
      if (first && path.split('/').filter(Boolean)[0] !== first) return null;
      const inPath = path.match(/\/(\d{2,})(?:\/[^/]*)?$/)?.[1];
      if (inPath && path !== listPath) return inPath;
      for (const [k, v] of u.searchParams) if (/^\d{2,}$/.test(v) && !/^(page|p|size|limit|offset)$/i.test(k)) return v;
      return null;
    },
  };
}

const NOISE_LINE = /^(공지|필독|이벤트|업데이트|점검|new|n|hot|\d+|조회\s*\d+.*|댓글\s*\d+.*|좋아요\s*\d+.*|[\d.:\-/\s]+|\d+\s*(분|시간|일)\s*전)$/i;

function splitLines(t: string): string[] {
  return t.split(/\n+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function findDate(t: string): number | null {
  const m = t.match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/) ?? t.match(/(?<!\d)(\d{2})\.(\d{2})\.(\d{2})(?!\d)/);
  if (!m) return null;
  const y = m[1].length === 2 ? 2000 + +m[1] : +m[1];
  const mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d, 3); // 날짜만(12:00 KST)
}

export const renderedAdapter: SourceAdapter = {
  type: 'rendered',
  label: '공식 공지 화면 읽기',
  auto: true,
  parse(body, pageUrl) {
    let snap: RenderedSnapshot;
    try { snap = JSON.parse(body); } catch { throw new ParseError('화면 읽기 결과를 해석하지 못했어요.'); }
    if (!snap || !Array.isArray(snap.links)) throw new ParseError('화면 읽기 결과가 비어 있어요.');
    const rule = renderedRule(pageUrl);
    const out: ParsedItem[] = [];
    const byId = new Map<string, ParsedItem>();
    let candidates = 0;
    for (const l of snap.links) {
      let u: URL;
      try { u = new URL(l.href, pageUrl); } catch { continue; }
      const id = rule.idOf(u);
      if (!id) continue;
      candidates++;
      if (rule.keep && !rule.keep(l)) continue;
      const lines = splitLines(String(l.text ?? ''));
      const title = lines.filter((x) => !NOISE_LINE.test(x)).sort((a, b) => b.length - a.length)[0] ?? '';
      const prev = byId.get(id);
      if (prev) {
        if (!prev.title && title) prev.title = title.slice(0, 200);
        continue;
      }
      const ctx = String(l.ctx ?? '');
      const rest = splitLines(ctx).filter((x) => x !== title && !NOISE_LINE.test(x)).join(' ');
      const it: ParsedItem = {
        extId: id,
        url: u.toString(),
        title: title.slice(0, 200),
        excerpt: rest.slice(0, 300),
        publishedAt: findDate(`${l.text}\n${ctx}`),
      };
      byId.set(id, it);
      out.push(it);
    }
    const items = out.filter((i) => i.title).slice(0, 40);
    if (!items.length) {
      if (PREPARING.test(String(snap.text ?? '').slice(0, 5000))) throw new PreparingPageError('준비 중 화면이에요.');
      if (candidates) throw new ParseError('글 링크는 찾았지만 공지로 볼 만한 항목이 없었어요. 페이지 구성이 바뀌었을 수 있어요.');
      throw new ParseError('화면에서 공지 글 링크를 찾지 못했어요. 페이지 구성이 바뀌었을 수 있어요.');
    }
    return items;
  },
};

export const linkAdapter: SourceAdapter = {
  type: 'link',
  label: '링크 모드(공식 페이지 열기·수동 등록)',
  auto: false,
  parse() {
    return [];
  },
};

export const ADAPTERS: Record<SourceType, SourceAdapter> = {
  rss: rssAdapter,
  'html-er': eternalReturnAdapter,
  'hoyo-json': hoyoJsonAdapter,
  rendered: renderedAdapter,
  link: linkAdapter,
};

export function detectPreparing(body: string): boolean {
  return PREPARING.test(htmlToText(body).slice(0, 5000));
}
