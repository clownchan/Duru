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
const AZUR_NOTE = '공지사항 목록(/news/notice). 2026-12-02 확인 시 "페이지를 불러오는 중" 스크립트 화면이었고 피드·공개 목록 주소를 찾지 못해 링크 모드예요.';
const MONGIL_NOTE = '넷마블 포럼 공지사항 목록(/list/2/1). 2026-12-02 확인 시 본문 없이 스크립트로 그리는 페이지였고 피드가 없어 링크 모드예요.';

export const SEED_GAMES: SeedGame[] = [
  {
    id: 'nikke', name: '승리의 여신: 니케', officialUrl: 'https://game.naver.com/lounge/nikke/board/detail/8499185',
    sources: [{ id: 'nikke-lounge', type: 'link', url: 'https://game.naver.com/lounge/nikke/board/detail/8499185', note: '네이버 게임 라운지는 스크립트로 그리는 페이지이고 공개 RSS가 없어 링크 모드로 둬요. 개발 환경에서는 접근이 차단돼 본문을 확인하지 못했어요.' }],
  },
  {
    id: 'azur-promilia', name: '아주르 프로밀리아', officialUrl: 'https://azurpromilia.nexon.com/news/notice',
    sources: [{ id: 'azur-news', type: 'link', url: 'https://azurpromilia.nexon.com/news/notice', note: AZUR_NOTE }],
  },
  {
    id: 'eternal-return', name: '이터널 리턴', officialUrl: 'https://playeternalreturn.com/posts/news?hl=ko-KR',
    sources: [{ id: 'er-news', type: 'html-er', url: 'https://playeternalreturn.com/posts/news?hl=ko-KR', note: '2026-12-02 확인 시 새소식 제목과 링크가 서버 렌더링 HTML에 있어 자동 모드예요. 목록에 게시일은 보이지 않았어요.' }],
  },
  {
    id: 'mongil-stardive', name: '몬길: STAR DIVE', officialUrl: 'https://forum.netmarble.com/stardive_ko/list/2/1',
    sources: [{ id: 'mongil-forum', type: 'link', url: 'https://forum.netmarble.com/stardive_ko/list/2/1', note: MONGIL_NOTE }],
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
    id: 'trickcal', name: '트릭컬 리바이브', officialUrl: 'https://game.naver.com/lounge/Trickcal/home',
    sources: [{ id: 'trickcal-lounge', type: 'link', url: 'https://game.naver.com/lounge/Trickcal/home', note: '네이버 게임 라운지는 스크립트로 그리는 페이지이고 공개 RSS가 없어 링크 모드로 둬요. 개발 환경에서는 접근이 차단돼 본문을 확인하지 못했어요.' }],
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
  { kind: 'source-url', id: 'azur-news', oldUrl: 'https://azurpromilia.nexon.com/news', url: 'https://azurpromilia.nexon.com/news/notice', note: AZUR_NOTE },
  { kind: 'source-url', id: 'mongil-forum', oldUrl: 'https://forum.netmarble.com/stardive_ko/view/2/86', url: 'https://forum.netmarble.com/stardive_ko/list/2/1', note: MONGIL_NOTE },
  { kind: 'game-url', id: 'azur-promilia', oldUrl: 'https://azurpromilia.nexon.com/news', url: 'https://azurpromilia.nexon.com/news/notice' },
  { kind: 'game-url', id: 'mongil-stardive', oldUrl: 'https://forum.netmarble.com/stardive_ko/view/2/86', url: 'https://forum.netmarble.com/stardive_ko/list/2/1' },
];
