import { useState } from 'react';
import { call, openExternal } from '../api';
import { CheckBox, PlanTab, useAction, useApp, useData } from '../components/common';
import { addDays, kstDate, WEEKDAY_KO, weekday } from '../../domain/dates';
import { RECUR_LABEL } from '../../domain/recurrence';
import { ddayLabel, FEB29_RULE } from '../../domain/anniversary';
import { itemLabel } from '../../domain/workout';
import { MEAL_TAGS, SLOT_LABEL } from '../../domain/meals';
import { STATUS_LABEL, fmtKst } from '../../domain/games';
import { offsetLabel } from '../../domain/reminders';

const TABS: [PlanTab, string][] = [['events', '일정'], ['todos', '할 일'], ['anniv', '기념일'], ['routines', '운동 루틴'], ['menus', '메뉴·식사 계획'], ['games', '관심 게임']];

export function Plan({ tab, setTab }: { tab: PlanTab; setTab: (t: PlanTab) => void }) {
  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">계획</h1></header>
      <div className="tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" className="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'events' && <EventsTab />}
      {tab === 'todos' && <TodosTab />}
      {tab === 'anniv' && <AnnivTab />}
      {tab === 'routines' && <RoutinesTab />}
      {tab === 'menus' && <MenusTab />}
      {tab === 'games' && <GamesTab />}
    </div>
  );
}

function EventsTab() {
  const { openModal } = useApp();
  const [from, setFrom] = useState(kstDate(Date.now()));
  const to = addDays(from, 13);
  const { data } = useData(() => call('events.range', from, to), [from]);
  const days = data ? [...new Set(data.occurrences.map((o) => o.date))] : [];
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn" onClick={() => setFrom(addDays(from, -14))}>‹ 이전 2주</button>
        <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="시작 날짜" />
        <span className="hint">~ {to}</span>
        <button className="btn" onClick={() => setFrom(addDays(from, 14))}>다음 2주 ›</button>
        <span style={{ flex: 1 }} />
        <button className="btn primary" onClick={() => openModal({ kind: 'event', props: { preset: { date: from } } })}>+ 일정 추가</button>
      </div>
      {days.length === 0 && <p className="empty">이 기간에는 일정이 없어요.</p>}
      {days.map((d) => (
        <div key={d} className="card">
          <strong>{d.slice(5).replace('-', '/')} ({WEEKDAY_KO[weekday(d)]})</strong>
          <ul className="list">
            {data!.occurrences.filter((o) => o.date === d).map((o) => {
              const ev = data!.events.find((e) => e.id === o.eventId)!;
              return (
                <li key={o.eventId + d}>
                  <span style={{ width: 56, fontWeight: 600 }}>{o.time ?? '종일'}</span>
                  <span className="grow">{o.title}</span>
                  {o.recur !== 'none' && <span className="chip">{RECUR_LABEL[o.recur]}</span>}
                  {ev.remindOffsets.length > 0 && <span className="meta">알림 {ev.remindOffsets.map(offsetLabel).join(', ')}</span>}
                  <button className="btn ghost small" onClick={() => openModal({ kind: 'event', props: { event: ev, occDate: d } })}>편집</button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function TodosTab() {
  const { openModal } = useApp();
  const act = useAction();
  const { data } = useData(() => call('todos.list'));
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}><span style={{ flex: 1 }} /><button className="btn primary" onClick={() => openModal({ kind: 'todo' })}>+ 할 일 추가</button></div>
      <ul className="list">
        {data?.length === 0 && <li className="empty">할 일이 없어요.</li>}
        {data?.map((t) => (
          <li key={t.id}>
            <CheckBox checked={t.done} label={`${t.title} 완료`} onChange={(v) => act(() => call('todos.toggle', t.id, v))} />
            <span className={`grow ${t.done ? 'done-text' : ''}`}>{t.title}</span>
            {t.anniversaryId && <span className="chip navy">기념일 준비</span>}
            {t.dueDate && <span className="meta">기한 {t.dueDate}</span>}
            <button className="btn ghost small" onClick={() => openModal({ kind: 'todo', props: { todo: t } })}>편집</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AnnivTab() {
  const { openModal } = useApp();
  const act = useAction();
  const { data } = useData(() => call('anniv.list'));
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}><span className="hint" style={{ flex: 1 }}>양력 기준 매년 반복 · {FEB29_RULE}</span><button className="btn primary" onClick={() => openModal({ kind: 'anniv' })}>+ 기념일 추가</button></div>
      {data?.length === 0 && <p className="empty">등록된 기념일이 없어요.</p>}
      {data?.sort((a, b) => a.dday - b.dday).map((a) => (
        <div className="card" key={a.id}>
          <div className="card-head"><div><h4>{a.title}</h4><div className="card-sub">{a.month}월 {a.day}일 · 다음 {a.next} · 알림 {a.offsetsDays.map((o) => (o === 0 ? '당일' : `${o}일 전`)).join(', ')} {a.remindTime}</div></div><span className="spacer" /><span className="pill">{ddayLabel(a.dday)}</span></div>
          <ul className="list mt">
            {a.prep.map((t) => (
              <li key={t.id}><CheckBox checked={t.done} label={`${t.title} 완료`} onChange={(v) => act(() => call('todos.toggle', t.id, v))} /><span className={`grow ${t.done ? 'done-text' : ''}`}>{t.title}</span>{t.dueDate && <span className="meta">{t.dueDate}</span>}</li>
            ))}
          </ul>
          <div className="card-actions">
            <button className="btn small" onClick={() => openModal({ kind: 'todo', props: { anniversaryId: a.id } })}>+ 준비할 일</button>
            <button className="btn small ghost" onClick={() => openModal({ kind: 'anniv', props: { anniv: a } })}>편집</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function RoutinesTab() {
  const { openModal } = useApp();
  const act = useAction();
  const { data } = useData(() => call('routines.list'));
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="hint" style={{ flex: 1 }}>루틴 원본은 여기서만 바뀌어요. 오늘 화면의 ‘오늘만 짧게·쉬기’는 그날 기록에만 적용돼요.</span>
        <button className="btn" onClick={() => openModal({ kind: 'recommend' })}>추천 받기</button>
        <button className="btn primary" onClick={() => openModal({ kind: 'routine' })}>+ 직접 만들기</button>
      </div>
      {data?.length === 0 && <p className="empty">루틴이 없어요. 추천을 받아 편집하거나 직접 만들어 보세요.</p>}
      {data?.map((r) => (
        <div className="card" key={r.id}>
          <div className="card-head"><div><h4>{r.name}</h4><div className="card-sub">{r.days.map((d) => WEEKDAY_KO[d]).join(', ') || '요일 없음'} · {r.source.startsWith('template:') ? '추천 템플릿 기반' : '직접 작성'}</div></div><span className="spacer" /><span className="pill">약 {r.estMinutes}분</span></div>
          <div className="card-sub mt">{r.items.map(itemLabel).join(' · ')}</div>
          <div className="card-actions">
            <button className="btn small" onClick={() => openModal({ kind: 'routine', props: { routine: r } })}>편집</button>
            <button className="btn small ghost" onClick={() => act(() => call('routines.save', { ...r, active: !r.active }))}>{r.active ? '잠시 끄기' : '다시 켜기'}</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function MenusTab() {
  const { openModal } = useApp();
  const act = useAction();
  const favs = useData(() => call('favorites.list'));
  const today = kstDate(Date.now());
  const plans = useData(() => call('meals.range', today, addDays(today, 7)));
  const [name, setName] = useState('');
  return (
    <div className="grid-2">
      <div>
        <h2 className="section-title">자주 먹는 메뉴</h2>
        <form className="quick-add" onSubmit={async (e) => { e.preventDefault(); if (await act(() => call('favorites.save', { name, slot: null, tags: [] }))) setName(''); }}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="메뉴 이름" aria-label="자주 먹는 메뉴 추가" /><button className="btn" type="submit">추가</button>
        </form>
        <ul className="list mt">
          {favs.data?.map((f) => (
            <li key={f.id}><span className="grow">{f.name}</span>{f.tags.map((t) => <span className="chip" key={t}>{MEAL_TAGS.find((x) => x.id === t)?.label}</span>)}<button className="btn ghost small" onClick={() => act(() => call('favorites.delete', f.id))}>삭제</button></li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className="section-title">식사 계획<span className="spacer" /><button className="btn small primary" onClick={() => openModal({ kind: 'meal', props: { plan: true } })}>+ 계획</button></h2>
        <p className="hint">계획은 기록과 따로 저장돼요. 실제로 먹은 뒤에는 식사 기록에 남겨 주세요.</p>
        <ul className="list">
          {plans.data?.plans.length === 0 && <li className="empty">앞으로 일주일 계획이 없어요.</li>}
          {plans.data?.plans.map((p) => (
            <li key={p.id}><span className="meta" style={{ width: 90 }}>{p.date.slice(5)} {SLOT_LABEL[p.slot]}</span><span className="grow">{p.name}</span>
              <button className="btn ghost small" onClick={() => openModal({ kind: 'meal', props: { date: p.date, slot: p.slot } })}>먹었어요</button>
              <button className="btn ghost small" onClick={() => act(() => call('mealPlans.delete', p.id))}>삭제</button></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function GamesTab() {
  const { openModal } = useApp();
  const act = useAction();
  const { data } = useData(() => call('games.list'));
  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="hint" style={{ flex: 1 }}>게임과 소스는 설정 데이터로 관리돼요. 자동 수집은 공개 RSS/Atom이나 전용 어댑터만, 그 외는 링크 모드로 공식 페이지를 열고 수동 등록해요.</span>
        <button className="btn" onClick={() => act(() => call('games.refresh'), '갱신을 마쳤어요.')}>지금 갱신</button>
        <button className="btn primary" onClick={() => openModal({ kind: 'game' })}>+ 관심 게임 추가</button>
      </div>
      {data?.map((g) => (
        <div className="card" key={g.id}>
          <div className="card-head">
            <div><h4>{g.name} {!g.enabled && <span className="chip">숨김</span>}</h4><div className="card-sub">{g.officialUrl}</div></div>
            <span className="spacer" />
            <button className="btn small" onClick={() => openExternal(g.officialUrl)}>공식 페이지</button>
            <button className="btn small ghost" onClick={() => openModal({ kind: 'game', props: { game: g } })}>수정</button>
          </div>
          <ul className="list mt">
            {g.sources.map((s) => {
              const cls = s.lastStatus === 'ok' || s.lastStatus === 'empty' ? 'ok' : s.lastStatus === 'link' ? 'link' : s.lastStatus === 'never' ? '' : 'bad';
              return (
                <li key={s.id}>
                  <div className="grow">
                    <div><span className={`status-dot ${cls}`} />{s.type === 'link' ? '링크 모드' : s.type === 'rss' ? 'RSS/Atom 자동' : '전용 어댑터 자동'} · {STATUS_LABEL[s.lastStatus]}</div>
                    <div className="meta">{s.url}</div>
                    <div className="meta">{s.lastCheckedAt ? `마지막 확인 ${fmtKst(s.lastCheckedAt)} · ` : ''}{s.lastMessage || s.note}</div>
                  </div>
                  {s.type !== 'link' && <button className="btn small" onClick={() => act(async () => (await call('games.refresh', s.id))[0], undefined).then((r) => r && act(async () => r, r.message))}>연결 확인</button>}
                  <button className="btn small ghost" onClick={() => openModal({ kind: 'source', props: { gameId: g.id, source: s } })}>수정</button>
                </li>
              );
            })}
          </ul>
          <div className="card-actions">
            <button className="btn small" onClick={() => openModal({ kind: 'source', props: { gameId: g.id } })}>+ 지원 피드 연결</button>
            <button className="btn small ghost" onClick={() => openModal({ kind: 'manualNews', props: { gameId: g.id } })}>소식 수동 등록</button>
          </div>
        </div>
      ))}
    </div>
  );
}
