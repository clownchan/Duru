import { useState } from 'react';
import { call, callMain, openExternal } from '../api';
import { useAction, useApp, useData } from '../components/common';
import { GamesTab } from './parts';
import { CATEGORY_LABEL, Category, fmtKst, STATUS_LABEL } from '../../domain/games';

export function GamesScreen({ tab, setTab }: { tab: string; setTab: (t: string) => void }) {
  if (tab === 'sources') return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">게임 소식</h1><span className="spacer" /><button className="btn" onClick={() => setTab('news')}>‹ 소식으로</button></header>
      <h2 className="section-title">관심 게임과 소스</h2>
      <GamesTab />
    </div>
  );
  return <Games />;
}

export function Games() {
  const { openModal, navigate } = useApp();
  const act = useAction();
  const items = useData(() => call('games.items'));
  const games = useData(() => call('games.list'));
  const settings = useData(() => call('settings.get'));
  const ai = useData(() => call('ai.status'));
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [game, setGame] = useState<string>('all');
  const [busy, setBusy] = useState(false);
  const [summarizing, setSummarizing] = useState<string | null>(null);
  const list = (items.data ?? []).filter((i) => (cat === 'all' || i.category === cat) && (game === 'all' || i.gameId === game));
  const aiOn = !!(ai.data?.enabled && ai.data.hasKey);
  const refresh = async () => {
    setBusy(true);
    await act(() => callMain('games.refreshAll'), '게임 소식을 갱신했어요.');
    setBusy(false);
  };
  const summarize = async (id: string) => {
    setSummarizing(id);
    await act(() => call('ai.summarize', id), '요약했어요.');
    setSummarizing(null);
  };
  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">게임 소식</h1>
        <span className="page-sub">마지막 갱신 {settings.data?.lastGameRefreshAt ? fmtKst(settings.data.lastGameRefreshAt) : '없음'}</span>
        <span className="spacer" />
        <button className="btn" onClick={() => openModal({ kind: 'manualNews' })}>소식 수동 등록</button>
        <button className="btn" onClick={() => navigate('games', 'sources')}>게임·출처 관리</button>
        <button className="btn primary" onClick={refresh} disabled={busy}>{busy ? '갱신 중…' : '새로고침'}</button>
      </header>

      <div className="game-strip" role="list" aria-label="관심 게임 출처 상태">
        {games.data?.filter((g) => g.enabled).map((g) => {
          const auto = g.sources.find((s) => s.type !== 'link' && s.enabled);
          const st = auto?.lastStatus ?? 'link';
          const bad = ['network', 'parse', 'blocked'].includes(st);
          return (
            <div className={`gs${bad ? ' bad' : ''}`} role="listitem" key={g.id}>
              <button className={`gs-name${game === g.id ? ' on' : ''}`} aria-pressed={game === g.id} onClick={() => setGame(game === g.id ? 'all' : g.id)}>{g.name}</button>
              <span className="gs-mode">{auto ? <>{bad ? '⚠ ' : st === 'ok' ? '● ' : '○ '}자동 · {STATUS_LABEL[st].replace(/^자동 수집\s*/, '')}</> : '링크 모드'}</span>
              <button className="btn ghost small" onClick={() => openExternal(g.officialUrl)} aria-label={`${g.name} 공식 공지 열기`}>공식 공지 ↗</button>
            </div>
          );
        })}
      </div>

      <div className="tabs" role="tablist">
        {(['all', 'event', 'update', 'broadcast', 'other'] as const).map((c) => <button key={c} role="tab" className="tab" aria-selected={cat === c} onClick={() => setCat(c)}>{c === 'all' ? '전체' : CATEGORY_LABEL[c]}</button>)}
        {game !== 'all' && <button className="btn ghost small" onClick={() => setGame('all')}>게임 필터 해제 ✕</button>}
      </div>
      {!aiOn && <p className="hint">{ai.data?.enabled ? 'AI 요약이 켜져 있지만 키가 없어요.' : 'AI 요약은 꺼져 있어요.'} 원문 발췌와 원문 링크로 보여 드려요. <button className="btn ghost small" onClick={() => navigate('settings')}>설정</button></p>}
      {list.length === 0 && <p className="empty">소식이 없어요. 링크 모드 게임은 ‘공식 공지’로 확인하고, 필요하면 수동으로 등록하세요.</p>}
      <div className="news-grid">
        {list.map((i) => {
          const deadline = i.endsAt ?? (i.ai && !i.ai.stale ? i.ai.deadlineAt : null);
          const deadlineFrom = i.endsAt ? (i.manual ? '직접 입력' : '원문에 명시') : '요약이 찾은 원문 구절을 앱이 확인';
          return (
            <article className="news-card" key={i.id} aria-label={`${i.gameName} ${i.title}`}>
              <div className="nc-top"><span className="chip navy">{i.gameName}</span><span className="chip">{CATEGORY_LABEL[i.category]}</span>{i.manual && <span className="chip">수동</span>}</div>
              <h3 className="nc-title">{i.title}</h3>
              {i.ai && !i.ai.stale ? <p className="nc-sum"><span className="lbl">AI 요약</span>{i.ai.summary}</p>
                : i.summary ? <p className="nc-sum"><span className="lbl">원문 발췌</span>{i.summary}</p> : null}
              {i.ai?.stale && <p className="hint">원문이 바뀌어 이전 요약은 숨겼어요.</p>}
              <dl className="nc-meta">
                <dt>게시</dt><dd>{i.publishedAt ? fmtKst(i.publishedAt).slice(0, 10) : '원문에서 확인'}</dd>
                {deadline ? <><dt>마감</dt><dd><strong>{fmtKst(deadline)}</strong> <small>({deadlineFrom})</small></dd></>
                  : i.timeText ? <><dt>시각</dt><dd>확인 필요: “{i.timeText}”</dd></> : null}
              </dl>
              <div className="nc-actions">
                {i.url && <button className="btn small" onClick={() => openExternal(i.url!)}>원문 열기 ↗</button>}
                <button className="btn small" onClick={() => openModal({ kind: 'gameToEvent', props: { item: { ...i, endsAt: deadline } } })}>캘린더에 등록</button>
                {aiOn && i.hasBody && (!i.ai || i.ai.stale) && <button className="btn small ghost" disabled={summarizing === i.id} onClick={() => summarize(i.id)}>{summarizing === i.id ? '요약 중…' : 'AI 요약'}</button>}
                <button className="btn small ghost" onClick={() => openModal({ kind: 'reminder', props: { title: `${i.gameName} · ${i.title}`, refKind: 'game', refId: i.id, at: deadline ? deadline - 3600000 : undefined } })}>알림</button>
                <button className="btn small ghost" onClick={() => act(() => call('games.hideItem', i.id))} aria-label={`${i.title} 숨기기`}>숨기기</button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
