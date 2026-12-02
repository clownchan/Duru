import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeUrl, parseEventTimes, fmtKst, htmlToText, classify, sortItems, newOnly, GameItem } from '../src/domain/games';
import { eternalReturnAdapter, rssAdapter } from '../src/services/adapters';
import { FetchText } from '../src/services/collector';
import { SEED_GAMES } from '../src/storage/seed';
import { makeApi } from './helpers';

const fx = (n: string) => readFileSync(join(__dirname, 'fixtures', n), 'utf8');

describe('URL 정규화와 중복', () => {
  it('추적 파라미터·해시·끝 슬래시·www·http를 무시한다', () => {
    const a = normalizeUrl('http://www.Example.com/news/101/?utm_source=rss&b=2&a=1#top');
    const b = normalizeUrl('https://example.com/news/101?a=1&b=2');
    expect(a).toBe(b);
  });
  it('상대 경로와 위험한 스킴', () => {
    expect(normalizeUrl('/posts/news/1?hl=ko-KR', 'https://playeternalreturn.com/posts/news')).toBe('https://playeternalreturn.com/posts/news/1?hl=ko-KR');
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
  });
  it('newOnly: 소스 ID 또는 URL이 같으면 중복', () => {
    const base = { gameId: 'g', title: 't', summary: '', category: 'other', publishedAt: null, startsAt: null, endsAt: null, timeText: null, manual: false, fetchedAt: 0, url: null } as const;
    const existing: GameItem[] = [{ ...base, id: '1', sourceId: 's', extId: '10', normUrl: 'https://a.com/10' }];
    const incoming: GameItem[] = [
      { ...base, id: '2', sourceId: 's', extId: '10', normUrl: 'https://a.com/x' },
      { ...base, id: '3', sourceId: 's2', extId: '99', normUrl: 'https://a.com/10' },
      { ...base, id: '4', sourceId: 's', extId: '11', normUrl: 'https://a.com/11' },
      { ...base, id: '5', sourceId: 's', extId: '11', normUrl: 'https://a.com/11' },
    ];
    expect(newOnly(existing, incoming).map((i) => i.id)).toEqual(['4']);
  });
});

describe('행사 시각 파싱', () => {
  it('연·월·일·시각과 KST가 있으면 확정', () => {
    const r = parseEventTimes('이벤트 기간: 2026.12.01 11:00 ~ 12.15 23:59 (KST)');
    expect(r.confidence).toBe('explicit');
    expect(fmtKst(r.startsAt!)).toBe('2026.12.01 11:00 KST');
    expect(fmtKst(r.endsAt!)).toBe('2026.12.15 23:59 KST');
  });
  it('UTC+8 서버 시간은 KST로 환산한다', () => {
    const r = parseEventTimes('2026/12/05 04:00 - 2026/12/26 03:59 (UTC+8)');
    expect(fmtKst(r.startsAt!)).toBe('2026.12.05 05:00 KST');
    expect(fmtKst(r.endsAt!)).toBe('2026.12.26 04:59 KST');
  });
  it('한국어 오전/오후 표기', () => {
    const r = parseEventTimes('방송은 2026년 12월 5일 오후 8시 (UTC+9) 시작합니다.');
    expect(fmtKst(r.startsAt!)).toBe('2026.12.05 20:00 KST');
    const r2 = parseEventTimes('2026년 12월 31일(목) 오전 12시 30분 KST');
    expect(fmtKst(r2.startsAt!)).toBe('2026.12.31 00:30 KST');
  });
  it('~까지 단독 표현은 종료 시각', () => {
    const r = parseEventTimes('보상은 2026.12.10 23:59(KST)까지 받을 수 있어요');
    expect(r.startsAt).toBeNull();
    expect(fmtKst(r.endsAt!)).toBe('2026.12.10 23:59 KST');
  });
  it('시간대가 없거나 연도가 없으면 확정하지 않고 원문만 남긴다', () => {
    const a = parseEventTimes('13.2 업데이트는 11월 26일 목요일 오전 11시부터 오후 3시까지');
    expect(a).toMatchObject({ startsAt: null, endsAt: null, confidence: 'ambiguous' });
    expect(a.timeText).toContain('11월 26일');
    const b = parseEventTimes('2026.11.26 11:00 점검 시작');
    expect(b).toMatchObject({ startsAt: null, confidence: 'ambiguous' });
    expect(parseEventTimes('11월 26일(목) 점검 후 - 12월 10일(목) 점검 전까지').startsAt).toBeNull();
  });
  it('잘못된 날짜·시각은 확정하지 않는다', () => {
    expect(parseEventTimes('2026.02.30 10:00 KST').startsAt).toBeNull();
    expect(parseEventTimes('2026.12.01 오후 13시 KST').startsAt).toBeNull();
    expect(parseEventTimes('2026.12.10 10:00 ~ 2026.12.01 10:00 KST').startsAt).toBeNull();
  });
  it('시각 표현이 없으면 none', () => {
    expect(parseEventTimes('신규 캐릭터 소개').confidence).toBe('none');
  });
});

describe('외부 HTML·피드 해석 (픽스처)', () => {
  it('HTML은 스크립트를 버리고 텍스트로만 다룬다', () => {
    const t = htmlToText('<p>안녕&amp;하세요</p><script>alert(1)</script><img src=x onerror=alert(1)>');
    expect(t).toBe('안녕&하세요');
  });
  it('RSS 2.0', () => {
    const items = rssAdapter.parse(fx('feed.rss.xml'), 'https://example.com/rss');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ extId: '101', title: '겨울 출석 이벤트 안내' });
    expect(items[0].excerpt).not.toContain('bad()');
  });
  it('Atom', () => {
    const items = rssAdapter.parse(fx('feed.atom.xml'), 'https://example.com/atom');
    expect(items[0]).toMatchObject({ url: 'https://example.com/a/201/', title: '신규 캐릭터 쇼케이스 방송' });
  });
  it('피드가 아닌 문서는 해석 실패로 구분', () => {
    expect(() => rssAdapter.parse('<html><body>hi</body></html>', 'x')).toThrow();
  });
  it('이터널 리턴 새소식 목록', () => {
    const items = eternalReturnAdapter.parse(fx('er-news.html'), 'https://playeternalreturn.com/posts/news?hl=ko-KR');
    expect(items.map((i) => i.extId)).toEqual(['3996', '3985', '3982']);
    expect(items[0].title).toBe('13.2c 핫픽스');
    expect(items[2].publishedAt).not.toBeNull();
  });
  it('분류', () => {
    expect(classify('겨울 출석 이벤트 안내')).toBe('event');
    expect(classify('13.2c 핫픽스')).toBe('update');
    expect(classify('신규 캐릭터 쇼케이스 방송')).toBe('broadcast');
  });
});

describe('수집기: 캐시·중복·상태 구분', () => {
  const fakeFetch = (map: Record<string, { status: number; body: string } | Error>): FetchText => async (url) => {
    const r = map[url];
    if (!r) throw new Error('ENOTFOUND');
    if (r instanceof Error) throw r;
    return { ...r, contentType: 'text/html' };
  };

  it('초기 관심 게임 7개가 설정 데이터로 들어간다', async () => {
    const { api } = await makeApi();
    const games = api['games.list']();
    expect(games.map((g) => g.name)).toEqual(SEED_GAMES.map((g) => g.name));
    expect(games).toHaveLength(7);
    expect(games.every((g) => g.sources.length === 1)).toBe(true);
  });

  it('갱신을 반복해도 중복 저장하지 않고, 실패해도 캐시를 유지한다', async () => {
    const erUrl = 'https://playeternalreturn.com/posts/news?hl=ko-KR';
    let map: Record<string, any> = { [erUrl]: { status: 200, body: fx('er-news.html') } };
    const { api } = await makeApi(['2026-12-03', '09:00'], (u) => fakeFetch(map)(u));
    const r1 = await api['games.refresh']();
    const er = r1.find((r) => r.sourceId === 'er-news')!;
    expect(er).toMatchObject({ status: 'ok', added: 3 });
    expect(r1.filter((r) => r.status === 'link')).toHaveLength(4);
    expect(r1.filter((r) => r.sourceId.endsWith('-json')).map((r) => r.status)).toEqual(['network', 'network']); // 가짜 fetch에 없는 주소
    const r2 = await api['games.refresh']();
    expect(r2.find((r) => r.sourceId === 'er-news')!.added).toBe(0);
    expect(api['games.items']()).toHaveLength(3);
    map = { [erUrl]: new Error('ECONNRESET') };
    const r3 = await api['games.refresh']();
    expect(r3.find((r) => r.sourceId === 'er-news')!.status).toBe('network');
    expect(api['games.items']()).toHaveLength(3);
    // 확정 못 한 시각은 원문 표현으로만 남는다
    const patch = api['games.items']().find((i) => i.extId === '3982')!;
    expect(patch.startsAt).toBeNull();
    expect(patch.timeText).toContain('11월 26일');
  });

  it('여덟 번째 게임과 지원 피드를 UI 경로(API)로 추가하고 갱신·중복 방지·일정 연계', async () => {
    const feed = 'https://example.com/rss';
    const { api } = await makeApi(['2026-12-03', '09:00'], fakeFetch({ [feed]: { status: 200, body: fx('feed.rss.xml') } }));
    const gid = api['games.save']({ name: '테스트 게임', officialUrl: 'https://example.com', enabled: true });
    expect(api['games.list']()).toHaveLength(8);
    const sid = api['sources.save']({ gameId: gid, type: 'rss', url: feed, enabled: true });
    const res = await api['games.refresh'](sid);
    expect(res[0]).toMatchObject({ status: 'ok', added: 2 });
    // 같은 글을 URL만 바꿔(추적 파라미터 제거) 수동 등록하면 중복으로 거절
    expect(() => api['games.addManual']({ gameId: gid, title: '중복', url: 'https://example.com/news/101' })).toThrow('이미 있어요');
    const items = api['games.items']();
    const ev = items.find((i) => i.extId === '101')!;
    expect(ev.category).toBe('event');
    expect(fmtKst(ev.endsAt!)).toBe('2026.12.15 23:59 KST');
    const created = api['games.toEvent'](ev.id, { title: `${ev.gameName} 마감`, date: '2026-12-15', time: '23:00', remindOffsets: [60] });
    expect(api['events.range']('2026-12-15', '2026-12-15').occurrences[0]).toMatchObject({ eventId: created.id, time: '23:00' });
  });

  it('접근 제한·준비 중·해석 실패를 구분한다', async () => {
    const { api } = await makeApi(['2026-12-03', '09:00'], fakeFetch({
      'https://a.test/rss': { status: 403, body: '' },
      'https://b.test/rss': { status: 200, body: '<html><body>서비스 준비 중입니다</body></html>' },
      'https://c.test/rss': { status: 200, body: '<html><body>그냥 페이지</body></html>' },
      'https://d.test/rss': { status: 200, body: '<rss><channel><title>x</title></channel></rss>' },
    }));
    const gid = api['games.save']({ name: '여러 소스', officialUrl: 'https://a.test', enabled: true });
    const ids = ['a', 'b', 'c', 'd'].map((x) => api['sources.save']({ gameId: gid, type: 'rss', url: `https://${x}.test/rss`, enabled: true }));
    const st = [];
    for (const id of ids) st.push((await api['games.refresh'](id))[0].status);
    expect(st).toEqual(['blocked', 'preparing', 'parse', 'empty']);
  });

  it('링크 모드 소스도 수동 소식 등록이 된다', async () => {
    const { api } = await makeApi();
    const id = api['games.addManual']({ gameId: 'nikke', title: '수동 등록 이벤트', url: 'https://game.naver.com/lounge/nikke/board/detail/1', endsAt: Date.UTC(2026, 11, 20, 14, 59) });
    expect(api['games.items']().find((i) => i.id === id)).toMatchObject({ manual: true, gameName: '승리의 여신: 니케' });
  });

  it('정렬: 이벤트 마감 > 업데이트 > 방송', () => {
    const b = { gameId: 'g', summary: '', startsAt: null, timeText: null, manual: false, fetchedAt: 0, url: null, sourceId: null, extId: null, normUrl: null } as const;
    const out = sortItems([
      { ...b, id: 'bc', title: '', category: 'broadcast', publishedAt: 5, endsAt: null },
      { ...b, id: 'up', title: '', category: 'update', publishedAt: 9, endsAt: null },
      { ...b, id: 'ev2', title: '', category: 'event', publishedAt: 1, endsAt: 300 },
      { ...b, id: 'ev1', title: '', category: 'event', publishedAt: 1, endsAt: 200 },
    ], 100);
    expect(out.map((i) => i.id)).toEqual(['ev1', 'ev2', 'up', 'bc']);
  });
});

describe('HoYoverse 공식 소식 JSON', () => {
  const zzzApi = 'https://sg-public-api-static.hoyoverse.com/content_v2_user/app/3e9196a4b9274bd7/getContentList?iChanId=288&iPage=1&iPageSize=20&sLangKey=ko-kr';
  it('목록을 읽어 공식 글 주소·날짜·본문 텍스트를 만든다(스크립트는 텍스트로도 남기지 않음)', async () => {
    const { hoyoJsonAdapter } = await import('../src/services/adapters');
    const items = hoyoJsonAdapter.parse(fx('hoyo-list.json'), zzzApi);
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ extId: '167562', url: 'https://zenless.hoyoverse.com/ko-kr/news/167562', title: '테스트 3.4 버전 내용 일람', excerpt: '테스트 소개' });
    expect(new Date(items[1].publishedAt! + 9 * 3600e3).toISOString().slice(0, 10)).toBe('2026-12-02');
    expect(items[1].body).toContain('2026/12/24 03:59 (UTC+8)');
    expect(items[1].body).not.toContain('alert');
  });
  it('오류 코드·다른 앱 주소는 해석 실패로 구분한다', async () => {
    const { hoyoJsonAdapter } = await import('../src/services/adapters');
    expect(() => hoyoJsonAdapter.parse('{"retcode":1001,"message":"提交参数有误"}', zzzApi)).toThrow(/응답 코드 1001/);
    expect(() => hoyoJsonAdapter.parse('{}', 'https://example.com/app/0000000000000000/x')).toThrow(/알 수 없는/);
  });
  it('수집 → 반복 갱신해도 중복 없고, 본문이 바뀌면 본문만 갱신한다', async () => {
    let body = fx('hoyo-list.json');
    const { api, store } = await makeApi(['2026-12-03', '09:00'], async (u) => (u === zzzApi ? { status: 200, body, contentType: 'application/json' } : { status: 404, body: '', contentType: '' }));
    const r = await api['games.refresh']('zzz-json');
    expect(r[0]).toMatchObject({ status: 'ok', added: 2 });
    const it = store.listGameItems().find((i) => i.extId === '167562')!;
    expect(it.endsAt).toBeNull(); // 목록 소개문에는 시각 없음
    body = body.replace('테스트 소개', '테스트 소개').replace('03:59 (UTC+8)', '04:59 (UTC+8)');
    const r2 = await api['games.refresh']('zzz-json');
    expect(r2[0].added).toBe(0);
    expect(store.getGameItem(it.id)!.body).toContain('04:59');
    expect(store.listGameItems().filter((i) => i.extId === '167562')).toHaveLength(1);
  });
});
