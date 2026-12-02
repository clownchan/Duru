// 초기 관심 게임 설정 데이터. 새 게임은 이 목록이나 설정 화면으로 추가하며 대시보드 코드는 바꾸지 않는다.
// note는 개발 시점(2026-12-02)의 출처 확인 결과다. 앱의 '연결 확인'이 실제 상태를 다시 기록한다.
import type { SourceType } from '../domain/games';

export interface SeedGame {
  id: string;
  name: string;
  officialUrl: string;
  sources: { id: string; type: SourceType; url: string; note: string }[];
}

export const SEED_GAMES: SeedGame[] = [
  {
    id: 'nikke', name: '승리의 여신: 니케', officialUrl: 'https://game.naver.com/lounge/nikke/board/detail/8499185',
    sources: [{ id: 'nikke-lounge', type: 'link', url: 'https://game.naver.com/lounge/nikke/board/detail/8499185', note: '네이버 게임 라운지는 스크립트로 그리는 페이지이고 공개 RSS가 없어 링크 모드로 둬요. 개발 환경에서는 접근이 차단돼 본문을 확인하지 못했어요.' }],
  },
  {
    id: 'azur-promilia', name: '아주르 프로밀리아', officialUrl: 'https://azurpromilia.nexon.com/news',
    sources: [{ id: 'azur-news', type: 'link', url: 'https://azurpromilia.nexon.com/news', note: '2026-12-02 확인 시 목록이 서버에서 내려오지 않는 로딩 화면이었고 피드가 없어 링크 모드예요. 준비 중이면 빈 상태로 보여요.' }],
  },
  {
    id: 'eternal-return', name: '이터널 리턴', officialUrl: 'https://playeternalreturn.com/posts/news?hl=ko-KR',
    sources: [{ id: 'er-news', type: 'html-er', url: 'https://playeternalreturn.com/posts/news?hl=ko-KR', note: '2026-12-02 확인 시 새소식 제목과 링크가 서버 렌더링 HTML에 있어 자동 모드예요. 목록에 게시일은 보이지 않았어요.' }],
  },
  {
    id: 'mongil-stardive', name: '몬길: STAR DIVE', officialUrl: 'https://forum.netmarble.com/stardive_ko/view/2/86',
    sources: [{ id: 'mongil-forum', type: 'link', url: 'https://forum.netmarble.com/stardive_ko/view/2/86', note: '2026-12-02 확인 시 본문 없이 제목만 있는 스크립트 페이지였고 피드가 없어 링크 모드예요.' }],
  },
  {
    id: 'hsr', name: '붕괴: 스타레일', officialUrl: 'https://hsr.hoyoverse.com/ko-kr/home',
    sources: [{ id: 'hsr-site', type: 'link', url: 'https://hsr.hoyoverse.com/ko-kr/news', note: '2026-12-02 확인 시 "Loading..." 스크립트 화면이었고 공개 피드가 없어 링크 모드예요.' }],
  },
  {
    id: 'zzz', name: '젠레스 존 제로', officialUrl: 'https://zenless.hoyoverse.com/ko-kr/news',
    sources: [{ id: 'zzz-site', type: 'link', url: 'https://zenless.hoyoverse.com/ko-kr/news', note: '2026-12-02 확인 시 본문이 없는 스크립트 화면이었고 공개 피드가 없어 링크 모드예요.' }],
  },
  {
    id: 'trickcal', name: '트릭컬 리바이브', officialUrl: 'https://game.naver.com/lounge/Trickcal/home',
    sources: [{ id: 'trickcal-lounge', type: 'link', url: 'https://game.naver.com/lounge/Trickcal/home', note: '네이버 게임 라운지는 스크립트로 그리는 페이지이고 공개 RSS가 없어 링크 모드로 둬요. 개발 환경에서는 접근이 차단돼 본문을 확인하지 못했어요.' }],
  },
];
