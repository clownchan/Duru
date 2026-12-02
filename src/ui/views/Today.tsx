import { useEffect, useState } from 'react';
import { call, openExternal } from '../api';
import { CheckBox, Icon, useAction, useApp, useData } from '../components/common';
import { InkLandscape } from '../components/InkLandscape';
import { koreanDateLabel, kstToEpoch, WEEKDAY_KO } from '../../domain/dates';
import { ddayLabel } from '../../domain/anniversary';
import { DAY_STATUS_LABEL, itemLabel } from '../../domain/workout';
import { SLOT_LABEL, SLOTS } from '../../domain/meals';
import { CATEGORY_LABEL, fmtKst } from '../../domain/games';
import { RECUR_LABEL } from '../../domain/recurrence';
import type { ActionTarget, BriefingLine } from '../../domain/briefing';

export function useBriefingAction() {
  const { openModal, navigate } = useApp();
  return (t: ActionTarget) => {
    switch (t) {
      case 'event.add': return openModal({ kind: 'event' });
      case 'checkin': return openModal({ kind: 'checkin' });
      case 'meal.add': return openModal({ kind: 'foodPick' });
      case 'workout': return navigate('workout');
      case 'todo.focus': return document.getElementById('todo-quick')?.focus();
      case 'games': return navigate('games');
      case 'anniv': return navigate('calendar', 'anniv');
      case 'records': return navigate('records');
      case 'plan': return navigate('calendar');
    }
  };
}

function Briefing({ top, others, motion }: { top: BriefingLine; others: BriefingLine[]; motion: boolean }) {
  const { character, openModal } = useApp();
  const run = useBriefingAction();
  const [shown, setShown] = useState<BriefingLine>(top);
  useEffect(() => setShown(top), [top.line, top.expression]);
  const src = character?.portraits[shown.expression] ?? character?.portraits.default;
  const label = character?.meta?.expressions?.[shown.expression]?.label;
  return (
    <section className={`briefing${motion ? ' motion' : ''}`} aria-label="두루 브리핑">
      <InkLandscape />
      {src && <img key={shown.expression} className="portrait enter" src={src} alt={`두루 (${label ?? ''} 표정)`} />}
      <div className="speech" aria-live="polite">
        <div className="nameplate">두루 <small>{label}</small></div>
        <h2 className="headline">{shown.headline}</h2>
        <p className="line" key={shown.line}>{shown.line}</p>
        <div className="briefing-actions">
          <button className="btn primary lg" onClick={() => run(shown.action.target)}>{shown.action.label} ›</button>
          {shown.action.target !== 'event.add' && <button className="btn lg" onClick={() => openModal({ kind: 'event' })}>+ 일정 추가</button>}
        </div>
        {others.length > 0 && (
          <div className="more">
            다른 소식:
            {others.slice(0, 3).map((o, i) => <button key={i} onClick={() => setShown(o)}>{o.headline}</button>)}
            {shown !== top && <button onClick={() => setShown(top)}>처음으로</button>}
          </div>
        )}
      </div>
    </section>
  );
}

export function Today() {
  const { openModal, navigate, reduceMotion } = useApp();
  const act = useAction();
  const { data } = useData(() => call('today.get'));
  const [quick, setQuick] = useState('');
  if (!data) return <div className="page"><p>불러오는 중…</p></div>;
  const now = data.now;
  const nextIdx = data.occurrences.findIndex((o) => o.time && kstToEpoch(o.date, o.time) >= now);
  const w = data.workout[0];
  const mealsBySlot = SLOTS.map((s) => ({ s, items: data.meals.filter((m) => m.slot === s) })).filter((x) => x.items.length);
  const tomorrowPlans = data.mealPlans.filter((p) => p.date !== data.today);
  const addQuick = async () => {
    if (!quick.trim()) return;
    const r = await act(() => call('todos.save', { title: quick }));
    if (r) setQuick('');
  };
  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">오늘</h1>
        <span className="page-sub">{koreanDateLabel(data.today)}</span>
        <span className="spacer" />
        {data.inbox.length > 0 && <button className="btn" onClick={() => openModal({ kind: 'inbox', props: { items: data.inbox } })}><Icon.bell className="icon" /> 놓친 알림 {data.inbox.length}</button>}
        <button className="btn" onClick={() => openModal({ kind: 'reminder' })}><Icon.bell className="icon" /> 알림 예약</button>
        <button className="btn primary lg" onClick={() => openModal({ kind: 'event' })}>+ 일정 추가</button>
      </header>

      <Briefing top={data.briefing.top} others={data.briefing.others} motion={!reduceMotion} />

      <div className="today-grid">
        <div className="left">
          <h2 className="section-title">오늘 일정<span className="spacer" /><button className="btn small" onClick={() => navigate('calendar')}>월간 캘린더</button></h2>
          {data.occurrences.length === 0 ? <p className="empty">오늘은 일정이 없어요. <button className="btn small" onClick={() => openModal({ kind: 'event' })}>일정 추가</button></p> : (
            <ul className="timeline">
              {data.occurrences.map((o, i) => {
                const past = o.time ? kstToEpoch(o.date, o.time) < now : false;
                return (
                  <li key={o.eventId + o.date} className={`${past ? 'past' : ''} ${i === nextIdx ? 'next' : ''}`}>
                    <span className="time">{o.time ?? '종일'}</span>
                    <span className="title">{o.title}</span>
                    {o.recur !== 'none' && <span className="recur">{RECUR_LABEL[o.recur]}</span>}
                    <button className="btn ghost small" onClick={async () => openModal({ kind: 'event', props: { event: await call('events.get', o.eventId), occDate: o.date } })}>편집</button>
                  </li>
                );
              })}
            </ul>
          )}
          {data.upcoming.length > 0 && <>
            <h3 className="sub">다가오는 일정</h3>
            <ul className="list">{data.upcoming.map((o) => <li key={o.eventId + o.date}><span className="meta" style={{ width: 110 }}>{o.date.slice(5).replace('-', '/')} ({WEEKDAY_KO[new Date(o.date + 'T00:00:00Z').getUTCDay()]}) {o.time ?? ''}</span><span className="grow">{o.title}</span></li>)}</ul>
          </>}

          <h2 className="section-title mt">할 일<span className="spacer" /><button className="btn small" onClick={() => openModal({ kind: 'todo' })}>기한 있는 할 일</button></h2>
          <ul className="list">
            {data.todos.length === 0 && <li className="empty">할 일이 없어요.</li>}
            {data.todos.map((t) => (
              <li key={t.id}>
                <CheckBox checked={t.done} label={`${t.title} 완료`} onChange={(v) => act(() => call('todos.toggle', t.id, v), v ? '잘했어요! 완료했어요.' : undefined)} />
                <span className={`grow ${t.done ? 'done-text' : ''}`}>{t.title}</span>
                {t.dueDate && <span className={`chip ${!t.done && t.dueDate <= data.today ? 'warn' : ''}`}>{t.dueDate <= data.today ? '오늘까지' : t.dueDate.slice(5).replace('-', '/')}</span>}
                <button className="btn ghost small" onClick={() => openModal({ kind: 'reminder', props: { title: t.title, refKind: 'todo', refId: t.id } })} aria-label={`${t.title} 알림 예약`}>알림</button>
                <button className="btn ghost small" onClick={() => openModal({ kind: 'todo', props: { todo: t } })}>편집</button>
              </li>
            ))}
          </ul>
          <form className="quick-add" onSubmit={(e) => { e.preventDefault(); addQuick(); }}>
            <input id="todo-quick" type="text" value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="할 일을 입력하고 Enter" aria-label="할 일 빠르게 추가" />
            <button className="btn" type="submit">추가</button>
          </form>
        </div>

        <div className="col-right">
          <div className="card">
            <div className="card-head"><Icon.gift className="icon" /><div><h4>기념일</h4><div className="card-sub">{data.anniversaries[0] ? `${data.anniversaries[0].title} · ${data.anniversaries[0].next}` : '등록된 기념일이 없어요'}</div></div><span className="spacer" />
              {data.anniversaries[0] ? <span className="pill">{ddayLabel(data.anniversaries[0].dday)}</span> : <button className="btn small" onClick={() => openModal({ kind: 'anniv' })}>추가</button>}
            </div>
            {data.anniversaries.length > 1 && <div className="card-sub mt">{data.anniversaries.slice(1, 4).map((a) => `${a.title} ${ddayLabel(a.dday)}`).join(' · ')}</div>}
            {data.anniversaries[0] && <div className="card-actions"><button className="btn small" onClick={() => navigate('calendar', 'anniv')}>준비할 일 보기</button></div>}
          </div>

          <div className="card" id="card-workout">
            <div className="card-head"><Icon.run className="icon" /><div><h4>운동</h4><div className="card-sub">{w ? `${w.routine.name} · ${DAY_STATUS_LABEL[w.status]}` : '오늘 예정된 루틴이 없어요'}</div></div><span className="spacer" />{w && <span className="pill">{w.estMinutes}분</span>}</div>
            {w && <div className="card-sub mt">{w.items.map(itemLabel).join(' · ')}</div>}
            <div className="card-actions">
              {w && w.status !== 'done' && <>
                <button className="btn small primary" onClick={() => openModal({ kind: 'workoutDone', props: { date: data.today, routineId: w.routine.id, name: w.routine.name } })}>완료하기</button>
                {w.status !== 'short' && <button className="btn small" onClick={() => act(() => call('workout.adjust', data.today, w.routine.id, 'short'), '오늘만 짧게 바꿨어요. 원래 루틴은 그대로예요.')}>오늘만 짧게</button>}
                {w.status !== 'rest' && <button className="btn small" onClick={() => act(() => call('workout.adjust', data.today, w.routine.id, 'rest'), '오늘은 쉬어요.')}>쉬기</button>}
              </>}
              {w && w.status !== 'planned' && <button className="btn small ghost" onClick={() => act(() => call('workout.adjust', data.today, w.routine.id, 'reset'))}>원래대로</button>}
              {w?.rpe != null && <span className="chip">체감 난이도 {w.rpe}</span>}
              {!w && <><button className="btn small" onClick={() => openModal({ kind: 'recommend' })}>추천 받기</button><button className="btn small" onClick={() => openModal({ kind: 'routine' })}>루틴 만들기</button></>}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><Icon.bowl className="icon" /><div><h4>식단</h4>
              <div className="card-sub">{mealsBySlot.length ? mealsBySlot.map((x) => `${SLOT_LABEL[x.s]} – ${x.items.map((m) => m.skipped ? '거름' : m.name).join(', ')}`).join(' / ') : '아직 기록이 없어요'}</div></div>
              <span className="spacer" /><button className="btn small" onClick={() => openModal({ kind: 'foodPick' })}>기록</button>
            </div>
            {data.meals.some((m) => !m.skipped) && <div className="card-sub mt">{(() => {
              const eaten = data.meals.filter((m) => !m.skipped);
              const kcal = eaten.reduce((a, m) => a + (m.nutrition?.kcal ?? 0), 0);
              const unk = eaten.filter((m) => m.nutrition?.kcal == null).length;
              const t = data.settings.calorieTarget;
              return `확인된 열량 ${kcal.toLocaleString()}kcal${t ? ` / 목표 ${t.min.toLocaleString()}~${t.max.toLocaleString()}` : ''}${unk ? ` · 미확인 ${unk}개` : ''}`;
            })()}</div>}
            {tomorrowPlans.length > 0 && <div className="card-sub mt">내일 계획: {tomorrowPlans.map((p) => `${SLOT_LABEL[p.slot]} ${p.name}`).join(', ')}</div>}
            <div className="card-actions"><button className="btn small ghost" onClick={() => openModal({ kind: 'meal', props: { plan: true } })}>내일 식사 계획</button><button className="btn small ghost" onClick={() => navigate('diet')}>식단 보기</button></div>
          </div>

          <div className="card">
            <div className="card-head"><Icon.game className="icon" /><div><h4>게임 브리핑</h4>
              <div className="card-sub">{data.lastGameRefreshAt ? `마지막 갱신 ${fmtKst(data.lastGameRefreshAt)}` : '아직 갱신하지 않았어요'}{data.sourceProblems ? ` · 확인 필요한 소스 ${data.sourceProblems}개` : ''}</div></div>
              <span className="spacer" /><button className="btn small ghost" onClick={() => navigate('games')} aria-label="게임 소식 전체">›</button>
            </div>
            <ul className="list mt">
              {data.games.length === 0 && <li className="empty">아직 가져온 소식이 없어요. 링크 모드 게임은 공식 페이지에서 확인해요.</li>}
              {data.games.slice(0, 4).map((g) => (
                <li key={g.id}>
                  <div className="grow"><div><span className="chip">{CATEGORY_LABEL[g.category]}</span>{g.title}</div><div className="meta">{g.gameName}{g.endsAt ? ` · ${fmtKst(g.endsAt)} 종료` : g.timeText ? ` · 시각 확인 필요` : ''}</div></div>
                  {g.url && <button className="btn ghost small" onClick={() => openExternal(g.url!)}>원문</button>}
                </li>
              ))}
            </ul>
          </div>
          {data.latestWeight && <p className="hint right">최근 체중 {data.latestWeight.kg}kg ({data.latestWeight.date}) · <button className="btn ghost small" onClick={() => openModal({ kind: 'checkin' })}>컨디션 기록</button></p>}
        </div>
      </div>
    </div>
  );
}
