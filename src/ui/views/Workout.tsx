import { call } from '../api';
import { Icon, useAction, useApp, useData } from '../components/common';
import { RoutinesTab } from './parts';
import { WEEKDAY_KO, weekday } from '../../domain/dates';
import { DAY_STATUS_LABEL, ExerciseItem, itemLabel, TYPE_LABEL, WorkoutType } from '../../domain/workout';

function Items({ items }: { items: ExerciseItem[] }) {
  return <ul className="ex-items">{items.map((i, n) => <li key={n}>{itemLabel(i)}</li>)}</ul>;
}

export function Workout() {
  const { openModal, navigate } = useApp();
  const act = useAction();
  const now = useData(() => call('workout.now'));
  const today = useData(() => call('today.get'));
  const r = now.data?.result;
  const c = now.data?.checkin;
  const add = (p: { name: string; items: ExerciseItem[]; templateId: string }, reasons: string[]) =>
    act(() => call('workout.addSession', { name: p.name, items: p.items, source: `suggest:${p.templateId}`, reasons }), '오늘 계획에 넣었어요. 루틴과 주간 계획은 그대로예요.');
  const sessions = today.data?.sessions ?? [];
  const routinesToday = today.data?.workout ?? [];
  return (
    <div className="page">
      <header className="page-head"><h1 className="page-title">운동</h1><span className="spacer" />
        <button className="btn" onClick={() => openModal({ kind: 'checkin' })}><Icon.heart className="icon" /> 오늘 컨디션 기록</button>
      </header>
      <div className="workout-layout">
        <section className="card now-card" aria-label="지금 나에게 맞는 운동">
          <h2 className="section-title">지금 나에게 맞는 운동</h2>
          <p className="card-sub">오늘 컨디션: {c ? `수면 ${c.sleepHours ?? '–'}시간 · 피로 ${c.fatigue ?? '–'}/5 · 근육통 ${c.soreness == null ? '–' : ['없음', '약간', '있음', '심함'][c.soreness]}` : '기록 없음'}
            {' · '}최근 7일 완료 {now.data?.recent.length ?? 0}회</p>
          {r && !r.ok && (
            <div className="notice">
              추천에 필요한 정보가 없어요: <strong>{r.missing.join(', ')}</strong>.
              <div className="mt"><button className="btn small primary" onClick={() => navigate('settings')}>운동 프로필 입력</button></div>
            </div>
          )}
          {r?.notes.map((n, i) => <p key={i} className="hint">{n}</p>)}
          {r?.ok && <>
            {r.caution && <p className="notice">{r.caution}</p>}
            <div className="now-pick">
              <div className="now-head">
                <span className="chip navy">{TYPE_LABEL[r.pick.type as WorkoutType]}</span>
                <h3>{r.pick.name}</h3>
                <span className="pill">약 {r.pick.estMinutes}분</span>
              </div>
              <Items items={r.pick.items} />
              {r.pick.excluded.length > 0 && <p className="hint">조정: {r.pick.excluded.join(' · ')}</p>}
              <h4 className="sub">이렇게 고른 이유</h4>
              <ul className="reasons">{r.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>
              <div className="card-actions"><button className="btn primary" onClick={() => add(r.pick, r.reasons)}>오늘 계획에 추가</button></div>
            </div>
            <div className="now-light">
              <div className="now-head"><span className="chip">더 가벼운 대안</span><strong>{r.lighter.name}</strong><span className="pill">약 {r.lighter.estMinutes}분</span></div>
              <p className="card-sub">{r.lighter.reason} {r.lighter.items.map(itemLabel).join(' · ')}</p>
              <button className="btn small" onClick={() => add(r.lighter, [r.lighter.reason])}>대안을 오늘 계획에 추가</button>
            </div>
            <p className="hint">체중은 운동 강도 결정에 쓰지 않아요. 통증 진단이나 재활 처방은 하지 않아요.</p>
          </>}
        </section>

        <aside>
          <div className="card">
            <h2 className="section-title">오늘 운동</h2>
            {routinesToday.length === 0 && sessions.length === 0 && <p className="empty">오늘 계획된 운동이 없어요.</p>}
            <ul className="list">
              {routinesToday.map((w) => (
                <li key={w.routine.id}>
                  <div className="grow"><div>{w.routine.name} <span className="chip">{DAY_STATUS_LABEL[w.status]}</span></div><div className="meta">루틴 · 약 {w.estMinutes}분 · {w.items.map(itemLabel).join(' · ')}</div></div>
                  {w.status !== 'done' && <button className="btn small primary" onClick={() => openModal({ kind: 'workoutDone', props: { date: today.data!.today, routineId: w.routine.id, name: w.routine.name } })}>완료</button>}
                  {w.status === 'planned' && <button className="btn small" onClick={() => act(() => call('workout.adjust', today.data!.today, w.routine.id, 'short'), '오늘만 짧게 바꿨어요. 원래 루틴은 그대로예요.')}>오늘만 짧게</button>}
                  {w.status !== 'planned' && <button className="btn small ghost" onClick={() => act(() => call('workout.adjust', today.data!.today, w.routine.id, 'reset'))}>원래대로</button>}
                </li>
              ))}
              {sessions.map((x) => (
                <li key={x.id}>
                  <div className="grow"><div>{x.name} <span className="chip">{DAY_STATUS_LABEL[x.status]}</span>{x.rpe != null && <span className="chip">체감 {x.rpe}</span>}</div><div className="meta">오늘만 · 약 {x.estMinutes}분 · {x.items.map(itemLabel).join(' · ')}</div></div>
                  {x.status !== 'done' && <button className="btn small primary" onClick={() => openModal({ kind: 'sessionDone', props: { id: x.id, name: x.name } })}>완료</button>}
                  {x.status === 'planned' && <button className="btn small" onClick={() => act(() => call('workout.sessionAdjust', x.id, 'short'), '짧게 바꿨어요.')}>짧게</button>}
                  <button className="btn small ghost" onClick={() => act(() => call('workout.sessionAdjust', x.id, 'delete'), '오늘 계획에서 뺐어요.')} aria-label={`${x.name} 빼기`}>빼기</button>
                </li>
              ))}
            </ul>
          </div>
          <div className="card">
            <h2 className="section-title">최근 7일 완료</h2>
            {!now.data?.recent.length && <p className="empty">완료 기록이 없어요.</p>}
            <ul className="list">{now.data?.recent.map((x, i) => <li key={i}><span className="meta" style={{ width: 80 }}>{x.date.slice(5).replace('-', '/')} ({WEEKDAY_KO[weekday(x.date)]})</span><span className="grow">{x.name}</span><span className="chip">{TYPE_LABEL[x.type as WorkoutType]}</span>{x.rpe != null && <span className="meta">체감 {x.rpe}</span>}</li>)}</ul>
          </div>
        </aside>
      </div>
      <h2 className="section-title mt">내 루틴과 주간 계획</h2>
      <RoutinesTab />
    </div>
  );
}
