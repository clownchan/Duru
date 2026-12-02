import { useState } from 'react';
import { call } from '../api';
import { useApp, useData } from '../components/common';
import { addDays, dateRange, kstDate, WEEKDAY_KO, weekday } from '../../domain/dates';
import { MEAL_TAGS, SLOT_LABEL, SLOTS } from '../../domain/meals';
import { DAY_STATUS_LABEL } from '../../domain/workout';

function WeightSpark({ points }: { points: { date: string; kg: number }[] }) {
  if (points.length < 2) return <p className="hint">체중 기록이 2개 이상이면 추이를 보여 드려요.</p>;
  const ys = points.map((p) => p.kg);
  const min = Math.min(...ys) - 0.5, max = Math.max(...ys) + 0.5;
  const w = 400, h = 90;
  const xy = points.map((p, i) => [10 + (i * (w - 20)) / (points.length - 1), h - 10 - ((p.kg - min) / (max - min)) * (h - 20)]);
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`체중 추이 ${points[0].kg}kg에서 ${points[points.length - 1].kg}kg`}>
      <polyline fill="none" stroke="#26345f" strokeWidth="2" points={xy.map((p) => p.join(',')).join(' ')} />
      {xy.map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="3.5" fill="#26345f" /><text x={x} y={y - 8} fontSize="11" textAnchor="middle" fill="#6a6862">{points[i].kg}</text></g>)}
    </svg>
  );
}

export function Records() {
  const { openModal } = useApp();
  const today = kstDate(Date.now());
  const [end, setEnd] = useState(today);
  const from = addDays(end, -6);
  const body = useData(() => call('body.range', from, end), [from, end]);
  const meals = useData(() => call('meals.range', from, end), [from, end]);
  const routines = useData(() => call('routines.list'));
  const fb = useData(() => call('meals.feedback'));
  const days = dateRange(from, end).reverse();
  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title">기록</h1>
        <span className="page-sub">{from} ~ {end}</span>
        <span className="spacer" />
        <button className="btn" onClick={() => setEnd(addDays(end, -7))}>‹ 이전 7일</button>
        <button className="btn" disabled={end >= today} onClick={() => setEnd(addDays(end, 7) > today ? today : addDays(end, 7))}>다음 7일 ›</button>
        <button className="btn primary" onClick={() => openModal({ kind: 'checkin' })}>컨디션 기록</button>
        <button className="btn primary" onClick={() => openModal({ kind: 'meal' })}>식사 기록</button>
      </header>

      <div className="grid-2">
        <div className="card">
          <h2 className="section-title">체중 추이</h2>
          <WeightSpark points={body.data?.weights ?? []} />
          <p className="hint">체중은 경과를 보는 용도예요. 운동 강도나 식사량을 체중 하나로 정하지 않아요.</p>
        </div>
        <div className="card">
          <details className="feedback" open>
            <summary>식사 주간 피드백</summary>
            {fb.data && fb.data.status === 'insufficient' && <p>{fb.data.needed}</p>}
            {fb.data && fb.data.status === 'ok' && <>
              <p className="basis">관찰 기간 {fb.data.period.from} ~ {fb.data.period.to} · 기록한 날 {fb.data.recordedDays}일 · 식사 {fb.data.mealCount}건 · 태그 없는 식사 {fb.data.untaggedCount}건(근거에서 제외)</p>
              {fb.data.patterns.length === 0 && <p>{fb.data.needed ?? '눈에 띄는 반복 패턴은 없어요. 지금처럼 기록을 이어가 주세요.'}</p>}
              {fb.data.patterns.map((p, i) => <div key={i}><strong>{p.text}</strong><p className="basis">근거: {p.basis}</p></div>)}
              {fb.data.action && <div className="card" style={{ marginTop: 8 }}><strong>다음에 해 볼 것</strong><p style={{ margin: '4px 0' }}>{fb.data.action.text}</p></div>}
              <p className="hint">음식 이름으로 열량·영양소를 추정하지 않고, 직접 고른 태그만 근거로 써요. 기록하지 않은 끼니는 거른 것으로 보지 않아요.</p>
            </>}
          </details>
        </div>
      </div>

      <table className="records-table mt">
        <thead><tr><th style={{ width: 90 }}>날짜</th><th style={{ width: 70 }}>체중</th><th style={{ width: 170 }}>컨디션</th><th style={{ width: 170 }}>운동</th><th>식사</th><th style={{ width: 70 }} /></tr></thead>
        <tbody>
          {days.map((d) => {
            const w = body.data?.weights.find((x) => x.date === d);
            const c = body.data?.checkins.find((x) => x.date === d);
            const wo = body.data?.workouts.filter((x) => x.date === d) ?? [];
            const ms = meals.data?.meals.filter((x) => x.date === d) ?? [];
            const isToday = d === today;
            return (
              <tr key={d}>
                <td className={isToday ? 'today' : ''}><strong>{d.slice(5).replace('-', '/')}</strong> ({WEEKDAY_KO[weekday(d)]})</td>
                <td>{w ? `${w.kg}kg` : <span className="hint">–</span>}</td>
                <td>{c ? <>
                  {c.sleepHours != null && <div>수면 {c.sleepHours}시간</div>}
                  {c.fatigue != null && <div>피로 {c.fatigue}/5</div>}
                  {c.mood != null && <div>기분 {c.mood}/5</div>}
                  {c.soreness != null && <div>근육통 {['없음', '약간', '있음', '심함'][c.soreness]}</div>}
                </> : <span className="hint">–</span>}</td>
                <td>{wo.length ? wo.map((x) => <div key={x.routineId}>{routines.data?.find((r) => r.id === x.routineId)?.name ?? '삭제된 루틴'} · {DAY_STATUS_LABEL[x.status]}{x.rpe ? ` (난이도 ${x.rpe})` : ''}</div>) : <span className="hint">–</span>}</td>
                <td>
                  {SLOTS.map((s) => ms.filter((m) => m.slot === s).map((m) => (
                    <div key={m.id}>
                      <button className="btn ghost small" onClick={() => openModal({ kind: 'meal', props: { meal: m } })}>{SLOT_LABEL[s]} · {m.skipped ? '거름' : m.name}</button>
                      {m.tags.map((t) => <span key={t} className="chip">{MEAL_TAGS.find((x) => x.id === t)?.label}</span>)}
                      {!m.skipped && !m.tags.length && <span className="chip">분류 보류</span>}
                    </div>
                  )))}
                  {!ms.length && <span className="hint">기록 없음</span>}
                </td>
                <td>
                  <button className="btn ghost small" onClick={() => openModal({ kind: 'checkin', props: { date: d } })}>컨디션</button>
                  <button className="btn ghost small" onClick={() => openModal({ kind: 'meal', props: { date: d } })}>식사+</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
