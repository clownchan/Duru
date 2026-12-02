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
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const list = (items.data ?? []).filter((i) => cat === 'all' || i.category === cat);
  const refresh = async () => {
    setBusy(true);
    await act(() => callMain('games.refreshAll'), '게임 소식을 갱신했어요.');
    setBusy(false);
  };
  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">게임 소식</h1>
        <span className="page-sub">마지막 갱신 {settings.data?.lastGameRefreshAt ? fmtKst(settings.data.lastGameRefreshAt) : '없음'}</span>
        <span className="spacer" />
        <button className="btn" onClick={() => openModal({ kind: 'manualNews' })}>소식 수동 등록</button>
        <button className="btn" onClick={() => navigate('games', 'sources')}>관심 게임 관리</button>
        <button className="btn primary" onClick={refresh} disabled={busy}>{busy ? '갱신 중…' : '새로고침'}</button>
      </header>

      <div className="cols-3" style={{ marginBottom: 16 }}>
        {games.data?.filter((g) => g.enabled).map((g) => {
          const auto = g.sources.find((s) => s.type !== 'link' && s.enabled);
          const st = auto?.lastStatus ?? 'link';
          return (
            <div className="card" key={g.id} style={{ marginBottom: 0 }}>
              <div className="card-head"><div><h4 style={{ fontSize: 15 }}>{g.name}</h4><div className="card-sub">{auto ? `자동 · ${STATUS_LABEL[st]}` : '링크 모드'}</div></div><span className="spacer" />
                <button className="btn small" onClick={() => openExternal(g.officialUrl)}>공식 페이지</button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="tabs" role="tablist">
        {(['all', 'event', 'update', 'broadcast', 'other'] as const).map((c) => <button key={c} role="tab" className="tab" aria-selected={cat === c} onClick={() => setCat(c)}>{c === 'all' ? '전체' : CATEGORY_LABEL[c]}</button>)}
      </div>
      {list.length === 0 && <p className="empty">소식이 없어요. 링크 모드 게임은 공식 페이지에서 확인하고, 필요하면 수동으로 등록하세요.</p>}
      <ul className="list">
        {list.map((i) => (
          <li key={i.id} style={{ alignItems: 'flex-start' }}>
            <div className="grow">
              <div><span className="chip">{CATEGORY_LABEL[i.category]}</span><strong>{i.title}</strong> {i.manual && <span className="chip navy">수동</span>}</div>
              <div className="meta">{i.gameName}{i.publishedAt ? ` · 게시 ${fmtKst(i.publishedAt).slice(0, 10)}` : ' · 게시일 원문 확인'}</div>
              {(i.startsAt || i.endsAt) && <div className="meta">{i.startsAt ? `시작 ${fmtKst(i.startsAt)}` : ''}{i.startsAt && i.endsAt ? ' · ' : ''}{i.endsAt ? `종료 ${fmtKst(i.endsAt)}` : ''}</div>}
              {!i.startsAt && !i.endsAt && i.timeText && <div className="meta">원문 시각 표현(확인 필요): “{i.timeText}”</div>}
              {i.summary && <div className="meta">원문 발췌: {i.summary}</div>}
            </div>
            {i.url && <button className="btn small" onClick={() => openExternal(i.url!)}>원문 열기</button>}
            <button className="btn small" onClick={() => openModal({ kind: 'gameToEvent', props: { item: i } })}>일정 등록</button>
            <button className="btn small ghost" onClick={() => openModal({ kind: 'reminder', props: { title: `${i.gameName} · ${i.title}`, refKind: 'game', refId: i.id, at: i.endsAt ? i.endsAt - 3600000 : undefined } })}>알림</button>
            <button className="btn small ghost" onClick={() => act(() => call('games.hideItem', i.id))} aria-label="숨기기">숨기기</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
