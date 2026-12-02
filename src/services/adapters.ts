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
  link: linkAdapter,
};

export function detectPreparing(body: string): boolean {
  return PREPARING.test(htmlToText(body).slice(0, 5000));
}
