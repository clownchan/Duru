// 초기 관심 게임 설정 데이터. 새 게임은 이 목록이나 설정 화면으로 추가하며 대시보드 코드는 바꾸지 않는다.
// note는 개발 시점(2026-12-02)의 출처 확인 결과다. 앱의 '연결 확인'이 실제 상태를 다시 기록한다.
import type { SourceType } from '../domain/games';

export interface SeedGame {
  id: string;
  name: string;
  officialUrl: string;
  sources: { id: string; type: SourceType; url: string; note: string }[];
}

const HSR_JSON = 'https://sg-public-api-static.hoyoverse.com/content_v2_user/app/113fe6d3b4514cdd/getContentList?iChanId=248&iPage=1&iPageSize=20&sLangKey=ko-kr';
const ZZZ_JSON = 'https://sg-public-api-static.hoyoverse.com/content_v2_user/app/3e9196a4b9274bd7/getContentList?iChanId=288&iPage=1&iPageSize=20&sLangKey=ko-kr';
const HSR_NOTE = '공식 소식 페이지(hsr.hoyoverse.com/ko-kr/news)가 화면을 채울 때 쓰는 공개 JSON 목록이에요. 2026-12-02 확인 시 한국어 목록(iTotal 343)이 왔어요. 공식 문서가 없는 주소라 바뀔 수 있어요. 게시 시각의 시간대가 명시돼 있지 않아 날짜만 써요.';
const ZZZ_NOTE = '공식 소식 페이지(zenless.hoyoverse.com/ko-kr/news)가 쓰는 공개 JSON 목록이에요. 2026-12-02 확인 시 한국어 목록(iTotal 1668)이 왔어요. 공식 문서가 없는 주소라 바뀔 수 있어요. 게시 시각의 시간대가 명시돼 있지 않아 날짜만 써요.';
const RENDER_NOTE = '공식 페이지가 공지 목록을 스크립트로 그려서, 앱이 화면에 보이지 않는 창으로 페이지를 열고 다 그려진 목록의 제목·링크만 읽어요(쿠키·로그인 없이 매번 새로 열어요). 페이지 구성이 바뀌면 실패할 수 있고, 그때는 공식 공지 링크로 확인하면 돼요.';
const AZUR_NOTE = `넥슨 공지사항 목록(/news/notice). ${RENDER_NOTE}`;
const MONGIL_NOTE = `넷마블 포럼 공지사항 목록(/list/2/1). ${RENDER_NOTE}`;
const LOUNGE_NOTE = `네이버 게임 라운지 홈. 공지·이벤트·업데이트 영역의 글만 남겨요. ${RENDER_NOTE}`;
const NIKKE_HOME = 'https://game.naver.com/lounge/nikke/home';
const NIKKE_OLD = 'https://game.naver.com/lounge/nikke/board/detail/8499185';
const TRICKCAL_HOME = 'https://game.naver.com/lounge/Trickcal/home';
const AZUR_LIST = 'https://azurpromilia.nexon.com/news/notice';
const MONGIL_LIST = 'https://forum.netmarble.com/stardive_ko/list/2/1';

export const SEED_GAMES: SeedGame[] = [
  {
    id: 'nikke', name: '승리의 여신: 니케', officialUrl: NIKKE_HOME,
    sources: [{ id: 'nikke-lounge', type: 'rendered', url: NIKKE_HOME, note: LOUNGE_NOTE }],
  },
  {
    id: 'azur-promilia', name: '아주르 프로밀리아', officialUrl: AZUR_LIST,
    sources: [{ id: 'azur-news', type: 'rendered', url: AZUR_LIST, note: AZUR_NOTE }],
  },
  {
    id: 'eternal-return', name: '이터널 리턴', officialUrl: 'https://playeternalreturn.com/posts/news?hl=ko-KR',
    sources: [{ id: 'er-news', type: 'html-er', url: 'https://playeternalreturn.com/posts/news?hl=ko-KR', note: '2026-12-02 확인 시 새소식 제목과 링크가 서버 렌더링 HTML에 있어 자동 모드예요. 목록에 게시일은 보이지 않았어요.' }],
  },
  {
    id: 'mongil-stardive', name: '몬길: STAR DIVE', officialUrl: MONGIL_LIST,
    sources: [{ id: 'mongil-forum', type: 'rendered', url: MONGIL_LIST, note: MONGIL_NOTE }],
  },
  {
    id: 'hsr', name: '붕괴: 스타레일', officialUrl: 'https://hsr.hoyoverse.com/ko-kr/home',
    sources: [{ id: 'hsr-json', type: 'hoyo-json', url: HSR_JSON, note: HSR_NOTE }],
  },
  {
    id: 'zzz', name: '젠레스 존 제로', officialUrl: 'https://zenless.hoyoverse.com/ko-kr/news',
    sources: [{ id: 'zzz-json', type: 'hoyo-json', url: ZZZ_JSON, note: ZZZ_NOTE }],
  },
  {
    id: 'trickcal', name: '트릭컬 리바이브', officialUrl: TRICKCAL_HOME,
    sources: [{ id: 'trickcal-lounge', type: 'rendered', url: TRICKCAL_HOME, note: LOUNGE_NOTE }],
  },
];

/** 0.1.0 DB를 0.2.0으로 올릴 때 적용하는 출처 보강(사용자가 주소를 바꿨으면 건드리지 않음) */
export type SeedV2Update =
  | { kind: 'source-add'; gameId: string; id: string; type: SourceType; url: string; note: string }
  | { kind: 'source-url'; id: string; oldUrl: string; url: string; note: string }
  | { kind: 'game-url'; id: string; oldUrl: string; url: string };
export const SEED_V2_UPDATES: SeedV2Update[] = [
  { kind: 'source-add', gameId: 'hsr', id: 'hsr-json', type: 'hoyo-json', url: HSR_JSON, note: HSR_NOTE },
  { kind: 'source-add', gameId: 'zzz', id: 'zzz-json', type: 'hoyo-json', url: ZZZ_JSON, note: ZZZ_NOTE },
  { kind: 'source-url', id: 'azur-news', oldUrl: 'https://azurpromilia.nexon.com/news', url: AZUR_LIST, note: AZUR_NOTE },
  { kind: 'source-url', id: 'mongil-forum', oldUrl: 'https://forum.netmarble.com/stardive_ko/view/2/86', url: MONGIL_LIST, note: MONGIL_NOTE },
  { kind: 'game-url', id: 'azur-promilia', oldUrl: 'https://azurpromilia.nexon.com/news', url: 'https://azurpromilia.nexon.com/news/notice' },
  { kind: 'game-url', id: 'mongil-stardive', oldUrl: 'https://forum.netmarble.com/stardive_ko/view/2/86', url: 'https://forum.netmarble.com/stardive_ko/list/2/1' },
];

/**
 * 0.3.0: 링크 모드였던 4개 게임을 '공식 공지 화면 읽기'로 바꾼다.
 * 출처가 아직 링크 모드이고 주소가 기본값 그대로일 때만 바꾼다(사용자가 고친 출처는 그대로).
 */
export const SEED_REV = 3;
export const SEED_V3_RENDER: { id: string; oldUrl: string; url: string; note: string }[] = [
  { id: 'nikke-lounge', oldUrl: NIKKE_OLD, url: NIKKE_HOME, note: LOUNGE_NOTE },
  { id: 'trickcal-lounge', oldUrl: TRICKCAL_HOME, url: TRICKCAL_HOME, note: LOUNGE_NOTE },
  { id: 'azur-news', oldUrl: AZUR_LIST, url: AZUR_LIST, note: AZUR_NOTE },
  { id: 'mongil-forum', oldUrl: MONGIL_LIST, url: MONGIL_LIST, note: MONGIL_NOTE },
];
export const SEED_V3_GAME_URLS: { id: string; oldUrl: string; url: string }[] = [{ id: 'nikke', oldUrl: NIKKE_OLD, url: NIKKE_HOME }];
